//! `weldsuite admin analytics snapshot`: the starting snapshot of the app
//! analytics history (ADR EVT-023; plan
//! `weldsuite-documentation/plans/app-analytics.md`, "History in the
//! lakehouse"), audited in `admin_audit_events` like the rest of
//! `weldsuite admin` (ADR SEC-014).
//!
//! The `analytics` subscriber of `weldsuite consume` writes every entity event
//! into `analytics.entity_events_v1` from the day it starts. A record made
//! before then and not changed since has no row there, so the history can't
//! say what state it was in. This command writes one row with action
//! `snapshot` per live record of one workspace (`weldsuite_analytics::snapshot`
//! says which table holds each entity type's records, and reads only the
//! fields the history's allow-list keeps), so the history starts from a known
//! state.
//!
//! - **Once per workspace.** Each run records the types it finished in the
//!   audit row's `details.done`; a later run passes those types by (so a run
//!   that failed half way resumes), unless `--again`.
//! - **Throttled.** Pages of `--page-size` records by id (500), a pause of
//!   `--pause-ms` between pages (100), and a commit per 50 000 rows: short
//!   queries on the primary key, never a long transaction.
//! - **Never a timer.** Staff run it by hand for one workspace at a time; no
//!   cron calls it (AGENTS.md, "Never wake tenant databases on a timer").
//!
//! The rows are appended without a stream sequence, so the subscriber's
//! fenced commits go on from the sequence they hold. Every row's `event_id`
//! is `snapshot:<entityType>:<entityId>`, the same on every run: a record a
//! failed run had already written and the next run writes again can be told
//! apart from a change, and either row is a true statement of the record's
//! state at its `occurred_at` (when its page was read).

use std::collections::BTreeMap;
use std::fmt::Write as _;
use std::time::{Duration, Instant};

use sea_orm::{ColumnTrait, ConnectionTrait, EntityTrait, QueryFilter, QueryOrder};
use serde_json::{Value, json};
use sqlx::PgPool;
use time::OffsetDateTime;
use weldsuite_analytics::snapshot::{self, SnapshotTable};
use weldsuite_lakehouse::{AnalyticsTable, Lakehouse};
use weldsuite_schema::master::admin_audit_events;
use weldsuite_staff_domain::access::find_workspace;
use weldsuite_staff_domain::audit::{AuditEntry, record_failure, record_success};
use weldsuite_staff_domain::staff;
use weldsuite_staff_domain::{StaffError, StaffResult};

/// The audit action of a run, which also tells the next run what is done.
pub(crate) const AUDIT_ACTION: &str = "workspace.analytics.snapshot";

/// Rows held before they are committed: one data file per commit.
const COMMIT_ROWS: usize = 50_000;

/// How hard a run reads the tenant database.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) struct Throttle {
    /// Records per page.
    pub(crate) page_size: u64,
    /// The wait after each page.
    pub(crate) pause: Duration,
    /// Rows held before a commit.
    pub(crate) commit_rows: usize,
}

impl Default for Throttle {
    fn default() -> Self {
        Self {
            page_size: snapshot::PAGE_SIZE,
            pause: Duration::from_millis(100),
            commit_rows: COMMIT_ROWS,
        }
    }
}

/// One `analytics` command.
#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) enum AnalyticsCommand {
    Snapshot {
        workspace: String,
        /// The entity types to write; empty is every mapped type.
        types: Vec<String>,
        /// Write types an earlier run finished too.
        again: bool,
        throttle: Throttle,
    },
}

impl AnalyticsCommand {
    /// Whether the command writes, so needs an actor (a dry run too).
    pub(crate) fn writes(&self) -> bool {
        matches!(self, Self::Snapshot { .. })
    }

    /// From `analytics <action> <workspace>` and the flags the parser left.
    pub(crate) fn parse(
        action: Option<&str>,
        workspace: Option<&str>,
        take: &mut dyn FnMut(&str) -> Option<String>,
    ) -> Result<Self, String> {
        match action {
            Some("snapshot") => {
                let workspace = workspace
                    .map(str::to_owned)
                    .ok_or("name the workspace: analytics snapshot <workspace>")?;
                let mut types: Vec<String> = Vec::new();
                for entity_type in take("--types")
                    .as_deref()
                    .unwrap_or_default()
                    .split(',')
                    .map(str::trim)
                    .filter(|t| !t.is_empty())
                {
                    check_type(entity_type)?;
                    if !types.iter().any(|t| t == entity_type) {
                        types.push(entity_type.to_owned());
                    }
                }
                let again = take("--again").is_some();
                let mut throttle = Throttle::default();
                if let Some(raw) = take("--page-size") {
                    throttle.page_size = raw
                        .parse::<u64>()
                        .ok()
                        .filter(|size| (1..=10_000).contains(size))
                        .ok_or("--page-size is a number from 1 to 10000")?;
                }
                if let Some(raw) = take("--pause-ms") {
                    throttle.pause = raw
                        .parse::<u64>()
                        .ok()
                        .filter(|ms| *ms <= 60_000)
                        .map(Duration::from_millis)
                        .ok_or("--pause-ms is a number from 0 to 60000")?;
                }
                Ok(Self::Snapshot {
                    workspace,
                    types,
                    again,
                    throttle,
                })
            }
            Some(other) => Err(format!("unknown analytics action {other}")),
            None => Err("analytics needs an action: snapshot".to_owned()),
        }
    }
}

