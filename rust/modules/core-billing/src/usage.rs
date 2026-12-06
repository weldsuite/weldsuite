//! The usage meters' warnings in the renewal job (ADR BILL-017).
//!
//! A use that takes a meter to 80% or 100% of what the plan includes this
//! month stamps `warn_80_due_at` or `warn_100_due_at` on its `usage_meters`
//! row (`weldsuite_core_domain::meters`), unless that month's warning went out
//! already. Each run claims the stamps (clears them) and emails the billing
//! owners: the 100% email says it all, so a row due both gets only that one,
//! and a stamp from a month that has ended is dropped (the meter started again
//! from zero). A sent warning sets `warned_80_at` / `warned_100_at`, so each
//! goes out once a month.
//!
//! Only master is scanned; a tenant database is opened only for a workspace
//! with an email to send (its billing details: language and address).

use sea_orm::sea_query::Expr;
use sea_orm::{ColumnTrait, Condition, DbErr, EntityTrait, QueryFilter, QuerySelect};
use time::OffsetDateTime;
use weldsuite_core_domain::meters::{self, Meter, MeterContext};
use weldsuite_core_domain::wallet::calendar_month;
use weldsuite_db::{PgPool, orm};
use weldsuite_schema::master::usage_meters;

use crate::notify::{self, UsageMail};
use crate::renewals::{RenewalReport, details_for};
use crate::workspace::Workspace;
use crate::{BillingDetails, BillingResult, BillingState, Language};

use usage_meters::Column as U;

/// At most this many rows per run; the rest wait an hour.
const BATCH: u64 = 100;

/// A row with a warning due, as read: workspace, meter, month, what it
/// counted, and the two stamps.
type DueWarning = (
    String,
    String,
    String,
    i64,
    Option<OffsetDateTime>,
    Option<OffsetDateTime>,
);

/// What a claimed row still calls for.
struct Warning<'a> {
    workspace_id: &'a str,
    meter: Meter,
    used: i64,
    full: bool,
}

/// Emails the billing owners of each meter with a warning due. One row's
/// error is logged and counted, and doesn't stop the others.
pub(crate) async fn send_warnings(
    state: &BillingState,
    now: OffsetDateTime,
    report: &mut RenewalReport,
) -> BillingResult<()> {
    let due: Vec<DueWarning> = usage_meters::Entity::find()
        .select_only()
        .columns([
            U::WorkspaceId,
            U::Meter,
            U::Period,
            U::Used,
            U::Warn80DueAt,
            U::Warn100DueAt,
        ])
        .filter(
            Condition::any()
                .add(U::Warn80DueAt.is_not_null())
                .add(U::Warn100DueAt.is_not_null()),
        )
        .limit(BATCH)
        .into_tuple()
        .all(&orm(&state.master))
        .await?;
    for row in &due {
        match warn(state, now, row).await {
            Ok(true) => report.usage_warnings += 1,
            Ok(false) => {}
            Err(error) => {
                tracing::error!(?error, workspace = %row.0, meter = %row.1, "billing-renewals: usage warning not sent, the next run tries again");
                report.failed += 1;
            }
        }
    }
    Ok(())
}

/// Claims one row's warnings and sends the email they still call for; `true`
/// when it went out. An error comes before anything is sent, so the stamps go
/// back and the next run tries again.
async fn warn(state: &BillingState, now: OffsetDateTime, row: &DueWarning) -> BillingResult<bool> {
    let (workspace_id, meter_key, period, used, near, full) = row;
    let master = &state.master;
    if !claim(master, workspace_id, meter_key, period, *near, *full).await? {
        return Ok(false);
    }
    // A month that has ended started again from zero; a meter the engine no
    // longer knows has nothing to say.
    let Some(meter) = Meter::parse(meter_key).filter(|_| *period == meters::period_of(now)) else {
        return Ok(false);
    };
    let warning = Warning {
        workspace_id,
        meter,
        used: *used,
        full: full.is_some(),
    };
    let sent = mail_warning(state, now, &warning).await;
    match sent {
        Ok(true) => {
            if let Err(error) =
                mark_warned(master, workspace_id, meter_key, period, warning.full, now).await
            {
                // Sent all the same: the month's warning can't be stamped again
                // until the next crossing, which this run's claim rules out.
                tracing::error!(?error, workspace = %workspace_id, meter = %meter_key, "billing-renewals: usage warning sent but not marked");
            }
        }
        Ok(false) => {}
        Err(_) => {
            if let Err(error) = restore(master, workspace_id, meter_key, period, *near, *full).await
            {
                tracing::error!(?error, workspace = %workspace_id, meter = %meter_key, "billing-renewals: usage warning stamps not put back");
            }
        }
    }
    sent
}

