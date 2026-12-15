//! Email signatures (`mail_signatures`) on the server: which one a person
//! (or the workspace) may use, which one is the default, and putting it in a
//! body. The web composer does the same in the browser
//! (`apps/web/platform/app/weldmail/lib/signature.ts`: `pickDefaultSignature`,
//! `signatureAppliesTo`, `applySignature`); the public API, the MCP server,
//! WeldConnect and WeldCRM sequences go through here.
//!
//! A signature sits in a body as one block,
//! `<div data-weld-signature="<id>"><br>{content}</div>`, after what the
//! author wrote. `position` says where it goes relative to the quoted
//! original of a reply or forward: `above` (between the text and the quote)
//! or `below` (after the quote).
//!
//! Who may use a signature:
//!
//! - `personal`: its author (the person listed in `user_ids`);
//! - `company`: everyone, and the workspace itself (a key that acts as the
//!   workspace, a workflow);
//! - `department` ("specific people"): the people in `user_ids`.

use sea_orm::{ColumnTrait, DbErr, EntityTrait, QueryFilter};
use serde_json::Value;
use weldsuite_db::{PgPool, orm};
use weldsuite_schema::tenant::enums::{MailSignaturePosition, MailSignatureType};
use weldsuite_schema::tenant::mail_signatures;

use crate::access::MailPrincipal;
use crate::html::{encode_xml, sanitize_email_html};
use crate::text::{escape_html, html_to_text, js_trim, looks_like_html};

/// The attribute that marks the signature block in a body.
pub const SIGNATURE_ATTRIBUTE: &str = "data-weld-signature";

/// What is being written; decides whether a default goes in on its own.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum SignatureMode {
    New,
    Reply,
    Forward,
}

/// A signature, as the server uses it.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Signature {
    pub id: String,
    pub content: String,
    pub kind: MailSignatureType,
    pub is_default: bool,
    /// Empty means every mailbox.
    pub account_ids: Vec<String>,
    /// The author of a personal one; the people who may use a department one.
    pub user_ids: Vec<String>,
    pub include_in_replies: bool,
    pub include_in_forwards: bool,
    pub position: MailSignaturePosition,
}

fn strings(value: Option<&Value>) -> Vec<String> {
    value
        .and_then(Value::as_array)
        .map(|items| {
            items
                .iter()
                .filter_map(|item| item.as_str().map(str::to_owned))
                .collect()
        })
        .unwrap_or_default()
}

impl From<mail_signatures::Model> for Signature {
    fn from(row: mail_signatures::Model) -> Self {
        Self {
            id: row.id,
            content: row.content,
            kind: row.type_,
            is_default: row.is_default,
            account_ids: strings(row.account_ids.as_ref()),
            user_ids: strings(row.user_ids.as_ref()),
            include_in_replies: row.include_in_replies,
            include_in_forwards: row.include_in_forwards,
            position: row.position,
        }
    }
}

impl Signature {
    /// Whether `principal` may use this signature: a personal one is its
    /// author's, a company one everybody's (and the workspace's), a
    /// department one the listed people's. The workspace (no person) gets
    /// company signatures only.
    pub fn usable_by(&self, principal: &MailPrincipal) -> bool {
        match (&self.kind, principal) {
            (MailSignatureType::Company, _) => true,
            (
                MailSignatureType::Personal | MailSignatureType::Department,
                MailPrincipal::User(user),
            ) => self.user_ids.contains(user),
            (_, MailPrincipal::Workspace) => false,
        }
    }

    /// Whether the signature may be used with the mailbox; no mailboxes
    /// means every mailbox.
    pub fn applies_to(&self, account_id: &str) -> bool {
        self.account_ids.is_empty() || self.account_ids.iter().any(|id| id == account_id)
    }

    /// Whether the signature goes into this kind of mail on its own.
    pub fn allowed_in(&self, mode: SignatureMode) -> bool {
        match mode {
            SignatureMode::New => true,
            SignatureMode::Reply => self.include_in_replies,
            SignatureMode::Forward => self.include_in_forwards,
        }
    }

