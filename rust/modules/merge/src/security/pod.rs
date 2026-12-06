//! One scan's pod: acquire it, hand it the repository (a snapshot, or the
//! manifests and lockfiles of one too large for that, and the diff of a push
//! or pull request), run the scan, read the raw results into the private
//! store, release the pod on every way out.
//!
//! Owner: agent C (merge backend core). All of it runs inside one step of
//! `merge.scan`: the pod session cannot be journaled, so a retry of the step
//! starts over with a fresh pod.

use std::future::Future;
use std::sync::Arc;
use std::time::{Duration, Instant};

use serde::{Deserialize, Serialize};
use weldsuite_merge_scan::request::ScanMode;
use weldsuite_merge_scan::sbom::{is_lockfile, is_manifest};
use weldsuite_merge_scan::{ArchiveFormat, tar};
use weldsuite_ports::{DynFileStore, JobError, body_from_bytes};

use super::analysis::{TEMP_CHANGED, TEMP_POD, TEMP_REQUEST};
use super::policy::Policy;
use super::pull_request::{MAX_TARGETS, changed_files};
use super::sbom_store::{put_temp, put_temp_bytes};
use super::services::{ScanPoll, Scanner, ScannerError, ScannerSession, SecurityServices};
use super::source::{self, TreeEntry};
use crate::MergeError;
use crate::providers::{AdapterContext, RepositoryRef};

/// A diff over this many bytes is not read (a pull request's secrets then
/// come from nowhere, and the scan says so in its notes).
const MAX_DIFF_BYTES: u64 = 16 * 1024 * 1024;
/// One manifest or lockfile of a manifests-only scan.
const MAX_MANIFEST_BYTES: u64 = 8 * 1024 * 1024;
/// Manifests and lockfiles of a manifests-only scan.
const MAX_MANIFESTS: usize = 2000;
/// How often the pod is asked how the scan is going.
const POLL_EVERY: Duration = Duration::from_secs(3);
/// A scan that runs longer than this is given up on.
const POD_TIMEOUT: Duration = Duration::from_mins(45);
/// Polls that find no scan at all before the pod is given up on.
const MAX_IDLE_POLLS: u32 = 5;
/// Polls that fail in a row before the pod is given up on.
const MAX_POLL_ERRORS: u32 = 5;

/// What the pod step needs.
pub(crate) struct PodJob<'a> {
    pub(crate) security: &'a SecurityServices,
    pub(crate) scanner: &'a dyn Scanner,
    pub(crate) files: &'a Arc<dyn DynFileStore>,
    pub(crate) ctx: &'a AdapterContext,
    pub(crate) repository: &'a RepositoryRef,
    pub(crate) workspace_id: &'a str,
    pub(crate) scan_id: &'a str,
    pub(crate) policy: &'a Policy,
    pub(crate) secret_key: Option<&'a str>,
    /// The commit to scan.
    pub(crate) sha: &'a str,
    /// The branch it is on (Bitbucket names it).
    pub(crate) branch: Option<&'a str>,
    /// What the diff is taken from: a push's `before`, a pull request's base.
    pub(crate) base: Option<&'a str>,
    /// Upload the diff too (pushes and pull requests).
    pub(crate) diff: bool,
    /// A pull request: secrets come from the diff, code and configuration
    /// from the changed files.
    pub(crate) pull_request: bool,
}

/// How the step ended. Small: it goes in the job's journal.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(tag = "outcome", rename_all = "snake_case")]
pub(crate) enum PodOutcome {
    /// The pool is full: the job sleeps and tries again.
    Busy,
    /// The results are in the private store. `diff_missing`: a diff was
    /// wanted and could not be read.
    Done {
        diff_missing: bool,
        /// A manifests-only snapshot left out manifests or lockfiles (too
        /// big, too many, over the budget): the inventory is incomplete, so
        /// the scan must not mark what it no longer sees as fixed.
        #[serde(default)]
        trimmed: bool,
    },
    /// The scan cannot run, and trying again won't help.
    Stop { code: String, message: String },
}

