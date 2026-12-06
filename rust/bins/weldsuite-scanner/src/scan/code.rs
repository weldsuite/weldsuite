//! Opengrep: code findings from the rule pack in `SCANNER_RULES_DIR`
//! (`/rules`). Only `--config <pack>` (no registry, no `SEMGREP_RULES`, no
//! repository config), vendored folders skipped, `-j 2`, a memory cap. Exit
//! 2 means a rule or a file failed to parse and still leaves results.

use std::collections::HashSet;
use std::ffi::OsString;
use std::path::{Path, PathBuf};

use serde_json::Value;
use weldsuite_merge_scan::fingerprint;
use weldsuite_merge_scan::paths;
use weldsuite_merge_scan::results::{CodeHit, MAX_SNIPPET_LINES};

use super::exec::{self, Cmd};
use super::{Ctx, Outcome};

/// Above this many changed files the whole snapshot is scanned and the
/// results filtered, instead of a command line of paths.
const MAX_TARGET_ARGS: usize = 1500;
/// The most of a file read back for a match's lines.
const MAX_FILE_BYTES: u64 = 4 * 1024 * 1024;

pub(crate) async fn run(ctx: &Ctx) -> Outcome<Vec<CodeHit>> {
    let report = ctx.out.join("opengrep.json");
    let mut args: Vec<OsString> = vec![
        "scan".into(),
        "--config".into(),
        ctx.rules.clone().into(),
        "--json".into(),
        "--output".into(),
        report.clone().into(),
        // The rules' own ids, not the folder-prefixed ones: the policy's
        // disabled rules and the fingerprints name these.
        "--no-rewrite-rule-ids".into(),
        "-j".into(),
        ctx.timeouts.opengrep_jobs.to_string().into(),
        "--max-memory".into(),
        ctx.timeouts.opengrep_max_memory_mb.to_string().into(),
        "--no-git-ignore".into(),
        "--x-ignore-semgrepignore-files".into(),
        "--quiet".into(),
    ];
    for dir in paths::VENDORED_DIRS {
        args.push("--exclude".into());
        args.push(dir.into());
    }
    let targets = target_paths(ctx);
    if targets.as_ref().is_some_and(Vec::is_empty) {
        // A pull request that changes no scannable file.
        return Outcome::new(skipped_step(), Vec::new());
    }
    match &targets {
        Some(files) => args.extend(files.iter().map(|f| OsString::from(ctx.src.join(f)))),
        None => args.push(ctx.src.clone().into()),
    }
    let ran = exec::run(Cmd {
        program: "opengrep",
        args,
        cwd: ctx.empty.clone(),
        stdout: ctx.out.join("opengrep.out"),
        stderr: ctx.out.join("opengrep.err"),
        timeout: ctx.timeouts.opengrep,
        tmp: ctx.tmp.clone(),
        // Nothing but our own pack.
        env: vec![],
    })
    .await;
    // 2: some rule or file failed to parse; the results are still written.
    let mut step = ctx.step("opengrep", &ran, &[0, 1, 2]);
    if step.ok && !report.exists() {
        step.ok = false;
        step.error = Some("no report was written".to_owned());
    }
    if !step.ok {
        tracing::warn!(
            stderr_bytes = exec::log_size(&ctx.out.join("opengrep.err")),
            "opengrep failed"
        );
        return Outcome::new(step, Vec::new());
    }
    let src = ctx.src.clone();
    let snippets = ctx.request.store_snippets;
    let ignore = ctx.request.ignore_paths.clone();
    let allowed: Option<HashSet<String>> = ctx
        .request
        .targets
        .as_ref()
        .map(|t| t.iter().cloned().collect());
    let hits = tokio::task::spawn_blocking(move || {
        let raw = std::fs::read(&report).map_err(|_| "the report is unreadable".to_owned())?;
        parse_report(&raw, &src, snippets, allowed.as_ref(), &ignore)
    })
    .await;
    match hits {
        Ok(Ok(hits)) => {
            step.findings = Some(u64::try_from(hits.len()).unwrap_or(u64::MAX));
            Outcome::new(step, hits)
        }
        Ok(Err(error)) => {
            step.ok = false;
            step.error = Some(error);
            Outcome::new(step, Vec::new())
        }
        Err(_) => {
            step.ok = false;
            step.error = Some("the report could not be read".to_owned());
            Outcome::new(step, Vec::new())
        }
    }
}

fn skipped_step() -> weldsuite_merge_scan::results::Step {
    weldsuite_merge_scan::results::Step {
        name: "opengrep".to_owned(),
        ok: true,
        findings: Some(0),
        ..Default::default()
    }
}

