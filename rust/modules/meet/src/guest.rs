//! `/public/meet/*`: what the meet portal (`meet.<domain>`) calls for a guest
//! who opens a meeting's link without a WeldSuite account. No session: the
//! meeting's join code is the credential for the info and join routes, and the
//! signed guest token the join hands out is the credential for leaving and for
//! the meeting chat.
//!
//! - `GET /meetings/{workspace}/{joinCode}`: what the landing page shows.
//! - `POST /meetings/{workspace}/{joinCode}/join`: the member join's rules
//!   for a guest (`crate::sessions`), keyed by the guest's email. The portal
//!   never starts a session: without one the answer is `waiting`, and the
//!   portal asks again.
//! - `POST /leave`, `GET` and `POST /messages`: bearer guest token.
//!
//! `{workspace}` is a workspace's id or its identity provider's organization
//! id. Requests are counted per address (and per guest for chat) in fixed
//! windows; every answer is never cached, never indexed and carries no
//! referrer.

use std::convert::Infallible;
use std::sync::Arc;

use aws_lc_rs::hmac;
use axum::Router;
use axum::body::Bytes;
use axum::extract::{FromRequestParts, Path, RawQuery, State};
use axum::response::{IntoResponse, Response};
use axum::routing::{get, post};
use base64::Engine as _;
use base64::engine::general_purpose::URL_SAFE_NO_PAD;
use http::header::{AUTHORIZATION, CACHE_CONTROL, REFERRER_POLICY};
use http::request::Parts;
use http::{HeaderMap, HeaderName, HeaderValue, StatusCode};
use sea_orm::sea_query::extension::postgres::PgExpr;
use sea_orm::sea_query::{Expr, Func};
use sea_orm::{ColumnTrait, Condition, DbErr, EntityTrait, QueryFilter, QuerySelect};
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use weldsuite_catalogs::entity_events::{
    MEETING_MESSAGE_CREATED, MEETING_SESSION_UPDATED, MEETING_UPDATED,
};
use weldsuite_db::{PgPool, orm};
use weldsuite_events::{EventContext, EventSource, publish_entity_event};
use weldsuite_kit::client_ip::forwarded_client_ip;
use weldsuite_kit::portal::rate_limit::{
    CacheRateLimitCounters, RateLimitCounters, RateLimitOutcome, consume_rate_limit,
};
use weldsuite_kit::validation::{Format, Presence, Text};
use weldsuite_kit::{ApiError, Created, Data};
use weldsuite_schema::master::workspaces;
use weldsuite_schema::tenant::meetings;
use weldsuite_video_rooms::{ClientProvider, NewParticipant, client_settings, guest_preset};

use crate::js::{js_parse_int, now_ms, query_param, text, truthy};
use crate::lifecycle::{self, EndIfEmpty};
use crate::messages::{NewMessage, meeting_chat, store_message};
use crate::participants::{self, Input};
use crate::sessions::{
    avatars_for, build_participant, ensure_presets_for, guest_removed, host_present,
    lifecycle_env_for, member_name, save_participant,
};
use crate::settings::name_blocked;
use crate::table::row_json;
use crate::{MeetState, RequestParts, now, validate};

/// The guest token lives this long.
const TOKEN_SECONDS: i64 = 12 * 60 * 60;
/// What the token key is derived from the server secret with.
const KEY_LABEL: &str = "weldmeet-guest-session-token:v1";
/// The server secret every install has (the Helm chart generates it).
const SECRET_NAME: &str = "INTERNAL_API_SECRET";
/// Every limit counts per minute.
const WINDOW_SECONDS: u64 = 60;
const INFO_LIMIT: u32 = 120;
const JOIN_LIMIT: u32 = 20;
const MESSAGES_READ_LIMIT: u32 = 120;
const MESSAGES_WRITE_LIMIT: u32 = 30;
/// On a guest's session entry while they joined through the waiting room.
const IN_WAITING_ROOM: &str = "inWaitingRoom";

pub(crate) fn routes() -> Router<MeetState> {
    Router::new()
        .route("/meetings/{workspace}/{join_code}", get(info))
        .route("/meetings/{workspace}/{join_code}/join", post(join))
        .route("/leave", post(leave))
        .route("/messages", get(list_messages).post(send_message))
        .layer(axum::middleware::map_response(harden))
}

/// Never cached, never indexed, no referrer.
async fn harden(mut response: Response) -> Response {
    let headers = response.headers_mut();
    headers.insert(CACHE_CONTROL, HeaderValue::from_static("no-store"));
    headers.insert(
        HeaderName::from_static("x-robots-tag"),
        HeaderValue::from_static("noindex"),
    );
    headers.insert(REFERRER_POLICY, HeaderValue::from_static("no-referrer"));
    response
}

/// The request's headers and what it brings besides the session.
struct Ctx {
    parts: RequestParts,
    headers: HeaderMap,
}

impl<S: Send + Sync> FromRequestParts<S> for Ctx {
    type Rejection = Infallible;

    fn from_request_parts(
        parts: &mut Parts,
        _state: &S,
    ) -> impl Future<Output = Result<Self, Self::Rejection>> + Send {
        std::future::ready(Ok(Self {
            parts: RequestParts::of(parts),
            headers: parts.headers.clone(),
        }))
    }
}

// ── answers ────────────────────────────────────────────────────────────────

fn not_found() -> Response {
    ApiError::not_found("Meeting", None).into_response()
}

fn unauthorized() -> Response {
    ApiError::new(
        StatusCode::UNAUTHORIZED,
        "UNAUTHORIZED",
        "The session expired",
    )
    .into_response()
}

fn no_longer_in_meeting() -> Response {
    ApiError::new(
        StatusCode::FORBIDDEN,
        "FORBIDDEN",
        "You are no longer in this meeting",
    )
    .into_response()
}

fn waiting_for_host() -> Response {
    ApiError::new(
        StatusCode::FORBIDDEN,
        "WAITING_FOR_HOST",
        "Wait for the host to let you in",
    )
    .into_response()
}

fn workspace_only() -> Response {
    ApiError::new(
        StatusCode::FORBIDDEN,
        "WORKSPACE_ONLY",
        "This meeting is restricted to workspace members",
    )
    .into_response()
}

/// The 403 of a meeting for invited people only (the member join's too).
pub(crate) fn invite_only() -> Response {
    ApiError::new(
        StatusCode::FORBIDDEN,
        "INVITE_ONLY",
        "You are not invited to this meeting",
    )
    .into_response()
}

/// The guest's name holds a word the workspace blocks (`crate::settings`).
fn name_not_allowed() -> Response {
    ApiError::new(
        StatusCode::BAD_REQUEST,
        "NAME_NOT_ALLOWED",
        "This name can't be used in this meeting",
    )
    .into_response()
}

