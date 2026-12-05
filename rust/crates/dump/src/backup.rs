//! `weldsuite backup`: the master database and every tenant database of the
//! install into one dump, each database read in one repeatable-read
//! snapshot. The dump is consistent per database, not across them: a
//! tenant read a minute after the master may have rows the master's
//! snapshot predates, which a restore takes as they are.
//!
//! Every placed workspace is backed up, suspended ones too (`weldsuite
//! migrate` passes those by). A workspace whose database is being moved is
//! left out with a warning, as `migrate` leaves it out; one whose database
//! fails is listed in the manifest's `skipped` and fails the command, so a
//! pre-upgrade hook stops the upgrade instead of going on without it.

use std::collections::BTreeSet;
use std::time::Instant;

use futures_util::StreamExt as _;
use sea_orm::{ColumnTrait, EntityTrait, QueryFilter, QuerySelect};
use serde::Serialize;
use sqlx::{PgConnection, PgPool};
use time::{OffsetDateTime, PrimitiveDateTime};
use weldsuite_db::{Keyring, OrmConn, resolve_database_url};
use weldsuite_migrations::{ACTIVE_DATABASE_MOVE_STATUSES, Folder};
use weldsuite_schema::master::{system_settings, workspace_database_moves as moves, workspaces};

use crate::copy::{self, Level, MIGRATIONS_TABLE};
use crate::manifest::{
    Database, FORMAT, Kind, MANIFEST, Manifest, Skipped, Tenant, VERSION, WrittenBy,
};
use crate::store::Store;
use crate::{DumpError, DumpResult};

/// The master `system_settings` key the install's release is recorded
/// under (`weldsuite migrate` writes it), a JSON string.
pub const RELEASE_SETTING: &str = "install.release";

/// How [`backup`] runs.
#[derive(Debug, Clone)]
pub struct BackupOptions {
    /// Tenant databases read at once.
    pub concurrency: usize,
    /// `eu` or `self-hosted`, for the manifest.
    pub edition: Option<String>,
    pub written_by: WrittenBy,
}

/// One tenant database in the dump.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DatabaseRows {
    pub workspace_id: String,
    pub tag: Option<String>,
    pub tables: usize,
    pub rows: u64,
    pub bytes: u64,
}

/// What [`backup`] wrote.
#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct BackupReport {
    pub id: String,
    /// Where the dump is.
    pub location: String,
    pub release: Option<String>,
    pub master_tag: Option<String>,
    pub master_rows: u64,
    pub tenants: Vec<DatabaseRows>,
    /// Left out on purpose (a database move in progress).
    pub skipped: Vec<Skipped>,
    /// Failed: the dump lacks them, and the command fails.
    pub failed: Vec<Skipped>,
    pub rows: u64,
    pub bytes: u64,
    pub warnings: Vec<String>,
    pub seconds: f64,
}

impl BackupReport {
    /// Every placed workspace's database is in the dump, or was left out on
    /// purpose.
    pub fn ok(&self) -> bool {
        self.failed.is_empty()
    }
}

/// A placed workspace as the backup reads it from the master.
struct Placed {
    id: String,
    database_url: Option<String>,
    deleted: bool,
}

/// One connection to `url`, with no statement cache (a transaction-mode
/// pooler may sit in front).
pub(crate) async fn connect(url: &str, what: &str, application: &str) -> DumpResult<PgConnection> {
    use sqlx::ConnectOptions as _;
    use std::str::FromStr as _;
    let options = sqlx::postgres::PgConnectOptions::from_str(url)
        .map_err(|error| DumpError::failed(&format!("{what}: the address"), error))?
        .statement_cache_capacity(0)
        .application_name(application);
    tokio::time::timeout(weldsuite_migrations::CONNECT_TIMEOUT, options.connect())
        .await
        .map_err(|_| DumpError::Failed(format!("{what}: no answer within the connect timeout")))?
        .map_err(|error| DumpError::failed(&format!("connecting to {what}"), error))
}

