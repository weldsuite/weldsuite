//! `/api/social-posts`: the planned posts (CRUD), and publishing one now.

use std::sync::Arc;

use axum::Router;
use axum::body::Bytes;
use axum::extract::{Path, State};
use axum::response::{IntoResponse, Response};
use axum::routing::{patch, post};
use http::HeaderMap;
use sea_orm::{ColumnTrait, Condition, DbErr, EntityTrait, PaginatorTrait, QueryFilter};
use serde_json::{Map, Value, json};
use time::OffsetDateTime;
use time::format_description::well_known::Rfc3339;
use weldsuite_catalogs::entity_events as ev;
use weldsuite_core_domain::social_approval::{self, Approval, approval_required};
use weldsuite_core_domain::social_release;
use weldsuite_db::orm;
use weldsuite_kit::validation::{Issues, Presence};
use weldsuite_kit::{ApiError, Created, Data, generate_id};
use weldsuite_permissions::{PermissionGate, PermissionQueries};
use weldsuite_schema::tenant::{social_accounts, social_posts};

use crate::crud::{
    self, Crud, Filter, Partial, Standard, event, field, or_default, update_or_existing,
    update_or_existing_or,
};
use crate::js::js_date_iso;
use crate::objects::{OPT, POSTS, messages, string, strings};
use crate::{Caller, SocialState, now, publishing, tables};

const POST_TYPES: [&str; 6] = ["post", "story", "reel", "thread", "carousel", "poll"];

fn post_schema(issues: &mut Issues, body: &Map<String, Value>, _partial: Partial) {
    string(issues, body, "title", OPT, Some(255));
    string(issues, body, "content", OPT, None);
    issues.choice(body, "postType", OPT, &POST_TYPES);
    string(issues, body, "status", OPT, Some(30));
    strings(issues, body, "targetAccountIds", OPT);
    strings(issues, body, "accountIds", OPT);
    strings(issues, body, "mediaIds", OPT);
    string(issues, body, "scheduledAt", OPT, None);
    string(issues, body, "publishedAt", OPT, None);
    string(issues, body, "timezone", OPT, Some(50));
    string(issues, body, "campaignId", Presence::Nullish, None);
    strings(issues, body, "labels", OPT);
    strings(issues, body, "tags", OPT);
    string(issues, body, "internalNotes", OPT, None);
}

fn present(data: &Map<String, Value>, key: &str) -> Option<Value> {
    data.get(key).filter(|v| !v.is_null()).cloned()
}

/// The server-owned defaults of a new post: its content, targets (the
/// legacy `accountIds` alias), author, `scheduledAt` as a `Date`, and when
/// it went into the approval queue.
fn post_prepare(
    caller: &Caller,
    _id: &str,
    data: &mut Map<String, Value>,
) -> Result<Vec<&'static str>, ()> {
    let account_ids = data.remove("accountIds");
    let content = present(data, "content").unwrap_or_else(|| json!(""));
    data.insert("content".to_owned(), content);
    let targets = present(data, "targetAccountIds")
        .or_else(|| account_ids.filter(|v| !v.is_null()))
        .unwrap_or_else(|| json!([]));
    data.insert("targetAccountIds".to_owned(), targets);
    let author = present(data, "createdByUserId").unwrap_or_else(|| json!(caller.user_id));
    data.insert("createdByUserId".to_owned(), author);
    let mut trusted = Vec::new();
    if let Some(Value::String(at)) = data.get("scheduledAt")
        && !at.is_empty()
    {
        // `new Date(text)`: an Invalid Date makes the insert throw.
        let iso = js_date_iso(at).ok_or(())?;
        data.insert("scheduledAt".to_owned(), json!(iso));
        trusted.push("scheduledAt");
    }
    let queued = data.get("status") == Some(&json!("pending_approval"));
    let requested = data.get("approvalRequestedAt").is_some_and(|v| match v {
        Value::Null => false,
        Value::Bool(flag) => *flag,
        Value::Number(n) => n.as_f64().is_some_and(|n| n != 0.0),
        Value::String(text) => !text.is_empty(),
        _ => true,
    });
    if queued && !requested {
        data.insert("approvalRequestedAt".to_owned(), json!(now()));
        trusted.push("approvalRequestedAt");
    }
    Ok(trusted)
}

