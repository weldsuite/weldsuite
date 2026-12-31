//! `read_email` and `reply_email`: the mailbox an email reached, as workflow
//! steps.
//!
//! An `email.created` event carries the subject, sender and a preview only, so
//! `read_email` reads the message itself and the conversation it is in.
//! `reply_email` answers it from the same mailbox: to its Reply-To address
//! (a contact form's visitor) or else its sender, in the same conversation,
//! with a copy under Sent. Both act as the workflow's owner (CONN-004), who
//! needs WeldMail's `messages:read` or `messages:create` and access to the
//! mailbox.
//!
//! A reply never answers an automatic message (a bounce, an out-of-office):
//! two robots would keep each other busy.

use std::sync::LazyLock;

use regex::Regex;
use sea_orm::{ColumnTrait, Condition, EntityTrait, QueryFilter, QueryOrder, QuerySelect};
use serde_json::{Map, Value, json};
use sha2::{Digest, Sha256};
use weldsuite_db::{TenantPermissionQueries, orm};
use weldsuite_mail_domain::access::{MailPrincipal, can_open_account};
use weldsuite_mail_domain::recipients::MxLookup;
use weldsuite_mail_domain::send::{SendDeps, SendError, SendInput, SendOptions, send_and_persist};
use weldsuite_mail_domain::text::{html_to_text, js_trim};
use weldsuite_permissions::{check_app_permission, resolve_effective_permissions};
use weldsuite_schema::tenant::{mail_accounts, mail_messages};

use super::records::{is_email_address, js_slice, optional_text, workflow_actor};
use super::{ActionCtx, ActionError, ActionResult};

/// The most of one email, and of a whole conversation, a step hands on.
const MAX_TEXT: usize = 20_000;
const MAX_CONVERSATION: usize = 40_000;
/// The newest messages of a conversation that are read.
const MAX_MESSAGES: u64 = 30;

fn database(error: &sea_orm::DbErr) -> ActionError {
    ActionError::database(error)
}

/// The workflow's owner, once they may do `permission` in WeldMail.
async fn owner(ctx: &ActionCtx<'_>, permission: &str) -> Result<String, ActionError> {
    let actor = workflow_actor(ctx)?;
    let user_id = actor["ownerUserId"].as_str().unwrap_or_default().to_owned();
    let queries = TenantPermissionQueries::new(ctx.db.clone());
    let resolved = resolve_effective_permissions(&queries, &user_id)
        .await
        .map_err(|error| ActionError::plain(&error.to_string()))?;
    if resolved.role.is_empty() {
        return Err(ActionError::fatal(
            "The workflow's owner is no longer a member of this workspace, so it can't act for them",
        ));
    }
    if !check_app_permission(&resolved, permission, Some("weldmail")).allowed {
        return Err(ActionError::fatal(&format!(
            "The workflow's owner doesn't have permission for this in WeldMail ({permission})"
        )));
    }
    Ok(user_id)
}

/// The step's email, when the owner may open its mailbox. Missing and closed
/// look alike.
async fn load(
    inputs: &Map<String, Value>,
    ctx: &ActionCtx<'_>,
    owner: &str,
) -> Result<mail_messages::Model, ActionError> {
    let id = optional_text(inputs.get("emailId"))
        .ok_or_else(|| ActionError::fatal("Choose the email, for example {{trigger.recordId}}"))?;
    let not_found = || ActionError::fatal("Email not found, or its mailbox is not open to you");
    let message = mail_messages::Entity::find_by_id(id)
        .filter(mail_messages::Column::DeletedAt.is_null())
        .one(&orm(ctx.db))
        .await
        .map_err(|e| database(&e))?
        .ok_or_else(not_found)?;
    let principal = MailPrincipal::User(owner.to_owned());
    let open = can_open_account(ctx.db, &message.account_id, &principal)
        .await
        .map_err(|e| database(&e))?;
    if open { Ok(message) } else { Err(not_found()) }
}

/// The address in `{ "email", "name" }`, or in the first of a list of them.
fn address(value: Option<&Value>) -> Option<String> {
    let value = match value? {
        Value::Array(items) => items.first()?,
        other => other,
    };
    value["email"]
        .as_str()
        .map(str::trim)
        .filter(|email| !email.is_empty())
        .map(str::to_owned)
}

/// Where an answer goes: the Reply-To address, else the sender.
fn answer_address(message: &mail_messages::Model) -> Option<String> {
    address(message.reply_to.as_ref()).or_else(|| address(Some(&message.from)))
}

/// A message as plain text.
fn body_text(message: &mail_messages::Model) -> String {
    let plain = message
        .text_body
        .as_deref()
        .map(js_trim)
        .unwrap_or_default();
    if plain.is_empty() {
        message
            .html_body
            .as_deref()
            .map(html_to_text)
            .unwrap_or_default()
    } else {
        plain.to_owned()
    }
}

