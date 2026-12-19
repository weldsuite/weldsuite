//! The [`Metric`] trait each app's metrics implement, what a metric is asked
//! ([`MetricQuery`]) and what it answers ([`MetricAnswer`]).
//!
//! A metric computes one period at a time: the runner
//! ([`Catalogue::overview`](crate::Catalogue::overview),
//! [`Catalogue::metrics`](crate::Catalogue::metrics)) asks it for the range
//! and again for the previous period, and makes the comparison itself.

use std::cmp::Ordering;
use std::collections::{BTreeMap, HashMap};

use async_trait::async_trait;
use jiff::Timestamp;
use jiff::tz::TimeZone;

use crate::bucket::{Bucket, Buckets};
use crate::catalogue::{MetricKind, MetricSpec};
use crate::error::AnalyticsError;
use crate::money::MoneyTotals;
use crate::range::Period;
use crate::scope::AccessScope;
use crate::value::MetricValue;

/// The rows a breakdown shows when the request names no limit.
pub const DEFAULT_LIMIT: usize = 10;
/// The most rows a breakdown shows.
pub const MAX_LIMIT: usize = 100;

/// A metric an app answers. `Ctx` is what the app's metrics read with (its
/// tenant database, its record-access rules); the catalogue passes the same
/// one to each.
///
/// `compute` must count only what `query.scope` sees, cut days in
/// `query.zone`, and stay inside `query.period`.
#[async_trait]
pub trait Metric<Ctx: ?Sized + Sync>: Send + Sync {
    /// Its catalogue entry.
    fn spec(&self) -> &'static MetricSpec;

    /// Its value over one period, grouped as asked.
    async fn compute(
        &self,
        ctx: &Ctx,
        query: &MetricQuery<'_>,
    ) -> Result<MetricAnswer, AnalyticsError>;
}

/// How a metric's value is split.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Grouping {
    /// The total alone.
    Total,
    /// A series: the total and one value per bucket.
    Bucket(Bucket),
    /// A breakdown: the total and one value per value of a dimension.
    Dimension(String),
}

impl Grouping {
    /// `groupBy` as asked of `spec`: missing is the total, a bucket's name a
    /// series, else one of its dimensions.
    pub fn parse(spec: &MetricSpec, group_by: Option<&str>) -> Result<Self, AnalyticsError> {
        let Some(group_by) = group_by.map(str::trim).filter(|g| !g.is_empty()) else {
            return Ok(Self::Total);
        };
        let refused = || AnalyticsError::BadGrouping {
            metric: spec.id.to_owned(),
            group_by: group_by.to_owned(),
        };
        if let Some(bucket) = Bucket::parse(group_by) {
            return if spec.takes_bucket(bucket) {
                Ok(Self::Bucket(bucket))
            } else {
                Err(refused())
            };
        }
        if spec.takes_dimension(group_by) {
            Ok(Self::Dimension(group_by.to_owned()))
        } else {
            Err(refused())
        }
    }
}

/// What a metric is asked for one period.
#[derive(Debug, Clone, Copy)]
pub struct MetricQuery<'a> {
    /// Whose numbers: count only what it sees.
    pub scope: &'a AccessScope,
    /// The days asked, and the moments they run between.
    pub period: &'a Period,
    /// The workspace's time zone.
    pub zone: &'a TimeZone,
    /// When the answer is read; metrics of a state ("open deals now") read
    /// it at this moment, or at the period's end for a past period.
    pub now: Timestamp,
    pub grouping: &'a Grouping,
    /// The buckets of a series over `period` ([`Grouping::Bucket`]).
    pub buckets: Option<&'a Buckets>,
    /// At most this many rows of a breakdown.
    pub limit: usize,
    /// The metric's filters, checked against its entry.
    pub filters: &'a BTreeMap<String, String>,
    /// This is the comparison's period, not the one asked.
    pub previous: bool,
}

impl MetricQuery<'_> {
    /// A filter's value.
    pub fn filter(&self, key: &str) -> Option<&str> {
        self.filters.get(key).map(String::as_str)
    }

    /// The dimension of a breakdown.
    pub fn dimension(&self) -> Option<&str> {
        match self.grouping {
            Grouping::Dimension(dimension) => Some(dimension),
            _ => None,
        }
    }

    /// The moment a state is read at: now, or the end of a past period.
    pub fn as_of(&self) -> Timestamp {
        self.now.min(self.period.end)
    }
}

