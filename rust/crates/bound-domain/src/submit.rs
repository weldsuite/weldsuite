//! Submission to the MTA's `marketing` pool (ADR BOUND-003): the port the
//! send worker, test sends and double opt-in mails go through. The server
//! builds the implementation from `MAIL_MARKETING_SMTP_URL`; without it
//! WeldBound cannot send.

use std::future::Future;
use std::pin::Pin;
use std::sync::Arc;

use lettre::message::header::{HeaderName, HeaderValue};
use lettre::message::{Mailbox, MultiPart};
use lettre::{Address, AsyncSmtpTransport, AsyncTransport, Message, Tokio1Executor};

/// One message to one recipient. The transport builds the MIME message
/// (multipart/alternative: text, then HTML) from it.
#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub struct OutgoingMessage {
    /// The display name in `From`.
    pub from_name: Option<String>,
    /// The address in `From`, on a domain registered for the `marketing` pool.
    pub from_email: String,
    pub reply_to: Option<String>,
    /// The one recipient.
    pub to: String,
    pub subject: String,
    pub html: String,
    pub text: String,
    /// Extra headers, in order: `List-Unsubscribe`, `List-Unsubscribe-Post`,
    /// `Precedence`, `Feedback-ID`, `X-WeldSuite-Tag` on a campaign message;
    /// `X-WeldSuite-Tag` alone on a double opt-in or test message.
    pub headers: Vec<(String, String)>,
}

/// Why a submission failed.
#[derive(Clone, Debug, PartialEq, Eq)]
pub enum SubmitError {
    /// The MTA refused this message for good (a 5xx on submission, a bad
    /// address): mark the recipient failed, don't retry.
    Rejected(String),
    /// The MTA could not be reached or answered 4xx: retry later.
    Unavailable(String),
}

impl std::fmt::Display for SubmitError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            Self::Rejected(message) => write!(f, "rejected: {message}"),
            Self::Unavailable(message) => write!(f, "unavailable: {message}"),
        }
    }
}

impl std::error::Error for SubmitError {}

/// A boxed future, so the port stays object-safe.
pub type SubmitFuture<'a> =
    Pin<Box<dyn Future<Output = Result<Option<String>, SubmitError>> + Send + 'a>>;

/// The `marketing` pool's submission port. `Ok` carries the MTA's queue id
/// when it answered one.
pub trait MarketingTransport: Send + Sync {
    fn submit<'a>(&'a self, message: &'a OutgoingMessage) -> SubmitFuture<'a>;
}

/// The `marketing` pool's transport from its submission URL
/// (`smtp://marketing:<password>@<host>:<port>`, `?tls=required` for
/// STARTTLS, `smtps://` for implicit TLS), over lettre's async SMTP. It
/// connects lazily, so build it inside a Tokio runtime.
///
/// # Errors
/// The URL is not a usable SMTP URL.
pub fn transport_from_url(url: &str) -> Result<Arc<dyn MarketingTransport>, String> {
    let transport = AsyncSmtpTransport::<Tokio1Executor>::from_url(url)
        .map_err(|error| error.to_string())?
        .build();
    Ok(Arc::new(LettreTransport { transport }))
}

struct LettreTransport {
    transport: AsyncSmtpTransport<Tokio1Executor>,
}

impl MarketingTransport for LettreTransport {
    fn submit<'a>(&'a self, message: &'a OutgoingMessage) -> SubmitFuture<'a> {
        Box::pin(async move {
            let mime = build_message(message).map_err(SubmitError::Rejected)?;
            match self.transport.send(mime).await {
                Ok(response) => {
                    let lines: Vec<&str> = response.message().collect();
                    Ok(queue_id(&lines))
                }
                Err(error) if error.is_permanent() => Err(SubmitError::Rejected(error.to_string())),
                Err(error) => Err(SubmitError::Unavailable(error.to_string())),
            }
        })
    }
}

