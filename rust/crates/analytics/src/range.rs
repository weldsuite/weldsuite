//! Ranges: the days an answer covers, cut at midnight in the workspace's time
//! zone (plans/app-analytics.md, decision 12), and the previous period of the
//! same length it is compared with.
//!
//! A range is a preset (`last_30_days`, `this_month`, …) resolved on "today"
//! in the workspace's zone, or a custom `YYYY-MM-DD..YYYY-MM-DD` with both
//! days included. Internally a period runs from local midnight of its first
//! day (included) to local midnight after its last day (excluded).

use jiff::civil::Date;
use jiff::tz::TimeZone;
use jiff::{Timestamp, ToSpan};

use crate::bucket::Bucket;
use crate::error::AnalyticsError;

/// The longest custom range: ten years.
pub const MAX_RANGE_DAYS: i64 = 3_660;

/// Preset ranges (`ANALYTICS_RANGE_PRESETS` in
/// `@weldsuite/app-api-client/schemas/analytics`).
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash)]
pub enum Preset {
    Today,
    Yesterday,
    Last7Days,
    Last14Days,
    Last30Days,
    Last90Days,
    Last180Days,
    Last365Days,
    ThisWeek,
    LastWeek,
    ThisMonth,
    LastMonth,
    ThisQuarter,
    LastQuarter,
    ThisYear,
    LastYear,
    AllTime,
}

/// Every preset, in the order a picker lists them.
pub const PRESETS: [Preset; 17] = [
    Preset::Today,
    Preset::Yesterday,
    Preset::Last7Days,
    Preset::Last14Days,
    Preset::Last30Days,
    Preset::Last90Days,
    Preset::Last180Days,
    Preset::Last365Days,
    Preset::ThisWeek,
    Preset::LastWeek,
    Preset::ThisMonth,
    Preset::LastMonth,
    Preset::ThisQuarter,
    Preset::LastQuarter,
    Preset::ThisYear,
    Preset::LastYear,
    Preset::AllTime,
];

/// What an overview opens on.
pub const DEFAULT_PRESET: Preset = Preset::Last30Days;

impl Preset {
    pub fn as_str(self) -> &'static str {
        match self {
            Self::Today => "today",
            Self::Yesterday => "yesterday",
            Self::Last7Days => "last_7_days",
            Self::Last14Days => "last_14_days",
            Self::Last30Days => "last_30_days",
            Self::Last90Days => "last_90_days",
            Self::Last180Days => "last_180_days",
            Self::Last365Days => "last_365_days",
            Self::ThisWeek => "this_week",
            Self::LastWeek => "last_week",
            Self::ThisMonth => "this_month",
            Self::LastMonth => "last_month",
            Self::ThisQuarter => "this_quarter",
            Self::LastQuarter => "last_quarter",
            Self::ThisYear => "this_year",
            Self::LastYear => "last_year",
            Self::AllTime => "all_time",
        }
    }

    pub fn parse(text: &str) -> Option<Self> {
        PRESETS.into_iter().find(|preset| preset.as_str() == text)
    }

    /// The days the preset covers when it is `today` in the workspace's
    /// zone. `all_time` starts on `earliest` (the app's oldest record), or
    /// today when there is none.
    pub fn days(self, today: Date, earliest: Option<Date>) -> Days {
        let back = |days: i64| today.saturating_sub(days.days());
        let week = today.saturating_sub(i64::from(today.weekday().to_monday_zero_offset()).days());
        let month = today.first_of_month();
        let quarter = quarter_start(today);
        let year = today.first_of_year();
        match self {
            Self::Today => Days::new(today, today),
            Self::Yesterday => Days::new(back(1), back(1)),
            Self::Last7Days => Days::new(back(6), today),
            Self::Last14Days => Days::new(back(13), today),
            Self::Last30Days => Days::new(back(29), today),
            Self::Last90Days => Days::new(back(89), today),
            Self::Last180Days => Days::new(back(179), today),
            Self::Last365Days => Days::new(back(364), today),
            Self::ThisWeek => Days::new(week, today),
            Self::LastWeek => {
                Days::new(week.saturating_sub(7.days()), week.saturating_sub(1.day()))
            }
            Self::ThisMonth => Days::new(month, today),
            Self::LastMonth => {
                let end = month.saturating_sub(1.day());
                Days::new(end.first_of_month(), end)
            }
            Self::ThisQuarter => Days::new(quarter, today),
            Self::LastQuarter => {
                let end = quarter.saturating_sub(1.day());
                Days::new(quarter_start(end), end)
            }
            Self::ThisYear => Days::new(year, today),
            Self::LastYear => {
                let end = year.saturating_sub(1.day());
                Days::new(end.first_of_year(), end)
            }
            Self::AllTime => Days::new(earliest.map_or(today, |first| first.min(today)), today),
        }
    }
}

