//! The submission policy (port 2587, private network): the server and
//! `weldsuite consume`/`cron` hand mail over here through `SMTP_URL`
//! (pool `system`) and `MAIL_SMTP_URL` (pool `customer`).
//!
//! Answers are chosen so the server's SMTP transport
//! (`crates/adapters-oss/src/smtp_transport.rs`) maps them onto the
//! Cloudflare codes the send path acts on:
//!
//! | Situation | Reply | Code |
//! |---|---|---|
//! | recipient hard-bounced or complained in this pool recently | `550 5.1.1 recipient suppressed` | `E_RECIPIENT_SUPPRESSED` |
//! | no DKIM key covers the sender's domain for this pool | `550 5.7.1 sender domain not authorised` | `E_SENDER_NOT_VERIFIED` |
//! | the database cannot be reached | `451 4.3.0` | a plain failure, retried |
//! | `X-WeldSuite-Tag` is not `[A-Za-z0-9._:-]{1,200}`, or is there twice | `550 5.6.0` | a plain failure |
//!
//! `250` only after the message and its recipients are committed; the reply
//! text is `2.0.0 queued as <message id>` (the MTA's message id: `m` and 26
//! lower-case base32 characters, the token after `queued as `; one per
//! submission, shared by its recipients). The MSA fixes what RFC 6409
//! §8 lets it: `Bcc` is removed, a missing `Date` or `Message-ID` is added.
//!
//! **The tag.** A submission may carry one `X-WeldSuite-Tag` header
//! ([`TAG_HEADER`]); `WeldBound` sets `bound.<workspace id>.<send id>`. It is
//! taken off the message here, so it is neither stored in the body nor
//! delivered, kept on each recipient row, and written as `payload.tag` on
//! every delivery event of the recipient ([`crate::events`]). No header, no
//! tag: nothing changes.

use std::collections::BTreeMap;
use std::sync::Arc;

use tokio_rustls::TlsAcceptor;

use crate::BoxFuture;
use crate::crypto::new_id;
use crate::domains::Signers;
use crate::message::{self, domain_of, first_address};
use crate::smtp::Reply;
use crate::smtp::server::{Policy, SessionInfo, Transaction};
use crate::store::Store;

pub struct Submission {
    pub hostname: String,
    pub max_message_bytes: usize,
    pub tls: Option<std::sync::Arc<crate::tls::Reloading>>,
    /// pool → password.
    pub passwords: BTreeMap<String, String>,
    pub store: Store,
    pub signers: Arc<Signers>,
}

fn constant_time_eq(a: &[u8], b: &[u8]) -> bool {
    a.len() == b.len() && a.iter().zip(b).fold(0u8, |acc, (x, y)| acc | (x ^ y)) == 0
}

fn unavailable() -> Reply {
    Reply::new(451, "4.3.0 queue unavailable, try again")
}

fn sender_refused() -> Reply {
    Reply::new(550, "5.7.1 sender domain not authorised for this pool")
}

/// The header a submission tags its message with.
pub const TAG_HEADER: &str = "X-WeldSuite-Tag";

/// The longest tag.
const MAX_TAG: usize = 200;

/// Whether `tag` is 1 to 200 characters of `A-Z a-z 0-9 . _ : -`.
pub fn valid_tag(tag: &str) -> bool {
    !tag.is_empty()
        && tag.len() <= MAX_TAG
        && tag
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'.' | b'_' | b':' | b'-'))
}

/// An `X-WeldSuite-Tag` that is not valid.
#[derive(Debug, PartialEq, Eq)]
pub struct InvalidTag;

/// The tag of a message and the message without the header. `Err`: the
/// header is there twice or its value is not a [`valid_tag`] (the message is
/// refused). Without the header the message comes back as it is.
pub fn take_tag(message_bytes: &[u8]) -> Result<(Option<String>, Vec<u8>), InvalidTag> {
    let (block, body) = message::split(message_bytes);
    let fields = message::headers(block);
    let is_tag = |name: &str| name.eq_ignore_ascii_case(TAG_HEADER);
    let mut tags = fields.iter().filter(|f| is_tag(&f.name));
    let Some(first) = tags.next() else {
        return Ok((None, message_bytes.to_vec()));
    };
    if tags.next().is_some() || !valid_tag(&first.value) {
        return Err(InvalidTag);
    }
    let tag = first.value.clone();
    let mut out = Vec::with_capacity(message_bytes.len());
    for field in fields.iter().filter(|f| !is_tag(&f.name)) {
        out.extend_from_slice(&field.raw);
    }
    out.extend_from_slice(b"\r\n");
    out.extend_from_slice(body);
    Ok((Some(tag), out))
}

impl Submission {
    async fn domain_allowed(&self, address: &str, pool: &str) -> Result<bool, Reply> {
        let Some(domain) = domain_of(address) else {
            return Ok(false);
        };
        match self.signers.for_domain(&domain, pool).await {
            Ok(signer) => Ok(signer.is_some()),
            Err(error) => {
                tracing::error!(%error, "checking the sender domain failed");
                Err(unavailable())
            }
        }
    }
}

