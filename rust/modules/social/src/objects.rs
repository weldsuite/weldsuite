//! The plain object routes: campaigns (`/api/social-campaigns`), team
//! members (`/api/social-team-members`) and media assets
//! (`/api/social-media`), on [`crate::crud`]. Schemas from
//! `@weldsuite/core-api-client/schemas/social-*` (all `.passthrough()`).

use std::sync::Arc;

use axum::Router;
use axum::body::Bytes;
use axum::extract::State;
use axum::response::{IntoResponse, Response};
use axum::routing::post;
use http::HeaderMap;
use sea_orm::{ColumnTrait, Condition, DbErr, EntityTrait, QueryFilter};
use serde_json::{Map, Value, json};
use weldsuite_catalogs::entity_events as ev;
use weldsuite_catalogs::permission_keys as perm;
use weldsuite_db::orm;
use weldsuite_kit::validation::{Issues, Number, Presence, Text};
use weldsuite_kit::{Created, generate_id};
use weldsuite_permissions::{PermissionGate, PermissionQueries};
use weldsuite_schema::tenant::{social_campaigns, social_team_members};

use crate::crud::{
    self, Crud, Filter, Gates, Messages, Partial, Standard, event, field, no_prepare, or_default,
    update_or_existing, update_or_existing_or,
};
use crate::js::js_date_iso;
use crate::table::WriteError;
use crate::{Caller, SocialState, now, tables};

pub(crate) const OPT: Presence = Presence::Optional;

/// `z.string().max(max)` with `presence`.
pub(crate) fn string(
    issues: &mut Issues,
    body: &Map<String, Value>,
    key: &str,
    presence: Presence,
    max: Option<usize>,
) {
    issues.text(body, key, presence, None, max);
}

/// `z.array(z.string())` with `presence`.
pub(crate) fn strings(
    issues: &mut Issues,
    body: &Map<String, Value>,
    key: &str,
    presence: Presence,
) {
    issues.list(body, key, presence, None, None, |issues, item| {
        issues.item_text(item, Text::default())
    });
}

pub(crate) const POSTS: Gates = Gates {
    read: perm::POSTS_READ,
    create: perm::POSTS_CREATE,
    update: perm::POSTS_UPDATE,
    delete: perm::POSTS_DELETE,
};

pub(crate) const fn messages(
    list: &'static str,
    fetch: &'static str,
    create: &'static str,
    update: &'static str,
    delete: &'static str,
) -> Messages {
    Messages {
        list,
        fetch,
        create,
        update,
        delete,
    }
}

// ── campaigns ───────────────────────────────────────────────────────────────

fn campaign_schema(issues: &mut Issues, body: &Map<String, Value>, partial: Partial) {
    issues.text(body, "name", partial.required(), Some(1), Some(255));
    string(issues, body, "status", OPT, Some(30));
    string(issues, body, "startsAt", OPT, None);
    string(issues, body, "endsAt", OPT, None);
    issues.string_or_number(body, "budget", OPT);
}

/// What `POST /api/social-campaigns` writes beyond the body: the caller as
/// the creator (NOT NULL and server-owned, whatever the body says) and the
/// schedule as `Date`s.
fn campaign_prepare(
    caller: &Caller,
    _id: &str,
    data: &mut Map<String, Value>,
) -> Result<Vec<&'static str>, ()> {
    campaign_defaults(&caller.user_id, data)
}

fn campaign_defaults(
    user_id: &str,
    data: &mut Map<String, Value>,
) -> Result<Vec<&'static str>, ()> {
    data.insert("createdByUserId".to_owned(), json!(user_id));
    schedule_dates(data)
}

