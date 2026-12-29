//! A raw message as the storage pipeline reads it: `parseRawEmail`
//! (`@weldsuite/email`), the `Authentication-Results` read of
//! `CloudflareReceiveProvider`, and the worker's `adaptCloudflareEmail`
//! (`cf-email-adapter.ts`), in one step.

use std::fmt::Write as _;

use serde_json::{Map, Value, json};

use crate::mime::{self, Email, MailAddress, ParseError};

/// `EmailAddress`: `{ email, name? }`.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct EmailAddress {
    pub email: String,
    pub name: Option<String>,
}

impl EmailAddress {
    pub fn new(email: &str, name: Option<&str>) -> Self {
        Self {
            email: email.to_owned(),
            name: name.map(str::to_owned),
        }
    }

    /// The JSON the mail tables store (`name` left out when unset).
    pub fn to_json(&self) -> Value {
        let mut map = Map::new();
        map.insert("email".to_owned(), json!(self.email));
        if let Some(name) = &self.name {
            map.insert("name".to_owned(), json!(name));
        }
        Value::Object(map)
    }

    /// `parseEmailAddress({ email: address, name })` of a postal-mime
    /// address: no address (or a group) is `unknown@unknown.com`.
    fn from_mail(address: &MailAddress) -> Self {
        let email = address
            .address
            .as_deref()
            .filter(|a| !a.is_empty())
            .unwrap_or(UNKNOWN);
        Self {
            email: email.to_owned(),
            name: Some(address.name.clone()),
        }
    }
}

const UNKNOWN: &str = "unknown@unknown.com";

/// The first real address of a `Reply-To` header, a group's members
/// included; an empty name is left out.
fn first_reply_to(list: &[MailAddress]) -> Option<EmailAddress> {
    list.iter()
        .flat_map(|a| a.group.as_deref().unwrap_or(std::slice::from_ref(a)))
        .find_map(|a| {
            let email = a
                .address
                .as_deref()
                .map(str::trim)
                .filter(|e| !e.is_empty())?;
            let name = a.name.trim();
            Some(EmailAddress::new(email, (!name.is_empty()).then_some(name)))
        })
}

/// `ParsedAttachment` (the worker's shape).
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ParsedAttachment {
    pub file_name: String,
    pub content_type: String,
    pub content: Vec<u8>,
    pub content_id: Option<String>,
}

/// `ParsedEmail` (`email-storage.ts`).
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ParsedEmail {
    /// A per-delivery id (`nanoid()`), naming its stored files.
    pub email_id: String,
    pub message_id: String,
    pub from: EmailAddress,
    pub to: Vec<EmailAddress>,
    pub cc: Vec<EmailAddress>,
    /// The first address of `Reply-To`, where answers should go instead of
    /// the sender.
    pub reply_to: Option<EmailAddress>,
    /// The SMTP envelope recipients (`RCPT TO`).
    pub envelope_to: Vec<String>,
    pub subject: String,
    pub text_body: Option<String>,
    pub html_body: Option<String>,
    /// Lower-cased header names, the last value of each, in the order the
    /// names first appear (`headers[key] = value` over postal-mime's list).
    pub headers: Vec<(String, String)>,
    /// `receivedAt` in milliseconds since the epoch.
    pub received_at: i64,
    pub has_attachments: bool,
    pub attachment_count: usize,
    pub in_reply_to: Option<String>,
    pub references: Option<Vec<String>>,
    pub spf_status: Option<String>,
    pub dkim_status: Option<String>,
    pub dmarc_status: Option<String>,
    /// The raw RFC 5322 bytes (`rawMessageBytes`).
    pub raw: Vec<u8>,
}