/// `entity_type` is one the snapshot writes, or why not.
fn check_type(entity_type: &str) -> Result<(), String> {
    if !snapshot::tables_of(entity_type).is_empty() {
        return Ok(());
    }
    Err(match snapshot::skipped(entity_type) {
        Some(skip) => format!("{entity_type} has no snapshot: {}", skip.reason()),
        None => format!("{entity_type} is not an entity type of the catalog"),
    })
}

/// What a run wrote, so far.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub(crate) struct Progress {
    /// Rows committed per entity type.
    pub(crate) rows: BTreeMap<&'static str, u64>,
    /// The types whose every row is committed, in the order they finished.
    pub(crate) done: Vec<&'static str>,
    pub(crate) commits: u32,
}

impl Progress {
    pub(crate) fn total(&self) -> u64 {
        self.rows.values().sum()
    }
}

/// Where the rows go: the history table, or a test's list.
pub(crate) trait HistorySink {
    async fn append(&self, rows: &[Value]) -> Result<(), String>;
}

impl HistorySink for Lakehouse {
    async fn append(&self, rows: &[Value]) -> Result<(), String> {
        // No stream sequence: the subscriber's commits go on from theirs.
        self.append_rows(AnalyticsTable::EntityEvents, rows, None)
            .await
            .map(|_| ())
            .map_err(|error| error.to_string())
    }
}

