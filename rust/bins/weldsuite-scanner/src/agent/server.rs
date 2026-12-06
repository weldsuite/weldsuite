//! The agent's HTTP server: routes from `weldsuite_merge_scan::routes`, the
//! pod token, one snapshot, one scan, an idle exit.

use std::path::PathBuf;
use std::process::ExitCode;
use std::sync::Arc;
use std::sync::atomic::{AtomicU64, Ordering};
use std::time::{Duration, Instant};

use axum::Router;
use axum::body::{Body, Bytes};
use axum::extract::{Request, State};
use axum::http::{HeaderMap, StatusCode, Uri, header};
use axum::middleware::{self, Next};
use axum::response::{IntoResponse, Response};
use axum::routing::{get, post, put};
use futures_util::StreamExt;
use serde_json::{Value, json};
use sha2::{Digest, Sha256};
use tokio::io::AsyncWriteExt;
use tokio::sync::{Mutex, Notify};
use weldsuite_merge_scan::results::{MAX_DIFF_BYTES, PodResults, PodStatus};
use weldsuite_merge_scan::{AGENT_PORT, ArchiveFormat, ScanRequest, pod_env, routes, scan_state};

use super::archive::{self, Caps, ExtractError};
use super::diff;
use crate::scan;

/// The largest request body besides the snapshot and the diff.
const MAX_JSON_BYTES: usize = 8 * 1024 * 1024;
/// The most targets a probe tries.
const MAX_PROBE_TARGETS: usize = 32;

const DEFAULT_IDLE_SECONDS: u64 = 600;
const DEFAULT_MAX_ARCHIVE: u64 = 1 << 30;
const DEFAULT_MAX_EXTRACTED: u64 = 4 << 30;
const DEFAULT_MAX_FILES: u64 = 300_000;

/// What the agent reads from its environment.
#[derive(Debug, Clone)]
pub(crate) struct Config {
    pub token_sha256: [u8; 32],
    pub idle: Duration,
    pub caps: Caps,
    pub work: PathBuf,
}

fn env_u64(name: &str, default: u64) -> u64 {
    std::env::var(name)
        .ok()
        .and_then(|v| v.trim().parse().ok())
        .unwrap_or(default)
}

impl Config {
    pub(crate) fn from_env() -> Result<Self, String> {
        let raw = std::env::var(pod_env::TOKEN_SHA256)
            .map_err(|_| format!("{} is not set", pod_env::TOKEN_SHA256))?;
        let token_sha256 = parse_sha256(&raw)
            .ok_or_else(|| format!("{} is not a SHA-256 in hex", pod_env::TOKEN_SHA256))?;
        Ok(Self {
            token_sha256,
            idle: Duration::from_secs(env_u64(pod_env::IDLE_TIMEOUT_SECONDS, DEFAULT_IDLE_SECONDS)),
            caps: Caps {
                archive_bytes: env_u64(pod_env::MAX_ARCHIVE_BYTES, DEFAULT_MAX_ARCHIVE),
                extracted_bytes: env_u64(pod_env::MAX_EXTRACTED_BYTES, DEFAULT_MAX_EXTRACTED),
                files: env_u64(pod_env::MAX_FILES, DEFAULT_MAX_FILES),
                ratio_floor: archive::DEFAULT_RATIO_FLOOR,
            },
            work: PathBuf::from(
                std::env::var("SCANNER_WORK_DIR").unwrap_or_else(|_| "/scratch".to_owned()),
            ),
        })
    }
}

fn parse_sha256(raw: &str) -> Option<[u8; 32]> {
    let bytes = hex::decode(raw.trim()).ok()?;
    bytes.try_into().ok()
}

/// Constant-time comparison of two digests.
fn same_digest(a: &[u8; 32], b: &[u8; 32]) -> bool {
    a.iter().zip(b).fold(0u8, |acc, (x, y)| acc | (x ^ y)) == 0
}

enum Scan {
    Idle,
    Running,
    /// `(failed, the serialized PodResults)`.
    Finished(bool, Bytes),
}

struct Snapshot {
    dir: PathBuf,
}

