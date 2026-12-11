//! The 30-day purge of a trashed Drive file
//! (`apps/workers/app-api/src/workflows/trash-cleanup.ts`, the
//! `TrashCleanupWorkflow`): `DELETE /api/files/:id` starts it with a delay
//! of 30 days, and when it runs it deletes the file's objects and rows for
//! good, unless the file was restored or trashed again since (its
//! `deleted_at` no longer matches).

use std::sync::Arc;
use std::time::Duration;

use sea_orm::{ColumnTrait, DbErr, EntityTrait, QueryFilter, QuerySelect};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use time::PrimitiveDateTime;
use weldsuite_core_domain::files::{
    list_document_snapshot_keys, presentation_ids, revoke_presentation_links,
};
use weldsuite_db::{PgPool, orm};
use weldsuite_events::iso_timestamp;
use weldsuite_ports::{BoxFuture, FileStores, Job, JobContext, JobError, StepRetry, step};
use weldsuite_schema::tenant::{
    docs, document_versions, files, presentations, sheets, whiteboards,
};

/// The job's name in the registry.
pub const TRASH_PURGE_JOB: &str = "core.trash-cleanup";

/// How long a trashed file stays in the trash.
pub const TRASH_RETENTION: Duration = Duration::from_hours(30 * 24);

/// What the job is started with: the Workflow's `TrashCleanupParams`.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TrashPurge {
    /// The Clerk org id (a job may wait a month; the id it was started with
    /// still resolves).
    pub workspace_id: String,
    pub file_id: String,
    pub file_key: String,
    /// When the file was trashed, as `toISOString()`: the guard.
    pub deleted_at: String,
    /// `deletedAt` + 30 days.
    pub purge_at: String,
}

/// The tenant database of a workspace, by its id or Clerk org id.
pub type TenantDatabases =
    Arc<dyn Fn(String) -> BoxFuture<'static, Result<PgPool, String>> + Send + Sync>;

/// Deletes the file's row and those of the sheet, board or document backed
/// by it, children first, one statement each.
async fn delete_rows(db: &PgPool, file_id: &str) -> Result<(), DbErr> {
    let db = &orm(db);
    sheets::Entity::delete_many()
        .filter(sheets::Column::FileId.eq(file_id))
        .exec(db)
        .await?;
    whiteboards::Entity::delete_many()
        .filter(whiteboards::Column::FileId.eq(file_id))
        .exec(db)
        .await?;
    presentations::Entity::delete_many()
        .filter(presentations::Column::FileId.eq(file_id))
        .exec(db)
        .await?;
    document_versions::Entity::delete_many()
        .filter(document_versions::Column::FileId.eq(file_id))
        .exec(db)
        .await?;
    docs::Entity::delete_many()
        .filter(docs::Column::FileId.eq(file_id))
        .exec(db)
        .await?;
    files::Entity::delete_many()
        .filter(files::Column::Id.eq(file_id))
        .exec(db)
        .await?;
    Ok(())
}

/// The job: register one per process (`JobRegistry::register`).
pub struct TrashPurgeJob {
    tenants: TenantDatabases,
    files: Option<FileStores>,
    master: Option<PgPool>,
}

impl TrashPurgeJob {
    pub fn new(tenants: TenantDatabases, files: Option<FileStores>) -> Self {
        Self {
            tenants,
            files,
            master: None,
        }
    }

    /// The master database, to revoke the public links of a purged
    /// presentation.
    #[must_use]
    pub fn with_master(mut self, master: PgPool) -> Self {
        self.master = Some(master);
        self
    }

    async fn purge(&self, job: &TrashPurge) -> Result<bool, JobError> {
        let db = (self.tenants)(job.workspace_id.clone())
            .await
            .map_err(JobError::failed)?;
        let deleted_at: Option<Option<PrimitiveDateTime>> = files::Entity::find()
            .select_only()
            .column(files::Column::DeletedAt)
            .filter(files::Column::Id.eq(&job.file_id))
            .into_tuple()
            .one(&orm(&db))
            .await
            .map_err(JobError::failed)?;
        let Some(deleted_at) = deleted_at else {
            tracing::info!(file_id = job.file_id, "trash purge: file already deleted");
            return Ok(false);
        };
        // `to_char(deleted_at, 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')`: `toISOString()`.
        let deleted_at = deleted_at.map(|at| iso_timestamp(at.assume_utc()));
        // Restored (no `deleted_at`) or trashed again (another one): a newer
        // job, if any, handles it.
        if deleted_at.as_deref() != Some(job.deleted_at.as_str()) {
            tracing::info!(
                file_id = job.file_id,
                "trash purge: restored or trashed again"
            );
            return Ok(false);
        }
        // The file's object and the snapshots of the sheet or document backed
        // by it, listed while their rows exist and deleted before the rows,
        // so a retry finds them again.
        let mut keys: Vec<String> = Some(job.file_key.clone())
            .filter(|key| !key.is_empty())
            .into_iter()
            .collect();
        keys.extend(
            list_document_snapshot_keys(&db, std::slice::from_ref(&job.file_id))
                .await
                .map_err(JobError::failed)?,
        );
        let presentations = presentation_ids(&db, std::slice::from_ref(&job.file_id))
            .await
            .map_err(JobError::failed)?;
        self.delete_objects(&keys).await;
        delete_rows(&db, &job.file_id)
            .await
            .map_err(JobError::failed)?;
        if let Some(master) = &self.master
            && let Err(error) = revoke_presentation_links(master, &presentations).await
        {
            tracing::warn!(%error, "trash purge: revoking presentation links failed");
        }
        crate::links::forget_purged_links(self.master.as_ref(), std::slice::from_ref(&job.file_id))
            .await;
        tracing::info!(file_id = job.file_id, "trash purge: file deleted for good");
        Ok(true)
    }

    /// `deleteStoredObjects(env, keys).catch(log)`: both buckets, failures
    /// logged.
    async fn delete_objects(&self, keys: &[String]) {
        let Some(stores) = &self.files else {
            return;
        };
        if keys.is_empty() {
            return;
        }
        let buckets = std::iter::once(&stores.private).chain(stores.public.as_ref());
        for bucket in buckets {
            if let Err(error) = bucket.delete_many_boxed(keys).await {
                tracing::error!(%error, "trash purge: deleting objects failed");
            }
        }
    }
}

impl Job for TrashPurgeJob {
    fn name(&self) -> &'static str {
        TRASH_PURGE_JOB
    }

    fn run<'a>(
        &'a self,
        ctx: &'a dyn JobContext,
        payload: Value,
    ) -> BoxFuture<'a, Result<(), JobError>> {
        Box::pin(async move {
            let job: TrashPurge = serde_json::from_value(payload)?;
            // `step.do('delete-file', { retries: { limit: 3, delay: '5 seconds',
            // backoff: 'exponential' } }, …)`
            let retry = StepRetry::exponential(3, Duration::from_secs(5));
            let _deleted: bool = step(ctx, "delete-file", retry, || self.purge(&job)).await?;
            Ok(())
        })
    }
}
