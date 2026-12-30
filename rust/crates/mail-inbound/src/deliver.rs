//! `processInboundEmail` and `finishWorkspaceDelivery`: find the
//! recipients, store per mailbox, then per stored message the mail rules,
//! the contact upsert, the hub `email:created` and each member's realtime
//! `mail:new`, bell row and push.

use sea_orm::{ColumnTrait, DbErr, EntityTrait, QueryFilter, QuerySelect};
use serde_json::{Value, json};
use weldsuite_catalogs::entity_events::EMAIL_FOLLOW_UP_CANCELLED;
use weldsuite_db::{PgPool, orm};
use weldsuite_events::{EntityEvent, EventContext, EventSource, EventType};
use weldsuite_mail_domain::contacts::{ContactAddress, upsert_mail_contacts};
use weldsuite_mail_domain::follow_ups::{cancel_for_reply, event_data};
use weldsuite_mail_domain::labels::{labels_of, mute_new_message};
use weldsuite_notifications::{NewNotification, Notifier, channel_preferences, create_and_deliver};
use weldsuite_ports::RealtimeMessage;
use weldsuite_schema::tenant::mail_labels;

use crate::auto_label::{AiLabelCandidate, AutoLabel, run_auto_label};
use crate::context::InboundContext;
use crate::keyword_label;
use crate::parsed::{ParsedAttachment, ParsedEmail};
use crate::push::send_new_email_push;
use crate::recipients::{
    Member, RecipientAccount, delivery_recipient_emails, find_recipient_accounts,
};
use crate::rules::{RuleState, active_rules, apply_mail_rules, finalize_inbound};
use crate::store::{Stored, inbound_labels, preview, store_email};
use crate::threats::MessageThreats;

/// What `processInboundEmail` returns.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq)]
pub struct Processed {
    pub stored: usize,
    pub notified: usize,
    pub recipients: usize,
}

/// `processInboundEmail(env, email, attachments, ctx)`. A failure to read
/// the registry is an error (the delivery is retried); everything per
/// mailbox is logged and skipped, as in the worker. `threats` is what
/// [`crate::threats::inspect`] found, once for every mailbox.
pub async fn process_inbound_email(
    ctx: &InboundContext,
    email: &ParsedEmail,
    attachments: &[ParsedAttachment],
    threats: &MessageThreats,
) -> Result<Processed, DbErr> {
    let recipient_emails = delivery_recipient_emails(email);
    let accounts = find_recipient_accounts(ctx, &recipient_emails).await?;
    if accounts.is_empty() {
        tracing::info!(recipients = %recipient_emails.join(", "), "[Mail] No matching accounts");
        return Ok(Processed::default());
    }
    let names: Vec<String> = attachments
        .iter()
        .map(|a| a.file_name.clone())
        .filter(|n| !n.is_empty())
        .collect();
    let mut out = Processed {
        recipients: accounts.len(),
        ..Processed::default()
    };
    for account in &accounts {
        let db = match ctx.tenants.tenant_db(&account.workspace_id).await {
            Ok(db) => db,
            Err(error) => {
                tracing::error!(%error, account = %account.account_id, "[Store] Could not resolve the mailbox");
                continue;
            }
        };
        let Some(stored) =
            store_email(ctx, &db, account, email, &names, attachments, threats).await
        else {
            continue;
        };
        out.stored += 1;
        out.notified += finish_workspace_delivery(ctx, account, email, stored).await;
    }
    Ok(out)
}

/// A label with auto-labelling on: id, name, AI description, confidence and
/// keywords.
type AutoLabelRow = (String, String, Option<String>, Option<i32>, Option<Value>);

/// `classifyAndRunRules`: the keyword auto-labels
/// ([`crate::keyword_label`], no model), then the AI auto-labels ([`crate::auto_label`]: one
/// structured `classify` call where Global asks Jev; none without AI, as the
/// worker does without the binding), then the account's rules, folded into
/// one `inbound.finalize`. True when a rule marked the message as spam.
async fn classify_and_run_rules(
    ctx: &InboundContext,
    account: &RecipientAccount,
    message_id: &str,
    email: &ParsedEmail,
    initial: &RuleState,
) -> Result<bool, Box<dyn std::error::Error + Send + Sync>> {
    let db = ctx.tenants.tenant_db(&account.workspace_id).await?;
    let labeller = ctx
        .ai
        .as_ref()
        .filter(|ai| ai.enabled())
        .map(|ai| AutoLabel {
            ai,
            master: Some(&ctx.master),
            workspace_id: &account.workspace_id,
        });
    let run = run_rules_with(
        &db,
        &account.account_id,
        message_id,
        email,
        initial,
        labeller,
    )
    .await?;
    if run.discarded {
        weldsuite_mail_domain::purge::mark_mail_purge_due(
            Some(&ctx.master),
            &account.workspace_id,
            time::OffsetDateTime::now_utc(),
        )
        .await;
    }
    Ok(run.marked_spam)
}

