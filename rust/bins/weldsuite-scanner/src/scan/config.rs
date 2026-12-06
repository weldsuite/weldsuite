//! Trivy in `config` mode: `IaC` misconfigurations from the checks embedded in
//! the binary. Offline flags, a fresh empty cache folder (a bundle planted
//! there would be loaded) and an empty working directory (Trivy reads
//! `trivy.yaml` and `.trivyignore` from there).

use std::collections::HashSet;

use serde_json::Value;
use weldsuite_merge_scan::paths;
use weldsuite_merge_scan::results::{ConfigHit, MAX_SNIPPET_LINES};

use super::exec::{self, Cmd};
use super::{Ctx, Outcome};

pub(crate) async fn run(ctx: &Ctx) -> Outcome<Vec<ConfigHit>> {
    let report = ctx.out.join("trivy.json");
    let cache = ctx.out.join("trivy-cache");
    let _ = std::fs::remove_dir_all(&cache);
    if let Err(error) = std::fs::create_dir_all(&cache) {
        let mut step = weldsuite_merge_scan::results::Step {
            name: "trivy".to_owned(),
            ..Default::default()
        };
        step.error = Some(format!("no cache folder: {}", error.kind()));
        return Outcome::new(step, Vec::new());
    }
    let mut args: Vec<std::ffi::OsString> = vec![
        "config".into(),
        "--cache-dir".into(),
        cache.into(),
        "--skip-check-update".into(),
        "--skip-version-check".into(),
        "--disable-telemetry".into(),
        // No config file of ours or the repository's.
        "--config".into(),
        "".into(),
        "--format".into(),
        "json".into(),
        "--output".into(),
        report.clone().into(),
        "--quiet".into(),
    ];
    for dir in paths::VENDORED_DIRS {
        args.push("--skip-dirs".into());
        args.push(format!("**/{dir}").into());
    }
    args.push(ctx.src.clone().into());
    let ran = exec::run(Cmd {
        program: "trivy",
        args,
        cwd: ctx.empty.clone(),
        stdout: ctx.out.join("trivy.out"),
        stderr: ctx.out.join("trivy.err"),
        timeout: ctx.timeouts.trivy,
        tmp: ctx.tmp.clone(),
        env: vec![],
    })
    .await;
    let mut step = ctx.step("trivy", &ran, &[0]);
    if step.ok && !report.exists() {
        step.ok = false;
        step.error = Some("no report was written".to_owned());
    }
    if !step.ok {
        tracing::warn!(
            stderr_bytes = exec::log_size(&ctx.out.join("trivy.err")),
            "trivy failed"
        );
        return Outcome::new(step, Vec::new());
    }
    let snippets = ctx.request.store_snippets;
    let ignore = ctx.request.ignore_paths.clone();
    let allowed: Option<HashSet<String>> = ctx
        .request
        .targets
        .as_ref()
        .map(|t| t.iter().cloned().collect());
    let hits = tokio::task::spawn_blocking(move || {
        let raw = std::fs::read(&report).map_err(|_| "the report is unreadable".to_owned())?;
        parse_report(&raw, snippets, allowed.as_ref(), &ignore)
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

fn parse_report(
    raw: &[u8],
    snippets: bool,
    targets: Option<&HashSet<String>>,
    ignore: &[String],
) -> Result<Vec<ConfigHit>, String> {
    let doc: Value =
        serde_json::from_slice(raw).map_err(|_| "the report is not valid JSON".to_owned())?;
    let results = doc
        .get("Results")
        .and_then(Value::as_array)
        .map(Vec::as_slice)
        .unwrap_or_default();
    let mut hits = Vec::new();
    for result in results {
        let Some(file) = result
            .get("Target")
            .and_then(Value::as_str)
            .and_then(paths::normalise)
        else {
            continue;
        };
        if paths::is_vendored(&file)
            || paths::ignored(ignore, &file)
            || targets.is_some_and(|t| !t.contains(&file))
        {
            continue;
        }
        let misconfigurations = result
            .get("Misconfigurations")
            .and_then(Value::as_array)
            .map(Vec::as_slice)
            .unwrap_or_default();
        for misconfiguration in misconfigurations {
            if misconfiguration.get("Status").and_then(Value::as_str) == Some("PASS") {
                continue;
            }
            if let Some(hit) = hit(misconfiguration, &file, snippets) {
                hits.push(hit);
            }
        }
    }
    Ok(hits)
}

fn text(value: &Value, field: &str) -> String {
    value
        .get(field)
        .and_then(Value::as_str)
        .unwrap_or_default()
        .to_owned()
}

fn hit(misconfiguration: &Value, file: &str, snippets: bool) -> Option<ConfigHit> {
    let check_id = ["ID", "AVDID"]
        .iter()
        .map(|f| text(misconfiguration, f))
        .find(|id| !id.is_empty())?;
    let cause = misconfiguration.get("CauseMetadata");
    let line = |field: &str| {
        cause
            .and_then(|c| c.get(field))
            .and_then(Value::as_u64)
            .and_then(|l| u32::try_from(l).ok())
            .filter(|l| *l > 0)
    };
    let mut references: Vec<String> = Vec::new();
    references.extend(
        misconfiguration
            .get("PrimaryURL")
            .and_then(Value::as_str)
            .map(str::to_owned),
    );
    references.extend(
        misconfiguration
            .get("References")
            .and_then(Value::as_array)
            .into_iter()
            .flatten()
            .filter_map(Value::as_str)
            .map(str::to_owned),
    );
    let mut seen = HashSet::new();
    references.retain(|reference| seen.insert(reference.clone()));
    let resolution = text(misconfiguration, "Resolution");
    Some(ConfigHit {
        check_id,
        file: file.to_owned(),
        start_line: line("StartLine"),
        end_line: line("EndLine"),
        severity: text(misconfiguration, "Severity"),
        title: text(misconfiguration, "Title"),
        message: text(misconfiguration, "Message"),
        resource: cause.map(|c| text(c, "Resource")).unwrap_or_default(),
        resolution: (!resolution.is_empty()).then_some(resolution),
        references,
        snippet: snippets.then(|| snippet(cause)).flatten(),
    })
}

/// The code Trivy shows for the failing lines, at most ten.
fn snippet(cause: Option<&Value>) -> Option<String> {
    let lines = cause?
        .get("Code")?
        .get("Lines")?
        .as_array()?
        .iter()
        .filter_map(|l| l.get("Content").and_then(Value::as_str))
        .take(MAX_SNIPPET_LINES)
        .collect::<Vec<_>>();
    let text = lines.join("\n");
    (!text.trim().is_empty()).then_some(text)
}

#[cfg(test)]
mod tests {
    use serde_json::json;

    use super::*;

    fn report() -> Vec<u8> {
        json!({ "Results": [
            { "Target": "Dockerfile", "Class": "config", "Misconfigurations": [
                { "ID": "DS-0002", "Title": "Image user should not be 'root'", "Message": "Specify a USER",
                  "Resolution": "Add a USER line", "Severity": "HIGH", "PrimaryURL": "https://avd.example/ds-0002",
                  "References": ["https://docs.example/docker", "https://avd.example/ds-0002"], "Status": "FAIL",
                  "CauseMetadata": { "Resource": "", "StartLine": 3, "EndLine": 4,
                    "Code": { "Lines": [{ "Content": "FROM node" }, { "Content": "COPY . ." }] } } },
                { "ID": "DS-0099", "Severity": "LOW", "Status": "PASS" },
                { "AVDID": "AVD-KSV-0001", "Severity": "CRITICAL", "Status": "FAIL", "CauseMetadata": { "Resource": "Deployment/api" } },
            ]},
            { "Target": "node_modules/x/Dockerfile", "Misconfigurations": [{ "ID": "DS-0002", "Status": "FAIL" }] },
            { "Target": "deploy/k8s.yaml", "Misconfigurations": [{ "ID": "KSV001", "Status": "FAIL" }] },
        ]}).to_string().into_bytes()
    }

    #[test]
    fn failures_become_hits_and_passes_and_vendored_do_not() {
        let hits = parse_report(&report(), true, None, &[]).expect("hits");
        assert_eq!(hits.len(), 3);
        let root = &hits[0];
        assert_eq!(root.check_id, "DS-0002");
        assert_eq!(root.file, "Dockerfile");
        assert_eq!((root.start_line, root.end_line), (Some(3), Some(4)));
        assert_eq!(root.severity, "HIGH");
        assert_eq!(root.resolution.as_deref(), Some("Add a USER line"));
        assert_eq!(root.snippet.as_deref(), Some("FROM node\nCOPY . ."));
        assert_eq!(root.references.len(), 2);
        assert_eq!(hits[1].check_id, "AVD-KSV-0001");
        assert_eq!(hits[1].resource, "Deployment/api");
    }

    #[test]
    fn targets_ignores_and_snippets() {
        let only: HashSet<String> = ["Dockerfile".to_owned()].into();
        let hits = parse_report(&report(), false, Some(&only), &[]).expect("hits");
        assert_eq!(hits.len(), 2);
        assert!(hits.iter().all(|h| h.snippet.is_none()));
        let hits = parse_report(&report(), true, None, &["deploy/".to_owned()]).expect("hits");
        assert!(hits.iter().all(|h| h.file == "Dockerfile"));
        assert!(parse_report(b"x", true, None, &[]).is_err());
    }
}
