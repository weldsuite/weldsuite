//! `/api/meeting-sessions` (`routes/meeting-sessions/index.ts`): the active
//! and latest session of a meeting, start, join, leave, end, removing a
//! participant, the provider's recordings of a session and the CRUD. The
//! recording, transcript and summary routes are `crate::recording`'s.

use std::sync::Arc;

use axum::Router;
use axum::body::Bytes;
use axum::extract::{Path, RawQuery, State};
use axum::response::{IntoResponse, Response};
use axum::routing::{get, post};
use http::HeaderMap;
use sea_orm::sea_query::{Expr, Func, SelectStatement};
use sea_orm::{
    ActiveValue::Set, ColumnTrait, Condition, DbErr, EntityTrait, PaginatorTrait, QueryFilter,
    QueryOrder, QuerySelect, QueryTrait,
};
use serde_json::{Map, Value, json};
use time::PrimitiveDateTime;
use weldsuite_catalogs::entity_events::{
    MEETING_SESSION_CREATED, MEETING_SESSION_DELETED, MEETING_SESSION_UPDATED,
};
use weldsuite_db::{PgPool, orm};
use weldsuite_kit::validation::{Presence, Text};
use weldsuite_kit::{ApiError, Created, Data, NoContent, generate_id};
use weldsuite_permissions::{PermissionGate, PermissionQueries};
use weldsuite_schema::tenant::meeting_sessions::{self, Column as Session};
use weldsuite_schema::tenant::{meetings, workspace_members};
use weldsuite_video_rooms::{NewParticipant, RoomOptions, member_preset};

use crate::attendees;
use crate::guest::{invite_only, is_invited};
use crate::js::{js_limit, js_slice, now_ms, parse_ms, query_param, sql_limit, text, truthy};
use crate::lifecycle::{self, EndIfEmpty, Env};
use crate::meetings::Reader;
use crate::participants::{self, AvatarStore, Input, Link};
use crate::table::{WriteError, js_instant, now_both, row_json};
use crate::tables::MEETING_SESSIONS;
use crate::{Caller, MeetState, RequestParts, internal, now, publish, validate};

/// `RTK_SESSION_MAPPING_TTL_SECONDS`: the post-meeting mapping lives 14 days.
pub(crate) const SESSION_MAPPING_TTL_SECONDS: u64 = 14 * 24 * 60 * 60;

/// `SERVER_OWNED_MEETING_SESSION_FIELDS`.
const SERVER_OWNED: &[&str] = &[
    "id",
    "meetingId",
    "cfAppId",
    "rtkSessionId",
    "recordingEnabled",
    "recordingUrl",
    "recordingKey",
    "recordingStatus",
    "recordingRtkId",
    "recordingVideoKey",
    "recordingAudioKey",
    "recordingSizeBytes",
    "recordingDurationSeconds",
    "recordingReadyAt",
    "recordingError",
    "recordingParts",
    "aiTranscribeRequested",
    "aiSummarizeRequested",
    "aiLanguage",
    "transcriptionCreditsCharged",
    "summaryStatus",
    "summaryText",
    "summaryFormat",
    "summarySource",
    "summaryGeneratedAt",
    "summaryError",
    "summaryCreditsCharged",
    "createdAt",
    "updatedAt",
];

pub(crate) fn routes<Q>(gate: &Arc<PermissionGate<Q>>) -> Router<MeetState>
where
    Q: PermissionQueries + 'static,
{
    let need = |key: &str| gate.require([key.to_owned()]);
    Router::new()
        .route("/active", get(active).route_layer(need("sessions:read")))
        .route("/latest", get(latest).route_layer(need("sessions:read")))
        .route("/start", post(start).route_layer(need("sessions:create")))
        .route("/{id}/join", post(join).route_layer(need("sessions:read")))
        .route(
            "/{id}/leave",
            post(leave).route_layer(need("sessions:read")),
        )
        .route("/{id}/end", post(end).route_layer(need("sessions:read")))
        .route(
            "/{id}/participants/remove",
            post(remove_participant).route_layer(need("sessions:read")),
        )
        .merge(crate::recording::session_routes(gate))
        .route(
            "/{id}/recordings",
            get(provider_recordings).route_layer(need("sessions:read")),
        )
        .route("/", get(list).route_layer(need("sessions:read")))
        .route("/", post(create).route_layer(need("sessions:create")))
        .route("/{id}", get(detail).route_layer(need("sessions:read")))
        .route(
            "/{id}",
            axum::routing::patch(update).route_layer(need("sessions:update")),
        )
        .route(
            "/{id}",
            axum::routing::delete(remove).route_layer(need("sessions:delete")),
        )
}

/// The lifecycle's view of the request.
pub(crate) fn lifecycle_env(state: &MeetState, caller: &Caller) -> Env {
    lifecycle_env_for(state, &caller.parts)
}

/// [`lifecycle_env`] for a request without a signed-in caller (the guest
/// routes).
pub(crate) fn lifecycle_env_for(state: &MeetState, parts: &RequestParts) -> Env {
    Env {
        video: parts.video(state),
        cache: parts.cache(state),
    }
}

/// Where a new person's avatar goes (`STORAGE`, `R2_PUBLIC_URL`).
pub(crate) fn avatars(state: &MeetState, caller: &Caller) -> AvatarStore {
    avatars_for(state, &caller.parts)
}

/// [`avatars`] for a request without a signed-in caller.
pub(crate) fn avatars_for(state: &MeetState, parts: &RequestParts) -> AvatarStore {
    AvatarStore {
        bucket: parts.public_bucket(state),
        public_url: parts.env("R2_PUBLIC_URL"),
        master: parts.request_master().cloned(),
    }
}

/// `buildSessionParticipant(userId, userName, avatar, link, cfSessionId)`.
pub(crate) fn build_participant(
    user_id: &str,
    user_name: &str,
    avatar: Option<&str>,
    link: &Link,
    cf_session_id: &str,
) -> Value {
    let mut entry = Map::new();
    entry.insert("userId".into(), json!(user_id));
    entry.insert("userName".into(), json!(user_name));
    if let Some(avatar) = avatar {
        entry.insert("userAvatar".into(), json!(avatar));
    }
    entry.insert("joinedAt".into(), json!(now()));
    entry.insert("cfSessionId".into(), json!(cf_session_id));
    entry.insert("hasAudio".into(), json!(false));
    entry.insert("hasVideo".into(), json!(false));
    entry.insert("hasScreenShare".into(), json!(false));
    if let Some(member) = link
        .workspace_member_id
        .as_deref()
        .filter(|m| !m.is_empty())
    {
        entry.insert("workspaceMemberId".into(), json!(member));
    }
    if let Some(person) = link.person_id.as_deref().filter(|p| !p.is_empty()) {
        entry.insert("personId".into(), json!(person));
    }
    Value::Object(entry)
}

/// `mergeRejoin(prev, next)`: a rejoin keeps the first join time and the
/// time already spent.
pub(crate) fn merge_rejoin(previous: Option<&Value>, next: Value) -> Value {
    let Some(prev) = previous else {
        return next;
    };
    let mut out = next.as_object().cloned().unwrap_or_default();
    let first_joined = prev
        .get("firstJoinedAt")
        .filter(|v| !v.is_null())
        .or_else(|| prev.get("joinedAt"))
        .cloned()
        .unwrap_or(Value::Null);
    out.insert("lastJoinAt".into(), next["joinedAt"].clone());
    if prev["peerIds"]
        .as_array()
        .is_some_and(|ids| !ids.is_empty())
    {
        out.insert("peerIds".into(), prev["peerIds"].clone());
    }
    if !truthy(prev.get("leftAt")) {
        out.insert("joinedAt".into(), prev["joinedAt"].clone());
        out.insert("firstJoinedAt".into(), first_joined);
        if let Some(prior) = prev.get("priorSeconds") {
            out.insert("priorSeconds".into(), prior.clone());
        }
        if let Some(stints) = prev.get("stints") {
            out.insert("stints".into(), stints.clone());
        }
        return Value::Object(out);
    }
    let left = text(prev, "leftAt").and_then(parse_ms);
    let joined = text(prev, "joinedAt").and_then(parse_ms);
    let stint_seconds = match (left, joined) {
        (Some(left), Some(joined)) if left > joined => {
            #[allow(clippy::cast_precision_loss, clippy::cast_possible_truncation)]
            let seconds = ((left - joined) as f64 / 1000.0 + 0.5).floor() as i64;
            seconds
        }
        _ => 0,
    };
    let prior = prev
        .get("priorSeconds")
        .filter(|v| !v.is_null())
        .and_then(Value::as_f64)
        .unwrap_or(0.0);
    let stints = prev
        .get("stints")
        .filter(|v| !v.is_null())
        .and_then(Value::as_f64)
        .unwrap_or(1.0);
    out.insert("firstJoinedAt".into(), first_joined);
    #[allow(clippy::cast_precision_loss)]
    out.insert(
        "priorSeconds".into(),
        crate::billing::js_number(prior + stint_seconds as f64),
    );
    out.insert("stints".into(), crate::billing::js_number(stints + 1.0));
    Value::Object(out)
}

