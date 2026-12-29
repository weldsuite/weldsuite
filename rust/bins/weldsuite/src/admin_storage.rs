//! `weldsuite admin storage`: the stored bytes no timer cleans up, because
//! they are from before the timers. Each command counts what it would delete
//! and how large it is; only `--delete` deletes, and is audited in
//! `admin_audit_events` like the rest of `weldsuite admin` (ADR SEC-014).
//!
//! - `trash`: `WeldDrive`'s trash and `WeldMail`'s Trash, Spam and deleted
//!   mail from before the daily purges, once 30 days old. The purges' own
//!   code, over [`TrashWindow::backlog`], so a count is what a deletion takes
//!   (a mailbox that keeps its Trash and Spam is passed by).
//! - `raw-mail`: whole raw messages, written again compressed and without
//!   the attachments stored on their own (`weldsuite_mail_inbound::compact`).
//! - `deleted-workspaces`: objects of workspaces deleted before the object
//!   purge existed; `--delete` hands them to `workspace-teardown`.
//!
//! Staff run it by hand; no cron calls it (AGENTS.md, "Never wake tenant
//! databases on a timer").

use std::fmt::Write as _;

use sea_orm::{ColumnTrait, EntityTrait, QueryFilter, QueryOrder, QuerySelect};
use serde_json::{Value, json};
use sqlx::PgPool;
use time::OffsetDateTime;
use weldsuite_core_domain::drive_trash::purge_trash;
use weldsuite_core_domain::retention::{PurgeMode, PurgeOptions, TrashWindow};
use weldsuite_db::{Tenant, Workspaces, orm};
use weldsuite_mail_domain::purge::{ExpiredMessage, MailObjects};
use weldsuite_schema::master::workspaces;
use weldsuite_staff_domain::access::find_workspace;
use weldsuite_staff_domain::audit::{AuditEntry, record_failure, record_success};
use weldsuite_staff_domain::staff::{self, Actor};
use weldsuite_staff_domain::{StaffError, StaffResult};

use crate::config::Config;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum What {
    Trash,
    RawMail,
    DeletedWorkspaces,
}

impl What {
    fn audit_action(self) -> &'static str {
        match self {
            Self::Trash => "workspace.storage.trash",
            Self::RawMail => "workspace.storage.raw_mail",
            Self::DeletedWorkspaces => "workspace.storage.deleted",
        }
    }
}

/// One `storage` command.
#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) struct StorageCommand {
    pub(crate) what: What,
    /// One workspace; every one without it.
    pub(crate) workspace: Option<String>,
    pub(crate) delete: bool,
}

impl StorageCommand {
    /// Whether the command deletes, so needs an actor.
    pub(crate) fn writes(&self) -> bool {
        self.delete
    }

    /// From `storage <what> [<workspace>]` and the flags the parser left.
    pub(crate) fn parse(
        what: Option<&str>,
        workspace: Option<&str>,
        take: &mut dyn FnMut(&str) -> Option<String>,
    ) -> Result<Self, String> {
        let what = match what {
            Some("trash") => What::Trash,
            Some("raw-mail") => What::RawMail,
            Some("deleted-workspaces") => What::DeletedWorkspaces,
            Some(other) => return Err(format!("unknown storage action {other}")),
            None => {
                return Err(
                    "storage needs an action: databases, used, trash, raw-mail or deleted-workspaces"
                        .to_owned(),
                );
            }
        };
        if what == What::DeletedWorkspaces && workspace.is_some() {
            return Err("storage deleted-workspaces takes no workspace".to_owned());
        }
        Ok(Self {
            what,
            workspace: workspace.map(str::to_owned),
            delete: take("--delete").is_some(),
        })
    }
}

/// What one workspace has (or had) to delete.
struct Line {
    workspace: String,
    counts: Value,
    /// The bytes it frees.
    bytes: u64,
}

fn failed(what: &str, error: impl std::fmt::Display) -> StaffError {
    StaffError::Refused(format!("{what}: {error}"))
}

