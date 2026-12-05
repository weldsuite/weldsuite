//! `weldsuite restore`: a backup into an empty install of the same release.
//!
//! Refused unless the install has no workspaces yet, its master database is
//! at exactly the backup's migration level, and (when both are known) its
//! release is the backup's. The master database is loaded in one
//! transaction, except what belongs to this install: its shards
//! (`neon_shared_projects`, `database_pool`), its database moves and its own
//! `install.*` settings. Each workspace's database is then made again on
//! this install's shards at the backup's level for it, loaded, migrated to
//! this release (a suspended workspace's database may lag), and the
//! workspace marked ready. A workspace whose database is not in the backup
//! is left `failed`, with the reason, for staff to see.

use std::collections::BTreeSet;
use std::time::Instant;

use futures_util::StreamExt as _;
use sea_orm::sea_query::Expr;
use sea_orm::{
    ActiveModelTrait as _, ColumnTrait, EntityTrait, IntoActiveModel as _, PaginatorTrait,
    QueryFilter, QuerySelect,
};
use serde::Serialize;
use serde_json::json;
use sqlx::PgPool;
use time::PrimitiveDateTime;
use weldsuite_db::OrmConn;
use weldsuite_migrations::{DatabaseOptions, Folder, Journal, migrate_database};
use weldsuite_ports::DatabaseUrl;
use weldsuite_schema::master::{system_settings, workspaces};

use crate::backup::{connect, read_manifest, recorded_release};
use crate::copy::{self, MIGRATIONS_TABLE};
use crate::manifest::{Kind, Manifest, Skipped, Tenant};
use crate::moves::{self, Start};
use crate::store::Store;
use crate::{Actor, DumpError, DumpResult, LevelProvisioner};

/// Master tables a restore keeps as this install has them.
pub const INSTALL_TABLES: &[&str] = &[
    "database_pool",
    "neon_shared_projects",
    "workspace_database_moves",
];

/// The `system_settings` keys this install keeps (its id and release
/// history): `install.` and on.
pub const INSTALL_SETTINGS: &str = "install.";

/// How [`restore`] runs.
#[derive(Debug, Clone)]
pub struct RestoreOptions {
    /// Tenant databases loaded at once.
    pub concurrency: usize,
    pub actor: Actor,
    /// This process's `WELDSUITE_RELEASE`: this install's release when its
    /// master records none.
    pub release: Option<String>,
}

/// One tenant database restored.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Restored {
    pub workspace_id: String,
    /// The level it was backed up at.
    pub tag: Option<String>,
    pub rows: u64,
    /// Migrations applied after the load.
    pub migrations_after: Vec<String>,
}

/// What [`restore`] did.
#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RestoreReport {
    pub id: String,
    pub release: Option<String>,
    pub master_rows: u64,
    pub tenants: Vec<Restored>,
    /// Workspaces whose database failed to load: left `failed`.
    pub failed: Vec<Skipped>,
    /// Workspaces the backup has no database for: left `failed`.
    pub not_in_backup: Vec<Skipped>,
    pub warnings: Vec<String>,
    pub seconds: f64,
}

impl RestoreReport {
    pub fn ok(&self) -> bool {
        self.failed.is_empty()
    }
}

/// What [`check`] found: the manifest, if the install can take it.
#[derive(Debug, Clone)]
pub struct Checked {
    pub manifest: Manifest,
    pub warnings: Vec<String>,
}

