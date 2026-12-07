//! /keys: publishable keys (`bpk_…`) for the public signup endpoint. A key is
//! not a secret: it sits in the page source of the form that uses it, so the
//! full value is returned on create and in lists. What it can do is bounded
//! by its topics and its allowed origins. Rows live in the master database,
//! which is where `POST /public/bound/subscribe` finds them.

use std::sync::Arc;

use axum::Router;
use axum::body::Bytes;
use axum::extract::{Path, State};
use axum::response::{IntoResponse, Response};
use axum::routing::{delete, get, post};
use http::HeaderMap;
use sea_orm::{
    ActiveModelTrait, ActiveValue::Set, ColumnTrait, EntityTrait, QueryFilter, QueryOrder,
};
use serde_json::{Value, json};
use time::OffsetDateTime;
use weldsuite_catalogs::entity_events::{
    BOUND_PUBLISHABLE_KEY_CREATED, BOUND_PUBLISHABLE_KEY_DELETED,
};
use weldsuite_catalogs::permission_keys::{
    BOUND_SETTINGS_CREATE, BOUND_SETTINGS_DELETE, BOUND_SETTINGS_READ,
};
use weldsuite_db::orm;
use weldsuite_kit::validation::{Presence, Text};
use weldsuite_kit::{ApiError, Created, Data, NoContent, generate_id};
use weldsuite_permissions::{PermissionGate, PermissionQueries};
use weldsuite_schema::master::bound_publishable_keys as key_rows;
use weldsuite_schema::tenant::bound_topics;

use crate::{BoundState, Caller, Refusal, answer, validate};

const MAX_ORIGINS: usize = 20;

pub(crate) fn routes<Q>(gate: &Arc<PermissionGate<Q>>) -> Router<BoundState>
where
    Q: PermissionQueries + 'static,
{
    Router::new()
        .route(
            "/keys",
            get(list).route_layer(gate.require([BOUND_SETTINGS_READ])),
        )
        .route(
            "/keys",
            post(create).route_layer(gate.require([BOUND_SETTINGS_CREATE])),
        )
        .route(
            "/keys/{id}",
            delete(revoke).route_layer(gate.require([BOUND_SETTINGS_DELETE])),
        )
}

/// `https://example.com[:port]`: scheme and host (and port) only, lower-cased.
/// `None` for anything else (a path, a query, credentials, spaces).
pub(crate) fn normalize_origin(origin: &str) -> Option<String> {
    let origin = origin.trim().to_ascii_lowercase();
    let host = origin
        .strip_prefix("https://")
        .or_else(|| origin.strip_prefix("http://"))?;
    let valid = !host.is_empty()
        && host.len() <= 255
        && !host.starts_with(['.', ':', '-'])
        && !host.ends_with(['.', ':'])
        && host
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'.' | b'-' | b':' | b'[' | b']'));
    valid.then_some(origin)
}

/// The key as the client sees it.
fn key_json(row: &key_rows::Model) -> Value {
    json!({
        "id": row.id,
        "key": row.key,
        "topicIds": row.topic_ids,
        "allowedOrigins": row.allowed_origins,
        "label": row.label,
        "createdAt": serde_json::to_value(row).ok().and_then(|v| v.get("createdAt").cloned()),
    })
}

async fn list(State(state): State<BoundState>, caller: Caller) -> Response {
    answer(list_keys(&state, &caller).await)
}

async fn list_keys(state: &BoundState, caller: &Caller) -> Result<Response, Refusal> {
    let master = master_of(state, caller)?;
    let rows = key_rows::Entity::find()
        .filter(key_rows::Column::WorkspaceId.eq(&caller.workspace_id))
        .filter(key_rows::Column::RevokedAt.is_null())
        .order_by_desc(key_rows::Column::CreatedAt)
        .all(&orm(&master))
        .await?;
    Ok(Data(rows.iter().map(key_json).collect::<Vec<_>>()).into_response())
}

#[allow(clippy::result_large_err, reason = "the Err is the ready response")]
fn master_of(state: &BoundState, caller: &Caller) -> Result<weldsuite_db::PgPool, Refusal> {
    caller.master(state).ok_or_else(|| {
        ApiError::unavailable("Publishable keys are not available on this server").into()
    })
}

async fn create(
    State(state): State<BoundState>,
    caller: Caller,
    headers: HeaderMap,
    body: Bytes,
) -> Response {
    answer(create_key(&state, &caller, &headers, &body).await)
}

