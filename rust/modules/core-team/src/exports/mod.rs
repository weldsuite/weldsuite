//! An owner's export of all of the workspace's data, in an open format
//! (Settings → Data export; ADR DATA-020's dump format):
//!
//! - `GET /api/workspace-exports`: the workspace's last 20 exports, newest
//!   first. A ready export past its seven days is deleted here when its
//!   cleanup job has not got to it yet.
//! - `POST /api/workspace-exports`: start one ([`EXPORT_JOB`]); 409 while
//!   another is pending or running. Needs a recent sign-in (step-up).
//! - `POST /api/workspace-exports/{id}/download`: a download link valid for
//!   [`LINK_SECONDS`], `/public/workspace-exports/<token>`; step-up again.
//! - `DELETE /api/workspace-exports/{id}`: the export and its files, once it
//!   is no longer running.
//! - `GET /public/workspace-exports/{token}`: the ZIP, streamed while it is
//!   written ([`weldsuite_dump::archive`]). The signed token is the
//!   credential; the browser follows it without the session.
//!
//! Only the workspace's owner (the tenant `workspace_members` role) may do
//! any of it: the export holds every member's data. In a workspace of
//! private people (Duo, Family) the owner may not read the others' private
//! files, so there an export only starts while nobody else has been a member. The job ([`job`]) dumps
//! the tenant database and the workspace's master rows into the private
//! bucket under `workspace-exports/<workspace id>/<export id>/` and lists the
//! workspace's files without copying them. The owner gets an email when it
//! is ready or has failed; [`CLEANUP_JOB`] deletes it [`RETENTION`] later.

mod job;
mod token;

use std::sync::Arc;
use std::time::Duration;

use axum::Router;
use axum::body::Body;
use axum::extract::{Path, State};
use axum::response::{IntoResponse, Response};
use axum::routing::{get, post};
use http::{HeaderValue, StatusCode, header};
use sea_orm::sea_query::Expr;
use sea_orm::{
    ActiveValue::Set, ColumnTrait, DbErr, EntityTrait, QueryFilter, QueryOrder, QuerySelect,
};
use serde::Serialize;
use serde_json::{Value, json};
use time::{OffsetDateTime, PrimitiveDateTime};
use weldsuite_auth::{StepUp, StepUpGuard};
use weldsuite_catalogs::entity_events::{
    WORKSPACE_EXPORT_CREATED, WORKSPACE_EXPORT_DELETED, WORKSPACE_EXPORT_DOWNLOADED,
};
use weldsuite_catalogs::permission_keys::GENERAL_READ;
use weldsuite_db::{PgPool, Workspaces, is_personal_workspace, orm, utc_now};
use weldsuite_dump::manifest::WrittenBy;
use weldsuite_dump::workspace::{Buckets, OWNER_EXPORTS_ROOT};
use weldsuite_dump::{Store, archive, backup::read_manifest};
use weldsuite_events::{EntityEventPublisher, iso_timestamp, publish_entity_event};
use weldsuite_kit::{ApiError, Created, Data, generate_id};
use weldsuite_permissions::{PermissionGate, PermissionQueries};
use weldsuite_ports::{DynJobs, DynSystemMail, FileStores, JobRequest};
use weldsuite_schema::tenant::{
    user_preferences, workspace_exports as exports, workspace_members as members,
    workspace_settings,
};

use job::ExportJob;
pub use job::{CLEANUP_JOB, EXPORT_JOB, WorkspaceExportCleanupJob, WorkspaceExportJob};

use crate::{Caller, TeamError, TeamResult, answer};

/// How long a ready export can be downloaded before it is deleted.
pub(crate) const RETENTION: Duration = Duration::from_hours(7 * 24);

/// How long a download link works.
pub(crate) const LINK_SECONDS: i64 = 15 * 60;

/// How many exports the list shows.
const LISTED: u64 = 20;

/// A pending or running export not heard of for this long is taken as
/// stopped (its job was lost): it no longer blocks a new one.
const STALE: time::Duration = time::Duration::hours(12);

