//! Connecting accounts: which apps are set up (`GET
//! /api/social-accounts/apps`), sending a member to one (`POST
//! /api/social-accounts/connect/:app`) and the public callback the network
//! sends them back to (`GET /api/social-accounts/callback/:app`). The
//! callback's signed `state` carries the workspace and the member. A cookie
//! holds the state to the browser that started: a link to the consent screen,
//! sent to someone else, would otherwise connect their accounts to the
//! sender's workspace.

use std::sync::Arc;

use axum::Router;
use axum::extract::{Path, RawQuery, State};
use axum::response::{IntoResponse, Response};
use axum::routing::{get, post};
use http::header::{COOKIE, LOCATION, SET_COOKIE};
use http::{HeaderMap, HeaderValue, StatusCode};
use sea_orm::ActiveValue::Set;
use sea_orm::sea_query::{Expr, Func};
use sea_orm::{
    ActiveModelTrait, ColumnTrait, Condition, DbErr, EntityTrait, ExprTrait as _, IntoActiveModel,
    QueryFilter,
};
use serde_json::{Map, Value, json};
use time::OffsetDateTime;
use weldsuite_catalogs::entity_events as ev;
use weldsuite_core_domain::oauth_state;
use weldsuite_core_domain::plan_counts::{Count, PlanRoom};
use weldsuite_db::{Keyring, PgPool, Workspaces, encrypt_field, orm, utc_now, utc_timestamp};
use weldsuite_events::{EntityEventPublisher, EventContext, iso_timestamp, publish_entity_event};
use weldsuite_kit::portal::tokens::random_token;
use weldsuite_kit::{ApiError, Data, generate_id};
use weldsuite_permissions::{PermissionGate, PermissionQueries};
use weldsuite_schema::tenant::enums::{SocialAccountStatus, SocialAccountType};
use weldsuite_schema::tenant::social_accounts::{self, Column, Entity as Accounts};

use super::{App, Found, Problem, Publishing, linkedin, meta};
use crate::objects::POSTS;
use crate::{Caller, SocialState};

/// Where the member is sent back to.
const ACCOUNTS_PAGE: &str = "/social/accounts";
/// Holds the state's nonce in the browser that started.
const COOKIE_NAME: &str = "weldsocial_connect";

pub(crate) fn routes<Q: PermissionQueries + 'static>(
    gate: &Arc<PermissionGate<Q>>,
) -> Router<SocialState> {
    Router::new()
        .route(
            "/apps",
            get(apps).route_layer(gate.require([POSTS.read.to_owned()])),
        )
        .route(
            "/connect/{app}",
            post(connect).route_layer(gate.require([POSTS.create.to_owned()])),
        )
}

/// The apps this install has: an empty list means accounts are for planning.
async fn apps(State(state): State<SocialState>) -> Response {
    let publishing = state.publishing.as_deref();
    let apps: Vec<Value> = App::ALL
        .into_iter()
        .filter(|app| publishing.is_some_and(|p| p.keys(*app).is_some()))
        .map(|app| json!({ "id": app.as_str(), "platforms": app.platforms() }))
        .collect();
    Data(apps).into_response()
}

fn not_set_up() -> Response {
    ApiError::new(
        StatusCode::CONFLICT,
        "SOCIAL_APP_NOT_CONFIGURED",
        "This network can't be connected on this install",
    )
    .into_response()
}