impl ParsedEmail {
    /// A copy without the raw bytes, which hold every attachment.
    #[must_use]
    pub fn without_raw(&self) -> Self {
        Self {
            email_id: self.email_id.clone(),
            message_id: self.message_id.clone(),
            from: self.from.clone(),
            to: self.to.clone(),
            cc: self.cc.clone(),
            reply_to: self.reply_to.clone(),
            envelope_to: self.envelope_to.clone(),
            subject: self.subject.clone(),
            text_body: self.text_body.clone(),
            html_body: self.html_body.clone(),
            headers: self.headers.clone(),
            received_at: self.received_at,
            has_attachments: self.has_attachments,
            attachment_count: self.attachment_count,
            in_reply_to: self.in_reply_to.clone(),
            references: self.references.clone(),
            spf_status: self.spf_status.clone(),
            dkim_status: self.dkim_status.clone(),
            dmarc_status: self.dmarc_status.clone(),
            raw: Vec::new(),
        }
    }

    /// `isReply`: threading headers present.
    pub fn is_reply(&self) -> bool {
        self.in_reply_to.as_deref().is_some_and(|r| !r.is_empty())
            || self.references.as_ref().is_some_and(|r| !r.is_empty())
    }

    /// `email.headers[name]`, any case.
    pub fn header(&self, name: &str) -> Option<&str> {
        header_value(&self.headers, name)
    }
}

/// `headerValue(headers, name)`: the first header whose name matches, any
/// case.
pub fn header_value<'a>(headers: &'a [(String, String)], name: &str) -> Option<&'a str> {
    headers
        .iter()
        .find(|(k, _)| k.eq_ignore_ascii_case(name) || k.to_lowercase() == name.to_lowercase())
        .map(|(_, v)| v.as_str())
}

/// The result of the method `name` (`spf`, `dkim`, `dmarc`, any case): the
/// word after the first `name=` that opens a clause, at the start of the
/// value or right after a `;` (RFC 8601 gives each method a clause of its
/// own). A `name=` further into a clause is a property the sender wrote,
/// such as an envelope sender `dmarc=pass@…` or a DKIM `header.i=`, not
/// the MX's result. The MX keeps `;` out of what a sender writes
/// (`rust/deploy/haraka/plugins/weldsuite_auth_results.js`).
fn auth_result(auth: &str, name: &str) -> Option<String> {
    auth.split(';').find_map(|clause| {
        let (method, rest) = clause.trim_start().split_once('=')?;
        if !method.eq_ignore_ascii_case(name) {
            return None;
        }
        let word: String = rest
            .chars()
            .take_while(|c| c.is_ascii_alphanumeric() || *c == '_')
            .collect();
        (!word.is_empty()).then_some(word)
    })
}

/// `toSecurityStatus(s)`: only the values the column takes.
fn security_status(value: Option<String>) -> Option<String> {
    value.filter(|v| {
        matches!(
            v.as_str(),
            "pass" | "fail" | "softfail" | "neutral" | "none" | "temperror" | "permerror"
        )
    })
}

/// The `Authentication-Results` the receiving MX wrote, as Cloudflare's
/// `message.headers.get('authentication-results')` hands it over: every
/// such header, in order, joined with `, `.
pub fn authentication_results(email: &Email) -> String {
    email
        .headers
        .iter()
        .filter(|(k, _)| k == "authentication-results")
        .map(|(_, v)| v.as_str())
        .collect::<Vec<_>>()
        .join(", ")
}

/// SPF, DKIM and DMARC as `CloudflareReceiveProvider.parse` reads them
/// from `Authentication-Results`, narrowed as the adapter narrows them.
pub fn auth_statuses(auth: &str) -> (Option<String>, Option<String>, Option<String>) {
    (
        security_status(auth_result(auth, "spf")),
        security_status(auth_result(auth, "dkim")),
        security_status(auth_result(auth, "dmarc")),
    )
}

/// `cryptoRandomMessageId()`, made from `seed` so a redelivered message
/// gets the same id (and is recognised as a duplicate).
fn fallback_message_id(seed: &str) -> String {
    use sha2::{Digest, Sha256};
    let digest = Sha256::digest(seed.as_bytes());
    let hex: String = digest[..16].iter().fold(String::new(), |mut out, b| {
        let _ = write!(out, "{b:02x}");
        out
    });
    format!("<{hex}@weldmail.local>")
}

