//! `weld login`'s device-code flow, `/api/cli-auth/*`
//! (`routes/cli-auth/index.ts`, `services/cli-auth.ts`):
//!
//! - `POST /device` (public): a pending session, with the codes;
//! - `POST /token` (public): the CLI polls until the key is minted (once);
//! - `POST /approve` (session + workspace): the platform's `/cli-auth` page
//!   confirms and mints a personal `wsk_` key.
//!
//! Sessions live in the workspace cache for ten minutes. No entity events:
//! credentials are infrastructure, as for API keys.

use std::time::Duration;

use axum::Router;
use axum::body::Bytes;
use axum::extract::State;
use axum::response::{IntoResponse, Response};
use axum::routing::post;
use http::HeaderMap;
use sea_orm::sea_query::Expr;
use sea_orm::{
    ActiveValue::Set, ColumnTrait, Condition, DbErr, EntityTrait, QueryFilter, QuerySelect,
};
use serde_json::{Map, Value, json};
use weldsuite_auth::{StepUp, StepUpGuard};
use weldsuite_db::{PgPool, orm, utc_now};
use weldsuite_kit::id::generate_id;
use weldsuite_kit::{ApiError, Data};
use weldsuite_ports::DynCache;
use weldsuite_schema::master::{api_key_registry, workspaces};
use weldsuite_schema::tenant::api_keys;

use crate::CoreAppsState;
use crate::access::{AppsError, AppsResult, Caller, OrInternal, Public, answer, now_ms, validate};
use crate::bundle_access::encode_uri_component;
use crate::publish::now_tz;
use crate::schemas;
use crate::scopes::{random_hex, sha256_hex};

const CLI_AUTH_TTL_SECONDS: i64 = 600;
const CLI_AUTH_POLL_INTERVAL_SECONDS: i64 = 2;
const CLI_KEY_NAME: &str = "Weld CLI";
/// WeldApps, and the person's own Claude Code (`weld agent connect`, ADR
/// AGENT-020). Both are capped by what the person may do themselves.
const CLI_KEY_SCOPES: [&str; 2] = ["user-apps:manage", "agents:connect"];
/// No ambiguous I/O/0/1: easy to read aloud and type.
const USER_CODE_ALPHABET: &[u8; 32] = b"ABCDEFGHJKLMNPQRSTUVWXYZ23456789";

pub(crate) fn public_router() -> Router<CoreAppsState> {
    Router::new()
        .route("/device", post(device))
        .route("/token", post(token))
}

pub(crate) fn approve_router() -> Router<CoreAppsState> {
    Router::new().route("/approve", post(approve))
}

fn device_key(device_code: &str) -> String {
    format!("cli-auth:device:{device_code}")
}

fn user_key(user_code: &str) -> String {
    format!("cli-auth:user:{}", normalize_user_code(user_code))
}

/// Upper case, letters and digits only.
fn normalize_user_code(raw: &str) -> String {
    weldsuite_kit::validation::js_trim(raw)
        .to_uppercase()
        .chars()
        .filter(char::is_ascii_alphanumeric)
        .collect()
}

/// `ABCD-EFGH`.
fn format_user_code(code: &str) -> String {
    let clean = normalize_user_code(code);
    if clean.len() <= 4 {
        return clean;
    }
    format!("{}-{}", &clean[..4], &clean[4..])
}

fn generate_user_code() -> String {
    let mut bytes = [0u8; 8];
    aws_lc_rs::rand::fill(&mut bytes).expect("the system random source works");
    bytes
        .iter()
        .map(|b| char::from(USER_CODE_ALPHABET[usize::from(*b) % USER_CODE_ALPHABET.len()]))
        .collect()
}

fn is_test_environment(environment: Option<&str>) -> bool {
    matches!(environment, Some("test" | "preview"))
}

/// The external-api host the minted key talks to.
fn default_external_api_url(environment: Option<&str>) -> &'static str {
    if is_test_environment(environment) {
        "https://api.test.weldsuite.eu"
    } else {
        "https://api.weldsuite.eu"
    }
}