/// The first day of the quarter `date` is in.
pub fn quarter_start(date: Date) -> Date {
    let month = date.month() - (date.month() - 1) % 3;
    Date::new(date.year(), month, 1).unwrap_or_else(|_| date.first_of_month())
}

/// A range as asked for: a preset or a custom pair of days.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum RangeKey {
    Preset(Preset),
    /// Both days included.
    Custom {
        from: Date,
        to: Date,
    },
}

impl Default for RangeKey {
    fn default() -> Self {
        Self::Preset(DEFAULT_PRESET)
    }
}

impl RangeKey {
    /// `range` as a query or body value: missing or empty is the default
    /// (`last_30_days`), else a preset or `YYYY-MM-DD..YYYY-MM-DD`.
    pub fn parse(text: Option<&str>) -> Result<Self, AnalyticsError> {
        let Some(text) = text.map(str::trim).filter(|text| !text.is_empty()) else {
            return Ok(Self::default());
        };
        if let Some(preset) = Preset::parse(text) {
            return Ok(Self::Preset(preset));
        }
        let (from, to) = text.split_once("..").ok_or(AnalyticsError::BadRange)?;
        let day = |text: &str| -> Result<Date, AnalyticsError> {
            if text.len() != 10 {
                return Err(AnalyticsError::BadRange);
            }
            text.parse::<Date>().map_err(|_| AnalyticsError::BadRange)
        };
        let (from, to) = (day(from)?, day(to)?);
        let days = Days::new(from, to);
        if to < from || days.count() > MAX_RANGE_DAYS {
            return Err(AnalyticsError::RangeTooLong);
        }
        Ok(Self::Custom { from, to })
    }

    /// `last_30_days`, or `custom`.
    pub fn key(self) -> &'static str {
        match self {
            Self::Preset(preset) => preset.as_str(),
            Self::Custom { .. } => "custom",
        }
    }

    /// The days it covers on `today`.
    pub fn days(self, today: Date, earliest: Option<Date>) -> Days {
        match self {
            Self::Preset(preset) => preset.days(today, earliest),
            Self::Custom { from, to } => Days::new(from, to),
        }
    }
}

/// A run of whole days, both ends included.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Days {
    pub from: Date,
    pub to: Date,
}

impl Days {
    pub fn new(from: Date, to: Date) -> Self {
        Self { from, to }
    }

    /// How many days it covers (at least 1).
    pub fn count(self) -> i64 {
        (self.to.duration_since(self.from).as_secs() / 86_400 + 1).max(1)
    }

    /// The same number of days just before.
    #[must_use]
    pub fn previous(self) -> Self {
        let to = self.from.saturating_sub(1.day());
        Self::new(to.saturating_sub((self.count() - 1).days()), to)
    }

    /// `from` and `to` as `YYYY-MM-DD`.
    pub fn iso(self) -> (String, String) {
        (self.from.to_string(), self.to.to_string())
    }
}

/// Local midnight at the start of `date` in `zone` (the first moment of the
/// day where a change of offset skips midnight).
pub fn start_of_day(date: Date, zone: &TimeZone) -> Timestamp {
    date.to_zoned(zone.clone())
        .map_or(Timestamp::UNIX_EPOCH, |zoned| zoned.timestamp())
}

/// Days and the moments they run between.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Period {
    pub days: Days,
    /// Local midnight of the first day, included.
    pub start: Timestamp,
    /// Local midnight after the last day, excluded.
    pub end: Timestamp,
}

impl Period {
    pub fn new(days: Days, zone: &TimeZone) -> Self {
        Self {
            days,
            start: start_of_day(days.from, zone),
            end: start_of_day(days.to.saturating_add(1.day()), zone),
        }
    }

    /// Whether `at` falls in the period.
    pub fn contains(&self, at: Timestamp) -> bool {
        self.start <= at && at < self.end
    }
}

/// What a metric is asked over: the range resolved in the workspace's zone,
/// the period it is compared with, and the bucket a series over it uses.
#[derive(Debug, Clone, PartialEq)]
pub struct Window {
    pub range: RangeKey,
    pub zone: TimeZone,
    /// Today in the workspace's zone.
    pub today: Date,
    /// When the answer is read (`asOf`).
    pub now: Timestamp,
    pub current: Period,
    /// `None` without comparison, and for `all_time`.
    pub previous: Option<Period>,
    /// The bucket a series over the whole range uses (see
    /// [`Bucket::for_days`]).
    pub bucket: Bucket,
    /// The plan's history window cut the start of the range.
    pub limited: bool,
}

