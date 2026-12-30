//! `/public/present/*`: what the present portal calls without a session. A join
//! code or a publication token is the only credential. Nothing here opens a
//! tenant database to answer a read: the master registry resolves the code or
//! token, the live state is in the cache and the snapshots are in the bucket.
//! Only a vote opens the workspace's database.

use std::time::Duration;

use axum::Router;
use axum::body::Bytes;
use axum::extract::{Path, State};
use axum::response::{IntoResponse, Response};
use axum::routing::{get, post};
use http::header::{
    AUTHORIZATION, CACHE_CONTROL, CONTENT_DISPOSITION, CONTENT_SECURITY_POLICY, CONTENT_TYPE,
    X_CONTENT_TYPE_OPTIONS,
};
use http::{HeaderMap, HeaderValue, StatusCode};
use sea_orm::{ActiveModelTrait, ActiveValue::Set, ColumnTrait, EntityTrait, QueryFilter};
use serde_json::{Value, json};
use time::OffsetDateTime;
use weldsuite_catalogs::entity_events::{
    PRESENTATION_POLL_RESPONSE_CREATED, PRESENTATION_POLL_RESPONSE_UPDATED,
};
use weldsuite_db::orm;
use weldsuite_events::{EventContext, EventSource, publish_entity_event};
use weldsuite_kit::portal::tokens::random_token;
use weldsuite_kit::{ApiError, Data, generate_id};
use weldsuite_schema::master::presentation_links as link_rows;
use weldsuite_schema::tenant::{files, presentation_poll_responses as responses};
use weldsuite_slides_domain::{
    Claims, audience_key, check_password, join_code_hash, publication_hash, sha256_hex, sign,
    verify,
};

use crate::SlidesState;
use crate::links;
use crate::polls::{check_answer, find_poll};
use crate::present::{PresentEnv, client_ip, failure, limited, now_secs, object_body};
use crate::publications::info_key;
use crate::shows::{deck_body, poll_result, slide_size};

const TOKEN_SECONDS: i64 = 4 * 60 * 60;
const VIEWER_SECONDS: i64 = 60 * 60;

/// `/public/present`, nested by the binary behind no session layer.
pub fn public_router<S>(state: SlidesState) -> Router<S>
where
    S: Clone + Send + Sync + 'static,
{
    Router::new()
        .route("/join", post(join))
        .route("/shows/{show_id}/deck", get(show_deck))
        .route("/shows/{show_id}/votes", post(vote))
        .route("/shows/{show_id}/media/{file_id}", get(show_media))
        .route("/p/{token}", get(publication))
        .route("/p/{token}/unlock", post(unlock))
        .route("/p/{token}/deck", get(publication_deck))
        .route("/p/{token}/media/{file_id}", get(publication_media))
        .with_state(state)
}

fn not_found() -> Response {
    failure(StatusCode::NOT_FOUND, "NOT_FOUND", "Not found")
}

fn bearer(headers: &HeaderMap) -> Option<&str> {
    headers
        .get(AUTHORIZATION)?
        .to_str()
        .ok()?
        .strip_prefix("Bearer ")
        .map(str::trim)
}

#[allow(
    clippy::result_large_err,
    reason = "the Err is the ready HTTP response"
)]
fn configured(env: &PresentEnv) -> Result<&str, Response> {
    if env.cache.is_none() {
        return Err(ApiError::unavailable("Presenting is not configured").into_response());
    }
    env.token_secret
        .as_deref()
        .filter(|secret| !secret.is_empty())
        .ok_or_else(|| ApiError::unavailable("Presenting is not configured").into_response())
}

/// Per-address limit: `max` hits a minute for this route.
async fn ip_limit(
    state: &SlidesState,
    headers: &HeaderMap,
    route: &str,
    max: i64,
) -> Option<Response> {
    let ip = client_ip(headers, state.present.trusted_proxies);
    limited(
        &state.present,
        &format!("{route}:ip:{}", ip.as_deref().unwrap_or("unknown")),
        max,
        60,
    )
    .await
}