/// `1.5 GB`, as storage is billed (powers of ten).
pub(crate) fn size(bytes: u64) -> String {
    let mut unit = "B";
    let mut scale = 1_u64;
    for (next, factor) in [
        ("kB", 1_000),
        ("MB", 1_000_000),
        ("GB", 1_000_000_000),
        ("TB", 1_000_000_000_000),
    ] {
        if bytes >= factor {
            (unit, scale) = (next, factor);
        }
    }
    if scale == 1 {
        return format!("{bytes} B");
    }
    let tenths = bytes / (scale / 10);
    format!("{}.{} {unit}", tenths / 10, tenths % 10)
}

fn configuration() -> StaffResult<Config> {
    Config::from_env().map_err(|error| failed("The server's settings", error))
}

/// The live workspaces to look at: the one named, or every one with a
/// database.
pub(crate) async fn targets(master: &PgPool, workspace: Option<&str>) -> StaffResult<Vec<String>> {
    if let Some(workspace) = workspace {
        let found = find_workspace(master, workspace).await?;
        if found.deleted {
            return Err(StaffError::Refused(format!(
                "{} ({}) is deleted; storage deleted-workspaces covers those.",
                found.name, found.id
            )));
        }
        return Ok(vec![found.id]);
    }
    Ok(workspaces::Entity::find()
        .select_only()
        .column(workspaces::Column::Id)
        .filter(workspaces::Column::DeletedAt.is_null())
        .filter(workspaces::Column::DatabaseUrl.is_not_null())
        .order_by_asc(workspaces::Column::Id)
        .into_tuple()
        .all(&orm(master))
        .await?)
}

/// The ids a workspace's keys may start with.
fn refs(workspace_id: &str, tenant: &Tenant) -> Vec<String> {
    let org = tenant
        .clerk_org_id
        .clone()
        .filter(|org| !org.is_empty() && org != workspace_id);
    std::iter::once(workspace_id.to_owned())
        .chain(org)
        .collect()
}

/// `storage trash` in one workspace. `events`: where mail that leaves Trash
/// or Spam is announced; `None` counts only.
async fn trash(
    master: &PgPool,
    workspace_id: &str,
    tenant: &Tenant,
    objects: &MailObjects,
    events: Option<&weldsuite_events::EntityEventPublisher>,
    now: OffsetDateTime,
) -> Result<Line, String> {
    let options = PurgeOptions {
        window: TrashWindow::backlog(now),
        mode: PurgeMode::Count,
        max_batches: usize::MAX,
    };
    let refs = refs(workspace_id, tenant);
    // Counted first either way: a deletion doesn't know the sizes.
    let drive = purge_trash(&tenant.db, Some(master), &objects.files, options).await?;
    let nobody =
        |_: Vec<ExpiredMessage>| -> weldsuite_ports::BoxFuture<'static, ()> { Box::pin(async {}) };
    let mail =
        weldsuite_mail_domain::purge::purge_mail(&tenant.db, objects, &refs, options, &nobody)
            .await?;
    if let Some(events) = events {
        let options = PurgeOptions {
            mode: PurgeMode::Delete,
            ..options
        };
        purge_trash(&tenant.db, Some(master), &objects.files, options).await?;
        let org = refs.last().map_or(workspace_id, String::as_str);
        weldsuite_mail::cron::purge::purge_workspace(
            &tenant.db,
            workspace_id,
            org,
            objects,
            events,
            options,
        )
        .await?;
    }
    Ok(Line {
        workspace: workspace_id.to_owned(),
        counts: json!({
            "files": drive.files,
            "folders": drive.folders,
            "fileObjects": drive.objects,
            "fileBytes": drive.bytes,
            "messages": mail.messages,
            "messagesInTrashOrSpam": mail.expired,
            "mailObjects": mail.objects,
            "mailBytes": mail.bytes,
        }),
        bytes: drive.bytes + mail.bytes,
    })
}

/// `storage raw-mail` in one workspace.
async fn raw_mail(
    workspace_id: &str,
    tenant: &Tenant,
    objects: &MailObjects,
    mode: PurgeMode,
) -> Result<Line, String> {
    let done = weldsuite_mail_inbound::compact::compact_raw_copies(
        &tenant.db,
        objects.mail.as_ref(),
        &objects.files,
        &refs(workspace_id, tenant),
        mode,
    )
    .await?;
    Ok(Line {
        workspace: workspace_id.to_owned(),
        counts: json!({
            "copies": done.copies,
            "attachmentsInThem": done.attachments,
            "bytesBefore": done.bytes_before,
            "bytesAfter": done.bytes_after,
            "failed": done.failed,
        }),
        bytes: done.bytes_before.saturating_sub(done.bytes_after),
    })
}