    /// The block as the composer writes it: the content cleaned to the email
    /// allowlist, behind an empty line that keeps it apart from the text
    /// above it.
    pub fn block_html(&self) -> String {
        format!(
            "<div {SIGNATURE_ATTRIBUTE}=\"{}\"><br>{}</div>",
            encode_xml(&self.id),
            sanitize_email_html(Some(&self.content))
        )
    }

    /// The signature as plain text.
    pub fn plain_text(&self) -> String {
        html_to_text(&sanitize_email_html(Some(&self.content)))
    }
}

/// The default a mail gets on its own, if any: a default that applies to the
/// mailbox, is allowed for this kind of mail and that `principal` may use.
/// The person's own beats a shared one, and one set up for this mailbox
/// beats one for every mailbox (the web composer's rank).
pub fn pick_default<'a>(
    signatures: &'a [Signature],
    account_id: &str,
    mode: SignatureMode,
    principal: &MailPrincipal,
) -> Option<&'a Signature> {
    // The composer's rank, personal 0 and shared 2, plus 1 for every mailbox;
    // doubled so that, in a tie, a department's signature (for specific
    // people) beats the company's.
    let rank = |signature: &Signature| {
        let base = if signature.kind == MailSignatureType::Personal {
            0
        } else {
            2
        };
        (base + usize::from(signature.account_ids.is_empty())) * 2
            + usize::from(signature.kind == MailSignatureType::Company)
    };
    signatures
        .iter()
        .filter(|signature| {
            signature.is_default
                && signature.applies_to(account_id)
                && signature.allowed_in(mode)
                && signature.usable_by(principal)
        })
        // `min_by_key` keeps the first of equals, as the browser's stable sort does.
        .min_by_key(|signature| rank(signature))
}

/// What a request asks of signatures.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum SignatureChoice {
    /// The default for the mailbox and the kind of mail.
    Default,
    /// No signature.
    None,
    /// This one (`msig_…`).
    Id(String),
}

impl SignatureChoice {
    /// `"default"`, `"none"` or a signature id.
    pub fn parse(value: &str) -> Self {
        let value = js_trim(value);
        if value.eq_ignore_ascii_case("default") {
            Self::Default
        } else if value.eq_ignore_ascii_case("none") {
            Self::None
        } else {
            Self::Id(value.to_owned())
        }
    }
}

/// Why a signature could not be resolved.
#[derive(Debug)]
pub enum SignatureError {
    /// No such signature, or not one the caller may use.
    NotFound(String),
    /// The caller may use it, but not with this mailbox.
    NotUsable(String),
    Db(DbErr),
}

impl From<DbErr> for SignatureError {
    fn from(error: DbErr) -> Self {
        Self::Db(error)
    }
}

/// The live signatures that are a default.
pub async fn load_defaults(db: &PgPool) -> Result<Vec<Signature>, DbErr> {
    Ok(mail_signatures::Entity::find()
        .filter(mail_signatures::Column::DeletedAt.is_null())
        .filter(mail_signatures::Column::IsDefault.eq(true))
        .all(&orm(db))
        .await?
        .into_iter()
        .map(Signature::from)
        .collect())
}

/// A live signature by id, whoever may use it.
pub async fn find_signature(db: &PgPool, id: &str) -> Result<Option<Signature>, DbErr> {
    Ok(mail_signatures::Entity::find_by_id(id.to_owned())
        .filter(mail_signatures::Column::DeletedAt.is_null())
        .one(&orm(db))
        .await?
        .map(Signature::from))
}

