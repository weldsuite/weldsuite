//! A metric's value by its kind, and the change against the previous period.

use serde::Serialize;

use crate::catalogue::{MetricKind, Polarity};
use crate::money::MoneyTotals;

/// One value of a metric (`analyticsValueSchema`).
#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(tag = "kind", rename_all = "snake_case")]
pub enum MetricValue {
    Count {
        value: i64,
    },
    Money {
        /// Per currency, the largest total first.
        totals: MoneyTotals,
    },
    Ratio {
        numerator: i64,
        denominator: i64,
        /// From 0 to 1, four decimals; `None` without a denominator.
        value: Option<f64>,
    },
    #[serde(rename_all = "camelCase")]
    Duration {
        median_seconds: Option<i64>,
        average_seconds: Option<i64>,
        /// How many durations were measured.
        count: i64,
    },
}

impl MetricValue {
    pub fn count(value: i64) -> Self {
        Self::Count { value }
    }

    pub fn money(totals: MoneyTotals) -> Self {
        Self::Money { totals }
    }

    /// `numerator / denominator`, rounded to four decimals.
    pub fn ratio(numerator: i64, denominator: i64) -> Self {
        #[allow(clippy::cast_precision_loss)] // counts far below 2^52
        let value = (denominator != 0)
            .then(|| (numerator as f64 / denominator as f64 * 10_000.0).round() / 10_000.0);
        Self::Ratio {
            numerator,
            denominator,
            value,
        }
    }

    /// The median and the average (whole seconds, rounded) of `seconds`.
    pub fn durations(mut seconds: Vec<i64>) -> Self {
        let count = i64::try_from(seconds.len()).unwrap_or(i64::MAX);
        if seconds.is_empty() {
            return Self::Duration {
                median_seconds: None,
                average_seconds: None,
                count: 0,
            };
        }
        seconds.sort_unstable();
        let middle = seconds.len() / 2;
        let median = if seconds.len().is_multiple_of(2) {
            round_half(
                i128::from(seconds[middle - 1]) + i128::from(seconds[middle]),
                2,
            )
        } else {
            seconds[middle]
        };
        let sum: i128 = seconds.iter().map(|s| i128::from(*s)).sum();
        Self::Duration {
            median_seconds: Some(median),
            average_seconds: Some(round_half(sum, i128::from(count))),
            count,
        }
    }

    /// A duration measured elsewhere (in SQL): median and average already
    /// computed.
    pub fn duration(median_seconds: Option<i64>, average_seconds: Option<i64>, count: i64) -> Self {
        Self::Duration {
            median_seconds,
            average_seconds,
            count,
        }
    }

    /// The value of nothing of this kind: 0, no money, no ratio, no
    /// duration.
    pub fn empty(kind: MetricKind) -> Self {
        match kind {
            MetricKind::Count => Self::count(0),
            MetricKind::Money => Self::money(MoneyTotals::new()),
            MetricKind::Ratio => Self::ratio(0, 0),
            MetricKind::Duration => Self::durations(Vec::new()),
        }
    }

    pub fn kind(&self) -> MetricKind {
        match self {
            Self::Count { .. } => MetricKind::Count,
            Self::Money { .. } => MetricKind::Money,
            Self::Ratio { .. } => MetricKind::Ratio,
            Self::Duration { .. } => MetricKind::Duration,
        }
    }
}

/// `sum / count` rounded half away from zero.
fn round_half(sum: i128, count: i128) -> i64 {
    if count == 0 {
        return 0;
    }
    let doubled = sum * 2;
    let rounded = if doubled >= 0 {
        (doubled + count) / (count * 2)
    } else {
        (doubled - count) / (count * 2)
    };
    i64::try_from(rounded).unwrap_or(if rounded > 0 { i64::MAX } else { i64::MIN })
}

/// Which way a value moved.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum Direction {
    Up,
    Down,
    Flat,
}

/// The change against the previous period (`analyticsChangeSchema`).
#[derive(Debug, Clone, Copy, PartialEq, Serialize)]
pub struct Change {
    pub direction: Direction,
    /// Percent, one decimal; `None` when the previous value was 0.
    pub percent: Option<f64>,
    /// From the metric's polarity; `None` when neutral or unchanged.
    pub good: Option<bool>,
}

/// The numbers two values are compared on: a count, the current period's
/// main currency, a ratio, a median duration.
fn compared(current: &MetricValue, previous: &MetricValue) -> Option<(f64, f64)> {
    #[allow(clippy::cast_precision_loss)] // a percent change, shown to one decimal
    match (current, previous) {
        (MetricValue::Count { value: a }, MetricValue::Count { value: b }) => {
            Some((*a as f64, *b as f64))
        }
        (MetricValue::Money { totals: a }, MetricValue::Money { totals: b }) => {
            let currency = a.primary().or_else(|| b.primary())?.0;
            Some((a.get(currency) as f64, b.get(currency) as f64))
        }
        (MetricValue::Ratio { value: a, .. }, MetricValue::Ratio { value: b, .. }) => {
            Some(((*a)?, (*b)?))
        }
        (
            MetricValue::Duration {
                median_seconds: a, ..
            },
            MetricValue::Duration {
                median_seconds: b, ..
            },
        ) => Some(((*a)? as f64, (*b)? as f64)),
        _ => None,
    }
}

