//! Call recordings (ADR CALL-012; phase 4 of
//! `weldsuite-documentation/plans/telephony-didww-livekit.md`). A call on the
//! media server from a number with recording on is recorded by `LiveKit`
//! Egress: every participant of the call's room, mixed into one MP3 that
//! Egress writes straight into the private bucket at
//! `workspaces/<workspace id>/call-recordings/<call id>.mp3`.
//!
//! - `POST /api/calls/:id/dial` starts the recording once the number is
//!   dialled ([`start`]), and the egress id becomes the call's
//!   `recording_sid`. A recorder that refuses leaves the call going,
//!   unrecorded.
//! - The media server's `egress_ended` event, on the call webhook
//!   (`livekit_webhook`), fills `recording_storage_key`,
//!   `recording_file_size` and `recording_duration` ([`ended`]) and starts
//!   the transcription (`call_transcription`). A call nobody answered keeps
//!   no recording: its file holds only the ringing and is deleted.
//! - `POST /api/calls/:id/recording/access` hands out a link for an hour, as
//!   WeldMeet does (ADR MEET-002): an opaque token in the cache that names
//!   the one object, which `GET /public/call-recordings/:token` streams with
//!   HTTP Range. `recording_storage_url` stays empty.
//!
//! Recording costs nothing extra: the call's minutes and its transcription
//! are what is charged.

use std::sync::Arc;
use std::time::Duration;

use axum::body::Body;
use axum::extract::{Path, RawQuery, State};
use axum::response::{IntoResponse, Response};
use http::{HeaderMap, HeaderValue, StatusCode, header};
use sea_orm::sea_query::Expr;
use sea_orm::{ColumnTrait, EntityTrait, QueryFilter};
use serde_json::{Value, json};
use time::{OffsetDateTime, PrimitiveDateTime};
use weldsuite_catalogs::entity_events::CALL_UPDATED;
use weldsuite_db::{PgPool, orm, utc_now, utc_timestamp};
use weldsuite_events::{EventContext, EventSource, publish_entity_event};
use weldsuite_kit::validation::query_values;
use weldsuite_kit::{ApiError, Data};
use weldsuite_ports::call_rooms::{CallMedia, CallRecording};
use weldsuite_ports::{ByteRange, DynCache, DynFileStore};
use weldsuite_schema::tenant::voip_calls;

use crate::calls::{iso_of, query_param};
use crate::{CallState, Caller, internal};

/// Where the links point.
pub(crate) const PUBLIC_PATH: &str = "/public/call-recordings";

/// How long a link plays.
const TOKEN_TTL_SECONDS: u64 = 60 * 60;

/// The cache key of a link's grant. Call recordings and recorded greetings
/// (`call_audio`) keep their grants under their own `prefix`.
fn grant_key(prefix: &str, token: &str) -> String {
    format!("{prefix}:{token}")
}

/// The cache prefix of a recording's links.
const GRANT_PREFIX: &str = "call-rec-token";

/// The most one ranged answer carries: a browser asks for the rest of the
/// file (`bytes=0-`) and then for what it still needs.
const MAX_RANGE_BYTES: u64 = 4 * 1024 * 1024;

/// The object a call's recording is written to.
pub(crate) fn recording_key(workspace_id: &str, call_id: &str) -> String {
    format!("workspaces/{workspace_id}/call-recordings/{call_id}.mp3")
}

/// The `(workspace id, call id)` a call recording's object key names
/// (`workspaces/<workspace id>/call-recordings/<call id>.mp3`); `None` for
/// any other key. An inbound call's room name holds neither id, so its
/// `egress_ended` event finds the call from the file it wrote.
pub(crate) fn key_owner(key: &str) -> Option<(&str, &str)> {
    let rest = key.strip_prefix("workspaces/")?;
    let (workspace, rest) = rest.split_once('/')?;
    let call = rest
        .strip_prefix("call-recordings/")?
        .strip_suffix(".mp3")?;
    let is_id = |part: &str| {
        !part.is_empty()
            && part
                .bytes()
                .all(|byte| byte.is_ascii_alphanumeric() || byte == b'_')
    };
    (is_id(workspace) && is_id(call)).then_some((workspace, call))
}

