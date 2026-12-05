//! The dumps end to end on a real Postgres (`WELDSUITE_TEST_DATABASE_URL`,
//! a scratch server the tests may create databases and roles on; skipped
//! without it): a backup of one install restored into an empty one, and a
//! workspace exported from one install and imported into another, each
//! checked by dumping the result again and comparing row counts and
//! checksums table by table.
//!
//! Both installs live on the same server, each with its own master database
//! and CloudNativePG shard. A tenant database is named after its workspace
//! (`ws_<id>`), so the first install's copy is dropped before the second
//! makes its own.
//!
//! The tests take turns ([`TURNS`]): a new tenant database is migrated in one
//! transaction that holds about 8,700 locks, and two at once overflow the
//! lock table of a Postgres with default settings (`max_locks_per_transaction`
//! 64, `max_connections` 100), as CI's is.

#![allow(
    clippy::disallowed_methods,
    reason = "test fixtures are written in SQL"
)]

use std::collections::BTreeSet;
use std::path::PathBuf;
use std::str::FromStr as _;
use std::sync::Arc;
use std::sync::atomic::{AtomicU32, Ordering};
use std::time::Duration;

use sqlx::postgres::{PgConnectOptions, PgPoolOptions};
use sqlx::{AssertSqlSafe, ConnectOptions as _, Connection as _, PgPool};
use weldsuite_adapters_oss::{CnpgOptions, CnpgProvisioner, CnpgShard};
use weldsuite_db::Keyring;
use weldsuite_dump::backup::{BackupOptions, backup, read_manifest};
use weldsuite_dump::manifest::{Database, WrittenBy};
use weldsuite_dump::restore::{RestoreOptions, check, restore};
use weldsuite_dump::workspace::{Buckets, ExportOptions, ImportOptions, export, import};
use weldsuite_dump::{Actor, DumpError, LevelProvisioner, Store};
use weldsuite_migrations::{Folder, Journal, migrate};
use weldsuite_ports::{
    BoxFuture, DatabaseProvisioner as _, DatabaseUrl, DynFileStore, FileStore as _, Identity,
    MemoryFileStore, MemoryIdentity, ProvisionError, ProvisionRequest, PutOptions,
};

static COUNTER: AtomicU32 = AtomicU32::new(0);

/// One test at a time on the scratch server (see the module's comment).
static TURNS: tokio::sync::Mutex<()> = tokio::sync::Mutex::const_new(());

fn unique(label: &str) -> String {
    format!(
        "{label}{}x{}",
        std::process::id(),
        COUNTER.fetch_add(1, Ordering::Relaxed)
    )
}

fn keyring() -> Keyring {
    Keyring {
        v1: Some("11".repeat(32)),
        v2: Some("22".repeat(32)),
    }
}

fn actor() -> Actor {
    Actor("tests@example.com".to_owned())
}

/// Makes tenant databases on the install's shard, as the binary's own.
struct Levels {
    master: PgPool,
    options: CnpgOptions,
}

impl Levels {
    fn provisioner(&self, journal: Option<&'static Journal>) -> CnpgProvisioner {
        let provisioner =
            CnpgProvisioner::new(self.master.clone(), self.options.clone()).expect("options");
        match journal {
            Some(journal) => provisioner.with_journal(journal),
            None => provisioner,
        }
    }

    async fn drop_tenant(&self, workspace_id: &str) {
        self.provisioner(None)
            .teardown(workspace_id)
            .await
            .expect("drop the tenant database");
    }
}

impl LevelProvisioner for Levels {
    fn provision_at<'a>(
        &'a self,
        workspace_id: &'a str,
        journal: &'static Journal,
    ) -> BoxFuture<'a, Result<DatabaseUrl, ProvisionError>> {
        Box::pin(async move {
            Ok(self
                .provisioner(Some(journal))
                .provision(&ProvisionRequest::new(workspace_id))
                .await?
                .database_url)
        })
    }

    fn teardown<'a>(&'a self, workspace_id: &'a str) -> BoxFuture<'a, Result<(), ProvisionError>> {
        Box::pin(async move {
            self.provisioner(None)
                .teardown(workspace_id)
                .await
                .map(drop)
        })
    }
}