pub(crate) struct Shared {
    config: Config,
    started: Instant,
    /// Milliseconds since `started` of the last request or uploaded chunk.
    last_activity: AtomicU64,
    scan: Mutex<Scan>,
    snapshot: Mutex<Option<Snapshot>>,
    diff: Mutex<Option<PathBuf>>,
    /// One upload at a time.
    upload: Mutex<()>,
    shutdown: Notify,
}

impl Shared {
    pub(crate) fn new(config: Config) -> Arc<Self> {
        Arc::new(Self {
            config,
            started: Instant::now(),
            last_activity: AtomicU64::new(0),
            scan: Mutex::new(Scan::Idle),
            snapshot: Mutex::new(None),
            diff: Mutex::new(None),
            upload: Mutex::new(()),
            shutdown: Notify::new(),
        })
    }

    fn touch(&self) {
        let ms = u64::try_from(self.started.elapsed().as_millis()).unwrap_or(u64::MAX);
        self.last_activity.store(ms, Ordering::Relaxed);
    }

    fn idle_for(&self) -> Duration {
        let now = u64::try_from(self.started.elapsed().as_millis()).unwrap_or(u64::MAX);
        Duration::from_millis(now.saturating_sub(self.last_activity.load(Ordering::Relaxed)))
    }
}

fn error(status: StatusCode, code: &str, message: &str) -> Response {
    (
        status,
        axum::Json(json!({ "error": { "code": code, "message": message } })),
    )
        .into_response()
}

fn ok_json(value: &Value) -> Response {
    (StatusCode::OK, axum::Json(value.clone())).into_response()
}

pub(crate) fn router(shared: Arc<Shared>) -> Router {
    let authed = Router::new()
        .route(routes::SNAPSHOT, put(put_snapshot))
        .route(routes::DIFF, put(put_diff))
        .route(routes::SCAN, post(post_scan).get(get_scan))
        .route(routes::PROBE, post(post_probe))
        .route_layer(middleware::from_fn_with_state(shared.clone(), auth));
    Router::new()
        .route(routes::HEALTH, get(health))
        .merge(authed)
        .layer(middleware::from_fn_with_state(shared.clone(), activity))
        .with_state(shared)
}

async fn activity(State(shared): State<Arc<Shared>>, request: Request, next: Next) -> Response {
    shared.touch();
    let response = next.run(request).await;
    shared.touch();
    response
}

/// Every route but health needs `Authorization: Bearer <token>` whose SHA-256
/// is the pod's.
async fn auth(State(shared): State<Arc<Shared>>, request: Request, next: Next) -> Response {
    let presented = bearer(request.headers()).map(|t| {
        let digest: [u8; 32] = Sha256::digest(t.as_bytes()).into();
        digest
    });
    match presented {
        Some(digest) if same_digest(&digest, &shared.config.token_sha256) => {
            next.run(request).await
        }
        _ => error(
            StatusCode::UNAUTHORIZED,
            "unauthorized",
            "a valid pod token is required",
        ),
    }
}

fn bearer(headers: &HeaderMap) -> Option<&str> {
    let value = headers.get(header::AUTHORIZATION)?.to_str().ok()?;
    let (scheme, token) = value.split_once(' ')?;
    (scheme.eq_ignore_ascii_case("bearer") && !token.trim().is_empty()).then_some(token.trim())
}

async fn health() -> Response {
    ok_json(&json!({
        "ok": true,
        "version": env!("CARGO_PKG_VERSION"),
        "scanners": scan::scanner_versions(),
    }))
}

fn query_param(uri: &Uri, name: &str) -> Option<String> {
    uri.query()?
        .split('&')
        .filter_map(|pair| pair.split_once('='))
        .find(|(key, _)| *key == name)
        .map(|(_, value)| value.to_owned())
}