impl Window {
    /// The window of `range` at `now` in `zone`. `earliest` is the day of the
    /// app's oldest record, for `all_time`; `compare` adds the previous
    /// period of the same length.
    pub fn resolve(
        range: RangeKey,
        zone: TimeZone,
        now: Timestamp,
        earliest: Option<Date>,
        compare: bool,
    ) -> Self {
        let today = now.to_zoned(zone.clone()).date();
        let days = range.days(today, earliest);
        let previous = (compare && range != RangeKey::Preset(Preset::AllTime))
            .then(|| Period::new(days.previous(), &zone));
        Self {
            range,
            current: Period::new(days, &zone),
            previous,
            bucket: Bucket::for_days(days.count()),
            today,
            now,
            zone,
            limited: false,
        }
    }

    /// The window cut to history starting on `first_day` (the plan's
    /// window, [`crate::plan::history_start`]); `None` reads it all. A range
    /// that lies wholly before it is refused; a previous period that does
    /// is dropped.
    pub fn within_history(
        &self,
        first_day: Option<Date>,
        history_months: Option<i64>,
    ) -> Result<Self, AnalyticsError> {
        let Some(first) = first_day else {
            return Ok(self.clone());
        };
        if self.current.days.to < first {
            return Err(AnalyticsError::BeyondHistory {
                history_months: history_months.unwrap_or_default(),
            });
        }
        let mut cut = self.clone();
        if cut.current.days.from < first {
            cut.current = Period::new(Days::new(first, cut.current.days.to), &cut.zone);
            cut.limited = true;
        }
        if let Some(previous) = cut.previous {
            if previous.days.to < first {
                cut.previous = None;
                cut.limited = true;
            } else if previous.days.from < first {
                cut.previous = Some(Period::new(Days::new(first, previous.days.to), &cut.zone));
                cut.limited = true;
            }
        }
        Ok(cut)
    }

    /// The same window with the series bucket asked for, made coarser until
    /// the range fits in [`crate::bucket::MAX_BUCKETS`].
    #[must_use]
    pub fn with_bucket(&self, bucket: Bucket) -> Self {
        Self {
            bucket: bucket.fit(self.current.days.count()),
            ..self.clone()
        }
    }
}

#[cfg(test)]
mod tests {
    use jiff::civil::date;

    use super::*;

    fn amsterdam() -> TimeZone {
        TimeZone::get("Europe/Amsterdam").expect("a zone")
    }

    /// 2026-03-15, a Sunday.
    const TODAY: Date = date(2026, 3, 15);

    fn days(range: &str) -> (String, String) {
        RangeKey::parse(Some(range))
            .expect("a range")
            .days(TODAY, Some(date(2024, 5, 2)))
            .iso()
    }

    fn pair(from: &str, to: &str) -> (String, String) {
        (from.to_owned(), to.to_owned())
    }

    #[test]
    fn presets_resolve_on_today() {
        assert_eq!(days("today"), pair("2026-03-15", "2026-03-15"));
        assert_eq!(days("yesterday"), pair("2026-03-14", "2026-03-14"));
        assert_eq!(days("last_7_days"), pair("2026-03-09", "2026-03-15"));
        assert_eq!(days("last_30_days"), pair("2026-02-14", "2026-03-15"));
        assert_eq!(days("this_week"), pair("2026-03-09", "2026-03-15"));
        assert_eq!(days("last_week"), pair("2026-03-02", "2026-03-08"));
        assert_eq!(days("this_month"), pair("2026-03-01", "2026-03-15"));
        assert_eq!(days("last_month"), pair("2026-02-01", "2026-02-28"));
        assert_eq!(days("this_quarter"), pair("2026-01-01", "2026-03-15"));
        assert_eq!(days("last_quarter"), pair("2025-10-01", "2025-12-31"));
        assert_eq!(days("this_year"), pair("2026-01-01", "2026-03-15"));
        assert_eq!(days("last_year"), pair("2025-01-01", "2025-12-31"));
        assert_eq!(days("all_time"), pair("2024-05-02", "2026-03-15"));
        assert_eq!(
            Preset::AllTime.days(TODAY, None).iso(),
            pair("2026-03-15", "2026-03-15")
        );
        assert_eq!(
            days("2026-01-05..2026-01-11"),
            pair("2026-01-05", "2026-01-11")
        );
        assert_eq!(
            RangeKey::parse(None).expect("default").key(),
            "last_30_days"
        );
        assert_eq!(
            RangeKey::parse(Some(" ")).expect("default").key(),
            "last_30_days"
        );
    }