/// The claims of an audience or member token for this show.
#[allow(
    clippy::result_large_err,
    reason = "the Err is the ready HTTP response"
)]
fn show_claims(secret: &str, headers: &HeaderMap, show_id: &str) -> Result<Claims, Response> {
    let claims = bearer(headers).and_then(|token| verify(secret, token, now_secs()));
    claims
        .filter(|claims| matches!(claims.kind.as_str(), "show" | "member") && claims.id == show_id)
        .ok_or_else(|| {
            failure(
                StatusCode::UNAUTHORIZED,
                "UNAUTHORIZED",
                "The session expired",
            )
        })
}

// ── POST /join ──────────────────────────────────────────────────────────────

pub(crate) async fn join(
    State(state): State<SlidesState>,
    headers: HeaderMap,
    body: Bytes,
) -> Response {
    let env = &state.present;
    let secret = match configured(env) {
        Ok(secret) => secret,
        Err(response) => return response,
    };
    // Guessing codes: eight digits, a handful of tries a minute per address.
    if let Some(response) = ip_limit(&state, &headers, "join", 15).await {
        return response;
    }
    let Ok(fields) = object_body(&body) else {
        return ApiError::bad_request("Send a JSON object").into_response();
    };
    let Some(code) = fields
        .get("code")
        .and_then(Value::as_str)
        .filter(|code| code.len() == 8 && code.bytes().all(|b| b.is_ascii_digit()))
    else {
        return ApiError::bad_request("The code is eight digits").into_response();
    };
    let Some(workspaces) = &env.workspaces else {
        return ApiError::unavailable("Presenting is not configured").into_response();
    };
    let link = match links::find(workspaces.master(), &join_code_hash(code)).await {
        Ok(link) => link,
        Err(error) => {
            tracing::error!(%error, "[slides-api] resolving a join code failed");
            return ApiError::internal().into_response();
        }
    };
    let Some(link) = link.filter(|link| usable(link) && link.kind == "show") else {
        return failure(
            StatusCode::NOT_FOUND,
            "NOT_FOUND",
            "That code is not in use",
        );
    };
    let Some(show_id) = link.show_id.clone() else {
        return not_found();
    };
    if let Some(response) = limited(env, &format!("join:show:{show_id}"), 600, 60).await {
        return response;
    }
    let Some(live) = env.live(&show_id).await else {
        return failure(StatusCode::NOT_FOUND, "NOT_FOUND", "That show has ended");
    };
    // The limit counts the audience sockets the room holds now (the realtime
    // gateway keeps the count), so a rejoin does not use up a seat.
    if live.audience_limit > 0
        && let Some(cache) = &env.cache
    {
        let seated: i64 = cache
            .get_boxed(&audience_key(&show_id))
            .await
            .ok()
            .flatten()
            .and_then(|text| text.parse().ok())
            .unwrap_or(0);
        if seated >= i64::from(live.audience_limit) {
            return failure(
                StatusCode::FORBIDDEN,
                "AUDIENCE_FULL",
                "This show has reached its audience limit",
            );
        }
    }
    let token = sign(
        secret,
        &Claims {
            kind: "show".to_owned(),
            sub: random_token(8),
            ws: live.workspace_id.clone(),
            id: show_id.clone(),
            exp: now_secs() + TOKEN_SECONDS,
        },
    );
    Data(json!({
        "showId": show_id,
        "token": token,
        "title": live.title,
        "width": live.width,
        "height": live.height,
    }))
    .into_response()
}

fn usable(link: &link_rows::Model) -> bool {
    link.revoked_at.is_none()
        && link
            .expires_at
            .is_none_or(|at| at > OffsetDateTime::now_utc())
}

// ── GET /shows/:id/deck, /media ─────────────────────────────────────────────