fn is_sent(message: &mail_messages::Model) -> bool {
    message.source.as_deref() == Some("sent")
}

/// A bounce or an automatic reply, by its sender and subject (the headers
/// that say so are not kept with the message).
fn is_automatic(from: &str, subject: &str) -> bool {
    static SUBJECT: LazyLock<Regex> = LazyLock::new(|| {
        Regex::new(
            r"(?i)^\s*(?:auto(?:matic)?[ -]?(?:reply|response)\s*(?::|$)|automatisch(?:e|es)? (?:antwort|antwoord)|r[ée]ponse automatique|respuesta autom[áa]tica|out of (?:the )?office|afwezig|abwesen|undeliver|undelivered|delivery (?:status|failure|has failed)|mail delivery|returned mail|failure notice)",
        )
        .expect("a valid pattern")
    });
    let local = from.split('@').next().unwrap_or_default().to_lowercase();
    matches!(local.as_str(), "mailer-daemon" | "postmaster") || SUBJECT.is_match(subject)
}

fn automatic(message: &mail_messages::Model) -> bool {
    is_automatic(
        &address(Some(&message.from)).unwrap_or_default(),
        message.subject.as_deref().unwrap_or_default(),
    )
}

/// The conversation's newest messages, oldest first, the email included.
async fn conversation(
    ctx: &ActionCtx<'_>,
    message: &mail_messages::Model,
) -> Result<Vec<mail_messages::Model>, ActionError> {
    use mail_messages::Column;
    let Some(thread) = message.thread_id.as_deref().filter(|t| !t.is_empty()) else {
        return Ok(vec![message.clone()]);
    };
    let mut rows = mail_messages::Entity::find()
        .filter(Column::AccountId.eq(&message.account_id))
        .filter(Column::ThreadId.eq(thread))
        .filter(Column::DeletedAt.is_null())
        .filter(
            Condition::any()
                .add(Column::IsDraft.is_null())
                .add(Column::IsDraft.eq(false)),
        )
        .order_by_desc(Column::CreatedAt)
        .limit(MAX_MESSAGES)
        .all(&orm(ctx.db))
        .await
        .map_err(|e| database(&e))?;
    rows.reverse();
    Ok(rows)
}

/// The conversation as text, the newest messages kept when it is too long.
fn conversation_text(messages: &[mail_messages::Model]) -> String {
    let mut parts: Vec<String> = Vec::new();
    let mut left = MAX_CONVERSATION;
    for message in messages.iter().rev() {
        let who = if is_sent(message) {
            "We wrote".to_owned()
        } else {
            format!("{} wrote", answer_address(message).unwrap_or_default())
        };
        let part = js_slice(
            &format!(
                "{who}:\nSubject: {}\n\n{}",
                message.subject.as_deref().unwrap_or_default(),
                js_slice(&body_text(message), MAX_TEXT)
            ),
            left,
        );
        left = left.saturating_sub(part.encode_utf16().count());
        parts.push(part);
        if left == 0 {
            break;
        }
    }
    parts.reverse();
    parts.join("\n\n---\n\n")
}

/// `read_email`: `emailId`.
pub(super) async fn read_email(inputs: &Map<String, Value>, ctx: &ActionCtx<'_>) -> ActionResult {
    let owner = owner(ctx, "messages:read").await?;
    let message = load(inputs, ctx, &owner).await?;
    let messages = conversation(ctx, &message).await?;
    let mailbox: Option<String> = mail_accounts::Entity::find_by_id(message.account_id.clone())
        .select_only()
        .column(mail_accounts::Column::Email)
        .into_tuple()
        .one(&orm(ctx.db))
        .await
        .map_err(|e| database(&e))?;
    Ok(json!({
        "id": message.id,
        "mailbox": mailbox,
        "subject": message.subject.clone().unwrap_or_default(),
        "fromEmail": address(Some(&message.from)).unwrap_or_default(),
        "fromName": message.from["name"].as_str().unwrap_or_default(),
        "replyTo": answer_address(&message).unwrap_or_default(),
        "text": js_slice(&body_text(&message), MAX_TEXT),
        "conversation": conversation_text(&messages),
        "messageCount": messages.len(),
        "sentCount": messages.iter().filter(|m| is_sent(m)).count(),
        "hasAttachments": message.has_attachments,
        "isAutomatic": automatic(&message),
    }))
}

/// `Re: …`, once.
fn reply_subject(subject: &str) -> String {
    static PREFIX: LazyLock<Regex> =
        LazyLock::new(|| Regex::new(r"(?i)^(?:\s*re\s*:)+\s*").expect("a valid pattern"));
    format!("Re: {}", PREFIX.replace(subject.trim(), ""))
}

