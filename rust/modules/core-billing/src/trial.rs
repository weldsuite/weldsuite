//! A new workspace's trial (ADR BILL-020). Where plan billing is on, a new
//! workspace has no plan and `paid_plan_required` set (onboarding), and the
//! platform shows nothing but its trial screen until a billing manager
//! starts a [`TRIAL_DAYS`]-day trial of a paid plan with a payment method.
//! There is no Free plan to start on, except for private people (`free`).
//!
//! - **Starting it** (`POST /api/billing/trial`, [`checkout`]): a first
//!   payment of [`VERIFICATION_CENTS`] by card, iDEAL or Bancontact
//!   ([`TRIAL_METHODS`]), whose charge row names the plan, seats, cycle and
//!   seat price. iDEAL and Bancontact leave a SEPA Direct Debit mandate
//!   (`settle::save_mandate`). The billing details are required, as at
//!   checkout: the first charge is invoiced to them.
//! - **Once Mollie confirms the payment** ([`start`], when the payment
//!   settles): the plan runs as `trialing` for [`TRIAL_DAYS`] days, the
//!   payment's mandate is the default, the plan's credits are granted for
//!   the trial, and the account's next charge is the trial's end, so the
//!   renewal job makes the first charge then, for the plan, seats and cycle
//!   the trial has by then. The verification amount is refunded
//!   ([`refund_verification`]) and never invoiced.
//! - **During the trial** ([`change_during_trial`]) plan, seats and cycle
//!   change at once and cost nothing; cancelling ends the plan when the
//!   trial ends.
//! - **[`REMINDER_DAYS`] before it ends** ([`remind_ending`], in the hourly
//!   renewal job) the billing owners are emailed what will be charged and
//!   when, with the plan, seats and cycle, once per trial. A trial set to
//!   end at its end gets no reminder.
//! - **No Free to fall back to:** `paid_plan_required` stays set, so a trial
//!   that is cancelled, or whose first charge fails past the grace period,
//!   ends with the 30 days before deletion of `engine::end_subscription`,
//!   and the platform's lock screen asks for a paid plan. The billing owners
//!   are emailed the date of the deletion ([`mail_deletion`]).

use http::StatusCode;
use sea_orm::sea_query::Expr;
use sea_orm::{
    ColumnTrait, Condition, ConnectionTrait, DbErr, EntityTrait, JoinType, QueryFilter, QueryOrder,
    QuerySelect,
};
use time::OffsetDateTime;
use weldsuite_db::{OrmConn, PgPool, orm};
use weldsuite_kit::{ApiError, generate_id};
use weldsuite_mollie::{Payment, PaymentStatus};
use weldsuite_ports::OutboundHttp;
use weldsuite_schema::master::{billing_accounts, workspaces};

use crate::account::{self, Account};
use crate::buyer::BillingDetails;
use crate::engine::{self, Actor, BRAND, CheckoutAnswer, CheckoutInput};
use crate::extras;
use crate::lines::Charge;
use crate::notify::{self, TrialMail, TrialMailKind};
use crate::period::{Cycle, add_months_on_anchor, anchor_day, anchor_on_or_before};
use crate::plans::{CURRENCY, Plan};
use crate::renewals::{self, RenewalReport};
use crate::settle::{self, Settled};
use crate::store::{ChargeMeta, ChargeRow, Purpose};
use crate::workspace::{self, Workspace};
use crate::{
    BillingError, BillingResult, BillingState, Language, buyer, consumer, credits, numbers, seats,
};

/// How long a trial runs before its first charge.
pub const TRIAL_DAYS: i64 = 14;

/// How many days before a trial ends its billing owners are told what the
/// card will be charged then. Seven: Visa asks for the notice at least seven
/// days before the first charge of a trial longer than seven days, and
/// Mastercard for one three to seven days before the trial ends; seven days
/// meets both, and halfway through a 14-day trial leaves time to decide. The
/// renewal job sends it on its first run inside the window and charges on
/// its first run after the trial's end, so the two are seven days apart.
pub const REMINDER_DAYS: i64 = 7;

