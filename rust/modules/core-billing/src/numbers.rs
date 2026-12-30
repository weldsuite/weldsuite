//! WeldSuite's phone numbers on the plan's charge (ADR CALL-014): a bought
//! number is a monthly add-on in euros, like a WeldReach inbox
//! ([`crate::addons`]), with a price of its own. Call minutes are not billed
//! here: they stay in the credit wallet.
//!
//! - **Bought between anchors**, a number is charged at once on the mandate
//!   for the rest of the plan's month, with its setup fee if it has one
//!   ([`charge_number_added`]). The carrier's order follows the charge, so
//!   the charge is on [`Hold::Ordering`] until the order is through: it is
//!   invoiced then ([`number_delivered`]), or refunded in full and never
//!   invoiced when the order is refused ([`refund_number`]).
//! - **On each anchor** the renewal job bills every number for the coming
//!   month, a line each, from the day it is paid until ([`owed`]). What a
//!   number costs and is paid until is on its `phone_number_registry` row in
//!   master, so no tenant is opened.
//! - **A number that became the plan's to pay** in between (its workspace
//!   paid with credits before, or its plan started again) is charged for the
//!   rest of the month by the same job ([`charge_due`]).
//! - **When the plan ends unpaid**, what its open charge was to pay of its
//!   numbers is taken back ([`stop`]).
//!
//! A workspace the plan's charge doesn't bill (comped, partner-billed, no
//! plan any more, nothing to charge) keeps its numbers from bought credits:
//! WeldCall's `phone-number-renewals` job charges those, and pauses a number
//! they don't cover. [`plan_pays_numbers`] says which of the two it is, so a
//! month is never charged twice.

use http::StatusCode;
use sea_orm::sea_query::Expr;
use sea_orm::{
    ColumnTrait, Condition, ConnectionTrait, DbErr, EntityTrait, ExprTrait, QueryFilter,
    QueryOrder, QuerySelect,
};
use serde_json::json;
use time::{OffsetDateTime, PrimitiveDateTime};
use weldsuite_db::{OrmConn, PgPool, apps_on_plan, includes_app, orm, utc_timestamp};
use weldsuite_kit::{ApiError, generate_id};
use weldsuite_mollie::Money;
use weldsuite_schema::master::{
    billing_accounts, billing_payments, phone_number_registry as registry,
};

use crate::account::Account;
use crate::addons::collect;
use crate::engine::http_of;
use crate::lines::{Charge, Line, LineKind};
use crate::period::{add_months_on_anchor, anchor_on_or_before, iso, parse_iso, prorate};
use crate::plans::{CURRENCY, Plan};
use crate::renewals::{Outcome, RenewalReport, charge_row, details_for};
use crate::settle::{issue_invoice, record_full_refund};
use crate::store::{ChargeMeta, ChargeRow, Hold, NumberPaid, Purpose, jsonb_set};
use crate::workspace::{RUNNING_STATUSES, Workspace};
use crate::{BillingError, BillingResult, BillingState, Language, buyer};

use registry::Column as R;

/// `Line.addon` of a number's month.
pub const PHONE_NUMBER: &str = "phone_number";
/// `Line.addon` of a number's setup fee.
pub const PHONE_NUMBER_SETUP: &str = "phone_number_setup";

/// What pays for a workspace's numbers.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum NumberPayer {
    /// The plan's charge.
    Plan,
    /// Bought credits: the workspace is comped or billed by a partner, so
    /// the plan's charge doesn't reach it.
    Credits,
    /// Nothing yet: a number needs a paid plan first.
    PlanRequired,
}

/// Number billing at a glance, for the buying screens.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct NumberBilling {
    pub payer: NumberPayer,
    pub has_payment_method: bool,
    /// A charge is open: no number can be added until it is paid.
    pub past_due: bool,
    /// The plan's running month, anchor to anchor, when the plan pays.
    pub month: Option<(OffsetDateTime, OffsetDateTime)>,
}

impl NumberBilling {
    /// What buying a number costs now: the days left of the month, today
    /// included, and its setup fee. `None` when the plan doesn't pay.
    pub fn first_charge(&self, monthly: i64, setup: i64, now: OffsetDateTime) -> Option<i64> {
        self.month
            .map(|(start, end)| prorate(monthly, start, end, now) + setup)
    }
}

