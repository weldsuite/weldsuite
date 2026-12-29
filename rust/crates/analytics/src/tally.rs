//! Adding up the rows a metric reads: each app's metrics read the columns
//! they need, turn each row into an [`Item`] (when it falls, its key in the
//! dimension asked, what it adds) and [`group`] them as the query asks.
//!
//! Also the moments of the tenant tables, whose columns are `timestamp`s
//! holding UTC ([`naive`], [`moment`]), and the range conditions on them
//! ([`within`], [`first_set_within`]).

use std::collections::{BTreeMap, HashMap};

use jiff::Timestamp;
use sea_orm::{ColumnTrait, Condition};
use time::{OffsetDateTime, PrimitiveDateTime};

use crate::catalogue::MetricSpec;
use crate::metric::{Grouping, MetricAnswer, MetricQuery, Row};
use crate::money::MoneyTotals;
use crate::value::MetricValue;

/// The key of a row without a value (a lead nobody owns). The platform
/// shows its own word for it (`t.analytics.notSet`); the label is for the API.
pub const NONE: &str = "none";

/// What a group of rows adds up to, for each kind of metric.
pub trait Tally: Default + Clone {
    fn value(&self) -> MetricValue;
    /// This tally and `other` together.
    #[must_use]
    fn merged(&self, other: &Self) -> Self;
}

/// A number of rows.
#[derive(Debug, Clone, Copy, Default)]
pub struct CountTally(pub i64);

impl Tally for CountTally {
    fn value(&self) -> MetricValue {
        MetricValue::count(self.0)
    }

    fn merged(&self, other: &Self) -> Self {
        Self(self.0.saturating_add(other.0))
    }
}

/// Seconds that add up to whole minutes, rounded once: in the value.
#[derive(Debug, Clone, Copy, Default)]
pub struct MinutesTally(pub i64);

impl Tally for MinutesTally {
    fn value(&self) -> MetricValue {
        MetricValue::count(mean(self.0, 60))
    }

    fn merged(&self, other: &Self) -> Self {
        Self(self.0.saturating_add(other.0))
    }
}

/// Money per currency, in minor units.
#[derive(Debug, Clone, Default)]
pub struct MoneyTally(pub BTreeMap<String, i64>);

impl MoneyTally {
    pub fn add(&mut self, currency: &str, minor: i64) {
        let total = self.0.entry(currency.to_owned()).or_insert(0);
        *total = total.saturating_add(minor);
    }
}

impl Tally for MoneyTally {
    fn value(&self) -> MetricValue {
        let mut totals = MoneyTotals::new();
        for (currency, minor) in &self.0 {
            totals.add(currency, *minor);
        }
        MetricValue::money(totals)
    }

    fn merged(&self, other: &Self) -> Self {
        let mut merged = self.clone();
        for (currency, minor) in &other.0 {
            merged.add(currency, *minor);
        }
        merged
    }
}

/// The mean amount per currency: the sum and the count of each.
#[derive(Debug, Clone, Default)]
pub struct MeanTally(pub BTreeMap<String, (i64, i64)>);

impl MeanTally {
    pub fn add(&mut self, currency: &str, minor: i64) {
        let (sum, count) = self.0.entry(currency.to_owned()).or_insert((0, 0));
        *sum = sum.saturating_add(minor);
        *count = count.saturating_add(1);
    }
}

/// `sum / count` rounded half away from zero.
fn mean(sum: i64, count: i64) -> i64 {
    if count == 0 {
        return 0;
    }
    let (sum, count) = (i128::from(sum), i128::from(count));
    let doubled = sum * 2;
    let rounded = if doubled >= 0 {
        (doubled + count) / (count * 2)
    } else {
        (doubled - count) / (count * 2)
    };
    i64::try_from(rounded).unwrap_or_default()
}

impl Tally for MeanTally {
    fn value(&self) -> MetricValue {
        let mut totals = MoneyTotals::new();
        for (currency, (sum, count)) in &self.0 {
            totals.add(currency, mean(*sum, *count));
        }
        MetricValue::money(totals)
    }

