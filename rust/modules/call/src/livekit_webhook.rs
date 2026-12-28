//! The media server's webhook for phone calls (ADR CALL-011), `POST
//! /public/webhooks/livekit-call`: where a call's answer, end and length come
//! from. `livekit-server` posts every room's events here as well as to
//! WeldMeet's receiver; WeldMeet ignores rooms it has no mapping for, and this
//! receiver ignores every room not named `call-…`.
//!
//! The delivery is verified as WeldMeet's is (a JWT in `Authorization`, signed
//! with the `LIVEKIT_API_SECRET`, covering the body's SHA-256: 401 otherwise,
//! 503 without the key pair) and de-duplicated by the event's `id`. A call
//! room is `call-{workspace id}-{call id}`, which names the one tenant
//! database to open; nothing here iterates workspaces.
//!
//! What the events mean for the call (`voip_calls`). The dialled number joins
//! the room before it is dialled and is `dialing`, then `ringing`, then
//! `active` once the callee answers; there is no webhook for those attribute
//! changes, so answering is read from the number's attributes when it leaves:
//! - the dialled number's `participant_joined`: it is ringing (status
//!   `ringing`), not answered;
//! - its `participant_left`: the call ended. `lk.sip.answerTime` among its
//!   attributes ([`ANSWER_TIME_ATTRIBUTE`]) means it was answered: status
//!   `completed`, the duration is the end minus the answer, its minutes are
//!   charged from the wallet at the destination's rate (once, on
//!   `voip:{call id}`). Without it nobody answered: the status follows the
//!   disconnect reason (`USER_UNAVAILABLE` no answer, `USER_REJECTED` busy,
//!   `SIP_TRUNK_FAILURE` failed, else canceled), no duration, no charge. The
//!   room is closed so the browser drops;
//! - the member's browser leaving a call that has not ended closes the room,
//!   which ends the line the same way;
//! - `room_finished` ends a call nothing else ended (the browser left before
//!   anyone answered): canceled, not charged;
//! - `egress_ended` (the room's recorder, about `egressInfo.roomName`) puts
//!   the recording's file on the call and starts its transcription
//!   (`call_recordings`).
//!
//! Every change is conditional (`ended_at IS NULL`, `answered_at IS NULL`), so
//! a redelivery or two racing events change a call once. A database error is a
//! 500 so the server retries; everything else is a 200.

use std::time::Duration;

use axum::Json;
use axum::body::Bytes;
use axum::extract::State;
use axum::response::{IntoResponse, Response};
use http::{HeaderMap, StatusCode, header::AUTHORIZATION};
use sea_orm::sea_query::Expr;
use sea_orm::{ColumnTrait, EntityTrait, QueryFilter};
use serde_json::{Value, json};
use time::{OffsetDateTime, PrimitiveDateTime};
use weldsuite_catalogs::entity_events::CALL_UPDATED;
use weldsuite_core_domain::meters::MeterContext;
use weldsuite_db::{PgPool, orm, utc_now, utc_timestamp};
use weldsuite_events::{EventContext, EventSource, publish_entity_event};
use weldsuite_schema::tenant::voip_calls;
use weldsuite_video_rooms::verify_livekit_webhook;

use crate::call_recordings;
use crate::call_rooms::{is_inbound_room, is_member, is_sip_identity, is_worker, parse_room};
use crate::credits::{self, FLAT_RATE, Rate};
use crate::livekit_calls::PROVIDER;
use crate::livekit_inbound;
use crate::{CallState, PublicCtx};

/// The participant attribute `LiveKit` SIP writes when the callee answers an
/// outbound call: Unix milliseconds as a decimal string (`AttrSIPAnswerTime`
/// in livekit/protocol `sip/attrs.go`, set by livekit/sip `pkg/sip/outbound.go`
/// with the first status write after the 200 OK).
const ANSWER_TIME_ATTRIBUTE: &str = "lk.sip.answerTime";

