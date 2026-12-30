//! `/api/push-tokens` (`app-api/src/routes/push-tokens`,
//! `services/push-tokens.ts`): the caller's mobile push tokens in
//! `device_tokens`, keyed by `(user, device, app)`. No permission: device
//! plumbing for every signed-in member, and no entity events.
//!
//! - `GET /`: the caller's active tokens, masked to their last 12 characters.
//! - `POST /`: register (re-activates a deactivated token). Token types:
//!   `apns` and `fcm` (the native apps), and the call tokens `voip` and
//!   `fcm_call` (`<deviceId>:call`). Without a `tokenType`, an iOS device is
//!   `apns` and every other one `fcm`. The retired Expo types (`expo`,
//!   `expo_call`) are refused with a validation error; rows of those types
//!   already stored stay, and the push code ignores them.
//! - `POST /test`: send a test push to the caller's WeldChat devices: the
//!   native apps' `apns` and `fcm` tokens straight to Apple and Google
//!   (`weldsuite_notifications::send_native_alert`), deactivating the tokens
//!   they call invalid. Call tokens and tokens of any other type get none.
//! - `POST /shown`: of the notifications a phone still shows, the ones read
//!   since. The push that takes them away doesn't reach every phone.
//! - `DELETE /?deviceId=`: deactivate a device's push and call tokens.
//!
//! The senders use the request's [`OutboundHttp`] when it brings one
//! (conformance), else the server's native push client and keys
//! (`weldsuite_notifications::set_native_push`); a sender without its key
//! answers its tokens as not configured and leaves them active.

use std::sync::Arc;

use axum::body::Bytes;
use axum::extract::RawQuery;
use axum::response::{IntoResponse, Response};
use axum::routing::{get, post};
use axum::{Extension, Router};
use http::HeaderMap;
use sea_orm::ActiveValue::Set;
use sea_orm::sea_query::{Expr, OnConflict};
use sea_orm::{ColumnTrait, DbErr, EntityTrait, FromQueryResult, QueryFilter, QuerySelect};
use serde_json::{Map, Value, json};
use time::PrimitiveDateTime;
use weldsuite_db::{PgPool, orm, utc_now};
use weldsuite_kit::validation::{Presence, Text};
use weldsuite_kit::{ApiError, Data, generate_id};
use weldsuite_notifications::{
    NativeAlert, NativeOutcome, is_native_token_type, send_native_alert,
};
use weldsuite_permissions::{PermissionGate, PermissionQueries};
use weldsuite_ports::OutboundHttp;
use weldsuite_schema::tenant::device_tokens as tokens;

use crate::{Caller, CoreTeamState, TeamError, TeamResult, answer, validate, validate_query};

pub(crate) fn router<Q>(_gate: &Arc<PermissionGate<Q>>) -> Router<CoreTeamState>
where
    Q: PermissionQueries + 'static,
{
    Router::new()
        .route("/", get(list).post(register).delete(unregister))
        .route("/test", post(test))
        .route("/shown", post(shown))
}

/// `@weldsuite/notifications`' `CALL_DEVICE_SUFFIX`.
const CALL_DEVICE_SUFFIX: &str = ":call";
/// What `tokenType` may be. The call tokens
/// (`weldsuite_notifications::CALL_TOKEN_TYPES`) ring a phone and are never
/// for ordinary pushes.
const TOKEN_TYPES: [&str; 4] = ["fcm", "apns", "voip", "fcm_call"];
const TEST_TITLE: &str = "WeldChat test";
const TEST_BODY: &str = "If you see this, push delivery works.";

// ── GET / ───────────────────────────────────────────────────────────────────

/// A `timestamp` as the route's `Date` serializes: `toISOString()`.
fn js_date(at: Option<PrimitiveDateTime>) -> Value {
    weldsuite_schema::js::timestamp::option::serialize(&at, serde_json::value::Serializer)
        .unwrap_or(Value::Null)
}

/// A listed token's columns.
#[derive(Debug, FromQueryResult)]
struct TokenRow {
    device_id: String,
    platform: String,
    app_code: String,
    token: String,
    last_used_at: Option<PrimitiveDateTime>,
    updated_at: PrimitiveDateTime,
}

