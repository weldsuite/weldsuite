//! `push-notifications.ts`: the WeldMail app's "new email" push to a
//! member's devices, straight to Apple and Google (ADR EVT-020), with the
//! inbox badge, and dead tokens switched off. Its data names the install it
//! comes from (`server`, `weldsuite_notifications::set_push_server`).
//!
//! Tokens are routed as the notifications' push routes them: the native
//! app's `apns` and `fcm` tokens go to Apple and Google
//! (`weldsuite_notifications::send_native_alert`); call tokens, the retired
//! `expo` and `expo_call` rows and types this server doesn't know get
//! nothing. A native sender without its key leaves its tokens active.

use sea_orm::sea_query::Expr;
use sea_orm::{ColumnTrait, EntityTrait, QueryFilter, QuerySelect};
use serde_json::{Map, Value, json};
use weldsuite_db::{PgPool, orm};
use weldsuite_notifications::{
    NativeAlert, NativeOutcome, is_native_token_type, send_native_alert,
};
use weldsuite_ports::OutboundHttp;
use weldsuite_schema::tenant::device_tokens;

use crate::context::InboundContext;
use crate::parsed::ParsedEmail;
use crate::recipients::RecipientAccount;
use crate::store::{Stored, utf16_prefix};

/// A member's WeldMail tokens the new-email push goes to, as (token, type):
/// the native app's. Call tokens, the retired Expo types and unknown types
/// get no mail push.
fn route_tokens(rows: Vec<(String, String)>) -> Vec<(String, String)> {
    rows.into_iter()
        .filter(|(token, token_type)| !token.is_empty() && is_native_token_type(token_type))
        .collect()
}

/// The new-email alert as the native app gets it: the title,
/// body, data and badge (the unread inbox count), in the `weldmail` thread on
/// Android's `email` channel.
fn native_alert<'a>(
    title: &'a str,
    body: &'a str,
    data: &'a Map<String, Value>,
    badge: Option<i64>,
) -> NativeAlert<'a> {
    NativeAlert {
        title,
        body,
        thread_id: "weldmail",
        high_priority: true,
        android_channel: Some("email"),
        data,
        badge,
    }
}

/// How the native pushes went: how many were sent or failed, and the tokens
/// Apple or Google call dead (never those of a sender without its key).
#[derive(Debug, Default, PartialEq, Eq)]
struct NativeSent {
    sent: usize,
    failed: usize,
    invalid: Vec<String>,
}

async fn send_native_pushes(
    http: Option<&OutboundHttp>,
    native: &[(String, String)],
    alert: &NativeAlert<'_>,
) -> NativeSent {
    let mut result = NativeSent::default();
    for (token, token_type) in native {
        match send_native_alert(http, token_type, token, "weldmail", alert).await {
            NativeOutcome::Sent => result.sent += 1,
            NativeOutcome::InvalidToken => {
                result.failed += 1;
                if !result.invalid.contains(token) {
                    result.invalid.push(token.clone());
                }
            }
            NativeOutcome::NotConfigured(_) => result.failed += 1,
            NativeOutcome::Failed(reason) => {
                result.failed += 1;
                tracing::error!(kind = %token_type, %reason, "[PushNotify] Native push failed");
            }
        }
    }
    result
}

/// `workspaceInboxUnread(db, userId)`: the unread inbox count across the
/// mailboxes the member may open.
async fn inbox_unread(db: &PgPool, user_id: &str) -> Result<i64, sea_orm::DbErr> {
    let accounts = weldsuite_mail_domain::access::accessible_account_ids(db, user_id).await?;
    let stats = weldsuite_mail_domain::messages::message_stats(db, &accounts).await?;
    Ok(stats["inboxUnread"].as_i64().unwrap_or(0))
}