const DEDUPE_TTL_SECONDS: u64 = 7 * 24 * 60 * 60;

/// The API key pair the media server signs its webhooks with
/// (`LIVEKIT_API_KEY`, `LIVEKIT_API_SECRET`).
#[derive(Clone)]
pub struct LiveKitKeys {
    pub api_key: String,
    pub api_secret: String,
}

fn answer(status: StatusCode, body: &Value) -> Response {
    (status, Json(body.clone())).into_response()
}

/// `POST /public/webhooks/livekit-call`.
pub(crate) async fn receive(
    State(state): State<CallState>,
    ctx: PublicCtx,
    headers: HeaderMap,
    body: Bytes,
) -> Response {
    let Some(keys) = state.livekit_keys.clone() else {
        return answer(
            StatusCode::SERVICE_UNAVAILABLE,
            &json!({ "error": "LiveKit webhooks are not configured" }),
        );
    };
    let authorization = headers
        .get(AUTHORIZATION)
        .and_then(|value| value.to_str().ok());
    let event = match verify_livekit_webhook(&keys.api_key, &keys.api_secret, &body, authorization)
    {
        Ok(event) => event,
        Err(rejected) => {
            tracing::warn!("[LiveKit call webhook] Rejected: {rejected}");
            return answer(
                StatusCode::UNAUTHORIZED,
                &json!({ "error": "unauthorized" }),
            );
        }
    };
    match Box::pin(handle(&state, &ctx, &event)).await {
        Ok(()) => answer(StatusCode::OK, &json!({ "ok": true })),
        Err(error) => {
            tracing::error!(%error, "[LiveKit call webhook] Error processing event");
            answer(
                StatusCode::INTERNAL_SERVER_ERROR,
                &json!({ "error": "Webhook processing failed" }),
            )
        }
    }
}

/// A string field.
pub(crate) fn text<'a>(value: &'a Value, key: &str) -> Option<&'a str> {
    value.get(key).and_then(Value::as_str)
}

/// A protobuf JSON `int64`: a number or a string; `None` when missing or not
/// positive.
fn positive_int(value: Option<&Value>) -> Option<i64> {
    let number = match value? {
        Value::Number(n) => n.as_i64()?,
        Value::String(text) => text.trim().parse::<i64>().ok()?,
        _ => return None,
    };
    (number > 0).then_some(number)
}

/// A Unix time in seconds (`createdAt`, `joinedAt`) as a `timestamp` column
/// holds it.
pub(crate) fn timestamp_of_seconds(seconds: Option<&Value>) -> Option<PrimitiveDateTime> {
    let seconds = positive_int(seconds)?;
    OffsetDateTime::from_unix_timestamp(seconds)
        .ok()
        .map(utc_timestamp)
}

/// The names of `DisconnectReason` and their numbers.
const REASONS: &[(&str, i64)] = &[
    ("UNKNOWN_REASON", 0),
    ("CLIENT_INITIATED", 1),
    ("DUPLICATE_IDENTITY", 2),
    ("SERVER_SHUTDOWN", 3),
    ("PARTICIPANT_REMOVED", 4),
    ("ROOM_DELETED", 5),
    ("STATE_MISMATCH", 6),
    ("JOIN_FAILURE", 7),
    ("MIGRATION", 8),
    ("SIGNAL_CLOSE", 9),
    ("ROOM_CLOSED", 10),
    ("USER_UNAVAILABLE", 11),
    ("USER_REJECTED", 12),
    ("SIP_TRUNK_FAILURE", 13),
    ("CONNECTION_TIMEOUT", 14),
    ("MEDIA_FAILURE", 15),
];