async fn list(caller: Caller) -> Response {
    let rows: Result<Vec<TokenRow>, DbErr> = tokens::Entity::find()
        .select_only()
        .columns([
            tokens::Column::DeviceId,
            tokens::Column::Platform,
            tokens::Column::AppCode,
            tokens::Column::Token,
            tokens::Column::LastUsedAt,
            tokens::Column::UpdatedAt,
        ])
        .filter(tokens::Column::UserId.eq(&caller.user_id))
        .filter(tokens::Column::IsActive.is_null())
        .into_model()
        .all(&orm(&caller.db))
        .await;
    match rows {
        Ok(rows) => {
            let tokens: Vec<Value> = rows
                .into_iter()
                .map(|row| {
                    // Masked, so screenshots never carry a whole token.
                    let units: Vec<u16> = row.token.encode_utf16().collect();
                    let start = units.len().saturating_sub(12);
                    let suffix = String::from_utf16_lossy(&units[start..]);
                    json!({
                        "deviceId": row.device_id,
                        "platform": row.platform,
                        "appCode": row.app_code,
                        "tokenSuffix": suffix,
                        "lastUsedAt": js_date(row.last_used_at),
                        "updatedAt": js_date(Some(row.updated_at)),
                    })
                })
                .collect();
            Data(Value::Array(tokens)).into_response()
        }
        Err(error) => TeamError::internal("Failed to list push tokens", error).respond(),
    }
}

// ── POST / ──────────────────────────────────────────────────────────────────

struct Registration {
    token: String,
    platform: String,
    device_id: String,
    token_type: String,
    app_code: String,
    device_model: Option<String>,
    os_version: Option<String>,
    app_version: Option<String>,
}

async fn register(caller: Caller, headers: HeaderMap, body: Bytes) -> Response {
    answer(
        async {
            let mut input = validate(&headers, &body, |issues, fields| Registration {
                token: issues
                    .string(fields, "token", true, Some(1), None)
                    .unwrap_or_default(),
                platform: issues
                    .one_of(fields, "platform", &["ios", "android", "web"])
                    .unwrap_or_default(),
                device_id: issues
                    .string(fields, "deviceId", true, Some(1), None)
                    .unwrap_or_default(),
                token_type: issues
                    .choice(fields, "tokenType", Presence::Optional, &TOKEN_TYPES)
                    .into_option()
                    .unwrap_or_default(),
                app_code: issues
                    .string(fields, "appCode", false, Some(1), None)
                    .unwrap_or_else(|| "weldsuite".to_owned()),
                device_model: issues.string(fields, "deviceModel", false, None, None),
                os_version: issues.string(fields, "osVersion", false, None, None),
                app_version: issues.string(fields, "appVersion", false, None, None),
            })?;
            if input.token_type.is_empty() {
                default_token_type(&input.platform).clone_into(&mut input.token_type);
            }
            register_token(&caller.db, &caller.user_id, &input)
                .await
                .map_err(|error| TeamError::internal("Failed to register push token", error))?;
            Ok(Data(json!({
                "deviceId": input.device_id,
                "platform": input.platform,
                "registered": true,
            }))
            .into_response())
        }
        .await,
    )
}

/// The type of a token sent without one: the native app's own.
fn default_token_type(platform: &str) -> &'static str {
    if platform == "ios" { "apns" } else { "fcm" }
}

/// `registerPushToken`: upsert on `(user, device, app)`; the optional device
/// details a re-registration leaves out stay as they were.
async fn register_token(db: &PgPool, user_id: &str, input: &Registration) -> Result<(), DbErr> {
    let stamp = utc_now();
    // `coalesce($detail, device_tokens.detail)`: a detail the registration
    // sent replaces the stored one.
    let details = [
        (tokens::Column::DeviceModel, &input.device_model),
        (tokens::Column::OsVersion, &input.os_version),
        (tokens::Column::AppVersion, &input.app_version),
    ]
    .into_iter()
    .filter(|(_, value)| value.is_some())
    .map(|(column, _)| column);
    let mut written = vec![
        tokens::Column::Token,
        tokens::Column::TokenType,
        tokens::Column::Platform,
    ];
    written.extend(details);
    written.extend([
        tokens::Column::IsActive,
        tokens::Column::LastUsedAt,
        tokens::Column::UpdatedAt,
    ]);
    tokens::Entity::insert(tokens::ActiveModel {
        id: Set(generate_id("dt")),
        user_id: Set(user_id.to_owned()),
        device_id: Set(input.device_id.clone()),
        platform: Set(input.platform.clone()),
        token: Set(input.token.clone()),
        token_type: Set(input.token_type.clone()),
        app_code: Set(input.app_code.clone()),
        device_model: Set(input.device_model.clone()),
        os_version: Set(input.os_version.clone()),
        app_version: Set(input.app_version.clone()),
        is_active: Set(None),
        last_used_at: Set(Some(stamp)),
        created_at: Set(stamp),
        updated_at: Set(stamp),
    })
    .on_conflict(
        OnConflict::columns([
            tokens::Column::UserId,
            tokens::Column::DeviceId,
            tokens::Column::AppCode,
        ])
        .update_columns(written)
        .to_owned(),
    )
    .exec_without_returning(&orm(db))
    .await?;
    Ok(())
}

