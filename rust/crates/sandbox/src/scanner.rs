//! WeldMerge's scanner pods (ADR MERGE-007): one pod per scan, in the
//! `weldsuite-scanner` namespace, driven by the scanner agent in the scanner
//! image (`weldsuite-scanner agent`, [`weldsuite_merge_scan::routes`]).
//!
//! The profile is the sandbox's ([`crate::kube::build_pod`], the isolation
//! gate and the janitor's sweep are shared) with these differences:
//!
//! - **No egress, no credentials.** The namespace's network policy has no
//!   egress rule, not even DNS, and the server never gives a pod a token for
//!   anything: it downloads the code itself and streams it in
//!   ([`ScannerAgent::upload_snapshot`]).
//! - **One pod per scan id** ([`pod_name`]), counted by label against the
//!   per-workspace and install caps; a full pool is [`SandboxError::WorkspaceLimit`]
//!   or [`SandboxError::InstallLimit`] and the job waits and retries.
//! - **The isolation probe expects nothing reachable** ([`ScannerAgent::probe`]
//!   on `/v1/probe`): not the Kubernetes API, not a resolver, not the public
//!   internet. Without gVisor the check still runs, and a pod that reaches
//!   anything is deleted; `MERGE_SCANNER_REQUIRE_ISOLATION=false` waives it on
//!   a development cluster.
//! - **A hostile pod.** What it answers is capped and treated as untrusted.

use std::collections::{BTreeMap, HashMap};
use std::sync::{Arc, Mutex};
use std::time::Duration;

use serde_json::{Value, json};
use sha2::{Digest, Sha256};
use time::OffsetDateTime;
use tokio::time::Instant;
use weldsuite_merge_scan::{ArchiveFormat, ScanRequest, pod_env, results, routes};
use weldsuite_ports::{HttpBodyStream, HttpRequest, OutboundHttp, PortError};

use crate::error::SandboxError;
use crate::kube::{
    LABEL_MANAGED_BY, LABEL_NAME, MANAGER, PodApi, PodInfo, PodProfile, build_pod, expires_at,
};
use crate::pool::{IsolationGate, sweep};
use crate::scanner_config::{NO_DNS, ScannerConfig, quantity_bytes};
use crate::service::CleanupReport;
use crate::token::{scanner_token, token_digest};

/// The `app.kubernetes.io/name` of every scanner pod.
pub const NAME: &str = "weldsuite-scanner";
/// A scanner pod's workspace label (a hash of the workspace id).
pub const LABEL_WORKSPACE: &str = "weldsuite.org/scan-workspace";
/// A scanner pod's scan label (a hash of the scan id).
pub const LABEL_SCAN: &str = "weldsuite.org/scan";

/// How long a deleted pod may take to go.
const GONE_WITHIN: Duration = Duration::from_secs(30);
/// What a small call's answer may weigh.
const SMALL_ANSWER: usize = 1024 * 1024;
/// `GET /v1/scan` carries the results file inside a small envelope.
const POLL_ANSWER: usize = results::MAX_RESULTS_BYTES + 64 * 1024;

fn digest(parts: &[&str]) -> String {
    let mut hasher = Sha256::new();
    for part in parts {
        hasher.update(part.as_bytes());
        hasher.update([0]);
    }
    hex::encode(hasher.finalize())
}

/// The pod of a scan: the same on every replica, so a retried attempt finds
/// the pod of the one before and two replicas starting it at once get one.
pub fn pod_name(scan_id: &str) -> String {
    format!("scn-{}", &digest(&["scan", scan_id])[..40])
}

fn workspace_label(workspace_id: &str) -> String {
    digest(&["workspace", workspace_id])[..40].to_owned()
}

/// Selects every scanner pod this install manages.
pub fn all_selector() -> String {
    format!("{LABEL_NAME}={NAME},{LABEL_MANAGED_BY}={MANAGER}")
}

/// The pod a scan runs as. The namespace's admission policy checks the same
/// fields (`rust/deploy/helm/weldsuite/templates/scanner.yaml`): keep them in
/// step.
pub fn scanner_pod_manifest(
    config: &ScannerConfig,
    workspace_id: &str,
    scan_id: &str,
    token_digest: &str,
    now: OffsetDateTime,
) -> Value {
    let labels = BTreeMap::from([
        (LABEL_NAME.to_owned(), NAME.to_owned()),
        (LABEL_MANAGED_BY.to_owned(), MANAGER.to_owned()),
        (LABEL_WORKSPACE.to_owned(), workspace_label(workspace_id)),
        (
            LABEL_SCAN.to_owned(),
            digest(&["label", scan_id])[..40].to_owned(),
        ),
    ]);
    let annotations = BTreeMap::from([
        (
            "weldsuite.org/workspace-id".to_owned(),
            workspace_id.to_owned(),
        ),
        ("weldsuite.org/scan-id".to_owned(), scan_id.to_owned()),
        (
            "weldsuite.org/expires-at".to_owned(),
            expires_at(now, config.max_lifetime),
        ),
    ]);
    // /scratch holds the snapshot and the tools' work, /tmp and the home
    // directory their caches; each counts toward the pod's ephemeral storage.
    let scratch = quantity_bytes(&config.limits.disk).unwrap_or(8 << 30);
    let ephemeral = (scratch + (1 << 30) + (512 << 20) + (256 << 20)).to_string();
    build_pod(&PodProfile {
        name: pod_name(scan_id),
        namespace: &config.namespace,
        image: &config.image,
        container: "scanner",
        env: vec![
            (pod_env::TOKEN_SHA256, token_digest.to_owned()),
            (
                pod_env::IDLE_TIMEOUT_SECONDS,
                config.idle_timeout.as_secs().to_string(),
            ),
            (
                pod_env::MAX_ARCHIVE_BYTES,
                config.caps.max_archive_bytes.to_string(),
            ),
            (
                pod_env::MAX_EXTRACTED_BYTES,
                config.caps.max_extracted_bytes.to_string(),
            ),
            (pod_env::MAX_FILES, config.caps.max_files.to_string()),
            ("HOME", "/home/scanner".to_owned()),
            ("TMPDIR", "/tmp".to_owned()),
        ],
        labels,
        annotations,
        cpu: &config.limits.cpu,
        cpu_request: &config.limits.cpu_request,
        memory: &config.limits.memory,
        ephemeral_request: "256Mi",
        ephemeral_limit: &ephemeral,
        lifetime: config.max_lifetime,
        dns: &[NO_DNS.to_owned()],
        volumes: vec![
            (
                "scratch",
                "/scratch",
                json!({ "emptyDir": { "sizeLimit": config.limits.disk } }),
            ),
            (
                "home",
                "/home/scanner",
                json!({ "emptyDir": { "sizeLimit": "512Mi" } }),
            ),
            ("tmp", "/tmp", json!({ "emptyDir": { "sizeLimit": "1Gi" } })),
        ],
        runtime_class: config.runtime_class.as_deref(),
        node_selector: &config.node_selector,
        tolerations: &config.tolerations,
        image_pull_secret: config.image_pull_secret.as_deref(),
    })
}