fn meeting_locked() -> Response {
    ApiError::new(
        StatusCode::FORBIDDEN,
        "MEETING_LOCKED",
        "This meeting is locked. New participants are not allowed.",
    )
    .into_response()
}

fn meeting_cancelled() -> Response {
    ApiError::new(
        StatusCode::BAD_REQUEST,
        "MEETING_CANCELLED",
        "Meeting is cancelled",
    )
    .into_response()
}

fn rate_limited() -> Response {
    ApiError::new(
        StatusCode::TOO_MANY_REQUESTS,
        "RATE_LIMITED",
        "Too many requests. Try again in a minute.",
    )
    .with_retry_after(60)
    .into_response()
}

fn not_configured() -> Response {
    ApiError::unavailable("Guest access is not configured").into_response()
}

fn failed(error: &dyn std::fmt::Display, what: &str) -> Response {
    tracing::error!(%error, "[meet-guest] {what}");
    ApiError::internal().into_response()
}

// ── limits ─────────────────────────────────────────────────────────────────

/// The 429 when `subject` has used up `max` hits on `route` this minute. A
/// counter that can't be reached lets the request through (and is logged).
async fn limited(
    state: &MeetState,
    parts: &RequestParts,
    route: &str,
    subject: &str,
    max: u32,
) -> Option<Response> {
    let cache = parts.cache(state)?;
    let counters: Arc<dyn RateLimitCounters> = Arc::new(CacheRateLimitCounters::new(cache));
    match consume_rate_limit(
        Some(&counters),
        "meet-guest",
        &format!("{route}:{subject}"),
        max,
        WINDOW_SECONDS,
    )
    .await
    {
        RateLimitOutcome::Limited => Some(rate_limited()),
        RateLimitOutcome::Allowed | RateLimitOutcome::Unavailable => None,
    }
}

/// [`limited`] per caller address.
async fn ip_limit(state: &MeetState, ctx: &Ctx, route: &str, max: u32) -> Option<Response> {
    let ip = forwarded_client_ip(&ctx.headers, state.trusted_proxies);
    limited(
        state,
        &ctx.parts,
        route,
        &format!("ip:{}", ip.as_deref().unwrap_or("unknown")),
        max,
    )
    .await
}

// ── the guest token ────────────────────────────────────────────────────────

/// What a guest token says. A request is valid only while the participant of
/// that join is still the session's (see [`live_participant`]).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
struct Claims {
    v: u8,
    /// `workspaces.id`.
    ws: String,
    #[serde(rename = "meetingId")]
    meeting_id: String,
    #[serde(rename = "sessionId")]
    session_id: String,
    #[serde(rename = "guestUserId")]
    guest_user_id: String,
    /// The video provider's participant id of this join.
    #[serde(rename = "participantId")]
    participant_id: String,
    /// Unix seconds.
    exp: i64,
}

/// The token key: `HMAC(secret, label)`, so the server secret itself never
/// signs a token and no other use of it can mint one.
fn token_key(secret: &str) -> hmac::Key {
    let base = hmac::Key::new(hmac::HMAC_SHA256, secret.as_bytes());
    let derived = hmac::sign(&base, KEY_LABEL.as_bytes());
    hmac::Key::new(hmac::HMAC_SHA256, derived.as_ref())
}

/// `base64url(payload).base64url(HMAC-SHA256(key, base64url(payload)))`.
fn sign(secret: &str, claims: &Claims) -> Option<String> {
    let payload = URL_SAFE_NO_PAD.encode(serde_json::to_vec(claims).ok()?);
    let tag = hmac::sign(&token_key(secret), payload.as_bytes());
    Some(format!(
        "{payload}.{}",
        URL_SAFE_NO_PAD.encode(tag.as_ref())
    ))
}

/// The claims of an untampered, unexpired token (`now` in Unix seconds). The
/// signature is compared in constant time.
fn verify(secret: &str, token: &str, now: i64) -> Option<Claims> {
    let (payload, signature) = token.split_once('.')?;
    if signature.contains('.') {
        return None;
    }
    let signature = URL_SAFE_NO_PAD.decode(signature).ok()?;
    hmac::verify(&token_key(secret), payload.as_bytes(), &signature).ok()?;
    let claims: Claims = serde_json::from_slice(&URL_SAFE_NO_PAD.decode(payload).ok()?).ok()?;
    (claims.v == 1 && claims.exp > now).then_some(claims)
}

fn bearer(headers: &HeaderMap) -> Option<&str> {
    headers
        .get(AUTHORIZATION)?
        .to_str()
        .ok()?
        .strip_prefix("Bearer ")
        .map(str::trim)
        .filter(|token| !token.is_empty())
}

fn unix_now() -> i64 {
    now_ms() / 1000
}

/// The server secret, or the 503: without it no token can be issued.
#[allow(
    clippy::result_large_err,
    reason = "the Err is the ready HTTP response"
)]
fn secret(parts: &RequestParts) -> Result<String, Response> {
    parts.env(SECRET_NAME).ok_or_else(|| {
        tracing::error!("[meet-guest] {SECRET_NAME} is not set: guest access is off");
        not_configured()
    })
}

/// The claims of the request's bearer token, or the 401 / 503.
#[allow(
    clippy::result_large_err,
    reason = "the Err is the ready HTTP response"
)]
fn claims_of(ctx: &Ctx) -> Result<Claims, Response> {
    let secret = secret(&ctx.parts)?;
    bearer(&ctx.headers)
        .and_then(|token| verify(&secret, token, unix_now()))
        .ok_or_else(unauthorized)
}

// ── the meeting's state, as pure rules ─────────────────────────────────────

/// `isScheduled`.
fn is_scheduled(meeting: &Value) -> bool {
    text(meeting, "scheduledStart").is_some() || text(meeting, "scheduledEnd").is_some()
}

/// `effectiveMeetingStatus`: unscheduled meetings are reusable rooms, so one
/// closed as `completed` before reusable links existed reads `scheduled`.
fn effective_status(meeting: &Value) -> &str {
    match text(meeting, "status").unwrap_or("scheduled") {
        "completed" if !is_scheduled(meeting) => "scheduled",
        status => status,
    }
}

/// The status as the portal reads it: `in_progress` is `active`.
fn public_status(meeting: &Value) -> &str {
    match effective_status(meeting) {
        "in_progress" => "active",
        status => status,
    }
}

/// The attendee of `meeting` with this (lowercase) email.
fn find_attendee<'a>(meeting: &'a Value, email: &str) -> Option<&'a Value> {
    meeting["attendees"].as_array()?.iter().find(|attendee| {
        text(attendee, "email").is_some_and(|candidate| candidate.trim().to_lowercase() == email)
    })
}

