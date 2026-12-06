//! `weldsuite-scan`: the tools over an extracted snapshot, one results
//! document out (`weldsuite-scanner scan <dir> <request.json> [--diff <dir>]
//! [--work <dir>]`, or in-process from the agent).
//!
//! Each tool is its own step with a timeout, a duration, an exit code and a
//! finding count; a failed step makes the scan `partial`, not failed.

mod code;
mod config;
mod exec;
mod inventory;
mod secrets;

use std::collections::BTreeMap;
use std::path::{Path, PathBuf};
use std::process::ExitCode;
use std::sync::atomic::{AtomicU64, Ordering};
use std::time::{Duration, Instant};

use weldsuite_merge_scan::results::{
    MAX_FINDINGS, MAX_RESULTS_BYTES, PodResults, PodStatus, SecretSource, Stats, Step,
    ValidatedResults,
};
use weldsuite_merge_scan::{Kind, ScanMode, ScanRequest};

/// Where the image records its tool versions.
const DEFAULT_VERSIONS_FILE: &str = "/usr/local/share/weldsuite-scanner/versions.json";

/// The per-tool time limits and Opengrep's resources.
pub(crate) struct Timeouts {
    pub scalibr: Duration,
    pub betterleaks: Duration,
    pub opengrep: Duration,
    pub trivy: Duration,
    pub opengrep_jobs: u32,
    pub opengrep_max_memory_mb: u32,
}

fn env_u64(name: &str, default: u64) -> u64 {
    std::env::var(name)
        .ok()
        .and_then(|v| v.parse().ok())
        .unwrap_or(default)
}

impl Timeouts {
    pub(crate) fn from_env() -> Self {
        let secs = |name, default| Duration::from_secs(env_u64(name, default));
        Self {
            scalibr: secs("SCANNER_SCALIBR_TIMEOUT_SECONDS", 480),
            betterleaks: secs("SCANNER_BETTERLEAKS_TIMEOUT_SECONDS", 240),
            opengrep: secs("SCANNER_OPENGREP_TIMEOUT_SECONDS", 600),
            trivy: secs("SCANNER_TRIVY_TIMEOUT_SECONDS", 240),
            opengrep_jobs: u32::try_from(env_u64("SCANNER_OPENGREP_JOBS", 2)).unwrap_or(2),
            opengrep_max_memory_mb: u32::try_from(env_u64("SCANNER_OPENGREP_MAX_MEMORY_MB", 1536))
                .unwrap_or(1536),
        }
    }
}

/// What the steps share.
pub(crate) struct Ctx {
    pub src: PathBuf,
    pub request: ScanRequest,
    /// Tool outputs (a fresh folder under the work dir).
    pub out: PathBuf,
    /// An empty folder: every tool's working directory.
    pub empty: PathBuf,
    pub tmp: PathBuf,
    pub rules: PathBuf,
    pub timeouts: Timeouts,
    /// The largest peak memory of any tool process, in bytes.
    pub peak_rss: AtomicU64,
}

/// A step and what it produced.
pub(crate) struct Outcome<T> {
    pub step: Step,
    pub value: T,
}

impl<T> Outcome<T> {
    pub(crate) fn new(step: Step, value: T) -> Self {
        Self { step, value }
    }
}

impl Ctx {
    /// The [`Step`] of a finished run; `ok_codes` are the exit codes that
    /// mean the tool worked.
    pub(crate) fn step(&self, name: &str, ran: &exec::Ran, ok_codes: &[i32]) -> Step {
        let error = ran.failure(ok_codes);
        if let Some(rss) = ran.peak_rss {
            self.peak_rss.fetch_max(rss, Ordering::Relaxed);
        }
        Step {
            name: name.to_owned(),
            ok: error.is_none(),
            duration_ms: ran.duration_ms(),
            exit_code: ran.exit_code,
            error,
            findings: None,
        }
    }
}

/// The image's tool and rule-pack versions plus the scanner's own.
pub(crate) fn scanner_versions() -> BTreeMap<String, String> {
    let file =
        std::env::var("SCANNER_VERSIONS_FILE").unwrap_or_else(|_| DEFAULT_VERSIONS_FILE.to_owned());
    let mut versions: BTreeMap<String, String> = std::fs::read(&file)
        .ok()
        .and_then(|raw| serde_json::from_slice(&raw).ok())
        .unwrap_or_default();
    let image = versions.remove("image");
    let own = env!("CARGO_PKG_VERSION");
    versions.insert(
        "scanner".to_owned(),
        image.map_or_else(|| own.to_owned(), |rev| format!("{own}+{rev}")),
    );
    versions
}

