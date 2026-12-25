//! `weldsuite workspace export` and `import`: one workspace from one install
//! to another, as a dump of its tenant database, its master rows and its
//! files.
//!
//! **Export.** The workspace is soft-locked first (a `soft_locked` database
//! move: it reads but does not write), and the export waits for every
//! server to see that (they cache a workspace for up to five minutes)
//! before it reads. Its tenant database and its master rows are then read,
//! each in one repeatable-read snapshot; the master rows are the ones
//! [`crate::rules`] assigns to it, its database placement left out. Its
//! files are the objects under `workspaces/<id>/` and
//! `workspaces/<organization>/` in the install's private and public
//! buckets. The lock is released at the end, unless asked to keep it (the
//! workspace moves for good and should not change on the old install any
//! more).
//!
//! **Import.** Refused when this install already has the workspace's id or
//! (without a new one) its slug, or when the dump is from a newer release.
//! The identity provider gets the workspace's organization (the old one if
//! this install shares the provider, else a new one), the master rows go
//! in in one transaction (organization ids rewritten, the plan mapped),
//! the database is made on this install's shards at the dump's level,
//! loaded and migrated to this release, the files are put back under the
//! same keys, and every member is invited again by email: their rows stay,
//! pending, until they accept (identity sync then binds them). Records keep
//! the user ids of the old install for who did what.

use std::collections::BTreeMap;
use std::sync::Arc;
use std::time::{Duration, Instant};

use futures_util::TryStreamExt;
use sea_orm::sea_query::Expr;
use sea_orm::{ColumnTrait, Condition, EntityTrait, QueryFilter, QuerySelect};
use serde::{Deserialize, Serialize};
use serde_json::json;
use sqlx::{PgConnection, PgPool};
use time::OffsetDateTime;
use weldsuite_db::{Keyring, OrmConn, resolve_database_url};
use weldsuite_migrations::{Folder, Journal};
use weldsuite_ports::{
    ByteStream, DatabaseUrl, DynFileStore, Identity, NewInvitation, NewOrganization, PutOptions,
    put_streamed,
};
use weldsuite_schema::master::{plans, user_apps, workspaces};
use weldsuite_schema::tenant::workspace_members as members;

use crate::backup::{connect, read_manifest, recorded_release, snapshot, write_manifest};
use crate::copy::{self, MIGRATIONS_TABLE};
use crate::manifest::{
    Database, FORMAT, FileObject, Files, Kind, Manifest, Table, Tenant, VERSION, WorkspaceInfo,
    WrittenBy,
};
use crate::moves::{self, Start};
use crate::rules::{MASTER, PLACEMENT_COLUMNS, Rule};
use crate::sql;
use crate::store::{Measured, Store};
use crate::{Actor, DumpError, DumpResult, LevelProvisioner};

/// How long servers may keep a workspace cached (`WorkspaceConfig::cache_ttl`):
/// what an export waits after locking, by default.
pub const DEFAULT_SETTLE: Duration = Duration::from_secs(300);

/// The install's buckets, as the file store port reaches them.
#[derive(Clone, Default)]
pub struct Buckets {
    pub private: Option<Arc<dyn DynFileStore>>,
    pub public: Option<Arc<dyn DynFileStore>>,
}

impl Buckets {
    fn named(&self) -> [(&'static str, Option<&Arc<dyn DynFileStore>>); 2] {
        [
            ("private", self.private.as_ref()),
            ("public", self.public.as_ref()),
        ]
    }

    /// The bucket a manifest's [`FileObject::bucket`] names.
    pub fn by_name(&self, name: &str) -> Option<&Arc<dyn DynFileStore>> {
        self.named()
            .into_iter()
            .find(|(bucket, _)| *bucket == name)
            .and_then(|(_, store)| store)
    }
}

/// The key roots an owner's export (Settings → Data export) takes the
/// workspace's objects from, in the private and public buckets, each
/// followed by the workspace's id or organization id: the roots the
/// deletion purge empties (`FILE_ROOTS` in `weldsuite-core-onboarding`),
/// less its scratch folders and the exports themselves. A test there keeps
/// the two lists in step.
pub const OWNER_EXPORT_ROOTS: &[&str] = &[
    "workspaces/",
    "desk/",
    "widgets/",
    "bound/",
    "reach/",
    "port-orders/",
    "storefront-deployments/",
    "merge-security/",
];

/// Where the bundles of the apps a workspace owns are, each followed by
/// the app's id.
pub const APP_ROOT: &str = "user-apps/";

/// The root owners' exports are kept under, in the private bucket:
/// `workspace-exports/<workspace id>/<export id>/`.
pub const OWNER_EXPORTS_ROOT: &str = "workspace-exports/";

/// The databases of a workspace export: its tenant database and its master
/// rows, each read in one snapshot. What [`export_databases`] answers, for
/// a durable job to keep between its steps.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ExportedDatabases {
    pub workspace: WorkspaceInfo,
    pub master: Database,
    pub tenant: Database,
    /// The install's release, as [`Manifest::release`] tells it.
    pub release: Option<String>,
    /// The apps the workspace owns: their bundles are its files too.
    #[serde(default)]
    pub apps: Vec<String>,
}

impl ExportedDatabases {
    /// The workspace's references: its id and its organization id.
    pub fn references(&self) -> Vec<String> {
        let mut refs = vec![self.workspace.id.clone()];
        if let Some(org) = self
            .workspace
            .organization_id
            .as_deref()
            .filter(|org| !org.is_empty() && *org != self.workspace.id)
        {
            refs.push(org.to_owned());
        }
        refs
    }
}

/// How [`export`] runs.
#[derive(Debug, Clone)]
pub struct ExportOptions {
    /// Soft-lock the workspace while it is read (the default).
    pub lock: bool,
    /// How long to wait after locking for every server to see it.
    pub settle: Duration,
    /// Leave the lock on after the export (a move for good).
    pub keep_locked: bool,
    pub actor: Actor,
    pub edition: Option<String>,
    pub written_by: WrittenBy,
}

/// What [`export`] wrote.
#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ExportReport {
    pub id: String,
    pub location: String,
    pub workspace_id: String,
    pub slug: String,
    pub release: Option<String>,
    pub tenant_tag: Option<String>,
    pub master_rows: u64,
    pub tenant_rows: u64,
    pub files: usize,
    pub file_bytes: u64,
    /// The workspace is still soft-locked (`--keep-locked`).
    pub locked: bool,
    pub warnings: Vec<String>,
    pub seconds: f64,
}

