//! What the call worker tells the server (ADR CALL-011, TASK-400):
//! `POST /internal/call-worker/events` and `POST /internal/call-worker/resume`,
//! behind the bearer secret the worker and the server share
//! (`CALL_WORKER_SECRET`).
//!
//! - **Events** (`joined`, `play_ended`, `gather_done`, `utterance`, `left`,
//!   `error`)
//!   drive the call's stage machine (`inbound_flow`). The worker retries a
//!   delivery that failed, and its `seq` restarts at 1 per process, so an
//!   event is told apart by `(workerId, room, seq)`; one is remembered only
//!   after it was handled, so a failed one runs again.
//! - **Resume** is sent once when a worker starts. The server lists the
//!   media server's live `in-` rooms, reads each room's metadata for its
//!   workspace and call, and opens only those tenants: a call still in a
//!   stage with audio (menu, queue, ringing a member, voicemail prompt, AI agent) gets
//!   the room placed again and the stage's audio replayed. Nothing iterates
//!   workspaces.

use axum::Json;
use axum::extract::State;
use axum::response::{IntoResponse, Response};
use http::header::AUTHORIZATION;
use http::{HeaderMap, StatusCode};
use serde_json::json;
use weldsuite_ports::call_worker::{ResumeRequest, WorkerEvent, WorkerEventKind};

use crate::call_rooms::{is_inbound_room, parse_inbound_metadata};
use crate::inbound_flow::{
    Live, STAGE_AI_AGENT, STAGE_MENU, STAGE_QUEUE, STAGE_RINGING_MEMBER, STAGE_VOICEMAIL_PROMPT,
};
use crate::{CallState, PublicCtx, internal, livekit_inbound};

/// How long a handled event is remembered: longer than the worker retries.
const SEEN_TTL_SECONDS: u64 = 60 * 60;

/// The cache key of one event.
fn event_key(event: &WorkerEvent) -> String {
    format!(
        "call-worker-seq:{}:{}:{}",
        event.worker_id.as_deref().unwrap_or("-"),
        event.room,
        event.seq
    )
}

/// Whether the stage plays audio a new worker has to play again.
fn replays(stage: Option<&str>) -> bool {
    matches!(
        stage,
        Some(
            STAGE_MENU
                | STAGE_QUEUE
                | STAGE_RINGING_MEMBER
                | STAGE_VOICEMAIL_PROMPT
                | STAGE_AI_AGENT
        )
    )
}

/// The bearer check; the refusal when it fails.
#[allow(
    clippy::result_large_err,
    reason = "the refusal is the response itself, sent at once"
)]
fn authorize(state: &CallState, headers: &HeaderMap) -> Result<(), Response> {
    let Some(secret) = state.worker_secret.as_deref() else {
        return Err(StatusCode::SERVICE_UNAVAILABLE.into_response());
    };
    let presented = headers
        .get(AUTHORIZATION)
        .and_then(|value| value.to_str().ok())
        .and_then(|value| value.strip_prefix("Bearer "));
    if presented.is_some_and(|token| same(token, secret)) {
        Ok(())
    } else {
        Err(StatusCode::UNAUTHORIZED.into_response())
    }
}

/// `POST /internal/call-worker/events`.
pub(crate) async fn events(
    State(state): State<CallState>,
    headers: HeaderMap,
    Json(event): Json<WorkerEvent>,
) -> Response {
    if let Err(refusal) = authorize(&state, &headers) {
        return refusal;
    }
    match Box::pin(handle(&state, &event)).await {
        Ok(()) => Json(json!({ "ok": true })).into_response(),
        Err(error) => internal(&error, "Handling the call worker event failed"),
    }
}