/// `BEGIN` a read-only repeatable-read snapshot with the dump's session.
pub(crate) async fn snapshot<'c>(
    conn: &'c mut PgConnection,
    what: &str,
) -> DumpResult<sqlx::Transaction<'c, sqlx::Postgres>> {
    let mut tx =
        sqlx::Connection::begin_with(conn, "BEGIN ISOLATION LEVEL REPEATABLE READ, READ ONLY")
            .await
            .map_err(|error| DumpError::failed(&format!("a snapshot of {what}"), error))?;
    copy::set_session(&mut tx).await?;
    Ok(tx)
}

/// The release master `system_settings` records, if it does.
pub(crate) async fn recorded_release(conn: &mut PgConnection) -> DumpResult<Option<String>> {
    let row = system_settings::Entity::find()
        .filter(system_settings::Column::Key.eq(RELEASE_SETTING))
        .one(&OrmConn::new(conn))
        .await
        .map_err(|error| DumpError::failed("reading the install's release", error))?;
    Ok(row
        .and_then(|row| row.value)
        .and_then(|value| value.as_str().map(str::to_owned))
        .filter(|release| !release.trim().is_empty()))
}

/// The placed workspaces, and the ones a database move owns right now.
async fn placed(conn: &mut PgConnection) -> DumpResult<(Vec<Placed>, BTreeSet<String>)> {
    let rows: Vec<(String, Option<String>, Option<PrimitiveDateTime>)> = workspaces::Entity::find()
        .select_only()
        .columns([
            workspaces::Column::Id,
            workspaces::Column::DatabaseUrl,
            workspaces::Column::DeletedAt,
        ])
        .filter(workspaces::Column::NeonProjectId.is_not_null())
        .into_tuple()
        .all(&OrmConn::new(&mut *conn))
        .await
        .map_err(|error| DumpError::failed("reading the workspaces", error))?;
    let moving: Vec<String> = moves::Entity::find()
        .select_only()
        .column(moves::Column::WorkspaceId)
        .filter(moves::Column::Status.is_in(ACTIVE_DATABASE_MOVE_STATUSES))
        .into_tuple()
        .all(&OrmConn::new(&mut *conn))
        .await
        .map_err(|error| DumpError::failed("reading the database moves", error))?;
    Ok((
        rows.into_iter()
            .map(|(id, database_url, deleted_at)| Placed {
                id,
                database_url,
                deleted: deleted_at.is_some(),
            })
            .collect(),
        moving.into_iter().collect(),
    ))
}

/// The master database in the snapshot `tx` is: its level and tables.
async fn dump_master(conn: &mut PgConnection, store: &Store) -> DumpResult<(Database, Level)> {
    let level = copy::level(conn, Folder::Master).await?;
    let (tables, sequences) = copy::dump_database(conn, store, "master", &[MIGRATIONS_TABLE])
        .await
        .map_err(|error| error.about("master"))?;
    Ok((
        Database {
            path: "master".to_owned(),
            tag: level.tag.clone(),
            gaps: level.gaps.clone(),
            tables,
            sequences,
        },
        level,
    ))
}

/// One tenant database into `tenants/<id>`.
async fn dump_tenant(
    store: &Store,
    keyring: &Keyring,
    workspace: &Placed,
) -> DumpResult<(Tenant, Level)> {
    let id = workspace.id.as_str();
    let stored = workspace
        .database_url
        .as_deref()
        .ok_or_else(|| DumpError::Failed("no database address is stored".to_owned()))?;
    let url = resolve_database_url(stored, id, keyring).map_err(|error| {
        DumpError::Failed(format!(
            "its database address would not open ({error}): DATABASE_ENCRYPTION_KEY and \
             DATABASE_ENCRYPTION_KEY_V2 must be the server's"
        ))
    })?;
    let mut conn = connect(&url, "its database", "weldsuite backup").await?;
    let path = format!("tenants/{id}");
    let result = async {
        let mut tx = snapshot(&mut conn, "its database").await?;
        let level = copy::level(&mut tx, Folder::Tenant).await?;
        if level.unknown > 0 {
            return Err(DumpError::refused(format!(
                "it has {} migration(s) this release doesn't know: back it up with the release \
                 that applied them",
                level.unknown
            )));
        }
        let (tables, sequences) =
            copy::dump_database(&mut tx, store, &path, &[MIGRATIONS_TABLE]).await?;
        let _ = tx.rollback().await;
        Ok((
            Tenant {
                workspace_id: id.to_owned(),
                database: Database {
                    path: path.clone(),
                    tag: level.tag.clone(),
                    gaps: level.gaps.clone(),
                    tables,
                    sequences,
                },
            },
            level,
        ))
    }
    .await;
    let _ = sqlx::Connection::close(conn).await;
    result
}

