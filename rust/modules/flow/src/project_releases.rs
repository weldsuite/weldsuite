//! `/api/project-releases` (EU and self-hosted only): a project's releases,
//! the fix versions of its items.
//!
//! ```text
//! GET    /?projectId=     the project's releases with their progress
//! GET    /:id             one, with its items and the merged pull requests of each
//! POST   /                plan a release
//! PATCH  /:id             edit
//! DELETE /:id             soft delete; its items have no release any more
//! POST   /:id/release     it is out: notes, and where unfinished items go
//! POST   /:id/reopen      it is planned again
//! ```
//!
//! An item points at its release with `tasks.release_id` (written by the task
//! routes). A release's items are its live top-level tasks without epics and
//! features. A pull request belongs to an item when its title or branch names
//! the item's key (`TASK-263`); only people who may read WeldMerge's pull
//! requests see them.

use std::collections::{HashMap, HashSet};
use std::sync::Arc;

use axum::Router;
use axum::body::Bytes;
use axum::extract::{Path, RawQuery, State};
use axum::response::{IntoResponse, Response};
use axum::routing::{get, post};
use sea_orm::sea_query::{Expr, Func};
use sea_orm::{
    ActiveValue::Set, ColumnTrait, Condition, DbErr, EntityTrait, QueryFilter, QueryOrder,
    QuerySelect, TransactionTrait,
};
use serde_json::{Map, Value, json};
use time::{Date, OffsetDateTime};
use weldsuite_catalogs::entity_events::{
    PROJECT_RELEASE_CREATED, PROJECT_RELEASE_DELETED, PROJECT_RELEASE_RELEASED,
    PROJECT_RELEASE_UPDATED,
};
use weldsuite_catalogs::permission_keys::MERGE_PULL_REQUESTS_READ;
use weldsuite_db::{PgPool, orm, utc_now};
use weldsuite_flow_domain::agile::{EPIC, FEATURE};
use weldsuite_flow_domain::blueprint::Obj;
use weldsuite_flow_domain::releases::{PLANNED, Progress, RELEASED, is_unfinished, task_numbers};
use weldsuite_kit::validation::{Issues, Presence, Text};
use weldsuite_kit::{Created, Data, NoContent, generate_id};
use weldsuite_permissions::{PermissionGate, PermissionQueries};
use weldsuite_schema::tenant::merge_pull_requests::{self, Column as Pull};
use weldsuite_schema::tenant::project_releases::{self, Column};
use weldsuite_schema::tenant::tasks::{self, Column as Task};
use weldsuite_schema::tenant::{merge_repositories, projects};

use crate::raid_body::parse_body;
use crate::sprint_lifecycle::publish_moves;
use crate::sprints::{PROJECT_DENIED, PROJECT_WRITE_DENIED};
use crate::{Caller, FlowState, Query, Refusal, Reply, reply, row_json};

const RELEASE: &str = "Release";
const ALREADY_RELEASED: &str = "This release is already out";
const NOT_RELEASED: &str = "This release isn't out yet";
const NAME_TAKEN: &str = "This project already has a release with this name";
const TARGET_INVALID: &str =
    "Unfinished items can only move to another planned release of this project";
const INVALID_DATE: &str = "Invalid date";
/// The most releases a project's list answers, the newest first.
const LIST_LIMIT: u64 = 500;
const NOTES: Text = Text::length(None, Some(50_000));

pub(crate) fn router<S, Q>(state: FlowState, gate: &Arc<PermissionGate<Q>>) -> Router<S>
where
    S: Clone + Send + Sync + 'static,
    Q: PermissionQueries + 'static,
{
    let need = |key: &str| gate.require([key.to_owned()]);
    Router::new()
        .route("/", get(list).route_layer(need("projects:read")))
        .route("/", post(create).route_layer(need("projects:create")))
        .route("/{id}", get(detail).route_layer(need("projects:read")))
        .route(
            "/{id}",
            axum::routing::patch(update).route_layer(need("projects:update")),
        )
        .route(
            "/{id}",
            axum::routing::delete(remove).route_layer(need("projects:delete")),
        )
        .route(
            "/{id}/release",
            post(release).route_layer(need("projects:update")),
        )
        .route(
            "/{id}/reopen",
            post(reopen).route_layer(need("projects:update")),
        )
        .with_state(state)
}

