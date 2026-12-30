//! A member answers, or declines, an inbound call on a carrier number
//! (ADR CALL-011, TASK-400): `POST /api/desk/phone/calls/:id/answer` and
//! `…/decline`.
//!
//! The member's browser rings through realtime (`phone.incoming`, engine
//! `livekit`); the call itself waits in its room with the call worker
//! playing the ringback. Answering is the claim, one conditional update on
//! the call, so of two members answering at once one gets a room token and
//! the other `409 ALREADY_ANSWERED`. The token is for that one room, its
//! identity the member's. What follows the claim (the others stop ringing,
//! the recording, the worker, the join deadline) is
//! [`Live::after_claim`](crate::inbound_flow::Live::after_claim).

use axum::extract::{Path, State};
use axum::response::{IntoResponse, Response};
use http::StatusCode;
use sea_orm::prelude::TimeDateTime;
use sea_orm::sea_query::Expr;
use sea_orm::{ColumnTrait, EntityTrait, QueryFilter, QuerySelect};
use serde_json::json;
use weldsuite_catalogs::entity_events::CALL_UPDATED;
use weldsuite_db::orm;
use weldsuite_kit::{ApiError, Data, NoContent};
use weldsuite_ports::call_rooms::CallParticipant;
use weldsuite_schema::tenant::desk_phone_call_legs as legs;
use weldsuite_schema::tenant::voip_calls;

use crate::call_rooms::member_identity;
use crate::desk_phone_legs::claim_call;
use crate::desk_phone_realtime::{publish_queue_change, send_inbox_event};
use crate::desk_phone_ring::{end_leg, ring_waiting_calls};
use crate::inbound_flow::Live;
use crate::{CallState, Caller, PublicCtx, internal};

fn already_answered() -> Response {
    ApiError::new(
        StatusCode::CONFLICT,
        "ALREADY_ANSWERED",
        "The call was already answered",
    )
    .into_response()
}

fn not_ringing_for_you() -> Response {
    ApiError::new(
        StatusCode::FORBIDDEN,
        "NOT_RINGING_FOR_YOU",
        "This call is not ringing for you",
    )
    .into_response()
}

/// Whether a member has answered the call, as the database has it now.
async fn answered(caller: &Caller, call_id: &str) -> Result<bool, String> {
    let at: Option<Option<TimeDateTime>> = voip_calls::Entity::find_by_id(call_id)
        .select_only()
        .column(voip_calls::Column::AgentAnsweredAt)
        .into_tuple()
        .one(&orm(&caller.db))
        .await
        .map_err(|error| error.to_string())?;
    Ok(matches!(at, Some(Some(_))))
}

/// The member's legs of the call, with their status: `(id, status)`.
async fn legs_of(caller: &Caller, call_id: &str) -> Result<Vec<(String, String)>, String> {
    legs::Entity::find()
        .select_only()
        .columns([legs::Column::Id, legs::Column::Status])
        .filter(legs::Column::CallId.eq(call_id))
        .filter(legs::Column::UserId.eq(&caller.user_id))
        .into_tuple()
        .all(&orm(&caller.db))
        .await
        .map_err(|error| error.to_string())
}

