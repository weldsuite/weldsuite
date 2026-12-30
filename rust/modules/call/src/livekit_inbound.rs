//! Inbound calls on carrier numbers, the media server's side (ADR CALL-011,
//! TASK-400): what `livekit_webhook` hands over for a room the inbound
//! dispatch rule named, `in-…`.
//!
//! The room's name holds neither the workspace nor the call, so the call is
//! made and found again like this:
//! - **Start**: the first SIP participant to join. It must have come in
//!   through the configured inbound trunk and dispatch rule
//!   (`sip.trunkID`, `sip.ruleID`), so a second rule someone adds on the
//!   cluster cannot start calls. The dialled number (`sip.trunkPhoneNumber`)
//!   goes through the registry to the one workspace and its tenant database;
//!   a number that is paused, inactive, closed to inbound calls, a
//!   customer's own trunk's or unknown is refused by deleting the room. The
//!   call (`voip_calls`, provider `didww`, direction `inbound`) is inserted
//!   with its `room_name`, the room gets `{workspaceId, callId}` as metadata
//!   and the cache the same, the caller is matched in the CRM, the call lands
//!   in a WeldDesk phone conversation, and the route starts
//!   (`inbound_flow::start`). A redelivery changes nothing: the call is found
//!   by its room, and two deliveries at once are told apart by a short claim
//!   in the cache.
//! - **Later events** find the call from the webhook's `room.metadata`, then
//!   the cache, then (for a SIP participant) the dialled number again, then
//!   (for `egress_ended`) the key of the file the recorder wrote, which we
//!   chose. Every route to a call ends in a lookup of `provider = 'didww'
//!   AND room_name = <room>` on the one tenant, so a forged or stale
//!   metadata value cannot reach another call.
//! - **End**: the caller's SIP leg leaving, or `room_finished`. The call is
//!   `completed` when a member answered it (its length is the talk time) and
//!   `canceled` otherwise, with the outcome the flow stored (`voicemail`) or
//!   `abandoned` (the caller left the queue) or `missed`. Talk time is
//!   charged at the flat 3 credits a minute (ADR CALL-012, owner decision of
//!   TASK-400; the rate card has outbound rows only), once, on `voip:{call}`.
//!
//! Nothing here iterates workspaces. Every change is conditional, so a
//! redelivery or two racing events change a call once. A database error is a
//! 500 so the server retries; everything else is a 200.

use sea_orm::sea_query::Expr;
use sea_orm::{ColumnTrait, EntityTrait, QueryFilter, QueryOrder};
use serde_json::{Map, Value, json};
use time::PrimitiveDateTime;
use weldsuite_catalogs::entity_events::{CALL_CREATED, CALL_UPDATED, EventName};
use weldsuite_core_domain::meters::MeterContext;
use weldsuite_db::{PgPool, orm, utc_now};
use weldsuite_desk_domain::phone::{IngestPhone, ingest_desk_phone};
use weldsuite_events::{EventContext, EventSource, publish_entity_event};
use weldsuite_ports::call_rooms::CallMedia;
use weldsuite_schema::tenant::{desk_phone_call_legs as legs, voip_calls};

use crate::call_recordings;
use crate::call_rooms::{inbound_metadata, is_sip_identity, parse_inbound_metadata};
use crate::credits::{self, FLAT_RATE};
use crate::crm;
use crate::desk_phone_inbound::{Route, match_caller_safe};
use crate::desk_phone_ingest::{
    load_phone, load_route, mark_sla_due, phone_status, sync_conversation_caller,
};
use crate::desk_phone_queue::CallEventInput;
use crate::desk_phone_ring::ring_waiting_calls;
use crate::inbound_flow::{self, FlowCtx, Live};
use crate::livekit_calls::PROVIDER;
use crate::livekit_webhook::{
    Leg, answer_time, dedupe_key, disconnect_reason, leg_of, remember, seen, text,
    timestamp_of_seconds,
};
use crate::registry::{self, normalize_e164};
use crate::{CallState, PublicCtx};

/// How long the cache maps a room to its call (the longest call it holds).
const ROOM_CACHE_TTL_SECONDS: u64 = 6 * 60 * 60;

/// How long a delivery holds the right to start a call: long enough for the
/// start to finish, short enough that a crashed one is retried.
const CLAIM_TTL_SECONDS: u64 = 60;

/// `workspaceId:callId`, under the room's name.
fn room_cache_key(room: &str) -> String {
    format!("call-inbound-room:{room}")
}

fn claim_key(room: &str) -> String {
    format!("call-inbound-start:{room}")
}

/// A participant's attribute (`participant.attributes`), when set and not
/// empty.
fn attribute<'a>(participant: &'a Value, name: &str) -> Option<&'a str> {
    participant
        .get("attributes")?
        .get(name)?
        .as_str()
        .filter(|value| !value.is_empty())
}

/// Whether the participant is a SIP participant (kind `SIP`, 3).
fn is_sip(participant: &Value) -> bool {
    match participant.get("kind") {
        Some(Value::String(kind)) => kind == "SIP",
        Some(Value::Number(kind)) => kind.as_i64() == Some(3),
        _ => false,
    }
}

/// What a SIP participant's attributes say about the call that came in
/// (`sip.*`, livekit docs "SIP participant").
#[derive(Debug, Clone, PartialEq, Eq)]
struct Arrival {
    /// The dispatch rule that made the room (`sip.ruleID`).
    rule_id: Option<String>,
    /// The inbound trunk the call came in on (`sip.trunkID`).
    trunk_id: Option<String>,
    /// The number called, as the carrier sent it (`sip.trunkPhoneNumber`).
    dialled: String,
    /// The caller (`sip.phoneNumber`); absent when withheld.
    caller: Option<String>,
    /// `sip.callID`.
    call_id: Option<String>,
    /// `sip.callIDFull`.
    call_id_full: Option<String>,
    /// The participant's sid.
    sid: Option<String>,
    /// The participant's identity in the room.
    identity: Option<String>,
}