fn org_of(caller: &Caller) -> Result<String, Box<Response>> {
    caller
        .org_id
        .clone()
        .ok_or_else(|| Box::new(ApiError::org_required().into_response()))
}

async fn session(db: &PgPool, id: &str) -> Result<Option<Value>, DbErr> {
    lifecycle::session_row(db, id).await
}

/// The member's `name` (`select name from workspace_members where user_id = $1`).
pub(crate) async fn member_name(db: &PgPool, user_id: &str) -> Result<Option<String>, DbErr> {
    let name: Option<Option<String>> = workspace_members::Entity::find()
        .select_only()
        .column(workspace_members::Column::Name)
        .filter(workspace_members::Column::UserId.eq(user_id))
        .into_tuple()
        .one(&orm(db))
        .await?;
    Ok(name.flatten())
}

// ── GET /active ────────────────────────────────────────────────────────────

async fn active(
    State(state): State<MeetState>,
    caller: Caller,
    RawQuery(query): RawQuery,
) -> Response {
    let org = match org_of(&caller) {
        Ok(org) => org,
        Err(response) => return *response,
    };
    let Some(meeting_id) = query_param(query.as_deref(), "meetingId").filter(|m| !m.is_empty())
    else {
        return ApiError::bad_request("meetingId query parameter is required").into_response();
    };
    if let Err(response) = require_meeting(&caller, &meeting_id).await {
        return *response;
    }
    match active_session(&state, &caller, &org, &meeting_id).await {
        Ok(session) => Data(session).into_response(),
        Err(error) => internal(&error, "Failed to get active session"),
    }
}

async fn active_session(
    state: &MeetState,
    caller: &Caller,
    org: &str,
    meeting_id: &str,
) -> Result<Value, DbErr> {
    let db = &caller.db;
    let tenant = &orm(db);
    let row = meeting_sessions::Entity::find()
        .filter(Session::MeetingId.eq(meeting_id))
        .filter(
            Condition::any()
                .add(Session::Status.eq("waiting"))
                .add(Session::Status.eq("active")),
        )
        .one(tenant)
        .await?;
    let Some(session) = row.map(row_json).transpose()? else {
        return Ok(Value::Null);
    };
    let policy: Option<(Option<bool>, Option<i32>)> = meetings::Entity::find()
        .select_only()
        .columns([
            meetings::Column::AutoEndOnInactivity,
            meetings::Column::AutoEndInactivityMinutes,
        ])
        .filter(meetings::Column::Id.eq(meeting_id))
        .into_tuple()
        .one(tenant)
        .await?;
    let inactivity = match policy {
        Some((Some(false), _)) => f64::INFINITY,
        Some((_, minutes)) => f64::from(minutes.unwrap_or(10)) * 60_000.0,
        None => 10.0 * 60_000.0,
    };
    #[allow(clippy::cast_precision_loss)]
    let now = now_ms() as f64;
    let age = |key: &str| {
        #[allow(clippy::cast_precision_loss)]
        text(&session, key)
            .and_then(parse_ms)
            .map_or(f64::NAN, |at| now - at as f64)
    };
    let active = session["participants"].as_array().map_or(0, |all| {
        all.iter().filter(|p| !truthy(p.get("leftAt"))).count()
    });
    let status = text(&session, "status").unwrap_or_default();
    let stale = (status == "waiting" && age("createdAt") > inactivity)
        || (status == "active" && active == 0 && age("updatedAt") > inactivity);
    if stale {
        let env = lifecycle_env(state, caller);
        let id = text(&session, "id").unwrap_or_default().to_owned();
        let outcome =
            lifecycle::end_session_if_empty(state, &env, db, org, &id, &session, meeting_id)
                .await
                .unwrap_or(EndIfEmpty::Unknown);
        if outcome == EndIfEmpty::Ended {
            return Ok(Value::Null);
        }
    }
    Ok(session)
}

/// The 404 of a meeting the caller may not see ([`may_see`]).
pub(crate) async fn require_meeting(
    caller: &Caller,
    meeting_id: &str,
) -> Result<(), Box<Response>> {
    match may_see(caller, meeting_id).await {
        Ok(true) => Ok(()),
        Ok(false) => Err(Box::new(
            ApiError::not_found("Meeting", Some(meeting_id)).into_response(),
        )),
        Err(error) => Err(Box::new(internal(&error, "Failed to fetch meeting"))),
    }
}

// ── GET /latest ────────────────────────────────────────────────────────────

async fn latest(caller: Caller, RawQuery(query): RawQuery) -> Response {
    if let Err(response) = org_of(&caller) {
        return *response;
    }
    let Some(meeting_id) = query_param(query.as_deref(), "meetingId").filter(|m| !m.is_empty())
    else {
        return ApiError::bad_request("meetingId query parameter is required").into_response();
    };
    if let Err(response) = require_meeting(&caller, &meeting_id).await {
        return *response;
    }
    let row = meeting_sessions::Entity::find()
        .filter(Session::MeetingId.eq(&meeting_id))
        .order_by_desc(Session::CreatedAt)
        .one(&orm(&caller.db))
        .await
        .and_then(|row| row.map(row_json).transpose());
    match row {
        Ok(row) => Data(row.unwrap_or(Value::Null)).into_response(),
        Err(error) => internal(&error, "Failed to get latest session"),
    }
}

// ── POST /start ────────────────────────────────────────────────────────────

/// `getMemberDisplayCached(c, orgId, userId)`: the member's name and account
/// picture, cached an hour under a versioned key (`v2`: older entries carried
/// the member row's picture). A failed picture lookup is not cached.
async fn member_display(
    state: &MeetState,
    caller: &Caller,
    org: &str,
) -> Result<(String, Option<String>), DbErr> {
    let key = format!("member-display:v2:{org}:{}", caller.user_id);
    let cache = caller.parts.cache(state);
    if let Some(cache) = &cache
        && let Ok(Some(raw)) = cache.get_boxed(&key).await
        && let Ok(parsed) = serde_json::from_str::<Value>(&raw)
        && !raw.is_empty()
    {
        let name = text(&parsed, "name").unwrap_or("Unknown").to_owned();
        let picture = text(&parsed, "picture").map(str::to_owned);
        return Ok((name, picture));
    }
    let name = member_name(&caller.db, &caller.user_id).await?;
    // The avatar is the account picture, not the member row's copy.
    let pictures =
        weldsuite_db::AccountPictures::try_load(caller.request_master(), [caller.user_id.as_str()])
            .await;
    let picture = pictures
        .as_ref()
        .and_then(|pictures| pictures.get(&caller.user_id))
        .map(str::to_owned);
    let name = name.unwrap_or_else(|| "Unknown".to_owned());
    if let Some(cache) = cache.filter(|_| pictures.is_some()) {
        let mut value = Map::new();
        value.insert("name".into(), json!(name));
        if let Some(picture) = &picture {
            value.insert("picture".into(), json!(picture));
        }
        let value = Value::Object(value).to_string();
        state.events.tracker().spawn(async move {
            let _ = cache
                .put_boxed(&key, &value, Some(std::time::Duration::from_secs(3600)))
                .await;
        });
    }
    Ok((name, picture))
}

/// `ensurePresets(env)`: seed the provider's presets once per version.
pub(crate) async fn ensure_presets(state: &MeetState, caller: &Caller) -> Result<(), String> {
    ensure_presets_for(state, &caller.parts).await
}