/// The signature a request asks for on `account_id`: the default for the
/// kind of mail, none, or the one named (which `principal` must be able to
/// use, and which must apply to the mailbox).
pub async fn resolve(
    db: &PgPool,
    choice: &SignatureChoice,
    account_id: &str,
    mode: SignatureMode,
    principal: &MailPrincipal,
) -> Result<Option<Signature>, SignatureError> {
    match choice {
        SignatureChoice::None => Ok(None),
        SignatureChoice::Default => {
            let defaults = load_defaults(db).await?;
            Ok(pick_default(&defaults, account_id, mode, principal).cloned())
        }
        SignatureChoice::Id(id) => {
            let signature = find_signature(db, id)
                .await?
                .filter(|signature| signature.usable_by(principal))
                .ok_or_else(|| SignatureError::NotFound(id.clone()))?;
            if signature.applies_to(account_id) {
                Ok(Some(signature))
            } else {
                Err(SignatureError::NotUsable(id.clone()))
            }
        }
    }
}

// ---------------------------------------------------------------------------
// In a body
// ---------------------------------------------------------------------------

/// The id in the first `data-weld-signature` attribute of `html`.
pub fn find_signature_id(html: &str) -> Option<String> {
    let at = html.find(SIGNATURE_ATTRIBUTE)?;
    let rest = html[at + SIGNATURE_ATTRIBUTE.len()..].trim_start();
    let rest = rest.strip_prefix('=')?.trim_start();
    let first = rest.chars().next()?;
    let id = if first == '"' || first == '\'' {
        let inner = &rest[1..];
        &inner[..inner.find(first)?]
    } else {
        let end = rest
            .find(|c: char| c.is_whitespace() || c == '>')
            .unwrap_or(rest.len());
        &rest[..end]
    };
    Some(id.to_owned())
}

/// `html` without its signature block, and the block: the `<div>` that
/// carries `data-weld-signature`, through its matching `</div>`.
pub fn split_block(html: &str) -> Option<(String, String)> {
    let at = html.find(SIGNATURE_ATTRIBUTE)?;
    let start = html[..at].rfind('<')?;
    let lower = html.to_ascii_lowercase();
    if !lower[start..].starts_with("<div") {
        return None;
    }
    let mut cursor = at + html[at..].find('>')? + 1;
    let mut depth = 1_usize;
    while let Some(offset) = lower[cursor..].find('<') {
        let tag = cursor + offset;
        let after = &lower[tag..];
        if after.starts_with("</div") {
            depth -= 1;
            if depth == 0 {
                let end = tag + after.find('>')? + 1;
                let mut rest = String::with_capacity(html.len());
                rest.push_str(&html[..start]);
                rest.push_str(&html[end..]);
                return Some((rest, html[start..end].to_owned()));
            }
        } else if after.starts_with("<div")
            && after[4..]
                .chars()
                .next()
                .is_some_and(|c| c.is_whitespace() || c == '>')
        {
            depth += 1;
        }
        cursor = tag + 1;
    }
    None
}

/// The text/plain form of a signature after what was written.
fn text_block(signature: &Signature) -> String {
    format!("\n\n-- \n{}", signature.plain_text())
}

/// `signature` put in a body (`html`, and `text` when the body has a text
/// part of its own), after what was written. Nothing changes when the HTML
/// already carries a signature block, or the body is empty (a draft
/// holding only a signature would send as an empty mail).
///
/// A plain-text body with no HTML gets one, made of its text, so the
/// signature's formatting survives.
pub fn append_signature(
    html: Option<&str>,
    text: Option<&str>,
    signature: &Signature,
) -> (Option<String>, Option<String>) {
    let keep = || (html.map(str::to_owned), text.map(str::to_owned));
    if html.is_some_and(|html| html.contains(SIGNATURE_ATTRIBUTE))
        || text.is_some_and(|text| text.contains(SIGNATURE_ATTRIBUTE))
    {
        return keep();
    }
    let has_html = html.is_some_and(|html| !js_trim(html).is_empty());
    let plain = text.filter(|text| !js_trim(text).is_empty());
    let block = signature.block_html();
    match (has_html, plain) {
        (false, None) => keep(),
        (true, plain) => {
            let html = format!("{}{block}", html.unwrap_or_default());
            (Some(html), plain.map(|text| with_text(text, signature)))
        }
        (false, Some(text)) if looks_like_html(text) => {
            // An HTML body in the text field: it is the HTML.
            (Some(format!("{text}{block}")), Some(text.to_owned()))
        }
        (false, Some(text)) => {
            let html = format!(
                "<div style=\"white-space:pre-wrap\">{}</div>{block}",
                escape_html(text)
            );
            (Some(html), Some(with_text(text, signature)))
        }
    }
}

