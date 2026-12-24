//! The timed purge of WeldDrive's trash (`weldsuite cron drive-trash-purge`):
//! a file trashed [`TRASH_RETENTION`] ago goes for good, however it was
//! trashed. `DELETE /api/files/:id` also starts a job of its own
//! (`core.trash-cleanup`); a file that went with its folder, or was deleted
//! in WeldDocs, WeldSheets, WeldBoard or WeldSlides, has only this sweep.
//!
//! The delete routes mark the workspace in the due index
//! ([`mark_drive_trash_due`]) and the sweep opens only the workspaces listed
//! there (ADR DATA-008). WeldFlow's files (`entity_type` `project` and
//! `task`) have their own purge, `file_purge`.

use std::sync::Arc;

use sea_orm::sea_query::{Expr, Query};
use sea_orm::{
    ColumnTrait, Condition, DbErr, EntityTrait, ExprTrait, PaginatorTrait, QueryFilter, QueryOrder,
    QuerySelect,
};
use time::{Duration, OffsetDateTime, PrimitiveDateTime};
use weldsuite_db::due_index::{self, SweepResult, run_sweep};
use weldsuite_db::{PgPool, orm};
use weldsuite_ports::{BoxFuture, DynFileStore};
use weldsuite_schema::master::drive_link_registry;
use weldsuite_schema::tenant::{files, folders, mail_attachments, project_files};

use crate::files::{list_document_snapshot_keys, presentation_ids, revoke_presentation_links};
use crate::folders::purge_trashed;
use crate::retention::{
    PurgeMode, PurgeOptions, TRASH_RETENTION, TrashWindow, due_at, remove_objects,
};

/// The due index kind.
pub const DRIVE_TRASH_KIND: &str = "drive_trash_purge";
const BATCH_SIZE: u64 = 200;
const MAX_BATCHES: usize = 25;
/// A workspace that failed is retried after six hours.
const RETRY_AFTER: Duration = Duration::hours(6);
/// How many due workspaces one tick opens at most.
const SWEEP_LIMIT: i64 = 500;
/// Folders nest; each pass deletes the ones left empty by the pass before.
const MAX_FOLDER_PASSES: usize = 64;

/// What a purge deleted, or would.
#[derive(Debug, Default, Clone, Copy, PartialEq, Eq)]
pub struct DrivePurged {
    pub files: usize,
    /// Counted before a purge: every trashed folder of its age, also one a
    /// live file keeps.
    pub folders: usize,
    pub objects: usize,
    pub bytes: u64,
}

/// One tick: the due-index sweep and what it purged.
#[derive(Debug, Default, Clone, Copy, PartialEq, Eq)]
pub struct DriveTrashTick {
    pub sweep: SweepResult,
    pub purged: DrivePurged,
}

/// Opens a workspace's tenant database outside a request.
pub type TenantDatabases =
    Arc<dyn Fn(String) -> BoxFuture<'static, Result<PgPool, String>> + Send + Sync>;

/// Something of the workspace went to WeldDrive's trash at `now`: the sweep
/// looks at it when its term is over. Best effort, as every mark.
pub async fn mark_drive_trash_due(
    master: Option<&PgPool>,
    workspace_id: &str,
    now: OffsetDateTime,
) {
    if let Some(master) = master {
        due_index::mark_due(
            master,
            DRIVE_TRASH_KIND,
            workspace_id,
            now + TRASH_RETENTION,
        )
        .await;
    }
}

/// The trashed files in `window` this purge owns.
pub fn trashed_files_in(window: TrashWindow) -> Condition {
    Condition::all()
        .add(files::Column::DeletedAt.gte(window.from))
        .add(files::Column::DeletedAt.lt(window.until))
        .add(
            Condition::any()
                .add(files::Column::EntityType.is_null())
                .add(files::Column::EntityType.is_not_in(["project", "task"])),
        )
}

/// Trashed folders in `window` with nothing left in them. A file its
/// trasher could not change stays live inside a trashed folder; so does the
/// folder.
fn empty_folders_in(window: TrashWindow) -> Condition {
    let outer = || Expr::col((folders::Entity, folders::Column::Id));
    let mut file = Query::select();
    file.expr(Expr::val(1))
        .from(files::Entity)
        .and_where(Expr::col((files::Entity, files::Column::FolderId)).eq(outer()));
    let child = sea_orm::sea_query::Alias::new("child");
    let mut folder = Query::select();
    folder
        .expr(Expr::val(1))
        .from_as(folders::Entity, child.clone())
        .and_where(Expr::col((child, folders::Column::ParentId)).eq(outer()));
    Condition::all()
        .add(folders::Column::DeletedAt.gte(window.from))
        .add(folders::Column::DeletedAt.lt(window.until))
        .add(Expr::exists(file).not())
        .add(Expr::exists(folder).not())
}