/// [`ensure_presets`] for a request without a signed-in caller.
pub(crate) async fn ensure_presets_for(
    state: &MeetState,
    parts: &RequestParts,
) -> Result<(), String> {
    const KEY: &str = "rtk-presets-seeded-v8";
    let cache = parts.cache(state);
    if let Some(cache) = &cache
        && let Ok(Some(value)) = cache.get_boxed(KEY).await
        && !value.is_empty()
    {
        return Ok(());
    }
    parts
        .video(state)
        .seed_presets()
        .await
        .map_err(|e| e.to_string())?;
    if let Some(cache) = cache {
        let _ = cache.put_boxed(KEY, "1", None).await;
    }
    Ok(())
}

/// The two webhook mappings of a new room, written in the background:
/// `rtk-meeting:` (24 h) and `rtk-session:` (14 days).
pub(crate) fn write_mappings(
    state: &MeetState,
    caller: &Caller,
    room: &str,
    org: &str,
    session_id: &str,
    meeting_id: &str,
) {
    let Some(cache) = caller.parts.cache(state) else {
        return;
    };
    let live = json!({ "orgId": org, "type": "session", "sessionId": session_id, "meetingId": meeting_id }).to_string();
    let durable =
        json!({ "orgId": org, "sessionId": session_id, "meetingId": meeting_id }).to_string();
    let room = room.to_owned();
    state.events.tracker().spawn(async move {
        let live_key = format!("rtk-meeting:{room}");
        let live_put = cache.put_boxed(&live_key, &live, Some(std::time::Duration::from_hours(24)));
        let durable_key = format!("rtk-session:{room}");
        let durable_put = cache.put_boxed(
            &durable_key,
            &durable,
            Some(std::time::Duration::from_secs(SESSION_MAPPING_TTL_SECONDS)),
        );
        let (a, b) = tokio::join!(live_put, durable_put);
        if let Err(error) = a.and(b) {
            tracing::warn!(%error, "[meeting-sessions/start] KV write failed (non-fatal)");
        }
    });
}

/// `leaveOtherLiveCalls(db, env, orgId, userId, exceptSessionId, triggeredAt)`
/// in the background (WeldChat calls: see `crate::lifecycle`).
pub(crate) fn leave_other_calls_later(
    state: &MeetState,
    caller: &Caller,
    org: &str,
    except_session_id: &str,
    triggered_at: i64,
    superseded: Option<(Value, String)>,
) {
    let state = state.clone();
    let env = lifecycle_env(&state, caller);
    let call_ports = crate::chat_calls::call_ports(&state, &caller.parts);
    let db = caller.db.clone();
    let org = org.to_owned();
    let user = caller.user_id.clone();
    let except = except_session_id.to_owned();
    state.events.tracker().clone().spawn(async move {
        if let Some((session, old)) = superseded {
            lifecycle::evict_superseded(&state, &env, &org, &user, &session, &old).await;
        }
        lifecycle::leave_other_sessions(
            &state,
            &env,
            &db,
            &org,
            &user,
            Some(&except),
            triggered_at,
        )
        .await;
        // The joined call is a meeting session, so no chat call is spared.
        crate::chat_calls::leave_chat_calls(&db, &call_ports, &org, &user, triggered_at).await;
    });
}

async fn start(
    State(state): State<MeetState>,
    caller: Caller,
    RawQuery(query): RawQuery,
    headers: HeaderMap,
    body: Bytes,
) -> Response {
    let meeting_id = match validate(&headers, &body, |issues, fields| {
        issues
            .text_with(
                fields,
                "meetingId",
                Presence::Required,
                Text::length(Some(1), None),
            )
            .into_option()
    }) {
        Ok(Some(id)) => id,
        Ok(None) => return ApiError::internal().into_response(),
        Err(response) => return *response,
    };
    let org = match org_of(&caller) {
        Ok(org) => org,
        Err(response) => return *response,
    };
    let join_inline = query_param(query.as_deref(), "join").as_deref() == Some("true");
    match start_session(&state, &caller, &org, &meeting_id, join_inline).await {
        Ok(response) => response,
        Err(error) => internal(&error, "Failed to start session"),
    }
}

async fn start_session(
    state: &MeetState,
    caller: &Caller,
    org: &str,
    meeting_id: &str,
    join_inline: bool,
) -> Result<Response, String> {
    let t0 = now_ms();
    let db = &caller.db;
    let (meeting, member) = tokio::join!(
        lifecycle::meeting_row(db, meeting_id),
        member_display(state, caller, org)
    );
    let meeting = meeting.map_err(|e| e.to_string())?;
    let (user_name, picture) = member.map_err(|e| e.to_string())?;
    let Some(meeting) = meeting else {
        return Ok(ApiError::not_found("Meeting", Some(meeting_id)).into_response());
    };
    if text(&meeting, "status") == Some("cancelled") {
        return Ok(ApiError::bad_request("Meeting is cancelled").into_response());
    }
    if !may_join(db, &meeting, &caller.user_id)
        .await
        .map_err(|e| e.to_string())?
    {
        return Ok(invite_only());
    }
    let env = lifecycle_env(state, caller);
    if let Some(active) = text(&meeting, "activeSessionId").filter(|a| !a.is_empty()) {
        let ok = stale_session_or_conflict(state, &env, db, org, meeting_id, active)
            .await
            .map_err(|e| e.to_string())?;
        if !ok {
            return Ok(
                ApiError::conflict("A session is already active for this meeting").into_response(),
            );
        }
    }
    let session_id = generate_id("msess");
    let now = weldsuite_db::utc_now();
    ensure_presets(state, caller).await?;
    let options = RoomOptions {
        record_on_start: Some(
            meeting["autoRecord"] == json!(true) && meeting["allowRecording"] != json!(false),
        ),
        audio_export: true,
        ..RoomOptions::default()
    };
    let room = env
        .video
        .create_room_with(text(&meeting, "title").unwrap_or_default(), &options)
        .await
        .map_err(|e| e.to_string())?;
    write_mappings(state, caller, &room, org, &session_id, meeting_id);

    let is_host = text(&meeting, "organizerId") == Some(caller.user_id.as_str());
    let mut auth_token = None;
    let mut initial = Vec::new();
    if join_inline {
        let link = participants::resolve(
            db,
            &avatars(state, caller),
            org,
            Input {
                user_id: Some(&caller.user_id),
                name: Some(&user_name),
                email: None,
            },
        )
        .await;
        let avatar = link.avatar_url.clone().or_else(|| picture.clone());
        let joined = env
            .video
            .add_participant(
                &room,
                &NewParticipant {
                    name: user_name.clone(),
                    custom_participant_id: caller.user_id.clone(),
                    preset_name: Some(
                        member_preset(is_host, meeting["enableCaptions"].as_bool() == Some(true))
                            .to_owned(),
                    ),
                    picture: avatar.clone().filter(|a| !a.is_empty()),
                },
            )
            .await
            .map_err(|e| e.to_string())?;
        auth_token = Some(joined.token);
        initial.push(build_participant(
            &caller.user_id,
            &user_name,
            avatar.as_deref(),
            &link,
            &joined.participant_id,
        ));
    }
    let status = if join_inline { "active" } else { "waiting" };
    let tenant = &orm(db);
    let row = meeting_sessions::ActiveModel {
        id: Set(session_id.clone()),
        meeting_id: Set(meeting_id.to_owned()),
        session_type: Set(text(&meeting, "meetingType").unwrap_or("video").to_owned()),
        status: Set(status.to_owned()),
        cf_app_id: Set(Some(room.clone())),
        started_by: Set(caller.user_id.clone()),
        started_by_name: Set(user_name.clone()),
        participants: Set(Some(Value::Array(initial.clone()))),
        max_participants: Set(i32::try_from(initial.len()).unwrap_or(0)),
        created_at: Set(now),
        updated_at: Set(now),
        started_at: Set(join_inline.then_some(now)),
        ..Default::default()
    };
    meeting_sessions::Entity::insert(row)
        .exec_without_returning(tenant)
        .await
        .map_err(|e| e.to_string())?;
    meetings::Entity::update_many()
        .col_expr(meetings::Column::Status, Expr::value("in_progress"))
        .col_expr(
            meetings::Column::ActiveSessionId,
            Expr::value(session_id.clone()),
        )
        .col_expr(meetings::Column::UpdatedAt, Expr::value(now))
        .filter(meetings::Column::Id.eq(meeting_id))
        .exec(tenant)
        .await
        .map_err(|e| e.to_string())?;

    {
        let state = state.clone();
        let env = env.clone();
        let db = db.clone();
        let org = org.to_owned();
        let user = caller.user_id.clone();
        let meeting_id = meeting_id.to_owned();
        let session_id = session_id.clone();
        state.events.tracker().clone().spawn(async move {
            publish::session_started(&state, &org, &meeting_id, &session_id, &user).await;
            publish::meeting_updated(
                &state,
                &org,
                json!({ "meetingId": meeting_id, "status": "in_progress" }),
            )
            .await;
            if join_inline {
                lifecycle::leave_other_sessions(
                    &state,
                    &env,
                    &db,
                    &org,
                    &user,
                    Some(&session_id),
                    t0,
                )
                .await;
            }
        });
    }
    caller.publish(
        state,
        MEETING_SESSION_CREATED,
        &session_id,
        &json!({ "id": session_id, "meetingId": meeting_id, "status": status, "startedBy": caller.user_id }),
    );
    let mut answer = Map::new();
    answer.insert("sessionId".into(), json!(session_id));
    answer.insert("status".into(), json!(status));
    answer.insert("rtkMeetingId".into(), json!(room));
    if join_inline {
        answer.insert("authToken".into(), json!(auth_token));
        answer.insert("participants".into(), Value::Array(initial));
    }
    Ok(Created(Value::Object(answer)).into_response())
}

