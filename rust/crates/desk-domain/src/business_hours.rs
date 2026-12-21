//! The helpdesk's business hours: `helpdesk_settings.general.businessHours`,
//! the calendar an SLA policy set to "Helpdesk business hours" counts on
//! ([`crate::sla::business_hours`], [`crate::sla_calendar`]).
//!
//! The stored shape is the one [`crate::sla_calendar::to_calendar`] reads and
//! a policy's own hours use: `{ timezone, monday..sunday: { isOpen, openTime,
//! closeTime }, holidays: [{ date, name, isRecurring }] }`. The desk API
//! checks a body with the helpers here before it writes the shape, so the
//! engine never meets hours it would read differently from what was typed.

use jiff::civil::Date;
use serde_json::Value;
use weldsuite_db::PgPool;

use crate::sla_calendar::timezone_is_known;

/// The weekdays, in the order the settings screen lists them.
pub const WEEKDAYS: [&str; 7] = [
    "monday",
    "tuesday",
    "wednesday",
    "thursday",
    "friday",
    "saturday",
    "sunday",
];

/// `HH:MM` as minutes after midnight (`00:00` to `24:00`), strictly: two
/// digits each, so a stored value always reads back the same.
pub fn parse_time(text: &str) -> Option<u32> {
    let bytes = text.as_bytes();
    if bytes.len() != 5 || bytes[2] != b':' {
        return None;
    }
    let digits = |pair: &[u8]| -> Option<u32> {
        pair.iter()
            .all(u8::is_ascii_digit)
            .then(|| u32::from(pair[0] - b'0') * 10 + u32::from(pair[1] - b'0'))
    };
    let (hours, minutes) = (digits(&bytes[..2])?, digits(&bytes[3..])?);
    let total = hours * 60 + minutes;
    (minutes < 60 && total <= 24 * 60).then_some(total)
}

/// `YYYY-MM-DD`, and a day that exists (2026-02-30 does not).
pub fn is_calendar_date(text: &str) -> bool {
    let bytes = text.as_bytes();
    if bytes.len() != 10 || bytes[4] != b'-' || bytes[7] != b'-' {
        return false;
    }
    let number = |range: std::ops::Range<usize>| -> Option<i16> {
        let part = &text[range];
        part.bytes()
            .all(|b| b.is_ascii_digit())
            .then(|| part.parse().ok())
            .flatten()
    };
    let (Some(year), Some(month), Some(day)) = (number(0..4), number(5..7), number(8..10)) else {
        return false;
    };
    let (Ok(month), Ok(day)) = (i8::try_from(month), i8::try_from(day)) else {
        return false;
    };
    year >= 1 && Date::new(year, month, day).is_ok()
}

/// An IANA zone the SLA engine knows (or a `±HH:MM` offset). The engine
/// reads an unknown zone as UTC, so a typo would shift every due time.
pub fn is_known_timezone(name: &str) -> bool {
    timezone_is_known(name)
}

/// The helpdesk's stored hours; `Null` when none were ever saved.
pub async fn read(db: &PgPool) -> Result<Value, sea_orm::DbErr> {
    use sea_orm::{ColumnTrait, EntityTrait, QueryFilter, QuerySelect};
    use weldsuite_schema::tenant::helpdesk_settings;
    let general: Option<Option<Value>> = helpdesk_settings::Entity::find()
        .select_only()
        .column(helpdesk_settings::Column::General)
        .filter(helpdesk_settings::Column::DeletedAt.is_null())
        .into_tuple()
        .one(&weldsuite_db::orm(db))
        .await?;
    Ok(general
        .flatten()
        .and_then(|general| general.get("businessHours").cloned())
        .unwrap_or(Value::Null))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn times_are_strict() {
        assert_eq!(parse_time("09:30"), Some(570));
        assert_eq!(parse_time("24:00"), Some(1440));
        assert_eq!(parse_time("24:01"), None);
        assert_eq!(parse_time("9:30"), None);
        assert_eq!(parse_time("09:60"), None);
        assert_eq!(parse_time("09:30pm"), None);
        assert_eq!(parse_time(""), None);
    }

    #[test]
    fn dates_must_exist() {
        assert!(is_calendar_date("2026-12-25"));
        assert!(is_calendar_date("2028-02-29"));
        assert!(!is_calendar_date("2026-02-29"));
        assert!(!is_calendar_date("2026-13-01"));
        assert!(!is_calendar_date("2026-1-01"));
        assert!(!is_calendar_date("25-12-2026"));
        assert!(!is_calendar_date("2026-12-25T00:00"));
    }

    #[test]
    fn zones_are_checked() {
        assert!(is_known_timezone("Europe/Amsterdam"));
        assert!(is_known_timezone("UTC"));
        assert!(is_known_timezone("+02:00"));
        assert!(!is_known_timezone("Mars/Olympus"));
        assert!(!is_known_timezone(""));
    }
}
