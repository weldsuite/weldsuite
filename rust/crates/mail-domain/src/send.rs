//! Send and persist (`@weldsuite/mail-domain/send`): compose (`sendAndPersist`)
//! and reply (`replyAndPersist`), on the `postgres` mailbox store, the only
//! one the Kubernetes editions run (ADR MAIL-010).
//!
//! The steps, as TypeScript takes them: the account and the caller's access,
//! the idempotency short-circuit, the HTML sanitized once, recipient
//! validation (format, MX), the outbound guard, attachments from storage,
//! the transport (one envelope per recipient), the SENT copy (an `ingest`:
//! row and attachments), the account's `sent_today`, and the recipients
//! into contacts.

use std::sync::Arc;

use sea_orm::sea_query::{Expr, OnConflict};
use sea_orm::{
    ActiveValue::Set, ColumnTrait, Condition, DbErr, EntityTrait, JoinType, QueryFilter,
    QuerySelect,
};
use serde_json::{Value, json};
use time::PrimitiveDateTime;
use weldsuite_db::{PgPool, orm};
use weldsuite_kit::generate_id;
use weldsuite_ports::{
    FileStores, KeyAccess, MailTransport, get_stored, key_access, map_file_links,
};
use weldsuite_schema::tenant::enums::MailProvider;
use weldsuite_schema::tenant::{mail_accounts, mail_attachments, mail_messages};

use crate::access::{MailPrincipal, principal_has_access, principal_is_admin};
use crate::contacts::{ContactAddress, upsert_mail_contacts};
use crate::groups::{live_group_by_email, may_send_as, requested_from};
use crate::html::sanitize_email_html;
use crate::outbound::clock::{iso, now_ms, timestamp};
use crate::outbound::content_screen::ScreenAttachment;
use crate::outbound::limits::is_shared_weldmail_domain;
use crate::outbound::{
    CheckOutboundInput, ConnectedMailboxes, ConnectedSendError, MimeAttachment, OutboundGuard,
    OutboundKind, OutboundReservation, Refusal, SendEmailParams, SubjectInput, TransmitError,
    check_outbound, commit_outbound, release_outbound, send_email, trip_platform_breaker,
};
use crate::recipients::{MxLookup, validate_recipients};
use crate::text::{html_media_text, looks_like_html, plain_text_body, utf16_prefix};
use crate::uploads::is_mail_attachment_key;

/// 5 MiB total: body and attachments.
pub const MAX_EMAIL_SIZE_BYTES: usize = 5 * 1024 * 1024;

/// `MailSendError`: a send refused with a code the routes map to a status
/// (`lib/send-errors.ts`). `Internal` is any other failure (a 500).
#[derive(Debug, Clone, PartialEq)]
pub enum SendError {
    Mail {
        code: String,
        message: String,
        details: Option<Value>,
    },
    Internal(String),
}

impl SendError {
    pub fn mail(code: &str, message: impl Into<String>) -> Self {
        Self::Mail {
            code: code.to_owned(),
            message: message.into(),
            details: None,
        }
    }

    fn with(code: &str, message: impl Into<String>, details: Value) -> Self {
        Self::Mail {
            code: code.to_owned(),
            message: message.into(),
            details: Some(details),
        }
    }
}

impl From<DbErr> for SendError {
    fn from(error: DbErr) -> Self {
        Self::Internal(error.to_string())
    }
}

/// `SendAttachmentInput`: an uploaded file, by storage key.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct SendAttachmentInput {
    pub filename: String,
    pub content_type: Option<String>,
    pub size: i64,
    pub file_key: String,
}

/// `SendComposeInput`.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct SendInput {
    pub to: Vec<String>,
    pub cc: Option<Vec<String>>,
    pub bcc: Option<Vec<String>>,
    pub subject: Option<String>,
    pub body: Option<String>,
    pub html_body: Option<String>,
    pub reply_to: Option<String>,
    pub in_reply_to: Option<String>,
    pub references: Option<Vec<String>>,
    pub attachments: Vec<SendAttachmentInput>,
    pub idempotency_key: Option<String>,
    /// Send as this address instead of the mailbox's own: an email group the
    /// mailbox belongs to (see [`crate::groups`]). Absent, or the mailbox's own
    /// address, sends as the mailbox.
    pub from_address: Option<String>,
}

/// `SendResult`.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct SendResult {
    pub message_id: String,
    pub smtp_message_id: String,
    pub external_message_id: String,
    pub account_id: String,
    pub subject: String,
    pub pending_verification: bool,
}

/// What a send reaches: the deployment's (or the test's) bindings.
pub struct SendDeps<'a> {
    pub db: &'a PgPool,
    pub guard: &'a OutboundGuard,
    /// `SEND_EMAIL`.
    pub transport: Option<&'a dyn MailTransport>,
    /// Sends for a mailbox connected at another provider, in place of
    /// `transport`.
    pub connected: Option<&'a dyn ConnectedMailboxes>,
    /// `PRIVATE_STORAGE` / `STORAGE`.
    pub files: Option<&'a FileStores>,
    pub mx: &'a MxLookup,
    /// `R2_PUBLIC_URL`, for contact avatars.
    pub public_url: Option<&'a str>,
    /// Runs once the message is sent and stored: WeldCRM's auto-add, which
    /// the caller supplies (the CRM crate depends on this one). `None` for
    /// sends that are no conversation (unsubscribe mail, release notes).
    pub after_send: Option<&'a dyn AfterSend>,
}

/// What a send tells [`SendDeps::after_send`]: the member who sent it and the
/// addresses it reached (To, Cc and Bcc; on a partial send, those it reached).
pub trait AfterSend: Send + Sync {
    fn sent<'a>(
        &'a self,
        db: &'a PgPool,
        user_id: &'a str,
        recipients: Vec<String>,
    ) -> weldsuite_ports::BoxFuture<'a, ()>;
}

/// `SendOptions.outbound` (and the source/kind a reply or forward sets).
#[derive(Debug, Clone)]
#[allow(
    clippy::struct_excessive_bools,
    reason = "independent send policies, each opt in or out"
)]
pub struct SendOptions {
    pub source: Option<String>,
    pub kind: Option<OutboundKind>,
    /// The master `workspaces.id`, when the caller has it.
    pub workspace_id: Option<String>,
    /// `extraAttachments`: files the server supplies itself (a forward's
    /// originals, a generated `.eml`), sent after the uploaded ones and
    /// stored under the sent copy.
    pub extra_attachments: Vec<ExtraAttachment>,
    /// The caller is the workspace, not a person (`MailPrincipal`'s
    /// `workspace`: a public-API key or app token): it may send from shared
    /// mailboxes only.
    pub as_workspace: bool,
    /// `enforceDailyLimit`: refuse once the account has sent
    /// `dailySendLimit` messages since UTC midnight (`DAILY_LIMIT_REACHED`),
    /// counted from the sent copies. The public API sets it.
    pub enforce_daily_limit: bool,
    /// `requireVerifiedDomain`: refuse an address that is not on a verified
    /// WeldMail domain of the workspace (`SENDER_DOMAIN_NOT_VERIFIED`), so
    /// mail from `@gmail.com`, or from a custom domain whose DNS is not
    /// published yet, never goes out failing SPF, DKIM and DMARC. On by
    /// default, so a new send path is gated until someone opts out; the free
    /// WeldMail addresses (`<name>.weldmail.eu`) have no domain row and are
    /// always allowed.
    pub require_verified_domain: bool,
    /// Whether a free WeldMail address (`<name>.weldmail.eu`) may send. True
    /// for the platform and the other in-app paths; the public API sets it
    /// false (ADR MAIL-005: API callers on a shared address cannot send).
    pub allow_shared_domain: bool,
}

impl Default for SendOptions {
    fn default() -> Self {
        Self {
            source: None,
            kind: None,
            workspace_id: None,
            extra_attachments: Vec::new(),
            as_workspace: false,
            enforce_daily_limit: false,
            require_verified_domain: true,
            allow_shared_domain: true,
        }
    }
}

impl SendOptions {
    /// The same caller and policies with another source, kind and files: a
    /// reply's or a forward's send.
    pub(crate) fn derived(
        &self,
        source: &str,
        kind: Option<OutboundKind>,
        extra_attachments: Vec<ExtraAttachment>,
    ) -> Self {
        Self {
            source: Some(self.source.clone().unwrap_or_else(|| source.to_owned())),
            kind,
            workspace_id: self.workspace_id.clone(),
            extra_attachments,
            as_workspace: self.as_workspace,
            enforce_daily_limit: self.enforce_daily_limit,
            require_verified_domain: self.require_verified_domain,
            allow_shared_domain: self.allow_shared_domain,
        }
    }
}

/// `InlineAttachment`: a file with its bytes.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ExtraAttachment {
    pub filename: String,
    pub content_type: Option<String>,
    pub content: Vec<u8>,
}