/// `endStaleSessionOrConflict`: `true` when the meeting is free to start
/// (no live session, or a stale one the provider confirms empty, ended now).
async fn stale_session_or_conflict(
    state: &MeetState,
    env: &Env,
    db: &PgPool,
    org: &str,
    meeting_id: &str,
    active_session_id: &str,
) -> Result<bool, DbErr> {
    let Some(existing) = session(db, active_session_id).await? else {
        return Ok(true);
    };
    if text(&existing, "status") == Some("ended") {
        return Ok(true);
    }
    #[allow(clippy::cast_precision_loss)]
    let age = text(&existing, "createdAt")
        .and_then(parse_ms)
        .map_or(f64::NAN, |at| (now_ms() - at) as f64);
    let active = existing["participants"].as_array().map_or(0, |all| {
        all.iter().filter(|p| !truthy(p.get("leftAt"))).count()
    });
    let stale = (active == 0 && age > 60_000.0)
        || (text(&existing, "status") == Some("waiting") && age > 5.0 * 60_000.0);
    if !stale {
        return Ok(false);
    }
    let id = text(&existing, "id").unwrap_or_default().to_owned();
    let outcome =
        lifecycle::end_session_if_empty(state, env, db, org, &id, &existing, meeting_id).await?;
    Ok(outcome == EndIfEmpty::Ended)
}

// ── Who may see a meeting ──────────────────────────────────────────────────

/// Whether the caller may see what belongs to one meeting (its sessions and
/// chat): with `meetings:scope:all`, or as `GET /api/meetings/:id` reads it,
/// for whoever may join it ([`may_join`]).
pub(crate) async fn may_see(caller: &Caller, meeting_id: &str) -> Result<bool, DbErr> {
    if caller.can("meetings:scope:all") {
        return Ok(true);
    }
    let meeting = meetings::Entity::find_by_id(meeting_id.to_owned())
        .filter(meetings::Column::DeletedAt.is_null())
        .one(&orm(&caller.db))
        .await?
        .map(row_json)
        .transpose()?;
    match meeting {
        Some(meeting) => may_join(&caller.db, &meeting, &caller.user_id).await,
        None => Ok(false),
    }
}

/// The meetings whose sessions and chat a workspace-wide list shows the
/// caller, as ids to filter on: those `GET /api/meetings` lists. `None` with
/// `meetings:scope:all`, which shows every meeting's.
pub(crate) async fn listed_meetings(caller: &Caller) -> Result<Option<SelectStatement>, DbErr> {
    if caller.can("meetings:scope:all") {
        return Ok(None);
    }
    let reader = Reader::of(caller).await?;
    Ok(Some(
        meetings::Entity::find()
            .select_only()
            .column(meetings::Column::Id)
            .filter(meetings::Column::DeletedAt.is_null())
            .filter(reader.condition())
            .into_query(),
    ))
}

// ── POST /:id/join ─────────────────────────────────────────────────────────

/// Whether "Who can join" (`accessType`) lets this member in. Every member,
/// unless the meeting is for invited people only: then its organizer and who
/// was invited, whatever their role (an admin is invited like anyone else).
pub(crate) async fn may_join(db: &PgPool, meeting: &Value, user_id: &str) -> Result<bool, DbErr> {
    if admits(meeting, user_id, "") {
        return Ok(true);
    }
    Ok(admits(meeting, user_id, &member_email(db, user_id).await?))
}

/// The member's email, normalized; empty when not known.
pub(crate) async fn member_email(db: &PgPool, user_id: &str) -> Result<String, DbErr> {
    let email: Option<Option<String>> = workspace_members::Entity::find()
        .select_only()
        .column(workspace_members::Column::Email)
        .filter(workspace_members::Column::UserId.eq(user_id))
        .into_tuple()
        .one(&orm(db))
        .await?;
    Ok(attendees::normalize_email(email.flatten().as_deref()))
}

/// [`may_join`]'s rule for a member with this (lowercase) email, empty when
/// not known.
pub(crate) fn admits(meeting: &Value, user_id: &str, email: &str) -> bool {
    text(meeting, "accessType") != Some("invited_only") || takes_part(meeting, user_id, email)
}

/// Whether the member organizes the meeting or was invited to it. `email` is
/// lowercase, empty when not known: an attendee a calendar event added has an
/// email and no user id.
pub(crate) fn takes_part(meeting: &Value, user_id: &str, email: &str) -> bool {
    text(meeting, "organizerId") == Some(user_id)
        || attendees::is_invited_member(&attendees::stored(meeting), user_id)
        || (!email.is_empty() && is_invited(meeting, email))
}

/// `checkJoinPolicy(meeting, session, userId)`.
fn join_policy(meeting: &Value, session: &Value, user_id: &str) -> Option<&'static str> {
    if truthy(meeting.get("lockAfterStart")) && text(session, "status") == Some("active") {
        let invited = meeting["attendees"]
            .as_array()
            .is_some_and(|all| all.iter().any(|a| text(a, "userId") == Some(user_id)));
        if !invited {
            return Some("locked");
        }
    }
    if truthy(meeting.get("hostMustJoinFirst")) && !host_present(meeting, Some(session)) {
        return Some("host_must_join_first");
    }
    None
}

/// Whether the meeting's organizer is among the session's participants
/// (nobody is, without a session).
pub(crate) fn host_present(meeting: &Value, session: Option<&Value>) -> bool {
    let organizer = meeting.get("organizerId");
    session
        .and_then(|session| session["participants"].as_array())
        .is_some_and(|all| all.iter().any(|p| p.get("userId") == organizer))
}

/// Put a joining participant in the session's list: a rejoin replaces the
/// earlier entry but keeps its first join time and the time already spent
/// ([`merge_rejoin`]), the peak head count is kept, and a waiting session goes
/// live with its first join. Returns the new list and the replaced entry.
pub(crate) async fn save_participant(
    db: &PgPool,
    session: &Value,
    id: &str,
    user_id: &str,
    participant: Value,
) -> Result<(Vec<Value>, Option<Value>), DbErr> {
    let current = session["participants"]
        .as_array()
        .cloned()
        .unwrap_or_default();
    let previous = current
        .iter()
        .find(|p| text(p, "userId") == Some(user_id))
        .cloned();
    let mut filtered: Vec<Value> = current
        .into_iter()
        .filter(|p| text(p, "userId") != Some(user_id))
        .collect();
    filtered.push(merge_rejoin(previous.as_ref(), participant));
    let max = session["maxParticipants"]
        .as_i64()
        .unwrap_or(0)
        .max(i64::try_from(filtered.len()).unwrap_or(i64::MAX));
    let now = weldsuite_db::utc_now();
    let waiting = text(session, "status") == Some("waiting");
    let mut write = meeting_sessions::Entity::update_many()
        .col_expr(
            Session::Participants,
            Expr::value(Value::Array(filtered.clone())),
        )
        .col_expr(
            Session::MaxParticipants,
            Expr::value(i32::try_from(max).unwrap_or(i32::MAX)),
        )
        .col_expr(Session::UpdatedAt, Expr::value(now));
    // A waiting session goes live with its first join.
    if waiting {
        write = write
            .col_expr(Session::Status, Expr::value("active"))
            .col_expr(Session::StartedAt, Expr::value(now));
    }
    write.filter(Session::Id.eq(id)).exec(&orm(db)).await?;
    Ok((filtered, previous))
}