enum Attempt {
    Done {
        trimmed: bool,
    },
    /// The snapshot is over the caps (or the provider said 413).
    TooLarge,
    Stop(&'static str, String),
}

// ── Errors ──────────────────────────────────────────────────────────────────

/// A provider failure that trying again won't fix, as the scan row says it.
pub(crate) fn permanent(error: &MergeError) -> Option<(&'static str, String)> {
    let stop = |code: &'static str, message: &str| Some((code, message.to_owned()));
    match error {
        MergeError::GithubNotConfigured | MergeError::ProviderNotConfigured(_) => stop(
            "provider_not_configured",
            "The Git provider is not set up on this install",
        ),
        MergeError::ProviderCredentials(_) => stop(
            "provider_credentials",
            "The connection has no usable credentials",
        ),
        MergeError::ProviderUnsupported { .. } => stop(
            "provider_unsupported",
            "The Git provider does not support security scanning",
        ),
        MergeError::OutsideEu(_) => stop(
            "outside_eu_service_off",
            "The Git provider's service outside the EU is not switched on for this workspace",
        ),
        MergeError::GithubApi(401 | 403 | 404)
        | MergeError::ProviderApi {
            status: 401 | 403 | 404,
            ..
        } => stop(
            "provider_access",
            "The Git provider refused access to the repository",
        ),
        _ => None,
    }
}

/// The provider's 413: the repository is over what it will hand out.
pub(crate) fn provider_too_large(error: &MergeError) -> bool {
    matches!(
        error,
        MergeError::GithubApi(413) | MergeError::ProviderApi { status: 413, .. }
    )
}

fn not_found(error: &MergeError) -> bool {
    matches!(
        error,
        MergeError::GithubApi(404) | MergeError::ProviderApi { status: 404, .. }
    )
}

/// A provider error as a retry (the step runs again) or a stop.
fn provider_error(error: &MergeError) -> Result<Attempt, JobError> {
    match permanent(error) {
        Some((code, message)) => Ok(Attempt::Stop(code, message)),
        None => Err(JobError::failed(format!("the provider failed: {error:?}"))),
    }
}

/// An upload the agent refused.
fn upload_error(error: ScannerError) -> Result<Attempt, JobError> {
    match error {
        ScannerError::TooLarge(_) => Ok(Attempt::TooLarge),
        ScannerError::Failed(message) if message.contains("byte limit") => Ok(Attempt::TooLarge),
        ScannerError::BadArchive(_) => Ok(Attempt::Stop(
            "bad_archive",
            "The repository archive could not be read".to_owned(),
        )),
        other => Err(JobError::failed(other)),
    }
}

// ── The pod ─────────────────────────────────────────────────────────────────

/// What [`with_pod`] found.
pub(crate) enum Held<T> {
    Busy,
    Ran(T),
}

/// Runs `work` with a pod for `scan_id`: any pod left by an earlier attempt
/// is released first, the new one is released however `work` ends.
pub(crate) async fn with_pod<T, F, Fut>(
    scanner: &dyn Scanner,
    workspace_id: &str,
    scan_id: &str,
    work: F,
) -> Result<Held<T>, JobError>
where
    F: FnOnce(Arc<dyn ScannerSession>) -> Fut,
    Fut: Future<Output = Result<T, JobError>>,
{
    if let Err(error) = scanner.release(scan_id).await {
        tracing::debug!(%error, scan_id, "merge security: no earlier pod to release");
    }
    let session = match scanner.acquire(workspace_id, scan_id).await {
        Ok(session) => session,
        Err(ScannerError::Busy) => return Ok(Held::Busy),
        Err(error) => return Err(JobError::failed(error)),
    };
    let result = work(session).await;
    if let Err(error) = scanner.release(scan_id).await {
        tracing::warn!(%error, scan_id, "merge security: a pod could not be released");
    }
    result.map(Held::Ran)
}

/// What a poll loop ended with.
#[derive(Debug, PartialEq, Eq)]
pub(crate) enum Polled {
    Results(Vec<u8>),
    TimedOut,
}

/// Asks the pod until it has results (`done` or `failed`), `timeout` passes,
/// or it stops answering.
pub(crate) async fn poll(
    session: &dyn ScannerSession,
    every: Duration,
    timeout: Duration,
) -> Result<Polled, JobError> {
    let deadline = Instant::now() + timeout;
    let (mut idle, mut errors) = (0u32, 0u32);
    loop {
        match session.poll().await {
            Ok(ScanPoll::Finished(bytes)) => return Ok(Polled::Results(bytes)),
            Ok(ScanPoll::Running) => {
                idle = 0;
                errors = 0;
            }
            Ok(ScanPoll::Idle) => {
                idle += 1;
                if idle >= MAX_IDLE_POLLS {
                    return Err(JobError::failed("the scanner lost the scan"));
                }
            }
            Err(error) => {
                errors += 1;
                if errors >= MAX_POLL_ERRORS {
                    return Err(JobError::failed(error));
                }
            }
        }
        if Instant::now() >= deadline {
            return Ok(Polled::TimedOut);
        }
        tokio::time::sleep(every).await;
    }
}

/// The manifests and lockfiles of a tree, at most [`MAX_MANIFESTS`] of at
/// most [`MAX_MANIFEST_BYTES`] each, and whether any were left out.
pub(crate) fn manifest_paths(tree: &[TreeEntry]) -> (Vec<&TreeEntry>, bool) {
    let all: Vec<&TreeEntry> = tree
        .iter()
        .filter(|entry| is_lockfile(&entry.path) || is_manifest(&entry.path))
        .collect();
    let total = all.len();
    let kept: Vec<&TreeEntry> = all
        .into_iter()
        .filter(|entry| entry.size.is_none_or(|size| size <= MAX_MANIFEST_BYTES))
        .take(MAX_MANIFESTS)
        .collect();
    let left_out = kept.len() < total;
    (kept, left_out)
}

/// A tar of the repository's manifests and lockfiles, for one too large to
/// snapshot.
/// The second answer is whether files were left out: too big, too many, or
/// past the archive budget.
async fn manifests_archive(job: &PodJob<'_>) -> Result<Result<(Vec<u8>, bool), Attempt>, JobError> {
    let tree = match source::tree(job.ctx, job.repository, job.sha).await {
        Ok(tree) => tree,
        Err(error) => return provider_error(&error).map(Err),
    };
    let budget = usize::try_from(job.security.limits.max_archive_bytes).unwrap_or(usize::MAX);
    let mut archive: Vec<u8> = Vec::new();
    let (paths, mut trimmed) = manifest_paths(&tree);
    for entry in paths {
        let bytes = match source::file(
            job.ctx,
            job.repository,
            job.sha,
            &entry.path,
            MAX_MANIFEST_BYTES,
        )
        .await
        {
            Ok(bytes) => bytes,
            // Gone between the listing and the read.
            Err(error) if not_found(&error) => continue,
            Err(error) => return provider_error(&error).map(Err),
        };
        if archive.len() + bytes.len() + 2048 > budget {
            trimmed = true;
            break;
        }
        archive.extend_from_slice(&tar::file_entry(&entry.path, &bytes));
    }
    archive.extend_from_slice(&tar::END);
    Ok(Ok((archive, trimmed)))
}

async fn upload_snapshot(
    job: &PodJob<'_>,
    session: &dyn ScannerSession,
    mode: ScanMode,
) -> Result<Result<bool, Attempt>, JobError> {
    let mut trimmed = false;
    let uploaded = match mode {
        ScanMode::Full => {
            let snapshot = match source::snapshot_on_branch(
                job.ctx,
                job.repository,
                job.sha,
                job.branch,
                job.security.limits.max_archive_bytes,
            )
            .await
            {
                Ok(snapshot) => snapshot,
                Err(error) if provider_too_large(&error) => return Ok(Err(Attempt::TooLarge)),
                Err(error) => return provider_error(&error).map(Err),
            };
            session
                .upload_snapshot(snapshot.format, snapshot.body, snapshot.length)
                .await
        }
        ScanMode::ManifestsOnly => {
            let archive = match manifests_archive(job).await? {
                Ok((archive, left_out)) => {
                    trimmed = left_out;
                    archive
                }
                Err(stop) => return Ok(Err(stop)),
            };
            let length = u64::try_from(archive.len()).unwrap_or(u64::MAX);
            session
                .upload_snapshot(ArchiveFormat::Tar, body_from_bytes(archive), Some(length))
                .await
        }
    };
    match uploaded {
        Ok(_) => Ok(Ok(trimmed)),
        Err(error) => upload_error(error).map(Err),
    }
}

/// Everything between acquiring the pod and having its results.
async fn drive(
    job: &PodJob<'_>,
    session: &dyn ScannerSession,
    mode: ScanMode,
    diff: Option<&[u8]>,
    targets: Option<Vec<String>>,
) -> Result<Attempt, JobError> {
    let trimmed = match upload_snapshot(job, session, mode).await? {
        Ok(trimmed) => trimmed,
        Err(ended) => return Ok(ended),
    };
    if let Some(diff) = diff
        && let Err(error) = session.upload_diff(diff.to_vec()).await
    {
        return upload_error(error);
    }
    let request = job.policy.scan_request(
        job.scan_id,
        job.secret_key,
        mode,
        targets,
        !job.pull_request,
    );
    put_temp(
        job.files,
        job.workspace_id,
        job.scan_id,
        TEMP_REQUEST,
        &request,
    )
    .await
    .map_err(JobError::failed)?;
    session.start(&request).await.map_err(JobError::failed)?;
    match poll(session, POLL_EVERY, POD_TIMEOUT).await? {
        Polled::Results(bytes) => {
            put_temp_bytes(job.files, job.workspace_id, job.scan_id, TEMP_POD, bytes)
                .await
                .map_err(JobError::failed)?;
            Ok(Attempt::Done { trimmed })
        }
        Polled::TimedOut => Ok(Attempt::Stop(
            "scan_timeout",
            "The scan did not finish in time".to_owned(),
        )),
    }
}

/// The diff of a push or pull request, when there is one to read.
async fn fetch_diff(job: &PodJob<'_>) -> (Option<Vec<u8>>, bool) {
    let Some(base) = job
        .base
        .filter(|base| !base.is_empty() && !base.bytes().all(|b| b == b'0'))
    else {
        // A branch's first push has no `before`; a pull request always has a base.
        return (None, job.pull_request);
    };
    match source::diff(job.ctx, job.repository, base, job.sha, MAX_DIFF_BYTES).await {
        Ok(diff) => (Some(diff), false),
        Err(error) => {
            tracing::warn!(
                ?error,
                scan = job.scan_id,
                "merge security: the diff could not be read"
            );
            (None, true)
        }
    }
}

/// Runs the scan in a pod, results into the private store.
pub(crate) async fn run(job: &PodJob<'_>) -> Result<PodOutcome, JobError> {
    let (diff, diff_missing) = if job.diff {
        fetch_diff(job).await
    } else {
        (None, false)
    };
    let changed = if job.pull_request {
        diff.as_deref().map(changed_files)
    } else {
        None
    };
    if let Some(files) = &changed {
        put_temp(
            job.files,
            job.workspace_id,
            job.scan_id,
            TEMP_CHANGED,
            files,
        )
        .await
        .map_err(JobError::failed)?;
    }
    let targets = changed
        .as_ref()
        .filter(|files| files.len() <= MAX_TARGETS)
        .cloned();
    for mode in [ScanMode::Full, ScanMode::ManifestsOnly] {
        let held = with_pod(job.scanner, job.workspace_id, job.scan_id, |session| {
            let targets = targets.clone();
            let diff = diff.as_deref();
            async move { drive(job, session.as_ref(), mode, diff, targets).await }
        })
        .await?;
        match held {
            Held::Busy => return Ok(PodOutcome::Busy),
            Held::Ran(Attempt::Done { trimmed }) => {
                return Ok(PodOutcome::Done {
                    diff_missing,
                    trimmed,
                });
            }
            Held::Ran(Attempt::TooLarge) => {}
            Held::Ran(Attempt::Stop(code, message)) => {
                return Ok(PodOutcome::Stop {
                    code: code.to_owned(),
                    message,
                });
            }
        }
    }
    Ok(PodOutcome::Stop {
        code: "snapshot_too_large".to_owned(),
        message: "The repository is too large to scan".to_owned(),
    })
}

#[cfg(test)]
mod tests {
    use std::collections::VecDeque;
    use std::sync::Mutex;
    use std::sync::atomic::{AtomicU32, Ordering};

