//! `weldsuite backup`, `weldsuite restore` and `weldsuite workspace
//! export|import`: the commands around WeldSuite's own dump format (ADR
//! DATA-020, `weldsuite-dump`). This module parses, connects and prints;
//! the format and the work are the crate's.

use std::fmt::Write as _;
use std::process::ExitCode;
use std::sync::Arc;
use std::time::Duration;

use serde_json::json;
use weldsuite_adapters_oss::{CnpgOptions, CnpgProvisioner, S3FileStore, S3Options};
use weldsuite_db::{PgPool, master_pool, orm};
use weldsuite_dump::backup::{BackupOptions, BackupReport, backup, read_manifest};
use weldsuite_dump::manifest::{Kind, MANIFEST, WrittenBy};
use weldsuite_dump::restore::{RestoreOptions, RestoreReport, check, restore};
use weldsuite_dump::workspace::{
    Buckets, DEFAULT_SETTLE, ExportOptions, ExportReport, ImportOptions, ImportReport, export,
    import,
};
use weldsuite_dump::{Actor, DumpError, LevelProvisioner, Store};
use weldsuite_migrations::Journal;
use weldsuite_ports::{
    BoxFuture, DatabaseProvisioner as _, DatabaseUrl, DynFileStore, ProvisionError,
    ProvisionRequest,
};
use weldsuite_staff_domain::audit::{AuditEntry, record_failure, record_success};
use weldsuite_staff_domain::{access::MIN_REASON_LENGTH, staff};

use crate::config::Config;

pub(crate) const BACKUP_USAGE: &str = "\
usage: weldsuite backup [--to <target>] [--concurrency <n>] [--json]
       weldsuite backup --list [--to <target>]

The master database and every tenant database, table by table, into a new
dump named backup-<UTC time> under the target (ADR DATA-020). Suspended
workspaces are included; a workspace whose database is being moved is left
out with a warning. Exits 1 when a database failed: the dump is written
without it and says so.

  --to <target>      where dumps go (default BACKUP_TARGET):
                       s3:<prefix>          the install's private bucket
                       s3://<bucket>/<prefix>  a bucket on the install's S3_ENDPOINT
                       <path>               a folder (a mounted volume)
  --concurrency <n>  tenant databases read at once (default 2)
  --list             the dumps under the target, oldest first

The dump holds data, not keys: encrypted columns stay encrypted, so a restore
needs the install's DATABASE_ENCRYPTION_KEY(_V2) and WELDPASS_ROOT_KEY.";

pub(crate) const RESTORE_USAGE: &str = "\
usage: weldsuite restore --from <target> [--dump <id>] (--check | --yes)
                         [--concurrency <n>] [--as <who>] [--json]

A backup into an empty install of the same release: refused when the install
has a workspace, when its master database is at another migration than the
backup's, or when its release differs. The master database is loaded in one
transaction; each workspace's database is made again on this install's
shards (TENANT_SHARDS), loaded and migrated; one that fails is left failed.

  --from <target>    a dump's folder, or the folder of dumps (as for backup)
  --dump <id>        which dump in it (default: the newest)
  --check            check only; writes nothing
  --yes              restore
  --concurrency <n>  tenant databases made and loaded at once (default 1).
                     Each holds thousands of locks in one transaction: more
                     than 1 needs room in the server's lock table
                     (max_locks_per_transaction x max_connections)
  --as <who>         recorded as who restored (default weldsuite restore)

Run it with the server's DATABASE_ENCRYPTION_KEY(_V2) and WELDPASS_ROOT_KEY:
the backup's encrypted columns need them.";

pub(crate) const WORKSPACE_USAGE: &str = "\
usage: weldsuite workspace export <workspace> --to <target> --as <staff email>
                                  --reason <text> [--no-lock] [--settle <s>]
                                  [--keep-locked] [--json]
       weldsuite workspace import --from <target> [--dump <id>] --as <staff email>
                                  --reason <text> [--slug <slug>] [--no-invite] [--json]