impl Arrival {
    /// `None` unless the participant is a SIP one with a dialled number.
    fn read(participant: &Value) -> Option<Self> {
        if !is_sip(participant) {
            return None;
        }
        let owned = |name: &str| attribute(participant, name).map(str::to_owned);
        Some(Self {
            rule_id: owned("sip.ruleID"),
            trunk_id: owned("sip.trunkID"),
            dialled: owned("sip.trunkPhoneNumber")?,
            caller: owned("sip.phoneNumber"),
            call_id: owned("sip.callID"),
            call_id_full: owned("sip.callIDFull"),
            sid: text(participant, "sid")
                .filter(|sid| !sid.is_empty())
                .map(str::to_owned),
            identity: text(participant, "identity")
                .filter(|identity| !identity.is_empty())
                .map(str::to_owned),
        })
    }

    /// Whether it came in through exactly the configured trunk and rule.
    fn through(&self, trunk_id: &str, rule_id: &str) -> bool {
        self.trunk_id.as_deref() == Some(trunk_id) && self.rule_id.as_deref() == Some(rule_id)
    }
}

/// How an inbound call ended: its status and its talk time in seconds.
/// Answered (a member claimed it) is `completed`, from the answer to the end;
/// anything else is `canceled`, no time.
fn inbound_ending(
    answered_at: Option<PrimitiveDateTime>,
    ended: PrimitiveDateTime,
) -> (&'static str, i64) {
    match answered_at {
        Some(at) => ("completed", (ended - at).whole_seconds().max(0)),
        None => ("canceled", 0),
    }
}

/// An event of an inbound call's room, once verified.
///
/// # Errors
/// A message for the log; the webhook answers 500 so the media server
/// retries.
pub(crate) async fn handle(
    state: &CallState,
    ctx: &PublicCtx,
    event: &Value,
    room: &str,
    egress: &Value,
) -> Result<(), String> {
    let kind = text(event, "event").unwrap_or_default();
    let dedupe = dedupe_key(event);
    if seen(state, dedupe.as_deref()).await? {
        return Ok(());
    }
    let participant = event.get("participant").unwrap_or(&Value::Null);
    match kind {
        "participant_joined" => {
            if let Some(arrival) = Arrival::read(participant) {
                if !Box::pin(start(state, ctx, event, room, &arrival)).await? {
                    // Another delivery of this start is running: this one
                    // is not remembered, so a retry after that one's failure
                    // is not taken for a repeat.
                    return Ok(());
                }
            } else if leg_of(participant) == Leg::Member {
                later(state, ctx, event, kind, room, egress).await?;
            }
        }
        "participant_left" | "room_finished" | "egress_ended" => {
            later(state, ctx, event, kind, room, egress).await?;
        }
        _ => return Ok(()),
    }
    remember(state, dedupe.as_deref()).await
}

/// Refuse a call: log why and delete the room, which drops the caller.
async fn refuse(media: &CallMedia, room: &str, why: &str) {
    tracing::warn!(room, "[LiveKit inbound] refused: {why}");
    if let Err(error) = media.rooms.delete_room(room).await {
        tracing::warn!(%error, room, "[LiveKit inbound] closing a refused call's room failed");
    }
}

/// The call of `room`, if there is one on `db`.
async fn call_of_room(db: &PgPool, room: &str) -> Result<Option<voip_calls::Model>, String> {
    voip_calls::Entity::find()
        .filter(voip_calls::Column::Provider.eq(PROVIDER))
        .filter(voip_calls::Column::RoomName.eq(room))
        .order_by_desc(voip_calls::Column::CreatedAt)
        .one(&orm(db))
        .await
        .map_err(|error| error.to_string())
}