/// A number being bought.
#[derive(Debug, Clone, Copy)]
pub struct NumberAdded<'a> {
    /// `workspaces.id`.
    pub workspace_id: &'a str,
    pub user_id: Option<&'a str>,
    /// Its row in the workspace's tenant database: one charge per row.
    pub number_id: &'a str,
    /// What the invoice calls it: the number, or its country and area while
    /// the carrier still picks one.
    pub name: &'a str,
    /// A month of it, in cents, before VAT.
    pub monthly: i64,
    /// Its one-time fee, in cents, before VAT.
    pub setup: i64,
}

/// What buying a number did to the bill.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum NumberCharge {
    /// Charged for the rest of the month, on this charge row.
    Charged { charge_id: String },
    /// The plan's charge doesn't bill this workspace: bought credits pay.
    Credits,
}

fn refusal(code: &'static str, message: &'static str) -> BillingError {
    ApiError::new(StatusCode::PAYMENT_REQUIRED, code, message).into()
}

fn paid_plan_required() -> BillingError {
    refusal(
        "PAID_PLAN_REQUIRED",
        "Phone numbers are billed with your plan. Subscribe to a paid plan to buy one.",
    )
}

fn payment_refused() -> BillingError {
    refusal(
        "PAYMENT_FAILED",
        "Your payment method was refused. Update it on the billing page, then buy the number.",
    )
}

/// A subscription runs and has a next charge. On the anchor itself, before
/// the renewal job has run, the period is over but the plan is not.
fn subscribed(workspace: &Workspace, account: &Account) -> bool {
    account.next_charge_at.is_some()
        && RUNNING_STATUSES.contains(&workspace.subscription_status.as_deref().unwrap_or_default())
}

/// Whether the plan's charge can pay the workspace's numbers.
fn plan_pays(workspace: &Workspace, account: &Account, now: OffsetDateTime) -> bool {
    !workspace.is_partner()
        && !workspace.comp_active(now)
        && subscribed(workspace, account)
        && account.can_charge()
}

/// Whether the plan's charge pays the numbers of `reference` (`workspaces.id`
/// or its Clerk org id). WeldCall's own renewals leave those alone.
pub async fn plan_pays_numbers(
    master: &PgPool,
    reference: &str,
    now: OffsetDateTime,
) -> Result<bool, DbErr> {
    let Some(workspace) = Workspace::load(master, reference).await? else {
        return Ok(false);
    };
    let account = Account::load(master, &workspace.id).await?;
    Ok(account.is_some_and(|account| plan_pays(&workspace, &account, now)))
}

/// The plan's month `now` falls in, anchor to anchor.
fn month_of(account: &Account, now: OffsetDateTime) -> Option<(OffsetDateTime, OffsetDateTime)> {
    let anchor = account.anchor();
    let next = account.next_charge()?;
    let end = if next > now {
        next
    } else {
        // The renewal is due but hasn't run: the month that starts with it.
        add_months_on_anchor(anchor_on_or_before(next, now, anchor), 1, anchor)
    };
    Some((add_months_on_anchor(end, -1, anchor), end))
}

/// The workspace and its account, and what pays for its numbers.
async fn load(
    state: &BillingState,
    workspace_id: &str,
    now: OffsetDateTime,
) -> BillingResult<(Workspace, Option<Account>, NumberBilling)> {
    let Some(workspace) = Workspace::load(&state.master, workspace_id).await? else {
        return Err(ApiError::not_found("Workspace", None).into());
    };
    let account = Account::load(&state.master, &workspace.id).await?;
    let running = account
        .as_ref()
        .filter(|account| subscribed(&workspace, account));
    let payer = if workspace.is_partner() || workspace.comp_active(now) {
        NumberPayer::Credits
    } else if running.is_some() {
        NumberPayer::Plan
    } else {
        NumberPayer::PlanRequired
    };
    let billing = NumberBilling {
        payer,
        has_payment_method: account.as_ref().is_some_and(Account::can_charge),
        past_due: account
            .as_ref()
            .is_some_and(|account| account.past_due_payment_id.is_some()),
        month: running
            .filter(|_| payer == NumberPayer::Plan)
            .and_then(|account| month_of(account, now)),
    };
    Ok((workspace, account, billing))
}

