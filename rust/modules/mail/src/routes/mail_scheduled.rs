//! `/api/mail-scheduled` (`routes/mail-scheduled/index.ts`,
//! `services/mail/scheduled.ts`): schedule a message, the scheduled lists,
//! cancel, reschedule and send now. Each schedule starts a run on the
//! `SEND_SCHEDULED_EMAIL` binding (delayed jobs on Kubernetes) keyed by its
//! instance id, which the row keeps in `trigger_run_id`.

use std::sync::Arc;

use axum::Extension;
use axum::body::Bytes;
use axum::extract::{Path, RawQuery, State};
use axum::response::{IntoResponse, Response};
use axum::routing::{get, post};
use axum::{Json, Router};
use http::{HeaderMap, StatusCode};
use sea_orm::sea_query::Expr;
use sea_orm::{
    ActiveValue::Set, ColumnTrait, EntityTrait, JoinType, QueryFilter, QueryOrder, QuerySelect,
    RelationDef,
};
use serde_json::{Value, json};
use time::{OffsetDateTime, PrimitiveDateTime};
use weldsuite_catalogs::entity_events::{EMAIL_DELETED, EMAIL_EMAIL_SCHEDULED, EMAIL_EMAIL_SENT};
use weldsuite_catalogs::permission_keys::{
    MESSAGES_CREATE, MESSAGES_DELETE, MESSAGES_READ, MESSAGES_UPDATE,
};
use weldsuite_db::{orm, utc_now, utc_timestamp};
use weldsuite_kit::validation::{Format, Presence, Text};
use weldsuite_kit::{ApiError, Created, Data, generate_id};
use weldsuite_mail_domain::access::{accessible_account_ids, check_account_access};
use weldsuite_mail_domain::messages::{message_account_id, message_record};
use weldsuite_mail_domain::outbound::clock::{iso as iso_ms, parse_iso};
use weldsuite_mail_domain::send::{
    SendError, SendInput, collapse_whitespace, ensure_sender_domain_verified, is_connected,
    prepare_body, resolve_send_as,
};
use weldsuite_mail_domain::text::{js_trim, utf16_prefix};
use weldsuite_mail_domain::uploads::is_mail_attachment_key;
use weldsuite_permissions::{PermissionGate, PermissionQueries};
use weldsuite_schema::tenant::enums::MailProvider;
use weldsuite_schema::tenant::{mail_accounts, mail_attachments, mail_messages};

use crate::routes::mail_accounts::email_event_data;
use crate::routes::mail_attachments::refresh_count;
use crate::routes::mail_labels::NO_ACCESS;
use crate::routes::mail_messages::message_json;
use crate::scheduled::{
    SEND_AS_GROUP, ScheduledPatch, ScheduledRuns, Sending, apply_scheduled_patch, claim, deliver,
    delivery_run, is_being_sent, load_scheduled, now_millis, run_params,
};
use crate::send::{
    EMAIL, RequestDoh, SendContext, attachments, emails, optional_text, send_error_response,
};
use crate::util::{MailError, MailResult, answer, unhandled, validate, validate_query};
use crate::{Caller, MailState};

/// `MAX_SCHEDULE_DAYS`.
const MAX_SCHEDULE_DAYS: i64 = 365;
/// `MAX_EMAIL_SIZE_BYTES` (25 MB).
const MAX_EMAIL_SIZE_BYTES: usize = 25 * 1024 * 1024;

pub(crate) fn routes<S, Q>(state: MailState, gate: &Arc<PermissionGate<Q>>) -> Router<S>
where
    S: Clone + Send + Sync + 'static,
    Q: PermissionQueries + 'static,
{
    Router::new()
        .route(
            "/mail-scheduled",
            get(list).route_layer(gate.require([MESSAGES_READ])),
        )
        .route(
            "/mail-scheduled",
            post(schedule).route_layer(gate.require([MESSAGES_CREATE])),
        )
        .route(
            "/mail-scheduled/{message_id}/cancel",
            post(cancel).route_layer(gate.require([MESSAGES_DELETE])),
        )
        .route(
            "/mail-scheduled/{message_id}/reschedule",
            post(reschedule).route_layer(gate.require([MESSAGES_UPDATE])),
        )
        .route(
            "/mail-scheduled/{message_id}/send-now",
            post(send_now).route_layer(gate.require([MESSAGES_UPDATE])),
        )
        .with_state(state)
}