/// Streams a request body to `path`, never more than `cap` bytes. `Ok(false)`
/// when the cap was crossed (the file is removed).
async fn stream_to_file(
    shared: &Shared,
    body: Body,
    path: &std::path::Path,
    cap: u64,
) -> Result<bool, String> {
    let file = tokio::fs::File::create(path)
        .await
        .map_err(|e| format!("cannot write the upload: {}", e.kind()))?;
    let mut writer = tokio::io::BufWriter::with_capacity(256 * 1024, file);
    let mut stream = body.into_data_stream();
    let mut total = 0u64;
    while let Some(chunk) = stream.next().await {
        let chunk = chunk.map_err(|_| "the upload was interrupted".to_owned())?;
        total += chunk.len() as u64;
        if total > cap {
            drop(writer);
            let _ = tokio::fs::remove_file(path).await;
            return Ok(false);
        }
        shared.touch();
        writer
            .write_all(&chunk)
            .await
            .map_err(|e| format!("cannot write the upload: {}", e.kind()))?;
    }
    writer
        .flush()
        .await
        .map_err(|e| format!("cannot write the upload: {}", e.kind()))?;
    Ok(true)
}

async fn scan_started(shared: &Shared) -> bool {
    !matches!(*shared.scan.lock().await, Scan::Idle)
}

async fn put_snapshot(State(shared): State<Arc<Shared>>, uri: Uri, body: Body) -> Response {
    let Some(format) = query_param(&uri, "format")
        .as_deref()
        .and_then(ArchiveFormat::parse)
    else {
        return error(
            StatusCode::BAD_REQUEST,
            "bad_format",
            "format must be tar.gz, tar or zip",
        );
    };
    let _upload = shared.upload.lock().await;
    if scan_started(&shared).await {
        return error(
            StatusCode::CONFLICT,
            "scan_started",
            "a scan already started",
        );
    }
    let dir = shared.config.work.join("upload");
    if let Err(e) = tokio::fs::create_dir_all(&dir).await {
        return error(
            StatusCode::INTERNAL_SERVER_ERROR,
            "disk",
            &format!("cannot write: {}", e.kind()),
        );
    }
    let archive_path = dir.join(format!("snapshot.{}", format.as_str()));
    match stream_to_file(
        &shared,
        body,
        &archive_path,
        shared.config.caps.archive_bytes,
    )
    .await
    {
        Ok(true) => {}
        Ok(false) => {
            return error(
                StatusCode::PAYLOAD_TOO_LARGE,
                "archive_too_large",
                "the archive is over the size cap",
            );
        }
        Err(message) => return error(StatusCode::BAD_REQUEST, "upload_failed", &message),
    }
    let dest = shared.config.work.join("src");
    let caps = shared.config.caps;
    let extracted = {
        let (archive_path, dest) = (archive_path.clone(), dest.clone());
        tokio::task::spawn_blocking(move || archive::extract(&archive_path, format, &dest, caps))
            .await
    };
    let _ = tokio::fs::remove_file(&archive_path).await;
    shared.touch();
    match extracted {
        Ok(Ok(done)) => {
            *shared.snapshot.lock().await = Some(Snapshot { dir: dest });
            ok_json(&json!({ "files": done.files, "bytes": done.bytes }))
        }
        Ok(Err(failure)) => {
            let (status, code) = match failure {
                ExtractError::TooLarge(_) => (StatusCode::PAYLOAD_TOO_LARGE, "snapshot_too_large"),
                ExtractError::Broken(_) => (StatusCode::UNPROCESSABLE_ENTITY, "bad_archive"),
                ExtractError::Io(_) => (StatusCode::INTERNAL_SERVER_ERROR, "disk"),
            };
            error(status, code, failure.message())
        }
        Err(_) => error(
            StatusCode::INTERNAL_SERVER_ERROR,
            "internal",
            "extraction failed",
        ),
    }
}

async fn put_diff(State(shared): State<Arc<Shared>>, body: Body) -> Response {
    let _upload = shared.upload.lock().await;
    if scan_started(&shared).await {
        return error(
            StatusCode::CONFLICT,
            "scan_started",
            "a scan already started",
        );
    }
    let Ok(bytes) = axum::body::to_bytes(body, MAX_DIFF_BYTES).await else {
        return error(
            StatusCode::PAYLOAD_TOO_LARGE,
            "diff_too_large",
            "the diff is over the size cap",
        );
    };
    shared.touch();
    let text = String::from_utf8_lossy(&bytes).into_owned();
    let dest = shared.config.work.join("diff");
    let written = {
        let dest = dest.clone();
        tokio::task::spawn_blocking(move || diff::write_stubs(&text, &dest)).await
    };
    match written {
        Ok(Ok(stubs)) => {
            *shared.diff.lock().await = Some(dest);
            ok_json(&json!({ "files": stubs.files }))
        }
        _ => error(
            StatusCode::INTERNAL_SERVER_ERROR,
            "disk",
            "cannot write the diff stubs",
        ),
    }
}