/// What `GET /v1/scan` answered.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum AgentScan {
    Idle,
    Running,
    /// `done` or `failed`: the pod's results file, raw and untrusted.
    Finished(Vec<u8>),
}

/// One scanner pod's agent.
#[derive(Clone)]
pub struct ScannerAgent {
    http: OutboundHttp,
    base: String,
    token: String,
    /// How long a snapshot may take to stream in.
    upload_timeout: Duration,
}

impl std::fmt::Debug for ScannerAgent {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("ScannerAgent")
            .field("base", &self.base)
            .finish_non_exhaustive()
    }
}

/// The longest refusal kept from the agent, in characters.
const MAX_REFUSAL: usize = 300;

/// The agent's `{ "error": { "code", "message" } }` (a plain string is read
/// too), cut to [`MAX_REFUSAL`] characters because the pod is not trusted, or
/// a generic sentence.
fn refusal(status: u16, body: &[u8]) -> SandboxError {
    let message = serde_json::from_slice::<Value>(body)
        .ok()
        .and_then(|body| {
            let error = body.get("error")?;
            error
                .get("message")
                .unwrap_or(error)
                .as_str()
                .map(|message| message.chars().take(MAX_REFUSAL).collect())
        })
        .unwrap_or_else(|| format!("The scanner answered {status}."));
    SandboxError::Agent(status, message)
}

fn unreachable(error: &PortError) -> SandboxError {
    SandboxError::Unreachable(format!("scanner agent: {error}"))
}

impl ScannerAgent {
    pub fn new(
        http: OutboundHttp,
        base: impl Into<String>,
        token: impl Into<String>,
        upload_timeout: Duration,
    ) -> Self {
        Self {
            http,
            base: base.into(),
            token: token.into(),
            upload_timeout,
        }
    }

    pub fn base(&self) -> &str {
        &self.base
    }

    fn request(&self, method: &str, path: &str) -> HttpRequest {
        HttpRequest::empty(method, format!("{}{path}", self.base))
            .header("Authorization", format!("Bearer {}", self.token))
            .header("Accept", "application/json")
    }

    /// Sends `request` and reads at most `cap` bytes of the answer: the pod
    /// is hostile, so what it sends back is never read without a limit.
    async fn call(
        &self,
        request: HttpRequest,
        timeout: Duration,
        cap: usize,
    ) -> Result<(u16, Vec<u8>), SandboxError> {
        let work = async {
            let mut answer = self
                .http
                .send_streaming(request)
                .await
                .map_err(|error| unreachable(&error))?;
            let status = answer.status;
            let mut body = Vec::new();
            while let Some(chunk) = answer
                .body
                .next_chunk()
                .await
                .map_err(|error| unreachable(&error))?
            {
                if body.len() + chunk.len() > cap {
                    return Err(SandboxError::Agent(
                        502,
                        "The scanner's answer was too large.".to_owned(),
                    ));
                }
                body.extend_from_slice(&chunk);
            }
            Ok((status, body))
        };
        tokio::time::timeout(timeout, work)
            .await
            .map_err(|_| SandboxError::Timeout("the scanner did not answer"))?
    }

    async fn json(
        &self,
        request: HttpRequest,
        timeout: Duration,
        cap: usize,
    ) -> Result<Value, SandboxError> {
        let (status, body) = self.call(request, timeout, cap).await?;
        if (200..300).contains(&status) {
            Ok(serde_json::from_slice(&body).unwrap_or(Value::Null))
        } else {
            Err(refusal(status, &body))
        }
    }

    /// `GET /v1/health`: whether the agent answers.
    pub async fn health(&self) -> Result<Value, SandboxError> {
        self.json(
            self.request("GET", routes::HEALTH),
            Duration::from_secs(3),
            SMALL_ANSWER,
        )
        .await
    }

    /// `POST /v1/probe`: which of `targets` (`host:port`) the pod reaches.
    pub async fn probe(&self, targets: &[String]) -> Result<Vec<String>, SandboxError> {
        let request = HttpRequest::json(
            "POST",
            format!("{}{}", self.base, routes::PROBE),
            &json!({ "targets": targets }),
        )
        .header("Authorization", format!("Bearer {}", self.token))
        .header("Accept", "application/json");
        let answer = self
            .json(request, Duration::from_secs(20), SMALL_ANSWER)
            .await?;
        Ok(answer
            .get("reachable")
            .and_then(Value::as_array)
            .map(|list| {
                list.iter()
                    .filter_map(Value::as_str)
                    .map(str::to_owned)
                    .collect()
            })
            .unwrap_or_default())
    }

