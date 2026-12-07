//! The credit wallet's part in the renewal job (ADR BILL-018): the billing
//! owners' alerts, and auto top-up.
//!
//! - **Alerts.** A spend that takes the last plan token, or the last token,
//!   stamps `plan_tokens_alert_due_at` or `empty_alert_due_at` on the wallet
//!   (`weldsuite_core_domain::credits`; the earliest stamp is kept). Each run
//!   claims the stamps (clears them) and emails the billing owners if the
//!   wallet is still in that state: a top-up in between makes the alert
//!   moot. An empty wallet says it all, so a wallet due both gets only that
//!   email.
//! - **Auto top-up.** A wallet with auto top-up on and its balance under the
//!   threshold is topped up by its amount, at most once a day: a `credits`
//!   charge on the plan's mandate, keyed on the workspace and the day. The
//!   payment is a `credit_topup` payment, so the shared webhook grants its
//!   credits (`weldsuite-core-platform`'s top-up) and settles its charge
//!   here, which issues the invoice. A charge Mollie refuses, or no mandate
//!   or billing details to charge, turns auto top-up off
//!   (`auto_top_up_failed_at`) and emails the billing owners; a member turns
//!   it on again. A wallet waiting on an open auto top-up (a SEPA debit
//!   takes days) isn't topped up again.
//!
//! Only master is scanned; a tenant database is opened only for a workspace
//! with an email to send or a charge to make (its billing details).

use sea_orm::sea_query::{Expr, NullOrdering, Order, Query};
use sea_orm::{
    ColumnTrait, Condition, ConnectionTrait, DbErr, EntityTrait, QueryFilter, QueryOrder,
    QuerySelect, SelectExt,
};
use serde_json::json;
use time::{Duration, OffsetDateTime};
use weldsuite_core_domain::wallet::TOKEN_CENTS;
use weldsuite_db::{PgPool, orm};
use weldsuite_ports::OutboundHttp;
use weldsuite_schema::master::{billing_payments, workspace_credits};

use crate::account::Account;
use crate::engine::recurring_payment_with;
use crate::notify::{self, WalletMail, WalletMailKind};
use crate::plans::CURRENCY;
use crate::renewals::{RenewalReport, details_for};
use crate::store::ChargeRow;
use crate::top_up::{TopUpCharge, write_charge};
use crate::workspace::Workspace;
use crate::{BillingDetails, BillingError, BillingResult, BillingState, Language, settle};

use workspace_credits::Column as W;

/// At most this many wallets of each kind per run; the rest wait an hour.
const BATCH: u64 = 100;

/// How often auto top-up may charge a wallet.
const AUTO_TOP_UP_EVERY: Duration = Duration::DAY;

/// The start of an auto top-up charge's key: `auto_top_up:<workspace>:<day>`.
const AUTO_KEY: &str = "auto_top_up:";

// ── alerts ──────────────────────────────────────────────────────────────────

/// A wallet with an alert due: the workspace and the two stamps as read.
type DueAlerts = (String, Option<OffsetDateTime>, Option<OffsetDateTime>);

/// Emails the billing owners of each wallet with an alert due. One wallet's
/// error is logged and counted, and doesn't stop the others.
pub(crate) async fn send_alerts(
    state: &BillingState,
    report: &mut RenewalReport,
) -> BillingResult<()> {
    let due: Vec<DueAlerts> = workspace_credits::Entity::find()
        .select_only()
        .columns([W::WorkspaceId, W::PlanTokensAlertDueAt, W::EmptyAlertDueAt])
        .filter(
            Condition::any()
                .add(W::PlanTokensAlertDueAt.is_not_null())
                .add(W::EmptyAlertDueAt.is_not_null()),
        )
        .limit(BATCH)
        .into_tuple()
        .all(&orm(&state.master))
        .await?;
    for (workspace_id, plan_tokens, empty) in due {
        match alert(state, &workspace_id, plan_tokens, empty).await {
            Ok(true) => report.wallet_alerts += 1,
            Ok(false) => {}
            Err(error) => {
                tracing::error!(?error, workspace = %workspace_id, "billing-renewals: wallet alert not sent, the next run tries again");
                report.failed += 1;
            }
        }
    }
    Ok(())
}