pub(crate) const PENDING: &str = "pending";
pub(crate) const RUNNING: &str = "running";
pub(crate) const READY: &str = "ready";
pub(crate) const FAILED: &str = "failed";
pub(crate) const EXPIRED: &str = "expired";

/// What the export routes and jobs share, cloned from the app state.
#[derive(Clone)]
pub struct ExportState {
    pub events: EntityEventPublisher,
    /// The master database: the workspace's own rows, its name for the email.
    pub master: PgPool,
    /// The tenant databases, and the keyring their URLs are encrypted with.
    pub workspaces: Arc<Workspaces>,
    /// The private bucket (the exports go there) and the public one; `None`
    /// on an install without object storage, which cannot export.
    pub files: Option<FileStores>,
    pub jobs: Arc<dyn DynJobs>,
    /// The system mail; `None` sends no email.
    pub mail: Option<Arc<dyn DynSystemMail>>,
    /// `STORAGE_SIGNING_KEY`: signs the download links; without it there are
    /// none.
    pub signing_key: Option<Arc<str>>,
    /// The platform's address, for the email's link to Settings → Data export.
    pub app_url: Option<Arc<str>>,
    /// The edition and the release, as the dump's manifest records them.
    pub edition: Option<String>,
    pub written_by: WrittenBy,
}

impl std::fmt::Debug for ExportState {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("ExportState")
            .field("files", &self.files.is_some())
            .field("mail", &self.mail.is_some())
            .field("signing_key", &self.signing_key.is_some())
            .field("edition", &self.edition)
            .finish_non_exhaustive()
    }
}

/// `/api/workspace-exports`. `general:read` at the gate; the owner check is
/// the route's own.
pub fn workspace_exports<S, Q>(state: ExportState, gate: &Arc<PermissionGate<Q>>) -> Router<S>
where
    S: Clone + Send + Sync + 'static,
    Q: PermissionQueries + 'static,
{
    Router::new()
        .route(
            "/",
            get(list)
                .post(create)
                .route_layer(gate.require([GENERAL_READ])),
        )
        .route(
            "/{id}",
            axum::routing::delete(remove).route_layer(gate.require([GENERAL_READ])),
        )
        .route(
            "/{id}/download",
            post(download_link).route_layer(gate.require([GENERAL_READ])),
        )
        .with_state(state)
}

/// `/public/workspace-exports`: the download, ahead of the session.
pub fn workspace_exports_public<S>(state: ExportState) -> Router<S>
where
    S: Clone + Send + Sync + 'static,
{
    Router::new()
        .route("/{token}", get(download))
        .with_state(state)
}

/// Where an export's dump is in the private bucket.
pub(crate) fn folder(workspace_id: &str, export_id: &str) -> String {
    format!("{OWNER_EXPORTS_ROOT}{workspace_id}/{export_id}/")
}

/// The dump of an export, as the dump crate reads and writes it.
pub(crate) fn export_store(files: &FileStores, folder: &str) -> Store {
    Store::objects(Arc::clone(&files.private), folder, "workspace export")
}

/// Delete every object under `folder` in the private bucket.
pub(crate) async fn delete_folder(
    files: &FileStores,
    folder: &str,
) -> Result<(), weldsuite_ports::PortError> {
    // Never a whole root, whatever the row says.
    if !folder.starts_with(OWNER_EXPORTS_ROOT) || folder.matches('/').count() < 3 {
        return Ok(());
    }
    let keys: Vec<String> = files
        .private
        .list_boxed(folder)
        .await?
        .into_iter()
        .map(|listed| listed.key)
        .filter(|key| key.starts_with(folder))
        .collect();
    for chunk in keys.chunks(500) {
        files.private.delete_many_boxed(chunk).await?;
    }
    Ok(())
}

fn owner_only() -> TeamError {
    TeamError::api(
        ApiError::forbidden()
            .with_message("Only the workspace owner can export the workspace's data."),
    )
}