/// `isInvitedAttendee`: an attendee the organizer invited. A walk-in is
/// written to the list on a guest's first attempt and must not count, or one
/// attempt would skip the waiting room and the lock for every later one.
pub(crate) fn is_invited(meeting: &Value, email: &str) -> bool {
    find_attendee(meeting, email)
        .is_some_and(|attendee| text(attendee, "source") != Some("walk_in"))
}

/// What the rules say a guest's join attempt does.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum Verdict {
    /// The host removed this guest from the running session.
    Removed,
    Cancelled,
    Ended,
    WorkspaceOnly,
    InviteOnly,
    /// Try again later; the portal asks again every few seconds.
    Waiting(&'static str),
    Locked,
    /// Let in (once a session is running): `invited` picks the preset,
    /// `add_attendee` records a walk-in.
    Admit {
        invited: bool,
        add_attendee: bool,
    },
}

/// The join rules, in order. `session` is the meeting's active session when it
/// has not ended. `email` is lowercase.
fn join_verdict(meeting: &Value, session: Option<&Value>, email: &str) -> Verdict {
    if session.is_some_and(|session| guest_removed(&session["metadata"], email)) {
        return Verdict::Removed;
    }
    if text(meeting, "status") == Some("cancelled") {
        return Verdict::Cancelled;
    }
    if effective_status(meeting) == "completed" {
        return Verdict::Ended;
    }
    let access = text(meeting, "accessType");
    if access == Some("workspace") {
        return Verdict::WorkspaceOnly;
    }
    let invited = is_invited(meeting, email);
    if access == Some("invited_only") && !invited {
        return Verdict::InviteOnly;
    }
    if truthy(meeting.get("hostMustJoinFirst")) && !host_present(meeting, session) {
        return Verdict::Waiting("host_must_join_first");
    }
    if truthy(meeting.get("lockAfterStart"))
        && !invited
        && session.is_some_and(|session| text(session, "status") == Some("active"))
    {
        return Verdict::Locked;
    }
    Verdict::Admit {
        invited,
        add_attendee: find_attendee(meeting, email).is_none(),
    }
}

/// The participant of the token's join, while it is the one in the room: the
/// session is the meeting's active one, has not ended, and the participant
/// with the guest's user id still has the token's participant id and has not
/// left (a rejoin replaces the entry, so older tokens stop working).
fn live_participant<'a>(meeting: &Value, session: &'a Value, claims: &Claims) -> Option<&'a Value> {
    if text(session, "status") == Some("ended")
        || text(session, "id") != Some(claims.session_id.as_str())
        || text(meeting, "activeSessionId") != Some(claims.session_id.as_str())
    {
        return None;
    }
    own_participant(session, claims).filter(|p| !truthy(p.get("leftAt")))
}

/// The session's entry of the token's join (even one that has left).
fn own_participant<'a>(session: &'a Value, claims: &Claims) -> Option<&'a Value> {
    session["participants"].as_array()?.iter().find(|p| {
        text(p, "userId") == Some(claims.guest_user_id.as_str())
            && text(p, "cfSessionId") == Some(claims.participant_id.as_str())
    })
}

/// `hostControls` with the defaults a never-set column reads as.
fn host_controls(meeting: &Value) -> Value {
    let flag = |key: &str, default: bool| meeting[key].as_bool().unwrap_or(default);
    json!({
        "hostManagement": flag("hostManagement", true),
        "allowScreenShare": flag("allowScreenShare", true),
        "allowMicrophone": flag("allowMicrophone", true),
        "allowVideo": flag("allowVideo", true),
        "allowHandRaise": flag("allowHandRaise", true),
        "allowReactions": flag("allowReactions", true),
        "allowAnnotations": flag("allowAnnotations", true),
        "allowVirtualBackgrounds": flag("allowVirtualBackgrounds", true),
        "allowParticipantRecord": flag("allowParticipantRecord", false),
        "allowThirdPartyAccess": flag("allowThirdPartyAccess", true),
        "noiseCancellation": flag("noiseCancellation", true),
        "enableCaptions": flag("enableCaptions", false),
        "autoRecord": flag("autoRecord", false),
        "hostMustJoinFirst": flag("hostMustJoinFirst", false),
        "lockAfterStart": flag("lockAfterStart", false),
        "autoEndOnInactivity": flag("autoEndOnInactivity", true),
        "autoEndInactivityMinutes": meeting["autoEndInactivityMinutes"].as_i64().unwrap_or(10),
    })
}

/// The first five attendees as the landing page shows them: a name and a
/// picture, never an email.
fn attendee_cards(meeting: &Value) -> Vec<Value> {
    meeting["attendees"]
        .as_array()
        .map(|all| {
            all.iter()
                .take(5)
                .map(|a| {
                    let name = text(a, "name")
                        .map(str::trim)
                        .filter(|name| !name.is_empty())
                        .unwrap_or("Guest");
                    json!({ "name": name, "avatar": text(a, "avatar").filter(|a| !a.is_empty()) })
                })
                .collect()
        })
        .unwrap_or_default()
}

// ── workspace and meeting lookups ──────────────────────────────────────────

/// The workspace a guest link names, with its tenant database.
struct Workspace {
    id: String,
    name: String,
    db: PgPool,
}

/// A workspace by its id or its identity provider's organization id. Unknown,
/// deleted and suspended workspaces are the same 404; nothing is provisioned.
#[allow(
    clippy::result_large_err,
    reason = "the Err is the ready HTTP response"
)]
async fn workspace(
    state: &MeetState,
    parts: &RequestParts,
    reference: &str,
) -> Result<Workspace, Response> {
    let reference = reference.trim();
    if reference.is_empty() || reference.len() > 255 || reference.chars().any(char::is_whitespace) {
        return Err(not_found());
    }
    let Some(master) = parts.master(state) else {
        return Err(failed(&"no master database", "workspace lookup"));
    };
    let row: Option<(String, String)> = workspaces::Entity::find()
        .select_only()
        .columns([workspaces::Column::Id, workspaces::Column::Name])
        .filter(
            Condition::any()
                .add(workspaces::Column::Id.eq(reference))
                .add(workspaces::Column::ClerkOrgId.eq(reference)),
        )
        .filter(workspaces::Column::DeletedAt.is_null())
        .filter(workspaces::Column::IsActive.eq(true))
        .into_tuple()
        .one(&orm(&master))
        .await
        .map_err(|error| failed(&error, "workspace lookup"))?;
    let Some((id, name)) = row else {
        return Err(not_found());
    };
    let db = parts
        .tenant(state, &id)
        .await
        .map_err(|error| failed(&error, "tenant database"))?;
    Ok(Workspace { id, name, db })
}

