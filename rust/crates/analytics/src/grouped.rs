//! Metrics grouped in SQL: tables with a row per order, message or movement
//! are too large to add up in Rust. [`placed`] reads one aggregated row per
//! bucket or dimension key, which [`crate::tally::assemble`] turns into the
//! metric's answer.

use jiff::civil::Date;
use jiff::tz::TimeZone;
use sea_orm::prelude::BigDecimal;
use sea_orm::sea_query::{Alias, Asterisk, Expr, Func};
use sea_orm::{DbErr, EntityTrait, FromQueryResult, QuerySelect, Select};
use weldsuite_db::{PgPool, orm};

use crate::bucket::Bucket;
use crate::metric::{Grouping, MetricAnswer, MetricQuery};
use crate::money::minor_units;
use crate::tally::{
    CountTally, DurationTally, MeanTally, MinutesTally, MoneyTally, Placed, RatioTally, Tally,
    assemble,
};

/// The names of the columns a grouped statement selects. Grouping goes by
/// them, so they must not be a column of the table read.
const KEY: &str = "analytics_key";
const CURRENCY: &str = "analytics_currency";
const AMOUNT: &str = "analytics_amount";
const COUNT: &str = "analytics_count";
const PART: &str = "analytics_part";

/// The column a metric's rows fall on, as trusted SQL
/// (`"orders"."created_at"`).
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum At {
    /// A `timestamp` holding UTC, as most tenant columns are.
    Naive(&'static str),
    /// A `timestamptz`.
    Zoned(&'static str),
}

impl At {
    /// The SQL of a bucket's key (`2026-03-09`) in the workspace's zone, as
    /// `Buckets::index_of_key` reads it.
    fn key(self, bucket: Bucket, zone: &TimeZone) -> Expr {
        let (column, naive) = self.column();
        Self::cut(bucket, column, naive, zone)
    }

    fn column(self) -> (&'static str, bool) {
        match self {
            Self::Naive(column) => (column, true),
            Self::Zoned(column) => (column, false),
        }
    }

    fn cut(bucket: Bucket, column: &str, naive: bool, zone: &TimeZone) -> Expr {
        Expr::cust(format!(
            "to_char({}, '{}')",
            bucket.sql_trunc(column, naive, zone),
            bucket.sql_key_format()
        ))
    }
}

/// `count(*)`.
pub fn count_all() -> Expr {
    Expr::from(Func::count(Expr::col(Asterisk)))
}

/// What a grouped metric reads: when its rows fall, the key of each
/// dimension it takes, and what each group adds up.
pub struct Measure {
    pub at: At,
    /// The SQL of a dimension's key; `None` for one it doesn't take.
    pub key: fn(&str) -> Option<Expr>,
    /// The currency of a row, for an amount: groups are split by it.
    pub currency: Option<Expr>,
    /// The sum of an amount (`numeric`).
    pub amount: Option<Expr>,
    /// The number of rows, or another whole sum (`bigint`).
    pub count: Expr,
    /// The share's numerator (`bigint`), out of `count`.
    pub part: Option<Expr>,
}

impl Measure {
    /// `count(*)`, grouped by `key`.
    pub fn rows(at: At, key: fn(&str) -> Option<Expr>) -> Self {
        Self {
            at,
            key,
            currency: None,
            amount: None,
            count: count_all(),
            part: None,
        }
    }
}

/// One group as SQL answered it.
#[derive(Debug, Clone, FromQueryResult)]
pub struct Sums {
    #[sea_orm(from_alias = "analytics_key")]
    key: Option<String>,
    #[sea_orm(from_alias = "analytics_currency")]
    currency: Option<String>,
    #[sea_orm(from_alias = "analytics_amount")]
    amount: Option<BigDecimal>,
    #[sea_orm(from_alias = "analytics_count")]
    count: Option<i64>,
    #[sea_orm(from_alias = "analytics_part")]
    part: Option<i64>,
}

impl Sums {
    fn count(&self) -> i64 {
        self.count.unwrap_or(0)
    }

    /// The amount in the currency's minor units; `None` without one.
    fn money(&self) -> Option<(&str, i64)> {
        let currency = self.currency.as_deref()?;
        let minor = minor_units(self.amount.as_ref()?, currency)?;
        Some((currency, minor))
    }
}

/// A tally one group of a grouped statement fills.
pub trait FromSums {
    fn from_sums(sums: &Sums) -> Self;
}

impl FromSums for CountTally {
    fn from_sums(sums: &Sums) -> Self {
        Self(sums.count())
    }
}

/// The count is a sum of seconds.
impl FromSums for MinutesTally {
    fn from_sums(sums: &Sums) -> Self {
        Self(sums.count())
    }
}

impl FromSums for RatioTally {
    fn from_sums(sums: &Sums) -> Self {
        Self {
            numerator: sums.part.unwrap_or(0),
            denominator: sums.count(),
        }
    }
}

impl FromSums for MoneyTally {
    fn from_sums(sums: &Sums) -> Self {
        let mut tally = Self::default();
        if let Some((currency, minor)) = sums.money() {
            tally.add(currency, minor);
        }
        tally
    }
}

impl FromSums for MeanTally {
    fn from_sums(sums: &Sums) -> Self {
        let mut tally = Self::default();
        if let Some((currency, minor)) = sums.money() {
            tally.0.insert(currency.to_owned(), (minor, sums.count()));
        }
        tally
    }
}

/// `find`'s rows added up as `measure` says, grouped in SQL as `query` asks:
/// one tally for the total, per bucket or per dimension key (and per
/// currency, which [`crate::tally::assemble`] puts together). A blank key
/// counts as none.
pub async fn placed<E: EntityTrait, T: FromSums>(
    db: &PgPool,
    query: &MetricQuery<'_>,
    find: Select<E>,
    measure: Measure,
) -> Result<Vec<Placed<T>>, DbErr> {
    let Ok(key) = grouping_key(query, measure.at, measure.key) else {
        return Ok(Vec::new());
    };
    let null = |kind: &str| Expr::cust(format!("null::{kind}"));
    let (keyed, per_currency) = (key.is_some(), measure.currency.is_some());
    let mut find = find
        .select_only()
        .column_as(key.unwrap_or_else(|| null("text")), KEY)
        .column_as(measure.currency.unwrap_or_else(|| null("text")), CURRENCY)
        .column_as(measure.amount.unwrap_or_else(|| null("numeric")), AMOUNT)
        .column_as(measure.count, COUNT)
        .column_as(measure.part.unwrap_or_else(|| null("bigint")), PART);
    if keyed {
        find = find.group_by(Expr::col(Alias::new(KEY)));
    }
    if per_currency {
        find = find.group_by(Expr::col(Alias::new(CURRENCY)));
    }
    let rows: Vec<Sums> = find.into_model().all(&orm(db)).await?;
    Ok(rows
        .into_iter()
        .map(|sums| {
            let tally = T::from_sums(&sums);
            place(query, sums.key, tally)
        })
        .collect())
}

/// The median and average of the seconds of `find`'s rows, as `query` asks:
/// a median needs every one of them, so SQL adds up nothing. `seconds` is a `bigint`;
/// rows without it are left out.
pub async fn durations<E: EntityTrait>(
    db: &PgPool,
    query: &MetricQuery<'_>,
    find: Select<E>,
    at: At,
    key: fn(&str) -> Option<Expr>,
    seconds: Expr,
) -> Result<MetricAnswer, DbErr> {
    let Ok(key) = grouping_key(query, at, key) else {
        return Ok(assemble::<DurationTally>(query, Vec::new()));
    };
    let rows: Vec<(Option<String>, Option<i64>)> = find
        .select_only()
        .column_as(key.unwrap_or_else(|| Expr::cust("null::text")), KEY)
        .column_as(seconds, AMOUNT)
        .into_tuple()
        .all(&orm(db))
        .await?;
    let tallies = rows
        .into_iter()
        .filter_map(|(key, seconds)| Some(place(query, key, DurationTally(vec![seconds?]))))
        .collect();
    Ok(assemble(query, tallies))
}

/// [`placed`], put together as the metric's answer.
pub async fn summed<E: EntityTrait, T: Tally + FromSums>(
    db: &PgPool,
    query: &MetricQuery<'_>,
    find: Select<E>,
    measure: Measure,
) -> Result<MetricAnswer, DbErr> {
    let tallies: Vec<Placed<T>> = placed(db, query, find, measure).await?;
    Ok(assemble(query, tallies))
}

/// The day in `zone` of the first of `find`'s rows: where a range over all
/// time starts.
pub async fn first_day<E: EntityTrait>(
    db: &PgPool,
    find: Select<E>,
    at: At,
    zone: &TimeZone,
) -> Result<Option<Date>, DbErr> {
    let (column, naive) = at.column();
    let first = At::cut(Bucket::Day, &format!("min({column})"), naive, zone);
    let day: Option<Option<String>> = find
        .select_only()
        .expr(first)
        .into_tuple()
        .one(&orm(db))
        .await?;
    Ok(day.flatten().and_then(|day| day.parse().ok()))
}

/// What a query can't be grouped by.
struct Ungrouped;

/// The SQL of the key `query` groups by; `None` for the total alone.
fn grouping_key(
    query: &MetricQuery<'_>,
    at: At,
    key: fn(&str) -> Option<Expr>,
) -> Result<Option<Expr>, Ungrouped> {
    match query.grouping {
        Grouping::Total => Ok(None),
        Grouping::Bucket(_) => query
            .buckets
            .map(|buckets| Some(at.key(buckets.bucket(), query.zone)))
            .ok_or(Ungrouped),
        Grouping::Dimension(dimension) => key(dimension).map(Some).ok_or(Ungrouped),
    }
}

/// A group's tally in the bucket or under the dimension's value its key
/// names. A blank key counts as none.
fn place<T>(query: &MetricQuery<'_>, key: Option<String>, tally: T) -> Placed<T> {
    let key = key.filter(|key| !key.trim().is_empty());
    match query.buckets {
        Some(buckets) => Placed {
            bucket: key.as_deref().and_then(|key| buckets.index_of_key(key)),
            key: None,
            tally,
        },
        None => Placed {
            bucket: None,
            key,
            tally,
        },
    }
}

#[cfg(test)]
mod tests {
    use sea_orm::sea_query::{PostgresQueryBuilder, Query};

    use super::*;
    use crate::value::MetricValue;

    #[test]
    fn keys_are_cut_in_the_workspace_zone() {
        let zone = TimeZone::get("Europe/Amsterdam").expect("a zone");
        let sql = |at: At| {
            Query::select()
                .expr(at.key(Bucket::Day, &zone))
                .to_string(PostgresQueryBuilder)
        };
        let naive = sql(At::Naive(r#""orders"."created_at""#));
        assert!(
            naive.contains(
                "to_char(date_trunc('day', ((\"orders\".\"created_at\") at time zone 'UTC') at time zone 'Europe/Amsterdam'), 'YYYY-MM-DD')"
            ),
            "{naive}"
        );
        let zoned = sql(At::Zoned(r#""reach_messages"."sent_at""#));
        assert!(!zoned.contains("'UTC'"), "{zoned}");
        assert!(zoned.contains("at time zone 'Europe/Amsterdam'"), "{zoned}");
    }

    fn sums(currency: Option<&str>, amount: Option<&str>, count: i64, part: Option<i64>) -> Sums {
        Sums {
            key: None,
            currency: currency.map(str::to_owned),
            amount: amount.map(|amount| amount.parse().expect("an amount")),
            count: Some(count),
            part,
        }
    }

    #[test]
    fn groups_fill_each_kind_of_tally() {
        let euros = sums(Some("EUR"), Some("30.01"), 2, None);
        assert_eq!(CountTally::from_sums(&euros).value(), MetricValue::count(2));
        assert_eq!(
            MoneyTally::from_sums(&euros).0.get("EUR").copied(),
            Some(3001)
        );
        assert_eq!(
            MeanTally::from_sums(&euros).0.get("EUR").copied(),
            Some((3001, 2))
        );
        let share = sums(None, None, 4, Some(1));
        assert_eq!(
            RatioTally::from_sums(&share).value(),
            MetricValue::ratio(1, 4)
        );
        // An empty table: no amount, no currency, no money.
        assert!(
            MoneyTally::from_sums(&sums(None, None, 0, None))
                .0
                .is_empty()
        );
    }
}
