//! The booking portal's mail (`packages/core/emails/src/templates/booking/booking.tsx`):
//! the booker's confirmation, reschedule and cancellation, and the invitation
//! of each guest they added, one export per kind (`booking.<kind>`). Customer
//! facing, so it carries the workspace's brand; the sender attaches the `.ics`
//! ([`crate::ics`]) and sets Reply-To to the host.

use std::collections::BTreeMap;

use jiff::Timestamp;
use minijinja::Value;

use crate::when::format_time;
use crate::{EmailBrand, EmailError, EmailLocale, RenderedEmail, format_date, render};

/// `BookingEmailKind`.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum BookingKind {
    Confirmed,
    Rescheduled,
    Cancelled,
    /// A guest the booker added: no manage links.
    Guest,
}

impl BookingKind {
    pub fn as_str(self) -> &'static str {
        match self {
            Self::Confirmed => "confirmed",
            Self::Rescheduled => "rescheduled",
            Self::Cancelled => "cancelled",
            Self::Guest => "guest",
        }
    }
}

/// `BookingLocation`: where the meeting happens, resolved by the sender.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum BookingLocation {
    Video { join_url: Option<String> },
    Phone(String),
    InPerson(String),
}

/// `BookingEmailProps`, times as milliseconds.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct BookingEmail {
    pub kind: BookingKind,
    /// The person who booked; for guest mail, the person who added the recipient.
    pub booker_name: String,
    pub booking_page_name: String,
    pub workspace_name: String,
    /// The member who owns the page; the workspace name stands in when unset.
    pub host_name: Option<String>,
    pub start: i64,
    pub end: i64,
    /// The booker's IANA zone (UTC when unset or invalid).
    pub timezone: Option<String>,
    pub location: Option<BookingLocation>,
    /// The host's note (confirmed mail only).
    pub confirmation_message: Option<String>,
    /// Signed links into the portal; both, or the mail says to reply instead.
    pub reschedule_url: Option<String>,
    pub cancel_url: Option<String>,
}

fn trimmed(value: Option<&str>) -> Option<&str> {
    value.map(str::trim).filter(|v| !v.is_empty())
}

/// The zone the props name when it is valid, else UTC (`zoneOr`).
fn zone_or(zone: Option<&str>) -> &str {
    match zone {
        Some(zone)
            if !zone.is_empty()
                && zone.encode_utf16().count() <= 50
                && jiff::tz::TimeZone::get(zone).is_ok() =>
        {
            zone
        }
        _ => "UTC",
    }
}

/// `hostLabel`: "Jane Doe (Acme)" when the host is a person, else the workspace.
fn host_label(host: Option<&str>, workspace: &str) -> String {
    match trimmed(host) {
        Some(host) if host != workspace => format!("{host} ({workspace})"),
        _ => workspace.to_owned(),
    }
}

/// Render `booking.<kind>` for one recipient.
pub fn booking(
    locale: EmailLocale,
    brand: &EmailBrand,
    props: &BookingEmail,
) -> Result<RenderedEmail, EmailError> {
    let kind = props.kind;
    let zone = zone_or(props.timezone.as_deref());
    let mut flags = Vec::new();
    let mut values = BTreeMap::new();
    let contact = trimmed(props.host_name.as_deref()).unwrap_or(&props.workspace_name);
    values.insert(
        "booker_name".to_owned(),
        Value::from(props.booker_name.as_str()),
    );
    values.insert(
        "page_name".to_owned(),
        Value::from(props.booking_page_name.as_str()),
    );
    values.insert(
        "workspace_name".to_owned(),
        Value::from(props.workspace_name.as_str()),
    );
    values.insert(
        "host".to_owned(),
        Value::from(host_label(
            props.host_name.as_deref(),
            &props.workspace_name,
        )),
    );
    values.insert("contact".to_owned(), Value::from(contact));
    let start_iso = Timestamp::from_millisecond(props.start)
        .map_err(|error| EmailError::Date(format!("{}: {error}", props.start)))?
        .to_string();
    values.insert(
        "date".to_owned(),
        Value::from(format_date(&start_iso, locale, zone)?),
    );
    values.insert(
        "time".to_owned(),
        Value::from(format!(
            "{} – {}",
            format_time(props.start, locale, zone, false)?,
            format_time(props.end, locale, zone, true)?
        )),
    );
    if kind != BookingKind::Cancelled {
        match &props.location {
            Some(BookingLocation::Video { join_url }) => {
                flags.push("video");
                if let Some(url) = trimmed(join_url.as_deref()) {
                    flags.push("join");
                    values.insert("join_url".to_owned(), Value::from(url));
                }
            }
            Some(BookingLocation::Phone(value)) => {
                if let Some(value) = trimmed(Some(value)) {
                    flags.push("phone");
                    values.insert("location_value".to_owned(), Value::from(value));
                }
            }
            Some(BookingLocation::InPerson(value)) => {
                if let Some(value) = trimmed(Some(value)) {
                    flags.push("in_person");
                    values.insert("location_value".to_owned(), Value::from(value));
                }
            }
            None => {}
        }
    }
    if kind == BookingKind::Confirmed
        && let Some(message) = trimmed(props.confirmation_message.as_deref())
    {
        flags.push("message");
        values.insert("message".to_owned(), Value::from(message));
    }
    if matches!(kind, BookingKind::Confirmed | BookingKind::Rescheduled)
        && let (Some(reschedule), Some(cancel)) = (
            trimmed(props.reschedule_url.as_deref()),
            trimmed(props.cancel_url.as_deref()),
        )
    {
        flags.push("links");
        values.insert("reschedule_url".to_owned(), Value::from(reschedule));
        values.insert("cancel_url".to_owned(), Value::from(cancel));
    }
    render(
        &format!("booking.{}", kind.as_str()),
        locale,
        brand,
        &flags,
        values,
    )
}