/// The first SIP participant of an inbound room joined: the call starts.
/// `false` when another delivery of this start holds it.
#[allow(clippy::too_many_lines)] // the checks, then the steps, in order
async fn start(
    state: &CallState,
    ctx: &PublicCtx,
    event: &Value,
    room: &str,
    arrival: &Arrival,
) -> Result<bool, String> {
    let Some(media) = state.media.as_ref() else {
        tracing::warn!(room, "[LiveKit inbound] no call media configured, ignored");
        return Ok(true);
    };
    let Some(inbound) = media.inbound.as_ref() else {
        tracing::warn!(
            room,
            "[LiveKit inbound] inbound calls are not configured (LIVEKIT_SIP_INBOUND_TRUNK_ID, LIVEKIT_SIP_DISPATCH_RULE_ID), ignored"
        );
        return Ok(true);
    };
    if !arrival.through(&inbound.trunk_id, &inbound.rule_id) {
        tracing::warn!(
            room,
            trunk = arrival.trunk_id.as_deref(),
            rule = arrival.rule_id.as_deref(),
            "[LiveKit inbound] a SIP call that did not come in through the configured trunk and rule, ignored"
        );
        return Ok(true);
    }
    let master = ctx.master(state).ok_or("no master database")?;
    let to_number = normalize_e164(&arrival.dialled);
    let Some((workspace_ref, number_id)) = registry::lookup(&master, &to_number)
        .await
        .map_err(|error| error.to_string())?
    else {
        refuse(media, room, "no phone registry entry").await;
        return Ok(true);
    };
    if registry::is_paused(&master, &to_number)
        .await
        .map_err(|error| error.to_string())?
    {
        refuse(media, room, "the number is paused").await;
        return Ok(true);
    }
    let Some(workspace_id) = credits::resolve_workspace(&master, &workspace_ref)
        .await
        .map_err(|error| error.to_string())?
    else {
        refuse(media, room, "the number's workspace is gone").await;
        return Ok(true);
    };
    let db = ctx.tenant(state, &workspace_ref).await?;
    let Some((status, provider)) = phone_status(&db, &number_id).await? else {
        refuse(media, room, "the number is deleted").await;
        return Ok(true);
    };
    if status != "active" || provider != PROVIDER {
        refuse(media, room, "the number is not an active carrier number").await;
        return Ok(true);
    }
    let Some((phone_id, assigned, allow_inbound, recording, sip_trunk, _)) =
        load_phone(&db, &number_id).await?
    else {
        refuse(media, room, "the number is deleted").await;
        return Ok(true);
    };
    if allow_inbound == Some(false) {
        refuse(media, room, "the number takes no inbound calls").await;
        return Ok(true);
    }
    // A number on a customer's own phone system is phase 6.
    if sip_trunk.as_deref().is_some_and(|trunk| !trunk.is_empty()) {
        refuse(media, room, "a customer's own trunk's number (phase 6)").await;
        return Ok(true);
    }
    let assigned = assigned.filter(|user| !user.is_empty());

    let at = timestamp_of_seconds(event.get("createdAt").or_else(|| event.get("created_at")))
        .unwrap_or_else(utc_now);
    let from_number = arrival
        .caller
        .as_deref()
        .map_or_else(|| "unknown".to_owned(), normalize_e164);
    let caller = if arrival.caller.is_some() {
        match_caller_safe(&db, &from_number).await
    } else {
        crm::Caller::default()
    };

    // A delivery seen before: the call exists. One that stopped before the
    // desk conversation picks up there.
    let (call, created) = match call_of_room(&db, room).await? {
        // The flow's stage is its first step done: a call that has none yet
        // runs the flow again.
        Some(call)
            if call.ended_at.is_some()
                || (call.desk_conversation_id.is_some() && call.flow_stage.is_some()) =>
        {
            return Ok(true);
        }
        Some(call) => {
            // The start was cut short: finishing it is the claim's too, so an
            // overlapping delivery does not ingest the call a second time.
            if !claim(state, room).await? {
                return Ok(false);
            }
            (call, false)
        }
        None => {
            if !claim(state, room).await? {
                // Another delivery of this start is running.
                return Ok(false);
            }
            let recorded = recording == Some(true) && call_recordings::can_record(state);
            let inserted = insert_call(
                &db,
                &NewInbound {
                    room,
                    arrival,
                    from_number: &from_number,
                    to_number: &to_number,
                    user_id: assigned.as_deref(),
                    recorded,
                    caller: &caller,
                    at,
                },
            )
            .await;
            match inserted {
                Ok(call) => (call, true),
                Err(error) => {
                    release(state, room).await;
                    return Err(error);
                }
            }
        }
    };
    let result = Box::pin(finish_start(
        state,
        ctx,
        media,
        &StartedCall {
            workspace_ref: &workspace_ref,
            workspace_id: &workspace_id,
            db: &db,
            master: &master,
            number_id: &phone_id,
            assigned: assigned.as_deref(),
            from_number: &from_number,
            to_number: &to_number,
            caller: &caller,
            room,
            created,
            caller_identity: arrival.identity.as_deref(),
        },
        &call,
    ))
    .await;
    if result.is_err() {
        release(state, room).await;
    }
    result.map(|()| true)
}

/// The right to start the call of `room`; `false` when another delivery
/// holds it. Without a cache every delivery may.
async fn claim(state: &CallState, room: &str) -> Result<bool, String> {
    let Some(cache) = &state.cache else {
        return Ok(true);
    };
    let holders = cache
        .increment_boxed(
            &claim_key(room),
            1,
            Some(std::time::Duration::from_secs(CLAIM_TTL_SECONDS)),
        )
        .await
        .map_err(|error| error.to_string())?;
    Ok(holders <= 1)
}

/// Give the claim back after a failure so the media server's retry can start
/// the call.
async fn release(state: &CallState, room: &str) {
    if let Some(cache) = &state.cache
        && let Err(error) = cache.delete_boxed(&claim_key(room)).await
    {
        tracing::warn!(%error, room, "[LiveKit inbound] releasing the start claim failed");
    }
}

/// A call to insert.
struct NewInbound<'a> {
    room: &'a str,
    arrival: &'a Arrival,
    from_number: &'a str,
    to_number: &'a str,
    user_id: Option<&'a str>,
    recorded: bool,
    caller: &'a crm::Caller,
    at: PrimitiveDateTime,
}

/// The call's row: `initiated`, in its room, with no desk conversation yet.
async fn insert_call(db: &PgPool, new: &NewInbound<'_>) -> Result<voip_calls::Model, String> {
    use sea_orm::ActiveValue::Set;
    voip_calls::Entity::insert(voip_calls::ActiveModel {
        id: Set(weldsuite_kit::generate_id("vcall")),
        created_at: Set(new.at),
        updated_at: Set(new.at),
        user_id: Set(new.user_id.unwrap_or("system").to_owned()),
        provider: Set(PROVIDER.to_owned()),
        provider_call_id: Set(new.arrival.call_id.clone()),
        provider_session_id: Set(new.arrival.call_id_full.clone()),
        provider_leg_id: Set(new.arrival.sid.clone()),
        direction: Set("inbound".to_owned()),
        status: Set("initiated".to_owned()),
        from_number: Set(new.from_number.to_owned()),
        to_number: Set(new.to_number.to_owned()),
        from_number_formatted: Set(Some(new.from_number.to_owned())),
        to_number_formatted: Set(Some(new.to_number.to_owned())),
        initiated_at: Set(new.at),
        is_recorded: Set(Some(new.recorded)),
        customer_id: Set(new.caller.customer_id.clone()),
        contact_id: Set(new.caller.contact_id.clone()),
        room_name: Set(Some(new.room.to_owned())),
        ..Default::default()
    })
    .exec_with_returning(&orm(db))
    .await
    .map_err(|error| error.to_string())
}