/// Keys of `keys` a row that stays still points at: another file, a project
/// file, or the attachment of a mail.
async fn still_referenced(
    db: &PgPool,
    keys: &[String],
    file_ids: &[String],
) -> Result<Vec<String>, DbErr> {
    if keys.is_empty() {
        return Ok(Vec::new());
    }
    let db = &orm(db);
    let mut rows: Vec<(Option<String>, Option<String>)> = files::Entity::find()
        .select_only()
        .columns([files::Column::FileKey, files::Column::StoragePath])
        .filter(
            Condition::any()
                .add(files::Column::FileKey.is_in(keys))
                .add(files::Column::StoragePath.is_in(keys)),
        )
        .filter(files::Column::Id.is_not_in(file_ids))
        .into_tuple()
        .all(db)
        .await?;
    rows.extend(
        project_files::Entity::find()
            .select_only()
            .columns([
                project_files::Column::FileKey,
                project_files::Column::StoragePath,
            ])
            .filter(
                Condition::any()
                    .add(project_files::Column::FileKey.is_in(keys))
                    .add(project_files::Column::StoragePath.is_in(keys)),
            )
            .into_tuple::<(Option<String>, Option<String>)>()
            .all(db)
            .await?,
    );
    let mail: Vec<Option<String>> = mail_attachments::Entity::find()
        .select_only()
        .column(mail_attachments::Column::StoragePath)
        .filter(mail_attachments::Column::StoragePath.is_in(keys))
        .filter(mail_attachments::Column::DeletedAt.is_null())
        .into_tuple()
        .all(db)
        .await?;
    Ok(rows
        .into_iter()
        .flat_map(|(key, path)| [key, path])
        .chain(mail)
        .flatten()
        .collect())
}

/// Forgets the public links of purged files. File ids are generated and
/// unique across workspaces. A failure is logged: the tenant row goes with
/// the file, so the link is dead either way.
pub async fn forget_purged_links(master: Option<&PgPool>, file_ids: &[String]) {
    let Some(master) = master else {
        return;
    };
    if file_ids.is_empty() {
        return;
    }
    let deleted = drive_link_registry::Entity::delete_many()
        .filter(drive_link_registry::Column::FileId.is_in(file_ids.iter().map(String::as_str)))
        .exec(&orm(master))
        .await;
    if let Err(error) = deleted {
        tracing::warn!(%error, "drive: forgetting the public links of purged files failed");
    }
}

/// The next batch of trashed files after `cursor`: their objects from every
/// bucket, then their rows, so a failure in between finds them again. The
/// last id, while there may be more.
async fn purge_batch(
    db: &PgPool,
    master: Option<&PgPool>,
    stores: &[Arc<dyn DynFileStore>],
    options: PurgeOptions,
    cursor: &str,
    total: &mut DrivePurged,
) -> Result<Option<String>, String> {
    let text = |error: DbErr| error.to_string();
    let batch: Vec<(String, Option<String>, String)> = files::Entity::find()
        .select_only()
        .columns([
            files::Column::Id,
            files::Column::FileKey,
            files::Column::StoragePath,
        ])
        .filter(trashed_files_in(options.window))
        .filter(files::Column::Id.gt(cursor))
        .order_by_asc(files::Column::Id)
        .limit(BATCH_SIZE)
        .into_tuple()
        .all(&orm(db))
        .await
        .map_err(text)?;
    let ids: Vec<String> = batch.iter().map(|row| row.0.clone()).collect();
    let Some(last) = ids.last().cloned() else {
        return Ok(None);
    };
    let mut keys: Vec<String> = batch
        .into_iter()
        .filter_map(|(_, key, path)| {
            [key.unwrap_or_default(), path]
                .into_iter()
                .find(|key| !key.is_empty())
        })
        .collect();
    keys.extend(list_document_snapshot_keys(db, &ids).await.map_err(text)?);
    let kept = still_referenced(db, &keys, &ids).await.map_err(text)?;
    keys.retain(|key| !kept.contains(key));
    keys.sort_unstable();
    keys.dedup();
    let removed = remove_objects(stores, &keys, options.mode).await?;
    if options.mode == PurgeMode::Delete {
        let presentations = presentation_ids(db, &ids).await.map_err(text)?;
        purge_trashed(db, &ids, &[]).await.map_err(text)?;
        if let Some(master) = master
            && let Err(error) = revoke_presentation_links(master, &presentations).await
        {
            tracing::warn!(%error, "drive: revoking the links of purged presentations failed");
        }
        forget_purged_links(master, &ids).await;
    }
    total.files += ids.len();
    total.objects += removed.objects;
    total.bytes += removed.bytes;
    Ok((u64::try_from(ids.len()).unwrap_or(0) == BATCH_SIZE).then_some(last))
}