// ── Shared ──────────────────────────────────────────────────────────────────

/// The request's instant (the test's clock in conformance).
fn instant(caller: &Caller) -> OffsetDateTime {
    OffsetDateTime::from_unix_timestamp_nanos(i128::from(caller.now_ms()) * 1_000_000)
        .unwrap_or_else(|_| OffsetDateTime::now_utc())
}

async fn find(db: &PgPool, id: &str) -> Result<project_releases::Model, Refusal> {
    project_releases::Entity::find_by_id(id)
        .filter(Column::DeletedAt.is_null())
        .one(&orm(db))
        .await?
        .ok_or_else(|| Refusal::not_found(RELEASE, id))
}

/// The live release, for someone who may see its project.
async fn readable(caller: &Caller, id: &str) -> Result<project_releases::Model, Refusal> {
    let release = find(&caller.db, id).await?;
    if !caller.can_access(&release.project_id).await? {
        return Err(Refusal::forbidden(PROJECT_DENIED));
    }
    Ok(release)
}

/// The live release, for someone who may write in its project.
async fn writable(caller: &Caller, id: &str) -> Result<project_releases::Model, Refusal> {
    let release = find(&caller.db, id).await?;
    if !caller.can_write(&release.project_id).await? {
        return Err(Refusal::forbidden(PROJECT_WRITE_DENIED));
    }
    Ok(release)
}

fn event(release: &project_releases::Model) -> Value {
    json!({
        "id": release.id,
        "projectId": release.project_id,
        "name": release.name,
        "status": release.status,
    })
}

/// A release's items: live, top level, no epics or features.
fn is_item() -> Condition {
    Condition::all()
        .add(Task::ParentTaskId.is_null())
        .add(Task::DeletedAt.is_null())
        .add(
            Condition::any()
                .add(Task::Type.is_null())
                .add(Task::Type.is_not_in([EPIC, FEATURE])),
        )
}

/// A release as the routes answer it.
fn answer(release: project_releases::Model, progress: Progress) -> Result<Value, Refusal> {
    let mut row = row_json(release)?;
    row["progress"] = progress.to_json();
    if let Value::Object(fields) = &mut row {
        fields.remove("deletedAt");
    }
    Ok(row)
}

async fn progress_of(db: &PgPool, releases: &[&str]) -> Result<HashMap<String, Progress>, DbErr> {
    let rows: Vec<(String, String, Option<i32>)> = tasks::Entity::find()
        .select_only()
        .columns([Task::ReleaseId, Task::Status, Task::StoryPoints])
        .filter(Task::ReleaseId.is_in(releases.iter().copied()))
        .filter(is_item())
        .into_tuple()
        .all(&orm(db))
        .await?;
    let mut found: HashMap<String, Progress> = HashMap::new();
    for (release, status, points) in rows {
        found
            .entry(release)
            .or_default()
            .add(&status, i64::from(points.unwrap_or(0)));
    }
    Ok(found)
}

/// The answer of a write: the release as it is now.
async fn current(db: &PgPool, id: &str) -> Result<(project_releases::Model, Value), Refusal> {
    let release = find(db, id).await?;
    let progress = progress_of(db, &[id]).await?.remove(id).unwrap_or_default();
    Ok((release.clone(), answer(release, progress)?))
}

// ── GET / ───────────────────────────────────────────────────────────────────

async fn list(caller: Caller, RawQuery(raw): RawQuery) -> Response {
    let q = Query::parse(raw.as_deref());
    reply(list_of(&caller, &q).await, "Failed to list releases")
}

async fn list_of(caller: &Caller, q: &Query) -> Reply {
    let Some(project_id) = q.present("projectId") else {
        return Err(Refusal::bad_request(
            "Missing required query param: projectId",
        ));
    };
    if !caller.can_access(project_id).await? {
        return Err(Refusal::forbidden(PROJECT_DENIED));
    }
    let releases = project_releases::Entity::find()
        .filter(Column::ProjectId.eq(project_id))
        .filter(Column::DeletedAt.is_null())
        .order_by_desc(Column::CreatedAt)
        .order_by_desc(Column::Id)
        .limit(LIST_LIMIT)
        .all(&orm(&caller.db))
        .await?;
    let ids: Vec<&str> = releases.iter().map(|r| r.id.as_str()).collect();
    let progress = progress_of(&caller.db, &ids).await?;
    let rows = releases
        .into_iter()
        .map(|release| {
            let done = progress.get(&release.id).copied().unwrap_or_default();
            answer(release, done)
        })
        .collect::<Result<Vec<_>, _>>()?;
    Ok(Data(rows).into_response())
}