/// What the rest of the start needs.
struct StartedCall<'a> {
    workspace_ref: &'a str,
    workspace_id: &'a str,
    db: &'a PgPool,
    master: &'a PgPool,
    number_id: &'a str,
    assigned: Option<&'a str>,
    from_number: &'a str,
    to_number: &'a str,
    caller: &'a crm::Caller,
    room: &'a str,
    /// This delivery inserted the call (it was not found).
    created: bool,
    /// The caller's identity in the room, for recording what they say.
    caller_identity: Option<&'a str>,
}

/// The call row exists: tell the room and the cache which call it is, put
/// the call in WeldDesk, announce it and run its route.
#[allow(clippy::too_many_lines)] // the steps, in order
async fn finish_start(
    state: &CallState,
    ctx: &PublicCtx,
    media: &CallMedia,
    started: &StartedCall<'_>,
    call: &voip_calls::Model,
) -> Result<(), String> {
    let room = started.room;
    if let Err(error) = media
        .rooms
        .set_room_metadata(room, &inbound_metadata(started.workspace_id, &call.id))
        .await
    {
        // The cache and the call's `room_name` find the call as well.
        tracing::warn!(%error, room, "[LiveKit inbound] writing the room's metadata failed");
    }
    if let Some(cache) = &state.cache
        && let Err(error) = cache
            .put_boxed(
                &room_cache_key(room),
                &format!("{}:{}", started.workspace_id, call.id),
                Some(std::time::Duration::from_secs(ROOM_CACHE_TTL_SECONDS)),
            )
            .await
    {
        tracing::warn!(%error, room, "[LiveKit inbound] caching the room's call failed");
    }

    if let (Some(cache), Some(identity)) = (&state.cache, started.caller_identity)
        && let Err(error) = cache
            .put_boxed(
                &inbound_flow::caller_identity_key(room),
                identity,
                Some(std::time::Duration::from_secs(ROOM_CACHE_TTL_SECONDS)),
            )
            .await
    {
        tracing::warn!(%error, room, "[LiveKit inbound] caching the caller's identity failed");
    }

    let db = started.db;
    // A start that runs again (the flow failed after the conversation was
    // made) keeps its conversation.
    let conversation_id = if let Some(existing) = call.desk_conversation_id.clone() {
        existing
    } else {
        let now = utc_now();
        let desk = ingest_desk_phone(
            db,
            IngestPhone {
                from_number: started.from_number,
                to_number: started.to_number,
                call_id: &call.id,
                call_control_id: None,
                name: started.caller.caller_name.as_deref(),
                contact_id: started.caller.contact_id.as_deref(),
            },
        )
        .await
        .map_err(|error| error.to_string())?;
        let conversation_id = crate::js::string(&desk.conversation["id"]);
        sync_conversation_caller(
            db,
            &desk.conversation,
            &conversation_id,
            started.caller,
            now,
        )
        .await?;
        mark_sla_due(
            started.master,
            started.workspace_ref,
            desk.sla_check_at,
            "LiveKit inbound",
        )
        .await;
        // Hub events, then routing and auto-assignment, as the widget and email do.
        crate::desk_routing::announce_call(
            state,
            db,
            started.master,
            started.workspace_ref,
            &conversation_id,
            &desk.message,
            desk.created,
        )
        .await;
        voip_calls::Entity::update_many()
            .col_expr(
                voip_calls::Column::DeskConversationId,
                Expr::value(&conversation_id),
            )
            .col_expr(voip_calls::Column::UpdatedAt, Expr::value(utc_now()))
            .filter(voip_calls::Column::Id.eq(&call.id))
            .exec(&orm(db))
            .await
            .map_err(|error| error.to_string())?;
        conversation_id
    };
    if started.created {
        publish(
            state,
            started.workspace_id,
            CALL_CREATED,
            &call.id,
            &json!({
                "id": call.id,
                "direction": "inbound",
                "fromNumber": started.from_number,
                "toNumber": started.to_number,
                "status": "initiated",
            }),
        );
    }
    let route: Option<Route> = load_route(db, started.number_id).await?;
    let mut call = call.clone();
    call.desk_conversation_id = Some(conversation_id.clone());
    Box::pin(inbound_flow::start(
        &FlowCtx {
            state,
            ctx,
            media,
            workspace_ref: started.workspace_ref,
            workspace_id: started.workspace_id,
            db,
            master: started.master,
            number_id: started.number_id,
            assigned_user_id: started.assigned,
            conversation_id: &conversation_id,
            caller: started.caller,
            room,
        },
        &call,
        route.as_ref(),
    ))
    .await
}

/// An entity event of a call, from the system.
fn publish(state: &CallState, workspace_id: &str, event: EventName, call_id: &str, data: &Value) {
    let context = EventContext::new(workspace_id, "system", EventSource::System);
    publish_entity_event(&state.events, &context, event, call_id, data);
}

/// An inbound call, found.
pub(crate) struct Located {
    pub(crate) workspace_id: String,
    pub(crate) db: PgPool,
    pub(crate) call: voip_calls::Model,
}