async fn connect(
    State(state): State<SocialState>,
    caller: Caller,
    Path(app): Path<String>,
) -> Response {
    let Some(app) = App::parse(&app) else {
        return ApiError::not_found("Social network", Some(&app)).into_response();
    };
    let Some((publishing, keys)) = state
        .publishing
        .as_deref()
        .and_then(|p| Some((p, p.keys(app)?)))
    else {
        return not_set_up();
    };
    if let Err(off) = weldsuite_outside_eu::require(&caller.db, app.service()).await {
        return off.to_api_error().into_response();
    }
    let mut claims = Map::new();
    claims.insert("workspaceId".to_owned(), json!(caller.workspace_id));
    claims.insert("userId".to_owned(), json!(caller.user_id));
    claims.insert("app".to_owned(), json!(app.as_str()));
    let nonce = random_token(32);
    claims.insert("nonce".to_owned(), json!(nonce));
    let Some(signed) = oauth_state::sign(&publishing.state_secret, &claims) else {
        return crate::internal(
            &"state cannot be signed",
            "Failed to start connecting the account",
        );
    };
    let redirect = publishing.callback_url(app);
    let url = match app {
        App::Meta => meta::authorize(keys, &redirect, &signed),
        App::LinkedIn => linkedin::authorize(keys, &redirect, &signed),
    };
    let mut response = Data(json!({ "url": url })).into_response();
    if let Ok(cookie) = HeaderValue::from_str(&cookie(&publishing.public_url, &nonce)) {
        response.headers_mut().insert(SET_COOKIE, cookie);
    }
    response
}

/// Lax: the browser sends it when the network redirects back.
fn cookie(public_url: &str, nonce: &str) -> String {
    let secure = if public_url.starts_with("https://") {
        "; Secure"
    } else {
        ""
    };
    format!(
        "{COOKIE_NAME}={nonce}; Path=/api/social-accounts/callback; Max-Age=600; HttpOnly; \
         SameSite=Lax{secure}"
    )
}

/// Whether this browser started the connection the state is for.
fn started_here(headers: &HeaderMap, nonce: Option<&str>) -> bool {
    let Some(nonce) = nonce.filter(|nonce| !nonce.is_empty()) else {
        return false;
    };
    headers
        .get_all(COOKIE)
        .iter()
        .filter_map(|value| value.to_str().ok())
        .flat_map(|value| value.split(';'))
        .filter_map(|pair| pair.trim().split_once('='))
        .any(|(name, value)| name == COOKIE_NAME && value == nonce)
}

/// What the callback needs from the server.
#[derive(Clone)]
pub struct SocialPublicState {
    pub events: EntityEventPublisher,
    pub workspaces: Arc<Workspaces>,
    pub publishing: Arc<Publishing>,
}

/// The callback, at its full path, to merge at the server's root ahead of the
/// session.
pub fn public_router<S>(state: SocialPublicState) -> Router<S>
where
    S: Clone + Send + Sync + 'static,
{
    Router::new()
        .route("/api/social-accounts/callback/{app}", get(callback))
        .with_state(state)
}

/// A 302 to the accounts page with the outcome in the query.
fn back(publishing: &Publishing, name: &str, value: &str) -> Response {
    let base = publishing.app_url.trim_end_matches('/');
    let mut response = StatusCode::FOUND.into_response();
    if let Ok(location) = HeaderValue::from_str(&format!("{base}{ACCOUNTS_PAGE}?{name}={value}")) {
        response.headers_mut().insert(LOCATION, location);
    }
    response
}

async fn callback(
    State(state): State<SocialPublicState>,
    Path(app): Path<String>,
    headers: HeaderMap,
    RawQuery(query): RawQuery,
) -> Response {
    match finish(&state, &app, &headers, query.as_deref().unwrap_or_default()).await {
        Ok(count) => back(&state.publishing, "connected", &count.to_string()),
        Err(reason) => back(&state.publishing, "connectError", reason),
    }
}