async fn create_key(
    state: &BoundState,
    caller: &Caller,
    headers: &HeaderMap,
    body: &Bytes,
) -> Result<Response, Refusal> {
    caller.writable()?;
    let (topic_ids, origins, label) = validate(headers, body, |issues, fields| {
        let topic_ids = issues
            .list(
                fields,
                "topicIds",
                Presence::Required,
                Some(1),
                Some(100),
                |issues, item| issues.item_text(item, Text::trimmed(Some(1), Some(30))),
            )
            .into_option()
            .unwrap_or_default();
        let mut origins = issues
            .list(
                fields,
                "allowedOrigins",
                Presence::Nullish,
                None,
                Some(MAX_ORIGINS),
                |issues, item| issues.item_text(item, Text::trimmed(Some(1), Some(255))),
            )
            .into_option()
            .unwrap_or_default();
        if origins
            .iter()
            .any(|origin| normalize_origin(origin).is_none())
        {
            issues.custom("allowedOrigins", "Use origins like https://example.com");
        }
        origins = origins
            .iter()
            .filter_map(|origin| normalize_origin(origin))
            .collect();
        let label = issues
            .text_with(
                fields,
                "label",
                Presence::Nullish,
                Text::trimmed(None, Some(255)),
            )
            .into_option()
            .filter(|label| !label.is_empty());
        (topic_ids, origins, label)
    })?;
    let mut unique_topics: Vec<String> = Vec::new();
    for id in topic_ids {
        if !unique_topics.contains(&id) {
            unique_topics.push(id);
        }
    }
    let live = bound_topics::Entity::find()
        .filter(bound_topics::Column::Id.is_in(unique_topics.clone()))
        .filter(bound_topics::Column::ArchivedAt.is_null())
        .all(&orm(&caller.db))
        .await?;
    if live.len() != unique_topics.len() {
        return Err(ApiError::bad_request("Choose existing topics that are not archived").into());
    }
    let master = master_of(state, caller)?;
    let mut origins_unique: Vec<String> = Vec::new();
    for origin in origins {
        if !origins_unique.contains(&origin) {
            origins_unique.push(origin);
        }
    }
    let row = key_rows::ActiveModel {
        id: Set(generate_id("bpkr")),
        key: Set(format!(
            "bpk_{}",
            weldsuite_kit::portal::tokens::random_token(16)
        )),
        workspace_id: Set(caller.workspace_id.clone()),
        topic_ids: Set(json!(unique_topics)),
        allowed_origins: Set((!origins_unique.is_empty()).then(|| json!(origins_unique))),
        label: Set(label),
        created_by: Set(Some(caller.user_id.clone())),
        created_at: Set(OffsetDateTime::now_utc()),
        revoked_at: Set(None),
    }
    .insert(&orm(&master))
    .await?;
    let data = key_json(&row);
    caller.publish(state, BOUND_PUBLISHABLE_KEY_CREATED, &row.id, &data);
    Ok(Created(data).into_response())
}

async fn revoke(
    State(state): State<BoundState>,
    caller: Caller,
    Path(id): Path<String>,
) -> Response {
    answer(revoke_key(&state, &caller, &id).await)
}

async fn revoke_key(state: &BoundState, caller: &Caller, id: &str) -> Result<Response, Refusal> {
    caller.writable()?;
    let master = master_of(state, caller)?;
    let conn = orm(&master);
    let row = key_rows::Entity::find_by_id(id)
        .filter(key_rows::Column::WorkspaceId.eq(&caller.workspace_id))
        .filter(key_rows::Column::RevokedAt.is_null())
        .one(&conn)
        .await?
        .ok_or_else(|| Refusal::not_found("Publishable key", id))?;
    let mut active: key_rows::ActiveModel = row.into();
    active.revoked_at = Set(Some(OffsetDateTime::now_utc()));
    let revoked = active.update(&conn).await?;
    caller.publish(
        state,
        BOUND_PUBLISHABLE_KEY_DELETED,
        &revoked.id,
        &key_json(&revoked),
    );
    Ok(NoContent.into_response())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn origins_are_scheme_and_host_only() {
        assert_eq!(
            normalize_origin(" https://Example.com ").as_deref(),
            Some("https://example.com")
        );
        assert_eq!(
            normalize_origin("http://localhost:3000").as_deref(),
            Some("http://localhost:3000")
        );
        assert_eq!(normalize_origin("https://example.com/"), None);
        assert_eq!(normalize_origin("https://example.com/path"), None);
        assert_eq!(normalize_origin("https://u@example.com"), None);
        assert_eq!(normalize_origin("example.com"), None);
        assert_eq!(normalize_origin("ftp://example.com"), None);
        assert_eq!(normalize_origin("https://"), None);
        assert_eq!(normalize_origin("https://exa mple.com"), None);
    }
}