// ── POST /shown ─────────────────────────────────────────────────────────────

/// The most notifications one call asks about; a phone shows far fewer.
const MAX_SHOWN: usize = 200;

async fn shown(caller: Caller, headers: HeaderMap, body: Bytes) -> Response {
    answer(
        async {
            let ids = validate(&headers, &body, |issues, fields| {
                issues
                    .list(
                        fields,
                        "notificationIds",
                        Presence::Required,
                        None,
                        Some(MAX_SHOWN),
                        |issues, item| issues.item_text(item, Text::default()),
                    )
                    .into_option()
                    .unwrap_or_default()
            })?;
            let read = weldsuite_notifications::read_among(&caller.db, &caller.user_id, &ids)
                .await
                .map_err(|error| TeamError::internal("Failed to look up notifications", error))?;
            Ok(Data(json!({ "readIds": read })).into_response())
        }
        .await,
    )
}

// ── DELETE /?deviceId= ──────────────────────────────────────────────────────

async fn unregister(caller: Caller, RawQuery(query): RawQuery) -> Response {
    answer(
        async {
            let device_id = validate_query(query.as_deref(), |issues, values| {
                issues
                    .string(values, "deviceId", true, Some(1), None)
                    .unwrap_or_default()
            })?;
            let stamp = utc_now();
            tokens::Entity::update_many()
                .col_expr(tokens::Column::IsActive, Expr::value(stamp))
                .col_expr(tokens::Column::UpdatedAt, Expr::value(stamp))
                .filter(tokens::Column::UserId.eq(&caller.user_id))
                .filter(tokens::Column::DeviceId.is_in([
                    device_id.clone(),
                    format!("{device_id}{CALL_DEVICE_SUFFIX}"),
                ]))
                .exec(&orm(&caller.db))
                .await
                .map_err(|error| TeamError::internal("Failed to unregister push token", error))?;
            Ok(Data(json!({ "deviceId": device_id, "unregistered": true })).into_response())
        }
        .await,
    )
}

// ── POST /test ──────────────────────────────────────────────────────────────

async fn test(caller: Caller, http: Option<Extension<OutboundHttp>>) -> Response {
    let http = http.map(|Extension(http)| http);
    answer(send_test(&caller, http.as_ref()).await)
}

/// A native app's token: the token, its app code and type.
struct NativeToken {
    token: String,
    app_code: String,
    token_type: String,
}

async fn send_test(caller: &Caller, http: Option<&OutboundHttp>) -> TeamResult<Response> {
    const FAILED: &str = "Failed to send test push";
    let rows: Vec<(String, String, String)> = tokens::Entity::find()
        .select_only()
        .columns([
            tokens::Column::Token,
            tokens::Column::AppCode,
            tokens::Column::TokenType,
        ])
        .filter(tokens::Column::UserId.eq(&caller.user_id))
        .filter(tokens::Column::IsActive.is_null())
        .filter(tokens::Column::AppCode.is_in(["weldchat", "weldsuite"]))
        .into_tuple()
        .all(&orm(&caller.db))
        .await
        .map_err(|error| TeamError::internal(FAILED, error))?;

    // The native apps' tokens go straight to Apple and Google, one by one;
    // call tokens and any other type (the retired Expo ones) get nothing.
    let mut native: Vec<NativeToken> = Vec::new();
    for (token, app_code, token_type) in rows {
        if token.is_empty() || !is_native_token_type(&token_type) {
            continue;
        }
        native.push(NativeToken {
            token,
            app_code,
            token_type,
        });
    }
    if native.is_empty() {
        return Err(TeamError::api(ApiError::bad_request(
            "No active WeldChat push token registered for this account. Open WeldChat, grant notification permission, then try again.",
        )));
    }

    let mut tickets: Vec<Value> = Vec::new();
    let mut invalid: Vec<String> = Vec::new();
    let (native_tickets, native_invalid) = send_native_tests(&native, http).await;
    tickets.extend(native_tickets);
    invalid.extend(native_invalid);

    let invalid: Vec<String> = invalid.into_iter().filter(|t| !t.is_empty()).collect();
    if !invalid.is_empty() {
        let stamp = utc_now();
        tokens::Entity::update_many()
            .col_expr(tokens::Column::IsActive, Expr::value(stamp))
            .col_expr(tokens::Column::UpdatedAt, Expr::value(stamp))
            .filter(tokens::Column::Token.is_in(invalid))
            .exec(&orm(&caller.db))
            .await
            .map_err(|error| TeamError::internal(FAILED, error))?;
    }
    test_answer(&tickets)
}