/// [`classify_and_run_rules`] on the mailbox's database, without AI (only the
/// keyword auto-labels apply).
pub async fn run_rules(
    db: &PgPool,
    account_id: &str,
    message_id: &str,
    email: &ParsedEmail,
    initial: &RuleState,
) -> Result<bool, Box<dyn std::error::Error + Send + Sync>> {
    let run = run_rules_with(db, account_id, message_id, email, initial, None).await?;
    Ok(run.marked_spam)
}

/// What the rules did with a message.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct RulesRun {
    pub marked_spam: bool,
    /// They put it in Trash or Spam, or deleted it: its term starts.
    pub discarded: bool,
}

/// [`classify_and_run_rules`] on the mailbox's database, with the AI
/// auto-labels when `labeller` is given.
pub async fn run_rules_with(
    db: &PgPool,
    account_id: &str,
    message_id: &str,
    email: &ParsedEmail,
    initial: &RuleState,
    labeller: Option<AutoLabel<'_>>,
) -> Result<RulesRun, Box<dyn std::error::Error + Send + Sync>> {
    let db = db.clone();
    let conn = orm(&db);
    let auto_labels: Vec<AutoLabelRow> = mail_labels::Entity::find()
        .select_only()
        .columns([
            mail_labels::Column::Id,
            mail_labels::Column::Name,
            mail_labels::Column::AiDescription,
            mail_labels::Column::AiConfidence,
            mail_labels::Column::AiKeywords,
        ])
        .filter(mail_labels::Column::AccountId.eq(account_id))
        .filter(mail_labels::Column::AiEnabled.eq(true))
        .filter(mail_labels::Column::DeletedAt.is_null())
        .into_tuple()
        .all(&conn)
        .await?;
    let mut state = initial.clone();
    let haystack = keyword_label::haystack(email);
    let mut candidates: Vec<AiLabelCandidate> = Vec::new();
    for (id, name, description, confidence, keywords) in auto_labels {
        if state.labels.contains(&name) {
            continue;
        }
        if keyword_label::matches_any(&haystack, &labels_of(keywords.as_ref())) {
            tracing::info!(message_id, label_id = %id, "[Store] Applied a keyword label");
            state.labels.push(name);
        } else if let Some(description) = description.filter(|d| !d.is_empty()) {
            candidates.push(AiLabelCandidate {
                id,
                name,
                ai_description: description,
                ai_confidence: confidence,
            });
        }
    }
    if !candidates.is_empty() {
        let matched = if let Some(labeller) = labeller {
            run_auto_label(labeller, &db, message_id, email, &candidates).await
        } else {
            tracing::warn!(
                message_id,
                "[Store] AI not configured — skipping the auto-label"
            );
            Vec::new()
        };
        if !matched.is_empty() {
            for name in &matched {
                if !state.labels.contains(name) {
                    state.labels.push(name.clone());
                }
            }
            tracing::info!(
                message_id,
                labels = %matched.join(", "),
                "[Store] Applied AI labels"
            );
        }
    }
    let mut marked_spam = false;
    let rules = async {
        let rules = active_rules(&db, account_id).await?;
        apply_mail_rules(&db, &rules, email, message_id, &state).await
    };
    match rules.await {
        Ok(Ok(outcome)) => {
            state = outcome.state;
            marked_spam = outcome.marked_spam;
        }
        Ok(Err(_)) => tracing::error!(
            message_id,
            "[Rules] Rule execution failed: a condition value is not text"
        ),
        Err(error) => tracing::error!(%error, message_id, "[Rules] Rule execution failed"),
    }
    finalize_inbound(&db, account_id, message_id, initial, &state).await?;
    let gone = |state: &RuleState| {
        state.deleted
            || state
                .labels
                .iter()
                .any(|label| weldsuite_mail_domain::purge::starts_term(label))
    };
    Ok(RulesRun {
        marked_spam,
        discarded: gone(&state) && !gone(initial),
    })
}