/// Claims one wallet's alerts and sends the email they still call for;
/// `true` when it went out. An error comes before anything is sent, so the
/// stamps go back and the next run tries again.
async fn alert(
    state: &BillingState,
    workspace_id: &str,
    plan_tokens: Option<OffsetDateTime>,
    empty: Option<OffsetDateTime>,
) -> BillingResult<bool> {
    let master = &state.master;
    if !claim_alerts(master, workspace_id, plan_tokens, empty).await? {
        return Ok(false);
    }
    let sent = mail_alert(state, workspace_id, plan_tokens.is_some(), empty.is_some()).await;
    if sent.is_err()
        && let Err(error) = restore_alerts(master, workspace_id, plan_tokens, empty).await
    {
        tracing::error!(?error, workspace = %workspace_id, "billing-renewals: wallet alert stamps not put back");
    }
    sent
}

/// Sends the email the claimed alerts still call for, as the wallet now
/// stands; `true` when it went out.
async fn mail_alert(
    state: &BillingState,
    workspace_id: &str,
    plan_due: bool,
    empty_due: bool,
) -> BillingResult<bool> {
    let wallet: Option<(i32, i32)> = workspace_credits::Entity::find()
        .select_only()
        .columns([W::CurrentBalance, W::PlanTokens])
        .filter(W::WorkspaceId.eq(workspace_id))
        .into_tuple()
        .one(&orm(&state.master))
        .await?;
    let kind = wallet.and_then(|(balance, plan)| {
        alert_for(empty_due, plan_due, i64::from(balance), i64::from(plan))
    });
    let Some(kind) = kind else {
        return Ok(false);
    };
    wallet_mail(state, workspace_id, kind, None, None).await
}

/// Puts claimed stamps back, where no spend has stamped the wallet again
/// since.
async fn restore_alerts(
    master: &PgPool,
    workspace_id: &str,
    plan_tokens: Option<OffsetDateTime>,
    empty: Option<OffsetDateTime>,
) -> Result<(), DbErr> {
    for (column, stamp) in [
        (W::PlanTokensAlertDueAt, plan_tokens),
        (W::EmptyAlertDueAt, empty),
    ] {
        let Some(at) = stamp else { continue };
        workspace_credits::Entity::update_many()
            .col_expr(column, Expr::value(Some(at)))
            .filter(W::WorkspaceId.eq(workspace_id))
            .filter(column.is_null())
            .exec(&orm(master))
            .await?;
    }
    Ok(())
}

/// Clears the stamps as read: `false` when another run took them, or a
/// spend stamped another meanwhile (the next run sends that).
async fn claim_alerts(
    master: &PgPool,
    workspace_id: &str,
    plan_tokens: Option<OffsetDateTime>,
    empty: Option<OffsetDateTime>,
) -> Result<bool, DbErr> {
    let claimed = workspace_credits::Entity::update_many()
        .col_expr(
            W::PlanTokensAlertDueAt,
            Expr::value(Option::<OffsetDateTime>::None),
        )
        .col_expr(
            W::EmptyAlertDueAt,
            Expr::value(Option::<OffsetDateTime>::None),
        )
        .filter(W::WorkspaceId.eq(workspace_id))
        .filter(same(W::PlanTokensAlertDueAt, plan_tokens))
        .filter(same(W::EmptyAlertDueAt, empty))
        .exec(&orm(master))
        .await?;
    Ok(claimed.rows_affected == 1)
}

/// `column = $value`, or `column is null`.
fn same(column: W, value: Option<OffsetDateTime>) -> Condition {
    match value {
        Some(at) => Condition::all().add(column.eq(at)),
        None => Condition::all().add(column.is_null()),
    }
}

/// The email the claimed stamps still call for, as the wallet now stands:
/// none once a top-up came in between, and an empty wallet over plan tokens
/// used up.
fn alert_for(
    empty_due: bool,
    plan_due: bool,
    balance: i64,
    plan_tokens: i64,
) -> Option<WalletMailKind> {
    if empty_due && balance <= 0 {
        return Some(WalletMailKind::Empty);
    }
    if plan_due && plan_tokens <= 0 {
        return Some(if balance <= 0 {
            WalletMailKind::Empty
        } else {
            WalletMailKind::PlanUsed
        });
    }
    None
}