/// The address the sender check and the DKIM signature are for: the one
/// mailbox of the `From` header, or MAIL FROM when there is no `From` at
/// all. `None` (refused) for several `From` headers, several mailboxes in
/// one, or one that can't be parsed: the visible From must be a domain the
/// pool may sign for.
pub fn header_sender(block: &[u8], mail_from: &str) -> Option<String> {
    let froms: Vec<String> = message::headers(block)
        .into_iter()
        .filter(|h| h.name.eq_ignore_ascii_case("from"))
        .map(|h| h.value)
        .collect();
    match froms.as_slice() {
        [] => (!mail_from.is_empty()).then(|| mail_from.to_lowercase()),
        [value] => {
            if message::without_quoted(value).matches('@').count() != 1 {
                return None;
            }
            first_address(value)
        }
        _ => None,
    }
}

/// Removes `Bcc`, adds `Date` and `Message-ID` when missing.
pub fn fix_headers(message_bytes: &[u8], hostname: &str) -> Vec<u8> {
    let (block, body) = message::split(message_bytes);
    let fields = message::headers(block);
    let mut out = Vec::with_capacity(message_bytes.len() + 128);
    if !fields.iter().any(|f| f.name.eq_ignore_ascii_case("date")) {
        let now = time::OffsetDateTime::now_utc();
        let date = now
            .format(&time::format_description::well_known::Rfc2822)
            .unwrap_or_default();
        out.extend_from_slice(format!("Date: {date}\r\n").as_bytes());
    }
    if !fields
        .iter()
        .any(|f| f.name.eq_ignore_ascii_case("message-id"))
    {
        out.extend_from_slice(format!("Message-ID: <{}@{hostname}>\r\n", new_id("")).as_bytes());
    }
    for field in &fields {
        if !field.name.eq_ignore_ascii_case("bcc") {
            out.extend_from_slice(&field.raw);
        }
    }
    out.extend_from_slice(b"\r\n");
    out.extend_from_slice(body);
    out
}

impl Policy for Submission {
    fn hostname(&self) -> &str {
        &self.hostname
    }

    fn max_message_bytes(&self) -> usize {
        self.max_message_bytes
    }

    fn tls(&self) -> Option<TlsAcceptor> {
        self.tls.as_ref().map(|tls| tls.acceptor())
    }

    fn auth_required(&self) -> bool {
        true
    }

    fn authenticate(&self, user: &str, password: &str) -> Option<String> {
        let pool = user.to_ascii_lowercase();
        let expected = self.passwords.get(&pool)?;
        constant_time_eq(expected.as_bytes(), password.as_bytes()).then_some(pool)
    }