One workspace (by id, slug or organization id) from one install to another:
its tenant database, its master rows and its files under workspaces/<id>/.

export  soft-locks the workspace (it reads, it doesn't write), waits for
        every server to see that (--settle, default 300 s), writes the dump
        under the target, and lifts the lock (--keep-locked leaves it on, for
        a move for good; --no-lock reads it live).
import  refuses a workspace id this install has, a taken slug (--slug picks
        another) and an export from a newer release; makes the workspace's
        organization at the identity provider, its master rows, its database
        at the export's level (then migrated) and its files, and invites
        every member again by email (--no-invite leaves them as they are).

Targets as for backup. Both record an admin_audit_events row.";

fn env(name: &str) -> Option<String> {
    std::env::var(name)
        .ok()
        .filter(|value| !value.trim().is_empty())
}

/// Parsed flags: values and switches.
#[derive(Debug, Default)]
struct Flags {
    words: Vec<String>,
    values: Vec<(String, String)>,
    switches: Vec<String>,
}

impl Flags {
    fn parse(args: &[String], values: &[&str], switches: &[&str]) -> Result<Self, String> {
        let mut flags = Self::default();
        let mut args = args.iter();
        while let Some(arg) = args.next() {
            if values.contains(&arg.as_str()) {
                let value = args
                    .next()
                    .filter(|value| !value.starts_with("--"))
                    .ok_or_else(|| format!("{arg} needs a value"))?;
                flags.values.push((arg.clone(), value.clone()));
            } else if switches.contains(&arg.as_str()) {
                flags.switches.push(arg.clone());
            } else if arg.starts_with("--") {
                return Err(format!("unknown option {arg}"));
            } else {
                flags.words.push(arg.clone());
            }
        }
        Ok(flags)
    }

    fn value(&self, name: &str) -> Option<&str> {
        self.values
            .iter()
            .rev()
            .find(|(flag, _)| flag == name)
            .map(|(_, value)| value.as_str())
    }

    fn switch(&self, name: &str) -> bool {
        self.switches.iter().any(|flag| flag == name)
    }

    fn number(
        &self,
        name: &str,
        default: u64,
        range: std::ops::RangeInclusive<u64>,
    ) -> Result<u64, String> {
        match self.value(name) {
            None => Ok(default),
            Some(text) => text
                .parse::<u64>()
                .ok()
                .filter(|n| range.contains(n))
                .ok_or_else(|| {
                    format!(
                        "{name} takes a number from {} to {}",
                        range.start(),
                        range.end()
                    )
                }),
        }
    }
}

/// Where a `--to` or `--from` points.
#[derive(Debug, Clone, PartialEq, Eq)]
enum Target {
    /// A prefix in the install's private bucket.
    InstallBucket(String),
    /// A bucket (and prefix) on the install's S3 endpoint.
    Bucket {
        bucket: String,
        prefix: String,
    },
    Folder(String),
}

impl Target {
    fn parse(text: &str) -> Result<Self, String> {
        let text = text.trim();
        if text.is_empty() {
            return Err(
                "name a target: s3:<prefix>, s3://<bucket>/<prefix> or a folder".to_owned(),
            );
        }
        if let Some(rest) = text.strip_prefix("s3://") {
            let (bucket, prefix) = rest.split_once('/').unwrap_or((rest, ""));
            if bucket.is_empty() {
                return Err(format!("{text}: no bucket"));
            }
            return Ok(Self::Bucket {
                bucket: bucket.to_owned(),
                prefix: prefix.trim_matches('/').to_owned(),
            });
        }
        if let Some(prefix) = text.strip_prefix("s3:") {
            return Ok(Self::InstallBucket(prefix.trim_matches('/').to_owned()));
        }
        Ok(Self::Folder(text.to_owned()))
    }

    fn store(&self, config: &Config) -> Result<Store, DumpError> {
        let s3 = |bucket: Option<&str>, prefix: &str| -> Result<Store, DumpError> {
            let Some(files) = &config.infra.files else {
                return Err(DumpError::Refused(
                    "S3_ENDPOINT is not set: this install has no object storage; give a folder"
                        .to_owned(),
                ));
            };
            let options = S3Options {
                bucket: bucket.unwrap_or(&files.private.bucket).to_owned(),
                ..files.private.clone()
            };
            let store = s3_store(&options)?;
            Ok(Store::objects(
                store,
                prefix,
                &format!("s3://{}", options.bucket),
            ))
        };
        match self {
            Self::InstallBucket(prefix) => s3(None, prefix),
            Self::Bucket { bucket, prefix } => s3(Some(bucket), prefix),
            Self::Folder(path) => Ok(Store::local(path)),
        }
    }
}

fn s3_store(options: &S3Options) -> Result<Arc<dyn DynFileStore>, DumpError> {
    let client = reqwest::Client::builder()
        .connect_timeout(Duration::from_secs(10))
        .timeout(Duration::from_secs(600))
        .build()
        .map_err(|error| DumpError::Failed(format!("an HTTP client: {error}")))?;
    S3FileStore::new(options, client)
        .map(|store| Arc::new(store) as Arc<dyn DynFileStore>)
        .map_err(|error| DumpError::Failed(format!("bucket {}: {error}", options.bucket)))
}

/// The install's buckets, for a workspace's files.
fn buckets(config: &Config) -> Result<Buckets, DumpError> {
    let Some(files) = &config.infra.files else {
        return Ok(Buckets::default());
    };
    let public = match &files.public_bucket {
        Some(bucket) => Some(s3_store(&S3Options {
            bucket: bucket.clone(),
            ..files.private.clone()
        })?),
        None => None,
    };
    Ok(Buckets {
        private: Some(s3_store(&files.private)?),
        public,
    })
}

/// The dump a `--from` (and `--dump`) names: the folder itself if it holds
/// a manifest, else the named dump in it, else its newest of `kind` (one
/// target may hold backups and workspace exports both).
async fn dump_folder(from: &Store, dump: Option<&str>, kind: Kind) -> Result<Store, DumpError> {
    if let Some(dump) = dump {
        return from.child(dump);
    }
    if from.get(MANIFEST).await?.is_some() {
        return Ok(from.clone());
    }
    let newest = from.newest(kind).await?.ok_or_else(|| {
        DumpError::Refused(format!(
            "{} holds no finished {}",
            from.describe(),
            match kind {
                Kind::Backup => "backup",
                Kind::Workspace => "workspace export",
            }
        ))
    })?;
    from.child(&newest)
}

fn written_by() -> WrittenBy {
    WrittenBy {
        version: env!("CARGO_PKG_VERSION").to_owned(),
        release: env("WELDSUITE_RELEASE"),
        build: env("WELDSUITE_BUILD"),
    }
}

/// [`LevelProvisioner`] on the install's CloudNativePG shards
/// (`TENANT_SHARDS`): the server's provisioner, migrating with the journal
/// of the dump's level.
struct Levels {
    master: PgPool,
    options: CnpgOptions,
}

impl Levels {
    fn from_config(master: &PgPool, config: &Config) -> Result<Self, DumpError> {
        let Some(shards) = &config.infra.tenant_shards else {
            return Err(DumpError::Refused(
                "TENANT_SHARDS is not set: this install has nowhere to put the databases"
                    .to_owned(),
            ));
        };
        let mut options = CnpgOptions::new(shards.clone(), config.keyring.clone());
        if let Some(region) = &config.infra.tenant_region {
            options.region.clone_from(region);
        }
        options.aad_writes = config.infra.aad_writes;
        Ok(Self {
            master: master.clone(),
            options,
        })
    }
}

impl LevelProvisioner for Levels {
    fn provision_at<'a>(
        &'a self,
        workspace_id: &'a str,
        journal: &'static Journal,
    ) -> BoxFuture<'a, Result<DatabaseUrl, ProvisionError>> {
        Box::pin(async move {
            Ok(
                CnpgProvisioner::new(self.master.clone(), self.options.clone())?
                    .with_journal(journal)
                    .provision(&ProvisionRequest::new(workspace_id))
                    .await?
                    .database_url,
            )
        })
    }

    fn teardown<'a>(&'a self, workspace_id: &'a str) -> BoxFuture<'a, Result<(), ProvisionError>> {
        Box::pin(async move {
            CnpgProvisioner::new(self.master.clone(), self.options.clone())?
                .teardown(workspace_id)
                .await
                .map(drop)
        })
    }
}