/// `storage deleted-workspaces`.
async fn deleted_workspaces(
    master: &PgPool,
    config: &Config,
    delete: bool,
    now: OffsetDateTime,
) -> StaffResult<Vec<Line>> {
    let buckets = crate::cron::purge_buckets(config)
        .await
        .map_err(|error| failed("The buckets", error))?;
    let left = weldsuite_core_onboarding::objects_left_behind(
        master,
        &buckets,
        weldsuite_core_onboarding::TEARDOWN_RETRY_AFTER,
        now,
    )
    .await
    .map_err(|error| failed("Listing the objects", error))?;
    if delete {
        for workspace in &left {
            weldsuite_db::due_index::insert_due(
                master,
                weldsuite_core_onboarding::OBJECT_PURGE_KIND,
                &workspace.workspace_id,
                now,
            )
            .await?;
        }
    }
    Ok(left
        .into_iter()
        .map(|workspace| Line {
            workspace: workspace.workspace_id,
            counts: json!({ "objects": workspace.objects, "bytes": workspace.bytes }),
            bytes: workspace.bytes,
        })
        .collect())
}

async fn audit(
    master: &PgPool,
    actor: &Actor,
    what: What,
    reason: &str,
    line: &Line,
) -> StaffResult<()> {
    record_success(
        &orm(master),
        &AuditEntry {
            workspace_id: Some(&line.workspace),
            target_type: "workspace",
            target_id: &line.workspace,
            action: what.audit_action(),
            actor_email: &actor.email,
            reason: Some(reason),
            details: Some(line.counts.clone()),
        },
    )
    .await?;
    Ok(())
}

fn report(
    what: What,
    lines: &[Line],
    failures: &[(String, String)],
    deleted: bool,
    json: bool,
) -> String {
    let total: u64 = lines.iter().map(|line| line.bytes).sum();
    if json {
        return crate::admin::pretty(&json!({
            "deleted": deleted,
            "bytes": total,
            "workspaces": lines
                .iter()
                .map(|line| json!({ "id": line.workspace, "bytes": line.bytes, "counts": line.counts }))
                .collect::<Vec<_>>(),
            "failed": failures
                .iter()
                .map(|(id, error)| json!({ "id": id, "error": error }))
                .collect::<Vec<_>>(),
        }));
    }
    let mut out = String::new();
    for line in lines.iter().filter(|line| line.bytes > 0) {
        let counts = line
            .counts
            .as_object()
            .into_iter()
            .flatten()
            .map(|(name, count)| format!("{name} {count}"))
            .collect::<Vec<_>>()
            .join(", ");
        let _ = writeln!(out, "{}: {} ({counts})", line.workspace, size(line.bytes));
    }
    for (id, error) in failures {
        let _ = writeln!(out, "{id}: failed: {error}");
    }
    let done = match (deleted, what) {
        (false, _) => "would be freed; nothing was deleted (--delete --reason <text> does it)",
        (true, What::DeletedWorkspaces) => {
            "will be freed: the next runs of the workspace-teardown cron delete it"
        }
        (true, _) => "freed",
    };
    let _ = writeln!(
        out,
        "{} {done}, in {} of {} workspaces.",
        size(total),
        lines.iter().filter(|line| line.bytes > 0).count(),
        lines.len() + failures.len(),
    );
    out
}

