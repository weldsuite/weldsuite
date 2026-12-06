//! `merge.scan`: one security scan, from the queued row to its report.
//!
//! The steps (each a journaled `step()`; the code between them has no side
//! effects, because Restate replays it):
//!
//! 1. `load`: the scan row, marked running; a scan whose repository is gone
//!    or has scanning off ends `skipped`.
//! 2. `resolve`: the commit to scan (the branch head when the trigger did
//!    not name one) and a pull request's base.
//! 3. `check-start` (pull requests): the check goes *in progress*.
//! 4. `scan-N`: the pod ([`super::pod`]); a full pool is a `ctx.sleep` and
//!    another try. The raw results wait in the private store: the journal
//!    keeps small values only.
//! 5. `analyse`: the results validated, turned into candidates.
//! 6. `match`: the inventory against `merge-vulndb`.
//! 7. `persist` (full scans: inventory, findings, SBOM, the scan row, the
//!    automatic issues) or `report` (pull requests: what the PR introduces,
//!    the check, the comment).
//!
//! A scan that cannot finish ends in an `end` step: the pod released, the
//! temporary results deleted, the row `failed` (or `skipped`), a pull
//! request's check errored, `merge_scan.failed` published. The job then
//! returns `Ok`: the failure is the scan's, not the job's.
//!
//! Owner: agent C (merge backend core).

use std::collections::{HashMap, HashSet};
use std::sync::Arc;
use std::time::Duration;

use sea_orm::sea_query::Expr;
use sea_orm::{ColumnTrait, EntityTrait, QueryFilter};
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use time::OffsetDateTime;
use time::format_description::well_known::Rfc3339;
use weldsuite_db::{PgPool, Tenant, orm};
use weldsuite_events::EventContext;
use weldsuite_merge_scan::fingerprint::workspace_secret_key;
use weldsuite_merge_scan::vulndb::LicenceMatch;
use weldsuite_merge_scan::{Kind, ScanRequest, results};
use weldsuite_ports::{
    BoxFuture, DynFileStore, Job, JobContext, JobError, JobRegistry, StepRetry, step,
};
use weldsuite_schema::tenant::{merge_pull_requests, merge_scans};

use super::across::{self, ScanOutcome};
use super::analysis::{
    Analysis, TEMP_ANALYSIS, TEMP_CHANGED, TEMP_POD, TEMP_REQUEST, TEMPS, VulndbState,
};
use super::candidate::{Candidate, counts_json};
use super::dependencies::subject_of;
use super::matching;
use super::model::{IntroducedFinding, SCAN_JOB, ScanJobPayload, ScanTrigger, scan_status};
use super::persist::{self, Finish, Input};
use super::pod::{self, PodJob, PodOutcome};
use super::policy::Policy;
use super::pull_request::{
    MAX_TARGETS, baseline, completed_check, conclude, details_url, error_conclusion, errored_check,
    introduced,
};
use super::report::{CheckState, PullRequestTarget, render_comment, report_check, upsert_comment};
use super::sbom_store::{
    delete_temp, get_temp, get_temp_bytes, put_sbom, put_temp, retain, sbom_key, serial_of,
};
use super::scans::{self, find_scan, scan_event};
use super::source;
use crate::connections::find_connection;
use crate::credentials::adapter_context;
use crate::db::{now_at, text};
use crate::providers::{AdapterContext, RepositoryRef};
use crate::repositories::find_repository;
use crate::{MergeError, MergeState, Overrides, PendingEvent, publish, system_events};

/// Where a check's details link points when the install sets no `APP_URL`.
const DEFAULT_APP_URL: &str = "https://app.weldsuite.org";

/// How long a scan waits for a free pod between tries, and how many tries:
/// ten minutes for a pull request (a person is waiting), an hour otherwise.
const PULL_REQUEST_WAIT: Duration = Duration::from_secs(15);
const PULL_REQUEST_WAITS: u32 = 40;
const SCAN_WAIT: Duration = Duration::from_secs(60);
const SCAN_WAITS: u32 = 60;

fn database_retry() -> StepRetry {
    StepRetry::exponential(2, Duration::from_secs(2))
}

fn provider_retry() -> StepRetry {
    StepRetry::exponential(3, Duration::from_secs(5))
}

/// A pod that failed is tried again on a fresh one.
fn pod_retry() -> StepRetry {
    StepRetry::exponential(2, Duration::from_secs(30))
}

// ── Journal values ──────────────────────────────────────────────────────────

/// What a step answers: carry on, end the scan `failed` with a reason that
/// trying again won't change, or end it `skipped`.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(tag = "flow", content = "value", rename_all = "snake_case")]
enum Flow<T> {
    Go(T),
    Stop { code: String, message: String },
    Skip { code: String },
}

impl<T> Flow<T> {
    fn stop(code: &str, message: &str) -> Self {
        Self::Stop {
            code: code.to_owned(),
            message: message.to_owned(),
        }
    }

    fn skip(code: &str) -> Self {
        Self::Skip {
            code: code.to_owned(),
        }
    }

    fn proceed(self) -> Result<T, Ending> {
        match self {
            Self::Go(value) => Ok(value),
            Self::Stop { code, message } => Err(Ending::Stop { code, message }),
            Self::Skip { code } => Err(Ending::Skip { code }),
        }
    }
}

/// Why the pipeline did not run to the end.
#[derive(Debug)]
enum Ending {
    Stop { code: String, message: String },
    Skip { code: String },
    Failed(JobError),
}

impl From<JobError> for Ending {
    fn from(error: JobError) -> Self {
        Self::Failed(error)
    }
}

/// What the end step writes.
#[derive(Debug, Clone, PartialEq, Eq)]
struct End {
    skipped: bool,
    code: String,
    message: String,
}

/// A step name without the attempt it ran in (`scan-1` is `scan`).
fn base_step(step: &str) -> &str {
    match step.rsplit_once('-') {
        Some((head, tail)) if !tail.is_empty() && tail.chars().all(|c| c.is_ascii_digit()) => head,
        _ => step,
    }
}

/// `merge_scans.error_code` of a scan whose step gave up: the step's name.
/// The reason itself stays in the logs: it may carry a provider's text.
fn failure_code(error: &JobError) -> String {
    match error {
        JobError::StepFailed { step, .. } => format!("{}_failed", base_step(step)),
        _ => "job_failed".to_owned(),
    }
}

