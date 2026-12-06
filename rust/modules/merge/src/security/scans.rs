//! Starting scans ([`enqueue`]: the caps, the rate limit, "latest wins", the
//! scan row and its job) and the routes: `GET /security/scans`,
//! `GET /security/scans/:id`, `POST /repositories/:id/scans` (*Scan now*).
//!
//! Owner: agent C (merge backend core). [`enqueue`]'s signature is shared
//! with agent D's triggers: keep it.

use std::sync::Arc;

use axum::Router;
use axum::extract::{Path, RawQuery, State};
use axum::response::{IntoResponse, Response};
use axum::routing::{get, post};
use http::StatusCode;
use sea_orm::sea_query::Expr;
use sea_orm::{
    ActiveValue::Set, ColumnTrait, DbErr, EntityTrait, PaginatorTrait, QueryFilter, QueryOrder,
    QuerySelect,
};
use serde_json::{Value, json};
use time::OffsetDateTime;
use weldsuite_catalogs::permission_keys::{MERGE_SECURITY_MANAGE, MERGE_SECURITY_READ};
use weldsuite_db::{PgPool, orm};
use weldsuite_events::EventContext;
use weldsuite_kit::{ApiError, Data, generate_id};
use weldsuite_permissions::{PermissionGate, PermissionQueries};
use weldsuite_ports::JobRequest;
use weldsuite_schema::tenant::{merge_repositories, merge_scans};

use super::dto::{
    Window, query_choices, query_text, ref_of, repository_ref, repository_refs, scan_dto, window,
};
use super::model::{
    Enqueued, SCAN_JOB, ScanJobPayload, ScanOrder, ScanTrigger, scan_job_key, scan_mode,
    scan_status,
};
use super::persist::Finish;
use super::persist::finish_scan;
use crate::db::{Row, json_row, now_at, opt_text, text};
use crate::repositories::find_repository;
use crate::{
    Answer, Caller, MergeError, MergeState, PendingEvent, Refusal, page, publish, validate_query,
};

/// *Scan now* once per this many seconds per repository.
pub(crate) const MANUAL_COOLDOWN_SECONDS: i64 = 300;

/// The scan statuses a list can filter by.
const STATUSES: [&str; 7] = [
    scan_status::QUEUED,
    scan_status::RUNNING,
    scan_status::SUCCEEDED,
    scan_status::PARTIAL,
    scan_status::FAILED,
    scan_status::SKIPPED,
    scan_status::CANCELED,
];

/// This part's routes, relative to `/api/merge`.
pub(crate) fn routes<Q>(gate: &Arc<PermissionGate<Q>>) -> Router<MergeState>
where
    Q: PermissionQueries + 'static,
{
    let read = || gate.require([MERGE_SECURITY_READ]);
    let manage = || gate.require([MERGE_SECURITY_MANAGE]);
    Router::new()
        .route("/security/scans", get(list).route_layer(read()))
        .route("/security/scans/{id}", get(detail).route_layer(read()))
        .route(
            "/repositories/{id}/scans",
            post(scan_now).route_layer(manage()),
        )
}

// ── Pure rules ──────────────────────────────────────────────────────────────

/// Seconds until *Scan now* may run again, from the repository's last manual
/// scan.
pub(crate) fn manual_retry_after(last: Option<OffsetDateTime>, now: OffsetDateTime) -> Option<i64> {
    let elapsed = (now - last?).whole_seconds();
    (elapsed < MANUAL_COOLDOWN_SECONDS).then(|| (MANUAL_COOLDOWN_SECONDS - elapsed).max(1))
}

/// Whether a repository has used its scans for the hour.
pub(crate) fn over_hourly_cap(scans_in_the_last_hour: u64, cap: u32) -> bool {
    scans_in_the_last_hour >= u64::from(cap)
}

/// `merge_scan.<action>`: the scan's identity and outcome, no code.
pub(crate) fn scan_event(action: &'static str, scan: &Row) -> PendingEvent {
    let col = |key: &str| scan.get(key).cloned().unwrap_or(Value::Null);
    PendingEvent::new(
        "merge_scan",
        action,
        text(scan, "id"),
        json!({
            "id": col("id"),
            "repositoryId": col("repositoryId"),
            "pullRequestId": col("pullRequestId"),
            "trigger": col("trigger"),
            "mode": col("mode"),
            "status": col("status"),
            "commitSha": col("commitSha"),
            "conclusion": col("conclusion"),
            "errorCode": col("errorCode"),
            "counts": col("counts"),
        }),
    )
}

