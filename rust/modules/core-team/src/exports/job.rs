//! The export job ([`EXPORT_JOB`]) and the cleanup seven days after it is
//! ready ([`CLEANUP_JOB`]), durable jobs the create route starts.
//!
//! The export runs in steps a durable adapter journals: `start` marks it
//! running; `databases` dumps the tenant database and the workspace's master
//! rows into the export's folder (and keeps what it wrote there, in
//! [`DATABASES`], for the next step rather than in the journal); `files`
//! lists the workspace's files and writes the manifest; `finish` marks it
//! ready, emails the owner and starts the cleanup. A step that fails on its
//! last attempt ends in `fail`: the row is marked failed, the partial dump
//! deleted and the owner told.
//!
//! The database dump is one step: on Restate a dump that outlasts the abort
//! timeout is retried from the start.

use std::time::Duration;

use sea_orm::sea_query::Expr;
use sea_orm::{ColumnTrait, EntityTrait, QueryFilter, QuerySelect};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use time::OffsetDateTime;
use weldsuite_catalogs::entity_events::{WORKSPACE_EXPORT_COMPLETED, WORKSPACE_EXPORT_FAILED};
use weldsuite_db::{PgPool, Tenant, orm, utc_now};
use weldsuite_dump::workspace::{
    Buckets, ExportedDatabases, export_databases, finish_owner_export, list_owner_files,
};
use weldsuite_emails::workspace::{WorkspaceExport, export as export_email};
use weldsuite_emails::{EmailBrand, EmailLocale, SystemEmail, send_system_email};
use weldsuite_events::{EventContext, EventSource, publish_entity_event};
use weldsuite_ports::{
    BoxFuture, FileStores, Job, JobContext, JobError, JobRequest, StepRetry, step,
};
use weldsuite_schema::master::workspaces;
use weldsuite_schema::tenant::workspace_exports as exports;

use super::{
    EXPIRED, ExportState, FAILED, PENDING, READY, RETENTION, RUNNING, delete_folder, event_data,
    export_store, find, folder,
};

/// The export job's name in the registry.
pub const EXPORT_JOB: &str = "core.workspace-export";

/// The cleanup job's name in the registry.
pub const CLEANUP_JOB: &str = "core.workspace-export-cleanup";

/// What the dump step wrote, kept in the export's folder for the next step.
/// Not in the ZIP: the download takes the manifest's parts and files only.
const DATABASES: &str = "databases.json";

/// What either job is started with.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct ExportJob {
    /// `workspaces.id`.
    pub(crate) workspace_id: String,
    pub(crate) export_id: String,
}

/// What a finished export holds, as the row records it.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize)]
struct Summary {
    tables: i32,
    rows: i64,
    files: i32,
    /// About what the download weighs: the gzipped table parts and the files.
    bytes: i64,
}

fn clamp_i32(value: usize) -> i32 {
    i32::try_from(value).unwrap_or(i32::MAX)
}

fn clamp_i64(value: u64) -> i64 {
    i64::try_from(value).unwrap_or(i64::MAX)
}

async fn tenant(state: &ExportState, workspace_id: &str) -> Result<Tenant, JobError> {
    state
        .workspaces
        .tenant(workspace_id)
        .await
        .map_err(JobError::failed)
}

fn storage(state: &ExportState) -> Result<&FileStores, JobError> {
    state
        .files
        .as_ref()
        .ok_or_else(|| JobError::Failed("no object storage".to_owned()))
}

/// The event context of a job: the workspace, the owner who asked.
fn context(tenant: &Tenant, row: &exports::Model) -> EventContext {
    EventContext::from_ids(
        &tenant.workspace_id,
        tenant.clerk_org_id.as_deref(),
        &row.requested_by,
    )
    .with_source(EventSource::System)
}

/// An expired export: its files deleted, the row marked expired.
pub(super) async fn expire(
    state: &ExportState,
    db: &PgPool,
    row: &exports::Model,
) -> Result<(), String> {
    if let (Some(files), Some(folder)) = (&state.files, row.folder.as_deref()) {
        delete_folder(files, folder)
            .await
            .map_err(|error| error.to_string())?;
    }
    exports::Entity::update_many()
        .col_expr(exports::Column::Status, Expr::value(EXPIRED))
        .col_expr(exports::Column::UpdatedAt, Expr::value(utc_now()))
        .filter(exports::Column::Id.eq(&row.id))
        .filter(exports::Column::Status.eq(READY))
        .exec(&orm(db))
        .await
        .map_err(|error| error.to_string())?;
    Ok(())
}