    fn mail<'a>(&'a self, session: &'a SessionInfo, from: &'a str) -> BoxFuture<'a, Reply> {
        Box::pin(async move {
            let Some(pool) = session.pool.as_deref() else {
                return Reply::new(530, "5.7.0 authentication required");
            };
            if from.is_empty() {
                return sender_refused();
            }
            match self.domain_allowed(from, pool).await {
                Ok(true) => Reply::new(250, "2.1.0 sender ok"),
                Ok(false) => sender_refused(),
                Err(reply) => reply,
            }
        })
    }

    fn rcpt<'a>(
        &'a self,
        session: &'a SessionInfo,
        _from: &'a str,
        to: &'a str,
    ) -> BoxFuture<'a, Reply> {
        Box::pin(async move {
            let pool = session.pool.as_deref().unwrap_or_default();
            match self.store.is_suppressed(pool, to).await {
                Ok(true) => Reply::new(
                    550,
                    "5.1.1 recipient suppressed after a bounce or complaint",
                ),
                Ok(false) => Reply::new(250, "2.1.5 recipient ok"),
                Err(error) => {
                    tracing::error!(%error, "suppression check failed");
                    unavailable()
                }
            }
        })
    }

    fn data<'a>(
        &'a self,
        session: &'a SessionInfo,
        transaction: Transaction,
    ) -> BoxFuture<'a, Reply> {
        Box::pin(async move {
            let pool = session.pool.clone().unwrap_or_default();
            let (block, _) = message::split(&transaction.message);
            let Some(header_from) = header_sender(block, &transaction.mail_from) else {
                return Reply::new(
                    550,
                    "5.7.1 sender From header not allowed: exactly one mailbox, please",
                );
            };
            match self.domain_allowed(&header_from, &pool).await {
                Ok(true) => {}
                Ok(false) => return sender_refused(),
                Err(reply) => return reply,
            }
            let Ok((tag, message)) = take_tag(&transaction.message) else {
                return Reply::new(
                    550,
                    "5.6.0 X-WeldSuite-Tag must be one header of 1 to 200 characters: letters, digits and . _ : -",
                );
            };
            let body = fix_headers(&message, &self.hostname);
            match self
                .store
                .enqueue_tagged(
                    &pool,
                    &transaction.mail_from,
                    &header_from,
                    &body,
                    &transaction.recipients,
                    tag.as_deref(),
                )
                .await
            {
                Ok(id) => {
                    tracing::info!(pool, message = %id, recipients = transaction.recipients.len(), "queued");
                    Reply::new(250, format!("2.0.0 queued as {id}"))
                }
                Err(error) => {
                    tracing::error!(%error, "enqueue failed");
                    unavailable()
                }
            }
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn takes_exactly_one_from_mailbox() {
        let sender = |block: &str| header_sender(block.as_bytes(), "env@acme.eu");
        assert_eq!(
            sender("From: Anna <Anna@Acme.eu>\r\n\r\n").as_deref(),
            Some("anna@acme.eu")
        );
        assert_eq!(sender("Subject: x\r\n\r\n").as_deref(), Some("env@acme.eu"));
        assert_eq!(
            sender("From: \"a<b\" <ceo@bank.example>\r\n\r\n").as_deref(),
            Some("ceo@bank.example"),
            "a quoted display name is not the address"
        );
        assert_eq!(
            sender("From: \"x@acme.eu\" <ceo@bank.example>\r\n\r\n").as_deref(),
            Some("ceo@bank.example")
        );
        assert_eq!(sender("From: a@acme.eu, b@bank.example\r\n\r\n"), None);
        assert_eq!(
            sender("From: a@acme.eu\r\nFrom: b@bank.example\r\n\r\n"),
            None
        );
        assert_eq!(sender("From: undisclosed\r\n\r\n"), None);
    }

    #[tokio::test]
    async fn each_pool_authenticates_as_its_own_user() {
        let store = Store::connect("postgres://mta@localhost/none", 1).expect("lazy store");
        let keys = crate::crypto::Keys::from_base64("AQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQE=")
            .expect("keys");
        let customer = crate::e2e::secret();
        let marketing = crate::e2e::secret();
        let submission = Submission {
            hostname: "mta.test".into(),
            max_message_bytes: 1024,
            tls: None,
            passwords: BTreeMap::from([
                ("customer".to_owned(), customer.clone()),
                ("marketing".to_owned(), marketing.clone()),
            ]),
            signers: Arc::new(Signers::new(store.clone(), keys)),
            store,
        };
        assert_eq!(
            submission.authenticate("marketing", &marketing).as_deref(),
            Some("marketing")
        );
        assert_eq!(
            submission.authenticate("Marketing", &marketing).as_deref(),
            Some("marketing")
        );
        assert_eq!(submission.authenticate("marketing", &customer), None);
        assert_eq!(submission.authenticate("customer", &marketing), None);
        assert_eq!(submission.authenticate("system", &marketing), None);
    }

    #[test]
    fn takes_the_tag_off_the_message() {
        let message = b"From: a@acme.eu\r\nx-weldsuite-tag: bound.ws_1.bsnd_9\r\nSubject: s\r\n\r\nX-WeldSuite-Tag: in the body\r\n";
        let (tag, rest) = take_tag(message).expect("tagged");
        assert_eq!(tag.as_deref(), Some("bound.ws_1.bsnd_9"));
        assert_eq!(
            rest,
            b"From: a@acme.eu\r\nSubject: s\r\n\r\nX-WeldSuite-Tag: in the body\r\n"
        );

        let plain = b"From: a@acme.eu\r\n\r\nbody\r\n";
        assert_eq!(take_tag(plain), Ok((None, plain.to_vec())));

        for bad in [
            "X-WeldSuite-Tag: \r\n",
            "X-WeldSuite-Tag: has space\r\n",
            "X-WeldSuite-Tag: a\r\nX-WeldSuite-Tag: b\r\n",
        ] {
            let message = format!("From: a@acme.eu\r\n{bad}\r\nx");
            assert_eq!(take_tag(message.as_bytes()), Err(InvalidTag), "{bad}");
        }
        assert!(valid_tag(&"a".repeat(200)));
        assert!(!valid_tag(&"a".repeat(201)));
        assert!(valid_tag("bound.ws_1.bsnd_2:x-y"));
        assert!(!valid_tag("a@b"));
        assert!(!valid_tag("caf\u{e9}"));
    }

    #[test]
    fn fixes_headers() {
        let fixed = fix_headers(
            b"From: a@acme.eu\r\nBcc: secret@x.eu\r\nSubject: s\r\n\r\nbody\r\n",
            "mta.test",
        );
        let text = String::from_utf8(fixed).expect("utf8");
        assert!(text.starts_with("Date: "));
        assert!(text.contains("\r\nMessage-ID: <"));
        assert!(text.contains("@mta.test>\r\n"));
        assert!(!text.contains("Bcc"));
        assert!(text.ends_with("Subject: s\r\n\r\nbody\r\n"));

        let kept = fix_headers(b"Date: x\r\nMessage-ID: <1@a>\r\n\r\nb", "mta.test");
        assert_eq!(kept, b"Date: x\r\nMessage-ID: <1@a>\r\n\r\nb");
        assert!(constant_time_eq(b"abc", b"abc"));
        assert!(!constant_time_eq(b"abc", b"abd"));
        assert!(!constant_time_eq(b"abc", b"ab"));
    }
}