/// The meeting with this join code.
async fn meeting_by_code(db: &PgPool, join_code: &str) -> Result<Option<Value>, DbErr> {
    if join_code.is_empty() || join_code.len() > 50 || join_code.chars().any(char::is_whitespace) {
        return Ok(None);
    }
    meetings::Entity::find()
        .filter(meetings::Column::JoinCode.eq(join_code))
        .filter(meetings::Column::DeletedAt.is_null())
        .one(&orm(db))
        .await?
        .map(row_json)
        .transpose()
}

/// The meeting's running (not ended) session, if it has one.
async fn running_session(db: &PgPool, meeting: &Value) -> Result<Option<Value>, DbErr> {
    let Some(id) = text(meeting, "activeSessionId").filter(|id| !id.is_empty()) else {
        return Ok(None);
    };
    Ok(lifecycle::session_row(db, id)
        .await?
        .filter(|session| text(session, "status") != Some("ended")))
}

/// An entity event of a guest's doing, from the guest's own user id.
fn publish(
    state: &MeetState,
    workspace_id: &str,
    guest_user_id: &str,
    event: weldsuite_catalogs::entity_events::EventName,
    id: &str,
    data: &Value,
) {
    let context = EventContext::new(workspace_id, guest_user_id, EventSource::Api);
    publish_entity_event(&state.events, &context, event, id, data);
}

// ── GET /meetings/{workspace}/{joinCode} ───────────────────────────────────

async fn info(
    State(state): State<MeetState>,
    ctx: Ctx,
    Path((reference, join_code)): Path<(String, String)>,
) -> Response {
    if let Some(response) = ip_limit(&state, &ctx, "info", INFO_LIMIT).await {
        return response;
    }
    let workspace = match workspace(&state, &ctx.parts, &reference).await {
        Ok(workspace) => workspace,
        Err(response) => return response,
    };
    let meeting = match meeting_by_code(&workspace.db, &join_code).await {
        Ok(Some(meeting)) => meeting,
        Ok(None) => return not_found(),
        Err(error) => return failed(&error, "meeting lookup"),
    };
    if text(&meeting, "accessType") == Some("workspace") {
        return workspace_only();
    }
    let organizer = match text(&meeting, "organizerId") {
        Some(id) if !id.is_empty() => {
            member_name(&workspace.db, id)
                .await
                .unwrap_or_else(|error| {
                    tracing::warn!(%error, "[meet-guest] organizer lookup failed");
                    None
                })
        }
        _ => None,
    };
    let attendee_count = meeting["attendees"].as_array().map_or(0, Vec::len);
    Data(json!({
        "meetingId": meeting["id"],
        "title": meeting["title"],
        "scheduledStart": meeting["scheduledStart"],
        "scheduledEnd": meeting["scheduledEnd"],
        "status": public_status(&meeting),
        "organizerName": organizer.filter(|name| !name.trim().is_empty()).unwrap_or_else(|| "Host".to_owned()),
        "workspaceName": Some(workspace.name).filter(|name| !name.is_empty()),
        "hasActiveSession": text(&meeting, "activeSessionId").is_some_and(|id| !id.is_empty()),
        "attendees": attendee_cards(&meeting),
        "attendeeCount": attendee_count,
        "waitingRoom": truthy(meeting.get("waitingRoom")),
    }))
    .into_response()
}

// ── POST /meetings/{workspace}/{joinCode}/join ─────────────────────────────

/// The join body: a name and an email, the email in lowercase.
fn read_join(headers: &HeaderMap, body: &Bytes) -> Result<(String, String), Box<Response>> {
    validate(headers, body, |issues, fields| {
        let name = issues
            .text_with(
                fields,
                "name",
                Presence::Required,
                Text::trimmed(Some(1), Some(255)),
            )
            .into_option();
        let email = issues
            .text_with(
                fields,
                "email",
                Presence::Required,
                Text {
                    trim: true,
                    lowercase: true,
                    format: Some(Format::Email),
                    min: Some(1),
                    max: Some(255),
                },
            )
            .into_option();
        (name.unwrap_or_default(), email.unwrap_or_default())
    })
}

async fn join(
    State(state): State<MeetState>,
    ctx: Ctx,
    Path((reference, join_code)): Path<(String, String)>,
    body: Bytes,
) -> Response {
    if let Some(response) = ip_limit(&state, &ctx, "join", JOIN_LIMIT).await {
        return response;
    }
    let (name, email) = match read_join(&ctx.headers, &body) {
        Ok(fields) => fields,
        Err(response) => return *response,
    };
    let secret = match secret(&ctx.parts) {
        Ok(secret) => secret,
        Err(response) => return response,
    };
    let workspace = match workspace(&state, &ctx.parts, &reference).await {
        Ok(workspace) => workspace,
        Err(response) => return response,
    };
    match join_meeting(
        &state, &ctx.parts, &secret, &workspace, &join_code, &name, &email,
    )
    .await
    {
        Ok(response) => response,
        Err(error) => failed(&error, "join"),
    }
}