/// The image's tool and rule-pack versions, as JSON (recorded on every scan).
pub(crate) fn versions() -> String {
    serde_json::to_string(&scanner_versions()).unwrap_or_else(|_| "{}".to_owned())
}

/// The folder rules live in.
pub(crate) fn rules_dir() -> PathBuf {
    PathBuf::from(std::env::var("SCANNER_RULES_DIR").unwrap_or_else(|_| "/rules".to_owned()))
}

/// Files and bytes of a tree.
pub(crate) fn count_tree(root: &Path) -> (u64, u64) {
    let (mut files, mut bytes) = (0, 0);
    let mut stack = vec![root.to_path_buf()];
    while let Some(dir) = stack.pop() {
        let Ok(entries) = std::fs::read_dir(&dir) else {
            continue;
        };
        for entry in entries.flatten() {
            let Ok(kind) = entry.file_type() else {
                continue;
            };
            if kind.is_dir() {
                stack.push(entry.path());
            } else if kind.is_file() {
                files += 1;
                bytes += entry.metadata().map_or(0, |m| m.len());
            }
        }
    }
    (files, bytes)
}

/// Runs every scanner the request asks for over `src` (and the diff stubs in
/// `diff`, when the request wants secrets) and gathers the results.
pub(crate) async fn run_scan(
    src: &Path,
    diff: Option<&Path>,
    request: ScanRequest,
    work: &Path,
) -> PodResults {
    let started = Instant::now();
    let out = work.join("out");
    let _ = std::fs::remove_dir_all(&out);
    let empty = work.join("empty");
    let tmp = work.join("tmp");
    for dir in [&out, &empty, &tmp] {
        let _ = std::fs::create_dir_all(dir);
    }
    let (files, bytes) = count_tree(src);
    let ctx = Ctx {
        src: src.to_path_buf(),
        request,
        out,
        empty,
        tmp,
        rules: rules_dir(),
        timeouts: Timeouts::from_env(),
        peak_rss: AtomicU64::new(0),
    };
    let req = &ctx.request;
    let full = req.mode == ScanMode::Full;
    let mut steps = Vec::new();
    let mut results = PodResults {
        scan_id: req.scan_id.clone(),
        status: PodStatus::Succeeded,
        scanners: scanner_versions(),
        stats: Stats::default(),
        sbom: None,
        secrets: Vec::new(),
        code: Vec::new(),
        config: Vec::new(),
        truncated: false,
    };
    if req.wants_inventory() {
        let outcome = inventory::run(&ctx).await;
        results.sbom = outcome.value.sbom;
        results.truncated |= outcome.value.truncated;
        steps.push(outcome.step);
    }
    if full && req.wants(Kind::Secret) {
        if req.secrets_in_snapshot {
            let o = secrets::run(&ctx, "betterleaks", &ctx.src, SecretSource::Snapshot).await;
            results.secrets.extend(o.value);
            steps.push(o.step);
        }
        if let Some(diff) = diff.filter(|d| d.is_dir()) {
            let o = secrets::run(&ctx, "betterleaks-diff", diff, SecretSource::Diff).await;
            results.secrets.extend(o.value);
            steps.push(o.step);
        }
    }
    if full && req.wants(Kind::Code) {
        let o = code::run(&ctx).await;
        results.code = o.value;
        steps.push(o.step);
    }
    if full && req.wants(Kind::Config) {
        let o = config::run(&ctx).await;
        results.config = o.value;
        steps.push(o.step);
    }
    results.status = status_of(&steps);
    results.stats = Stats {
        files,
        bytes,
        duration_ms: u64::try_from(started.elapsed().as_millis()).unwrap_or(u64::MAX),
        steps,
        max_rss_bytes: Some(ctx.peak_rss.load(Ordering::Relaxed)).filter(|&rss| rss > 0),
    };
    drop_snippets_near_secrets(&mut results);
    fit(&mut results);
    results
}

/// How far from a finding a secret still keeps its snippet out.
const SECRET_SNIPPET_MARGIN: u32 = 10;