// ── Starting a scan ─────────────────────────────────────────────────────────

/// The newest manual scan's time.
async fn last_manual_scan(
    db: &PgPool,
    repository_id: &str,
) -> Result<Option<OffsetDateTime>, DbErr> {
    use merge_scans::Column;
    let created: Option<OffsetDateTime> = merge_scans::Entity::find()
        .select_only()
        .column(Column::CreatedAt)
        .filter(Column::RepositoryId.eq(repository_id))
        .filter(Column::Trigger.eq(ScanTrigger::Manual.as_str()))
        .filter(Column::Status.ne(scan_status::SKIPPED))
        .filter(Column::DeletedAt.is_null())
        .order_by_desc(Column::CreatedAt)
        .into_tuple()
        .one(&orm(db))
        .await?;
    Ok(created)
}

/// Scans started for the repository in the last hour (rematches and skipped
/// ones don't count).
async fn scans_in_the_last_hour(
    db: &PgPool,
    repository_id: &str,
    now: OffsetDateTime,
) -> Result<u64, DbErr> {
    use merge_scans::Column;
    merge_scans::Entity::find()
        .filter(Column::RepositoryId.eq(repository_id))
        .filter(Column::CreatedAt.gt(now - time::Duration::hours(1)))
        .filter(Column::Trigger.ne(ScanTrigger::Rematch.as_str()))
        .filter(Column::Status.ne(scan_status::SKIPPED))
        .filter(Column::DeletedAt.is_null())
        .count(&orm(db))
        .await
}

/// A scan of the same repository, trigger and commit (or pull request) that
/// has not failed: starting it again does nothing.
async fn existing_scan(db: &PgPool, order: &ScanOrder) -> Result<Option<String>, DbErr> {
    use merge_scans::Column;
    let mut query = merge_scans::Entity::find()
        .select_only()
        .column(Column::Id)
        .filter(Column::RepositoryId.eq(order.repository_id.as_str()))
        .filter(Column::Trigger.eq(order.trigger.as_str()))
        .filter(Column::Status.is_not_in([
            scan_status::FAILED,
            scan_status::CANCELED,
            scan_status::SKIPPED,
        ]))
        .filter(Column::DeletedAt.is_null());
    match &order.commit_sha {
        Some(sha) => {
            query = query.filter(Column::CommitSha.eq(sha.as_str()));
            if let Some(pull_request) = &order.pull_request_id {
                query = query.filter(Column::PullRequestId.eq(pull_request.as_str()));
            }
        }
        // A scan whose commit the job resolves: only one at a time.
        None => {
            query = query.filter(Column::Status.is_in([scan_status::QUEUED, scan_status::RUNNING]));
        }
    }
    query
        .order_by_desc(Column::CreatedAt)
        .into_tuple()
        .one(&orm(db))
        .await
}

/// "Latest wins": older queued scans of the same branch (or pull request)
/// end as skipped.
async fn supersede_older(
    db: &PgPool,
    order: &ScanOrder,
    now: OffsetDateTime,
) -> Result<Vec<String>, DbErr> {
    use merge_scans::Column;
    if !matches!(order.trigger, ScanTrigger::Push | ScanTrigger::PullRequest) {
        return Ok(Vec::new());
    }
    let mut query = merge_scans::Entity::find()
        .select_only()
        .column(Column::Id)
        .filter(Column::RepositoryId.eq(order.repository_id.as_str()))
        .filter(Column::Trigger.eq(order.trigger.as_str()))
        .filter(Column::Status.eq(scan_status::QUEUED))
        .filter(Column::DeletedAt.is_null());
    if let Some(pull_request) = &order.pull_request_id {
        query = query.filter(Column::PullRequestId.eq(pull_request.as_str()));
    }
    let ids: Vec<String> = query.into_tuple().all(&orm(db)).await?;
    if ids.is_empty() {
        return Ok(ids);
    }
    merge_scans::Entity::update_many()
        .col_expr(Column::Status, Expr::value(scan_status::SKIPPED))
        .col_expr(Column::ErrorCode, Expr::value("superseded"))
        .col_expr(
            Column::ErrorMessage,
            Expr::value("A newer commit was pushed before this scan started"),
        )
        .col_expr(Column::FinishedAt, Expr::value(now))
        .col_expr(Column::UpdatedAt, Expr::value(now))
        .filter(Column::Id.is_in(ids.iter().cloned()))
        .filter(Column::Status.eq(scan_status::QUEUED))
        .exec(&orm(db))
        .await?;
    Ok(ids)
}