/// Hosts of a platform running on the developer's own machine.
const LOCAL_LOGIN_HOSTS: [&str; 2] = ["localhost", "127.0.0.1"];

/// The platform's dev port (`apps/web/platform`), for a local host without one.
const LOCAL_PLATFORM_PORT: u16 = 3000;

/// This install's platform, where `/cli-auth` approves a login:
/// `PUBLIC_APP_URL`'s origin, else the hosted EU install's.
fn own_platform_origin(environment: Option<&str>, public_app_url: Option<&str>) -> String {
    public_app_url
        .and_then(|url| url::Url::parse(url.trim()).ok())
        .filter(|url| matches!(url.scheme(), "https" | "http"))
        .map(|url| url.origin().ascii_serialization())
        .filter(|origin| origin != "null")
        .unwrap_or_else(|| {
            if is_test_environment(environment) {
                "https://app.test.weldsuite.eu"
            } else {
                "https://app.weldsuite.eu"
            }
            .to_owned()
        })
}

/// `resolveLoginUrl`: this install's platform, or one on the developer's own
/// machine (no open redirect). Anything else, the retired developer portals
/// older CLIs still ask for included, gets this install's platform.
fn resolve_login_url(
    requested: Option<&str>,
    environment: Option<&str>,
    public_app_url: Option<&str>,
) -> String {
    let own = own_platform_origin(environment, public_app_url);
    let Some(Ok(mut url)) = requested.map(url::Url::parse) else {
        return own;
    };
    let host = url.host_str().unwrap_or_default().to_owned();
    if !LOCAL_LOGIN_HOSTS.contains(&host.as_str()) || !matches!(url.scheme(), "http" | "https") {
        return own;
    }
    if url.port().is_none() {
        let _ = url.set_port(Some(LOCAL_PLATFORM_PORT));
    }
    url.origin().ascii_serialization()
}

/// Both keys of a session, for `ttl_seconds`.
async fn put_session(
    cache: &dyn DynCache,
    session: &Value,
    ttl_seconds: i64,
) -> Result<(), String> {
    let ttl = Some(Duration::from_secs(u64::try_from(ttl_seconds).unwrap_or(0)));
    let device_code = session["deviceCode"].as_str().unwrap_or_default();
    let user_code = session["userCode"].as_str().unwrap_or_default();
    cache
        .put_boxed(&device_key(device_code), &session.to_string(), ttl)
        .await
        .map_err(|e| e.to_string())?;
    cache
        .put_boxed(&user_key(user_code), device_code, ttl)
        .await
        .map_err(|e| e.to_string())
}

async fn session_by_device(
    cache: &dyn DynCache,
    device_code: &str,
) -> Result<Option<Value>, String> {
    match cache
        .get_boxed(&device_key(device_code))
        .await
        .map_err(|e| e.to_string())?
    {
        Some(text) => serde_json::from_str::<Value>(&text)
            .map(|value| (!value.is_null()).then_some(value))
            .map_err(|e| e.to_string()),
        None => Ok(None),
    }
}

// ── POST /device ─────────────────────────────────────────────────────────────

async fn device(
    State(state): State<CoreAppsState>,
    public: Public,
    headers: HeaderMap,
    body: Bytes,
) -> Response {
    answer(
        async {
            let requested = validate(&headers, &body, schemas::cli_device)?;
            let overrides = &public.overrides;
            let login_url = resolve_login_url(
                requested.as_deref(),
                overrides.env(&state, "ENVIRONMENT"),
                overrides.env(&state, "PUBLIC_APP_URL"),
            );
            let device_code = random_hex(32);
            let user_code = generate_user_code();
            let display = format_user_code(&user_code);
            let cache = overrides.cache(&state)?;
            let session = json!({
                "status": "pending",
                "deviceCode": device_code,
                "userCode": user_code,
                "createdAt": now_ms(),
            });
            put_session(cache.as_ref(), &session, CLI_AUTH_TTL_SECONDS)
                .await
                .map_err(|e| AppsError::internal("Internal Server Error", e))?;
            let verification_uri = format!("{login_url}/cli-auth");
            Ok(Data(json!({
                "deviceCode": device_code,
                "userCode": display,
                "verificationUri": verification_uri,
                "verificationUriComplete": format!("{verification_uri}?code={}", encode_uri_component(&display)),
                "expiresIn": CLI_AUTH_TTL_SECONDS,
                "interval": CLI_AUTH_POLL_INTERVAL_SECONDS,
            }))
            .into_response())
        }
        .await,
    )
}