/// A workspace on the install, by id, slug or organization id; a deleted
/// one only when nothing else matches.
async fn find(master: &PgPool, reference: &str) -> DumpResult<workspaces::Model> {
    let reference = reference.trim();
    let mut rows = workspaces::Entity::find()
        .filter(
            Condition::any()
                .add(workspaces::Column::Id.eq(reference))
                .add(workspaces::Column::Slug.eq(reference))
                .add(workspaces::Column::ClerkOrgId.eq(reference)),
        )
        .all(&weldsuite_db::orm(master))
        .await
        .map_err(|error| DumpError::failed("reading the workspace", error))?;
    if rows.iter().any(|row| row.deleted_at.is_none()) {
        rows.retain(|row| row.deleted_at.is_none());
    }
    match rows.len() {
        0 => Err(DumpError::refused(format!("No workspace \"{reference}\"."))),
        1 => Ok(rows.remove(0)),
        _ => Err(DumpError::refused(format!(
            "\"{reference}\" names {} workspaces: use the workspace's id",
            rows.len()
        ))),
    }
}

/// The workspace's references: its id and its organization id.
fn references(workspace: &workspaces::Model) -> Vec<String> {
    let mut refs = vec![workspace.id.clone()];
    if let Some(org) = workspace
        .clerk_org_id
        .as_deref()
        .filter(|org| !org.is_empty() && *org != workspace.id)
    {
        refs.push(org.to_owned());
    }
    refs
}

/// The address of the workspace's tenant database on this install.
fn database_url(workspace: &workspaces::Model, keyring: &Keyring) -> DumpResult<String> {
    let id = &workspace.id;
    let stored_url = workspace.database_url.clone().ok_or_else(|| {
        DumpError::refused(format!("{id} has no database on this install to export"))
    })?;
    resolve_database_url(&stored_url, id, keyring).map_err(|error| {
        DumpError::Failed(format!(
            "its database address would not open ({error}): DATABASE_ENCRYPTION_KEY and \
             DATABASE_ENCRYPTION_KEY_V2 must be the server's"
        ))
    })
}

/// Export the workspace `reference` names into a new dump under `target`.
pub async fn export(
    master: &PgPool,
    keyring: &Keyring,
    buckets: &Buckets,
    target: &Store,
    reference: &str,
    options: &ExportOptions,
    env_release: Option<&str>,
) -> DumpResult<ExportReport> {
    let started = Instant::now();
    let workspace = find(master, reference).await?;
    let id = workspace.id.clone();
    let url = database_url(&workspace, keyring)?;
    let now = OffsetDateTime::now_utc();
    let dump_id = crate::manifest::dump_id(&format!("workspace-{id}"), now);
    let store = target.child(&dump_id)?;

    let lock = if options.lock {
        let move_id = moves::start(
            master,
            &Start {
                workspace_id: &id,
                kind: "export",
                status: "soft_locked",
                actor: &options.actor.0,
                reason: "weldsuite workspace export",
            },
        )
        .await?;
        tracing::info!(workspace = %id, seconds = options.settle.as_secs(), "export: locked, waiting for every server to see it");
        tokio::time::sleep(options.settle).await;
        Some(move_id)
    } else {
        None
    };

    let result = write_export(
        master,
        buckets,
        &store,
        &workspace,
        &url,
        options,
        env_release,
        (&dump_id, now),
    )
    .await;
    match (&result, &lock) {
        (Ok(_), Some(move_id)) if !options.keep_locked => {
            moves::finish(master, move_id, json!({ "dump": dump_id })).await?;
        }
        (Err(error), Some(move_id)) => moves::fail(master, move_id, &error.to_string()).await,
        _ => {}
    }
    let (manifest, mut warnings) = result?;
    if !options.lock {
        warnings.push(
            "The workspace was not locked: writes during the export may be missing from it, or \
             be in its database and not its files."
                .to_owned(),
        );
    }
    let tenant = manifest.tenants.first();
    let files = manifest.files.clone().unwrap_or_default();
    Ok(ExportReport {
        id: dump_id,
        location: store.describe(),
        workspace_id: id,
        slug: workspace.slug,
        release: manifest.release.clone(),
        tenant_tag: tenant.and_then(|tenant| tenant.database.tag.clone()),
        master_rows: manifest.master.as_ref().map_or(0, Database::rows),
        tenant_rows: tenant.map_or(0, |tenant| tenant.database.rows()),
        files: files.objects.len(),
        file_bytes: files.bytes(),
        locked: lock.is_some() && options.keep_locked,
        warnings,
        seconds: started.elapsed().as_secs_f64(),
    })
}

/// Read and write everything of the export; the manifest last.
#[allow(
    clippy::too_many_arguments,
    reason = "the export's inputs, passed through once"
)]
async fn write_export(
    master: &PgPool,
    buckets: &Buckets,
    store: &Store,
    workspace: &workspaces::Model,
    url: &str,
    options: &ExportOptions,
    env_release: Option<&str>,
    (dump_id, now): (&str, OffsetDateTime),
) -> DumpResult<(Manifest, Vec<String>)> {
    let refs = references(workspace);
    let mut warnings = Vec::new();
    let databases = dump_databases(master, store, workspace, url, env_release).await?;
    let files = export_files(buckets, store, &refs, &mut warnings).await?;
    let manifest = export_manifest(
        dump_id,
        now,
        options.edition.clone(),
        options.written_by.clone(),
        databases,
        files,
    );
    write_manifest(store, &manifest).await?;
    Ok((manifest, warnings))
}

/// The manifest of a workspace export.
fn export_manifest(
    dump_id: &str,
    now: OffsetDateTime,
    edition: Option<String>,
    written_by: WrittenBy,
    databases: ExportedDatabases,
    files: Files,
) -> Manifest {
    let workspace_id = databases.workspace.id.clone();
    Manifest {
        format: FORMAT.to_owned(),
        version: VERSION,
        kind: Kind::Workspace,
        id: dump_id.to_owned(),
        edition,
        release: databases.release,
        written_by,
        created_at: crate::manifest::timestamp(now),
        session: crate::manifest::session(),
        master: Some(databases.master),
        tenants: vec![Tenant {
            workspace_id,
            database: databases.tenant,
        }],
        skipped: Vec::new(),
        workspace: Some(databases.workspace),
        files: Some(files),
    }
}

