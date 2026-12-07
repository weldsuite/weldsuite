//! The monthly billing of bought phone numbers (ADR CALL-012, BILL-019): the
//! cron job `phone-number-renewals` charges each number's month from the
//! bought tokens, pauses a number the tokens don't cover, and finds the
//! workspaces to warn before the month turns. Only the master database is
//! read: no tenant is opened.

use sea_orm::sea_query::Expr;
use sea_orm::{ColumnTrait, Condition, EntityTrait, Order, QueryFilter, QueryOrder, QuerySelect};
use serde_json::{Value, json};
use time::{Duration, PrimitiveDateTime};
use weldsuite_core_domain::credits::{
    Consumed, LedgerEntry, open_wallet, purchase_credits, resolve_internal_workspace_id,
};
use weldsuite_db::{PgPool, orm};
use weldsuite_schema::master::phone_number_registry as registry;

use crate::didww_support::{PROVIDER, next_month, year_month};

/// The most numbers one run charges; the rest wait for the next run.
const BATCH: u64 = 500;

/// How long before the month turns the billing owners are warned.
const REMINDER_LEAD: Duration = Duration::days(3);

/// What one charging run did.
#[derive(Debug, Default, Clone, Copy, PartialEq, Eq)]
pub struct Report {
    /// Numbers whose month was charged.
    pub charged: u32,
    /// Numbers paused (or kept paused) because the bought tokens fell short.
    pub paused: u32,
    /// Numbers left for the next run: no workspace found, or a failed charge.
    pub skipped: u32,
}

impl Report {
    #[must_use]
    pub fn to_json(self) -> Value {
        json!({ "charged": self.charged, "paused": self.paused, "skipped": self.skipped })
    }
}

/// A workspace whose bought tokens won't cover the month ahead.
#[derive(Debug, Clone)]
pub struct Reminder {
    /// `workspaces.id`.
    pub workspace_id: String,
    /// What its numbers cost in tokens for the month ahead.
    pub tokens: i64,
    /// When the month turns.
    pub renews_at: PrimitiveDateTime,
    reference: String,
}

fn billed() -> Condition {
    Condition::all()
        .add(registry::Column::Provider.eq(PROVIDER))
        .add(registry::Column::IsActive.eq(true))
        .add(registry::Column::MonthlyPriceTokens.is_not_null())
}

/// Charges the month of every number whose paid month has passed. A number
/// the bought tokens don't cover is paused and tried again on the next run;
/// a charge is keyed by number and month, so a run repeated or interrupted
/// never charges twice.
///
/// # Errors
/// The master database could not be read.
pub async fn charge_due(master: &PgPool, now: PrimitiveDateTime) -> Result<Report, String> {
    let db = orm(master);
    let due = registry::Entity::find()
        .filter(billed())
        .filter(registry::Column::PaidUntil.lte(now))
        .order_by(registry::Column::PaidUntil, Order::Asc)
        .limit(BATCH)
        .all(&db)
        .await
        .map_err(|error| error.to_string())?;
    let mut report = Report::default();
    for row in due {
        let (Some(price), Some(paid_until)) = (row.monthly_price_tokens, row.paid_until) else {
            continue;
        };
        let workspace = match resolve_internal_workspace_id(master, &row.clerk_org_id).await {
            Ok(Some(workspace)) => workspace,
            Ok(None) => {
                tracing::warn!(number = %row.phone_number, "[call] a billed number has no workspace");
                report.skipped += 1;
                continue;
            }
            Err(error) => {
                tracing::error!(%error, "[call] reading a number's workspace failed");
                report.skipped += 1;
                continue;
            }
        };
        let month = year_month(paid_until);
        let charged = purchase_credits(
            master,
            &LedgerEntry {
                workspace_id: &workspace,
                amount: i64::from(price),
                service_type: Some("phone_number"),
                idempotency_key: Some(format!("phone-number:{}:{month}", row.voip_phone_number_id)),
                reference_id: Some(&row.voip_phone_number_id),
                reference_type: Some("voip_phone_number"),
                description: Some(format!("Phone number {} {month}", row.phone_number)),
                metadata: None,
            },
            None,
        )
        .await;
        let own = registry::Column::PhoneNumber.eq(row.phone_number.as_str());
        match charged {
            Ok(Consumed::Ok { .. }) => {
                // Only the run that still sees the old date moves it.
                let moved = registry::Entity::update_many()
                    .col_expr(
                        registry::Column::PaidUntil,
                        Expr::value(next_month(paid_until)),
                    )
                    .col_expr(
                        registry::Column::PausedAt,
                        Expr::value(Option::<PrimitiveDateTime>::None),
                    )
                    .col_expr(registry::Column::UpdatedAt, Expr::value(now))
                    .filter(own)
                    .filter(registry::Column::PaidUntil.eq(paid_until))
                    .exec(&db)
                    .await;
                match moved {
                    Ok(_) => report.charged += 1,
                    Err(error) => {
                        tracing::error!(%error, "[call] moving a number's paid month failed");
                        report.skipped += 1;
                    }
                }
            }
            Ok(Consumed::Insufficient { .. }) => {
                let paused = registry::Entity::update_many()
                    .col_expr(registry::Column::PausedAt, Expr::value(now))
                    .col_expr(registry::Column::UpdatedAt, Expr::value(now))
                    .filter(own)
                    .filter(registry::Column::PausedAt.is_null())
                    .exec(&db)
                    .await;
                if let Err(error) = paused {
                    tracing::error!(%error, "[call] pausing a number failed");
                }
                report.paused += 1;
            }
            Err(error) => {
                tracing::error!(%error, number = %row.phone_number, "[call] charging a number failed");
                report.skipped += 1;
            }
        }
    }
    Ok(report)
}

