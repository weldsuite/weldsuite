//! Calls on the media server (ADR CALL-011): a call to a number the workspace
//! holds at the carrier (provider `didww`) is a `LiveKit` room. `POST
//! /api/calls` creates the record and the room and hands the browser a token;
//! `POST /api/calls/:id/dial` has the server dial the number into the room
//! over the carrier trunk, and starts its recording when the number records
//! (`call_recordings`); `POST /api/calls/:id/hangup` closes the room. What
//! happened on the line (answered, ended, how long) comes only from the media
//! server's own webhook events (`livekit_webhook`), never from the browser.

use axum::extract::{Path, State};
use axum::response::{IntoResponse, Response};
use http::StatusCode;
use sea_orm::sea_query::Expr;
use sea_orm::{ColumnTrait, DbErr, EntityTrait, QueryFilter, QuerySelect};
use serde_json::json;
use weldsuite_catalogs::entity_events::CALL_UPDATED;
use weldsuite_core_domain::meters::MeterContext;
use weldsuite_db::{PgPool, orm, utc_now};
use weldsuite_kit::{ApiError, Created, CreditShortfall, Data};
use weldsuite_ports::call_rooms::{CallMedia, CallParticipant, NewCallRoom, SipDial};
use weldsuite_schema::tenant::{voip_calls, voip_phone_numbers};

use crate::call_recordings;
use crate::call_rooms::{member_identity, room_name, sip_identity};
use crate::credits::{self, Hundredths, Rate};
use crate::registry::{self, normalize_e164};
use crate::{CallState, Caller, internal};

/// `voip_calls.provider` of a call that runs on the media server.
pub(crate) const PROVIDER: &str = "didww";

/// How long the callee may ring.
pub(crate) const RINGING_TIMEOUT_SECS: u32 = 45;

/// The longest a call may last.
pub(crate) const MAX_DURATION_SECS: u32 = 4 * 60 * 60;

/// How long a room waits for its first participant.
const EMPTY_TIMEOUT_SECS: u32 = 120;

/// How long a room stays after the last participant left.
const DEPARTURE_TIMEOUT_SECS: u32 = 15;

fn invalid_number() -> Response {
    ApiError::new(
        StatusCode::UNPROCESSABLE_ENTITY,
        "INVALID_NUMBER",
        "Enter the number to call in international format, for example +31201234567",
    )
    .into_response()
}

fn destination_blocked() -> Response {
    ApiError::new(
        StatusCode::UNPROCESSABLE_ENTITY,
        "DESTINATION_BLOCKED",
        "This destination is not available",
    )
    .into_response()
}

fn number_paused() -> Response {
    ApiError::payment_required(
        "PHONE_NUMBER_PAUSED",
        "This phone number is paused until its monthly fee is paid",
    )
    .into_response()
}

fn not_set_up() -> Response {
    ApiError::unavailable("Phone calls are not set up on this server").into_response()
}

fn number_cannot_call() -> Response {
    ApiError::new(
        StatusCode::UNPROCESSABLE_ENTITY,
        "NUMBER_NOT_ALLOWED",
        "This number cannot be used for outgoing calls",
    )
    .into_response()
}

fn could_not_place() -> Response {
    ApiError::new(
        StatusCode::BAD_GATEWAY,
        "CALL_FAILED",
        "The call could not be placed. Try again.",
    )
    .into_response()
}

fn could_not_end() -> Response {
    ApiError::new(
        StatusCode::BAD_GATEWAY,
        "CALL_FAILED",
        "The call could not be ended. Try again.",
    )
    .into_response()
}

fn cannot_dial() -> Response {
    ApiError::conflict("This call cannot be dialled").into_response()
}

fn cannot_end_here() -> Response {
    ApiError::conflict("This call cannot be ended from here").into_response()
}

/// A number as E.164 (`+` and 7 to 15 digits, no leading zero), the `00`
/// international prefix read as `+`; `None` for anything else, a national
/// number included.
pub(crate) fn e164(raw: &str) -> Option<String> {
    let trimmed = weldsuite_kit::validation::js_trim(raw);
    if !(trimmed.starts_with('+') || trimmed.starts_with("00")) {
        return None;
    }
    let number = normalize_e164(trimmed);
    let number = match number.strip_prefix("+00") {
        Some(rest) => format!("+{rest}"),
        None => number,
    };
    let digits = number.strip_prefix('+')?;
    ((7..=15).contains(&digits.len())
        && digits.bytes().all(|b| b.is_ascii_digit())
        && !digits.starts_with('0'))
    .then_some(number)
}