/// The call of `room` in the workspace `workspace` (`workspaces.id` or its
/// registry reference), when it is a `didww` call of that room.
pub(crate) async fn find_in(
    state: &CallState,
    ctx: &PublicCtx,
    workspace: &str,
    call_id: Option<&str>,
    room: &str,
) -> Result<Option<Located>, String> {
    let workspace_id = match ctx.master(state) {
        Some(master) => {
            let Some(resolved) = credits::resolve_workspace(&master, workspace)
                .await
                .map_err(|error| error.to_string())?
            else {
                tracing::info!(workspace, "[LiveKit inbound] unknown workspace, ignored");
                return Ok(None);
            };
            resolved
        }
        None => workspace.to_owned(),
    };
    let db = ctx.tenant(state, workspace).await?;
    let call = match call_id {
        Some(id) => voip_calls::Entity::find()
            .filter(voip_calls::Column::Id.eq(id))
            .filter(voip_calls::Column::Provider.eq(PROVIDER))
            .filter(voip_calls::Column::RoomName.eq(room))
            .one(&orm(&db))
            .await
            .map_err(|error| error.to_string())?,
        None => call_of_room(&db, room).await?,
    };
    Ok(call.map(|call| Located {
        workspace_id,
        db,
        call,
    }))
}

/// Find the call an event of `room` is about: the room's metadata, the
/// cache, the SIP participant's dialled number, the recording's key.
async fn locate(
    state: &CallState,
    ctx: &PublicCtx,
    event: &Value,
    room: &str,
    egress: &Value,
) -> Result<Option<Located>, String> {
    // The webhook's room object carries the metadata we wrote.
    if let Some((workspace, call)) = event
        .pointer("/room/metadata")
        .and_then(Value::as_str)
        .and_then(parse_inbound_metadata)
        && let Some(found) = find_in(state, ctx, &workspace, Some(&call), room).await?
    {
        return Ok(Some(found));
    }
    if let Some(cache) = &state.cache
        && let Some(entry) = cache
            .get_boxed(&room_cache_key(room))
            .await
            .map_err(|error| error.to_string())?
        && let Some((workspace, call)) = entry.split_once(':')
        && let Some(found) = find_in(state, ctx, workspace, Some(call), room).await?
    {
        return Ok(Some(found));
    }
    let participant = event.get("participant").unwrap_or(&Value::Null);
    if let Some(arrival) = Arrival::read(participant)
        && let Some(master) = ctx.master(state)
        && let Some((workspace_ref, _)) =
            registry::lookup(&master, &normalize_e164(&arrival.dialled))
                .await
                .map_err(|error| error.to_string())?
        && let Some(found) = find_in(state, ctx, &workspace_ref, None, room).await?
    {
        return Ok(Some(found));
    }
    if let Some((workspace, call)) =
        call_recordings::egress_key(egress).and_then(call_recordings::key_owner)
        && let Some(found) = find_in(state, ctx, workspace, Some(call), room).await?
    {
        return Ok(Some(found));
    }
    Ok(None)
}

/// The inbound call of `room`, for the call worker's events: the cache, then
/// the room's own metadata on the media server.
pub(crate) async fn of_room(
    state: &CallState,
    ctx: &PublicCtx,
    room: &str,
) -> Result<Option<Located>, String> {
    if let Some(found) = locate(state, ctx, &Value::Null, room, &Value::Null).await? {
        return Ok(Some(found));
    }
    let Some(media) = &state.media else {
        return Ok(None);
    };
    let rooms = media
        .rooms
        .list_call_rooms(room)
        .await
        .map_err(|error| error.to_string())?;
    let Some((workspace, call)) = rooms
        .iter()
        .find(|info| info.name == room)
        .and_then(|info| parse_inbound_metadata(&info.metadata))
    else {
        return Ok(None);
    };
    find_in(state, ctx, &workspace, Some(&call), room).await
}