/// The object key an `egress_ended` event's `egressInfo` says it wrote: the
/// first of `fileResults` (the older `file` otherwise).
pub(crate) fn egress_key(info: &Value) -> Option<&str> {
    field(info, "fileResults", "file_results")
        .and_then(Value::as_array)
        .and_then(|files| files.first())
        .or_else(|| info.get("file"))
        .and_then(|file| file.get("filename"))
        .and_then(Value::as_str)
        .filter(|key| !key.is_empty())
}

/// Whether this server records calls: the recorder runs, and the private
/// bucket it writes into is the one recordings are played from.
pub(crate) fn can_record(state: &CallState) -> bool {
    state.recordings.is_some() && state.media.as_ref().is_some_and(|media| media.records)
}

/// Start recording a call whose number was just dialled into `room`; `true`
/// when the recorder took it. A refusal is logged and the call is marked
/// not recorded, so nothing waits for a file that never comes.
pub(crate) async fn start(
    media: &CallMedia,
    db: &PgPool,
    workspace_id: &str,
    call_id: &str,
    room: &str,
) -> bool {
    let recording = CallRecording {
        room: room.to_owned(),
        key: recording_key(workspace_id, call_id),
    };
    let egress = match media.rooms.record(&recording).await {
        Ok(egress) => Some(egress),
        Err(error) => {
            tracing::warn!(%error, call = call_id, "[call-api/calls] the call could not be recorded");
            None
        }
    };
    let recorded = egress.is_some();
    let update = voip_calls::Entity::update_many();
    let update = match egress {
        Some(egress) => update.col_expr(voip_calls::Column::RecordingSid, Expr::value(egress)),
        None => update.col_expr(voip_calls::Column::IsRecorded, Expr::value(false)),
    };
    if let Err(error) = update
        .col_expr(voip_calls::Column::UpdatedAt, Expr::value(utc_now()))
        .filter(voip_calls::Column::Id.eq(call_id))
        .exec(&orm(db))
        .await
    {
        tracing::error!(%error, call = call_id, "[call-api/calls] saving the recording failed");
    }
    recorded
}

/// What `EgressStatus` says about the file.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum Outcome {
    /// `EGRESS_COMPLETE`, or `EGRESS_LIMIT_REACHED` (stopped at the
    /// recorder's limit, the file written up to there).
    Written,
    /// `EGRESS_FAILED`, `EGRESS_ABORTED`, or still running.
    Lost,
}

/// The names of `EgressStatus` and their numbers.
fn outcome_of(status: Option<&Value>) -> Outcome {
    match status {
        Some(Value::String(name))
            if matches!(name.as_str(), "EGRESS_COMPLETE" | "EGRESS_LIMIT_REACHED") =>
        {
            Outcome::Written
        }
        Some(Value::Number(number)) if matches!(number.as_i64(), Some(3 | 6)) => Outcome::Written,
        _ => Outcome::Lost,
    }
}

/// A finished recording, from an `egress_ended` event's `egressInfo`.
#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) struct Ended {
    pub(crate) egress_id: String,
    outcome: Outcome,
    /// Bytes written.
    size: Option<i64>,
    /// Seconds of audio.
    duration: Option<i64>,
    /// What the recorder says went wrong.
    error: Option<String>,
}

/// A protobuf JSON `int64`, a number or a string.
fn int64(value: Option<&Value>) -> Option<i64> {
    match value? {
        Value::Number(number) => number.as_i64(),
        Value::String(text) => text.trim().parse().ok(),
        _ => None,
    }
}

/// A field in either of protobuf JSON's spellings.
fn field<'a>(value: &'a Value, camel: &str, snake: &str) -> Option<&'a Value> {
    value.get(camel).or_else(|| value.get(snake))
}

/// The room an `egress_*` event's `egressInfo` is about.
pub(crate) fn egress_room(info: &Value) -> Option<&str> {
    field(info, "roomName", "room_name")
        .and_then(Value::as_str)
        .filter(|room| !room.is_empty())
}