/// Where `POST /api/calls` sends an outbound call.
pub(crate) enum Route {
    /// Telnyx, as before: the record only, the browser dials.
    Telnyx,
    /// The media server.
    LiveKit(Box<Plan>),
}

/// An outbound call on the media server.
pub(crate) struct Plan {
    pub(crate) media: CallMedia,
    /// The number called, E.164.
    pub(crate) to: String,
    /// The caller id, E.164: the workspace's number.
    pub(crate) from: String,
    /// What a minute to `to` costs.
    pub(crate) rate: Hundredths,
    /// Whether the call may be recorded: the number has recording on and
    /// this server records calls (`call_recordings`).
    pub(crate) records: bool,
}

/// The workspace's carrier number `from`, if it is one: `(allow outbound,
/// status, record calls)`.
async fn carrier_number(
    caller: &Caller,
    from: &str,
) -> Result<Option<(Option<bool>, String, Option<bool>)>, DbErr> {
    voip_phone_numbers::Entity::find()
        .select_only()
        .columns([
            voip_phone_numbers::Column::AllowOutbound,
            voip_phone_numbers::Column::Status,
            voip_phone_numbers::Column::EnableRecording,
        ])
        .filter(voip_phone_numbers::Column::PhoneNumber.eq(from))
        .filter(voip_phone_numbers::Column::Provider.eq(PROVIDER))
        .filter(voip_phone_numbers::Column::DeletedAt.is_null())
        .limit(1)
        .into_tuple()
        .one(&orm(&caller.db))
        .await
}

/// Which way an outbound call goes: the media server when `from` is a number
/// the workspace holds at the carrier, else Telnyx as before. Refuses (the
/// response) a carrier number on a server without call media, one that may not
/// call out, a destination that is not a number and one the rate card blocks.
pub(crate) async fn route(
    caller: &Caller,
    state: &CallState,
    direction: &str,
    from: &str,
    to: &str,
) -> Result<Route, Box<Response>> {
    if direction != "outbound" || from.trim().is_empty() {
        return Ok(Route::Telnyx);
    }
    let from = normalize_e164(from);
    let own = match carrier_number(caller, &from).await {
        Ok(own) => own,
        Err(error) => return Err(Box::new(internal(&error, "Internal server error"))),
    };
    let Some((allow_outbound, status, enable_recording)) = own else {
        return Ok(Route::Telnyx);
    };
    let Some(media) = state.media.clone() else {
        return Err(Box::new(not_set_up()));
    };
    if allow_outbound != Some(true) || status != "active" {
        return Err(Box::new(number_cannot_call()));
    }
    // A month that wasn't paid pauses the number until a top-up pays it.
    if let Some(master) = caller.master(state) {
        match registry::is_paused(&master, &from).await {
            Ok(true) => return Err(Box::new(number_paused())),
            Ok(false) => {}
            Err(error) => return Err(Box::new(internal(&error, "Internal server error"))),
        }
    }
    let Some(to) = e164(to) else {
        return Err(Box::new(invalid_number()));
    };
    let rate = match caller.master(state) {
        None => credits::FLAT_RATE,
        Some(master) => match credits::destination_rate(&master, &to).await {
            Ok(Rate::PerMinute(rate)) => rate,
            Ok(Rate::Blocked) => return Err(Box::new(destination_blocked())),
            Err(error) => return Err(Box::new(internal(&error, "Internal server error"))),
        },
    };
    Ok(Route::LiveKit(Box::new(Plan {
        media,
        to,
        from,
        rate,
        records: enable_recording == Some(true) && call_recordings::can_record(state),
    })))
}

/// A call that could not start or be dialled: `failed`, ended now.
async fn mark_failed(db: &PgPool, id: &str) -> Result<(), DbErr> {
    let now = utc_now();
    voip_calls::Entity::update_many()
        .col_expr(voip_calls::Column::Status, Expr::value("failed"))
        .col_expr(voip_calls::Column::EndedAt, Expr::value(now))
        .col_expr(voip_calls::Column::UpdatedAt, Expr::value(now))
        .filter(voip_calls::Column::Id.eq(id))
        .filter(voip_calls::Column::EndedAt.is_null())
        .exec(&orm(db))
        .await
        .map(|_| ())
}