// ── GET /:id ────────────────────────────────────────────────────────────────

/// The merged pull requests that name one of `numbers`, by task number, the
/// oldest merge first.
async fn pull_requests(
    db: &PgPool,
    numbers: &HashSet<i64>,
) -> Result<HashMap<i64, Vec<Value>>, DbErr> {
    if numbers.is_empty() {
        return Ok(HashMap::new());
    }
    let any: Vec<String> = numbers.iter().map(ToString::to_string).collect();
    let pattern = format!("(^|[^a-z0-9])task-({})($|[^a-z0-9])", any.join("|"));
    let names = |column: Pull| {
        Expr::from(
            Func::cust("regexp_like")
                .arg(Expr::col((merge_pull_requests::Entity, column)))
                .arg(Expr::val(pattern.as_str()))
                .arg(Expr::val("i")),
        )
    };
    let pulls = merge_pull_requests::Entity::find()
        .filter(Pull::MergedAt.is_not_null())
        .filter(
            Condition::any()
                .add(names(Pull::Title))
                .add(names(Pull::HeadRef)),
        )
        .order_by_asc(Pull::MergedAt)
        .order_by_asc(Pull::Id)
        .all(&orm(db))
        .await?;
    let repositories: HashMap<String, String> = merge_repositories::Entity::find()
        .select_only()
        .columns([
            merge_repositories::Column::Id,
            merge_repositories::Column::FullName,
        ])
        .filter(
            merge_repositories::Column::Id.is_in(pulls.iter().map(|p| p.repository_id.as_str())),
        )
        .filter(merge_repositories::Column::DeletedAt.is_null())
        .into_tuple::<(String, String)>()
        .all(&orm(db))
        .await?
        .into_iter()
        .collect();
    let mut found: HashMap<i64, Vec<Value>> = HashMap::new();
    for pull in pulls {
        // As in WeldMerge's own list: not from a repository that was removed.
        let Some(repository) = repositories.get(&pull.repository_id) else {
            continue;
        };
        let mut mentioned = task_numbers(&pull.title);
        mentioned.extend(task_numbers(pull.head_ref.as_deref().unwrap_or_default()));
        let row = json!({
            "id": pull.id,
            "number": pull.number,
            "title": pull.title,
            "url": pull.url,
            "repository": repository,
            "mergedAt": pull.merged_at.map(weldsuite_events::iso_timestamp),
        });
        for number in mentioned.intersection(numbers) {
            found.entry(*number).or_default().push(row.clone());
        }
    }
    Ok(found)
}

async fn detail(caller: Caller, Path(id): Path<String>) -> Response {
    reply(detail_of(&caller, &id).await, "Failed to fetch the release")
}

async fn detail_of(caller: &Caller, id: &str) -> Reply {
    let db = &caller.db;
    let release = readable(caller, id).await?;
    let items = tasks::Entity::find()
        .filter(Task::ReleaseId.eq(id))
        .filter(is_item())
        .order_by_asc(Task::Number)
        .order_by_asc(Task::Id)
        .all(&orm(db))
        .await?;
    let reads_pulls = caller.can(MERGE_PULL_REQUESTS_READ);
    let numbers: HashSet<i64> = items
        .iter()
        .filter_map(|item| item.number.map(i64::from))
        .collect();
    let mut pulls = if reads_pulls {
        pull_requests(db, &numbers).await?
    } else {
        HashMap::new()
    };
    let mut progress = Progress::default();
    let mut rows = Vec::with_capacity(items.len());
    for item in items {
        progress.add(&item.status, i64::from(item.story_points.unwrap_or(0)));
        let merged = item
            .number
            .and_then(|number| pulls.remove(&i64::from(number)))
            .unwrap_or_default();
        rows.push(json!({
            "id": item.id,
            "number": item.number,
            "title": item.title,
            "type": item.type_,
            "status": item.status,
            "storyPoints": item.story_points,
            "pullRequests": merged,
        }));
    }
    let mut row = answer(release, progress)?;
    row["items"] = Value::Array(rows);
    Ok(Data(row).into_response())
}