    /// `PUT /v1/snapshot?format=`: streams the archive in as it is read,
    /// never held whole. Answers the files and bytes the agent extracted;
    /// 413 (over a cap) and 422 (a broken archive) come back as
    /// [`SandboxError::Agent`] with that status.
    pub async fn upload_snapshot(
        &self,
        format: ArchiveFormat,
        body: Box<dyn HttpBodyStream>,
        length: Option<u64>,
    ) -> Result<(u64, u64), SandboxError> {
        let request = self
            .request(
                "PUT",
                &format!("{}?format={}", routes::SNAPSHOT, format.as_str()),
            )
            .header("Content-Type", "application/octet-stream");
        let answer = tokio::time::timeout(
            self.upload_timeout,
            self.http.send_body_stream(request, body, length),
        )
        .await
        .map_err(|_| SandboxError::Timeout("streaming the snapshot into the scanner"))?
        .map_err(|error| unreachable(&error))?;
        if !answer.ok() {
            return Err(refusal(answer.status, &answer.body));
        }
        let answer = answer.json();
        Ok((
            answer.get("files").and_then(Value::as_u64).unwrap_or(0),
            answer.get("bytes").and_then(Value::as_u64).unwrap_or(0),
        ))
    }

    /// `PUT /v1/diff`: the unified diff of what a push or pull request adds.
    /// Answers the files the agent wrote stubs for.
    pub async fn upload_diff(&self, diff: Vec<u8>) -> Result<u64, SandboxError> {
        let mut request = self
            .request("PUT", routes::DIFF)
            .header("Content-Type", "text/plain");
        request.body = Some(diff);
        let answer = self
            .json(request, Duration::from_secs(120), SMALL_ANSWER)
            .await?;
        Ok(answer.get("files").and_then(Value::as_u64).unwrap_or(0))
    }

    /// `POST /v1/scan`: starts the scan; the agent answers 202 at once.
    pub async fn start(&self, request: &ScanRequest) -> Result<(), SandboxError> {
        let body = serde_json::to_value(request)
            .map_err(|error| SandboxError::Invalid(format!("the scan request: {error}")))?;
        let request = HttpRequest::json("POST", format!("{}{}", self.base, routes::SCAN), &body)
            .header("Authorization", format!("Bearer {}", self.token))
            .header("Accept", "application/json");
        self.json(request, Duration::from_secs(30), SMALL_ANSWER)
            .await
            .map(|_| ())
    }

    /// `GET /v1/scan`.
    pub async fn poll(&self) -> Result<AgentScan, SandboxError> {
        let answer = self
            .json(
                self.request("GET", routes::SCAN),
                Duration::from_secs(30),
                POLL_ANSWER,
            )
            .await?;
        match answer.get("state").and_then(Value::as_str) {
            Some(weldsuite_merge_scan::scan_state::IDLE) => Ok(AgentScan::Idle),
            Some(weldsuite_merge_scan::scan_state::RUNNING) => Ok(AgentScan::Running),
            Some(
                weldsuite_merge_scan::scan_state::DONE | weldsuite_merge_scan::scan_state::FAILED,
            ) => match answer.get("results") {
                Some(results) if !results.is_null() => serde_json::to_vec(results)
                    .map(AgentScan::Finished)
                    .map_err(|error| SandboxError::Agent(502, error.to_string())),
                _ => Err(SandboxError::Agent(
                    502,
                    "The scanner finished without results.".to_owned(),
                )),
            },
            _ => Err(SandboxError::Agent(
                502,
                "The scanner answered an unknown state.".to_owned(),
            )),
        }
    }
}

/// A running scanner pod: its name and the agent in it.
#[derive(Debug, Clone)]
pub struct ScannerPod {
    pub name: String,
    pub agent: ScannerAgent,
}

struct Inner {
    config: ScannerConfig,
    pods: Arc<dyn PodApi>,
    agent_http: OutboundHttp,
    isolation: IsolationGate,
    /// One start at a time per pod in this process.
    starting: Mutex<HashMap<String, Arc<tokio::sync::Mutex<()>>>>,
    poll: Duration,
}

/// The install's scanner pods. Cheap to clone.
#[derive(Clone)]
pub struct ScannerPods {
    inner: Arc<Inner>,
}

impl std::fmt::Debug for ScannerPods {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("ScannerPods")
            .field("namespace", &self.inner.config.namespace)
            .finish_non_exhaustive()
    }
}

impl ScannerPods {
    /// The service: `pods` for the Kubernetes API (the scanner namespace),
    /// `agent_http` to reach the agents in the pods.
    pub fn new(config: ScannerConfig, pods: Arc<dyn PodApi>, agent_http: OutboundHttp) -> Self {
        Self {
            inner: Arc::new(Inner {
                config,
                pods,
                agent_http,
                isolation: IsolationGate::new(),
                starting: Mutex::default(),
                poll: Duration::from_millis(500),
            }),
        }
    }

    /// The same service polling every `poll` (tests).
    #[must_use]
    pub fn with_poll_interval(self, poll: Duration) -> Self {
        let shared = &self.inner;
        Self {
            inner: Arc::new(Inner {
                config: shared.config.clone(),
                pods: Arc::clone(&shared.pods),
                agent_http: shared.agent_http.clone(),
                isolation: IsolationGate::new(),
                starting: Mutex::default(),
                poll,
            }),
        }
    }