async fn post_scan(State(shared): State<Arc<Shared>>, body: Body) -> Response {
    let Ok(bytes) = axum::body::to_bytes(body, MAX_JSON_BYTES).await else {
        return error(
            StatusCode::PAYLOAD_TOO_LARGE,
            "too_large",
            "the request is too large",
        );
    };
    let request: ScanRequest = match serde_json::from_slice(&bytes) {
        Ok(request) => request,
        Err(e) => {
            return error(
                StatusCode::BAD_REQUEST,
                "bad_request",
                &format!("the scan request: {e}"),
            );
        }
    };
    if request.scan_id.is_empty() || request.kinds.is_empty() {
        return error(
            StatusCode::BAD_REQUEST,
            "bad_request",
            "scanId and kinds are required",
        );
    }
    let mut state = shared.scan.lock().await;
    if !matches!(*state, Scan::Idle) {
        return error(StatusCode::CONFLICT, "scan_started", "a scan already ran");
    }
    let Some(src) = shared.snapshot.lock().await.as_ref().map(|s| s.dir.clone()) else {
        return error(
            StatusCode::BAD_REQUEST,
            "no_snapshot",
            "upload the snapshot first",
        );
    };
    let diff_dir = shared.diff.lock().await.clone();
    *state = Scan::Running;
    drop(state);
    let work = shared.config.work.clone();
    let runner = shared.clone();
    tokio::spawn(async move {
        let scan_id = request.scan_id.clone();
        let inner =
            tokio::spawn(
                async move { scan::run_scan(&src, diff_dir.as_deref(), request, &work).await },
            );
        let results = match inner.await {
            Ok(results) => results,
            Err(_) => failed_results(&scan_id),
        };
        let failed = results.status == PodStatus::Failed;
        let body = serde_json::to_vec(&results).unwrap_or_default();
        *runner.scan.lock().await = Scan::Finished(failed, Bytes::from(body));
        runner.touch();
    });
    (
        StatusCode::ACCEPTED,
        axum::Json(json!({ "state": scan_state::RUNNING })),
    )
        .into_response()
}

fn failed_results(scan_id: &str) -> PodResults {
    PodResults {
        scan_id: scan_id.to_owned(),
        status: PodStatus::Failed,
        scanners: scan::scanner_versions(),
        stats: weldsuite_merge_scan::results::Stats::default(),
        sbom: None,
        secrets: Vec::new(),
        code: Vec::new(),
        config: Vec::new(),
        truncated: false,
    }
}

async fn get_scan(State(shared): State<Arc<Shared>>) -> Response {
    let state = shared.scan.lock().await;
    match &*state {
        Scan::Idle => ok_json(&json!({ "state": scan_state::IDLE })),
        Scan::Running => ok_json(&json!({ "state": scan_state::RUNNING })),
        Scan::Finished(failed, results) => {
            let label = if *failed {
                scan_state::FAILED
            } else {
                scan_state::DONE
            };
            let mut body = Vec::with_capacity(results.len() + 64);
            body.extend_from_slice(format!("{{\"state\":\"{label}\",\"results\":").as_bytes());
            body.extend_from_slice(results);
            body.push(b'}');
            ([(header::CONTENT_TYPE, "application/json")], body).into_response()
        }
    }
}