/// Back up the install whose master `master` is into a new dump under
/// `target`. `env_release` is this process's `WELDSUITE_RELEASE`, recorded
/// as the dump's release only when the install records none and every
/// database is at this build's migration level (a pre-upgrade hook runs the
/// new release's image against the old release's databases).
pub async fn backup(
    master: &PgPool,
    keyring: &Keyring,
    target: &Store,
    options: &BackupOptions,
    env_release: Option<&str>,
) -> DumpResult<BackupReport> {
    let started = Instant::now();
    let now = OffsetDateTime::now_utc();
    let id = crate::manifest::dump_id("backup", now);
    let store = target.child(&id)?;
    if store.get(MANIFEST).await?.is_some() {
        return Err(DumpError::refused(format!(
            "{} already holds a dump {id}",
            target.describe()
        )));
    }

    let mut master_conn = master
        .acquire()
        .await
        .map_err(|error| DumpError::failed("connecting to the master database", error))?;
    let mut tx = snapshot(&mut master_conn, "the master database").await?;
    let recorded = recorded_release(&mut tx).await?;
    let (workspaces, moving) = placed(&mut tx).await?;
    let (master_db, master_level) = dump_master(&mut tx, &store).await?;
    let _ = tx.rollback().await;
    drop(master_conn);
    tracing::info!(rows = master_db.rows(), "backup: master database written");

    let mut warnings = Vec::new();
    let (work, mut skipped) = sort_out(workspaces, &moving, &mut warnings);
    let Dumped {
        tenants,
        skipped: more_skipped,
        failed,
        at_latest,
    } = dump_tenants(&store, keyring, work, options.concurrency).await;
    skipped.extend(more_skipped);
    skipped.sort_by(|a, b| a.workspace_id.cmp(&b.workspace_id));

    let release = recorded.or_else(|| {
        if master_level.at_latest() && at_latest {
            env_release.map(str::to_owned)
        } else {
            warnings.push(
                "The install records no release and its databases are not at this build's \
                 migration level: the dump names no release, and a restore checks the migration \
                 tags only."
                    .to_owned(),
            );
            None
        }
    });

    let manifest = Manifest {
        format: FORMAT.to_owned(),
        version: VERSION,
        kind: Kind::Backup,
        id: id.clone(),
        edition: options.edition.clone(),
        release: release.clone(),
        written_by: options.written_by.clone(),
        created_at: crate::manifest::timestamp(now),
        session: crate::manifest::session(),
        master: Some(master_db),
        tenants,
        skipped: skipped.iter().chain(&failed).cloned().collect(),
        workspace: None,
        files: None,
    };
    write_manifest(&store, &manifest).await?;

    Ok(BackupReport {
        id,
        location: store.describe(),
        release,
        master_tag: manifest.master.as_ref().and_then(|db| db.tag.clone()),
        master_rows: manifest.master.as_ref().map_or(0, Database::rows),
        tenants: manifest
            .tenants
            .iter()
            .map(|tenant| DatabaseRows {
                workspace_id: tenant.workspace_id.clone(),
                tag: tenant.database.tag.clone(),
                tables: tenant.database.tables.len(),
                rows: tenant.database.rows(),
                bytes: tenant.database.bytes(),
            })
            .collect(),
        skipped,
        failed,
        rows: manifest.rows(),
        bytes: manifest.master.as_ref().map_or(0, Database::bytes)
            + manifest
                .tenants
                .iter()
                .map(|tenant| tenant.database.bytes())
                .sum::<u64>(),
        warnings,
        seconds: started.elapsed().as_secs_f64(),
    })
}