/// `buildInboundPayload(account, email, result, preview)`.
fn inbound_payload(
    account: &RecipientAccount,
    email: &ParsedEmail,
    stored: &Stored,
    preview: &str,
) -> Value {
    json!({
        "accountId": account.account_id,
        "messageId": stored.message_id,
        "smtpMessageId": email.message_id,
        "threadId": stored.thread_id,
        "from": email.from.to_json(),
        "subject": email.subject,
        "preview": preview,
        "receivedAt": crate::mime::to_iso(email.received_at),
        "isRead": false,
        "hasAttachments": email.has_attachments,
    })
}

/// `publishInboundEmailCreated`: content only for a shared mailbox.
async fn publish_email_created(ctx: &InboundContext, account: &RecipientAccount, payload: &Value) {
    let data = if account.is_shared {
        json!({
            "id": payload["messageId"],
            "accountId": payload["accountId"],
            "threadId": payload["threadId"],
            "subject": payload["subject"],
            "from": payload["from"]["email"],
            "preview": payload["preview"],
            "receivedAt": payload["receivedAt"],
            "hasAttachments": payload["hasAttachments"],
            "smtpMessageId": payload["smtpMessageId"],
        })
    } else {
        json!({
            "id": payload["messageId"],
            "accountId": payload["accountId"],
            "subject": null,
            "from": null,
            "receivedAt": payload["receivedAt"],
        })
    };
    let entity_id = payload["messageId"].as_str().unwrap_or_default().to_owned();
    match EventType::catalog("email", "created") {
        Ok(event) => {
            let context = EventContext::new(&account.clerk_org_id, "system", EventSource::System);
            ctx.events
                .publish_and_wait(&context, EntityEvent::new(event, entity_id, data))
                .await;
        }
        Err(error) => tracing::error!(%error, "[Mail] email:created is not in the catalog"),
    }
}

/// `notifyWorkspaceMember`: realtime `mail:new` always; for ham outside a
/// muted thread also the bell row and the push, as the member's `mail`
/// preferences allow. True
/// when the realtime publish went out.
#[allow(clippy::too_many_arguments)]
async fn notify_member(
    ctx: &InboundContext,
    member: &Member,
    account: &RecipientAccount,
    db: Option<&PgPool>,
    email: &ParsedEmail,
    stored: &Stored,
    preview: &str,
    payload: &Value,
) -> bool {
    if member.email.as_deref().map(str::to_lowercase) == Some(email.from.email.to_lowercase()) {
        return false;
    }
    let mut published = false;
    if let Some(realtime) = &ctx.realtime {
        {
            let message = RealtimeMessage::personal(
                &account.clerk_org_id,
                &format!("mail.{}", member.user_id),
                "mail:new",
                payload.clone(),
                &member.user_id,
            );
            match realtime.publish_boxed(&message).await {
                Ok(()) => published = true,
                Err(error) => {
                    tracing::error!(%error, user = %member.user_id, "[Mail] Failed to notify user");
                }
            }
        }
    } else {
        tracing::error!(
            user = %member.user_id,
            "[Mail] Failed to notify user: REALTIME service binding is not configured"
        );
    }
    if stored.is_spam || stored.is_promotion || payload["isMuted"] == true {
        return published;
    }
    let mut push_allowed = true;
    let mut notification_id = None;
    if let Some(db) = db {
        notification_id = bell_row(ctx, member, account, db, email, stored, preview).await;
        match channel_preferences(db, &member.user_id, "mail").await {
            Ok(channels) => push_allowed = channels.push,
            Err(error) => {
                tracing::error!(%error, user = %member.user_id, "[Mail] Failed to read notification preferences");
            }
        }
    }
    if !push_allowed {
        return published;
    }
    send_new_email_push(
        ctx,
        account,
        &member.user_id,
        email,
        stored,
        preview,
        notification_id.as_deref(),
    )
    .await;
    published
}

