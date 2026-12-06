//! The vocabulary the security parts share: triggers and statuses as the
//! `merge_scans` row stores them, the `merge.scan` job's payload, a scan
//! order, and the shape of a pull request scan's `introduced` items (what
//! the PR report and the inbox read).

use serde::{Deserialize, Serialize};

/// The `merge.scan` job (Restate in production, in process elsewhere).
pub const SCAN_JOB: &str = "merge.scan";
/// The `merge.rematch` job: one workspace's stored SBOMs against a newer
/// `merge-vulndb` snapshot, no pod.
pub const REMATCH_JOB: &str = "merge.rematch";

/// `merge_scans.trigger`.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum ScanTrigger {
    /// Scanning turned on for a repository: full scan of the default branch.
    Enabled,
    /// A push to the default branch: full scan of the new head, and the
    /// pushed commits' diff for secrets.
    Push,
    /// Opened, reopened, ready for review, or a new head sha.
    PullRequest,
    /// *Scan now*.
    Manual,
    /// The stored SBOMs against a newer `merge-vulndb` snapshot (no pod).
    Rematch,
    /// The scanner image changed since the last full scan.
    Rescan,
}

impl ScanTrigger {
    pub const ALL: [Self; 6] = [
        Self::Enabled,
        Self::Push,
        Self::PullRequest,
        Self::Manual,
        Self::Rematch,
        Self::Rescan,
    ];

    pub fn as_str(self) -> &'static str {
        match self {
            Self::Enabled => "enabled",
            Self::Push => "push",
            Self::PullRequest => "pull_request",
            Self::Manual => "manual",
            Self::Rematch => "rematch",
            Self::Rescan => "rescan",
        }
    }

    pub fn parse(value: &str) -> Option<Self> {
        Self::ALL
            .into_iter()
            .find(|trigger| trigger.as_str() == value)
    }

    /// Whether the scan covers the default branch as a whole, so a finding it
    /// no longer sees is `fixed`.
    pub fn is_full_default_branch(self) -> bool {
        matches!(
            self,
            Self::Enabled | Self::Push | Self::Manual | Self::Rescan
        )
    }
}

/// `merge_scans.status`.
pub mod scan_status {
    pub const QUEUED: &str = "queued";
    pub const RUNNING: &str = "running";
    pub const SUCCEEDED: &str = "succeeded";
    /// Some scanner steps failed; what ran is kept.
    pub const PARTIAL: &str = "partial";
    pub const FAILED: &str = "failed";
    /// Scanning was off by the time it ran, or a newer push superseded it.
    pub const SKIPPED: &str = "skipped";
    pub const CANCELED: &str = "canceled";

    /// The statuses a scan ends in.
    pub const FINISHED: [&str; 5] = [SUCCEEDED, PARTIAL, FAILED, SKIPPED, CANCELED];
}

/// `merge_scans.mode`.
pub mod scan_mode {
    pub const FULL: &str = "full";
    /// Too large to snapshot: manifests and lockfiles only (SCA, licences).
    pub const MANIFESTS_ONLY: &str = "manifests_only";
    pub const REMATCH: &str = "rematch";
}

/// `merge_scans.conclusion` (a pull request scan's check).
pub mod conclusion {
    pub const SUCCESS: &str = "success";
    pub const FAILURE: &str = "failure";
    /// The scan errored (and `fail_on_error` is off).
    pub const NEUTRAL: &str = "neutral";
}

/// `merge_findings.status`.
pub mod finding_status {
    pub const OPEN: &str = "open";
    pub const FIXED: &str = "fixed";
    pub const DISMISSED: &str = "dismissed";
}

/// `merge_findings.resolution`, for a dismissal.
pub mod resolution {
    pub const FALSE_POSITIVE: &str = "false_positive";
    pub const ACCEPTED_RISK: &str = "accepted_risk";
    /// Exported as VEX `not_affected`.
    pub const NOT_AFFECTED: &str = "not_affected";
    pub const WONT_FIX: &str = "wont_fix";
    /// A secret that was rotated.
    pub const REVOKED: &str = "revoked";

    pub const ALL: [&str; 5] = [
        FALSE_POSITIVE,
        ACCEPTED_RISK,
        NOT_AFFECTED,
        WONT_FIX,
        REVOKED,
    ];
}

/// The `merge.scan` job's payload: the job reads everything else from the
/// scan row, so a replay sees what the row says now.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ScanJobPayload {
    /// `workspaces.id`.
    pub workspace_id: String,
    pub scan_id: String,
}

/// The `merge.rematch` job's payload.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RematchJobPayload {
    pub workspace_id: String,
    /// The `merge-vulndb` snapshot the sweep saw (part of the job key).
    pub vulndb_version: String,
}

/// The job key: one run per repository, commit and trigger
/// (`merge.scan:<repository>:<sha>:<trigger>`); a scan whose commit is
/// resolved in the job uses its scan id instead of the sha.
pub fn scan_job_key(repository_id: &str, sha_or_scan: &str, trigger: ScanTrigger) -> String {
    format!(
        "{SCAN_JOB}:{repository_id}:{sha_or_scan}:{}",
        trigger.as_str()
    )
}

/// One item of `merge_scans.introduced`: a finding a pull request brings in
/// (in the head, not in the baseline). Capped at [`MAX_INTRODUCED`]. They
/// become findings only once the PR merges and the default branch is
/// scanned. Never a secret value: secrets carry their preview at most.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct IntroducedFinding {
    /// `dependency`, `secret`, `code`, `config` or `licence`.
    pub kind: String,
    pub severity: String,
    pub fingerprint: String,
    pub rule_id: String,
    pub title: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub file_path: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub start_line: Option<i32>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub end_line: Option<i32>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub package_name: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub installed_version: Option<String>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub fixed_versions: Vec<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub licence: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub secret_preview: Option<String>,
    #[serde(default)]
    pub known_exploited: bool,
    /// The version came from a range (no lockfile): capped at `medium` for
    /// the check.
    #[serde(default)]
    pub from_range: bool,
    /// A development-only dependency.
    #[serde(default)]
    pub development: bool,
}

/// `merge_scans.introduced` holds at most this many items.
pub const MAX_INTRODUCED: usize = 500;

/// A scan to start ([`super::scans::enqueue`]).
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ScanOrder {
    pub repository_id: String,
    pub trigger: ScanTrigger,
    pub pull_request_id: Option<String>,
    /// The branch (`main`; a PR's head branch).
    pub git_ref: Option<String>,
    /// `None`: the job resolves the branch head itself.
    pub commit_sha: Option<String>,
    /// A push's `before`, a PR's base sha.
    pub base_sha: Option<String>,
    pub requested_by_user_id: Option<String>,
}

/// What [`super::scans::enqueue`] did.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Enqueued {
    /// A new scan row, its job started.
    Started(String),
    /// The same repository, commit and trigger already has a scan.
    Duplicate(String),
    /// Nothing started, and why (`scanning_off`, `rate_limited`,
    /// `unavailable`, `pr_scans_off`, `fork_off`, …).
    Skipped(&'static str),
}
