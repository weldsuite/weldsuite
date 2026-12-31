//! `/api/workflows` (`routes/workflows/index.ts`, `services/workflows.ts`):
//! workflow CRUD, status, duplicate, stats, metrics, Test runs and manual
//! runs, behind the WeldConnect activation gate. `POST /generate` ("Generate
//! with AI") is `generate.rs`.

use std::sync::Arc;

use axum::Router;
use axum::body::Bytes;
use axum::extract::{Path, RawQuery, State};
use axum::response::{IntoResponse, Response};
use axum::routing::{get, patch, post};
use http::HeaderMap;
use sea_orm::ActiveValue::Set;
use sea_orm::sea_query::{Asterisk, Expr, Func};
use sea_orm::{
    ColumnTrait, Condition, ConnectionTrait, DbErr, EntityTrait, PaginatorTrait, QueryFilter,
    QueryOrder, QuerySelect,
};
use serde::Serialize;
use serde_json::{Map, Value, json};
use time::PrimitiveDateTime;
use weldsuite_catalogs::entity_events::{WORKFLOW_CREATED, WORKFLOW_DELETED, WORKFLOW_UPDATED};
use weldsuite_catalogs::permission_keys as perm;
use weldsuite_core_domain::plan_counts::{Count, PlanRoom};
use weldsuite_db::{OrmConn, PgPool, orm, utc_now};
use weldsuite_kit::validation::{Field, Presence};
use weldsuite_kit::{ApiError, Created, Data, List, NoContent, Pagination, generate_id};
use weldsuite_permissions::{PermissionGate, PermissionQueries};
use weldsuite_schema::tenant::{
    workflow_executions, workflow_feeds, workflow_integrations, workflow_trigger_index, workflows,
};

use crate::executions::{not_sequence, not_sequence_run, not_test_run};
use crate::js::{next_cursor, page, page_limit, query_param, query_truthy};
use crate::mvp::{
    Issue, SEQUENCE_WORKFLOW_TAG, is_sequence_workflow, validate_integrations, validate_workflow,
    workflow_complete_sources,
};
use crate::schemas::{WorkflowBody, json_list, json_tags, workflow_body};
use crate::sync::{SyncContext, sync_schedules, sync_webhooks, write_trigger_index};
use crate::{Caller, ConnectState, Refusal, internal, validate};

/// `coalesce(tags, '[]'::jsonb) ? tag`: the workflow carries `tag`. The
/// tags are a jsonb array of strings, so containment (`@> '[tag]'`) is the
/// same test, planned as Postgres plans `?` (see
/// [`crate::executions::sequence_tagged`]).
fn has_tag(tag: &str) -> Expr {
    sea_orm::sea_query::extension::postgres::PgExpr::contains(
        Expr::from(Func::coalesce([
            Expr::col((workflows::Entity, workflows::Column::Tags)),
            Expr::val(json!([])),
        ])),
        Expr::val(json!([tag])),
    )
}

/// A `workflows` row as Drizzle reads it (`averageExecutionTime`, a
/// `numeric`, as its text): the entity's JSON.
fn workflow_json(model: workflows::Model) -> Result<Value, DbErr> {
    serde_json::to_value(model).map_err(|error| DbErr::Json(error.to_string()))
}

pub(crate) fn routes<Q: PermissionQueries + 'static>(
    gate: &Arc<PermissionGate<Q>>,
) -> Router<ConnectState> {
    let read = || gate.require([perm::WORKFLOWS_READ]);
    let create = || gate.require([perm::WORKFLOWS_CREATE]);
    let update = || gate.require([perm::WORKFLOWS_UPDATE]);
    let delete = || gate.require([perm::WORKFLOWS_DELETE]);
    Router::new()
        .route("/", get(list).route_layer(read()))
        .route("/", post(create_route).route_layer(create()))
        .route("/stats", get(stats).route_layer(read()))
        .route("/for-chaining", get(for_chaining).route_layer(read()))
        .route(
            "/generate",
            post(crate::generate::generate).route_layer(create()),
        )
        .route("/{id}", get(get_one).route_layer(read()))
        .route(
            "/{id}",
            axum::routing::put(update_route)
                .patch(update_route)
                .route_layer(update()),
        )
        .route(
            "/{id}",
            axum::routing::delete(delete_route).route_layer(delete()),
        )
        .route("/{id}/metrics", get(metrics).route_layer(read()))
        .route("/{id}/status", patch(status_route).route_layer(update()))
        .route("/{id}/duplicate", post(duplicate).route_layer(create()))
        .route("/{id}/test", post(test_run).route_layer(create()))
        .route("/{id}/trigger", post(trigger_run).route_layer(create()))
}

/// `getWorkflow(db, id)`: a live workflow.
pub(crate) async fn get_workflow(db: &PgPool, id: &str) -> Result<Option<Value>, DbErr> {
    workflows::Entity::find_by_id(id.to_owned())
        .filter(workflows::Column::DeletedAt.is_null())
        .one(&orm(db))
        .await?
        .map(workflow_json)
        .transpose()
}

fn split_tags(value: Option<&str>) -> Vec<String> {
    value
        .unwrap_or_default()
        .split(',')
        .map(str::trim)
        .filter(|t| !t.is_empty())
        .map(str::to_owned)
        .collect()
}

