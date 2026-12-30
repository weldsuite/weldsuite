//! `GET`/`PATCH /api/stash-assistant/settings`: what the assistant may do by
//! itself, who is asked, and the workspace's currency.

use std::sync::Arc;

use axum::Router;
use axum::body::Bytes;
use axum::extract::State;
use axum::response::Response;
use axum::routing::{get, patch};
use sea_orm::ConnectionTrait;
use serde_json::{Map, Value, json};
use weldsuite_catalogs::entity_events::{EventName, WORKSPACE_SETTINGS_UPDATED};
use weldsuite_catalogs::permission_keys::{INVENTORY_MANAGE, INVENTORY_READ};
use weldsuite_core_domain::app_assistant::{self, SaveError, Settings};
use weldsuite_db::orm;
use weldsuite_permissions::{PermissionGate, PermissionQueries};

use super::{Ctx, SHAPE, answer, body, data};
use crate::{Refusal, StashState};

pub(crate) fn routes<Q>(gate: &Arc<PermissionGate<Q>>) -> Router<StashState>
where
    Q: PermissionQueries + 'static,
{
    Router::new()
        .route(
            "/settings",
            get(show).route_layer(gate.require([INVENTORY_READ])),
        )
        .route(
            "/settings",
            patch(update).route_layer(gate.require([INVENTORY_MANAGE])),
        )
}

fn json_of(settings: &Settings, currency: &str) -> Value {
    let mut value = settings.to_json();
    value["currency"] = json!(currency);
    value
}

async fn show(ctx: Ctx) -> Response {
    let result = async {
        let db = orm(ctx.db());
        let settings = app_assistant::load(&db, &SHAPE).await?;
        Ok(json_of(&settings, &data::currency(&db).await?))
    }
    .await;
    answer(result, "Failed to fetch the assistant's settings")
}

/// The event of a change to the settings row `id`.
fn updated(id: String) -> (EventName, String, Value) {
    let data = json!({ "id": id, "section": "assistant.weldstash" });
    (WORKSPACE_SETTINGS_UPDATED, id, data)
}

fn refused(error: SaveError) -> Refusal {
    match error {
        SaveError::Invalid(message) => Refusal::bad_request(message),
        SaveError::Database(error) => Refusal::Database(error),
    }
}

/// Stores `patch` in the caller's transaction; the event to publish once it
/// is committed.
pub(super) async fn store_on<C: ConnectionTrait>(
    db: &C,
    patch: &Map<String, Value>,
) -> Result<(EventName, String, Value), Refusal> {
    let (id, _) = app_assistant::save_on(db, &SHAPE, patch)
        .await
        .map_err(refused)?;
    Ok(updated(id))
}

/// Stores `patch` and publishes the change.
pub(super) async fn store(
    ctx: &Ctx,
    state: &StashState,
    patch: Map<String, Value>,
) -> Result<Settings, Refusal> {
    let (id, settings) = app_assistant::save(ctx.db(), &SHAPE, patch)
        .await
        .map_err(refused)?;
    let (event, id, data) = updated(id);
    ctx.caller.publish(state, event, &id, &data);
    Ok(settings)
}

async fn update(State(state): State<StashState>, ctx: Ctx, bytes: Bytes) -> Response {
    let result = async {
        let patch: Map<String, Value> = body(&bytes)?;
        let settings = store(&ctx, &state, patch).await?;
        let currency = data::currency(&orm(ctx.db())).await?;
        Ok(json_of(&settings, &currency))
    }
    .await;
    answer(result, "Failed to save the assistant's settings")
}