/// What a command printed, and how it ended.
struct Done {
    text: String,
    code: ExitCode,
}

/// Run `work` with the configuration, the master pool and a runtime; print
/// its outcome. Refusals exit 3, failures 1.
fn with_install<F>(work: F) -> ExitCode
where
    F: AsyncFnOnce(&Config, &PgPool) -> Result<Done, DumpError>,
{
    let config = match Config::from_env() {
        Ok(config) => config,
        Err(error) => {
            eprintln!("{error}");
            return ExitCode::from(78);
        }
    };
    let telemetry = crate::telemetry::init(config.log_format, "info");
    let runtime = match tokio::runtime::Builder::new_multi_thread()
        .worker_threads(4)
        .enable_all()
        .build()
    {
        Ok(runtime) => runtime,
        Err(error) => {
            eprintln!("cannot start the async runtime: {error}");
            return ExitCode::FAILURE;
        }
    };
    let code = runtime.block_on(async {
        let master = match master_pool(&config.master_database_url, 4) {
            Ok(master) => master,
            Err(error) => {
                eprintln!("the master database: {error}");
                return ExitCode::FAILURE;
            }
        };
        match work(&config, &master).await {
            Ok(Done { text, code }) => {
                print!("{text}");
                code
            }
            Err(DumpError::Refused(message)) => {
                eprintln!("refused: {message}");
                ExitCode::from(3)
            }
            Err(DumpError::Failed(message)) => {
                eprintln!("failed: {message}");
                ExitCode::FAILURE
            }
        }
    });
    telemetry.shutdown();
    code
}