/// The payment methods a trial starts with. A card leaves a card mandate;
/// iDEAL and Bancontact, how most Dutch and Belgian businesses pay online,
/// leave a SEPA Direct Debit mandate that the renewal job charges the same
/// way.
pub const TRIAL_METHODS: [&str; 3] = ["creditcard", "ideal", "bancontact"];

/// What the trial's first payment charges, in cents, to confirm the payment
/// method: the least every one of [`TRIAL_METHODS`] takes. Only a card can be
/// charged nothing, and Bancontact takes at least €0.02. It is refunded once
/// paid ([`refund_verification`]), so starting a trial still costs nothing,
/// and it is never invoiced.
pub const VERIFICATION_CENTS: i64 = 2;

/// When a trial that starts at `start` ends: its first charge. A private
/// person's (`personal`) runs until their right of withdrawal is over
/// ([`consumer::withdrawal`]), a few hours to a few days longer.
pub fn trial_end(start: OffsetDateTime, personal: bool) -> OffsetDateTime {
    if personal {
        consumer::withdrawal(start).first_charge
    } else {
        start + time::Duration::days(TRIAL_DAYS)
    }
}

/// The trial's first payment: [`VERIFICATION_CENTS`], with no lines and no
/// VAT, as it is refunded and never invoiced.
fn verification_charge(country: &str) -> Charge {
    let mut charge = engine::empty_charge(country);
    charge.net = VERIFICATION_CENTS;
    charge.gross = VERIFICATION_CENTS;
    charge
}

/// `POST /api/billing/trial`: the hosted checkout that starts the
/// workspace's trial of `input`'s plan, seats and cycle once paid
/// ([`VERIFICATION_CENTS`], refunded: it saves the payment method).
pub async fn checkout(
    state: &BillingState,
    master: &PgPool,
    http: Option<OutboundHttp>,
    actor: &Actor,
    input: &CheckoutInput,
) -> BillingResult<String> {
    let Some(workspace) = Workspace::load(master, &actor.workspace_id).await? else {
        return Err(ApiError::not_found("Workspace", None).into());
    };
    engine::refuse_partner(&workspace)?;
    if !workspace.trial_available() {
        return Err(ApiError::new(
            StatusCode::CONFLICT,
            "TRIAL_UNAVAILABLE",
            "This workspace can't start a trial. Choose a plan to subscribe to instead.",
        )
        .into());
    }
    let Some(plan) = Plan::load(master, &input.plan_id)
        .await?
        .filter(|plan| plan.is_active)
    else {
        return Err(ApiError::not_found("Plan", None).into());
    };
    engine::refuse_other_audience(master, &workspace, &plan).await?;
    let unit = engine::unit_for(&plan, input.cycle)?;
    let seats = plan.terms().billed_seats(input.seats);
    engine::refuse_too_few_seats(state, master, &workspace, &plan, seats).await?;
    crate::numbers::refuse_stranded_numbers(master, &workspace, &plan).await?;
    let Some(tenant) = &actor.tenant else {
        return Err(BillingError::internal(
            "Failed to start checkout",
            "no tenant database",
        ));
    };
    let details = match buyer::load(tenant, &workspace.name).await? {
        Ok(details) => details,
        Err(missing) => return Err(buyer::details_required(&missing).into()),
    };
    let http = engine::http_of(state, http)?;
    let (_, customer) =
        engine::ensure_customer(state, master, &http, &workspace, Some(&details)).await?;
    let language = details.language();
    let charge = verification_charge(&details.country);
    let meta = ChargeMeta {
        purpose: Purpose::Trial,
        charge: charge.clone(),
        plan_id: Some(plan.id.clone()),
        seats: Some(seats),
        cycle: Some(input.cycle.as_str().to_owned()),
        unit_amount: Some(unit),
        period_start: None,
        period_end: None,
        settles: None,
        user_id: actor.user_id.clone(),
        language: Some(language.as_str().to_owned()),
        customer: Some(details.clone()),
        applied: None,
        charged_back: None,
        credits: None,
        package_id: None,
        auto_top_up: None,
        domain: None,
        hold: None,
        numbers: Vec::new(),
        extra: None,
        extra_refunds: Vec::new(),
    };
    let row = ChargeRow::create(
        master,
        &workspace.id,
        &format!("trial:{}", generate_id("trl")),
        &meta,
    )
    .await?;
    let url = engine::first_payment(
        state,
        master,
        &http,
        &customer,
        &row,
        &charge,
        input.success_url.as_deref(),
        input.cancel_url.as_deref(),
        Some(language.as_str()),
        TRIAL_METHODS
            .iter()
            .map(|method| (*method).to_owned())
            .collect(),
    )
    .await?;
    tracing::info!(workspace = %workspace.id, row = %row.id, plan = %plan.id, seats, "billing: trial checkout started");
    Ok(url)
}