async fn join_meeting(
    state: &MeetState,
    parts: &RequestParts,
    secret: &str,
    workspace: &Workspace,
    join_code: &str,
    name: &str,
    email: &str,
) -> Result<Response, String> {
    let db = &workspace.db;
    let Some(meeting) = meeting_by_code(db, join_code)
        .await
        .map_err(|e| e.to_string())?
    else {
        return Ok(not_found());
    };
    let session = running_session(db, &meeting)
        .await
        .map_err(|e| e.to_string())?;
    let verdict = join_verdict(&meeting, session.as_ref(), email);
    // Checked before the guest waits too, and before their name is stored.
    if matches!(verdict, Verdict::Waiting(_) | Verdict::Admit { .. })
        && name_blocked(db, name).await.map_err(|e| e.to_string())?
    {
        return Ok(name_not_allowed());
    }
    let (invited, add_attendee) = match verdict {
        Verdict::Removed => return Ok(Data(json!({ "status": "removed" })).into_response()),
        Verdict::Cancelled => return Ok(meeting_cancelled()),
        Verdict::Ended => return Ok(Data(json!({ "status": "ended" })).into_response()),
        Verdict::WorkspaceOnly => return Ok(workspace_only()),
        Verdict::InviteOnly => return Ok(invite_only()),
        Verdict::Locked => return Ok(meeting_locked()),
        Verdict::Waiting(reason) => {
            return Ok(Data(json!({ "status": "waiting", "reason": reason })).into_response());
        }
        Verdict::Admit {
            invited,
            add_attendee,
        } => (invited, add_attendee),
    };
    let meeting_id = text(&meeting, "id").unwrap_or_default().to_owned();
    if add_attendee {
        add_walk_in(state, workspace, &meeting, email, name)
            .await
            .map_err(|e| e.to_string())?;
    }
    // The portal never starts a session: it asks again until a member has.
    let Some(session) = session else {
        return Ok(Data(json!({ "status": "waiting", "reason": "not_started" })).into_response());
    };
    let Some(room) = text(&session, "cfAppId")
        .filter(|room| !room.is_empty())
        .map(str::to_owned)
    else {
        return Err("session has no room".to_owned());
    };
    let session_id = text(&session, "id").unwrap_or_default().to_owned();

    ensure_presets_for(state, parts).await?;
    let mut store = avatars_for(state, parts);
    store.master = store.master.or_else(|| parts.master(state));
    let guest_user_id = format!("guest:{email}");
    let link = participants::resolve(
        db,
        &store,
        &workspace.id,
        Input {
            user_id: Some(&guest_user_id),
            name: Some(name),
            email: Some(email),
        },
    )
    .await;
    let avatar = link.avatar_url.clone().filter(|avatar| !avatar.is_empty());
    // A walk-up guest waits for the host when the meeting has a waiting
    // room; an invited one is trusted already.
    let waiting_room = truthy(meeting.get("waitingRoom")) && !invited;
    let captions = meeting["enableCaptions"].as_bool() == Some(true);
    let env = lifecycle_env_for(state, parts);
    let joined = env
        .video
        .add_participant(
            &room,
            &NewParticipant {
                name: name.to_owned(),
                custom_participant_id: guest_user_id.clone(),
                preset_name: Some(guest_preset(waiting_room, captions).to_owned()),
                picture: avatar.clone(),
            },
        )
        .await
        .map_err(|e| e.to_string())?;
    let mut participant = build_participant(
        &guest_user_id,
        name,
        avatar.as_deref(),
        &link,
        &joined.participant_id,
    );
    // Chat waits for the host too: see `present`.
    if waiting_room {
        participant[IN_WAITING_ROOM] = json!(true);
    }
    let (_, previous) = save_participant(db, &session, &session_id, &guest_user_id, participant)
        .await
        .map_err(|e| e.to_string())?;
    // A rejoin: the older connection goes.
    if let Some(old) =
        lifecycle::superseded_cf_session_id(previous.as_ref(), &joined.participant_id)
    {
        let video = Arc::clone(&env.video);
        let room = room.clone();
        state.events.tracker().spawn(async move {
            if let Err(error) = video.remove_participant(&room, &old).await {
                tracing::warn!(%error, "[meet-guest] removing a superseded connection failed");
            }
        });
    }
    publish(
        state,
        &workspace.id,
        &guest_user_id,
        MEETING_SESSION_UPDATED,
        &session_id,
        &json!({
            "id": session_id,
            "meetingId": meeting_id,
            "status": "active",
            "guestJoined": guest_user_id,
        }),
    );
    let claims = Claims {
        v: 1,
        ws: workspace.id.clone(),
        meeting_id: meeting_id.clone(),
        session_id: session_id.clone(),
        guest_user_id: guest_user_id.clone(),
        participant_id: joined.participant_id,
        exp: unix_now() + TOKEN_SECONDS,
    };
    let guest_token = sign(secret, &claims).ok_or("the guest token could not be signed")?;
    let video = client_settings(|key| parts.env(key));
    let (provider, url) = match video.provider {
        ClientProvider::LiveKit => ("livekit", video.url),
        ClientProvider::RealtimeKit => ("realtimekit", None),
    };
    Ok(Data(json!({
        "status": "joined",
        "meetingId": meeting_id,
        "sessionId": session_id,
        "meetingTitle": meeting["title"],
        "authToken": joined.token,
        "guestToken": guest_token,
        "guestUserId": guest_user_id,
        "videoProvider": provider,
        "videoUrl": url,
        "waitingRoom": waiting_room,
        "hostControls": host_controls(&meeting),
    }))
    .into_response())
}

/// Record the guest on the meeting's attendees, marked as a walk-in so it
/// never counts as an invitation. Appended in the statement itself, so two
/// guests arriving together both stay.
async fn add_walk_in(
    state: &MeetState,
    workspace: &Workspace,
    meeting: &Value,
    email: &str,
    name: &str,
) -> Result<(), DbErr> {
    let id = text(meeting, "id").unwrap_or_default();
    let guest = json!([{
        "userId": "",
        "email": email,
        "name": name,
        "status": "accepted",
        "role": "attendee",
        "source": "walk_in",
    }]);
    let attendees = Func::coalesce([Expr::col(meetings::Column::Attendees), Expr::val(json!([]))]);
    meetings::Entity::update_many()
        .col_expr(
            meetings::Column::Attendees,
            PgExpr::concat(Expr::expr(attendees), Expr::val(guest)),
        )
        .col_expr(
            meetings::Column::UpdatedAt,
            Expr::value(weldsuite_db::utc_now()),
        )
        .filter(meetings::Column::Id.eq(id))
        .exec(&orm(&workspace.db))
        .await?;
    publish(
        state,
        &workspace.id,
        &format!("guest:{email}"),
        MEETING_UPDATED,
        id,
        &json!({
            "id": id,
            "title": meeting["title"],
            "status": meeting["status"],
            "hostId": meeting["organizerId"],
            "walkInAdded": true,
        }),
    );
    Ok(())
}

// ── POST /leave ────────────────────────────────────────────────────────────

async fn leave(State(state): State<MeetState>, ctx: Ctx) -> Response {
    let claims = match claims_of(&ctx) {
        Ok(claims) => claims,
        Err(response) => return response,
    };
    let Ok(workspace) = workspace(&state, &ctx.parts, &claims.ws).await else {
        return unauthorized();
    };
    match leave_session(&state, &ctx.parts, &workspace, &claims).await {
        Ok(()) => Data(json!({ "ok": true })).into_response(),
        Err(error) => failed(&error, "leave"),
    }
}

/// Stamp `leftAt` on the guest's entry, and end the session when nobody is
/// left. A session that has ended, or an entry a rejoin replaced or that has
/// already left, is left as it is.
async fn leave_session(
    state: &MeetState,
    parts: &RequestParts,
    workspace: &Workspace,
    claims: &Claims,
) -> Result<(), DbErr> {
    let db = &workspace.db;
    let Some(session) = lifecycle::session_row(db, &claims.session_id).await? else {
        return Ok(());
    };
    if text(&session, "status") == Some("ended") {
        return Ok(());
    }
    let mut all = session["participants"]
        .as_array()
        .cloned()
        .unwrap_or_default();
    let Some(entry) = all.iter_mut().find(|p| {
        text(p, "userId") == Some(claims.guest_user_id.as_str())
            && text(p, "cfSessionId") == Some(claims.participant_id.as_str())
            && !truthy(p.get("leftAt"))
    }) else {
        return Ok(());
    };
    if let Some(object) = entry.as_object_mut() {
        object.insert("leftAt".into(), json!(now()));
    }
    let active = all.iter().filter(|p| !truthy(p.get("leftAt"))).count();
    set_participants(db, &claims.session_id, all).await?;
    if active == 0 {
        let env = lifecycle_env_for(state, parts);
        let outcome = lifecycle::end_session_if_empty(
            state,
            &env,
            db,
            &workspace.id,
            &claims.session_id,
            &session,
            &claims.meeting_id,
        )
        .await?;
        tracing::debug!(
            ended = outcome == EndIfEmpty::Ended,
            "[meet-guest] the last guest left"
        );
    }
    publish(
        state,
        &workspace.id,
        &claims.guest_user_id,
        MEETING_SESSION_UPDATED,
        &claims.session_id,
        &json!({
            "id": claims.session_id,
            "meetingId": claims.meeting_id,
            "guestLeft": claims.guest_user_id,
        }),
    );
    Ok(())
}

