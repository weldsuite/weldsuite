//! `GET` and `PATCH /settings`: what the assistant may do.

use std::sync::Arc;

use axum::Router;
use axum::body::Bytes;
use axum::extract::State;
use axum::response::{IntoResponse, Response};
use axum::routing::{get, patch};
use http::HeaderMap;
use serde_json::{Map, Value};
use weldsuite_catalogs::entity_events::COMMERCE_SETTINGS_UPDATED;
use weldsuite_catalogs::permission_keys::{COMMERCE_SETTINGS_READ, COMMERCE_SETTINGS_UPDATE};
use weldsuite_core_domain::app_assistant::{self, SaveError};
use weldsuite_kit::Data;
use weldsuite_permissions::{PermissionGate, PermissionQueries};

use super::{SHAPE, body, settings};
use crate::wire::invalid;
use crate::{Caller, CommerceState, Refusal};

pub(crate) fn routes<Q>(gate: &Arc<PermissionGate<Q>>) -> Router<CommerceState>
where
    Q: PermissionQueries + 'static,
{
    Router::new()
        .route(
            "/settings",
            get(read).route_layer(gate.require([COMMERCE_SETTINGS_READ])),
        )
        .route(
            "/settings",
            patch(update).route_layer(gate.require([COMMERCE_SETTINGS_UPDATE])),
        )
}

async fn read(caller: Caller) -> Response {
    const FAILED: &str = "Failed to fetch commerce settings";
    match settings(&caller.db).await {
        Ok(settings) => Data(settings.to_json()).into_response(),
        Err(error) => Refusal::from(error).respond(FAILED),
    }
}

async fn update(
    State(state): State<CommerceState>,
    caller: Caller,
    headers: HeaderMap,
    bytes: Bytes,
) -> Response {
    const FAILED: &str = "Failed to update commerce settings";
    let patch: Map<String, Value> = match body(&headers, &bytes) {
        Ok(patch) => patch,
        Err(refusal) => return refusal.respond(FAILED),
    };
    match app_assistant::save(&caller.db, &SHAPE, patch).await {
        Ok((id, settings)) => {
            let data = settings.to_json();
            caller.publish(&state, COMMERCE_SETTINGS_UPDATED, &id, &data);
            Data(data).into_response()
        }
        Err(SaveError::Invalid(why)) => invalid("body", &why).respond(FAILED),
        Err(SaveError::Database(error)) => Refusal::from(error).respond(FAILED),
    }
}
