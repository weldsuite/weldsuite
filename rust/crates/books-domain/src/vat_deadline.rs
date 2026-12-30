//! The last day to file and pay a VAT return, per country.

use crate::dates::{add_days, add_months, end_of_month, weekday_of};

/// The last day to file and pay the VAT return of a period that ended on
/// `period_end`.
///
/// - Belgium: the 20th of the next month for a month, the 25th for a
///   quarter, on the next working day when that is no working day.
/// - Germany: the 10th of the next month, on the next working day when that
///   is no working day. A taxpayer with the extension
///   (Dauerfristverlängerung) has a month more, which WeldBooks does not know.
/// - France: between the 15th and the 24th of the next month, by legal form,
///   department and SIREN (BOI-TVA-DECLA-20-20-10-10). WeldBooks says the
///   15th, the first of those days, so that nobody is late.
/// - The Netherlands: the last day of the month after a month or quarter, 31
///   March after a year. The Belastingdienst does not move it for a weekend.
pub fn vat_deadline(country: &str, period_type: &str, period_end: &str) -> Option<String> {
    match country {
        "BE" => {
            let day = if period_type == "monthly" { 20 } else { 25 };
            working_day(country, &day_after(period_end, 1, day)?)
        }
        "DE" => working_day(country, &day_after(period_end, 1, 10)?),
        "FR" => working_day(country, &day_after(period_end, 1, 15)?),
        _ => {
            let after = if period_type == "yearly" { 3 } else { 1 };
            end_of_month(&add_months(period_end, after)?)
        }
    }
}

/// When the VAT of the quarter `today` is in is paid.
pub fn vat_due_of_quarter(country: &str, today: &str) -> Option<String> {
    let month: i64 = today.get(5..7)?.parse().ok()?;
    let to_end = 2 - (month - 1) % 3;
    let last_month = add_months(&format!("{}-01", today.get(..7)?), to_end)?;
    vat_deadline(country, "quarterly", &end_of_month(&last_month)?)
}

/// Day `day` of the month `months` after the one `date` is in.
fn day_after(date: &str, months: i64, day: u8) -> Option<String> {
    let first = add_months(&format!("{}-01", date.get(..7)?), months)?;
    Some(format!("{}-{day:02}", first.get(..7)?))
}

/// `date`, or the first day after it that is no weekend or public holiday.
fn working_day(country: &str, date: &str) -> Option<String> {
    let mut day = date.to_owned();
    while matches!(weekday_of(&day)?, 0 | 6) || is_holiday(country, &day)? {
        day = add_days(&day, 1)?;
    }
    Some(day)
}

/// Whether `date` is a public holiday of the whole country.
fn is_holiday(country: &str, date: &str) -> Option<bool> {
    /// Holidays on a fixed day, and by the days after Easter Sunday.
    type Holidays = (&'static [&'static str], &'static [i64]);
    let (fixed, after_easter): Holidays = match country {
        "BE" => (
            &[
                "01-01", "05-01", "07-21", "08-15", "11-01", "11-11", "12-25",
            ],
            &[1, 39, 50],
        ),
        "DE" => (
            &["01-01", "05-01", "10-03", "12-25", "12-26"],
            &[-2, 1, 39, 50],
        ),
        "FR" => (
            &[
                "01-01", "05-01", "05-08", "07-14", "08-15", "11-01", "11-11", "12-25",
            ],
            &[1, 39, 50],
        ),
        _ => return Some(false),
    };
    let easter = easter_sunday(date.get(..4)?.parse().ok()?);
    Some(
        fixed.contains(&date.get(5..)?)
            || after_easter
                .iter()
                .any(|days| add_days(&easter, *days).as_deref() == Some(date)),
    )
}

/// Easter Sunday of a year (the Gregorian computus).
#[allow(clippy::many_single_char_names, reason = "the letters of the computus")]
fn easter_sunday(year: i64) -> String {
    let a = year % 19;
    let (b, c) = (year / 100, year % 100);
    let h = (19 * a + b - b / 4 - (b - (b + 8) / 25 + 1) / 3 + 15) % 30;
    let l = (32 + 2 * (b % 4) + 2 * (c / 4) - h - c % 4) % 7;
    let m = (a + 11 * h + 22 * l) / 451;
    let n = h + l - 7 * m + 114;
    format!("{year:04}-{:02}-{:02}", n / 31, n % 31 + 1)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn dutch_returns_are_due_at_the_end_of_the_next_month() {
        let due = |kind: &str, end: &str| vat_deadline("NL", kind, end).unwrap_or_default();
        assert_eq!(due("quarterly", "2026-12-31"), "2027-01-31");
        assert_eq!(due("quarterly", "2027-03-31"), "2027-04-30");
        assert_eq!(due("monthly", "2027-01-31"), "2027-02-28");
        assert_eq!(due("monthly", "2028-01-31"), "2028-02-29");
        assert_eq!(due("yearly", "2026-12-31"), "2027-03-31");
    }

    #[test]
    fn belgian_returns_are_due_on_the_20th_or_25th_or_the_next_working_day() {
        let due = |kind: &str, end: &str| vat_deadline("BE", kind, end).unwrap_or_default();
        assert_eq!(due("quarterly", "2026-12-31"), "2027-01-25");
        // 25 April 2027 is a Sunday.
        assert_eq!(due("quarterly", "2027-03-31"), "2027-04-26");
        assert_eq!(due("monthly", "2027-01-31"), "2027-02-22");
        // 20 April 2026 is a Monday two weeks after Easter; 20 April 1992 was Easter Monday.
        assert_eq!(due("monthly", "2026-03-31"), "2026-04-20");
        assert_eq!(due("monthly", "1992-03-31"), "1992-04-21");
    }

    #[test]
    fn german_returns_are_due_on_the_10th_or_the_next_working_day() {
        let due = |kind: &str, end: &str| vat_deadline("DE", kind, end).unwrap_or_default();
        // 10 January 2027 is a Sunday, 10 April a Saturday.
        assert_eq!(due("quarterly", "2026-12-31"), "2027-01-11");
        assert_eq!(due("quarterly", "2027-03-31"), "2027-04-12");
        assert_eq!(due("monthly", "2027-01-31"), "2027-02-10");
        // Good Friday 10 April 2020, then the Easter weekend.
        assert_eq!(due("monthly", "2020-03-31"), "2020-04-14");
    }

    #[test]
    fn french_returns_are_due_from_the_15th_or_the_next_working_day() {
        let due = |kind: &str, end: &str| vat_deadline("FR", kind, end).unwrap_or_default();
        assert_eq!(due("quarterly", "2026-12-31"), "2027-01-15");
        // 15 August 2027 is a Sunday and a holiday, 15 May 2027 a Saturday before Whit Monday.
        assert_eq!(due("monthly", "2027-07-31"), "2027-08-16");
        assert_eq!(due("monthly", "2027-04-30"), "2027-05-18");
    }

    #[test]
    fn easter() {
        assert_eq!(easter_sunday(2026), "2026-04-05");
        assert_eq!(easter_sunday(2027), "2027-03-28");
        assert_eq!(easter_sunday(2038), "2038-04-25");
    }

    #[test]
    fn vat_is_due_after_the_quarter() {
        let due =
            |country: &str, today: &str| vat_due_of_quarter(country, today).unwrap_or_default();
        assert_eq!(due("NL", "2026-12-29"), "2027-01-31");
        assert_eq!(due("NL", "2027-01-11"), "2027-04-30");
        assert_eq!(due("NL", "2027-02-28"), "2027-04-30");
        assert_eq!(due("BE", "2026-12-29"), "2027-01-25");
    }
}
