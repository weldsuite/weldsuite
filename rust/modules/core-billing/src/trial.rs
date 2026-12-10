//! A new workspace's trial (ADR BILL-020). Where plan billing is on, a new
//! workspace has no plan and `paid_plan_required` set (onboarding), and the
//! platform shows nothing but its trial screen until a billing manager
//! starts a [`TRIAL_DAYS`]-day trial of a paid plan with a card. There is no
//! Free plan to start on.
//!
//! - **Starting it** (`POST /api/billing/trial`, [`checkout`]): a zero-amount
//!   first payment by card, as when a payment method is added, whose charge
//!   row names the plan, seats, cycle and seat price. The billing details are
//!   required, as at checkout: the first charge is invoiced to them.
//! - **Once Mollie confirms the card** ([`start`], when the payment settles):
//!   the plan runs as `trialing` for [`TRIAL_DAYS`] days, the card is the
//!   default mandate, the plan's credits are granted for the trial, and the
//!   account's next charge is the trial's end, so the renewal job makes the
//!   first charge then, for the plan, seats and cycle the trial has by then.
//! - **During the trial** ([`change_during_trial`]) plan, seats and cycle
//!   change at once and cost nothing; cancelling ends the plan when the
//!   trial ends.
//! - **No Free to fall back to:** `paid_plan_required` stays set, so a trial
//!   that is cancelled, or whose first charge fails past the grace period,
//!   ends with the 30 days before deletion of `engine::end_subscription`,
//!   and the platform's lock screen asks for a paid plan.

use http::StatusCode;
use sea_orm::ConnectionTrait;
use sea_orm::sea_query::Expr;
use sea_orm::{ColumnTrait, EntityTrait, QueryFilter};
use time::OffsetDateTime;
use weldsuite_db::{OrmConn, PgPool};
use weldsuite_kit::{ApiError, generate_id};
use weldsuite_mollie::Payment;
use weldsuite_ports::OutboundHttp;
use weldsuite_schema::master::workspaces;

use crate::account::{self, Account};
use crate::engine::{self, Actor, CheckoutAnswer, CheckoutInput};
use crate::period::{Cycle, anchor_day};
use crate::plans::Plan;
use crate::settle::{self, Settled};
use crate::store::{ChargeMeta, ChargeRow, Purpose};
use crate::workspace::{self, Workspace};
use crate::{BillingError, BillingResult, BillingState, buyer, credits, seats};

/// How long a trial runs before its first charge.
pub const TRIAL_DAYS: i64 = 14;

/// When a trial that starts at `start` ends: its first charge.
pub fn trial_end(start: OffsetDateTime) -> OffsetDateTime {
    start + time::Duration::days(TRIAL_DAYS)
}

/// `POST /api/billing/trial`: the hosted card checkout that starts the
/// workspace's trial of `input`'s plan, seats and cycle once paid (nothing:
/// it saves the card).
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
    let unit = engine::unit_for(&plan, input.cycle)?;
    engine::refuse_too_few_seats(state, master, &workspace, &plan, input.seats).await?;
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
    let charge = engine::empty_charge(&details.country);
    let meta = ChargeMeta {
        purpose: Purpose::Trial,
        charge: charge.clone(),
        plan_id: Some(plan.id.clone()),
        seats: Some(input.seats),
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
        vec!["creditcard".to_owned()],
    )
    .await?;
    tracing::info!(workspace = %workspace.id, row = %row.id, plan = %plan.id, seats = input.seats, "billing: trial checkout started");
    Ok(url)
}

/// The trial's card was confirmed (`paid_at`): start the trial, inside the
/// charge row's transaction. A second trial payment (two tabs) only saves
/// its card.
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
    let end = trial_end(paid_at);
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
            seats::seat_cap(plan, seat_count),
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
        seats::seat_cap(plan, seat_count),
    )
    .await;
    Ok(CheckoutAnswer::Changed {
        scheduled: false,
        effective_at: None,
        purchased_seats: seat_count,
    })
}

#[cfg(test)]
mod tests {
    use time::macros::datetime;

    use super::*;

    #[test]
    fn a_trial_ends_fourteen_days_after_it_starts() {
        assert_eq!(
            trial_end(datetime!(2026-12-10 09:30:00 UTC)),
            datetime!(2026-12-24 09:30:00 UTC)
        );
        // Across a month end, at the same time of day.
        assert_eq!(
            trial_end(datetime!(2026-12-25 23:00:00 UTC)),
            datetime!(2027-01-08 23:00:00 UTC)
        );
    }
}
