//! WeldMerge security scanning's services (ADRs MERGE-007 and MERGE-008), built
//! once per process from [`MergeSecurityConfig`] (`config.rs` reads it with
//! every other setting) and handed to the merge module as
//! [`weldsuite_merge::MergeState::security`]:
//!
//! - **the scanner pods** ([`PodScanner`]): `weldsuite_sandbox`'s scanner
//!   profile behind the module's [`Scanner`] trait. A pod per scan, in the
//!   `weldsuite-scanner` namespace, no egress, no credentials; the snapshot
//!   streams in with the outbound port's streaming body.
//! - **`merge-vulndb`** (`MERGE_VULNDB_URL`, `MERGE_VULNDB_TOKEN`), reached
//!   over a client that may call the cluster's own services (the module's
//!   `merge_http` is public-only).
//! - the private file store for the SBOMs, the install's secret-fingerprint
//!   key (`MERGE_SECRET_FINGERPRINT_KEY`) and the caps.
//!
//! Without any of it (`None`), scanning answers 503 `SCANNING_UNAVAILABLE`
//! and WeldMerge's reads keep working. With `MERGE_VULNDB_URL` but no scanner
//! the rematches still run; with a scanner but no `merge-vulndb`, scans keep
//! the inventory and say they matched nothing.

use std::sync::Arc;
use std::time::Duration;

use weldsuite_merge::security::{
    ScanPoll, Scanner, ScannerError, ScannerSession, SecurityLimits, SecurityServices,
    SnapshotStats, Vulndb,
};
use weldsuite_merge_scan::{ArchiveFormat, ScanRequest};
use weldsuite_ports::{
    BoxFuture, DynFileStore, DynFlagSource, DynJobs, HttpBodyStream, OutboundHttp, PortError,
};
use weldsuite_sandbox::config::DEFAULT_RUNTIME_CLASS;
use weldsuite_sandbox::scanner_config::positive_u64;
use weldsuite_sandbox::{
    AgentScan, KubePods, SandboxError, ScannerConfig, ScannerPod, ScannerPods,
};

/// `merge-vulndb`'s `/v1/match` runs OSV-Scanner over a snapshot: minutes at
/// the most.
const VULNDB_TIMEOUT: Duration = Duration::from_secs(300);
/// The Kubernetes API answers in seconds.
const KUBE_TIMEOUT: Duration = Duration::from_secs(30);

/// `MERGE_SCANNER_*`, `MERGE_VULNDB_*`, `MERGE_SECRET_FINGERPRINT_KEY`,
/// `MERGE_SECURITY_MAX_*` and `MERGE_SCAN_MAX_*`.
#[derive(Debug, Clone)]
pub(crate) struct MergeSecurityConfig {
    /// `None` without `MERGE_SCANNER_IMAGE`.
    pub(crate) scanner: Option<ScannerConfig>,
    /// `MERGE_VULNDB_URL`, without a trailing slash.
    pub(crate) vulndb_url: Option<String>,
    /// `MERGE_VULNDB_TOKEN`.
    pub(crate) vulndb_token: Option<String>,
    /// `MERGE_SECRET_FINGERPRINT_KEY`.
    pub(crate) secret_key: Option<String>,
    pub(crate) limits: SecurityLimits,
}

impl MergeSecurityConfig {
    pub(crate) fn from_lookup(
        lookup: &impl Fn(&str) -> Option<String>,
        problems: &mut Vec<String>,
    ) -> Self {
        let get = |name: &str| {
            lookup(name)
                .map(|v| v.trim().to_owned())
                .filter(|v| !v.is_empty())
        };
        let scanner = ScannerConfig::from_lookup(lookup, problems);
        let defaults = SecurityLimits::default();
        // The snapshot caps are read once: the scanner's when there is one.
        let caps = scanner.as_ref().map_or_else(
            || weldsuite_sandbox::SnapshotCaps::from_lookup(lookup, problems),
            |scanner| scanner.caps,
        );
        let count = |problems: &mut Vec<String>, name: &str, default: u32| -> u32 {
            let value = positive_u64(lookup, problems, name, u64::from(default));
            u32::try_from(value).unwrap_or_else(|_| {
                problems.push(format!("{name} must be at most {}", u32::MAX));
                default
            })
        };
        let limits = SecurityLimits {
            max_repositories: count(
                problems,
                "MERGE_SECURITY_MAX_REPOSITORIES",
                defaults.max_repositories,
            ),
            max_scans_per_repository_hour: count(
                problems,
                "MERGE_SECURITY_MAX_SCANS_PER_HOUR",
                defaults.max_scans_per_repository_hour,
            ),
            max_archive_bytes: caps.max_archive_bytes,
            max_extracted_bytes: caps.max_extracted_bytes,
            max_files: caps.max_files,
        };
        let vulndb_url = get("MERGE_VULNDB_URL").map(|url| url.trim_end_matches('/').to_owned());
        if let Some(url) = &vulndb_url
            && !(url.starts_with("http://") || url.starts_with("https://"))
        {
            problems.push(
                "MERGE_VULNDB_URL must be a URL (http://merge-vulndb.weldsuite-scanner.svc:8080)"
                    .to_owned(),
            );
        }
        let secret_key = get("MERGE_SECRET_FINGERPRINT_KEY");
        if secret_key.as_ref().is_some_and(|key| key.len() < 32) {
            problems.push(
                "MERGE_SECRET_FINGERPRINT_KEY must be at least 32 characters (the same on every \
                 replica; changing it changes every secret finding's fingerprint)"
                    .to_owned(),
            );
        }
        Self {
            scanner,
            vulndb_url,
            vulndb_token: get("MERGE_VULNDB_TOKEN"),
            secret_key,
            limits,
        }
    }

