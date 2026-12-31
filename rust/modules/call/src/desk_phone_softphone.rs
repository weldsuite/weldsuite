//! The member's own "take calls" switch (`desk_phone_agents`), at
//! `/api/desk/phone/softphone`. A member who takes calls is rung in the
//! browser through realtime and answers through the server
//! (`inbound_answer`).
//!
//! No entity events: a member's own switch is not a catalogued entity.

use axum::body::Bytes;
use axum::extract::State;
use axum::response::{IntoResponse, Response};
use http::HeaderMap;
use sea_orm::sea_query::{Expr, OnConflict};
use sea_orm::{ActiveValue::Set, ColumnTrait, DbErr, EntityTrait, QueryFilter, QuerySelect};
use serde_json::{Value, json};
use weldsuite_db::{PgPool, orm, utc_now};
use weldsuite_kit::Data;
use weldsuite_kit::validation::Presence;
use weldsuite_schema::tenant::desk_phone_agents as agents;

use crate::desk_phone_ring::ring_waiting_calls;
use crate::{CallState, Caller, internal, validate};

/// Whether the member's switch is on; off for a member without a row.
async fn takes_calls(db: &PgPool, user_id: &str) -> Result<bool, DbErr> {
    let available: Option<bool> = agents::Entity::find()
        .select_only()
        .column(agents::Column::Available)
        .filter(agents::Column::UserId.eq(user_id))
        .limit(1)
        .into_tuple()
        .one(&orm(db))
        .await?;
    Ok(available.unwrap_or(false))
}

/// `SoftphoneState`: whether this server takes inbound calls, and the
/// member's switch.
fn softphone(state: &CallState, available: bool) -> Value {
    json!({
        "configured": crate::inbound_media(state),
        "available": available,
        "engine": "livekit",
    })
}

/// `GET /api/desk/phone/softphone`.
pub(crate) async fn state(State(server): State<CallState>, caller: Caller) -> Response {
    match takes_calls(&caller.db, &caller.user_id).await {
        Ok(available) => Data(softphone(&server, available)).into_response(),
        Err(error) => internal(&error, "Internal server error"),
    }
}

/// `PUT /api/desk/phone/softphone { available }`: the member's "take calls"
/// switch; creates their row on first use. Switched on, they are offered a
/// waiting caller.
pub(crate) async fn set_available(
    State(state): State<CallState>,
    caller: Caller,
    headers: HeaderMap,
    body: Bytes,
) -> Response {
    // `updateDeskSoftphoneSchema`.
    let available = match validate(&headers, &body, |issues, fields| {
        issues
            .boolean(fields, "available", Presence::Required)
            .into_option()
            .unwrap_or_default()
    }) {
        Ok(available) => available,
        Err(response) => return *response,
    };
    let result = async {
        let was_available = takes_calls(&caller.db, &caller.user_id).await?;
        agents::Entity::insert(agents::ActiveModel {
            user_id: Set(caller.user_id.clone()),
            available: Set(available),
            ..Default::default()
        })
        .on_conflict(
            OnConflict::column(agents::Column::UserId)
                .value(agents::Column::Available, Expr::value(available))
                .value(agents::Column::UpdatedAt, Expr::value(utc_now()))
                .to_owned(),
        )
        .exec_without_returning(&orm(&caller.db))
        .await?;
        Ok::<_, DbErr>(was_available)
    }
    .await;
    let was_available = match result {
        Ok(result) => result,
        Err(error) => return internal(&error, "Internal server error"),
    };
    // Switched on (it was off, or the member is new): offer them a waiting
    // caller.
    if available && !was_available {
        let org = caller.org();
        ring_waiting_calls(&caller.phone(&state, &org), None).await;
    }
    Data(softphone(&state, available)).into_response()
}