fn usage_error(problem: &str, help: &str) -> ExitCode {
    eprintln!("{problem}\n\n{help}");
    ExitCode::from(2)
}

fn to_json(value: &impl serde::Serialize) -> String {
    format!(
        "{}\n",
        serde_json::to_string_pretty(value).unwrap_or_else(|_| "{}".to_owned())
    )
}

/// `weldsuite backup`.
pub(crate) fn backup_command(args: &[String]) -> ExitCode {
    if args.iter().any(|arg| arg == "--help" || arg == "-h") {
        println!("{BACKUP_USAGE}");
        return ExitCode::SUCCESS;
    }
    let flags = match Flags::parse(args, &["--to", "--concurrency"], &["--json", "--list"]) {
        Ok(flags) if flags.words.is_empty() => flags,
        Ok(flags) => {
            return usage_error(
                &format!("unexpected argument {}", flags.words[0]),
                BACKUP_USAGE,
            );
        }
        Err(problem) => return usage_error(&problem, BACKUP_USAGE),
    };
    let concurrency = match flags.number("--concurrency", 2, 1..=32) {
        Ok(n) => usize::try_from(n).unwrap_or(2),
        Err(problem) => return usage_error(&problem, BACKUP_USAGE),
    };
    let Some(target) = flags
        .value("--to")
        .map(str::to_owned)
        .or_else(|| env("BACKUP_TARGET"))
    else {
        return usage_error("name a target with --to or BACKUP_TARGET", BACKUP_USAGE);
    };
    let target = match Target::parse(&target) {
        Ok(target) => target,
        Err(problem) => return usage_error(&problem, BACKUP_USAGE),
    };
    with_install(async |config: &Config, master: &PgPool| {
        let store = target.store(config)?;
        if flags.switch("--list") {
            let dumps = store.dumps().await?;
            let mut text = String::new();
            for dump in &dumps {
                let _ = writeln!(text, "{dump}");
            }
            if dumps.is_empty() {
                let _ = writeln!(text, "no dumps under {}", store.describe());
            }
            return Ok(Done {
                text,
                code: ExitCode::SUCCESS,
            });
        }
        let options = BackupOptions {
            concurrency,
            edition: Some(config.edition.edition.as_str().to_owned()),
            written_by: written_by(),
        };
        let report = backup(
            master,
            &config.keyring,
            &store,
            &options,
            env("WELDSUITE_RELEASE").as_deref(),
        )
        .await?;
        let code = if report.ok() {
            ExitCode::SUCCESS
        } else {
            ExitCode::FAILURE
        };
        let text = if flags.switch("--json") {
            to_json(&report)
        } else {
            backup_text(&report)
        };
        Ok(Done { text, code })
    })
}