/// `mapScheduledError`.
fn scheduled_error(code: &str, message: &str) -> MailError {
    match code {
        "ACCOUNT_NOT_FOUND" | "MESSAGE_NOT_FOUND" => MailError::not_found(message, None),
        "NOT_SCHEDULED" | "ALREADY_SENDING" => MailError::conflict(message),
        "SEND_AS_NOT_ALLOWED" => MailError::Response(Box::new(
            (
                StatusCode::FORBIDDEN,
                Json(json!({ "error": { "code": code, "message": message } })),
            )
                .into_response(),
        )),
        "SENDER_DOMAIN_NOT_VERIFIED" => MailError::Response(Box::new(
            (
                StatusCode::UNPROCESSABLE_ENTITY,
                Json(json!({ "error": { "code": code, "message": message } })),
            )
                .into_response(),
        )),
        "STORAGE_BINDING_MISSING" | "WORKFLOW_BINDING_MISSING" => MailError::Response(Box::new(
            (
                StatusCode::SERVICE_UNAVAILABLE,
                Json(json!({ "error": { "code": code, "message": message } })),
            )
                .into_response(),
        )),
        _ => MailError::bad_request(message),
    }
}

fn workflow_missing() -> MailError {
    scheduled_error(
        "WORKFLOW_BINDING_MISSING",
        "Scheduled-send workflow binding is not configured for this environment.",
    )
}

/// `new Date(ms)` as Drizzle writes it to a `timestamp` column.
pub(crate) fn ms_timestamp(ms: i64) -> PrimitiveDateTime {
    let at = OffsetDateTime::from_unix_timestamp_nanos(i128::from(ms) * 1_000_000)
        .unwrap_or(OffsetDateTime::UNIX_EPOCH);
    utc_timestamp(at)
}

/// `join(mailMessages, eq(mailMessages.id, mailAttachments.messageId))`.
fn attachment_message() -> RelationDef {
    mail_attachments::Entity::belongs_to(mail_messages::Entity)
        .from(mail_attachments::Column::MessageId)
        .to(mail_messages::Column::Id)
        .into()
}

/// `assertScheduleWindow(scheduledFor)`.
fn assert_window(at: i64) -> MailResult<()> {
    let now = now_millis();
    if at <= now {
        return Err(scheduled_error(
            "SCHEDULE_IN_PAST",
            "Scheduled time must be in the future",
        ));
    }
    if at > now + MAX_SCHEDULE_DAYS * 24 * 60 * 60 * 1000 {
        return Err(scheduled_error(
            "SCHEDULE_TOO_FAR",
            &format!("Scheduled time must be within {MAX_SCHEDULE_DAYS} days"),
        ));
    }
    Ok(())
}

/// `GET /` (`listScheduled`): one mailbox's, or every accessible one's.
async fn list(caller: Caller, RawQuery(raw): RawQuery) -> Response {
    let account = match validate_query(raw.as_deref(), |issues, q| {
        issues
            .text(q, "accountId", Presence::Optional, None, None)
            .into_option()
    }) {
        Ok(account) => account.filter(|a| !a.is_empty()),
        Err(error) => return error.respond(""),
    };
    let result = async {
        let ids = match account {
            Some(account) => {
                if !check_account_access(&caller.db, &account, &caller.user_id).await? {
                    return Err(MailError::forbidden(NO_ACCESS));
                }
                vec![account]
            }
            None => accessible_account_ids(&caller.db, &caller.user_id).await?,
        };
        if ids.is_empty() {
            return Ok(Data(json!([])).into_response());
        }
        let rows = mail_messages::Entity::find()
            .filter(mail_messages::Column::DeletedAt.is_null())
            .filter(mail_messages::Column::SendStatus.eq("scheduled"))
            .filter(mail_messages::Column::AccountId.is_in(ids))
            .order_by_asc(mail_messages::Column::ScheduledFor)
            .all(&orm(&caller.db))
            .await?;
        let rows: Vec<Value> = rows
            .into_iter()
            .map(|row| message_json(row).map(|row| message_record(row, true)))
            .collect::<Result<_, _>>()?;
        Ok(Data(rows).into_response())
    }
    .await;
    answer(result, "Failed to list scheduled emails")
}