/// The owner's email: the export is ready, or it failed. Best effort.
async fn email(state: &ExportState, workspace_id: &str, row: &exports::Model, failed: bool) {
    let Some(mail) = &state.mail else { return };
    let Some(to) = row
        .requested_by_email
        .as_deref()
        .map(str::trim)
        .filter(|to| !to.is_empty())
    else {
        return;
    };
    let Some(app_url) = state.app_url.as_deref() else {
        tracing::warn!(
            export = row.id,
            "workspace exports: no app URL, so no email"
        );
        return;
    };
    let name: Option<String> = workspaces::Entity::find()
        .select_only()
        .column(workspaces::Column::Name)
        .filter(workspaces::Column::Id.eq(workspace_id))
        .into_tuple()
        .one(&orm(&state.master))
        .await
        .ok()
        .flatten();
    let props = WorkspaceExport {
        workspace_name: name.unwrap_or_else(|| "your workspace".to_owned()),
        failed,
        export_url: format!("{}/settings/export", app_url.trim_end_matches('/')),
    };
    let locale = EmailLocale::resolve([row.locale.as_deref()]);
    let brand = EmailBrand::WeldSuite { module: None };
    let rendered = match export_email(locale, &brand, &props) {
        Ok(rendered) => rendered,
        Err(error) => {
            tracing::error!(%error, export = row.id, "workspace exports: rendering the email failed");
            return;
        }
    };
    if let Err(error) = send_system_email(mail.as_ref(), SystemEmail::to(rendered, brand, to)).await
    {
        tracing::warn!(%error, export = row.id, "workspace exports: the email failed");
    }
}

/// [`EXPORT_JOB`]: register one per process (`JobRegistry::register`).
pub struct WorkspaceExportJob {
    state: ExportState,
}

impl WorkspaceExportJob {
    pub fn new(state: ExportState) -> Self {
        Self { state }
    }

    /// Mark it running; `false` when there is nothing to run (deleted, or
    /// finished by an earlier run).
    async fn start(&self, job: &ExportJob) -> Result<bool, JobError> {
        let tenant = tenant(&self.state, &job.workspace_id).await?;
        let Some(row) = find(&tenant.db, &job.export_id)
            .await
            .map_err(JobError::failed)?
        else {
            return Ok(false);
        };
        if !matches!(row.status.as_str(), PENDING | RUNNING) {
            return Ok(false);
        }
        let now = utc_now();
        exports::Entity::update_many()
            .col_expr(exports::Column::Status, Expr::value(RUNNING))
            .col_expr(
                exports::Column::StartedAt,
                Expr::value(row.started_at.unwrap_or(now)),
            )
            .col_expr(exports::Column::UpdatedAt, Expr::value(now))
            .filter(exports::Column::Id.eq(&row.id))
            .exec(&orm(&tenant.db))
            .await
            .map_err(JobError::failed)?;
        Ok(true)
    }

    /// The databases, into the export's folder.
    async fn databases(&self, job: &ExportJob) -> Result<(), JobError> {
        let files = storage(&self.state)?;
        let store = export_store(files, &folder(&job.workspace_id, &job.export_id));
        let databases = export_databases(
            &self.state.master,
            self.state.workspaces.keyring(),
            &store,
            &job.workspace_id,
            self.state.written_by.release.as_deref(),
        )
        .await
        .map_err(JobError::failed)?;
        store
            .put(DATABASES, serde_json::to_vec(&databases)?)
            .await
            .map_err(JobError::failed)?;
        // Heard of: the export is not stale.
        let tenant = tenant(&self.state, &job.workspace_id).await?;
        exports::Entity::update_many()
            .col_expr(exports::Column::UpdatedAt, Expr::value(utc_now()))
            .filter(exports::Column::Id.eq(&job.export_id))
            .exec(&orm(&tenant.db))
            .await
            .map_err(JobError::failed)?;
        Ok(())
    }