/// One install: its master database, migrated to the end of the journal,
/// and a shard of its own on the scratch server.
struct Install {
    master: PgPool,
    levels: Levels,
}

struct Server {
    admin_url: String,
    options: PgConnectOptions,
    databases: Vec<String>,
    folders: Vec<PathBuf>,
}

impl Server {
    fn from_env() -> Option<Self> {
        let Ok(admin_url) = std::env::var("WELDSUITE_TEST_DATABASE_URL") else {
            eprintln!("WELDSUITE_TEST_DATABASE_URL is not set; skipping");
            return None;
        };
        let options = PgConnectOptions::from_str(&admin_url).expect("admin url");
        Some(Self {
            admin_url,
            options,
            databases: Vec::new(),
            folders: Vec::new(),
        })
    }

    /// An empty database on the server, dropped by [`Server::clean_up`].
    async fn database(&mut self, label: &str) -> String {
        let name = unique(label);
        let mut admin = self.options.connect().await.expect("admin");
        sqlx::raw_sql(AssertSqlSafe(format!("create database {name}")))
            .execute(&mut admin)
            .await
            .expect("create database");
        admin.close().await.expect("close");
        self.databases.push(name.clone());
        name
    }

    async fn install(&mut self, label: &str) -> Install {
        let name = self.database(label).await;
        let mut conn = self
            .options
            .clone()
            .database(&name)
            .connect()
            .await
            .expect("master");
        migrate(&mut conn, Journal::embedded(Folder::Master))
            .await
            .expect("master schema");
        conn.close().await.expect("close");
        let master = PgPoolOptions::new()
            .max_connections(4)
            .connect_lazy_with(self.options.clone().database(&name));
        let mut cnpg = CnpgOptions::new(
            vec![CnpgShard {
                name: unique("dump"),
                admin_url: self.admin_url.clone(),
                pooler_host: self.options.get_host().to_owned(),
                pooler_port: self.options.get_port(),
                url_options: String::new(),
                max_databases: 50,
            }],
            keyring(),
        );
        "test".clone_into(&mut cnpg.region);
        cnpg.aad_writes = true;
        Install {
            master: master.clone(),
            levels: Levels {
                master,
                options: cnpg,
            },
        }
    }

    fn folder(&mut self, label: &str) -> Store {
        let path = std::env::temp_dir().join(unique(label));
        self.folders.push(path.clone());
        Store::local(path)
    }

    async fn clean_up(self, installs: Vec<Install>) {
        for install in installs {
            install.master.close().await;
        }
        let mut admin = self.options.connect().await.expect("admin");
        for name in &self.databases {
            let _ = sqlx::raw_sql(AssertSqlSafe(format!(
                "drop database if exists {name} with (force)"
            )))
            .execute(&mut admin)
            .await;
        }
        for folder in &self.folders {
            let _ = std::fs::remove_dir_all(folder);
        }
    }
}

/// A pool on `url`, connecting when first used.
fn pool(url: &str) -> PgPool {
    PgPoolOptions::new()
        .max_connections(4)
        .connect_lazy_with(PgConnectOptions::from_str(url).expect("url"))
}

async fn run(pool: &PgPool, sql: &str) {
    sqlx::raw_sql(AssertSqlSafe(sql.to_owned()))
        .execute(pool)
        .await
        .expect(sql);
}

async fn scalar<T>(pool: &PgPool, sql: &str, bind: &str) -> T
where
    T: for<'r> sqlx::Decode<'r, sqlx::Postgres> + sqlx::Type<sqlx::Postgres> + Send + Unpin,
{
    sqlx::query_scalar(AssertSqlSafe(sql.to_owned()))
        .bind(bind)
        .fetch_one(pool)
        .await
        .expect(sql)
}