    pub fn config(&self) -> &ScannerConfig {
        &self.inner.config
    }

    fn handle(&self, pod: &PodInfo) -> Option<ScannerPod> {
        let base = pod.agent_url()?;
        Some(ScannerPod {
            name: pod.name.clone(),
            agent: ScannerAgent::new(
                self.inner.agent_http.clone(),
                base,
                scanner_token(&self.inner.config.token_secret, &pod.name),
                self.inner.config.max_lifetime,
            ),
        })
    }

    fn start_lock(&self, name: &str) -> Arc<tokio::sync::Mutex<()>> {
        let mut starting = self
            .inner
            .starting
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner);
        if starting.len() > 1024 {
            starting.retain(|_, lock| Arc::strong_count(lock) > 1);
        }
        Arc::clone(starting.entry(name.to_owned()).or_default())
    }

    /// A ready pod for `scan_id`, started when it has none, within the
    /// workspace's and the install's caps.
    ///
    /// # Errors
    ///
    /// [`SandboxError::NotIsolated`] while the isolation check fails,
    /// [`SandboxError::WorkspaceLimit`] and [`SandboxError::InstallLimit`]
    /// when the pool is full, and the API's or the pod's failures.
    pub async fn acquire(
        &self,
        workspace_id: &str,
        scan_id: &str,
    ) -> Result<ScannerPod, SandboxError> {
        if let Some(reached) = self.inner.isolation.refused() {
            return Err(SandboxError::NotIsolated(reached));
        }
        let name = pod_name(scan_id);
        let lock = self.start_lock(&name);
        let _started = lock.lock().await;
        let pod = match self.inner.pods.get(&name).await? {
            Some(pod) if pod.ready() => pod,
            Some(pod) if pod.finished() || pod.deleting => {
                if !pod.deleting {
                    self.inner.pods.delete(&name).await?;
                }
                self.wait_gone(&name).await?;
                self.start(workspace_id, scan_id).await?
            }
            Some(_) => self.wait_ready(&name).await?,
            None => self.start(workspace_id, scan_id).await?,
        };
        let scanner = self
            .handle(&pod)
            .ok_or_else(|| SandboxError::StartFailed("the pod has no address".to_owned()))?;
        self.wait_agent(&scanner).await?;
        self.ensure_isolated(&scanner).await?;
        Ok(scanner)
    }

    /// Deletes `scan_id`'s pod, if any (a scan that ended, also after a
    /// failure). Idempotent.
    pub async fn release(&self, scan_id: &str) -> Result<(), SandboxError> {
        self.inner.pods.delete(&pod_name(scan_id)).await
    }

    /// Every scanner pod of the install (`weldsuite doctor`: the API and the
    /// service account's rights answer; the pool's gauge).
    pub async fn pods(&self) -> Result<Vec<PodInfo>, SandboxError> {
        self.inner.pods.list(&all_selector()).await
    }

    /// The pods running now, not on their way out.
    pub async fn running(&self) -> Result<usize, SandboxError> {
        Ok(self
            .pods()
            .await?
            .iter()
            .filter(|pod| !pod.finished() && !pod.deleting)
            .count())
    }

    async fn start(&self, workspace_id: &str, scan_id: &str) -> Result<PodInfo, SandboxError> {
        let config = &self.inner.config;
        let pods = self.inner.pods.list(&all_selector()).await?;
        let active: Vec<&PodInfo> = pods
            .iter()
            .filter(|p| !p.finished() && !p.deleting)
            .collect();
        let workspace = workspace_label(workspace_id);
        let mine = active
            .iter()
            .filter(|p| p.labels.get(LABEL_WORKSPACE) == Some(&workspace))
            .count();
        if mine >= config.max_per_workspace {
            return Err(SandboxError::WorkspaceLimit(config.max_per_workspace));
        }
        if active.len() >= config.max_total {
            tracing::warn!(
                limit = config.max_total,
                "[scanner] the install runs its maximum of scanner pods"
            );
            return Err(SandboxError::InstallLimit(config.max_total));
        }
        let name = pod_name(scan_id);
        let token = scanner_token(&config.token_secret, &name);
        let manifest = scanner_pod_manifest(
            config,
            workspace_id,
            scan_id,
            &token_digest(&token),
            OffsetDateTime::now_utc(),
        );
        match self.inner.pods.create(manifest).await {
            // Another replica started it a moment ago.
            Ok(_) | Err(SandboxError::Kube(409, _)) => {}
            Err(error) => {
                tracing::error!(%error, pod = %name, "[scanner] the pod was refused");
                return Err(error);
            }
        }
        tracing::info!(pod = %name, "[scanner] started");
        self.wait_ready(&name).await
    }

    async fn wait_ready(&self, name: &str) -> Result<PodInfo, SandboxError> {
        let deadline = Instant::now() + self.inner.config.start_timeout;
        loop {
            match self.inner.pods.get(name).await? {
                None => return Err(SandboxError::StartFailed("the pod went away".to_owned())),
                Some(pod) if pod.ready() => return Ok(pod),
                Some(pod) if pod.finished() => {
                    let why = pod.reason.clone().unwrap_or(pod.phase.clone());
                    let _ = self.inner.pods.delete(name).await;
                    return Err(SandboxError::StartFailed(why));
                }
                Some(pod) => {
                    if let Some(reason) = pod.stuck() {
                        let reason = reason.to_owned();
                        let _ = self.inner.pods.delete(name).await;
                        tracing::error!(pod = %name, %reason, "[scanner] the pod can't start");
                        return Err(SandboxError::StartFailed(reason));
                    }
                }
            }
            if Instant::now() >= deadline {
                let _ = self.inner.pods.delete(name).await;
                return Err(SandboxError::Timeout("starting the scanner pod"));
            }
            tokio::time::sleep(self.inner.poll).await;
        }
    }

    async fn wait_agent(&self, scanner: &ScannerPod) -> Result<(), SandboxError> {
        let deadline = Instant::now() + self.inner.config.start_timeout;
        loop {
            match scanner.agent.health().await {
                Ok(_) => return Ok(()),
                Err(SandboxError::Agent(401 | 403, _)) => {
                    return Err(SandboxError::StartFailed(
                        "the scanner pod refused the token (is MERGE_SCANNER_TOKEN_SECRET the \
                         same on every replica?)"
                            .to_owned(),
                    ));
                }
                Err(_) if Instant::now() < deadline => tokio::time::sleep(self.inner.poll).await,
                Err(error) => {
                    let _ = self.inner.pods.delete(&scanner.name).await;
                    return Err(error);
                }
            }
        }
    }

    async fn wait_gone(&self, name: &str) -> Result<(), SandboxError> {
        let deadline = Instant::now() + GONE_WITHIN;
        while self.inner.pods.get(name).await?.is_some() {
            if Instant::now() >= deadline {
                return Err(SandboxError::Timeout("replacing a finished scanner pod"));
            }
            tokio::time::sleep(self.inner.poll).await;
        }
        Ok(())
    }

    /// Fail closed: the first pod of a process (and one an hour after)
    /// proves it reaches nothing before any code is streamed in. A pod that
    /// reaches anything is deleted and no pod is handed out for five minutes.
    async fn ensure_isolated(&self, scanner: &ScannerPod) -> Result<(), SandboxError> {
        if !self.inner.config.require_isolation || self.inner.isolation.verified() {
            return Ok(());
        }
        let reached = scanner
            .agent
            .probe(&self.inner.config.egress_probes)
            .await?;
        if reached.is_empty() {
            self.inner.isolation.pass();
            return Ok(());
        }
        let error = SandboxError::NotIsolated(reached.clone());
        tracing::error!(%error, "[scanner] isolation check failed: no scanner pod is handed out");
        self.inner.isolation.fail(reached);
        let _ = self.inner.pods.delete(&scanner.name).await;
        Err(error)
    }

    /// `weldsuite doctor`: starts a pod of its own, asks what it can reach,
    /// and deletes it. Empty is isolated.
    pub async fn check_isolation(&self) -> Result<Vec<String>, SandboxError> {
        let scan_id = format!("doctor-{}", OffsetDateTime::now_utc().unix_timestamp());
        let name = pod_name(&scan_id);
        let pod = self.start("doctor", &scan_id).await?;
        let result = async {
            let scanner = self
                .handle(&pod)
                .ok_or_else(|| SandboxError::StartFailed("the pod has no address".to_owned()))?;
            self.wait_agent(&scanner).await?;
            scanner.agent.probe(&self.inner.config.egress_probes).await
        }
        .await;
        let _ = self.inner.pods.delete(&name).await;
        result
    }

    /// The janitor's sweep: deletes the scanner pods that are done (finished,
    /// past their lifetime, never started).
    pub async fn cleanup(&self, now: OffsetDateTime) -> Result<CleanupReport, SandboxError> {
        let config = &self.inner.config;
        sweep(
            self.inner.pods.as_ref(),
            &all_selector(),
            config.max_lifetime,
            config.start_timeout,
            now,
        )
        .await
    }
}