/// The MTA's queue id from its `250 2.0.0 queued as m<26 base32>` reply (the
/// lines of `Response::message()`, joined).
#[must_use]
pub fn queue_id(lines: &[&str]) -> Option<String> {
    let text = lines.join(" ");
    let after = text.split("queued as ").nth(1)?;
    let id: String = after
        .chars()
        .take_while(|c| c.is_ascii_alphanumeric() || matches!(c, '-' | '_' | '.'))
        .collect();
    (!id.is_empty()).then_some(id)
}

fn mailbox(name: Option<&str>, address: &str) -> Result<Mailbox, String> {
    let parsed: Address = address
        .trim()
        .parse()
        .map_err(|error| format!("invalid address {address}: {error}"))?;
    let name = name.map(str::trim).filter(|name| !name.is_empty());
    Ok(Mailbox::new(name.map(str::to_owned), parsed))
}

/// The MIME message: From (with name), Reply-To, To, Subject, the extra
/// headers in order, then multipart/alternative with the text first and the
/// HTML last.
///
/// # Errors
/// An address, a header name or a header value that cannot be sent.
pub fn build_message(message: &OutgoingMessage) -> Result<Message, String> {
    let mut builder = Message::builder()
        .from(mailbox(message.from_name.as_deref(), &message.from_email)?)
        .to(mailbox(None, &message.to)?)
        .subject(message.subject.clone());
    if let Some(reply_to) = message
        .reply_to
        .as_deref()
        .filter(|reply_to| !reply_to.trim().is_empty())
    {
        builder = builder.reply_to(mailbox(None, reply_to)?);
    }
    for (name, value) in &message.headers {
        if value.contains(['\r', '\n']) {
            return Err(format!("the {name} header has a line break"));
        }
        let header_name = HeaderName::new_from_ascii(name.clone())
            .map_err(|error| format!("invalid header name {name}: {error}"))?;
        builder = builder.raw_header(HeaderValue::new(header_name, value.clone()));
    }
    builder
        .multipart(MultiPart::alternative_plain_html(
            message.text.clone(),
            message.html.clone(),
        ))
        .map_err(|error| error.to_string())
}

#[cfg(test)]
#[allow(clippy::unwrap_used, reason = "tests")]
mod tests {
    use super::*;

    #[test]
    fn queue_id_is_read_from_the_reply() {
        assert_eq!(
            queue_id(&["2.0.0 queued as mabcdefghijklmnopqrstuvwxyz"]),
            Some("mabcdefghijklmnopqrstuvwxyz".to_owned())
        );
        assert_eq!(queue_id(&["2.0.0 Ok"]), None);
    }

    #[test]
    fn the_message_carries_the_headers_in_order() {
        let message = OutgoingMessage {
            from_name: Some("Acme News".to_owned()),
            from_email: "news@acme.eu".to_owned(),
            reply_to: Some("hello@acme.eu".to_owned()),
            to: "a@example.com".to_owned(),
            subject: "Hi".to_owned(),
            html: "<p>Hi</p>".to_owned(),
            text: "Hi".to_owned(),
            headers: vec![
                ("List-Unsubscribe".to_owned(), "<https://l.eu/x>".to_owned()),
                ("X-WeldSuite-Tag".to_owned(), "bound.ws_1.bsnd_1".to_owned()),
            ],
        };
        let raw = String::from_utf8(build_message(&message).unwrap().formatted()).unwrap();
        let unsubscribe = raw.find("List-Unsubscribe: <https://l.eu/x>").unwrap();
        let tag = raw.find("X-WeldSuite-Tag: bound.ws_1.bsnd_1").unwrap();
        assert!(unsubscribe < tag);
        assert!(raw.contains("Reply-To:"));
        assert!(raw.find("text/plain").unwrap() < raw.find("text/html").unwrap());
    }

    #[test]
    fn a_header_with_a_line_break_is_refused() {
        let message = OutgoingMessage {
            from_email: "a@b.eu".to_owned(),
            to: "c@d.eu".to_owned(),
            headers: vec![("X-A".to_owned(), "x\r\nBcc: z@z.eu".to_owned())],
            ..OutgoingMessage::default()
        };
        assert!(build_message(&message).is_err());
    }
}