async fn join(State(state): State<MeetState>, caller: Caller, Path(id): Path<String>) -> Response {
    let org = match org_of(&caller) {
        Ok(org) => org,
        Err(response) => return *response,
    };
    let started = now_ms();
    match join_session(&state, &caller, &org, &id, started).await {
        Ok(response) => response,
        Err(error) => internal(&error, "Failed to join session"),
    }
}

async fn join_session(
    state: &MeetState,
    caller: &Caller,
    org: &str,
    id: &str,
    started: i64,
) -> Result<Response, String> {
    let db = &caller.db;
    let Some(session) = session(db, id).await.map_err(|e| e.to_string())? else {
        return Ok(ApiError::not_found("Session", Some(id)).into_response());
    };
    if text(&session, "status") == Some("ended") {
        return Ok(ApiError::bad_request("Session has ended").into_response());
    }
    let Some(room) = text(&session, "cfAppId")
        .filter(|r| !r.is_empty())
        .map(str::to_owned)
    else {
        return Ok(ApiError::internal()
            .with_message("Session has no RTK meeting ID")
            .into_response());
    };
    let meeting_id = text(&session, "meetingId").unwrap_or_default().to_owned();
    let meeting = lifecycle::meeting_row(db, &meeting_id)
        .await
        .map_err(|e| e.to_string())?;
    if let Some(meeting) = &meeting
        && !may_join(db, meeting, &caller.user_id)
            .await
            .map_err(|e| e.to_string())?
    {
        return Ok(invite_only());
    }
    // Live transcription (billed per speaker minute) only with live captions on.
    let captions = meeting
        .as_ref()
        .is_some_and(|m| m["enableCaptions"].as_bool() == Some(true));
    let is_host = meeting
        .as_ref()
        .is_some_and(|m| text(m, "organizerId") == Some(caller.user_id.as_str()));
    let blocked = match &meeting {
        Some(meeting) if !is_host => join_policy(meeting, &session, &caller.user_id),
        _ => None,
    };
    if blocked == Some("locked") {
        return Ok(ApiError::new(
            http::StatusCode::FORBIDDEN,
            "FORBIDDEN",
            "This meeting is locked. New participants are not allowed.",
        )
        .into_response());
    }
    if blocked == Some("host_must_join_first") {
        return Ok(Data(
            json!({ "sessionId": id, "status": "waiting", "reason": "host_must_join_first" }),
        )
        .into_response());
    }
    let author_name = member_name(db, &caller.user_id)
        .await
        .map_err(|e| e.to_string())?;
    let user_name = author_name.unwrap_or_else(|| "Unknown".to_owned());
    let link = participants::resolve(
        db,
        &avatars(state, caller),
        org,
        Input {
            user_id: Some(&caller.user_id),
            name: Some(&user_name),
            email: None,
        },
    )
    .await;
    // A member's link carries their account picture.
    let avatar = link.avatar_url.clone();
    let env = lifecycle_env(state, caller);
    let joined = env
        .video
        .add_participant(
            &room,
            &NewParticipant {
                name: user_name.clone(),
                custom_participant_id: caller.user_id.clone(),
                preset_name: Some(member_preset(is_host, captions).to_owned()),
                picture: avatar.clone().filter(|a| !a.is_empty()),
            },
        )
        .await
        .map_err(|e| e.to_string())?;
    let participant = build_participant(
        &caller.user_id,
        &user_name,
        avatar.as_deref(),
        &link,
        &joined.participant_id,
    );
    let (filtered, previous) = save_participant(db, &session, id, &caller.user_id, participant)
        .await
        .map_err(|e| e.to_string())?;
    let superseded = lifecycle::superseded_cf_session_id(previous.as_ref(), &joined.participant_id)
        .map(|old| (session.clone(), old));
    leave_other_calls_later(state, caller, org, id, started, superseded);
    Ok(
        Data(json!({ "sessionId": id, "authToken": joined.token, "participants": filtered }))
            .into_response(),
    )
}

// ── POST /:id/leave ────────────────────────────────────────────────────────

async fn leave(State(state): State<MeetState>, caller: Caller, Path(id): Path<String>) -> Response {
    let org = match org_of(&caller) {
        Ok(org) => org,
        Err(response) => return *response,
    };
    match leave_session(&state, &caller, &org, &id).await {
        Ok(response) => response,
        Err(error) => internal(&error, "Failed to leave session"),
    }
}

async fn leave_session(
    state: &MeetState,
    caller: &Caller,
    org: &str,
    id: &str,
) -> Result<Response, DbErr> {
    let db = &caller.db;
    let Some(session) = session(db, id).await? else {
        return Ok(ApiError::not_found("Session", Some(id)).into_response());
    };
    if text(&session, "status") == Some("ended") {
        return Ok(Data(json!({ "ok": true })).into_response());
    }
    let mut participants = session["participants"]
        .as_array()
        .cloned()
        .unwrap_or_default();
    if let Some(entry) = participants
        .iter_mut()
        .find(|p| text(p, "userId") == Some(caller.user_id.as_str()))
        && let Some(object) = entry.as_object_mut()
    {
        object.insert("leftAt".into(), json!(now()));
    }
    let active = participants
        .iter()
        .filter(|p| !truthy(p.get("leftAt")))
        .count();
    meeting_sessions::Entity::update_many()
        .col_expr(
            Session::Participants,
            Expr::value(Value::Array(participants)),
        )
        .col_expr(Session::UpdatedAt, Expr::value(weldsuite_db::utc_now()))
        .filter(Session::Id.eq(id))
        .exec(&orm(db))
        .await?;
    if active == 0 {
        let env = lifecycle_env(state, caller);
        let meeting_id = text(&session, "meetingId").unwrap_or_default().to_owned();
        lifecycle::end_session_if_empty(state, &env, db, org, id, &session, &meeting_id).await?;
    }
    Ok(Data(json!({ "ok": true })).into_response())
}

// ── POST /:id/end ──────────────────────────────────────────────────────────

/// Whether the caller organizes the session's meeting.
async fn is_organizer(
    db: &PgPool,
    session: &Value,
    user_id: &str,
) -> Result<Option<String>, DbErr> {
    let organizer: Option<String> = meetings::Entity::find()
        .select_only()
        .column(meetings::Column::OrganizerId)
        .filter(meetings::Column::Id.eq(text(session, "meetingId").unwrap_or_default()))
        .into_tuple()
        .one(&orm(db))
        .await?;
    let _ = user_id;
    Ok(organizer)
}

async fn end(State(state): State<MeetState>, caller: Caller, Path(id): Path<String>) -> Response {
    let org = match org_of(&caller) {
        Ok(org) => org,
        Err(response) => return *response,
    };
    let result: Result<Response, DbErr> = async {
        let db = &caller.db;
        let Some(session) = session(db, &id).await? else {
            return Ok(ApiError::not_found("Session", Some(&id)).into_response());
        };
        let organizer = is_organizer(db, &session, &caller.user_id).await?;
        let organizes = organizer
            .as_deref()
            .is_some_and(|o| !o.is_empty() && o == caller.user_id);
        if !organizes && !caller.can("sessions:update") {
            return Ok(ApiError::forbidden()
                .with_message("Only the meeting organizer can end the meeting for everyone.")
                .into_response());
        }
        if text(&session, "status") == Some("ended") {
            return Ok(Data(json!({ "ok": true })).into_response());
        }
        let env = lifecycle_env(&state, &caller);
        let meeting_id = text(&session, "meetingId").unwrap_or_default().to_owned();
        lifecycle::end_session(&state, &env, db, &org, &id, &session, &meeting_id).await?;
        Ok(Data(json!({ "ok": true })).into_response())
    }
    .await;
    result.unwrap_or_else(|error| internal(&error, "Failed to end session"))
}