/// Members whose text `COPY` has to escape: a newline, a tab, a backslash,
/// characters outside ASCII, NULLs, JSON. One has no address, one is gone.
async fn seed_members(tenant: &PgPool, workspace: &str) {
    run(
        tenant,
        &format!(
            "insert into workspace_members (id, user_id, email, name, role, title, bio, links, member_type) values
               ('wm_{workspace}_1', 'user_{workspace}_1', 'owner@example.com', E'Zoë \\\\ \"Q\"', 'OWNER',
                E'line one\\nline two\\tafter a tab', 'ünïcödé 😀 ✓', '[{{\"url\": \"https://example.com/a?b=c\\\\\\\\d\"}}]', 'INTERNAL'),
               ('wm_{workspace}_2', 'user_{workspace}_2', 'guest@example.com', null, 'MEMBER',
                null, E'\\\\N is not null here', null, 'EXTERNAL_GUEST'),
               ('wm_{workspace}_3', 'user_{workspace}_3', null, 'No address', 'MEMBER',
                null, null, null, 'INTERNAL');
             insert into workspace_members (id, user_id, email, deleted_at) values
               ('wm_{workspace}_4', 'user_{workspace}_4', 'gone@example.com', now());"
        ),
    )
    .await;
}

/// The workspace's tenant database on `install`, by the URL its row keeps.
async fn tenant_pool(install: &Install, workspace: &str) -> PgPool {
    let stored: String = scalar(
        &install.master,
        "select database_url from workspaces where id = $1",
        workspace,
    )
    .await;
    let url = weldsuite_db::resolve_database_url(&stored, workspace, &keyring()).expect("url");
    pool(&url)
}

fn backup_options() -> BackupOptions {
    BackupOptions {
        concurrency: 2,
        edition: Some("self-hosted".to_owned()),
        written_by: WrittenBy::default(),
    }
}

/// The tables of `left` and `right`, other than `except`, whose row counts
/// or checksums differ, or that only one of them has.
fn differences(left: &Database, right: &Database, except: &[&str]) -> Vec<String> {
    let names: BTreeSet<&str> = left
        .tables
        .iter()
        .chain(&right.tables)
        .map(|table| table.name.as_str())
        .filter(|name| !except.contains(name))
        .collect();
    names
        .into_iter()
        .filter_map(|name| {
            let pair = (left.table(name), right.table(name));
            match pair {
                (Some(l), Some(r)) if l.rows == r.rows && l.sha256 == r.sha256 => None,
                (l, r) => Some(format!(
                    "{name}: {:?} and {:?}",
                    l.map(|t| (t.rows, &t.sha256)),
                    r.map(|t| (t.rows, &t.sha256))
                )),
            }
        })
        .collect()
}

/// Master tables a restore writes itself: the workspace rows (their
/// placement is the new install's), the move rows, the install's own shard
/// and pool, its `install.*` settings and its staff audit.
const RESTORE_WRITES: &[&str] = &[
    "workspaces",
    "workspace_database_moves",
    "neon_shared_projects",
    "database_pool",
    "system_settings",
    "admin_audit_events",
];