/// `scheduleDates`: a date string (`yyyy-mm-dd`, or an ISO date-time) is
/// `new Date(text)`, whose Invalid Date makes the write throw; an empty one
/// clears the date.
fn schedule_dates(data: &mut Map<String, Value>) -> Result<Vec<&'static str>, ()> {
    let mut trusted = Vec::new();
    for key in ["startDate", "endDate"] {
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

fn campaign_created(id: &str, data: &Map<String, Value>) -> Value {
    event(&[
        ("id", Some(json!(id))),
        ("name", field(data, "name")),
        ("status", or_default(data, "status", "draft")),
    ])
}

fn campaign_updated(id: &str, data: &Map<String, Value>, existing: &Value) -> Value {
    event(&[
        ("id", Some(json!(id))),
        ("name", update_or_existing(data, existing, "name")),
        (
            "status",
            update_or_existing_or(data, existing, "status", "draft"),
        ),
    ])
}

static CAMPAIGNS: Crud = Crud {
    table: &tables::SOCIAL_CAMPAIGNS,
    resource: "Social campaign",
    id_prefix: "scm",
    plan_count: None,
    gates: Gates {
        read: perm::CAMPAIGNS_READ,
        create: perm::CAMPAIGNS_CREATE,
        update: perm::CAMPAIGNS_UPDATE,
        delete: perm::CAMPAIGNS_DELETE,
    },
    messages: messages(
        "Failed to list social campaigns",
        "Failed to fetch social campaign",
        "Failed to create social campaign",
        "Failed to update social campaign",
        "Failed to delete social campaign",
    ),
    schema: campaign_schema,
    filters: &[
        Filter::eq("status", |v| {
            Condition::all().add(social_campaigns::Column::Status.eq(v))
        }),
        Filter::like("search", |v| {
            Condition::all().add(social_campaigns::Column::Name.ilike(v))
        }),
    ],
    slice_count: true,
    hidden: &[],
    prepare: campaign_prepare,
    created: ev::SOCIAL_CAMPAIGN_CREATED,
    created_event: campaign_created,
    updated: ev::SOCIAL_CAMPAIGN_UPDATED,
    updated_event: campaign_updated,
    guard: None,
    edit: Some(schedule_dates),
    deleted: ev::SOCIAL_CAMPAIGN_DELETED,
};

pub(crate) fn campaigns<Q: PermissionQueries + 'static>(
    gate: &Arc<PermissionGate<Q>>,
) -> Router<SocialState> {
    crud::routes(
        &CAMPAIGNS,
        gate,
        Standard {
            create: true,
            remove: true,
            update: true,
        },
    )
}

// ── team members ────────────────────────────────────────────────────────────

fn team_schema(issues: &mut Issues, body: &Map<String, Value>, partial: Partial) {
    string(issues, body, "userId", partial.required(), None);
    string(issues, body, "role", OPT, Some(50));
    strings(issues, body, "accountIds", OPT);
}

fn member_added(id: &str, data: &Map<String, Value>) -> Value {
    event(&[
        ("id", Some(json!(id))),
        ("userId", field(data, "userId")),
        ("role", or_default(data, "role", "contributor")),
    ])
}

fn member_updated(id: &str, data: &Map<String, Value>, existing: &Value) -> Value {
    event(&[
        ("id", Some(json!(id))),
        ("userId", existing.get("userId").cloned()),
        (
            "role",
            update_or_existing_or(data, existing, "role", "contributor"),
        ),
    ])
}

static TEAM_MEMBERS: Crud = Crud {
    table: &tables::SOCIAL_TEAM_MEMBERS,
    resource: "Social team member",
    id_prefix: "stm",
    plan_count: None,
    gates: POSTS,
    messages: messages(
        "Failed to list social team members",
        "Failed to fetch social team member",
        "Failed to create social team member",
        "Failed to update social team member",
        "Failed to delete social team member",
    ),
    schema: team_schema,
    filters: &[Filter::eq("userId", |v| {
        Condition::all().add(social_team_members::Column::UserId.eq(v))
    })],
    slice_count: true,
    hidden: &[],
    prepare: no_prepare,
    created: ev::SOCIAL_TEAM_MEMBER_ADDED,
    created_event: member_added,
    updated: ev::SOCIAL_TEAM_MEMBER_UPDATED,
    updated_event: member_updated,
    guard: None,
    edit: None,
    deleted: ev::SOCIAL_TEAM_MEMBER_REMOVED,
};