    /// The files, listed, and the manifest; what the export holds.
    async fn files(&self, job: &ExportJob) -> Result<Summary, JobError> {
        let files = storage(&self.state)?;
        let folder = folder(&job.workspace_id, &job.export_id);
        let store = export_store(files, &folder);
        let databases: ExportedDatabases = match store.get(DATABASES).await {
            Ok(Some(bytes)) => serde_json::from_slice(&bytes)?,
            Ok(None) => return Err(JobError::Failed("no database dump".to_owned())),
            Err(error) => return Err(JobError::failed(error)),
        };
        let buckets = Buckets {
            private: Some(std::sync::Arc::clone(&files.private)),
            public: files.public.clone(),
        };
        let listed = list_owner_files(&buckets, &databases)
            .await
            .map_err(JobError::failed)?;
        let manifest = finish_owner_export(
            &store,
            OffsetDateTime::now_utc(),
            self.state.edition.clone(),
            self.state.written_by.clone(),
            databases,
            listed,
        )
        .await
        .map_err(JobError::failed)?;
        // The parts as stored (gzipped), from the folder itself.
        let parts: u64 = files
            .private
            .list_boxed(&folder)
            .await
            .map_err(JobError::failed)?
            .into_iter()
            .filter(|listed| listed.key.ends_with(".tsv.gz"))
            .map(|listed| listed.size)
            .sum();
        let objects = manifest
            .files
            .as_ref()
            .map(|files| files.objects.as_slice())
            .unwrap_or_default();
        let tables = manifest
            .master
            .iter()
            .map(|db| db.tables.len())
            .sum::<usize>()
            + manifest
                .tenants
                .iter()
                .map(|tenant| tenant.database.tables.len())
                .sum::<usize>();
        Ok(Summary {
            tables: clamp_i32(tables),
            rows: clamp_i64(manifest.rows()),
            files: clamp_i32(objects.len()),
            bytes: clamp_i64(parts.saturating_add(objects.iter().map(|o| o.size).sum())),
        })
    }

    /// Ready: the row, the event, the email, the cleanup in seven days.
    async fn finish(&self, job: &ExportJob, summary: Summary) -> Result<(), JobError> {
        let tenant = tenant(&self.state, &job.workspace_id).await?;
        let now = utc_now();
        let expires = now + RETENTION;
        let updated = exports::Entity::update_many()
            .col_expr(exports::Column::Status, Expr::value(READY))
            .col_expr(exports::Column::Tables, Expr::value(summary.tables))
            .col_expr(exports::Column::Rows, Expr::value(summary.rows))
            .col_expr(exports::Column::Files, Expr::value(summary.files))
            .col_expr(exports::Column::Bytes, Expr::value(summary.bytes))
            .col_expr(exports::Column::CompletedAt, Expr::value(now))
            .col_expr(exports::Column::ExpiresAt, Expr::value(expires))
            .col_expr(exports::Column::UpdatedAt, Expr::value(now))
            .filter(exports::Column::Id.eq(&job.export_id))
            .filter(exports::Column::Status.is_in([PENDING, RUNNING]))
            .exec(&orm(&tenant.db))
            .await
            .map_err(JobError::failed)?;
        let Some(row) = find(&tenant.db, &job.export_id)
            .await
            .map_err(JobError::failed)?
        else {
            return Ok(());
        };
        if updated.rows_affected == 0 {
            // Finished by an earlier attempt: its email went then.
            return Ok(());
        }
        publish_entity_event(
            &self.state.events,
            &context(&tenant, &row),
            WORKSPACE_EXPORT_COMPLETED,
            &row.id,
            &event_data(&row),
        );
        email(&self.state, &job.workspace_id, &row, false).await;
        let cleanup = JobRequest::new(CLEANUP_JOB, format!("export-cleanup-{}", row.id), job)
            .map(|request| request.with_delay(RETENTION));
        let started = match cleanup {
            Ok(request) => self.state.jobs.start_boxed(request).await,
            Err(error) => Err(error),
        };
        if let Err(error) = started {
            // The list deletes it once it is due.
            tracing::warn!(%error, export = row.id, "workspace exports: scheduling the cleanup failed");
        }
        Ok(())
    }