pub(crate) async fn handle(state: &CallState, event: &WorkerEvent) -> Result<(), String> {
    if !is_inbound_room(&event.room) {
        return Ok(());
    }
    let key = event_key(event);
    if let Some(cache) = &state.cache
        && cache
            .get_boxed(&key)
            .await
            .map_err(|error| error.to_string())?
            .is_some()
    {
        return Ok(());
    }
    let ctx = PublicCtx::background();
    let Some(located) = livekit_inbound::of_room(state, &ctx, &event.room).await? else {
        tracing::info!(
            room = event.room,
            "[call-worker] no call for the room, ignored"
        );
        return Ok(());
    };
    let Some(live) = Live::open(state, &ctx, &located.workspace_id, &located.call.id).await? else {
        return Ok(());
    };
    if let Some(url) = event.worker_url.as_deref().filter(|url| !url.is_empty()) {
        live.remember_worker(url).await;
    }
    match &event.kind {
        WorkerEventKind::Joined => live.on_picked_up().await?,
        WorkerEventKind::PlayEnded { command_id } => live.on_play_ended(command_id).await?,
        WorkerEventKind::GatherDone {
            command_id,
            digits,
            reason,
        } => {
            if command_id == "menu" {
                live.on_gather_done(digits.as_deref(), *reason).await?;
            }
        }
        WorkerEventKind::Utterance {
            command_id,
            reason,
            audio,
            ..
        } => {
            live.on_utterance(command_id, *reason, audio.as_deref())
                .await?;
        }
        WorkerEventKind::Left { reason } => live.on_worker_lost(*reason).await?,
        WorkerEventKind::Error {
            command_id,
            message,
        } => {
            tracing::warn!(room = event.room, message, "[call-worker] a command failed");
            live.on_command_error(command_id.as_deref()).await?;
        }
    }
    if let Some(cache) = &state.cache
        && let Err(error) = cache
            .put_boxed(
                &key,
                "1",
                Some(std::time::Duration::from_secs(SEEN_TTL_SECONDS)),
            )
            .await
    {
        tracing::warn!(%error, "[call-worker] remembering an event failed");
    }
    Ok(())
}

/// `POST /internal/call-worker/resume`.
pub(crate) async fn resume(
    State(state): State<CallState>,
    headers: HeaderMap,
    Json(request): Json<ResumeRequest>,
) -> Response {
    if let Err(refusal) = authorize(&state, &headers) {
        return refusal;
    }
    match resume_rooms(&state, &request).await {
        Ok(resumed) => Json(json!({ "resumed": resumed })).into_response(),
        Err(error) => internal(&error, "Resuming the call worker rooms failed"),
    }
}

pub(crate) async fn resume_rooms(
    state: &CallState,
    request: &ResumeRequest,
) -> Result<usize, String> {
    let Some(media) = &state.media else {
        return Ok(0);
    };
    let rooms = media
        .rooms
        .list_call_rooms("in-")
        .await
        .map_err(|error| error.to_string())?;
    let ctx = PublicCtx::background();
    let mut resumed = 0;
    for info in rooms {
        // A room the worker holds already needs nothing.
        if request.rooms.contains(&info.name) {
            continue;
        }
        let Some((workspace, call)) = parse_inbound_metadata(&info.metadata) else {
            continue;
        };
        let live = match Live::open(state, &ctx, &workspace, &call).await {
            Ok(Some(live)) => live,
            Ok(None) => continue,
            Err(error) => {
                tracing::warn!(%error, room = info.name, "[call-worker] opening a call to resume failed");
                continue;
            }
        };
        if live.call.ended_at.is_some() || !replays(live.call.flow_stage.as_deref()) {
            continue;
        }
        match live.replay().await {
            Ok(()) => resumed += 1,
            Err(error) => {
                tracing::warn!(%error, room = info.name, "[call-worker] resuming a call failed");
            }
        }
    }
    Ok(resumed)
}

/// `a == b`, in a time that does not depend on where they differ.
pub(crate) fn same(a: &str, b: &str) -> bool {
    a.len() == b.len()
        && a.bytes()
            .zip(b.bytes())
            .fold(0_u8, |diff, (x, y)| diff | (x ^ y))
            == 0
}

#[cfg(test)]
mod tests {
    use weldsuite_ports::call_worker::LeftReason;

    use super::*;

    fn event(worker: Option<&str>, room: &str, seq: u64) -> WorkerEvent {
        WorkerEvent {
            room: room.to_owned(),
            seq,
            worker_id: worker.map(str::to_owned),
            worker_url: None,
            kind: WorkerEventKind::Left {
                reason: LeftReason::Shutdown,
            },
        }
    }

    #[test]
    fn an_event_is_told_apart_by_worker_room_and_sequence() {
        let one = event(Some("w1"), "in-a", 1);
        assert_eq!(event_key(&one), event_key(&event(Some("w1"), "in-a", 1)));
        assert_ne!(event_key(&one), event_key(&event(Some("w2"), "in-a", 1)));
        assert_ne!(event_key(&one), event_key(&event(Some("w1"), "in-b", 1)));
        assert_ne!(event_key(&one), event_key(&event(Some("w1"), "in-a", 2)));
    }

    #[test]
    fn only_the_stages_with_audio_are_replayed() {
        assert!(replays(Some("menu")));
        assert!(replays(Some("queue")));
        assert!(replays(Some("ringing_member")));
        assert!(replays(Some("voicemail_prompt")));
        assert!(replays(Some("ai_agent")));
        assert!(!replays(Some("voicemail")));
        assert!(!replays(Some("answering")));
        assert!(!replays(Some("connected")));
        assert!(!replays(Some("forward")));
        assert!(!replays(Some("done")));
        assert!(!replays(None));
    }
}