pub(crate) fn team_members<Q: PermissionQueries + 'static>(
    gate: &Arc<PermissionGate<Q>>,
) -> Router<SocialState> {
    crud::routes(
        &TEAM_MEMBERS,
        gate,
        Standard {
            create: false,
            remove: true,
            update: true,
        },
    )
    .route(
        "/",
        post(add_member).route_layer(gate.require([TEAM_MEMBERS.gates.create.to_owned()])),
    )
}

/// `POST /api/social-team-members`. Removing a member only marks the row, and
/// `user_id` is unique over marked rows too, so adding that person again
/// brings their row back instead of inserting a second one.
async fn add_member(
    State(state): State<SocialState>,
    caller: Caller,
    headers: HeaderMap,
    body: Bytes,
) -> Response {
    let crud = &TEAM_MEMBERS;
    let data = match crud::read_body(crud, &headers, &body, false) {
        Ok(data) => data,
        Err(response) => return *response,
    };
    let id = match removed_member(&caller, &data).await {
        Ok(Some(id)) => match revive_member(&caller, &id, &data).await {
            Ok(()) => id,
            Err(error) => return crud::write_failed(&error, crud.messages.create),
        },
        Ok(None) => {
            let id = generate_id(crud.id_prefix);
            if let Err(error) = crud::insert_row(&caller, crud.table, &id, &data, &[]).await {
                return crud::write_failed(&error, crud.messages.create);
            }
            id
        }
        Err(error) => return crate::internal(&error, crud.messages.create),
    };
    caller.publish(&state, crud.created, &id, &(crud.created_event)(&id, &data));
    Created(json!({ "id": id })).into_response()
}

/// The id of the removed row of the body's `userId`.
async fn removed_member(
    caller: &Caller,
    data: &Map<String, Value>,
) -> Result<Option<String>, DbErr> {
    let Some(user_id) = data.get("userId").and_then(Value::as_str) else {
        return Ok(None);
    };
    Ok(social_team_members::Entity::find()
        .filter(social_team_members::Column::UserId.eq(user_id))
        .filter(social_team_members::Column::DeletedAt.is_not_null())
        .one(&orm(&caller.db))
        .await?
        .map(|row| row.id))
}

/// Writes the removed row `id` as the new membership the body describes:
/// nothing of the old one carries over.
async fn revive_member(
    caller: &Caller,
    id: &str,
    data: &Map<String, Value>,
) -> Result<(), WriteError> {
    let table = TEAM_MEMBERS.table;
    let mut values = Map::new();
    for prop in [
        "email",
        "name",
        "avatarUrl",
        "permissions",
        "accountAccess",
        "invitedByUserId",
        "invitedAt",
        "acceptedAt",
        "lastActiveAt",
        "notificationPreferences",
        "metadata",
    ] {
        table.set(&mut values, prop, Value::Null);
    }
    table.set(&mut values, "role", json!("contributor"));
    table.set(&mut values, "canAccessAllAccounts", json!(false));
    table.set(&mut values, "isActive", json!(true));
    values.extend(table.values(data));
    let now = now();
    table.set(&mut values, "createdAt", json!(now));
    table.set(&mut values, "updatedAt", json!(now));
    table.set(&mut values, "deletedAt", Value::Null);
    table
        .patch(
            &caller.db,
            id,
            values,
            false,
            &["createdAt", "updatedAt", "deletedAt"],
        )
        .await
        .map(|_| ())
}

// ── media ───────────────────────────────────────────────────────────────────

fn media_schema(issues: &mut Issues, body: &Map<String, Value>, partial: Partial) {
    string(issues, body, "fileName", partial.required(), Some(500));
    string(issues, body, "contentType", OPT, Some(255));
    string(issues, body, "url", OPT, Some(2000));
    issues.whole_number(body, "size", OPT, Number::default());
}

/// A value JavaScript's `||` keeps.
fn truthy(value: Option<&Value>) -> bool {
    match value {
        None | Some(Value::Null) => false,
        Some(Value::Bool(flag)) => *flag,
        Some(Value::Number(number)) => number.as_f64().is_some_and(|n| n != 0.0),
        Some(Value::String(text)) => !text.is_empty(),
        Some(Value::Array(_) | Value::Object(_)) => true,
    }
}