async fn show_deck(
    State(state): State<SlidesState>,
    headers: HeaderMap,
    Path(show_id): Path<String>,
) -> Response {
    let secret = match configured(&state.present) {
        Ok(secret) => secret,
        Err(response) => return response,
    };
    if let Err(response) = show_claims(secret, &headers, &show_id) {
        return response;
    }
    if let Some(response) = ip_limit(&state, &headers, "deck", 120).await {
        return response;
    }
    let (Some(live), Some(files)) = (state.present.live(&show_id).await, state.files.as_ref())
    else {
        return failure(StatusCode::NOT_FOUND, "NOT_FOUND", "That show has ended");
    };
    deck_body(files, &live.snapshot_key)
        .await
        .unwrap_or_else(|response| response)
}

async fn show_media(
    State(state): State<SlidesState>,
    headers: HeaderMap,
    Path((show_id, file_id)): Path<(String, String)>,
) -> Response {
    let secret = match configured(&state.present) {
        Ok(secret) => secret,
        Err(response) => return response,
    };
    let claims = match show_claims(secret, &headers, &show_id) {
        Ok(claims) => claims,
        Err(response) => return response,
    };
    if let Some(response) = ip_limit(&state, &headers, "media", 600).await {
        return response;
    }
    let Some(live) = state.present.live(&show_id).await else {
        return failure(StatusCode::NOT_FOUND, "NOT_FOUND", "That show has ended");
    };
    if !live.media.contains(&file_id) {
        return not_found();
    }
    media_response(&state, &claims.ws, &file_id).await
}

/// A file of the deck from the workspace's Drive: only called for a file the
/// snapshot lists.
async fn media_response(state: &SlidesState, workspace_id: &str, file_id: &str) -> Response {
    let (Some(workspaces), Some(stores)) = (&state.present.workspaces, &state.files) else {
        return ApiError::unavailable("Presenting is not configured").into_response();
    };
    let Ok(tenant) = workspaces.tenant(workspace_id).await else {
        return not_found();
    };
    media_bytes(stores, &tenant.db, file_id).await
}

/// The bytes of a Drive file of the workspace whose database is `db`.
pub(crate) async fn media_bytes(
    stores: &weldsuite_ports::FileStores,
    db: &weldsuite_db::PgPool,
    file_id: &str,
) -> Response {
    let row = match files::Entity::find_by_id(file_id)
        .filter(files::Column::DeletedAt.is_null())
        .one(&orm(db))
        .await
    {
        Ok(Some(row)) => row,
        Ok(None) => return not_found(),
        Err(error) => {
            tracing::error!(%error, "[slides-api] reading a media file failed");
            return ApiError::internal().into_response();
        }
    };
    let key = row.file_key.clone().unwrap_or(row.storage_path.clone());
    let mut object = stores.private.get_boxed(&key).await.ok().flatten();
    if object.is_none()
        && let Some(public) = &stores.public
    {
        object = public.get_boxed(&key).await.ok().flatten();
    }
    let Some(object) = object else {
        return not_found();
    };
    let mut response = (StatusCode::OK, object.bytes).into_response();
    let headers = response.headers_mut();
    insert_media_headers(headers, &row.mime_type);
    headers.insert(
        CACHE_CONTROL,
        HeaderValue::from_static("private, max-age=300"),
    );
    response
}

/// What a browser may render from this origin: raster images, video, audio,
/// PDF and plain text (core-files' `isInlineSafeContentType`).
fn is_inline_safe(content_type: &str) -> bool {
    let base = content_type
        .split(';')
        .next()
        .unwrap_or_default()
        .trim()
        .to_ascii_lowercase();
    matches!(
        base.as_str(),
        "image/png"
            | "image/jpeg"
            | "image/jpg"
            | "image/gif"
            | "image/webp"
            | "image/avif"
            | "image/bmp"
            | "image/heic"
            | "image/heif"
            | "application/pdf"
            | "text/plain"
    ) || base.split_once('/').is_some_and(|(kind, subtype)| {
        matches!(kind, "video" | "audio")
            && !subtype.is_empty()
            && subtype
                .bytes()
                .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'_' | b'.' | b'+' | b'-'))
    })
}

fn is_svg(content_type: &str) -> bool {
    let base = content_type.split(';').next().unwrap_or_default();
    base.trim().eq_ignore_ascii_case("image/svg+xml")
}