/// What pays for the workspace's numbers, and whether it can now.
pub async fn number_billing(
    state: &BillingState,
    workspace_id: &str,
    now: OffsetDateTime,
) -> BillingResult<NumberBilling> {
    Ok(load(state, workspace_id, now).await?.2)
}

/// The charge row of a number's purchase.
fn purchase_key(workspace_id: &str, number_id: &str) -> String {
    format!("addon:{workspace_id}:{PHONE_NUMBER}:{number_id}")
}

fn text(language: Language, key: &str, number: &str) -> String {
    weldsuite_i18n::tf(language.locale(), key, &[("number", number)])
}

/// A number's line: `amount` for `period`.
fn month_line(
    number: &str,
    amount: i64,
    period: (OffsetDateTime, OffsetDateTime),
    whole: bool,
    language: Language,
) -> Line {
    Line {
        kind: LineKind::Addon,
        description: text(
            language,
            if whole {
                "billing.phoneNumber"
            } else {
                "billing.phoneNumberRestOfMonth"
            },
            number,
        ),
        quantity: 1,
        unit_amount: amount,
        amount,
        gross: None,
        period_start: Some(iso(period.0)),
        period_end: Some(iso(period.1)),
        plan_id: None,
        addon: Some(PHONE_NUMBER.to_owned()),
    }
}

/// What a charge for numbers is kept with.
pub(crate) fn meta_of(
    purpose: Purpose,
    charge: Charge,
    period: (OffsetDateTime, OffsetDateTime),
    details: buyer::BillingDetails,
    user_id: Option<&str>,
    numbers: Vec<NumberPaid>,
) -> ChargeMeta {
    ChargeMeta {
        purpose,
        charge,
        plan_id: None,
        seats: None,
        cycle: None,
        unit_amount: None,
        period_start: Some(iso(period.0)),
        period_end: Some(iso(period.1)),
        settles: None,
        user_id: user_id.map(str::to_owned),
        language: Some(details.language().as_str().to_owned()),
        customer: Some(details),
        applied: None,
        charged_back: None,
        credits: None,
        package_id: None,
        auto_top_up: None,
        domain: None,
        hold: None,
        numbers,
        extra: None,
        extra_refunds: Vec::new(),
        ad_source: None,
    }
}