/// Builds and sends a wallet email to the billing owners; `true` when it
/// went out.
async fn wallet_mail(
    state: &BillingState,
    workspace_id: &str,
    kind: WalletMailKind,
    credits: Option<i64>,
    renews_at: Option<OffsetDateTime>,
) -> BillingResult<bool> {
    let master = &state.master;
    let Some(workspace) = Workspace::load(master, workspace_id).await? else {
        return Ok(false);
    };
    let details = details_for(state, &workspace).await?;
    let language = details
        .as_ref()
        .map_or(Language::EN, BillingDetails::language);
    let recipients = notify::recipients(
        master,
        workspace_id,
        details.as_ref().and_then(|d| d.email.as_deref()),
    )
    .await?;
    let renews_on = if renews_at.is_some() {
        renews_at.map(|at| notify::date_text(at, language))
    } else if kind == WalletMailKind::PlanUsed {
        let period_end: Option<OffsetDateTime> = workspace_credits::Entity::find()
            .select_only()
            .column(W::PeriodEnd)
            .filter(W::WorkspaceId.eq(workspace_id))
            .into_tuple()
            .one(&orm(master))
            .await?;
        period_end.map(|at| notify::date_text(at, language))
    } else {
        None
    };
    let mail = WalletMail {
        kind,
        workspace_id: workspace.id.clone(),
        workspace_name: workspace.name.clone(),
        recipients,
        language,
        renews_on,
        credits: credits.map(|credits| notify::credits_text(credits, language)),
        billing_url: state.settings.return_url.clone(),
    };
    Ok(notify::send_wallet(state.mailer.as_ref(), &mail).await)
}

// ── auto top-up ─────────────────────────────────────────────────────────────

/// What one wallet's auto top-up did.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum AutoTopUp {
    /// Charged on the mandate; the webhook grants and invoices it.
    Started,
    /// Refused, or nothing to charge: turned off, the owners emailed.
    Failed,
    /// Not due after all, or another run took it.
    Skipped,
}

/// Tops up each wallet that is due.
pub(crate) async fn run_auto_top_ups(
    state: &BillingState,
    now: OffsetDateTime,
    report: &mut RenewalReport,
) -> BillingResult<()> {
    let Some(http) = state.http.clone() else {
        return Ok(());
    };
    let due: Vec<String> = workspace_credits::Entity::find()
        .select_only()
        .column(W::WorkspaceId)
        .filter(W::AutoTopUpEnabled.eq(true))
        .filter(sea_orm::ExprTrait::lt(
            Expr::col(W::CurrentBalance),
            Expr::col(W::AutoTopUpThreshold),
        ))
        .filter(
            Condition::any()
                .add(W::AutoTopUpAt.is_null())
                .add(W::AutoTopUpAt.lte(now - AUTO_TOP_UP_EVERY)),
        )
        .filter(no_open_auto_charge())
        // A wallet's first top-up comes first, then the longest waiting.
        .order_by_with_nulls(W::AutoTopUpAt, Order::Asc, NullOrdering::First)
        .limit(BATCH)
        .into_tuple()
        .all(&orm(&state.master))
        .await?;
    for workspace_id in due {
        match top_up(state, &http, &workspace_id, now).await {
            Ok(AutoTopUp::Started) => report.auto_top_ups += 1,
            Ok(AutoTopUp::Failed) => report.auto_top_ups_failed += 1,
            Ok(AutoTopUp::Skipped) => {}
            Err(error) => {
                tracing::error!(?error, workspace = %workspace_id, "billing-renewals: auto top-up not charged, the next run tries again");
                report.failed += 1;
            }
        }
    }
    Ok(())
}

/// Whether a wallet is due an auto top-up at `now`.
fn auto_top_up_due(wallet: &workspace_credits::Model, now: OffsetDateTime) -> bool {
    wallet.auto_top_up_enabled
        && wallet.current_balance < wallet.auto_top_up_threshold
        && wallet
            .auto_top_up_at
            .is_none_or(|at| at <= now - AUTO_TOP_UP_EVERY)
}

/// The key of the workspace's auto top-up charge on `now`'s day.
fn auto_key(workspace_id: &str, now: OffsetDateTime) -> String {
    format!("{AUTO_KEY}{workspace_id}:{}", now.date())
}