/// The recording an `egressInfo` describes: its file is the first of
/// `fileResults` (the older `file` otherwise), its length in nanoseconds.
pub(crate) fn read_ended(info: &Value) -> Option<Ended> {
    let egress_id = field(info, "egressId", "egress_id")
        .and_then(Value::as_str)
        .filter(|id| !id.is_empty())?
        .to_owned();
    let file = field(info, "fileResults", "file_results")
        .and_then(Value::as_array)
        .and_then(|files| files.first())
        .or_else(|| info.get("file"));
    let size = file
        .and_then(|file| int64(file.get("size")))
        .filter(|n| *n > 0);
    let duration = file
        .and_then(|file| int64(file.get("duration")))
        .filter(|n| *n > 0)
        .map(|nanos| (nanos + 500_000_000) / 1_000_000_000);
    let error = info
        .get("error")
        .and_then(Value::as_str)
        .filter(|error| !error.is_empty())
        .map(str::to_owned);
    Some(Ended {
        egress_id,
        outcome: outcome_of(info.get("status")),
        size,
        duration,
        error,
    })
}

/// What the webhook knows about the call a recording ended for.
pub(crate) struct EndedCall<'a> {
    pub(crate) state: &'a CallState,
    pub(crate) workspace_id: &'a str,
    pub(crate) db: &'a PgPool,
    pub(crate) call: &'a voip_calls::Model,
}

impl EndedCall<'_> {
    fn publish(&self, data: &Value) {
        let context = EventContext::new(self.workspace_id, "system", EventSource::System);
        publish_entity_event(
            &self.state.events,
            &context,
            CALL_UPDATED,
            &self.call.id,
            data,
        );
    }

    async fn not_recorded(&self) -> Result<(), String> {
        voip_calls::Entity::update_many()
            .col_expr(voip_calls::Column::IsRecorded, Expr::value(false))
            .col_expr(voip_calls::Column::UpdatedAt, Expr::value(utc_now()))
            .filter(voip_calls::Column::Id.eq(&self.call.id))
            .filter(voip_calls::Column::RecordingStorageKey.is_null())
            .exec(&orm(self.db))
            .await
            .map_err(|error| error.to_string())?;
        self.publish(&json!({ "id": self.call.id, "isRecorded": false }));
        Ok(())
    }
}

/// `egress_ended` for a call's room: the recording's file onto the call,
/// once, and its transcription started; or, for a call nobody answered or a
/// recording that failed, the call marked not recorded. Another recording
/// than the call's own is ignored.
pub(crate) async fn ended(call: &EndedCall<'_>, ended: &Ended) -> Result<(), String> {
    if call
        .call
        .recording_sid
        .as_deref()
        .is_some_and(|sid| sid != ended.egress_id)
        || call.call.recording_storage_key.is_some()
    {
        return Ok(());
    }
    let key = recording_key(call.workspace_id, &call.call.id);
    if ended.outcome == Outcome::Lost || ended.size.is_none() {
        tracing::warn!(
            call = call.call.id,
            egress = ended.egress_id,
            error = ended.error.as_deref().unwrap_or_default(),
            "[LiveKit call webhook] the call's recording failed"
        );
        return call.not_recorded().await;
    }
    // Only the ringing: the call ended before anyone answered. A voicemail is
    // the exception: the caller's message is the point of that recording.
    if call.call.ended_at.is_some()
        && call.call.answered_at.is_none()
        && call.call.outcome.as_deref() != Some("voicemail")
    {
        if let Some(store) = &call.state.recordings
            && let Err(error) = store.delete_boxed(&key).await
        {
            tracing::warn!(%error, call = call.call.id, "[LiveKit call webhook] deleting an unanswered call's recording failed");
        }
        return call.not_recorded().await;
    }
    let size = ended
        .size
        .map(|size| i32::try_from(size).unwrap_or(i32::MAX));
    let duration = ended
        .duration
        .map(|seconds| i32::try_from(seconds).unwrap_or(i32::MAX));
    let changed = voip_calls::Entity::update_many()
        .col_expr(voip_calls::Column::RecordingStorageKey, Expr::value(&key))
        .col_expr(voip_calls::Column::RecordingFileSize, Expr::value(size))
        .col_expr(voip_calls::Column::RecordingDuration, Expr::value(duration))
        .col_expr(
            voip_calls::Column::RecordingSid,
            Expr::value(&ended.egress_id),
        )
        .col_expr(voip_calls::Column::UpdatedAt, Expr::value(utc_now()))
        .filter(voip_calls::Column::Id.eq(&call.call.id))
        .filter(voip_calls::Column::RecordingStorageKey.is_null())
        .exec(&orm(call.db))
        .await
        .map_err(|error| error.to_string())?;
    if changed.rows_affected == 0 {
        return Ok(());
    }
    call.publish(&json!({ "id": call.call.id, "recordingStorageKey": key }));
    // The transcript follows by itself where the install can make one; a
    // failure to start it leaves the call page's Transcribe button.
    if let Err(error) = crate::call_transcription::start_after_recording(
        call.state,
        call.workspace_id,
        call.db,
        call.call,
        &key,
    )
    .await
    {
        tracing::warn!(%error, call = call.call.id, "[LiveKit call webhook] the transcription did not start");
    }
    Ok(())
}