    fn merged(&self, other: &Self) -> Self {
        let mut merged = self.clone();
        for (currency, (sum, count)) in &other.0 {
            let entry = merged.0.entry(currency.clone()).or_insert((0, 0));
            entry.0 = entry.0.saturating_add(*sum);
            entry.1 = entry.1.saturating_add(*count);
        }
        merged
    }
}

/// A share: how many of how many.
#[derive(Debug, Clone, Copy, Default)]
pub struct RatioTally {
    pub numerator: i64,
    pub denominator: i64,
}

impl Tally for RatioTally {
    fn value(&self) -> MetricValue {
        MetricValue::ratio(self.numerator, self.denominator)
    }

    fn merged(&self, other: &Self) -> Self {
        Self {
            numerator: self.numerator.saturating_add(other.numerator),
            denominator: self.denominator.saturating_add(other.denominator),
        }
    }
}

/// Durations in seconds, for a median and an average.
#[derive(Debug, Clone, Default)]
pub struct DurationTally(pub Vec<i64>);

impl Tally for DurationTally {
    fn value(&self) -> MetricValue {
        MetricValue::durations(self.0.clone())
    }

    fn merged(&self, other: &Self) -> Self {
        let mut merged = self.0.clone();
        merged.extend_from_slice(&other.0);
        Self(merged)
    }
}

/// One row read for a metric: when it falls, its key in the dimension
/// asked (if any), and what it adds.
#[derive(Debug, Clone)]
pub struct Item<T> {
    pub at: Timestamp,
    pub key: Option<String>,
    pub tally: T,
}

/// The answer of a metric that counts nothing for this query.
pub fn empty(spec: &MetricSpec, query: &MetricQuery<'_>) -> MetricAnswer {
    let empty = MetricValue::empty(spec.kind);
    match query.grouping {
        Grouping::Total => MetricAnswer::total(empty),
        Grouping::Bucket(_) => MetricAnswer::series(
            empty.clone(),
            vec![empty; query.buckets.map_or(0, crate::Buckets::len)],
        ),
        Grouping::Dimension(_) => MetricAnswer::breakdown(empty, Vec::new(), query.limit),
    }
}

/// Groups `items` as `query` asks: the total, one tally per bucket, or one
/// per dimension key (the largest first, at most the limit, the rest as
/// `other`). A row's label is its key: the app looks up the names of the
/// rows kept ([`MetricAnswer::row_keys`], [`MetricAnswer::relabel`]).
pub fn group<T: Tally>(query: &MetricQuery<'_>, items: Vec<Item<T>>) -> MetricAnswer {
    let placed = items
        .into_iter()
        .map(|item| Placed {
            bucket: query.buckets.and_then(|buckets| buckets.index_of(item.at)),
            key: item.key,
            tally: item.tally,
        })
        .collect();
    assemble(query, placed)
}

/// A tally already placed in its bucket: what SQL grouped
/// ([`crate::grouped`]), or an amount a metric spread over the buckets.
#[derive(Debug, Clone)]
pub struct Placed<T> {
    /// The index of its bucket in the query's; `None` outside a series.
    pub bucket: Option<usize>,
    pub key: Option<String>,
    pub tally: T,
}

/// [`group`] over tallies that know their bucket.
pub fn assemble<T: Tally>(query: &MetricQuery<'_>, items: Vec<Placed<T>>) -> MetricAnswer {
    let total = items
        .iter()
        .fold(T::default(), |total, item| total.merged(&item.tally));
    match query.grouping {
        Grouping::Total => MetricAnswer::total(total.value()),
        Grouping::Bucket(_) => {
            let Some(buckets) = query.buckets else {
                return MetricAnswer::total(total.value());
            };
            let mut points = vec![T::default(); buckets.len()];
            for item in &items {
                if let Some(point) = item.bucket.and_then(|index| points.get_mut(index)) {
                    *point = point.merged(&item.tally);
                }
            }
            MetricAnswer::series(total.value(), points.iter().map(Tally::value).collect())
        }
        Grouping::Dimension(_) => {
            let mut groups: HashMap<String, T> = HashMap::new();
            for item in items {
                let key = item.key.unwrap_or_else(|| NONE.to_owned());
                let group = groups.entry(key).or_default();
                *group = group.merged(&item.tally);
            }
            let rows: Vec<Row> = groups
                .iter()
                .map(|(key, tally)| Row::new(key.clone(), key.clone(), tally.value()))
                .collect();
            let mut answer = MetricAnswer::breakdown(total.value(), rows, query.limit);
            // What the rows leave out, worked out from its own rows: a mean or
            // a median of the rest isn't the sum of theirs.
            let kept = answer.row_keys();
            if groups.len() > kept.len() {
                let rest = groups
                    .iter()
                    .filter(|(key, _)| !kept.contains(key))
                    .fold(T::default(), |rest, (_, tally)| rest.merged(tally));
                answer.other = Some(rest.value());
            }
            answer
        }
    }
}

