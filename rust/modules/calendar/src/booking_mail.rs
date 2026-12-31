//! The booking portal's mail: the booker's confirmation, reschedule notice and
//! cancellation, and each guest's copy, in the workspace's brand (the people
//! who book are outside the workspace and never see WeldSuite's), each with
//! the event as an `.ics`. Sent from WeldSuite's system address with
//! Reply-To the host, after the outbound guard reserved the batch (source
//! `calendar`), within the request: the booker is told whether it worked.

use std::time::Duration;

use tokio::time::Instant;
use weldsuite_emails::booking::{BookingEmail, BookingKind, BookingLocation};
use weldsuite_emails::ics::{IcsEvent, IcsPerson, IcsTime, ics_attachment};
use weldsuite_emails::{EmailBrand, EmailLocale};
use weldsuite_mail_domain::outbound::guard::{
    CheckOutboundInput, OutboundReservation, SubjectInput, check_outbound, commit_outbound,
    release_outbound,
};
use weldsuite_mail_domain::outbound::transmit::{SendEmailParams, send_email};
use weldsuite_mail_domain::outbound::{MimeAttachment, OutboundGuard, OutboundKind, bare_address};

use crate::mail::{MailContext, SYSTEM_SENDER, next_ics_sequence};

/// All the sends of one request together may take this long; what is not
/// sent by then counts as failed.
pub(crate) const SEND_BUDGET: Duration = Duration::from_secs(10);

/// How the sends of one request went, as the portal reads it.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum Delivery {
    Sent,
    Failed,
    Partial,
}

impl Delivery {
    pub(crate) fn of(sent: usize, total: usize) -> Self {
        if sent >= total {
            Self::Sent
        } else if sent == 0 {
            Self::Failed
        } else {
            Self::Partial
        }
    }

    pub(crate) fn as_str(self) -> &'static str {
        match self {
            Self::Sent => "sent",
            Self::Failed => "failed",
            Self::Partial => "partial",
        }
    }
}

/// What the mail is about.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum Kind {
    Confirmed,
    Rescheduled,
    Cancelled,
}

/// A person on the booking.
#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) struct Person {
    pub(crate) email: String,
    pub(crate) name: Option<String>,
}

impl Person {
    /// The name to greet them with: their own, else the address.
    fn label(&self) -> &str {
        self.name
            .as_deref()
            .map(str::trim)
            .filter(|name| !name.is_empty())
            .unwrap_or(&self.email)
    }
}

/// Everything the messages of one booking are written from.
#[derive(Debug, Clone)]
pub(crate) struct BookingMail {
    pub(crate) brand: EmailBrand,
    pub(crate) locale: EmailLocale,
    pub(crate) workspace_name: String,
    pub(crate) page_name: String,
    /// The member who owns the page; mail names the workspace without one.
    pub(crate) host_name: Option<String>,
    pub(crate) host_email: Option<String>,
    pub(crate) event_id: String,
    pub(crate) booker: Person,
    pub(crate) guests: Vec<Person>,
    pub(crate) start: i64,
    pub(crate) end: i64,
    /// The booker's IANA zone: the times in the mail are theirs.
    pub(crate) zone: String,
    pub(crate) location_type: Option<String>,
    pub(crate) location_value: Option<String>,
    /// The join link of a video booking (WeldMeet, or the page's own link).
    pub(crate) meeting_url: Option<String>,
    pub(crate) confirmation_message: Option<String>,
    /// What the `.ics` says about the meeting.
    pub(crate) description: Option<String>,
    /// The booker's signed reschedule and cancel links, when the install runs
    /// a booking portal.
    pub(crate) links: Option<(String, String)>,
}

/// One message to send.
#[derive(Debug, Clone, PartialEq, Eq)]
struct Recipient {
    person: Person,
    guest: bool,
}

/// The booker, then their guests, each address once (a guest who is the
/// booker, or listed twice, gets one message).
fn recipients(mail: &BookingMail) -> Vec<Recipient> {
    let mut seen = vec![mail.booker.email.trim().to_lowercase()];
    let mut out = vec![Recipient {
        person: mail.booker.clone(),
        guest: false,
    }];
    for guest in &mail.guests {
        let key = guest.email.trim().to_lowercase();
        if key.is_empty() || seen.contains(&key) {
            continue;
        }
        seen.push(key);
        // A guest is greeted by their address: the name sent along is the
        // booker's text.
        out.push(Recipient {
            person: Person {
                email: guest.email.clone(),
                name: None,
            },
            guest: true,
        });
    }
    out
}