/// `scheduleBody`.
struct ScheduleInput {
    account_id: String,
    send: SendInput,
    attachment_ids: Vec<String>,
    scheduled_for: String,
}

/// `validateScheduledAttachments`: the uploaded files with their stored
/// size and type.
async fn validate_attachments(
    state: &MailState,
    caller: &Caller,
    org: &str,
    data: &SendInput,
) -> MailResult<Vec<(String, Option<String>, i64, String)>> {
    if data.attachments.is_empty() {
        return Ok(Vec::new());
    }
    let buckets = caller.bindings.buckets(state);
    if buckets.private.is_none() && buckets.public.is_none() {
        return Err(scheduled_error(
            "STORAGE_BINDING_MISSING",
            "Storage binding not configured",
        ));
    }
    let mut total =
        data.body.as_ref().map_or(0, String::len) + data.html_body.as_ref().map_or(0, String::len);
    let mut out = Vec::new();
    for att in &data.attachments {
        if !is_mail_attachment_key(&att.file_key, &[org]) {
            return Err(scheduled_error(
                "ATTACHMENT_NOT_IN_WORKSPACE",
                &format!("Attachment {} is not in this workspace", att.filename),
            ));
        }
        let mut found = None;
        for bucket in [&buckets.private, &buckets.public].into_iter().flatten() {
            if let Some(object) = bucket.get_boxed(&att.file_key).await.map_err(|error| {
                tracing::error!(%error, "[mail-scheduled] storage read failed");
                MailError::api(ApiError::internal().with_message("Failed to schedule email"))
            })? {
                found = Some(object);
                break;
            }
        }
        let Some(object) = found else {
            return Err(scheduled_error(
                "ATTACHMENT_NOT_IN_STORAGE",
                &format!("Attachment {} not found in storage", att.filename),
            ));
        };
        total += object.bytes.len();
        if total > MAX_EMAIL_SIZE_BYTES {
            return Err(scheduled_error(
                "EMAIL_TOO_LARGE",
                &format!(
                    "Email exceeds the {} MB limit (body + attachments).",
                    MAX_EMAIL_SIZE_BYTES / (1024 * 1024)
                ),
            ));
        }
        let content_type = att
            .content_type
            .clone()
            .filter(|t| !t.is_empty())
            .or(object.info.content_type);
        out.push((
            att.filename.clone(),
            content_type,
            i64::try_from(object.bytes.len()).unwrap_or(i64::MAX),
            att.file_key.clone(),
        ));
    }
    Ok(out)
}

/// `movableAttachmentIds`: uploaded attachments in mailboxes the caller can
/// open.
async fn movable_attachment_ids(caller: &Caller, ids: &[String]) -> MailResult<Vec<String>> {
    if ids.is_empty() {
        return Ok(Vec::new());
    }
    let mut unique: Vec<String> = Vec::new();
    for id in ids {
        if !unique.contains(id) {
            unique.push(id.clone());
        }
    }
    let rows: Vec<(String, String)> = mail_attachments::Entity::find()
        .select_only()
        .column(mail_attachments::Column::Id)
        .column(mail_messages::Column::AccountId)
        .join(JoinType::InnerJoin, attachment_message())
        .filter(mail_attachments::Column::Id.is_in(unique))
        .filter(mail_attachments::Column::DeletedAt.is_null())
        .into_tuple()
        .all(&orm(&caller.db))
        .await?;
    let mut access: Vec<(String, bool)> = Vec::new();
    let mut movable = Vec::new();
    for (id, account) in rows {
        let allowed = if let Some((_, allowed)) = access.iter().find(|(a, _)| *a == account) {
            *allowed
        } else {
            let allowed = check_account_access(&caller.db, &account, &caller.user_id).await?;
            access.push((account, allowed));
            allowed
        };
        if allowed {
            movable.push(id);
        }
    }
    Ok(movable)
}