    /// Something to scan with or match against is configured.
    fn any(&self) -> bool {
        self.scanner.is_some() || self.vulndb_url.is_some()
    }
}

/// The scanner pods behind the module's [`Scanner`].
pub(crate) struct PodScanner {
    pods: ScannerPods,
}

impl PodScanner {
    pub(crate) fn new(pods: ScannerPods) -> Self {
        Self { pods }
    }
}

/// What the pool or a pod did, as the module's job reads it. A full pool is
/// [`ScannerError::Busy`], which makes the job wait; a pod that did not
/// start, or broke the isolation check, is `Unavailable`.
fn acquire_error(error: SandboxError) -> ScannerError {
    match error {
        SandboxError::WorkspaceLimit(_) | SandboxError::InstallLimit(_) => ScannerError::Busy,
        SandboxError::NotIsolated(reached) => ScannerError::Unavailable(format!(
            "the scanner pod reached {}: the scanner namespace's NetworkPolicy is not enforced",
            reached.join(", ")
        )),
        other => ScannerError::Unavailable(other.to_string()),
    }
}

/// What a call on a running pod answered: the agent's 413 and 422 keep
/// their meaning.
fn session_error(error: SandboxError) -> ScannerError {
    match error {
        SandboxError::Agent(413, message) => ScannerError::TooLarge(message),
        SandboxError::Agent(422, message) => ScannerError::BadArchive(message),
        other => ScannerError::Failed(other.to_string()),
    }
}

impl Scanner for PodScanner {
    fn acquire<'a>(
        &'a self,
        workspace_id: &'a str,
        scan_id: &'a str,
    ) -> BoxFuture<'a, Result<Arc<dyn ScannerSession>, ScannerError>> {
        Box::pin(async move {
            let pod = self
                .pods
                .acquire(workspace_id, scan_id)
                .await
                .map_err(acquire_error)?;
            Ok(Arc::new(PodSession { pod }) as Arc<dyn ScannerSession>)
        })
    }

    fn release<'a>(&'a self, scan_id: &'a str) -> BoxFuture<'a, Result<(), ScannerError>> {
        Box::pin(async move {
            self.pods
                .release(scan_id)
                .await
                .map_err(|error| ScannerError::Failed(error.to_string()))
        })
    }

    fn image_version(&self) -> Option<String> {
        Some(self.pods.config().image_version())
    }
}

/// One pod's agent.
struct PodSession {
    pod: ScannerPod,
}

impl ScannerSession for PodSession {
    fn upload_snapshot(
        &self,
        format: ArchiveFormat,
        body: Box<dyn HttpBodyStream>,
        length: Option<u64>,
    ) -> BoxFuture<'_, Result<SnapshotStats, ScannerError>> {
        Box::pin(async move {
            let (files, bytes) = self
                .pod
                .agent
                .upload_snapshot(format, body, length)
                .await
                .map_err(session_error)?;
            Ok(SnapshotStats { files, bytes })
        })
    }

    fn upload_diff(&self, diff: Vec<u8>) -> BoxFuture<'_, Result<u64, ScannerError>> {
        Box::pin(async move {
            self.pod
                .agent
                .upload_diff(diff)
                .await
                .map_err(session_error)
        })
    }

    fn start<'a>(&'a self, request: &'a ScanRequest) -> BoxFuture<'a, Result<(), ScannerError>> {
        Box::pin(async move { self.pod.agent.start(request).await.map_err(session_error) })
    }

    fn poll(&self) -> BoxFuture<'_, Result<ScanPoll, ScannerError>> {
        Box::pin(async move {
            Ok(match self.pod.agent.poll().await.map_err(session_error)? {
                AgentScan::Idle => ScanPoll::Idle,
                AgentScan::Running => ScanPoll::Running,
                AgentScan::Finished(raw) => ScanPoll::Finished(raw),
            })
        })
    }
}