fn backup_text(report: &BackupReport) -> String {
    let mut out = format!(
        "backup {} at {}\n  release {}, master at {} ({} rows)\n  {} tenant database(s), {} rows, {} bytes uncompressed, {:.0}s\n",
        report.id,
        report.location,
        report.release.as_deref().unwrap_or("not recorded"),
        report.master_tag.as_deref().unwrap_or("?"),
        report.master_rows,
        report.tenants.len(),
        report.rows,
        report.bytes,
        report.seconds
    );
    for skipped in &report.skipped {
        let _ = writeln!(
            out,
            "  left out {}: {}",
            skipped.workspace_id, skipped.reason
        );
    }
    for failed in &report.failed {
        let _ = writeln!(out, "  FAILED {}: {}", failed.workspace_id, failed.reason);
    }
    for warning in &report.warnings {
        let _ = writeln!(out, "  note: {warning}");
    }
    out
}

/// `weldsuite restore`.
pub(crate) fn restore_command(args: &[String]) -> ExitCode {
    if args.iter().any(|arg| arg == "--help" || arg == "-h") {
        println!("{RESTORE_USAGE}");
        return ExitCode::SUCCESS;
    }
    let flags = match Flags::parse(
        args,
        &["--from", "--dump", "--concurrency", "--as"],
        &["--check", "--yes", "--json"],
    ) {
        Ok(flags) if flags.words.is_empty() => flags,
        Ok(flags) => {
            return usage_error(
                &format!("unexpected argument {}", flags.words[0]),
                RESTORE_USAGE,
            );
        }
        Err(problem) => return usage_error(&problem, RESTORE_USAGE),
    };
    // One at a time by default: a new tenant database is migrated, then
    // loaded, in transactions of thousands of locks each (RESTORE_USAGE).
    let concurrency = match flags.number("--concurrency", 1, 1..=32) {
        Ok(n) => usize::try_from(n).unwrap_or(1),
        Err(problem) => return usage_error(&problem, RESTORE_USAGE),
    };
    let check_only = flags.switch("--check");
    if check_only == flags.switch("--yes") {
        return usage_error("pass --check to check, or --yes to restore", RESTORE_USAGE);
    }
    let Some(from) = flags
        .value("--from")
        .map(str::to_owned)
        .or_else(|| env("BACKUP_TARGET"))
    else {
        return usage_error("name the backup with --from", RESTORE_USAGE);
    };
    let from = match Target::parse(&from) {
        Ok(target) => target,
        Err(problem) => return usage_error(&problem, RESTORE_USAGE),
    };
    let actor = flags
        .value("--as")
        .map(str::to_owned)
        .or_else(|| env("WELDSUITE_ACTOR"))
        .unwrap_or_else(|| "weldsuite restore".to_owned());
    with_install(async |config: &Config, master: &PgPool| {
        let store = dump_folder(&from.store(config)?, flags.value("--dump"), Kind::Backup).await?;
        let release = env("WELDSUITE_RELEASE");
        if check_only {
            let checked = check(master, &store, release.as_deref()).await?;
            let mut text = format!(
                "{} can be restored here: {} tenant database(s), {} rows\n",
                checked.manifest.id,
                checked.manifest.tenants.len(),
                checked.manifest.rows()
            );
            for warning in &checked.warnings {
                let _ = writeln!(text, "  note: {warning}");
            }
            return Ok(Done {
                text,
                code: ExitCode::SUCCESS,
            });
        }
        let provisioner = Levels::from_config(master, config)?;
        let options = RestoreOptions {
            concurrency,
            actor: Actor(actor.clone()),
            release,
        };
        let report = restore(master, &provisioner, &store, &options).await?;
        let entry = AuditEntry {
            workspace_id: None,
            target_type: "install",
            target_id: &report.id,
            action: "install.restore",
            actor_email: &actor,
            reason: Some("weldsuite restore"),
            details: Some(json!({
                "dump": report.id,
                "tenants": report.tenants.len(),
                "failed": report.failed.len(),
            })),
        };
        if let Err(error) = record_success(&orm(master), &entry).await {
            tracing::warn!(%error, "restore: the audit row was not written");
        }
        let code = if report.ok() {
            ExitCode::SUCCESS
        } else {
            ExitCode::FAILURE
        };
        let text = if flags.switch("--json") {
            to_json(&report)
        } else {
            restore_text(&report)
        };
        Ok(Done { text, code })
    })
}