#[cfg(test)]
mod tests {
    use weldsuite_ports::{BoxFuture, DynOutboundHttp, HttpResponse, body_from_bytes};

    use super::*;
    use crate::fake::{FakePods, RecordingHttp};

    fn service(pods: &FakePods, agent: &RecordingHttp) -> ScannerPods {
        ScannerPods::new(
            ScannerConfig::for_tests(),
            Arc::new(pods.clone()),
            agent.outbound(),
        )
        .with_poll_interval(Duration::from_millis(1))
    }

    fn isolated_agent() -> RecordingHttp {
        RecordingHttp::new(|request| {
            if request.url.ends_with("/v1/probe") {
                (200, json!({ "reachable": [] }))
            } else {
                (200, json!({ "ok": true }))
            }
        })
    }

    fn request() -> ScanRequest {
        serde_json::from_value(json!({
            "scanId": "msc_1", "kinds": ["dependency"], "secretKey": "ab"
        }))
        .expect("a scan request")
    }

    fn manifest() -> Value {
        let now = OffsetDateTime::from_unix_timestamp(1_800_000_000).expect("time");
        scanner_pod_manifest(&ScannerConfig::for_tests(), "ws_1", "msc_1", "digest", now)
    }

    #[test]
    fn the_pod_is_isolated_and_gets_no_credentials() {
        let pod = manifest();
        let spec = &pod["spec"];
        assert_eq!(spec["runtimeClassName"], "gvisor");
        assert_eq!(spec["automountServiceAccountToken"], false);
        assert_eq!(spec["enableServiceLinks"], false);
        assert_eq!(spec["activeDeadlineSeconds"], 1200);
        assert_eq!(spec["restartPolicy"], "Never");
        assert_eq!(spec["securityContext"]["runAsUser"], 1000);
        assert_eq!(spec["securityContext"]["runAsNonRoot"], true);
        assert!(spec.get("hostNetwork").is_none());
        assert!(spec.get("serviceAccountName").is_none());
        // No resolver the pod could reach.
        assert_eq!(spec["dnsPolicy"], "None");
        assert_eq!(spec["dnsConfig"]["nameservers"], json!(["127.0.0.1"]));
        let container = &spec["containers"][0];
        assert_eq!(container["name"], "scanner");
        assert_eq!(container["securityContext"]["readOnlyRootFilesystem"], true);
        assert_eq!(
            container["securityContext"]["allowPrivilegeEscalation"],
            false
        );
        assert_eq!(
            container["securityContext"]["capabilities"]["drop"],
            json!(["ALL"])
        );
        assert_eq!(container["resources"]["limits"]["cpu"], "2");
        assert_eq!(container["resources"]["limits"]["memory"], "2Gi");
        // /scratch is sized to the disk limit.
        let scratch = spec["volumes"]
            .as_array()
            .and_then(|v| v.iter().find(|v| v["name"] == "scratch"))
            .expect("scratch");
        assert_eq!(scratch["emptyDir"]["sizeLimit"], "8Gi");
        assert!(
            container["volumeMounts"]
                .as_array()
                .expect("mounts")
                .iter()
                .any(|m| m["name"] == "scratch" && m["mountPath"] == "/scratch")
        );
        // The ephemeral limit covers the volumes (8Gi + 1Gi + 512Mi + 256Mi).
        assert_eq!(
            container["resources"]["limits"]["ephemeral-storage"],
            ((8u64 << 30) + (1 << 30) + (512 << 20) + (256 << 20)).to_string()
        );
    }