/// Where the meeting happens, as the template wants it.
pub(crate) fn location_of(
    location_type: Option<&str>,
    location_value: Option<&str>,
    meeting_url: Option<&str>,
) -> Option<BookingLocation> {
    let value = location_value
        .map(str::trim)
        .filter(|value| !value.is_empty());
    match location_type {
        Some("video") => Some(BookingLocation::Video {
            join_url: meeting_url
                .map(str::trim)
                .filter(|url| !url.is_empty())
                .map(str::to_owned),
        }),
        Some("phone") => value.map(|value| BookingLocation::Phone(value.to_owned())),
        Some("in-person") => value.map(|value| BookingLocation::InPerson(value.to_owned())),
        _ => None,
    }
}

/// The template's props for one recipient.
fn email_for(mail: &BookingMail, kind: Kind, to: &Recipient) -> BookingEmail {
    let (template_kind, booker_name) = match (kind, to.guest) {
        (Kind::Confirmed, false) => (BookingKind::Confirmed, mail.booker.label()),
        // The guest's invitation names who added them.
        (Kind::Confirmed, true) => (BookingKind::Guest, mail.booker.label()),
        // A guest of a moved or cancelled meeting is greeted by name.
        (Kind::Rescheduled, guest) => (
            BookingKind::Rescheduled,
            if guest {
                to.person.label()
            } else {
                mail.booker.label()
            },
        ),
        (Kind::Cancelled, guest) => (
            BookingKind::Cancelled,
            if guest {
                to.person.label()
            } else {
                mail.booker.label()
            },
        ),
    };
    let own_links = !to.guest && kind != Kind::Cancelled;
    BookingEmail {
        kind: template_kind,
        booker_name: booker_name.to_owned(),
        booking_page_name: mail.page_name.clone(),
        workspace_name: mail.workspace_name.clone(),
        host_name: mail.host_name.clone(),
        start: mail.start,
        end: mail.end,
        timezone: Some(mail.zone.clone()),
        location: location_of(
            mail.location_type.as_deref(),
            mail.location_value.as_deref(),
            mail.meeting_url.as_deref(),
        ),
        confirmation_message: (kind == Kind::Confirmed && !to.guest)
            .then(|| mail.confirmation_message.clone())
            .flatten(),
        reschedule_url: own_links
            .then(|| {
                mail.links
                    .as_ref()
                    .map(|(reschedule, _)| reschedule.clone())
            })
            .flatten(),
        cancel_url: own_links
            .then(|| mail.links.as_ref().map(|(_, cancel)| cancel.clone()))
            .flatten(),
    }
}

/// The event for one recipient's calendar: `REQUEST` for a booking and a move
/// (a higher `sequence` replaces the earlier invitation), `CANCEL` for a
/// cancellation. The uid is the calendar event's, so every message about the
/// booking updates the same entry.
fn ics_for(mail: &BookingMail, kind: Kind, to: &Recipient, sequence: i64) -> IcsEvent {
    let cancelled = kind == Kind::Cancelled;
    let video = mail.location_type.as_deref() == Some("video");
    let meeting_url = (!cancelled && video)
        .then(|| mail.meeting_url.clone())
        .flatten()
        .filter(|url| !url.trim().is_empty());
    IcsEvent {
        uid: format!("{}@weldsuite.org", mail.event_id),
        method: if cancelled { "CANCEL" } else { "REQUEST" }.to_owned(),
        sequence,
        title: format!("{} with {}", mail.page_name, mail.booker.label()),
        // The description holds the booker's answers and notes: theirs, not
        // for the guests they add.
        description: mail.description.clone().filter(|_| !to.guest),
        location: (!video)
            .then(|| mail.location_value.clone())
            .flatten()
            .filter(|value| !value.trim().is_empty()),
        start: IcsTime::At(mail.start),
        end: IcsTime::At(mail.end),
        all_day: false,
        timezone: Some(mail.zone.clone()),
        organizer: Some(IcsPerson {
            email: mail
                .host_email
                .clone()
                .filter(|email| !email.trim().is_empty())
                .unwrap_or_else(|| SYSTEM_SENDER.to_owned()),
            name: mail
                .host_name
                .clone()
                .or_else(|| Some(mail.workspace_name.clone())),
        }),
        attendees: vec![IcsPerson {
            email: to.person.email.clone(),
            name: to.person.name.clone(),
        }],
        url: meeting_url.clone(),
        meeting_url,
        product: "WeldSuite Booking".to_owned(),
    }
}