fn restore_text(report: &RestoreReport) -> String {
    let mut out = format!(
        "restored {} (release {}): master {} rows, {} tenant database(s), {:.0}s\n",
        report.id,
        report.release.as_deref().unwrap_or("not recorded"),
        report.master_rows,
        report.tenants.len(),
        report.seconds
    );
    for tenant in &report.tenants {
        let _ = writeln!(
            out,
            "  {}: {} rows at {}, {} migration(s) after",
            tenant.workspace_id,
            tenant.rows,
            tenant.tag.as_deref().unwrap_or("?"),
            tenant.migrations_after.len()
        );
    }
    for failed in report.failed.iter().chain(&report.not_in_backup) {
        let _ = writeln!(out, "  FAILED {}: {}", failed.workspace_id, failed.reason);
    }
    for warning in &report.warnings {
        let _ = writeln!(out, "  note: {warning}");
    }
    out
}

/// `weldsuite workspace export|import`.
pub(crate) fn workspace_command(args: &[String]) -> ExitCode {
    if args.is_empty() || args.iter().any(|arg| arg == "--help" || arg == "-h") {
        println!("{WORKSPACE_USAGE}");
        return if args.is_empty() {
            ExitCode::from(2)
        } else {
            ExitCode::SUCCESS
        };
    }
    let flags = match Flags::parse(
        &args[1..],
        &[
            "--to", "--from", "--dump", "--as", "--reason", "--settle", "--slug",
        ],
        &["--no-lock", "--keep-locked", "--no-invite", "--json"],
    ) {
        Ok(flags) => flags,
        Err(problem) => return usage_error(&problem, WORKSPACE_USAGE),
    };
    let Some(actor) = flags
        .value("--as")
        .map(str::to_owned)
        .or_else(|| env("WELDSUITE_ACTOR"))
    else {
        return usage_error("name yourself with --as <staff email>", WORKSPACE_USAGE);
    };
    let reason = flags
        .value("--reason")
        .unwrap_or_default()
        .trim()
        .to_owned();
    if reason.chars().count() < MIN_REASON_LENGTH {
        return usage_error(
            &format!("give a --reason of at least {MIN_REASON_LENGTH} characters"),
            WORKSPACE_USAGE,
        );
    }
    match args[0].as_str() {
        "export" => export_command(&flags, &actor, &reason),
        "import" => import_command(&flags, &actor, &reason),
        other => usage_error(
            &format!("unknown workspace command {other}"),
            WORKSPACE_USAGE,
        ),
    }
}