impl Change {
    /// The change from `previous` to `current`; `None` when there is
    /// nothing to compare (different kinds, no ratio or duration in one of
    /// the periods).
    pub fn between(
        current: &MetricValue,
        previous: &MetricValue,
        polarity: Polarity,
    ) -> Option<Self> {
        let (now, before) = compared(current, previous)?;
        let direction = if (now - before).abs() < f64::EPSILON {
            Direction::Flat
        } else if now > before {
            Direction::Up
        } else {
            Direction::Down
        };
        let percent = if direction == Direction::Flat {
            Some(0.0)
        } else if before == 0.0 {
            None
        } else {
            Some(((now - before) / before.abs() * 1000.0).round() / 10.0)
        };
        let good = match (direction, polarity) {
            (Direction::Flat, _) | (_, Polarity::Neutral) => None,
            (direction, Polarity::HigherIsBetter) => Some(direction == Direction::Up),
            (direction, Polarity::LowerIsBetter) => Some(direction == Direction::Down),
        };
        Some(Self {
            direction,
            percent,
            good,
        })
    }
}

#[cfg(test)]
mod tests {
    use serde_json::json;

    use super::*;

    #[test]
    fn values_serialize_by_kind() {
        assert_eq!(
            serde_json::to_value(MetricValue::count(3)).expect("json"),
            json!({ "kind": "count", "value": 3 })
        );
        assert_eq!(
            serde_json::to_value(MetricValue::ratio(1, 3)).expect("json"),
            json!({ "kind": "ratio", "numerator": 1, "denominator": 3, "value": 0.3333 })
        );
        assert_eq!(
            serde_json::to_value(MetricValue::ratio(0, 0)).expect("json"),
            json!({ "kind": "ratio", "numerator": 0, "denominator": 0, "value": null })
        );
        assert_eq!(
            serde_json::to_value(MetricValue::money(MoneyTotals::single("EUR", 1250)))
                .expect("json"),
            json!({ "kind": "money", "totals": [{ "currency": "EUR", "minor": 1250 }] })
        );
        assert_eq!(
            serde_json::to_value(MetricValue::durations(vec![60, 30, 90, 10])).expect("json"),
            json!({ "kind": "duration", "medianSeconds": 45, "averageSeconds": 48, "count": 4 })
        );
        assert_eq!(
            serde_json::to_value(MetricValue::empty(MetricKind::Duration)).expect("json"),
            json!({ "kind": "duration", "medianSeconds": null, "averageSeconds": null, "count": 0 })
        );
        assert_eq!(
            MetricValue::durations(vec![5, 1, 9]).kind(),
            MetricKind::Duration
        );
    }

    #[test]
    fn changes_follow_the_polarity() {
        let up = Change::between(
            &MetricValue::count(120),
            &MetricValue::count(100),
            Polarity::HigherIsBetter,
        )
        .expect("a change");
        assert_eq!(up.direction, Direction::Up);
        assert_eq!(up.percent, Some(20.0));
        assert_eq!(up.good, Some(true));

        let slower = Change::between(
            &MetricValue::duration(Some(90), None, 3),
            &MetricValue::duration(Some(60), None, 3),
            Polarity::LowerIsBetter,
        )
        .expect("a change");
        assert_eq!(slower.percent, Some(50.0));
        assert_eq!(slower.good, Some(false));

        let flat = Change::between(
            &MetricValue::count(0),
            &MetricValue::count(0),
            Polarity::HigherIsBetter,
        )
        .expect("a change");
        assert_eq!(
            (flat.direction, flat.percent, flat.good),
            (Direction::Flat, Some(0.0), None)
        );

        let from_nothing = Change::between(
            &MetricValue::count(4),
            &MetricValue::count(0),
            Polarity::Neutral,
        )
        .expect("a change");
        assert_eq!((from_nothing.percent, from_nothing.good), (None, None));

        assert_eq!(
            Change::between(
                &MetricValue::ratio(1, 0),
                &MetricValue::ratio(1, 2),
                Polarity::HigherIsBetter
            ),
            None
        );
        assert_eq!(
            Change::between(
                &MetricValue::count(1),
                &MetricValue::ratio(1, 2),
                Polarity::Neutral
            ),
            None
        );
    }

    #[test]
    fn money_compares_the_main_currency() {
        let mut now = MoneyTotals::single("EUR", 15_000);
        now.add("USD", 100);
        let before = MoneyTotals::single("EUR", 10_000);
        let change = Change::between(
            &MetricValue::money(now),
            &MetricValue::money(before),
            Polarity::HigherIsBetter,
        )
        .expect("a change");
        assert_eq!(change.percent, Some(50.0));
        // Nothing now in a currency there was before: a fall to 0.
        let change = Change::between(
            &MetricValue::money(MoneyTotals::new()),
            &MetricValue::money(MoneyTotals::single("EUR", 10)),
            Polarity::HigherIsBetter,
        )
        .expect("a change");
        assert_eq!(
            (change.direction, change.percent),
            (Direction::Down, Some(-100.0))
        );
    }

    #[test]
    fn averages_round_half_away_from_zero() {
        assert_eq!(round_half(5, 2), 3);
        assert_eq!(round_half(-5, 2), -3);
        assert_eq!(round_half(4, 3), 1);
        assert_eq!(round_half(1, 0), 0);
    }
}