/// The scanner pods of this process: the Kubernetes API for the scanner
/// namespace (with the pod's own service-account token, which the chart
/// mounts only with `scanner.enabled`) and a client for the agents in the
/// pods.
pub(crate) fn scanner_pods(config: &ScannerConfig) -> Result<ScannerPods, PortError> {
    let http = weldsuite_sandbox::kube::http_client(&config.kube_ca_file, KUBE_TIMEOUT)
        .map_err(PortError::backend)?;
    let pods = KubePods::new(
        http,
        config.kube_api_url.clone(),
        config.namespace.clone(),
        weldsuite_sandbox::kube::Token::File(config.kube_token_file.clone()),
    );
    // A snapshot streams in for as long as the pod lives at the most; the
    // crate cuts every other call shorter.
    let agents = weldsuite_adapters_oss::ReqwestOutbound::without_redirects(config.max_lifetime)?;
    if !config.require_isolation {
        tracing::warn!(
            "MERGE_SCANNER_REQUIRE_ISOLATION=false: scanner pods are handed out without checking \
             their network isolation; only for a development cluster"
        );
    }
    if config.runtime_class.as_deref() != Some(DEFAULT_RUNTIME_CLASS) {
        tracing::warn!(
            runtime_class = config.runtime_class.as_deref().unwrap_or("(none)"),
            "the scanner pods do not run under gVisor"
        );
    }
    tracing::info!(
        namespace = %config.namespace,
        image = %config.image,
        max_per_workspace = config.max_per_workspace,
        max_total = config.max_total,
        "WeldMerge scanner pods on"
    );
    Ok(ScannerPods::new(
        config.clone(),
        Arc::new(pods),
        OutboundHttp(Arc::new(agents)),
    ))
}

/// The client for `merge-vulndb`: a plain one, since the service is in the
/// cluster (the module's own client reaches public addresses only).
pub(crate) fn vulndb_http() -> Result<OutboundHttp, PortError> {
    Ok(OutboundHttp(Arc::new(
        weldsuite_adapters_oss::ReqwestOutbound::without_redirects(VULNDB_TIMEOUT)?,
    )))
}