/// The member's bell row for the new email: its id, unless their preferences
/// leave it out.
async fn bell_row(
    ctx: &InboundContext,
    member: &Member,
    account: &RecipientAccount,
    db: &PgPool,
    email: &ParsedEmail,
    stored: &Stored,
    preview: &str,
) -> Option<String> {
    let sender = email
        .from
        .name
        .as_deref()
        .map(crate::mime::js_trim)
        .filter(|n| !n.is_empty())
        .unwrap_or(&email.from.email);
    let body = [
        crate::mime::js_trim(&email.subject),
        crate::mime::js_trim(preview),
    ]
    .into_iter()
    .find(|t| !t.is_empty())
    .unwrap_or("New email received");
    let notifier = Notifier {
        realtime: ctx.realtime.clone(),
        presence: None,
        mail: None,
        http: ctx.http.clone(),
        apns: None,
    };
    let params = NewNotification {
        workspace_id: account.clerk_org_id.clone(),
        user_id: member.user_id.clone(),
        title: crate::store::utf16_prefix(&format!("New email from {sender}"), 255),
        body: crate::store::utf16_prefix(body, 255),
        category: "mail".to_owned(),
        notification_type: "email_received".to_owned(),
        entity_type: "email".to_owned(),
        entity_id: stored.message_id.clone(),
        action_url: format!(
            "/weldmail/{}/inbox/{}",
            account.account_id, stored.message_id
        ),
        severity: "info".to_owned(),
        actor_type: Some("system".to_owned()),
        actor_id: None,
        exclude_email: true,
        pushed_by_caller: true,
        data: vec![
            ("emailId".to_owned(), stored.message_id.clone()),
            ("emailAccountId".to_owned(), account.account_id.clone()),
        ],
        ..NewNotification::default()
    };
    create_and_deliver(db, &notifier, &params)
        .await
        .unwrap_or_else(|error| {
            tracing::error!(%error, user = %member.user_id, "[Mail] Failed to create bell notification");
            None
        })
}

/// [`mute_new_message`] on the mailbox's database.
async fn mute_if_thread_muted(
    ctx: &InboundContext,
    account: &RecipientAccount,
    stored: &Stored,
) -> Result<bool, Box<dyn std::error::Error + Send + Sync>> {
    let db = ctx.tenants.tenant_db(&account.workspace_id).await?;
    let muted = mute_new_message(
        &db,
        &account.account_id,
        &stored.message_id,
        &stored.thread_id,
        time::OffsetDateTime::now_utc(),
    )
    .await?;
    Ok(muted)
}

/// Whether `email` answers the thread as a person: not spam, not an automatic
/// reply (an out-of-office says nothing yet) or a bounce, and not the
/// mailbox's own copy.
fn is_reply_from_someone(account: &RecipientAccount, email: &ParsedEmail, is_spam: bool) -> bool {
    let from = crate::mime::js_trim(&email.from.email);
    let local = from.split('@').next().unwrap_or_default();
    !is_spam
        && !from.eq_ignore_ascii_case(&account.account_email)
        && !local.eq_ignore_ascii_case("mailer-daemon")
        && !crate::fanout::is_automated_desk_email(email)
}

/// A reply cancels the thread's "remind me if nobody replies" reminders.
/// Never fails the delivery: a reminder left open only comes due.
async fn cancel_follow_ups(
    ctx: &InboundContext,
    account: &RecipientAccount,
    email: &ParsedEmail,
    stored: &Stored,
) {
    if !is_reply_from_someone(account, email, stored.is_spam) {
        return;
    }
    let cancelled = async {
        let db = ctx
            .tenants
            .tenant_db(&account.workspace_id)
            .await
            .map_err(|error| error.to_string())?;
        cancel_for_reply(
            &db,
            &account.account_id,
            &stored.thread_id,
            time::OffsetDateTime::now_utc(),
        )
        .await
        .map_err(|error| error.to_string())
    }
    .await;
    let cancelled = match cancelled {
        Ok(cancelled) => cancelled,
        Err(error) => {
            tracing::error!(%error, message_id = %stored.message_id, "[Mail] Could not cancel the thread's follow-up reminders");
            return;
        }
    };
    let context = EventContext::new(&account.clerk_org_id, "system", EventSource::System);
    for reminder in cancelled {
        ctx.events
            .publish_and_wait(
                &context,
                EntityEvent::new(
                    EMAIL_FOLLOW_UP_CANCELLED,
                    &reminder.id,
                    event_data(&reminder),
                ),
            )
            .await;
    }
}