/// `POST /` (`scheduleEmail`).
#[allow(clippy::too_many_lines)] // the TypeScript schedule flow, step by step
async fn schedule(
    State(state): State<MailState>,
    caller: Caller,
    headers: HeaderMap,
    body: Bytes,
) -> Response {
    let input = validate(&headers, &body, |issues, object| {
        let account = issues.text(object, "accountId", Presence::Required, Some(1), None);
        let to = emails(issues, object, "to", Presence::Required, Some(1));
        let cc = emails(issues, object, "cc", Presence::Optional, None);
        let bcc = emails(issues, object, "bcc", Presence::Optional, None);
        let subject = issues.text(object, "subject", Presence::Optional, None, None);
        let text = issues.text(object, "body", Presence::Optional, None, None);
        let html = issues.text(object, "htmlBody", Presence::Optional, None, None);
        let reply_to = issues.text_with(object, "replyTo", Presence::Optional, EMAIL);
        issues.choice(
            object,
            "importance",
            Presence::Optional,
            &["low", "normal", "high"],
        );
        let ids = issues.list(
            object,
            "attachmentIds",
            Presence::Optional,
            None,
            None,
            |issues, item| issues.item_text(item, Text::default()),
        );
        let files = attachments(issues, object);
        let scheduled_for = issues.text_with(
            object,
            "scheduledFor",
            Presence::Required,
            Text {
                format: Some(Format::Datetime),
                ..Text::default()
            },
        );
        let in_reply_to = issues.text(object, "inReplyTo", Presence::Optional, None, None);
        let from_address = issues.text_with(object, "fromAddress", Presence::Nullish, EMAIL);
        let references = issues.list(
            object,
            "references",
            Presence::Optional,
            None,
            None,
            |issues, item| issues.item_text(item, Text::default()),
        );
        ScheduleInput {
            account_id: account.into_option().unwrap_or_default(),
            send: SendInput {
                to: to.unwrap_or_default(),
                cc,
                bcc,
                subject: optional_text(subject),
                body: optional_text(text),
                html_body: optional_text(html),
                reply_to: optional_text(reply_to),
                in_reply_to: optional_text(in_reply_to),
                references: references.into_option(),
                attachments: files,
                idempotency_key: None,
                from_address: optional_text(from_address),
            },
            attachment_ids: ids.into_option().unwrap_or_default(),
            scheduled_for: scheduled_for.into_option().unwrap_or_default(),
        }
    });
    let data = match input {
        Ok(data) => data,
        Err(error) => return error.respond(""),
    };
    let org = match caller.org() {
        Ok(org) => org.to_owned(),
        Err(error) => return error.into_response(),
    };
    match check_account_access(&caller.db, &data.account_id, &caller.user_id).await {
        Ok(true) => {}
        Ok(false) => return MailError::forbidden(NO_ACCESS).respond(""),
        Err(error) => return unhandled(error.into()),
    }
    let result = async {
        let at = parse_iso(&data.scheduled_for).unwrap_or_default();
        assert_window(at)?;
        let Some(runs) = caller.bindings.scheduled_runs(&state) else {
            return Err(workflow_missing());
        };
        let account: Option<(String, Option<String>, MailProvider, Option<String>)> =
            mail_accounts::Entity::find_by_id(data.account_id.clone())
                .select_only()
                .columns([
                    mail_accounts::Column::Email,
                    mail_accounts::Column::DisplayName,
                    mail_accounts::Column::Provider,
                    mail_accounts::Column::RefreshToken,
                ])
                .filter(mail_accounts::Column::DeletedAt.is_null())
                .into_tuple()
                .one(&orm(&caller.db))
                .await?;
        let Some((email, display_name, provider, refresh_token)) = account else {
            return Err(scheduled_error(
                "ACCOUNT_NOT_FOUND",
                "Mail account not found",
            ));
        };
        // Sending as an email group: the same rules as a send, checked now
        // and again at the send time. The message is then the group's.
        let send_as = match resolve_send_as(
            &caller.db,
            &data.account_id,
            &email,
            data.send.from_address.as_deref(),
        )
        .await
        {
            Ok(send_as) => send_as,
            Err(SendError::Mail { code, message, .. }) => {
                return Err(scheduled_error(&code, &message));
            }
            Err(SendError::Internal(message)) => {
                return Err(MailError::from(sea_orm::DbErr::Custom(message)));
            }
        };
        let as_group = send_as.is_some();
        let (email, display_name) = match send_as {
            Some(group) => (group.email, Some(group.name)),
            None => (email, display_name),
        };
        // Refuse now what the delivery would refuse later: the sender's
        // domain must be verified (the user fixes it before the send time).
        // A connected mailbox's provider signs for its own domain.
        let connected = !as_group && is_connected(provider, refresh_token.is_some());
        let ready = if connected {
            Ok(())
        } else {
            ensure_sender_domain_verified(&caller.db, &email).await
        };
        match ready {
            Ok(()) => {}
            Err(SendError::Mail { code, message, .. }) => {
                return Err(scheduled_error(&code, &message));
            }
            Err(SendError::Internal(message)) => {
                return Err(MailError::from(sea_orm::DbErr::Custom(message)));
            }
        }
        let validated = validate_attachments(&state, &caller, &org, &data.send).await?;
        let reparented = movable_attachment_ids(&caller, &data.attachment_ids).await?;

        let message_id = generate_id("msg");
        let smtp = format!("<{message_id}@scheduled.weldsuite.org>");
        let now = utc_now();
        let (html, text) = prepare_body(&data.send);
        let preview = utf16_prefix(
            js_trim(&collapse_whitespace(text.as_deref().unwrap_or_default())),
            200,
        )
        .to_owned();
        let mut from = json!({ "email": email });
        if let Some(name) = display_name {
            from["name"] = Value::String(name);
        }
        // Only a group send keeps its address for the send time; the mailbox
        // goes out from whatever its address is by then.
        if as_group {
            from[SEND_AS_GROUP] = Value::Bool(true);
        }
        let list = |items: &Option<Vec<String>>| {
            items
                .as_ref()
                .map(|v| Value::Array(v.iter().map(|e| json!({ "email": e })).collect()))
        };
        let scheduled_iso = iso_ms(at);
        mail_messages::Entity::insert(mail_messages::ActiveModel {
            id: Set(message_id.clone()),
            account_id: Set(data.account_id.clone()),
            message_id: Set(smtp.clone()),
            thread_id: Set(Some(smtp.clone())),
            from: Set(from),
            to: Set(list(&Some(data.send.to.clone())).unwrap_or_default()),
            cc: Set(list(&data.send.cc)),
            bcc: Set(list(&data.send.bcc)),
            reply_to: Set(weldsuite_mail_domain::send::reply_to_json(
                data.send.reply_to.as_deref(),
            )),
            subject: Set(Some(
                data.send
                    .subject
                    .clone()
                    .filter(|s| !s.is_empty())
                    .unwrap_or_else(|| "(No subject)".to_owned()),
            )),
            preview: Set(Some(preview)),
            text_body: Set(text),
            html_body: Set(html),
            sent_date: Set(now),
            is_read: Set(true),
            labels: Set(Some(json!(["SENT", "SCHEDULED"]))),
            is_spam: Set(Some(false)),
            is_starred: Set(Some(false)),
            is_important: Set(Some(false)),
            is_trash: Set(Some(false)),
            in_reply_to: Set(data.send.in_reply_to.clone()),
            references: Set(data.send.references.as_ref().map(|r| json!(r))),
            is_reply: Set(Some(
                data.send
                    .in_reply_to
                    .as_deref()
                    .is_some_and(|s| !s.is_empty()),
            )),
            send_status: Set(Some("scheduled".to_owned())),
            scheduled_for: Set(Some(ms_timestamp(at))),
            source: Set(Some("sent".to_owned())),
            has_attachments: Set(!validated.is_empty()),
            attachment_count: Set(Some(i32::try_from(validated.len()).unwrap_or(i32::MAX))),
            created_at: Set(now),
            updated_at: Set(now),
            ..Default::default()
        })
        .exec_without_returning(&orm(&caller.db))
        .await?;
        for (filename, content_type, size, key) in &validated {
            mail_attachments::Entity::insert(mail_attachments::ActiveModel {
                id: Set(generate_id("attach")),
                message_id: Set(message_id.clone()),
                file_name: Set(filename.clone()),
                content_type: Set(Some(
                    content_type
                        .clone()
                        .unwrap_or_else(|| "application/octet-stream".to_owned()),
                )),
                // At most `MAX_EMAIL_SIZE_BYTES`.
                size: Set(i32::try_from(*size).unwrap_or(i32::MAX)),
                storage_path: Set(Some(key.clone())),
                is_inline: Set(Some(false)),
                created_at: Set(now),
                updated_at: Set(now),
                ..Default::default()
            })
            .exec_without_returning(&orm(&caller.db))
            .await?;
        }
        if !reparented.is_empty() {
            mail_attachments::Entity::update_many()
                .col_expr(
                    mail_attachments::Column::MessageId,
                    Expr::value(message_id.clone()),
                )
                .col_expr(mail_attachments::Column::UpdatedAt, Expr::value(now))
                .filter(mail_attachments::Column::Id.is_in(reparented))
                .filter(mail_attachments::Column::DeletedAt.is_null())
                .exec(&orm(&caller.db))
                .await?;
            refresh_count(&caller.db, &message_id, now).await?;
        }
        let params = run_params(
            &org,
            &caller.user_id,
            &message_id,
            &data.account_id,
            &scheduled_iso,
        );
        let run = match runs.create(&message_id, &params).await {
            Ok(run) => run,
            Err(error) => {
                tracing::error!("[mail-scheduled] could not start the run: {error}");
                // Nothing would ever send it: it must not stay in Scheduled.
                apply_scheduled_patch(
                    &caller.db,
                    &message_id,
                    ScheduledPatch {
                        send_status: Some("cancelled"),
                        soft_delete: true,
                        ..ScheduledPatch::default()
                    },
                )
                .await?;
                return Err(MailError::api(
                    ApiError::internal().with_message("Failed to schedule email"),
                ));
            }
        };
        apply_scheduled_patch(
            &caller.db,
            &message_id,
            ScheduledPatch {
                trigger_run_id: Some(Some(run.clone())),
                ..ScheduledPatch::default()
            },
        )
        .await?;
        let event = email_event_data(
            &caller,
            &data.account_id,
            json!({
                "id": message_id,
                "accountId": data.account_id,
                "subject": data.send.subject,
                "from": null,
                "to": data.send.to,
            }),
        )
        .await;
        caller.publish(&state, EMAIL_EMAIL_SCHEDULED, &message_id, &event);
        Ok(Created(json!({
            "messageId": message_id,
            "smtpMessageId": smtp,
            "scheduledFor": scheduled_iso,
            "triggerRunId": run,
        }))
        .into_response())
    }
    .await;
    answer(result, "Failed to schedule email")
}

