//! WeldReach inboxes on the plan's charge (ADR BILL-014): €8.00 each per
//! month, before VAT. Only a workspace with a paid plan on Mollie has them:
//!
//! - **On each anchor** the renewal job bills every live inbox for the coming
//!   month ([`inbox_line`], through the binary's [`crate::AddonSource`]), the
//!   plan's yearly months included.
//! - **An inbox added between anchors** is charged at once on the mandate for
//!   the rest of the month, today included ([`charge_inbox_added`]). A slot
//!   already paid this month is reused: delete an inbox and add another, and
//!   nothing more is charged before the anchor.
//! - **A deleted inbox** isn't refunded; the next anchor bills one fewer, as
//!   fewer seats do.
//!
//! A comped or partner-billed workspace isn't charged for inboxes; one on the
//! Free plan is refused (402 `PAID_PLAN_REQUIRED`).

use http::StatusCode;
use sea_orm::sea_query::extension::postgres as pg;
use sea_orm::sea_query::{Expr, Func};
use sea_orm::{
    ColumnTrait, Condition, ConnectionTrait, DbErr, EntityTrait, QueryFilter, QuerySelect,
};
use time::OffsetDateTime;
use weldsuite_db::{OrmConn, orm};
use weldsuite_kit::ApiError;
use weldsuite_mollie::PaymentStatus;
use weldsuite_schema::master::{billing_payments, workspace_app_access};

use crate::account::Account;
use crate::engine::{http_of, mark_applied, recurring_payment, unreachable};
use crate::lines::{Charge, Line, LineKind};
use crate::period::{add_months_on_anchor, iso, parse_iso, prorate};
use crate::plans::CURRENCY;
use crate::store::{ChargeMeta, ChargeRow, Purpose, status_of};
use crate::workspace::Workspace;
use crate::{BillingError, BillingResult, BillingState, Language, buyer};

/// `Line.addon` of an inbox line.
pub const WELDREACH_INBOX: &str = "weldreach_inbox";

/// €8.00 per inbox per month, before VAT (owner decision 2026-11-14; Global
/// charges $8.00 through Stripe).
pub const WELDREACH_INBOX_CENTS: i64 = 800;

/// `WeldReach inboxes`.
pub fn inbox_description(language: Language) -> &'static str {
    weldsuite_i18n::t(language.locale(), "billing.inboxes")
}

/// The renewal's line for `count` inboxes over `period` (anchor to anchor).
pub fn inbox_line(
    count: i64,
    period: (OffsetDateTime, OffsetDateTime),
    language: Language,
) -> Line {
    Line {
        kind: LineKind::Addon,
        description: inbox_description(language).to_owned(),
        quantity: count,
        unit_amount: WELDREACH_INBOX_CENTS,
        amount: count * WELDREACH_INBOX_CENTS,
        gross: None,
        period_start: Some(iso(period.0)),
        period_end: Some(iso(period.1)),
        plan_id: None,
        addon: Some(WELDREACH_INBOX.to_owned()),
    }
}

/// What adding an inbox did to the bill.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum InboxCharge {
    /// Charged for the rest of the month, on this charge row.
    Charged { charge_id: String },
    /// This month already pays for it (a slot freed by a deleted inbox).
    Covered,
    /// Comped, or billed by a partner: inboxes aren't charged.
    NotBilled,
}

/// What `GET /api/reach/billing/status` says about inbox billing.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct InboxBilling {
    /// `none` (never on a paid plan), `active`, `past_due`, or `canceled`
    /// (the plan ended: the inboxes are paused).
    pub status: &'static str,
    pub has_payment_method: bool,
    /// The next anchor, when the inboxes are next billed.
    pub period_end: Option<String>,
}

fn paid_plan_required() -> BillingError {
    ApiError::new(
        StatusCode::PAYMENT_REQUIRED,
        "PAID_PLAN_REQUIRED",
        "Inboxes are billed with your plan. Subscribe to a paid plan to add one.",
    )
    .into()
}

/// The workspace and its Mollie account, as stored (a plan that ended keeps
/// its account, without a next charge).
async fn load(
    state: &BillingState,
    workspace_id: &str,
) -> BillingResult<(Workspace, Option<Account>)> {
    let Some(workspace) = Workspace::load(&state.master, workspace_id).await? else {
        return Err(ApiError::not_found("Workspace", None).into());
    };
    let account = Account::load(&state.master, &workspace.id).await?;
    Ok((workspace, account))
}

/// The account of a subscription running now.
fn running(
    workspace: &Workspace,
    account: Option<Account>,
    now: OffsetDateTime,
) -> Option<Account> {
    account.filter(|a| a.next_charge_at.is_some() && workspace.has_running_subscription(now))
}