/// One group of a breakdown.
#[derive(Debug, Clone, PartialEq)]
pub struct Row {
    /// The dimension's value (a user id, a stage id, `none`).
    pub key: String,
    /// What to show for it, looked up by the metric.
    pub label: String,
    pub value: MetricValue,
}

impl Row {
    pub fn new(key: impl Into<String>, label: impl Into<String>, value: MetricValue) -> Self {
        Self {
            key: key.into(),
            label: label.into(),
            value,
        }
    }
}

/// What a metric answers for one period.
#[derive(Debug, Clone, PartialEq)]
pub struct MetricAnswer {
    pub total: MetricValue,
    /// One value per bucket of [`MetricQuery::buckets`], in order.
    pub series: Option<Vec<MetricValue>>,
    /// The breakdown's rows, the largest first, at most the limit.
    pub rows: Option<Vec<Row>>,
    /// Everything past the rows, together; `None` when nothing was left out.
    pub other: Option<MetricValue>,
}

impl MetricAnswer {
    pub fn total(total: MetricValue) -> Self {
        Self {
            total,
            series: None,
            rows: None,
            other: None,
        }
    }

    /// The total and one value per bucket.
    pub fn series(total: MetricValue, points: Vec<MetricValue>) -> Self {
        Self {
            series: Some(points),
            ..Self::total(total)
        }
    }

    /// The total and every group: ranks them, keeps `limit` and adds up the
    /// rest as `other` (no `other` for durations, which don't add up).
    pub fn breakdown(total: MetricValue, mut rows: Vec<Row>, limit: usize) -> Self {
        rows.sort_by(|a, b| rank(&b.value, &a.value).then_with(|| a.label.cmp(&b.label)));
        let rest = rows.split_off(limit.min(rows.len()));
        let other = sum(rest.iter().map(|row| &row.value));
        Self {
            rows: Some(rows),
            other,
            ..Self::total(total)
        }
    }

    /// The total of a series: the sum of its points, for kinds that add up.
    pub fn summed_series(kind: MetricKind, points: Vec<MetricValue>) -> Self {
        let total = sum(points.iter()).unwrap_or_else(|| MetricValue::empty(kind));
        Self::series(total, points)
    }

    /// The keys of a breakdown's rows, in order: the ones whose names an
    /// app looks up.
    pub fn row_keys(&self) -> Vec<String> {
        self.rows
            .iter()
            .flatten()
            .map(|row| row.key.clone())
            .collect()
    }

    /// Names the rows whose key `names` has; the others keep their label.
    pub fn relabel(&mut self, names: &HashMap<String, String>) {
        for row in self.rows.iter_mut().flatten() {
            if let Some(name) = names.get(&row.key) {
                row.label.clone_from(name);
            }
        }
    }
}

/// The order of two values in a breakdown.
fn rank(a: &MetricValue, b: &MetricValue) -> Ordering {
    match (a, b) {
        (MetricValue::Count { value: a }, MetricValue::Count { value: b }) => a.cmp(b),
        (MetricValue::Money { totals: a }, MetricValue::Money { totals: b }) => {
            let main = |totals: &MoneyTotals| totals.primary().map_or(0, |(_, minor)| minor);
            main(a).cmp(&main(b))
        }
        (MetricValue::Ratio { value: a, .. }, MetricValue::Ratio { value: b, .. }) => {
            a.unwrap_or(-1.0).total_cmp(&b.unwrap_or(-1.0))
        }
        (
            MetricValue::Duration {
                median_seconds: a, ..
            },
            MetricValue::Duration {
                median_seconds: b, ..
            },
        ) => a.cmp(b),
        _ => Ordering::Equal,
    }
}

/// Values of one kind added up: counts and money sum, ratios sum their
/// parts. `None` for none, for durations (a median doesn't add up) and for
/// mixed kinds.
pub fn sum<'a>(values: impl IntoIterator<Item = &'a MetricValue>) -> Option<MetricValue> {
    let mut values = values.into_iter();
    let mut total = values.next()?.clone();
    for value in values {
        total = match (total, value) {
            (MetricValue::Count { value: a }, MetricValue::Count { value: b }) => {
                MetricValue::count(a.saturating_add(*b))
            }
            (MetricValue::Money { totals: mut a }, MetricValue::Money { totals: b }) => {
                a.merge(b);
                MetricValue::money(a)
            }
            (
                MetricValue::Ratio {
                    numerator: an,
                    denominator: ad,
                    ..
                },
                MetricValue::Ratio {
                    numerator: bn,
                    denominator: bd,
                    ..
                },
            ) => MetricValue::ratio(an.saturating_add(*bn), ad.saturating_add(*bd)),
            _ => return None,
        };
    }
    match total {
        MetricValue::Duration { .. } => None,
        total => Some(total),
    }
}