/// `(number, name)` of a participant's disconnect reason, which protobuf JSON
/// writes as the name or the number; `None` when the event has none.
pub(crate) fn disconnect_reason(participant: &Value) -> Option<(i64, String)> {
    let value = participant
        .get("disconnectReason")
        .or_else(|| participant.get("disconnect_reason"))?;
    match value {
        Value::String(name) => {
            let number = REASONS
                .iter()
                .find(|(known, _)| known == name)
                .map_or(0, |(_, number)| *number);
            Some((number, name.clone()))
        }
        Value::Number(number) => {
            let number = number.as_i64()?;
            let name = REASONS
                .iter()
                .find(|(_, known)| *known == number)
                .map_or_else(
                    || format!("REASON_{number}"),
                    |(name, _)| (*name).to_owned(),
                );
            Some((number, name))
        }
        _ => None,
    }
}

/// Which leg of the call a participant is.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum Leg {
    /// The dialled number (kind `SIP`).
    Sip,
    /// The member's browser.
    Member,
    Other,
}

pub(crate) fn leg_of(participant: &Value) -> Leg {
    let identity = text(participant, "identity").unwrap_or_default();
    // The call worker of an inbound call is nobody's leg.
    if is_worker(identity) {
        return Leg::Other;
    }
    let sip_kind = match participant.get("kind") {
        Some(Value::String(kind)) => kind == "SIP",
        Some(Value::Number(kind)) => kind.as_i64() == Some(3),
        _ => false,
    };
    if sip_kind || is_sip_identity(identity) {
        Leg::Sip
    } else if is_member(identity) {
        Leg::Member
    } else {
        Leg::Other
    }
}

/// How a call ended, from what the events tell.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
struct Ending {
    answered_at: Option<PrimitiveDateTime>,
    status: &'static str,
    duration: i64,
}

/// The time the callee answered, from the number's attributes: Unix
/// milliseconds as a string (or a number); `None` when absent or unreadable.
pub(crate) fn answer_time(participant: &Value) -> Option<PrimitiveDateTime> {
    let value = participant.get("attributes")?.get(ANSWER_TIME_ATTRIBUTE)?;
    let millis = match value {
        Value::String(text) => text.trim().parse::<i64>().ok()?,
        Value::Number(number) => number.as_i64()?,
        _ => return None,
    };
    if millis <= 0 {
        return None;
    }
    OffsetDateTime::from_unix_timestamp_nanos(i128::from(millis) * 1_000_000)
        .ok()
        .map(utc_timestamp)
}

/// The answer, status and length of a call that ended at `ended`.
///
/// `answered` is the answer time (the number's attribute, else what the call
/// already stored). An answered call is `completed` whatever the reason (a
/// trunk failure mid-call included) and has its length; one never answered is
/// never charged (duration 0) and its status follows the reason.
fn ending(
    answered: Option<PrimitiveDateTime>,
    reason: Option<i64>,
    ended: PrimitiveDateTime,
) -> Ending {
    let status = match (answered, reason) {
        (Some(_), _) => "completed",
        (None, Some(11)) => "no_answer",
        (None, Some(12)) => "busy",
        (None, Some(13)) => "failed",
        (None, _) => "canceled",
    };
    let duration = answered.map_or(0, |at| (ended - at).whole_seconds().max(0));
    Ending {
        answered_at: answered,
        status,
        duration,
    }
}

/// One event of one call, with what it needs.
struct CallEvent<'a> {
    state: &'a CallState,
    ctx: &'a PublicCtx,
    workspace_id: &'a str,
    db: PgPool,
    call: voip_calls::Model,
    /// The event's time.
    at: PrimitiveDateTime,
}

