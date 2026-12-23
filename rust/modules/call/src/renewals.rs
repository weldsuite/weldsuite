//! The monthly billing of bought phone numbers from credits (ADR CALL-012,
//! BILL-019), for the workspaces whose plan charge doesn't pay them (ADR
//! CALL-014): comped, billed by a partner, without a plan any more, or on an
//! install without plan billing. The cron job `phone-number-renewals` charges
//! each number's month from the bought tokens, pauses a number the tokens
//! don't cover, and finds the workspaces to warn before the month turns. Only
//! the master database is read: no tenant is opened.

use std::collections::{BTreeMap, HashMap};

use sea_orm::sea_query::Expr;
use sea_orm::{ColumnTrait, Condition, EntityTrait, Order, QueryFilter, QueryOrder, QuerySelect};
use serde_json::{Value, json};
use time::{Duration, PrimitiveDateTime};
use weldsuite_core_domain::credits::{
    Consumed, LedgerEntry, open_wallet, purchase_credits, resolve_internal_workspace_id,
};
use weldsuite_db::{PgPool, orm};
use weldsuite_ports::BoxFuture;
use weldsuite_schema::master::phone_number_registry as registry;

use crate::didww_support::{PROVIDER, next_month, pro_rata, year_month};

/// Whether the plan's charge pays the numbers of a workspace, by the
/// reference its registry rows carry (its Clerk org id or its own id).
pub type PlanPays = dyn Fn(String) -> BoxFuture<'static, Result<bool, String>> + Send + Sync;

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
    /// Numbers the plan's charge pays (`billing-renewals`).
    pub on_plan: u32,
}

impl Report {
    #[must_use]
    pub fn to_json(self) -> Value {
        json!({
            "charged": self.charged,
            "paused": self.paused,
            "skipped": self.skipped,
            "onPlan": self.on_plan,
        })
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

/// What a number owes from `paid_until` to the end of that calendar month,
/// and the part of the charge's key that names it: the month, or the day when
/// the plan paid the month up to there.
fn owed_from(price: i64, paid_until: PrimitiveDateTime) -> (i64, String) {
    let amount = pro_rata(price, paid_until);
    let month = year_month(paid_until);
    if paid_until.day() == 1 {
        (amount, month)
    } else {
        (amount, format!("{month}-{:02}", paid_until.day()))
    }
}

/// [`PlanPays`], asked once per workspace.
async fn on_plan(
    known: &mut HashMap<String, bool>,
    plan_pays: &PlanPays,
    reference: &str,
) -> Result<bool, String> {
    if let Some(answer) = known.get(reference) {
        return Ok(*answer);
    }
    let answer = plan_pays(reference.to_owned()).await?;
    known.insert(reference.to_owned(), answer);
    Ok(answer)
}

/// Pauses a number whose month isn't paid; one already paused keeps its date.
async fn pause(master: &PgPool, number: &str, now: PrimitiveDateTime) {
    let paused = registry::Entity::update_many()
        .col_expr(registry::Column::PausedAt, Expr::value(now))
        .col_expr(registry::Column::UpdatedAt, Expr::value(now))
        .filter(registry::Column::PhoneNumber.eq(number))
        .filter(registry::Column::PausedAt.is_null())
        .exec(&orm(master))
        .await;
    if let Err(error) = paused {
        tracing::error!(%error, "[call] pausing a number failed");
    }
}

/// Charges the month of every number whose paid month has passed, unless the
/// plan's charge pays it. A number the bought tokens don't cover is paused and
/// tried again on the next run; a charge is keyed by number and month, so a
/// run repeated or interrupted never charges twice.
///
/// # Errors
/// The master database could not be read.
pub async fn charge_due(
    master: &PgPool,
    now: PrimitiveDateTime,
    plan_pays: &PlanPays,
) -> Result<Report, String> {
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
    let mut plans = HashMap::new();
    for row in due {
        let (Some(price), Some(paid_until)) = (row.monthly_price_tokens, row.paid_until) else {
            continue;
        };
        match on_plan(&mut plans, plan_pays, &row.clerk_org_id).await {
            Ok(false) => {}
            Ok(true) => {
                report.on_plan += 1;
                continue;
            }
            // Never charged on a guess: the plan may have paid it.
            Err(error) => {
                tracing::error!(%error, "[call] reading what pays a number failed");
                report.skipped += 1;
                continue;
            }
        }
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
        let (amount, month) = owed_from(i64::from(price), paid_until);
        let charged = purchase_credits(
            master,
            &LedgerEntry {
                workspace_id: &workspace,
                amount,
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
                    .filter(registry::Column::PhoneNumber.eq(row.phone_number.as_str()))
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
                pause(master, &row.phone_number, now).await;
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
/// whose plan doesn't pay their numbers, whose bought tokens are fewer than
/// what the numbers cost for it, and that were not warned yet this month.
///
/// # Errors
/// The master database could not be read.
pub async fn reminders_due(
    master: &PgPool,
    now: PrimitiveDateTime,
    plan_pays: &PlanPays,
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
    let mut owed: BTreeMap<String, i64> = BTreeMap::new();
    for (reference, price) in rows {
        *owed.entry(reference).or_default() += i64::from(price.unwrap_or_default());
    }
    let mut reminders = Vec::new();
    for (reference, tokens) in owed {
        if plan_pays(reference.clone()).await? {
            continue;
        }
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
    fn a_month_the_plan_paid_in_part_is_owed_from_there() {
        // A whole month from the 1st, keyed by the month.
        assert_eq!(
            owed_from(310, datetime!(2027-01-01 0:00)),
            (310, "2027-01".to_owned())
        );
        // The plan paid up to its anchor on the 14th: 18 days are left.
        assert_eq!(
            owed_from(310, datetime!(2027-01-14 10:00)),
            (180, "2027-01-14".to_owned())
        );
    }

    #[test]
    fn the_report_reads_as_json() {
        let report = Report {
            charged: 2,
            paused: 1,
            skipped: 0,
            on_plan: 3,
        };
        assert_eq!(
            report.to_json(),
            json!({ "charged": 2, "paused": 1, "skipped": 0, "onPlan": 3 })
        );
    }

    #[test]
    fn the_warning_starts_three_days_before_the_month_turns() {
        let horizon = next_month(datetime!(2026-12-06 10:00));
        assert_eq!(horizon, datetime!(2027-01-01 0:00));
        assert_eq!(horizon - REMINDER_LEAD, datetime!(2026-12-29 0:00));
    }
}