fn end_of(ending: Ending) -> End {
    match ending {
        Ending::Stop { code, message } => End {
            skipped: false,
            code,
            message,
        },
        Ending::Skip { code } => End {
            skipped: true,
            code,
            message: String::new(),
        },
        Ending::Failed(error) => {
            tracing::error!(%error, "merge.scan: a step gave up");
            let code = failure_code(&error);
            End {
                skipped: false,
                message: format!("The scan could not be completed ({code})"),
                code,
            }
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct Loaded {
    trigger: String,
    repository_id: String,
    pull_request_id: Option<String>,
    git_ref: Option<String>,
    commit_sha: Option<String>,
    base_sha: Option<String>,
}

impl Loaded {
    fn trigger(&self) -> ScanTrigger {
        ScanTrigger::parse(&self.trigger).unwrap_or(ScanTrigger::Manual)
    }

    fn pull_request(&self) -> bool {
        self.pull_request_id.is_some()
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct Resolved {
    sha: String,
    /// A pull request's base commit (what the diff is taken from).
    base: Option<String>,
    branch: Option<String>,
}

// ── The workspace the scan runs in ──────────────────────────────────────────

struct Env {
    state: MergeState,
    tenant: Tenant,
    scan_id: String,
    overrides: Overrides,
}

impl Env {
    /// `None` for a suspended workspace: its scans wait.
    async fn open(state: &MergeState, payload: &ScanJobPayload) -> Result<Option<Self>, JobError> {
        if state.security.is_none() {
            return Err(JobError::failed("security scanning is not available"));
        }
        let resolver = state
            .tenants
            .as_ref()
            .ok_or_else(|| JobError::failed("no workspace resolver"))?;
        let tenant = resolver(payload.workspace_id.clone())
            .await
            .map_err(JobError::failed)?;
        if tenant.suspended {
            return Ok(None);
        }
        Ok(Some(Self {
            state: state.clone(),
            tenant,
            scan_id: payload.scan_id.clone(),
            overrides: Overrides::default(),
        }))
    }

    fn db(&self) -> &PgPool {
        &self.tenant.db
    }

    fn workspace(&self) -> &str {
        &self.tenant.workspace_id
    }

    fn security(&self) -> Result<&super::services::SecurityServices, JobError> {
        self.state
            .security
            .as_ref()
            .ok_or_else(|| JobError::failed("security scanning is not available"))
    }

    fn files(&self) -> Result<&Arc<dyn DynFileStore>, JobError> {
        self.security()?
            .files
            .as_ref()
            .ok_or_else(|| JobError::failed("the private store is not available"))
    }

    fn events(&self) -> EventContext {
        system_events(&self.tenant)
    }
}

/// The provider call context of a repository's connection.
enum Provider {
    Ready(Box<AdapterContext>),
    Stop { code: String, message: String },
}

async fn provider_context(env: &Env, repository: &crate::db::Row) -> Result<Provider, JobError> {
    let connection = find_connection(env.db(), text(repository, "connectionId"))
        .await
        .map_err(JobError::failed)?;
    let Some(connection) = connection else {
        return Ok(Provider::Stop {
            code: "connection_missing".to_owned(),
            message: "The repository's connection was removed".to_owned(),
        });
    };
    match adapter_context(env.db(), &env.state, &env.overrides, &connection, None).await {
        Ok(ctx) => Ok(Provider::Ready(Box::new(ctx))),
        Err(error) => match pod::permanent(&error) {
            Some((code, message)) => Ok(Provider::Stop {
                code: code.to_owned(),
                message,
            }),
            None => Err(JobError::failed(format!("{error:?}"))),
        },
    }
}

/// A provider failure as a stop (nothing to retry) or a retry.
fn provider_flow<T>(error: &MergeError) -> Result<Flow<T>, JobError> {
    match pod::permanent(error) {
        Some((code, message)) => Ok(Flow::Stop {
            code: code.to_owned(),
            message,
        }),
        None => Err(JobError::failed(format!("{error:?}"))),
    }
}

async fn scan_model(db: &PgPool, scan_id: &str) -> Result<Option<merge_scans::Model>, JobError> {
    merge_scans::Entity::find_by_id(scan_id.to_owned())
        .one(&orm(db))
        .await
        .map_err(JobError::failed)
}

async fn pull_request_model(
    db: &PgPool,
    id: &str,
) -> Result<Option<merge_pull_requests::Model>, JobError> {
    merge_pull_requests::Entity::find_by_id(id.to_owned())
        .one(&orm(db))
        .await
        .map_err(JobError::failed)
}

async fn load_analysis(env: &Env) -> Result<Analysis, JobError> {
    get_temp::<Analysis>(env.files()?, env.workspace(), &env.scan_id, TEMP_ANALYSIS)
        .await
        .map_err(JobError::failed)?
        .ok_or_else(|| JobError::failed("the scan's analysis is gone"))
}

async fn park_analysis(env: &Env, analysis: &Analysis) -> Result<(), JobError> {
    put_temp(
        env.files()?,
        env.workspace(),
        &env.scan_id,
        TEMP_ANALYSIS,
        analysis,
    )
    .await
    .map_err(JobError::failed)
}

/// The report's target: the pull request at the commit that was scanned.
fn pull_request_target(
    env: &Env,
    ctx: &AdapterContext,
    pull: &merge_pull_requests::Model,
    sha: &str,
) -> PullRequestTarget {
    let app = ctx
        .env("APP_URL")
        .unwrap_or_else(|| DEFAULT_APP_URL.to_owned());
    PullRequestTarget {
        number: i64::from(pull.number),
        head_sha: sha.to_owned(),
        details_url: details_url(&app, env.tenant.clerk_org_id.as_deref(), &pull.id),
    }
}

// ── The job ─────────────────────────────────────────────────────────────────

pub(crate) struct ScanJob {
    state: MergeState,
}

impl Job for ScanJob {
    fn name(&self) -> &'static str {
        SCAN_JOB
    }

    fn run<'a>(
        &'a self,
        ctx: &'a dyn JobContext,
        payload: Value,
    ) -> BoxFuture<'a, Result<(), JobError>> {
        Box::pin(async move {
            let payload: ScanJobPayload = serde_json::from_value(payload)?;
            run(&self.state, ctx, &payload).await
        })
    }
}

/// Registers `merge.scan`.
pub(crate) fn register(registry: &JobRegistry, state: &MergeState) {
    registry.register(ScanJob {
        state: state.clone(),
    });
}

async fn run(
    state: &MergeState,
    ctx: &dyn JobContext,
    payload: &ScanJobPayload,
) -> Result<(), JobError> {
    let Some(env) = Env::open(state, payload).await? else {
        return Ok(());
    };
    let Err(ending) = pipeline(&env, ctx).await else {
        return Ok(());
    };
    let end = end_of(ending);
    let (env, end) = (&env, &end);
    step(ctx, "end", database_retry(), || async move {
        record_end(env, end).await
    })
    .await
}

async fn pipeline(env: &Env, ctx: &dyn JobContext) -> Result<(), Ending> {
    let loaded: Loaded = step(
        ctx,
        "load",
        database_retry(),
        || async move { load(env).await },
    )
    .await?
    .proceed()?;
    let loaded = &loaded;
    let resolved: Resolved = step(ctx, "resolve", provider_retry(), || async move {
        resolve(env, loaded).await
    })
    .await?
    .proceed()?;
    let resolved = &resolved;
    if loaded.pull_request() {
        step(ctx, "check-start", StepRetry::ONCE, || async move {
            check_start(env, loaded, resolved).await
        })
        .await?;
    }

    let (wait, waits) = if loaded.pull_request() {
        (PULL_REQUEST_WAIT, PULL_REQUEST_WAITS)
    } else {
        (SCAN_WAIT, SCAN_WAITS)
    };
    let mut tries = 0u32;
    let (diff_missing, trimmed) = loop {
        let name = format!("scan-{tries}");
        let outcome: PodOutcome = step(ctx, &name, pod_retry(), || async move {
            scan(env, loaded, resolved).await
        })
        .await?;
        match outcome {
            PodOutcome::Done {
                diff_missing,
                trimmed,
            } => break (diff_missing, trimmed),
            PodOutcome::Stop { code, message } => return Err(Ending::Stop { code, message }),
            PodOutcome::Busy => {
                tries += 1;
                if tries >= waits {
                    return Err(Ending::Stop {
                        code: "scanner_busy".to_owned(),
                        message: "No scanner became free in time".to_owned(),
                    });
                }
                ctx.sleep(&format!("wait-{tries}"), wait).await?;
            }
        }
    };

    step(ctx, "analyse", database_retry(), || async move {
        analyse(env, trimmed).await
    })
    .await?
    .proceed()?;
    step(ctx, "match", provider_retry(), || async move {
        match_step(env).await
    })
    .await?;
    if loaded.pull_request() {
        step(ctx, "report", provider_retry(), || async move {
            report(env, loaded, resolved, diff_missing).await
        })
        .await?
        .proceed()?;
    } else {
        step(ctx, "persist", database_retry(), || async move {
            persist_step(env, loaded, resolved).await
        })
        .await?
        .proceed()?;
    }
    Ok(())
}

// ── Steps ───────────────────────────────────────────────────────────────────

async fn load(env: &Env) -> Result<Flow<Loaded>, JobError> {
    let db = env.db();
    let Some(scan) = scan_model(db, &env.scan_id).await? else {
        return Ok(Flow::skip("scan_missing"));
    };
    if persist::finished(&scan.status) {
        return Ok(Flow::skip("already_finished"));
    }
    let trigger = ScanTrigger::parse(&scan.trigger).unwrap_or(ScanTrigger::Manual);
    if trigger == ScanTrigger::Rematch {
        // Rematches have no pod: `merge.rematch` writes them finished.
        return Ok(Flow::skip("rematch"));
    }
    let Some(repository) = find_repository(db, &scan.repository_id)
        .await
        .map_err(JobError::failed)?
    else {
        return Ok(Flow::skip("repository_missing"));
    };
    if !crate::db::flag(&repository, "securityScan") {
        return Ok(Flow::skip("scanning_off"));
    }
    if !env.security()?.flag_on(env.workspace()).await {
        return Ok(Flow::skip("flag_off"));
    }
    let (_, now) = now_at();
    merge_scans::Entity::update_many()
        .col_expr(
            merge_scans::Column::Status,
            Expr::value(scan_status::RUNNING),
        )
        .col_expr(merge_scans::Column::StartedAt, Expr::value(now))
        .col_expr(merge_scans::Column::UpdatedAt, Expr::value(now))
        .filter(merge_scans::Column::Id.eq(scan.id.as_str()))
        .filter(merge_scans::Column::Status.is_in([scan_status::QUEUED, scan_status::RUNNING]))
        .exec(&orm(db))
        .await
        .map_err(JobError::failed)?;
    Ok(Flow::Go(Loaded {
        trigger: scan.trigger,
        repository_id: scan.repository_id,
        pull_request_id: scan.pull_request_id,
        git_ref: scan.ref_,
        commit_sha: scan.commit_sha,
        base_sha: scan.base_sha,
    }))
}

async fn resolve(env: &Env, loaded: &Loaded) -> Result<Flow<Resolved>, JobError> {
    let db = env.db();
    let Some(repository) = find_repository(db, &loaded.repository_id)
        .await
        .map_err(JobError::failed)?
    else {
        return Ok(Flow::skip("repository_missing"));
    };
    let reference = RepositoryRef::of(&repository);
    let mut sha = loaded.commit_sha.clone();
    let mut base = loaded.base_sha.clone();
    let (branch, base_ref) = match &loaded.pull_request_id {
        Some(id) => {
            let Some(pull) = pull_request_model(db, id).await? else {
                return Ok(Flow::skip("pull_request_missing"));
            };
            if sha.is_none() {
                sha.clone_from(&pull.head_sha);
            }
            (
                loaded.git_ref.clone().or(pull.head_ref.clone()),
                pull.base_ref.clone(),
            )
        }
        None => (reference.default_branch.clone(), None),
    };
    let needs_base = loaded.pull_request() && base.is_none() && base_ref.is_some();
    if sha.is_none() || needs_base {
        let ctx = match provider_context(env, &repository).await? {
            Provider::Ready(ctx) => ctx,
            Provider::Stop { code, message } => return Ok(Flow::Stop { code, message }),
        };
        if sha.is_none() {
            let Some(branch) = &branch else {
                return Ok(Flow::stop(
                    "branch_missing",
                    "The repository has no default branch",
                ));
            };
            match source::branch_head(&ctx, &reference, branch).await {
                Ok(Some(head)) => sha = Some(head),
                Ok(None) => {
                    return Ok(Flow::stop("branch_missing", "The branch no longer exists"));
                }
                Err(error) => return provider_flow(&error),
            }
        }
        if needs_base
            && let Some(base_ref) = &base_ref
            && let Ok(Some(head)) = source::branch_head(&ctx, &reference, base_ref).await
        {
            base = Some(head);
        }
    }
    let Some(sha) = sha else {
        return Ok(Flow::stop(
            "commit_missing",
            "The commit to scan is not known",
        ));
    };
    if loaded.commit_sha.as_deref() != Some(sha.as_str()) {
        let (_, now) = now_at();
        merge_scans::Entity::update_many()
            .col_expr(merge_scans::Column::CommitSha, Expr::value(sha.as_str()))
            .col_expr(merge_scans::Column::UpdatedAt, Expr::value(now))
            .filter(merge_scans::Column::Id.eq(env.scan_id.as_str()))
            .exec(&orm(db))
            .await
            .map_err(JobError::failed)?;
    }
    Ok(Flow::Go(Resolved { sha, base, branch }))
}

/// The pull request's check goes *in progress*. Best effort: the report at
/// the end still tells.
async fn check_start(env: &Env, loaded: &Loaded, resolved: &Resolved) -> Result<(), JobError> {
    if let Err(error) = try_check_start(env, loaded, resolved).await {
        tracing::warn!(%error, scan = env.scan_id, "merge security: the check could not be started");
    }
    Ok(())
}

async fn try_check_start(env: &Env, loaded: &Loaded, resolved: &Resolved) -> Result<(), JobError> {
    let (db, Some(pull_id)) = (env.db(), &loaded.pull_request_id) else {
        return Ok(());
    };
    let Some(repository) = find_repository(db, &loaded.repository_id)
        .await
        .map_err(JobError::failed)?
    else {
        return Ok(());
    };
    let Provider::Ready(ctx) = provider_context(env, &repository).await? else {
        return Ok(());
    };
    let Some(pull) = pull_request_model(db, pull_id).await? else {
        return Ok(());
    };
    let existing = scan_model(db, &env.scan_id)
        .await?
        .and_then(|scan| scan.check_external_id);
    let target = pull_request_target(env, &ctx, &pull, &resolved.sha);
    let id = report_check(
        &ctx,
        &RepositoryRef::of(&repository),
        &target,
        existing.as_deref(),
        &CheckState::InProgress,
    )
    .await
    .map_err(|error| JobError::failed(format!("{error:?}")))?;
    if let Some(id) = id {
        set_check_id(db, &env.scan_id, &id).await?;
    }
    Ok(())
}

async fn set_check_id(db: &PgPool, scan_id: &str, id: &str) -> Result<(), JobError> {
    merge_scans::Entity::update_many()
        .col_expr(merge_scans::Column::CheckExternalId, Expr::value(id))
        .filter(merge_scans::Column::Id.eq(scan_id))
        .exec(&orm(db))
        .await
        .map_err(JobError::failed)?;
    Ok(())
}

async fn set_comment_id(db: &PgPool, scan_id: &str, id: &str) -> Result<(), JobError> {
    merge_scans::Entity::update_many()
        .col_expr(merge_scans::Column::CommentExternalId, Expr::value(id))
        .filter(merge_scans::Column::Id.eq(scan_id))
        .exec(&orm(db))
        .await
        .map_err(JobError::failed)?;
    Ok(())
}

/// The pod: snapshot and diff in, results to the private store.
async fn scan(env: &Env, loaded: &Loaded, resolved: &Resolved) -> Result<PodOutcome, JobError> {
    let security = env.security()?;
    let (Some(scanner), Some(files)) = (&security.scanner, &security.files) else {
        return Ok(PodOutcome::Stop {
            code: "scanner_unavailable".to_owned(),
            message: "Security scanning is not available on this install".to_owned(),
        });
    };
    let db = env.db();
    let Some(repository) = find_repository(db, &loaded.repository_id)
        .await
        .map_err(JobError::failed)?
    else {
        return Ok(PodOutcome::Stop {
            code: "repository_missing".to_owned(),
            message: "The repository was removed".to_owned(),
        });
    };
    let ctx = match provider_context(env, &repository).await? {
        Provider::Ready(ctx) => ctx,
        Provider::Stop { code, message } => return Ok(PodOutcome::Stop { code, message }),
    };
    let policy = Policy::load(db).await.map_err(JobError::failed)?;
    let reference = RepositoryRef::of(&repository);
    let secret_key = security
        .secret_key
        .as_deref()
        .map(|key| workspace_secret_key(key, env.workspace()));
    let trigger = loaded.trigger();
    let job = PodJob {
        security,
        scanner: scanner.as_ref(),
        files,
        ctx: &ctx,
        repository: &reference,
        workspace_id: env.workspace(),
        scan_id: &env.scan_id,
        policy: &policy,
        secret_key: secret_key.as_deref(),
        sha: &resolved.sha,
        branch: resolved.branch.as_deref(),
        base: resolved.base.as_deref(),
        diff: matches!(trigger, ScanTrigger::Push | ScanTrigger::PullRequest),
        pull_request: loaded.pull_request(),
    };
    pod::run(&job).await
}

/// The pod's results validated and turned into candidates.
///
/// `trimmed`: the manifests-only snapshot left files out, so the results are
/// marked truncated and nothing is marked fixed on their account.
async fn analyse(env: &Env, trimmed: bool) -> Result<Flow<()>, JobError> {
    let files = env.files()?;
    let (workspace, scan_id) = (env.workspace(), env.scan_id.as_str());
    let request = get_temp::<ScanRequest>(files, workspace, scan_id, TEMP_REQUEST)
        .await
        .map_err(JobError::failed)?
        .ok_or_else(|| JobError::failed("the scan request is gone"))?;
    let raw = get_temp_bytes(files, workspace, scan_id, TEMP_POD)
        .await
        .map_err(JobError::failed)?
        .ok_or_else(|| JobError::failed("the scanner's results are gone"))?;
    let validated = match results::validate(&raw, &request) {
        Ok(validated) => validated,
        Err(error) => {
            tracing::warn!(%error, scan = scan_id, "merge security: the scanner's results were refused");
            return Ok(Flow::stop(
                "results_invalid",
                "The scanner's results could not be read",
            ));
        }
    };
    let mut analysis = Analysis::from_results(&validated, &request);
    analysis.truncated |= trimmed;
    park_analysis(env, &analysis).await?;
    Ok(Flow::Go(()))
}

/// Matches the inventory against `merge-vulndb` (three tries; then the scan
/// ends `partial` and the next rematch catches up).
async fn match_inventory(
    vulndb: &super::services::Vulndb,
    sbom: &weldsuite_merge_scan::CanonicalSbom,
) -> Option<matching::Matched> {
    for attempt in 1..=3u64 {
        let request = matching::match_sbom("scan", sbom);
        match matching::match_sboms(vulndb, vec![request]).await {
            Ok(matched) => return Some(matched),
            Err(error) => {
                tracing::warn!(%error, attempt, "merge security: merge-vulndb did not match");
                if attempt < 3 {
                    tokio::time::sleep(Duration::from_secs(attempt * 2)).await;
                }
            }
        }
    }
    None
}

async fn match_step(env: &Env) -> Result<(), JobError> {
    let security = env.security()?;
    let mut analysis = load_analysis(env).await?;
    let Some(sbom) = analysis.sbom.clone() else {
        return Ok(());
    };
    let policy = Policy::load(env.db()).await.map_err(JobError::failed)?;
    let matched = match &security.vulndb {
        None => {
            analysis.vulndb = VulndbState::Off;
            None
        }
        Some(vulndb) => {
            let matched = match_inventory(vulndb, &sbom).await;
            analysis.vulndb = if matched.is_some() {
                VulndbState::Ok
            } else {
                VulndbState::Unavailable
            };
            matched
        }
    };
    let result = matched.as_ref().and_then(|m| m.results.get("scan"));
    let licences: &[LicenceMatch] = result.map_or(&[], |result| result.licences.as_slice());
    analysis.rows = matching::dependency_rows(&sbom, licences);
    analysis.derived = Vec::new();
    if policy.wants(Kind::Dependency) {
        analysis
            .derived
            .extend(matching::dependency_candidates(&sbom, result));
    }
    if policy.wants(Kind::Licence) {
        analysis
            .derived
            .extend(matching::licence_candidates(&analysis.rows, &policy));
    }
    analysis.vulndb_version = matched.and_then(|matched| matched.vulndb_version);
    if analysis.vulndb != VulndbState::Ok {
        analysis.without_vulndb();
    }
    park_analysis(env, &analysis).await
}

/// `merge_scans.scanners`: the tools' versions and the scanner image's.
fn scanners_of(analysis: &Analysis, image: Option<String>) -> Value {
    let mut scanners = analysis.scanners_json();
    if let (Some(fields), Some(image)) = (scanners.as_object_mut(), image) {
        fields.insert("image".to_owned(), json!(image));
    }
    scanners
}

fn i64_of(value: u64) -> i64 {
    i64::try_from(value).unwrap_or(i64::MAX)
}

fn i32_of(value: u64) -> i32 {
    i32::try_from(value).unwrap_or(i32::MAX)
}

/// A full scan: inventory, findings, SBOM and the scan row, then the
/// automatic issues and the housekeeping.
///
/// A full default-branch scan first takes the repository's scan pointer, and
/// ends as skipped (`superseded`) when the repository already points at a
/// full scan queued later: two scans of one repository can run at once, and
/// the older one finishing last must not put its inventory back, mark the
/// newer scan's findings fixed or reopen ones it fixed.
async fn persist_step(
    env: &Env,
    loaded: &Loaded,
    resolved: &Resolved,
) -> Result<Flow<()>, JobError> {
    if !loaded.trigger().is_full_default_branch() {
        return persist_claimed(env, loaded, resolved).await;
    }
    let db = env.db();
    let Some(scan) = scan_model(db, &env.scan_id).await? else {
        return Ok(Flow::skip("scan_missing"));
    };
    let (_, now) = now_at();
    let claim = persist::claim_repository(
        db,
        &loaded.repository_id,
        (scan.created_at, env.scan_id.as_str()),
        now,
    )
    .await
    .map_err(JobError::failed)?;
    let persist::Claim::Taken { previous } = claim else {
        return Ok(Flow::skip("superseded"));
    };
    let outcome = persist_claimed(env, loaded, resolved).await;
    if !matches!(outcome, Ok(Flow::Go(()))) {
        // Not persisted: the repository goes back to the scan it showed.
        if let Err(error) =
            persist::release_repository(db, &loaded.repository_id, &env.scan_id, previous).await
        {
            tracing::warn!(?error, "merge security: the scan pointer was not released");
        }
    }
    outcome
}

async fn persist_claimed(
    env: &Env,
    loaded: &Loaded,
    resolved: &Resolved,
) -> Result<Flow<()>, JobError> {
    let db = env.db();
    let security = env.security()?;
    let files = env.files()?;
    let (workspace, scan_id) = (env.workspace(), env.scan_id.as_str());
    let Some(repository) = find_repository(db, &loaded.repository_id)
        .await
        .map_err(JobError::failed)?
    else {
        return Ok(Flow::skip("repository_missing"));
    };
    let analysis = load_analysis(env).await?;
    let policy = Policy::load(db).await.map_err(JobError::failed)?;
    let trigger = loaded.trigger();
    let (_, now) = now_at();

    let dependency_ids = if analysis.sbom.is_some() {
        persist::replace_dependencies(
            db,
            &loaded.repository_id,
            scan_id,
            now,
            &analysis.rows,
            !analysis.truncated,
        )
        .await
        .map_err(JobError::failed)?
    } else {
        HashMap::new()
    };
    let candidates = analysis.candidates();
    // Secrets in a snapshot are never marked fixed: a removed secret is
    // still a leaked one.
    let fix_kinds: Vec<Kind> = analysis
        .ran
        .iter()
        .copied()
        .filter(|kind| *kind != Kind::Secret)
        .collect();
    let persisted = persist::persist_findings(
        db,
        &Input {
            repository_id: &loaded.repository_id,
            scan_id,
            candidates: &candidates,
            dependency_ids: &dependency_ids,
            policy: &policy,
            mark_fixed: trigger.is_full_default_branch() && !analysis.truncated,
            fix_kinds: &fix_kinds,
            touch: true,
            now,
        },
    )
    .await
    .map_err(JobError::failed)?;

    let mut sbom_file = None;
    if let Some(sbom) = &analysis.sbom {
        let subject = subject_of(text(&repository, "fullName"), Some(&resolved.sha));
        let stamp = now.format(&Rfc3339).unwrap_or_default();
        let document = sbom.to_cyclonedx(&serial_of(scan_id), &subject, &stamp);
        let key = sbom_key(workspace, &loaded.repository_id, scan_id);
        match put_sbom(files, &key, &document).await {
            Ok(()) => sbom_file = Some(scan_id.to_owned()),
            Err(error) => {
                tracing::warn!(%error, scan = scan_id, "merge security: the SBOM was not stored");
            }
        }
    }

    let image = security
        .scanner
        .as_ref()
        .and_then(|scanner| scanner.image_version());
    persist::finish_scan(
        db,
        scan_id,
        Finish {
            status: analysis.status(),
            mode: Some(analysis.mode()),
            scanners: Some(scanners_of(&analysis, image)),
            vulndb_version: analysis.vulndb_version.clone(),
            sbom_file_id: sbom_file,
            counts: Some(persisted.counts.clone()),
            notes: Some(analysis.notes(&[])),
            bytes_scanned: Some(i64_of(analysis.bytes)),
            files_scanned: Some(i32_of(analysis.files)),
            ..Finish::default()
        },
        now,
    )
    .await
    .map_err(JobError::failed)?;

    let mut events = persisted.events;
    if let Some(row) = find_scan(db, scan_id).await.map_err(JobError::failed)? {
        events.push(scan_event("completed", &row));
    }
    publish(&env.state, &env.events(), events);
    across::after_scan(
        &env.state,
        db,
        &env.events(),
        &ScanOutcome {
            workspace_id: workspace.to_owned(),
            repository,
            scan_id: scan_id.to_owned(),
            trigger: trigger.as_str(),
            opened: persisted.opened,
            fixed: persisted.fixed,
        },
    )
    .await;
    housekeeping(env, loaded, analysis.duration_ms).await;
    Ok(Flow::Go(()))
}

/// How a report problem reads in the scan's notes: the provider's own text
/// stays out.
fn report_note(error: &MergeError) -> Result<&'static str, JobError> {
    match pod::permanent(error) {
        Some((code, _)) => Ok(code),
        None => Err(JobError::failed(format!("{error:?}"))),
    }
}

/// A pull request: what it introduces, the check and the comment.
async fn report(
    env: &Env,
    loaded: &Loaded,
    resolved: &Resolved,
    diff_missing: bool,
) -> Result<Flow<()>, JobError> {
    let (db, Some(pull_id)) = (env.db(), &loaded.pull_request_id) else {
        return Ok(Flow::Go(()));
    };
    let files = env.files()?;
    let (workspace, scan_id) = (env.workspace(), env.scan_id.as_str());
    let Some(repository) = find_repository(db, &loaded.repository_id)
        .await
        .map_err(JobError::failed)?
    else {
        return Ok(Flow::skip("repository_missing"));
    };
    let Some(pull) = pull_request_model(db, pull_id).await? else {
        return Ok(Flow::skip("pull_request_missing"));
    };
    let analysis = load_analysis(env).await?;
    let policy = Policy::load(db).await.map_err(JobError::failed)?;
    let (baseline_set, source) = baseline(db, &repository, pull.base_ref.as_deref())
        .await
        .map_err(JobError::failed)?;
    // A diff cut at the cap says nothing about which files changed.
    let changed: Option<HashSet<String>> =
        match get_temp::<Vec<String>>(files, workspace, scan_id, TEMP_CHANGED).await {
            Ok(Some(list)) if list.len() <= MAX_TARGETS => Some(list.into_iter().collect()),
            _ => None,
        };
    let candidates = analysis.candidates();
    let head = introduced(&candidates, baseline_set.as_ref(), changed.as_ref());
    let items: Vec<IntroducedFinding> = head.iter().map(Candidate::to_introduced).collect();
    let conclusion = conclude(&items, &policy);

    let mut notes: Vec<(&str, Value)> = vec![("baseline", json!(source.as_str()))];
    if diff_missing {
        notes.push(("diffMissing", json!(true)));
    }
    let scan = scan_model(db, scan_id)
        .await?
        .ok_or_else(|| JobError::failed("the scan row is gone"))?;
    match provider_context(env, &repository).await? {
        Provider::Stop { code, .. } => notes.push(("reportError", json!(code))),
        Provider::Ready(ctx) => {
            let reference = RepositoryRef::of(&repository);
            let target = pull_request_target(env, &ctx, &pull, &resolved.sha);
            let public = !crate::db::flag(&repository, "private");
            let state = completed_check(&items, conclusion, public);
            match report_check(
                &ctx,
                &reference,
                &target,
                scan.check_external_id.as_deref(),
                &state,
            )
            .await
            {
                Ok(Some(id)) => set_check_id(db, scan_id, &id).await?,
                Ok(None) if ctx.provider() == "github" => {
                    notes.push(("checksPermission", json!("missing")));
                }
                Ok(None) => {}
                Err(error) => notes.push(("checkError", json!(report_note(&error)?))),
            }
            if let Some(body) = render_comment(
                &items,
                public,
                &target.details_url,
                scan.comment_external_id.is_some(),
            ) {
                match upsert_comment(
                    &ctx,
                    &reference,
                    &target,
                    scan.comment_external_id.as_deref(),
                    &body,
                )
                .await
                {
                    Ok(id) => set_comment_id(db, scan_id, &id).await?,
                    Err(error) => notes.push(("commentError", json!(report_note(&error)?))),
                }
            }
        }
    }

    let (_, now) = now_at();
    let image = env
        .security()?
        .scanner
        .as_ref()
        .and_then(|scanner| scanner.image_version());
    persist::finish_scan(
        db,
        scan_id,
        Finish {
            status: analysis.status(),
            mode: Some(analysis.mode()),
            scanners: Some(scanners_of(&analysis, image)),
            vulndb_version: analysis.vulndb_version.clone(),
            counts: Some(counts_json(head.iter())),
            introduced: Some(json!(items)),
            notes: Some(analysis.notes(&notes)),
            conclusion: Some(conclusion),
            bytes_scanned: Some(i64_of(analysis.bytes)),
            files_scanned: Some(i32_of(analysis.files)),
            ..Finish::default()
        },
        now,
    )
    .await
    .map_err(JobError::failed)?;
    if let Some(row) = find_scan(db, scan_id).await.map_err(JobError::failed)? {
        publish(
            &env.state,
            &env.events(),
            vec![scan_event("completed", &row)],
        );
    }
    housekeeping(env, loaded, analysis.duration_ms).await;
    Ok(Flow::Go(()))
}

// ── After a scan ────────────────────────────────────────────────────────────

/// Whole minutes a scan used, at least one (`merge_scan_minutes`).
fn scan_minutes(duration_ms: u64) -> u64 {
    duration_ms.div_ceil(60_000).max(1)
}

/// Seconds a scan waited between being queued and starting.
fn queue_wait_seconds(queued: OffsetDateTime, started: Option<OffsetDateTime>) -> f64 {
    let waited = started.map_or(time::Duration::ZERO, |started| started - queued);
    waited.as_seconds_f64().max(0.0)
}

/// What a scan leaves behind to tidy: the parked results, SBOMs past the
/// retention, scan rows past theirs, the next daily sweep; and the metrics
/// and meter lines. Best effort: the scan is already written.
async fn housekeeping(env: &Env, loaded: &Loaded, duration_ms: u64) {
    let db = env.db();
    let (workspace, scan_id) = (env.workspace(), env.scan_id.as_str());
    let full = loaded.trigger().is_full_default_branch();
    let (_, now) = now_at();
    if let Ok(files) = env.files() {
        if full
            && let Err(error) =
                retain(db, files, workspace, &loaded.repository_id, Some(scan_id)).await
        {
            tracing::warn!(
                ?error,
                scan = scan_id,
                "merge security: SBOM retention failed"
            );
        }
        delete_temp(files, workspace, scan_id, &TEMPS).await;
    }
    if full {
        if let Err(error) =
            persist::delete_expired_scans(db, &loaded.repository_id, Some(scan_id), now).await
        {
            tracing::warn!(
                ?error,
                scan = scan_id,
                "merge security: expired scans were not deleted"
            );
        }
        scans::mark_due_in_a_day(&env.state, &env.overrides, workspace).await;
    }
    tracing::info!(target: "meters", meter = "merge_scans", workspace_id = workspace, quantity = 1u64);
    tracing::info!(
        target: "meters",
        meter = "merge_scan_minutes",
        workspace_id = workspace,
        quantity = scan_minutes(duration_ms)
    );
    if let Ok(Some(scan)) = scan_model(db, scan_id).await {
        observe(&scan, now);
    }
}

/// `weldsuite_merge_scan_*`: how long scans take and wait, and how they end.
fn observe(scan: &merge_scans::Model, finished: OffsetDateTime) {
    metrics::counter!(
        "weldsuite_merge_scans_total",
        "status" => scan.status.clone(),
        "trigger" => scan.trigger.clone()
    )
    .increment(1);
    metrics::histogram!("weldsuite_merge_scan_queue_wait_seconds")
        .record(queue_wait_seconds(scan.queued_at, scan.started_at));
    if let Some(started) = scan.started_at {
        metrics::histogram!("weldsuite_merge_scan_duration_seconds")
            .record((finished - started).as_seconds_f64().max(0.0));
    }
}

/// A scan that cannot finish: the pod released, the parked results deleted,
/// the row `failed` or `skipped`, a pull request's check errored.
async fn record_end(env: &Env, end: &End) -> Result<(), JobError> {
    let db = env.db();
    let (workspace, scan_id) = (env.workspace(), env.scan_id.as_str());
    if let Some(scanner) = env.security()?.scanner.as_ref()
        && let Err(error) = scanner.release(scan_id).await
    {
        tracing::debug!(%error, scan = scan_id, "merge security: no pod to release");
    }
    if let Ok(files) = env.files() {
        delete_temp(files, workspace, scan_id, &TEMPS).await;
    }
    let Some(scan) = scan_model(db, scan_id).await? else {
        return Ok(());
    };
    if persist::finished(&scan.status) {
        return Ok(());
    }
    let policy = Policy::load(db).await.unwrap_or_default();
    let pull_request = scan.pull_request_id.is_some();
    let conclusion = (pull_request && !end.skipped).then(|| error_conclusion(&policy));
    let (_, now) = now_at();
    persist::finish_scan(
        db,
        scan_id,
        Finish {
            status: if end.skipped {
                scan_status::SKIPPED
            } else {
                scan_status::FAILED
            },
            error_code: Some(end.code.clone()),
            error_message: (!end.message.is_empty()).then(|| end.message.clone()),
            conclusion,
            ..Finish::default()
        },
        now,
    )
    .await
    .map_err(JobError::failed)?;
    if end.skipped {
        return Ok(());
    }
    if let Some(conclusion) = conclusion
        && let Err(error) = report_failure(env, &scan, conclusion, &end.code).await
    {
        tracing::warn!(%error, scan = scan_id, "merge security: the failed check was not reported");
    }
    metrics::counter!(
        "weldsuite_merge_scan_step_failures_total",
        "step" => end.code.trim_end_matches("_failed").to_owned()
    )
    .increment(1);
    if let Some(row) = find_scan(db, scan_id).await.map_err(JobError::failed)? {
        let event: PendingEvent = scan_event("failed", &row);
        publish(&env.state, &env.events(), vec![event]);
    }
    if let Ok(Some(finished)) = scan_model(db, scan_id).await {
        observe(&finished, now);
    }
    Ok(())
}

/// A pull request's check ends `neutral` (or `failure`, by the policy) with
/// the reason's code.
async fn report_failure(
    env: &Env,
    scan: &merge_scans::Model,
    conclusion: &'static str,
    code: &str,
) -> Result<(), JobError> {
    let (db, Some(pull_id)) = (env.db(), &scan.pull_request_id) else {
        return Ok(());
    };
    let Some(repository) = find_repository(db, &scan.repository_id)
        .await
        .map_err(JobError::failed)?
    else {
        return Ok(());
    };
    let Provider::Ready(ctx) = provider_context(env, &repository).await? else {
        return Ok(());
    };
    let Some(pull) = pull_request_model(db, pull_id).await? else {
        return Ok(());
    };
    let Some(sha) = scan.commit_sha.clone().or_else(|| pull.head_sha.clone()) else {
        return Ok(());
    };
    let target = pull_request_target(env, &ctx, &pull, &sha);
    let state = errored_check(
        conclusion,
        &format!("The scan could not be completed ({code})"),
    );
    report_check(
        &ctx,
        &RepositoryRef::of(&repository),
        &target,
        scan.check_external_id.as_deref(),
        &state,
    )
    .await
    .map_err(|error| JobError::failed(format!("{error:?}")))?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use time::macros::datetime;

    use super::*;

    #[test]
    fn a_retried_step_is_named_by_its_step() {
        assert_eq!(base_step("scan-0"), "scan");
        assert_eq!(base_step("scan-12"), "scan");
        assert_eq!(base_step("check-start"), "check-start");
        assert_eq!(base_step("persist"), "persist");
        assert_eq!(base_step("scan-"), "scan-");
    }

    #[test]
    fn a_failed_step_gives_a_code_without_the_providers_words() {
        let error = JobError::StepFailed {
            step: "scan-1".to_owned(),
            message: "GitHub said: token ghs_secret".to_owned(),
        };
        assert_eq!(failure_code(&error), "scan_failed");
        let end = end_of(Ending::Failed(error));
        assert!(!end.skipped);
        assert_eq!(end.code, "scan_failed");
        assert!(!end.message.contains("ghs_"));
        assert_eq!(failure_code(&JobError::failed("x")), "job_failed");
    }

    #[test]
    fn a_stop_keeps_its_reason_and_a_skip_has_none() {
        let stop = end_of(Ending::Stop {
            code: "branch_missing".to_owned(),
            message: "gone".to_owned(),
        });
        assert_eq!(
            (stop.skipped, stop.code.as_str()),
            (false, "branch_missing")
        );
        let skip = end_of(Ending::Skip {
            code: "scanning_off".to_owned(),
        });
        assert!(skip.skipped);
        assert_eq!(skip.message.len(), 0);
    }

    #[test]
    fn a_step_answer_survives_the_journal() {
        let go: Flow<Loaded> = Flow::Go(Loaded {
            trigger: "push".to_owned(),
            repository_id: "mrp_1".to_owned(),
            pull_request_id: None,
            git_ref: Some("main".to_owned()),
            commit_sha: None,
            base_sha: None,
        });
        let wire = serde_json::to_value(&go).unwrap_or_default();
        assert_eq!(wire["flow"], "go");
        let back: Flow<Loaded> = serde_json::from_value(wire).unwrap_or(Flow::skip("lost"));
        assert!(matches!(&back, Flow::Go(loaded) if loaded.trigger() == ScanTrigger::Push));
        let stop: Flow<()> = Flow::stop("scan_failed", "no");
        let wire = serde_json::to_value(&stop).unwrap_or_default();
        assert_eq!(serde_json::from_value::<Flow<()>>(wire).ok(), Some(stop));
        let unit = serde_json::to_value(Flow::Go(())).unwrap_or_default();
        assert_eq!(
            serde_json::from_value::<Flow<()>>(unit).ok(),
            Some(Flow::Go(()))
        );
    }

    #[test]
    fn a_flow_that_stops_ends_the_pipeline() {
        assert!(matches!(Flow::Go(3).proceed(), Ok(3)));
        assert!(matches!(
            Flow::<()>::stop("a", "b").proceed(),
            Err(Ending::Stop { .. })
        ));
        assert!(matches!(
            Flow::<()>::skip("a").proceed(),
            Err(Ending::Skip { .. })
        ));
    }

    #[test]
    fn minutes_round_up_and_are_at_least_one() {
        assert_eq!(scan_minutes(0), 1);
        assert_eq!(scan_minutes(59_999), 1);
        assert_eq!(scan_minutes(60_001), 2);
        assert_eq!(scan_minutes(180_000), 3);
    }

    #[test]
    fn the_queue_wait_is_never_negative() {
        let queued = datetime!(2026-12-05 10:00:00 UTC);
        assert!(
            (queue_wait_seconds(queued, Some(queued + time::Duration::seconds(90))) - 90.0).abs()
                < 1e-9
        );
        assert_eq!(queue_wait_seconds(queued, None), 0.0);
        assert_eq!(
            queue_wait_seconds(queued, Some(queued - time::Duration::seconds(5))),
            0.0
        );
    }

    #[test]
    fn the_scanner_image_is_recorded_with_the_tools() {
        let analysis = Analysis {
            scanners: [("scalibr".to_owned(), "0.4".to_owned())].into(),
            ..Analysis::default()
        };
        let scanners = scanners_of(&analysis, Some("sha256:abc".to_owned()));
        assert_eq!(scanners["scalibr"], "0.4");
        assert_eq!(scanners["image"], "sha256:abc");
        assert!(scanners_of(&analysis, None).get("image").is_none());
    }

    #[test]
    fn counts_beyond_the_columns_are_capped() {
        assert_eq!(i32_of(u64::MAX), i32::MAX);
        assert_eq!(i64_of(u64::MAX), i64::MAX);
        assert_eq!(i32_of(7), 7);
    }

    #[test]
    fn waits_for_a_pod_are_bounded() {
        assert!(PULL_REQUEST_WAIT * PULL_REQUEST_WAITS <= Duration::from_mins(15));
        assert!(SCAN_WAIT * SCAN_WAITS <= Duration::from_hours(2));
    }
}