/// `a || b`.
fn or(data: &Map<String, Value>, key: &str, fallback: Value) -> Value {
    data.get(key)
        .filter(|v| truthy(Some(v)))
        .cloned()
        .unwrap_or(fallback)
}

/// `resolveMediaType`: an explicit image/video/gif wins, else the extension.
#[allow(clippy::case_sensitive_file_extension_comparisons)] // `lower` is lower-cased
fn media_type(explicit: Option<&str>, lower: &str) -> &'static str {
    match explicit {
        Some("image") => return "image",
        Some("video") => return "video",
        Some("gif") => return "gif",
        _ => {}
    }
    if [".mp4", ".webm", ".mov"]
        .iter()
        .any(|ext| lower.ends_with(ext))
    {
        "video"
    } else if lower.ends_with(".gif") {
        "gif"
    } else {
        "image"
    }
}

/// `guessMimeType`.
#[allow(clippy::case_sensitive_file_extension_comparisons)] // `lower` is lower-cased
fn guess_mime_type(lower: &str, media_type: &str) -> &'static str {
    const BY_EXTENSION: [(&[&str], &str); 5] = [
        (&[".png"], "image/png"),
        (&[".jpg", ".jpeg"], "image/jpeg"),
        (&[".gif"], "image/gif"),
        (&[".webp"], "image/webp"),
        (&[".mp4"], "video/mp4"),
    ];
    for (extensions, mime) in BY_EXTENSION {
        if extensions.iter().any(|ext| lower.ends_with(ext)) {
            return mime;
        }
    }
    if media_type == "video" {
        "video/mp4"
    } else {
        "image/png"
    }
}

/// What `POST /api/social-media` writes beyond the body: the derived type,
/// MIME type, size, storage and status, and who uploaded it.
#[allow(clippy::unnecessary_wraps)] // a crud::Prepare
fn media_prepare(
    caller: &Caller,
    id: &str,
    data: &mut Map<String, Value>,
) -> Result<Vec<&'static str>, ()> {
    let file_name = match data.get("fileName") {
        None | Some(Value::Null) => "asset".to_owned(),
        Some(Value::String(name)) => name.clone(),
        Some(other) => other.to_string(),
    };
    let url = data.get("url").and_then(Value::as_str).map(str::to_owned);
    let explicit = data.get("mediaType").and_then(Value::as_str);
    let lower = file_name.to_lowercase();
    let kind = media_type(explicit, &lower);
    let mime = data
        .get("mimeType")
        .filter(|v| truthy(Some(v)))
        .or_else(|| data.get("contentType").filter(|v| truthy(Some(v))))
        .cloned()
        .unwrap_or_else(|| json!(guess_mime_type(&lower, kind)));
    let size = match (data.get("fileSize"), data.get("size")) {
        (Some(Value::Number(size)), _) | (_, Some(Value::Number(size))) => {
            Value::Number(size.clone())
        }
        _ => json!(0),
    };
    let storage_path = or(
        data,
        "storagePath",
        json!(url.as_ref().map_or_else(
            || format!("social-media/{id}/{file_name}"),
            |url| format!("url:{url}")
        )),
    );
    let original_name = or(data, "originalName", json!(file_name));
    let provider = or(
        data,
        "storageProvider",
        json!(if url.is_some() { "url" } else { "r2" }),
    );
    let status = if url.is_some() {
        json!("ready")
    } else {
        data.get("status")
            .filter(|v| !v.is_null())
            .cloned()
            .unwrap_or_else(|| json!("uploading"))
    };
    let uploaded_by = or(data, "uploadedByUserId", json!(caller.user_id));
    data.insert("fileName".to_owned(), json!(file_name));
    data.insert("originalName".to_owned(), original_name);
    data.insert("mimeType".to_owned(), mime);
    data.insert("fileSize".to_owned(), size);
    data.insert("mediaType".to_owned(), json!(kind));
    data.insert("storagePath".to_owned(), storage_path);
    data.insert("url".to_owned(), url.map_or(Value::Null, Value::String));
    data.insert("storageProvider".to_owned(), provider);
    data.insert("status".to_owned(), status);
    data.insert("uploadedByUserId".to_owned(), uploaded_by);
    Ok(Vec::new())
}