/// An uploaded file is served as its own type only when that type is safe to
/// render, else as a download; never sniffed and never with script. An SVG
/// is a download too, but keeps its type: a deck draws it as a picture, which
/// needs the type and runs no script.
fn insert_media_headers(headers: &mut HeaderMap, mime_type: &str) {
    let stored = HeaderValue::from_str(mime_type)
        .ok()
        .filter(|_| is_inline_safe(mime_type) || is_svg(mime_type));
    let disposition = if stored.is_some() && !is_svg(mime_type) {
        "inline"
    } else {
        "attachment"
    };
    headers.insert(
        CONTENT_TYPE,
        stored.unwrap_or_else(|| HeaderValue::from_static("application/octet-stream")),
    );
    headers.insert(CONTENT_DISPOSITION, HeaderValue::from_static(disposition));
    headers.insert(X_CONTENT_TYPE_OPTIONS, HeaderValue::from_static("nosniff"));
    headers.insert(
        CONTENT_SECURITY_POLICY,
        HeaderValue::from_static("default-src 'none'; sandbox"),
    );
}

// ── POST /shows/:id/votes ───────────────────────────────────────────────────

#[allow(clippy::too_many_lines, reason = "the checks and the write, in order")]
async fn vote(
    State(state): State<SlidesState>,
    headers: HeaderMap,
    Path(show_id): Path<String>,
    body: Bytes,
) -> Response {
    let env = &state.present;
    let secret = match configured(env) {
        Ok(secret) => secret,
        Err(response) => return response,
    };
    let claims = match show_claims(secret, &headers, &show_id) {
        Ok(claims) => claims,
        Err(response) => return response,
    };
    if let Some(response) = ip_limit(&state, &headers, "vote", 120).await {
        return response;
    }
    if let Some(response) = limited(env, &format!("vote:show:{show_id}"), 3000, 60).await {
        return response;
    }
    let Ok(fields) = object_body(&body) else {
        return ApiError::bad_request("Send a JSON object").into_response();
    };
    let Some(live) = env.live(&show_id).await else {
        return failure(StatusCode::NOT_FOUND, "NOT_FOUND", "That show has ended");
    };
    let Some(poll_id) = fields.get("pollId").and_then(Value::as_str) else {
        return ApiError::bad_request("pollId is required").into_response();
    };
    let Some(respondent) = fields
        .get("respondentId")
        .and_then(Value::as_str)
        .filter(|id| (16..=64).contains(&id.chars().count()))
    else {
        return ApiError::bad_request("respondentId must be 16 to 64 characters").into_response();
    };
    let Some(poll) = find_poll(&live.manifest, poll_id) else {
        return ApiError::bad_request("That poll is not in the show").into_response();
    };
    if !live
        .polls
        .iter()
        .any(|state| state.poll_id == poll_id && state.open)
    {
        return failure(StatusCode::CONFLICT, "POLL_CLOSED", "This poll is closed");
    }
    let answer = match check_answer(poll, fields.get("answer").unwrap_or(&Value::Null)) {
        Ok(answer) => answer,
        Err(message) => return ApiError::bad_request(message).into_response(),
    };
    let display_name = (poll["names"].as_str() == Some("optional"))
        .then(|| {
            fields
                .get("displayName")
                .and_then(Value::as_str)
                .map(|name| name.trim().chars().take(100).collect::<String>())
                .filter(|name| !name.is_empty())
        })
        .flatten();
    let hash = sha256_hex(&format!("{show_id}:{respondent}"));
    if let Some(response) = limited(env, &format!("vote:who:{hash}"), 30, 60).await {
        return response;
    }
    let Some(workspaces) = &env.workspaces else {
        return ApiError::unavailable("Presenting is not configured").into_response();
    };
    let tenant = match workspaces.tenant(&live.workspace_id).await {
        Ok(tenant) => tenant,
        Err(error) => {
            tracing::error!(%error, "[slides-api] opening a workspace for a vote failed");
            return ApiError::internal().into_response();
        }
    };
    let slide_id = poll["slideId"].as_str().unwrap_or_default().to_owned();
    let stored = store_vote(
        &tenant.db,
        &show_id,
        poll_id,
        &slide_id,
        &hash,
        display_name,
        answer,
    )
    .await;
    let (id, created) = match stored {
        Ok(stored) => stored,
        Err(error) => {
            tracing::error!(%error, "[slides-api] storing a vote failed");
            return ApiError::internal().into_response();
        }
    };
    let context = EventContext::new(&live.workspace_id, &claims.sub, EventSource::Api);
    let event = if created {
        PRESENTATION_POLL_RESPONSE_CREATED
    } else {
        PRESENTATION_POLL_RESPONSE_UPDATED
    };
    publish_entity_event(
        &state.events,
        &context,
        event,
        &id,
        &json!({ "id": id, "showId": show_id, "pollId": poll_id, "presentationId": live.presentation_id }),
    );
    schedule_tally(&state, &tenant.db, &show_id, poll.clone()).await;
    Data(json!({ "ok": true })).into_response()
}