/// The caller owns the workspace (their live tenant member row says so).
async fn require_owner(caller: &Caller) -> TeamResult<()> {
    let role: Option<String> = members::Entity::find()
        .select_only()
        .column(members::Column::Role)
        .filter(members::Column::UserId.eq(&caller.user_id))
        .filter(members::Column::DeletedAt.is_null())
        .into_tuple()
        .one(&orm(&caller.db))
        .await?;
    if role.is_some_and(|role| role.eq_ignore_ascii_case("owner")) {
        Ok(())
    } else {
        Err(owner_only())
    }
}

/// In a workspace of private people: nobody but the caller is or was a member.
/// The export holds everyone's files, and their private ones are not the
/// owner's to read (`weldsuite_core_domain::drive_access`).
async fn require_only_own_data(db: &PgPool, user_id: &str) -> TeamResult<()> {
    if !is_personal_workspace(db) {
        return Ok(());
    }
    let other: Option<String> = members::Entity::find()
        .select_only()
        .column(members::Column::Id)
        .filter(members::Column::UserId.ne(user_id))
        .into_tuple()
        .one(&orm(db))
        .await?;
    if other.is_none() {
        return Ok(());
    }
    Err(TeamError::api(ApiError::forbidden().with_message(
        "This workspace has private files of other members, so its data cannot be exported as a whole.",
    )))
}

fn no_storage() -> TeamError {
    TeamError::api(ApiError::unavailable(
        "This install has no object storage, so the workspace's data cannot be exported.",
    ))
}

fn gone() -> TeamError {
    TeamError::api(ApiError::new(
        StatusCode::GONE,
        "GONE",
        "This export has expired. Start a new one.",
    ))
}

fn iso(at: PrimitiveDateTime) -> String {
    iso_timestamp(at.assume_utc())
}

/// An export as the API answers it: what the page shows, not where it is.
#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
struct ExportView {
    id: String,
    status: String,
    requested_by: String,
    requested_by_name: Option<String>,
    created_at: String,
    started_at: Option<String>,
    completed_at: Option<String>,
    expires_at: Option<String>,
    tables: Option<i32>,
    rows: Option<i64>,
    files: Option<i32>,
    bytes: Option<i64>,
    error: Option<String>,
}

impl From<exports::Model> for ExportView {
    fn from(row: exports::Model) -> Self {
        Self {
            id: row.id,
            status: row.status,
            requested_by: row.requested_by,
            requested_by_name: row.requested_by_name,
            created_at: iso(row.created_at),
            started_at: row.started_at.map(iso),
            completed_at: row.completed_at.map(iso),
            expires_at: row.expires_at.map(iso),
            tables: row.tables,
            rows: row.rows,
            files: row.files,
            bytes: row.bytes,
            error: row.error,
        }
    }
}

/// What an event carries: the export's status and counts, never where its
/// files are or a link.
pub(crate) fn event_data(row: &exports::Model) -> Value {
    json!({
        "id": row.id,
        "status": row.status,
        "requestedBy": row.requested_by,
        "tables": row.tables,
        "rows": row.rows,
        "files": row.files,
        "bytes": row.bytes,
        "expiresAt": row.expires_at.map(iso),
    })
}

async fn find(db: &PgPool, id: &str) -> Result<Option<exports::Model>, DbErr> {
    exports::Entity::find_by_id(id.to_owned())
        .one(&orm(db))
        .await
}

/// Ready exports past their time: their files deleted, marked expired.
/// Best effort; the cleanup job does the same on time.
async fn expire_due(state: &ExportState, db: &PgPool) {
    let now = utc_now();
    let due = exports::Entity::find()
        .filter(exports::Column::Status.eq(READY))
        .filter(exports::Column::ExpiresAt.lte(now))
        .all(&orm(db))
        .await;
    let due = match due {
        Ok(due) => due,
        Err(error) => {
            tracing::warn!(%error, "workspace exports: listing expired exports failed");
            return;
        }
    };
    for row in due {
        if let Err(error) = job::expire(state, db, &row).await {
            tracing::warn!(%error, export = row.id, "workspace exports: expiring failed");
        }
    }
}