    #[test]
    fn the_pod_knows_only_the_digest_and_the_caps() {
        let pod = manifest();
        let env = pod["spec"]["containers"][0]["env"].as_array().expect("env");
        let value = |name: &str| {
            env.iter()
                .find(|e| e["name"] == name)
                .and_then(|e| e["value"].as_str())
                .map(str::to_owned)
        };
        assert_eq!(value("SCANNER_TOKEN_SHA256").as_deref(), Some("digest"));
        assert_eq!(
            value("SCANNER_IDLE_TIMEOUT_SECONDS").as_deref(),
            Some("300")
        );
        assert_eq!(
            value("SCANNER_MAX_ARCHIVE_BYTES").as_deref(),
            Some("1073741824")
        );
        assert_eq!(value("SCANNER_MAX_FILES").as_deref(), Some("300000"));
        // Nothing but those: no token, no secret, no provider credential.
        let names: Vec<_> = env.iter().filter_map(|e| e["name"].as_str()).collect();
        assert!(
            names
                .iter()
                .all(|n| n.starts_with("SCANNER_") || ["HOME", "TMPDIR"].contains(n))
        );
        let labels = &pod["metadata"]["labels"];
        assert_eq!(labels[LABEL_NAME], NAME);
        assert_eq!(labels[LABEL_WORKSPACE], workspace_label("ws_1"));
        assert_eq!(pod["metadata"]["name"], pod_name("msc_1"));
        assert_ne!(pod_name("msc_1"), pod_name("msc_2"));
        assert_eq!(
            pod["metadata"]["annotations"]["weldsuite.org/expires-at"],
            "2027-01-15T08:20:00Z"
        );
    }

    #[test]
    fn development_clusters_may_run_without_gvisor() {
        let mut config = ScannerConfig::for_tests();
        config.runtime_class = None;
        let now = OffsetDateTime::from_unix_timestamp(1_800_000_000).expect("time");
        assert!(
            scanner_pod_manifest(&config, "ws", "s", "d", now)["spec"]
                .get("runtimeClassName")
                .is_none()
        );
    }

    #[tokio::test]
    async fn starts_once_and_reuses() {
        let pods = FakePods::default();
        let agent = isolated_agent();
        let scanners = service(&pods, &agent);
        let first = scanners.acquire("ws_1", "msc_1").await.expect("start");
        let again = scanners.acquire("ws_1", "msc_1").await.expect("reuse");
        assert_eq!(first.name, again.name);
        assert_eq!(pods.created().len(), 1);
        // The token is the pod's own, derived apart from a sandbox's.
        let manifest = &pods.created()[0];
        let digest = manifest["spec"]["containers"][0]["env"][0]["value"]
            .as_str()
            .expect("digest");
        let token = scanner_token(&scanners.inner.config.token_secret, &first.name);
        assert_eq!(digest, token_digest(&token));
        // The isolation check ran once, on the first pod, expecting nothing.
        let probes: Vec<_> = agent
            .calls()
            .into_iter()
            .filter(|c| c.url.ends_with("/v1/probe"))
            .collect();
        assert_eq!(probes.len(), 1);
        let body: Value =
            serde_json::from_slice(probes[0].body.as_deref().unwrap_or_default()).expect("json");
        let targets = body["targets"].as_array().expect("targets");
        assert!(targets.iter().any(|t| t == "169.254.169.254:80"));
        assert!(targets.iter().any(|t| t == "10.96.0.1:443"));
        assert!(targets.iter().any(|t| t == "9.9.9.9:53"));
        assert!(targets.iter().any(|t| t == "1.1.1.1:443"));
        assert!(
            probes[0]
                .headers
                .iter()
                .any(|(n, v)| n == "Authorization" && *v == format!("Bearer {token}"))
        );
    }

    #[tokio::test]
    async fn fails_closed_when_anything_is_reachable() {
        for reached in [
            "169.254.169.254:80",
            "10.96.0.1:443",
            "9.9.9.9:53",
            "1.1.1.1:443",
        ] {
            let pods = FakePods::default();
            let agent = RecordingHttp::new(move |request| {
                if request.url.ends_with("/v1/probe") {
                    (200, json!({ "reachable": [reached] }))
                } else {
                    (200, json!({ "ok": true }))
                }
            });
            let scanners = service(&pods, &agent);
            let refused = scanners
                .acquire("ws_1", "msc_1")
                .await
                .expect_err("not isolated");
            assert_eq!(refused, SandboxError::NotIsolated(vec![reached.to_owned()]));
            // The pod is gone, and the next call doesn't even start one.
            assert_eq!(pods.names(), Vec::<String>::new());
            assert!(matches!(
                scanners.acquire("ws_1", "msc_2").await,
                Err(SandboxError::NotIsolated(_))
            ));
            assert_eq!(pods.created().len(), 1);
        }
    }