struct Account {
    id: String,
    email: String,
    display_name: Option<String>,
    daily_send_limit: Option<i64>,
    /// Its mail goes out from the provider it was connected at.
    connected: bool,
}

/// Whether a mailbox's row is one connected at another provider
/// (`weldsuite-mail-outlook`): signed in, not just named after it.
pub fn is_connected(provider: MailProvider, has_refresh_token: bool) -> bool {
    provider == MailProvider::Outlook && has_refresh_token
}

/// `loadSendableAccount(db, caller, accountId)`: missing and not allowed
/// look alike. The workspace (`as_workspace`) may send from shared
/// mailboxes only.
async fn load_sendable_account(
    db: &PgPool,
    user_id: &str,
    account_id: &str,
    as_workspace: bool,
) -> Result<Account, SendError> {
    use mail_accounts::Column;
    type Row = (
        String,
        String,
        Option<String>,
        Option<i32>,
        Option<bool>,
        Option<Value>,
        MailProvider,
        Option<String>,
    );
    let row: Option<Row> = mail_accounts::Entity::find()
        .select_only()
        .columns([
            Column::Id,
            Column::Email,
            Column::DisplayName,
            Column::DailySendLimit,
            Column::IsShared,
            Column::AssignedUserIds,
            Column::Provider,
            Column::RefreshToken,
        ])
        .filter(Column::Id.eq(account_id))
        .filter(Column::DeletedAt.is_null())
        .into_tuple()
        .one(&orm(db))
        .await?;
    let not_found = || SendError::mail("ACCOUNT_NOT_FOUND", "Mail account not found");
    let Some((id, email, display_name, limit, shared, assigned, provider, refresh_token)) = row
    else {
        return Err(not_found());
    };
    let access = crate::access::AccountAccess {
        is_shared: shared.unwrap_or(false),
        assigned_user_ids: assigned
            .and_then(|v| v.as_array().cloned())
            .unwrap_or_default()
            .into_iter()
            .filter_map(|v| v.as_str().map(str::to_owned))
            .collect(),
    };
    let principal = if as_workspace {
        MailPrincipal::Workspace
    } else {
        MailPrincipal::User(user_id.to_owned())
    };
    let admin = principal_is_admin(db, &principal).await?;
    if !principal_has_access(&access, &principal, admin) {
        return Err(not_found());
    }
    Ok(Account {
        id,
        email,
        display_name,
        daily_send_limit: limit.map(i64::from),
        connected: is_connected(provider, refresh_token.is_some()),
    })
}

/// The sender a send goes out as when it is an email group, not the mailbox.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct SendAs {
    pub email: String,
    pub name: String,
}

/// `from_address` when it names an email group the mailbox `account_id` (whose
/// own address is `mailbox_email`) may send as: the group's address and name.
/// `None` when the send is the mailbox's own.
///
/// # Errors
///
/// [`SendError::Mail`] `SEND_AS_NOT_ALLOWED` when the address is no group, or
/// one this mailbox may not send as.
pub async fn resolve_send_as(
    db: &PgPool,
    account_id: &str,
    mailbox_email: &str,
    from_address: Option<&str>,
) -> Result<Option<SendAs>, SendError> {
    let Some(wanted) = requested_from(mailbox_email, from_address) else {
        return Ok(None);
    };
    let refused = || {
        SendError::mail(
            "SEND_AS_NOT_ALLOWED",
            format!("This mailbox can't send as {wanted}."),
        )
    };
    let Some(group) = live_group_by_email(db, &wanted).await? else {
        return Err(refused());
    };
    if !may_send_as(&group, account_id) {
        return Err(refused());
    }
    Ok(Some(SendAs {
        email: group.email,
        name: group.name,
    }))
}

/// The account a send goes out as: the mailbox, or when `from_address` names
/// an email group it may send as, the account carrying the group's address
/// and name, which the sender-domain check, the outbound guard, the `From`
/// header and the SENT copy all read. The SENT copy stays in the sending
/// mailbox (`account.id` is unchanged).
async fn apply_send_as(
    db: &PgPool,
    account: Account,
    from_address: Option<&str>,
) -> Result<Account, SendError> {
    Ok(
        match resolve_send_as(db, &account.id, &account.email, from_address).await? {
            Some(group) => Account {
                email: group.email,
                display_name: Some(group.name),
                // The group's address is WeldSuite's to send from.
                connected: false,
                ..account
            },
            None => account,
        },
    )
}

/// `utcDayStart()`: the start of the current UTC day, the window the daily
/// send limit counts over.
fn utc_day_start(now_ms: i64) -> i64 {
    now_ms - now_ms.rem_euclid(86_400_000)
}

/// `countSentToday` through the store (`countSentSince`): what the account
/// sent since `since_ms`, deleted copies included. Scheduled copies count
/// once they went out (`sendStatus` `sent`).
async fn count_sent_since(db: &PgPool, account_id: &str, since_ms: i64) -> Result<u64, SendError> {
    use sea_orm::{ColumnTrait, Condition, EntityTrait, PaginatorTrait, QueryFilter, QuerySelect};
    use weldsuite_schema::tenant::mail_messages::{Column, Entity};
    let since = time::OffsetDateTime::from_unix_timestamp_nanos(i128::from(since_ms) * 1_000_000)
        .map_err(|error| SendError::Internal(error.to_string()))?;
    Entity::find()
        .select_only()
        .column(Column::Id)
        .filter(Column::AccountId.eq(account_id))
        .filter(Column::Source.eq("sent"))
        .filter(
            Condition::any()
                .add(Column::SendStatus.is_null())
                .add(Column::SendStatus.eq("sent")),
        )
        .filter(Column::SentDate.gte(weldsuite_db::utc_timestamp(since)))
        .count(&weldsuite_db::orm(db))
        .await
        .map_err(|error| SendError::Internal(error.to_string()))
}

/// Refuse a sender whose domain can't send yet (`SENDER_DOMAIN_NOT_VERIFIED`):
/// its DKIM record must be published and checked (the MX may still be elsewhere),
/// since DKIM, SPF and DMARC only line up once the domain's records are published,
/// and mail sent before that lands in spam or is rejected. Free WeldMail
/// addresses (`<name>.weldmail.eu`) are signed with WeldSuite's own domain and
/// have no `mail_domains` row, so they pass.
///
/// # Errors
///
/// [`SendError::Mail`] `SENDER_DOMAIN_NOT_VERIFIED`, or [`SendError::Internal`]
/// when the domains can't be read.
pub async fn ensure_sender_domain_verified(db: &PgPool, email: &str) -> Result<(), SendError> {
    ensure_sender_domain_ready(db, email, true).await
}

/// [`ensure_sender_domain_verified`] with the free-address exemption chosen by
/// the caller (`allow_shared_domain`: false refuses a shared WeldMail address).
///
/// # Errors
///
/// As [`ensure_sender_domain_verified`].
pub async fn ensure_sender_domain_ready(
    db: &PgPool,
    email: &str,
    allow_shared_domain: bool,
) -> Result<(), SendError> {
    let domain = crate::accounts::email_domain(email);
    if allow_shared_domain && is_shared_weldmail_domain(&domain) {
        return Ok(());
    }
    let verified = crate::accounts::is_sender_domain_verified(db, email)
        .await
        .map_err(|error| SendError::Internal(error.to_string()))?;
    if verified {
        return Ok(());
    }
    Err(SendError::mail(
        "SENDER_DOMAIN_NOT_VERIFIED",
        format!(
            "{email} can't send mail yet: its domain ({domain}) has no verified DKIM record. Publish it and verify it in Settings › Apps › WeldMail › Domains, then try again."
        ),
    ))
}

/// `assertSendPolicy(db, store, account, opts)`: the opt-in policies, after
/// the idempotency short-circuit so a replay of a send that went out never
/// fails on the limit.
async fn assert_send_policy(
    db: &PgPool,
    account: &Account,
    opts: &SendOptions,
) -> Result<(), SendError> {
    // A connected mailbox's provider signs for the domain itself.
    if opts.require_verified_domain && !account.connected {
        ensure_sender_domain_ready(db, &account.email, opts.allow_shared_domain).await?;
    }
    if opts.enforce_daily_limit {
        let limit = account.daily_send_limit.unwrap_or(500);
        let start = utc_day_start(now_ms());
        let sent = count_sent_since(db, &account.id, start).await?;
        if i64::try_from(sent).unwrap_or(i64::MAX) >= limit {
            return Err(SendError::with(
                "DAILY_LIMIT_REACHED",
                format!("This account reached its daily send limit of {limit}."),
                json!({ "limit": limit, "sent": sent, "resetsAt": iso(start + 86_400_000) }),
            ));
        }
    }
    Ok(())
}

/// `findSentByIdempotencyKey(db, accountId, key)`: the send a key already
/// made, rebuilt as its result, so a replay answers without sending again.
pub async fn find_sent_by_idempotency_key(
    db: &PgPool,
    account_id: &str,
    key: &str,
) -> Result<Option<SendResult>, SendError> {
    find_existing_sent(db, account_id, key).await
}