/// The test push to each native token: its tickets, and the tokens Apple
/// or Google call dead.
async fn send_native_tests(
    native: &[NativeToken],
    http: Option<&OutboundHttp>,
) -> (Vec<Value>, Vec<String>) {
    let data = test_data_map();
    let alert = NativeAlert {
        title: TEST_TITLE,
        body: TEST_BODY,
        thread_id: "weldchat",
        high_priority: true,
        android_channel: Some("chat"),
        data: &data,
        badge: None,
    };
    let mut tickets = Vec::new();
    let mut invalid = Vec::new();
    for device in native {
        let outcome = send_native_alert(
            http,
            &device.token_type,
            &device.token,
            &device.app_code,
            &alert,
        )
        .await;
        tickets.push(native_ticket(&outcome));
        if outcome == NativeOutcome::InvalidToken {
            invalid.push(device.token.clone());
        }
    }
    (tickets, invalid)
}

/// What the test answers: the tickets counted, or 500 with the first
/// failure's reason when none was delivered.
fn test_answer(tickets: &[Value]) -> TeamResult<Response> {
    let ok = tickets.iter().filter(|t| t["status"] == "ok").count();
    let failed: Vec<&Value> = tickets.iter().filter(|t| t["status"] == "error").collect();
    if ok == 0 {
        let first = failed.first().copied().unwrap_or(&Value::Null);
        let message = truthy_text(&first["message"])
            .or_else(|| truthy_text(&first["details"]["error"]))
            .unwrap_or_else(|| "The push service rejected the test push".to_owned());
        return Err(TeamError::api(ApiError::internal().with_message(message)));
    }
    let errors: Vec<Value> = failed
        .iter()
        .map(|t| {
            json!(
                truthy_text(&t["details"]["error"])
                    .or_else(|| truthy_text(&t["message"]))
                    .unwrap_or_else(|| "error".to_owned())
            )
        })
        .collect();
    Ok(Data(json!({ "sent": ok, "failed": failed.len(), "errors": errors })).into_response())
}

/// A non-empty string, as `x || …` keeps it.
fn truthy_text(value: &Value) -> Option<String> {
    value.as_str().filter(|s| !s.is_empty()).map(str::to_owned)
}

/// The test push's data.
fn test_data_map() -> Map<String, Value> {
    let mut data = Map::new();
    data.insert("notificationType".to_owned(), json!("push_test"));
    for key in ["actionUrl", "entityType", "entityId"] {
        data.insert(key.to_owned(), json!(""));
    }
    data
}

/// A native push's outcome as a ticket, so the answer counts and
/// explains them alike.
fn native_ticket(outcome: &NativeOutcome) -> Value {
    match outcome {
        NativeOutcome::Sent => json!({ "status": "ok" }),
        NativeOutcome::InvalidToken => json!({
            "status": "error",
            "message": "The push service no longer knows this device. Re-open the app to re-register.",
            "details": { "error": "DeviceNotRegistered" },
        }),
        NativeOutcome::NotConfigured(what) => json!({
            "status": "error",
            "message": format!("{what} on this server"),
            "details": { "error": "NotConfigured" },
        }),
        NativeOutcome::Failed(reason) => json!({ "status": "error", "message": reason }),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn native_outcomes_read_as_tickets() {
        assert_eq!(native_ticket(&NativeOutcome::Sent)["status"], "ok");
        let dead = native_ticket(&NativeOutcome::InvalidToken);
        assert_eq!(dead["details"]["error"], "DeviceNotRegistered");
        let skipped = native_ticket(&NativeOutcome::NotConfigured(
            "FCM is not configured (FCM_SERVICE_ACCOUNT)",
        ));
        assert_eq!(skipped["status"], "error");
        assert_eq!(
            skipped["message"],
            "FCM is not configured (FCM_SERVICE_ACCOUNT) on this server"
        );
        assert_eq!(
            native_ticket(&NativeOutcome::Failed("FCM HTTP 503".to_owned()))["message"],
            "FCM HTTP 503"
        );
        assert!(TOKEN_TYPES.contains(&"fcm_call"));
        assert!(!TOKEN_TYPES.contains(&"expo") && !TOKEN_TYPES.contains(&"expo_call"));
        assert!(
            weldsuite_notifications::CALL_TOKEN_TYPES
                .iter()
                .all(|kind| TOKEN_TYPES.contains(kind))
        );
    }

    #[test]
    fn a_token_type_is_the_native_apps_own_by_default() {
        assert_eq!(default_token_type("ios"), "apns");
        assert_eq!(default_token_type("android"), "fcm");
        assert_eq!(default_token_type("web"), "fcm");
    }
}