async fn set_participants(db: &PgPool, session_id: &str, all: Vec<Value>) -> Result<(), DbErr> {
    use weldsuite_schema::tenant::meeting_sessions::{self, Column as Session};
    meeting_sessions::Entity::update_many()
        .col_expr(Session::Participants, Expr::value(Value::Array(all)))
        .col_expr(Session::UpdatedAt, Expr::value(weldsuite_db::utc_now()))
        .filter(Session::Id.eq(session_id))
        .exec(&orm(db))
        .await?;
    Ok(())
}

// ── chat ───────────────────────────────────────────────────────────────────

/// A guest whose token is still the one in the room: the workspace, the
/// claims and the session's entry of the guest.
struct Present {
    workspace: Workspace,
    claims: Claims,
    participant: Value,
}

#[allow(
    clippy::result_large_err,
    reason = "the Err is the ready HTTP response"
)]
async fn present(state: &MeetState, ctx: &Ctx) -> Result<Present, Response> {
    let claims = claims_of(ctx)?;
    let workspace = workspace(state, &ctx.parts, &claims.ws)
        .await
        .map_err(|_| unauthorized())?;
    let db = &workspace.db;
    let session = lifecycle::session_row(db, &claims.session_id)
        .await
        .map_err(|error| failed(&error, "session lookup"))?;
    let meeting = lifecycle::meeting_row(db, &claims.meeting_id)
        .await
        .map_err(|error| failed(&error, "meeting lookup"))?;
    let (participant, room) = match (&meeting, &session) {
        (Some(meeting), Some(session)) => (
            live_participant(meeting, session, &claims).cloned(),
            text(session, "cfAppId").unwrap_or_default().to_owned(),
        ),
        _ => (None, String::new()),
    };
    let Some(participant) = participant else {
        return Err(no_longer_in_meeting());
    };
    // A guest who joined through the waiting room reads and writes the chat
    // only once a host has let them in. The host admits in the video room,
    // so the provider is asked; one that can't tell (`RealtimeKit`, whose
    // waiting room lives in its clients) leaves it to the portal, which opens
    // the chat only in the room.
    if truthy(participant.get(IN_WAITING_ROOM)) {
        let video = lifecycle_env_for(state, &ctx.parts).video;
        match video.waiting(&room, &claims.participant_id).await {
            Ok(Some(true)) => return Err(waiting_for_host()),
            Ok(Some(false) | None) => {}
            Err(error) => return Err(failed(&error, "waiting-room check")),
        }
    }
    Ok(Present {
        workspace,
        claims,
        participant,
    })
}

async fn list_messages(
    State(state): State<MeetState>,
    ctx: Ctx,
    RawQuery(query): RawQuery,
) -> Response {
    let present = match present(&state, &ctx).await {
        Ok(present) => present,
        Err(response) => return response,
    };
    let subject = format!(
        "{}:{}",
        present.claims.session_id, present.claims.participant_id
    );
    if let Some(response) = limited(
        &state,
        &ctx.parts,
        "messages:read",
        &subject,
        MESSAGES_READ_LIMIT,
    )
    .await
    {
        return response;
    }
    let before = query_param(query.as_deref(), "before").filter(|b| !b.is_empty());
    let limit = query_param(query.as_deref(), "limit")
        .and_then(|raw| js_parse_int(&raw))
        .map_or(50.0, |limit| limit.clamp(1.0, 100.0));
    match meeting_chat(
        &present.workspace.db,
        &present.claims.meeting_id,
        before.as_deref(),
        limit,
    )
    .await
    {
        Ok(answer) => Data(answer).into_response(),
        Err(error) => failed(&error, "message list"),
    }
}

/// The chat body: `content` (trimmed, 1 to 4000) and an optional rich-text
/// `htmlContent` (up to 20000).
fn read_message(
    headers: &HeaderMap,
    body: &Bytes,
) -> Result<(String, Option<String>), Box<Response>> {
    validate(headers, body, |issues, fields| {
        let content = issues
            .text_with(
                fields,
                "content",
                Presence::Required,
                Text::trimmed(Some(1), Some(4000)),
            )
            .into_option();
        let html = issues
            .text(
                fields,
                "htmlContent",
                Presence::Optional,
                None,
                Some(20_000),
            )
            .into_option();
        (content.unwrap_or_default(), html)
    })
}

async fn send_message(State(state): State<MeetState>, ctx: Ctx, body: Bytes) -> Response {
    let claims = match claims_of(&ctx) {
        Ok(claims) => claims,
        Err(response) => return response,
    };
    let subject = format!("{}:{}", claims.session_id, claims.participant_id);
    if let Some(response) = limited(
        &state,
        &ctx.parts,
        "messages:write",
        &subject,
        MESSAGES_WRITE_LIMIT,
    )
    .await
    {
        return response;
    }
    let (content, html) = match read_message(&ctx.headers, &body) {
        Ok(fields) => fields,
        Err(response) => return *response,
    };
    let present = match present(&state, &ctx).await {
        Ok(present) => present,
        Err(response) => return response,
    };
    let author_name = text(&present.participant, "userName")
        .filter(|name| !name.is_empty())
        .unwrap_or("Guest")
        .to_owned();
    let picture = text(&present.participant, "userAvatar")
        .filter(|avatar| !avatar.is_empty())
        .map(str::to_owned);
    let stored = store_message(
        &state,
        &present.workspace.db,
        &NewMessage {
            meeting_id: &present.claims.meeting_id,
            author_id: &present.claims.guest_user_id,
            author_name: &author_name,
            picture: picture.as_deref(),
            content: &content,
            html: html.as_deref(),
            attachments: None,
        },
    )
    .await;
    let (id, message) = match stored {
        Ok(stored) => stored,
        Err(error) => return failed(&error, "message send"),
    };
    publish(
        &state,
        &present.workspace.id,
        &present.claims.guest_user_id,
        MEETING_MESSAGE_CREATED,
        &id,
        &json!({
            "id": id,
            "meetingId": present.claims.meeting_id,
            "authorId": present.claims.guest_user_id,
            "type": "message",
        }),
    );
    Created(message).into_response()
}

