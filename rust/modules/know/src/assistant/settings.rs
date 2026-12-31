//! `GET`/`PATCH /assistant/settings`: what the assistant may do by itself,
//! who gets which question, and where each teamspace's pages may be used.

use std::collections::{BTreeMap, HashMap};
use std::sync::Arc;

use axum::Router;
use axum::body::Bytes;
use axum::extract::State;
use axum::response::Response;
use axum::routing::{get, patch};
use sea_orm::{ColumnTrait, EntityTrait, QueryFilter, QuerySelect};
use serde_json::{Map, Value, json};
use weldsuite_catalogs::entity_events::WORKSPACE_SETTINGS_UPDATED;
use weldsuite_catalogs::permission_keys::{KNOWLEDGE_MANAGE, KNOWLEDGE_READ};
use weldsuite_core_domain::app_assistant::{self, SaveError, Settings};
use weldsuite_db::orm;
use weldsuite_know_domain::space_use::{self, Use};
use weldsuite_permissions::{PermissionGate, PermissionQueries};
use weldsuite_schema::tenant::knowledge_pages as pages;

use super::{Ctx, SHAPE, answer, body};
use crate::access::{list_spaces, text};
use crate::{KnowState, Refusal};

pub(super) fn routes<Q>(gate: &Arc<PermissionGate<Q>>) -> Router<KnowState>
where
    Q: PermissionQueries + 'static,
{
    Router::new()
        .route(
            "/settings",
            get(show).route_layer(gate.require([KNOWLEDGE_READ])),
        )
        .route(
            "/settings",
            patch(update).route_layer(gate.require([KNOWLEDGE_MANAGE])),
        )
}

pub(super) async fn load(ctx: &Ctx) -> Result<Settings, Refusal> {
    Ok(app_assistant::load(&orm(ctx.db()), &SHAPE).await?)
}

/// The teamspaces the caller sees, with what their pages are used for.
async fn teamspaces(ctx: &Ctx) -> Result<Vec<Value>, Refusal> {
    let chosen = space_use::load(ctx.db()).await?;
    let spaces = list_spaces(ctx.db(), ctx.user(), ctx.caller.can_manage_all()).await?;
    let counts: HashMap<String, i64> = pages::Entity::find()
        .select_only()
        .column(pages::Column::SpaceId)
        .column_as(pages::Column::Id.count(), "count")
        .filter(pages::Column::DeletedAt.is_null())
        .group_by(pages::Column::SpaceId)
        .into_tuple::<(String, i64)>()
        .all(&orm(ctx.db()))
        .await?
        .into_iter()
        .collect();
    Ok(spaces
        .iter()
        .filter(|space| text(space, "kind") == "team")
        .map(|space| {
            let used = chosen.of_space(space);
            json!({
                "id": space["id"],
                "name": space["name"],
                "icon": space["icon"],
                "visibility": space["visibility"],
                "memberCount": space["memberCount"],
                "pageCount": counts.get(text(space, "id")).copied().unwrap_or(0),
                "team": used.team,
                "customers": used.customers,
            })
        })
        .collect())
}

async fn json_of(ctx: &Ctx, settings: &Settings) -> Result<Value, Refusal> {
    let mut value = settings.to_json();
    value["spaces"] = Value::Array(teamspaces(ctx).await?);
    Ok(value)
}

async fn show(ctx: Ctx) -> Response {
    let result = async { json_of(&ctx, &load(&ctx).await?).await }.await;
    answer(result, "Failed to fetch the assistant's settings")
}

/// The teamspaces a patch names; each has to be one the caller sees.
async fn space_changes(ctx: &Ctx, value: &Value) -> Result<BTreeMap<String, Use>, Refusal> {
    let changes: BTreeMap<String, Use> = serde_json::from_value(value.clone())
        .map_err(|_| Refusal::bad_request("Invalid request body"))?;
    let known = teamspaces(ctx).await?;
    if let Some(id) = changes
        .keys()
        .find(|id| !known.iter().any(|space| space["id"] == id.as_str()))
    {
        return Err(Refusal::not_found("Space", id));
    }
    Ok(changes)
}

async fn update(State(state): State<KnowState>, ctx: Ctx, bytes: Bytes) -> Response {
    let result = async {
        let mut patch: Map<String, Value> = body(&bytes)?;
        let spaces = match patch.remove("spaces") {
            Some(value) => space_changes(&ctx, &value).await?,
            None => BTreeMap::new(),
        };
        let mut row = None;
        if !patch.is_empty() {
            let (id, _) = app_assistant::save(ctx.db(), &SHAPE, patch)
                .await
                .map_err(|error| match error {
                    SaveError::Invalid(message) => Refusal::bad_request(&message),
                    SaveError::Database(error) => error.into(),
                })?;
            row = Some(id);
        }
        if !spaces.is_empty() {
            row = Some(space_use::save(ctx.db(), spaces).await?);
        }
        if let Some(id) = row {
            ctx.caller.publish(
                &state,
                WORKSPACE_SETTINGS_UPDATED,
                &id,
                &json!({ "id": id, "section": "assistant.weldknow" }),
            );
        }
        json_of(&ctx, &load(&ctx).await?).await
    }
    .await;
    answer(result, "Failed to save the assistant's settings")
}