/// The From display name: "Mark via Acme" for a host who is a person, else
/// the workspace's name. Quoted, with what would break the header taken out.
fn from_header(mail: &BookingMail, address: &str) -> String {
    let clean = |text: &str| {
        text.chars()
            .map(|c| {
                if c.is_control() || matches!(c, '"' | '\\' | '<' | '>') {
                    ' '
                } else {
                    c
                }
            })
            .collect::<String>()
            .split_whitespace()
            .collect::<Vec<_>>()
            .join(" ")
    };
    let workspace = clean(&mail.workspace_name);
    let display = match mail.host_name.as_deref().map(clean) {
        Some(host) if !host.is_empty() && host != workspace => format!("{host} via {workspace}"),
        _ => workspace,
    };
    if display.is_empty() {
        address.to_owned()
    } else {
        format!("\"{display}\" <{address}>")
    }
}

/// Ask the guard once for the whole batch; `None` when it refused (nothing is
/// sent).
async fn reserve(
    context: &MailContext,
    guard: &OutboundGuard,
    mail: &BookingMail,
    recipients: &[Recipient],
    workspace_id: &str,
) -> Option<OutboundReservation> {
    let mut input = CheckOutboundInput::new(
        SubjectInput::Workspace {
            clerk_org_id: context.clerk_org_id.clone(),
            workspace_id: Some(workspace_id.to_owned()),
        },
        "calendar",
        OutboundKind::NewThread,
        SYSTEM_SENDER,
        recipients
            .iter()
            .map(|to| to.person.email.clone())
            .collect(),
    );
    input.system_sender = true;
    input.subject_line = Some(mail.page_name.clone());
    input.recipient_names = recipients
        .iter()
        .filter_map(|to| to.person.name.clone())
        .filter(|name| !name.is_empty())
        .collect();
    match check_outbound(guard, Some(&context.db), &input).await {
        Ok(reservation) => Some(reservation),
        Err(denied) => {
            tracing::warn!(
                "[calendar-api/booking-mail] mail for event {} not sent: the outbound guard refused ({:?})",
                mail.event_id,
                denied.code()
            );
            None
        }
    }
}

/// One recipient's message, with the `.ics`.
async fn send_one(
    context: &MailContext,
    transport: &dyn weldsuite_ports::MailTransport,
    mail: &BookingMail,
    kind: Kind,
    to: &Recipient,
    sequence: i64,
) -> Result<(), String> {
    let rendered =
        weldsuite_emails::booking::booking(mail.locale, &mail.brand, &email_for(mail, kind, to))
            .map_err(|error| error.to_string())?;
    let attachment = ics_attachment(&ics_for(mail, kind, to, sequence), crate::js::now_ms())
        .map_err(|error| error.to_string())?;
    // `SYSTEM_EMAIL_FROM` without the display name it may carry.
    let address = context
        .from_override
        .as_deref()
        .map(bare_address)
        .filter(|address| !address.is_empty())
        .unwrap_or_else(|| SYSTEM_SENDER.to_owned());
    let params = SendEmailParams {
        from: from_header(mail, &address),
        to: vec![to.person.email.clone()],
        subject: rendered.subject,
        text: Some(rendered.text),
        html: Some(rendered.html),
        reply_to: mail
            .host_email
            .clone()
            .filter(|email| !email.trim().is_empty()),
        attachments: vec![MimeAttachment {
            filename: attachment.filename,
            content_type: Some(attachment.content_type),
            content: attachment.content,
            cid: None,
        }],
        ..SendEmailParams::default()
    };
    send_email(transport, &params)
        .await
        .map(|_| ())
        .map_err(|error| error.to_string())
}