/// What `PATCH /api/social-posts/:id` writes differently from the body: the
/// legacy `accountIds` as the targets, and the times as `Date`s (an empty one
/// clears the time).
fn post_edit(data: &mut Map<String, Value>) -> Result<Vec<&'static str>, ()> {
    let account_ids = data.remove("accountIds").filter(|v| !v.is_null());
    if present(data, "targetAccountIds").is_none() {
        data.remove("targetAccountIds");
        if let Some(ids) = account_ids {
            data.insert("targetAccountIds".to_owned(), ids);
        }
    }
    let mut trusted = Vec::new();
    for key in ["scheduledAt", "publishedAt"] {
        let Some(Value::String(text)) = data.get(key) else {
            continue;
        };
        let value = if text.is_empty() {
            Value::Null
        } else {
            json!(js_date_iso(text).ok_or(())?)
        };
        data.insert(key.to_owned(), value);
        trusted.push(key);
    }
    Ok(trusted)
}

/// The time a write plans the post for: the one it sets, or the stored one
/// when it only sets the status.
fn planned_at(data: &Map<String, Value>, existing: &Value) -> Option<OffsetDateTime> {
    let at = match data.get("scheduledAt") {
        Some(at) => at,
        None if data.contains_key("status") => existing.get("scheduledAt")?,
        None => return None,
    };
    OffsetDateTime::parse(at.as_str()?, &Rfc3339).ok()
}

/// Has the publishing job come by at the post's time.
async fn plan(state: &SocialState, caller: &Caller, data: &Map<String, Value>, existing: &Value) {
    if let Some(at) = planned_at(data, existing) {
        publishing::mark(state.publishing.as_ref(), &caller.workspace_id, at).await;
    }
}

/// `POST /api/social-posts`. Planning the post here releases it for
/// publishing, unless it needs an approval first.
async fn create(
    State(state): State<SocialState>,
    caller: Caller,
    headers: HeaderMap,
    body: Bytes,
) -> Response {
    let crud = &POSTS_CRUD;
    let mut data = match crud::read_body(crud, &headers, &body, false) {
        Ok(data) => data,
        Err(response) => return *response,
    };
    let id = generate_id(crud.id_prefix);
    let Ok(trusted) = post_prepare(&caller, &id, &mut data) else {
        return crate::internal(&"Invalid time value", crud.messages.create);
    };
    let required = match approval_required(&caller.db, caller.clerk_org_id.as_deref()).await {
        Ok(required) => required,
        Err(error) => return crate::internal(&error, crud.messages.create),
    };
    social_release::by_member(&mut data, &Value::Null, &caller.user_id, required);
    if let Err(error) = crud::insert_row(&caller, crud.table, &id, &data, &trusted).await {
        return crud::write_failed(&error, crud.messages.create);
    }
    plan(&state, &caller, &data, &Value::Null).await;
    caller.publish(&state, crud.created, &id, &post_created(&id, &data));
    Created(json!({ "id": id })).into_response()
}

/// Whether one of the accounts was connected at its network.
async fn any_connected(caller: &Caller, targets: &Value) -> Result<bool, DbErr> {
    let ids: Vec<&str> = targets
        .as_array()
        .into_iter()
        .flatten()
        .filter_map(Value::as_str)
        .collect();
    let count = social_accounts::Entity::find()
        .filter(social_accounts::Column::Id.is_in(ids))
        .filter(social_accounts::Column::DeletedAt.is_null())
        .filter(social_accounts::Column::AccessToken.is_not_null())
        .count(&orm(&caller.db))
        .await?;
    Ok(count > 0)
}