/// The workspace's tenant database and its master rows into `store`, each
/// read in one repeatable-read snapshot.
async fn dump_databases(
    master: &PgPool,
    store: &Store,
    workspace: &workspaces::Model,
    url: &str,
    env_release: Option<&str>,
) -> DumpResult<ExportedDatabases> {
    let id = workspace.id.as_str();
    let refs = references(workspace);

    let mut tenant_conn = connect(url, "its database", "weldsuite workspace export").await?;
    let tenant = async {
        let mut tx = snapshot(&mut tenant_conn, "its database").await?;
        let level = copy::level(&mut tx, Folder::Tenant).await?;
        if level.unknown > 0 {
            return Err(DumpError::refused(format!(
                "its database has {} migration(s) this release doesn't know",
                level.unknown
            )));
        }
        let path = format!("tenants/{id}");
        let (tables, sequences) =
            copy::dump_database(&mut tx, store, &path, &[MIGRATIONS_TABLE]).await?;
        let _ = tx.rollback().await;
        Ok((
            Database {
                path,
                tag: level.tag.clone(),
                gaps: level.gaps.clone(),
                tables,
                sequences,
            },
            level,
        ))
    }
    .await;
    let _ = sqlx::Connection::close(tenant_conn).await;
    let (tenant, tenant_level) = tenant?;

    let mut master_conn = master
        .acquire()
        .await
        .map_err(|error| DumpError::failed("connecting to the master database", error))?;
    let mut tx = snapshot(&mut master_conn, "the master database").await?;
    let recorded = recorded_release(&mut tx).await?;
    let master_level = copy::level(&mut tx, Folder::Master).await?;
    let master_rows = dump_master_rows(&mut tx, store, &refs).await?;
    let plan_slug = match workspace.plan_id.as_deref() {
        Some(plan) => plans::Entity::find_by_id(plan.to_owned())
            .select_only()
            .column(plans::Column::Slug)
            .into_tuple::<String>()
            .one(&OrmConn::new(&mut tx))
            .await
            .map_err(|error| DumpError::failed("reading the workspace's plan", error))?,
        None => None,
    };
    let apps: Vec<String> = user_apps::Entity::find()
        .select_only()
        .column(user_apps::Column::Id)
        .filter(user_apps::Column::OwnerWorkspaceId.is_in(refs.clone()))
        .into_tuple()
        .all(&OrmConn::new(&mut tx))
        .await
        .map_err(|error| DumpError::failed("reading the workspace's apps", error))?;
    let _ = tx.rollback().await;
    drop(master_conn);

    let release = recorded.or_else(|| {
        (master_level.at_latest() && tenant_level.at_latest())
            .then(|| env_release.map(str::to_owned))
            .flatten()
    });
    Ok(ExportedDatabases {
        workspace: WorkspaceInfo {
            id: id.to_owned(),
            name: workspace.name.clone(),
            slug: workspace.slug.clone(),
            organization_id: workspace.clerk_org_id.clone(),
            plan_id: workspace.plan_id.clone(),
            plan_slug,
        },
        master: Database {
            path: "master".to_owned(),
            tag: master_level.tag,
            gaps: master_level.gaps,
            tables: master_rows,
            sequences: Vec::new(),
        },
        tenant,
        release,
        apps,
    })
}

/// An owner's export, first step: the databases of the workspace
/// `workspace_id` into `store` (its folder under [`OWNER_EXPORTS_ROOT`]),
/// without locking the workspace. Each database is one snapshot; the two
/// are read one after the other.
pub async fn export_databases(
    master: &PgPool,
    keyring: &Keyring,
    store: &Store,
    workspace_id: &str,
    env_release: Option<&str>,
) -> DumpResult<ExportedDatabases> {
    let workspace = find(master, workspace_id).await?;
    if workspace.deleted_at.is_some() {
        return Err(DumpError::refused(format!(
            "{workspace_id} is deleted: nothing to export"
        )));
    }
    let url = database_url(&workspace, keyring)?;
    dump_databases(master, store, &workspace, &url, env_release).await
}

/// An owner's export, second step: the workspace's objects, under each of
/// [`OWNER_EXPORT_ROOTS`] for each of its references in the private and
/// public buckets, and its apps' bundles under [`APP_ROOT`]. Listed, not
/// read: the download ([`crate::archive`]) streams them from where they
/// are, so an object is never held whole in memory and the export takes no
/// second copy of the files. Sorted by bucket and key.
pub async fn list_owner_files(
    buckets: &Buckets,
    databases: &ExportedDatabases,
) -> DumpResult<Files> {
    let refs = databases.references();
    let mut prefixes: Vec<String> = OWNER_EXPORT_ROOTS
        .iter()
        .flat_map(|root| {
            refs.iter()
                .map(move |reference| format!("{root}{reference}/"))
        })
        .collect();
    prefixes.extend(
        databases
            .apps
            .iter()
            .filter(|app| !app.is_empty())
            .map(|app| format!("{APP_ROOT}{app}/")),
    );
    let mut objects = Vec::new();
    for (bucket, files) in buckets.named() {
        let Some(files) = files else { continue };
        for prefix in &prefixes {
            let listed = files
                .list_boxed(prefix)
                .await
                .map_err(|error| DumpError::failed(&format!("listing {bucket} {prefix}"), error))?;
            objects.extend(
                listed
                    .into_iter()
                    // Only keys under the prefix, whatever the store's listing does.
                    .filter(|listed| listed.key.starts_with(prefix.as_str()))
                    .map(|listed| FileObject {
                        bucket: bucket.to_owned(),
                        key: listed.key,
                        size: listed.size,
                        ..FileObject::default()
                    }),
            );
        }
    }
    objects.sort_by(|a, b| (&a.bucket, &a.key).cmp(&(&b.bucket, &b.key)));
    objects.dedup_by(|a, b| a.bucket == b.bucket && a.key == b.key);
    Ok(Files { objects })
}