/// What follows the row `cursor` in the list, which is on `(updated_at, id)`,
/// newest first. Nothing is left out when that row is gone.
async fn after(db: &impl ConnectionTrait, cursor: &str) -> Result<Condition, DbErr> {
    let at: Option<PrimitiveDateTime> = workflows::Entity::find_by_id(cursor)
        .select_only()
        .column(workflows::Column::UpdatedAt)
        .into_tuple()
        .one(db)
        .await?;
    Ok(at.map_or_else(Condition::all, |at| {
        Condition::any()
            .add(workflows::Column::UpdatedAt.lt(at))
            .add(
                Condition::all()
                    .add(workflows::Column::UpdatedAt.eq(at))
                    .add(workflows::Column::Id.lt(cursor)),
            )
    }))
}

async fn list(caller: Caller, RawQuery(query): RawQuery) -> Response {
    let query = query.as_deref();
    let limit = page_limit(query, 25, 100);
    let search = query_truthy(query, "search").map(|s| weldsuite_kit::contains_pattern(&s));
    let status = query_truthy(query, "status");
    let folder = query_truthy(query, "folderId");
    let tags = split_tags(query_param(query, "tags").as_deref());
    let exclude = split_tags(query_param(query, "excludeTags").as_deref());
    let cursor = query_truthy(query, "cursor");
    // Live, the search on name or description, the status and folder, every
    // tag in `tags` and none in `excludeTags`.
    let mut filter = Condition::all().add(workflows::Column::DeletedAt.is_null());
    if let Some(search) = &search {
        filter = filter.add(
            Condition::any()
                .add(workflows::Column::Name.ilike(search))
                .add(workflows::Column::Description.ilike(search)),
        );
    }
    if let Some(status) = &status {
        filter = filter.add(workflows::Column::Status.eq(status));
    }
    if let Some(folder) = &folder {
        filter = filter.add(workflows::Column::FolderId.eq(folder));
    }
    for tag in &tags {
        filter = filter.add(has_tag(tag));
    }
    for tag in &exclude {
        filter = filter.add(Condition::all().add(has_tag(tag)).not());
    }
    let db = orm(&caller.db);
    let mut rows = workflows::Entity::find().filter(filter.clone());
    if let Some(cursor) = &cursor {
        rows = match after(&db, cursor).await {
            Ok(after) => rows.filter(after),
            Err(error) => return internal(&error, "Failed to list workflows"),
        };
    }
    let rows = rows
        .order_by_desc(workflows::Column::UpdatedAt)
        .order_by_desc(workflows::Column::Id)
        .limit(u64::try_from(limit + 1).unwrap_or(0))
        .all(&db)
        .await
        .and_then(|rows| {
            rows.into_iter()
                .map(workflow_json)
                .collect::<Result<Vec<_>, _>>()
        });
    let count = workflows::Entity::find().filter(filter).count(&db).await;
    match (rows, count) {
        (Ok(rows), Ok(count)) => {
            let (data, has_more) = page(rows, limit);
            let cursor = next_cursor(&data, has_more, "id");
            List::new(data, Pagination::new(count, has_more, cursor)).into_response()
        }
        (Err(error), _) | (_, Err(error)) => internal(&error, "Failed to list workflows"),
    }
}

/// `count(*)`, and `count(*) filter (where status = …)` for each status:
/// the rows the case keeps (it is null otherwise).
fn status_counts<E: EntityTrait>(status: E::Column, statuses: [&str; 4]) -> sea_orm::Select<E> {
    let [a, b, c, d] = statuses;
    let count = |s: &str| Expr::from(Func::count(Expr::case(status.eq(s), 1)));
    E::find()
        .select_only()
        .column_as(Expr::from(Func::count(Expr::col(Asterisk))), "total")
        .column_as(count(a), "a")
        .column_as(count(b), "b")
        .column_as(count(c), "c")
        .column_as(count(d), "d")
}

async fn stats(caller: Caller) -> Response {
    let db = orm(&caller.db);
    let counts = status_counts::<workflows::Entity>(
        workflows::Column::Status,
        ["active", "draft", "paused", "archived"],
    )
    .filter(workflows::Column::DeletedAt.is_null())
    .filter(not_sequence())
    .into_tuple::<(i64, i64, i64, i64, i64)>()
    .one(&db)
    .await
    .map(Option::unwrap_or_default);
    let runs = status_counts::<workflow_executions::Entity>(
        workflow_executions::Column::Status,
        ["running", "completed", "failed", "queued"],
    )
    .filter(not_sequence_run())
    .filter(not_test_run())
    .into_tuple::<(i64, i64, i64, i64, i64)>()
    .one(&db)
    .await
    .map(Option::unwrap_or_default);
    match (counts, runs) {
        (Ok((total, active, draft, paused, archived)), Ok((ex_total, running, completed, failed, queued))) => {
            Data(json!({
                "totalWorkflows": total,
                "activeWorkflows": active,
                "draftWorkflows": draft,
                "pausedWorkflows": paused,
                "totalExecutions": ex_total,
                "successfulExecutions": completed,
                "failedExecutions": failed,
                "pendingExecutions": queued + running,
                "workflows": { "total": total, "active": active, "draft": draft, "paused": paused, "archived": archived },
                "executions": { "total": ex_total, "running": running, "completed": completed, "failed": failed, "queued": queued },
            }))
            .into_response()
        }
        (Err(error), _) | (_, Err(error)) => internal(&error, "Failed to get workflow stats"),
    }
}

/// A workflow the "workflow completed" trigger can chain from.
#[derive(Debug, sea_orm::FromQueryResult, Serialize)]
struct Chainable {
    id: String,
    name: String,
    status: String,
}

