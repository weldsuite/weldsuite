//! What security scanning needs beyond the module's state, built by the
//! binary (`rust/bins/weldsuite`) and handed in as
//! [`MergeState::security`](crate::MergeState::security): durable jobs, the
//! scanner pods, `merge-vulndb`, the private file store for SBOMs, and the
//! install's secret-fingerprint key.
//!
//! The scanner pods sit behind [`Scanner`] so the `merge.scan` job runs in
//! tests against a fake; the binary implements it over
//! `weldsuite_sandbox`'s scanner profile (ADR MERGE-007).

use std::sync::Arc;

use weldsuite_catalogs::flags::WELDMERGE_SECURITY;
use weldsuite_merge_scan::{ArchiveFormat, ScanRequest};
use weldsuite_ports::{
    BoxFuture, DynFileStore, DynFlagSource, DynJobs, FlagContext, FlagSourceExt, HttpBodyStream,
    OutboundHttp,
};

/// The due-index kind of the daily rematch and the rescan
/// (`weldsuite cron merge-security-sweep`).
pub const DUE_KIND: &str = "merge_security";

/// Scanning's services. `None` on [`MergeState`](crate::MergeState):
/// scanning isn't configured on this install, so turning it on and *Scan
/// now* answer 503 `SCANNING_UNAVAILABLE`, and the reads still answer.
#[derive(Clone)]
pub struct SecurityServices {
    /// Starts `merge.scan` and `merge.rematch`.
    pub jobs: Arc<dyn DynJobs>,
    /// The scanner pods. `None`: no scanner profile (a scan fails with
    /// `scanner_unavailable`; rematches still run).
    pub scanner: Option<Arc<dyn Scanner>>,
    /// `merge-vulndb` (`MERGE_VULNDB_URL`). `None`: dependency matching is
    /// off; scans still store the inventory, and say so in their notes.
    pub vulndb: Option<Vulndb>,
    /// The private bucket, for each scan's canonical SBOM.
    pub files: Option<Arc<dyn DynFileStore>>,
    /// `MERGE_SECRET_FINGERPRINT_KEY`: the install key each workspace's
    /// secret-HMAC key is derived from
    /// ([`weldsuite_merge_scan::fingerprint::workspace_secret_key`]). Never
    /// sent to a pod as it is. `None`: secret scanning is off.
    pub secret_key: Option<String>,
    pub limits: SecurityLimits,
    /// The install's flag source, for the paths that have no request (the
    /// webhook intake, the jobs, the sweep): scanning stays behind the
    /// `weldmerge-security` flag there too ([`Self::flag_on`]).
    pub flags: Arc<dyn DynFlagSource>,
}

impl SecurityServices {
    /// Whether the `weldmerge-security` flag is on for `workspace_id`, outside
    /// a request. A repository whose scanning was turned on while the flag
    /// was on stops scanning when it goes off.
    pub async fn flag_on(&self, workspace_id: &str) -> bool {
        let context = FlagContext {
            workspace_id: workspace_id.to_owned(),
            clerk_org_id: None,
            user_id: "system".to_owned(),
        };
        self.flags.is_on(WELDMERGE_SECURITY, &context).await
    }
}

impl std::fmt::Debug for SecurityServices {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("SecurityServices")
            .field("scanner", &self.scanner.is_some())
            .field("vulndb", &self.vulndb.is_some())
            .field("files", &self.files.is_some())
            .field("secret_key", &self.secret_key.is_some())
            .field("limits", &self.limits)
            .finish_non_exhaustive()
    }
}

/// `merge-vulndb`: where it is and how to reach it.
#[derive(Clone)]
pub struct Vulndb {
    /// The cluster-internal base URL (`http://merge-vulndb.<ns>.svc:8080`).
    pub url: String,
    /// `MERGE_VULNDB_TOKEN`, sent as a bearer when set.
    pub token: Option<String>,
    /// A client allowed to reach the cluster's own services (not the
    /// module's public-only one).
    pub http: OutboundHttp,
}

impl std::fmt::Debug for Vulndb {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("Vulndb")
            .field("url", &self.url)
            .field("token", &self.token.is_some())
            .finish_non_exhaustive()
    }
}