/// `text` followed by the signature's text, unless `text` is HTML itself.
fn with_text(text: &str, signature: &Signature) -> String {
    if looks_like_html(text) {
        text.to_owned()
    } else {
        format!("{}{}", text.trim_end(), text_block(signature))
    }
}

/// A forward's body: the sender's note, then the quoted original.
/// `signature` is the one the note carries or is given; when it sits below
/// the quote, its block moves from the note to after the quoted original
/// (the text too, when the note ends with it). Without a signature, or with
/// one above the quote, the note and the quote are simply joined.
pub fn join_note_and_quote(
    note: (&str, &str),
    quote: (&str, &str),
    signature: Option<&Signature>,
) -> (String, String) {
    let (note_text, note_html) = note;
    let (quote_text, quote_html) = quote;
    let below = signature.filter(|signature| signature.position == MailSignaturePosition::Below);
    let Some(signature) = below else {
        return (
            format!("{note_text}{quote_text}"),
            format!("{note_html}{quote_html}"),
        );
    };
    let (html, block) = match split_block(note_html) {
        Some((rest, block)) => (rest, Some(block)),
        None => (note_html.to_owned(), None),
    };
    let signature_text = signature.plain_text();
    let moved_text = (!signature_text.is_empty())
        .then(|| js_trim(note_text).strip_suffix(signature_text.as_str()))
        .flatten();
    let (note_text, after_text) = match (&block, moved_text) {
        (Some(_), Some(rest)) => {
            // The `-- ` line of the separator goes with it.
            let rest = rest.trim_end();
            let rest = rest.strip_suffix("--").unwrap_or(rest);
            (rest.trim_end().to_owned(), text_block(signature))
        }
        _ => (note_text.to_owned(), String::new()),
    };
    (
        format!("{note_text}{quote_text}{after_text}"),
        format!("{html}{quote_html}{}", block.unwrap_or_default()),
    )
}

#[cfg(test)]
mod tests {
    use super::*;

    fn signature(id: &str, kind: MailSignatureType) -> Signature {
        Signature {
            id: id.to_owned(),
            content: "<p>Kind regards,<br>Ann</p>".to_owned(),
            kind,
            is_default: true,
            account_ids: Vec::new(),
            user_ids: Vec::new(),
            include_in_replies: true,
            include_in_forwards: true,
            position: MailSignaturePosition::Above,
        }
    }

    fn personal(id: &str, user: &str) -> Signature {
        Signature {
            user_ids: vec![user.to_owned()],
            ..signature(id, MailSignatureType::Personal)
        }
    }

    fn user(id: &str) -> MailPrincipal {
        MailPrincipal::User(id.to_owned())
    }

    #[test]
    fn who_may_use_a_signature() {
        let company = signature("c", MailSignatureType::Company);
        let department = Signature {
            user_ids: vec!["u1".into()],
            ..signature("d", MailSignatureType::Department)
        };
        let own = personal("p", "u1");
        for (signature, principal, expected) in [
            (&company, user("u1"), true),
            (&company, user("u2"), true),
            (&company, MailPrincipal::Workspace, true),
            (&department, user("u1"), true),
            (&department, user("u2"), false),
            (&department, MailPrincipal::Workspace, false),
            (&own, user("u1"), true),
            (&own, user("u2"), false),
            (&own, MailPrincipal::Workspace, false),
        ] {
            assert_eq!(
                signature.usable_by(&principal),
                expected,
                "{} for {principal:?}",
                signature.id
            );
        }
    }