async fn for_chaining(caller: Caller, RawQuery(query): RawQuery) -> Response {
    let exclude = query_truthy(query.as_deref(), "exclude");
    let mut rows = workflows::Entity::find()
        .select_only()
        .columns([
            workflows::Column::Id,
            workflows::Column::Name,
            workflows::Column::Status,
        ])
        .filter(workflows::Column::DeletedAt.is_null())
        .filter(not_sequence());
    if let Some(exclude) = &exclude {
        rows = rows.filter(workflows::Column::Id.ne(exclude));
    }
    let rows = rows
        .order_by_asc(workflows::Column::Name)
        .into_model::<Chainable>()
        .all(&orm(&caller.db))
        .await;
    match rows {
        Ok(rows) => Data(rows).into_response(),
        Err(error) => internal(&error, "Failed to list workflows for chaining"),
    }
}

async fn get_one(caller: Caller, Path(id): Path<String>) -> Response {
    match get_workflow(&caller.db, &id).await {
        Ok(Some(row)) => Data(row).into_response(),
        Ok(None) => ApiError::not_found("Workflow", Some(&id)).into_response(),
        Err(error) => internal(&error, "Failed to fetch workflow"),
    }
}

async fn metrics(caller: Caller, Path(id): Path<String>) -> Response {
    let found = async {
        let Some(workflow) = get_workflow(&caller.db, &id).await? else {
            return Ok::<_, DbErr>(None);
        };
        let recent = workflow_executions::Entity::find()
            .filter(workflow_executions::Column::WorkflowId.eq(&id))
            .order_by_desc(workflow_executions::Column::StartedAt)
            .limit(10)
            .all(&orm(&caller.db))
            .await?
            .into_iter()
            .map(|run| serde_json::to_value(run).map_err(|error| DbErr::Json(error.to_string())))
            .collect::<Result<Vec<_>, _>>()?;
        let average = workflow["averageExecutionTime"]
            .as_str()
            .and_then(|v| v.parse::<f64>().ok())
            .unwrap_or(0.0);
        Ok(Some(json!({
            "totalExecutions": workflow["executionCount"].as_i64().unwrap_or(0),
            "successCount": workflow["successCount"].as_i64().unwrap_or(0),
            "failureCount": workflow["failureCount"].as_i64().unwrap_or(0),
            "averageExecutionTime": number_json(average),
            "recentExecutions": recent,
        })))
    };
    match found.await {
        Ok(Some(metrics)) => Data(metrics).into_response(),
        Ok(None) => ApiError::not_found("Workflow", Some(&id)).into_response(),
        Err(error) => internal(&error, "Failed to get workflow metrics"),
    }
}

/// A number as JSON the way JavaScript prints it (integral values without
/// a fraction).
fn number_json(value: f64) -> Value {
    if value.fract() == 0.0 && value.abs() < 9_007_199_254_740_992.0 {
        #[allow(clippy::cast_possible_truncation)]
        return json!(value as i64);
    }
    json!(value)
}

/// `rejectUnsupportedActivation(c, workflow, workflowId)`: the 400 when the
/// workflow may not go live.
pub(crate) async fn reject_activation(
    db: &PgPool,
    triggers: Option<&Value>,
    steps: Option<&Value>,
    tags: Option<&Value>,
    workflow_id: Option<&str>,
) -> Result<Option<Response>, DbErr> {
    if is_sequence_workflow(tags) {
        return Ok(None);
    }
    let mut issues = validate_workflow(triggers, steps, workflow_id);
    issues.extend(missing_source_workflows(db, triggers).await?);
    let has_provider_step = crate::js::array(steps).iter().any(|s| {
        s.get("type")
            .and_then(Value::as_str)
            .is_some_and(|t| t.contains('.'))
    });
    if has_provider_step {
        let rows: Vec<(String, String, String)> = workflow_integrations::Entity::find()
            .select_only()
            .columns([
                workflow_integrations::Column::Id,
                workflow_integrations::Column::Type,
                workflow_integrations::Column::Status,
            ])
            .filter(workflow_integrations::Column::DeletedAt.is_null())
            .into_tuple()
            .all(&orm(db))
            .await?;
        issues.extend(validate_integrations(steps, &rows));
    }
    if issues.is_empty() {
        return Ok(None);
    }
    Ok(Some(
        ApiError::bad_request(
            "This workflow cannot be activated: it uses unsupported or incomplete triggers or actions",
        )
        .with_details(json!({
            "reason": "weldconnect_unsupported",
            "issues": issues.iter().map(Issue::to_json).collect::<Vec<_>>(),
        }))
        .into_response(),
    ))
}

/// `findMissingSourceWorkflows(db, triggers)`.
async fn missing_source_workflows(
    db: &PgPool,
    triggers: Option<&Value>,
) -> Result<Vec<Issue>, DbErr> {
    let sources = workflow_complete_sources(triggers);
    if sources.is_empty() {
        return Ok(vec![]);
    }
    let mut ids: Vec<String> = Vec::new();
    for (_, source) in &sources {
        if !ids.contains(source) {
            ids.push(source.clone());
        }
    }
    // `ids` holds at least one source.
    let existing: Vec<String> = workflows::Entity::find()
        .select_only()
        .column(workflows::Column::Id)
        .filter(workflows::Column::Id.is_in(ids))
        .filter(workflows::Column::DeletedAt.is_null())
        .filter(not_sequence())
        .into_tuple()
        .all(&orm(db))
        .await?;
    Ok(sources
        .into_iter()
        .filter(|(_, source)| !existing.contains(source))
        .map(|(trigger_id, _)| Issue {
            code: "unknown_source_workflow",
            trigger_id,
            kind: Some("workflow_complete".into()),
            ..Issue::default()
        })
        .collect())
}