/// Whether `key` is a call recording of `workspace_id`.
fn is_recording_of(key: &str, workspace_id: &str, call_id: &str) -> bool {
    !workspace_id.is_empty() && !call_id.is_empty() && key == recording_key(workspace_id, call_id)
}

/// The request's origin as the client reached it: `X-Forwarded-Proto` and
/// `X-Forwarded-Host` from the ingress, else the `Host` header over HTTP.
/// The public route is on the same server.
pub(crate) fn request_origin(headers: &HeaderMap) -> String {
    let header = |name: &str| {
        headers
            .get(name)
            .and_then(|value| value.to_str().ok())
            .and_then(|value| value.split(',').next())
            .map(str::trim)
            .filter(|value| !value.is_empty())
    };
    let host = header("x-forwarded-host")
        .or_else(|| {
            headers
                .get(header::HOST)
                .and_then(|value| value.to_str().ok())
                .filter(|value| !value.is_empty())
        })
        .unwrap_or("localhost");
    let scheme = header("x-forwarded-proto").unwrap_or("http");
    let host = match (scheme, host.rsplit_once(':')) {
        ("http", Some((name, "80"))) | ("https", Some((name, "443"))) => name,
        _ => host,
    };
    format!("{scheme}://{}", host.to_ascii_lowercase())
}

/// `POST /api/calls/:id/recording/access`: a link that plays the call's
/// recording for an hour (`{ url, expiresAt }`). The caller's own call, or
/// any with `activities:scope:all`; 404 without a recording.
pub(crate) async fn access(
    State(state): State<CallState>,
    caller: Caller,
    headers: HeaderMap,
    Path(id): Path<String>,
) -> Response {
    let mut found = voip_calls::Entity::find().filter(voip_calls::Column::Id.eq(&id));
    if let Some(user) = caller.scope() {
        found = found.filter(voip_calls::Column::UserId.eq(user));
    }
    let call = match found.one(&orm(&caller.db)).await {
        Ok(Some(call)) => call,
        Ok(None) => return ApiError::not_found("Call", Some(&id)).into_response(),
        Err(error) => return internal(&error, "Failed to create recording access"),
    };
    let Some(key) = call
        .recording_storage_key
        .filter(|key| is_recording_of(key, &caller.workspace_id, &id))
    else {
        return ApiError::not_found("Recording", None).into_response();
    };
    let (Some(_), Some(cache)) = (&state.recordings, caller.cache(&state)) else {
        return ApiError::unavailable("Recording storage is not configured").into_response();
    };
    let grant = json!({
        "workspaceId": caller.workspace_id,
        "callId": id,
        "key": key,
        "userId": caller.user_id,
    });
    match mint(&cache, GRANT_PREFIX, PUBLIC_PATH, &headers, &grant).await {
        Ok((url, expires)) => {
            Data(json!({ "url": url, "expiresAt": iso_of(expires) })).into_response()
        }
        Err(error) => internal(&error, "Failed to create recording access"),
    }
}

/// A link for an hour to what `grant` names: an opaque token in the cache
/// under `prefix`, behind the public route at `path` on the origin the
/// client reached. `(url, expiry)`.
pub(crate) async fn mint(
    cache: &Arc<dyn DynCache>,
    prefix: &str,
    path: &str,
    headers: &HeaderMap,
    grant: &Value,
) -> Result<(String, PrimitiveDateTime), String> {
    let token = weldsuite_kit::random_string(
        40,
        "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789",
    );
    cache
        .put_boxed(
            &grant_key(prefix, &token),
            &grant.to_string(),
            Some(Duration::from_secs(TOKEN_TTL_SECONDS)),
        )
        .await
        .map_err(|error| error.to_string())?;
    #[allow(clippy::cast_possible_wrap)]
    let expires = utc_timestamp(
        OffsetDateTime::now_utc() + time::Duration::seconds(TOKEN_TTL_SECONDS as i64),
    );
    Ok((
        format!("{}{path}/{token}", request_origin(headers)),
        expires,
    ))
}