/// A number is being bought: charges the rest of the plan's month and its
/// setup fee on the mandate, before the carrier is asked for it. `Err`
/// refuses the purchase (no paid plan, no payment method, a charge
/// outstanding, the mandate refused). The number is granted once Mollie
/// accepts the payment, as an inbox is: a direct debit that fails days later
/// makes the account past due.
pub async fn charge_number_added(
    state: &BillingState,
    number: &NumberAdded<'_>,
    now: OffsetDateTime,
) -> BillingResult<NumberCharge> {
    let (workspace, account, billing) = load(state, number.workspace_id, now).await?;
    match billing.payer {
        NumberPayer::Credits => return Ok(NumberCharge::Credits),
        NumberPayer::PlanRequired => return Err(paid_plan_required()),
        NumberPayer::Plan => {}
    }
    let (Some(account), Some((start, end))) = (account, billing.month) else {
        return Err(paid_plan_required());
    };
    refuse_before_plan_without_weldcall(&state.master, &workspace, &account).await?;
    if billing.past_due {
        return Err(refusal(
            "PAYMENT_OUTSTANDING",
            "A payment is outstanding. Pay it on the billing page, then buy the number.",
        ));
    }
    if !billing.has_payment_method {
        return Err(refusal(
            "PAYMENT_METHOD_REQUIRED",
            "A payment method is required before buying a phone number",
        ));
    }
    let Some(details) = details_for(state, &workspace).await? else {
        return Err(buyer::details_required(&[
            "legalName",
            "addressLine1",
            "postalCode",
            "city",
            "country",
        ])
        .into());
    };
    let http = http_of(state, None)?;
    let vat = buyer::vat_for(Some(&http), &state.settings.seller, &details).await;
    let language = details.language();
    let mut lines = Vec::new();
    let month = prorate(number.monthly, start, end, now);
    if month > 0 {
        lines.push(month_line(
            number.name,
            month,
            (now, end),
            month == number.monthly,
            language,
        ));
    }
    if number.setup > 0 {
        lines.push(Line {
            kind: LineKind::Addon,
            description: text(language, "billing.phoneNumberSetup", number.name),
            quantity: 1,
            unit_amount: number.setup,
            amount: number.setup,
            gross: None,
            period_start: None,
            period_end: None,
            plan_id: None,
            addon: Some(PHONE_NUMBER_SETUP.to_owned()),
        });
    }
    let charge = Charge::new(CURRENCY, lines, vat);
    if charge.is_empty() {
        return Err(BillingError::internal(
            "Failed to buy the number",
            "the number has no price",
        ));
    }
    let meta = ChargeMeta {
        hold: Some(Hold::Ordering),
        ..meta_of(
            Purpose::Addon,
            charge.clone(),
            (now, end),
            details,
            number.user_id,
            vec![NumberPaid {
                id: number.number_id.to_owned(),
                from: iso(now),
            }],
        )
    };
    let row = ChargeRow::create(
        &state.master,
        &workspace.id,
        &purchase_key(&workspace.id, number.number_id),
        &meta,
    )
    .await?;
    if row.provider_payment_id.is_none() {
        let collected = collect(state, &http, &account, &row, &charge, now, payment_refused).await;
        if let Err(error) = collected {
            // It isn't ordered. Should Mollie have taken the payment after
            // all (a timeout), its webhook refunds it.
            set_hold(&state.master, &row.id, Some(Hold::Refund)).await?;
            return Err(error);
        }
        tracing::info!(workspace = %workspace.id, row = %row.id, net = charge.net, "billing: phone number charged for the rest of the month");
    }
    Ok(NumberCharge::Charged { charge_id: row.id })
}

/// The number was ordered: its charge is invoiced (once it is paid), and the
/// moment it is paid until. `None` when the plan's charge didn't pay for it.
pub async fn number_delivered(
    state: &BillingState,
    workspace_id: &str,
    number_id: &str,
) -> BillingResult<Option<OffsetDateTime>> {
    let key = purchase_key(workspace_id, number_id);
    let Some(row) = ChargeRow::by_key(&state.master, &key).await? else {
        return Ok(None);
    };
    let Some(meta) = row.meta() else {
        return Ok(None);
    };
    if meta.hold == Some(Hold::Ordering) {
        set_hold(&state.master, &row.id, None).await?;
        // A direct debit is invoiced by the webhook once it is paid; what
        // fails here, by the renewal job.
        if let Some(row) = ChargeRow::load(&state.master, &row.id).await? {
            issue_invoice(state, &row).await;
        }
    }
    Ok(meta.period_end.as_deref().and_then(parse_iso))
}

/// The number could not be ordered: what the plan's charge paid for it goes
/// back in full, now or, for a payment still under way, once it is paid
/// ([`crate::settle_payment`]). `false` when the plan's charge didn't pay.
pub async fn refund_number(
    state: &BillingState,
    workspace_id: &str,
    number_id: &str,
) -> BillingResult<bool> {
    let key = purchase_key(workspace_id, number_id);
    let Some(row) = ChargeRow::by_key(&state.master, &key).await? else {
        return Ok(false);
    };
    if row.meta().and_then(|meta| meta.hold) == Some(Hold::Ordering) {
        set_hold(&state.master, &row.id, Some(Hold::Refund)).await?;
        // Read after the mark: a payment that settled before it is refunded
        // here, one that settles after it by the settlement.
        if let Some(row) = ChargeRow::load(&state.master, &row.id).await?
            && row.is_paid()
        {
            refund_held(state, &row).await;
        }
    }
    Ok(true)
}

/// Sets `metadata.hold` of a charge, or takes it off.
async fn set_hold(master: &PgPool, row_id: &str, hold: Option<Hold>) -> Result<(), DbErr> {
    use billing_payments::Column as P;
    let metadata = match hold {
        Some(hold) => jsonb_set(Expr::col(P::Metadata), "hold", Expr::val(json!(hold))),
        None => Expr::col(P::Metadata).sub(Expr::val("hold").cast_as("text")),
    };
    billing_payments::Entity::update_many()
        .col_expr(P::Metadata, metadata)
        .col_expr(P::UpdatedAt, Expr::current_timestamp())
        .filter(P::Id.eq(row_id))
        .exec(&orm(master))
        .await?;
    Ok(())
}