/// A code or config finding's snippet is source text: when a secret was found
/// in the same file within a few lines of the finding, the snippet could
/// carry it (a "hard-coded credentials" rule matches the very line), and the
/// results never hold one. Such snippets are dropped; the finding stays.
fn drop_snippets_near_secrets(results: &mut PodResults) {
    if results.secrets.is_empty() {
        return;
    }
    let near = |file: &str, from: u32, to: u32| {
        results.secrets.iter().any(|secret| {
            secret.file == file
                && secret.end_line.unwrap_or(secret.start_line) + SECRET_SNIPPET_MARGIN >= from
                && secret.start_line <= to.saturating_add(SECRET_SNIPPET_MARGIN)
        })
    };
    let code: Vec<bool> = results
        .code
        .iter()
        .map(|hit| {
            hit.snippet.is_some()
                && near(
                    &hit.file,
                    hit.start_line,
                    hit.end_line.unwrap_or(hit.start_line),
                )
        })
        .collect();
    let config: Vec<bool> = results
        .config
        .iter()
        .map(|hit| {
            let from = hit.start_line.unwrap_or(0);
            hit.snippet.is_some() && near(&hit.file, from, hit.end_line.unwrap_or(from))
        })
        .collect();
    for (hit, drop) in results.code.iter_mut().zip(code) {
        if drop {
            hit.snippet = None;
        }
    }
    for (hit, drop) in results.config.iter_mut().zip(config) {
        if drop {
            hit.snippet = None;
        }
    }
}

/// `succeeded` when every step ran, `partial` when some did, `failed` when
/// steps were asked for and none did.
fn status_of(steps: &[Step]) -> PodStatus {
    let ok = steps.iter().filter(|s| s.ok).count();
    if ok == steps.len() {
        PodStatus::Succeeded
    } else if ok > 0 {
        PodStatus::Partial
    } else {
        PodStatus::Failed
    }
}

/// Keeps the document under the server's caps: at most [`MAX_FINDINGS`]
/// findings and [`MAX_RESULTS_BYTES`] bytes, `truncated` when it cut.
fn fit(results: &mut PodResults) {
    let total = results.secrets.len() + results.code.len() + results.config.len();
    if total > MAX_FINDINGS {
        results.truncated = true;
        let secrets = results.secrets.len().min(MAX_FINDINGS);
        results.secrets.truncate(secrets);
        let code = results.code.len().min(MAX_FINDINGS - secrets);
        results.code.truncate(code);
        results.config.truncate(MAX_FINDINGS - secrets - code);
    }
    let budget = MAX_RESULTS_BYTES - 1024 * 1024;
    loop {
        let size = serde_json::to_vec(results).map_or(0, |v| v.len());
        if size <= budget {
            return;
        }
        results.truncated = true;
        let (s, c, g) = (
            results.secrets.len(),
            results.code.len(),
            results.config.len(),
        );
        if s.max(c).max(g) == 0 {
            results.sbom = None;
            return;
        }
        if c >= s && c >= g {
            results.code.truncate(c / 2);
        } else if g >= s {
            results.config.truncate(g / 2);
        } else {
            results.secrets.truncate(s / 2);
        }
    }
}

/// `weldsuite-scanner scan <dir> <request.json> [--diff <dir>] [--work <dir>]`.
pub(crate) async fn run(args: &[String]) -> ExitCode {
    let _ = tracing_subscriber::fmt()
        .with_env_filter(
            tracing_subscriber::EnvFilter::try_from_default_env()
                .unwrap_or_else(|_| tracing_subscriber::EnvFilter::new("info")),
        )
        .with_writer(std::io::stderr)
        .try_init();
    let mut positional = Vec::new();
    let (mut diff, mut work) = (None, None);
    let mut iter = args.iter();
    while let Some(arg) = iter.next() {
        match arg.as_str() {
            "--diff" => diff = iter.next().map(PathBuf::from),
            "--work" => work = iter.next().map(PathBuf::from),
            other => positional.push(other),
        }
    }
    let [dir, request] = positional.as_slice() else {
        eprintln!(
            "usage: weldsuite-scanner scan <dir> <request.json> [--diff <dir>] [--work <dir>]"
        );
        return ExitCode::from(2);
    };
    let request: ScanRequest = match std::fs::read(request)
        .map_err(|e| e.to_string())
        .and_then(|raw| serde_json::from_slice(&raw).map_err(|e| e.to_string()))
    {
        Ok(request) => request,
        Err(error) => {
            eprintln!("weldsuite-scanner scan: the request: {error}");
            return ExitCode::from(2);
        }
    };
    let work = work.unwrap_or_else(|| {
        PathBuf::from(std::env::var("SCANNER_WORK_DIR").unwrap_or_else(|_| "/scratch".to_owned()))
    });
    let results = run_scan(Path::new(dir), diff.as_deref(), request, &work).await;
    match serde_json::to_string(&results) {
        Ok(json) => println!("{json}"),
        Err(error) => {
            eprintln!("weldsuite-scanner scan: {error}");
            return ExitCode::FAILURE;
        }
    }
    if results.status == PodStatus::Failed {
        ExitCode::FAILURE
    } else {
        ExitCode::SUCCESS
    }
}