    #[test]
    fn the_default_is_ranked_like_the_composer() {
        let mut shared_all = signature("shared_all", MailSignatureType::Company);
        let mut shared_one = signature("shared_one", MailSignatureType::Company);
        shared_one.account_ids = vec!["acc1".into()];
        let mut own_all = personal("own_all", "u1");
        let mut own_one = personal("own_one", "u1");
        own_one.account_ids = vec!["acc1".into()];
        let me = user("u1");
        let pick = |list: &[Signature], account: &str, mode, who: &MailPrincipal| {
            pick_default(list, account, mode, who).map(|s| s.id.clone())
        };
        let all = vec![
            shared_all.clone(),
            shared_one.clone(),
            own_all.clone(),
            own_one.clone(),
        ];
        assert_eq!(
            pick(&all, "acc1", SignatureMode::New, &me).as_deref(),
            Some("own_one")
        );
        // Not set up for this mailbox: the person's own for every mailbox.
        assert_eq!(
            pick(&all, "acc2", SignatureMode::New, &me).as_deref(),
            Some("own_all")
        );
        // Another person never gets it; the shared, mailbox-specific one wins.
        assert_eq!(
            pick(&all, "acc1", SignatureMode::New, &user("u2")).as_deref(),
            Some("shared_one")
        );
        // The workspace only ever gets a company one.
        assert_eq!(
            pick(&all, "acc2", SignatureMode::New, &MailPrincipal::Workspace).as_deref(),
            Some("shared_all")
        );
        // Not a default, or not for this kind of mail.
        shared_all.is_default = false;
        shared_one.is_default = false;
        own_all.include_in_replies = false;
        own_one.is_default = false;
        let rest = vec![shared_all, shared_one, own_all, own_one];
        assert_eq!(
            pick(&rest, "acc1", SignatureMode::New, &me).as_deref(),
            Some("own_all")
        );
        assert_eq!(pick(&rest, "acc1", SignatureMode::Reply, &me), None);
        assert_eq!(
            pick(&rest, "acc1", SignatureMode::Forward, &me).as_deref(),
            Some("own_all")
        );
    }

    #[test]
    fn a_department_beats_the_company_in_a_tie() {
        let company = signature("company", MailSignatureType::Company);
        let department = Signature {
            user_ids: vec!["u1".into()],
            ..signature("department", MailSignatureType::Department)
        };
        let both = vec![company, department];
        let pick = |who: &MailPrincipal| {
            pick_default(&both, "acc", SignatureMode::New, who).map(|s| s.id.clone())
        };
        assert_eq!(pick(&user("u1")).as_deref(), Some("department"));
        assert_eq!(pick(&user("u2")).as_deref(), Some("company"));
    }

    #[test]
    fn choices_parse() {
        assert_eq!(
            SignatureChoice::parse(" Default "),
            SignatureChoice::Default
        );
        assert_eq!(SignatureChoice::parse("NONE"), SignatureChoice::None);
        assert_eq!(
            SignatureChoice::parse("msig_1"),
            SignatureChoice::Id("msig_1".into())
        );
    }

    #[test]
    fn the_block_is_what_the_composer_writes() {
        let mut sig = signature("msig_1", MailSignatureType::Company);
        sig.content = "<p onclick=\"x()\">Ann</p><script>alert(1)</script>".into();
        assert_eq!(
            sig.block_html(),
            "<div data-weld-signature=\"msig_1\"><br><p>Ann</p></div>"
        );
        assert_eq!(sig.plain_text(), "Ann");
    }