/// Refunds a paid charge on [`Hold::Refund`] in full. A refusal is logged
/// loudly: staff refund it with `weldsuite admin billing refund`.
pub(crate) async fn refund_held(state: &BillingState, row: &ChargeRow) {
    let (Some(http), Some(payment_id)) = (state.http.clone(), row.provider_payment_id.as_deref())
    else {
        tracing::error!(row = %row.id, "billing: a phone number that wasn't ordered is NOT refunded (no client or payment)");
        return;
    };
    let amount = Money::from_cents(&row.currency, i64::from(row.amount));
    match state
        .mollie
        .refund(
            &http,
            payment_id,
            &amount,
            "WeldSuite: phone number not available",
            &format!("refund:number:{}", row.id),
        )
        .await
    {
        Ok(refund) => {
            record_full_refund(&state.master, &row.id).await;
            tracing::info!(row = %row.id, payment = payment_id, refund = %refund.id, "billing: phone number not ordered, refunded");
        }
        Err(error) => tracing::error!(
            %error,
            row = %row.id,
            payment = payment_id,
            "billing: a phone number that wasn't ordered is NOT refunded; refund it with weldsuite admin billing refund"
        ),
    }
}

// ── the months after the first ──────────────────────────────────────────────

/// What a number owes for the rest of a month.
#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) struct Owed {
    phone_number: String,
    /// Its `voip_phone_numbers` id.
    id: String,
    from: OffsetDateTime,
    amount: i64,
    /// From the first day of the month.
    whole: bool,
}

/// The workspace's numbers WeldSuite bills. A registry row names its
/// workspace by its Clerk org id, or its own id when it has none.
fn billed_of(workspace: &Workspace) -> Condition {
    let mut references = vec![workspace.id.clone()];
    references.extend(workspace.clerk_org_id.clone());
    billed().add(R::ClerkOrgId.is_in(references))
}

fn billed() -> Condition {
    Condition::all()
        .add(R::IsActive.eq(true))
        .add(R::MonthlyPriceTokens.is_not_null())
}

/// The numbers the workspace pays a monthly price for, on its plan's charge or
/// from credits.
pub(crate) async fn billed_numbers(
    master: &PgPool,
    workspace: &Workspace,
) -> Result<Vec<registry::Model>, DbErr> {
    registry::Entity::find()
        .filter(billed_of(workspace))
        .order_by_asc(R::PhoneNumber)
        .all(&orm(master))
        .await
}

async fn leaves_out_weldcall(
    master: &PgPool,
    workspace_id: &str,
    features: Option<&serde_json::Value>,
) -> Result<bool, DbErr> {
    let apps = apps_on_plan(master, workspace_id, features).await?;
    Ok(apps.is_some_and(|apps| !includes_app(&apps, "weldcall")))
}

/// Refuses moving to `plan` while it would strand numbers
/// ([`stranded_numbers`]).
pub(crate) async fn refuse_stranded_numbers(
    master: &PgPool,
    workspace: &Workspace,
    plan: &Plan,
) -> BillingResult<()> {
    let numbers = stranded_numbers(master, &workspace.id, plan.features.as_ref()).await?;
    if numbers.is_empty() {
        return Ok(());
    }
    Err(ApiError::new(
        StatusCode::CONFLICT,
        "PHONE_NUMBERS_NOT_RELEASED",
        format!(
            "The {} plan does not include WeldCall. Release your phone numbers first: {}.",
            plan.name,
            numbers.join(", ")
        ),
    )
    .into())
}