/// Builds and sends the warning to the billing owners, as the plan now
/// stands; `true` when it went out. None for a meter the plan no longer
/// limits.
async fn mail_warning(
    state: &BillingState,
    now: OffsetDateTime,
    warning: &Warning<'_>,
) -> BillingResult<bool> {
    let master = &state.master;
    let plan = meters::meter_plan(MeterContext::new(master, None), warning.workspace_id).await?;
    let Some(limit) = plan
        .limit(warning.meter)
        .filter(|limit| limit.allowance > 0)
    else {
        return Ok(false);
    };
    let Some(workspace) = Workspace::load(master, warning.workspace_id).await? else {
        return Ok(false);
    };
    let details = details_for(state, &workspace).await?;
    let language = details
        .as_ref()
        .map_or(Language::EN, BillingDetails::language);
    let recipients = notify::recipients(
        master,
        &workspace.id,
        details.as_ref().and_then(|d| d.email.as_deref()),
    )
    .await?;
    let (_, resets_at) = calendar_month(now);
    let mail = UsageMail {
        workspace_id: workspace.id.clone(),
        workspace_name: workspace.name.clone(),
        recipients,
        language,
        meter: warning.meter.key().to_owned(),
        full: warning.full,
        stops: !plan.spends,
        used: notify::count_text(warning.used, language),
        allowance: notify::count_text(limit.allowance, language),
        resets_on: notify::date_text(resets_at, language),
        billing_url: state.settings.return_url.clone(),
    };
    Ok(notify::send_usage(state.mailer.as_ref(), &mail).await)
}

/// The row of one workspace, meter and month.
fn row_of(workspace_id: &str, meter: &str, period: &str) -> Condition {
    Condition::all()
        .add(U::WorkspaceId.eq(workspace_id))
        .add(U::Meter.eq(meter))
        .add(U::Period.eq(period))
}

/// `column = $value`, or `column is null`.
fn same(column: U, value: Option<OffsetDateTime>) -> Condition {
    match value {
        Some(at) => Condition::all().add(column.eq(at)),
        None => Condition::all().add(column.is_null()),
    }
}

/// Clears the stamps as read: `false` when another run took them, or a use
/// stamped another meanwhile (the next run sends that).
async fn claim(
    master: &PgPool,
    workspace_id: &str,
    meter: &str,
    period: &str,
    near: Option<OffsetDateTime>,
    full: Option<OffsetDateTime>,
) -> Result<bool, DbErr> {
    let claimed = usage_meters::Entity::update_many()
        .col_expr(U::Warn80DueAt, Expr::value(Option::<OffsetDateTime>::None))
        .col_expr(U::Warn100DueAt, Expr::value(Option::<OffsetDateTime>::None))
        .filter(row_of(workspace_id, meter, period))
        .filter(same(U::Warn80DueAt, near))
        .filter(same(U::Warn100DueAt, full))
        .exec(&orm(master))
        .await?;
    Ok(claimed.rows_affected == 1)
}

/// Puts claimed stamps back, where no use has stamped the row again since.
async fn restore(
    master: &PgPool,
    workspace_id: &str,
    meter: &str,
    period: &str,
    near: Option<OffsetDateTime>,
    full: Option<OffsetDateTime>,
) -> Result<(), DbErr> {
    for (column, stamp) in [(U::Warn80DueAt, near), (U::Warn100DueAt, full)] {
        let Some(at) = stamp else { continue };
        usage_meters::Entity::update_many()
            .col_expr(column, Expr::value(Some(at)))
            .filter(row_of(workspace_id, meter, period))
            .filter(column.is_null())
            .exec(&orm(master))
            .await?;
    }
    Ok(())
}

/// Records the month's warning as sent: the 100% one covers the 80% one too.
async fn mark_warned(
    master: &PgPool,
    workspace_id: &str,
    meter: &str,
    period: &str,
    full: bool,
    now: OffsetDateTime,
) -> Result<(), DbErr> {
    let columns: &[U] = if full {
        &[U::Warned80At, U::Warned100At]
    } else {
        &[U::Warned80At]
    };
    for column in columns {
        usage_meters::Entity::update_many()
            .col_expr(*column, Expr::value(Some(now)))
            .filter(row_of(workspace_id, meter, period))
            .filter(column.is_null())
            .exec(&orm(master))
            .await?;
    }
    Ok(())
}