/// `findSentByIdempotencyKey`, through the store.
async fn find_existing_sent(
    db: &PgPool,
    account_id: &str,
    key: &str,
) -> Result<Option<SendResult>, SendError> {
    use mail_messages::Column;
    let row: Option<(String, String, Option<String>, Option<String>)> =
        mail_messages::Entity::find()
            .select_only()
            .columns([
                Column::Id,
                Column::MessageId,
                Column::ExternalMessageId,
                Column::Subject,
            ])
            .filter(Column::AccountId.eq(account_id))
            .filter(Column::IdempotencyKey.eq(key))
            .into_tuple()
            .one(&orm(db))
            .await?;
    Ok(row.map(|(id, smtp, external, subject)| SendResult {
        message_id: id,
        smtp_message_id: smtp,
        external_message_id: external.unwrap_or_default(),
        account_id: account_id.to_owned(),
        subject: subject.unwrap_or_else(|| "(No subject)".to_owned()),
        pending_verification: false,
    }))
}

/// `prepareBody(data)`: the sanitized HTML and the text/plain part.
pub fn prepare_body(data: &SendInput) -> (Option<String>, Option<String>) {
    let raw_html = data.html_body.clone().or_else(|| {
        data.body
            .as_deref()
            .filter(|b| looks_like_html(b))
            .map(str::to_owned)
    });
    let html = Some(sanitize_email_html(raw_html.as_deref())).filter(|h| !h.is_empty());
    // A body with no text (a banner, a linked logo) still gets a text part,
    // made of its images' alt texts and its links; with nothing at all to say
    // the message keeps its single HTML part.
    let text = plain_text_body(data.body.as_deref(), data.html_body.as_deref()).or_else(|| {
        html.as_deref()
            .map(html_media_text)
            .filter(|text| !text.is_empty())
    });
    (html, text)
}

/// `outboundKindOf(db, accountId, data)`.
async fn outbound_kind_of(
    db: &PgPool,
    account_id: &str,
    data: &SendInput,
) -> Result<OutboundKind, SendError> {
    let Some(in_reply_to) = data.in_reply_to.as_deref().filter(|v| !v.is_empty()) else {
        return Ok(OutboundKind::NewThread);
    };
    let parent: Option<Option<String>> = mail_messages::Entity::find()
        .select_only()
        .column(mail_messages::Column::Source)
        .filter(mail_messages::Column::AccountId.eq(account_id))
        .filter(mail_messages::Column::MessageId.eq(in_reply_to))
        .into_tuple()
        .one(&orm(db))
        .await?;
    Ok(match parent {
        Some(source) if source.as_deref() != Some("sent") => OutboundKind::Reply,
        _ => OutboundKind::NewThread,
    })
}

/// `reserveOutbound(...)`: the guard's refusals as send errors with its code.
async fn reserve_outbound(
    deps: &SendDeps<'_>,
    org: &str,
    account: &Account,
    data: &SendInput,
    body: &(Option<String>, Option<String>),
    opts: &SendOptions,
) -> Result<OutboundReservation, SendError> {
    let kind = match opts.kind {
        Some(kind) => kind,
        None => outbound_kind_of(deps.db, &account.id, data).await?,
    };
    let mut input = CheckOutboundInput::new(
        SubjectInput::Workspace {
            clerk_org_id: org.to_owned(),
            workspace_id: opts.workspace_id.clone(),
        },
        opts.source.as_deref().unwrap_or("compose"),
        kind,
        &account.email,
        data.to.clone(),
    );
    input.cc = data.cc.clone().unwrap_or_default();
    input.bcc = data.bcc.clone().unwrap_or_default();
    input.subject_line = data.subject.clone();
    input.text = body.1.clone();
    input.html = body.0.clone();
    input.attachments = data
        .attachments
        .iter()
        .map(|a| ScreenAttachment {
            filename: a.filename.clone(),
            content_type: a.content_type.clone(),
        })
        .collect();
    input.sender_daily_cap = account.daily_send_limit;
    input.proven_sender = account.connected;
    check_outbound(deps.guard, Some(deps.db), &input)
        .await
        .map_err(|denied| SendError::Mail {
            code: denied.code().as_str().to_owned(),
            message: denied.message(),
            details: Some(denied.details.to_json()),
        })
}

struct Resolved {
    filename: String,
    content_type: Option<String>,
    content: Vec<u8>,
    file_key: String,
}

/// `storeExtraAttachments`: the server-supplied files in the public bucket
/// (`STORAGE`) under the sent copy's id, in order; a file that cannot be
/// stored is left out of the copy.
async fn store_extra_attachments(
    files: Option<&FileStores>,
    org: &str,
    message_id: &str,
    extras: &[ExtraAttachment],
) -> Vec<Resolved> {
    let Some(storage) = files.and_then(|f| f.public.as_ref()) else {
        return Vec::new();
    };
    let mut stored = Vec::new();
    for (index, att) in extras.iter().enumerate() {
        // `filename.replace(/[^\w.\- ]+/g, '_').slice(0, 200) || 'attachment'`.
        let mut safe = String::new();
        let mut in_run = false;
        for ch in att.filename.chars() {
            if ch.is_ascii_alphanumeric() || matches!(ch, '_' | '.' | '-' | ' ') {
                safe.push(ch);
                in_run = false;
            } else if !in_run {
                safe.push('_');
                in_run = true;
            }
        }
        safe.truncate(200);
        if safe.is_empty() {
            "attachment".clone_into(&mut safe);
        }
        let key = format!(
            "workspaces/{org}/mail/attachments/{message_id}/{}_{safe}",
            index + 1
        );
        let options = weldsuite_ports::PutOptions {
            content_type: Some(
                att.content_type
                    .clone()
                    .filter(|t| !t.is_empty())
                    .unwrap_or_else(|| "application/octet-stream".to_owned()),
            ),
            ..weldsuite_ports::PutOptions::default()
        };
        match storage.put_boxed(&key, att.content.clone(), &options).await {
            Ok(_) => stored.push(Resolved {
                filename: att.filename.clone(),
                content_type: att.content_type.clone(),
                content: att.content.clone(),
                file_key: key,
            }),
            Err(error) => tracing::error!(
                %error,
                "[mail-send] Failed to store attachment {} for message {message_id}",
                att.filename
            ),
        }
    }
    stored
}

fn too_large() -> SendError {
    SendError::mail(
        "EMAIL_TOO_LARGE",
        format!(
            "Email exceeds the {} MB limit (body + attachments).",
            MAX_EMAIL_SIZE_BYTES / (1024 * 1024)
        ),
    )
}

/// `resolveAttachments(env, orgId, data)`.
async fn resolve_attachments(
    files: Option<&FileStores>,
    org: &str,
    data: &SendInput,
    extra_bytes: usize,
) -> Result<Vec<Resolved>, SendError> {
    let mut total = extra_bytes
        + data.body.as_ref().map_or(0, String::len)
        + data.html_body.as_ref().map_or(0, String::len);
    if extra_bytes > 0 && total > MAX_EMAIL_SIZE_BYTES {
        return Err(too_large());
    }
    if data.attachments.is_empty() {
        return Ok(Vec::new());
    }
    let Some(files) = files else {
        return Err(SendError::mail(
            "STORAGE_BINDING_MISSING",
            "Storage binding not configured",
        ));
    };
    let mut resolved = Vec::new();
    for att in &data.attachments {
        if !is_mail_attachment_key(&att.file_key, &[org]) {
            return Err(SendError::mail(
                "ATTACHMENT_NOT_IN_WORKSPACE",
                format!("Attachment {} is not in this workspace", att.filename),
            ));
        }
        let object = get_stored(
            files.private.as_ref(),
            files.public.as_deref(),
            &att.file_key,
        )
        .await
        .map_err(|error| SendError::Internal(error.to_string()))?;
        let Some(object) = object else {
            return Err(SendError::mail(
                "ATTACHMENT_NOT_IN_STORAGE",
                format!("Attachment {} not found in storage", att.filename),
            ));
        };
        total += object.bytes.len();
        if total > MAX_EMAIL_SIZE_BYTES {
            return Err(too_large());
        }
        resolved.push(Resolved {
            filename: att.filename.clone(),
            content_type: att
                .content_type
                .clone()
                .filter(|c| !c.is_empty())
                .or_else(|| object.info.content_type.clone()),
            content: object.bytes,
            file_key: att.file_key.clone(),
        });
    }
    Ok(resolved)
}

/// The body without signatures on its file links. A native app composes from
/// what its answers carried, signed links included; those never leave.
fn without_signed_links(data: &SendInput, public_url: Option<&str>) -> SendInput {
    let plain = |body: &Option<String>| {
        body.as_deref().map(|text| {
            map_file_links(text, public_url, |link| Some(link.url.to_owned()))
                .unwrap_or_else(|| text.to_owned())
        })
    };
    SendInput {
        body: plain(&data.body),
        html_body: plain(&data.html_body),
        ..data.clone()
    }
}