/// Refuses a number while the plan the workspace moves to at the end of its
/// period leaves WeldCall out: it couldn't be released there.
async fn refuse_before_plan_without_weldcall(
    master: &PgPool,
    workspace: &Workspace,
    account: &Account,
) -> BillingResult<()> {
    let Some(scheduled) = account.scheduled_plan_id.as_deref() else {
        return Ok(());
    };
    let Some(plan) = Plan::load(master, scheduled).await? else {
        return Ok(());
    };
    if leaves_out_weldcall(master, &workspace.id, plan.features.as_ref()).await? {
        return Err(ApiError::new(
            StatusCode::CONFLICT,
            "PLAN_CHANGE_SCHEDULED",
            format!(
                "Your workspace moves to the {} plan, which does not include WeldCall, so you can't buy a phone number.",
                plan.name
            ),
        )
        .into());
    }
    Ok(())
}

/// The numbers the workspace would go on paying for on a plan with these
/// `features` while it can't open WeldCall there, which is where a number is
/// released. The plan change waits until they are.
pub async fn stranded_numbers(
    master: &PgPool,
    workspace_id: &str,
    features: Option<&serde_json::Value>,
) -> Result<Vec<String>, DbErr> {
    if !leaves_out_weldcall(master, workspace_id, features).await? {
        return Ok(Vec::new());
    }
    let Some(workspace) = Workspace::load(master, workspace_id).await? else {
        return Ok(Vec::new());
    };
    let numbers = billed_numbers(master, &workspace).await?;
    Ok(numbers.into_iter().map(|row| row.phone_number).collect())
}

/// A number's part of `month` from the day it is paid until, or from
/// `not_before` when that has passed.
fn owed_by(
    price: i64,
    paid_until: OffsetDateTime,
    month: (OffsetDateTime, OffsetDateTime),
    not_before: OffsetDateTime,
) -> (OffsetDateTime, i64) {
    let from = Ord::max(paid_until, not_before);
    (from, prorate(price, month.0, month.1, from))
}

/// What the workspace's numbers owe up to the end of `month`. The registry
/// keeps a price in tokens, and a token is a cent (ADR BILL-016).
pub(crate) async fn owed(
    conn: &impl ConnectionTrait,
    workspace: &Workspace,
    month: (OffsetDateTime, OffsetDateTime),
    not_before: OffsetDateTime,
) -> Result<Vec<Owed>, DbErr> {
    let rows: Vec<(String, String, Option<i32>, Option<PrimitiveDateTime>)> =
        registry::Entity::find()
            .select_only()
            .columns([
                R::PhoneNumber,
                R::VoipPhoneNumberId,
                R::MonthlyPriceTokens,
                R::PaidUntil,
            ])
            .filter(billed_of(workspace))
            .filter(R::PaidUntil.lt(utc_timestamp(month.1)))
            .order_by_asc(R::PhoneNumber)
            .lock_exclusive()
            .into_tuple()
            .all(conn)
            .await?;
    Ok(rows
        .into_iter()
        .filter_map(|(phone_number, id, price, paid_until)| {
            let price = i64::from(price?);
            let (from, amount) = owed_by(price, paid_until?.assume_utc(), month, not_before);
            (amount > 0).then_some(Owed {
                phone_number,
                id,
                from,
                amount,
                whole: amount == price,
            })
        })
        .collect())
}

/// The lines of what numbers owe, up to `end`.
pub(crate) fn lines(owed: &[Owed], end: OffsetDateTime, language: Language) -> Vec<Line> {
    owed.iter()
        .map(|number| {
            month_line(
                &number.phone_number,
                number.amount,
                (number.from, end),
                number.whole,
                language,
            )
        })
        .collect()
}

/// What the charge for `owed` is kept with (`ChargeMeta.numbers`).
pub(crate) fn paid_by(owed: &[Owed]) -> Vec<NumberPaid> {
    owed.iter()
        .map(|number| NumberPaid {
            id: number.id.clone(),
            from: iso(number.from),
        })
        .collect()
}

/// The charge for `owed` is written: its numbers are paid until `end`, and
/// one that was paused works again. In the charge row's transaction.
pub(crate) async fn mark_billed(
    tx: &impl ConnectionTrait,
    owed: &[Owed],
    end: OffsetDateTime,
) -> Result<(), DbErr> {
    if owed.is_empty() {
        return Ok(());
    }
    registry::Entity::update_many()
        .col_expr(R::PaidUntil, Expr::value(utc_timestamp(end)))
        .col_expr(R::PausedAt, Expr::null())
        .col_expr(R::UpdatedAt, Expr::current_timestamp())
        .filter(R::PhoneNumber.is_in(owed.iter().map(|number| number.phone_number.as_str())))
        .exec(tx)
        .await?;
    Ok(())
}