/// Refunds what a trial's first payment charged ([`VERIFICATION_CENTS`]) once
/// it is paid: when the trial started, when it had started already (a second
/// tab) and when the workspace is gone. Mollie calls again once the refund
/// goes through; the payment then shows it, and nothing more is refunded. A
/// failure is logged loudly: staff refund it with `weldsuite admin billing
/// refund`.
pub(crate) async fn refund_verification(state: &BillingState, row_id: &str, payment: &Payment) {
    let Some(amount) = payment.amount.clone().filter(|amount| amount.cents > 0) else {
        return;
    };
    if payment.status != PaymentStatus::Paid || payment.reversed_cents() > 0 {
        return;
    }
    let Some(http) = state.http.clone() else {
        tracing::error!(row = row_id, payment = %payment.id, "billing: trial verification NOT refunded (no client)");
        return;
    };
    // A refund asked for on an earlier call, which the payment doesn't show yet.
    match state.mollie.refunds(&http, &payment.id).await {
        Ok(refunds)
            if refunds
                .iter()
                .any(|refund| !matches!(refund.status.as_str(), "failed" | "canceled")) =>
        {
            return;
        }
        Ok(_) => {}
        Err(error) => {
            tracing::warn!(%error, row = row_id, payment = %payment.id, "billing: trial verification refunds unreadable, refunding");
        }
    }
    match state
        .mollie
        .refund(
            &http,
            &payment.id,
            &amount,
            "WeldSuite: payment method check",
            &format!("refund:trial:{row_id}"),
        )
        .await
    {
        Ok(refund) => {
            settle::record_full_refund(&state.master, row_id).await;
            tracing::info!(row = row_id, payment = %payment.id, refund = %refund.id, "billing: trial verification refunded");
        }
        Err(error) => tracing::error!(
            %error,
            row = row_id,
            payment = %payment.id,
            "billing: trial verification NOT refunded; refund it with weldsuite admin billing refund"
        ),
    }
}

/// The trial's payment method was confirmed (`paid_at`): start the trial,
/// inside the charge row's transaction. A second trial payment (two tabs)
/// only saves its mandate.
pub(crate) async fn start(
    state: &BillingState,
    tx: &impl ConnectionTrait,
    row: &ChargeRow,
    meta: &ChargeMeta,
    payment: &Payment,
    paid_at: OffsetDateTime,
    now: OffsetDateTime,
) -> BillingResult<Settled> {
    let workspace_id = &row.workspace_id;
    let Some(workspace) = Workspace::lock(tx, workspace_id).await? else {
        return Ok(Settled::Ignored("workspace gone"));
    };
    if !workspace.trial_available() {
        settle::save_mandate(tx, workspace_id, payment).await?;
        return Ok(Settled::Recorded("the trial had started already"));
    }
    let (Some(plan_id), Some(seat_count), Some(cycle), Some(unit)) = (
        meta.plan_id.clone(),
        meta.seats,
        meta.cycle.as_deref().and_then(Cycle::parse),
        meta.unit_amount,
    ) else {
        return Ok(Settled::Ignored("trial without a plan"));
    };
    let end = trial_end(paid_at, workspace.is_personal());
    workspace::set_subscription(
        tx,
        workspace_id,
        &plan_id,
        seat_count,
        "trialing",
        cycle,
        (paid_at, end),
        now,
    )
    .await?;
    account::start(tx, workspace_id, unit, anchor_day(end), end).await?;
    settle::save_mandate(tx, workspace_id, payment).await?;
    let plan = Plan::load(&state.master, &plan_id).await?;
    credits::grant_monthly(
        tx,
        workspace_id,
        credits::GrantSize::of(plan.as_ref(), seat_count),
        paid_at,
        end,
    )
    .await?;
    if let Some(plan) = &plan {
        settle::tokio_spawn_cap(
            state.identity.clone(),
            workspace.organization().to_owned(),
            seats::seat_cap(plan, seat_count, 0),
        );
    }
    tracing::info!(workspace = %workspace_id, plan = %plan_id, seats = seat_count, "billing: trial started");
    Ok(Settled::TrialStarted)
}

