//! `formatDate` (`packages/core/emails/src/format.ts`): the long date
//! `Intl.DateTimeFormat` writes in the recipient's language
//! (`email-format.date.*`, checked against `Intl` by `pnpm rust:i18n`) and
//! time zone.

use jiff::Timestamp;
use jiff::civil::Weekday;
use jiff::tz::TimeZone;

use crate::{EmailError, EmailLocale};

/// A weekday's long name as the long date writes it
/// (`email-format.date.weekday.<n>`, Monday `0`): Finnish writes
/// "torstaina" there, not "torstai".
fn weekday(day: Weekday, locale: EmailLocale) -> &'static str {
    crate::data::format_text(
        locale,
        &format!("date.weekday.{}", day.to_monday_zero_offset()),
    )
}

/// "Monday, October 5, 2026" / "maandag 5 oktober 2026" for an ISO time in
/// the IANA zone `time_zone` (`formatDate(iso, locale, timeZone)`).
pub fn format_date(iso: &str, locale: EmailLocale, time_zone: &str) -> Result<String, EmailError> {
    let at: Timestamp = iso
        .parse()
        .map_err(|error| EmailError::Date(format!("{iso}: {error}")))?;
    let zone = TimeZone::get(time_zone)
        .map_err(|error| EmailError::Date(format!("{time_zone}: {error}")))?;
    let date = at.to_zoned(zone).date();
    let weekday = weekday(date.weekday(), locale);
    // The language's own order: `email-format.date.long`.
    Ok(weldsuite_i18n::fill(
        crate::data::format_text(locale, "date.long"),
        &[
            ("weekday", weekday),
            (
                "month",
                &crate::data::month_long(locale, u8::try_from(date.month()).unwrap_or(1)),
            ),
            ("d", &date.day().to_string()),
            ("dd", &format!("{:02}", date.day())),
            ("y", &date.year().to_string()),
        ],
    ))
}

/// "Oct 5, 2026" / "5 okt 2026" for an ISO time in the IANA zone
/// `time_zone`: the medium date (`format.date.medium`), as
/// `Intl.DateTimeFormat` writes `{ year: 'numeric', month: 'short', day:
/// 'numeric' }` (`digestDueDate` in `templates/flow/digest.tsx`).
pub(crate) fn format_medium_date(
    iso: &str,
    locale: EmailLocale,
    time_zone: &str,
) -> Result<String, EmailError> {
    let at: Timestamp = iso
        .parse()
        .map_err(|error| EmailError::Date(format!("{iso}: {error}")))?;
    let zone = TimeZone::get(time_zone)
        .map_err(|error| EmailError::Date(format!("{time_zone}: {error}")))?;
    let date = at.to_zoned(zone).date();
    Ok(crate::data::date_style(
        locale,
        "medium",
        i32::from(date.year()),
        u8::try_from(date.month()).unwrap_or(1),
        u8::try_from(date.day()).unwrap_or(1),
    ))
}

#[cfg(test)]
mod tests {
    use super::*;

    /// Node's `Intl.DateTimeFormat` with `{ year: 'numeric', month: 'short', day: 'numeric' }`.
    #[test]
    fn medium_dates_like_intl() {
        let late = "2026-10-04T22:30:00.000Z";
        assert_eq!(
            format_medium_date(late, EmailLocale::EN, "UTC").expect("date"),
            "Oct 4, 2026"
        );
        // Already the 5th in Amsterdam.
        assert_eq!(
            format_medium_date(late, EmailLocale::EN, "Europe/Amsterdam").expect("date"),
            "Oct 5, 2026"
        );
        assert_eq!(
            format_medium_date(late, EmailLocale::from_tag("nl"), "Europe/Amsterdam")
                .expect("date"),
            "5 okt 2026"
        );
        assert!(format_medium_date(late, EmailLocale::EN, "Mars/Olympus").is_err());
    }

    /// Node's `Intl.DateTimeFormat` for the same inputs.
    #[test]
    fn dates_like_intl() {
        let at = "2001-02-03T12:00:00.000Z";
        assert_eq!(
            format_date(at, EmailLocale::EN, "UTC").expect("date"),
            "Saturday, February 3, 2001"
        );
        assert_eq!(
            format_date(at, EmailLocale::from_tag("nl"), "UTC").expect("date"),
            "zaterdag 3 februari 2001"
        );
        // Late on the 23rd in UTC is already the 24th in Amsterdam.
        let late = "2026-11-23T23:30:00.000Z";
        assert_eq!(
            format_date(late, EmailLocale::EN, "Europe/Amsterdam").expect("date"),
            "Tuesday, November 24, 2026"
        );
        assert_eq!(
            format_date(late, EmailLocale::from_tag("nl"), "Europe/Amsterdam").expect("date"),
            "dinsdag 24 november 2026"
        );
        assert!(format_date(at, EmailLocale::EN, "Mars/Olympus").is_err());
    }
}