/// The plan ends, before its account is closed. A month that was paid stays
/// paid. What the charge the account is past due on was to pay of its
/// numbers never was, so their paid time ends where that charge began, or
/// now. WeldCall's `phone-number-renewals` then keeps them from bought
/// credits, or pauses them.
pub(crate) async fn stop(
    tx: &impl ConnectionTrait,
    workspace: &Workspace,
    now: OffsetDateTime,
) -> Result<(), DbErr> {
    let open: Option<Option<String>> = billing_accounts::Entity::find()
        .select_only()
        .column(billing_accounts::Column::PastDuePaymentId)
        .filter(billing_accounts::Column::WorkspaceId.eq(&workspace.id))
        .into_tuple()
        .one(tx)
        .await?;
    let Some(row_id) = open.flatten() else {
        return Ok(());
    };
    let Some(meta) = billing_payments::Entity::find_by_id(row_id)
        .one(tx)
        .await?
        .map(ChargeRow::from)
        .and_then(|row| row.meta())
    else {
        return Ok(());
    };
    let Some(end) = meta.period_end.as_deref().and_then(parse_iso) else {
        return Ok(());
    };
    for number in &meta.numbers {
        let from = parse_iso(&number.from).map_or(now, |from| Ord::max(from, now));
        registry::Entity::update_many()
            .col_expr(R::PaidUntil, Expr::value(utc_timestamp(from)))
            .col_expr(R::UpdatedAt, Expr::current_timestamp())
            .filter(billed_of(workspace))
            .filter(R::VoipPhoneNumberId.eq(&number.id))
            .filter(R::PaidUntil.eq(utc_timestamp(end)))
            .exec(tx)
            .await?;
    }
    Ok(())
}

/// Charges the numbers the plan pays whose paid time ran out between
/// anchors, up to the next one: numbers paid with credits before, and those
/// of a plan that started again.
pub(crate) async fn charge_due(
    state: &BillingState,
    now: OffsetDateTime,
    report: &mut RenewalReport,
) -> BillingResult<()> {
    let references: Vec<String> = registry::Entity::find()
        .select_only()
        .column(R::ClerkOrgId)
        .distinct()
        .filter(billed())
        .filter(R::PaidUntil.lte(utc_timestamp(now)))
        .into_tuple()
        .all(&orm(&state.master))
        .await?;
    for reference in references {
        match charge_workspace(state, &reference, now).await {
            Ok(Some(outcome)) => {
                report.numbers_charged += 1;
                if outcome == Outcome::PastDue {
                    report.past_due += 1;
                }
            }
            Ok(None) => {}
            Err(error) => {
                tracing::error!(?error, workspace = %reference, "billing-renewals: phone numbers not charged");
                report.failed += 1;
            }
        }
    }
    Ok(())
}

/// [`charge_due`] for one workspace. Its charge is a small renewal: written
/// with the time it pays for, sent again when Mollie couldn't be reached,
/// past due when it is refused.
async fn charge_workspace(
    state: &BillingState,
    reference: &str,
    now: OffsetDateTime,
) -> BillingResult<Option<Outcome>> {
    let master = &state.master;
    let Some(workspace_id) = Workspace::load(master, reference).await?.map(|w| w.id) else {
        return Ok(None);
    };
    let mut tx = master.begin().await?;
    let Some(account) = Account::lock(&OrmConn::new(&mut tx), &workspace_id).await? else {
        return Ok(None);
    };
    let Some(workspace) = Workspace::lock(&OrmConn::new(&mut tx), &workspace_id).await? else {
        return Ok(None);
    };
    if !plan_pays(&workspace, &account, now) || account.past_due_payment_id.is_some() {
        return Ok(None);
    }
    // A renewal that is due bills them itself.
    let Some(end) = account.next_charge().filter(|end| *end > now) else {
        return Ok(None);
    };
    let month = (add_months_on_anchor(end, -1, account.anchor()), end);
    let owed = owed(&OrmConn::new(&mut tx), &workspace, month, now).await?;
    if owed.is_empty() {
        return Ok(None);
    }
    let Some(details) = details_for(state, &workspace).await? else {
        tracing::error!(workspace = %workspace_id, "billing-renewals: no billing details to invoice phone numbers");
        return Ok(None);
    };
    let vat = buyer::vat_for(state.http.as_ref(), &state.settings.seller, &details).await;
    let charge = Charge::new(CURRENCY, lines(&owed, end, details.language()), vat);
    let meta = meta_of(
        Purpose::Renewal,
        charge.clone(),
        (now, end),
        details,
        None,
        paid_by(&owed),
    );
    // The lock and the moved date keep a second run from charging again, so
    // the key only has to be its own.
    let key = format!("numbers:{workspace_id}:{}:{}", iso(end), generate_id("num"));
    let row = ChargeRow::create_in(&OrmConn::new(&mut tx), &workspace_id, &key, &meta).await?;
    mark_billed(&OrmConn::new(&mut tx), &owed, end).await?;
    tx.commit().await?;
    charge_row(state, &workspace_id, &row, &charge, now).await
}

