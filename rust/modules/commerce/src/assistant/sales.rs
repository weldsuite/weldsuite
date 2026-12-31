//! What was sold, per day of the workspace's time zone, in the shop's
//! currency: orders that are a sale and were not refunded.

use std::collections::HashMap;

use serde_json::Value;
use time::{Date, Duration, OffsetDateTime};
use weldsuite_db::PgPool;

use super::{currency, date_of, time_zone};
use crate::Refusal;

/// The sales as a `sales` table: `$1` statuses that are not a sale, `$2`
/// currency, `$3` time zone.
pub(crate) const SALES: &str = r"
with sales as (
  select o.id, o.channel_id, o.source, o.counterparty_id, o.customer_email, o.customer_name,
         coalesce(o.total, 0)::float8 as amount,
         ((o.created_at at time zone 'UTC') at time zone $3)::date as day
  from orders o
  where o.deleted_at is null and o.status <> all($1)
    and coalesce(o.payment_status, '') <> 'refunded'
    and upper(coalesce(o.currency, 'EUR')) = upper($2)
)
";

const DAILY: &str = r"
select jsonb_build_object('day', day, 'orders', count(*), 'amount', sum(amount), 'today',
                          ((now() at time zone $3))::date)
from sales where day >= ((now() at time zone $3))::date - $4::int4
group by day
";

const TODAY: &str = "select (now() at time zone $1)::date::text";
const FIRST: &str = "select min((created_at at time zone 'UTC') at time zone $1)::date::text from orders where deleted_at is null";

/// Where and in what money sales are counted.
#[derive(Debug, Clone)]
pub(crate) struct Shop {
    pub(crate) currency: String,
    pub(crate) zone: String,
    pub(crate) today: Date,
    pub(crate) not_a_sale: Vec<String>,
}

impl Shop {
    pub(crate) async fn load(db: &PgPool) -> Result<Self, Refusal> {
        let zone = time_zone(db).await?;
        #[allow(
            clippy::disallowed_methods,
            reason = "today in a named time zone, which the query builder cannot express"
        )]
        let today: String = sqlx::query_scalar(TODAY).bind(&zone).fetch_one(db).await?;
        Ok(Self {
            currency: currency(db).await?,
            today: date_of(&today).unwrap_or_else(|| OffsetDateTime::now_utc().date()),
            zone,
            not_a_sale: weldsuite_commerce_domain::analytics::NOT_A_SALE
                .iter()
                .map(|s| (*s).to_owned())
                .collect(),
        })
    }

    /// Rows of `tail` (which reads the `sales` table), with one more bound
    /// number as `$4`.
    pub(crate) async fn query(
        &self,
        db: &PgPool,
        tail: &str,
        number: i32,
    ) -> Result<Vec<Value>, Refusal> {
        #[allow(
            clippy::disallowed_methods,
            reason = "aggregates over the same definition of a sale"
        )]
        let rows = sqlx::query_scalar(sqlx::AssertSqlSafe(format!("{SALES}{tail}")))
            .bind(&self.not_a_sale)
            .bind(&self.currency)
            .bind(&self.zone)
            .bind(number)
            .fetch_all(db)
            .await?;
        Ok(rows)
    }

    /// Orders and amount per day, `days` back.
    pub(crate) async fn daily(&self, db: &PgPool, days: i32) -> Result<Daily, Refusal> {
        let rows = self.query(db, DAILY, days).await?;
        Ok(Daily(
            rows.iter()
                .filter_map(|row| {
                    Some((
                        date_of(row["day"].as_str()?)?,
                        (
                            row["orders"].as_i64().unwrap_or(0),
                            row["amount"].as_f64().unwrap_or(0.0),
                        ),
                    ))
                })
                .collect(),
        ))
    }

    /// The day of the first order, when there is one.
    pub(crate) async fn first_order(&self, db: &PgPool) -> Result<Option<Date>, Refusal> {
        #[allow(
            clippy::disallowed_methods,
            reason = "a day in a named time zone, which the query builder cannot express"
        )]
        let first: Option<String> = sqlx::query_scalar(FIRST)
            .bind(&self.zone)
            .fetch_one(db)
            .await?;
        Ok(first.as_deref().and_then(date_of))
    }
}

#[derive(Debug, Default)]
pub(crate) struct Daily(pub(crate) HashMap<Date, (i64, f64)>);

impl Daily {
    pub(crate) fn on(&self, day: Date) -> (i64, f64) {
        self.0.get(&day).copied().unwrap_or((0, 0.0))
    }

    /// Orders and amount of the seven days from `monday`.
    pub(crate) fn week(&self, monday: Date) -> (i64, f64) {
        (0..7)
            .map(|n| self.on(monday + Duration::days(n)))
            .fold((0, 0.0), |a, b| (a.0 + b.0, a.1 + b.1))
    }
}

/// Monday of the week before the one `today` is in.
pub(crate) fn last_monday(today: Date) -> Date {
    today - Duration::days(i64::from(today.weekday().number_days_from_monday()) + 7)
}

/// `higher`, `normal` or `lower`: more than 15 percent off the usual counts.
pub(crate) fn against(value: f64, usual: f64) -> &'static str {
    if value > usual * 1.15 {
        "higher"
    } else if value < usual * 0.85 {
        "lower"
    } else {
        "normal"
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn last_week_starts_on_a_monday() {
        let thursday = date_of("2026-01-15").expect("a date");
        assert_eq!(last_monday(thursday).to_string(), "2026-01-05");
        assert_eq!(against(120.0, 100.0), "higher");
        assert_eq!(against(90.0, 100.0), "normal");
        assert_eq!(against(10.0, 100.0), "lower");
    }
}