/// The changed files to scan, when the request names them and they are few
/// enough and exist.
fn target_paths(ctx: &Ctx) -> Option<Vec<String>> {
    let targets = ctx.request.targets.as_ref()?;
    if targets.len() > MAX_TARGET_ARGS {
        return None;
    }
    let files: Vec<String> = targets
        .iter()
        .filter_map(|t| paths::normalise(t))
        .filter(|t| !paths::is_vendored(t) && !paths::ignored(&ctx.request.ignore_paths, t))
        .filter(|t| ctx.src.join(t).is_file())
        .collect();
    // No file to scan is an empty scan, not a scan of everything.
    Some(files)
}

/// Opengrep's JSON into hits: paths inside the snapshot, vendored and ignored
/// paths and (for a pull request) unchanged files left out.
fn parse_report(
    raw: &[u8],
    src: &Path,
    snippets: bool,
    targets: Option<&HashSet<String>>,
    ignore: &[String],
) -> Result<Vec<CodeHit>, String> {
    let doc: Value =
        serde_json::from_slice(raw).map_err(|_| "the report is not valid JSON".to_owned())?;
    let results = doc
        .get("results")
        .and_then(Value::as_array)
        .map(Vec::as_slice)
        .unwrap_or_default();
    let mut files = FileCache::default();
    let mut hits = Vec::new();
    for result in results {
        let Some(path) = result.get("path").and_then(Value::as_str) else {
            continue;
        };
        let Some(file) = inside(path, src) else {
            continue;
        };
        if paths::is_vendored(&file)
            || paths::ignored(ignore, &file)
            || targets.is_some_and(|t| !t.contains(&file))
        {
            continue;
        }
        let extra = result.get("extra");
        let line = |which: &str| {
            result
                .get(which)
                .and_then(|p| p.get("line"))
                .and_then(Value::as_u64)
                .and_then(|l| u32::try_from(l).ok())
        };
        let (Some(start), Some(rule_id)) = (
            line("start"),
            result.get("check_id").and_then(Value::as_str),
        ) else {
            continue;
        };
        let end = line("end").unwrap_or(start).max(start);
        let matched = files
            .lines(&src.join(&file), start, end)
            .or_else(|| {
                extra
                    .and_then(|e| e.get("lines"))
                    .and_then(Value::as_str)
                    .map(str::to_owned)
            })
            .unwrap_or_default();
        let metadata = extra.and_then(|e| e.get("metadata"));
        hits.push(CodeHit {
            rule_id: rule_id.to_owned(),
            file,
            start_line: start,
            end_line: Some(end),
            level: extra
                .and_then(|e| e.get("severity"))
                .and_then(Value::as_str)
                .unwrap_or("INFO")
                .to_owned(),
            message: extra
                .and_then(|e| e.get("message"))
                .and_then(Value::as_str)
                .unwrap_or_default()
                .to_owned(),
            snippet: snippets.then(|| snippet(&matched)).flatten(),
            match_hash: fingerprint::match_hash(&matched),
            cwe: strings(metadata, "cwe"),
            owasp: strings(metadata, "owasp"),
            references: references(metadata),
        });
    }
    Ok(hits)
}

/// A path the tool reported, relative to the snapshot.
fn inside(path: &str, src: &Path) -> Option<String> {
    let reported = PathBuf::from(path);
    let relative = reported.strip_prefix(src).unwrap_or(&reported);
    paths::normalise(&relative.to_string_lossy())
}

/// The first [`MAX_SNIPPET_LINES`] lines of the match, or `None` when empty.
fn snippet(matched: &str) -> Option<String> {
    let lines: Vec<&str> = matched.lines().take(MAX_SNIPPET_LINES).collect();
    let text = lines.join("\n");
    (!text.trim().is_empty()).then_some(text)
}

/// A metadata field that is a string or a list of strings.
fn strings(metadata: Option<&Value>, field: &str) -> Vec<String> {
    match metadata.and_then(|m| m.get(field)) {
        Some(Value::String(s)) => vec![s.clone()],
        Some(Value::Array(items)) => items
            .iter()
            .filter_map(Value::as_str)
            .map(str::to_owned)
            .collect(),
        _ => Vec::new(),
    }
}

fn references(metadata: Option<&Value>) -> Vec<String> {
    let mut out = strings(metadata, "references");
    out.extend(strings(metadata, "source-rule-url"));
    out.extend(strings(metadata, "source"));
    out.retain(|r| r.starts_with("https://") || r.starts_with("http://"));
    out.dedup();
    out
}

/// The last file read, so many matches in one file read it once.
#[derive(Default)]
struct FileCache {
    path: PathBuf,
    lines: Option<Vec<String>>,
}