// ── POST /token ──────────────────────────────────────────────────────────────

async fn token(
    State(state): State<CoreAppsState>,
    public: Public,
    headers: HeaderMap,
    body: Bytes,
) -> Response {
    answer(
        async {
            let device_code = validate(&headers, &body, schemas::cli_token)?;
            let cache = public.overrides.cache(&state)?;
            let session = session_by_device(cache.as_ref(), &device_code)
                .await
                .map_err(|e| AppsError::internal("Internal Server Error", e))?;
            let Some(session) = session else {
                return Err(ApiError::bad_request(
                    "Device code expired or unknown. Run weld login again.",
                )
                .into());
            };
            if session["status"] == "pending" {
                return Ok(Data(
                    json!({ "status": "pending", "interval": CLI_AUTH_POLL_INTERVAL_SECONDS }),
                )
                .into_response());
            }
            // One-shot: gone before the key is handed over.
            for key in [
                device_key(session["deviceCode"].as_str().unwrap_or("undefined")),
                user_key(session["userCode"].as_str().unwrap_or("undefined")),
            ] {
                cache
                    .delete_boxed(&key)
                    .await
                    .map_err(|e| AppsError::internal("Internal Server Error", e))?;
            }
            let mut out = Map::new();
            out.insert("status".to_owned(), json!("complete"));
            for key in [
                "apiKey",
                "keyId",
                "keyPrefix",
                "orgId",
                "orgName",
                "userId",
                "email",
                "apiUrl",
            ] {
                if let Some(value) = session.get(key) {
                    out.insert(key.to_owned(), value.clone());
                }
            }
            Ok(Data(Value::Object(out)).into_response())
        }
        .await,
    )
}

// ── POST /approve ────────────────────────────────────────────────────────────

/// `generateApiKey`: `wsk_` + 64 hex, its SHA-256, and `wsk_` + 8 hex to show.
fn generate_api_key() -> (String, String, String) {
    let key = format!("wsk_{}", random_hex(32));
    let hash = sha256_hex(&key);
    let prefix = format!("wsk_{}", &key[4..12]);
    (key, hash, prefix)
}

/// `registerApiKey`: best-effort; a key that lists but can't authenticate is
/// recoverable, a thrown error after the plaintext was minted is not.
async fn register_api_key(master: &PgPool, org: &str, hash: &str, tenant_key_id: &str) {
    let result: Result<(), DbErr> = async {
        let db = orm(master);
        let workspace: Option<String> = workspaces::Entity::find()
            .select_only()
            .column(workspaces::Column::Id)
            .filter(
                Condition::any()
                    .add(workspaces::Column::Id.eq(org))
                    .add(workspaces::Column::ClerkOrgId.eq(org)),
            )
            .into_tuple()
            .one(&db)
            .await?;
        let Some(workspace_id) = workspace else {
            tracing::error!(
                org,
                tenant_key_id,
                "core-apps: no master workspace; the CLI key will not authenticate"
            );
            return Ok(());
        };
        api_key_registry::Entity::insert(api_key_registry::ActiveModel {
            id: Set(generate_id("akr")),
            key_hash: Set(hash.to_owned()),
            key_type: Set("personal".to_owned()),
            workspace_id: Set(workspace_id),
            tenant_key_id: Set(tenant_key_id.to_owned()),
            created_at: Set(utc_now()),
        })
        .exec_without_returning(&db)
        .await?;
        Ok(())
    }
    .await;
    if let Err(error) = result {
        tracing::error!(%error, "core-apps: failed to write the CLI key to the master registry");
    }
}