/// Mail the booker (and the guests) about the booking, within
/// [`SEND_BUDGET`]; how it went. A refusal by the guard, a missing transport
/// and a failed or late send are all `Failed` for that message, logged, never
/// an error of the request.
pub(crate) async fn send(
    context: &MailContext,
    workspace_id: &str,
    mail: &BookingMail,
    kind: Kind,
) -> Delivery {
    let recipients = recipients(mail);
    let Some(transport) = context.bindings.system_transport() else {
        tracing::warn!(
            "[calendar-api/booking-mail] no mail transport: the mail for event {} is not sent",
            mail.event_id
        );
        return Delivery::Failed;
    };
    let guard = context
        .bindings
        .guard(context.master.clone(), context.cache.clone());
    let Some(reservation) = reserve(context, &guard, mail, &recipients, workspace_id).await else {
        return Delivery::Failed;
    };
    // The first invitation is sequence 0; every revision outranks the last.
    let sequence = if kind == Kind::Confirmed {
        0
    } else {
        next_ics_sequence()
    };
    let deadline = Instant::now() + SEND_BUDGET;
    let mut sent = Vec::new();
    for to in &recipients {
        let remaining = deadline.saturating_duration_since(Instant::now());
        let attempt = tokio::time::timeout(
            remaining,
            send_one(context, transport.as_ref(), mail, kind, to, sequence),
        )
        .await;
        match attempt {
            Ok(Ok(())) => sent.push(to.person.email.clone()),
            Ok(Err(error)) => tracing::error!(
                error,
                "[calendar-api/booking-mail] {kind:?} mail for event {} failed",
                mail.event_id
            ),
            Err(_) => tracing::error!(
                "[calendar-api/booking-mail] {kind:?} mail for event {} timed out",
                mail.event_id
            ),
        }
    }
    if sent.is_empty() {
        release_outbound(&guard, &reservation).await;
    } else if sent.len() < recipients.len() {
        commit_outbound(&guard, Some(&context.db), &reservation, Some(&sent)).await;
    } else {
        commit_outbound(&guard, Some(&context.db), &reservation, None).await;
    }
    Delivery::of(sent.len(), recipients.len())
}

#[cfg(test)]
mod tests {
    use std::sync::Arc;

    use weldsuite_mail_domain::outbound::OutboundBindings;
    use weldsuite_ports::{MailTransport, RecordingMailTransport};

    use super::*;

    fn mail() -> BookingMail {
        BookingMail {
            brand: EmailBrand::Workspace {
                name: "Acme".to_owned(),
                logo_url: None,
                accent_color: None,
            },
            locale: EmailLocale::EN,
            workspace_name: "Acme".to_owned(),
            page_name: "Intro call".to_owned(),
            host_name: Some("Mark".to_owned()),
            host_email: Some("mark@acme.test".to_owned()),
            event_id: "evt_1".to_owned(),
            booker: Person {
                email: "lisa@x.test".to_owned(),
                name: Some("Lisa".to_owned()),
            },
            guests: vec![
                Person {
                    email: "Lisa@X.test".to_owned(),
                    name: None,
                },
                Person {
                    email: "bob@x.test".to_owned(),
                    name: None,
                },
                Person {
                    email: "BOB@x.test".to_owned(),
                    name: Some("Bob".to_owned()),
                },
            ],
            start: 1_791_966_600_000,
            end: 1_791_968_400_000,
            zone: "Europe/Amsterdam".to_owned(),
            location_type: Some("video".to_owned()),
            location_value: None,
            meeting_url: Some("https://meet.test/ws_1/wm-abc".to_owned()),
            confirmation_message: Some("See you".to_owned()),
            description: None,
            links: Some((
                "https://book.test/a/b?action=reschedule".to_owned(),
                "https://book.test/a/b?action=cancel".to_owned(),
            )),
        }
    }

    #[test]
    fn each_address_gets_one_message_the_booker_first() {
        let all = recipients(&mail());
        let emails: Vec<&str> = all.iter().map(|r| r.person.email.as_str()).collect();
        assert_eq!(emails, ["lisa@x.test", "bob@x.test"]);
        assert!(!all[0].guest);
        assert!(all[1].guest);
    }

    /// The customer relay refuses WeldSuite's own address (the MTA: `550
    /// 5.7.1 sender domain not authorised for this pool`).
    #[tokio::test]
    async fn booking_mail_takes_the_system_relay_not_the_customer_one() {
        let customer = Arc::new(RecordingMailTransport::new());
        let system = Arc::new(RecordingMailTransport::new());
        // No database: the guard's lookups fail open.
        let db = sqlx::postgres::PgPoolOptions::new()
            .acquire_timeout(Duration::from_millis(50))
            .connect_lazy("postgres://nobody@127.0.0.1:1/none")
            .unwrap_or_else(|error| panic!("a lazy pool: {error}"));
        let context = MailContext {
            db,
            clerk_org_id: "org_1".to_owned(),
            environment: None,
            app_url: None,
            from_override: None,
            bindings: OutboundBindings {
                transport: Some(Arc::clone(&customer) as Arc<dyn MailTransport>),
                system: Some(Arc::clone(&system) as Arc<dyn MailTransport>),
                ..OutboundBindings::default()
            },
            master: None,
            cache: None,
        };
        let delivery = send(&context, "ws_1", &mail(), Kind::Confirmed).await;
        assert_eq!(delivery, Delivery::Sent);
        assert_eq!(system.sent().len(), 2);
        assert_eq!(customer.sent().len(), 0);
    }