/// Starts a scan: checks that scanning is on for the repository and
/// available on the install, the per-repository rate limit, writes the
/// `queued` scan row, publishes `merge_scan.created` and starts `merge.scan`
/// under its job key. A later push to the same branch ends older queued
/// scans as `skipped` (latest wins).
pub(crate) async fn enqueue(
    state: &MergeState,
    db: &PgPool,
    workspace_id: &str,
    events: &EventContext,
    order: ScanOrder,
) -> Result<Enqueued, MergeError> {
    let Some(security) = &state.security else {
        return Ok(Enqueued::Skipped("unavailable"));
    };
    if !security.flag_on(workspace_id).await {
        return Ok(Enqueued::Skipped("flag_off"));
    }
    let Some(repository) = find_repository(db, &order.repository_id).await? else {
        return Ok(Enqueued::Skipped("repository_missing"));
    };
    if !repository
        .get("securityScan")
        .and_then(Value::as_bool)
        .unwrap_or(false)
    {
        return Ok(Enqueued::Skipped("scanning_off"));
    }
    let (_, now) = now_at();
    if order.trigger == ScanTrigger::PullRequest && !super::policy::Policy::load(db).await?.pr_scans
    {
        return Ok(Enqueued::Skipped("pr_scans_off"));
    }
    if order.trigger == ScanTrigger::Manual
        && manual_retry_after(last_manual_scan(db, &order.repository_id).await?, now).is_some()
    {
        return Ok(Enqueued::Skipped("rate_limited"));
    }
    if let Some(existing) = existing_scan(db, &order).await? {
        return Ok(Enqueued::Duplicate(existing));
    }
    if over_hourly_cap(
        scans_in_the_last_hour(db, &order.repository_id, now).await?,
        security.limits.max_scans_per_repository_hour,
    ) {
        return Ok(Enqueued::Skipped("rate_limited"));
    }
    let superseded = supersede_older(db, &order, now).await?;
    let id = generate_id("msc");
    let mode = if order.trigger == ScanTrigger::Rematch {
        scan_mode::REMATCH
    } else {
        scan_mode::FULL
    };
    let row = merge_scans::Entity::insert(merge_scans::ActiveModel {
        id: Set(id.clone()),
        repository_id: Set(order.repository_id.clone()),
        pull_request_id: Set(order.pull_request_id.clone()),
        ref_: Set(order.git_ref.clone()),
        commit_sha: Set(order.commit_sha.clone()),
        base_sha: Set(order.base_sha.clone()),
        trigger: Set(order.trigger.as_str().to_owned()),
        mode: Set(mode.to_owned()),
        requested_by_user_id: Set(order.requested_by_user_id.clone()),
        status: Set(scan_status::QUEUED.to_owned()),
        scanners: Set(json!({})),
        counts: Set(json!({})),
        notes: Set(json!({})),
        queued_at: Set(now),
        created_at: Set(now),
        updated_at: Set(now),
        ..Default::default()
    })
    .exec_with_returning(&orm(db))
    .await?;
    let row = json_row(serde_json::to_value(row))?;
    let mut pending = vec![scan_event("created", &row)];
    let _ = superseded;
    let key = scan_job_key(
        &order.repository_id,
        order.commit_sha.as_deref().unwrap_or(&id),
        order.trigger,
    );
    let payload = ScanJobPayload {
        workspace_id: workspace_id.to_owned(),
        scan_id: id.clone(),
    };
    let started = match JobRequest::new(SCAN_JOB, key, &payload) {
        Ok(request) => security.jobs.start_boxed(request).await,
        Err(error) => Err(error),
    };
    if let Err(error) = started {
        let failed = Finish {
            status: scan_status::FAILED,
            error_code: Some("job_start_failed".to_owned()),
            error_message: Some(error.to_string()),
            ..Finish::default()
        };
        finish_scan(db, &id, failed, now).await?;
        return Err(MergeError::Unexpected(format!(
            "merge.scan did not start: {error}"
        )));
    }
    publish(state, events, std::mem::take(&mut pending));
    Ok(Enqueued::Started(id))
}