/// The mailbox's own images a quoted message shows, as inline parts, and the
/// HTML that names them by `cid:`. Their links open for signed-in members
/// only, so a recipient would see a broken image.
///
/// Only an image of a message in this mailbox, and for a reply in the thread
/// it answers: a link someone else planted in a mail must not make a reply
/// carry another conversation's file. Those keep their link.
async fn embed_own_images(
    deps: &SendDeps<'_>,
    account_id: &str,
    thread_id: Option<&str>,
    html: &str,
    budget: usize,
) -> Result<Option<(String, Vec<MimeAttachment>)>, SendError> {
    let Some(files) = deps.files else {
        return Ok(None);
    };
    let mut keys: Vec<String> = Vec::new();
    map_file_links(html, deps.public_url, |link| {
        if key_access(&link.key) == KeyAccess::Members
            && link.key.contains("/mail/attachments/")
            && !keys.contains(&link.key)
        {
            keys.push(link.key.clone());
        }
        None
    });
    if keys.is_empty() {
        return Ok(None);
    }
    let mut query = mail_attachments::Entity::find()
        .join(
            JoinType::InnerJoin,
            mail_attachments::Entity::belongs_to(mail_messages::Entity)
                .from(mail_attachments::Column::MessageId)
                .to(mail_messages::Column::Id)
                .into(),
        )
        .filter(mail_attachments::Column::StoragePath.is_in(keys))
        .filter(mail_attachments::Column::DeletedAt.is_null())
        .filter(mail_messages::Column::AccountId.eq(account_id));
    if let Some(thread_id) = thread_id {
        query = query.filter(mail_messages::Column::ThreadId.eq(thread_id));
    }
    let rows = query.all(&orm(deps.db)).await?;
    let mut parts: Vec<(String, MimeAttachment)> = Vec::new();
    let mut left = budget;
    for row in rows {
        let (Some(key), Some(content_type)) = (row.storage_path, row.content_type) else {
            continue;
        };
        if !content_type.to_ascii_lowercase().starts_with("image/")
            || parts.iter().any(|(known, _)| *known == key)
        {
            continue;
        }
        let object = get_stored(files.private.as_ref(), files.public.as_deref(), &key)
            .await
            .map_err(|error| SendError::Internal(error.to_string()))?;
        let Some(object) = object.filter(|object| object.bytes.len() <= left) else {
            continue;
        };
        left -= object.bytes.len();
        let part = MimeAttachment {
            filename: row.file_name,
            content_type: Some(content_type),
            content: object.bytes,
            cid: Some(format!("{}@inline", row.id)),
        };
        parts.push((key, part));
    }
    let html = map_file_links(html, deps.public_url, |link| {
        parts
            .iter()
            .find(|(key, _)| *key == link.key)
            .and_then(|(_, part)| part.cid.as_ref())
            .map(|cid| format!("cid:{cid}"))
    });
    Ok(html.map(|html| (html, parts.into_iter().map(|(_, part)| part).collect())))
}

/// `transmitFailure(env, err)`: the relay's named refusals as send errors.
async fn transmit_failure(guard: &OutboundGuard, error: TransmitError) -> SendError {
    match error {
        TransmitError::Refused {
            refusal, recipient, ..
        } => match refusal {
            Refusal::RateLimited => SendError::with(
                "PROVIDER_RATE_LIMITED",
                "Outbound mail is being rate-limited. Try again in a minute.",
                json!({ "retryAfter": iso(now_ms() + 60_000) }),
            ),
            Refusal::DailyLimit => {
                trip_platform_breaker(
                    guard,
                    "Cloudflare refused a send with E_DAILY_LIMIT_EXCEEDED.",
                )
                .await;
                SendError::mail(
                    "PROVIDER_DAILY_LIMIT",
                    "Outbound mail is unavailable for the rest of the day. Try again later.",
                )
            }
            Refusal::SenderNotAllowed => SendError::mail(
                "SENDER_DOMAIN_NOT_VERIFIED",
                "This account's domain is not set up for sending.",
            ),
            Refusal::RecipientSuppressed => SendError::with(
                "RECIPIENT_SUPPRESSED",
                "A recipient cannot be emailed: earlier mail to it bounced or was reported as spam.",
                json!({ "code": "RECIPIENT_SUPPRESSED", "recipients": [recipient] }),
            ),
        },
        other => SendError::Internal(other.to_string()),
    }
}

/// What a send leaves through.
#[derive(Clone, Copy)]
enum Route<'a> {
    Transport(&'a dyn MailTransport),
    Connected(&'a dyn ConnectedMailboxes),
}

/// A connected mailbox's provider that didn't send, as a send error.
fn connected_failure(error: ConnectedSendError) -> SendError {
    match error {
        ConnectedSendError::SignedOut => SendError::mail(
            "MAILBOX_SIGNED_OUT",
            "The sign-in to this mailbox ended. Connect it again in Settings › Apps › WeldMail › Accounts, then try again.",
        ),
        ConnectedSendError::SwitchedOff => SendError::mail(
            "MAILBOX_PROVIDER_OFF",
            "This mailbox's provider is switched off for the workspace. An administrator can switch it on in Settings › Services outside the EU.",
        ),
        ConnectedSendError::RateLimited => SendError::with(
            "PROVIDER_RATE_LIMITED",
            "Outbound mail is being rate-limited. Try again in a minute.",
            json!({ "retryAfter": iso(now_ms() + 60_000) }),
        ),
        ConnectedSendError::Failed(message) => {
            tracing::error!(error = %message, "[mail-send] the mailbox's provider did not send");
            SendError::mail(
                "MAILBOX_PROVIDER_FAILED",
                "The mailbox's provider did not send this message. Try again in a minute.",
            )
        }
    }
}

/// A send that reached some recipients before it failed.
struct Partial {
    sent: Vec<String>,
    failed: Vec<String>,
}

/// `toSmtpMessageId(externalMessageId)`.
fn to_smtp_message_id(external: &str) -> String {
    let raw = external.strip_prefix('<').unwrap_or(external);
    let raw = raw.strip_suffix('>').unwrap_or(raw);
    if raw.starts_with('<') {
        raw.to_owned()
    } else {
        format!("<{raw}>")
    }
}

/// `SentCopyMessageIds`: the ids a SENT copy is recorded under.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct SentCopyMessageIds {
    /// The row's `message_id`: what the first outside recipient received.
    pub rfc_message_id: String,
    /// The row's `external_message_id`: the self-copy's id when there is one,
    /// else the transport's.
    pub external_message_id: String,
    /// The id of the copy delivered back to this mailbox, when the account
    /// addressed itself.
    pub self_message_id: Option<String>,
}

/// `sentCopyMessageIds(accountEmail, recipients, result)`. Cloudflare gives
/// every envelope its own Message-ID, so the row's `message_id` is the one
/// the first outside recipient received (to → cc → bcc), which their reply
/// quotes in In-Reply-To, and `external_message_id` is the one delivered back
/// to this mailbox when the account wrote to itself, so the inbound path
/// recognises that copy. Without per-envelope ids both are the transport's
/// `message_id`, as before.
pub fn sent_copy_message_ids(
    account_email: &str,
    to: &[String],
    cc: &[String],
    bcc: &[String],
    sent: &crate::outbound::SendEmailResponse,
) -> SentCopyMessageIds {
    let me = account_email.trim().to_lowercase();
    let delivered = |recipient: &str| {
        sent.delivered_message_ids
            .iter()
            .find(|(r, _)| r == recipient)
            .map(|(_, id)| id.clone())
    };
    let self_message_id = delivered(&me);
    let outside = to
        .iter()
        .chain(cc)
        .chain(bcc)
        .map(|r| r.trim().to_lowercase())
        .filter(|r| *r != me)
        .find_map(|r| delivered(&r));
    let primary = outside
        .or_else(|| self_message_id.clone())
        .unwrap_or_else(|| sent.message_id.clone());
    SentCopyMessageIds {
        rfc_message_id: to_smtp_message_id(&primary),
        external_message_id: self_message_id.clone().unwrap_or(primary),
        self_message_id,
    }
}

/// `absorbEarlySelfCopy`: the copy delivered back to this mailbox can be
/// stored by the inbound path before the SENT row exists; once it does, that
/// early copy is a duplicate of it and is soft-deleted. Best effort.
async fn absorb_early_self_copy(
    db: &PgPool,
    account_id: &str,
    sent_id: &str,
    self_message_id: &str,
    now: PrimitiveDateTime,
) {
    use mail_messages::Column;
    let result = mail_messages::Entity::update_many()
        .col_expr(Column::DeletedAt, Expr::value(now))
        .col_expr(Column::UpdatedAt, Expr::value(now))
        .filter(Column::AccountId.eq(account_id))
        .filter(Column::MessageId.eq(self_message_id))
        .filter(Column::Id.ne(sent_id))
        .filter(
            Condition::any()
                .add(Column::Source.is_null())
                .add(Column::Source.ne("sent")),
        )
        .filter(Column::DeletedAt.is_null())
        .exec(&orm(db))
        .await;
    if let Err(error) = result {
        tracing::warn!(%error, sent_id, "[mail-send] Could not remove the early self-copy");
    }
}