// ── the tenant tables' moments ──────────────────────────────────────────────

/// A moment as the tenant columns hold it: a `timestamp` in UTC.
pub fn naive(at: Timestamp) -> PrimitiveDateTime {
    let utc = OffsetDateTime::from_unix_timestamp_nanos(at.as_nanosecond())
        .unwrap_or(OffsetDateTime::UNIX_EPOCH);
    PrimitiveDateTime::new(utc.date(), utc.time())
}

/// A tenant `timestamp` (UTC) as a moment.
pub fn moment(at: PrimitiveDateTime) -> Timestamp {
    Timestamp::from_nanosecond(at.assume_utc().unix_timestamp_nanos())
        .unwrap_or(Timestamp::UNIX_EPOCH)
}

/// `column` from `start` (included) to `end` (excluded).
pub fn within<C: ColumnTrait>(
    column: C,
    start: PrimitiveDateTime,
    end: PrimitiveDateTime,
) -> Condition {
    Condition::all().add(column.gte(start)).add(column.lt(end))
}

/// [`within`] the query's period, for a `timestamptz`.
pub fn within_zoned<C: ColumnTrait>(column: C, query: &MetricQuery<'_>) -> Condition {
    let at = |moment: Timestamp| {
        OffsetDateTime::from_unix_timestamp_nanos(moment.as_nanosecond())
            .unwrap_or(OffsetDateTime::UNIX_EPOCH)
    };
    Condition::all()
        .add(column.gte(at(query.period.start)))
        .add(column.lt(at(query.period.end)))
}

/// [`within`] the query's period, for a `timestamp` holding UTC.
pub fn within_period<C: ColumnTrait>(column: C, query: &MetricQuery<'_>) -> Condition {
    within(column, naive(query.period.start), naive(query.period.end))
}

/// The first of `columns` that is set falls from `start` to `end`: the
/// SQL of `coalesce(a, b, c)` in a range, written so each column's index
/// can serve it.
pub fn first_set_within<C: ColumnTrait>(
    columns: &[C],
    start: PrimitiveDateTime,
    end: PrimitiveDateTime,
) -> Condition {
    let mut any = Condition::any();
    for (index, column) in columns.iter().enumerate() {
        let mut case = Condition::all();
        for earlier in &columns[..index] {
            case = case.add(earlier.is_null());
        }
        any = any.add(case.add(within(*column, start, end)));
    }
    any
}

/// The moment of the first of `values` that is set.
pub fn first_set(values: &[Option<PrimitiveDateTime>]) -> Option<Timestamp> {
    values.iter().flatten().next().map(|at| moment(*at))
}

#[cfg(test)]
mod tests {
    use std::collections::BTreeMap;

    use jiff::tz::TimeZone;

    use super::*;
    use crate::bucket::{Bucket, Buckets};
    use crate::range::{Days, Period};
    use crate::scope::{AccessScope, RowAccess, Via};