#[tokio::test(flavor = "multi_thread")]
#[allow(clippy::too_many_lines)] // one backup and one restore, step by step
async fn backs_up_an_install_and_restores_it_into_an_empty_one() {
    let Some(mut server) = Server::from_env() else {
        return;
    };
    let _turn = TURNS.lock().await;
    let a = server.install("dump_a_").await;
    let b = server.install("dump_b_").await;
    let workspace = unique("ws_dump");
    run(
        &a.master,
        &format!(
            "insert into workspaces (id, clerk_org_id, name, slug)
               values ('{workspace}', 'org_{workspace}', 'Acme', '{workspace}');
             insert into users (id, email) values ('user_{workspace}_1', 'owner@example.com');
             insert into system_settings (id, key, category, value)
               values ('ss_{workspace}', 'install.release', 'install', '\"1.0.0\"');"
        ),
    )
    .await;
    let url = a
        .levels
        .provision_at(&workspace, Journal::embedded(Folder::Tenant))
        .await
        .expect("provision");
    let tenant = pool(url.expose());
    seed_members(&tenant, &workspace).await;
    tenant.close().await;

    let target = server.folder("weldsuite-backup-");
    let report = backup(
        &a.master,
        &keyring(),
        &target,
        &backup_options(),
        Some("1.0.1"),
    )
    .await
    .expect("backup");
    assert!(report.ok(), "{report:#?}");
    assert_eq!(report.release.as_deref(), Some("1.0.0"), "the recorded one");
    assert_eq!(report.tenants.len(), 1);
    let dump = target.child(&report.id).expect("dump");
    let dumped = read_manifest(&dump).await.expect("manifest");
    let dumped_tenant = &dumped.tenant(&workspace).expect("the tenant").database;
    assert!(dumped_tenant.tables.len() > 100, "every tenant table");
    assert_eq!(
        dumped_tenant
            .table("workspace_members")
            .map(|table| table.rows),
        Some(4)
    );

    a.levels.drop_tenant(&workspace).await;

    // Another release, or an install that isn't empty, is refused.
    match check(&b.master, &dump, Some("1.1.0")).await {
        Err(DumpError::Refused(message)) => assert!(message.contains("1.0.0"), "{message}"),
        other => panic!("a different release: {other:?}"),
    }
    let checked = check(&b.master, &dump, Some("1.0.0"))
        .await
        .expect("the same release");
    assert!(checked.warnings.is_empty(), "{:?}", checked.warnings);

    let options = RestoreOptions {
        concurrency: 2,
        actor: actor(),
        release: Some("1.0.0".to_owned()),
    };
    let restored = restore(&b.master, &b.levels, &dump, &options)
        .await
        .expect("restore");
    assert!(restored.ok(), "{restored:#?}");
    assert_eq!(restored.tenants.len(), 1);
    assert!(
        restored.tenants[0].migrations_after.is_empty(),
        "{:?}",
        restored.tenants[0].migrations_after
    );
    assert!(matches!(
        restore(&b.master, &b.levels, &dump, &options).await,
        Err(DumpError::Refused(_))
    ));
    let status: String = scalar(
        &b.master,
        "select provisioning_status from workspaces where id = $1",
        &workspace,
    )
    .await;
    assert_eq!(status, "ready");
    let moved: String = scalar(
        &b.master,
        "select status from workspace_database_moves where workspace_id = $1 and kind = 'restore'",
        &workspace,
    )
    .await;
    assert_eq!(moved, "completed");

    // Dumped again, the restored install holds the same rows.
    let again_target = server.folder("weldsuite-backup-again-");
    let again = backup(
        &b.master,
        &keyring(),
        &again_target,
        &backup_options(),
        Some("1.0.0"),
    )
    .await
    .expect("back up the restored install");
    assert!(again.ok(), "{again:#?}");
    let redumped = read_manifest(&again_target.child(&again.id).expect("dump"))
        .await
        .expect("manifest");
    let master_differs = differences(
        dumped.master.as_ref().expect("master"),
        redumped.master.as_ref().expect("master"),
        RESTORE_WRITES,
    );
    assert!(master_differs.is_empty(), "{master_differs:#?}");
    let tenant_differs = differences(
        dumped_tenant,
        &redumped.tenant(&workspace).expect("the tenant").database,
        &[],
    );
    assert!(tenant_differs.is_empty(), "{tenant_differs:#?}");
    let restored_tenant = tenant_pool(&b, &workspace).await;
    let title: Option<String> = scalar(
        &restored_tenant,
        "select title from workspace_members where id = $1",
        &format!("wm_{workspace}_1"),
    )
    .await;
    assert_eq!(title.as_deref(), Some("line one\nline two\tafter a tab"));
    restored_tenant.close().await;

    b.levels.drop_tenant(&workspace).await;
    server.clean_up(vec![a, b]).await;
}