pub(crate) fn not_found() -> Response {
    let mut response = ApiError::not_found("Recording", None).into_response();
    response
        .headers_mut()
        .insert(header::CACHE_CONTROL, HeaderValue::from_static("no-store"));
    response
}

/// A token as `access` mints them.
pub(crate) fn valid_token(token: &str) -> bool {
    (32..=64).contains(&token.len()) && token.bytes().all(|b| b.is_ascii_alphanumeric())
}

fn set(headers: &mut HeaderMap, name: header::HeaderName, value: &str) {
    if let Ok(value) = HeaderValue::from_str(value) {
        headers.insert(name, value);
    }
}

/// What to serve of an object.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum Serve {
    /// The whole object: no `Range`, or one this route doesn't read.
    Whole,
    /// `(offset, length)`.
    Part(u64, u64),
    /// A range past the end.
    Unsatisfiable,
}

/// What to serve of an object of `size` bytes for a `Range` header. An open
/// or long range is cut at [`MAX_RANGE_BYTES`].
fn range_to_serve(header: Option<&str>, size: u64) -> Serve {
    let Some(range) = header.and_then(ByteRange::parse) else {
        return Serve::Whole;
    };
    match range.resolve(size) {
        Some((offset, length)) => Serve::Part(offset, length.min(MAX_RANGE_BYTES)),
        None => Serve::Unsatisfiable,
    }
}

/// The grant a token names, as it was stored under `prefix`.
pub(crate) async fn read_grant(
    state: &CallState,
    prefix: &str,
    token: &str,
) -> Result<Option<Value>, String> {
    let Some(cache) = &state.cache else {
        return Err("no cache".to_owned());
    };
    let Some(raw) = cache
        .get_boxed(&grant_key(prefix, token))
        .await
        .map_err(|error| error.to_string())?
    else {
        return Ok(None);
    };
    serde_json::from_str(&raw)
        .map(Some)
        .map_err(|error| error.to_string())
}

/// `GET /public/call-recordings/:token[?download=1]`: the recording a link
/// names, with HTTP Range. Unknown, expired and malformed tokens all answer
/// the same 404.
pub(crate) async fn stream(
    State(state): State<CallState>,
    Path(token): Path<String>,
    RawQuery(query): RawQuery,
    request_headers: HeaderMap,
) -> Response {
    if !valid_token(&token) {
        return not_found();
    }
    let Some(store) = state.recordings.clone() else {
        return ApiError::unavailable("Recording storage is not configured").into_response();
    };
    let grant = match read_grant(&state, GRANT_PREFIX, &token).await {
        Ok(Some(grant)) => grant,
        Ok(None) => return not_found(),
        Err(error) => return internal(&error, "Failed to read recording"),
    };
    let text = |name: &str| grant[name].as_str().unwrap_or_default().to_owned();
    let (workspace_id, call_id, key) = (text("workspaceId"), text("callId"), text("key"));
    if !is_recording_of(&key, &workspace_id, &call_id) {
        return not_found();
    }
    let media = Media {
        content_type: "audio/mpeg",
        filename: format!("call-{call_id}.mp3"),
    };
    serve(&store, &key, &media, query.as_deref(), &request_headers).await
}

/// What a served object is.
pub(crate) struct Media {
    pub(crate) content_type: &'static str,
    /// The name a download saves it as.
    pub(crate) filename: String,
}