/// The workspaces to warn: from three days before the month turns, those
/// whose bought tokens are fewer than what their numbers cost for it, and
/// that were not warned yet this month.
///
/// # Errors
/// The master database could not be read.
pub async fn reminders_due(
    master: &PgPool,
    now: PrimitiveDateTime,
) -> Result<Vec<Reminder>, String> {
    let horizon = next_month(now);
    let from = horizon - REMINDER_LEAD;
    if now < from {
        return Ok(Vec::new());
    }
    let rows: Vec<(String, Option<i32>)> = registry::Entity::find()
        .select_only()
        .columns([
            registry::Column::ClerkOrgId,
            registry::Column::MonthlyPriceTokens,
        ])
        .filter(billed())
        .filter(registry::Column::PaidUntil.lte(horizon))
        .filter(
            Condition::any()
                .add(registry::Column::RenewalRemindedAt.is_null())
                .add(registry::Column::RenewalRemindedAt.lt(from)),
        )
        .into_tuple()
        .all(&orm(master))
        .await
        .map_err(|error| error.to_string())?;
    let mut owed: std::collections::BTreeMap<String, i64> = std::collections::BTreeMap::new();
    for (reference, price) in rows {
        *owed.entry(reference).or_default() += i64::from(price.unwrap_or_default());
    }
    let mut reminders = Vec::new();
    for (reference, tokens) in owed {
        let Some(workspace_id) = resolve_internal_workspace_id(master, &reference)
            .await
            .map_err(|error| error.to_string())?
        else {
            continue;
        };
        let wallet = open_wallet(master, &workspace_id)
            .await
            .map_err(|error| error.to_string())?;
        if wallet.bought() < tokens {
            reminders.push(Reminder {
                workspace_id,
                tokens,
                renews_at: horizon,
                reference,
            });
        }
    }
    Ok(reminders)
}

/// Records that the workspace was warned, so it is warned once a month.
///
/// # Errors
/// The master database could not be written.
pub async fn mark_reminded(
    master: &PgPool,
    reminder: &Reminder,
    now: PrimitiveDateTime,
) -> Result<(), String> {
    registry::Entity::update_many()
        .col_expr(registry::Column::RenewalRemindedAt, Expr::value(now))
        .filter(billed())
        .filter(registry::Column::ClerkOrgId.eq(reminder.reference.as_str()))
        .filter(registry::Column::PaidUntil.lte(reminder.renews_at))
        .exec(&orm(master))
        .await
        .map_err(|error| error.to_string())?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use time::macros::datetime;

    use super::*;

    #[test]
    fn the_report_reads_as_json() {
        let report = Report {
            charged: 2,
            paused: 1,
            skipped: 0,
        };
        assert_eq!(
            report.to_json(),
            json!({ "charged": 2, "paused": 1, "skipped": 0 })
        );
    }

    #[test]
    fn the_warning_starts_three_days_before_the_month_turns() {
        let horizon = next_month(datetime!(2026-12-06 10:00));
        assert_eq!(horizon, datetime!(2027-01-01 0:00));
        assert_eq!(horizon - REMINDER_LEAD, datetime!(2026-12-29 0:00));
    }
}