    #[test]
    fn a_signature_follows_what_was_written() {
        let sig = signature("msig_1", MailSignatureType::Company);
        let (html, text) = append_signature(Some("<p>Hi</p>"), Some("Hi"), &sig);
        assert_eq!(
            html.as_deref(),
            Some(
                "<p>Hi</p><div data-weld-signature=\"msig_1\"><br><p>Kind regards,<br>Ann</p></div>"
            )
        );
        assert_eq!(text.as_deref(), Some("Hi\n\n-- \nKind regards,\nAnn"));
        // HTML only: no text part is invented.
        let (html, text) = append_signature(Some("<p>Hi</p>"), None, &sig);
        assert!(html.is_some_and(|h| h.contains("data-weld-signature")));
        assert_eq!(text, None);
        // Plain text only: it gets an HTML part with the signature.
        let (html, text) = append_signature(None, Some("Hi <you>"), &sig);
        let html = html.unwrap_or_default();
        assert!(
            html.starts_with(
                "<div style=\"white-space:pre-wrap\">Hi &lt;you&gt;</div><div data-weld"
            )
        );
        assert_eq!(text.as_deref(), Some("Hi <you>\n\n-- \nKind regards,\nAnn"));
    }

    #[test]
    fn a_body_with_a_signature_or_without_content_is_left_alone() {
        let sig = signature("msig_2", MailSignatureType::Company);
        let own = "<p>Hi</p><div data-weld-signature=\"msig_1\"><br>x</div>";
        assert_eq!(
            append_signature(Some(own), None, &sig),
            (Some(own.to_owned()), None)
        );
        assert_eq!(append_signature(None, None, &sig), (None, None));
        assert_eq!(
            append_signature(Some("  "), Some(" "), &sig),
            (Some("  ".to_owned()), Some(" ".to_owned()))
        );
    }

    #[test]
    fn the_block_is_found_and_taken_out() {
        let html = "<p>Hi</p><div data-weld-signature=\"msig_1\"><br><div>a</div><p>b</p></div><p>tail</p>";
        assert_eq!(find_signature_id(html).as_deref(), Some("msig_1"));
        let (rest, block) = split_block(html).expect("a block");
        assert_eq!(rest, "<p>Hi</p><p>tail</p>");
        assert_eq!(
            block,
            "<div data-weld-signature=\"msig_1\"><br><div>a</div><p>b</p></div>"
        );
        assert_eq!(find_signature_id("<p>none</p>"), None);
        assert!(split_block("<p data-weld-signature=\"x\">no div</p>").is_none());
        assert_eq!(
            find_signature_id("<div DATA x data-weld-signature='q1' >").as_deref(),
            Some("q1")
        );
    }

    #[test]
    fn below_moves_the_block_after_the_quote() {
        let mut sig = signature("msig_1", MailSignatureType::Company);
        let note_html = format!("<p>Hi</p>{}", sig.block_html());
        let note_text = "Hi\n\n-- \nKind regards,\nAnn";
        let quote = ("\n\n--- Forwarded ---\nOld", "<br><div>Old</div>");
        // Above: nothing moves.
        let (text, html) = join_note_and_quote((note_text, &note_html), quote, Some(&sig));
        assert_eq!(html, format!("{note_html}<br><div>Old</div>"));
        assert_eq!(text, format!("{note_text}\n\n--- Forwarded ---\nOld"));
        // Below: after the quote.
        sig.position = MailSignaturePosition::Below;
        let (text, html) = join_note_and_quote((note_text, &note_html), quote, Some(&sig));
        assert_eq!(
            html,
            format!("<p>Hi</p><br><div>Old</div>{}", sig.block_html())
        );
        assert_eq!(
            text,
            "Hi\n\n--- Forwarded ---\nOld\n\n-- \nKind regards,\nAnn"
        );
        // Below, but the note carries no block: unchanged.
        let (text, html) = join_note_and_quote(("Hi", "<p>Hi</p>"), quote, Some(&sig));
        assert_eq!(html, "<p>Hi</p><br><div>Old</div>");
        assert_eq!(text, "Hi\n\n--- Forwarded ---\nOld");
    }
}