/// Close a call's room, the failure only logged.
async fn drop_room(media: &CallMedia, room: &str) {
    if let Err(error) = media.rooms.delete_room(room).await {
        tracing::warn!(%error, room, "[call-api/calls] closing a call room failed");
    }
}

/// The call's record exists: create its room and the browser's token
/// (`POST /api/calls`' answer, `media`, and whether the call will be
/// recorded, `isRecorded`).
pub(crate) async fn open_room(
    caller: &Caller,
    state: &CallState,
    id: &str,
    plan: &Plan,
    recorded: bool,
) -> Response {
    let Some(room) = room_name(&caller.workspace_id, id) else {
        let _ = mark_failed(&caller.db, id).await;
        return internal(&"ids not fit for a room name", "Failed to create call");
    };
    let new_room = NewCallRoom {
        name: room.clone(),
        metadata: Some(
            json!({ "workspaceId": caller.workspace_id, "callId": id, "userId": caller.user_id })
                .to_string(),
        ),
        empty_timeout_secs: EMPTY_TIMEOUT_SECS,
        departure_timeout_secs: DEPARTURE_TIMEOUT_SECS,
        max_participants: 2,
    };
    if let Err(error) = plan.media.rooms.create_call_room(&new_room).await {
        tracing::error!(%error, call = id, "[call-api/calls] creating the call room failed");
        return failed_before_dialling(caller, state, id, None).await;
    }
    let participant = CallParticipant {
        identity: member_identity(
            &caller.user_id,
            &weldsuite_kit::random_string(6, "0123456789abcdefghijklmnopqrstuvwxyz"),
        ),
        name: caller
            .display_name
            .clone()
            .unwrap_or_else(|| "WeldSuite member".to_owned()),
        publishes_data: true,
    };
    match plan.media.rooms.join_token(&room, &participant).await {
        Ok(joined) => Created(json!({
            "id": id,
            "isRecorded": recorded,
            "media": {
                "engine": "livekit",
                "url": plan.media.client_url,
                "room": room,
                "token": joined.token,
            },
        }))
        .into_response(),
        Err(error) => {
            tracing::error!(%error, call = id, "[call-api/calls] minting the call token failed");
            failed_before_dialling(caller, state, id, Some((&plan.media, &room))).await
        }
    }
}

/// The room or its token could not be made: the record ends `failed`.
async fn failed_before_dialling(
    caller: &Caller,
    state: &CallState,
    id: &str,
    room: Option<(&CallMedia, &str)>,
) -> Response {
    if let Some((media, room)) = room {
        drop_room(media, room).await;
    }
    if let Err(error) = mark_failed(&caller.db, id).await {
        return internal(&error, "Failed to update call");
    }
    caller.publish(
        state,
        CALL_UPDATED,
        id,
        &json!({ "id": id, "status": "failed" }),
    );
    could_not_place()
}

/// The caller's call `id` (their own, or any with `activities:scope:all` when
/// `own_only` is off).
async fn find_call(
    caller: &Caller,
    id: &str,
    own_only: bool,
) -> Result<Option<voip_calls::Model>, DbErr> {
    let mut found = voip_calls::Entity::find().filter(voip_calls::Column::Id.eq(id));
    let scope = if own_only {
        Some(caller.user_id.as_str())
    } else {
        caller.scope()
    };
    if let Some(user) = scope {
        found = found.filter(voip_calls::Column::UserId.eq(user));
    }
    found.one(&orm(&caller.db)).await
}