/// An owner's export, last step: its manifest, written into `store`. The
/// export is whole once this returns.
pub async fn finish_owner_export(
    store: &Store,
    now: OffsetDateTime,
    edition: Option<String>,
    written_by: WrittenBy,
    databases: ExportedDatabases,
    files: Files,
) -> DumpResult<Manifest> {
    let dump_id = crate::manifest::dump_id(&format!("workspace-{}", databases.workspace.id), now);
    let manifest = export_manifest(&dump_id, now, edition, written_by, databases, files);
    write_manifest(store, &manifest).await?;
    Ok(manifest)
}

/// The workspace's master rows, table by table in [`MASTER`]'s order.
async fn dump_master_rows(
    conn: &mut PgConnection,
    store: &Store,
    refs: &[String],
) -> DumpResult<Vec<Table>> {
    let present = sql::tables(conn)
        .await
        .map_err(|error| DumpError::failed("reading the master tables", error))?;
    let refs = sql::text_array(refs);
    let mut tables = Vec::new();
    for entry in MASTER {
        let (Rule::Rows(filter) | Rule::Shared(filter)) = entry.rule else {
            continue;
        };
        let Some(columns) = present.get(entry.name) else {
            continue;
        };
        let columns: Vec<String> = columns
            .iter()
            .filter(|column| {
                entry.name != "workspaces" || !PLACEMENT_COLUMNS.contains(&column.as_str())
            })
            .cloned()
            .collect();
        let filter = filter.sql(&refs);
        let selection = copy::Selection {
            table: entry.name,
            columns: &columns,
            filter: Some(&filter),
        };
        tables.push(copy::dump_table(conn, store, "master", selection).await?);
    }
    Ok(tables)
}

/// The workspace's objects in each bucket into `files/<bucket>/<key>`.
async fn export_files(
    buckets: &Buckets,
    store: &Store,
    refs: &[String],
    warnings: &mut Vec<String>,
) -> DumpResult<Files> {
    let mut objects = Vec::new();
    if buckets.private.is_none() {
        warnings.push("No file store is configured: the export has no files.".to_owned());
    }
    for (bucket, files) in buckets.named() {
        let Some(files) = files else { continue };
        for reference in refs {
            let prefix = format!("workspaces/{reference}/");
            let listed = files
                .list_boxed(&prefix)
                .await
                .map_err(|error| DumpError::failed(&format!("listing {bucket} {prefix}"), error))?;
            for listed in listed {
                let path = format!("files/{bucket}/{}", listed.key);
                let object = files.open_boxed(&listed.key, None).await;
                let Some(object) = object.map_err(|error| {
                    DumpError::failed(&format!("reading {}", listed.key), error)
                })?
                else {
                    continue;
                };
                let (bytes, measured) = Measured::of(object.bytes);
                if let Err(error) = store.put_stream(&path, object.info.size, bytes).await {
                    if matches!(error, DumpError::Refused(_)) {
                        warnings.push(format!("{bucket} {}: left out ({error})", listed.key));
                        continue;
                    }
                    return Err(error);
                }
                let (size, sha256) = measured.size_and_sha256();
                objects.push(FileObject {
                    bucket: bucket.to_owned(),
                    key: listed.key,
                    size,
                    sha256,
                    content_type: object.info.content_type,
                    content_disposition: object.info.content_disposition,
                    metadata: object.info.metadata,
                });
            }
        }
    }
    objects.sort_by(|a, b| (&a.bucket, &a.key).cmp(&(&b.bucket, &b.key)));
    Ok(Files { objects })
}

/// How [`import`] runs.
#[derive(Clone)]
pub struct ImportOptions {
    /// A slug for the workspace when its own is taken here.
    pub slug: Option<String>,
    /// Invite the members again (the default); `false` leaves their rows as
    /// they are.
    pub invite: bool,
    /// `PUBLIC_APP_URL`: where an invitation lands (`/invite?org_id=…`).
    pub app_url: Option<String>,
    pub actor: Actor,
}

/// What [`import`] did.
#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ImportReport {
    pub workspace_id: String,
    pub slug: String,
    pub organization_id: Option<String>,
    pub master_rows: u64,
    pub tenant_rows: u64,
    pub migrations_after: Vec<String>,
    pub invited: Vec<String>,
    pub not_invited: Vec<String>,
    pub files: usize,
    pub warnings: Vec<String>,
    pub seconds: f64,
}

/// What the master rows go in with.
struct Rewrite<'a> {
    workspace_id: &'a str,
    slug: &'a str,
    old_org: Option<&'a str>,
    new_org: Option<&'a str>,
    plan_id: Option<String>,
}

/// Import the workspace export in `store` (a dump's own folder) into the
/// install whose master `master` is.
pub async fn import(
    master: &PgPool,
    provisioner: &dyn LevelProvisioner,
    identity: Option<&dyn Identity>,
    buckets: &Buckets,
    store: &Store,
    options: &ImportOptions,
) -> DumpResult<ImportReport> {
    let started = Instant::now();
    let manifest = read_manifest(store).await?;
    let (info, tenant, dumped_master) = export_parts(&manifest)?;
    let mut warnings = Vec::new();
    check_levels(master, &manifest, dumped_master, tenant).await?;
    let slug = options.slug.clone().unwrap_or_else(|| info.slug.clone());
    check_free(master, &info.id, &slug, options.slug.is_some()).await?;
    let plan_id = map_plan(master, info, &mut warnings).await?;

    let old_org = info.organization_id.as_deref();
    let (org, created_org) = match identity {
        Some(identity) if options.invite => {
            organization(identity, info, &slug, &mut warnings).await
        }
        _ => (old_org.map(str::to_owned), false),
    };
    let rewrite = Rewrite {
        workspace_id: &info.id,
        slug: &slug,
        old_org,
        new_org: org.as_deref(),
        plan_id,
    };
    let undo = Undo {
        master,
        provisioner,
        identity,
        store,
        tables: &dumped_master.tables,
        rewrite: &rewrite,
        created_org,
    };
    if let Err(error) = load_master_rows(master, store, &dumped_master.tables, &rewrite).await {
        return Err(error.with_note(&undo.organization().await));
    }

    // From here a failure takes the import back out (its database, its
    // master rows, the files it wrote, the organization it made), so it can
    // run again.
    let mut move_id = None;
    let mut written = Vec::new();
    let finished = async {
        let id = moves::start(
            master,
            &Start {
                workspace_id: &info.id,
                kind: "import",
                status: "copying",
                actor: &options.actor.0,
                reason: "weldsuite workspace import",
            },
        )
        .await?;
        move_id = Some(id.clone());
        let (restored, url) = crate::restore::load_tenant(provisioner, store, tenant).await?;
        let files = import_files(
            buckets,
            store,
            manifest.files.as_ref(),
            &mut written,
            &mut warnings,
        )
        .await?;
        moves::set_provisioning(master, &info.id, "ready", None).await?;
        Ok::<_, DumpError>((id, restored, url, files))
    }
    .await;
    let (move_id, restored, url, files) = match finished {
        Ok(done) => done,
        Err(error) => return Err(undo.run(move_id.as_deref(), &written, error).await),
    };
    // Last, once everything is in: an invitation is never sent for a
    // workspace that isn't here.
    let (invited, not_invited) =
        invite(identity, org.as_deref(), &url, options, &mut warnings).await;
    moves::finish(
        master,
        &move_id,
        json!({
            "dump": manifest.id,
            "rows": restored.rows,
            "files": files,
            "invited": invited.len(),
        }),
    )
    .await?;
    Ok(ImportReport {
        workspace_id: info.id.clone(),
        slug,
        organization_id: org,
        master_rows: dumped_master.rows(),
        tenant_rows: restored.rows,
        migrations_after: restored.migrations_after,
        invited,
        not_invited,
        files,
        warnings,
        seconds: started.elapsed().as_secs_f64(),
    })
}