// ── POST /, PATCH /:id ──────────────────────────────────────────────────────

fn read_date(text: &str) -> Option<Date> {
    let format = time::macros::format_description!("[year]-[month]-[day]");
    Date::parse(text, format).ok()
}

/// `{ projectId, name, description?, targetDate? }`, or for an edit any of
/// them but the project, and the notes. Strict.
fn read_release(issues: &mut Issues, body: &Value, editing: bool) -> Option<Map<String, Value>> {
    let fields = issues.object(body)?;
    let mut o = Obj::new(issues, fields);
    let needed = if editing {
        Presence::Optional
    } else {
        Presence::Required
    };
    o.text("name", needed, Text::trimmed(Some(1), Some(120)));
    o.text(
        "description",
        Presence::Nullish,
        Text::length(None, Some(5_000)),
    );
    o.text("targetDate", Presence::Nullish, Text::default());
    if editing {
        o.text("releaseNotes", Presence::Nullish, NOTES);
    } else {
        o.text(
            "projectId",
            Presence::Required,
            Text::length(Some(1), Some(255)),
        );
    }
    let Value::Object(out) = o.finish() else {
        return None;
    };
    if let Some(day) = out.get("targetDate").and_then(Value::as_str)
        && read_date(day).is_none()
    {
        issues.custom("targetDate", INVALID_DATE);
    }
    Some(out)
}

/// A nullable text of the body: `None` when it isn't there.
#[allow(clippy::option_option)] // absent, cleared or set, as the routes decide
fn sent(body: &Map<String, Value>, key: &str) -> Option<Option<String>> {
    body.get(key).map(|value| {
        value
            .as_str()
            .filter(|text| !text.trim().is_empty())
            .map(str::to_owned)
    })
}

/// Another live release of the project has this name, whatever its case.
async fn name_taken(
    db: &PgPool,
    project_id: &str,
    name: &str,
    except: Option<&str>,
) -> Result<bool, DbErr> {
    let mut query = project_releases::Entity::find()
        .select_only()
        .column(Column::Id)
        .filter(Column::ProjectId.eq(project_id))
        .filter(Column::DeletedAt.is_null())
        .filter(sea_orm::ExprTrait::eq(
            Expr::from(Func::lower(Expr::col(Column::Name))),
            Expr::from(Func::lower(Expr::val(name))),
        ));
    if let Some(id) = except {
        query = query.filter(Column::Id.ne(id));
    }
    Ok(query.into_tuple::<String>().one(&orm(db)).await?.is_some())
}

async fn create(State(state): State<FlowState>, caller: Caller, body: Bytes) -> Response {
    reply(
        create_release(&state, &caller, &body).await,
        "Failed to create the release",
    )
}

async fn create_release(state: &FlowState, caller: &Caller, body: &Bytes) -> Reply {
    let db = &caller.db;
    let input = parse_body(body, |issues, body| read_release(issues, body, false))?;
    let text = |key: &str| input.get(key).and_then(Value::as_str).unwrap_or_default();
    let (project_id, name) = (text("projectId"), text("name"));
    if !caller.can_write(project_id).await? {
        return Err(Refusal::forbidden(PROJECT_WRITE_DENIED));
    }
    let live: Option<String> = projects::Entity::find_by_id(project_id)
        .select_only()
        .column(projects::Column::Id)
        .filter(projects::Column::DeletedAt.is_null())
        .into_tuple()
        .one(&orm(db))
        .await?;
    if live.is_none() {
        return Err(Refusal::not_found("Project", project_id));
    }
    if name_taken(db, project_id, name, None).await? {
        return Err(Refusal::conflict(NAME_TAKEN));
    }
    let id = generate_id("rel");
    let at = instant(caller);
    project_releases::Entity::insert(project_releases::ActiveModel {
        id: Set(id.clone()),
        project_id: Set(project_id.to_owned()),
        name: Set(name.to_owned()),
        description: Set(sent(&input, "description").flatten()),
        status: Set(PLANNED.to_owned()),
        target_date: Set(sent(&input, "targetDate")
            .flatten()
            .as_deref()
            .and_then(read_date)),
        created_by: Set(caller.user_id.clone()),
        created_at: Set(at),
        updated_at: Set(at),
        ..Default::default()
    })
    .exec_without_returning(&orm(db))
    .await?;
    let (release, row) = current(db, &id).await?;
    caller.publish(state, PROJECT_RELEASE_CREATED, &id, &event(&release));
    Ok(Created(row).into_response())
}