/// How long the call may last: what the wallet covers at the destination's
/// rate, at most [`MAX_DURATION_SECS`] (ADR CALL-014). The media server ends
/// the line then, so a call never runs on minutes nobody can pay. `Err` when
/// the wallet no longer covers a minute.
#[allow(clippy::result_large_err, reason = "the Err is the response to send")]
async fn longest(state: &CallState, caller: &Caller, to: &str) -> Result<u32, Response> {
    let Some((master, workspace)) = crate::calls::metering(caller, state).await else {
        return Ok(MAX_DURATION_SECS);
    };
    let failed = |error: DbErr| internal(&error, "Failed to dial call");
    let Rate::PerMinute(rate) = credits::destination_rate(&master, to)
        .await
        .map_err(failed)?
    else {
        // Switched off since the call was made.
        return Err(cannot_dial());
    };
    let required = credits::cost_of(rate, 60);
    let (_, balance) = credits::check(&master, &workspace, required)
        .await
        .map_err(failed)?;
    let cache = caller.cache(state);
    let ctx = MeterContext::new(&master, cache.as_ref());
    let included = credits::included_minutes(ctx, &workspace, rate).await;
    let secs = credits::covered_secs_with(included, balance, rate, MAX_DURATION_SECS);
    if secs == 0 {
        #[allow(clippy::cast_precision_loss)]
        return Err(ApiError::insufficient_credits(Some(CreditShortfall {
            current_balance: Some(balance as f64),
            required: Some(required as f64),
            shortfall: Some((required - balance) as f64),
        }))
        .into_response());
    }
    Ok(secs)
}

/// The line is ringing: the ids always; the status only while nothing newer
/// has been heard (the line may answer before this write).
async fn mark_ringing(
    tenant: &PgPool,
    id: &str,
    room: &str,
    sip_call_id: String,
    participant_id: String,
) -> Result<(), DbErr> {
    let db = orm(tenant);
    voip_calls::Entity::update_many()
        .col_expr(voip_calls::Column::ProviderCallId, Expr::value(sip_call_id))
        .col_expr(
            voip_calls::Column::ProviderLegId,
            Expr::value(participant_id),
        )
        .col_expr(voip_calls::Column::ProviderSessionId, Expr::value(room))
        .col_expr(voip_calls::Column::UpdatedAt, Expr::value(utc_now()))
        .filter(voip_calls::Column::Id.eq(id))
        .exec(&db)
        .await?;
    voip_calls::Entity::update_many()
        .col_expr(voip_calls::Column::Status, Expr::value("ringing"))
        .filter(voip_calls::Column::Id.eq(id))
        .filter(voip_calls::Column::Status.eq("dialing"))
        .exec(&db)
        .await?;
    Ok(())
}

/// `POST /api/calls/:id/dial`: the server dials the call's number into its
/// room. Only the call's own user, only from `initiated` (a second request,
/// or a double click, is a 409). `maxDurationSecs` in the answer is when the
/// line ends by itself.
pub(crate) async fn dial(
    State(state): State<CallState>,
    caller: Caller,
    Path(id): Path<String>,
) -> Response {
    let Some(media) = state.media.clone() else {
        return not_set_up();
    };
    let call = match find_call(&caller, &id, true).await {
        Ok(Some(call)) => call,
        Ok(None) => return ApiError::not_found("Call", Some(&id)).into_response(),
        Err(error) => return internal(&error, "Failed to dial call"),
    };
    if call.provider != PROVIDER || call.direction != "outbound" {
        return cannot_dial();
    }
    let Some(room) = room_name(&caller.workspace_id, &id) else {
        return internal(&"ids not fit for a room name", "Failed to dial call");
    };
    let max_duration_secs = match longest(&state, &caller, &call.to_number).await {
        Ok(secs) => secs,
        Err(response) => return response,
    };
    let db = orm(&caller.db);
    // One request wins the move to `dialing`; the others find it taken.
    let claimed = voip_calls::Entity::update_many()
        .col_expr(voip_calls::Column::Status, Expr::value("dialing"))
        .col_expr(voip_calls::Column::UpdatedAt, Expr::value(utc_now()))
        .filter(voip_calls::Column::Id.eq(&id))
        .filter(voip_calls::Column::Status.eq("initiated"))
        .exec(&db)
        .await;
    match claimed {
        Ok(result) if result.rows_affected == 0 => return cannot_dial(),
        Ok(_) => {}
        Err(error) => return internal(&error, "Failed to dial call"),
    }
    let request = SipDial {
        trunk_id: media.trunk_id.clone(),
        to: call.to_number.clone(),
        from: call.from_number.clone(),
        room: room.clone(),
        identity: sip_identity(&id),
        name: call.to_number.clone(),
        attributes: [("weldsuite.callId".to_owned(), id.clone())].into(),
        ringing_timeout_secs: RINGING_TIMEOUT_SECS,
        max_duration_secs,
        dialtone: true,
    };
    match media.rooms.dial(&request).await {
        Ok(placed) => {
            if let Err(error) = mark_ringing(
                &caller.db,
                &id,
                &room,
                placed.sip_call_id,
                placed.participant_id,
            )
            .await
            {
                return internal(&error, "Failed to update call");
            }
            // Recorded from here, the ringing included: no event says when
            // the callee answers until the call ends.
            let recorded = call.is_recorded == Some(true)
                && call_recordings::can_record(&state)
                && call_recordings::start(&media, &caller.db, &caller.workspace_id, &id, &room)
                    .await;
            caller.publish(
                &state,
                CALL_UPDATED,
                &id,
                &json!({ "id": id, "status": "ringing", "isRecorded": recorded }),
            );
            Data(json!({
                "id": id,
                "status": "ringing",
                "isRecorded": recorded,
                "maxDurationSecs": max_duration_secs,
            }))
            .into_response()
        }
        Err(error) => {
            tracing::error!(%error, call = id, "[call-api/calls] dialling through the media server failed");
            drop_room(&media, &room).await;
            if let Err(error) = mark_failed(&caller.db, &id).await {
                return internal(&error, "Failed to update call");
            }
            caller.publish(
                &state,
                CALL_UPDATED,
                &id,
                &json!({ "id": id, "status": "failed" }),
            );
            could_not_place()
        }
    }
}