/// What a failed import takes back out.
struct Undo<'a> {
    master: &'a PgPool,
    provisioner: &'a dyn LevelProvisioner,
    identity: Option<&'a dyn Identity>,
    store: &'a Store,
    tables: &'a [Table],
    rewrite: &'a Rewrite<'a>,
    /// The import made the organization (rather than finding the old one).
    created_org: bool,
}

impl Undo<'_> {
    /// Remove the organization the import made, if it made one. Returns
    /// what to add to the import's error.
    async fn organization(&self) -> String {
        let made = match (self.created_org, self.identity, self.rewrite.new_org) {
            (true, Some(identity), Some(org)) => Some((identity, org)),
            _ => None,
        };
        match made {
            Some((identity, org)) => match identity.delete_organization(org).await {
                Ok(()) => "nothing of it was left here: run it again".to_owned(),
                Err(error) => format!(
                    "the new organization {org} could not be removed ({error}): delete it at the \
                     identity provider before running it again"
                ),
            },
            None => "nothing of it was left here: run it again".to_owned(),
        }
    }

    /// Take the import back out after `error`: the files it `written`, its
    /// database, its master rows and move, its organization. When that
    /// fails, the workspace is left `failed` with the reason. Returns
    /// `error` saying which.
    async fn run(
        &self,
        move_id: Option<&str>,
        written: &[(Arc<dyn DynFileStore>, String)],
        error: DumpError,
    ) -> DumpError {
        let id = self.rewrite.workspace_id;
        let removed = async {
            for (bucket, key) in written {
                bucket.delete_boxed(key).await.map_err(|error| {
                    DumpError::failed(&format!("deleting the file {key}"), error)
                })?;
            }
            self.provisioner
                .teardown(id)
                .await
                .map_err(|error| DumpError::failed("dropping its database", error))?;
            delete_master_rows(self.master, self.store, self.tables, self.rewrite).await
        }
        .await;
        match removed {
            Ok(()) => error.with_note(&self.organization().await),
            Err(undo) => {
                tracing::error!(workspace = %id, %undo, "workspace import: taking it back out failed");
                let message = error.to_string();
                if let Some(move_id) = move_id {
                    moves::fail(self.master, move_id, &message).await;
                }
                let _ = moves::set_provisioning(self.master, id, "failed", Some(&message)).await;
                error.with_note(&format!(
                    "taking it back out failed too ({undo}): the workspace is left failed here; \
                     delete it before running the import again"
                ))
            }
        }
    }
}

/// The workspace, its tenant database and its master rows, from a
/// workspace export; refused for anything else.
fn export_parts(manifest: &Manifest) -> DumpResult<(&WorkspaceInfo, &Tenant, &Database)> {
    match (
        &manifest.kind,
        &manifest.workspace,
        manifest.tenants.first(),
        &manifest.master,
    ) {
        (Kind::Workspace, Some(info), Some(tenant), Some(master_rows)) => {
            Ok((info, tenant, master_rows))
        }
        (Kind::Backup, ..) => Err(DumpError::refused(
            "this dump is a whole-install backup: restore it with `weldsuite restore`",
        )),
        _ => Err(DumpError::refused(
            "the dump is not a whole workspace export",
        )),
    }
}

/// The members invited again, when asked to and there is a provider and an
/// organization; a warning when there is no provider. Never fails the
/// import: the workspace is in by now, so a failure is a warning.
async fn invite(
    identity: Option<&dyn Identity>,
    org: Option<&str>,
    url: &DatabaseUrl,
    options: &ImportOptions,
    warnings: &mut Vec<String>,
) -> (Vec<String>, Vec<String>) {
    match (identity, org) {
        (Some(identity), Some(org)) if options.invite => {
            match invite_members(url, identity, org, options.app_url.as_deref(), warnings).await {
                Ok(done) => done,
                Err(error) => {
                    warnings.push(format!(
                        "Members were not all invited ({error}): invite them from Settings → \
                         Members."
                    ));
                    (Vec::new(), Vec::new())
                }
            }
        }
        _ => {
            if options.invite && identity.is_none() {
                warnings.push(
                    "No identity provider to invite through: members were not invited again; \
                     invite them from Settings → Members."
                        .to_owned(),
                );
            }
            (Vec::new(), Vec::new())
        }
    }
}