/// `sendNewEmailPushNotification(env, params)`. Failures are logged.
#[allow(clippy::too_many_lines)] // the worker's function, step by step
pub async fn send_new_email_push(
    ctx: &InboundContext,
    account: &RecipientAccount,
    user_id: &str,
    email: &ParsedEmail,
    stored: &Stored,
    preview: &str,
) {
    let result = async {
        let db = ctx.tenants.tenant_db(&account.workspace_id).await?;
        let conn = orm(&db);
        let rows: Vec<(String, String)> = device_tokens::Entity::find()
            .select_only()
            .columns([
                device_tokens::Column::Token,
                device_tokens::Column::TokenType,
            ])
            .filter(device_tokens::Column::UserId.eq(user_id))
            .filter(device_tokens::Column::AppCode.eq("weldmail"))
            .filter(device_tokens::Column::IsActive.is_null())
            .into_tuple()
            .all(&conn)
            .await?;
        let native = route_tokens(rows);
        if native.is_empty() {
            return Ok::<(), Box<dyn std::error::Error + Send + Sync>>(());
        }
        let sender = email
            .from
            .name
            .as_deref()
            .filter(|n| !n.is_empty())
            .unwrap_or(&email.from.email)
            .to_owned();
        let title = format!("New email from {sender}");
        let body = [email.subject.as_str(), preview]
            .into_iter()
            .find(|t| !t.is_empty())
            .unwrap_or("New email received")
            .to_owned();
        let badge = match inbox_unread(&db, user_id).await {
            Ok(count) => Some(count),
            Err(error) => {
                tracing::error!(%error, "[PushNotify] Failed to count unread inbox messages");
                None
            }
        };
        let mut data = Map::new();
        data.insert("type".to_owned(), json!("new_email"));
        data.insert("emailId".to_owned(), json!(stored.message_id));
        data.insert("emailAccountId".to_owned(), json!(account.account_id));
        data.insert("tenantKind".to_owned(), json!("workspace"));
        if let Some(badge) = badge {
            data.insert("inboxUnread".to_owned(), json!(badge.to_string()));
        }
        if !account.clerk_org_id.is_empty() {
            data.insert("clerkOrgId".to_owned(), json!(account.clerk_org_id));
        }
        data.insert("fromName".to_owned(), json!(utf16_prefix(&sender, 80)));
        data.insert(
            "fromEmail".to_owned(),
            json!(utf16_prefix(&email.from.email, 120)),
        );
        data.insert(
            "subject".to_owned(),
            json!(utf16_prefix(&email.subject, 120)),
        );
        data.insert("preview".to_owned(), json!(utf16_prefix(preview, 160)));
        // The install the push comes from, which the app checks before
        // acting on a tap (none on Global).
        if let Some(server) = weldsuite_notifications::push_server() {
            data.insert("server".to_owned(), json!(server));
        }
        let alert = native_alert(&title, &body, &data, badge);
        let native_sent = send_native_pushes(ctx.http.as_ref(), &native, &alert).await;
        tracing::info!(
            user_id,
            ok = native_sent.sent,
            failed = native_sent.failed,
            "[PushNotify] Sent"
        );
        let invalid = native_sent.invalid;
        if !invalid.is_empty() {
            let now = crate::store::timestamp(weldsuite_mail_domain::outbound::clock::now_ms());
            for token in invalid {
                if let Err(error) = device_tokens::Entity::update_many()
                    .col_expr(device_tokens::Column::IsActive, Expr::value(now))
                    .filter(device_tokens::Column::Token.eq(&token))
                    .exec(&conn)
                    .await
                {
                    tracing::error!(%error, "[PushNotify] Failed to deactivate token");
                }
            }
        }
        Ok(())
    }
    .await;
    if let Err(error) = result {
        tracing::error!(%error, user_id, "[PushNotify] Failed to send push");
    }
}

#[cfg(test)]
mod tests {
    use std::sync::{Arc, Mutex, PoisonError};

    use weldsuite_ports::{BoxFuture, DynOutboundHttp, HttpRequest, HttpResponse, PortError};

    use super::*;

    fn rows(pairs: &[(&str, &str)]) -> Vec<(String, String)> {
        pairs
            .iter()
            .map(|(token, kind)| ((*token).to_owned(), (*kind).to_owned()))
            .collect()
    }

    #[test]
    fn tokens_route_like_the_notifications_push() {
        let apns = "ab".repeat(32);
        let routed = route_tokens(rows(&[
            ("ExponentPushToken[phone]", "expo"),
            (&apns, "apns"),
            ("fcm-token", "fcm"),
            ("voip-token", "voip"),
            ("ExponentPushToken[call]", "expo_call"),
            ("fcm-call-token", "fcm_call"),
            ("legacy-token", "legacy"),
            ("", "fcm"),
        ]));
        // The retired Expo types and unknown types get nothing.
        assert_eq!(
            routed,
            vec![
                (apns.clone(), "apns".to_owned()),
                ("fcm-token".to_owned(), "fcm".to_owned()),
            ]
        );
    }

    #[test]
    fn the_native_alert_is_the_new_email_in_the_mail_thread() {
        let mut data = Map::new();
        data.insert("type".to_owned(), json!("new_email"));
        data.insert("inboxUnread".to_owned(), json!("4"));
        let alert = native_alert("New email from Ann", "Lunch?", &data, Some(4));
        assert_eq!(alert.badge, Some(4));
        assert_eq!(alert.title, "New email from Ann");
        assert_eq!(alert.body, "Lunch?");
        assert_eq!(alert.thread_id, "weldmail");
        assert!(alert.high_priority);
        assert_eq!(alert.android_channel, Some("email"));
        assert_eq!(alert.data, &data);
    }

    /// Counts the requests; every one answers 200.
    struct Counter(Mutex<usize>);

    impl DynOutboundHttp for Counter {
        fn send(&self, _request: HttpRequest) -> BoxFuture<'_, Result<HttpResponse, PortError>> {
            *self.0.lock().unwrap_or_else(PoisonError::into_inner) += 1;
            Box::pin(std::future::ready(Ok(HttpResponse::new(
                200,
                b"{}".to_vec(),
            ))))
        }
    }

    #[tokio::test]
    async fn a_native_sender_without_its_key_never_deactivates() {
        // No `set_native_push` in tests: neither APNs nor FCM has a key.
        let counter = Arc::new(Counter(Mutex::new(0)));
        let http = OutboundHttp(counter.clone());
        let data = Map::new();
        let alert = native_alert("New email from Ann", "Lunch?", &data, None);
        let native = vec![
            ("ab".repeat(32), "apns".to_owned()),
            ("fcm-token".to_owned(), "fcm".to_owned()),
        ];
        let sent = send_native_pushes(Some(&http), &native, &alert).await;
        assert_eq!(
            sent,
            NativeSent {
                sent: 0,
                failed: 2,
                invalid: Vec::new(),
            }
        );
        assert_eq!(*counter.0.lock().unwrap_or_else(PoisonError::into_inner), 0);
    }
}