/// `createWorkflow(db, data, userId, scheduleSync, webhookSync)`'s input.
#[derive(Debug, Default)]
pub(crate) struct NewWorkflow {
    pub(crate) name: String,
    pub(crate) description: Option<String>,
    pub(crate) status: String,
    pub(crate) triggers: Value,
    pub(crate) steps: Value,
    pub(crate) settings: Value,
    pub(crate) tags: Value,
    pub(crate) folder_id: Option<String>,
    pub(crate) template_id: Option<String>,
}

/// What a workflow write's transaction fails with: the ORM's error, whether
/// the statement was the ORM's or SQL (`atomically_with` converts from
/// `sqlx::Error`).
pub(crate) struct Rollback(pub(crate) DbErr);

impl From<DbErr> for Rollback {
    fn from(error: DbErr) -> Self {
        Self(error)
    }
}

impl From<sqlx::Error> for Rollback {
    fn from(error: sqlx::Error) -> Self {
        Self(weldsuite_db::orm_error(error))
    }
}

/// The `workflows` row a create or a duplicate inserts: version 1 and no
/// runs yet; the columns it doesn't name keep their defaults.
fn new_row(
    id: &str,
    data: &NewWorkflow,
    created_by: &str,
    stamp: PrimitiveDateTime,
) -> workflows::ActiveModel {
    workflows::ActiveModel {
        id: Set(id.to_owned()),
        name: Set(data.name.clone()),
        description: Set(data.description.clone()),
        status: Set(data.status.clone()),
        triggers: Set(Some(data.triggers.clone())),
        steps: Set(Some(data.steps.clone())),
        settings: Set(Some(data.settings.clone())),
        tags: Set(Some(data.tags.clone())),
        folder_id: Set(data.folder_id.clone()),
        template_id: Set(data.template_id.clone()),
        created_by: Set(Some(created_by.to_owned())),
        version: Set(1),
        execution_count: Set(Some(0)),
        success_count: Set(Some(0)),
        failure_count: Set(Some(0)),
        created_at: Set(stamp),
        updated_at: Set(stamp),
        ..Default::default()
    }
}

/// The new row and its trigger index, in one transaction.
async fn insert_with_index(
    db: &PgPool,
    row: workflows::ActiveModel,
    id: &str,
    triggers: Value,
    active: bool,
) -> Result<(), Rollback> {
    let id = id.to_owned();
    weldsuite_db::atomically_with(db, move |conn| {
        Box::pin(async move {
            workflows::Entity::insert(row)
                .exec_without_returning(&OrmConn::new(&mut *conn))
                .await?;
            write_trigger_index(conn, &id, Some(&triggers), active).await?;
            Ok(())
        })
    })
    .await
}

/// `createWorkflow`: the row and its trigger index in one transaction, then
/// the schedule and webhook syncs.
pub(crate) async fn create_workflow(
    db: &PgPool,
    ctx: &SyncContext,
    data: NewWorkflow,
    user_id: &str,
) -> Result<String, crate::sync::SyncError> {
    let id = generate_id("wf");
    let stamp = utc_now();
    let active = data.status == "active";
    let row = new_row(&id, &data, user_id, stamp);
    insert_with_index(db, row, &id, data.triggers.clone(), active)
        .await
        .map_err(|Rollback(error)| error)?;
    sync_schedules(&orm(db), ctx, &id, None, Some(&data.triggers), active).await?;
    sync_webhooks(db, ctx, &id, None, Some(&data.triggers)).await?;
    Ok(id)
}

/// The fields of an update that were sent (`data[k] !== undefined`), by
/// their camelCase name.
pub(crate) type WorkflowUpdate = Map<String, Value>;

fn field_value<T: serde::Serialize>(field: &Field<T>) -> Option<Value> {
    match field {
        Field::Absent => None,
        Field::Null => Some(Value::Null),
        Field::Set(value) => serde_json::to_value(value).ok(),
    }
}

fn update_of(body: &WorkflowBody) -> WorkflowUpdate {
    let mut out = Map::new();
    let pairs = [
        ("name", field_value(&body.name)),
        ("description", field_value(&body.description)),
        ("status", field_value(&body.status)),
        ("triggers", json_list(&body.triggers)),
        ("steps", json_list(&body.steps)),
        ("settings", field_value(&body.settings)),
        ("tags", json_tags(&body.tags)),
        ("folderId", field_value(&body.folder_id)),
    ];
    for (key, value) in pairs {
        if let Some(value) = value {
            out.insert(key.to_owned(), value);
        }
    }
    out
}

/// `update` on the workflow `id` and its trigger index rewritten, in one
/// transaction.
async fn update_with_index(
    db: &PgPool,
    update: sea_orm::UpdateMany<workflows::Entity>,
    id: &str,
    triggers: Value,
    active: bool,
) -> Result<(), Rollback> {
    let id = id.to_owned();
    weldsuite_db::atomically_with(db, move |conn| {
        Box::pin(async move {
            update
                .filter(workflows::Column::Id.eq(&id))
                .exec(&OrmConn::new(&mut *conn))
                .await?;
            write_trigger_index(conn, &id, Some(&triggers), active).await?;
            Ok(())
        })
    })
    .await
}