#[cfg(test)]
mod tests {
    use super::*;

    const SECRET: &str = "a-server-secret-of-some-length";

    fn claims() -> Claims {
        Claims {
            v: 1,
            ws: "ws_1".into(),
            meeting_id: "meet_1".into(),
            session_id: "msess_1".into(),
            guest_user_id: "guest:ann@example.com".into(),
            participant_id: "part_1".into(),
            exp: 2_000_000_000,
        }
    }

    #[test]
    fn a_token_round_trips_until_it_expires() {
        let token = sign(SECRET, &claims()).expect("signed");
        assert_eq!(verify(SECRET, &token, 1_900_000_000), Some(claims()));
        assert_eq!(verify(SECRET, &token, 2_000_000_000), None);
        assert_eq!(verify(SECRET, &token, 2_100_000_000), None);
    }

    #[test]
    fn a_token_is_refused_under_another_secret() {
        let token = sign(SECRET, &claims()).expect("signed");
        assert_eq!(verify("another-server-secret", &token, 1), None);
        // The raw secret is not the key: a tag made with it is refused.
        let payload = token.split_once('.').expect("two parts").0;
        let raw = hmac::sign(
            &hmac::Key::new(hmac::HMAC_SHA256, SECRET.as_bytes()),
            payload.as_bytes(),
        );
        let forged = format!("{payload}.{}", URL_SAFE_NO_PAD.encode(raw.as_ref()));
        assert_eq!(verify(SECRET, &forged, 1), None);
    }

    #[test]
    fn a_tampered_token_is_refused() {
        let token = sign(SECRET, &claims()).expect("signed");
        let (payload, signature) = token.split_once('.').expect("two parts");
        // A payload for another session under the original signature.
        let mut other = claims();
        other.session_id = "msess_2".into();
        let other = URL_SAFE_NO_PAD.encode(serde_json::to_vec(&other).expect("json"));
        assert_eq!(verify(SECRET, &format!("{other}.{signature}"), 1), None);
        // A flipped signature, a cut one, a longer one, extra parts, nothing.
        let mut flipped = signature.to_owned();
        flipped.replace_range(0..1, if signature.starts_with('A') { "B" } else { "A" });
        assert_eq!(verify(SECRET, &format!("{payload}.{flipped}"), 1), None);
        assert_eq!(
            verify(SECRET, &format!("{payload}.{}", &signature[1..]), 1),
            None
        );
        assert_eq!(verify(SECRET, &format!("{token}.x"), 1), None);
        assert_eq!(verify(SECRET, payload, 1), None);
        assert_eq!(verify(SECRET, "", 1), None);
        assert_eq!(verify(SECRET, ".", 1), None);
    }

    #[test]
    fn a_token_of_another_version_is_refused() {
        let mut next = claims();
        next.v = 2;
        let token = sign(SECRET, &next).expect("signed");
        assert_eq!(verify(SECRET, &token, 1), None);
    }

    #[test]
    fn the_bearer_is_read_from_the_header() {
        let mut headers = HeaderMap::new();
        assert_eq!(bearer(&headers), None);
        headers.insert(AUTHORIZATION, HeaderValue::from_static("Bearer abc.def"));
        assert_eq!(bearer(&headers), Some("abc.def"));
        headers.insert(AUTHORIZATION, HeaderValue::from_static("Basic abc"));
        assert_eq!(bearer(&headers), None);
        headers.insert(AUTHORIZATION, HeaderValue::from_static("Bearer "));
        assert_eq!(bearer(&headers), None);
    }

    fn meeting(overrides: &Value) -> Value {
        let mut meeting = json!({
            "id": "meet_1",
            "title": "Planning",
            "status": "scheduled",
            "accessType": "anyone_with_link",
            "organizerId": "user_host",
            "attendees": [],
            "scheduledStart": "2026-12-01T10:00:00.000Z",
            "scheduledEnd": "2026-12-01T11:00:00.000Z",
        });
        for (key, value) in overrides.as_object().expect("an object") {
            meeting[key] = value.clone();
        }
        meeting
    }

    fn session(overrides: &Value) -> Value {
        let mut session = json!({
            "id": "msess_1",
            "status": "active",
            "metadata": null,
            "participants": [{ "userId": "user_host", "cfSessionId": "p0" }],
        });
        for (key, value) in overrides.as_object().expect("an object") {
            session[key] = value.clone();
        }
        session
    }

    const EMAIL: &str = "ann@example.com";

    fn admit(invited: bool, add_attendee: bool) -> Verdict {
        Verdict::Admit {
            invited,
            add_attendee,
        }
    }

    #[test]
    fn a_status_is_effective_for_a_reusable_room() {
        let unscheduled = |status: &str| json!({ "status": status, "scheduledStart": null, "scheduledEnd": null });
        assert_eq!(public_status(&unscheduled("completed")), "scheduled");
        assert_eq!(public_status(&unscheduled("in_progress")), "active");
        assert_eq!(public_status(&unscheduled("cancelled")), "cancelled");
        assert_eq!(
            public_status(&meeting(&json!({ "status": "completed" }))),
            "completed"
        );
        assert_eq!(public_status(&meeting(&json!({}))), "scheduled");
        // A meeting that was only given an end is scheduled too.
        let ended_only = json!({ "status": "completed", "scheduledStart": null, "scheduledEnd": "2026-12-01T11:00:00.000Z" });
        assert_eq!(public_status(&ended_only), "completed");
    }

    #[test]
    fn an_open_meeting_admits_a_walk_up_guest_and_records_them_once() {
        let m = meeting(&json!({}));
        let s = session(&json!({}));
        assert_eq!(join_verdict(&m, Some(&s), EMAIL), admit(false, true));
        let with_walk_in =
            meeting(&json!({ "attendees": [{ "email": "ANN@example.com", "source": "walk_in" }] }));
        assert_eq!(
            join_verdict(&with_walk_in, Some(&s), EMAIL),
            admit(false, false)
        );
        let invited =
            meeting(&json!({ "attendees": [{ "email": "Ann@Example.com", "source": "invite" }] }));
        assert_eq!(join_verdict(&invited, Some(&s), EMAIL), admit(true, false));
        // Without a session the verdict is the same: the caller then waits.
        assert_eq!(join_verdict(&m, None, EMAIL), admit(false, true));
    }

