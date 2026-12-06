//! `merge.rematch` and `weldsuite cron merge-security-sweep`: the
//! `merge_security` due-index kind opens only the due workspaces (never a
//! tenant fan-out), and per workspace re-matches the stored SBOMs against a
//! newer `merge-vulndb` snapshot, and starts a `rescan` where the scanner
//! image changed.
//!
//! A rematch has no pod: it reads each repository's latest stored SBOM and
//! matches it again. It touches dependency and licence findings only (the
//! code was not looked at again), moves no `last_seen`, and writes a scan
//! row (trigger `rematch`) only when something changed. A rematch that
//! changes nothing publishes nothing.
//!
//! Owner: agent C (merge backend core).

use std::collections::HashMap;
use std::time::Duration;

use sea_orm::sea_query::Expr;
use sea_orm::{
    ActiveValue::Set, ColumnTrait, DbErr, EntityTrait, QueryFilter, QueryOrder, QuerySelect,
};
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use time::OffsetDateTime;
use weldsuite_db::{PgPool, Tenant, due_index, orm};
use weldsuite_kit::generate_id;
use weldsuite_merge_scan::vulndb::MatchResult;
use weldsuite_merge_scan::{CanonicalSbom, Kind};
use weldsuite_ports::{
    BoxFuture, Job, JobContext, JobError, JobRegistry, JobRequest, StepRetry, step,
};
use weldsuite_schema::tenant::{merge_dependencies, merge_repositories, merge_scans};

use super::across::{self, ScanOutcome};
use super::matching;
use super::model::{
    REMATCH_JOB, RematchJobPayload, ScanOrder, ScanTrigger, scan_mode, scan_status,
};
use super::persist::{self, Input, Persisted};
use super::policy::Policy;
use super::sbom_store::{get_sbom, sbom_key};
use super::scans::{self, scan_event};
use super::services::DUE_KIND;
use crate::db::{json_row, now_at, text};
use crate::repositories::find_repository;
use crate::{MergeError, MergeState, publish, system_events};

/// Workspaces one sweep tick looks at.
const SWEEP_LIMIT: i64 = 200;
/// A workspace whose sweep failed is looked at again after this.
const RETRY_AFTER: time::Duration = time::Duration::hours(1);
/// A workspace with scanning is looked at again after this.
const NEXT_SWEEP: time::Duration = time::Duration::hours(24);
/// Repositories whose SBOMs are matched together (and held in memory).
const REMATCH_CHUNK: usize = 20;

// ── The job ─────────────────────────────────────────────────────────────────

struct RematchJob {
    state: MergeState,
}

/// What a rematch did, for the log.
#[derive(Debug, Default, Clone, PartialEq, Eq, Serialize, Deserialize)]
struct Summary {
    repositories: usize,
    changed: usize,
}

impl Job for RematchJob {
    fn name(&self) -> &'static str {
        REMATCH_JOB
    }

    fn run<'a>(
        &'a self,
        ctx: &'a dyn JobContext,
        payload: Value,
    ) -> BoxFuture<'a, Result<(), JobError>> {
        Box::pin(async move {
            let payload: RematchJobPayload = serde_json::from_value(payload)?;
            let (state, payload) = (&self.state, &payload);
            let summary: Summary = step(
                ctx,
                "rematch",
                StepRetry::exponential(3, Duration::from_secs(30)),
                || async move { rematch_workspace(state, payload).await },
            )
            .await?;
            tracing::info!(
                workspace = payload.workspace_id,
                repositories = summary.repositories,
                changed = summary.changed,
                "merge.rematch finished"
            );
            Ok(())
        })
    }
}

/// Registers `merge.rematch`.
pub(crate) fn register(registry: &JobRegistry, state: &MergeState) {
    registry.register(RematchJob {
        state: state.clone(),
    });
}

// ── What is scanned ─────────────────────────────────────────────────────────

/// A repository with scanning on and the scan its stored SBOM is from.
#[derive(Debug, Clone, PartialEq, Eq)]
struct Target {
    repository_id: String,
    scan_id: String,
    /// The `merge-vulndb` snapshot that scan matched against.
    vulndb_version: Option<String>,
    /// The scanner image it ran on.
    image: Option<String>,
}

/// Whether an SBOM matched at `version` is out of date.
fn stale(version: Option<&str>, current: &str) -> bool {
    version != Some(current)
}

/// Whether a scan ran on another scanner image than `current` (one that
/// recorded none is left alone).
fn image_changed(recorded: Option<&str>, current: &str) -> bool {
    recorded.is_some_and(|recorded| recorded != current)
}

/// Whether a rematch changed anything worth a scan row and events.
fn changed(persisted: &Persisted) -> bool {
    persisted.created + persisted.reopened + persisted.fixed_count > 0
        || !persisted.events.is_empty()
}