/// Inserts the vote, or replaces this respondent's earlier one. Returns the
/// row id and whether it is new.
async fn store_vote(
    db: &weldsuite_db::PgPool,
    show_id: &str,
    poll_id: &str,
    slide_id: &str,
    hash: &str,
    display_name: Option<String>,
    answer: Value,
) -> Result<(String, bool), sea_orm::DbErr> {
    let existing = responses::Entity::find()
        .filter(responses::Column::ShowId.eq(show_id))
        .filter(responses::Column::PollId.eq(poll_id))
        .filter(responses::Column::RespondentHash.eq(hash))
        .one(&orm(db))
        .await?;
    if let Some(row) = existing {
        responses::ActiveModel {
            id: Set(row.id.clone()),
            display_name: Set(display_name),
            answer: Set(answer),
            updated_at: Set(OffsetDateTime::now_utc()),
            ..Default::default()
        }
        .update(&orm(db))
        .await?;
        return Ok((row.id, false));
    }
    let id = generate_id("ppr");
    responses::Entity::insert(responses::ActiveModel {
        id: Set(id.clone()),
        show_id: Set(show_id.to_owned()),
        poll_id: Set(poll_id.to_owned()),
        slide_id: Set(slide_id.to_owned()),
        respondent_hash: Set(hash.to_owned()),
        display_name: Set(display_name),
        answer: Set(answer),
        ..Default::default()
    })
    .exec_without_returning(&orm(db))
    .await?;
    Ok((id, true))
}

/// Broadcasts the poll's tally, at most about once a second: the first vote of
/// a window schedules it, the votes after it ride along.
async fn schedule_tally(
    state: &SlidesState,
    db: &weldsuite_db::PgPool,
    show_id: &str,
    poll: Value,
) {
    let Some(cache) = &state.present.cache else {
        return;
    };
    let key = format!(
        "present:vb:{show_id}:{}",
        poll["id"].as_str().unwrap_or_default()
    );
    let first = cache
        .increment_boxed(&key, 1, Some(Duration::from_secs(2)))
        .await
        .is_ok_and(|count| count == 1);
    if !first {
        return;
    }
    let env = state.present.clone();
    let db = db.clone();
    let show_id = show_id.to_owned();
    tokio::spawn(async move {
        tokio::time::sleep(Duration::from_secs(1)).await;
        match poll_result(&db, &show_id, &poll).await {
            Ok(result) => {
                env.broadcast(&show_id, json!({ "type": "votes", "result": result }))
                    .await;
            }
            Err(error) => tracing::warn!(%error, "[slides-api] tallying votes failed"),
        }
    });
}

// ── publications ────────────────────────────────────────────────────────────

/// The registry row of a publication token that may still be opened.
#[allow(
    clippy::result_large_err,
    reason = "the Err is the ready HTTP response"
)]
async fn publication_link(state: &SlidesState, token: &str) -> Result<link_rows::Model, Response> {
    let Some(workspaces) = &state.present.workspaces else {
        return Err(ApiError::unavailable("Presenting is not configured").into_response());
    };
    match links::find(workspaces.master(), &publication_hash(token)).await {
        Ok(Some(link))
            if usable(&link) && link.kind == "publication" && link.access == "public" =>
        {
            Ok(link)
        }
        Ok(_) => Err(not_found()),
        Err(error) => {
            tracing::error!(%error, "[slides-api] resolving a publication failed");
            Err(ApiError::internal().into_response())
        }
    }
}