#[cfg(test)]
mod tests {
    use time::macros::datetime;

    use super::*;

    const START: OffsetDateTime = datetime!(2026-12-14 10:00 UTC);
    const END: OffsetDateTime = datetime!(2027-01-14 10:00 UTC);

    #[test]
    fn an_anchor_bills_a_number_from_the_day_it_is_paid_until() {
        // Paid until the anchor: the whole month.
        assert_eq!(owed_by(310, START, (START, END), START), (START, 310));
        // Lapsed before it: the whole month, not the days before.
        let lapsed = datetime!(2026-12-01 0:00 UTC);
        assert_eq!(owed_by(310, lapsed, (START, END), START), (START, 310));
        // Paid with credits up to the 1st: 13 of the 31 days.
        let first = datetime!(2027-01-01 0:00 UTC);
        assert_eq!(owed_by(310, first, (START, END), START), (first, 130));
        // Paid past the month's end: nothing.
        let later = datetime!(2027-02-01 0:00 UTC);
        assert_eq!(owed_by(310, later, (START, END), START).1, 0);
    }

    #[test]
    fn a_lapsed_number_pays_from_today() {
        let now = datetime!(2027-01-01 0:05 UTC);
        let lapsed = datetime!(2026-12-20 0:00 UTC);
        assert_eq!(owed_by(310, lapsed, (START, END), now), (now, 130));
    }

    #[test]
    fn a_number_bought_now_costs_the_days_left_and_its_setup() {
        let billing = NumberBilling {
            payer: NumberPayer::Plan,
            has_payment_method: true,
            past_due: false,
            month: Some((START, END)),
        };
        let now = datetime!(2027-01-04 9:00 UTC);
        assert_eq!(billing.first_charge(310, 0, now), Some(100));
        assert_eq!(billing.first_charge(310, 250, now), Some(350));
        let credits = NumberBilling {
            payer: NumberPayer::Credits,
            month: None,
            ..billing
        };
        assert_eq!(credits.first_charge(310, 0, now), None);
    }

    #[test]
    fn a_number_is_a_line_of_its_own() {
        let owed = [
            Owed {
                phone_number: "+31201234567".to_owned(),
                id: "vpn_1".to_owned(),
                from: START,
                amount: 310,
                whole: true,
            },
            Owed {
                phone_number: "+31207654321".to_owned(),
                id: "vpn_2".to_owned(),
                from: datetime!(2027-01-01 0:00 UTC),
                amount: 130,
                whole: false,
            },
        ];
        let lines = lines(&owed, END, Language::EN);
        assert_eq!(lines.len(), 2);
        assert_eq!(lines[0].description, "Phone number +31201234567");
        assert_eq!(
            lines[1].description,
            "Phone number +31207654321, rest of the month"
        );
        assert_eq!(
            lines[1].period_start.as_deref().and_then(parse_iso),
            Some(owed[1].from)
        );
        assert!(lines.iter().all(|line| line.kind == LineKind::Addon
            && line.addon.as_deref() == Some(PHONE_NUMBER)
            && line.period_end.as_deref().and_then(parse_iso) == Some(END)));
    }
}