/// A workspace placed on a database nothing has migrated yet, as the kind
/// smoke test seeds before an upgrade's migrate Job runs: the backup takes it
/// at the start of the journal, and a restore makes its database again and
/// migrates it to this release.
#[tokio::test(flavor = "multi_thread")]
async fn backs_up_a_workspace_whose_database_was_never_migrated() {
    let Some(mut server) = Server::from_env() else {
        return;
    };
    let _turn = TURNS.lock().await;
    let a = server.install("dump_na_").await;
    let b = server.install("dump_nb_").await;
    let workspace = unique("ws_new");
    let empty = server.database("dump_empty_").await;
    let (base, _) = server
        .admin_url
        .rsplit_once('/')
        .expect("the url names a database");
    run(
        &a.master,
        &format!(
            "insert into workspaces (id, clerk_org_id, name, slug, neon_project_id, database_url)
               values ('{workspace}', 'org_{workspace}', 'New', '{workspace}', 'test:empty',
                       '{base}/{empty}')"
        ),
    )
    .await;

    let target = server.folder("weldsuite-backup-new-");
    let report = backup(
        &a.master,
        &keyring(),
        &target,
        &backup_options(),
        Some("1.0.0"),
    )
    .await
    .expect("backup");
    assert!(report.ok(), "{report:#?}");
    assert_eq!(report.release, None, "a database is behind this build");
    let dump = target.child(&report.id).expect("dump");
    let manifest = read_manifest(&dump).await.expect("manifest");
    let tenant = &manifest.tenant(&workspace).expect("the tenant").database;
    assert_eq!(tenant.tag, None);
    assert!(tenant.tables.is_empty(), "{:?}", tenant.tables);

    let options = RestoreOptions {
        concurrency: 1,
        actor: actor(),
        release: None,
    };
    let restored = restore(&b.master, &b.levels, &dump, &options)
        .await
        .expect("restore");
    assert!(restored.ok(), "{restored:#?}");
    assert_eq!(restored.tenants.len(), 1);
    assert_eq!(
        restored.tenants[0].migrations_after.len(),
        Journal::embedded(Folder::Tenant).migrations().len(),
        "migrated from the start"
    );
    let status: String = scalar(
        &b.master,
        "select provisioning_status from workspaces where id = $1",
        &workspace,
    )
    .await;
    assert_eq!(status, "ready");

    b.levels.drop_tenant(&workspace).await;
    server.clean_up(vec![a, b]).await;
}

/// Master tables an import writes itself: the workspace row (its new
/// organization, its plan on this install, its placement) and the move.
const IMPORT_WRITES: &[&str] = &["workspaces", "workspace_database_moves"];

/// An in-memory bucket, and the same as the store an export reads.
fn bucket() -> (Arc<MemoryFileStore>, Buckets) {
    let files = Arc::new(MemoryFileStore::default());
    let private: Arc<dyn DynFileStore> = files.clone();
    let buckets = Buckets {
        private: Some(private),
        public: None,
    };
    (files, buckets)
}