/// One wallet's auto top-up.
async fn top_up(
    state: &BillingState,
    http: &OutboundHttp,
    workspace_id: &str,
    now: OffsetDateTime,
) -> BillingResult<AutoTopUp> {
    let master = &state.master;
    let Some(wallet) = workspace_credits::Entity::find()
        .filter(W::WorkspaceId.eq(workspace_id))
        .one(&orm(master))
        .await?
    else {
        return Ok(AutoTopUp::Skipped);
    };
    if !auto_top_up_due(&wallet, now) || open_auto_charge(master, workspace_id).await? {
        return Ok(AutoTopUp::Skipped);
    }
    let last = wallet.auto_top_up_at;
    if !claim_auto_top_up(master, workspace_id, last, now).await? {
        return Ok(AutoTopUp::Skipped);
    }
    let amount = i64::from(wallet.auto_top_up_amount);
    let Some(workspace) = Workspace::load(master, workspace_id).await? else {
        return Ok(AutoTopUp::Skipped);
    };
    if workspace.is_partner() {
        // A partner workspace's billing is its partner's (`PARTNER_MANAGED`).
        turn_off(&orm(master), workspace_id, now).await?;
        tracing::warn!(
            workspace = workspace_id,
            "billing-renewals: auto top-up of a partner workspace turned off"
        );
        return Ok(AutoTopUp::Skipped);
    }
    let account = Account::load(master, workspace_id)
        .await?
        .filter(Account::can_charge);
    let details = details_for(state, &workspace).await?;
    let (Some(account), Some(details)) = (account, details) else {
        return fail(
            state,
            workspace_id,
            amount,
            now,
            "no payment method or billing details",
        )
        .await;
    };
    // A charge an earlier run wrote but couldn't send is sent again as the
    // same payment (its id is Mollie's idempotency key).
    let row = if let Some(unsent) = unsent_auto_charge(master, workspace_id).await? {
        unsent
    } else {
        let key = auto_key(workspace_id, now);
        let charge = TopUpCharge {
            credits: amount,
            net: amount.saturating_mul(TOKEN_CENTS),
            currency: CURRENCY,
            key: &key,
            user_id: None,
            auto: true,
        };
        write_charge(state, workspace_id, details, &charge).await?
    };
    let Some(meta) = row.meta() else {
        return Ok(AutoTopUp::Skipped);
    };
    let credits = meta.credits.unwrap_or(amount);
    let metadata = json!({
        "kind": "credit_topup",
        "workspaceId": workspace_id,
        "credits": credits,
        "billingChargeId": row.id,
        "autoTopUp": true,
    });
    match recurring_payment_with(state, master, http, &account, &row, &meta.charge, metadata).await
    {
        // Refused at once: settling it turns auto top-up off and emails (the
        // webhook then finds it settled).
        Ok(payment) if payment.status.is_final_failure() => {
            settle::settle_payment(state, &payment, now).await?;
            Ok(AutoTopUp::Failed)
        }
        Ok(payment) => {
            tracing::info!(workspace = workspace_id, payment = %payment.id, credits, "billing-renewals: auto top-up charged");
            Ok(AutoTopUp::Started)
        }
        Err(error) if error.is_refusal() => {
            let reason = error.to_string();
            refuse(master, &row.id, &reason).await?;
            fail(state, workspace_id, credits, now, &reason).await
        }
        Err(error) => {
            // Mollie unreachable: the row stays unsent, and the next run
            // sends it again.
            release_claim(master, workspace_id, last, now).await?;
            Err(BillingError::internal(
                "Failed to charge the auto top-up",
                error,
            ))
        }
    }
}

/// The sweep's `not exists` on [`open_auto_charge`]: a wallet waiting on an
/// open auto top-up (a SEPA debit takes days) takes no place in the batch.
fn no_open_auto_charge() -> Expr {
    use billing_payments::Column as P;
    use sea_orm::ExprTrait as _;
    let open = Query::select()
        .expr(Expr::val(1))
        .from(billing_payments::Entity)
        .and_where(
            Expr::col((billing_payments::Entity, P::WorkspaceId))
                .equals((workspace_credits::Entity, W::WorkspaceId)),
        )
        .and_where(P::Provider.eq("mollie"))
        .and_where(P::Kind.eq("credits"))
        .and_where(P::Status.eq("processing"))
        .and_where(P::ProviderPaymentId.is_not_null())
        .and_where(P::IdempotencyKey.starts_with(AUTO_KEY))
        .to_owned();
    Expr::exists(open).not()
}