    use weldsuite_merge_scan::ScanRequest;
    use weldsuite_ports::{BoxFuture, HttpBodyStream};

    use super::super::services::SnapshotStats;
    use super::*;

    struct FakeSession {
        polls: Mutex<VecDeque<Result<ScanPoll, ScannerError>>>,
    }

    impl FakeSession {
        fn new(polls: Vec<Result<ScanPoll, ScannerError>>) -> Self {
            Self {
                polls: Mutex::new(polls.into()),
            }
        }
    }

    impl ScannerSession for FakeSession {
        fn upload_snapshot(
            &self,
            _format: ArchiveFormat,
            _body: Box<dyn HttpBodyStream>,
            _length: Option<u64>,
        ) -> BoxFuture<'_, Result<SnapshotStats, ScannerError>> {
            Box::pin(async { Ok(SnapshotStats::default()) })
        }

        fn upload_diff(&self, _diff: Vec<u8>) -> BoxFuture<'_, Result<u64, ScannerError>> {
            Box::pin(async { Ok(0) })
        }

        fn start<'a>(
            &'a self,
            _request: &'a ScanRequest,
        ) -> BoxFuture<'a, Result<(), ScannerError>> {
            Box::pin(async { Ok(()) })
        }

        fn poll(&self) -> BoxFuture<'_, Result<ScanPoll, ScannerError>> {
            let next = self
                .polls
                .lock()
                .map(|mut polls| polls.pop_front())
                .unwrap_or_default()
                .unwrap_or(Ok(ScanPoll::Running));
            Box::pin(async move { next })
        }
    }

    struct FakeScanner {
        busy: bool,
        releases: AtomicU32,
        acquires: AtomicU32,
    }

    impl FakeScanner {
        fn new(busy: bool) -> Self {
            Self {
                busy,
                releases: AtomicU32::new(0),
                acquires: AtomicU32::new(0),
            }
        }
    }

    impl Scanner for FakeScanner {
        fn acquire<'a>(
            &'a self,
            _workspace_id: &'a str,
            _scan_id: &'a str,
        ) -> BoxFuture<'a, Result<Arc<dyn ScannerSession>, ScannerError>> {
            self.acquires.fetch_add(1, Ordering::SeqCst);
            let busy = self.busy;
            Box::pin(async move {
                if busy {
                    Err(ScannerError::Busy)
                } else {
                    Ok(Arc::new(FakeSession::new(Vec::new())) as Arc<dyn ScannerSession>)
                }
            })
        }

        fn release<'a>(&'a self, _scan_id: &'a str) -> BoxFuture<'a, Result<(), ScannerError>> {
            self.releases.fetch_add(1, Ordering::SeqCst);
            Box::pin(async { Ok(()) })
        }

        fn image_version(&self) -> Option<String> {
            Some("test".to_owned())
        }
    }

    #[tokio::test]
    async fn a_pod_is_released_when_the_work_succeeds() {
        let scanner = FakeScanner::new(false);
        let held = with_pod(&scanner, "ws_1", "msc_1", |_session| async { Ok(7) }).await;
        assert!(matches!(held, Ok(Held::Ran(7))));
        // The stale one first, then the pod this attempt used.
        assert_eq!(scanner.releases.load(Ordering::SeqCst), 2);
        assert_eq!(scanner.acquires.load(Ordering::SeqCst), 1);
    }

    #[tokio::test]
    async fn a_pod_is_released_when_the_work_fails() {
        let scanner = FakeScanner::new(false);
        let held: Result<Held<()>, JobError> =
            with_pod(&scanner, "ws_1", "msc_1", |_session| async {
                Err(JobError::failed("boom"))
            })
            .await;
        assert!(held.is_err());
        assert_eq!(scanner.releases.load(Ordering::SeqCst), 2);
    }

    #[tokio::test]
    async fn a_full_pool_is_a_wait_not_a_failure() {
        let scanner = FakeScanner::new(true);
        let held: Result<Held<()>, JobError> =
            with_pod(&scanner, "ws_1", "msc_1", |_session| async { Ok(()) }).await;
        assert!(matches!(held, Ok(Held::Busy)));
        assert_eq!(scanner.releases.load(Ordering::SeqCst), 1);
    }

    const TICK: Duration = Duration::from_millis(1);

    #[tokio::test]
    async fn polling_waits_for_the_results() {
        let session = FakeSession::new(vec![
            Ok(ScanPoll::Running),
            Ok(ScanPoll::Running),
            Ok(ScanPoll::Finished(b"{}".to_vec())),
        ]);
        let polled = poll(&session, TICK, Duration::from_secs(5)).await;
        assert!(matches!(polled, Ok(Polled::Results(bytes)) if bytes == b"{}"));
    }

    #[tokio::test]
    async fn a_scan_that_vanishes_or_a_pod_that_stops_answering_is_an_error() {
        let session = FakeSession::new(vec![Ok(ScanPoll::Idle); 5]);
        assert!(poll(&session, TICK, Duration::from_secs(5)).await.is_err());
        let session = FakeSession::new(
            (0..5)
                .map(|_| Err(ScannerError::Failed("down".to_owned())))
                .collect(),
        );
        assert!(poll(&session, TICK, Duration::from_secs(5)).await.is_err());
        // A few failed polls in between are survived.
        let session = FakeSession::new(vec![
            Err(ScannerError::Failed("blip".to_owned())),
            Ok(ScanPoll::Finished(Vec::new())),
        ]);
        assert!(poll(&session, TICK, Duration::from_secs(5)).await.is_ok());
    }

    #[tokio::test]
    async fn a_scan_that_never_ends_times_out() {
        let session = FakeSession::new(Vec::new());
        let polled = poll(&session, TICK, Duration::from_millis(20)).await;
        assert!(matches!(polled, Ok(Polled::TimedOut)));
    }

    #[test]
    fn only_manifests_and_lockfiles_go_into_a_manifests_only_snapshot() {
        let entry = |path: &str, size: Option<u64>| TreeEntry {
            path: path.to_owned(),
            size,
        };
        let tree = [
            entry("src/main.rs", Some(10)),
            entry("package-lock.json", Some(500)),
            entry("web/package.json", None),
            entry("Cargo.lock", Some(MAX_MANIFEST_BYTES + 1)),
            entry("README.md", Some(5)),
        ];
        let (kept, left_out) = manifest_paths(&tree);
        // The lockfile over the size cap is dropped, and that is reported.
        assert!(left_out);
        let paths: Vec<&str> = kept.into_iter().map(|entry| entry.path.as_str()).collect();
        assert_eq!(paths, ["package-lock.json", "web/package.json"]);
    }

    #[test]
    fn nothing_is_reported_left_out_when_everything_fits() {
        let entry = |path: &str| TreeEntry {
            path: path.to_owned(),
            size: Some(10),
        };
        let tree = [entry("package-lock.json"), entry("src/main.rs")];
        let (kept, left_out) = manifest_paths(&tree);
        assert_eq!(kept.len(), 1);
        assert!(!left_out);
    }

    #[test]
    fn manifests_past_the_cap_are_reported_left_out() {
        let tree: Vec<TreeEntry> = (0..=MAX_MANIFESTS)
            .map(|n| TreeEntry {
                path: format!("pkg{n}/package.json"),
                size: Some(10),
            })
            .collect();
        let (kept, left_out) = manifest_paths(&tree);
        assert_eq!(kept.len(), MAX_MANIFESTS);
        assert!(left_out);
    }

    #[test]
    fn provider_failures_are_told_apart() {
        assert!(permanent(&MergeError::GithubApi(404)).is_some());
        assert!(permanent(&MergeError::GithubApi(403)).is_some());
        assert!(permanent(&MergeError::GithubApi(502)).is_none());
        assert!(permanent(&MergeError::ProviderCredentials("x".to_owned())).is_some());
        assert!(provider_too_large(&MergeError::GithubApi(413)));
        assert!(!provider_too_large(&MergeError::GithubApi(404)));
        let message = permanent(&MergeError::GithubApi(404)).map(|(_, message)| message);
        assert!(message.is_some_and(|message| !message.contains("404")));
    }

    #[test]
    fn an_upload_the_agent_refuses_for_size_falls_back() {
        assert!(matches!(
            upload_error(ScannerError::TooLarge("x".to_owned())),
            Ok(Attempt::TooLarge)
        ));
        assert!(matches!(
            upload_error(ScannerError::Failed(
                "the archive is over the 5 byte limit".to_owned()
            )),
            Ok(Attempt::TooLarge)
        ));
        assert!(matches!(
            upload_error(ScannerError::BadArchive("x".to_owned())),
            Ok(Attempt::Stop("bad_archive", _))
        ));
        assert!(upload_error(ScannerError::Failed("reset".to_owned())).is_err());
    }
}