/// What an app's overview page shows. Written once per app, next to its
/// catalogue; a test checks it against the catalogue
/// ([`Catalogue::check_layout`](crate::Catalogue::check_layout)).
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct OverviewLayout {
    /// The KPI row, in order.
    pub kpis: &'static [&'static str],
    /// Charts over time, in the range's bucket.
    pub series: &'static [&'static str],
    /// Breakdowns: a metric and the dimension it is split by.
    pub breakdowns: &'static [(&'static str, &'static str)],
    /// Rows per breakdown.
    pub breakdown_limit: usize,
}

#[cfg(test)]
mod tests {
    use super::*;

    static SPEC: MetricSpec = MetricSpec {
        dimensions: &["owner"],
        ..MetricSpec::count("crm.deals_won", "crm.dealsWon", "Deals won.")
    };

    #[test]
    fn grouping_follows_the_entry() {
        assert_eq!(
            Grouping::parse(&SPEC, None).expect("total"),
            Grouping::Total
        );
        assert_eq!(
            Grouping::parse(&SPEC, Some(" ")).expect("total"),
            Grouping::Total
        );
        assert_eq!(
            Grouping::parse(&SPEC, Some("week")).expect("series"),
            Grouping::Bucket(Bucket::Week)
        );
        assert_eq!(
            Grouping::parse(&SPEC, Some("owner")).expect("breakdown"),
            Grouping::Dimension("owner".to_owned())
        );
        for refused in ["hour", "stage"] {
            let error = Grouping::parse(&SPEC, Some(refused)).expect_err("refused");
            assert_eq!(error.code(), "BAD_GROUPING");
        }
    }

    #[test]
    fn breakdowns_rank_keep_the_limit_and_add_up_the_rest() {
        let rows = vec![
            Row::new("usr_a", "Ann", MetricValue::count(2)),
            Row::new("usr_b", "Bob", MetricValue::count(9)),
            Row::new("usr_c", "Cas", MetricValue::count(2)),
            Row::new("usr_d", "Dee", MetricValue::count(1)),
            Row::new("none", "No owner", MetricValue::count(3)),
        ];
        let answer = MetricAnswer::breakdown(MetricValue::count(17), rows.clone(), 3);
        let keys: Vec<&str> = answer
            .rows
            .iter()
            .flatten()
            .map(|row| row.key.as_str())
            .collect();
        assert_eq!(keys, ["usr_b", "none", "usr_a"]);
        assert_eq!(answer.other, Some(MetricValue::count(3)));
        let all = MetricAnswer::breakdown(MetricValue::count(17), rows, 10);
        assert_eq!(all.rows.map(|rows| rows.len()), Some(5));
        assert_eq!(all.other, None);
    }

    #[test]
    fn values_add_up_by_kind() {
        assert_eq!(
            sum(&[MetricValue::count(2), MetricValue::count(3)]),
            Some(MetricValue::count(5))
        );
        assert_eq!(
            sum(&[MetricValue::ratio(1, 2), MetricValue::ratio(1, 2)]),
            Some(MetricValue::ratio(2, 4))
        );
        let mut eur = MoneyTotals::single("EUR", 100);
        let usd = MoneyTotals::single("USD", 50);
        let summed = sum(&[
            MetricValue::money(eur.clone()),
            MetricValue::money(usd.clone()),
        ]);
        eur.merge(&usd);
        assert_eq!(summed, Some(MetricValue::money(eur)));
        assert_eq!(
            sum(&[
                MetricValue::durations(vec![1]),
                MetricValue::durations(vec![2])
            ]),
            None
        );
        assert_eq!(
            sum(&[MetricValue::count(1), MetricValue::ratio(1, 2)]),
            None
        );
        assert_eq!(sum(&[]), None);
        let series = MetricAnswer::summed_series(
            MetricKind::Count,
            vec![MetricValue::count(1), MetricValue::count(4)],
        );
        assert_eq!(series.total, MetricValue::count(5));
        assert_eq!(
            MetricAnswer::summed_series(MetricKind::Duration, Vec::new()).total,
            MetricValue::empty(MetricKind::Duration)
        );
    }
}