    #[test]
    fn delivery_is_sent_failed_or_partial() {
        assert_eq!(Delivery::of(2, 2), Delivery::Sent);
        assert_eq!(Delivery::of(0, 2), Delivery::Failed);
        assert_eq!(Delivery::of(1, 2), Delivery::Partial);
        assert_eq!(Delivery::Partial.as_str(), "partial");
    }

    #[test]
    fn the_booker_has_links_and_the_guest_an_invitation_without() {
        let mail = mail();
        let all = recipients(&mail);
        let booker = email_for(&mail, Kind::Confirmed, &all[0]);
        assert_eq!(booker.kind, BookingKind::Confirmed);
        assert!(booker.reschedule_url.is_some() && booker.cancel_url.is_some());
        assert_eq!(booker.confirmation_message.as_deref(), Some("See you"));
        let guest = email_for(&mail, Kind::Confirmed, &all[1]);
        assert_eq!(guest.kind, BookingKind::Guest);
        assert_eq!(guest.booker_name, "Lisa");
        assert!(guest.reschedule_url.is_none() && guest.confirmation_message.is_none());
    }

    #[test]
    fn a_guest_gets_none_of_the_bookers_free_text() {
        let mail = BookingMail {
            description: Some("Notes: hello".to_owned()),
            guests: vec![Person {
                email: "bob@x.test".to_owned(),
                name: Some("Bob".to_owned()),
            }],
            ..mail()
        };
        let all = recipients(&mail);
        assert_eq!(all[1].person.name, None);
        assert_eq!(
            ics_for(&mail, Kind::Confirmed, &all[1], 0).description,
            None
        );
        assert!(
            ics_for(&mail, Kind::Confirmed, &all[0], 0)
                .description
                .is_some()
        );
    }

    #[test]
    fn a_guest_of_a_moved_or_cancelled_meeting_is_greeted_by_address_or_name() {
        let mail = mail();
        let all = recipients(&mail);
        let moved = email_for(&mail, Kind::Rescheduled, &all[1]);
        assert_eq!(moved.kind, BookingKind::Rescheduled);
        assert_eq!(moved.booker_name, "bob@x.test");
        assert!(moved.reschedule_url.is_none());
        let cancelled = email_for(&mail, Kind::Cancelled, &all[0]);
        assert_eq!(cancelled.kind, BookingKind::Cancelled);
        assert!(cancelled.cancel_url.is_none());
    }

    #[test]
    fn the_calendar_entry_is_the_events_and_a_cancellation_is_a_cancel() {
        let mail = mail();
        let all = recipients(&mail);
        let request = ics_for(&mail, Kind::Confirmed, &all[0], 0);
        assert_eq!(request.uid, "evt_1@weldsuite.org");
        assert_eq!(request.method, "REQUEST");
        assert_eq!(request.sequence, 0);
        assert_eq!(
            request.meeting_url.as_deref(),
            Some("https://meet.test/ws_1/wm-abc")
        );
        assert_eq!(request.location, None);
        assert_eq!(
            request.organizer.as_ref().map(|o| o.email.as_str()),
            Some("mark@acme.test")
        );
        let cancel = ics_for(&mail, Kind::Cancelled, &all[0], 99);
        assert_eq!(cancel.method, "CANCEL");
        assert_eq!(cancel.sequence, 99);
        assert_eq!(cancel.uid, request.uid);
        assert_eq!(cancel.meeting_url, None);
    }

    #[test]
    fn a_phone_or_address_is_the_location_and_a_video_call_the_link() {
        assert_eq!(
            location_of(Some("phone"), Some(" +31 20 "), None),
            Some(BookingLocation::Phone("+31 20".to_owned()))
        );
        assert_eq!(location_of(Some("in-person"), Some("  "), None), None);
        assert_eq!(
            location_of(Some("video"), None, Some("https://x.test/j")),
            Some(BookingLocation::Video {
                join_url: Some("https://x.test/j".to_owned())
            })
        );
        assert_eq!(location_of(None, Some("x"), None), None);
    }

    #[test]
    fn the_sender_is_the_host_via_the_workspace() {
        let mut mail = mail();
        assert_eq!(
            from_header(&mail, "notifications@mail.test"),
            "\"Mark via Acme\" <notifications@mail.test>"
        );
        mail.host_name = Some("Acme".to_owned());
        assert_eq!(from_header(&mail, "n@m.test"), "\"Acme\" <n@m.test>");
        mail.host_name = Some("Ma\"rk <x>\r\n".to_owned());
        assert_eq!(
            from_header(&mail, "n@m.test"),
            "\"Ma rk x via Acme\" <n@m.test>"
        );
    }
}