/// The caps that are config, not billing (plan, "Metering and limits").
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct SecurityLimits {
    /// `MERGE_SECURITY_MAX_REPOSITORIES`: scanned repositories per workspace.
    pub max_repositories: u32,
    /// `MERGE_SECURITY_MAX_SCANS_PER_HOUR`: scans per repository per hour.
    pub max_scans_per_repository_hour: u32,
    /// `MERGE_SCAN_MAX_ARCHIVE_BYTES`.
    pub max_archive_bytes: u64,
    /// `MERGE_SCAN_MAX_EXTRACTED_BYTES`.
    pub max_extracted_bytes: u64,
    /// `MERGE_SCAN_MAX_FILES`.
    pub max_files: u64,
}

impl Default for SecurityLimits {
    fn default() -> Self {
        Self {
            max_repositories: 50,
            max_scans_per_repository_hour: 30,
            max_archive_bytes: 1 << 30,
            max_extracted_bytes: 4 << 30,
            max_files: 300_000,
        }
    }
}

/// Why a scanner call failed.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum ScannerError {
    /// The pool is full (workspace or install cap): wait and retry.
    Busy,
    /// The pod didn't start, or broke the isolation check.
    Unavailable(String),
    /// A snapshot over a cap (the agent's 413).
    TooLarge(String),
    /// A broken archive (the agent's 422).
    BadArchive(String),
    /// Anything else (transport, an unexpected answer).
    Failed(String),
}

impl std::fmt::Display for ScannerError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            Self::Busy => f.write_str("the scanner pool is full"),
            Self::Unavailable(message) => write!(f, "scanner unavailable: {message}"),
            Self::TooLarge(message) => write!(f, "snapshot too large: {message}"),
            Self::BadArchive(message) => write!(f, "broken archive: {message}"),
            Self::Failed(message) => write!(f, "scanner failed: {message}"),
        }
    }
}

/// What the agent counted while extracting a snapshot.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq)]
pub struct SnapshotStats {
    pub files: u64,
    pub bytes: u64,
}

/// `GET /v1/scan`.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum ScanPoll {
    Idle,
    Running,
    /// `done` or `failed`: the pod's results file, raw and untrusted
    /// (validate with [`weldsuite_merge_scan::results::validate`]).
    Finished(Vec<u8>),
}

/// The scanner pods (ADR MERGE-007): one pod per scan attempt, in the
/// `weldsuite-scanner` namespace, with no egress and no credentials.
pub trait Scanner: Send + Sync {
    /// A ready pod for `scan_id`, within the workspace's and the install's
    /// caps. [`ScannerError::Busy`] when the pool is full.
    fn acquire<'a>(
        &'a self,
        workspace_id: &'a str,
        scan_id: &'a str,
    ) -> BoxFuture<'a, Result<Arc<dyn ScannerSession>, ScannerError>>;

    /// Deletes `scan_id`'s pod, if any (also after a failure, and on a
    /// retried attempt before acquiring again). Idempotent.
    fn release<'a>(&'a self, scan_id: &'a str) -> BoxFuture<'a, Result<(), ScannerError>>;

    /// The scanner image's version (its digest, or the tool and rule-pack
    /// versions): a repository whose last full scan ran on another version
    /// is due a `rescan`.
    fn image_version(&self) -> Option<String>;
}

/// One pod's scanner agent (`weldsuite_merge_scan::routes`).
pub trait ScannerSession: Send + Sync {
    /// `PUT /v1/snapshot`, streamed: the body is read as it is sent, never
    /// buffered whole.
    fn upload_snapshot(
        &self,
        format: ArchiveFormat,
        body: Box<dyn HttpBodyStream>,
        length: Option<u64>,
    ) -> BoxFuture<'_, Result<SnapshotStats, ScannerError>>;

    /// `PUT /v1/diff`: the unified diff of what a push or pull request adds.
    fn upload_diff(&self, diff: Vec<u8>) -> BoxFuture<'_, Result<u64, ScannerError>>;

    /// `POST /v1/scan`.
    fn start<'a>(&'a self, request: &'a ScanRequest) -> BoxFuture<'a, Result<(), ScannerError>>;

    /// `GET /v1/scan`.
    fn poll(&self) -> BoxFuture<'_, Result<ScanPoll, ScannerError>>;
}