fn export_command(flags: &Flags, actor: &str, reason: &str) -> ExitCode {
    let [reference] = flags.words.as_slice() else {
        return usage_error("name one workspace to export", WORKSPACE_USAGE);
    };
    let settle = match flags.number("--settle", DEFAULT_SETTLE.as_secs(), 0..=3600) {
        Ok(seconds) => Duration::from_secs(seconds),
        Err(problem) => return usage_error(&problem, WORKSPACE_USAGE),
    };
    let Some(target) = flags
        .value("--to")
        .map(str::to_owned)
        .or_else(|| env("BACKUP_TARGET"))
    else {
        return usage_error("name a target with --to", WORKSPACE_USAGE);
    };
    let target = match Target::parse(&target) {
        Ok(target) => target,
        Err(problem) => return usage_error(&problem, WORKSPACE_USAGE),
    };
    with_install(async |config: &Config, master: &PgPool| {
        let actor = staff_actor(master, actor).await?;
        let store = target.store(config)?;
        let options = ExportOptions {
            lock: !flags.switch("--no-lock"),
            settle,
            keep_locked: flags.switch("--keep-locked"),
            actor: Actor(actor.clone()),
            edition: Some(config.edition.edition.as_str().to_owned()),
            written_by: written_by(),
        };
        let result = export(
            master,
            &config.keyring,
            &buckets(config)?,
            &store,
            reference,
            &options,
            env("WELDSUITE_RELEASE").as_deref(),
        )
        .await;
        audit(master, "workspace.export", reference, &actor, reason, &result, |report: &ExportReport| {
            (
                report.workspace_id.clone(),
                json!({ "dump": report.id, "location": report.location, "keptLocked": report.locked }),
            )
        })
        .await;
        let report = result?;
        let text = if flags.switch("--json") {
            to_json(&report)
        } else {
            let mut out = format!(
                "exported {} ({}) to {}\n  master {} rows, database {} rows at {}, {} file(s) ({} bytes), {:.0}s{}\n",
                report.workspace_id,
                report.slug,
                report.location,
                report.master_rows,
                report.tenant_rows,
                report.tenant_tag.as_deref().unwrap_or("?"),
                report.files,
                report.file_bytes,
                report.seconds,
                if report.locked {
                    "\n  the workspace stays read-only (--keep-locked)"
                } else {
                    ""
                }
            );
            for warning in &report.warnings {
                let _ = writeln!(out, "  note: {warning}");
            }
            out
        };
        Ok(Done {
            text,
            code: ExitCode::SUCCESS,
        })
    })
}

fn import_command(flags: &Flags, actor: &str, reason: &str) -> ExitCode {
    if let Some(word) = flags.words.first() {
        return usage_error(&format!("unexpected argument {word}"), WORKSPACE_USAGE);
    }
    let Some(from) = flags.value("--from").map(str::to_owned) else {
        return usage_error("name the export with --from", WORKSPACE_USAGE);
    };
    let from = match Target::parse(&from) {
        Ok(target) => target,
        Err(problem) => return usage_error(&problem, WORKSPACE_USAGE),
    };
    with_install(async |config: &Config, master: &PgPool| {
        let actor = staff_actor(master, actor).await?;
        let store =
            dump_folder(&from.store(config)?, flags.value("--dump"), Kind::Workspace).await?;
        let reference = read_manifest(&store)
            .await?
            .workspace
            .map(|info| info.id)
            .unwrap_or_default();
        let provisioner = Levels::from_config(master, config)?;
        let mail = crate::infra::system_mail(&config.infra)
            .map_err(|error| DumpError::Failed(format!("system mail: {error}")))?;
        let identity = crate::infra::identity(&config.infra, master, mail.as_ref())
            .map_err(|error| DumpError::Failed(format!("the identity provider: {error}")))?
            .identity;
        let options = ImportOptions {
            slug: flags.value("--slug").map(str::to_owned),
            invite: !flags.switch("--no-invite"),
            app_url: env("PUBLIC_APP_URL"),
            actor: Actor(actor.clone()),
        };
        let result = import(
            master,
            &provisioner,
            identity.as_deref(),
            &buckets(config)?,
            &store,
            &options,
        )
        .await;
        audit(master, "workspace.import", &reference, &actor, reason, &result, |report: &ImportReport| {
            (
                report.workspace_id.clone(),
                json!({ "dump": store.describe(), "slug": report.slug, "invited": report.invited.len() }),
            )
        })
        .await;
        let report = result?;
        let text = if flags.switch("--json") {
            to_json(&report)
        } else {
            let mut out = format!(
                "imported {} ({}): master {} rows, database {} rows, {} migration(s) after, {} file(s), {} member(s) invited, {:.0}s\n",
                report.workspace_id,
                report.slug,
                report.master_rows,
                report.tenant_rows,
                report.migrations_after.len(),
                report.files,
                report.invited.len(),
                report.seconds
            );
            for warning in &report.warnings {
                let _ = writeln!(out, "  note: {warning}");
            }
            out
        };
        Ok(Done {
            text,
            code: ExitCode::SUCCESS,
        })
    })
}