// ── POST /:id/participants/remove ──────────────────────────────────────────

/// `MEETING_GUEST_USER_ID_PREFIX`.
const GUEST_PREFIX: &str = "guest:";

/// `guestEmailFromUserId(userId)`.
pub(crate) fn guest_email(user_id: &str) -> Option<String> {
    let email = user_id.strip_prefix(GUEST_PREFIX)?.trim().to_lowercase();
    (!email.is_empty()).then_some(email)
}

/// `isGuestRemovedFromSession(metadata, email)`.
pub(crate) fn guest_removed(metadata: &Value, email: &str) -> bool {
    let key = email.trim().to_lowercase();
    !key.is_empty()
        && metadata
            .get("removedGuests")
            .and_then(Value::as_object)
            .is_some_and(|guests| guests.contains_key(&key))
}

async fn remove_participant(
    State(state): State<MeetState>,
    caller: Caller,
    Path(id): Path<String>,
    headers: HeaderMap,
    body: Bytes,
) -> Response {
    let ids = validate(&headers, &body, |issues, fields| {
        let rules = Text::length(Some(1), Some(200));
        let participant = issues
            .text_with(fields, "participantId", Presence::Required, rules)
            .into_option();
        let rtk_user = issues
            .text_with(fields, "rtkUserId", Presence::Optional, rules)
            .into_option();
        let custom = issues
            .text_with(fields, "customParticipantId", Presence::Optional, rules)
            .into_option();
        (participant.unwrap_or_default(), rtk_user, custom)
    });
    let (participant_id, rtk_user_id, custom_id) = match ids {
        Ok(ids) => ids,
        Err(response) => return *response,
    };
    let org = match org_of(&caller) {
        Ok(org) => org,
        Err(response) => return *response,
    };
    let _ = org;
    let result = remove_one(
        &state,
        &caller,
        &id,
        &participant_id,
        rtk_user_id.as_deref(),
        custom_id.as_deref(),
    )
    .await;
    result.unwrap_or_else(|error| internal(&error, "Failed to remove participant"))
}

async fn remove_one(
    state: &MeetState,
    caller: &Caller,
    id: &str,
    participant_id: &str,
    rtk_user_id: Option<&str>,
    custom_id: Option<&str>,
) -> Result<Response, DbErr> {
    let db = &caller.db;
    let Some(session) = session(db, id).await? else {
        return Ok(ApiError::not_found("Session", Some(id)).into_response());
    };
    let organizer = is_organizer(db, &session, &caller.user_id).await?;
    let organizes = organizer
        .as_deref()
        .is_some_and(|o| !o.is_empty() && o == caller.user_id);
    if !organizes && !caller.can("sessions:update") {
        return Ok(ApiError::forbidden()
            .with_message("Only the meeting organizer can remove participants.")
            .into_response());
    }
    if text(&session, "status") == Some("ended") {
        return Ok(Data(json!({ "ok": true, "kicked": false, "blocked": false })).into_response());
    }
    let mut participants = session["participants"]
        .as_array()
        .cloned()
        .unwrap_or_default();
    let matches = |p: &Value| {
        let cf = text(p, "cfSessionId");
        cf == Some(participant_id)
            || rtk_user_id.is_some_and(|r| cf == Some(r))
            || custom_id.is_some_and(|c| text(p, "userId") == Some(c))
    };
    let index = participants
        .iter()
        .position(|p| !truthy(p.get("leftAt")) && matches(p))
        .or_else(|| participants.iter().position(&matches));
    let Some(index) = index else {
        return Ok(ApiError::not_found("Participant", Some(participant_id)).into_response());
    };
    let target = participants[index].clone();
    let target_user = text(&target, "userId").unwrap_or_default().to_owned();
    if target_user == caller.user_id {
        return Ok(ApiError::bad_request(
            "You cannot remove yourself from the call. Leave the call instead.",
        )
        .into_response());
    }
    if organizer
        .as_deref()
        .is_some_and(|o| !o.is_empty() && o == target_user)
    {
        return Ok(
            ApiError::bad_request("The meeting organizer cannot be removed from the call.")
                .into_response(),
        );
    }
    let guest = guest_email(&target_user);
    let already_blocked = guest
        .as_deref()
        .is_some_and(|email| guest_removed(&session["metadata"], email));
    let needs_kick = !truthy(target.get("leftAt"));
    let needs_block = guest.is_some() && !already_blocked;
    if !needs_kick && !needs_block {
        return Ok(
            Data(json!({ "ok": true, "kicked": false, "blocked": guest.is_some() }))
                .into_response(),
        );
    }
    let (now, stamp) = now_both();
    if needs_kick && let Some(entry) = participants[index].as_object_mut() {
        entry.insert("leftAt".into(), json!(now));
    }
    let removed = guest.as_ref().map(|email| {
        let mut entry = Map::new();
        entry.insert("removedAt".into(), json!(now));
        entry.insert("removedBy".into(), json!(caller.user_id));
        entry.insert("name".into(), target["userName"].clone());
        let mut map = Map::new();
        map.insert(email.clone(), Value::Object(entry));
        Value::Object(map)
    });
    let mut write =
        meeting_sessions::Entity::update_many().col_expr(Session::UpdatedAt, Expr::value(stamp));
    if needs_kick {
        write = write.col_expr(
            Session::Participants,
            Expr::value(Value::Array(participants)),
        );
    }
    if let Some(removed) = removed.filter(|_| needs_block) {
        write = write.col_expr(Session::Metadata, with_removed_guest(removed));
    }
    write.filter(Session::Id.eq(id)).exec(&orm(db)).await?;
    let mut kicked = false;
    if needs_kick && let Some(room) = text(&session, "cfAppId").filter(|r| !r.is_empty()) {
        let video = caller.parts.video(state);
        let ids = vec![text(&target, "cfSessionId").unwrap_or_default().to_owned()];
        match video.kick_participants(room, &ids).await {
            Ok(()) => kicked = true,
            Err(error) => {
                tracing::error!(%error, session_id = id, room, "[meeting-sessions] RTK kick participant failed");
            }
        }
    }
    caller.publish(
        state,
        MEETING_SESSION_UPDATED,
        id,
        &json!({
            "id": id,
            "meetingId": session["meetingId"],
            "status": session["status"],
            "removedParticipantId": target.get("cfSessionId"),
            "removedBy": caller.user_id,
            "blocked": guest.is_some(),
        }),
    );
    Ok(Data(json!({ "ok": true, "kicked": kicked, "blocked": guest.is_some() })).into_response())
}

/// `coalesce(metadata, '{}') || jsonb_build_object('removedGuests', removed
/// || coalesce(metadata->'removedGuests', '{}'))`: the guest added to the
/// stored list in the same statement, so a concurrent removal is kept.
fn with_removed_guest(removed: Value) -> Expr {
    use sea_orm::sea_query::extension::postgres::PgExpr;
    let metadata = || Expr::col(Session::Metadata);
    let empty = || Expr::val(json!({}));
    let guests = Func::coalesce([PgExpr::get_json_field(metadata(), "removedGuests"), empty()]);
    let merged = PgExpr::concat(Expr::val(removed), Expr::expr(guests));
    let field = Func::cust("jsonb_build_object")
        .arg("removedGuests")
        .arg(merged);
    PgExpr::concat(
        Expr::expr(Func::coalesce([metadata(), empty()])),
        Expr::expr(field),
    )
}

// ── GET /:id/recordings ────────────────────────────────────────────────────

