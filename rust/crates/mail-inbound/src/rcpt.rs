//! The `RCPT TO` check Haraka asks `weldsuite serve` for (MAIL-010):
//! `POST /internal/mail-inbound/recipients` with `{ "address": "…" }` and
//! `Authorization: Bearer <MAIL_INBOUND_SECRET>`.
//!
//! | Answer | Haraka replies |
//! |---|---|
//! | 200 `{ "accept": true, "match": "exact" \| "catch-all" \| "extra" }` | 250 |
//! | 404 `{ "accept": false }` | 550 5.1.1 |
//! | 507 `{ "accept": false, "reason": "MAILBOX_FULL" }` | 452 4.2.2 |
//! | 503 (lookup failed, or no secret configured), 401 | 451 |
//!
//! `extra` is an address another module receives through this MX and the
//! registry does not hold ([`ExtraRecipients`]): WeldReach's reply domain.
//!
//! 507 is a mailbox whose storage has been full for too long
//! ([`MailboxFull`]). Like every other answer it defers the message: the
//! sender's server tries again, and tells the sender when it gives up.

use std::sync::Arc;

use axum::Router;
use axum::body::Bytes;
use axum::extract::State;
use axum::http::{HeaderMap, StatusCode};
use axum::response::{IntoResponse, Response};
use axum::routing::post;
use serde_json::{Value, json};
use weldsuite_db::PgPool;

use crate::recipients::lookup_recipient;

/// Addresses another module receives through this MX (WeldReach's
/// `reply+<token>@REACH_INBOUND_DOMAIN`): `Ok(true)` accepts one the
/// registry does not hold; an error defers it (451).
pub type ExtraRecipients =
    Arc<dyn Fn(String) -> weldsuite_ports::BoxFuture<'static, Result<bool, String>> + Send + Sync>;

/// Whether new mail for a workspace (`workspaces.id`) is deferred because its
/// storage is full. An error accepts the message: a check that fails never
/// holds up mail.
pub type MailboxFull =
    Arc<dyn Fn(String) -> weldsuite_ports::BoxFuture<'static, Result<bool, String>> + Send + Sync>;

#[derive(Clone)]
struct RcptState {
    master: PgPool,
    secret: Option<Arc<str>>,
    extra: Option<ExtraRecipients>,
    full: Option<MailboxFull>,
}

impl RcptState {
    /// Whether every workspace the address delivers to is full: as long as
    /// one of them has room, the message is taken.
    async fn mailbox_full(&self, workspaces: Vec<String>) -> bool {
        let Some(full) = &self.full else {
            return false;
        };
        for workspace in workspaces {
            match full(workspace).await {
                Ok(true) => {}
                Ok(false) => return false,
                Err(error) => {
                    tracing::error!(error, "[MailInbound] storage check failed, accepting");
                    return false;
                }
            }
        }
        true
    }
}

fn not_found() -> Response {
    (
        StatusCode::NOT_FOUND,
        axum::Json(json!({ "accept": false })),
    )
        .into_response()
}

fn lookup_failed(err: &dyn std::fmt::Display) -> Response {
    tracing::error!(error = %err, "[MailInbound] recipient lookup failed");
    error(
        StatusCode::SERVICE_UNAVAILABLE,
        "LOOKUP_FAILED",
        "Recipient lookup failed",
    )
}

/// Equal in time independent of where they differ.
fn same(a: &[u8], b: &[u8]) -> bool {
    if a.len() != b.len() {
        return false;
    }
    a.iter().zip(b).fold(0u8, |acc, (x, y)| acc | (x ^ y)) == 0
}

fn error(status: StatusCode, code: &str, message: &str) -> Response {
    (
        status,
        axum::Json(json!({ "error": { "code": code, "message": message } })),
    )
        .into_response()
}

async fn recipients(State(state): State<RcptState>, headers: HeaderMap, body: Bytes) -> Response {
    let Some(secret) = &state.secret else {
        return error(
            StatusCode::SERVICE_UNAVAILABLE,
            "NOT_CONFIGURED",
            "MAIL_INBOUND_SECRET is not set",
        );
    };
    let presented = headers
        .get("authorization")
        .and_then(|v| v.to_str().ok())
        .and_then(|v| v.strip_prefix("Bearer "))
        .unwrap_or_default();
    if !same(presented.as_bytes(), secret.as_bytes()) {
        return error(StatusCode::UNAUTHORIZED, "UNAUTHORIZED", "Invalid secret");
    }
    let address = serde_json::from_slice::<Value>(&body)
        .ok()
        .and_then(|v| v["address"].as_str().map(str::to_owned))
        .filter(|a| a.contains('@'));
    let Some(address) = address else {
        return error(
            StatusCode::BAD_REQUEST,
            "VALIDATION_ERROR",
            "address is required",
        );
    };
    match lookup_recipient(&state.master, &address).await {
        Ok(Some(recipient)) => {
            if state.mailbox_full(recipient.workspaces).await {
                return (
                    StatusCode::INSUFFICIENT_STORAGE,
                    axum::Json(json!({ "accept": false, "reason": "MAILBOX_FULL" })),
                )
                    .into_response();
            }
            let matched = recipient.matched.as_str();
            axum::Json(json!({ "accept": true, "match": matched })).into_response()
        }
        Ok(None) => match &state.extra {
            Some(extra) => match extra(address).await {
                Ok(true) => axum::Json(json!({ "accept": true, "match": "extra" })).into_response(),
                Ok(false) => not_found(),
                Err(err) => lookup_failed(&err),
            },
            None => not_found(),
        },
        Err(err) => lookup_failed(&err),
    }
}

/// The routes, relative to `/internal/mail-inbound`. `secret` is
/// `MAIL_INBOUND_SECRET`; without it every call is refused (503).
pub fn router<S>(master: PgPool, secret: Option<String>) -> Router<S>
where
    S: Clone + Send + Sync + 'static,
{
    router_with(master, secret, None, None)
}

/// [`router`], also accepting the `extra` addresses and deferring mail for
/// the workspaces that are `full`.
pub fn router_with<S>(
    master: PgPool,
    secret: Option<String>,
    extra: Option<ExtraRecipients>,
    full: Option<MailboxFull>,
) -> Router<S>
where
    S: Clone + Send + Sync + 'static,
{
    Router::new()
        .route("/recipients", post(recipients))
        .with_state(RcptState {
            master,
            secret: secret.filter(|s| !s.is_empty()).map(Arc::from),
            extra,
            full,
        })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn compares_in_constant_time() {
        assert!(same(b"abc", b"abc"));
        assert!(!same(b"abc", b"abd"));
        assert!(!same(b"abc", b"ab"));
    }
}