/// Whether the backup in `store` can go into the install whose master
/// `master` is; writes nothing.
pub async fn check(master: &PgPool, store: &Store, release: Option<&str>) -> DumpResult<Checked> {
    let manifest = read_manifest(store).await?;
    if manifest.kind != Kind::Backup {
        return Err(DumpError::refused(
            "this dump is a workspace export: bring it in with `weldsuite workspace import`",
        ));
    }
    let Some(dumped) = &manifest.master else {
        return Err(DumpError::refused("the backup has no master database"));
    };
    let mut warnings = Vec::new();
    let mut conn = master
        .acquire()
        .await
        .map_err(|error| DumpError::failed("connecting to the master database", error))?;
    let level = copy::level(&mut conn, Folder::Master).await?;
    if level.tag != dumped.tag || level.gaps != dumped.gaps {
        return Err(DumpError::refused(format!(
            "the backup's master database is at migration {}, this install's at {}: restore into \
             an empty install of the backup's release{}",
            dumped.tag.as_deref().unwrap_or("(none)"),
            level.tag.as_deref().unwrap_or("(none)"),
            manifest
                .release
                .as_deref()
                .map(|release| format!(" ({release})"))
                .unwrap_or_default()
        )));
    }
    let ours = recorded_release(&mut conn)
        .await?
        .or_else(|| release.map(str::to_owned));
    match (&manifest.release, &ours) {
        (Some(theirs), Some(ours)) if theirs != ours => {
            return Err(DumpError::refused(format!(
                "the backup is of release {theirs}, this install runs {ours}: restore into an \
                 empty install of {theirs}"
            )));
        }
        (None, _) => warnings.push(
            "The backup names no release: only the migration levels were compared.".to_owned(),
        ),
        _ => {}
    }
    let existing = workspaces::Entity::find()
        .count(&OrmConn::new(&mut conn))
        .await
        .map_err(|error| DumpError::failed("counting the workspaces", error))?;
    if existing > 0 {
        return Err(DumpError::refused(format!(
            "this install already has {existing} workspace(s): a restore goes into an empty \
             install (one workspace goes in with `weldsuite workspace import`)"
        )));
    }
    for tenant in &manifest.tenants {
        copy::tenant_journal_at(tenant.database.tag.as_deref(), &tenant.database.gaps)
            .map_err(|error| error.about(&tenant.workspace_id))?;
    }
    Ok(Checked { manifest, warnings })
}

/// Restore the backup in `store` (a dump's own folder) into the install
/// whose master `master` is, its tenant databases on `provisioner`'s
/// shards.
pub async fn restore(
    master: &PgPool,
    provisioner: &dyn LevelProvisioner,
    store: &Store,
    options: &RestoreOptions,
) -> DumpResult<RestoreReport> {
    let started = Instant::now();
    let Checked {
        manifest,
        mut warnings,
    } = check(master, store, options.release.as_deref()).await?;
    let in_dump: BTreeSet<&str> = manifest
        .tenants
        .iter()
        .map(|tenant| tenant.workspace_id.as_str())
        .collect();
    let not_in_backup = load_master(master, store, &manifest, &in_dump).await?;
    tracing::info!("restore: master database loaded");

    let concurrency = options.concurrency.max(1);
    let results: Vec<(&Tenant, DumpResult<Restored>)> =
        futures_util::stream::iter(&manifest.tenants)
            .map(|tenant| async move {
                let result =
                    restore_tenant(master, provisioner, store, tenant, &options.actor).await;
                (tenant, result)
            })
            .buffer_unordered(concurrency)
            .collect()
            .await;
    let mut tenants = Vec::new();
    let mut failed = Vec::new();
    for (tenant, result) in results {
        match result {
            Ok(restored) => tenants.push(restored),
            Err(error) => {
                tracing::error!(workspace = %tenant.workspace_id, %error, "restore: a tenant database failed");
                failed.push(Skipped {
                    workspace_id: tenant.workspace_id.clone(),
                    reason: error.to_string(),
                });
            }
        }
    }
    tenants.sort_by(|a, b| a.workspace_id.cmp(&b.workspace_id));
    failed.sort_by(|a, b| a.workspace_id.cmp(&b.workspace_id));
    if !not_in_backup.is_empty() {
        warnings.push(format!(
            "{} workspace(s) had no database in the backup and are left failed",
            not_in_backup.len()
        ));
    }
    Ok(RestoreReport {
        id: manifest.id.clone(),
        release: manifest.release.clone(),
        master_rows: manifest
            .master
            .as_ref()
            .map_or(0, crate::manifest::Database::rows),
        tenants,
        failed,
        not_in_backup,
        warnings,
        seconds: started.elapsed().as_secs_f64(),
    })
}