/// Pending or running exports nothing has touched for [`STALE`]: failed,
/// their files deleted.
async fn fail_stale(state: &ExportState, db: &PgPool) -> Result<(), DbErr> {
    let before = utc_now() - STALE;
    let rows = exports::Entity::find()
        .filter(exports::Column::Status.is_in([PENDING, RUNNING]))
        .filter(exports::Column::UpdatedAt.lt(before))
        .all(&orm(db))
        .await?;
    for row in rows {
        if let (Some(files), Some(folder)) = (&state.files, row.folder.as_deref())
            && let Err(error) = delete_folder(files, folder).await
        {
            tracing::warn!(%error, export = row.id, "workspace exports: deleting a stale export failed");
        }
        exports::Entity::update_many()
            .col_expr(exports::Column::Status, Expr::value(FAILED))
            .col_expr(
                exports::Column::Error,
                Expr::value("The export stopped before it finished."),
            )
            .col_expr(exports::Column::UpdatedAt, Expr::value(utc_now()))
            .filter(exports::Column::Id.eq(&row.id))
            .filter(exports::Column::Status.is_in([PENDING, RUNNING]))
            .exec(&orm(db))
            .await?;
    }
    Ok(())
}

// ── GET / ───────────────────────────────────────────────────────────────────

async fn list(State(state): State<ExportState>, caller: Caller) -> Response {
    answer(run_list(&state, &caller).await)
}

async fn run_list(state: &ExportState, caller: &Caller) -> TeamResult<Response> {
    require_owner(caller).await?;
    expire_due(state, &caller.db).await;
    let rows = exports::Entity::find()
        .order_by_desc(exports::Column::CreatedAt)
        .order_by_desc(exports::Column::Id)
        .limit(LISTED)
        .all(&orm(&caller.db))
        .await?;
    let views: Vec<ExportView> = rows.into_iter().map(ExportView::from).collect();
    Ok(Data(views).into_response())
}

// ── POST / ──────────────────────────────────────────────────────────────────

async fn create(
    State(state): State<ExportState>,
    caller: Caller,
    step_up: StepUpGuard,
) -> Response {
    answer(run_create(&state, &caller, &step_up).await)
}

/// Who asked: their name and address for the email, and the language it is
/// written in (theirs, else the workspace's).
pub(crate) async fn requester(
    db: &PgPool,
    user_id: &str,
) -> Result<(Option<String>, Option<String>, Option<String>), DbErr> {
    let db = orm(db);
    let member: Option<(Option<String>, Option<String>)> = members::Entity::find()
        .select_only()
        .column(members::Column::Name)
        .column(members::Column::Email)
        .filter(members::Column::UserId.eq(user_id))
        .filter(members::Column::DeletedAt.is_null())
        .into_tuple()
        .one(&db)
        .await?;
    let (name, email) = member.unwrap_or_default();
    let language: Option<String> = user_preferences::Entity::find()
        .select_only()
        .column(user_preferences::Column::Language)
        .filter(user_preferences::Column::UserId.eq(user_id))
        .filter(user_preferences::Column::DeletedAt.is_null())
        .into_tuple()
        .one(&db)
        .await?;
    let language = match language.filter(|language| !language.trim().is_empty()) {
        Some(language) => Some(language),
        None => workspace_settings::Entity::find()
            .select_only()
            .column(workspace_settings::Column::Language)
            .filter(workspace_settings::Column::DeletedAt.is_null())
            .into_tuple::<Option<String>>()
            .one(&db)
            .await?
            .flatten(),
    };
    let trimmed = |text: Option<String>, max: usize| {
        text.map(|text| text.trim().chars().take(max).collect::<String>())
            .filter(|text| !text.is_empty())
    };
    Ok((
        trimmed(name, 255),
        trimmed(email, 320),
        trimmed(language, 16),
    ))
}