/// Connects what the member granted: how many accounts, or a code the
/// accounts page names.
async fn finish(
    state: &SocialPublicState,
    app: &str,
    headers: &HeaderMap,
    query: &str,
) -> Result<usize, &'static str> {
    let publishing = &state.publishing;
    let params: Vec<(String, String)> = url::form_urlencoded::parse(query.as_bytes())
        .into_owned()
        .collect();
    let param = |name: &str| {
        params
            .iter()
            .find(|(n, value)| n == name && !value.is_empty())
            .map(|(_, value)| value.as_str())
    };
    let claims = param("state")
        .and_then(|token| oauth_state::verify(&publishing.state_secret, token))
        .ok_or("expired")?;
    let claim = |key: &str| claims.get(key).and_then(Value::as_str);
    if !started_here(headers, claim("nonce")) {
        return Err("expired");
    }
    let app = App::parse(app)
        .filter(|app| claim("app") == Some(app.as_str()))
        .ok_or("expired")?;
    let (Some(workspace), Some(user)) = (claim("workspaceId"), claim("userId")) else {
        return Err("expired");
    };
    let code = param("code").ok_or("denied")?;
    let keys = publishing.keys(app).ok_or("failed")?;
    let tenant = state.workspaces.tenant(workspace).await.map_err(|error| {
        tracing::error!(%error, "[social] callback: the workspace could not be opened");
        "failed"
    })?;
    if !weldsuite_outside_eu::allowed(&tenant.db, app.service(), "social callback").await {
        return Err("service_off");
    }
    let redirect = publishing.callback_url(app);
    let found = match app {
        App::Meta => meta::accounts(&publishing.http, keys, &redirect, code).await,
        App::LinkedIn => linkedin::accounts(&publishing.http, keys, &redirect, code).await,
    };
    let found = found.map_err(|problem| {
        let why = match &problem {
            Problem::Refused(words) => words.as_str(),
            _ => "no answer, or no access",
        };
        tracing::warn!(
            app = app.as_str(),
            why,
            "[social] an account was not connected"
        );
        "failed"
    })?;
    if found.is_empty() {
        return Err("no_accounts");
    }
    let ctx = EventContext::from_ids(&tenant.workspace_id, tenant.clerk_org_id.as_deref(), user);
    let room = PlanRoom::of(state.workspaces.master().clone(), &tenant);
    let mut stored = 0;
    for account in &found {
        // Connecting one again takes no more room.
        if !is_added(&tenant.db, account).await
            && room.for_one_more(Count::SocialProfiles).await.is_err()
        {
            continue;
        }
        let (id, is_new) = store(&tenant.db, &publishing.keyring, account, user)
            .await
            .map_err(|error| {
                tracing::error!(%error, "[social] a connected account was not stored");
                "failed"
            })?;
        let event = if is_new {
            ev::SOCIAL_ACCOUNT_CREATED
        } else {
            ev::SOCIAL_ACCOUNT_UPDATED
        };
        let data = json!({
            "id": id, "name": account.name, "platform": account.platform, "status": "active",
        });
        publish_entity_event(&state.events, &ctx, event, &id, &data);
        stored += 1;
    }
    if stored == 0 {
        return Err("plan_limit");
    }
    super::mark(
        Some(publishing),
        &tenant.workspace_id,
        OffsetDateTime::now_utc(),
    )
    .await;
    if stored < found.len() {
        return Err("plan_limit");
    }
    Ok(stored)
}

/// When a member connected the account; `None` for one added by hand.
pub(crate) fn connected_at(metadata: Option<&Value>) -> Option<OffsetDateTime> {
    let text = metadata?.get("connectedAt")?.as_str()?;
    OffsetDateTime::parse(text, &time::format_description::well_known::Rfc3339).ok()
}

/// The row of this account: by its id on the network (a removed one comes
/// back), else the one added by hand under the same username.
async fn row_of(db: &PgPool, found: &Found) -> Result<Option<social_accounts::Model>, DbErr> {
    let db = orm(db);
    let known = Accounts::find()
        .filter(Column::Platform.eq(found.platform))
        .filter(Column::PlatformAccountId.eq(found.id.as_str()))
        .one(&db)
        .await?;
    let Some(username) = found.username.as_deref().filter(|_| known.is_none()) else {
        return Ok(known);
    };
    let by_hand =
        Accounts::find()
            .filter(Column::Platform.eq(found.platform))
            .filter(Column::DeletedAt.is_null())
            .filter(Condition::all().add(Column::AccessToken.is_null()).add(
                Expr::expr(Func::lower(Expr::col(Column::Username))).eq(username.to_lowercase()),
            ))
            .one(&db)
            .await?;
    Ok(by_hand.filter(|row| connected_at(row.metadata.as_ref()).is_none()))
}