// ── Turning scanning on ─────────────────────────────────────────────────────

/// Why a repository could not be switched on.
#[derive(Debug)]
pub(crate) enum TurnOnError {
    /// This install has no scanning (503 `SCANNING_UNAVAILABLE`).
    Unavailable,
    /// The workspace scans as many repositories as it may (409
    /// `SECURITY_REPOSITORY_LIMIT`).
    LimitReached(u32),
    Failed(MergeError),
}

impl From<DbErr> for TurnOnError {
    fn from(error: DbErr) -> Self {
        Self::Failed(error.into())
    }
}

impl From<MergeError> for TurnOnError {
    fn from(error: MergeError) -> Self {
        Self::Failed(error)
    }
}

/// How many repositories the workspace scans.
pub(crate) async fn scanned_repositories(db: &PgPool) -> Result<u64, DbErr> {
    merge_repositories::Entity::find()
        .filter(merge_repositories::Column::SecurityScan.eq(true))
        .filter(merge_repositories::Column::DeletedAt.is_null())
        .count(&orm(db))
        .await
}

/// Turns scanning on for a repository: the repository cap, the provider's
/// push hook, the flag, an `enabled` scan of the default branch, and the due
/// index (the next rematch in 24 hours). Answers the repository row as it is
/// now. Already on: nothing changes.
pub(crate) async fn turn_on(
    state: &MergeState,
    caller: &Caller,
    repository: &Row,
) -> Result<Row, TurnOnError> {
    let Some(security) = &state.security else {
        return Err(TurnOnError::Unavailable);
    };
    let db = &caller.db;
    let id = text(repository, "id");
    if repository
        .get("securityScan")
        .and_then(Value::as_bool)
        .unwrap_or(false)
    {
        return Ok(repository.clone());
    }
    let max = security.limits.max_repositories;
    if scanned_repositories(db).await? >= u64::from(max) {
        return Err(TurnOnError::LimitReached(max));
    }
    super::triggers::ensure_push_hook(state, &caller.overrides, db, repository).await?;
    let (_, now) = now_at();
    let rows = merge_repositories::Entity::update_many()
        .col_expr(merge_repositories::Column::SecurityScan, Expr::value(true))
        .col_expr(merge_repositories::Column::UpdatedAt, Expr::value(now))
        .filter(merge_repositories::Column::Id.eq(id))
        .exec_with_returning(&orm(db))
        .await?;
    let Some(updated) = rows.into_iter().next() else {
        return Err(DbErr::RecordNotFound("merge_repositories".to_owned()).into());
    };
    let updated = json_row(serde_json::to_value(updated))?;
    let branch = opt_text(&updated, "defaultBranch");
    let outcome = enqueue(
        state,
        db,
        &caller.workspace_id,
        &caller.events,
        ScanOrder {
            repository_id: id.to_owned(),
            trigger: ScanTrigger::Enabled,
            pull_request_id: None,
            git_ref: branch,
            commit_sha: None,
            base_sha: None,
            requested_by_user_id: Some(caller.user_id.clone()),
        },
    )
    .await;
    if let Err(error) = &outcome {
        tracing::warn!(
            ?error,
            repository = id,
            "merge security: the first scan did not start"
        );
    }
    mark_due_in_a_day(state, &caller.overrides, &caller.workspace_id).await;
    Ok(updated)
}

/// Turns scanning off: queued scans of the repository end as skipped.
pub(crate) async fn turn_off(db: &PgPool, repository_id: &str) -> Result<(), DbErr> {
    use merge_scans::Column;
    let (_, now) = now_at();
    merge_scans::Entity::update_many()
        .col_expr(Column::Status, Expr::value(scan_status::SKIPPED))
        .col_expr(Column::ErrorCode, Expr::value("scanning_off"))
        .col_expr(
            Column::ErrorMessage,
            Expr::value("Scanning was turned off before this scan started"),
        )
        .col_expr(Column::FinishedAt, Expr::value(now))
        .col_expr(Column::UpdatedAt, Expr::value(now))
        .filter(Column::RepositoryId.eq(repository_id))
        .filter(Column::Status.eq(scan_status::QUEUED))
        .exec(&orm(db))
        .await?;
    Ok(())
}