/// `resolveThreadId(db, store, accountId, data, fallback)`.
async fn resolve_thread_id(
    db: &PgPool,
    account_id: &str,
    data: &SendInput,
    fallback: &str,
) -> Result<String, SendError> {
    use mail_messages::Column;
    let mut lookup: Vec<String> = Vec::new();
    if let Some(id) = data.in_reply_to.as_deref().filter(|v| !v.is_empty()) {
        lookup.push(id.to_owned());
    }
    lookup.extend(data.references.clone().unwrap_or_default());
    if lookup.is_empty() {
        return Ok(fallback.to_owned());
    }
    let provider: Vec<String> = lookup
        .iter()
        .map(|id| {
            let id = id.strip_prefix('<').unwrap_or(id);
            id.split('@').next().unwrap_or_default().to_owned()
        })
        .filter(|id| !id.is_empty())
        .collect();
    // `message_id = any(lookup) or (provider ids given and (external or
    // provider message id = any(provider)))`.
    let mut matches = Condition::any().add(Column::MessageId.is_in(&lookup));
    if !provider.is_empty() {
        matches = matches.add(
            Condition::any()
                .add(Column::ExternalMessageId.is_in(&provider))
                .add(Column::ProviderMessageId.is_in(&provider)),
        );
    }
    let thread: Option<Option<String>> = mail_messages::Entity::find()
        .select_only()
        .column(Column::ThreadId)
        .filter(Column::AccountId.eq(account_id))
        .filter(matches)
        .into_tuple()
        .one(&orm(db))
        .await?;
    Ok(thread
        .flatten()
        .filter(|t| !t.is_empty())
        .unwrap_or_else(|| fallback.to_owned()))
}