/// Deletes the folders in `window` that hold nothing any more.
async fn purge_folders(db: &PgPool, options: PurgeOptions) -> Result<usize, DbErr> {
    let db = &orm(db);
    if options.mode == PurgeMode::Count {
        let trashed = folders::Entity::find()
            .filter(folders::Column::DeletedAt.gte(options.window.from))
            .filter(folders::Column::DeletedAt.lt(options.window.until))
            .count(db)
            .await?;
        return Ok(usize::try_from(trashed).unwrap_or(usize::MAX));
    }
    let mut purged = 0;
    for _ in 0..MAX_FOLDER_PASSES {
        let deleted = folders::Entity::delete_many()
            .filter(empty_folders_in(options.window))
            .exec(db)
            .await?
            .rows_affected;
        purged += usize::try_from(deleted).unwrap_or(0);
        if deleted == 0 {
            break;
        }
    }
    Ok(purged)
}

/// Deletes a workspace's trash for good, or counts it: the files (`stores`:
/// every bucket they may sit in), then the folders left empty.
pub async fn purge_trash(
    db: &PgPool,
    master: Option<&PgPool>,
    stores: &[Arc<dyn DynFileStore>],
    options: PurgeOptions,
) -> Result<DrivePurged, String> {
    let mut total = DrivePurged::default();
    let mut cursor = String::new();
    for _ in 0..options.max_batches {
        match purge_batch(db, master, stores, options, &cursor, &mut total).await? {
            Some(last) => cursor = last,
            None => break,
        }
    }
    total.folders = purge_folders(db, options)
        .await
        .map_err(|error| error.to_string())?;
    Ok(total)
}

/// When the next of the workspace's trash is due; `None` when there is none.
pub async fn next_due_at(db: &PgPool) -> Result<Option<OffsetDateTime>, DbErr> {
    let window = TrashWindow::upcoming();
    let db = &orm(db);
    let file: Option<Option<PrimitiveDateTime>> = files::Entity::find()
        .select_only()
        .column_as(files::Column::DeletedAt.min(), "earliest")
        .filter(trashed_files_in(window))
        .into_tuple()
        .one(db)
        .await?;
    let folder: Option<Option<PrimitiveDateTime>> = folders::Entity::find()
        .select_only()
        .column_as(folders::Column::DeletedAt.min(), "earliest")
        .filter(empty_folders_in(window))
        .into_tuple()
        .one(db)
        .await?;
    Ok([file.flatten(), folder.flatten()]
        .into_iter()
        .flatten()
        .min()
        .map(due_at))
}

/// One daily tick: the due workspaces of the master database's index, each
/// purged and re-scheduled.
pub async fn run_drive_trash_purge(
    master: &PgPool,
    tenants: &TenantDatabases,
    stores: &[Arc<dyn DynFileStore>],
    now: OffsetDateTime,
) -> DriveTrashTick {
    if stores.is_empty() {
        tracing::warn!("[DriveTrash] no object storage configured; skipping sweep");
        return DriveTrashTick::default();
    }
    let options = PurgeOptions::timed(now, MAX_BATCHES);
    let total = std::sync::Mutex::new(DrivePurged::default());
    let sweep = run_sweep(
        master,
        DRIVE_TRASH_KIND,
        now,
        SWEEP_LIMIT,
        Some(RETRY_AFTER),
        |workspace_id, _now| {
            let tenants = Arc::clone(tenants);
            let total = &total;
            async move {
                let db = tenants(workspace_id).await?;
                let done = purge_trash(&db, Some(master), stores, options).await?;
                if let Ok(mut total) = total.lock() {
                    total.files += done.files;
                    total.folders += done.folders;
                    total.objects += done.objects;
                }
                next_due_at(&db).await.map_err(|error| error.to_string())
            }
        },
    )
    .await;
    let purged = total.into_inner().unwrap_or_default();
    DriveTrashTick { sweep, purged }
}