/// The viewer holds the password's token, or the link has no password.
fn unlocked(secret: &str, headers: &HeaderMap, link: &link_rows::Model) -> bool {
    link.password_hash.is_none()
        || bearer(headers)
            .and_then(|token| verify(secret, token, now_secs()))
            .is_some_and(|claims| claims.kind == "viewer" && claims.id == link.id)
}

async fn read_text(state: &SlidesState, key: &str) -> Option<String> {
    let object = state.files.as_ref()?.private.get_boxed(key).await.ok()??;
    String::from_utf8(object.bytes).ok()
}

async fn publication(
    State(state): State<SlidesState>,
    headers: HeaderMap,
    Path(token): Path<String>,
) -> Response {
    if let Err(response) = configured(&state.present) {
        return response;
    }
    if let Some(response) = ip_limit(&state, &headers, "pub", 120).await {
        return response;
    }
    let link = match publication_link(&state, &token).await {
        Ok(link) => link,
        Err(response) => return response,
    };
    let Some(key) = link.snapshot_key.clone() else {
        return not_found();
    };
    let cache_key = format!("present:pubinfo:{}", link.id);
    let cached = match &state.present.cache {
        Some(cache) => cache.get_boxed(&cache_key).await.ok().flatten(),
        None => None,
    };
    let info: Value = if let Some(text) = cached.and_then(|text| serde_json::from_str(&text).ok()) {
        text
    } else {
        let title = read_text(&state, &info_key(&key))
            .await
            .and_then(|text| serde_json::from_str::<Value>(&text).ok())
            .and_then(|info| info["title"].as_str().map(str::to_owned))
            .unwrap_or_default();
        let (width, height) = read_text(&state, &key)
            .await
            .map_or((960.0, 540.0), |text| slide_size(&text));
        let info = json!({ "title": title, "width": width, "height": height });
        if let Some(cache) = &state.present.cache {
            let _ = cache
                .put_boxed(&cache_key, &info.to_string(), Some(Duration::from_secs(60)))
                .await;
        }
        info
    };
    Data(json!({
        "title": info["title"],
        "width": info["width"],
        "height": info["height"],
        "needsPassword": link.password_hash.is_some(),
    }))
    .into_response()
}

async fn unlock(
    State(state): State<SlidesState>,
    headers: HeaderMap,
    Path(token): Path<String>,
    body: Bytes,
) -> Response {
    let secret = match configured(&state.present) {
        Ok(secret) => secret,
        Err(response) => return response,
    };
    if let Some(response) = ip_limit(&state, &headers, "unlock", 10).await {
        return response;
    }
    let link = match publication_link(&state, &token).await {
        Ok(link) => link,
        Err(response) => return response,
    };
    if let Some(response) =
        limited(&state.present, &format!("unlock:link:{}", link.id), 30, 60).await
    {
        return response;
    }
    let password = object_body(&body)
        .ok()
        .and_then(|fields| {
            fields
                .get("password")
                .and_then(Value::as_str)
                .map(str::to_owned)
        })
        .unwrap_or_default();
    let allowed = match &link.password_hash {
        None => true,
        Some(stored) => check_password(secret, stored, &password),
    };
    if !allowed {
        return failure(
            StatusCode::FORBIDDEN,
            "WRONG_PASSWORD",
            "That password is not right",
        );
    }
    let viewer = sign(
        secret,
        &Claims {
            kind: "viewer".to_owned(),
            sub: "viewer".to_owned(),
            ws: link.workspace_id.clone(),
            id: link.id.clone(),
            exp: now_secs() + VIEWER_SECONDS,
        },
    );
    Data(json!({ "token": viewer })).into_response()
}