fn send_failure(error: SendError) -> ActionError {
    match error {
        SendError::Internal(message) => ActionError::plain(&message),
        SendError::Mail {
            code,
            message,
            details,
        } => ActionError::fatal_with(&message, json!({ "code": code, "details": details })),
    }
}

/// `reply_email`: `emailId`, `body` (plain text) and `subject` (default
/// `Re: …`).
pub(super) async fn reply_email(inputs: &Map<String, Value>, ctx: &ActionCtx<'_>) -> ActionResult {
    let body = optional_text(inputs.get("body"))
        .ok_or_else(|| ActionError::fatal("Write the text of the reply"))?;
    let owner = owner(ctx, "messages:create").await?;
    let message = load(inputs, ctx, &owner).await?;
    if is_sent(&message) {
        return Err(ActionError::fatal(
            "This email was sent from the mailbox itself, so there is nobody to answer",
        ));
    }
    if automatic(&message) {
        return Err(ActionError::fatal(
            "This is an automatic message (a bounce or an out-of-office), which a workflow doesn't answer",
        ));
    }
    let to = answer_address(&message)
        .filter(|email| is_email_address(email))
        .ok_or_else(|| ActionError::fatal("This email has no address to answer"))?;
    let subject = optional_text(inputs.get("subject"))
        .unwrap_or_else(|| reply_subject(message.subject.as_deref().unwrap_or_default()));
    if subject.contains(['\r', '\n']) {
        return Err(ActionError::fatal("The subject must be one line"));
    }
    let mut references: Vec<String> = message
        .references
        .as_ref()
        .and_then(Value::as_array)
        .into_iter()
        .flatten()
        .filter_map(|r| r.as_str().map(str::to_owned))
        .collect();
    references.push(message.message_id.clone());
    references.retain(|r| !r.is_empty());
    // A step that runs again after a crash finds the reply it already sent.
    let iteration = ctx.loop_scope.map_or(0, |(_, index)| index);
    let key = Sha256::digest(format!(
        "{}:{}:{iteration}",
        ctx.info.execution_id, ctx.step_id
    ));
    let input = SendInput {
        to: vec![to.clone()],
        subject: Some(subject.clone()),
        body: Some(body),
        in_reply_to: Some(message.message_id.clone()),
        references: Some(references),
        idempotency_key: Some(hex::encode(key)),
        ..SendInput::default()
    };
    let bindings = &ctx.deps.outbound;
    let guard = bindings.guard(ctx.deps.master.clone(), None);
    let mx = MxLookup {
        cache: None,
        doh: ctx.deps.doh.clone(),
    };
    let deps = SendDeps {
        db: ctx.db,
        guard: &guard,
        transport: bindings.transport.as_deref(),
        connected: bindings.connected.as_deref(),
        files: None,
        mx: &mx,
        public_url: None,
        after_send: None,
    };
    let options = SendOptions {
        source: Some("workflow".to_owned()),
        ..SendOptions::default()
    };
    let sent = send_and_persist(
        &deps,
        &ctx.info.workspace_id,
        &owner,
        &message.account_id,
        &input,
        &options,
    )
    .await
    .map_err(send_failure)?;
    Ok(json!({
        "success": true,
        "messageId": sent.message_id,
        "to": to,
        "subject": sent.subject,
    }))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn subjects_get_one_re() {
        assert_eq!(reply_subject("New product: Acme"), "Re: New product: Acme");
        assert_eq!(reply_subject("RE: re: Acme"), "Re: Acme");
        assert_eq!(reply_subject("Regarding Acme"), "Re: Regarding Acme");
    }

    #[test]
    fn automatic_messages_are_recognised() {
        for (from, subject) in [
            ("MAILER-DAEMON@mx.test", "hello"),
            ("ann@acme.test", "Automatic reply: Your product"),
            ("ann@acme.test", "Automatisch antwoord: Re: Acme"),
            ("ann@acme.test", "Automatische Antwort: Re: Acme"),
            ("ann@acme.test", "Réponse automatique : Acme"),
            ("ann@acme.test", "Out of office"),
            ("post@acme.test", "Undeliverable: Re: Acme"),
        ] {
            assert!(is_automatic(from, subject), "{subject}");
        }
        for subject in [
            "Re: New product: Acme",
            "Automation software",
            "Autoreply Pro",
        ] {
            assert!(!is_automatic("ann@acme.test", subject), "{subject}");
        }
    }

    #[test]
    fn answers_go_to_the_reply_address() {
        assert_eq!(
            address(Some(&json!([{ "email": " a@b.test " }]))).as_deref(),
            Some("a@b.test")
        );
        assert_eq!(
            address(Some(&json!({ "email": "a@b.test" }))).as_deref(),
            Some("a@b.test")
        );
        assert_eq!(address(Some(&json!({ "email": "" }))), None);
        assert_eq!(address(Some(&Value::Null)), None);
    }
}