/// The module's [`SecurityServices`]; `None` when neither a scanner nor
/// `merge-vulndb` is configured.
pub(crate) fn build(
    config: &MergeSecurityConfig,
    jobs: Arc<dyn DynJobs>,
    files: Option<Arc<dyn DynFileStore>>,
    flags: Arc<dyn DynFlagSource>,
) -> Result<Option<SecurityServices>, PortError> {
    if !config.any() {
        tracing::info!(
            "MERGE_SCANNER_IMAGE and MERGE_VULNDB_URL are not set: WeldMerge has no security scanning"
        );
        return Ok(None);
    }
    let scanner = config
        .scanner
        .as_ref()
        .map(|scanner| {
            scanner_pods(scanner).map(|pods| Arc::new(PodScanner::new(pods)) as Arc<dyn Scanner>)
        })
        .transpose()?;
    let vulndb = if let Some(url) = &config.vulndb_url {
        Some(Vulndb {
            url: url.clone(),
            token: config.vulndb_token.clone(),
            http: vulndb_http()?,
        })
    } else {
        tracing::warn!(
            "MERGE_VULNDB_URL is not set: scans keep the inventory and match no advisories"
        );
        None
    };
    if config.secret_key.is_none() {
        tracing::warn!("MERGE_SECRET_FINGERPRINT_KEY is not set: secret scanning is off");
    }
    if files.is_none() {
        tracing::warn!("S3_ENDPOINT is not set: scans cannot keep their SBOMs");
    }
    Ok(Some(SecurityServices {
        jobs,
        flags,
        scanner,
        vulndb,
        files,
        secret_key: config.secret_key.clone(),
        limits: config.limits,
    }))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn read(vars: &[(&str, &str)]) -> (MergeSecurityConfig, Vec<String>) {
        let mut problems = Vec::new();
        let lookup = |name: &str| {
            vars.iter()
                .find(|(key, _)| *key == name)
                .map(|(_, value)| (*value).to_owned())
        };
        let config = MergeSecurityConfig::from_lookup(&lookup, &mut problems);
        (config, problems)
    }

    #[test]
    fn nothing_configured_is_off_with_the_plans_limits() {
        let (config, problems) = read(&[]);
        assert_eq!(problems.len(), 0, "{problems:?}");
        assert!(!config.any());
        assert_eq!(config.limits, SecurityLimits::default());
    }

    #[test]
    fn reads_the_limits_the_vulndb_and_the_key() {
        let (config, problems) = read(&[
            ("MERGE_SECURITY_MAX_REPOSITORIES", "10"),
            ("MERGE_SECURITY_MAX_SCANS_PER_HOUR", "5"),
            ("MERGE_SCAN_MAX_ARCHIVE_BYTES", "1000"),
            ("MERGE_SCAN_MAX_EXTRACTED_BYTES", "2000"),
            ("MERGE_SCAN_MAX_FILES", "30"),
            (
                "MERGE_VULNDB_URL",
                "http://merge-vulndb.weldsuite-scanner.svc:8080/",
            ),
            ("MERGE_VULNDB_TOKEN", "t"),
            (
                "MERGE_SECRET_FINGERPRINT_KEY",
                "abcdefghijklmnopqrstuvwxyz0123456789",
            ),
        ]);
        assert_eq!(problems.len(), 0, "{problems:?}");
        assert!(config.any());
        assert_eq!(config.limits.max_repositories, 10);
        assert_eq!(config.limits.max_scans_per_repository_hour, 5);
        assert_eq!(config.limits.max_archive_bytes, 1000);
        assert_eq!(config.limits.max_extracted_bytes, 2000);
        assert_eq!(config.limits.max_files, 30);
        assert_eq!(
            config.vulndb_url.as_deref(),
            Some("http://merge-vulndb.weldsuite-scanner.svc:8080")
        );
        assert_eq!(config.vulndb_token.as_deref(), Some("t"));
    }

    #[test]
    fn the_scanners_caps_are_the_limits() {
        let (config, problems) = read(&[
            ("MERGE_SCANNER_IMAGE", "scanner@sha256:abcd"),
            (
                "MERGE_SCANNER_TOKEN_SECRET",
                "abcdefghijklmnopqrstuvwxyz0123456789",
            ),
            ("KUBERNETES_SERVICE_HOST", "10.96.0.1"),
            ("MERGE_SCAN_MAX_FILES", "77"),
        ]);
        assert_eq!(problems.len(), 0, "{problems:?}");
        let scanner = config.scanner.as_ref().expect("scanner");
        assert_eq!(scanner.caps.max_files, 77);
        assert_eq!(config.limits.max_files, 77);
    }

    #[test]
    fn wrong_settings_are_problems() {
        let (_, problems) = read(&[
            ("MERGE_SECURITY_MAX_REPOSITORIES", "0"),
            ("MERGE_SECURITY_MAX_SCANS_PER_HOUR", "99999999999"),
            ("MERGE_SCAN_MAX_FILES", "many"),
            ("MERGE_VULNDB_URL", "merge-vulndb"),
            ("MERGE_SECRET_FINGERPRINT_KEY", "short"),
        ]);
        assert_eq!(problems.len(), 5, "{problems:?}");
    }

    #[test]
    fn errors_keep_their_meaning_for_the_job() {
        assert_eq!(
            acquire_error(SandboxError::WorkspaceLimit(2)),
            ScannerError::Busy
        );
        assert_eq!(
            acquire_error(SandboxError::InstallLimit(8)),
            ScannerError::Busy
        );
        assert!(matches!(
            acquire_error(SandboxError::NotIsolated(vec!["1.1.1.1:443".to_owned()])),
            ScannerError::Unavailable(message) if message.contains("1.1.1.1:443")
        ));
        assert!(matches!(
            acquire_error(SandboxError::StartFailed("ImagePullBackOff".to_owned())),
            ScannerError::Unavailable(_)
        ));
        assert_eq!(
            session_error(SandboxError::Agent(413, "over".to_owned())),
            ScannerError::TooLarge("over".to_owned())
        );
        assert_eq!(
            session_error(SandboxError::Agent(422, "bad".to_owned())),
            ScannerError::BadArchive("bad".to_owned())
        );
        assert!(matches!(
            session_error(SandboxError::Timeout("x")),
            ScannerError::Failed(_)
        ));
    }
}