/// `POST /api/social-posts/:id/publish`: plans the post for now, so the
/// publishing job sends it within a minute. For a failed post it is the
/// retry: accounts that have the post are skipped.
async fn publish_now(
    State(state): State<SocialState>,
    caller: Caller,
    Path(id): Path<String>,
) -> Response {
    const FAILED: &str = "Failed to publish the post";
    let crud = &POSTS_CRUD;
    let existing = match crud.table.find_live(&caller.db, &id).await {
        Ok(Some(row)) => row,
        Ok(None) => return ApiError::not_found(crud.resource, Some(&id)).into_response(),
        Err(error) => return crate::internal(&error, FAILED),
    };
    if !matches!(
        existing["status"].as_str(),
        Some("draft" | "approved" | "scheduled" | "failed")
    ) {
        return ApiError::conflict("This post can't be published now").into_response();
    }
    match any_connected(&caller, &existing["targetAccountIds"]).await {
        Ok(true) => {}
        Ok(false) => {
            return ApiError::conflict("None of the accounts of this post is connected")
                .into_response();
        }
        Err(error) => return crate::internal(&error, FAILED),
    }
    match approval_required(&caller.db, caller.clerk_org_id.as_deref()).await {
        Ok(true) if existing["approvedAt"].is_null() => {
            return ApiError::conflict("This post needs an approval first").into_response();
        }
        Ok(_) => {}
        Err(error) => return crate::internal(&error, FAILED),
    }
    let metadata = social_release::released(existing.get("metadata"), &caller.user_id);
    let mut data = Map::new();
    data.insert("status".to_owned(), json!("scheduled"));
    data.insert("scheduledAt".to_owned(), json!(now()));
    data.insert("lastPublishError".to_owned(), Value::Null);
    data.insert("metadata".to_owned(), metadata);
    if let Err(error) = crud::patch_row(&caller, crud.table, &id, &data, &["scheduledAt"]).await {
        return crud::write_failed(&error, FAILED);
    }
    plan(&state, &caller, &data, &existing).await;
    caller.publish(
        &state,
        crud.updated,
        &id,
        &post_updated(&id, &data, &existing),
    );
    Data(json!({ "id": id, "status": "scheduled" })).into_response()
}

/// `PATCH /api/social-posts/:id`. With "Require approval" on, changing the
/// text, media or accounts of an approved post takes its approval away, and
/// a planned one goes back to pending approval.
async fn update(
    State(state): State<SocialState>,
    caller: Caller,
    Path(id): Path<String>,
    headers: HeaderMap,
    body: Bytes,
) -> Response {
    let crud = &POSTS_CRUD;
    let mut data = match crud::read_body(crud, &headers, &body, true) {
        Ok(data) => data,
        Err(response) => return *response,
    };
    let existing = match crud.table.find_live(&caller.db, &id).await {
        Ok(Some(row)) => row,
        Ok(None) => return ApiError::not_found(crud.resource, Some(&id)).into_response(),
        Err(error) => return crate::internal(&error, crud.messages.update),
    };
    if existing["status"] == "publishing" {
        return ApiError::conflict("This post is being published").into_response();
    }
    let Ok(mut trusted) = post_edit(&mut data) else {
        return crate::internal(&"Invalid time value", crud.messages.update);
    };
    let requested = match social_approval::settle(
        &caller.db,
        caller.clerk_org_id.as_deref(),
        &caller.user_id,
        &mut data,
        &existing,
    )
    .await
    {
        Ok(Approval::Keep | Approval::Drop) => None,
        Ok(Approval::AskAgain { approval_id }) => {
            trusted.push("approvalRequestedAt");
            Some(approval_id)
        }
        Err(error) => return crate::internal(&error, crud.messages.update),
    };
    let required = match approval_required(&caller.db, caller.clerk_org_id.as_deref()).await {
        Ok(required) => required,
        Err(error) => return crate::internal(&error, crud.messages.update),
    };
    social_release::by_member(&mut data, &existing, &caller.user_id, required);
    if let Err(error) = crud::patch_row(&caller, crud.table, &id, &data, &trusted).await {
        return crud::write_failed(&error, crud.messages.update);
    }
    plan(&state, &caller, &data, &existing).await;
    if let Some(approval_id) = &requested {
        caller.publish(
            &state,
            ev::SOCIAL_APPROVAL_CREATED,
            approval_id,
            &social_approval::created_event(approval_id, &id, &caller.user_id),
        );
    }
    caller.publish(
        &state,
        crud.updated,
        &id,
        &post_updated(&id, &data, &existing),
    );
    let answer = if requested.is_some() {
        json!({ "id": id, "status": "pending_approval" })
    } else {
        json!({ "id": id })
    };
    Data(answer).into_response()
}