/// Refused when the dump is from a newer release: a migration this build
/// doesn't have, or a master column this install lacks.
async fn check_levels(
    master: &PgPool,
    manifest: &Manifest,
    dumped_master: &Database,
    tenant: &Tenant,
) -> DumpResult<()> {
    copy::tenant_journal_at(tenant.database.tag.as_deref(), &tenant.database.gaps)?;
    if let Some(tag) = dumped_master.tag.as_deref()
        && !Journal::embedded(Folder::Master)
            .migrations()
            .iter()
            .any(|migration| migration.tag() == tag)
    {
        return Err(DumpError::refused(format!(
            "the export's master database was at migration {tag}, which this release doesn't \
             have: import it into an install of {} or newer",
            manifest.release.as_deref().unwrap_or("the same release")
        )));
    }
    let mut conn = master
        .acquire()
        .await
        .map_err(|error| DumpError::failed("connecting to the master database", error))?;
    let present = sql::tables(&mut conn)
        .await
        .map_err(|error| DumpError::failed("reading the master tables", error))?;
    copy::schema_problems(&dumped_master.tables, &present)
}

/// Refused when the id or the slug is taken here.
async fn check_free(master: &PgPool, id: &str, slug: &str, slug_given: bool) -> DumpResult<()> {
    let taken: Vec<(String, String)> = workspaces::Entity::find()
        .select_only()
        .columns([workspaces::Column::Id, workspaces::Column::Slug])
        .filter(
            Condition::any()
                .add(workspaces::Column::Id.eq(id))
                .add(workspaces::Column::Slug.eq(slug)),
        )
        .into_tuple()
        .all(&weldsuite_db::orm(master))
        .await
        .map_err(|error| DumpError::failed("reading the workspaces", error))?;
    if taken.iter().any(|(taken_id, _)| taken_id == id) {
        return Err(DumpError::refused(format!(
            "this install already has the workspace {id}"
        )));
    }
    if !taken.is_empty() {
        return Err(DumpError::refused(if slug_given {
            format!("the slug \"{slug}\" is taken on this install: pick another with --slug")
        } else {
            format!(
                "the slug \"{slug}\" is taken on this install: give the workspace another with --slug"
            )
        }));
    }
    Ok(())
}

/// The workspace's plan here: its id if this install has it, else the plan
/// with its slug, else none (with a warning).
async fn map_plan(
    master: &PgPool,
    info: &WorkspaceInfo,
    warnings: &mut Vec<String>,
) -> DumpResult<Option<String>> {
    let Some(plan_id) = info.plan_id.as_deref() else {
        return Ok(None);
    };
    let db = weldsuite_db::orm(master);
    let failed = |error: sea_orm::DbErr| DumpError::failed("reading the plans", error);
    if plans::Entity::find_by_id(plan_id.to_owned())
        .one(&db)
        .await
        .map_err(failed)?
        .is_some()
    {
        return Ok(Some(plan_id.to_owned()));
    }
    if let Some(slug) = info.plan_slug.as_deref() {
        let by_slug: Option<String> = plans::Entity::find()
            .select_only()
            .column(plans::Column::Id)
            .filter(plans::Column::Slug.eq(slug))
            .into_tuple()
            .one(&db)
            .await
            .map_err(failed)?;
        if by_slug.is_some() {
            return Ok(by_slug);
        }
    }
    warnings.push(format!(
        "This install has no plan {} ({}): the workspace comes in without a plan.",
        info.plan_slug.as_deref().unwrap_or("?"),
        plan_id
    ));
    Ok(None)
}

/// The workspace's organization at this install's identity provider: the
/// old one if the provider has it (a shared provider), else a new one.
/// Returns it and whether it was made now; on failure the old id, with a
/// warning.
async fn organization(
    identity: &dyn Identity,
    info: &WorkspaceInfo,
    slug: &str,
    warnings: &mut Vec<String>,
) -> (Option<String>, bool) {
    if let Some(old) = info.organization_id.as_deref()
        && identity.organization(old).await.is_ok()
    {
        return (Some(old.to_owned()), false);
    }
    let request = NewOrganization {
        name: info.name.clone(),
        slug: Some(slug.to_owned()),
        created_by: None,
        public_metadata: None,
        private_metadata: None,
    };
    match identity.create_organization(&request).await {
        Ok(org) => (Some(org.id), true),
        Err(error) => {
            warnings.push(format!(
                "The identity provider made no organization for the workspace ({error}): it keeps \
                 its old organization id and members were not invited."
            ));
            (None, false)
        }
    }
}

/// The master rows in one transaction: each table staged, rewritten
/// (organization, slug, plan, placement), then added. A shared row (an app
/// another workspace installed) that this install has is kept as it is.
async fn load_master_rows(
    master: &PgPool,
    store: &Store,
    tables: &[Table],
    rewrite: &Rewrite<'_>,
) -> DumpResult<()> {
    let mut conn = master
        .acquire()
        .await
        .map_err(|error| DumpError::failed("connecting to the master database", error))?;
    let mut tx = sqlx::Connection::begin(&mut *conn)
        .await
        .map_err(|error| DumpError::failed("starting the import", error))?;
    copy::set_session(&mut tx).await?;
    let by_name: BTreeMap<&str, &Table> = tables
        .iter()
        .map(|table| (table.name.as_str(), table))
        .collect();
    for entry in MASTER {
        let Some(table) = by_name.get(entry.name) else {
            continue;
        };
        let shared = matches!(entry.rule, Rule::Shared(_));
        let stage = stage_table(&mut tx, store, table, rewrite).await?;
        let columns = sql::column_list(&table.columns);
        let conflict = if shared {
            " ON CONFLICT DO NOTHING"
        } else {
            ""
        };
        sql::execute(
            &mut tx,
            &format!(
                "INSERT INTO {} ({columns}) SELECT {columns} FROM {stage}{conflict}",
                sql::qualified(&table.name)
            ),
        )
        .await
        .map_err(|error| {
            DumpError::failed(
                &format!(
                    "{}: adding the rows (one this install already has?)",
                    table.name
                ),
                error,
            )
        })?;
    }
    workspaces::Entity::update_many()
        .col_expr(
            workspaces::Column::ProvisioningStatus,
            Expr::value("provisioning"),
        )
        .filter(workspaces::Column::Id.eq(rewrite.workspace_id))
        .exec(&OrmConn::new(&mut tx))
        .await
        .map_err(|error| DumpError::failed("marking the workspace as provisioning", error))?;
    tx.commit()
        .await
        .map_err(|error| DumpError::failed("committing the master rows", error))
}