/// Makes the workspace due for the daily rematch and rescan sweep no later
/// than a day from now.
pub(crate) async fn mark_due_in_a_day(
    state: &MergeState,
    overrides: &crate::Overrides,
    workspace_id: &str,
) {
    let Some(master) = overrides.master(state) else {
        return;
    };
    weldsuite_db::due_index::mark_due(
        &master,
        super::services::DUE_KIND,
        workspace_id,
        OffsetDateTime::now_utc() + time::Duration::hours(24),
    )
    .await;
}

// ── Routes ──────────────────────────────────────────────────────────────────

fn scan_refusal(code: &str, message: &str, status: StatusCode) -> Refusal {
    ApiError::new(status, code.to_owned(), message).into()
}

async fn dtos(db: &PgPool, rows: &[Row]) -> Result<Vec<Value>, DbErr> {
    let ids: Vec<String> = rows
        .iter()
        .map(|row| text(row, "repositoryId").to_owned())
        .collect();
    let refs = repository_refs(db, &ids).await?;
    Ok(rows
        .iter()
        .map(|row| scan_dto(row, ref_of(&refs, text(row, "repositoryId"))))
        .collect())
}

/// `GET /security/scans`.
async fn list(caller: Caller, RawQuery(query): RawQuery) -> Answer {
    use merge_scans::Column;
    let (repository_id, pull_request_id, statuses, window): (_, _, _, Window) =
        validate_query(query.as_deref(), |issues, fields| {
            (
                query_text(issues, fields, "repositoryId"),
                query_text(issues, fields, "pullRequestId"),
                query_choices(issues, fields, "status", &STATUSES),
                window(issues, fields, 50, 100),
            )
        })?;
    let mut select = merge_scans::Entity::find().filter(Column::DeletedAt.is_null());
    if let Some(repository) = &repository_id {
        select = select.filter(Column::RepositoryId.eq(repository.as_str()));
    }
    if let Some(pull_request) = &pull_request_id {
        select = select.filter(Column::PullRequestId.eq(pull_request.as_str()));
    }
    if let Some(statuses) = statuses {
        select = select.filter(Column::Status.is_in(statuses));
    }
    let fetched = select
        .order_by_desc(Column::CreatedAt)
        .order_by_desc(Column::Id)
        .offset(window.offset)
        .limit(window.limit + 1)
        .all(&orm(&caller.db))
        .await?;
    let cursor = window.next_cursor(fetched.len());
    let has_more = cursor.is_some();
    let rows = fetched
        .into_iter()
        .take(usize::try_from(window.limit).unwrap_or(usize::MAX))
        .map(|row| json_row(serde_json::to_value(row)))
        .collect::<Result<Vec<Row>, DbErr>>()?;
    Ok(page(dtos(&caller.db, &rows).await?, has_more, cursor))
}

pub(crate) async fn find_scan(db: &PgPool, id: &str) -> Result<Option<Row>, DbErr> {
    merge_scans::Entity::find_by_id(id.to_owned())
        .filter(merge_scans::Column::DeletedAt.is_null())
        .one(&orm(db))
        .await?
        .map(|row| json_row(serde_json::to_value(row)))
        .transpose()
}

/// `GET /security/scans/:id`.
async fn detail(caller: Caller, Path(id): Path<String>) -> Answer {
    let Some(row) = find_scan(&caller.db, &id).await? else {
        return Err(Refusal::not_found("Scan", Some(&id)));
    };
    let scan = dtos(&caller.db, std::slice::from_ref(&row))
        .await?
        .into_iter()
        .next()
        .unwrap_or(Value::Null);
    Ok(Data(scan).into_response())
}