/// The message's mailbox and the caller's access to it; outside the route's
/// try/catch only where TypeScript has it there.
async fn reach(caller: &Caller, id: &str) -> MailResult<String> {
    let Some(account) = message_account_id(&caller.db, id).await? else {
        return Err(MailError::not_found("Scheduled message", Some(id)));
    };
    if !check_account_access(&caller.db, &account, &caller.user_id).await? {
        return Err(MailError::forbidden(NO_ACCESS));
    }
    Ok(account)
}

/// The refusal while a scheduled message goes out: a second Send now, or a
/// cancel or reschedule that comes too late.
fn being_sent() -> MailError {
    scheduled_error("ALREADY_SENDING", "This email is already being sent")
}

/// The scheduled row, or `MESSAGE_NOT_FOUND` / `NOT_SCHEDULED` /
/// `ALREADY_SENDING`.
async fn scheduled_row(caller: &Caller, id: &str) -> MailResult<crate::scheduled::ScheduledRow> {
    let Some(message) = load_scheduled(&caller.db, id).await? else {
        return Err(scheduled_error("MESSAGE_NOT_FOUND", "Message not found"));
    };
    if message.send_status.as_deref() != Some("scheduled") {
        return Err(scheduled_error(
            "NOT_SCHEDULED",
            "Message is not in scheduled state",
        ));
    }
    if is_being_sent(message.trigger_run_id.as_deref(), now_millis()) {
        return Err(being_sent());
    }
    Ok(message)
}