/// Whether the workspace has this account already, not a removed one. When
/// that can't be read, storing it says so.
pub(super) async fn is_added(db: &PgPool, found: &Found) -> bool {
    row_of(db, found)
        .await
        .map_or(true, |row| row.is_some_and(|row| row.deleted_at.is_none()))
}

fn short(text: &str, max: usize) -> String {
    text.chars().take(max).collect()
}

/// Keeps the account with its tokens sealed: its id, and whether it is new.
pub(super) async fn store(
    db: &PgPool,
    keyring: &Keyring,
    found: &Found,
    user: &str,
) -> Result<(String, bool), String> {
    let seal = |token: &str| encrypt_field(token, keyring).map_err(|error| format!("{error:?}"));
    let row = row_of(db, found).await.map_err(|error| error.to_string())?;
    let now = utc_now();
    let mut metadata = row
        .as_ref()
        .and_then(|row| row.metadata.as_ref())
        .and_then(Value::as_object)
        .cloned()
        .unwrap_or_default();
    // Connecting again keeps the time: what was planned since then still goes out.
    let live = row.as_ref().is_some_and(|row| row.deleted_at.is_none());
    if !live || !metadata.contains_key("connectedAt") {
        metadata.insert(
            "connectedAt".to_owned(),
            json!(iso_timestamp(OffsetDateTime::now_utc())),
        );
    }
    let is_new = row.is_none();
    let mut account = row.map_or_else(
        || social_accounts::ActiveModel {
            id: Set(generate_id("sac")),
            created_at: Set(now),
            platform: Set(found.platform),
            account_type: Set(Some(SocialAccountType::Business)),
            ..Default::default()
        },
        IntoActiveModel::into_active_model,
    );
    account.platform_account_id = Set(found.id.clone());
    account.name = Set(short(&found.name, 255));
    account.username = Set(found.username.as_deref().map(|name| short(name, 255)));
    account.profile_url = Set(found.profile_url.clone().filter(|url| url.len() <= 1000));
    account.avatar_url = Set(found.avatar_url.clone().filter(|url| url.len() <= 1000));
    account.access_token = Set(Some(seal(&found.tokens.access)?));
    account.refresh_token = Set(found.tokens.refresh.as_deref().map(seal).transpose()?);
    account.token_expires_at = Set(found.tokens.expires_at.map(utc_timestamp));
    account.status = Set(SocialAccountStatus::Active);
    account.last_error = Set(None);
    account.connected_by_user_id = Set(user.to_owned());
    account.metadata = Set(Some(Value::Object(metadata)));
    account.updated_at = Set(now);
    account.deleted_at = Set(None);
    let id = account.id.clone().take().unwrap_or_default();
    let written = if is_new {
        Accounts::insert(account)
            .exec_without_returning(&orm(db))
            .await
            .map(|_| ())
    } else {
        account.update(&orm(db)).await.map(|_| ())
    };
    written.map_err(|error| error.to_string())?;
    Ok((id, is_new))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_state_is_only_good_in_the_browser_that_started() {
        let (started, other) = (random_token(32), random_token(32));
        let mut headers = HeaderMap::new();
        assert!(!started_here(&headers, Some(&started)));
        let kept = cookie("https://app.example.eu", &started);
        assert!(kept.ends_with("; Secure"));
        let sent = format!("other=1; {}", kept.split(';').next().expect("pair"));
        headers.insert(COOKIE, sent.parse().expect("header"));
        assert!(started_here(&headers, Some(&started)));
        assert!(!started_here(&headers, Some(&other)));
        assert!(!started_here(&headers, None));
    }
}