/// The repositories with scanning on that have a stored SBOM.
async fn targets(db: &PgPool) -> Result<Vec<Target>, DbErr> {
    let conn = orm(db);
    let repositories: Vec<String> = merge_repositories::Entity::find()
        .select_only()
        .column(merge_repositories::Column::Id)
        .filter(merge_repositories::Column::SecurityScan.eq(true))
        .filter(merge_repositories::Column::DeletedAt.is_null())
        .order_by_asc(merge_repositories::Column::Id)
        .into_tuple()
        .all(&conn)
        .await?;
    let mut out = Vec::new();
    for repository_id in repositories {
        use merge_scans::Column;
        let latest: Option<(String, Option<String>, Value)> = merge_scans::Entity::find()
            .select_only()
            .columns([Column::Id, Column::VulndbVersion, Column::Scanners])
            .filter(Column::RepositoryId.eq(repository_id.as_str()))
            .filter(Column::PullRequestId.is_null())
            .filter(Column::SbomFileId.is_not_null())
            .filter(Column::DeletedAt.is_null())
            .order_by_desc(Column::CreatedAt)
            .into_tuple()
            .one(&conn)
            .await?;
        if let Some((scan_id, vulndb_version, scanners)) = latest {
            out.push(Target {
                repository_id,
                scan_id,
                vulndb_version,
                image: scanners
                    .get("image")
                    .and_then(Value::as_str)
                    .map(str::to_owned),
            });
        }
    }
    Ok(out)
}

// ── Rematching a workspace ──────────────────────────────────────────────────

async fn open_tenant(state: &MergeState, workspace: &str) -> Result<Option<Tenant>, String> {
    let resolver = state
        .tenants
        .as_ref()
        .ok_or_else(|| "no workspace resolver".to_owned())?;
    let tenant = resolver(workspace.to_owned()).await?;
    Ok((!tenant.suspended).then_some(tenant))
}

async fn rematch_workspace(
    state: &MergeState,
    payload: &RematchJobPayload,
) -> Result<Summary, JobError> {
    let Some(security) = &state.security else {
        return Ok(Summary::default());
    };
    let (Some(vulndb), Some(files)) = (&security.vulndb, &security.files) else {
        return Ok(Summary::default());
    };
    let Some(tenant) = open_tenant(state, &payload.workspace_id)
        .await
        .map_err(JobError::failed)?
    else {
        return Ok(Summary::default());
    };
    if !security.flag_on(&tenant.workspace_id).await {
        return Ok(Summary::default());
    }
    let db = &tenant.db;
    let policy = Policy::load(db).await.map_err(JobError::failed)?;
    let outdated: Vec<Target> = targets(db)
        .await
        .map_err(JobError::failed)?
        .into_iter()
        .filter(|target| stale(target.vulndb_version.as_deref(), &payload.vulndb_version))
        .collect();
    let mut summary = Summary::default();
    for chunk in outdated.chunks(REMATCH_CHUNK) {
        let mut loaded: Vec<(&Target, CanonicalSbom)> = Vec::new();
        for target in chunk {
            let key = sbom_key(&tenant.workspace_id, &target.repository_id, &target.scan_id);
            match get_sbom(files, &key).await {
                Ok(Some(document)) => {
                    loaded.push((target, CanonicalSbom::from_cyclonedx(&document)));
                }
                // Past the retention: the next full scan stores a new one.
                Ok(None) => {}
                Err(error) => {
                    tracing::warn!(%error, repository = target.repository_id, "merge security: an SBOM could not be read");
                }
            }
        }
        if loaded.is_empty() {
            continue;
        }
        let requests = loaded
            .iter()
            .map(|(target, sbom)| matching::match_sbom(&target.repository_id, sbom))
            .collect();
        let matched = matching::match_sboms(vulndb, requests)
            .await
            .map_err(JobError::failed)?;
        let version = matched
            .vulndb_version
            .clone()
            .unwrap_or_else(|| payload.vulndb_version.clone());
        for (target, sbom) in &loaded {
            let result = matched.results.get(&target.repository_id);
            summary.repositories += 1;
            if rematch_one(state, &tenant, &policy, target, sbom, result, &version).await? {
                summary.changed += 1;
            }
        }
    }
    Ok(summary)
}

/// `dependency_key` to `merge_dependencies.id`, to link the findings.
async fn dependency_ids(
    db: &PgPool,
    repository_id: &str,
) -> Result<HashMap<String, String>, DbErr> {
    let rows: Vec<(String, String)> = merge_dependencies::Entity::find()
        .select_only()
        .columns([
            merge_dependencies::Column::DependencyKey,
            merge_dependencies::Column::Id,
        ])
        .filter(merge_dependencies::Column::RepositoryId.eq(repository_id))
        .filter(merge_dependencies::Column::DeletedAt.is_null())
        .into_tuple()
        .all(&orm(db))
        .await?;
    Ok(rows.into_iter().collect())
}