/// An event after the start.
async fn later(
    state: &CallState,
    ctx: &PublicCtx,
    event: &Value,
    kind: &str,
    room: &str,
    egress: &Value,
) -> Result<(), String> {
    let Some(located) = locate(state, ctx, event, room, egress).await? else {
        tracing::info!(
            room,
            kind,
            "[LiveKit inbound] no call for the room, ignored"
        );
        return Ok(());
    };
    let at = timestamp_of_seconds(event.get("createdAt").or_else(|| event.get("created_at")))
        .unwrap_or_else(utc_now);
    let call = InboundEvent {
        state,
        ctx,
        workspace_id: &located.workspace_id,
        db: located.db,
        call: located.call,
        at,
    };
    let participant = event.get("participant").unwrap_or(&Value::Null);
    match kind {
        "participant_joined" if leg_of(participant) == Leg::Member => {
            call.member_joined(room).await?;
        }
        "participant_left" if leg_of(participant) == Leg::Sip && !call.is_caller(participant) => {
            // The number the call was forwarded to hung up.
            call.forward_ended(participant).await?;
            call.close_room(room).await;
        }
        "participant_left" if call.is_caller(participant) => {
            if call.end(disconnect_reason(participant)).await? {
                call.close_room(room).await;
            }
        }
        "participant_left" if leg_of(participant) == Leg::Member => {
            // The member who answered hung up (or dropped): close the room,
            // which hangs up the caller.
            if call.call.ended_at.is_none() && call.call.agent_answered_at.is_some() {
                call.close_room(room).await;
            }
        }
        "room_finished" => {
            call.end(None).await?;
        }
        "egress_ended" => {
            if let Some(ended) = call_recordings::read_ended(egress) {
                call_recordings::ended(
                    &call_recordings::EndedCall {
                        state,
                        workspace_id: call.workspace_id,
                        db: &call.db,
                        call: &call.call,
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

/// One event of one inbound call, with what it needs.
struct InboundEvent<'a> {
    state: &'a CallState,
    ctx: &'a PublicCtx,
    workspace_id: &'a str,
    db: PgPool,
    call: voip_calls::Model,
    at: PrimitiveDateTime,
}

impl InboundEvent<'_> {
    /// Whether `participant` is the caller's own leg: the SIP participant
    /// the call started with (by sid), or, without a stored sid, a SIP
    /// participant that is not one of ours (`sip-…`, a forward's leg).
    fn is_caller(&self, participant: &Value) -> bool {
        if !is_sip(participant) {
            return false;
        }
        match (
            self.call.provider_leg_id.as_deref(),
            text(participant, "sid").filter(|sid| !sid.is_empty()),
        ) {
            (Some(stored), Some(sid)) => stored == sid,
            _ => !is_sip_identity(text(participant, "identity").unwrap_or_default()),
        }
    }

    fn publish(&self, data: &Value) {
        publish(
            self.state,
            self.workspace_id,
            CALL_UPDATED,
            &self.call.id,
            data,
        );
    }

    /// Close the call's room, the failure only logged.
    async fn close_room(&self, room: &str) {
        if let Some(media) = &self.state.media
            && let Err(error) = media.rooms.delete_room(room).await
        {
            tracing::warn!(%error, room, "[LiveKit inbound] closing the call room failed");
        }
    }

    /// The talk time, charged from the wallet at the flat rate: `(credits
    /// taken, ledger row)`; `None` when there is nothing to charge or the
    /// workspace is unmetered. Idempotent on the call id.
    async fn settle(&self, duration: i64) -> Result<Option<(i64, String)>, String> {
        if duration <= 0 {
            return Ok(None);
        }
        let Some(master) = self.ctx.master(self.state) else {
            return Ok(None);
        };
        let user = self
            .call
            .answered_by_user_id
            .as_deref()
            .unwrap_or(&self.call.user_id);
        credits::settle_call_at(
            MeterContext::new(&master, self.state.cache.as_ref()),
            self.workspace_id,
            &self.call.id,
            duration,
            FLAT_RATE,
            ("direction", json!("inbound")),
            Some(user),
        )
        .await
        .map(Some)
    }

    /// The call is over: settle the talk time, end it once, and see to a
    /// caller who left unanswered. `true` when this event ended it.
    async fn end(&self, reason: Option<(i64, String)>) -> Result<bool, String> {
        if self.call.ended_at.is_some() {
            return Ok(false);
        }
        let (status, duration) = inbound_ending(self.call.answered_at, self.at);
        // Settled before the write, on a key that makes it once: a failure
        // here is retried by the media server, and a second event for the
        // same end finds the first one's charge.
        let settlement = self.settle(duration).await?;
        let duration = i32::try_from(duration).map_err(|error| error.to_string())?;
        let mut update = voip_calls::Entity::update_many()
            .col_expr(voip_calls::Column::Status, Expr::value(status))
            .col_expr(voip_calls::Column::EndedAt, Expr::value(self.at))
            .col_expr(voip_calls::Column::Duration, Expr::value(duration))
            .col_expr(voip_calls::Column::FlowStage, Expr::value("done"))
            .col_expr(voip_calls::Column::UpdatedAt, Expr::value(utc_now()))
            .col_expr(
                voip_calls::Column::HangupCause,
                Expr::value(reason.map(|(_, name)| name)),
            );
        // The AI agent answered and nobody else had to.
        let with_agent = self.call.answered_at.is_some()
            && self.call.flow_stage.as_deref() == Some(inbound_flow::STAGE_AI_AGENT);
        if with_agent {
            update = update.col_expr(voip_calls::Column::Outcome, Expr::value("answered"));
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
        if self.call.agent_answered_at.is_none() && !with_agent {
            self.unanswered().await;
        } else {
            self.member_is_free().await;
        }
        // A recording that was never started is not coming.
        if self.call.is_recorded == Some(true) && self.call.recording_sid.is_none() {
            voip_calls::Entity::update_many()
                .col_expr(voip_calls::Column::IsRecorded, Expr::value(false))
                .filter(voip_calls::Column::Id.eq(&self.call.id))
                .filter(voip_calls::Column::RecordingSid.is_null())
                .exec(&orm(&self.db))
                .await
                .map_err(|error| error.to_string())?;
        }
        self.agent_call_ended().await;
        let outcome = self
            .call
            .outcome
            .as_deref()
            .or(with_agent.then_some("answered"));
        if outcome == Some("voicemail") {
            self.post_voicemail().await;
        }
        self.publish(&json!({ "id": self.call.id, "status": status, "outcome": outcome }));
        Ok(true)
    }

    /// A call an AI agent spoke on is summarised. Best effort: the call is
    /// over either way.
    async fn agent_call_ended(&self) {
        if !crate::inbound_agent::available(self.state) {
            return;
        }
        let result = match Live::open(self.state, self.ctx, self.workspace_id, &self.call.id).await
        {
            Ok(Some(live)) => live.agent_call_ended().await,
            Ok(None) => Ok(()),
            Err(error) => Err(error),
        };
        if let Err(error) = result {
            tracing::error!(%error, call = self.call.id, "[LiveKit inbound] starting the AI agent's summary failed");
        }
    }

    /// The caller left a message: a line on the desk conversation, once the
    /// call is over (its length is what the caller said; the file comes with
    /// the recorder's `egress_ended`).
    async fn post_voicemail(&self) {
        let Some(master) = self.ctx.master(self.state) else {
            return;
        };
        let org = match registry::reference_of(&master, self.workspace_id).await {
            Ok(Some(org)) => org,
            Ok(None) => return,
            Err(error) => {
                tracing::error!(%error, "[LiveKit inbound] the workspace's reference failed");
                return;
            }
        };
        let seconds = self.call.flow_deadline_at.map_or(0, |deadline| {
            let started = deadline
                - time::Duration::seconds(
                    i64::try_from(inbound_flow::VOICEMAIL_MAX_SECONDS).unwrap_or(180),
                );
            (self.at - started).whole_seconds().clamp(
                0,
                i64::try_from(inbound_flow::VOICEMAIL_MAX_SECONDS).unwrap_or(180),
            )
        });
        let telnyx = self.ctx.telnyx(self.state);
        let phone = self.ctx.phone(self.state, &telnyx, &self.db, &org);
        crate::desk_phone_messages::post_phone_message(
            &phone,
            self.call.desk_conversation_id.as_deref(),
            format!("Voicemail ({seconds}s)"),
            json!({ "event": "voicemail", "callId": self.call.id, "durationSeconds": seconds }),
        )
        .await;
    }

    /// The member's browser joined the room: the call is connected.
    async fn member_joined(&self, room: &str) -> Result<(), String> {
        let moved = voip_calls::Entity::update_many()
            .col_expr(
                voip_calls::Column::FlowStage,
                Expr::value(inbound_flow::STAGE_CONNECTED),
            )
            .col_expr(
                voip_calls::Column::FlowDeadlineAt,
                Expr::value(Option::<PrimitiveDateTime>::None),
            )
            .col_expr(voip_calls::Column::UpdatedAt, Expr::value(utc_now()))
            .filter(voip_calls::Column::Id.eq(&self.call.id))
            .filter(voip_calls::Column::FlowStage.eq(inbound_flow::STAGE_ANSWERING))
            .filter(voip_calls::Column::EndedAt.is_null())
            .exec(&orm(&self.db))
            .await
            .map_err(|error| error.to_string())?;
        if moved.rows_affected > 0 {
            tracing::info!(
                room,
                call = self.call.id,
                "[LiveKit inbound] the member joined"
            );
            self.publish(&json!({ "id": self.call.id, "status": "active" }));
        }
        Ok(())
    }

    /// The number a call was forwarded to hung up (or never answered): the
    /// call ends, and what it talked is charged at the destination's rate on
    /// its own ledger key (`voip:{call}:fwd`), the call answered by the
    /// destination, not by a member.
    async fn forward_ended(&self, participant: &Value) -> Result<(), String> {
        let reason = disconnect_reason(participant);
        self.end(reason).await?;
        let Some(answered) = answer_time(participant) else {
            return Ok(());
        };
        let seconds = (self.at - answered).whole_seconds().max(0);
        if seconds == 0 {
            return Ok(());
        }
        let settled = match self.ctx.master(self.state) {
            Some(master) => {
                let rate = match attribute(participant, "weldsuite.forwardTo") {
                    Some(to) => match credits::destination_rate(&master, to)
                        .await
                        .map_err(|error| error.to_string())?
                    {
                        credits::Rate::PerMinute(rate) => rate,
                        credits::Rate::Blocked => FLAT_RATE,
                    },
                    None => FLAT_RATE,
                };
                Some(
                    credits::settle_call_keyed(
                        MeterContext::new(&master, self.state.cache.as_ref()),
                        self.workspace_id,
                        &self.call.id,
                        ":fwd",
                        seconds,
                        rate,
                        ("direction", json!("forward")),
                        None,
                    )
                    .await?,
                )
            }
            None => None,
        };
        let mut update = voip_calls::Entity::update_many()
            .col_expr(voip_calls::Column::Status, Expr::value("completed"))
            .col_expr(
                voip_calls::Column::Duration,
                Expr::value(i32::try_from(seconds).unwrap_or(i32::MAX)),
            )
            .col_expr(voip_calls::Column::Outcome, Expr::value("answered"))
            .col_expr(voip_calls::Column::UpdatedAt, Expr::value(utc_now()));
        if let Some((taken, transaction)) = settled {
            update = update
                .col_expr(
                    voip_calls::Column::CreditsConsumed,
                    Expr::value(i32::try_from(taken).unwrap_or(i32::MAX)),
                )
                .col_expr(
                    voip_calls::Column::CreditTransactionId,
                    Expr::value(transaction),
                );
        }
        update
            .filter(voip_calls::Column::Id.eq(&self.call.id))
            .filter(voip_calls::Column::AgentAnsweredAt.is_null())
            .exec(&orm(&self.db))
            .await
            .map_err(|error| error.to_string())?;
        self.publish(&json!({ "id": self.call.id, "status": "completed", "outcome": "answered" }));
        Ok(())
    }

    /// A call that ended with no member on it: a caller who left the queue
    /// is `abandoned` (the ringing browsers stop, the next waiting caller is
    /// offered), one who left before it queued, or an unanswered one, is
    /// `missed`. A voicemail keeps its outcome.
    async fn unanswered(&self) {
        let freed = self.caller_left_queue().await;
        let missed = voip_calls::Entity::update_many()
            .col_expr(voip_calls::Column::Outcome, Expr::value("missed"))
            .col_expr(voip_calls::Column::UpdatedAt, Expr::value(utc_now()))
            .filter(voip_calls::Column::Id.eq(&self.call.id))
            .filter(voip_calls::Column::AgentAnsweredAt.is_null())
            .filter(voip_calls::Column::Outcome.is_null())
            .exec(&orm(&self.db))
            .await;
        if let Err(error) = missed {
            tracing::error!(%error, call = self.call.id, "[LiveKit inbound] marking the call missed failed");
        }
        // Last, when this call is dealt with: the members whose browsers were
        // ringing for the caller who left are offered the oldest waiting
        // caller.
        if let Some(org) = freed {
            let telnyx = self.ctx.telnyx(self.state);
            let phone = self.ctx.phone(self.state, &telnyx, &self.db, &org);
            ring_waiting_calls(&phone, Some(&self.call.id)).await;
        }
    }

    /// The member who had the call is free again, and is offered the oldest
    /// waiting caller. Best effort: the call is over either way.
    async fn member_is_free(&self) {
        let freed = legs::Entity::update_many()
            .col_expr(legs::Column::Status, Expr::value("ended"))
            .col_expr(legs::Column::EndedAt, Expr::value(utc_now()))
            .filter(legs::Column::CallId.eq(&self.call.id))
            .filter(legs::Column::Status.eq("answered"))
            .exec(&orm(&self.db))
            .await;
        match freed {
            Ok(freed) if freed.rows_affected > 0 => {}
            Ok(_) => return,
            Err(error) => {
                tracing::error!(%error, call = self.call.id, "[LiveKit inbound] freeing the member failed");
                return;
            }
        }
        let Some(master) = self.ctx.master(self.state) else {
            return;
        };
        match registry::reference_of(&master, self.workspace_id).await {
            Ok(Some(org)) => {
                let telnyx = self.ctx.telnyx(self.state);
                let phone = self.ctx.phone(self.state, &telnyx, &self.db, &org);
                ring_waiting_calls(&phone, Some(&self.call.id)).await;
            }
            Ok(None) => {}
            Err(error) => {
                tracing::error!(%error, "[LiveKit inbound] the workspace's reference failed");
            }
        }
    }

    /// `handle_caller_left_queue` for this call; the workspace's reference
    /// when members were ringing for it and are free again.
    async fn caller_left_queue(&self) -> Option<String> {
        let master = self.ctx.master(self.state)?;
        let org = match registry::reference_of(&master, self.workspace_id).await {
            Ok(Some(org)) => org,
            Ok(None) => return None,
            Err(error) => {
                tracing::error!(%error, "[LiveKit inbound] the workspace's reference failed");
                return None;
            }
        };
        let telnyx = self.ctx.telnyx(self.state);
        let client_state = Map::new();
        let input = CallEventInput {
            phone: self.ctx.phone(self.state, &telnyx, &self.db, &org),
            call_id: &self.call.id,
            conversation_id: self.call.desk_conversation_id.as_deref(),
            client_state: &client_state,
            payload: &Value::Null,
        };
        match crate::desk_phone_legs::handle_caller_left_queue(&input).await {
            Ok(true) => Some(org),
            Ok(false) => None,
            Err(error) => {
                tracing::error!(%error, "[LiveKit inbound] abandoned-call handling failed");
                None
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use time::macros::datetime;

    use super::*;

    const START: PrimitiveDateTime = datetime!(2026-12-20 10:00:00);

    fn later(seconds: i64) -> PrimitiveDateTime {
        START + time::Duration::seconds(seconds)
    }

    /// A SIP participant as the media server reports one that came in
    /// through the dispatch rule.
    fn sip_caller() -> Value {
        json!({
            "sid": "PA_caller",
            "identity": "sip_+31612345678",
            "kind": "SIP",
            "attributes": {
                "sip.callID": "SCL_abc",
                "sip.callIDFull": "full-call-id",
                "sip.callStatus": "ringing",
                "sip.phoneNumber": "+31612345678",
                "sip.trunkPhoneNumber": "+31201234567",
                "sip.ruleID": "SDR_rule",
                "sip.trunkID": "ST_inbound",
            }
        })
    }

    #[test]
    fn reads_a_sip_arrival() {
        let arrival = Arrival::read(&sip_caller()).expect("a SIP caller");
        assert_eq!(arrival.dialled, "+31201234567");
        assert_eq!(arrival.caller.as_deref(), Some("+31612345678"));
        assert_eq!(arrival.call_id.as_deref(), Some("SCL_abc"));
        assert_eq!(arrival.call_id_full.as_deref(), Some("full-call-id"));
        assert_eq!(arrival.sid.as_deref(), Some("PA_caller"));
        assert!(arrival.through("ST_inbound", "SDR_rule"));
    }

    #[test]
    fn only_the_configured_trunk_and_rule_start_a_call() {
        let arrival = Arrival::read(&sip_caller()).expect("a SIP caller");
        assert!(!arrival.through("ST_other", "SDR_rule"));
        assert!(!arrival.through("ST_inbound", "SDR_other"));
        let mut bare = sip_caller();
        bare["attributes"] = json!({ "sip.trunkPhoneNumber": "+31201234567" });
        let bare = Arrival::read(&bare).expect("still an arrival");
        assert!(!bare.through("ST_inbound", "SDR_rule"));
        assert_eq!(bare.caller, None);
    }

    #[test]
    fn a_participant_that_is_not_a_sip_call_is_no_arrival() {
        let mut worker = sip_caller();
        worker["kind"] = json!("STANDARD");
        assert_eq!(Arrival::read(&worker), None);
        let mut numberless = sip_caller();
        numberless["attributes"]["sip.trunkPhoneNumber"] = json!("");
        assert_eq!(Arrival::read(&numberless), None);
        assert_eq!(Arrival::read(&json!({})), None);
        // The kind as a number.
        let mut numeric = sip_caller();
        numeric["kind"] = json!(3);
        assert!(Arrival::read(&numeric).is_some());
    }

    #[test]
    fn a_member_answered_call_is_completed_with_its_talk_time() {
        assert_eq!(
            inbound_ending(Some(later(10)), later(100)),
            ("completed", 90)
        );
        // An end before the answer (events out of order) is no negative time.
        assert_eq!(
            inbound_ending(Some(later(100)), later(50)),
            ("completed", 0)
        );
    }

    #[test]
    fn a_call_nobody_answered_is_canceled_and_free() {
        assert_eq!(inbound_ending(None, later(40)), ("canceled", 0));
    }

    #[test]
    fn rooms_and_claims_have_their_own_cache_keys() {
        assert_eq!(room_cache_key("in-1"), "call-inbound-room:in-1");
        assert_eq!(claim_key("in-1"), "call-inbound-start:in-1");
        assert_ne!(room_cache_key("in-1"), claim_key("in-1"));
    }
}