    /// Failed: the row, the partial dump deleted, the event, the email.
    async fn fail(&self, job: &ExportJob) -> Result<(), JobError> {
        let tenant = tenant(&self.state, &job.workspace_id).await?;
        let now = utc_now();
        let updated = exports::Entity::update_many()
            .col_expr(exports::Column::Status, Expr::value(FAILED))
            .col_expr(
                exports::Column::Error,
                Expr::value("The export could not be made. Start it again."),
            )
            .col_expr(exports::Column::CompletedAt, Expr::value(now))
            .col_expr(exports::Column::UpdatedAt, Expr::value(now))
            .filter(exports::Column::Id.eq(&job.export_id))
            .filter(exports::Column::Status.is_in([PENDING, RUNNING]))
            .exec(&orm(&tenant.db))
            .await
            .map_err(JobError::failed)?;
        if let Some(files) = &self.state.files
            && let Err(error) =
                delete_folder(files, &folder(&job.workspace_id, &job.export_id)).await
        {
            tracing::warn!(%error, export = job.export_id, "workspace exports: deleting a failed export failed");
        }
        if updated.rows_affected == 0 {
            return Ok(());
        }
        let Some(row) = find(&tenant.db, &job.export_id)
            .await
            .map_err(JobError::failed)?
        else {
            return Ok(());
        };
        publish_entity_event(
            &self.state.events,
            &context(&tenant, &row),
            WORKSPACE_EXPORT_FAILED,
            &row.id,
            &event_data(&row),
        );
        email(&self.state, &job.workspace_id, &row, true).await;
        Ok(())
    }
}

impl Job for WorkspaceExportJob {
    fn name(&self) -> &'static str {
        EXPORT_JOB
    }

    fn run<'a>(
        &'a self,
        ctx: &'a dyn JobContext,
        payload: Value,
    ) -> BoxFuture<'a, Result<(), JobError>> {
        Box::pin(async move {
            let job: ExportJob = serde_json::from_value(payload)?;
            let retry = StepRetry::exponential(3, Duration::from_secs(10));
            let go: bool = step(ctx, "start", retry, || self.start(&job)).await?;
            if !go {
                return Ok(());
            }
            let dump_retry = StepRetry::exponential(2, Duration::from_secs(60));
            let summary = match step(ctx, "databases", dump_retry, || self.databases(&job)).await {
                Ok(()) => step(ctx, "files", retry, || self.files(&job)).await,
                Err(error) => Err(error),
            };
            match summary {
                Ok(summary) => {
                    step(ctx, "finish", retry, || self.finish(&job, summary)).await?;
                }
                Err(error) => {
                    tracing::error!(%error, export = job.export_id, "workspace exports: the export failed");
                    step(ctx, "fail", retry, || self.fail(&job)).await?;
                }
            }
            Ok(())
        })
    }
}

/// [`CLEANUP_JOB`]: deletes a ready export once its time is over.
pub struct WorkspaceExportCleanupJob {
    state: ExportState,
}

impl WorkspaceExportCleanupJob {
    pub fn new(state: ExportState) -> Self {
        Self { state }
    }

    async fn cleanup(&self, job: &ExportJob) -> Result<(), JobError> {
        let tenant = tenant(&self.state, &job.workspace_id).await?;
        let row = find(&tenant.db, &job.export_id)
            .await
            .map_err(JobError::failed)?;
        // None: deleted by its owner, with its files.
        if let Some(row) = row
            && row.status == READY
            && row
                .expires_at
                .is_none_or(|at| at <= utc_now() + time::Duration::minutes(5))
        {
            expire(&self.state, &tenant.db, &row)
                .await
                .map_err(JobError::failed)?;
        }
        Ok(())
    }
}

impl Job for WorkspaceExportCleanupJob {
    fn name(&self) -> &'static str {
        CLEANUP_JOB
    }

    fn run<'a>(
        &'a self,
        ctx: &'a dyn JobContext,
        payload: Value,
    ) -> BoxFuture<'a, Result<(), JobError>> {
        Box::pin(async move {
            let job: ExportJob = serde_json::from_value(payload)?;
            let retry = StepRetry::exponential(3, Duration::from_secs(30));
            step(ctx, "delete", retry, || self.cleanup(&job)).await?;
            Ok(())
        })
    }
}