impl CallEvent<'_> {
    fn publish(&self, status: &str) {
        let context = EventContext::new(self.workspace_id, "system", EventSource::System);
        publish_entity_event(
            &self.state.events,
            &context,
            CALL_UPDATED,
            &self.call.id,
            &json!({ "id": self.call.id, "status": status }),
        );
    }

    /// The dialled number joined the room: it is ringing.
    async fn ringing(&self) -> Result<(), String> {
        let changed = voip_calls::Entity::update_many()
            .col_expr(voip_calls::Column::Status, Expr::value("ringing"))
            .col_expr(voip_calls::Column::UpdatedAt, Expr::value(utc_now()))
            .filter(voip_calls::Column::Id.eq(&self.call.id))
            .filter(voip_calls::Column::Status.is_in(["initiated", "dialing"]))
            .filter(voip_calls::Column::EndedAt.is_null())
            .exec(&orm(&self.db))
            .await
            .map_err(|error| error.to_string())?;
        if changed.rows_affected > 0 {
            self.publish("ringing");
        }
        Ok(())
    }

    /// The minutes of an answered call, charged from the wallet at the
    /// destination's rate: `(credits taken, ledger row)`; `None` when there is
    /// nothing to charge or the workspace is unmetered. Idempotent on the
    /// call id.
    async fn settle(&self, duration: i64) -> Result<Option<(i64, String)>, String> {
        if duration <= 0 {
            return Ok(None);
        }
        let Some(master) = self.ctx.master(self.state) else {
            return Ok(None);
        };
        let Some(workspace) = credits::resolve_workspace(&master, self.workspace_id)
            .await
            .map_err(|error| error.to_string())?
        else {
            tracing::warn!(
                workspace = self.workspace_id,
                "[LiveKit call webhook] no master workspace, unmetered"
            );
            return Ok(None);
        };
        let rate = match credits::destination_rate(&master, &self.call.to_number)
            .await
            .map_err(|error| error.to_string())?
        {
            Rate::PerMinute(rate) => rate,
            // Switched off while the call ran: it was let in, so the flat rate.
            Rate::Blocked => FLAT_RATE,
        };
        credits::settle_call_at(
            MeterContext::new(&master, self.state.cache.as_ref()),
            &workspace,
            &self.call.id,
            duration,
            rate,
            ("direction", json!(self.call.direction)),
            Some(&self.call.user_id),
        )
        .await
        .map(Some)
    }

    /// The call is over: settle its minutes, then end it once (whoever gets
    /// there first). `answered` is the answer time the dialled number's
    /// attributes carry, when its own `participant_left` ends the call.
    async fn end(
        &self,
        answered: Option<PrimitiveDateTime>,
        reason: Option<(i64, String)>,
    ) -> Result<bool, String> {
        if self.call.ended_at.is_some() {
            // `room_finished` may come before the number's own leave: the call
            // was ended as never answered, and this event brings the answer.
            return match answered {
                Some(answered) if self.call.answered_at.is_none() => {
                    self.correct_late_answer(answered).await?;
                    Ok(false)
                }
                _ => Ok(false),
            };
        }
        let ended = ending(
            answered.or(self.call.answered_at),
            reason.as_ref().map(|(number, _)| *number),
            self.at,
        );
        if ended.answered_at.is_none() && reason.as_ref().is_some_and(|(number, _)| *number == 1) {
            tracing::warn!(
                call = self.call.id,
                attribute = ANSWER_TIME_ATTRIBUTE,
                "[LiveKit call webhook] the line hung up by itself with no answer time; is the attribute name right?"
            );
        }
        // Settled before the write, on a key that makes it once: a failure
        // here is retried by the media server, and a second event for the same
        // end finds the first one's charge.
        let settlement = self.settle(ended.duration).await?;
        let duration = i32::try_from(ended.duration).map_err(|error| error.to_string())?;
        let mut update = voip_calls::Entity::update_many()
            .col_expr(voip_calls::Column::Status, Expr::value(ended.status))
            .col_expr(voip_calls::Column::EndedAt, Expr::value(self.at))
            .col_expr(voip_calls::Column::Duration, Expr::value(duration))
            .col_expr(voip_calls::Column::UpdatedAt, Expr::value(utc_now()))
            .col_expr(
                voip_calls::Column::HangupCause,
                Expr::value(reason.map(|(_, name)| name)),
            );
        if self.call.answered_at.is_none()
            && let Some(answered_at) = ended.answered_at
        {
            update = update.col_expr(voip_calls::Column::AnsweredAt, Expr::value(answered_at));
        }
        if let Some((taken, transaction)) = settlement {
            let taken = i32::try_from(taken).map_err(|error| error.to_string())?;
            update = update
                .col_expr(voip_calls::Column::CreditsConsumed, Expr::value(taken))
                .col_expr(
                    voip_calls::Column::CreditTransactionId,
                    Expr::value(transaction),
                );
        }
        let changed = update
            .filter(voip_calls::Column::Id.eq(&self.call.id))
            .filter(voip_calls::Column::EndedAt.is_null())
            .exec(&orm(&self.db))
            .await
            .map_err(|error| error.to_string())?;
        if changed.rows_affected == 0 {
            return Ok(false);
        }
        self.publish(ended.status);
        Ok(true)
    }

    /// A call ended as never answered whose number then reports its answer
    /// time (events out of order): charge it and make it `completed`, once.
    /// `ended_at` stays as stored; the length runs to this event.
    async fn correct_late_answer(&self, answered: PrimitiveDateTime) -> Result<(), String> {
        let ended = ending(Some(answered), None, self.at);
        let settlement = self.settle(ended.duration).await?;
        let duration = i32::try_from(ended.duration).map_err(|error| error.to_string())?;
        let mut update = voip_calls::Entity::update_many()
            .col_expr(voip_calls::Column::Status, Expr::value(ended.status))
            .col_expr(voip_calls::Column::AnsweredAt, Expr::value(answered))
            .col_expr(voip_calls::Column::Duration, Expr::value(duration))
            .col_expr(voip_calls::Column::UpdatedAt, Expr::value(utc_now()));
        if let Some((taken, transaction)) = settlement {
            let taken = i32::try_from(taken).map_err(|error| error.to_string())?;
            update = update
                .col_expr(voip_calls::Column::CreditsConsumed, Expr::value(taken))
                .col_expr(
                    voip_calls::Column::CreditTransactionId,
                    Expr::value(transaction),
                );
        }
        let changed = update
            .filter(voip_calls::Column::Id.eq(&self.call.id))
            .filter(voip_calls::Column::AnsweredAt.is_null())
            .exec(&orm(&self.db))
            .await
            .map_err(|error| error.to_string())?;
        if changed.rows_affected > 0 {
            self.publish(ended.status);
        }
        Ok(())
    }

    /// What the event `kind` does to the call.
    async fn apply(
        &self,
        kind: &str,
        event: &Value,
        room: &str,
        egress: &Value,
    ) -> Result<(), String> {
        let participant = event.get("participant").unwrap_or(&Value::Null);
        match (kind, leg_of(participant)) {
            ("participant_joined", Leg::Sip) => self.ringing().await?,
            ("participant_left", Leg::Sip) => {
                if self
                    .end(answer_time(participant), disconnect_reason(participant))
                    .await?
                {
                    self.close_room(room).await;
                }
            }
            ("participant_left", Leg::Member) => {
                // The member hung up (or dropped): close the room, which ends
                // the line, which ends the call above.
                if self.call.ended_at.is_none() {
                    self.close_room(room).await;
                }
            }
            ("room_finished", _) => {
                self.end(None, None).await?;
            }
            ("egress_ended", _) => {
                if let Some(ended) = call_recordings::read_ended(egress) {
                    call_recordings::ended(
                        &call_recordings::EndedCall {
                            state: self.state,
                            workspace_id: self.workspace_id,
                            db: &self.db,
                            call: &self.call,
                        },
                        &ended,
                    )
                    .await?;
                }
            }
            _ => {}
        }
        Ok(())
    }

    /// Close the call's room, the failure only logged.
    async fn close_room(&self, room: &str) {
        if let Some(media) = &self.state.media
            && let Err(error) = media.rooms.delete_room(room).await
        {
            tracing::warn!(%error, room, "[LiveKit call webhook] closing the call room failed");
        }
    }
}