/// The object, whole or the range asked for.
pub(crate) async fn serve(
    store: &Arc<dyn DynFileStore>,
    key: &str,
    media: &Media,
    query: Option<&str>,
    request_headers: &HeaderMap,
) -> Response {
    let info = match store.head_boxed(key).await {
        Ok(Some(info)) => info,
        Ok(None) => return not_found(),
        Err(error) => return internal(&error, "Failed to read recording"),
    };
    let download = query_param(&query_values(query), "download").as_deref() == Some("1");
    let mut headers = HeaderMap::new();
    set(&mut headers, header::CONTENT_TYPE, media.content_type);
    set(&mut headers, header::ACCEPT_RANGES, "bytes");
    set(&mut headers, header::CACHE_CONTROL, "private, no-store");
    set(
        &mut headers,
        header::CONTENT_DISPOSITION,
        &format!(
            "{}; filename=\"{}\"",
            if download { "attachment" } else { "inline" },
            media.filename
        ),
    );
    set(
        &mut headers,
        header::HeaderName::from_static("x-content-type-options"),
        "nosniff",
    );
    if let Some(etag) = &info.etag {
        set(&mut headers, header::ETAG, &format!("\"{etag}\""));
    }
    let asked = request_headers
        .get(header::RANGE)
        .and_then(|value| value.to_str().ok());
    match range_to_serve(asked, info.size) {
        Serve::Unsatisfiable => {
            set(
                &mut headers,
                header::CONTENT_RANGE,
                &format!("bytes */{}", info.size),
            );
            (StatusCode::RANGE_NOT_SATISFIABLE, headers).into_response()
        }
        Serve::Part(offset, length) => {
            let range = ByteRange::From {
                offset,
                length: Some(length),
            };
            match store.get_range_boxed(key, range).await {
                Ok(Some(object)) => {
                    let (offset, length) = object
                        .range
                        .unwrap_or((0, u64::try_from(object.bytes.len()).unwrap_or(u64::MAX)));
                    set(
                        &mut headers,
                        header::CONTENT_RANGE,
                        &format!(
                            "bytes {offset}-{}/{}",
                            (offset + length).saturating_sub(1),
                            object.info.size
                        ),
                    );
                    set(
                        &mut headers,
                        header::CONTENT_LENGTH,
                        &object.bytes.len().to_string(),
                    );
                    (
                        StatusCode::PARTIAL_CONTENT,
                        headers,
                        Body::from(object.bytes),
                    )
                        .into_response()
                }
                Ok(None) => not_found(),
                Err(error) => internal(&error, "Failed to read recording"),
            }
        }
        Serve::Whole => match store.get_boxed(key).await {
            Ok(Some(object)) => {
                set(
                    &mut headers,
                    header::CONTENT_LENGTH,
                    &object.bytes.len().to_string(),
                );
                (StatusCode::OK, headers, Body::from(object.bytes)).into_response()
            }
            Ok(None) => not_found(),
            Err(error) => internal(&error, "Failed to read recording"),
        },
    }
}