/// Writes a `snapshot` row per live record of each of `tables` from `db`
/// into `sink`, throttled. A type's tables are next to each other (as in
/// [`snapshot::TABLES`]); it is done once its last one is read and
/// committed. On a failure, what was committed before it.
pub(crate) async fn write_snapshot<C: ConnectionTrait>(
    db: &C,
    sink: &impl HistorySink,
    workspace_id: &str,
    tables: &[&'static SnapshotTable],
    throttle: Throttle,
) -> Result<Progress, (Progress, String)> {
    let mut progress = Progress::default();
    let mut held: Vec<Value> = Vec::new();
    // Rows held per type, and the types read to the end but not committed.
    let mut held_rows: BTreeMap<&'static str, u64> = BTreeMap::new();
    let mut finished: Vec<&'static str> = Vec::new();
    for (i, table) in tables.iter().enumerate() {
        let entity_type = table.entity_type;
        let mut after: Option<String> = None;
        loop {
            let page = table
                .page(db, after.as_deref(), throttle.page_size)
                .await
                .map_err(|error| {
                    (
                        progress.clone(),
                        format!("reading {entity_type} ({}): {error}", table.table_name()),
                    )
                })?;
            let read_at = weldsuite_events::iso_timestamp(OffsetDateTime::now_utc());
            let full = u64::try_from(page.len()).unwrap_or(u64::MAX) >= throttle.page_size;
            for record in &page {
                held.push(snapshot::history_row(
                    workspace_id,
                    entity_type,
                    record,
                    &read_at,
                ));
            }
            *held_rows.entry(entity_type).or_default() +=
                u64::try_from(page.len()).unwrap_or(u64::MAX);
            after = page.last().map(|record| record.id.clone());
            if held.len() >= throttle.commit_rows {
                commit(
                    sink,
                    &mut held,
                    &mut held_rows,
                    &mut finished,
                    &mut progress,
                )
                .await?;
            }
            if !full {
                break;
            }
            if !throttle.pause.is_zero() {
                tokio::time::sleep(throttle.pause).await;
            }
        }
        if tables
            .get(i + 1)
            .is_none_or(|next| next.entity_type != entity_type)
        {
            finished.push(entity_type);
        }
    }
    commit(
        sink,
        &mut held,
        &mut held_rows,
        &mut finished,
        &mut progress,
    )
    .await?;
    Ok(progress)
}

/// Commits the held rows; the types read to the end are then done.
async fn commit(
    sink: &impl HistorySink,
    held: &mut Vec<Value>,
    held_rows: &mut BTreeMap<&'static str, u64>,
    finished: &mut Vec<&'static str>,
    progress: &mut Progress,
) -> Result<(), (Progress, String)> {
    if !held.is_empty() {
        sink.append(held).await.map_err(|error| {
            (
                progress.clone(),
                format!("committing to the history: {error}"),
            )
        })?;
        progress.commits += 1;
        eprintln!(
            "analytics snapshot: committed {} rows ({} so far)",
            held.len(),
            progress.total() + held_rows.values().sum::<u64>()
        );
    }
    for (entity_type, rows) in std::mem::take(held_rows) {
        *progress.rows.entry(entity_type).or_default() += rows;
    }
    progress.done.append(finished);
    held.clear();
    Ok(())
}

/// The types earlier runs finished for the workspace: type → (when, who).
async fn done_before(
    master: &PgPool,
    workspace_id: &str,
) -> StaffResult<BTreeMap<String, (String, String)>> {
    use admin_audit_events::Column;
    let rows = admin_audit_events::Entity::find()
        .filter(Column::WorkspaceId.eq(workspace_id))
        .filter(Column::Action.eq(AUDIT_ACTION))
        .order_by_asc(Column::CreatedAt)
        .all(&weldsuite_db::orm(master))
        .await?;
    let mut done = BTreeMap::new();
    for row in rows {
        let types = row
            .details
            .as_ref()
            .and_then(|details| details.get("done"))
            .and_then(Value::as_array);
        for entity_type in types.into_iter().flatten().filter_map(Value::as_str) {
            done.entry(entity_type.to_owned())
                .or_insert_with(|| (row.created_at.date().to_string(), row.actor_email.clone()));
        }
    }
    Ok(done)
}

fn refused(what: &str, error: impl std::fmt::Display) -> StaffError {
    StaffError::Refused(format!("{what}: {error}"))
}

fn require_reason(reason: &str) -> StaffResult<()> {
    if reason.trim().chars().count() < 3 {
        return Err(StaffError::Refused(
            "--reason is required (at least 3 characters).".to_owned(),
        ));
    }
    Ok(())
}

/// The history's store (`S3_BUCKET_PANEL` and the S3 settings, as the
/// server and `weldsuite consume` have them).
fn history_store() -> StaffResult<crate::panel_store::PanelStoreConfig> {
    let lookup = |name: &str| {
        std::env::var(name)
            .ok()
            .map(|value| value.trim().to_owned())
            .filter(|value| !value.is_empty())
    };
    let mut problems = Vec::new();
    let store = crate::panel_store::PanelStoreConfig::from_lookup(&lookup, &mut problems);
    if !problems.is_empty() {
        return Err(StaffError::Refused(problems.join("; ")));
    }
    store.ok_or_else(|| {
        StaffError::Refused(
            "S3_BUCKET_PANEL is not set: this install keeps no analytics history.".to_owned(),
        )
    })
}

/// Runs `command`; it needs `actor` (an active non-viewer staff row) and
/// `reason`, even as a dry run, which counts the rows it would write.
#[allow(
    clippy::too_many_lines,
    reason = "the checks, the dry run and the run, in order"
)]
pub(crate) async fn execute(
    master: &PgPool,
    command: &AnalyticsCommand,
    actor: Option<&str>,
    reason: &str,
    dry_run: bool,
    json: bool,
) -> StaffResult<String> {
    let AnalyticsCommand::Snapshot {
        workspace,
        types,
        again,
        throttle,
    } = command;
    let actor = staff::writer(master, actor.unwrap_or_default()).await?;
    require_reason(reason)?;
    let found = find_workspace(master, workspace).await?;
    if found.deleted {
        return Err(StaffError::Refused(format!(
            "{} ({}) is deleted.",
            found.name, found.id
        )));
    }
    let asked: Vec<&'static SnapshotTable> = if types.is_empty() {
        snapshot::TABLES.iter().collect()
    } else {
        types
            .iter()
            .flat_map(|entity_type| snapshot::tables_of(entity_type))
            .collect()
    };
    let before = done_before(master, &found.id).await?;
    let (todo, passed): (Vec<_>, Vec<_>) = asked
        .into_iter()
        .partition(|table| *again || !before.contains_key(table.entity_type));
    let passed = types_of(&passed);
    if todo.is_empty() {
        let (when, who) = passed
            .last()
            .and_then(|entity_type| before.get(*entity_type))
            .cloned()
            .unwrap_or_default();
        return Err(StaffError::Refused(format!(
            "{} ({}) has its snapshot already (the last type on {when} by {who}). \
             --again writes it again.",
            found.name, found.id
        )));
    }
    let store = history_store()?;
    let db = weldsuite_db::orm(&crate::admin_outside_eu::tenant_db(master, &found.id).await?);

    if dry_run {
        let mut counts: BTreeMap<&str, i64> = BTreeMap::new();
        for table in &todo {
            let count = table.count(&db).await.map_err(|e| {
                refused(
                    &format!("Counting {} ({})", table.entity_type, table.table_name()),
                    e,
                )
            })?;
            *counts.entry(table.entity_type).or_default() += count;
        }
        let total: i64 = counts.values().sum();
        if json {
            return Ok(crate::admin::pretty(&json!({
                "workspace": found.id,
                "dryRun": true,
                "rows": total,
                "types": counts,
                "passed": passed,
            })));
        }
        let mut out = format!(
            "Would write {total} rows of {} types for {} ({}) into analytics.entity_events_v1.\n",
            counts.len(),
            found.name,
            found.id
        );
        out.push_str(&counts_text(&counts));
        if !passed.is_empty() {
            let _ = writeln!(
                out,
                "{} types are done already and would be passed by (--again writes them).",
                passed.len()
            );
        }
        return Ok(out);
    }

    let lake = store
        .lakehouse(master.clone())
        .map_err(|e| refused("The history's store", e))?;
    lake.ensure_tables()
        .await
        .map_err(|e| refused("The history's table", e))?;
    let started = Instant::now();
    let outcome = write_snapshot(&db, &lake, &found.id, &todo, *throttle).await;
    let (progress, error) = match outcome {
        Ok(progress) => (progress, None),
        Err((progress, error)) => (progress, Some(error)),
    };
    let details = json!({
        "done": progress.done,
        "rows": progress.total(),
        "commits": progress.commits,
        "again": again,
        "pageSize": throttle.page_size,
        "pauseMs": u64::try_from(throttle.pause.as_millis()).unwrap_or(u64::MAX),
    });
    let entry = AuditEntry {
        workspace_id: Some(&found.id),
        target_type: "workspace",
        target_id: &found.id,
        action: AUDIT_ACTION,
        actor_email: &actor.email,
        reason: Some(reason),
        details: Some(details),
    };
    if let Some(error) = error {
        record_failure(master, &entry, &error).await;
        return Err(StaffError::Refused(format!(
            "The snapshot of {} ({}) stopped: {error}. {} rows of {} types were written; \
             running it again goes on with the other types.",
            found.name,
            found.id,
            progress.total(),
            progress.done.len()
        )));
    }
    record_success(&weldsuite_db::orm(master), &entry).await?;
    let seconds = started.elapsed().as_secs();
    if json {
        return Ok(crate::admin::pretty(&json!({
            "workspace": found.id,
            "rows": progress.total(),
            "commits": progress.commits,
            "seconds": seconds,
            "types": progress.rows,
            "passed": passed,
        })));
    }
    let mut out = format!(
        "Wrote {} rows of {} types for {} ({}) in {} commits, {seconds} s.\n",
        progress.total(),
        progress.done.len(),
        found.name,
        found.id,
        progress.commits,
    );
    let counts: BTreeMap<&str, i64> = progress
        .rows
        .iter()
        .map(|(entity_type, rows)| (*entity_type, i64::try_from(*rows).unwrap_or(i64::MAX)))
        .collect();
    out.push_str(&counts_text(&counts));
    if !passed.is_empty() {
        let _ = writeln!(
            out,
            "Passed by {} types done already (--again writes them).",
            passed.len()
        );
    }
    Ok(out)
}

/// The entity types of `tables`, each once, in order.
fn types_of(tables: &[&'static SnapshotTable]) -> Vec<&'static str> {
    let mut types: Vec<&'static str> = Vec::new();
    for table in tables {
        if types.last() != Some(&table.entity_type) {
            types.push(table.entity_type);
        }
    }
    types
}

/// The types with rows, one per line, and how many had none.
fn counts_text(counts: &BTreeMap<&str, i64>) -> String {
    let width = counts.keys().map(|t| t.len()).max().unwrap_or(0);
    let mut out = String::new();
    let mut empty = 0;
    for (entity_type, count) in counts {
        if *count == 0 {
            empty += 1;
        } else {
            let _ = writeln!(out, "  {entity_type:<width$}  {count:>9}");
        }
    }
    if empty > 0 {
        let _ = writeln!(out, "  ({empty} types have no records)");
    }
    out
}

#[cfg(test)]
mod tests;