/// `updateWorkflow(db, id, data, scheduleSync, webhookSync)`: `false` when
/// the workflow is gone.
pub(crate) async fn update_workflow(
    db: &PgPool,
    ctx: &SyncContext,
    id: &str,
    data: &WorkflowUpdate,
) -> Result<bool, crate::sync::SyncError> {
    let Some(existing) = get_workflow(db, id).await? else {
        return Ok(false);
    };
    let next_status = data
        .get("status")
        .and_then(Value::as_str)
        .or_else(|| existing["status"].as_str())
        .unwrap_or_default()
        .to_owned();
    let next_triggers = data
        .get("triggers")
        .unwrap_or(&existing["triggers"])
        .clone();
    let active = next_status == "active";
    // `updated_at`, and only the fields that were sent.
    let mut update = workflows::Entity::update_many()
        .col_expr(workflows::Column::UpdatedAt, Expr::value(utc_now()));
    for (key, column) in [
        ("name", workflows::Column::Name),
        ("description", workflows::Column::Description),
        ("status", workflows::Column::Status),
        ("folderId", workflows::Column::FolderId),
    ] {
        if let Some(value) = data.get(key) {
            let text = value.as_str().map(str::to_owned);
            update = update.col_expr(column, Expr::value(text));
        }
    }
    for (key, column) in [
        ("triggers", workflows::Column::Triggers),
        ("steps", workflows::Column::Steps),
        ("settings", workflows::Column::Settings),
        ("tags", workflows::Column::Tags),
    ] {
        if let Some(value) = data.get(key) {
            update = update.col_expr(column, Expr::value(value.clone()));
        }
    }
    update_with_index(db, update, id, next_triggers.clone(), active)
        .await
        .map_err(|Rollback(error)| error)?;
    sync_schedules(
        &orm(db),
        ctx,
        id,
        Some(&existing["triggers"]),
        Some(&next_triggers),
        active,
    )
    .await?;
    sync_webhooks(
        db,
        ctx,
        id,
        Some(&existing["triggers"]),
        Some(&next_triggers),
    )
    .await?;
    Ok(true)
}

/// `{ id, name }` / `{ id, name, status }` event data.
fn event(id: &str, name: &Value, status: Option<&Value>) -> Value {
    match status {
        Some(status) => json!({ "id": id, "name": name, "status": status }),
        None => json!({ "id": id, "name": name }),
    }
}

async fn create_route(
    State(state): State<ConnectState>,
    caller: Caller,
    room: PlanRoom,
    headers: HeaderMap,
    body: Bytes,
) -> Response {
    let data = match validate(&headers, &body, |issues, b| workflow_body(issues, b, false)) {
        Ok(data) => data,
        Err(refusal) => return refusal.respond("Failed to create workflow"),
    };
    let status = data
        .status
        .as_set()
        .cloned()
        .unwrap_or_else(|| "draft".into());
    let triggers = json_list(&data.triggers);
    let steps = json_list(&data.steps);
    let tags = json_tags(&data.tags);
    if status == "active" {
        match reject_activation(
            &caller.db,
            triggers.as_ref(),
            steps.as_ref(),
            tags.as_ref(),
            None,
        )
        .await
        {
            Ok(Some(rejection)) => return rejection,
            Ok(None) => {}
            Err(error) => return internal(&error, "Failed to create workflow"),
        }
        if let Err(refused) = room.for_one_more(Count::ActiveWorkflows).await {
            return refused.into_response();
        }
    }
    let ctx = SyncContext::for_caller(&caller, &state);
    let name = data.name.as_set().cloned().unwrap_or_default();
    let settings = data.settings.as_set().cloned();
    let new = NewWorkflow {
        name: name.clone(),
        description: data.description.as_set().cloned(),
        status: if status.is_empty() {
            "draft".into()
        } else {
            status.clone()
        },
        triggers: triggers.clone().unwrap_or_else(|| json!([])),
        steps: steps.clone().unwrap_or_else(|| json!([])),
        settings: settings.clone().unwrap_or_else(|| json!({})),
        tags: tags.unwrap_or_else(|| json!([])),
        folder_id: data.folder_id.as_set().cloned(),
        template_id: None,
    };
    let created = create_workflow(&caller.db, &ctx, new, &caller.user_id).await;
    let id = match created {
        Ok(id) => id,
        Err(error) => return internal(&error, "Failed to create workflow"),
    };
    if status == "active" {
        crate::versions::snapshot_quietly(
            &caller.db,
            crate::versions::Snapshot {
                workflow_id: &id,
                name: &json!(name),
                status: &json!("active"),
                triggers: triggers.as_ref(),
                steps: steps.as_ref(),
                settings: settings.as_ref(),
                created_by: Some(&caller.user_id),
                reason: "activated",
                restored_from: None,
                note: None,
            },
        )
        .await;
    }
    caller.publish(
        &state,
        WORKFLOW_CREATED,
        &id,
        &json!({ "id": id, "name": name }),
    );
    Created(json!({ "id": id })).into_response()
}

/// Refuses switching one more workflow on past the plan's limit.
async fn room_to_activate(room: &PlanRoom) -> Result<(), Refusal> {
    room.for_one_more(Count::ActiveWorkflows)
        .await
        .map_err(|refused| Refusal::from(refused.into_response()))
}