fn post_created(id: &str, data: &Map<String, Value>) -> Value {
    event(&[
        ("id", Some(json!(id))),
        ("title", field(data, "title")),
        ("status", or_default(data, "status", "draft")),
        ("campaignId", field(data, "campaignId")),
    ])
}

fn post_updated(id: &str, data: &Map<String, Value>, existing: &Value) -> Value {
    event(&[
        ("id", Some(json!(id))),
        ("title", update_or_existing(data, existing, "title")),
        (
            "status",
            update_or_existing_or(data, existing, "status", "draft"),
        ),
        (
            "campaignId",
            update_or_existing(data, existing, "campaignId"),
        ),
    ])
}

static POSTS_CRUD: Crud = Crud {
    table: &tables::SOCIAL_POSTS,
    resource: "Social post",
    id_prefix: "spo",
    plan_count: None,
    gates: POSTS,
    messages: messages(
        "Failed to list social posts",
        "Failed to fetch social post",
        "Failed to create social post",
        "Failed to update social post",
        "Failed to delete social post",
    ),
    schema: post_schema,
    filters: &[
        Filter::eq("status", |v| {
            Condition::all().add(social_posts::Column::Status.eq(v))
        }),
        Filter::eq("campaignId", |v| {
            Condition::all().add(social_posts::Column::CampaignId.eq(v))
        }),
    ],
    slice_count: true,
    hidden: &[],
    prepare: post_prepare,
    created: ev::SOCIAL_POST_CREATED,
    created_event: post_created,
    updated: ev::SOCIAL_POST_UPDATED,
    updated_event: post_updated,
    guard: None,
    edit: None,
    deleted: ev::SOCIAL_POST_DELETED,
};

pub(crate) fn routes<Q: PermissionQueries + 'static>(
    gate: &Arc<PermissionGate<Q>>,
) -> Router<SocialState> {
    crud::routes(
        &POSTS_CRUD,
        gate,
        Standard {
            create: false,
            remove: true,
            update: false,
        },
    )
    .route(
        "/",
        post(create).route_layer(gate.require([POSTS.create.to_owned()])),
    )
    .route(
        "/{id}/publish",
        post(publish_now).route_layer(gate.require([POSTS.update.to_owned()])),
    )
    .route(
        "/{id}",
        patch(update).route_layer(gate.require([POSTS.update.to_owned()])),
    )
}

#[cfg(test)]
mod tests {
    use super::*;

    fn body(value: Value) -> Map<String, Value> {
        match value {
            Value::Object(fields) => fields,
            _ => Map::new(),
        }
    }

    #[test]
    fn an_edit_stores_its_time_and_accounts() {
        // The time was refused with a 500 and `accountIds` was dropped.
        let mut data = body(json!({
            "accountIds": ["a"],
            "scheduledAt": "2027-01-04T10:00:00+01:00",
        }));
        assert_eq!(post_edit(&mut data), Ok(vec!["scheduledAt"]));
        assert_eq!(
            Value::Object(data),
            json!({ "targetAccountIds": ["a"], "scheduledAt": "2027-01-04T09:00:00.000Z" })
        );
    }

    #[test]
    fn planning_by_status_alone_takes_the_stored_time() {
        // Such a release never told the publishing job about its time.
        let existing = json!({ "status": "draft", "scheduledAt": "2027-01-04T09:00:00.000Z" });
        let at = OffsetDateTime::parse("2027-01-04T09:00:00Z", &Rfc3339).ok();
        let plans = body(json!({ "status": "scheduled" }));
        assert_eq!(planned_at(&plans, &existing), at);
        assert_eq!(planned_at(&plans, &Value::Null), None);
        let moved = body(json!({ "scheduledAt": "2027-01-04T09:00:00.000Z" }));
        assert_eq!(planned_at(&moved, &Value::Null), at);
        let text = body(json!({ "content": "Hello" }));
        assert_eq!(planned_at(&text, &existing), None);
    }
}