async fn provider_recordings(
    State(state): State<MeetState>,
    caller: Caller,
    Path(id): Path<String>,
) -> Response {
    let row: Result<Option<(String, Option<String>, Option<String>)>, DbErr> =
        meeting_sessions::Entity::find()
            .select_only()
            .columns([Session::MeetingId, Session::CfAppId, Session::RecordingUrl])
            .filter(Session::Id.eq(&id))
            .into_tuple()
            .one(&orm(&caller.db))
            .await;
    let (room, saved) = match row {
        Ok(Some((meeting, room, saved))) => match may_see(&caller, &meeting).await {
            Ok(true) => (room, saved),
            Ok(false) => return ApiError::not_found("Session", Some(&id)).into_response(),
            Err(error) => return internal(&error, "Failed to get recordings"),
        },
        Ok(None) => return ApiError::not_found("Session", Some(&id)).into_response(),
        Err(error) => return internal(&error, "Failed to get recordings"),
    };
    let mut recordings = Vec::new();
    if let Some(room) = room.filter(|r| !r.is_empty()) {
        recordings = caller
            .parts
            .video(&state)
            .list_recordings(&room)
            .await
            .unwrap_or_default();
    }
    Data(json!({ "recordings": recordings, "savedUrl": saved })).into_response()
}

// ── CRUD ───────────────────────────────────────────────────────────────────

/// The keyset operands of a cursor: its `createdAt` as JavaScript read it
/// (milliseconds) and its id.
pub(crate) type CursorRow = (PrimitiveDateTime, String);

/// `select createdAt, id from meeting_sessions where id = cursor`.
async fn cursor_row(db: &PgPool, cursor: &str) -> Result<Option<CursorRow>, DbErr> {
    let row: Option<CursorRow> = meeting_sessions::Entity::find()
        .select_only()
        .columns([Session::CreatedAt, Session::Id])
        .filter(Session::Id.eq(cursor))
        .into_tuple()
        .one(&orm(db))
        .await?;
    Ok(row.map(|(at, id)| (js_instant(at), id)))
}

/// `or(lt(t.createdAt, at), and(eq(t.createdAt, at), lt(t.id, id)))`.
pub(crate) fn before<C: ColumnTrait>(created_at: C, id: C, (at, cursor): &CursorRow) -> Condition {
    Condition::any().add(created_at.lt(*at)).add(
        Condition::all()
            .add(created_at.eq(*at))
            .add(id.lt(cursor.as_str())),
    )
}

/// A list's conditions in the route's order, `None` where the query left
/// one out: those of the page, and those of its count. A `?cursor=` makes
/// the count drop the last condition there is (`conditions.slice(0, -1)`:
/// the cursor's, or the last filter when the cursor row is gone).
pub(crate) fn page_and_count(
    conditions: Vec<Option<Condition>>,
    cursor_given: bool,
) -> (Condition, Condition) {
    let present: Vec<Condition> = conditions.into_iter().flatten().collect();
    let kept = if cursor_given {
        present.len().saturating_sub(1)
    } else {
        present.len()
    };
    let page = present
        .iter()
        .cloned()
        .fold(Condition::all(), Condition::add);
    let count = present
        .into_iter()
        .take(kept)
        .fold(Condition::all(), Condition::add);
    (page, count)
}

/// `.limit(n)` as Drizzle sent it: no LIMIT for `NaN` or a negative `n`.
pub(crate) fn limit_of(n: f64) -> Option<u64> {
    sql_limit(n).and_then(|n| u64::try_from(n).ok())
}

async fn list(caller: Caller, RawQuery(query): RawQuery) -> Response {
    let query = query.as_deref();
    let db = &caller.db;
    let limit = js_limit(query_param(query, "limit").as_deref(), 25.0, 100.0);
    let meeting = query_param(query, "meetingId").filter(|v| !v.is_empty());
    let status = query_param(query, "status").filter(|v| !v.is_empty());
    let cursor = query_param(query, "cursor").filter(|c| !c.is_empty());
    let cursor_row = match &cursor {
        Some(cursor) => match cursor_row(db, cursor).await {
            Ok(row) => row,
            Err(error) => {
                tracing::error!(%error, "meet: cursor lookup failed");
                return ApiError::internal().into_response();
            }
        },
        None => None,
    };
    // One meeting's sessions, or those of the meetings the caller lists. Kept
    // out of `page_and_count`: a cursor never drops it from the count.
    let visible = match &meeting {
        Some(meeting) => match may_see(&caller, meeting).await {
            Ok(true) => Condition::all(),
            Ok(false) => return page_of(Vec::new(), limit, 0),
            Err(error) => return internal(&error, "Failed to list meeting sessions"),
        },
        None => match listed_meetings(&caller).await {
            Ok(Some(meetings)) => Condition::all().add(Session::MeetingId.in_subquery(meetings)),
            Ok(None) => Condition::all(),
            Err(error) => return internal(&error, "Failed to list meeting sessions"),
        },
    };
    let (page, count) = page_and_count(
        vec![
            meeting.map(|meeting| Condition::all().add(Session::MeetingId.eq(meeting))),
            status.map(|status| Condition::all().add(Session::Status.eq(status))),
            cursor_row
                .as_ref()
                .map(|row| before(Session::CreatedAt, Session::Id, row)),
        ],
        cursor.is_some(),
    );
    let db = &orm(db);
    let rows = meeting_sessions::Entity::find()
        .filter(page)
        .filter(visible.clone())
        .order_by_desc(Session::CreatedAt)
        .order_by_desc(Session::Id)
        .limit(limit_of(limit + 1.0))
        .all(db)
        .await
        .and_then(|rows| {
            rows.into_iter()
                .map(row_json)
                .collect::<Result<Vec<_>, _>>()
        });
    let total = meeting_sessions::Entity::find()
        .filter(count)
        .filter(visible)
        .count(db)
        .await;
    let (rows, total) = match (rows, total) {
        (Ok(rows), Ok(total)) => (rows, total),
        (Err(error), _) | (_, Err(error)) => {
            return internal(&error, "Failed to list meeting sessions");
        }
    };
    page_of(rows, limit, i64::try_from(total).unwrap_or(i64::MAX))
}

/// The list envelope of `rows` fetched with `limit + 1`.
pub(crate) fn page_of(rows: Vec<Value>, limit: f64, total: i64) -> Response {
    #[allow(clippy::cast_precision_loss)]
    let has_more = (rows.len() as f64) > limit;
    let data = if has_more {
        #[allow(clippy::cast_possible_truncation)]
        js_slice(rows, limit as i64)
    } else {
        rows
    };
    let next = if has_more {
        data.last()
            .and_then(|row| text(row, "id"))
            .map(str::to_owned)
    } else {
        None
    };
    weldsuite_kit::List::new(
        data,
        weldsuite_kit::Pagination::new(u64::try_from(total).unwrap_or(0), has_more, next),
    )
    .into_response()
}

async fn detail(caller: Caller, Path(id): Path<String>) -> Response {
    let found: Result<Option<Value>, DbErr> = async {
        let Some(row) = session(&caller.db, &id).await? else {
            return Ok(None);
        };
        let meeting = text(&row, "meetingId").unwrap_or_default();
        Ok(may_see(&caller, meeting).await?.then_some(row))
    }
    .await;
    match found {
        Ok(Some(row)) => Data(row).into_response(),
        Ok(None) => ApiError::not_found("Meeting session", Some(&id)).into_response(),
        Err(error) => internal(&error, "Failed to fetch meeting session"),
    }
}

/// `createMeetingSessionSchema` (passthrough; its `.partial()` is the same).
fn read_session_body(
    headers: &HeaderMap,
    body: &Bytes,
) -> Result<Map<String, Value>, Box<Response>> {
    validate(headers, body, |issues, fields| {
        let _ = issues.text(fields, "meetingId", Presence::Nullish, None, None);
        let _ = issues.text(fields, "status", Presence::Optional, None, Some(30));
        let _ = issues.text(fields, "startedAt", Presence::Optional, None, None);
        let _ = issues.text(fields, "endedAt", Presence::Optional, None, None);
        fields.clone()
    })
}

fn strip_server_owned(data: &Map<String, Value>) -> Map<String, Value> {
    data.iter()
        .filter(|(key, _)| !SERVER_OWNED.contains(&key.as_str()))
        .map(|(k, v)| (k.clone(), v.clone()))
        .collect()
}

fn write_failed(error: &WriteError, message: &str) -> Response {
    internal(error, message)
}