/// A deleted call's recording, the failure only logged.
pub(crate) async fn delete(state: &CallState, workspace_id: &str, call: &voip_calls::Model) {
    let (Some(store), Some(key)) = (&state.recordings, &call.recording_storage_key) else {
        return;
    };
    if !is_recording_of(key, workspace_id, &call.id) {
        return;
    }
    if let Err(error) = store.delete_boxed(key).await {
        tracing::warn!(%error, call = call.id, "[call-api/calls] deleting the call's recording failed");
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn keys_live_under_the_workspace() {
        assert_eq!(
            recording_key("ws_1", "vcall_1"),
            "workspaces/ws_1/call-recordings/vcall_1.mp3"
        );
        assert!(is_recording_of(
            "workspaces/ws_1/call-recordings/vcall_1.mp3",
            "ws_1",
            "vcall_1"
        ));
        assert!(!is_recording_of(
            "workspaces/ws_2/call-recordings/vcall_1.mp3",
            "ws_1",
            "vcall_1"
        ));
        assert!(!is_recording_of(
            "workspaces/ws_1/call-recordings/vcall_2.mp3",
            "ws_1",
            "vcall_1"
        ));
        assert!(!is_recording_of("", "", ""));
    }

    #[test]
    fn a_recording_key_names_its_call() {
        assert_eq!(
            key_owner("workspaces/ws_1/call-recordings/vcall_1.mp3"),
            Some(("ws_1", "vcall_1"))
        );
        assert_eq!(key_owner("workspaces/ws_1/call-audio/num_1/g.wav"), None);
        assert_eq!(
            key_owner("workspaces/ws_1/call-recordings/vcall_1.wav"),
            None
        );
        assert_eq!(key_owner("workspaces//call-recordings/vcall_1.mp3"), None);
        assert_eq!(key_owner("workspaces/ws_1/call-recordings/.mp3"), None);
        assert_eq!(key_owner("workspaces/ws 1/call-recordings/v.mp3"), None);
        assert_eq!(
            key_owner(&recording_key("ws_9", "vcall_9")),
            Some(("ws_9", "vcall_9"))
        );
        let info = json!({ "fileResults": [{ "filename": "workspaces/ws_1/call-recordings/vcall_1.mp3" }] });
        assert_eq!(
            egress_key(&info),
            Some("workspaces/ws_1/call-recordings/vcall_1.mp3")
        );
        assert_eq!(
            egress_key(&json!({ "file": { "filename": "k.mp3" } })),
            Some("k.mp3")
        );
        assert_eq!(egress_key(&json!({})), None);
    }

    #[test]
    fn reads_a_finished_recording() {
        let info = json!({
            "egressId": "EG_1",
            "roomName": "call-ws_1-vcall_1",
            "status": "EGRESS_COMPLETE",
            "fileResults": [{
                "filename": "workspaces/ws_1/call-recordings/vcall_1.mp3",
                "size": "482113",
                "duration": "30200000000",
            }],
        });
        assert_eq!(egress_room(&info), Some("call-ws_1-vcall_1"));
        assert_eq!(
            read_ended(&info),
            Some(Ended {
                egress_id: "EG_1".to_owned(),
                outcome: Outcome::Written,
                size: Some(482_113),
                duration: Some(30),
                error: None,
            })
        );
        // Snake case, numbers, the older single `file`, the limit reached.
        let older = json!({
            "egress_id": "EG_2",
            "room_name": "call-ws_1-vcall_2",
            "status": 6,
            "file": { "size": 1000, "duration": 1_600_000_000_i64 },
        });
        assert_eq!(egress_room(&older), Some("call-ws_1-vcall_2"));
        let ended = read_ended(&older).expect("read");
        assert_eq!(ended.outcome, Outcome::Written);
        assert_eq!((ended.size, ended.duration), (Some(1000), Some(2)));
    }

    #[test]
    fn a_failed_or_aborted_recording_has_no_file() {
        for status in [
            json!("EGRESS_FAILED"),
            json!("EGRESS_ABORTED"),
            json!(4),
            json!(5),
        ] {
            let info = json!({ "egressId": "EG_1", "status": status, "error": "no tracks" });
            let ended = read_ended(&info).expect("read");
            assert_eq!(ended.outcome, Outcome::Lost);
            assert_eq!(ended.error.as_deref(), Some("no tracks"));
        }
        assert_eq!(read_ended(&json!({ "status": "EGRESS_COMPLETE" })), None);
    }

    #[test]
    fn serves_ranges_in_pieces() {
        let size = 10 * 1024 * 1024;
        assert_eq!(range_to_serve(None, size), Serve::Whole);
        assert_eq!(range_to_serve(Some("items=0-1"), size), Serve::Whole);
        assert_eq!(
            range_to_serve(Some("bytes=0-"), size),
            Serve::Part(0, MAX_RANGE_BYTES)
        );
        assert_eq!(
            range_to_serve(Some("bytes=100-199"), size),
            Serve::Part(100, 100)
        );
        assert_eq!(
            range_to_serve(Some("bytes=-500"), size),
            Serve::Part(size - 500, 500)
        );
        assert_eq!(
            range_to_serve(Some("bytes=20000000-"), size),
            Serve::Unsatisfiable
        );
    }

    #[test]
    fn links_use_the_origin_the_client_reached() {
        let mut headers = HeaderMap::new();
        headers.insert(header::HOST, HeaderValue::from_static("weldsuite:8080"));
        assert_eq!(request_origin(&headers), "http://weldsuite:8080");
        headers.insert(
            "x-forwarded-host",
            HeaderValue::from_static("API.example.eu"),
        );
        headers.insert("x-forwarded-proto", HeaderValue::from_static("https"));
        assert_eq!(request_origin(&headers), "https://api.example.eu");
    }

    #[test]
    fn tokens_are_long_and_plain() {
        assert!(valid_token(&"a".repeat(40)));
        assert!(!valid_token(&"a".repeat(31)));
        assert!(!valid_token(&format!("{}/", "a".repeat(39))));
    }
}