/// The staff member running the command (`admin_users`).
async fn staff_actor(master: &PgPool, email: &str) -> Result<String, DumpError> {
    staff::actor(master, email)
        .await
        .map(|actor| actor.email)
        .map_err(|error| DumpError::Refused(error.to_string()))
}

/// The command's `admin_audit_events` row: success with `details`, or the
/// failure.
async fn audit<T>(
    master: &PgPool,
    action: &str,
    reference: &str,
    actor: &str,
    reason: &str,
    result: &Result<T, DumpError>,
    details: impl FnOnce(&T) -> (String, serde_json::Value),
) {
    match result {
        Ok(report) => {
            let (workspace_id, details) = details(report);
            let entry = AuditEntry {
                workspace_id: Some(&workspace_id),
                target_type: "workspace",
                target_id: &workspace_id,
                action,
                actor_email: actor,
                reason: Some(reason),
                details: Some(details),
            };
            if let Err(error) = record_success(&orm(master), &entry).await {
                tracing::warn!(%error, action, "the audit row was not written");
            }
        }
        Err(error) => {
            let entry = AuditEntry {
                workspace_id: None,
                target_type: "workspace",
                target_id: reference,
                action,
                actor_email: actor,
                reason: Some(reason),
                details: None,
            };
            record_failure(master, &entry, &error.to_string()).await;
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn words(args: &[&str]) -> Vec<String> {
        args.iter().map(|arg| (*arg).to_owned()).collect()
    }

    #[test]
    fn targets_name_a_bucket_prefix_or_a_folder() {
        assert_eq!(
            Target::parse("s3:backups"),
            Ok(Target::InstallBucket("backups".to_owned()))
        );
        assert_eq!(
            Target::parse("s3://dr-bucket/weldsuite/eu/"),
            Ok(Target::Bucket {
                bucket: "dr-bucket".to_owned(),
                prefix: "weldsuite/eu".to_owned()
            })
        );
        assert_eq!(
            Target::parse("/backups"),
            Ok(Target::Folder("/backups".to_owned()))
        );
        assert!(Target::parse("s3://").is_err());
        assert!(Target::parse(" ").is_err());
    }

    #[test]
    fn flags_take_values_and_switches_and_refuse_the_rest() {
        let flags = Flags::parse(
            &words(&["ws_1", "--to", "s3:x", "--no-lock", "--settle", "0"]),
            &["--to", "--settle"],
            &["--no-lock"],
        )
        .expect("parsed");
        assert_eq!(flags.words, ["ws_1"]);
        assert_eq!(flags.value("--to"), Some("s3:x"));
        assert!(flags.switch("--no-lock"));
        assert_eq!(flags.number("--settle", 300, 0..=3600), Ok(0));
        assert!(Flags::parse(&words(&["--bogus"]), &[], &[]).is_err());
        assert!(Flags::parse(&words(&["--to"]), &["--to"], &[]).is_err());
        assert!(
            Flags::parse(&words(&["--to", "--json"]), &["--to"], &["--json"]).is_err(),
            "a value is not another flag"
        );
    }
}