/// The master database in one transaction; then every workspace's
/// placement cleared (its database is made again here), `provisioning` if
/// the backup has its database, else `failed`. Returns the latter.
async fn load_master(
    master: &PgPool,
    store: &Store,
    manifest: &Manifest,
    in_dump: &BTreeSet<&str>,
) -> DumpResult<Vec<Skipped>> {
    let Some(dumped) = &manifest.master else {
        return Err(DumpError::refused("the backup has no master database"));
    };
    let failed = |what: &'static str| move |error: sea_orm::DbErr| DumpError::failed(what, error);
    let mut conn = master
        .acquire()
        .await
        .map_err(|error| DumpError::failed("connecting to the master database", error))?;
    let mut tx = sqlx::Connection::begin(&mut *conn)
        .await
        .map_err(|error| DumpError::failed("starting the master load", error))?;
    copy::set_session(&mut tx).await?;
    let ours = system_settings::Entity::find()
        .filter(system_settings::Column::Key.starts_with(INSTALL_SETTINGS))
        .all(&OrmConn::new(&mut tx))
        .await
        .map_err(failed("reading this install's settings"))?;
    let mut keep: Vec<&str> = INSTALL_TABLES.to_vec();
    keep.push(MIGRATIONS_TABLE);
    let (_, lifted) = copy::load_rows(&mut tx, store, &dumped.tables, &dumped.sequences, &keep)
        .await
        .map_err(|error| error.about("master"))?;
    // The placements point at the backed-up install's shards, which this
    // install doesn't have: cleared before the keys go back on.
    let placed: Vec<String> = workspaces::Entity::find()
        .select_only()
        .column(workspaces::Column::Id)
        .filter(workspaces::Column::NeonProjectId.is_not_null())
        .into_tuple()
        .all(&OrmConn::new(&mut tx))
        .await
        .map_err(failed("reading the workspaces"))?;
    clear_placement(&mut tx).await?;
    copy::put_back(&mut tx, &lifted)
        .await
        .map_err(|error| error.about("master"))?;
    {
        let db = OrmConn::new(&mut tx);
        system_settings::Entity::delete_many()
            .filter(system_settings::Column::Key.starts_with(INSTALL_SETTINGS))
            .exec(&db)
            .await
            .map_err(failed("putting back this install's settings"))?;
        for row in ours {
            row.into_active_model()
                .reset_all()
                .insert(&db)
                .await
                .map_err(failed("putting back this install's settings"))?;
        }
    }
    let mut not_in_backup = Vec::new();
    for id in placed {
        if in_dump.contains(id.as_str()) {
            continue;
        }
        let reason = manifest
            .skipped
            .iter()
            .find(|skipped| skipped.workspace_id == id)
            .map_or_else(
                || "its database was not in the backup".to_owned(),
                |skipped| format!("its database was not in the backup: {}", skipped.reason),
            );
        workspaces::Entity::update_many()
            .col_expr(
                workspaces::Column::ProvisioningStatus,
                Expr::value("failed"),
            )
            .col_expr(
                workspaces::Column::ProvisioningError,
                Expr::value(reason.clone()),
            )
            .filter(workspaces::Column::Id.eq(id.as_str()))
            .exec(&OrmConn::new(&mut tx))
            .await
            .map_err(failed("marking a workspace without its database"))?;
        not_in_backup.push(Skipped {
            workspace_id: id,
            reason,
        });
    }
    tx.commit()
        .await
        .map_err(|error| DumpError::failed("committing the master load", error))?;
    Ok(not_in_backup)
}

/// Every workspace's database placement cleared, `provisioning`.
pub(crate) async fn clear_placement(conn: &mut sqlx::PgConnection) -> DumpResult<()> {
    use workspaces::Column;
    let none: Option<String> = None;
    let never: Option<PrimitiveDateTime> = None;
    workspaces::Entity::update_many()
        .col_expr(Column::NeonProjectId, Expr::value(none.clone()))
        .col_expr(Column::NeonDatabaseName, Expr::value(none.clone()))
        .col_expr(Column::SharedProjectId, Expr::value(none.clone()))
        .col_expr(Column::NeonBranchId, Expr::value(none.clone()))
        .col_expr(Column::NeonRoleName, Expr::value(none.clone()))
        .col_expr(Column::NeonRegion, Expr::value(none.clone()))
        .col_expr(Column::DatabaseUrl, Expr::value(none.clone()))
        .col_expr(Column::DatabaseProvisionedAt, Expr::value(never))
        .col_expr(Column::ProvisioningError, Expr::value(none))
        .col_expr(Column::ProvisioningStatus, Expr::value("provisioning"))
        .exec(&OrmConn::new(conn))
        .await
        .map(drop)
        .map_err(|error| DumpError::failed("clearing the old database placements", error))
}