fn media_created(id: &str, data: &Map<String, Value>) -> Value {
    event(&[
        ("id", Some(json!(id))),
        ("fileName", field(data, "fileName")),
        ("mediaType", field(data, "mediaType")),
        ("status", field(data, "status")),
    ])
}

fn media_updated(id: &str, data: &Map<String, Value>, existing: &Value) -> Value {
    event(&[
        ("id", Some(json!(id))),
        ("fileName", update_or_existing(data, existing, "fileName")),
        ("mediaType", existing.get("mediaType").cloned()),
        (
            "status",
            update_or_existing_or(data, existing, "status", "uploading"),
        ),
    ])
}

static MEDIA: Crud = Crud {
    table: &tables::SOCIAL_MEDIA,
    resource: "Social media asset",
    id_prefix: "smed",
    plan_count: None,
    gates: POSTS,
    messages: messages(
        "Failed to list social media assets",
        "Failed to fetch social media asset",
        "Failed to create social media asset",
        "Failed to update social media asset",
        "Failed to delete social media asset",
    ),
    schema: media_schema,
    filters: &[],
    slice_count: false,
    hidden: &[],
    prepare: media_prepare,
    created: ev::SOCIAL_MEDIA_CREATED,
    created_event: media_created,
    updated: ev::SOCIAL_MEDIA_UPDATED,
    updated_event: media_updated,
    guard: None,
    edit: None,
    deleted: ev::SOCIAL_MEDIA_DELETED,
};

pub(crate) fn media<Q: PermissionQueries + 'static>(
    gate: &Arc<PermissionGate<Q>>,
) -> Router<SocialState> {
    crud::routes(
        &MEDIA,
        gate,
        Standard {
            create: true,
            remove: true,
            update: true,
        },
    )
}

#[cfg(test)]
mod tests {
    use super::*;

    fn body(value: &Value) -> Map<String, Value> {
        value.as_object().cloned().expect("an object")
    }

    /// The insert `POST /api/social-campaigns` sends for `data`, as the
    /// route builds it, or why it would fail before reaching the database.
    fn insert_values(data: &mut Map<String, Value>) -> Result<Map<String, Value>, &'static str> {
        let trusted = campaign_defaults("user_1", data).map_err(|()| "Invalid time value")?;
        let values = tables::SOCIAL_CAMPAIGNS.values(data);
        tables::SOCIAL_CAMPAIGNS
            .check_dates(&values, &trusted)
            .map_err(|_| "not a Date")?;
        Ok(values)
    }

    #[test]
    fn a_name_alone_creates_a_campaign_by_the_caller() {
        // created_by_user_id is NOT NULL without a default: left to the body,
        // every create from the dialog failed.
        let values = insert_values(&mut body(&json!({ "name": "Launch" }))).expect("insertable");
        assert_eq!(values.get("created_by_user_id"), Some(&json!("user_1")));
        assert_eq!(values.get("name"), Some(&json!("Launch")));
    }

    #[test]
    fn the_dialog_body_creates_a_campaign() {
        let mut data = body(&json!({
            "name": "E2E Social Campaign",
            "description": "",
            "color": "#6366f1",
            "status": "draft",
            "startDate": "",
            "endDate": "",
            "createdByUserId": "user_someone_else",
        }));
        let values = insert_values(&mut data).expect("insertable");
        assert_eq!(values.get("created_by_user_id"), Some(&json!("user_1")));
        assert_eq!(values.get("start_date"), Some(&Value::Null));
        assert_eq!(values.get("end_date"), Some(&Value::Null));

        let mut dated = body(&json!({
            "name": "Dated",
            "startDate": "2026-12-01",
            "endDate": "2027-01-31T12:30:00.000Z",
        }));
        let values = insert_values(&mut dated).expect("insertable");
        assert_eq!(
            values.get("start_date"),
            Some(&json!("2026-12-01T00:00:00.000Z"))
        );
        assert_eq!(
            values.get("end_date"),
            Some(&json!("2027-01-31T12:30:00.000Z"))
        );
    }

    #[test]
    fn a_date_that_is_not_one_fails_the_create() {
        let invalid = insert_values(&mut body(
            &json!({ "name": "x", "startDate": "not a date" }),
        ));
        assert_eq!(invalid, Err("Invalid time value"));
        let number = insert_values(&mut body(&json!({ "name": "x", "endDate": 20_260_101 })));
        assert_eq!(number, Err("not a Date"));
    }

    #[test]
    fn an_update_reads_the_schedule_the_same_way() {
        let mut data = body(&json!({ "startDate": "", "endDate": "2026-02-01", "name": "x" }));
        let trusted = schedule_dates(&mut data).expect("dates");
        assert_eq!(trusted, vec!["startDate", "endDate"]);
        assert_eq!(data.get("startDate"), Some(&Value::Null));
        assert_eq!(
            data.get("endDate"),
            Some(&json!("2026-02-01T00:00:00.000Z"))
        );
        assert!(!data.contains_key("createdByUserId"));
        assert!(schedule_dates(&mut body(&json!({ "endDate": "soon" }))).is_err());
    }
}