async fn run_create(
    state: &ExportState,
    caller: &Caller,
    step_up: &StepUpGuard,
) -> TeamResult<Response> {
    require_owner(caller).await?;
    if state.files.is_none() {
        return Err(no_storage());
    }
    require_only_own_data(&caller.db, &caller.user_id).await?;
    // Every member's data leaves with it: a fresh confirmation (ADR SEC-022).
    step_up.require(StepUp::Recent)?;
    fail_stale(state, &caller.db).await?;
    let busy = exports::Entity::find()
        .select_only()
        .column(exports::Column::Id)
        .filter(exports::Column::Status.is_in([PENDING, RUNNING]))
        .into_tuple::<String>()
        .one(&orm(&caller.db))
        .await?;
    if busy.is_some() {
        return Err(TeamError::api(ApiError::conflict(
            "An export of this workspace is already in progress.",
        )));
    }
    let (name, email, locale) = requester(&caller.db, &caller.user_id).await?;
    let id = generate_id("wsexp");
    let now = utc_now();
    let row = exports::ActiveModel {
        id: Set(id.clone()),
        status: Set(PENDING.to_owned()),
        requested_by: Set(caller.user_id.clone()),
        requested_by_name: Set(name),
        requested_by_email: Set(email),
        locale: Set(locale),
        folder: Set(Some(folder(&caller.workspace_id, &id))),
        tables: Set(None),
        rows: Set(None),
        files: Set(None),
        bytes: Set(None),
        error: Set(None),
        created_at: Set(now),
        updated_at: Set(now),
        started_at: Set(None),
        completed_at: Set(None),
        expires_at: Set(None),
    };
    exports::Entity::insert(row)
        .exec_without_returning(&orm(&caller.db))
        .await?;
    let request = JobRequest::new(
        EXPORT_JOB,
        format!("export-{id}"),
        &ExportJob {
            workspace_id: caller.workspace_id.clone(),
            export_id: id.clone(),
        },
    )
    .map_err(|error| TeamError::internal("Failed to start the export", error));
    let started = match request {
        Ok(request) => state
            .jobs
            .start_boxed(request)
            .await
            .map_err(|error| TeamError::internal("Failed to start the export", error)),
        Err(error) => Err(error),
    };
    if let Err(error) = started {
        // Nothing will run it: leave no pending row behind to block the next.
        if let Err(cleanup) = exports::Entity::delete_by_id(id.clone())
            .exec(&orm(&caller.db))
            .await
        {
            tracing::warn!(error = %cleanup, "workspace exports: removing an unstarted export failed");
        }
        return Err(error);
    }
    let row = find(&caller.db, &id)
        .await?
        .ok_or_else(|| TeamError::internal("Failed to start the export", "the row is gone"))?;
    publish_entity_event(
        &state.events,
        &caller.events,
        WORKSPACE_EXPORT_CREATED,
        &row.id,
        &event_data(&row),
    );
    Ok(Created(ExportView::from(row)).into_response())
}

// ── POST /{id}/download ─────────────────────────────────────────────────────

async fn download_link(
    State(state): State<ExportState>,
    caller: Caller,
    step_up: StepUpGuard,
    Path(id): Path<String>,
) -> Response {
    answer(run_download_link(&state, &caller, &step_up, &id).await)
}

