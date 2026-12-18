//! Date buckets of a series, cut in the workspace's time zone: hours, days,
//! ISO weeks (Monday first), months, quarters and years.
//!
//! A bucket is keyed by its own first day (`2026-03-09`), or its first hour
//! (`2026-03-09T14:00`) for hours, also when the range starts inside it: the
//! week of a range that starts on a Wednesday is keyed by its Monday, which
//! is what Postgres' `date_trunc` gives. Its moments are clipped to the
//! range, so a count per bucket never reaches outside it.

use jiff::civil::Date;
use jiff::tz::TimeZone;
use jiff::{SignedDuration, Timestamp, ToSpan};
use serde::Serialize;

use crate::range::{Period, quarter_start, start_of_day};
use crate::zone::zone_name;

/// The most buckets a series has; a finer bucket is made coarser to fit.
pub const MAX_BUCKETS: i64 = 1000;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, PartialOrd, Ord, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum Bucket {
    Hour,
    Day,
    Week,
    Month,
    Quarter,
    Year,
}

/// Every bucket, finest first.
pub const BUCKETS: [Bucket; 6] = [
    Bucket::Hour,
    Bucket::Day,
    Bucket::Week,
    Bucket::Month,
    Bucket::Quarter,
    Bucket::Year,
];

impl Bucket {
    pub fn as_str(self) -> &'static str {
        match self {
            Self::Hour => "hour",
            Self::Day => "day",
            Self::Week => "week",
            Self::Month => "month",
            Self::Quarter => "quarter",
            Self::Year => "year",
        }
    }

    pub fn parse(text: &str) -> Option<Self> {
        BUCKETS.into_iter().find(|bucket| bucket.as_str() == text)
    }

    /// The bucket a series over `days` days uses: hours for one day, days
    /// up to three months, weeks up to a year, then months.
    pub fn for_days(days: i64) -> Self {
        match days {
            ..=1 => Self::Hour,
            2..=92 => Self::Day,
            93..=371 => Self::Week,
            _ => Self::Month,
        }
    }

    /// At most how many buckets `days` days take.
    fn count_for(self, days: i64) -> i64 {
        match self {
            Self::Hour => days * 24,
            Self::Day => days,
            Self::Week => days / 7 + 2,
            Self::Month => days / 28 + 2,
            Self::Quarter => days / 90 + 2,
            Self::Year => days / 365 + 2,
        }
    }

    /// This bucket, or the first coarser one that fits `days` days in
    /// [`MAX_BUCKETS`].
    #[must_use]
    pub fn fit(self, days: i64) -> Self {
        BUCKETS
            .into_iter()
            .filter(|bucket| *bucket >= self)
            .find(|bucket| bucket.count_for(days) <= MAX_BUCKETS)
            .unwrap_or(Self::Year)
    }

    /// The first day of the bucket `date` is in (the date itself for hours
    /// and days).
    pub fn first_day(self, date: Date) -> Date {
        match self {
            Self::Hour | Self::Day => date,
            Self::Week => {
                date.saturating_sub(i64::from(date.weekday().to_monday_zero_offset()).days())
            }
            Self::Month => date.first_of_month(),
            Self::Quarter => quarter_start(date),
            Self::Year => date.first_of_year(),
        }
    }

    /// The first day of the next bucket after the one starting on `first`.
    fn next_day(self, first: Date) -> Date {
        match self {
            Self::Hour | Self::Day => first.saturating_add(1.day()),
            Self::Week => first.saturating_add(7.days()),
            Self::Month => first.saturating_add(1.month()),
            Self::Quarter => first.saturating_add(3.months()),
            Self::Year => first.saturating_add(1.year()),
        }
    }

    /// `date_trunc('<unit>', <local>)` of a column in the workspace's zone,
    /// for statements that group in SQL. `column` is a trusted SQL
    /// expression; `utc_naive` says it is a `timestamp` holding UTC (most
    /// tenant columns) rather than a `timestamptz`. The zone is a checked
    /// IANA name, so it is written as a literal.
    pub fn sql_trunc(self, column: &str, utc_naive: bool, zone: &TimeZone) -> String {
        let name = zone_name(zone);
        let name = if name
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'/' | b'_' | b'-' | b'+'))
        {
            name
        } else {
            "UTC"
        };
        let local = if utc_naive {
            format!("(({column}) at time zone 'UTC') at time zone '{name}'")
        } else {
            format!("({column}) at time zone '{name}'")
        };
        format!("date_trunc('{}', {local})", self.as_str())
    }

    /// The `to_char` format that turns [`Bucket::sql_trunc`] into a bucket
    /// key.
    pub fn sql_key_format(self) -> &'static str {
        match self {
            Self::Hour => "YYYY-MM-DD\"T\"HH24\":00\"",
            _ => "YYYY-MM-DD",
        }
    }
}