    #[test]
    fn tallies_add_up_by_kind() {
        let mut mean_tally = MeanTally::default();
        mean_tally.add("EUR", 100);
        mean_tally.add("EUR", 201);
        mean_tally.add("USD", 50);
        assert_eq!(
            mean_tally.value(),
            MetricValue::money({
                let mut totals = MoneyTotals::single("EUR", 151);
                totals.add("USD", 50);
                totals
            })
        );
        assert_eq!(mean(-3, 2), -2);
        assert_eq!(mean(5, 0), 0);
        let ratio = RatioTally {
            numerator: 1,
            denominator: 2,
        }
        .merged(&RatioTally {
            numerator: 1,
            denominator: 2,
        });
        assert_eq!(ratio.value(), MetricValue::ratio(2, 4));
        let mut money = MoneyTally::default();
        money.add("EUR", 5);
        let money = money.merged(&MoneyTally(BTreeMap::from([("EUR".to_owned(), 7)])));
        assert_eq!(
            money.value(),
            MetricValue::money(MoneyTotals::single("EUR", 12))
        );
        // Each half a minute: together one, not two.
        let minutes = MinutesTally(30).merged(&MinutesTally(30));
        assert_eq!(minutes.value(), MetricValue::count(1));
        let durations = DurationTally(vec![1]).merged(&DurationTally(vec![3]));
        assert_eq!(durations.value(), MetricValue::durations(vec![1, 3]));
    }

    #[test]
    fn moments_round_trip_through_the_columns() {
        let at: Timestamp = "2026-03-15T10:20:30.123456Z".parse().expect("a moment");
        assert_eq!(moment(naive(at)), at);
        assert_eq!(naive(at).to_string(), "2026-03-15 10:20:30.123456");
        let earlier = naive("2026-03-01T00:00:00Z".parse().expect("a moment"));
        assert_eq!(first_set(&[None, Some(earlier)]), Some(moment(earlier)));
        assert_eq!(first_set(&[None, None]), None);
    }

    fn item(at: &str, key: Option<&str>, seconds: i64) -> Item<DurationTally> {
        Item {
            at: at.parse().expect("a moment"),
            key: key.map(str::to_owned),
            tally: DurationTally(vec![seconds]),
        }
    }

    #[test]
    fn items_group_into_a_total_a_series_or_a_breakdown() {
        let zone = TimeZone::UTC;
        let days = Days::new(
            "2026-03-01".parse().expect("a day"),
            "2026-03-02".parse().expect("a day"),
        );
        let period = Period::new(days, &zone);
        let buckets = Buckets::new(Bucket::Day, &period, &zone);
        let scope = AccessScope::new("ws_1", None, Via::Platform, RowAccess::All);
        let filters = BTreeMap::new();
        let items = || {
            vec![
                item("2026-03-01T10:00:00Z", Some("mbx_a"), 60),
                item("2026-03-01T11:00:00Z", Some("mbx_b"), 120),
                item("2026-03-02T09:00:00Z", None, 300),
            ]
        };
        let query = |grouping, limit| MetricQuery {
            scope: &scope,
            period: &period,
            zone: &zone,
            now: period.end,
            grouping,
            buckets: Some(&buckets),
            limit,
            filters: &filters,
            previous: false,
        };
        let total = group(&query(&Grouping::Total, 10), items());
        assert_eq!(total.total, MetricValue::durations(vec![60, 120, 300]));
        let series = group(&query(&Grouping::Bucket(Bucket::Day), 10), items());
        assert_eq!(
            series.series,
            Some(vec![
                MetricValue::durations(vec![60, 120]),
                MetricValue::durations(vec![300]),
            ])
        );
        let by_mailbox = Grouping::Dimension("mailbox".to_owned());
        let breakdown = group(&query(&by_mailbox, 2), items());
        assert_eq!(breakdown.row_keys(), ["none", "mbx_b"]);
        // The rest is its own median, not a sum of medians.
        assert_eq!(breakdown.other, Some(MetricValue::durations(vec![60])));
        let mut relabelled = breakdown;
        relabelled.relabel(&HashMap::from([("mbx_b".to_owned(), "Sales".to_owned())]));
        let labels: Vec<&str> = relabelled
            .rows
            .iter()
            .flatten()
            .map(|row| row.label.as_str())
            .collect();
        assert_eq!(labels, ["none", "Sales"]);
    }
}