/// `weldsuite-scanner validate <results.json> <request.json>`: checks a
/// results document the way the server does and prints what it found.
pub(crate) fn validate(args: &[String]) -> ExitCode {
    let [results, request] = args else {
        eprintln!("usage: weldsuite-scanner validate <results.json> <request.json>");
        return ExitCode::from(2);
    };
    let read = |path: &String| std::fs::read(path).map_err(|e| format!("{path}: {e}"));
    let outcome = read(results).and_then(|raw| {
        let request: ScanRequest =
            serde_json::from_slice(&read(request)?).map_err(|e| format!("the request: {e}"))?;
        weldsuite_merge_scan::results::validate(&raw, &request).map_err(|e| e.to_string())
    });
    match outcome {
        Ok(valid) => {
            // Counts only, never a hit's content.
            let ValidatedResults {
                status,
                secrets: leaked,
                code,
                config,
                sbom,
                rejected,
                ..
            } = valid;
            let components = sbom.map_or(0, |s| s.components.len());
            println!(
                "valid: status {}, {} secrets, {} code, {} config, {components} components, {rejected} rejected",
                status.as_str(),
                leaked.len(),
                code.len(),
                config.len(),
            );
            ExitCode::SUCCESS
        }
        Err(error) => {
            eprintln!("invalid: {error}");
            ExitCode::FAILURE
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn snippets_next_to_a_secret_are_dropped() {
        use weldsuite_merge_scan::results::{CodeHit, ConfigHit, SecretHit};
        let secret = SecretHit {
            file: "src/config.js".to_owned(),
            start_line: 5,
            end_line: Some(5),
            ..SecretHit::default()
        };
        let code = |file: &str, line: u32| CodeHit {
            file: file.to_owned(),
            start_line: line,
            snippet: Some("x".to_owned()),
            ..CodeHit::default()
        };
        let mut results = PodResults {
            scan_id: "msc_1".to_owned(),
            status: PodStatus::Succeeded,
            scanners: BTreeMap::new(),
            stats: Stats::default(),
            sbom: None,
            secrets: vec![secret],
            code: vec![
                code("src/config.js", 6),
                code("src/config.js", 40),
                code("src/other.js", 5),
            ],
            config: vec![ConfigHit {
                file: "src/config.js".to_owned(),
                start_line: Some(1),
                snippet: Some("y".to_owned()),
                ..ConfigHit::default()
            }],
            truncated: false,
        };
        drop_snippets_near_secrets(&mut results);
        let kept: Vec<bool> = results.code.iter().map(|h| h.snippet.is_some()).collect();
        assert_eq!(kept, vec![false, true, true]);
        assert!(results.config[0].snippet.is_none());
    }

    fn step(ok: bool) -> Step {
        Step {
            name: "x".to_owned(),
            ok,
            ..Step::default()
        }
    }

    #[test]
    fn status_follows_the_steps() {
        assert_eq!(status_of(&[]), PodStatus::Succeeded);
        assert_eq!(status_of(&[step(true), step(true)]), PodStatus::Succeeded);
        assert_eq!(status_of(&[step(true), step(false)]), PodStatus::Partial);
        assert_eq!(status_of(&[step(false)]), PodStatus::Failed);
    }

    #[test]
    fn versions_include_the_scanner_itself() {
        let versions = scanner_versions();
        assert!(versions["scanner"].starts_with(env!("CARGO_PKG_VERSION")));
    }
}