/// One repository: its dependency and licence findings against the new
/// snapshot. `true` when something changed.
async fn rematch_one(
    state: &MergeState,
    tenant: &Tenant,
    policy: &Policy,
    target: &Target,
    sbom: &CanonicalSbom,
    result: Option<&MatchResult>,
    version: &str,
) -> Result<bool, JobError> {
    let db = &tenant.db;
    let licences = result.map_or(&[][..], |result| result.licences.as_slice());
    let rows = matching::dependency_rows(sbom, licences);
    let mut candidates = Vec::new();
    let mut fix_kinds = Vec::new();
    if policy.wants(Kind::Dependency) {
        candidates.extend(matching::dependency_candidates(sbom, result));
        fix_kinds.push(Kind::Dependency);
    }
    if policy.wants(Kind::Licence) {
        candidates.extend(matching::licence_candidates(&rows, policy));
        fix_kinds.push(Kind::Licence);
    }
    let ids = dependency_ids(db, &target.repository_id)
        .await
        .map_err(JobError::failed)?;
    let scan_id = generate_id("msc");
    let (_, now) = now_at();
    let persisted = persist::persist_findings(
        db,
        &Input {
            repository_id: &target.repository_id,
            scan_id: &scan_id,
            candidates: &candidates,
            dependency_ids: &ids,
            policy,
            mark_fixed: true,
            fix_kinds: &fix_kinds,
            touch: false,
            now,
        },
    )
    .await
    .map_err(JobError::failed)?;
    let did_change = changed(&persisted);
    if did_change {
        publish_rematch(state, tenant, target, &scan_id, version, persisted, now).await?;
    }
    // The SBOM now counts as matched against this snapshot: the sweep leaves
    // the repository alone until the next one.
    merge_scans::Entity::update_many()
        .col_expr(merge_scans::Column::VulndbVersion, Expr::value(version))
        .filter(merge_scans::Column::Id.eq(target.scan_id.as_str()))
        .exec(&orm(db))
        .await
        .map_err(JobError::failed)?;
    Ok(did_change)
}

/// The scan row of a rematch that changed something (finished at once), its
/// events and the automatic issues.
async fn publish_rematch(
    state: &MergeState,
    tenant: &Tenant,
    target: &Target,
    scan_id: &str,
    version: &str,
    persisted: Persisted,
    now: OffsetDateTime,
) -> Result<(), JobError> {
    let db = &tenant.db;
    let row = merge_scans::Entity::insert(merge_scans::ActiveModel {
        id: Set(scan_id.to_owned()),
        repository_id: Set(target.repository_id.clone()),
        trigger: Set(ScanTrigger::Rematch.as_str().to_owned()),
        mode: Set(scan_mode::REMATCH.to_owned()),
        status: Set(scan_status::SUCCEEDED.to_owned()),
        vulndb_version: Set(Some(version.to_owned())),
        scanners: Set(json!({})),
        counts: Set(persisted.counts.clone()),
        notes: Set(json!({ "rematch": true, "of": target.scan_id })),
        queued_at: Set(now),
        started_at: Set(Some(now)),
        finished_at: Set(Some(now)),
        created_at: Set(now),
        updated_at: Set(now),
        ..Default::default()
    })
    .exec_with_returning(&orm(db))
    .await
    .map_err(JobError::failed)?;
    let row = json_row(serde_json::to_value(row)).map_err(JobError::failed)?;
    let events = system_events(tenant);
    let mut pending = persisted.events;
    pending.push(scan_event("completed", &row));
    publish(state, &events, pending);
    if let Some(repository) = find_repository(db, &target.repository_id)
        .await
        .map_err(JobError::failed)?
    {
        across::after_scan(
            state,
            db,
            &events,
            &ScanOutcome {
                workspace_id: tenant.workspace_id.clone(),
                repository,
                scan_id: text(&row, "id").to_owned(),
                trigger: ScanTrigger::Rematch.as_str(),
                opened: persisted.opened,
                fixed: persisted.fixed,
            },
        )
        .await;
    }
    Ok(())
}

// ── The sweep ───────────────────────────────────────────────────────────────

/// What a sweep did.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq)]
pub struct SecuritySweep {
    pub due: usize,
    pub processed: usize,
    pub failed: usize,
}