/// `table`'s rows from the dump in a temp table (dropped at commit),
/// rewritten as the import adds them. Returns the temp table, qualified.
async fn stage_table(
    tx: &mut PgConnection,
    store: &Store,
    table: &Table,
    rewrite: &Rewrite<'_>,
) -> DumpResult<String> {
    let stage = sql::ident(&format!("stage_{}", table.name));
    let failed = |what: &str| {
        let what = format!("{}: {what}", table.name);
        move |error: sqlx::Error| DumpError::failed(&what, error)
    };
    sql::execute(
        tx,
        &format!(
            "CREATE TEMP TABLE {stage} (LIKE {} INCLUDING DEFAULTS) ON COMMIT DROP",
            sql::qualified(&table.name)
        ),
    )
    .await
    .map_err(failed("staging"))?;
    copy::load_table(tx, store, &format!("pg_temp.{stage}"), table).await?;
    for statement in rewrites(&table.name, &table.columns, &stage, rewrite) {
        sql::execute(tx, &statement)
            .await
            .map_err(failed("rewriting"))?;
    }
    Ok(format!("pg_temp.{stage}"))
}

/// The master rows [`load_master_rows`] added, deleted again in one
/// transaction: each table staged and rewritten as it was loaded, its rows
/// found by primary key, children first; then the workspace's move rows.
/// Shared rows stay (the install may have had them before).
async fn delete_master_rows(
    master: &PgPool,
    store: &Store,
    tables: &[Table],
    rewrite: &Rewrite<'_>,
) -> DumpResult<()> {
    let mut conn = master
        .acquire()
        .await
        .map_err(|error| DumpError::failed("connecting to the master database", error))?;
    let mut tx = sqlx::Connection::begin(&mut *conn)
        .await
        .map_err(|error| DumpError::failed("starting to remove the import", error))?;
    copy::set_session(&mut tx).await?;
    weldsuite_schema::master::workspace_database_moves::Entity::delete_many()
        .filter(
            weldsuite_schema::master::workspace_database_moves::Column::WorkspaceId
                .eq(rewrite.workspace_id),
        )
        .exec(&OrmConn::new(&mut tx))
        .await
        .map_err(|error| DumpError::failed("removing its database moves", error))?;
    let by_name: BTreeMap<&str, &Table> = tables
        .iter()
        .map(|table| (table.name.as_str(), table))
        .collect();
    for entry in MASTER.iter().rev() {
        let Some(table) = by_name.get(entry.name) else {
            continue;
        };
        if matches!(entry.rule, Rule::Shared(_)) {
            continue;
        }
        let stage = stage_table(&mut tx, store, table, rewrite).await?;
        let key = sql::primary_key(&mut tx, &table.name)
            .await
            .map_err(|error| DumpError::failed(&format!("{}: its key", table.name), error))?;
        if key.is_empty() {
            return Err(DumpError::Failed(format!(
                "{}: no primary key to find the imported rows by",
                table.name
            )));
        }
        let side = |alias: &str| {
            key.iter()
                .map(|column| format!("{alias}.{}", sql::ident(column)))
                .collect::<Vec<_>>()
                .join(", ")
        };
        sql::execute(
            &mut tx,
            &format!(
                "DELETE FROM {} AS t USING {stage} AS s WHERE ({}) = ({})",
                sql::qualified(&table.name),
                side("t"),
                side("s")
            ),
        )
        .await
        .map_err(|error| DumpError::failed(&format!("{}: removing its rows", table.name), error))?;
    }
    tx.commit()
        .await
        .map_err(|error| DumpError::failed("committing the removal", error))
}

/// The `UPDATE`s a staged table gets before its rows are added.
fn rewrites(table: &str, columns: &[String], stage: &str, rewrite: &Rewrite<'_>) -> Vec<String> {
    let has = |column: &str| columns.iter().any(|c| c == column);
    let stage = format!("pg_temp.{stage}");
    let mut statements = Vec::new();
    if let (Some(old), Some(new)) = (rewrite.old_org, rewrite.new_org)
        && old != new
    {
        for column in ["clerk_org_id", "workspace_id"] {
            if has(column) {
                statements.push(format!(
                    "UPDATE {stage} SET {col} = {new} WHERE {col} = {old}",
                    col = sql::ident(column),
                    new = sql::literal(new),
                    old = sql::literal(old)
                ));
            }
        }
    }
    match table {
        "workspaces" => {
            statements.push(format!(
                "UPDATE {stage} SET \"slug\" = {}, \"plan_id\" = {}",
                sql::literal(rewrite.slug),
                rewrite
                    .plan_id
                    .as_deref()
                    .map_or_else(|| "NULL".to_owned(), sql::literal)
            ));
        }
        "mail_account_registry" if has("personal_account_id") => {
            statements.push(format!("UPDATE {stage} SET \"personal_account_id\" = NULL"));
        }
        _ => {}
    }
    statements
}

/// The provider's role for a member's role.
fn provider_role(role: &str) -> &'static str {
    if role.eq_ignore_ascii_case("OWNER") || role.eq_ignore_ascii_case("ADMIN") {
        "org:admin"
    } else {
        "org:member"
    }
}