async fn update(
    State(state): State<FlowState>,
    caller: Caller,
    Path(id): Path<String>,
    body: Bytes,
) -> Response {
    reply(
        update_release(&state, &caller, &id, &body).await,
        "Failed to update the release",
    )
}

async fn update_release(state: &FlowState, caller: &Caller, id: &str, body: &Bytes) -> Reply {
    let db = &caller.db;
    let release = writable(caller, id).await?;
    let input = parse_body(body, |issues, body| read_release(issues, body, true))?;
    let mut write = project_releases::Entity::update_many()
        .col_expr(Column::UpdatedAt, Expr::value(instant(caller)))
        .filter(Column::Id.eq(id))
        .filter(Column::DeletedAt.is_null());
    if let Some(name) = input.get("name").and_then(Value::as_str) {
        if name_taken(db, &release.project_id, name, Some(id)).await? {
            return Err(Refusal::conflict(NAME_TAKEN));
        }
        write = write.col_expr(Column::Name, Expr::value(name));
    }
    if let Some(description) = sent(&input, "description") {
        write = write.col_expr(Column::Description, Expr::value(description));
    }
    if let Some(notes) = sent(&input, "releaseNotes") {
        write = write.col_expr(Column::ReleaseNotes, Expr::value(notes));
    }
    if let Some(day) = sent(&input, "targetDate") {
        write = write.col_expr(
            Column::TargetDate,
            Expr::value(day.as_deref().and_then(read_date)),
        );
    }
    write.exec(&orm(db)).await?;
    let (release, row) = current(db, id).await?;
    caller.publish(state, PROJECT_RELEASE_UPDATED, id, &event(&release));
    Ok(Data(row).into_response())
}

// ── DELETE /:id ─────────────────────────────────────────────────────────────

async fn remove(
    State(state): State<FlowState>,
    caller: Caller,
    Path(id): Path<String>,
) -> Response {
    reply(
        remove_release(&state, &caller, &id).await,
        "Failed to delete the release",
    )
}

/// The live tasks that point at the release.
async fn members(db: &PgPool, id: &str) -> Result<Vec<tasks::Model>, DbErr> {
    tasks::Entity::find()
        .filter(Task::ReleaseId.eq(id))
        .filter(Task::DeletedAt.is_null())
        .all(&orm(db))
        .await
}

async fn remove_release(state: &FlowState, caller: &Caller, id: &str) -> Reply {
    let db = &caller.db;
    let release = writable(caller, id).await?;
    let all = members(db, id).await?;
    let ids: Vec<String> = all.iter().map(|task| task.id.clone()).collect();
    let at = instant(caller);
    let tx = orm(db).begin().await?;
    project_releases::Entity::update_many()
        .col_expr(Column::DeletedAt, Expr::value(Some(at)))
        .col_expr(Column::UpdatedAt, Expr::value(at))
        .filter(Column::Id.eq(id))
        .exec(&tx)
        .await?;
    move_items(&tx, id, &ids, None).await?;
    tx.commit().await?;
    caller.publish(state, PROJECT_RELEASE_DELETED, id, &event(&release));
    publish_moves(state, caller, "releaseId", &all, &ids, None);
    Ok(NoContent.into_response())
}

/// Point `ids` at another release, or at none.
async fn move_items(
    tx: &impl sea_orm::ConnectionTrait,
    from: &str,
    ids: &[String],
    to: Option<&str>,
) -> Result<(), DbErr> {
    if ids.is_empty() {
        return Ok(());
    }
    tasks::Entity::update_many()
        .col_expr(Task::ReleaseId, Expr::value(to.map(str::to_owned)))
        .col_expr(Task::UpdatedAt, Expr::value(utc_now()))
        .filter(Task::Id.is_in(ids.iter().map(String::as_str)))
        .filter(Task::ReleaseId.eq(from))
        .exec(tx)
        .await?;
    Ok(())
}

// ── POST /:id/release, /:id/reopen ──────────────────────────────────────────