/// `sendAndPersist(env, db, orgId, caller, accountId, data, opts)`.
#[allow(clippy::too_many_lines)] // the steps of one send, in TypeScript's order
pub async fn send_and_persist(
    deps: &SendDeps<'_>,
    org: &str,
    user_id: &str,
    account_id: &str,
    data: &SendInput,
    opts: &SendOptions,
) -> Result<SendResult, SendError> {
    let no_transport = || {
        SendError::mail(
            "SEND_BINDING_MISSING",
            "Outbound mail is not configured for this environment (SEND_EMAIL binding missing).",
        )
    };
    if deps.transport.is_none() && deps.connected.is_none() {
        return Err(no_transport());
    }
    let data = &without_signed_links(data, deps.public_url);
    let account = load_sendable_account(deps.db, user_id, account_id, opts.as_workspace).await?;
    let account = apply_send_as(deps.db, account, data.from_address.as_deref()).await?;
    let route = if account.connected {
        deps.connected.map(Route::Connected)
    } else {
        deps.transport.map(Route::Transport)
    }
    .ok_or_else(no_transport)?;
    if let Some(key) = data.idempotency_key.as_deref()
        && let Some(existing) = find_existing_sent(deps.db, account_id, key).await?
    {
        return Ok(existing);
    }
    assert_send_policy(deps.db, &account, opts).await?;
    let body = prepare_body(data);
    let cc = data.cc.clone().unwrap_or_default();
    let bcc = data.bcc.clone().unwrap_or_default();
    if let Err(invalid) = validate_recipients(deps.mx, &data.to, &cc, &bcc).await {
        return Err(SendError::with(
            "INVALID_RECIPIENTS",
            "One or more recipient addresses are invalid",
            json!({ "invalidFormat": invalid.invalid_format, "unreachableDomains": invalid.unreachable_domains }),
        ));
    }
    let reservation = reserve_outbound(deps, org, &account, data, &body, opts).await?;
    let extra_bytes: usize = opts.extra_attachments.iter().map(|a| a.content.len()).sum();
    let resolved = match resolve_attachments(deps.files, org, data, extra_bytes).await {
        Ok(resolved) => resolved,
        Err(error) => {
            release_outbound(deps.guard, &reservation).await;
            return Err(error);
        }
    };

    let used = extra_bytes
        + data.html_body.as_ref().map_or(0, String::len)
        + data.body.as_ref().map_or(0, String::len)
        + resolved.iter().map(|a| a.content.len()).sum::<usize>();
    let embedded = async {
        let Some(html) = body.0.as_deref() else {
            return Ok(None);
        };
        let answers = data.in_reply_to.as_deref().is_some_and(|v| !v.is_empty());
        let thread = if answers {
            Some(resolve_thread_id(deps.db, account_id, data, "").await?)
        } else {
            None
        };
        let budget = MAX_EMAIL_SIZE_BYTES.saturating_sub(used);
        embed_own_images(deps, account_id, thread.as_deref(), html, budget).await
    }
    .await;
    // What is sent; the SENT copy keeps the links, which its readers can open.
    let (sent_html, inline_images) = match embedded {
        Ok(Some((html, images))) => (Some(html), images),
        Ok(None) => (body.0.clone(), Vec::new()),
        Err(error) => {
            release_outbound(deps.guard, &reservation).await;
            return Err(error);
        }
    };

    let from = match account.display_name.as_deref().filter(|n| !n.is_empty()) {
        Some(name) => format!("{name} <{}>", account.email),
        None => account.email.clone(),
    };
    let mut headers = Vec::new();
    if let Some(id) = data.in_reply_to.as_deref().filter(|v| !v.is_empty()) {
        headers.push(("In-Reply-To".to_owned(), id.to_owned()));
    }
    if let Some(references) = data.references.as_ref().filter(|r| !r.is_empty()) {
        headers.push(("References".to_owned(), references.join(" ")));
    }
    let subject = data
        .subject
        .clone()
        .filter(|s| !s.is_empty())
        .unwrap_or_else(|| "(No subject)".to_owned());
    let params = SendEmailParams {
        from,
        to: data.to.clone(),
        cc: cc.clone(),
        bcc: bcc.clone(),
        subject: subject.clone(),
        text: body.1.clone(),
        html: sent_html,
        reply_to: data.reply_to.clone(),
        headers,
        attachments: resolved
            .iter()
            .map(|a| MimeAttachment {
                filename: a.filename.clone(),
                content_type: a.content_type.clone(),
                content: a.content.clone(),
                cid: None,
            })
            .chain(opts.extra_attachments.iter().map(|a| MimeAttachment {
                filename: a.filename.clone(),
                content_type: a.content_type.clone(),
                content: a.content.clone(),
                cid: None,
            }))
            .chain(inline_images)
            .collect(),
    };
    let mut provider_message_id = None;
    let transmitted = match route {
        Route::Transport(transport) => send_email(transport, &params).await,
        Route::Connected(provider) => match provider.send(deps.db, account_id, &params).await {
            Ok(sent) => {
                provider_message_id = Some(sent.provider_message_id);
                Ok(crate::outbound::SendEmailResponse {
                    message_id: sent.message_id,
                    delivered_message_ids: Vec::new(),
                    pending_verification: false,
                    pending_recipients: Vec::new(),
                    suppressed_recipients: Vec::new(),
                })
            }
            Err(error) => {
                release_outbound(deps.guard, &reservation).await;
                return Err(connected_failure(error));
            }
        },
    };
    let (sent, partial) = match transmitted {
        Ok(sent) => (sent, None),
        Err(error) => {
            let reached = match &error {
                TransmitError::Transient {
                    sent_recipients, ..
                }
                | TransmitError::Refused {
                    sent_recipients, ..
                } => sent_recipients.clone(),
                TransmitError::Config(_) => Vec::new(),
            };
            let message_id = error.message_id().map(str::to_owned);
            let (false, Some(message_id)) = (reached.is_empty(), message_id) else {
                release_outbound(deps.guard, &reservation).await;
                return Err(transmit_failure(deps.guard, error).await);
            };
            if matches!(
                error,
                TransmitError::Refused {
                    refusal: Refusal::DailyLimit,
                    ..
                }
            ) {
                trip_platform_breaker(
                    deps.guard,
                    "Cloudflare refused a send with E_DAILY_LIMIT_EXCEEDED.",
                )
                .await;
            }
            let reached_lower: Vec<String> = reached.iter().map(|r| r.to_lowercase()).collect();
            let failed: Vec<String> = data
                .to
                .iter()
                .chain(&cc)
                .chain(&bcc)
                .filter(|r| !reached_lower.contains(&r.to_lowercase()))
                .cloned()
                .collect();
            (
                crate::outbound::SendEmailResponse {
                    message_id,
                    delivered_message_ids: error.delivered_message_ids().to_vec(),
                    pending_verification: false,
                    pending_recipients: Vec::new(),
                    suppressed_recipients: Vec::new(),
                },
                Some(Partial {
                    sent: reached,
                    failed,
                }),
            )
        }
    };
    commit_outbound(
        deps.guard,
        Some(deps.db),
        &reservation,
        partial.as_ref().map(|p| p.sent.as_slice()),
    )
    .await;

    let ids = sent_copy_message_ids(&account.email, &data.to, &cc, &bcc, &sent);
    let external = ids.external_message_id.clone();
    let smtp = ids.rfc_message_id.clone();
    let message_id = generate_id("msg");
    let now = timestamp(now_ms());
    let thread_id = resolve_thread_id(deps.db, account_id, data, &smtp).await?;
    let mut resolved = resolved;
    resolved.extend(
        store_extra_attachments(deps.files, org, &message_id, &opts.extra_attachments).await,
    );
    let delivery = match (&partial, sent.suppressed_recipients.is_empty()) {
        (Some(p), _) => Some(("failed", format!("Not sent to: {}", p.failed.join(", ")))),
        (None, false) => Some((
            "rejected",
            format!(
                "Skipped, on the suppression list: {}",
                sent.suppressed_recipients.join(", ")
            ),
        )),
        (None, true) => None,
    };
    let preview_source = body.1.clone().unwrap_or_default();
    let preview = utf16_prefix(
        crate::text::js_trim(&collapse_whitespace(&preview_source)),
        200,
    )
    .to_owned();
    let addresses =
        |list: &[String]| Value::Array(list.iter().map(|e| json!({ "email": e })).collect());
    let mut from_json = json!({ "email": account.email });
    if let Some(name) = account.display_name.as_deref().filter(|n| !n.is_empty()) {
        from_json["name"] = json!(name);
    }
    let delivery_status = delivery.as_ref().map(|d| d.0.to_owned());
    let sent_copy = mail_messages::ActiveModel {
        id: Set(message_id.clone()),
        account_id: Set(account_id.to_owned()),
        message_id: Set(smtp.clone()),
        thread_id: Set(Some(thread_id)),
        external_message_id: Set(Some(external.clone())),
        provider_message_id: Set(provider_message_id),
        from: Set(from_json),
        to: Set(addresses(&data.to)),
        cc: Set(data.cc.as_ref().map(|c| addresses(c))),
        bcc: Set(data.bcc.as_ref().map(|b| addresses(b))),
        reply_to: Set(reply_to_json(data.reply_to.as_deref())),
        subject: Set(Some(subject.clone())),
        preview: Set(Some(preview)),
        text_body: Set(body.1.clone()),
        html_body: Set(body.0.clone()),
        sent_date: Set(now),
        is_read: Set(true),
        labels: Set(Some(json!(["SENT"]))),
        is_spam: Set(Some(false)),
        is_starred: Set(Some(false)),
        is_important: Set(Some(false)),
        is_trash: Set(Some(false)),
        in_reply_to: Set(data.in_reply_to.clone()),
        references: Set(data.references.as_ref().map(|r| json!(r))),
        is_reply: Set(Some(
            data.in_reply_to.as_deref().is_some_and(|v| !v.is_empty()),
        )),
        idempotency_key: Set(data.idempotency_key.clone()),
        delivery_updated_at: Set(delivery_status.is_some().then_some(now)),
        delivery_status: Set(delivery_status),
        delivery_detail: Set(delivery
            .as_ref()
            .map(|d| utf16_prefix(&d.1, 500).to_owned())),
        source: Set(Some("sent".to_owned())),
        has_attachments: Set(!resolved.is_empty()),
        attachment_count: Set(Some(i32::try_from(resolved.len()).unwrap_or(i32::MAX))),
        created_at: Set(now),
        updated_at: Set(now),
        ..Default::default()
    };
    // `on conflict (id) do nothing returning id`.
    let inserted: Option<String> = mail_messages::Entity::insert(sent_copy)
        .on_conflict(
            OnConflict::column(mail_messages::Column::Id)
                .do_nothing()
                .to_owned(),
        )
        .exec_without_returning(&orm(deps.db))
        .await
        .map_or_else(
            |error| {
                // A concurrent send with the same key won the unique index.
                tracing::warn!(%error, "[mail-send] SENT copy insert failed");
                None
            },
            |rows| (rows > 0).then(|| message_id.clone()),
        );
    if inserted.is_none() {
        if let Some(key) = data.idempotency_key.as_deref()
            && let Some(existing) = find_existing_sent(deps.db, account_id, key).await?
        {
            return Ok(existing);
        }
        return Err(SendError::Internal("SENT copy insert failed".to_owned()));
    }
    let conn = orm(deps.db);
    for att in &resolved {
        let row = mail_attachments::ActiveModel {
            id: Set(generate_id("attach")),
            message_id: Set(message_id.clone()),
            file_name: Set(att.filename.clone()),
            content_type: Set(Some(
                att.content_type
                    .clone()
                    .filter(|c| !c.is_empty())
                    .unwrap_or_else(|| "application/octet-stream".to_owned()),
            )),
            size: Set(i32::try_from(att.content.len()).unwrap_or(i32::MAX)),
            storage_path: Set(Some(att.file_key.clone())),
            is_inline: Set(Some(false)),
            created_at: Set(now),
            updated_at: Set(now),
            ..Default::default()
        };
        mail_attachments::Entity::insert(row)
            .exec_without_returning(&conn)
            .await?;
    }
    if let Some(self_id) = ids.self_message_id.as_deref() {
        absorb_early_self_copy(deps.db, account_id, &message_id, self_id, now).await;
    }
    // The send-limit counter: one atomic `sent_today = sent_today + 1`.
    mail_accounts::Entity::update_many()
        .col_expr(
            mail_accounts::Column::SentToday,
            sea_orm::ExprTrait::add(
                Expr::col((mail_accounts::Entity, mail_accounts::Column::SentToday)),
                1,
            ),
        )
        .col_expr(mail_accounts::Column::UpdatedAt, Expr::value(now))
        .filter(mail_accounts::Column::Id.eq(account_id))
        .exec(&conn)
        .await?;

    let mut contacts: Vec<ContactAddress> =
        data.to.iter().map(|e| ContactAddress::new(e)).collect();
    contacts.extend(cc.iter().map(|e| ContactAddress::new(e)));
    contacts.extend(bcc.iter().map(|e| ContactAddress::new(e)));
    let public = deps.files.and_then(|f| f.public.clone());
    upsert_mail_contacts(deps.db, org, &contacts, public.as_ref(), deps.public_url).await;
    if let Some(after_send) = deps.after_send {
        let reached: Vec<String> = contacts
            .into_iter()
            .map(|c| c.email)
            .filter(|email| partial.as_ref().is_none_or(|p| !p.failed.contains(email)))
            .collect();
        after_send.sent(deps.db, user_id, reached).await;
    }

    if let Some(partial) = partial {
        let total = partial.sent.len() + partial.failed.len();
        return Err(SendError::with(
            "PARTIALLY_SENT",
            format!("Sent to {} of {total} recipients.", partial.sent.len()),
            json!({ "sent": partial.sent, "failed": partial.failed, "messageId": message_id }),
        ));
    }
    Ok(SendResult {
        message_id,
        smtp_message_id: smtp,
        external_message_id: external,
        account_id: account_id.to_owned(),
        subject,
        pending_verification: sent.pending_verification,
    })
}

/// A send's `replyTo` as the mail tables store an address: `{ "email" }`,
/// or nothing when the send set none.
pub fn reply_to_json(reply_to: Option<&str>) -> Option<Value> {
    reply_to
        .map(str::trim)
        .filter(|e| !e.is_empty())
        .map(|e| json!({ "email": e }))
}

/// `text.replace(/\s+/g, ' ')`.
pub fn collapse_whitespace(text: &str) -> String {
    let mut out = String::with_capacity(text.len());
    let mut in_space = false;
    for c in text.chars() {
        if c.is_whitespace() || c == '\u{feff}' {
            if !in_space {
                out.push(' ');
            }
            in_space = true;
        } else {
            out.push(c);
            in_space = false;
        }
    }
    out
}

/// The recipients a sender chose for a reply.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct ReplyRecipients {
    pub to: Vec<String>,
    pub cc: Vec<String>,
}

/// `ReplyInput`.
#[derive(Debug, Clone, Default)]
pub struct ReplyInput {
    pub body: Option<String>,
    pub html_body: Option<String>,
    pub reply_all: bool,
    /// Exactly who the reply goes to, when the sender changed the recipients;
    /// none to derive them from the original and `reply_all`.
    pub recipients: Option<ReplyRecipients>,
    pub attachments: Vec<SendAttachmentInput>,
    pub idempotency_key: Option<String>,
    /// Reply as an email group the mailbox belongs to; see [`SendInput::from_address`].
    pub from_address: Option<String>,
}