/// Runs `command`. Without `--delete`, or with `--dry-run`, it only counts.
pub(crate) async fn execute(
    master: &PgPool,
    command: &StorageCommand,
    actor: Option<&str>,
    reason: &str,
    dry_run: bool,
    json: bool,
) -> StaffResult<String> {
    let delete = command.delete && !dry_run;
    let actor = if command.delete {
        let actor = staff::writer(master, actor.unwrap_or_default()).await?;
        if reason.trim().chars().count() < 3 {
            return Err(StaffError::Refused(
                "--reason is required (at least 3 characters).".to_owned(),
            ));
        }
        Some(actor)
    } else {
        None
    };
    let config = configuration()?;
    let now = OffsetDateTime::now_utc();
    if command.what == What::DeletedWorkspaces {
        let lines = deleted_workspaces(master, &config, delete, now).await?;
        if let Some(actor) = actor.as_ref().filter(|_| delete) {
            for line in &lines {
                audit(master, actor, command.what, reason, line).await?;
            }
        }
        return Ok(report(command.what, &lines, &[], delete, json));
    }

    let targets = targets(master, command.workspace.as_deref()).await?;
    let objects = crate::cron::mail_objects(&config)
        .await
        .map_err(|error| failed("The buckets", error))?
        .ok_or_else(|| {
            StaffError::Refused(
                "S3_BUCKET_MAIL is not set here: run this in a consume pod.".to_owned(),
            )
        })?;
    if objects.files.is_empty() {
        return Err(StaffError::Refused(
            "No file storage is configured (S3_ENDPOINT).".to_owned(),
        ));
    }
    let tracker = weldsuite_events::TaskTracker::new();
    // Only a deletion publishes.
    let events = if delete && command.what == What::Trash {
        let infra = crate::infra::connect(&config.infra, master, &config.keyring, tracker.clone())
            .await
            .map_err(|error| failed("Connecting", error))?;
        Some(infra.events)
    } else {
        None
    };
    let tenants = Workspaces::new(
        master.clone(),
        config.keyring.clone(),
        config.workspaces.clone(),
    );
    let mode = if delete {
        PurgeMode::Delete
    } else {
        PurgeMode::Count
    };
    let mut lines = Vec::new();
    let mut failures = Vec::new();
    for id in targets {
        let done = match tenants.tenant(&id).await {
            Ok(tenant) if command.what == What::Trash => {
                trash(master, &id, &tenant, &objects, events.as_ref(), now).await
            }
            Ok(tenant) => raw_mail(&id, &tenant, &objects, mode).await,
            Err(error) => Err(error.to_string()),
        };
        // One database at a time.
        tenants.forget(&[&id]);
        match done {
            Ok(line) => {
                if let Some(actor) = actor.as_ref().filter(|_| delete) {
                    audit(master, actor, command.what, reason, &line).await?;
                }
                lines.push(line);
            }
            Err(error) => {
                if let Some(actor) = actor.as_ref().filter(|_| delete) {
                    let entry = AuditEntry {
                        workspace_id: Some(&id),
                        target_type: "workspace",
                        target_id: &id,
                        action: command.what.audit_action(),
                        actor_email: &actor.email,
                        reason: Some(reason),
                        details: None,
                    };
                    record_failure(master, &entry, &error).await;
                }
                failures.push((id, error));
            }
        }
    }
    tracker.close();
    tracker.wait().await;
    Ok(report(command.what, &lines, &failures, delete, json))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn sizes_read_as_storage_is_billed() {
        assert_eq!(size(0), "0 B");
        assert_eq!(size(999), "999 B");
        assert_eq!(size(1_500), "1.5 kB");
        assert_eq!(size(2_340_000_000), "2.3 GB");
        assert_eq!(size(1_000_000_000_000), "1.0 TB");
    }

    #[test]
    fn a_count_says_nothing_was_deleted() {
        let lines = [
            Line {
                workspace: "ws_1".to_owned(),
                counts: json!({ "objects": 2 }),
                bytes: 3_000_000,
            },
            Line {
                workspace: "ws_2".to_owned(),
                counts: json!({ "objects": 0 }),
                bytes: 0,
            },
        ];
        let failures = [("ws_3".to_owned(), "no database".to_owned())];
        let text = report(What::RawMail, &lines, &failures, false, false);
        assert!(text.contains("ws_1: 3.0 MB (objects 2)"), "{text}");
        assert!(!text.contains("ws_2:"), "{text}");
        assert!(text.contains("ws_3: failed: no database"), "{text}");
        assert!(text.contains("nothing was deleted"), "{text}");
        assert!(text.contains("in 1 of 3 workspaces"), "{text}");
    }
}