/// `weldsuite cron merge-security-sweep`: the due workspaces of the
/// `merge_security` kind. Skips the tick when the index can't be read.
pub async fn run_security_sweep(
    state: &MergeState,
    master: &PgPool,
    now: OffsetDateTime,
) -> SecuritySweep {
    if state.security.is_none() {
        return SecuritySweep::default();
    }
    let result = due_index::run_sweep(
        master,
        DUE_KIND,
        now,
        SWEEP_LIMIT,
        Some(RETRY_AFTER),
        |workspace_id, now| sweep_workspace(state, workspace_id, now),
    )
    .await;
    SecuritySweep {
        due: result.due,
        processed: result.processed,
        failed: result.failed,
    }
}

/// One due workspace: a rematch when `merge-vulndb` has a newer snapshot
/// than its SBOMs were matched against, a rescan where the scanner image
/// changed. Answers when it is next due: tomorrow, or never when no
/// repository has scanning on (turning it on marks the workspace due again).
async fn sweep_workspace(
    state: &MergeState,
    workspace: String,
    now: OffsetDateTime,
) -> Result<Option<OffsetDateTime>, String> {
    let Some(security) = &state.security else {
        return Ok(None);
    };
    let Some(tenant) = open_tenant(state, &workspace).await? else {
        return Ok(None);
    };
    // Behind the flag: nothing to do while it is off, and the workspace is
    // looked at again when scanning is next turned on.
    if !security.flag_on(&tenant.workspace_id).await {
        return Ok(None);
    }
    let db = &tenant.db;
    let scanned = targets(db).await.map_err(|error| error.to_string())?;
    if scanned.is_empty() {
        return Ok(None);
    }
    if let Some(vulndb) = &security.vulndb {
        match matching::status(vulndb).await {
            Ok(status) => {
                if let Some(version) = status.version
                    && scanned
                        .iter()
                        .any(|target| stale(target.vulndb_version.as_deref(), &version))
                {
                    let payload = RematchJobPayload {
                        workspace_id: tenant.workspace_id.clone(),
                        vulndb_version: version.clone(),
                    };
                    let key = format!("{REMATCH_JOB}:{}:{version}", tenant.workspace_id);
                    let request = JobRequest::new(REMATCH_JOB, key, &payload)
                        .map_err(|error| error.to_string())?;
                    security
                        .jobs
                        .start_boxed(request)
                        .await
                        .map_err(|error| error.to_string())?;
                }
            }
            Err(error) => {
                tracing::warn!(%error, workspace = tenant.workspace_id, "merge security: merge-vulndb status unavailable");
            }
        }
    }
    if let Some(image) = security
        .scanner
        .as_ref()
        .and_then(|scanner| scanner.image_version())
    {
        let events = system_events(&tenant);
        for target in scanned
            .iter()
            .filter(|target| image_changed(target.image.as_deref(), &image))
        {
            if let Err(error) = rescan(state, &tenant, &events, &target.repository_id).await {
                tracing::warn!(
                    ?error,
                    repository = target.repository_id,
                    "merge security: a rescan was not started"
                );
            }
        }
    }
    Ok(Some(now + NEXT_SWEEP))
}

async fn rescan(
    state: &MergeState,
    tenant: &Tenant,
    events: &weldsuite_events::EventContext,
    repository_id: &str,
) -> Result<(), MergeError> {
    let default_branch = find_repository(&tenant.db, repository_id)
        .await?
        .and_then(|repository| crate::db::opt_text(&repository, "defaultBranch"));
    scans::enqueue(
        state,
        &tenant.db,
        &tenant.workspace_id,
        events,
        ScanOrder {
            repository_id: repository_id.to_owned(),
            trigger: ScanTrigger::Rescan,
            pull_request_id: None,
            git_ref: default_branch,
            commit_sha: None,
            base_sha: None,
            requested_by_user_id: None,
        },
    )
    .await?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn an_sbom_is_stale_until_matched_against_the_current_snapshot() {
        assert!(stale(None, "v2"));
        assert!(stale(Some("v1"), "v2"));
        assert!(!stale(Some("v2"), "v2"));
    }

    #[test]
    fn only_a_recorded_other_image_is_rescanned() {
        assert!(image_changed(Some("sha256:old"), "sha256:new"));
        assert!(!image_changed(Some("sha256:new"), "sha256:new"));
        assert!(!image_changed(None, "sha256:new"));
    }

    #[test]
    fn a_rematch_that_changes_nothing_is_silent() {
        let quiet = Persisted::default();
        assert!(!changed(&quiet));
        let fixed = Persisted {
            fixed_count: 1,
            ..Persisted::default()
        };
        assert!(changed(&fixed));
        let created = Persisted {
            created: 2,
            ..Persisted::default()
        };
        assert!(changed(&created));
    }

    #[test]
    fn the_sweep_summary_starts_empty() {
        assert_eq!(SecuritySweep::default().due, 0);
        assert_eq!(
            Summary::default(),
            Summary {
                repositories: 0,
                changed: 0
            }
        );
    }
}