/// `replyAndPersist(...)`: the reply's result and the message it answers.
#[allow(clippy::too_many_lines)] // the steps of one reply, in TypeScript's order
pub async fn reply_and_persist(
    deps: &SendDeps<'_>,
    org: &str,
    user_id: &str,
    original_id: &str,
    data: &ReplyInput,
    opts: &SendOptions,
) -> Result<(SendResult, String), SendError> {
    use mail_messages::Column;
    type Row = (
        String,
        Option<String>,
        Value,
        Value,
        Option<Value>,
        String,
        Option<Value>,
        Option<String>,
    );
    let conn = orm(deps.db);
    let original: Option<Row> = mail_messages::Entity::find()
        .select_only()
        .columns([
            Column::AccountId,
            Column::Subject,
            Column::From,
            Column::To,
            Column::Cc,
            Column::MessageId,
            Column::References,
            Column::Source,
        ])
        .filter(Column::Id.eq(original_id))
        .filter(Column::DeletedAt.is_null())
        .into_tuple()
        .one(&conn)
        .await?;
    let Some((account_id, subject, from, to, cc, smtp_id, references, source)) = original else {
        return Err(SendError::mail(
            "ACCOUNT_NOT_FOUND",
            "Original message not found",
        ));
    };
    let mailbox: Option<String> = mail_accounts::Entity::find()
        .select_only()
        .column(mail_accounts::Column::Email)
        .filter(mail_accounts::Column::Id.eq(&account_id))
        .filter(mail_accounts::Column::DeletedAt.is_null())
        .into_tuple()
        .one(&conn)
        .await?;
    let Some(mailbox) = mailbox else {
        return Err(SendError::mail(
            "ACCOUNT_NOT_FOUND",
            "Mail account not found",
        ));
    };

    let as_group = requested_from(&mailbox, data.from_address.as_deref());
    let (to_list, cc_list) = match &data.recipients {
        Some(chosen) => (chosen.to.clone(), chosen.cc.clone()),
        None => reply_recipients(
            Some(&from),
            Some(&to),
            cc.as_ref(),
            &mailbox,
            as_group.as_deref(),
            data.reply_all,
        ),
    };
    let mut refs: Vec<String> = references
        .as_ref()
        .and_then(Value::as_array)
        .into_iter()
        .flatten()
        .filter_map(|r| r.as_str().map(str::to_owned))
        .collect();
    refs.push(smtp_id.clone());
    refs.retain(|r| !r.is_empty());
    let original_subject = subject.unwrap_or_default();
    let stripped = strip_re(&original_subject);
    let input = SendInput {
        to: to_list,
        cc: (!cc_list.is_empty()).then_some(cc_list),
        bcc: None,
        subject: Some(format!("Re: {stripped}")),
        body: data.body.clone(),
        html_body: data.html_body.clone(),
        reply_to: None,
        in_reply_to: Some(smtp_id),
        references: Some(refs),
        attachments: data.attachments.clone(),
        idempotency_key: data.idempotency_key.clone(),
        from_address: data.from_address.clone(),
    };
    // Only mail back to the people of the original is an answer.
    let added = data
        .recipients
        .as_ref()
        .is_some_and(|chosen| adds_people(chosen, &[Some(&from), Some(&to), cc.as_ref()]));
    let kind = if source.as_deref() == Some("sent") || added {
        OutboundKind::NewThread
    } else {
        OutboundKind::Reply
    };
    let options = opts.derived("reply", Some(kind), Vec::new());
    let result = send_and_persist(deps, org, user_id, &account_id, &input, &options).await?;
    Ok((result, original_id.to_owned()))
}

/// `sendDraftAndPersist(env, db, orgId, caller, draftId, extra, opts)`: the
/// draft sent as it is (uploaded `attachments` in place of its own ids),
/// then deleted.
pub async fn send_draft_and_persist(
    deps: &SendDeps<'_>,
    org: &str,
    user_id: &str,
    draft_id: &str,
    attachments: Vec<SendAttachmentInput>,
    idempotency_key: Option<String>,
    opts: &SendOptions,
) -> Result<SendResult, SendError> {
    let Some(draft) = crate::drafts::draft_row(deps.db, draft_id).await? else {
        return Err(SendError::mail("DRAFT_NOT_FOUND", "Draft not found"));
    };
    let strings = |value: Option<&Value>| -> Option<Vec<String>> {
        value.and_then(Value::as_array).map(|items| {
            items
                .iter()
                .filter_map(|item| item.as_str().map(str::to_owned))
                .collect()
        })
    };
    let to = strings(draft.to.as_ref()).unwrap_or_default();
    if to.is_empty() {
        return Err(SendError::with(
            "INVALID_RECIPIENTS",
            "The draft has no recipients",
            json!({ "invalidFormat": [], "unreachableDomains": [] }),
        ));
    }
    let input = SendInput {
        to,
        cc: strings(draft.cc.as_ref()),
        bcc: strings(draft.bcc.as_ref()),
        subject: draft.subject.clone(),
        body: draft.body.clone(),
        html_body: draft.html_body.clone(),
        reply_to: strings(draft.reply_to.as_ref()).and_then(|list| list.into_iter().next()),
        in_reply_to: draft.in_reply_to.clone(),
        references: draft
            .in_reply_to
            .clone()
            .filter(|id| !id.is_empty())
            .map(|id| vec![id]),
        attachments,
        idempotency_key,
        from_address: draft.from_address.clone(),
    };
    let result = send_and_persist(deps, org, user_id, &draft.account_id, &input, opts).await?;
    crate::drafts::soft_delete_draft(deps.db, draft_id).await?;
    Ok(result)
}

/// The addresses in a stored From (one) or To/Cc (a list).
fn addresses_of(value: Option<&Value>) -> Vec<String> {
    let people = match value {
        Some(Value::Array(people)) => people.as_slice(),
        Some(person) => std::slice::from_ref(person),
        None => &[],
    };
    people
        .iter()
        .filter_map(|person| person.get("email").and_then(Value::as_str))
        .map(|email| email.trim().to_owned())
        .collect()
}

/// Whether the sender chose someone the original (its From, To and Cc) didn't
/// have.
fn adds_people(chosen: &ReplyRecipients, original: &[Option<&Value>]) -> bool {
    let known: Vec<String> = original
        .iter()
        .flat_map(|value| addresses_of(*value))
        .map(|address| address.to_lowercase())
        .collect();
    chosen
        .to
        .iter()
        .chain(&chosen.cc)
        .any(|address| !known.contains(&address.trim().to_lowercase()))
}

/// `replyRecipients(original, mailbox, replyAll)`: who a reply goes to, as
/// `(to, cc)`. Answering someone else's mail: the original sender, plus with
/// reply-all the original To and Cc lines (Cc stays Cc). Following up on mail
/// this mailbox sent itself: the people it went to (To, plus Cc with
/// reply-all). The mailbox is never a recipient, except for a note it sent
/// only to itself. Addresses compare case-insensitively. Replying as an email
/// group (`as_group`), the group's address is left out like the mailbox's, and
/// mail the group address sent counts as mail this mailbox sent.
fn reply_recipients(
    from: Option<&Value>,
    to: Option<&Value>,
    cc: Option<&Value>,
    mailbox: &str,
    as_group: Option<&str>,
    reply_all: bool,
) -> (Vec<String>, Vec<String>) {
    let email_of = |v: &Value| {
        v.get("email")
            .and_then(Value::as_str)
            .map(str::trim)
            .filter(|e| !e.is_empty())
            .map(str::to_owned)
    };
    let line = |v: Option<&Value>| -> Vec<String> {
        v.and_then(Value::as_array)
            .into_iter()
            .flatten()
            .filter_map(email_of)
            .collect()
    };
    let me = mailbox.trim().to_lowercase();
    let group = as_group.map(|g| g.trim().to_lowercase());
    let is_own = |email: &str| email == me || group.as_deref() == Some(email);
    let from_email = from.and_then(email_of);
    let mut seen: Vec<String> = Vec::new();
    let mut add = |list: &mut Vec<String>, email: String| {
        let key = email.to_lowercase();
        if !is_own(&key) && !seen.contains(&key) {
            seen.push(key);
            list.push(email);
        }
    };
    let mut to_list: Vec<String> = Vec::new();
    let mut cc_list: Vec<String> = Vec::new();

    if let Some(own) = from_email.as_ref().filter(|f| is_own(&f.to_lowercase())) {
        for email in line(to) {
            add(&mut to_list, email);
        }
        if reply_all {
            for email in line(cc) {
                add(&mut cc_list, email);
            }
        }
        // A note to yourself stays one.
        if to_list.is_empty() && cc_list.is_empty() {
            to_list.push(own.clone());
        }
        return (to_list, cc_list);
    }

    if let Some(sender) = from_email {
        add(&mut to_list, sender);
    }
    if reply_all {
        for email in line(to) {
            add(&mut to_list, email);
        }
        for email in line(cc) {
            add(&mut cc_list, email);
        }
    }
    (to_list, cc_list)
}