/// One bucket of a series.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct BucketSpan {
    /// `2026-03-09`, or `2026-03-09T14:00` for an hour.
    pub key: String,
    /// The bucket's start, clipped to the range.
    pub start: Timestamp,
    /// The bucket's end (excluded), clipped to the range.
    pub end: Timestamp,
}

/// The buckets that cover a period, in order.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Buckets {
    bucket: Bucket,
    spans: Vec<BucketSpan>,
}

impl Buckets {
    /// The `bucket`s that cover `period` in `zone`, at most [`MAX_BUCKETS`]
    /// (a finer bucket than fits is made coarser).
    pub fn new(bucket: Bucket, period: &Period, zone: &TimeZone) -> Self {
        let bucket = bucket.fit(period.days.count());
        let mut spans = Vec::new();
        if bucket == Bucket::Hour {
            // Whole hours from local midnight stay on the local clock's hours
            // across a change of offset: a spring day has 23, an autumn day
            // 25 (with its repeated hour keyed twice).
            let mut at = period.start;
            while at < period.end {
                let next = at
                    .checked_add(SignedDuration::from_hours(1))
                    .map_or(period.end, |next| next.min(period.end));
                spans.push(BucketSpan {
                    key: at
                        .to_zoned(zone.clone())
                        .strftime("%Y-%m-%dT%H:00")
                        .to_string(),
                    start: at,
                    end: next,
                });
                at = next;
            }
            return Self { bucket, spans };
        }
        let mut first = bucket.first_day(period.days.from);
        while first <= period.days.to {
            let next = bucket.next_day(first);
            spans.push(BucketSpan {
                key: first.to_string(),
                start: start_of_day(first, zone).max(period.start),
                end: start_of_day(next, zone).min(period.end),
            });
            if next <= first {
                break;
            }
            first = next;
        }
        Self { bucket, spans }
    }

    pub fn bucket(&self) -> Bucket {
        self.bucket
    }

    pub fn spans(&self) -> &[BucketSpan] {
        &self.spans
    }

    pub fn len(&self) -> usize {
        self.spans.len()
    }

    pub fn is_empty(&self) -> bool {
        self.spans.is_empty()
    }

    /// The bucket a moment falls in; `None` outside the period.
    pub fn index_of(&self, at: Timestamp) -> Option<usize> {
        let index = self.spans.partition_point(|span| span.end <= at);
        self.spans
            .get(index)
            .filter(|span| span.start <= at && at < span.end)
            .map(|_| index)
    }

    /// The bucket with this key (as [`Bucket::sql_trunc`] and
    /// [`Bucket::sql_key_format`] give it).
    pub fn index_of_key(&self, key: &str) -> Option<usize> {
        self.spans.iter().position(|span| span.key == key)
    }

    /// One value per bucket: what `value_of` gives for a bucket's index,
    /// keyed by the bucket.
    pub fn map<T>(&self, mut value_of: impl FnMut(usize, &BucketSpan) -> T) -> Vec<(String, T)> {
        self.spans
            .iter()
            .enumerate()
            .map(|(index, span)| (span.key.clone(), value_of(index, span)))
            .collect()
    }
}

#[cfg(test)]
mod tests {
    use jiff::civil::date;

    use super::*;
    use crate::range::Days;

    fn amsterdam() -> TimeZone {
        TimeZone::get("Europe/Amsterdam").expect("a zone")
    }

    fn period(from: Date, to: Date, zone: &TimeZone) -> Period {
        Period::new(Days::new(from, to), zone)
    }