/// Inbox billing at a glance, for the WeldReach settings.
pub async fn inbox_billing(
    state: &BillingState,
    workspace_id: &str,
    now: OffsetDateTime,
) -> BillingResult<InboxBilling> {
    let (workspace, account) = load(state, workspace_id).await?;
    let free = workspace.is_partner() || workspace.comp_active(now);
    // A checkout started but never paid, or a payment method saved, leaves an
    // account too; only a plan that started sets the anchor (and its end
    // keeps it).
    let ever_paid = account.as_ref().is_some_and(|a| a.anchor_day.is_some());
    Ok(match running(&workspace, account, now) {
        Some(account) => InboxBilling {
            status: if account.past_due_payment_id.is_some() {
                "past_due"
            } else {
                "active"
            },
            has_payment_method: account.can_charge(),
            period_end: account.next_charge().map(iso),
        },
        None => InboxBilling {
            status: match (free, ever_paid) {
                (true, _) => "active",
                (false, true) => "canceled",
                (false, false) => "none",
            },
            has_payment_method: false,
            period_end: None,
        },
    })
}

/// Inboxes already paid for the month ending at `end`: the renewal's line and
/// the charges for inboxes added since, paid or under way. An inbox charge
/// counts only once Mollie has it: one written but never sent (refused, Mollie
/// down, the process stopped) paid for nothing. A renewal written but not sent
/// yet still counts, since the renewal job sends it.
async fn paid_inboxes(
    state: &BillingState,
    workspace_id: &str,
    end: OffsetDateTime,
) -> BillingResult<i64> {
    // Rows for this month: a renewal or an inbox charge says which period it
    // pays (`periodEnd`); a pay link repays a failed renewal with its lines.
    // Each line's own period is checked below.
    use billing_payments::Column as P;
    let rows: Vec<serde_json::Value> = billing_payments::Entity::find()
        .select_only()
        .column(P::Metadata)
        .filter(P::WorkspaceId.eq(workspace_id))
        .filter(P::Provider.eq("mollie"))
        .filter(P::Status.is_in(["succeeded", "processing"]))
        .filter(P::Metadata.is_not_null())
        .filter(
            Condition::any()
                .add(sea_orm::ExprTrait::ne(
                    Expr::from(Func::coalesce([Expr::col(P::Kind), Expr::val("")])),
                    "addon",
                ))
                .add(P::ProviderPaymentId.is_not_null()),
        )
        .filter(
            Condition::any()
                .add(sea_orm::ExprTrait::eq(
                    pg::PgExpr::cast_json_field(Expr::col(P::Metadata), "periodEnd"),
                    iso(end),
                ))
                .add(P::Kind.eq("pay_link")),
        )
        .into_tuple()
        .all(&orm(&state.master))
        .await?;
    Ok(rows
        .into_iter()
        .filter_map(|metadata| serde_json::from_value::<ChargeMeta>(metadata).ok())
        .flat_map(|meta| meta.charge.lines)
        .filter(|line| {
            line.addon.as_deref() == Some(WELDREACH_INBOX)
                && line.period_end.as_deref().and_then(parse_iso) == Some(end)
        })
        .map(|line| line.quantity)
        .sum())
}