/// `{ releaseNotes?, moveUnfinishedTo? }`: `moveUnfinishedTo` is another
/// planned release or `null` (no release); without it they stay. Strict.
fn read_out(issues: &mut Issues, body: &Value) -> Option<Map<String, Value>> {
    let fields = issues.object(body)?;
    let mut o = Obj::new(issues, fields);
    o.text("releaseNotes", Presence::Nullish, NOTES).text(
        "moveUnfinishedTo",
        Presence::Nullish,
        Text::length(Some(1), Some(30)),
    );
    match o.finish() {
        Value::Object(out) => Some(out),
        _ => None,
    }
}

async fn release(
    State(state): State<FlowState>,
    caller: Caller,
    Path(id): Path<String>,
    body: Bytes,
) -> Response {
    reply(
        put_out(&state, &caller, &id, &body).await,
        "Failed to release",
    )
}

async fn put_out(state: &FlowState, caller: &Caller, id: &str, body: &Bytes) -> Reply {
    let db = &caller.db;
    let release = writable(caller, id).await?;
    let input = parse_body(body, read_out)?;
    if release.status == RELEASED {
        return Err(Refusal::conflict(ALREADY_RELEASED));
    }
    let target = sent(&input, "moveUnfinishedTo");
    if let Some(Some(to)) = &target {
        let planned = project_releases::Entity::find_by_id(to.as_str())
            .filter(Column::ProjectId.eq(release.project_id.as_str()))
            .filter(Column::Status.eq(PLANNED))
            .filter(Column::Id.ne(id))
            .filter(Column::DeletedAt.is_null())
            .one(&orm(db))
            .await?;
        if planned.is_none() {
            return Err(Refusal::bad_request(TARGET_INVALID));
        }
    }
    let all = if target.is_some() {
        members(db, id).await?
    } else {
        Vec::new()
    };
    let unfinished: Vec<String> = all
        .iter()
        .filter(|task| is_unfinished(&task.status))
        .map(|task| task.id.clone())
        .collect();
    let to = target.flatten();
    let at = instant(caller);
    let tx = orm(db).begin().await?;
    let mut write = project_releases::Entity::update_many()
        .col_expr(Column::Status, Expr::value(RELEASED))
        .col_expr(Column::ReleasedAt, Expr::value(Some(at)))
        .col_expr(Column::ReleasedBy, Expr::value(caller.user()))
        .col_expr(Column::UpdatedAt, Expr::value(at))
        .filter(Column::Id.eq(id))
        .filter(Column::Status.eq(PLANNED))
        .filter(Column::DeletedAt.is_null());
    if let Some(notes) = sent(&input, "releaseNotes") {
        write = write.col_expr(Column::ReleaseNotes, Expr::value(notes));
    }
    if write.exec(&tx).await?.rows_affected == 0 {
        return Err(Refusal::conflict(ALREADY_RELEASED));
    }
    move_items(&tx, id, &unfinished, to.as_deref()).await?;
    tx.commit().await?;
    let (release, row) = current(db, id).await?;
    let data = event(&release);
    caller.publish(state, PROJECT_RELEASE_UPDATED, id, &data);
    caller.publish(state, PROJECT_RELEASE_RELEASED, id, &data);
    publish_moves(state, caller, "releaseId", &all, &unfinished, to.as_deref());
    Ok(Data(row).into_response())
}

async fn reopen(
    State(state): State<FlowState>,
    caller: Caller,
    Path(id): Path<String>,
) -> Response {
    reply(
        async {
            let db = &caller.db;
            let release = writable(&caller, &id).await?;
            if release.status != RELEASED {
                return Err(Refusal::conflict(NOT_RELEASED));
            }
            project_releases::Entity::update_many()
                .col_expr(Column::Status, Expr::value(PLANNED))
                .col_expr(
                    Column::ReleasedAt,
                    Expr::value(Option::<OffsetDateTime>::None),
                )
                .col_expr(Column::ReleasedBy, Expr::value(Option::<String>::None))
                .col_expr(Column::UpdatedAt, Expr::value(instant(&caller)))
                .filter(Column::Id.eq(id.as_str()))
                .exec(&orm(db))
                .await?;
            let (release, row) = current(db, &id).await?;
            caller.publish(&state, PROJECT_RELEASE_UPDATED, &id, &event(&release));
            Ok(Data(row).into_response())
        }
        .await,
        "Failed to reopen the release",
    )
}