    #[test]
    fn buckets_get_coarser_to_fit() {
        assert_eq!(Bucket::for_days(1), Bucket::Hour);
        assert_eq!(Bucket::for_days(30), Bucket::Day);
        assert_eq!(Bucket::for_days(365), Bucket::Week);
        assert_eq!(Bucket::for_days(800), Bucket::Month);
        assert_eq!(Bucket::Hour.fit(30), Bucket::Hour);
        assert_eq!(Bucket::Hour.fit(60), Bucket::Day);
        assert_eq!(Bucket::Day.fit(3_000), Bucket::Week);
        assert_eq!(Bucket::Year.fit(1), Bucket::Year);
        assert_eq!(Bucket::parse("quarter"), Some(Bucket::Quarter));
        assert_eq!(Bucket::parse("fortnight"), None);
    }

    #[test]
    fn weeks_start_on_monday_and_are_clipped_to_the_range() {
        let zone = amsterdam();
        // Wednesday 2026-03-04 to Sunday 2026-03-15.
        let p = period(date(2026, 3, 4), date(2026, 3, 15), &zone);
        let buckets = Buckets::new(Bucket::Week, &p, &zone);
        let keys: Vec<&str> = buckets.spans().iter().map(|s| s.key.as_str()).collect();
        assert_eq!(keys, ["2026-03-02", "2026-03-09"]);
        assert_eq!(buckets.spans()[0].start, p.start);
        assert_eq!(buckets.spans()[1].end, p.end);
        assert_eq!(buckets.spans()[0].end.to_string(), "2026-03-08T23:00:00Z");
    }

    #[test]
    fn months_quarters_and_years() {
        let zone = TimeZone::UTC;
        let p = period(date(2025, 11, 20), date(2026, 2, 3), &zone);
        let keys = |bucket| {
            Buckets::new(bucket, &p, &zone)
                .spans()
                .iter()
                .map(|s| s.key.clone())
                .collect::<Vec<_>>()
        };
        assert_eq!(
            keys(Bucket::Month),
            ["2025-11-01", "2025-12-01", "2026-01-01", "2026-02-01"]
        );
        assert_eq!(keys(Bucket::Quarter), ["2025-10-01", "2026-01-01"]);
        assert_eq!(keys(Bucket::Year), ["2025-01-01", "2026-01-01"]);
        assert_eq!(keys(Bucket::Day).len(), 76);
    }

    #[test]
    fn hours_follow_the_clock_change() {
        let zone = amsterdam();
        // Summer time starts at 02:00 on 2026-03-29: that day has 23 hours.
        let p = period(date(2026, 3, 29), date(2026, 3, 29), &zone);
        let buckets = Buckets::new(Bucket::Hour, &p, &zone);
        assert_eq!(buckets.len(), 23);
        assert_eq!(buckets.spans()[0].key, "2026-03-29T00:00");
        assert_eq!(buckets.spans()[2].key, "2026-03-29T03:00");
        assert_eq!(buckets.spans()[22].end, p.end);
    }

    #[test]
    fn a_moment_finds_its_bucket() {
        let zone = amsterdam();
        let p = period(date(2026, 3, 9), date(2026, 3, 15), &zone);
        let buckets = Buckets::new(Bucket::Day, &p, &zone);
        let at = |text: &str| text.parse::<Timestamp>().expect("a timestamp");
        // 00:30 on the 10th in Amsterdam is still the 9th in UTC.
        assert_eq!(buckets.index_of(at("2026-03-09T23:30:00Z")), Some(1));
        assert_eq!(buckets.index_of(at("2026-03-08T22:59:59Z")), None);
        assert_eq!(buckets.index_of(at("2026-03-15T23:00:00Z")), None);
        assert_eq!(buckets.index_of_key("2026-03-12"), Some(3));
        let counts = buckets.map(|index, _| index * 2);
        assert_eq!(counts[6], ("2026-03-15".to_owned(), 12));
    }

    #[test]
    fn sql_buckets_in_the_zone() {
        let zone = amsterdam();
        assert_eq!(
            Bucket::Week.sql_trunc("c.created_at", true, &zone),
            "date_trunc('week', ((c.created_at) at time zone 'UTC') at time zone 'Europe/Amsterdam')"
        );
        assert_eq!(
            Bucket::Day.sql_trunc("o.closed_at", false, &TimeZone::UTC),
            "date_trunc('day', (o.closed_at) at time zone 'UTC')"
        );
        assert_eq!(Bucket::Hour.sql_key_format(), "YYYY-MM-DD\"T\"HH24\":00\"");
    }
}
