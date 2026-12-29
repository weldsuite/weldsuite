//! WeldMail's phishing protection (ADR MAIL-021): how strict the workspace's
//! checks on incoming mail are, and "Report phishing".
//!
//! - `GET|PATCH /api/mail-security/settings`: `{ phishingProtection }`, one
//!   of `relaxed`, `standard` and `strict`. Everybody who may read mailboxes
//!   reads it; an admin or owner changes it.
//! - `POST /api/mail-messages/{id}/report-phishing`: the message goes to
//!   Spam, its sender is blocked in the mailbox, and the workspace's other
//!   mailboxes get a warning on the sender's mail. "Not spam" undoes both.

use std::sync::Arc;

use axum::Router;
use axum::body::Bytes;
use axum::extract::{Path, State};
use axum::response::{IntoResponse, Response};
use axum::routing::{get, post};
use http::HeaderMap;
use sea_orm::sea_query::{Expr, ExprTrait as _, Func};
use sea_orm::{ColumnTrait, Condition, EntityTrait, PaginatorTrait, QueryFilter, QuerySelect};
use serde_json::{Value, json};
use time::OffsetDateTime;
use weldsuite_catalogs::entity_events::{EMAIL_UPDATED, MAIL_SECURITY_SETTINGS_UPDATED};
use weldsuite_catalogs::permission_keys::{ACCOUNTS_READ, ACCOUNTS_UPDATE, MESSAGES_UPDATE};
use weldsuite_db::orm;
use weldsuite_kit::Data;
use weldsuite_kit::validation::Presence;
use weldsuite_mail_domain::access::{email_event_data, is_admin_or_owner};
use weldsuite_mail_domain::accounts::{email_domain, verified_domains};
use weldsuite_mail_domain::labels::{SPAM, move_messages_to_location};
use weldsuite_mail_domain::phishing::{
    ProtectionLevel, protection_level, report_sender, set_protection_level,
};
use weldsuite_mail_domain::purge::mark_mail_purge_due;
use weldsuite_mail_domain::sender_rules::block_sender;
use weldsuite_permissions::{PermissionGate, PermissionQueries};
use weldsuite_schema::tenant::enums::MailSecurityStatus;
use weldsuite_schema::tenant::{mail_accounts, mail_messages, workspace_members};

use super::mail_messages::locate_message;
use super::mail_rules::publish_sender_rules;
use crate::util::{MailError, MailResult, answer, validate};
use crate::{Caller, MailState};

pub(crate) fn routes<S, Q>(state: MailState, gate: &Arc<PermissionGate<Q>>) -> Router<S>
where
    S: Clone + Send + Sync + 'static,
    Q: PermissionQueries + 'static,
{
    Router::new()
        .route(
            "/mail-security/settings",
            get(settings).route_layer(gate.require([ACCOUNTS_READ])),
        )
        .route(
            "/mail-security/settings",
            axum::routing::patch(update_settings).route_layer(gate.require([ACCOUNTS_UPDATE])),
        )
        .route(
            "/mail-messages/{id}/report-phishing",
            post(report_phishing).route_layer(gate.require([MESSAGES_UPDATE])),
        )
        .with_state(state)
}

fn settings_json(level: ProtectionLevel) -> Value {
    json!({ "phishingProtection": level.as_str() })
}

/// `GET /mail-security/settings`.
async fn settings(caller: Caller) -> Response {
    let result = async {
        let level = protection_level(&caller.db).await?;
        Ok(Data(settings_json(level)).into_response())
    }
    .await;
    answer(result, "Failed to load the mail security settings")
}