/// Whether the audience snapshot lists `file_id` among its media.
pub(crate) fn snapshot_lists(text: &str, file_id: &str) -> bool {
    #[derive(serde::Deserialize)]
    struct Listed {
        #[serde(default)]
        media: Vec<Value>,
    }
    serde_json::from_str::<Listed>(text)
        .map(|listed| listed.media)
        .unwrap_or_default()
        .iter()
        .any(|entry| {
            entry.as_str() == Some(file_id)
                || entry["fileId"].as_str() == Some(file_id)
                || entry["id"].as_str() == Some(file_id)
        })
}

async fn publication_deck(
    State(state): State<SlidesState>,
    headers: HeaderMap,
    Path(token): Path<String>,
) -> Response {
    let secret = match configured(&state.present) {
        Ok(secret) => secret,
        Err(response) => return response,
    };
    if let Some(response) = ip_limit(&state, &headers, "pubdeck", 120).await {
        return response;
    }
    let link = match publication_link(&state, &token).await {
        Ok(link) => link,
        Err(response) => return response,
    };
    if !unlocked(secret, &headers, &link) {
        return failure(
            StatusCode::UNAUTHORIZED,
            "UNAUTHORIZED",
            "A password is needed",
        );
    }
    let (Some(key), Some(files)) = (link.snapshot_key.as_deref(), state.files.as_ref()) else {
        return not_found();
    };
    deck_body(files, key)
        .await
        .unwrap_or_else(|response| response)
}

async fn publication_media(
    State(state): State<SlidesState>,
    headers: HeaderMap,
    Path((token, file_id)): Path<(String, String)>,
) -> Response {
    let secret = match configured(&state.present) {
        Ok(secret) => secret,
        Err(response) => return response,
    };
    if let Some(response) = ip_limit(&state, &headers, "pubmedia", 600).await {
        return response;
    }
    let link = match publication_link(&state, &token).await {
        Ok(link) => link,
        Err(response) => return response,
    };
    if !unlocked(secret, &headers, &link) {
        return failure(
            StatusCode::UNAUTHORIZED,
            "UNAUTHORIZED",
            "A password is needed",
        );
    }
    let Some(key) = link.snapshot_key.as_deref() else {
        return not_found();
    };
    let Some(text) = read_text(&state, key).await else {
        return not_found();
    };
    if !snapshot_lists(&text, &file_id) {
        return not_found();
    }
    media_response(&state, &link.workspace_id, &file_id).await
}

#[cfg(test)]
mod tests {
    use http::HeaderMap;

    use super::{insert_media_headers, snapshot_lists};

    #[test]
    fn only_inline_safe_media_is_served_as_its_own_type() {
        let of = |mime: &str| {
            let mut headers = HeaderMap::new();
            insert_media_headers(&mut headers, mime);
            assert_eq!(headers["x-content-type-options"], "nosniff");
            assert_eq!(
                headers["content-security-policy"],
                "default-src 'none'; sandbox"
            );
            (
                headers["content-type"].to_str().expect("type").to_owned(),
                headers["content-disposition"] == "inline",
            )
        };
        for mime in [
            "image/png",
            "IMAGE/JPEG",
            "video/webm;codecs=vp9",
            "audio/mpeg",
        ] {
            assert_eq!(of(mime), (mime.to_owned(), true), "{mime}");
        }
        assert_eq!(of("image/svg+xml"), ("image/svg+xml".to_owned(), false));
        for mime in ["text/html", "application/xhtml+xml", ""] {
            assert_eq!(
                of(mime),
                ("application/octet-stream".to_owned(), false),
                "{mime}"
            );
        }
    }

    #[test]
    fn a_file_is_served_only_when_the_snapshot_lists_it() {
        let text = r#"{"media":["fil_a",{"fileId":"fil_b"},{"id":"fil_c"}]}"#;
        for listed in ["fil_a", "fil_b", "fil_c"] {
            assert!(snapshot_lists(text, listed), "{listed}");
        }
        assert!(!snapshot_lists(text, "fil_d"));
        assert!(!snapshot_lists("{}", "fil_a"));
        assert!(!snapshot_lists("not json", "fil_a"));
    }
}
