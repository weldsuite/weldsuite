//! `/api/social-posts`: the planned posts (CRUD).

use std::sync::Arc;

use axum::Router;
use sea_orm::{ColumnTrait, Condition};
use serde_json::{Map, Value, json};
use weldsuite_catalogs::entity_events as ev;
use weldsuite_kit::validation::{Issues, Presence};
use weldsuite_permissions::{PermissionGate, PermissionQueries};
use weldsuite_schema::tenant::social_posts;

use crate::crud::{
    self, Crud, Filter, Partial, Standard, event, field, or_default, update_or_existing,
    update_or_existing_or,
};
use crate::js::js_date_iso;
use crate::objects::{OPT, POSTS, messages, string, strings};
use crate::{Caller, SocialState, now, tables};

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
            create: true,
            remove: true,
        },
    )
}