/// `terminateWorkflow(env, instanceId)`.
async fn terminate(runs: Option<&Arc<dyn ScheduledRuns>>, run: Option<&str>) {
    if let (Some(runs), Some(run)) = (runs, delivery_run(run)) {
        runs.terminate(run).await;
    }
}

/// `POST /:messageId/cancel` (`cancelScheduled`).
async fn cancel(
    State(state): State<MailState>,
    caller: Caller,
    Path(id): Path<String>,
) -> Response {
    let result = async {
        reach(&caller, &id).await?;
        let message = scheduled_row(&caller, &id).await?;
        let runs = caller.bindings.scheduled_runs(&state);
        terminate(runs.as_ref(), message.trigger_run_id.as_deref()).await;
        apply_scheduled_patch(
            &caller.db,
            &id,
            ScheduledPatch {
                send_status: Some("cancelled"),
                scheduled_for: Some(None),
                trigger_run_id: Some(None),
                soft_delete: true,
                ..ScheduledPatch::default()
            },
        )
        .await?;
        weldsuite_mail_domain::purge::mark_mail_purge_due(
            caller.bindings.master(&state).as_ref(),
            &caller.workspace_id,
            time::OffsetDateTime::now_utc(),
        )
        .await;
        caller.publish(
            &state,
            EMAIL_DELETED,
            &id,
            &json!({ "id": id, "accountId": "", "subject": null, "from": null, "to": null }),
        );
        Ok(Data(json!({ "id": id })).into_response())
    }
    .await;
    answer(result, "Failed to cancel scheduled email")
}