/// A change during the trial: plan, seats and cycle at once, and nothing to
/// pay until the trial ends. The seat price is the plan's for the cycle,
/// except that unchanged terms keep the price the trial started at.
pub(crate) async fn change_during_trial(
    state: &BillingState,
    master: &PgPool,
    workspace: &Workspace,
    account: &Account,
    plan: &Plan,
    seat_count: i64,
    cycle: Cycle,
) -> BillingResult<CheckoutAnswer> {
    let same_terms =
        workspace.plan_id.as_deref() == Some(plan.id.as_str()) && cycle == workspace.cycle();
    let unit = match account.unit_amount.filter(|_| same_terms) {
        Some(unit) => i64::from(unit),
        None => engine::unit_for(plan, cycle)?,
    };
    let mut tx = master.begin().await?;
    engine::apply_change(
        &OrmConn::new(&mut tx),
        &workspace.id,
        &plan.id,
        seat_count,
        unit,
    )
    .await?;
    workspaces::Entity::update_many()
        .col_expr(
            workspaces::Column::SubscriptionCycle,
            Expr::value(cycle.as_str()),
        )
        .filter(workspaces::Column::Id.eq(&workspace.id))
        .exec(&OrmConn::new(&mut tx))
        .await?;
    // Nothing waits for the trial's end: it bills what the trial has then.
    account::schedule(&OrmConn::new(&mut tx), &workspace.id, None).await?;
    engine::clear_cancel(&OrmConn::new(&mut tx), &workspace.id).await?;
    tx.commit().await?;
    seats::write_cap(
        state.identity.as_ref(),
        workspace.organization(),
        seats::seat_cap(plan, seat_count, 0),
    )
    .await;
    Ok(CheckoutAnswer::Changed {
        scheduled: false,
        effective_at: None,
        purchased_seats: seat_count,
    })
}

/// The renewal job's step for trials that end within [`REMINDER_DAYS`]:
/// one email per trial to the billing owners, with the plan, seats and
/// cycle the trial has, what the card will be charged (VAT included) and
/// when. The trials come from master; a workspace's tenant database is
/// opened only for the billing details of a reminder that is due. Skipped: a
/// trial set to end (`cancel_at_period_end`), one without a card (the
/// renewal's payment method warning asks for one instead), past due, comped,
/// or a partner's. The trial's end is claimed in
/// `billing_accounts.dunning_reminded_at` before the email, as that warning
/// claims its renewal, so overlapping runs send it once.
pub(crate) async fn remind_ending(
    state: &BillingState,
    now: OffsetDateTime,
    report: &mut RenewalReport,
) -> BillingResult<()> {
    let master = &state.master;
    let window_end = now + time::Duration::days(REMINDER_DAYS);
    for workspace_id in ending_unreminded(master, now, window_end).await? {
        let (Some(workspace), Some(account)) = (
            Workspace::load(master, &workspace_id).await?,
            Account::load(master, &workspace_id).await?,
        ) else {
            continue;
        };
        let Some((_, ends_at)) = workspace.period() else {
            continue;
        };
        let Some(details) = renewals::details_for(state, &workspace).await? else {
            tracing::warn!(workspace = %workspace_id, "billing: no billing details for the trial reminder, tried next run");
            continue;
        };
        let Some(first) = first_charge(state, &workspace, &account, &details).await? else {
            continue;
        };
        if first.charge.gross <= 0 {
            continue;
        }
        if !renewals::claim_renewal_notice(
            master,
            &workspace_id,
            now,
            window_end,
            renewals::with_method(),
        )
        .await?
        {
            continue;
        }
        let language = details.language();
        let recipients =
            notify::recipients(master, &workspace.id, details.email.as_deref()).await?;
        let mail = TrialMail {
            kind: TrialMailKind::Ending,
            workspace_id: workspace.id.clone(),
            workspace_name: workspace.name.clone(),
            recipients,
            language,
            plan_name: first.plan_name,
            seats: Some(notify::count_text(first.seats, language)),
            yearly: first.cycle == Cycle::Yearly,
            amount: Some(notify::money_text(
                first.charge.gross,
                &first.charge.currency,
                language,
            )),
            date: notify::date_text(ends_at, language),
            trial: false,
            billing_url: state.settings.return_url.clone(),
        };
        notify::send_trial(state.mailer.as_ref(), &mail).await;
        report.trial_reminders += 1;
    }
    Ok(())
}