impl FileCache {
    /// Lines `start..=end` (1-based) of the file, as the tool counted them.
    fn lines(&mut self, path: &Path, start: u32, end: u32) -> Option<String> {
        if self.path != path {
            self.path = path.to_path_buf();
            self.lines = read_lines(path);
        }
        let lines = self.lines.as_ref()?;
        let from = usize::try_from(start.max(1) - 1).ok()?;
        let to = usize::try_from(end).ok()?.min(lines.len());
        (from < to).then(|| lines[from..to].join("\n"))
    }
}

fn read_lines(path: &Path) -> Option<Vec<String>> {
    let meta = std::fs::metadata(path).ok()?;
    if !meta.is_file() || meta.len() > MAX_FILE_BYTES {
        return None;
    }
    let bytes = std::fs::read(path).ok()?;
    Some(
        String::from_utf8_lossy(&bytes)
            .lines()
            .map(str::to_owned)
            .collect(),
    )
}

#[cfg(test)]
mod tests {
    use serde_json::json;

    use super::*;

    fn temp(name: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!("scanner-code-{name}-{}", std::process::id()));
        std::fs::create_dir_all(dir.join("src")).expect("dir");
        dir
    }

    fn report(src: &Path) -> Vec<u8> {
        json!({ "results": [
            { "check_id": "javascript_eval_rule-eval-with-expression",
              "path": format!("{}/src/app.js", src.display()),
              "start": { "line": 3, "col": 1 }, "end": { "line": 4, "col": 2 },
              "extra": { "severity": "WARNING", "message": "eval is risky", "lines": "ignored",
                "metadata": { "cwe": "CWE-95", "owasp": ["A03:2021"], "source-rule-url": "https://example.test/rule", "references": ["https://example.test/ref", "javascript:x"] } } },
            { "check_id": "r", "path": format!("{}/node_modules/x/a.js", src.display()), "start": { "line": 1 }, "end": { "line": 1 }, "extra": {} },
            { "check_id": "r", "path": format!("{}/src/other.js", src.display()), "start": { "line": 1 }, "end": { "line": 1 }, "extra": {} },
        ]}).to_string().into_bytes()
    }

    #[test]
    fn hits_carry_the_matched_lines_hash_and_metadata() {
        let src = temp("hits");
        std::fs::write(
            src.join("src/app.js"),
            "a\nb\n  const x = eval(code);\n  more( x );\nz\n",
        )
        .expect("file");
        let raw = report(&src);
        let hits = parse_report(&raw, &src, true, None, &[]).expect("hits");
        assert_eq!(hits.len(), 2, "vendored left out");
        let hit = &hits[0];
        assert_eq!(hit.rule_id, "javascript_eval_rule-eval-with-expression");
        assert_eq!(hit.file, "src/app.js");
        assert_eq!((hit.start_line, hit.end_line), (3, Some(4)));
        assert_eq!(hit.level, "WARNING");
        assert_eq!(
            hit.snippet.as_deref(),
            Some("  const x = eval(code);\n  more( x );")
        );
        assert_eq!(
            hit.match_hash,
            fingerprint::match_hash("const x = eval(code); more( x );")
        );
        assert_eq!(hit.cwe, vec!["CWE-95"]);
        assert_eq!(hit.owasp, vec!["A03:2021"]);
        assert_eq!(
            hit.references,
            vec!["https://example.test/ref", "https://example.test/rule"]
        );
        let _ = std::fs::remove_dir_all(&src);
    }

    #[test]
    fn snippets_only_when_asked_and_targets_filter() {
        let src = temp("targets");
        std::fs::write(src.join("src/app.js"), "a\nb\nc\nd\ne\n").expect("file");
        let raw = report(&src);
        let none = parse_report(&raw, &src, false, None, &[]).expect("hits");
        assert!(none.iter().all(|h| h.snippet.is_none()));
        assert!(!none[0].match_hash.is_empty(), "the hash is always there");
        let only: HashSet<String> = ["src/other.js".to_owned()].into();
        let hits = parse_report(&raw, &src, true, Some(&only), &[]).expect("hits");
        assert_eq!(hits.len(), 1);
        assert_eq!(hits[0].file, "src/other.js");
        let _ = std::fs::remove_dir_all(&src);
    }

    #[test]
    fn snippets_stop_at_ten_lines() {
        let many = (1..=15)
            .map(|n| n.to_string())
            .collect::<Vec<_>>()
            .join("\n");
        assert_eq!(snippet(&many).map(|s| s.lines().count()), Some(10));
        assert_eq!(snippet("  \n"), None);
    }

    #[test]
    fn a_bad_report_is_an_error() {
        let src = temp("bad");
        assert!(parse_report(b"nope", &src, true, None, &[]).is_err());
        assert_eq!(
            parse_report(b"{}", &src, true, None, &[]).expect("empty"),
            Vec::new()
        );
        let _ = std::fs::remove_dir_all(&src);
    }
}