async fn run_download_link(
    state: &ExportState,
    caller: &Caller,
    step_up: &StepUpGuard,
    id: &str,
) -> TeamResult<Response> {
    require_owner(caller).await?;
    let Some(row) = find(&caller.db, id).await? else {
        return Err(TeamError::api(ApiError::not_found("Export", Some(id))));
    };
    match row.status.as_str() {
        READY if row.expires_at.is_some_and(|at| at > utc_now()) => {}
        READY | EXPIRED => return Err(gone()),
        _ => {
            return Err(TeamError::api(ApiError::conflict(
                "This export is not ready to download.",
            )));
        }
    }
    step_up.require(StepUp::Recent)?;
    let Some(key) = state.signing_key.as_deref() else {
        return Err(TeamError::api(ApiError::unavailable(
            "Downloads are not configured on this install.",
        )));
    };
    let expires = token::now_seconds() + LINK_SECONDS;
    let token = token::sign(key, &caller.workspace_id, &row.id, expires);
    publish_entity_event(
        &state.events,
        &caller.events,
        WORKSPACE_EXPORT_DOWNLOADED,
        &row.id,
        &event_data(&row),
    );
    let expires_at = OffsetDateTime::from_unix_timestamp(expires)
        .map(iso_timestamp)
        .unwrap_or_default();
    Ok(Data(json!({
        "path": format!("/public/workspace-exports/{token}"),
        "expiresAt": expires_at,
    }))
    .into_response())
}

// ── DELETE /{id} ────────────────────────────────────────────────────────────

async fn remove(
    State(state): State<ExportState>,
    caller: Caller,
    Path(id): Path<String>,
) -> Response {
    answer(run_remove(&state, &caller, &id).await)
}

async fn run_remove(state: &ExportState, caller: &Caller, id: &str) -> TeamResult<Response> {
    require_owner(caller).await?;
    let Some(row) = find(&caller.db, id).await? else {
        return Err(TeamError::api(ApiError::not_found("Export", Some(id))));
    };
    if matches!(row.status.as_str(), PENDING | RUNNING) {
        return Err(TeamError::api(ApiError::conflict(
            "This export is still running. Delete it once it has finished.",
        )));
    }
    if let (Some(files), Some(folder)) = (&state.files, row.folder.as_deref()) {
        delete_folder(files, folder)
            .await
            .map_err(|error| TeamError::internal("Failed to delete the export", error))?;
    }
    exports::Entity::delete_by_id(row.id.clone())
        .exec(&orm(&caller.db))
        .await?;
    publish_entity_event(
        &state.events,
        &caller.events,
        WORKSPACE_EXPORT_DELETED,
        &row.id,
        &event_data(&row),
    );
    Ok(StatusCode::NO_CONTENT.into_response())
}

// ── GET /public/workspace-exports/{token} ───────────────────────────────────

async fn download(State(state): State<ExportState>, Path(token): Path<String>) -> Response {
    answer(run_download(&state, &token).await)
}

fn link_refused() -> TeamError {
    TeamError::api(ApiError::new(
        StatusCode::GONE,
        "GONE",
        "This download link has expired. Get a new one in Settings → Data export.",
    ))
}

/// `weldsuite-<slug>-<yyyy-mm-dd>.zip`, the slug cut to what any file system
/// takes.
fn file_name(slug: Option<&str>, at: PrimitiveDateTime) -> String {
    let slug: String = slug
        .unwrap_or("workspace")
        .chars()
        .filter(|c| c.is_ascii_alphanumeric() || *c == '-')
        .take(60)
        .collect::<String>()
        .to_ascii_lowercase();
    let slug = if slug.is_empty() {
        "workspace".to_owned()
    } else {
        slug
    };
    let date = at.date();
    format!(
        "weldsuite-{slug}-{:04}-{:02}-{:02}.zip",
        date.year(),
        u8::from(date.month()),
        date.day()
    )
}