/// The trials whose end is within `(now, window_end]`, with a card, not set
/// to end and not reminded yet, the soonest first: `select a.workspace_id
/// from billing_accounts a join workspaces w on w.id = a.workspace_id where
/// w.subscription_status = 'trialing' and … order by
/// w.subscription_current_period_end limit BATCH`.
async fn ending_unreminded(
    master: &PgPool,
    now: OffsetDateTime,
    window_end: OffsetDateTime,
) -> Result<Vec<String>, DbErr> {
    use workspaces::Column as W;
    billing_accounts::Entity::find()
        .select_only()
        .column(billing_accounts::Column::WorkspaceId)
        .join(
            JoinType::InnerJoin,
            billing_accounts::Entity::belongs_to(workspaces::Entity)
                .from(billing_accounts::Column::WorkspaceId)
                .to(W::Id)
                .into(),
        )
        .filter(
            Condition::all()
                .add(billing_accounts::Column::NextChargeAt.is_not_null())
                .add(billing_accounts::Column::PastDueSince.is_null())
                .add(renewals::with_method())
                .add(renewals::unwarned_renewal(now, window_end))
                .add(W::SubscriptionStatus.eq("trialing"))
                .add(W::SubscriptionCancelAtPeriodEnd.eq(false))
                .add(W::BillingMode.ne("partner"))
                .add(renewals::comp_in_force(now).not()),
        )
        .order_by_asc(W::SubscriptionCurrentPeriodEnd)
        .limit(u64::try_from(renewals::BATCH).unwrap_or(u64::MAX))
        .into_tuple()
        .all(&orm(master))
        .await
}

/// What the renewal job will charge when a trial, or any period, ends.
pub(crate) struct FirstCharge {
    pub(crate) plan_name: String,
    /// The seats billed; on a flat price, how many people the plan is for.
    seats: i64,
    pub(crate) cycle: Cycle,
    pub(crate) charge: Charge,
}

/// The next plan charge of `workspace` (the first, of a trial) as the renewal job will make it
/// (`renewals::renew_next`): the plan, seats and cycle it has (after
/// a change scheduled for its end, if any), the monthly add-ons, extras and phone
/// numbers, and VAT for `details`. `None` without a period or a plan.
pub(crate) async fn first_charge(
    state: &BillingState,
    workspace: &Workspace,
    account: &Account,
    details: &BillingDetails,
) -> BillingResult<Option<FirstCharge>> {
    let Some((_, end)) = workspace.period() else {
        return Ok(None);
    };
    let mut plan_id = workspace.plan_id.clone();
    let mut seats = i64::from(workspace.purchased_seats);
    let mut cycle = workspace.cycle();
    let mut unit = account.unit_amount.map(i64::from);
    if let Some(change) = account.scheduled() {
        if let Some(id) = change.plan_id {
            plan_id = Some(id);
            unit = None;
        }
        if let Some(count) = change.seats {
            seats = count;
        }
        if let Some(new_cycle) = change.cycle {
            if new_cycle != cycle {
                unit = None;
            }
            cycle = new_cycle;
        }
    }
    let plan = match &plan_id {
        Some(id) => Plan::load(&state.master, id).await?,
        None => None,
    };
    let Some(plan) = plan else {
        return Ok(None);
    };
    let unit = unit.or_else(|| plan.unit_amount(cycle)).unwrap_or(0);
    let anchor = account.anchor();
    let language = details.language();
    let mut lines = Vec::new();
    if unit > 0 && seats > 0 {
        let period = (end, add_months_on_anchor(end, cycle.months(), anchor));
        lines.push(engine::plan_line(
            &plan,
            seats,
            cycle,
            unit,
            Some(period),
            language,
        ));
    }
    let anchor_at = account.next_charge().unwrap_or(end);
    let due = anchor_on_or_before(end, anchor_at, anchor);
    let next_anchor = add_months_on_anchor(due, 1, anchor);
    if let Some(addons) = &state.addons {
        match addons
            .lines(&workspace.id, (anchor_at, next_anchor), language)
            .await
        {
            Ok(mut extra) => lines.append(&mut extra),
            Err(error) => {
                tracing::warn!(%error, workspace = %workspace.id, "billing: add-ons unreadable for the trial reminder");
            }
        }
    }
    lines.append(&mut extras::renewal_lines(
        &plan,
        &extras::on_anchor(account, &plan.extras()),
        (due, next_anchor),
        language,
    ));
    let owed = numbers::owed(&orm(&state.master), workspace, (due, next_anchor), due).await?;
    lines.append(&mut numbers::lines(&owed, next_anchor, language));
    let vat = buyer::vat_for(state.http.as_ref(), &state.settings.seller, details).await;
    Ok(Some(FirstCharge {
        plan_name: plan.name.clone(),
        seats: plan
            .member_cap()
            .filter(|_| plan.terms().flat_price)
            .unwrap_or(seats),
        cycle,
        charge: Charge::new(CURRENCY, lines, vat),
    }))
}