/// `PATCH /mail-security/settings`.
async fn update_settings(
    State(state): State<MailState>,
    caller: Caller,
    headers: HeaderMap,
    body: Bytes,
) -> Response {
    let result = async {
        let level = validate(&headers, &body, |issues, fields| {
            issues
                .choice(
                    fields,
                    "phishingProtection",
                    Presence::Required,
                    &ProtectionLevel::NAMES,
                )
                .into_option()
                .and_then(|name| ProtectionLevel::parse(&name))
                .unwrap_or_default()
        })?;
        if !is_admin_or_owner(&caller.db, &caller.user_id).await? {
            return Err(MailError::forbidden(
                "Only an admin can change the mail security settings",
            ));
        }
        set_protection_level(
            &caller.db,
            level,
            &caller.user_id,
            OffsetDateTime::now_utc(),
        )
        .await?;
        let settings = settings_json(level);
        let mut event = settings.clone();
        event["id"] = json!(caller.workspace_id);
        caller.publish(
            &state,
            MAIL_SECURITY_SETTINGS_UPDATED,
            &caller.workspace_id,
            &event,
        );
        Ok(Data(settings).into_response())
    }
    .await;
    answer(result, "Failed to save the mail security settings")
}

/// The sender a report may be held against. `None` for the workspace's own
/// domains, mailboxes and members, and for mail that failed DMARC: there the
/// address belongs to the person who was impersonated.
async fn sender_to_block(caller: &Caller, id: &str) -> MailResult<Option<String>> {
    let db = orm(&caller.db);
    let row: Option<(Value, Option<MailSecurityStatus>)> =
        mail_messages::Entity::find_by_id(id.to_owned())
            .select_only()
            .columns([
                mail_messages::Column::From,
                mail_messages::Column::DmarcStatus,
            ])
            .into_tuple()
            .one(&db)
            .await?;
    let Some((from, dmarc)) = row else {
        return Ok(None);
    };
    let sender = from["email"]
        .as_str()
        .unwrap_or_default()
        .trim()
        .to_lowercase();
    if !sender.contains('@') || dmarc == Some(MailSecurityStatus::Fail) {
        return Ok(None);
    }
    if !verified_domains(&caller.db, &[email_domain(&sender)])
        .await?
        .is_empty()
    {
        return Ok(None);
    }
    let is_sender = |column: Expr| Expr::from(Func::lower(column)).eq(sender.as_str());
    let mailboxes = mail_accounts::Entity::find()
        .filter(mail_accounts::Column::DeletedAt.is_null())
        .filter(is_sender(Expr::col(mail_accounts::Column::Email)))
        .count(&db)
        .await?;
    let members = workspace_members::Entity::find()
        .filter(
            Condition::all()
                .add(workspace_members::Column::DeletedAt.is_null())
                .add(is_sender(Expr::col(workspace_members::Column::Email))),
        )
        .count(&db)
        .await?;
    Ok((mailboxes + members == 0).then_some(sender))
}

/// `POST /mail-messages/{id}/report-phishing` → `{ id, blockedSender }`,
/// `blockedSender` null when the sender is not to blame
/// ([`sender_to_block`]).
async fn report_phishing(
    State(state): State<MailState>,
    caller: Caller,
    Path(id): Path<String>,
) -> Response {
    let result = async {
        let account = locate_message(&caller, &id, "Message").await?;
        let now = OffsetDateTime::now_utc();
        let sender = sender_to_block(&caller, &id).await?;
        move_messages_to_location(&caller.db, std::slice::from_ref(&id), SPAM, now).await?;
        mark_mail_purge_due(
            caller.bindings.master(&state).as_ref(),
            &caller.workspace_id,
            now,
        )
        .await;
        let event = email_event_data(
            &caller.db,
            json!({ "id": id, "accountId": account, "subject": null, "from": null, "to": null }),
        )
        .await;
        caller.publish(&state, EMAIL_UPDATED, &id, &event);
        if let Some(sender) = &sender {
            let changed = block_sender(&caller.db, &account, sender, now).await?;
            publish_sender_rules(&state, &caller, changed);
            report_sender(&caller.db, sender, &caller.user_id, now).await?;
        }
        Ok(Data(json!({ "id": id, "blockedSender": sender })).into_response())
    }
    .await;
    answer(result, "Failed to report the message")
}