    #[tokio::test]
    async fn the_check_can_be_waived_on_a_development_cluster() {
        let pods = FakePods::default();
        let agent = RecordingHttp::new(|_| (200, json!({ "reachable": ["10.96.0.1:443"] })));
        let mut config = ScannerConfig::for_tests();
        config.require_isolation = false;
        let scanners = ScannerPods::new(config, Arc::new(pods.clone()), agent.outbound())
            .with_poll_interval(Duration::from_millis(1));
        scanners.acquire("ws", "s").await.expect("waived");
        assert!(
            !agent
                .calls()
                .iter()
                .any(|call| call.url.ends_with("/v1/probe"))
        );
    }

    #[tokio::test]
    async fn a_full_pool_is_busy() {
        let pods = FakePods::default();
        let agent = isolated_agent();
        let scanners = service(&pods, &agent);
        scanners.acquire("ws_1", "s1").await.expect("one");
        scanners.acquire("ws_1", "s2").await.expect("two");
        assert_eq!(
            scanners.acquire("ws_1", "s3").await.expect_err("third"),
            SandboxError::WorkspaceLimit(2)
        );
        // Another workspace still gets one; the same scan id reuses its pod.
        scanners.acquire("ws_2", "s4").await.expect("other");
        scanners.acquire("ws_1", "s1").await.expect("same scan");
        // A finished pod doesn't count.
        pods.set_phase(&pod_name("s1"), "Succeeded");
        scanners.acquire("ws_1", "s3").await.expect("room again");
        // The install's cap.
        let mut config = ScannerConfig::for_tests();
        config.max_total = 1;
        let pods = FakePods::default();
        let small = ScannerPods::new(config, Arc::new(pods), agent.outbound())
            .with_poll_interval(Duration::from_millis(1));
        small.acquire("ws_1", "a").await.expect("one");
        assert_eq!(
            small.acquire("ws_2", "b").await.expect_err("install"),
            SandboxError::InstallLimit(1)
        );
        assert_eq!(small.running().await.expect("running"), 1);
    }

    #[tokio::test]
    async fn replaces_a_finished_pod_and_releases() {
        let pods = FakePods::default();
        let agent = isolated_agent();
        let scanners = service(&pods, &agent);
        scanners.acquire("ws_1", "msc_1").await.expect("start");
        pods.set_phase(&pod_name("msc_1"), "Failed");
        scanners.acquire("ws_1", "msc_1").await.expect("again");
        assert_eq!(pods.created().len(), 2);
        scanners.release("msc_1").await.expect("release");
        scanners.release("msc_1").await.expect("idempotent");
        assert_eq!(pods.names(), Vec::<String>::new());
    }

    #[tokio::test]
    async fn a_pod_that_cannot_start_is_removed() {
        let pods = FakePods::default().starting_with("Pending", Some("ImagePullBackOff"));
        let agent = isolated_agent();
        let scanners = service(&pods, &agent);
        assert_eq!(
            scanners.acquire("ws_1", "msc_1").await.expect_err("stuck"),
            SandboxError::StartFailed("ImagePullBackOff".to_owned())
        );
        assert_eq!(pods.names(), Vec::<String>::new());
    }

    #[tokio::test]
    async fn cleanup_sweeps_leftover_scanner_pods() {
        let pods = FakePods::default();
        let agent = isolated_agent();
        let scanners = service(&pods, &agent);
        let now = OffsetDateTime::now_utc();
        let hour = time::Duration::hours(1);
        let add = |name: &str, phase: &str, at: OffsetDateTime| {
            pods.insert_named(name, phase, at, NAME);
        };
        add("scn-running", "Running", now - time::Duration::minutes(5));
        add("scn-done", "Succeeded", now - time::Duration::minutes(20));
        add("scn-old", "Running", now - hour * 2);
        add("scn-never", "Pending", now - time::Duration::minutes(10));
        // A sandbox pod is not the scanner's to sweep.
        pods.insert("sbx-old", "Succeeded", now - hour);
        let report = scanners.cleanup(now).await.expect("cleanup");
        assert_eq!(report.checked, 4);
        let mut deleted = report.deleted.clone();
        deleted.sort_unstable();
        assert_eq!(
            deleted,
            [
                ("scn-done".to_owned(), "finished"),
                ("scn-never".to_owned(), "stuck"),
                ("scn-old".to_owned(), "expired"),
            ]
        );
        let mut left = pods.names();
        left.sort_unstable();
        assert_eq!(left, ["sbx-old", "scn-running"]);
    }

    #[tokio::test]
    async fn doctor_checks_in_a_throwaway_pod() {
        let pods = FakePods::default();
        let agent = RecordingHttp::new(|request| {
            if request.url.ends_with("/v1/probe") {
                (200, json!({ "reachable": ["1.1.1.1:443"] }))
            } else {
                (200, json!({ "ok": true }))
            }
        });
        let scanners = service(&pods, &agent);
        assert_eq!(
            scanners.check_isolation().await.expect("check"),
            ["1.1.1.1:443"]
        );
        assert_eq!(pods.names(), Vec::<String>::new());
    }

    fn agent_with(
        answer: impl Fn(&HttpRequest) -> (u16, Value) + Send + Sync + 'static,
    ) -> (ScannerAgent, RecordingHttp) {
        let http = RecordingHttp::new(answer);
        let agent = ScannerAgent::new(
            http.outbound(),
            "http://10.244.1.5:8080",
            "tok",
            Duration::from_secs(5),
        );
        (agent, http)
    }