/// `POST /:messageId/reschedule` (`rescheduleScheduled`).
async fn reschedule(
    State(state): State<MailState>,
    caller: Caller,
    Path(id): Path<String>,
    headers: HeaderMap,
    body: Bytes,
) -> Response {
    let when = validate(&headers, &body, |issues, object| {
        issues
            .text_with(
                object,
                "scheduledFor",
                Presence::Required,
                Text {
                    format: Some(Format::Datetime),
                    ..Text::default()
                },
            )
            .into_option()
            .unwrap_or_default()
    });
    let when = match when {
        Ok(when) => when,
        Err(error) => return error.respond(""),
    };
    let org = match caller.org() {
        Ok(org) => org.to_owned(),
        Err(error) => return error.into_response(),
    };
    if let Err(error) = reach(&caller, &id).await {
        return match error {
            MailError::Database(error) => unhandled(error.into()),
            error @ MailError::Response(_) => error.respond(""),
        };
    }
    let result = async {
        let at = parse_iso(&when).unwrap_or_default();
        assert_window(at)?;
        let Some(runs) = caller.bindings.scheduled_runs(&state) else {
            return Err(workflow_missing());
        };
        let message = scheduled_row(&caller, &id).await?;
        terminate(Some(&runs), message.trigger_run_id.as_deref()).await;
        let instance = format!("{id}-r{}", now_millis());
        let scheduled_iso = iso_ms(at);
        let params = run_params(
            &org,
            &caller.user_id,
            &id,
            &message.account_id,
            &scheduled_iso,
        );
        let run = runs.create(&instance, &params).await.map_err(|error| {
            tracing::error!("[mail-scheduled] could not start the run: {error}");
            MailError::api(ApiError::internal().with_message("Failed to reschedule email"))
        })?;
        apply_scheduled_patch(
            &caller.db,
            &id,
            ScheduledPatch {
                scheduled_for: Some(Some(scheduled_iso.clone())),
                send_status: Some("scheduled"),
                trigger_run_id: Some(Some(run.clone())),
                ..ScheduledPatch::default()
            },
        )
        .await?;
        Ok(Data(json!({ "scheduledFor": scheduled_iso, "triggerRunId": run })).into_response())
    }
    .await;
    answer(result, "Failed to reschedule email")
}