    #[test]
    fn a_removed_guest_is_turned_away_before_any_other_rule() {
        let s =
            session(&json!({ "metadata": { "removedGuests": { EMAIL: { "removedBy": "u" } } } }));
        let cancelled = meeting(&json!({ "status": "cancelled", "accessType": "workspace" }));
        assert_eq!(join_verdict(&cancelled, Some(&s), EMAIL), Verdict::Removed);
        // Another guest is not.
        assert_ne!(
            join_verdict(&meeting(&json!({})), Some(&s), "bob@example.com"),
            Verdict::Removed
        );
    }

    #[test]
    fn a_cancelled_or_finished_meeting_refuses_before_access_rules() {
        let s = session(&json!({}));
        assert_eq!(
            join_verdict(&meeting(&json!({ "status": "cancelled" })), Some(&s), EMAIL),
            Verdict::Cancelled
        );
        assert_eq!(
            join_verdict(
                &meeting(&json!({ "status": "completed", "accessType": "workspace" })),
                None,
                EMAIL
            ),
            Verdict::Ended
        );
        // An unscheduled room closed earlier is reusable.
        let room = meeting(
            &json!({ "status": "completed", "scheduledStart": null, "scheduledEnd": null }),
        );
        assert_eq!(join_verdict(&room, Some(&s), EMAIL), admit(false, true));
    }

    #[test]
    fn access_rules_follow_the_meetings_access_type() {
        let s = session(&json!({}));
        assert_eq!(
            join_verdict(
                &meeting(&json!({ "accessType": "workspace" })),
                Some(&s),
                EMAIL
            ),
            Verdict::WorkspaceOnly
        );
        let invite_only = |attendees: Value| {
            meeting(&json!({ "accessType": "invited_only", "attendees": attendees }))
        };
        assert_eq!(
            join_verdict(&invite_only(json!([])), Some(&s), EMAIL),
            Verdict::InviteOnly
        );
        // A walk-in record is not an invitation.
        assert_eq!(
            join_verdict(
                &invite_only(json!([{ "email": EMAIL, "source": "walk_in" }])),
                Some(&s),
                EMAIL
            ),
            Verdict::InviteOnly
        );
        assert_eq!(
            join_verdict(
                &invite_only(json!([{ "email": EMAIL, "source": "invite" }])),
                Some(&s),
                EMAIL
            ),
            admit(true, false)
        );
    }

    #[test]
    fn the_host_must_be_in_the_session_when_the_meeting_says_so() {
        let strict = meeting(&json!({ "hostMustJoinFirst": true }));
        let without_host = session(&json!({ "participants": [{ "userId": "someone" }] }));
        let expected = Verdict::Waiting("host_must_join_first");
        assert_eq!(join_verdict(&strict, Some(&without_host), EMAIL), expected);
        assert_eq!(join_verdict(&strict, None, EMAIL), expected);
        assert_eq!(
            join_verdict(&strict, Some(&session(&json!({}))), EMAIL),
            admit(false, true)
        );
    }

    #[test]
    fn a_locked_meeting_keeps_walk_up_guests_out_of_a_running_session() {
        let locked = meeting(&json!({ "lockAfterStart": true }));
        assert_eq!(
            join_verdict(&locked, Some(&session(&json!({}))), EMAIL),
            Verdict::Locked
        );
        // A session still waiting for its first join is not running yet.
        assert_eq!(
            join_verdict(
                &locked,
                Some(&session(&json!({ "status": "waiting" }))),
                EMAIL
            ),
            admit(false, true)
        );
        let invited = meeting(
            &json!({ "lockAfterStart": true, "attendees": [{ "email": EMAIL, "source": "invite" }] }),
        );
        assert_eq!(
            join_verdict(&invited, Some(&session(&json!({}))), EMAIL),
            admit(true, false)
        );
    }

    #[test]
    fn a_token_counts_only_for_the_participant_in_the_room() {
        let m = meeting(&json!({ "activeSessionId": "msess_1" }));
        let c = claims();
        let s = session(&json!({ "participants": [{
            "userId": "guest:ann@example.com", "cfSessionId": "part_1", "userName": "Ann",
        }] }));
        assert!(live_participant(&m, &s, &c).is_some());
        // A rejoin replaced the entry under a new participant id.
        let rejoined = session(&json!({ "participants": [{
            "userId": "guest:ann@example.com", "cfSessionId": "part_2",
        }] }));
        assert!(live_participant(&m, &rejoined, &c).is_none());
        // The guest left.
        let left = session(&json!({ "participants": [{
            "userId": "guest:ann@example.com", "cfSessionId": "part_1", "leftAt": "2026-12-01T10:30:00.000Z",
        }] }));
        assert!(live_participant(&m, &left, &c).is_none());
        assert!(own_participant(&left, &c).is_some());
        // The session ended, or is no longer the meeting's.
        let ended =
            session(&json!({ "status": "ended", "participants": s["participants"].clone() }));
        assert!(live_participant(&m, &ended, &c).is_none());
        let moved_on = meeting(&json!({ "activeSessionId": "msess_2" }));
        assert!(live_participant(&moved_on, &s, &c).is_none());
        assert!(live_participant(&meeting(&json!({})), &s, &c).is_none());
    }

    #[test]
    fn the_landing_page_shows_five_names_and_pictures() {
        let attendees: Vec<Value> = (0..7)
            .map(|i| json!({ "name": format!("P{i}"), "email": format!("p{i}@x.io"), "avatar": "https://x.io/a.png" }))
            .chain([json!({ "name": " ", "email": "private@x.io" })])
            .collect();
        let cards = attendee_cards(&json!({ "attendees": attendees }));
        assert_eq!(cards.len(), 5);
        assert_eq!(
            cards[0],
            json!({ "name": "P0", "avatar": "https://x.io/a.png" })
        );
        let nameless = attendee_cards(&json!({ "attendees": [{ "email": "private@x.io" }] }));
        assert_eq!(nameless, vec![json!({ "name": "Guest", "avatar": null })]);
    }

    #[test]
    fn host_controls_fill_the_defaults() {
        let controls = host_controls(&json!({ "allowRecording": true, "allowVideo": false }));
        assert_eq!(controls["allowVideo"], json!(false));
        assert_eq!(controls["allowScreenShare"], json!(true));
        assert_eq!(controls["allowParticipantRecord"], json!(false));
        assert_eq!(controls["autoEndInactivityMinutes"], json!(10));
        assert_eq!(controls.as_object().map(serde_json::Map::len), Some(17));
    }

    #[test]
    fn the_guest_presets_follow_the_waiting_room_and_captions() {
        assert_eq!(guest_preset(false, false), "group_call_guest_v3");
        assert_eq!(guest_preset(true, false), "group_call_guest_waiting_v3");
        assert_eq!(guest_preset(false, true), "group_call_guest_captions_v1");
        assert_eq!(
            guest_preset(true, true),
            "group_call_guest_waiting_captions_v1"
        );
    }
}