async fn post_probe(body: Body) -> Response {
    let Ok(bytes) = axum::body::to_bytes(body, 64 * 1024).await else {
        return error(
            StatusCode::PAYLOAD_TOO_LARGE,
            "too_large",
            "the request is too large",
        );
    };
    let Ok(request) = serde_json::from_slice::<Value>(&bytes) else {
        return error(
            StatusCode::BAD_REQUEST,
            "bad_request",
            "targets are required",
        );
    };
    let targets: Vec<String> = request
        .get("targets")
        .and_then(Value::as_array)
        .map(|list| {
            list.iter()
                .filter_map(Value::as_str)
                .take(MAX_PROBE_TARGETS)
                .map(str::to_owned)
                .collect()
        })
        .unwrap_or_default();
    let tries = targets.iter().map(|target| async move {
        let connect = tokio::net::TcpStream::connect(target.as_str());
        matches!(
            tokio::time::timeout(Duration::from_millis(1500), connect).await,
            Ok(Ok(_))
        )
    });
    let outcomes = futures_util::future::join_all(tries).await;
    let reachable: Vec<&String> = targets
        .iter()
        .zip(outcomes)
        .filter_map(|(target, reached)| reached.then_some(target))
        .collect();
    ok_json(&json!({ "reachable": reachable }))
}

async fn idle_watch(shared: Arc<Shared>) {
    let mut tick = tokio::time::interval(Duration::from_secs(2));
    loop {
        tick.tick().await;
        let running = matches!(*shared.scan.lock().await, Scan::Running);
        if !running && shared.idle_for() >= shared.config.idle {
            tracing::info!("idle for {} seconds: exiting", shared.config.idle.as_secs());
            shared.shutdown.notify_one();
            return;
        }
    }
}

async fn terminated() {
    #[cfg(unix)]
    {
        use tokio::signal::unix::{SignalKind, signal};
        if let Ok(mut term) = signal(SignalKind::terminate()) {
            term.recv().await;
            return;
        }
    }
    let _ = tokio::signal::ctrl_c().await;
}

pub(crate) async fn run(_args: &[String]) -> ExitCode {
    let _ = tracing_subscriber::fmt()
        .with_env_filter(
            tracing_subscriber::EnvFilter::try_from_default_env()
                .unwrap_or_else(|_| tracing_subscriber::EnvFilter::new("info")),
        )
        .with_writer(std::io::stderr)
        .try_init();
    let config = match Config::from_env() {
        Ok(config) => config,
        Err(message) => {
            eprintln!("weldsuite-scanner agent: {message}");
            return ExitCode::from(2);
        }
    };
    for dir in ["tmp", "upload"] {
        if let Err(e) = std::fs::create_dir_all(config.work.join(dir)) {
            eprintln!(
                "weldsuite-scanner agent: cannot write {}: {e}",
                config.work.display()
            );
            return ExitCode::FAILURE;
        }
    }
    let port = u16::try_from(env_u64("AGENT_PORT", u64::from(AGENT_PORT))).unwrap_or(AGENT_PORT);
    let listener = match tokio::net::TcpListener::bind(("0.0.0.0", port)).await {
        Ok(listener) => listener,
        Err(e) => {
            eprintln!("weldsuite-scanner agent: cannot listen on port {port}: {e}");
            return ExitCode::FAILURE;
        }
    };
    tracing::info!(
        port,
        idle_seconds = config.idle.as_secs(),
        "scanner agent listening"
    );
    let shared = Shared::new(config);
    tokio::spawn(idle_watch(shared.clone()));
    let stop = shared.clone();
    let served = axum::serve(listener, router(shared))
        .with_graceful_shutdown(async move {
            tokio::select! {
                () = stop.shutdown.notified() => {}
                () = terminated() => {}
            }
        })
        .await;
    match served {
        Ok(()) => ExitCode::SUCCESS,
        Err(e) => {
            eprintln!("weldsuite-scanner agent: {e}");
            ExitCode::FAILURE
        }
    }
}

#[cfg(test)]
mod tests {
    use axum::http::Method;
    use tower::ServiceExt;

    use super::*;

    const TOKEN: &str = "pod-token-123";