/// The plan of a workspace that needs a paid plan ended and it now has 30
/// days before its deletion on `deletion` (`engine::end_subscription`,
/// `Ended::GracePeriod`): a cancelled trial, a first charge left unpaid past
/// the grace period, or any later plan of such a workspace that ended. Its
/// billing owners are told the date, and to choose a plan before it;
/// `trial` when the plan ended during its trial. Nothing waits on the email:
/// a failure is logged.
pub(crate) async fn mail_deletion(
    state: &BillingState,
    workspace: &Workspace,
    deletion: OffsetDateTime,
    trial: bool,
) {
    if let Err(error) = try_mail_deletion(state, workspace, deletion, trial).await {
        tracing::error!(?error, workspace = %workspace.id, "billing: deletion notice not sent");
    }
}

async fn try_mail_deletion(
    state: &BillingState,
    workspace: &Workspace,
    deletion: OffsetDateTime,
    trial: bool,
) -> BillingResult<()> {
    let master = &state.master;
    let details = renewals::details_for(state, workspace).await?;
    let language = details
        .as_ref()
        .map_or(Language::EN, BillingDetails::language);
    let recipients = notify::recipients(
        master,
        &workspace.id,
        details.as_ref().and_then(|d| d.email.as_deref()),
    )
    .await?;
    let plan_name = match &workspace.plan_id {
        Some(id) => Plan::load(master, id).await?.map(|plan| plan.name),
        None => None,
    }
    .unwrap_or_else(|| BRAND.to_owned());
    let mail = TrialMail {
        kind: TrialMailKind::Deletion,
        workspace_id: workspace.id.clone(),
        workspace_name: workspace.name.clone(),
        recipients,
        language,
        plan_name,
        seats: None,
        yearly: false,
        amount: None,
        date: notify::date_text(deletion, language),
        trial,
        billing_url: state.settings.return_url.clone(),
    };
    notify::send_trial(state.mailer.as_ref(), &mail).await;
    Ok(())
}

#[cfg(test)]
mod tests {
    use time::macros::datetime;

    use super::*;

    #[test]
    fn a_trial_ends_fourteen_days_after_it_starts() {
        assert_eq!(
            trial_end(datetime!(2026-12-10 09:30:00 UTC), false),
            datetime!(2026-12-24 09:30:00 UTC)
        );
        // Across a month end, at the same time of day.
        assert_eq!(
            trial_end(datetime!(2026-12-25 23:00:00 UTC), false),
            datetime!(2027-01-08 23:00:00 UTC)
        );
        // A private person's, once they can no longer withdraw.
        assert_eq!(
            trial_end(datetime!(2027-02-02 09:30:00 UTC), true),
            datetime!(2027-02-17 07:00:00 UTC)
        );
    }
}