    #[test]
    fn a_bad_range_is_refused() {
        for bad in [
            "next_decade",
            "2026-01-05",
            "2026-1-5..2026-01-11",
            "2026-02-30..2026-03-01",
        ] {
            assert!(
                matches!(RangeKey::parse(Some(bad)), Err(AnalyticsError::BadRange)),
                "{bad}"
            );
        }
        assert!(matches!(
            RangeKey::parse(Some("2026-03-01..2026-02-01")),
            Err(AnalyticsError::RangeTooLong)
        ));
        assert!(matches!(
            RangeKey::parse(Some("2000-01-01..2026-01-01")),
            Err(AnalyticsError::RangeTooLong)
        ));
    }

    #[test]
    fn the_previous_period_has_the_same_length() {
        let days = Preset::Last7Days.days(TODAY, None);
        assert_eq!(days.count(), 7);
        assert_eq!(days.previous().iso(), pair("2026-03-02", "2026-03-08"));
        // A month to date is compared with as many days before it.
        let month = Preset::ThisMonth.days(TODAY, None);
        assert_eq!(month.previous().iso(), pair("2026-02-14", "2026-02-28"));
        assert_eq!(
            Preset::Today.days(TODAY, None).previous().iso(),
            pair("2026-03-14", "2026-03-14")
        );
    }

    #[test]
    fn days_are_cut_at_local_midnight() {
        // 2026-03-15T23:30Z is already Monday the 16th in Amsterdam (UTC+1).
        let now: Timestamp = "2026-03-15T23:30:00Z".parse().expect("a timestamp");
        let window = Window::resolve(
            RangeKey::Preset(Preset::Today),
            amsterdam(),
            now,
            None,
            true,
        );
        assert_eq!(window.today, date(2026, 3, 16));
        assert_eq!(window.current.start.to_string(), "2026-03-15T23:00:00Z");
        assert_eq!(window.current.end.to_string(), "2026-03-16T23:00:00Z");
        let previous = window.previous.expect("a previous period");
        assert_eq!(previous.start.to_string(), "2026-03-14T23:00:00Z");
        assert!(window.current.contains(now));
        assert_eq!(window.bucket, Bucket::Hour);
    }

    #[test]
    fn a_day_with_a_clock_change_is_23_hours() {
        // Summer time starts in Amsterdam on 2026-03-29.
        let window = Window::resolve(
            RangeKey::Custom {
                from: date(2026, 3, 29),
                to: date(2026, 3, 29),
            },
            amsterdam(),
            "2026-04-01T12:00:00Z".parse().expect("a timestamp"),
            None,
            false,
        );
        let hours = window
            .current
            .end
            .duration_since(window.current.start)
            .as_hours();
        assert_eq!(hours, 23);
        assert_eq!(window.previous, None);
    }

    #[test]
    fn all_time_has_nothing_to_compare_with() {
        let window = Window::resolve(
            RangeKey::Preset(Preset::AllTime),
            TimeZone::UTC,
            "2026-03-15T12:00:00Z".parse().expect("a timestamp"),
            Some(date(2023, 1, 1)),
            true,
        );
        assert_eq!(window.previous, None);
        assert_eq!(window.bucket, Bucket::Month);
    }

    #[test]
    fn history_cuts_the_start_of_the_range() {
        let now: Timestamp = "2026-03-15T12:00:00Z".parse().expect("a timestamp");
        let window = Window::resolve(
            RangeKey::Preset(Preset::Last365Days),
            TimeZone::UTC,
            now,
            None,
            true,
        );
        let first = date(2025, 9, 15);
        let cut = window
            .within_history(Some(first), Some(6))
            .expect("in history");
        assert!(cut.limited);
        assert_eq!(cut.current.days.from, first);
        assert_eq!(cut.previous, None);
        assert_eq!(
            window.within_history(None, None).expect("all history"),
            window
        );

        let old = Window::resolve(
            RangeKey::Custom {
                from: date(2020, 1, 1),
                to: date(2020, 1, 31),
            },
            TimeZone::UTC,
            now,
            None,
            true,
        );
        assert!(matches!(
            old.within_history(Some(first), Some(6)),
            Err(AnalyticsError::BeyondHistory { history_months: 6 })
        ));
    }
}