/// An auto top-up charge of the workspace's that Mollie hasn't settled yet.
async fn open_auto_charge(master: &PgPool, workspace_id: &str) -> Result<bool, DbErr> {
    use billing_payments::Column as P;
    billing_payments::Entity::find()
        .filter(P::WorkspaceId.eq(workspace_id))
        .filter(P::Provider.eq("mollie"))
        .filter(P::Kind.eq("credits"))
        .filter(P::Status.eq("processing"))
        .filter(P::ProviderPaymentId.is_not_null())
        .filter(P::IdempotencyKey.starts_with(AUTO_KEY))
        .exists(&orm(master))
        .await
}

/// An auto top-up charge of the workspace's written but never sent.
async fn unsent_auto_charge(
    master: &PgPool,
    workspace_id: &str,
) -> Result<Option<ChargeRow>, DbErr> {
    use billing_payments::Column as P;
    let row = billing_payments::Entity::find()
        .filter(P::WorkspaceId.eq(workspace_id))
        .filter(P::Provider.eq("mollie"))
        .filter(P::Kind.eq("credits"))
        .filter(P::Status.eq("processing"))
        .filter(P::ProviderPaymentId.is_null())
        .filter(P::IdempotencyKey.starts_with(format!("{AUTO_KEY}{workspace_id}:")))
        .order_by_desc(P::CreatedAt)
        .one(&orm(master))
        .await?;
    Ok(row.map(ChargeRow::from))
}

/// Claims the wallet's top-up for this run (`auto_top_up_at = now`), on the
/// value read: `false` when another run took it.
async fn claim_auto_top_up(
    master: &PgPool,
    workspace_id: &str,
    last: Option<OffsetDateTime>,
    now: OffsetDateTime,
) -> Result<bool, DbErr> {
    let claimed = workspace_credits::Entity::update_many()
        .col_expr(W::AutoTopUpAt, Expr::value(Some(now)))
        .filter(W::WorkspaceId.eq(workspace_id))
        .filter(W::AutoTopUpEnabled.eq(true))
        .filter(same(W::AutoTopUpAt, last))
        .exec(&orm(master))
        .await?;
    Ok(claimed.rows_affected == 1)
}

/// Gives a claim back when Mollie couldn't be reached.
async fn release_claim(
    master: &PgPool,
    workspace_id: &str,
    last: Option<OffsetDateTime>,
    now: OffsetDateTime,
) -> Result<(), DbErr> {
    workspace_credits::Entity::update_many()
        .col_expr(W::AutoTopUpAt, Expr::value(last))
        .filter(W::WorkspaceId.eq(workspace_id))
        .filter(W::AutoTopUpAt.eq(now))
        .exec(&orm(master))
        .await?;
    Ok(())
}

/// A charge Mollie refused before it became a payment.
async fn refuse(master: &PgPool, row_id: &str, reason: &str) -> Result<(), DbErr> {
    use billing_payments::Column as P;
    billing_payments::Entity::update_many()
        .col_expr(P::Status, Expr::value("failed"))
        .col_expr(P::FailureMessage, Expr::value(reason.to_owned()))
        .col_expr(P::UpdatedAt, Expr::current_timestamp())
        .filter(P::Id.eq(row_id))
        .exec(&orm(master))
        .await?;
    Ok(())
}

/// Turns auto top-up off as failed and emails the billing owners.
async fn fail(
    state: &BillingState,
    workspace_id: &str,
    credits: i64,
    now: OffsetDateTime,
    reason: &str,
) -> BillingResult<AutoTopUp> {
    tracing::warn!(
        workspace = workspace_id,
        reason,
        "billing-renewals: auto top-up failed, turned off"
    );
    turn_off(&orm(&state.master), workspace_id, now).await?;
    wallet_mail(
        state,
        workspace_id,
        WalletMailKind::AutoTopUpFailed,
        Some(credits),
        None,
    )
    .await?;
    Ok(AutoTopUp::Failed)
}