    #[tokio::test]
    async fn the_agent_speaks_the_protocol() {
        let (agent, http) =
            agent_with(
                |request| match (request.method.as_str(), request.url.as_str()) {
                    ("PUT", url) if url.contains("/v1/snapshot") => {
                        (200, json!({ "files": 12, "bytes": 3456 }))
                    }
                    ("PUT", url) if url.ends_with("/v1/diff") => (200, json!({ "files": 2 })),
                    ("POST", url) if url.ends_with("/v1/scan") => {
                        (202, json!({ "state": "running" }))
                    }
                    ("GET", url) if url.ends_with("/v1/scan") => (
                        200,
                        json!({ "state": "done", "results": { "status": "ok" } }),
                    ),
                    _ => (200, json!({ "ok": true })),
                },
            );
        let stats = agent
            .upload_snapshot(
                ArchiveFormat::TarGz,
                body_from_bytes(b"archive".to_vec()),
                Some(7),
            )
            .await
            .expect("snapshot");
        assert_eq!(stats, (12, 3456));
        assert_eq!(agent.upload_diff(b"diff".to_vec()).await.expect("diff"), 2);
        agent.start(&request()).await.expect("start");
        let AgentScan::Finished(raw) = agent.poll().await.expect("poll") else {
            panic!("finished");
        };
        assert_eq!(
            serde_json::from_slice::<Value>(&raw).expect("json"),
            json!({ "status": "ok" })
        );
        let calls = http.calls();
        assert_eq!(
            calls[0].url,
            "http://10.244.1.5:8080/v1/snapshot?format=tar.gz"
        );
        assert_eq!(calls[0].body.as_deref(), Some(&b"archive"[..]));
        assert!(calls.iter().all(|c| {
            c.headers
                .iter()
                .any(|(n, v)| n == "Authorization" && v == "Bearer tok")
        }));
    }

    #[tokio::test]
    async fn agent_refusals_keep_their_status() {
        let (agent, _) = agent_with(|request| {
            if request.url.contains("/v1/snapshot") {
                (
                    413,
                    json!({ "error": { "code": "too_large", "message": "archive over the cap" } }),
                )
            } else {
                (409, json!({}))
            }
        });
        let error = agent
            .upload_snapshot(ArchiveFormat::Zip, body_from_bytes(vec![1]), None)
            .await
            .expect_err("refused");
        assert_eq!(
            error,
            SandboxError::Agent(413, "archive over the cap".to_owned())
        );
        let again = agent.start(&request()).await.expect_err("conflict");
        assert!(matches!(again, SandboxError::Agent(409, _)));
    }

    #[test]
    fn a_refusal_reads_the_message_and_caps_it() {
        let body = json!({ "error": { "code": "x", "message": "a".repeat(MAX_REFUSAL + 50) } });
        assert_eq!(
            refusal(400, body.to_string().as_bytes()),
            SandboxError::Agent(400, "a".repeat(MAX_REFUSAL))
        );
        // A plain string is read too, anything else is the generic sentence.
        assert_eq!(
            refusal(409, br#"{"error":"busy"}"#),
            SandboxError::Agent(409, "busy".to_owned())
        );
        assert_eq!(
            refusal(502, br#"{"error":{"code":"x"}}"#),
            SandboxError::Agent(502, "The scanner answered 502.".to_owned())
        );
    }

    /// The pod is hostile: an answer without end is cut, not read.
    #[tokio::test]
    async fn a_pod_cannot_flood_the_server_with_an_answer() {
        struct Endless;
        struct Chunks;
        impl HttpBodyStream for Chunks {
            fn next_chunk(&mut self) -> BoxFuture<'_, Result<Option<Vec<u8>>, PortError>> {
                Box::pin(std::future::ready(Ok(Some(vec![b'x'; 1 << 20]))))
            }
        }
        impl DynOutboundHttp for Endless {
            fn send(
                &self,
                _request: HttpRequest,
            ) -> BoxFuture<'_, Result<HttpResponse, PortError>> {
                Box::pin(std::future::pending())
            }

            fn send_streaming(
                &self,
                _request: HttpRequest,
            ) -> BoxFuture<'_, Result<weldsuite_ports::HttpStreamResponse, PortError>> {
                Box::pin(std::future::ready(Ok(
                    weldsuite_ports::HttpStreamResponse {
                        status: 200,
                        headers: Vec::new(),
                        body: Box::new(Chunks),
                    },
                )))
            }
        }
        let agent = ScannerAgent::new(
            OutboundHttp(Arc::new(Endless)),
            "http://10.244.1.5:8080",
            "tok",
            Duration::from_secs(5),
        );
        let error = agent.poll().await.expect_err("too large");
        assert!(matches!(error, SandboxError::Agent(502, _)), "{error:?}");
        let error = agent.health().await.expect_err("too large");
        assert!(matches!(error, SandboxError::Agent(502, _)), "{error:?}");
    }

    #[tokio::test]
    async fn polls_every_state() {
        for (state, expected) in [("idle", AgentScan::Idle), ("running", AgentScan::Running)] {
            let (agent, _) = agent_with(move |_| (200, json!({ "state": state })));
            assert_eq!(agent.poll().await.expect("poll"), expected);
        }
        let (agent, _) = agent_with(|_| (200, json!({ "state": "failed" })));
        assert!(agent.poll().await.is_err(), "failed without results");
        let (agent, _) = agent_with(|_| (200, json!({ "state": "weird" })));
        assert!(agent.poll().await.is_err());
    }
}