/// One workspace's database: made at the backup's level, loaded, migrated,
/// ready. On failure the workspace is left `failed` with the error.
async fn restore_tenant(
    master: &PgPool,
    provisioner: &dyn LevelProvisioner,
    store: &Store,
    tenant: &Tenant,
    actor: &Actor,
) -> DumpResult<Restored> {
    let id = tenant.workspace_id.as_str();
    let move_id = moves::start(
        master,
        &Start {
            workspace_id: id,
            kind: "restore",
            status: "copying",
            actor: &actor.0,
            reason: "weldsuite restore",
        },
    )
    .await?;
    let loaded = match load_tenant(provisioner, store, tenant).await {
        Ok((restored, _url)) => moves::set_provisioning(master, id, "ready", None)
            .await
            .map(|()| restored),
        Err(error) => Err(error),
    };
    match loaded {
        Ok(restored) => {
            moves::finish(
                master,
                &move_id,
                json!({
                    "level": restored.tag,
                    "rows": restored.rows,
                    "migrationsAfter": restored.migrations_after,
                }),
            )
            .await?;
            Ok(restored)
        }
        Err(error) => {
            let message = error.to_string();
            moves::fail(master, &move_id, &message).await;
            let _ = moves::set_provisioning(master, id, "failed", Some(&message)).await;
            Err(error)
        }
    }
}

/// Provision `tenant`'s database at its dump level and load it; then bring
/// it to this release. Returns its URL; the caller marks the workspace
/// ready.
pub(crate) async fn load_tenant(
    provisioner: &dyn LevelProvisioner,
    store: &Store,
    tenant: &Tenant,
) -> DumpResult<(Restored, DatabaseUrl)> {
    let id = tenant.workspace_id.as_str();
    let database = &tenant.database;
    let journal = copy::tenant_journal_at(database.tag.as_deref(), &database.gaps)?;
    let url = provisioner
        .provision_at(id, journal)
        .await
        .map_err(|error| DumpError::failed("a database on this install", error))?;
    let what = "its new database";
    let mut conn = connect(url.expose(), what, "weldsuite restore").await?;
    let loaded = async {
        let level = copy::level(&mut conn, Folder::Tenant).await?;
        if level.tag != database.tag || level.gaps != database.gaps {
            return Err(DumpError::refused(format!(
                "its database on this install is at migration {}, not the backup's {}: a \
                 database of that name was there already; drop it and run the restore again",
                level.tag.as_deref().unwrap_or("(none)"),
                database.tag.as_deref().unwrap_or("(none)")
            )));
        }
        let mut tx = sqlx::Connection::begin(&mut conn)
            .await
            .map_err(|error| DumpError::failed("starting the load", error))?;
        copy::set_session(&mut tx).await?;
        let rows =
            copy::load_database(&mut tx, store, &database.tables, &database.sequences, &[]).await?;
        tx.commit()
            .await
            .map_err(|error| DumpError::failed("committing the load", error))?;
        Ok(rows)
    }
    .await;
    let _ = sqlx::Connection::close(conn).await;
    let rows = loaded?;

    let outcome = migrate_database(
        url.expose(),
        Journal::embedded(Folder::Tenant),
        DatabaseOptions {
            apply_skipped: true,
            check_only: false,
        },
    )
    .await
    .map_err(|error| DumpError::failed("the migrations since", error))?;
    if let Some(gap) = outcome.journal_gap {
        return Err(DumpError::Failed(format!(
            "still not at the journal level after the load: {gap}"
        )));
    }
    let mut conn = connect(url.expose(), what, "weldsuite restore").await?;
    let views = copy::refresh_materialized_views(&mut conn).await;
    let _ = sqlx::Connection::close(conn).await;
    views?;
    let restored = Restored {
        workspace_id: id.to_owned(),
        tag: database.tag.clone(),
        rows,
        migrations_after: outcome
            .applied
            .into_iter()
            .chain(outcome.applied_skipped)
            .collect(),
    };
    Ok((restored, url))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_install_tables_are_master_tables() {
        let names: BTreeSet<&str> = weldsuite_schema::master::tables()
            .into_iter()
            .map(|table| table.ddl.name)
            .collect();
        for table in INSTALL_TABLES {
            assert!(names.contains(table), "{table}");
        }
    }
}