async fn update_route(
    State(state): State<ConnectState>,
    caller: Caller,
    room: PlanRoom,
    Path(id): Path<String>,
    headers: HeaderMap,
    body: Bytes,
) -> Response {
    let data = match validate(&headers, &body, |issues, b| workflow_body(issues, b, true)) {
        Ok(data) => update_of(&data),
        Err(refusal) => return refusal.respond("Failed to update workflow"),
    };
    let result = async {
        let Some(existing) = get_workflow(&caller.db, &id).await? else {
            return Err(Refusal::not_found("Workflow", &id));
        };
        let next_status = data
            .get("status")
            .and_then(Value::as_str)
            .or_else(|| existing["status"].as_str())
            .unwrap_or_default();
        let was_active = existing["status"].as_str() == Some("active");
        let activating = next_status == "active" && !was_active;
        let flow_changed = data.contains_key("triggers") || data.contains_key("steps");
        if next_status == "active" && (activating || flow_changed) {
            let pick = |k: &str| {
                data.get(k)
                    .filter(|v| !v.is_null())
                    .or_else(|| existing.get(k))
            };
            if let Some(rejection) = reject_activation(
                &caller.db,
                pick("triggers"),
                pick("steps"),
                pick("tags"),
                Some(&id),
            )
            .await?
            {
                return Err(rejection.into());
            }
        }
        if activating {
            room_to_activate(&room).await?;
        }
        let ctx = SyncContext::for_caller(&caller, &state);
        if !update_workflow(&caller.db, &ctx, &id, &data)
            .await
            .map_err(sync_refusal)?
        {
            return Err(Refusal::not_found("Workflow", &id));
        }
        let after = get_workflow(&caller.db, &id).await?;
        let content_changed = ["name", "triggers", "steps", "settings"]
            .iter()
            .any(|k| data.contains_key(*k));
        if let Some(after) = &after
            && after["status"].as_str() == Some("active")
            && (activating || content_changed)
        {
            crate::versions::snapshot_quietly(
                &caller.db,
                crate::versions::Snapshot {
                    workflow_id: &id,
                    name: &after["name"],
                    status: &after["status"],
                    triggers: after.get("triggers"),
                    steps: after.get("steps"),
                    settings: after.get("settings"),
                    created_by: Some(&caller.user_id),
                    reason: if activating { "activated" } else { "saved" },
                    restored_from: None,
                    note: None,
                },
            )
            .await;
        }
        let name = after.as_ref().map_or(json!(""), |a| a["name"].clone());
        let status = after.as_ref().map_or(Value::Null, |a| a["status"].clone());
        caller.publish(
            &state,
            WORKFLOW_UPDATED,
            &id,
            &event(&id, &name, Some(&status)),
        );
        Ok(Data(json!({ "id": id })).into_response())
    };
    result
        .await
        .unwrap_or_else(|refusal| refusal.respond("Failed to update workflow"))
}

/// A sync failure as the route's 500.
pub(crate) fn sync_refusal(error: crate::sync::SyncError) -> Refusal {
    match error {
        crate::sync::SyncError::Database(error) => Refusal::from(error),
        crate::sync::SyncError::Registry(error) => {
            tracing::error!(%error, "[connect-api] webhook registry failed");
            Refusal::from(sqlx::Error::Protocol(error.to_string()))
        }
    }
}

impl From<crate::sync::SyncError> for Refusal {
    fn from(error: crate::sync::SyncError) -> Self {
        sync_refusal(error)
    }
}

async fn status_route(
    State(state): State<ConnectState>,
    caller: Caller,
    room: PlanRoom,
    Path(id): Path<String>,
    headers: HeaderMap,
    body: Bytes,
) -> Response {
    let status = match validate(&headers, &body, |issues, b| {
        issues
            .choice(
                b,
                "status",
                Presence::Required,
                &["draft", "active", "paused", "archived"],
            )
            .into_option()
            .unwrap_or_default()
    }) {
        Ok(status) => status,
        Err(refusal) => return refusal.respond("Failed to update workflow status"),
    };
    let result = async {
        let mut activating = false;
        if status == "active" {
            let Some(existing) = get_workflow(&caller.db, &id).await? else {
                return Err(Refusal::not_found("Workflow", &id));
            };
            if let Some(rejection) = reject_activation(
                &caller.db,
                existing.get("triggers"),
                existing.get("steps"),
                existing.get("tags"),
                Some(&id),
            )
            .await?
            {
                return Err(rejection.into());
            }
            activating = existing["status"].as_str() != Some("active");
            if activating {
                room_to_activate(&room).await?;
            }
        }
        let ctx = SyncContext::for_caller(&caller, &state);
        let Some(existing) = get_workflow(&caller.db, &id).await? else {
            return Err(Refusal::not_found("Workflow", &id));
        };
        let active = status == "active";
        let update = workflows::Entity::update_many()
            .col_expr(workflows::Column::Status, Expr::value(status.clone()))
            .col_expr(workflows::Column::UpdatedAt, Expr::value(utc_now()));
        update_with_index(
            &caller.db,
            update,
            &id,
            existing["triggers"].clone(),
            active,
        )
        .await
        .map_err(|Rollback(error)| error)?;
        sync_schedules(
            &orm(&caller.db),
            &ctx,
            &id,
            existing.get("triggers"),
            existing.get("triggers"),
            active,
        )
        .await?;
        // A workflow going live needs an address for each webhook trigger; one
        // duplicated before copies got theirs has none yet.
        if active {
            sync_webhooks(
                &caller.db,
                &ctx,
                &id,
                existing.get("triggers"),
                existing.get("triggers"),
            )
            .await
            .map_err(sync_refusal)?;
        }
        let after = get_workflow(&caller.db, &id).await?;
        if active
            && activating
            && let Some(after) = &after
        {
            crate::versions::snapshot_quietly(
                &caller.db,
                crate::versions::Snapshot {
                    workflow_id: &id,
                    name: &after["name"],
                    status: &after["status"],
                    triggers: after.get("triggers"),
                    steps: after.get("steps"),
                    settings: after.get("settings"),
                    created_by: Some(&caller.user_id),
                    reason: "activated",
                    restored_from: None,
                    note: None,
                },
            )
            .await;
        }
        let name = after.as_ref().map_or(json!(""), |a| a["name"].clone());
        caller.publish(
            &state,
            WORKFLOW_UPDATED,
            &id,
            &event(&id, &name, Some(&json!(status))),
        );
        Ok(Data(json!({ "id": id, "status": status })).into_response())
    };
    result
        .await
        .unwrap_or_else(|refusal| refusal.respond("Failed to update workflow status"))
}