/// Every member (active or pending) invited again by email; their rows
/// pending until they accept. Returns the addresses invited and the ones
/// not.
async fn invite_members(
    url: &DatabaseUrl,
    identity: &dyn Identity,
    org: &str,
    app_url: Option<&str>,
    warnings: &mut Vec<String>,
) -> DumpResult<(Vec<String>, Vec<String>)> {
    let mut conn = connect(
        url.expose(),
        "its new database",
        "weldsuite workspace import",
    )
    .await?;
    let rows: Vec<(String, Option<String>, String, String)> = members::Entity::find()
        .select_only()
        .columns([
            members::Column::Id,
            members::Column::Email,
            members::Column::Role,
            members::Column::MemberType,
        ])
        .filter(members::Column::DeletedAt.is_null())
        .filter(members::Column::Status.is_in(["ACTIVE", "PENDING"]))
        .into_tuple()
        .all(&OrmConn::new(&mut conn))
        .await
        .map_err(|error| DumpError::failed("reading the members", error))?;
    let redirect_url =
        app_url.map(|base| format!("{}/invite?org_id={org}", base.trim().trim_end_matches('/')));
    let mut invited = Vec::new();
    let mut not_invited = Vec::new();
    for (member_id, email, role, member_type) in rows {
        let Some(email) = email.filter(|email| email.contains('@')) else {
            not_invited.push(member_id);
            continue;
        };
        let invitation = NewInvitation {
            email_address: email.clone(),
            role: provider_role(&role).to_owned(),
            redirect_url: redirect_url.clone(),
            public_metadata: (member_type == "EXTERNAL_GUEST")
                .then(|| json!({ "member_type": "EXTERNAL_GUEST" })),
            inviter_user_id: None,
            invited_by: None,
        };
        let sent = identity.invite(org, &invitation).await;
        let invitation_id = match sent {
            Ok(sent) => {
                invited.push(email);
                Some(sent.id)
            }
            Err(error) => {
                warnings.push(format!("{email}: not invited ({error})"));
                not_invited.push(email);
                None
            }
        };
        members::Entity::update_many()
            .col_expr(members::Column::Status, Expr::value("PENDING"))
            .col_expr(
                members::Column::ClerkInvitationId,
                Expr::value(invitation_id),
            )
            .col_expr(
                members::Column::ClerkMembershipId,
                Expr::value(Option::<String>::None),
            )
            .col_expr(
                members::Column::InvitedAt,
                Expr::value(OffsetDateTime::now_utc()),
            )
            .filter(members::Column::Id.eq(member_id.as_str()))
            .exec(&OrmConn::new(&mut conn))
            .await
            .map_err(|error| DumpError::failed("marking a member as invited", error))?;
    }
    let _ = sqlx::Connection::close(conn).await;
    Ok((invited, not_invited))
}

/// An object's bytes from the dump, as a stream.
async fn dumped_file(store: &Store, object: &FileObject) -> DumpResult<(ByteStream, Measured)> {
    let path = format!("files/{}/{}", object.bucket, object.key);
    let bytes = store
        .open(&path)
        .await?
        .ok_or_else(|| DumpError::refused(format!("{path} is missing from the dump")))?;
    Ok(Measured::of(bytes))
}

/// What was read of an object is what was exported: its size and checksum.
fn matches(object: &FileObject, read: &Measured) -> DumpResult<()> {
    if read.size_and_sha256() == (object.size, object.sha256.clone()) {
        return Ok(());
    }
    Err(DumpError::refused(format!(
        "files/{}/{} does not match its checksum: the dump is damaged",
        object.bucket, object.key
    )))
}

/// The export's files back under their keys, every one checked before any
/// is written; each key written goes into `written` (a failed import
/// deletes them again). Returns how many.
async fn import_files(
    buckets: &Buckets,
    store: &Store,
    files: Option<&Files>,
    written: &mut Vec<(Arc<dyn DynFileStore>, String)>,
    warnings: &mut Vec<String>,
) -> DumpResult<usize> {
    let Some(files) = files.filter(|files| !files.objects.is_empty()) else {
        return Ok(0);
    };
    let Some(private) = buckets.private.as_ref() else {
        warnings.push(format!(
            "No file store is configured: the export's {} file(s) were not put back.",
            files.objects.len()
        ));
        return Ok(0);
    };
    for object in &files.objects {
        let (mut bytes, read) = dumped_file(store, object).await?;
        while bytes
            .try_next()
            .await
            .map_err(|error| DumpError::failed(&format!("reading {}", object.key), error))?
            .is_some()
        {}
        matches(object, &read)?;
    }
    let mut put = 0;
    let mut public_in_private = 0;
    for object in &files.objects {
        let (bytes, read) = dumped_file(store, object).await?;
        let target = match (object.bucket.as_str(), buckets.public.as_ref()) {
            ("public", Some(public)) => public,
            ("public", None) => {
                public_in_private += 1;
                private
            }
            _ => private,
        };
        let options = PutOptions {
            content_type: object.content_type.clone(),
            content_disposition: object.content_disposition.clone(),
            metadata: object.metadata.clone(),
            create_only: false,
        };
        put_streamed(&**target, &object.key, object.size, bytes, &options)
            .await
            .map_err(|error| DumpError::failed(&format!("writing {}", object.key), error))?;
        written.push((Arc::clone(target), object.key.clone()));
        matches(object, &read)?;
        put += 1;
    }
    if public_in_private > 0 {
        warnings.push(format!(
            "This install has no public bucket: {public_in_private} public file(s) went into the \
             private one and are not served publicly."
        ));
    }
    Ok(put)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn rewrite<'a>(old: Option<&'a str>, new: Option<&'a str>) -> Rewrite<'a> {
        Rewrite {
            workspace_id: "ws_1",
            slug: "acme-2",
            old_org: old,
            new_org: new,
            plan_id: None,
        }
    }

    #[test]
    fn staged_rows_get_the_new_organization_slug_and_plan() {
        let columns = |names: &[&str]| names.iter().map(|n| (*n).to_owned()).collect::<Vec<_>>();
        let statements = rewrites(
            "workspaces",
            &columns(&["id", "clerk_org_id", "slug", "plan_id"]),
            "\"stage_workspaces\"",
            &rewrite(Some("org_old"), Some("org_new")),
        );
        assert_eq!(
            statements,
            [
                "UPDATE pg_temp.\"stage_workspaces\" SET \"clerk_org_id\" = 'org_new' WHERE \"clerk_org_id\" = 'org_old'",
                "UPDATE pg_temp.\"stage_workspaces\" SET \"slug\" = 'acme-2', \"plan_id\" = NULL",
            ]
        );
        let same = rewrites(
            "reach_routes",
            &columns(&["workspace_id", "clerk_org_id"]),
            "\"stage_reach_routes\"",
            &rewrite(Some("org_1"), Some("org_1")),
        );
        assert!(same.is_empty(), "the same organization rewrites nothing");
        let mail = rewrites(
            "mail_account_registry",
            &columns(&["workspace_id", "personal_account_id"]),
            "\"stage_mail_account_registry\"",
            &rewrite(None, None),
        );
        assert_eq!(
            mail,
            ["UPDATE pg_temp.\"stage_mail_account_registry\" SET \"personal_account_id\" = NULL"]
        );
    }

    #[test]
    fn owners_and_admins_are_provider_admins() {
        assert_eq!(provider_role("OWNER"), "org:admin");
        assert_eq!(provider_role("admin"), "org:admin");
        assert_eq!(provider_role("MEMBER"), "org:member");
    }
}