    fn shared(name: &str) -> Arc<Shared> {
        let work =
            std::env::temp_dir().join(format!("scanner-agent-{name}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&work);
        std::fs::create_dir_all(&work).expect("work");
        Shared::new(Config {
            token_sha256: Sha256::digest(TOKEN.as_bytes()).into(),
            idle: Duration::from_secs(60),
            caps: Caps {
                archive_bytes: 64 * 1024,
                extracted_bytes: 1 << 20,
                files: 100,
                ratio_floor: 1 << 20,
            },
            work,
        })
    }

    async fn call(
        shared: &Arc<Shared>,
        method: Method,
        uri: &str,
        token: Option<&str>,
        body: Vec<u8>,
    ) -> (StatusCode, Value) {
        let mut request = Request::builder().method(method).uri(uri);
        if let Some(token) = token {
            request = request.header(header::AUTHORIZATION, format!("Bearer {token}"));
        }
        let response = router(shared.clone())
            .oneshot(request.body(Body::from(body)).expect("request"))
            .await
            .expect("response");
        let status = response.status();
        let bytes = axum::body::to_bytes(response.into_body(), usize::MAX)
            .await
            .expect("body");
        (
            status,
            serde_json::from_slice(&bytes).unwrap_or(Value::Null),
        )
    }

    fn tar_gz(files: &[(&str, &[u8])]) -> Vec<u8> {
        let gz = flate2::write::GzEncoder::new(Vec::new(), flate2::Compression::default());
        let mut builder = tar::Builder::new(gz);
        for (path, bytes) in files {
            let mut header = tar::Header::new_gnu();
            header.set_size(bytes.len() as u64);
            header.set_mode(0o644);
            header.set_cksum();
            builder
                .append_data(&mut header, path, *bytes)
                .expect("entry");
        }
        builder.into_inner().expect("tar").finish().expect("gz")
    }

    #[tokio::test]
    async fn health_is_open_everything_else_needs_the_token() {
        let shared = shared("auth");
        let (status, body) = call(&shared, Method::GET, "/v1/health", None, vec![]).await;
        assert_eq!(status, StatusCode::OK);
        assert_eq!(body["ok"], true);
        assert!(body["scanners"]["scanner"].is_string());
        for token in [None, Some("wrong"), Some("")] {
            let (status, body) = call(&shared, Method::GET, "/v1/scan", token, vec![]).await;
            assert_eq!(status, StatusCode::UNAUTHORIZED, "{token:?}");
            assert_eq!(body["error"]["code"], "unauthorized");
        }
        let (status, body) = call(&shared, Method::GET, "/v1/scan", Some(TOKEN), vec![]).await;
        assert_eq!(status, StatusCode::OK);
        assert_eq!(body["state"], "idle");
    }

    #[test]
    fn digests_compare_in_constant_time_and_config_is_strict() {
        let a: [u8; 32] = Sha256::digest(b"a").into();
        let b: [u8; 32] = Sha256::digest(b"b").into();
        assert!(same_digest(&a, &a));
        assert!(!same_digest(&a, &b));
        assert!(parse_sha256(&hex::encode(a)).is_some());
        assert!(parse_sha256("zz").is_none());
        assert!(parse_sha256("abcd").is_none());
    }

    #[tokio::test]
    async fn snapshot_upload_extracts_and_answers_counts() {
        let shared = shared("snapshot");
        let archive = tar_gz(&[("repo-1/src/a.js", b"hello"), ("repo-1/b.txt", b"x")]);
        let (status, body) = call(
            &shared,
            Method::PUT,
            "/v1/snapshot?format=tar.gz",
            Some(TOKEN),
            archive,
        )
        .await;
        assert_eq!(status, StatusCode::OK, "{body}");
        assert_eq!(
            (body["files"].as_u64(), body["bytes"].as_u64()),
            (Some(2), Some(6))
        );
        assert!(shared.config.work.join("src/src/a.js").is_file());
    }

    #[tokio::test]
    async fn snapshot_errors_have_the_contracts_statuses() {
        let shared = shared("errors");
        let (status, _) = call(
            &shared,
            Method::PUT,
            "/v1/snapshot?format=rar",
            Some(TOKEN),
            vec![],
        )
        .await;
        assert_eq!(status, StatusCode::BAD_REQUEST);
        let (status, _) = call(
            &shared,
            Method::PUT,
            "/v1/snapshot?format=tar.gz",
            Some(TOKEN),
            vec![0u8; 70 * 1024],
        )
        .await;
        assert_eq!(status, StatusCode::PAYLOAD_TOO_LARGE);
        let (status, _) = call(
            &shared,
            Method::PUT,
            "/v1/snapshot?format=tar.gz",
            Some(TOKEN),
            b"not an archive".to_vec(),
        )
        .await;
        assert_eq!(status, StatusCode::UNPROCESSABLE_ENTITY);
        let many: Vec<(String, Vec<u8>)> =
            (0..101).map(|n| (format!("f{n}"), vec![b'x'])).collect();
        let refs: Vec<(&str, &[u8])> = many
            .iter()
            .map(|(p, b)| (p.as_str(), b.as_slice()))
            .collect();
        let (status, _) = call(
            &shared,
            Method::PUT,
            "/v1/snapshot?format=tar.gz",
            Some(TOKEN),
            tar_gz(&refs),
        )
        .await;
        assert_eq!(status, StatusCode::PAYLOAD_TOO_LARGE);
    }

    #[tokio::test]
    async fn diff_upload_writes_stubs() {
        let shared = shared("diff");
        let diff =
            "diff --git a/a.js b/a.js\n--- a/a.js\n+++ b/a.js\n@@ -0,0 +1,2 @@\n+one\n+two\n";
        let (status, body) = call(
            &shared,
            Method::PUT,
            "/v1/diff",
            Some(TOKEN),
            diff.as_bytes().to_vec(),
        )
        .await;
        assert_eq!(status, StatusCode::OK);
        assert_eq!(body["files"], 1);
        assert_eq!(
            std::fs::read_to_string(shared.config.work.join("diff/a.js")).expect("stub"),
            "one\ntwo\n"
        );
    }

    #[tokio::test]
    async fn a_scan_needs_a_snapshot_and_runs_once() {
        let shared = shared("scan");
        let request =
            json!({ "scanId": "msc_1", "kinds": ["secret"], "secretKey": "00" }).to_string();
        let (status, body) = call(
            &shared,
            Method::POST,
            "/v1/scan",
            Some(TOKEN),
            request.clone().into_bytes(),
        )
        .await;
        assert_eq!(status, StatusCode::BAD_REQUEST, "{body}");
        let archive = tar_gz(&[("a.txt", b"x")]);
        call(
            &shared,
            Method::PUT,
            "/v1/snapshot?format=tar.gz",
            Some(TOKEN),
            archive,
        )
        .await;
        let (status, body) = call(
            &shared,
            Method::POST,
            "/v1/scan",
            Some(TOKEN),
            request.clone().into_bytes(),
        )
        .await;
        assert_eq!(status, StatusCode::ACCEPTED);
        assert_eq!(body["state"], "running");
        let (status, _) = call(
            &shared,
            Method::POST,
            "/v1/scan",
            Some(TOKEN),
            request.into_bytes(),
        )
        .await;
        assert_eq!(status, StatusCode::CONFLICT);
        let mut last = Value::Null;
        for _ in 0..100 {
            let (_, body) = call(&shared, Method::GET, "/v1/scan", Some(TOKEN), vec![]).await;
            if body["state"] != "running" {
                last = body;
                break;
            }
            tokio::time::sleep(Duration::from_millis(100)).await;
        }
        // The tools are not installed here: every step fails, which is a
        // `failed` scan with a results document that still validates.
        assert_eq!(last["state"], "failed", "{last}");
        let results = serde_json::to_vec(&last["results"]).expect("json");
        let request: ScanRequest = serde_json::from_value(
            json!({ "scanId": "msc_1", "kinds": ["secret"], "secretKey": "00" }),
        )
        .expect("request");
        let validated = weldsuite_merge_scan::results::validate(&results, &request).expect("valid");
        assert_eq!(validated.status, PodStatus::Failed);
        assert_eq!(validated.stats.steps[0].name, "betterleaks");
        assert!(!validated.stats.steps[0].ok);
    }

    #[tokio::test]
    async fn probe_reports_what_connects() {
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0")
            .await
            .expect("bind");
        let open = listener.local_addr().expect("addr").to_string();
        let shared = shared("probe");
        let body = json!({ "targets": [open, "127.0.0.1:1"] }).to_string();
        let (status, answer) = call(
            &shared,
            Method::POST,
            "/v1/probe",
            Some(TOKEN),
            body.into_bytes(),
        )
        .await;
        assert_eq!(status, StatusCode::OK);
        assert_eq!(answer["reachable"].as_array().map(Vec::len), Some(1));
    }
}