/// An inbox is being added, `inboxes_after` live inboxes with it: charges
/// what this month doesn't pay for yet, for the rest of the month. `Err`
/// refuses the inbox (no paid plan, no payment method, a charge outstanding,
/// the mandate refused).
#[allow(clippy::too_many_lines)] // one charge, its metadata spelled out
pub async fn charge_inbox_added(
    state: &BillingState,
    workspace_id: &str,
    user_id: Option<&str>,
    mailbox_id: &str,
    inboxes_after: i64,
    now: OffsetDateTime,
) -> BillingResult<InboxCharge> {
    let (workspace, account) = load(state, workspace_id).await?;
    if workspace.is_partner() || workspace.comp_active(now) {
        return Ok(InboxCharge::NotBilled);
    }
    let Some(account) = running(&workspace, account, now) else {
        return Err(paid_plan_required());
    };
    if account.past_due_payment_id.is_some() {
        return Err(ApiError::new(
            StatusCode::PAYMENT_REQUIRED,
            "PAYMENT_OUTSTANDING",
            "A payment is outstanding. Pay it on the billing page, then add the inbox.",
        )
        .into());
    }
    if !account.can_charge() {
        return Err(ApiError::new(
            StatusCode::PAYMENT_REQUIRED,
            "PAYMENT_METHOD_REQUIRED",
            "A payment method is required before adding inboxes",
        )
        .into());
    }
    let Some(end) = account.next_charge() else {
        return Err(paid_plan_required());
    };
    let start = add_months_on_anchor(end, -1, account.anchor());
    let extra = inboxes_after - paid_inboxes(state, &workspace.id, end).await?;
    let per_inbox = prorate(WELDREACH_INBOX_CENTS, start, end, now);
    if extra <= 0 || per_inbox <= 0 {
        return Ok(InboxCharge::Covered);
    }
    let Some(details) = crate::renewals::details_for(state, &workspace).await? else {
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
    let description = weldsuite_i18n::t(language.locale(), "billing.inboxRestOfMonth");
    let charge = Charge::new(
        CURRENCY,
        vec![Line {
            kind: LineKind::Addon,
            description: description.to_owned(),
            quantity: extra,
            unit_amount: per_inbox,
            amount: extra * per_inbox,
            gross: None,
            period_start: Some(iso(now)),
            period_end: Some(iso(end)),
            plan_id: None,
            addon: Some(WELDREACH_INBOX.to_owned()),
        }],
        vat,
    );
    let meta = ChargeMeta {
        purpose: Purpose::Addon,
        charge: charge.clone(),
        plan_id: None,
        seats: None,
        cycle: None,
        unit_amount: Some(WELDREACH_INBOX_CENTS),
        period_start: Some(iso(now)),
        period_end: Some(iso(end)),
        settles: None,
        user_id: user_id.map(str::to_owned),
        language: Some(language.as_str().to_owned()),
        customer: Some(details),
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
        ad_source: None,
    };
    // One row per inbox: a retry of the same create reuses its payment.
    let row = ChargeRow::create(
        &state.master,
        &workspace.id,
        &format!("addon:{}:{WELDREACH_INBOX}:{mailbox_id}", workspace.id),
        &meta,
    )
    .await?;
    if row.provider_payment_id.is_none() {
        collect(state, &http, &account, &row, &charge, now, payment_refused).await?;
        tracing::info!(workspace = %workspace.id, row = %row.id, extra, per_inbox, "billing: inbox charged for the rest of the month");
    }
    Ok(InboxCharge::Charged { charge_id: row.id })
}

/// Charges `row`, an add-on's, on the mandate. The add-on is granted once
/// Mollie accepts the payment; a refusal, or a payment failed at once,
/// refuses it with `refused`. Whether this call granted it: Mollie's webhook
/// may have come first.
pub(crate) async fn collect(
    state: &BillingState,
    http: &weldsuite_ports::OutboundHttp,
    account: &Account,
    row: &ChargeRow,
    charge: &Charge,
    now: OffsetDateTime,
    refused: fn() -> BillingError,
) -> BillingResult<bool> {
    let payment = match recurring_payment(state, &state.master, http, account, row, charge).await {
        Ok(payment) => payment,
        Err(error) if error.is_refusal() => {
            tracing::warn!(%error, workspace = %row.workspace_id, "billing: mandate refused an add-on's charge");
            mark_unsent(state, &row.id, "failed", "The mandate refused the charge").await;
            return Err(refused());
        }
        Err(error) => {
            mark_unsent(state, &row.id, "canceled", "Mollie couldn't be reached").await;
            return Err(unreachable(error));
        }
    };
    if !payment.status.is_accepted() {
        // Failed at once: recorded, and the add-on isn't added.
        crate::settle::settle_payment(state, &payment, now).await?;
        return Err(refused());
    }
    // Granted now: a later failure (SEPA) makes the account past due.
    let mut granted = false;
    let mut tx = state.master.begin().await?;
    {
        let conn = OrmConn::new(&mut tx);
        let meta = ChargeRow::lock(&conn, &row.id)
            .await?
            .and_then(|row| row.meta());
        if let Some(meta) = meta.filter(|meta| meta.applied != Some(true)) {
            granted = true;
            if let Some(order) = &meta.extra {
                crate::extras::grant(&conn, &row.workspace_id, order).await?;
            }
        }
        mark_applied(&conn, &row.id).await?;
        if payment.status != PaymentStatus::Paid {
            ChargeRow::record(
                &conn,
                &row.id,
                status_of(&payment.status),
                &payment.details,
                None,
                None,
                0,
            )
            .await?;
        }
    }
    tx.commit().await?;
    if payment.status == PaymentStatus::Paid {
        crate::settle::settle_payment(state, &payment, now).await?;
    }
    Ok(granted)
}

/// WeldReach's app code (`workspace_app_access.app_code`).
const WELDREACH_APP: &str = "weldreach";

/// `update workspace_app_access set billing_status = $to, billing_status_at = now(),
/// updated_at = now()` on the workspace's WeldReach row.
fn set_billing_status(
    workspace_id: &str,
    to: &str,
) -> sea_orm::UpdateMany<workspace_app_access::Entity> {
    use workspace_app_access::Column as A;
    workspace_app_access::Entity::update_many()
        .col_expr(A::BillingStatus, Expr::value(to.to_owned()))
        .col_expr(A::BillingStatusAt, Expr::current_timestamp())
        .col_expr(A::UpdatedAt, Expr::current_timestamp())
        .filter(A::WorkspaceId.eq(workspace_id))
        .filter(A::AppCode.eq(WELDREACH_APP))
}

/// The plan ended: the workspace's inboxes pause (owner decision 2026-11-14).
/// While its WeldReach billing status is `canceled`, WeldReach sends nothing
/// and takes no new inbox, as on Global when the inbox subscription ends; the
/// inboxes themselves stay, unbilled, until a paid plan resumes them.
pub(crate) async fn pause_inboxes(
    tx: &impl ConnectionTrait,
    workspace_id: &str,
) -> Result<(), DbErr> {
    set_billing_status(workspace_id, "canceled")
        .filter(workspace_app_access::Column::BillingStatus.ne("canceled"))
        .exec(tx)
        .await?;
    Ok(())
}

/// A paid plan (or a comp) started: inboxes paused when the last one ended
/// send again.
pub(crate) async fn resume_inboxes_on(
    tx: &impl ConnectionTrait,
    workspace_id: &str,
) -> Result<(), DbErr> {
    set_billing_status(workspace_id, "active")
        .filter(workspace_app_access::Column::BillingStatus.eq("canceled"))
        .exec(tx)
        .await?;
    Ok(())
}

/// [`resume_inboxes_on`] for `weldsuite admin billing comp`, on its sqlx
/// transaction and with its `sqlx::Error` until the staff commands move to
/// the ORM.
pub async fn resume_inboxes(
    tx: &mut sqlx::PgConnection,
    workspace_id: &str,
) -> Result<(), sqlx::Error> {
    resume_inboxes_on(&OrmConn::new(tx), workspace_id)
        .await
        .map_err(crate::orm_bridge::sqlx_error)
}

/// An add-on's charge Mollie never took (it isn't added): kept for the
/// record, never a paid slot. Should Mollie have created the payment after
/// all (a timeout), its webhook still settles the row.
async fn mark_unsent(state: &BillingState, row_id: &str, status: &str, reason: &str) {
    use billing_payments::Column as P;
    if let Err(error) = billing_payments::Entity::update_many()
        .col_expr(P::Status, Expr::value(status.to_owned()))
        .col_expr(P::FailureMessage, Expr::value(reason.to_owned()))
        .col_expr(P::UpdatedAt, Expr::current_timestamp())
        .filter(P::Id.eq(row_id))
        .filter(P::ProviderPaymentId.is_null())
        .exec(&orm(&state.master))
        .await
    {
        tracing::error!(%error, row = row_id, "billing: unsent add-on charge not marked");
    }
}

fn payment_refused() -> BillingError {
    ApiError::new(
        StatusCode::PAYMENT_REQUIRED,
        "PAYMENT_FAILED",
        "Your payment method was refused. Update it on the billing page, then add the inbox.",
    )
    .into()
}

#[cfg(test)]
mod tests {
    use time::macros::datetime;

    use super::*;

    #[test]
    fn an_anchor_bills_every_inbox_for_the_month() {
        let line = inbox_line(
            3,
            (
                datetime!(2026-11-14 10:00 UTC),
                datetime!(2026-12-14 10:00 UTC),
            ),
            Language::parse(Some("nl")),
        );
        assert_eq!(line.kind, LineKind::Addon);
        assert_eq!(
            (line.quantity, line.unit_amount, line.amount),
            (3, 800, 2400)
        );
        assert_eq!(line.description, "WeldReach-inboxen");
        assert_eq!(line.addon.as_deref(), Some(WELDREACH_INBOX));
        assert_eq!(
            line.period_end.as_deref().and_then(parse_iso),
            Some(datetime!(2026-12-14 10:00 UTC))
        );
        assert_eq!(inbox_description(Language::EN), "WeldReach inboxes");
    }

    #[test]
    fn an_inbox_added_mid_month_pays_the_days_left() {
        // Day 11 of a 30-day month: 20 of 30 days, €5.33.
        let start = datetime!(2026-11-14 10:00 UTC);
        let end = datetime!(2026-12-14 10:00 UTC);
        assert_eq!(
            prorate(
                WELDREACH_INBOX_CENTS,
                start,
                end,
                datetime!(2026-11-24 09:00 UTC)
            ),
            533
        );
        // On the anchor's own day: the whole month; the last day: one day.
        assert_eq!(prorate(WELDREACH_INBOX_CENTS, start, end, start), 800);
        assert_eq!(
            prorate(
                WELDREACH_INBOX_CENTS,
                start,
                end,
                datetime!(2026-12-13 12:00 UTC)
            ),
            27
        );
    }
}