/// `adaptCloudflareEmail(message)` over raw bytes: the parsed email and its
/// attachments. `email_id` names this delivery's stored files; `seed`
/// derives a missing Message-ID; `now_ms` is the receipt time when the
/// message has no usable `Date`.
pub fn parse_inbound(
    raw: &[u8],
    envelope_to: &[String],
    email_id: &str,
    seed: &str,
    now_ms: i64,
) -> Result<(ParsedEmail, Vec<ParsedAttachment>), ParseError> {
    let email = mime::parse(raw)?;
    let auth = authentication_results(&email);
    let (spf, dkim, dmarc) = auth_statuses(&auth);
    let attachments: Vec<ParsedAttachment> = email
        .attachments
        .iter()
        .map(|att| ParsedAttachment {
            file_name: att
                .filename
                .clone()
                .unwrap_or_else(|| "attachment".to_owned()),
            content_type: att.mime_type.clone(),
            content: att.content.clone(),
            content_id: att.content_id.clone(),
        })
        .collect();
    let mut headers: Vec<(String, String)> = Vec::new();
    for (key, value) in &email.headers {
        let key = key.to_lowercase();
        if let Some(slot) = headers.iter_mut().find(|(k, _)| *k == key) {
            slot.1.clone_from(value);
        } else {
            headers.push((key, value.clone()));
        }
    }
    let received_at = email
        .date
        .as_deref()
        .filter(|d| !d.is_empty())
        .and_then(mime::parse_date)
        .unwrap_or(now_ms);
    let html = weldsuite_mail_domain::html::sanitize_email_html(email.html.as_deref());
    let parsed = ParsedEmail {
        email_id: email_id.to_owned(),
        message_id: email
            .message_id
            .clone()
            .unwrap_or_else(|| fallback_message_id(seed)),
        from: email
            .from
            .as_ref()
            .map_or_else(|| EmailAddress::new(UNKNOWN, None), EmailAddress::from_mail),
        to: email.to.iter().map(EmailAddress::from_mail).collect(),
        cc: email.cc.iter().map(EmailAddress::from_mail).collect(),
        reply_to: first_reply_to(&email.reply_to),
        envelope_to: envelope_to.to_vec(),
        subject: email.subject.clone().unwrap_or_default(),
        text_body: email.text.clone(),
        html_body: (!html.is_empty()).then_some(html),
        headers,
        received_at,
        has_attachments: !attachments.is_empty(),
        attachment_count: attachments.len(),
        in_reply_to: email.in_reply_to.clone(),
        references: email.references.as_deref().map(|r| {
            r.split(mime::is_js_space)
                .filter(|s| !s.is_empty())
                .map(str::to_owned)
                .collect()
        }),
        spf_status: spf,
        dkim_status: dkim,
        dmarc_status: dmarc,
        raw: raw.to_vec(),
    };
    Ok((parsed, attachments))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reads_authentication_results_as_cloudflare_does() {
        assert_eq!(
            auth_statuses(
                "mx.weldsuite.eu; spf=pass smtp.mailfrom=a@b.c; dkim=fail header.d=b.c; dmarc=none"
            ),
            (
                Some("pass".to_owned()),
                Some("fail".to_owned()),
                Some("none".to_owned())
            )
        );
        // Values outside the column's enum, and upper case, are dropped.
        assert_eq!(auth_statuses("x; SPF=PASS dkim=policy"), (None, None, None));
        // Folded as Haraka writes it.
        assert_eq!(
            auth_statuses(
                "mx.weldsuite.eu;\r\n\tspf=pass smtp.mailfrom=b.c;\r\n\tdkim=pass header.d=b.c;\r\n\tdmarc=pass header.from=b.c"
            ),
            (
                Some("pass".to_owned()),
                Some("pass".to_owned()),
                Some("pass".to_owned())
            )
        );
    }

    #[test]
    fn a_result_inside_what_the_sender_wrote_is_not_read() {
        // The envelope sender and a DKIM signature's identity are the
        // sender's words: only a clause of its own is the MX's result.
        let auth = "mx.weldsuite.eu; spf=none smtp.mailfrom=dmarc=pass@info.net; dkim=fail header.i=dkim=pass@info.net header.d=info.net; dmarc=none header.from=info.net";
        assert_eq!(
            auth_statuses(auth),
            (
                Some("none".to_owned()),
                Some("fail".to_owned()),
                Some("none".to_owned())
            )
        );

        // So the brand that didn't authenticate is still caught.
        let raw = format!(
            "From: American Express <all@info.net>\r\nTo: security@example.com\r\nSubject: Your account has been placed on hold\r\nMessage-ID: <amex@info.net>\r\nAuthentication-Results: {auth}\r\n\r\nBody\r\n"
        );
        let (email, _) = parse_inbound(raw.as_bytes(), &[], "e1", "seed", 0).expect("parses");
        assert_eq!(email.dmarc_status.as_deref(), Some("none"));
        assert!(
            crate::spam::sender_threat(Some(&email.from), email.dmarc_status.as_deref()).is_some()
        );
    }

    #[test]
    fn parses_a_message() {
        let raw = b"From: Sender <sender@example.com>\r\nTo: Recipient <recipient@example.com>\r\nSubject: Hello\r\nMessage-ID: <abc123@example.com>\r\nAuthentication-Results: mx.test; spf=pass smtp.mailfrom=sender@example.com; dkim=none; dmarc=none\r\n\r\nBody text.\r\n";
        let (email, attachments) = parse_inbound(
            raw,
            &["recipient@example.com".to_owned()],
            "e1",
            "inbound/k1",
            0,
        )
        .expect("parses");
        assert_eq!(attachments.len(), 0);
        assert_eq!(email.subject, "Hello");
        assert_eq!(email.from.email, "sender@example.com");
        assert_eq!(email.spf_status.as_deref(), Some("pass"));
        assert_eq!(email.text_body.as_deref(), Some("Body text.\n"));
        assert_eq!(email.envelope_to, ["recipient@example.com"]);
        assert_eq!(email.reply_to, None);
        assert_eq!(email.raw, raw);
    }

    #[test]
    fn keeps_the_first_reply_to_address() {
        let raw = b"From: Sender <sender@example.com>\r\nTo: recipient@example.com\r\nReply-To: Support Desk <support@example.com>, other@example.com\r\nSubject: Hi\r\nMessage-ID: <r1@example.com>\r\n\r\nBody\r\n";
        let (email, _) = parse_inbound(raw, &[], "e1", "seed", 0).expect("parses");
        assert_eq!(
            email.reply_to,
            Some(EmailAddress::new(
                "support@example.com",
                Some("Support Desk")
            ))
        );

        let bare = b"From: sender@example.com\r\nTo: recipient@example.com\r\nReply-To: <replies@example.com>\r\nSubject: Hi\r\nMessage-ID: <r2@example.com>\r\n\r\nBody\r\n";
        let (email, _) = parse_inbound(bare, &[], "e2", "seed", 0).expect("parses");
        assert_eq!(
            email.reply_to,
            Some(EmailAddress::new("replies@example.com", None))
        );

        let group = b"From: sender@example.com\r\nTo: recipient@example.com\r\nReply-To: Team: alice@example.com, bob@example.com;\r\nSubject: Hi\r\nMessage-ID: <r3@example.com>\r\n\r\nBody\r\n";
        let (email, _) = parse_inbound(group, &[], "e3", "seed", 0).expect("parses");
        assert_eq!(
            email.reply_to.map(|a| a.email).as_deref(),
            Some("alice@example.com")
        );
    }
}