/// `POST /api/desk/phone/calls/:id/answer`: claim the call and join its room.
pub(crate) async fn answer(
    State(state): State<CallState>,
    caller: Caller,
    Path(call_id): Path<String>,
) -> Response {
    let result = async {
        let Some(media) = state.media.as_ref() else {
            return Ok(ApiError::unavailable("Phone calls are not available").into_response());
        };
        let ctx = PublicCtx::background();
        let Some(live) = Live::with_db(
            &state,
            &ctx,
            media,
            caller.workspace_id.clone(),
            caller.org(),
            caller.db.clone(),
            &call_id,
        )
        .await?
        else {
            return Ok(ApiError::not_found("Call", Some(&call_id)).into_response());
        };
        if live.call.ended_at.is_some() {
            return Ok(ApiError::not_found("Call", Some(&call_id)).into_response());
        }
        // Only a member whose own leg rings may answer.
        let mine = legs_of(&caller, &call_id).await?;
        let Some((leg_id, _)) = mine.iter().find(|(_, status)| status == "ringing") else {
            // A leg that ended because a colleague got there first. The call
            // read above may predate that colleague's claim (two members
            // answering at once), so ask the database again.
            return Ok(if !mine.is_empty() && answered(&caller, &call_id).await? {
                already_answered()
            } else {
                not_ringing_for_you()
            });
        };
        let Some(claimed) = claim_call(&caller.db, &call_id, &caller.user_id, true).await? else {
            return Ok(already_answered());
        };
        legs::Entity::update_many()
            .col_expr(legs::Column::Status, Expr::value("answered"))
            .filter(legs::Column::Id.eq(leg_id))
            .filter(legs::Column::Status.eq("ringing"))
            .exec(&orm(&caller.db))
            .await
            .map_err(|error| error.to_string())?;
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
        let joined = match media.rooms.join_token(&live.room, &participant).await {
            Ok(joined) => joined,
            Err(error) => {
                // The member holds the claim but cannot get in: the call goes
                // back to the queue as if the deadline had passed.
                tracing::error!(%error, call = call_id, "[call-api/inbound] minting the member's token failed");
                let mut live = live;
                live.call = claimed;
                if let Err(error) = live.return_to_queue().await {
                    tracing::error!(%error, call = call_id, "[call-api/inbound] returning the call to the queue failed");
                }
                return Ok(ApiError::bad_gateway()
                    .with_message("Could not join the call")
                    .into_response());
            }
        };
        live.after_claim(&claimed, &caller.user_id, leg_id).await;
        caller.publish(
            &state,
            CALL_UPDATED,
            &call_id,
            &json!({
                "id": call_id,
                "status": "active",
                "outcome": "answered",
                "answeredByUserId": caller.user_id,
            }),
        );
        Ok::<_, String>(
            Data(json!({
                "id": call_id,
                "media": {
                    "engine": "livekit",
                    "url": media.client_url,
                    "room": live.room,
                    "token": joined.token,
                },
            }))
            .into_response(),
        )
    }
    .await;
    result.unwrap_or_else(|error| internal(&error, "Internal server error"))
}

/// `POST /api/desk/phone/calls/:id/decline`: stop ringing for this member
/// only; the round goes on for the others.
pub(crate) async fn decline(
    State(state): State<CallState>,
    caller: Caller,
    Path(call_id): Path<String>,
) -> Response {
    let result = async {
        let Some(media) = state.media.as_ref() else {
            return Ok(ApiError::unavailable("Phone calls are not available").into_response());
        };
        let ctx = PublicCtx::background();
        let Some(live) = Live::with_db(
            &state,
            &ctx,
            media,
            caller.workspace_id.clone(),
            caller.org(),
            caller.db.clone(),
            &call_id,
        )
        .await?
        else {
            return Ok(ApiError::not_found("Call", Some(&call_id)).into_response());
        };
        let mine = legs_of(&caller, &call_id).await?;
        let mut ended = false;
        for (leg_id, status) in &mine {
            if status == "ringing" && end_leg(&caller.db, leg_id).await? {
                ended = true;
            }
        }
        if ended {
            let telnyx = caller.telnyx(&state);
            let org = caller.org();
            let phone = caller.phone(&state, &telnyx, &org);
            send_inbox_event(
                &phone,
                &caller.user_id,
                "phone.ended",
                json!({ "callId": live.call.id, "reason": "declined" }),
            )
            .await;
            publish_queue_change(&phone).await;
            // The member is free: offer them the next waiting caller.
            ring_waiting_calls(&phone, Some(&live.call.id)).await;
        }
        Ok::<_, String>(NoContent.into_response())
    }
    .await;
    result.unwrap_or_else(|error| internal(&error, "Internal server error"))
}