#[cfg(test)]
mod team_member_tests {
    //! Against a migrated tenant database (`WELDSUITE_TEST_TENANT_URL`, which
    //! CI provides); without one the test returns early.

    use std::sync::Arc;

    use sqlx::PgPool;
    use weldsuite_events::{EntityEventPublisher, EventContext, EventSource, TaskTracker};
    use weldsuite_ports::events::RecordingEventBus;

    use super::*;

    fn admin(db: &PgPool) -> Caller {
        Caller {
            db: db.clone(),
            workspace_id: "ws_1".to_owned(),
            user_id: "user_admin".to_owned(),
            clerk_org_id: None,
            events: EventContext::new("ws_test", "user_admin", EventSource::System),
        }
    }

    async fn add(state: &SocialState, db: &PgPool, body: Value) -> (u16, String) {
        let mut headers = HeaderMap::new();
        headers.insert("content-type", "application/json".parse().expect("header"));
        let response = add_member(
            State(state.clone()),
            admin(db),
            headers,
            Bytes::from(body.to_string()),
        )
        .await;
        let status = response.status().as_u16();
        let bytes = axum::body::to_bytes(response.into_body(), usize::MAX)
            .await
            .expect("body");
        let value: Value = serde_json::from_slice(&bytes).expect("json");
        let id = value["data"]["id"].as_str().unwrap_or_default().to_owned();
        (status, id)
    }

    #[tokio::test]
    async fn adding_a_removed_member_again_brings_their_row_back() {
        let Ok(url) = std::env::var("WELDSUITE_TEST_TENANT_URL") else {
            return;
        };
        let db = PgPool::connect(&url).await.expect("tenant database");
        let bus = Arc::new(RecordingEventBus::new());
        let tracker = TaskTracker::new();
        let state = SocialState {
            publishing: None,
            events: EntityEventPublisher::new(Some(bus.clone()), tracker.clone()),
        };
        let user_id = generate_id("user");

        let (status, first) = add(
            &state,
            &db,
            json!({ "userId": user_id, "name": "Old", "email": "old@example.com", "role": "admin" }),
        )
        .await;
        assert_eq!(status, 201);
        crud::soft_delete(&db, TEAM_MEMBERS.table, &first)
            .await
            .expect("remove");

        let (status, again) = add(
            &state,
            &db,
            json!({ "userId": user_id, "name": "New", "role": "editor" }),
        )
        .await;
        assert_eq!(status, 201);
        assert_eq!(again, first);

        let row = TEAM_MEMBERS
            .table
            .find_live(&db, &first)
            .await
            .expect("read")
            .expect("the row is live again");
        assert_eq!(row["name"], json!("New"));
        assert_eq!(row["role"], json!("editor"));
        // Left out this time, so the old address does not come back with them.
        assert_eq!(row["email"], Value::Null);

        tracker.close();
        tracker.wait().await;
        // One event for each of the two adds.
        assert_eq!(bus.payloads().len(), 2);
    }
}