/// The cache key a delivery is remembered under: its event `id`.
pub(crate) fn dedupe_key(event: &Value) -> Option<String> {
    text(event, "id")
        .filter(|id| !id.is_empty() && id.len() <= 128)
        .map(|id| format!("livekit-call-webhook-delivery:{id}"))
}

/// Whether the delivery under `dedupe` was handled already.
pub(crate) async fn seen(state: &CallState, dedupe: Option<&str>) -> Result<bool, String> {
    let (Some(key), Some(cache)) = (dedupe, &state.cache) else {
        return Ok(false);
    };
    Ok(cache
        .get_boxed(key)
        .await
        .map_err(|error| error.to_string())?
        .is_some_and(|seen| !seen.is_empty()))
}

/// Remember the delivery under `dedupe` as handled.
pub(crate) async fn remember(state: &CallState, dedupe: Option<&str>) -> Result<(), String> {
    if let (Some(key), Some(cache)) = (dedupe, &state.cache) {
        cache
            .put_boxed(key, "1", Some(Duration::from_secs(DEDUPE_TTL_SECONDS)))
            .await
            .map_err(|error| error.to_string())?;
    }
    Ok(())
}

/// The delivery, once verified.
async fn handle(state: &CallState, ctx: &PublicCtx, event: &Value) -> Result<(), String> {
    let kind = text(event, "event").unwrap_or_default();
    if !matches!(
        kind,
        "participant_joined" | "participant_left" | "room_finished" | "egress_ended"
    ) {
        return Ok(());
    }
    let egress = event
        .get("egressInfo")
        .or_else(|| event.get("egress_info"))
        .unwrap_or(&Value::Null);
    let room = if kind == "egress_ended" {
        call_recordings::egress_room(egress)
    } else {
        event
            .pointer("/room/name")
            .and_then(Value::as_str)
            .filter(|name| !name.is_empty())
    };
    let Some(room) = room else {
        return Ok(());
    };
    if is_inbound_room(room) {
        return Box::pin(livekit_inbound::handle(state, ctx, event, room, egress)).await;
    }
    let Some((workspace_id, call_id)) = parse_room(room) else {
        return Ok(());
    };
    let dedupe = dedupe_key(event);
    if seen(state, dedupe.as_deref()).await? {
        return Ok(());
    }
    // A room of a workspace that is gone is nothing to retry.
    if let Some(master) = ctx.master(state)
        && credits::resolve_workspace(&master, workspace_id)
            .await
            .map_err(|error| error.to_string())?
            .is_none()
    {
        tracing::info!(
            workspace = workspace_id,
            "[LiveKit call webhook] unknown workspace, ignored"
        );
        return Ok(());
    }
    let db = ctx.tenant(state, workspace_id).await?;
    let call = voip_calls::Entity::find()
        .filter(voip_calls::Column::Id.eq(call_id))
        .one(&orm(&db))
        .await
        .map_err(|error| error.to_string())?;
    // A call this install does not know, or one of another provider.
    let Some(call) = call.filter(|call| call.provider == PROVIDER) else {
        return Ok(());
    };
    let at = timestamp_of_seconds(event.get("createdAt").or_else(|| event.get("created_at")))
        .unwrap_or_else(utc_now);
    let call = CallEvent {
        state,
        ctx,
        workspace_id,
        db,
        call,
        at,
    };
    call.apply(kind, event, room, egress).await?;
    remember(state, dedupe.as_deref()).await?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use time::macros::datetime;

    use super::*;

    const START: PrimitiveDateTime = datetime!(2026-12-06 10:00:00);

    fn later(seconds: i64) -> PrimitiveDateTime {
        START + time::Duration::seconds(seconds)
    }

    #[test]
    fn reads_the_disconnect_reason_as_name_or_number() {
        let reason = |value: Value| disconnect_reason(&json!({ "disconnectReason": value }));
        assert_eq!(
            reason(json!("USER_REJECTED")),
            Some((12, "USER_REJECTED".to_owned()))
        );
        assert_eq!(reason(json!(11)), Some((11, "USER_UNAVAILABLE".to_owned())));
        assert_eq!(reason(json!(99)), Some((99, "REASON_99".to_owned())));
        assert_eq!(
            reason(json!("SOMETHING_NEW")),
            Some((0, "SOMETHING_NEW".to_owned()))
        );
        assert_eq!(disconnect_reason(&json!({})), None);
        assert_eq!(
            disconnect_reason(&json!({ "disconnect_reason": "CLIENT_INITIATED" })),
            Some((1, "CLIENT_INITIATED".to_owned()))
        );
    }

    #[test]
    fn tells_the_legs_apart() {
        assert_eq!(
            leg_of(&json!({ "identity": "sip-vcall_1", "kind": "SIP" })),
            Leg::Sip
        );
        assert_eq!(leg_of(&json!({ "identity": "x", "kind": 3 })), Leg::Sip);
        assert_eq!(leg_of(&json!({ "identity": "sip-vcall_1" })), Leg::Sip);
        assert_eq!(
            leg_of(&json!({ "identity": "member-user_1~ab", "kind": "STANDARD" })),
            Leg::Member
        );
        assert_eq!(
            leg_of(&json!({ "identity": "recorder", "kind": 2 })),
            Leg::Other
        );
    }

    #[test]
    fn reads_event_times_in_seconds_quoted_or_not() {
        assert_eq!(
            timestamp_of_seconds(Some(&json!("1791896400"))),
            Some(datetime!(2026-10-13 13:00:00))
        );
        assert_eq!(
            timestamp_of_seconds(Some(&json!(1_791_896_400))),
            Some(datetime!(2026-10-13 13:00:00))
        );
        assert_eq!(timestamp_of_seconds(Some(&json!(0))), None);
        assert_eq!(timestamp_of_seconds(Some(&json!("soon"))), None);
        assert_eq!(timestamp_of_seconds(None), None);
    }

    #[test]
    fn reads_the_answer_time_attribute() {
        let attrs = |value: Value| json!({ "attributes": { ANSWER_TIME_ATTRIBUTE: value } });
        let expected = Some(datetime!(2026-10-13 13:00:00.350));
        assert_eq!(answer_time(&attrs(json!("1791896400350"))), expected);
        assert_eq!(answer_time(&attrs(json!(1_791_896_400_350_i64))), expected);
        assert_eq!(answer_time(&attrs(json!("0"))), None);
        assert_eq!(answer_time(&attrs(json!("soon"))), None);
        assert_eq!(answer_time(&json!({ "attributes": {} })), None);
        assert_eq!(answer_time(&json!({})), None);
    }

    #[test]
    fn an_answered_call_is_completed_with_its_length() {
        let end = ending(Some(later(5)), Some(1), later(95));
        assert_eq!(
            end,
            Ending {
                answered_at: Some(later(5)),
                status: "completed",
                duration: 90
            }
        );
        // A trunk failure after the answer is still a call that was had.
        let end = ending(Some(later(5)), Some(13), later(65));
        assert_eq!((end.status, end.duration), ("completed", 60));
    }

    #[test]
    fn a_call_nobody_answered_is_never_charged() {
        for (reason, status) in [
            (Some(11), "no_answer"),
            (Some(12), "busy"),
            (Some(13), "failed"),
            (Some(5), "canceled"),
            (Some(1), "canceled"),
            (None, "canceled"),
        ] {
            let end = ending(None, reason, later(40));
            assert_eq!(
                end,
                Ending {
                    answered_at: None,
                    status,
                    duration: 0
                }
            );
        }
    }

    #[test]
    fn a_negative_length_is_zero() {
        let end = ending(Some(later(100)), Some(1), later(50));
        assert_eq!((end.status, end.duration), ("completed", 0));
    }
}