/// `finishWorkspaceDelivery`: how many members were told in-app.
pub async fn finish_workspace_delivery(
    ctx: &InboundContext,
    account: &RecipientAccount,
    email: &ParsedEmail,
    stored: Stored,
) -> usize {
    let mut stored = stored;
    let initial = RuleState {
        labels: inbound_labels(stored.is_spam, stored.is_promotion),
        is_read: false,
        is_flagged: false,
        is_spam: stored.is_spam,
        deleted: false,
    };
    match classify_and_run_rules(ctx, account, &stored.message_id, email, &initial).await {
        Ok(true) => {
            stored.is_spam = true;
            stored.is_promotion = false;
        }
        Ok(false) => {}
        Err(error) => {
            tracing::error!(%error, message_id = %stored.message_id, "[Store] AI classify/rules failed");
        }
    }

    // A reply in a muted thread goes past the inbox, and tells nobody. After
    // the rules, which may move the message themselves.
    let muted = match mute_if_thread_muted(ctx, account, &stored).await {
        Ok(muted) => muted,
        Err(error) => {
            tracing::error!(%error, message_id = %stored.message_id, "[Store] Could not check whether the thread is muted");
            false
        }
    };

    upsert_contacts(
        ctx,
        &account.workspace_id,
        Some(&account.clerk_org_id),
        email,
    )
    .await;
    crate::crm::auto_add_sender(ctx, account, email, &stored).await;
    cancel_follow_ups(ctx, account, email, &stored).await;

    let preview = preview(email);
    let mut payload = inbound_payload(account, email, &stored, &preview);
    if muted {
        // The clients refresh their lists on `mail:new` without a toast.
        payload["isMuted"] = json!(true);
    }
    publish_email_created(ctx, account, &payload).await;

    let db = match ctx.tenants.tenant_db(&account.workspace_id).await {
        Ok(db) => Some(db),
        Err(error) => {
            tracing::error!(%error, workspace = %account.workspace_id, "[Mail] Failed to open tenant DB for notifications");
            None
        }
    };
    let mut notified = 0;
    for member in &account.members {
        if notify_member(
            ctx,
            member,
            account,
            db.as_ref(),
            email,
            &stored,
            &preview,
            &payload,
        )
        .await
        {
            notified += 1;
        }
    }

    // On its own, so the next mail doesn't wait for the models. Lost when the
    // process stops meanwhile: the message then has no draft.
    if !muted && crate::draft_answer::may_need_one(ctx, account, email, &stored) {
        let (ctx, account, email) = (ctx.clone(), account.clone(), email.without_raw());
        tokio::spawn(async move {
            crate::draft_answer::run(&ctx, &account, &email, &stored).await;
        });
    }
    notified
}

/// `upsertContactsFromMailMessage(env, workspaceId, clerkOrgId, { from, to, cc })`:
/// avatars only with an organization id (their path) and the bucket.
pub async fn upsert_contacts(
    ctx: &InboundContext,
    workspace_id: &str,
    clerk_org_id: Option<&str>,
    email: &ParsedEmail,
) {
    let db = match ctx.tenants.tenant_db(workspace_id).await {
        Ok(db) => db,
        Err(error) => {
            tracing::error!(%error, workspace_id, "[mail-contacts] upsertContactsFromMailMessage failed");
            return;
        }
    };
    let mut addresses: Vec<ContactAddress> = Vec::new();
    if !email.from.email.is_empty() {
        addresses.push(ContactAddress {
            email: email.from.email.clone(),
            name: email.from.name.clone(),
        });
    }
    for list in [&email.to, &email.cc] {
        for address in list {
            if !address.email.is_empty() {
                addresses.push(ContactAddress {
                    email: address.email.clone(),
                    name: address.name.clone(),
                });
            }
        }
    }
    if addresses.is_empty() {
        return;
    }
    let (storage, public_url) = match clerk_org_id {
        Some(_) => (ctx.storage.as_ref(), ctx.public_url.as_deref()),
        None => (None, None),
    };
    upsert_mail_contacts(
        &db,
        clerk_org_id.unwrap_or(workspace_id),
        &addresses,
        storage,
        public_url,
    )
    .await;
}