/// The room a call's hang-up closes: the one stored on the call (inbound
/// calls live in `in-…` rooms the start named), else the name the browser's
/// own calls derive from the workspace and the call.
fn hangup_room(stored: Option<&str>, workspace_id: &str, call_id: &str) -> Option<String> {
    match stored.filter(|room| !room.is_empty()) {
        Some(room) => Some(room.to_owned()),
        None => room_name(workspace_id, call_id),
    }
}

/// `POST /api/calls/:id/hangup`: close the call's room, which hangs up the
/// line; the media server's webhook does the bookkeeping. Closing a room that
/// is already gone is fine, so a second hang-up answers like the first.
pub(crate) async fn hangup(
    State(state): State<CallState>,
    caller: Caller,
    Path(id): Path<String>,
) -> Response {
    let Some(media) = state.media.clone() else {
        return not_set_up();
    };
    let call = match find_call(&caller, &id, false).await {
        Ok(Some(call)) => call,
        Ok(None) => return ApiError::not_found("Call", Some(&id)).into_response(),
        Err(error) => return internal(&error, "Failed to end call"),
    };
    if call.provider != PROVIDER {
        return cannot_end_here();
    }
    let Some(room) = hangup_room(call.room_name.as_deref(), &caller.workspace_id, &id) else {
        return internal(&"ids not fit for a room name", "Failed to end call");
    };
    match media.rooms.delete_room(&room).await {
        Ok(()) => Data(json!({ "id": id })).into_response(),
        Err(error) => {
            tracing::error!(%error, call = id, "[call-api/calls] closing the call room failed");
            could_not_end()
        }
    }
}

#[cfg(test)]
mod tests {
    use super::{e164, hangup_room};

    #[test]
    fn hangup_closes_the_stored_room_else_the_derived_one() {
        assert_eq!(
            hangup_room(Some("in-abc"), "ws_1", "vcall_1").as_deref(),
            Some("in-abc")
        );
        let derived = hangup_room(None, "ws_1", "vcall_1");
        assert_eq!(derived.as_deref(), Some("call-ws_1-vcall_1"));
        assert_eq!(hangup_room(Some(""), "ws_1", "vcall_1"), derived);
    }

    #[test]
    fn accepts_international_numbers_only() {
        assert_eq!(e164("+31 6 1234 5678").as_deref(), Some("+31612345678"));
        assert_eq!(e164("0031612345678").as_deref(), Some("+31612345678"));
        assert_eq!(e164("+1 (415) 555-0100").as_deref(), Some("+14155550100"));
        // National numbers, short ones and text are not E.164.
        assert_eq!(e164("0612345678"), None);
        assert_eq!(e164("612345"), None);
        assert_eq!(e164("31612345678"), None);
        assert_eq!(e164("+1234567890123456"), None);
        assert_eq!(e164("unknown"), None);
        assert_eq!(e164(""), None);
        assert_eq!(e164("+0612345678"), None);
    }
}