async fn run_download(state: &ExportState, token: &str) -> TeamResult<Response> {
    let Some(key) = state.signing_key.as_deref() else {
        return Err(link_refused());
    };
    let Some((workspace_id, export_id)) = token::verify(key, token, token::now_seconds()) else {
        return Err(link_refused());
    };
    let files = state.files.as_ref().ok_or_else(no_storage)?;
    let tenant = state
        .workspaces
        .tenant(&workspace_id)
        .await
        .map_err(|_| link_refused())?;
    let Some(row) = find(&tenant.db, &export_id).await? else {
        return Err(link_refused());
    };
    let open = row.status == READY && row.expires_at.is_some_and(|at| at > utc_now());
    let (true, Some(folder)) = (open, row.folder.as_deref()) else {
        return Err(gone());
    };
    let store = export_store(files, folder);
    let manifest = read_manifest(&store)
        .await
        .map_err(|error| TeamError::internal("Failed to read the export", error))?;
    let name = file_name(
        manifest
            .workspace
            .as_ref()
            .map(|workspace| workspace.slug.as_str()),
        row.completed_at.unwrap_or(row.created_at),
    );
    let buckets = Buckets {
        private: Some(Arc::clone(&files.private)),
        public: files.public.clone(),
    };
    let receiver = archive::zip_stream(store, manifest, buckets);
    let stream = futures_util::stream::unfold(receiver, |mut receiver| async move {
        receiver.recv().await.map(|chunk| (chunk, receiver))
    });
    let mut response = Body::from_stream(stream).into_response();
    let headers = response.headers_mut();
    headers.insert(
        header::CONTENT_TYPE,
        HeaderValue::from_static("application/zip"),
    );
    headers.insert(header::CACHE_CONTROL, HeaderValue::from_static("no-store"));
    headers.insert(
        header::X_CONTENT_TYPE_OPTIONS,
        HeaderValue::from_static("nosniff"),
    );
    if let Ok(value) = HeaderValue::from_str(&format!("attachment; filename=\"{name}\"")) {
        headers.insert(header::CONTENT_DISPOSITION, value);
    }
    tracing::info!(
        export = row.id,
        workspace = workspace_id,
        "workspace exports: download started"
    );
    Ok(response)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_file_name_keeps_to_safe_characters() {
        let at = time::Date::from_calendar_date(2026, time::Month::December, 19)
            .expect("a date")
            .midnight();
        assert_eq!(
            file_name(Some("acme-studio"), at),
            "weldsuite-acme-studio-2026-12-19.zip"
        );
        assert_eq!(
            file_name(Some("Ac\"me/../x"), at),
            "weldsuite-acmex-2026-12-19.zip"
        );
        assert_eq!(file_name(None, at), "weldsuite-workspace-2026-12-19.zip");
        assert_eq!(
            file_name(Some("../"), at),
            "weldsuite-workspace-2026-12-19.zip"
        );
    }

    /// A family's owner may not take the others' private files out in an
    /// export; a business owner exports everything, as before.
    #[tokio::test]
    async fn a_family_with_other_members_is_not_exported() {
        use sqlx::postgres::{PgConnectOptions, PgPoolOptions};

        let Ok(url) = std::env::var("WELDSUITE_TEST_TENANT_URL") else {
            eprintln!("WELDSUITE_TEST_TENANT_URL not set; skipping");
            return;
        };
        let options: PgConnectOptions = url.parse().expect("url");
        let pool = |options| PgPoolOptions::new().connect_lazy_with(options);
        let family = options
            .clone()
            .application_name(weldsuite_db::PERSONAL_APPLICATION_NAME);
        let (business, family) = (pool(options), pool(family));
        let (owner, other) = ("u_wsexp_owner", "u_wsexp_other");
        let conn = orm(&business);
        let clean = || {
            members::Entity::delete_many()
                .filter(members::Column::UserId.is_in([owner, other]))
                .exec(&conn)
        };
        clean().await.expect("clean");
        members::Entity::insert(members::ActiveModel {
            id: Set("wm_wsexp_other".to_owned()),
            user_id: Set(other.to_owned()),
            // Left, but their files are still there.
            deleted_at: Set(Some(OffsetDateTime::now_utc())),
            ..Default::default()
        })
        .exec_without_returning(&conn)
        .await
        .expect("member");
        assert!(require_only_own_data(&business, owner).await.is_ok());
        assert!(require_only_own_data(&family, owner).await.is_err());
        clean().await.expect("clean");
    }

    #[test]
    fn an_export_lives_in_its_own_folder() {
        assert_eq!(folder("ws_1", "wsexp_2"), "workspace-exports/ws_1/wsexp_2/");
    }
}