async fn duplicate(
    State(state): State<ConnectState>,
    caller: Caller,
    Path(id): Path<String>,
    body: Bytes,
) -> Response {
    let body: Value = serde_json::from_slice(&body).unwrap_or_else(|_| json!({}));
    let name = body
        .get("name")
        .filter(|n| crate::js::truthy(n))
        .map(|n| crate::js::js_string(Some(n)));
    let result = async {
        let Some(original) = get_workflow(&caller.db, &id).await? else {
            return Err(Refusal::not_found("Workflow", &id));
        };
        let new_id = generate_id("wf");
        let name = name
            .unwrap_or_else(|| format!("{} (Copy)", original["name"].as_str().unwrap_or_default()));
        let or = |key: &str, fallback: Value| match original.get(key) {
            Some(Value::Null) | None => fallback,
            Some(value) => value.clone(),
        };
        let copy = NewWorkflow {
            name: name.clone(),
            description: original["description"].as_str().map(str::to_owned),
            status: "draft".to_owned(),
            triggers: or("triggers", json!([])),
            steps: or("steps", json!([])),
            settings: or("settings", json!({})),
            tags: or("tags", json!([])),
            folder_id: original["folderId"].as_str().map(str::to_owned),
            template_id: None,
        };
        let row = new_row(&new_id, &copy, &caller.user_id, utc_now());
        insert_with_index(&caller.db, row, &new_id, copy.triggers.clone(), false)
            .await
            .map_err(|Rollback(error)| error)?;
        // The copy's webhook triggers get an address of their own.
        let ctx = SyncContext::for_caller(&caller, &state);
        sync_webhooks(&caller.db, &ctx, &new_id, None, Some(&copy.triggers))
            .await
            .map_err(sync_refusal)?;
        let after = get_workflow(&caller.db, &new_id).await?;
        let name = after.as_ref().map_or(json!(""), |a| a["name"].clone());
        let status = after.as_ref().map_or(Value::Null, |a| a["status"].clone());
        caller.publish(
            &state,
            WORKFLOW_CREATED,
            &new_id,
            &event(&new_id, &name, Some(&status)),
        );
        Ok(Created(json!({ "id": new_id })).into_response())
    };
    result
        .await
        .unwrap_or_else(|refusal: Refusal| refusal.respond("Failed to duplicate workflow"))
}

/// `deleteWorkflow(db, id, scheduleSync, webhookSync)`.
pub(crate) async fn delete_workflow(
    db: &PgPool,
    ctx: &SyncContext,
    id: &str,
) -> Result<(), crate::sync::SyncError> {
    // The live row's triggers (`null` when it has none).
    let existing: Option<Value> = workflows::Entity::find_by_id(id.to_owned())
        .select_only()
        .column(workflows::Column::Triggers)
        .filter(workflows::Column::DeletedAt.is_null())
        .into_tuple::<Option<Value>>()
        .one(&orm(db))
        .await?
        .map(Option::unwrap_or_default);
    {
        let id = id.to_owned();
        let stamp = utc_now();
        weldsuite_db::atomically_with(db, move |conn| {
            Box::pin(async move {
                let tx = OrmConn::new(conn);
                workflows::Entity::update_many()
                    .col_expr(workflows::Column::DeletedAt, Expr::value(Some(stamp)))
                    .col_expr(workflows::Column::UpdatedAt, Expr::value(stamp))
                    .filter(workflows::Column::Id.eq(&id))
                    .filter(workflows::Column::DeletedAt.is_null())
                    .exec(&tx)
                    .await?;
                workflow_trigger_index::Entity::delete_many()
                    .filter(workflow_trigger_index::Column::WorkflowId.eq(&id))
                    .exec(&tx)
                    .await?;
                workflow_feeds::Entity::delete_many()
                    .filter(workflow_feeds::Column::WorkflowId.eq(&id))
                    .exec(&tx)
                    .await?;
                Ok::<_, Rollback>(())
            })
        })
        .await
        .map_err(|Rollback(error)| error)?;
    }
    if let Some(triggers) = existing {
        sync_schedules(&orm(db), ctx, id, Some(&triggers), None, false).await?;
        sync_webhooks(db, ctx, id, Some(&triggers), None).await?;
    }
    Ok(())
}

async fn delete_route(
    State(state): State<ConnectState>,
    caller: Caller,
    Path(id): Path<String>,
) -> Response {
    let result = async {
        let Some(existing) = get_workflow(&caller.db, &id).await? else {
            return Err(Refusal::not_found("Workflow", &id));
        };
        let ctx = SyncContext::for_caller(&caller, &state);
        delete_workflow(&caller.db, &ctx, &id).await?;
        caller.publish(
            &state,
            WORKFLOW_DELETED,
            &id,
            &event(&id, &existing["name"], Some(&existing["status"])),
        );
        Ok(NoContent.into_response())
    };
    result
        .await
        .unwrap_or_else(|refusal: Refusal| refusal.respond("Failed to delete workflow"))
}