/// `subject.replace(/^Re:\s*/i, '')`.
fn strip_re(subject: &str) -> &str {
    let bytes = subject.as_bytes();
    if bytes.len() >= 3 && bytes[..3].eq_ignore_ascii_case(b"re:") {
        subject[3..].trim_start_matches(|c: char| c.is_whitespace() || c == '\u{feff}')
    } else {
        subject
    }
}

/// The SEND binding check's message, for routes that test it first.
pub const SEND_BINDING_MISSING: &str =
    "Outbound mail is not configured for this environment (SEND_EMAIL binding missing).";

/// Shared handle for a transport kept in state.
pub type SharedTransport = Arc<dyn MailTransport>;

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn helpers() {
        assert_eq!(to_smtp_message_id("<abc@x>"), "<abc@x>");
        assert_eq!(to_smtp_message_id("abc@x"), "<abc@x>");
        assert_eq!(strip_re("RE:  hello"), "hello");
        assert_eq!(strip_re("Fwd: x"), "Fwd: x");
        assert_eq!(collapse_whitespace("a \n\t b"), "a b");
        let (html, text) = prepare_body(&SendInput {
            body: Some("<p>Hi <b>there</b></p>".to_owned()),
            ..SendInput::default()
        });
        assert_eq!(html.as_deref(), Some("<p>Hi <b>there</b></p>"));
        assert_eq!(text.as_deref(), Some("Hi there"));
    }

    #[test]
    fn an_image_only_body_gets_a_text_part_from_alt_texts_and_links() {
        let (html, text) = prepare_body(&SendInput {
            html_body: Some(
                "<a href=\"https://acme.test/sale?a=1&amp;b=2\"><img src=\"https://acme.test/b.png\" alt=\"Summer sale: 20% off\"></a>"
                    .to_owned(),
            ),
            ..SendInput::default()
        });
        assert!(html.is_some());
        assert_eq!(
            text.as_deref(),
            Some("https://acme.test/sale?a=1&b=2\nSummer sale: 20% off")
        );

        // Nothing to say at all: no text part, as before.
        let (_, text) = prepare_body(&SendInput {
            html_body: Some("<img src=\"https://acme.test/b.png\">".to_owned()),
            ..SendInput::default()
        });
        assert_eq!(text, None);

        // A body with text of its own keeps it.
        let (_, text) = prepare_body(&SendInput {
            html_body: Some("<p>Hello</p><img alt=\"Logo\" src=\"x\">".to_owned()),
            ..SendInput::default()
        });
        assert_eq!(text.as_deref(), Some("Hello"));
    }

    fn response(delivered: &[(&str, &str)]) -> crate::outbound::SendEmailResponse {
        crate::outbound::SendEmailResponse {
            message_id: "<built@acme.test>".to_owned(),
            delivered_message_ids: delivered
                .iter()
                .map(|(r, id)| ((*r).to_owned(), (*id).to_owned()))
                .collect(),
            pending_verification: false,
            pending_recipients: Vec::new(),
            suppressed_recipients: Vec::new(),
        }
    }

    fn list(addresses: &[&str]) -> Vec<String> {
        addresses.iter().map(|a| (*a).to_owned()).collect()
    }

    #[test]
    fn sent_copy_ids_follow_what_recipients_received() {
        let ids = sent_copy_message_ids(
            "Me@Acme.test",
            &list(&["me@acme.test", "sara@x.test"]),
            &list(&["bob@x.test"]),
            &[],
            &response(&[
                ("me@acme.test", "<self@acme.test>"),
                ("sara@x.test", "<sara@acme.test>"),
                ("bob@x.test", "<bob@acme.test>"),
            ]),
        );
        assert_eq!(
            ids,
            SentCopyMessageIds {
                rfc_message_id: "<sara@acme.test>".to_owned(),
                external_message_id: "<self@acme.test>".to_owned(),
                self_message_id: Some("<self@acme.test>".to_owned()),
            }
        );

        let only_self = sent_copy_message_ids(
            "me@acme.test",
            &list(&["me@acme.test"]),
            &[],
            &[],
            &response(&[("me@acme.test", "<self@acme.test>")]),
        );
        assert_eq!(only_self.rfc_message_id, "<self@acme.test>");
        assert_eq!(only_self.external_message_id, "<self@acme.test>");

        let skipped = sent_copy_message_ids(
            "me@acme.test",
            &list(&["pending@x.test"]),
            &[],
            &list(&["b@x.test"]),
            &response(&[("b@x.test", "<b@acme.test>")]),
        );
        assert_eq!(skipped.rfc_message_id, "<b@acme.test>");
        assert_eq!(skipped.self_message_id, None);

        let none = sent_copy_message_ids(
            "me@acme.test",
            &list(&["sara@x.test"]),
            &[],
            &[],
            &response(&[]),
        );
        assert_eq!(none.rfc_message_id, "<built@acme.test>");
        assert_eq!(none.external_message_id, "<built@acme.test>");
    }

    fn addrs(emails: &[&str]) -> Value {
        Value::Array(emails.iter().map(|e| json!({ "email": e })).collect())
    }

    fn recipients(
        from: &str,
        to: &[&str],
        cc: &[&str],
        reply_all: bool,
    ) -> (Vec<String>, Vec<String>) {
        reply_recipients(
            Some(&json!({ "email": from })),
            Some(&addrs(to)),
            Some(&addrs(cc)),
            "Me@Test.dev",
            None,
            reply_all,
        )
    }

    fn recipients_as_group(
        from: &str,
        to: &[&str],
        cc: &[&str],
        reply_all: bool,
    ) -> (Vec<String>, Vec<String>) {
        reply_recipients(
            Some(&json!({ "email": from })),
            Some(&addrs(to)),
            Some(&addrs(cc)),
            "Me@Test.dev",
            Some("Info@Test.dev"),
            reply_all,
        )
    }

    #[test]
    fn a_reply_to_someone_new_is_not_an_answer() {
        let from = json!({ "email": "sender@example.com" });
        let to = addrs(&["me@test.dev", "teammate@example.com"]);
        let original = [Some(&from), Some(&to), None];
        let chosen = |to: &[&str], cc: &[&str]| ReplyRecipients {
            to: to.iter().map(|e| (*e).to_owned()).collect(),
            cc: cc.iter().map(|e| (*e).to_owned()).collect(),
        };
        assert!(!adds_people(
            &chosen(&["Sender@Example.com"], &["teammate@example.com"]),
            &original
        ));
        assert!(adds_people(
            &chosen(&["sender@example.com"], &["new@example.com"]),
            &original
        ));
    }

    #[test]
    fn a_reply_as_a_group_leaves_the_group_address_out() {
        let to = ["info@test.dev", "teammate@example.com"];
        let cc = ["watcher@example.com"];
        assert_eq!(
            recipients_as_group("sender@example.com", &to, &cc, true),
            (
                vec![
                    "sender@example.com".to_owned(),
                    "teammate@example.com".to_owned()
                ],
                vec!["watcher@example.com".to_owned()]
            )
        );
        // As the mailbox itself, the group stays on the reply.
        assert_eq!(
            recipients("sender@example.com", &to, &cc, true).0,
            vec![
                "sender@example.com".to_owned(),
                "info@test.dev".to_owned(),
                "teammate@example.com".to_owned()
            ]
        );
    }

    #[test]
    fn following_up_on_mail_the_group_address_sent_goes_to_its_recipients() {
        let to = ["client@example.com"];
        assert_eq!(
            recipients_as_group("info@test.dev", &to, &[], false),
            (vec!["client@example.com".to_owned()], vec![])
        );
    }

    #[test]
    fn reply_to_someone_else() {
        let to = ["me@test.dev", "teammate@example.com"];
        let cc = ["watcher@example.com", "ME@test.dev"];
        assert_eq!(
            recipients("sender@example.com", &to, &cc, false),
            (vec!["sender@example.com".to_owned()], vec![])
        );
        assert_eq!(
            recipients("sender@example.com", &to, &cc, true),
            (
                vec![
                    "sender@example.com".to_owned(),
                    "teammate@example.com".to_owned()
                ],
                vec!["watcher@example.com".to_owned()]
            )
        );
    }

    #[test]
    fn reply_to_own_sent_mail_goes_to_its_recipients() {
        let to = ["client@example.com", "me@test.dev"];
        let cc = ["boss@example.com"];
        assert_eq!(
            recipients("me@test.dev", &to, &cc, false),
            (vec!["client@example.com".to_owned()], vec![])
        );
        assert_eq!(
            recipients("me@test.dev", &to, &cc, true),
            (
                vec!["client@example.com".to_owned()],
                vec!["boss@example.com".to_owned()]
            )
        );
        assert_eq!(
            recipients("me@test.dev", &["me@test.dev"], &[], true),
            (vec!["me@test.dev".to_owned()], vec![])
        );
    }
}