/// `restoreSchedule`: a fresh run at the original time, or a minute from now.
/// Without one the message keeps the run it had.
async fn restore_schedule(
    caller: &Caller,
    runs: Option<&Arc<dyn ScheduledRuns>>,
    org: &str,
    message: &crate::scheduled::ScheduledRow,
) {
    let Some(runs) = runs else {
        release(caller, message).await;
        return;
    };
    let original = message
        .scheduled_for
        .as_deref()
        .and_then(parse_iso)
        .unwrap_or(0);
    let at = iso_ms(original.max(now_millis() + 60_000));
    let instance = format!("{}-n{}", message.id, now_millis());
    let params = run_params(org, &caller.user_id, &message.id, &message.account_id, &at);
    let restored = async {
        let run = runs.create(&instance, &params).await?;
        apply_scheduled_patch(
            &caller.db,
            &message.id,
            ScheduledPatch {
                scheduled_for: Some(Some(at.clone())),
                trigger_run_id: Some(Some(run)),
                ..ScheduledPatch::default()
            },
        )
        .await
        .map_err(|error| error.to_string())?;
        Ok::<(), String>(())
    };
    if let Err(error) = restored.await {
        tracing::error!(
            "[mail-scheduled] could not restore the schedule after a failed send-now: {error}"
        );
        release(caller, message).await;
    }
}

/// Take back the claim of a Send now that failed: the message is scheduled as
/// it was.
async fn release(caller: &Caller, message: &crate::scheduled::ScheduledRow) {
    let patch = ScheduledPatch {
        trigger_run_id: Some(message.trigger_run_id.clone()),
        ..ScheduledPatch::default()
    };
    if let Err(error) = apply_scheduled_patch(&caller.db, &message.id, patch).await {
        tracing::error!(%error, "[mail-scheduled] could not release a failed send-now");
    }
}

/// `POST /:messageId/send-now` (`sendScheduledNow`).
async fn send_now(
    State(state): State<MailState>,
    caller: Caller,
    doh: Option<Extension<RequestDoh>>,
    Path(id): Path<String>,
) -> Response {
    let org = match caller.org() {
        Ok(org) => org.to_owned(),
        Err(error) => return error.into_response(),
    };
    if let Err(error) = reach(&caller, &id).await {
        return match error {
            MailError::Database(error) => unhandled(error.into()),
            error @ MailError::Response(_) => error.respond(""),
        };
    }
    let doh = doh
        .map(|d| Arc::clone(&d.0.0))
        .or_else(|| state.doh.clone());
    let context = SendContext::new(&state, &caller, doh);
    let message = match scheduled_row(&caller, &id).await {
        Ok(message) => message,
        Err(error) => return error.respond("Failed to send email immediately"),
    };
    match claim(&caller.db, &message, Sending::Now).await {
        Ok(true) => {}
        Ok(false) => return being_sent().respond("Failed to send email immediately"),
        Err(error) => {
            return MailError::Database(error).respond("Failed to send email immediately");
        }
    }
    let runs = caller.bindings.scheduled_runs(&state);
    terminate(runs.as_ref(), message.trigger_run_id.as_deref()).await;
    let crm_access = caller.crm_access();
    match deliver(
        &context.deps(&caller),
        &org,
        &caller.user_id,
        &message,
        &crm_access,
    )
    .await
    {
        Ok(result) => {
            caller.publish(
                &state,
                EMAIL_EMAIL_SENT,
                &id,
                &json!({ "id": id, "accountId": "", "subject": null, "from": null, "to": null }),
            );
            Data(json!({ "id": id, "externalMessageId": result.external_message_id }))
                .into_response()
        }
        Err(error) => {
            let partial =
                matches!(&error, SendError::Mail { code, .. } if code == "PARTIALLY_SENT");
            if !partial {
                restore_schedule(&caller, runs.as_ref(), &org, &message).await;
            }
            send_error_response(
                error,
                "Scheduled message",
                Some(&id),
                "Failed to send email immediately",
            )
        }
    }
}