#[cfg(test)]
mod tests {
    use super::*;

    fn props(kind: BookingKind) -> BookingEmail {
        BookingEmail {
            kind,
            booker_name: "Lisa".to_owned(),
            booking_page_name: "Intro call".to_owned(),
            workspace_name: "Acme".to_owned(),
            host_name: Some("Mark".to_owned()),
            // 2026-10-14T08:30Z, thirty minutes.
            start: 1_791_966_600_000,
            end: 1_791_968_400_000,
            timezone: Some("Europe/Amsterdam".to_owned()),
            location: Some(BookingLocation::Video {
                join_url: Some("https://meet.example/ws_1/wm-abc".to_owned()),
            }),
            confirmation_message: Some("See you there".to_owned()),
            reschedule_url: Some("https://book.example/a/b?token=t&action=reschedule".to_owned()),
            cancel_url: Some("https://book.example/a/b?token=t&action=cancel".to_owned()),
        }
    }

    fn brand() -> EmailBrand {
        EmailBrand::Workspace {
            name: "Acme".to_owned(),
            logo_url: None,
            accent_color: None,
        }
    }

    #[test]
    fn a_confirmation_has_the_join_button_the_note_and_the_manage_links() {
        let mail =
            booking(EmailLocale::EN, &brand(), &props(BookingKind::Confirmed)).expect("renders");
        assert!(
            mail.subject
                .starts_with("Booking confirmed: Intro call on ")
        );
        assert!(mail.text.contains("Mark (Acme)"));
        assert!(mail.text.contains("https://meet.example/ws_1/wm-abc"));
        assert!(mail.text.contains("See you there"));
        assert!(mail.html.contains("action=reschedule"));
        assert!(mail.html.contains("action=cancel"));
        assert!(mail.text.contains("10:30 AM"), "{}", mail.text);
    }

    #[test]
    fn without_links_the_mail_says_to_reply() {
        let mut without = props(BookingKind::Confirmed);
        without.reschedule_url = None;
        let mail = booking(EmailLocale::EN, &brand(), &without).expect("renders");
        assert!(!mail.html.contains("action=reschedule"));
        assert!(mail.text.contains("Reply to this email"));
    }

    #[test]
    fn a_cancellation_has_no_location_note_or_links() {
        let mail =
            booking(EmailLocale::EN, &brand(), &props(BookingKind::Cancelled)).expect("renders");
        assert!(mail.subject.starts_with("Booking cancelled: "));
        assert!(!mail.text.contains("meet.example"));
        assert!(!mail.text.contains("See you there"));
        assert!(!mail.html.contains("action=cancel"));
    }

    #[test]
    fn a_guest_gets_no_manage_links() {
        let mail = booking(EmailLocale::EN, &brand(), &props(BookingKind::Guest)).expect("renders");
        assert!(mail.subject.starts_with("Invitation: Intro call on "));
        assert!(!mail.html.contains("action=reschedule"));
        assert!(mail.text.contains("meet.example"));
    }

    #[test]
    fn phone_and_in_person_locations_render_their_value() {
        let mut phone = props(BookingKind::Rescheduled);
        phone.location = Some(BookingLocation::Phone("+31 20 123 4567".to_owned()));
        let mail = booking(EmailLocale::EN, &brand(), &phone).expect("renders");
        assert!(mail.text.contains("+31 20 123 4567"));
        let mut place = props(BookingKind::Confirmed);
        place.location = Some(BookingLocation::InPerson("Keizersgracht 123".to_owned()));
        let mail = booking(EmailLocale::from_tag("nl"), &brand(), &place).expect("renders");
        assert!(mail.text.contains("Keizersgracht 123"));
    }

    #[test]
    fn the_workspace_stands_in_for_a_missing_host() {
        let mut no_host = props(BookingKind::Confirmed);
        no_host.host_name = None;
        let mail = booking(EmailLocale::EN, &brand(), &no_host).expect("renders");
        assert!(!mail.text.contains("(Acme)"));
    }
}
