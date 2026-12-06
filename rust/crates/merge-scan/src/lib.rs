//! WeldMerge security scanning's shared contract
//! (`weldsuite-documentation/plans/weldmerge-security-scanning.md`, ADRs
//! MERGE-007 to MERGE-010).
//!
//! Three parties speak it:
//!
//! - **The server** (`rust/modules/merge`, the `merge.scan` job) streams a
//!   repository's code into a scanner pod, posts a [`ScanRequest`], reads the
//!   pod's [`PodResults`] back and treats them as untrusted:
//!   [`results::validate`] caps, normalises and canonicalises them.
//! - **The scanner pod** (`rust/bins/weldsuite-scanner agent`, in the
//!   `weldsuite-scanner` namespace: gVisor, no egress, no credentials) runs
//!   the tools and answers [`PodResults`]. Secret values never leave it: it
//!   answers a [`fingerprint::secret_hmac`] and a [`fingerprint::secret_preview`].
//! - **`merge-vulndb`** (`weldsuite-scanner vulndb`, a Deployment with the
//!   mirrored OSV, EPSS, KEV and EUVD data) answers [`vulndb::MatchRequest`]s:
//!   purls in, advisories out. It never sees anything a repository wrote: the
//!   server sends purls from the [`sbom::CanonicalSbom`] it rebuilt itself.
//!
//! Everything here is pure (no I/O), so both binaries test it the same way.

#![cfg_attr(test, allow(clippy::assert_is_empty))]

pub mod fingerprint;
pub mod kind;
pub mod paths;
pub mod request;
pub mod results;
pub mod sbom;
pub mod tar;
pub mod vulndb;

pub use kind::{Kind, Severity};
pub use request::{ScanMode, ScanRequest};
pub use results::{PodResults, PodStatus, ValidatedResults};
pub use sbom::{CanonicalSbom, Component, Ecosystem, Scope};

/// The port the scanner agent listens on in its pod (the sandbox's agent
/// port, so the namespace's network policy reads the same).
pub const AGENT_PORT: u16 = 8080;

/// The scanner agent's routes. Every route but [`routes::HEALTH`] needs
/// `Authorization: Bearer <pod token>`; the pod knows only the token's
/// SHA-256 (`SCANNER_TOKEN_SHA256`), as a sandbox pod does
/// (`rust/crates/sandbox/src/token.rs`).
pub mod routes {
    /// `GET`: `{ ok, version, scanners }`. No token: the server polls it
    /// while the pod starts.
    pub const HEALTH: &str = "/v1/health";
    /// `PUT ?format=tar.gz|tar|zip`: the snapshot, streamed. The agent writes
    /// it to disk under the archive cap, extracts it under the extracted-bytes
    /// and file caps (no `..`, no absolute paths, no links, no devices; a
    /// single top-level folder is stripped), and answers
    /// `{ files, bytes }`; 413 over a cap, 422 for a broken archive.
    pub const SNAPSHOT: &str = "/v1/snapshot";
    /// `PUT`: a unified diff (text, at most [`super::results::MAX_DIFF_BYTES`]).
    /// The agent writes each changed file's added lines into a stub at their
    /// line numbers, for the secret scan of what a push or pull request adds.
    /// Answers `{ files }`.
    pub const DIFF: &str = "/v1/diff";
    /// `POST` a [`super::ScanRequest`]: starts the scan and answers 202 at
    /// once (409 when one ran already). `GET`: `{ state, results? }`, state
    /// `idle`, `running`, `done` or `failed`; `results` (a
    /// [`super::PodResults`]) once `done` or `failed`.
    pub const SCAN: &str = "/v1/scan";
    /// `POST { targets: ["host:port", …] }`: tries each with a short timeout
    /// and answers `{ reachable: [...] }`. A scanner pod must reach nothing
    /// (the isolation check).
    pub const PROBE: &str = "/v1/probe";
}

/// How a snapshot is packed, as a provider serves it (`?format=` on
/// [`routes::SNAPSHOT`]).
#[derive(Debug, Clone, Copy, PartialEq, Eq, serde::Serialize, serde::Deserialize)]
pub enum ArchiveFormat {
    /// GitHub's and GitLab's archives.
    #[serde(rename = "tar.gz")]
    TarGz,
    /// Bitbucket: the server's shallow fetch, re-packed as it streams.
    #[serde(rename = "tar")]
    Tar,
    /// Azure DevOps' tree zip.
    #[serde(rename = "zip")]
    Zip,
}

impl ArchiveFormat {
    pub const ALL: [Self; 3] = [Self::TarGz, Self::Tar, Self::Zip];

    /// The `?format=` value.
    pub fn as_str(self) -> &'static str {
        match self {
            Self::TarGz => "tar.gz",
            Self::Tar => "tar",
            Self::Zip => "zip",
        }
    }

    pub fn parse(value: &str) -> Option<Self> {
        Self::ALL
            .into_iter()
            .find(|format| format.as_str() == value)
    }
}

/// The environment the server gives a scanner pod.
pub mod pod_env {
    /// The SHA-256 (hex) of the pod's token.
    pub const TOKEN_SHA256: &str = "SCANNER_TOKEN_SHA256";
    /// The agent exits after this long without a request.
    pub const IDLE_TIMEOUT_SECONDS: &str = "SCANNER_IDLE_TIMEOUT_SECONDS";
    /// The snapshot caps (`MERGE_SCAN_MAX_*` on the server).
    pub const MAX_ARCHIVE_BYTES: &str = "SCANNER_MAX_ARCHIVE_BYTES";
    pub const MAX_EXTRACTED_BYTES: &str = "SCANNER_MAX_EXTRACTED_BYTES";
    pub const MAX_FILES: &str = "SCANNER_MAX_FILES";
}

/// The `/v1/scan` states.
pub mod scan_state {
    pub const IDLE: &str = "idle";
    pub const RUNNING: &str = "running";
    pub const DONE: &str = "done";
    pub const FAILED: &str = "failed";
}