/// The workspaces whose databases go in, and the ones left out: being moved,
/// or not provisioned yet.
fn sort_out(
    workspaces: Vec<Placed>,
    moving: &BTreeSet<String>,
    warnings: &mut Vec<String>,
) -> (Vec<Placed>, Vec<Skipped>) {
    let mut work = Vec::new();
    let mut skipped = Vec::new();
    for workspace in workspaces {
        if moving.contains(&workspace.id) {
            warnings.push(format!(
                "{}: a database move is in progress; its database is not in the backup",
                workspace.id
            ));
            skipped.push(Skipped {
                workspace_id: workspace.id,
                reason: "a database move was in progress".to_owned(),
            });
        } else if workspace.database_url.is_none() {
            skipped.push(Skipped {
                workspace_id: workspace.id,
                reason: "its database was still being provisioned".to_owned(),
            });
        } else {
            work.push(workspace);
        }
    }
    (work, skipped)
}

/// The tenant databases [`dump_tenants`] wrote, and the ones it did not.
struct Dumped {
    tenants: Vec<Tenant>,
    /// Deleted workspaces whose database did not answer.
    skipped: Vec<Skipped>,
    failed: Vec<Skipped>,
    /// Whether every database written is at this build's migration level.
    at_latest: bool,
}

/// Each workspace's database into the dump, `concurrency` at a time.
async fn dump_tenants(
    store: &Store,
    keyring: &Keyring,
    work: Vec<Placed>,
    concurrency: usize,
) -> Dumped {
    let results: Vec<(Placed, DumpResult<(Tenant, Level)>)> = futures_util::stream::iter(work)
        .map(|workspace| async move {
            let result = dump_tenant(store, keyring, &workspace).await;
            (workspace, result)
        })
        .buffer_unordered(concurrency.max(1))
        .collect()
        .await;
    let mut dumped = Dumped {
        tenants: Vec::new(),
        skipped: Vec::new(),
        failed: Vec::new(),
        at_latest: true,
    };
    for (workspace, result) in results {
        match result {
            Ok((tenant, level)) => {
                dumped.at_latest &= level.at_latest();
                dumped.tenants.push(tenant);
            }
            Err(error) if workspace.deleted => dumped.skipped.push(Skipped {
                workspace_id: workspace.id,
                reason: format!("deleted, and its database did not answer: {error}"),
            }),
            Err(error) => {
                tracing::error!(workspace = %workspace.id, %error, "backup: a tenant database failed");
                dumped.failed.push(Skipped {
                    workspace_id: workspace.id,
                    reason: format!("failed: {error}"),
                });
            }
        }
    }
    dumped
        .tenants
        .sort_by(|a, b| a.workspace_id.cmp(&b.workspace_id));
    dumped
        .failed
        .sort_by(|a, b| a.workspace_id.cmp(&b.workspace_id));
    dumped
}

/// The manifest, last: a dump without one never finished.
pub(crate) async fn write_manifest(store: &Store, manifest: &Manifest) -> DumpResult<()> {
    let text = serde_json::to_vec_pretty(manifest)
        .map_err(|error| DumpError::failed("writing the manifest", error))?;
    store.put(MANIFEST, text).await
}

/// The manifest of the dump in `store`, checked to be one this build reads.
pub async fn read_manifest(store: &Store) -> DumpResult<Manifest> {
    let bytes = store.get(MANIFEST).await?.ok_or_else(|| {
        DumpError::refused(format!(
            "{} holds no {MANIFEST}: not a dump, or one that never finished",
            store.describe()
        ))
    })?;
    let manifest: Manifest = serde_json::from_slice(&bytes)
        .map_err(|error| DumpError::refused(format!("{MANIFEST} does not read: {error}")))?;
    if manifest.format != FORMAT {
        return Err(DumpError::refused(format!(
            "{MANIFEST} is not a WeldSuite dump (format {:?})",
            manifest.format
        )));
    }
    if manifest.version > VERSION {
        return Err(DumpError::refused(format!(
            "the dump is format {}, this release reads up to {VERSION}: use a newer release",
            manifest.version
        )));
    }
    Ok(manifest)
}