async fn create(
    State(state): State<MeetState>,
    caller: Caller,
    headers: HeaderMap,
    body: Bytes,
) -> Response {
    let body = match read_session_body(&headers, &body) {
        Ok(body) => body,
        Err(response) => return *response,
    };
    let mut data = strip_server_owned(&body);
    if let Some(meeting) = body.get("meetingId") {
        data.insert("meetingId".into(), meeting.clone());
    }
    let id = generate_id("msn");
    let now = now();
    let table = &MEETING_SESSIONS;
    let mut values = Map::new();
    table.set(&mut values, "id", json!(id));
    values.extend(table.values(&data));
    table.set(&mut values, "createdAt", json!(now));
    table.set(&mut values, "updatedAt", json!(now));
    if let Err(error) = table
        .insert(&caller.db, values, &["id", "createdAt", "updatedAt"])
        .await
    {
        return write_failed(&error, "Failed to create meeting session");
    }
    let status = data
        .get("status")
        .filter(|v| !v.is_null())
        .cloned()
        .unwrap_or_else(|| json!("waiting"));
    let mut event = Map::new();
    event.insert("id".into(), json!(id));
    if let Some(meeting) = data.get("meetingId") {
        event.insert("meetingId".into(), meeting.clone());
    }
    event.insert("status".into(), status);
    if let Some(started_by) = data.get("startedBy") {
        event.insert("startedBy".into(), started_by.clone());
    }
    caller.publish(&state, MEETING_SESSION_CREATED, &id, &Value::Object(event));
    Created(json!({ "id": id })).into_response()
}

async fn update(
    State(state): State<MeetState>,
    caller: Caller,
    Path(id): Path<String>,
    headers: HeaderMap,
    body: Bytes,
) -> Response {
    let body = match read_session_body(&headers, &body) {
        Ok(body) => body,
        Err(response) => return *response,
    };
    let data = strip_server_owned(&body);
    let existing = match session(&caller.db, &id).await {
        Ok(Some(row)) => row,
        Ok(None) => return ApiError::not_found("Meeting session", Some(&id)).into_response(),
        Err(error) => return internal(&error, "Failed to update meeting session"),
    };
    let table = &MEETING_SESSIONS;
    let mut values = Map::new();
    table.set(&mut values, "updatedAt", json!(now()));
    values.extend(table.values(&data));
    let trusted: &[&str] = if data.contains_key("updatedAt") {
        &[]
    } else {
        &["updatedAt"]
    };
    if let Err(error) = table.patch(&caller.db, &id, values, false, trusted).await {
        return write_failed(&error, "Failed to update meeting session");
    }
    let pick = |key: &str| {
        data.get(key)
            .filter(|v| !v.is_null())
            .cloned()
            .or_else(|| existing.get(key).cloned())
            .unwrap_or(Value::Null)
    };
    caller.publish(
        &state,
        MEETING_SESSION_UPDATED,
        &id,
        &json!({
            "id": id,
            "meetingId": pick("meetingId"),
            "status": pick("status"),
            "startedBy": pick("startedBy"),
        }),
    );
    Data(json!({ "id": id })).into_response()
}

async fn remove(
    State(state): State<MeetState>,
    caller: Caller,
    Path(id): Path<String>,
) -> Response {
    let result: Result<Response, DbErr> = async {
        let Some(_) = session(&caller.db, &id).await? else {
            return Ok(ApiError::not_found("Meeting session", Some(&id)).into_response());
        };
        meeting_sessions::Entity::delete_many()
            .filter(Session::Id.eq(&id))
            .exec(&orm(&caller.db))
            .await?;
        caller.publish(&state, MEETING_SESSION_DELETED, &id, &json!({ "id": id }));
        Ok(NoContent.into_response())
    }
    .await;
    result.unwrap_or_else(|error| internal(&error, "Failed to delete meeting session"))
}

#[cfg(test)]
mod tests {
    use sea_orm::{DbBackend, QueryTrait};

    use super::*;

    #[test]
    fn invited_only_admits_the_organizer_and_who_was_invited() {
        let meeting = |access: &str| {
            json!({
                "accessType": access,
                "organizerId": "u_host",
                "attendees": [
                    { "userId": "u_ann", "email": "ann@x.io" },
                    { "userId": "", "email": "Bob@x.io" },
                    { "userId": "u_walk", "email": "walk@x.io", "source": "walk_in" },
                ],
            })
        };
        for access in ["workspace", "anyone_with_link"] {
            assert!(admits(&meeting(access), "u_other", "other@x.io"));
        }
        let invited = meeting("invited_only");
        assert!(admits(&invited, "u_host", ""));
        assert!(admits(&invited, "u_ann", ""));
        // By address: the entry of a calendar event's attendee.
        assert!(admits(&invited, "u_bob", "bob@x.io"));
        assert!(!admits(&invited, "u_bob", ""));
        // Having walked in as a guest is no invitation.
        assert!(!admits(&invited, "u_walk", "walk@x.io"));
        assert!(!admits(&invited, "u_other", "other@x.io"));
        let nobody =
            json!({ "accessType": "invited_only", "organizerId": "u_host", "attendees": null });
        assert!(admits(&nobody, "u_host", ""));
        assert!(!admits(&nobody, "u_other", "other@x.io"));
    }

    #[test]
    fn a_removed_guest_joins_the_stored_list() {
        let sql = meeting_sessions::Entity::update_many()
            .col_expr(
                Session::Metadata,
                with_removed_guest(json!({ "a@x.io": { "removedBy": "u" } })),
            )
            .filter(Session::Id.eq("s1"))
            .build(DbBackend::Postgres)
            .to_string();
        assert_eq!(
            sql,
            concat!(
                r#"UPDATE "meeting_sessions" SET "metadata" = COALESCE("metadata", '{}') || "#,
                r#"jsonb_build_object('removedGuests', '{"a@x.io":{"removedBy":"u"}}' || "#,
                r#"COALESCE("metadata" -> 'removedGuests', '{}')) WHERE "meeting_sessions"."id" = 's1'"#,
            )
        );
    }

    #[test]
    fn a_cursor_drops_the_counts_last_condition() {
        let condition = |status: &str| Some(Condition::all().add(Session::Status.eq(status)));
        let (page, count) = page_and_count(vec![condition("a"), None, condition("b")], true);
        let sql = |condition| {
            meeting_sessions::Entity::find()
                .select_only()
                .column(Session::Id)
                .filter(condition)
                .build(DbBackend::Postgres)
                .to_string()
        };
        assert_eq!(
            sql(page),
            r#"SELECT "meeting_sessions"."id" FROM "meeting_sessions" WHERE "meeting_sessions"."status" = 'a' AND "meeting_sessions"."status" = 'b'"#
        );
        assert_eq!(
            sql(count),
            r#"SELECT "meeting_sessions"."id" FROM "meeting_sessions" WHERE "meeting_sessions"."status" = 'a'"#
        );
        let (_, all) = page_and_count(vec![condition("a"), condition("b")], false);
        assert!(sql(all).ends_with("'b'"));
    }

    #[test]
    fn rejoins_keep_the_first_join_and_the_time_spent() {
        let next =
            json!({ "userId": "u", "joinedAt": "2026-10-01T10:10:00.000Z", "cfSessionId": "new" });
        let live =
            json!({ "userId": "u", "joinedAt": "2026-10-01T10:00:00.000Z", "peerIds": ["p1"] });
        let merged = merge_rejoin(Some(&live), next.clone());
        assert_eq!(merged["joinedAt"], "2026-10-01T10:00:00.000Z");
        assert_eq!(merged["lastJoinAt"], "2026-10-01T10:10:00.000Z");
        assert_eq!(merged["firstJoinedAt"], "2026-10-01T10:00:00.000Z");
        assert_eq!(merged["peerIds"], json!(["p1"]));
        let left = json!({ "userId": "u", "joinedAt": "2026-10-01T10:00:00.000Z", "leftAt": "2026-10-01T10:05:00.000Z" });
        let merged = merge_rejoin(Some(&left), next);
        assert_eq!(merged["joinedAt"], "2026-10-01T10:10:00.000Z");
        assert_eq!(merged["priorSeconds"], 300);
        assert_eq!(merged["stints"], 2);
        assert_eq!(guest_email("guest: Ann@X.io "), Some("ann@x.io".into()));
        assert!(guest_removed(
            &json!({ "removedGuests": { "ann@x.io": {} } }),
            "ANN@x.io"
        ));
    }
}