/// `POST /repositories/:id/scans`: *Scan now*.
async fn scan_now(
    State(state): State<MergeState>,
    caller: Caller,
    Path(id): Path<String>,
) -> Answer {
    let db = &caller.db;
    let Some(repository) = find_repository(db, &id).await? else {
        return Err(Refusal::not_found("Repository", Some(&id)));
    };
    if !repository
        .get("securityScan")
        .and_then(Value::as_bool)
        .unwrap_or(false)
    {
        return Err(scan_refusal(
            "SCANNING_OFF",
            "Security scanning is not turned on for this repository",
            StatusCode::CONFLICT,
        ));
    }
    if state.security.is_none() {
        return Err(unavailable());
    }
    let (_, now) = now_at();
    if let Some(seconds) = manual_retry_after(last_manual_scan(db, &id).await?, now) {
        return Err(rate_limited(seconds));
    }
    let outcome = enqueue(
        &state,
        db,
        &caller.workspace_id,
        &caller.events,
        ScanOrder {
            repository_id: id.clone(),
            trigger: ScanTrigger::Manual,
            pull_request_id: None,
            git_ref: opt_text(&repository, "defaultBranch"),
            commit_sha: None,
            base_sha: None,
            requested_by_user_id: Some(caller.user_id.clone()),
        },
    )
    .await?;
    let scan_id = match outcome {
        Enqueued::Started(scan) | Enqueued::Duplicate(scan) => scan,
        Enqueued::Skipped("rate_limited") => return Err(rate_limited(MANUAL_COOLDOWN_SECONDS)),
        Enqueued::Skipped("scanning_off") => {
            return Err(scan_refusal(
                "SCANNING_OFF",
                "Security scanning is not turned on for this repository",
                StatusCode::CONFLICT,
            ));
        }
        Enqueued::Skipped(_) => return Err(unavailable()),
    };
    let Some(row) = find_scan(db, &scan_id).await? else {
        return Err(Refusal::not_found("Scan", Some(&scan_id)));
    };
    let scan = scan_dto(&row, repository_ref(&repository));
    Ok(accepted(&scan))
}

fn accepted(scan: &Value) -> Response {
    (StatusCode::ACCEPTED, axum::Json(json!({ "data": scan }))).into_response()
}

/// 503 `SCANNING_UNAVAILABLE`.
pub(crate) fn unavailable() -> Refusal {
    scan_refusal(
        "SCANNING_UNAVAILABLE",
        "Security scanning is not available on this install",
        StatusCode::SERVICE_UNAVAILABLE,
    )
}

/// 409 `SECURITY_REPOSITORY_LIMIT`: the workspace scans as many repositories
/// as the install allows.
pub(crate) fn limit_reached(max: u32) -> Refusal {
    ApiError::new(
        StatusCode::CONFLICT,
        "SECURITY_REPOSITORY_LIMIT",
        "This workspace scans as many repositories as it may",
    )
    .with_details(json!({ "max": max }))
    .into()
}

fn rate_limited(retry_after_seconds: i64) -> Refusal {
    ApiError::new(
        StatusCode::CONFLICT,
        "SCAN_RATE_LIMITED",
        "A scan of this repository was started recently",
    )
    .with_details(json!({ "retryAfterSeconds": retry_after_seconds }))
    .into()
}

#[cfg(test)]
mod tests {
    use super::*;

    fn at(seconds: i64) -> OffsetDateTime {
        OffsetDateTime::UNIX_EPOCH + time::Duration::seconds(seconds)
    }

    #[test]
    fn scan_now_waits_five_minutes() {
        assert_eq!(manual_retry_after(None, at(1000)), None);
        assert_eq!(manual_retry_after(Some(at(1000)), at(1100)), Some(200));
        assert_eq!(manual_retry_after(Some(at(1000)), at(1299)), Some(1));
        assert_eq!(manual_retry_after(Some(at(1000)), at(1300)), None);
        assert_eq!(manual_retry_after(Some(at(1000)), at(5000)), None);
    }

    #[test]
    fn the_hourly_cap_is_reached_at_the_limit() {
        assert!(!over_hourly_cap(29, 30));
        assert!(over_hourly_cap(30, 30));
        assert!(over_hourly_cap(0, 0));
    }

    #[test]
    fn the_scan_event_carries_no_code() {
        let row = json!({
            "id": "msc_1",
            "repositoryId": "mrp_1",
            "trigger": "push",
            "status": "queued",
            "snippet": "never",
        });
        let event = scan_event("created", &row);
        assert_eq!(event.entity_type, "merge_scan");
        assert_eq!(event.action, "created");
        assert!(event.data.get("snippet").is_none());
        assert_eq!(event.data["trigger"], "push");
    }

    #[test]
    fn the_listed_statuses_are_the_scan_ones() {
        for status in scan_status::FINISHED {
            assert!(STATUSES.contains(&status));
        }
        assert!(STATUSES.contains(&scan_status::QUEUED));
    }
}