/// `unregisterApiKey`: best-effort.
async fn unregister_api_key(master: &PgPool, tenant_key_id: &str) {
    if let Err(error) = api_key_registry::Entity::delete_many()
        .filter(api_key_registry::Column::TenantKeyId.eq(tenant_key_id))
        .exec(&orm(master))
        .await
    {
        tracing::error!(%error, "core-apps: failed to remove a key from the master registry");
    }
}

async fn approve(
    State(state): State<CoreAppsState>,
    caller: Caller,
    step_up: StepUpGuard,
    headers: HeaderMap,
    body: Bytes,
) -> Response {
    answer(approve_with(&state, &caller, step_up, &headers, &body).await)
}

#[allow(clippy::too_many_lines)] // the route's steps, in the TypeScript order
async fn approve_with(
    state: &CoreAppsState,
    caller: &Caller,
    step_up: StepUpGuard,
    headers: &HeaderMap,
    body: &Bytes,
) -> AppsResult<Response> {
    const FAILED: &str = "Failed to authorize the CLI";
    let raw_code = validate(headers, body, schemas::cli_approve)?;
    let Some(org_id) = caller.org_id.clone().filter(|org| !org.is_empty()) else {
        return Err(ApiError::unauthorized().into());
    };
    let cache = caller.overrides.cache(state)?;
    let device_code = cache
        .get_boxed(&user_key(&raw_code))
        .await
        .map_err(|e| AppsError::internal("Internal Server Error", e))?
        .filter(|code| !code.is_empty());
    let session = match device_code {
        Some(device_code) => session_by_device(cache.as_ref(), &device_code)
            .await
            .map_err(|e| AppsError::internal("Internal Server Error", e))?,
        None => None,
    };
    let Some(session) = session else {
        return Err(ApiError::bad_request(
            "Code expired or unknown. Run weld login again in the terminal.",
        )
        .into());
    };
    if session["status"] == "complete" {
        return Ok(Data(json!({ "status": "complete", "alreadyApproved": true })).into_response());
    }
    // A new key for the account: a fresh confirmation (ADR SEC-022).
    step_up.require(StepUp::Recent)?;

    let master = caller.master(state);
    let tenant = orm(&caller.db);
    let now = now_tz();
    // Earlier Weld CLI keys of this user go: no key sprawl.
    let earlier: Vec<String> = api_keys::Entity::find()
        .select_only()
        .column(api_keys::Column::Id)
        .filter(api_keys::Column::UserId.eq(&caller.user_id))
        .filter(api_keys::Column::Name.eq(CLI_KEY_NAME))
        .filter(api_keys::Column::DeletedAt.is_null())
        .into_tuple()
        .all(&tenant)
        .await
        .or_internal(FAILED)?;
    for id in &earlier {
        api_keys::Entity::update_many()
            .col_expr(api_keys::Column::DeletedAt, Expr::value(now))
            .col_expr(api_keys::Column::UpdatedAt, Expr::value(now))
            .filter(api_keys::Column::Id.eq(id))
            .filter(api_keys::Column::UserId.eq(&caller.user_id))
            .exec(&tenant)
            .await
            .or_internal(FAILED)?;
        unregister_api_key(&master, id).await;
    }

    let (key, hash, prefix) = generate_api_key();
    let id = generate_id("ak");
    api_keys::Entity::insert(api_keys::ActiveModel {
        id: Set(id.clone()),
        user_id: Set(caller.user_id.clone()),
        name: Set(CLI_KEY_NAME.to_owned()),
        description: Set(Some("Minted by weld login (device code)".to_owned())),
        key_hash: Set(hash.clone()),
        key_prefix: Set(prefix.clone()),
        scopes: Set(Some(json!(CLI_KEY_SCOPES))),
        expires_at: Set(None),
        created_at: Set(now),
        updated_at: Set(now),
        ..Default::default()
    })
    .exec_without_returning(&tenant)
    .await
    .or_internal(FAILED)?;
    register_api_key(&master, &org_id, &hash, &id).await;

    // Labels for the CLI; both calls go out, and either failing drops both.
    let (mut email, mut org_name) = (Value::Null, Value::Null);
    if let Some(identity) = caller.overrides.identity(state) {
        let user = identity.user_profile(&caller.user_id).await;
        let org = identity.organization(&org_id).await;
        match (user, org) {
            (Ok(user), Ok(org)) => {
                email = user.primary_email().map_or(Value::Null, |e| json!(e));
                org_name = json!(org.name);
            }
            (user, org) => {
                let error = user
                    .err()
                    .map(|e| e.to_string())
                    .or_else(|| org.err().map(|e| e.to_string()));
                tracing::warn!(
                    error,
                    "core-apps: could not load the identity provider's labels"
                );
            }
        }
    }

    let created_at = session["createdAt"].as_f64().unwrap_or(0.0);
    let complete = json!({
        "status": "complete",
        "deviceCode": session["deviceCode"],
        "userCode": session["userCode"],
        "createdAt": session["createdAt"],
        "apiKey": key,
        "keyId": id,
        "keyPrefix": prefix,
        "orgId": org_id,
        "orgName": org_name,
        "userId": caller.user_id,
        "email": email,
        // On Kubernetes the public API is on the edition's own host
        // (`PUBLIC_API_URL`); unset, the defaults name api(.test).weldsuite.eu.
        "apiUrl": caller
            .overrides
            .env(state, "PUBLIC_API_URL")
            .filter(|url| !url.is_empty())
            .unwrap_or_else(|| default_external_api_url(caller.overrides.env(state, "ENVIRONMENT"))),
    });
    #[allow(clippy::cast_precision_loss, clippy::cast_possible_truncation)]
    let elapsed = ((now_ms() as f64 - created_at) / 1000.0).floor() as i64;
    let remaining = (CLI_AUTH_TTL_SECONDS - elapsed).max(30);
    put_session(cache.as_ref(), &complete, remaining)
        .await
        .map_err(|e| AppsError::internal(FAILED, e))?;
    Ok(Data(json!({
        "status": "complete",
        "keyPrefix": prefix,
        "orgId": org_id,
        "orgName": org_name,
        "email": email,
    }))
    .into_response())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn user_codes_read_aloud() {
        assert_eq!(normalize_user_code(" abcd-2345 "), "ABCD2345");
        assert_eq!(format_user_code("abcd2345"), "ABCD-2345");
        assert_eq!(format_user_code("abc"), "ABC");
        let code = generate_user_code();
        assert_eq!(code.len(), 8);
        assert!(code.bytes().all(|b| USER_CODE_ALPHABET.contains(&b)));
    }

    #[test]
    fn login_urls_stay_first_party() {
        let own = Some("https://app.test.weldsuite.eu/");
        assert_eq!(
            resolve_login_url(Some("http://localhost/anything"), Some("test"), own),
            "http://localhost:3000"
        );
        assert_eq!(
            resolve_login_url(Some("http://127.0.0.1:5173"), None, own),
            "http://127.0.0.1:5173"
        );
        assert_eq!(
            resolve_login_url(Some("https://evil.example.com"), Some("production"), own),
            "https://app.test.weldsuite.eu"
        );
        assert_eq!(
            resolve_login_url(None, Some("production"), own),
            "https://app.test.weldsuite.eu"
        );
        assert_eq!(
            resolve_login_url(Some("file://localhost/etc"), None, own),
            "https://app.test.weldsuite.eu"
        );
    }

    #[test]
    fn retired_developer_portals_get_the_platform() {
        for portal in [
            "https://developer.weldsuite.org",
            "https://developer-test.weldsuite.org",
        ] {
            assert_eq!(
                resolve_login_url(Some(portal), None, Some("https://weldsuite.example.com")),
                "https://weldsuite.example.com"
            );
        }
    }

    #[test]
    fn without_a_public_app_url_the_hosted_platform() {
        assert_eq!(
            resolve_login_url(None, Some("production"), None),
            "https://app.weldsuite.eu"
        );
        assert_eq!(
            resolve_login_url(None, Some("test"), None),
            "https://app.test.weldsuite.eu"
        );
        assert_eq!(
            resolve_login_url(None, None, Some("not a url")),
            "https://app.weldsuite.eu"
        );
    }
}