/// Auto top-up off, failed at `now`; a member turns it on again.
pub(crate) async fn turn_off(
    db: &impl ConnectionTrait,
    workspace_id: &str,
    now: OffsetDateTime,
) -> Result<(), DbErr> {
    workspace_credits::Entity::update_many()
        .col_expr(W::AutoTopUpEnabled, Expr::value(false))
        .col_expr(W::AutoTopUpFailedAt, Expr::value(Some(now)))
        .col_expr(W::UpdatedAt, Expr::current_timestamp())
        .filter(W::WorkspaceId.eq(workspace_id))
        .exec(db)
        .await?;
    Ok(())
}

/// The billing owners' email after Mollie failed an auto top-up (settled by
/// the webhook, or at once by the run).
pub(crate) async fn notify_auto_top_up_failed(
    state: &BillingState,
    workspace_id: &str,
    credits: i64,
) {
    if let Err(error) = wallet_mail(
        state,
        workspace_id,
        WalletMailKind::AutoTopUpFailed,
        Some(credits),
        None,
    )
    .await
    {
        tracing::error!(
            ?error,
            workspace = workspace_id,
            "billing: auto top-up failure email not built"
        );
    }
}

/// The billing owners' email when the credits bought won't cover the
/// renewal of the workspace's phone numbers (`credits` in all, on `renews_at`).
/// `true` when it went out.
pub async fn send_numbers_renewal(
    state: &BillingState,
    workspace_id: &str,
    credits: i64,
    renews_at: OffsetDateTime,
) -> BillingResult<bool> {
    wallet_mail(
        state,
        workspace_id,
        WalletMailKind::NumbersRenewal,
        Some(credits),
        Some(renews_at),
    )
    .await
}

#[cfg(test)]
mod tests {
    use time::macros::datetime;

    use super::*;

    #[test]
    fn an_alert_is_sent_only_while_the_wallet_is_still_that_way() {
        use WalletMailKind::{Empty, PlanUsed};
        assert_eq!(alert_for(true, false, 0, 0), Some(Empty));
        // Topped up since: nothing to say.
        assert_eq!(alert_for(true, false, 250, 0), None);
        assert_eq!(alert_for(false, true, 250, 0), Some(PlanUsed));
        // New plan tokens since (a renewal): nothing.
        assert_eq!(alert_for(false, true, 250, 100), None);
        // Both due, or the plan tokens gone with the rest: only "empty".
        assert_eq!(alert_for(true, true, 0, 0), Some(Empty));
        assert_eq!(alert_for(false, true, 0, 0), Some(Empty));
        assert_eq!(alert_for(false, false, 0, 0), None);
    }

    fn wallet(
        enabled: bool,
        balance: i32,
        last: Option<OffsetDateTime>,
    ) -> workspace_credits::Model {
        let now = datetime!(2027-03-01 09:00:00 UTC);
        workspace_credits::Model {
            id: "wcr_1".to_owned(),
            workspace_id: "ws_1".to_owned(),
            current_balance: balance,
            plan_credits: 0,
            subscribed_credits: 0,
            monthly_allocation: 0,
            stripe_credits_item_id: None,
            stripe_credits_price_id: None,
            rolled_over_credits: 0,
            rollover_cap: None,
            period_start: now,
            period_end: now,
            last_reset_at: None,
            created_at: now,
            updated_at: now,
            plan_tokens: 0,
            ai_millitokens: 0,
            auto_top_up_enabled: enabled,
            auto_top_up_threshold: 1_000,
            auto_top_up_amount: 5_000,
            auto_top_up_at: last,
            auto_top_up_failed_at: None,
            plan_tokens_alert_due_at: None,
            empty_alert_due_at: None,
        }
    }

    #[test]
    fn auto_top_up_runs_under_the_threshold_at_most_once_a_day() {
        let now = datetime!(2027-03-02 10:00:00 UTC);
        assert!(auto_top_up_due(&wallet(true, 999, None), now));
        assert!(!auto_top_up_due(&wallet(false, 999, None), now), "off");
        assert!(
            !auto_top_up_due(&wallet(true, 1_000, None), now),
            "at the threshold"
        );
        let yesterday = Some(datetime!(2027-03-01 10:00:00 UTC));
        assert!(auto_top_up_due(&wallet(true, 0, yesterday), now));
        let this_morning = Some(datetime!(2027-03-02 08:00:00 UTC));
        assert!(!auto_top_up_due(&wallet(true, 0, this_morning), now));
        assert_eq!(auto_key("ws_1", now), "auto_top_up:ws_1:2027-03-02");
    }
}