#[tokio::test(flavor = "multi_thread")]
#[allow(clippy::too_many_lines)] // one export and one import, step by step
async fn exports_a_workspace_and_imports_it_into_another_install() {
    let Some(mut server) = Server::from_env() else {
        return;
    };
    let _turn = TURNS.lock().await;
    let a = server.install("dump_ea_").await;
    let b = server.install("dump_eb_").await;
    let workspace = unique("ws_move");
    let org = format!("org_{workspace}");
    run(
        &a.master,
        &format!(
            "insert into plans (id, name, slug, currency) values ('plan_{workspace}_a', 'Free', 'free', 'EUR');
             insert into workspaces (id, clerk_org_id, name, slug, plan_id)
               values ('{workspace}', '{org}', 'Acme', '{workspace}', 'plan_{workspace}_a');
             insert into workspaces (id, clerk_org_id, name, slug)
               values ('{workspace}_other', '{org}_other', 'Other', '{workspace}-other');
             insert into feature_flag_overrides (id, flag_key, workspace_id, value)
               values ('ffo_{workspace}', 'weldslides', '{workspace}', 'true'),
                      ('ffo_{workspace}_other', 'weldslides', '{workspace}_other', 'false');"
        ),
    )
    .await;
    run(
        &b.master,
        &format!(
            "insert into plans (id, name, slug, currency) values ('plan_{workspace}_b', 'Free', 'free', 'EUR');"
        ),
    )
    .await;
    let url = a
        .levels
        .provision_at(&workspace, Journal::embedded(Folder::Tenant))
        .await
        .expect("provision");
    let tenant = pool(url.expose());
    seed_members(&tenant, &workspace).await;
    tenant.close().await;
    let (a_files, a_buckets) = bucket();
    let keys = [
        format!("workspaces/{workspace}/drive/notes.txt"),
        format!("workspaces/{workspace}/drive/raw.bin"),
    ];
    a_files
        .put(
            &keys[0],
            b"hello\n".to_vec(),
            &PutOptions::content_type("text/plain"),
        )
        .await
        .expect("put");
    a_files
        .put(&keys[1], vec![0, 1, 2, 255], &PutOptions::default())
        .await
        .expect("put");
    a_files
        .put(
            &format!("workspaces/{workspace}_other/drive/not-this.txt"),
            b"other".to_vec(),
            &PutOptions::default(),
        )
        .await
        .expect("put");

    let target = server.folder("weldsuite-export-");
    let export_options = |lock| ExportOptions {
        lock,
        settle: Duration::ZERO,
        keep_locked: false,
        actor: actor(),
        edition: Some("self-hosted".to_owned()),
        written_by: WrittenBy::default(),
    };
    let exported = export(
        &a.master,
        &keyring(),
        &a_buckets,
        &target,
        &workspace,
        &export_options(true),
        Some("1.0.0"),
    )
    .await
    .expect("export");
    assert!(!exported.locked, "the lock is let go after the export");
    assert_eq!(exported.files, 2, "{exported:#?}");
    let moved: String = scalar(
        &a.master,
        "select status from workspace_database_moves where workspace_id = $1 and kind = 'export'",
        &workspace,
    )
    .await;
    assert_eq!(moved, "completed", "the lock is let go");
    let dump = target.child(&exported.id).expect("dump");
    let dumped = read_manifest(&dump).await.expect("manifest");
    let dumped_master = dumped.master.as_ref().expect("master rows");
    assert_eq!(
        dumped_master
            .table("feature_flag_overrides")
            .map(|table| table.rows),
        Some(1),
        "its own override, not the other workspace's"
    );

    a.levels.drop_tenant(&workspace).await;

    let identity = MemoryIdentity::new();
    let (b_files, b_buckets) = bucket();
    let import_options = ImportOptions {
        slug: None,
        invite: true,
        app_url: Some("https://app.example.test/".to_owned()),
        actor: actor(),
    };

    // A damaged file fails the import after its database is loaded: it is
    // taken back out (database, master rows, move), nothing is written to
    // the bucket, nobody is invited, and it can run again.
    let damaged = &dumped.files.as_ref().expect("files").objects[1];
    let damaged_path = format!("files/{}/{}", damaged.bucket, damaged.key);
    let original = dump
        .get(&damaged_path)
        .await
        .expect("read")
        .expect("in the dump");
    dump.put(&damaged_path, b"tampered".to_vec())
        .await
        .expect("damage it");
    match import(
        &b.master,
        &b.levels,
        Some(&identity as &dyn Identity),
        &b_buckets,
        &dump,
        &import_options,
    )
    .await
    {
        Err(DumpError::Refused(message)) => {
            assert!(message.contains("nothing of it was left here"), "{message}");
        }
        other => panic!("a damaged file: {other:?}"),
    }
    let left: i64 = scalar(
        &b.master,
        "select (select count(*) from workspaces where id = $1)
              + (select count(*) from feature_flag_overrides where workspace_id = $1)
              + (select count(*) from workspace_database_moves where workspace_id = $1)",
        &workspace,
    )
    .await;
    assert_eq!(left, 0, "no master rows left");
    assert!(b_files.keys().is_empty(), "no file written");
    dump.put(&damaged_path, original).await.expect("repair it");

    let imported = import(
        &b.master,
        &b.levels,
        Some(&identity as &dyn Identity),
        &b_buckets,
        &dump,
        &import_options,
    )
    .await
    .expect("import");
    assert_eq!(imported.workspace_id, workspace);
    assert_eq!(imported.files, 2);
    let new_org = imported.organization_id.clone().expect("an organization");
    assert_ne!(new_org, org, "made on this install's provider");
    let mut invited = imported.invited.clone();
    invited.sort();
    assert_eq!(invited, ["guest@example.com", "owner@example.com"]);
    assert_eq!(imported.not_invited, [format!("wm_{workspace}_3")]);
    assert_eq!(identity.invitations_of(&new_org).len(), 2);
    assert_eq!(b_files.keys(), keys);

    let (status, plan, organization): (String, Option<String>, Option<String>) = sqlx::query_as(
        "select provisioning_status, plan_id, clerk_org_id from workspaces where id = $1",
    )
    .bind(&workspace)
    .fetch_one(&b.master)
    .await
    .expect("workspace");
    assert_eq!(status, "ready");
    assert_eq!(
        plan,
        Some(format!("plan_{workspace}_b")),
        "the same plan here"
    );
    assert_eq!(organization.as_deref(), Some(new_org.as_str()));
    let unfinished: i64 = scalar(
        &b.master,
        "select count(*) from workspace_database_moves where workspace_id = $1 and status <> 'completed'",
        &workspace,
    )
    .await;
    assert_eq!(unfinished, 0);
    let imported_tenant = tenant_pool(&b, &workspace).await;
    let pending: i64 = scalar(
        &imported_tenant,
        "select count(*) from workspace_members where status = $1 and clerk_invitation_id is not null",
        "PENDING",
    )
    .await;
    assert_eq!(pending, 2, "invited again, pending until they accept");
    imported_tenant.close().await;

    // The same id again is refused.
    assert!(matches!(
        import(
            &b.master,
            &b.levels,
            None,
            &b_buckets,
            &dump,
            &import_options
        )
        .await,
        Err(DumpError::Refused(_))
    ));

    // Exported again from the second install, the rows are the same but for
    // the members the import invited again.
    let again_target = server.folder("weldsuite-export-again-");
    let again = export(
        &b.master,
        &keyring(),
        &b_buckets,
        &again_target,
        &workspace,
        &export_options(false),
        Some("1.0.0"),
    )
    .await
    .expect("export again");
    assert_eq!(again.files, 2);
    let redumped = read_manifest(&again_target.child(&again.id).expect("dump"))
        .await
        .expect("manifest");
    let master_differs = differences(
        dumped_master,
        redumped.master.as_ref().expect("master rows"),
        IMPORT_WRITES,
    );
    assert!(master_differs.is_empty(), "{master_differs:#?}");
    let tenant_differs = differences(
        &dumped.tenants[0].database,
        &redumped.tenants[0].database,
        &["workspace_members"],
    );
    assert!(tenant_differs.is_empty(), "{tenant_differs:#?}");

    b.levels.drop_tenant(&workspace).await;
    server.clean_up(vec![a, b]).await;
}