/// `triggerWorkflowSchema`: `(testData, data, triggerType)`.
fn trigger_body(
    issues: &mut weldsuite_kit::validation::Issues,
    b: &Map<String, Value>,
) -> (Option<Value>, Option<Value>, Option<String>) {
    let record = |issues: &mut weldsuite_kit::validation::Issues, key: &str| {
        issues
            .nested(b, key, Presence::Optional, |_, fields| {
                Value::Object(fields.clone())
            })
            .into_option()
    };
    let test_data = record(issues, "testData");
    let data = record(issues, "data");
    let trigger_type = issues
        .choice(
            b,
            "triggerType",
            Presence::Optional,
            &[
                "manual",
                "schedule",
                "webhook",
                "entity_event",
                "integration_event",
                "api",
                "workflow_complete",
                "feed",
            ],
        )
        .into_option();
    (test_data, data, trigger_type)
}

async fn test_run(
    State(state): State<ConnectState>,
    caller: Caller,
    Path(id): Path<String>,
    headers: HeaderMap,
    body: Bytes,
) -> Response {
    let (test_data, data, trigger_type) = match validate(&headers, &body, trigger_body) {
        Ok(read) => read,
        Err(refusal) => return refusal.respond("Failed to test workflow"),
    };
    let Some(org_id) = caller.org_id.clone() else {
        return ApiError::bad_request("Organization context required").into_response();
    };
    let Some(runs) = caller.overrides.runs(&state) else {
        return ApiError::internal()
            .with_message("Workflow runtime not available")
            .into_response();
    };
    let test_data = test_data.or(data);
    match crate::executions::start_test_run(
        &caller.db,
        runs.as_ref(),
        &org_id,
        &caller.user_id,
        &id,
        test_data,
        trigger_type.as_deref(),
    )
    .await
    {
        Ok(Some(started)) => Data(json!({
            "executionId": started.execution_id,
            "instanceId": started.instance_id,
            "triggerType": started.trigger_type,
            "isTest": true,
        }))
        .into_response(),
        Ok(None) => ApiError::not_found("Workflow", Some(&id)).into_response(),
        Err(error) => internal(&error, "Failed to test workflow"),
    }
}

async fn trigger_run(
    State(state): State<ConnectState>,
    caller: Caller,
    Path(id): Path<String>,
    headers: HeaderMap,
    body: Bytes,
) -> Response {
    let (test_data, data, _) = match validate(&headers, &body, trigger_body) {
        Ok(read) => read,
        Err(refusal) => return refusal.respond("Failed to trigger workflow"),
    };
    let Some(org_id) = caller.org_id.clone() else {
        return ApiError::bad_request("Organization context required").into_response();
    };
    let Some(runs) = caller.overrides.runs(&state) else {
        return ApiError::internal()
            .with_message("Workflow runtime not available")
            .into_response();
    };
    let source = if id.starts_with("hwf_") {
        "helpdesk"
    } else {
        "task"
    };
    let params = json!({
        "workspaceId": org_id,
        "userId": caller.user_id,
        "workflowId": id,
        "triggerType": "manual",
        "triggerData": data.or(test_data).unwrap_or_else(|| json!({})),
        "source": source,
    });
    match runs.create(&params).await {
        Ok(instance) => {
            Data(json!({ "executionId": instance, "instanceId": instance })).into_response()
        }
        Err(error) => internal(&error, "Failed to trigger workflow"),
    }
}

/// The CRM sequence tag, re-exported for the routes that filter on it.
#[allow(dead_code)]
pub(crate) const SEQUENCE_TAG: &str = SEQUENCE_WORKFLOW_TAG;

/// Runs when `WELDSUITE_TEST_TENANT_URL` is set; otherwise it returns early.
#[cfg(test)]
mod page_tests {
    use super::*;

    #[tokio::test]
    #[allow(clippy::disallowed_methods, reason = "test fixtures")]
    async fn the_next_page_follows_the_last_change_not_the_id() {
        let Ok(url) = std::env::var("WELDSUITE_TEST_TENANT_URL") else {
            eprintln!("WELDSUITE_TEST_TENANT_URL not set; skipping");
            return;
        };
        let pool = weldsuite_db::master_pool(&url, 2).expect("tenant pool");
        let base = generate_id("");
        let id = |letter: &str| format!("{letter}{base}");
        // The oldest id changed last; two changed at the same moment.
        for (letter, at) in [
            ("a", "2026-12-04"),
            ("d", "2026-12-03"),
            ("c", "2026-12-02"),
            ("b", "2026-12-02"),
        ] {
            sqlx::query(
                "insert into workflows (id, name, updated_at) values ($1, 'x', $2::timestamp)",
            )
            .bind(id(letter))
            .bind(at)
            .execute(&pool)
            .await
            .expect("row");
        }
        let db = orm(&pool);
        for (cursor, rest) in [("a", "dcb"), ("d", "cb"), ("c", "b"), ("b", "")] {
            let found = workflows::Entity::find()
                .filter(after(&db, &id(cursor)).await.expect("cursor"))
                .filter(workflows::Column::Id.is_in(["a", "b", "c", "d"].map(id)))
                .order_by_desc(workflows::Column::UpdatedAt)
                .order_by_desc(workflows::Column::Id)
                .all(&db)
                .await
                .expect("page");
            let found: String = found.iter().map(|row| &row.id[..1]).collect();
            assert_eq!(found, rest, "after {cursor}");
        }
    }
}
