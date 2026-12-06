//! Betterleaks: secrets in the snapshot, and in the stubs of what a push or
//! pull request adds. The report holds the secrets themselves, so it lives
//! only in the pod's scratch folder, is read once and deleted, and nothing
//! of a secret leaves this module but its HMAC and its preview
//! (`weldsuite_merge_scan::fingerprint`). No log line carries a report
//! field or the tool's own output.

use std::path::{Path, PathBuf};

use serde::Deserialize;
use weldsuite_merge_scan::fingerprint;
use weldsuite_merge_scan::results::{SecretHit, SecretSource};

use super::exec::{self, Cmd};
use super::{Ctx, Outcome};

/// What a Betterleaks report entry gives (the rest is ignored on purpose:
/// `Match` repeats the secret with its context).
#[derive(Deserialize, Default)]
#[serde(default, rename_all = "PascalCase")]
struct Finding {
    #[serde(rename = "RuleID")]
    rule_id: String,
    description: String,
    start_line: u32,
    end_line: u32,
    secret: String,
    file: String,
}

/// Snapshot (`name` `betterleaks`) or diff stubs (`betterleaks-diff`).
pub(crate) async fn run(
    ctx: &Ctx,
    name: &'static str,
    root: &Path,
    source: SecretSource,
) -> Outcome<Vec<SecretHit>> {
    let report = ctx.out.join(format!("{name}.json"));
    let ran = exec::run(Cmd {
        program: "betterleaks",
        args: vec![
            "dir".into(),
            root.into(),
            "--no-banner".into(),
            "--report-format".into(),
            "json".into(),
            "--report-path".into(),
            report.clone().into(),
            // A repository can't hide its own secrets with an allow comment.
            "--ignore-gitleaks-allow".into(),
            // Never into nested archives: a zip inside a repository is a bomb
            // or a duplicate of what is already scanned.
            "--max-archive-depth".into(),
            "0".into(),
            "--max-target-megabytes".into(),
            "5".into(),
            "--log-level".into(),
            "error".into(),
        ],
        // The working directory holds nothing: the ignore file defaults to
        // it, and a config is never loaded from the target.
        cwd: ctx.empty.clone(),
        stdout: ctx.out.join(format!("{name}.out")),
        stderr: ctx.out.join(format!("{name}.err")),
        timeout: ctx.timeouts.betterleaks,
        tmp: ctx.tmp.clone(),
        env: vec![],
    })
    .await;
    // Exit 1 means "found something".
    let mut step = ctx.step(name, &ran, &[0, 1]);
    // The tool's log is never kept: it may quote what it found.
    let _ = std::fs::remove_file(ctx.out.join(format!("{name}.out")));
    let _ = std::fs::remove_file(ctx.out.join(format!("{name}.err")));
    if !step.ok {
        let _ = std::fs::remove_file(&report);
        return Outcome::new(step, Vec::new());
    }
    let key = ctx.request.secret_key.clone();
    let root = root.to_path_buf();
    let hits = tokio::task::spawn_blocking(move || read_report(&report, &root, &key, source)).await;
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

/// Reads the report, deletes it, and turns each entry into a [`SecretHit`].
fn read_report(
    report: &Path,
    root: &Path,
    key: &str,
    source: SecretSource,
) -> Result<Vec<SecretHit>, String> {
    let raw = match std::fs::read(report) {
        Ok(raw) => raw,
        // No hits: some versions write nothing.
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => return Ok(Vec::new()),
        Err(_) => return Err("the report is unreadable".to_owned()),
    };
    let _ = std::fs::remove_file(report);
    if raw.iter().all(u8::is_ascii_whitespace) {
        return Ok(Vec::new());
    }
    let findings: Vec<Finding> =
        serde_json::from_slice(&raw).map_err(|_| "the report is not valid JSON".to_owned())?;
    Ok(findings
        .iter()
        .filter_map(|finding| hit(finding, root, key, source))
        .collect())
}

fn hit(finding: &Finding, root: &Path, key: &str, source: SecretSource) -> Option<SecretHit> {
    if finding.secret.is_empty() || finding.rule_id.is_empty() {
        return None;
    }
    let file = relative(&finding.file, root)?;
    let start_line = finding.start_line.max(1);
    Some(SecretHit {
        rule_id: finding.rule_id.clone(),
        description: (!finding.description.is_empty()).then(|| finding.description.clone()),
        file,
        start_line,
        end_line: Some(finding.end_line.max(start_line)),
        preview: fingerprint::secret_preview(&finding.secret),
        hmac: fingerprint::secret_hmac(key, &finding.secret),
        source,
    })
}

/// A report path as a path inside the scanned folder.
fn relative(file: &str, root: &Path) -> Option<String> {
    let path = PathBuf::from(file);
    let inside = path.strip_prefix(root).ok()?;
    Some(inside.to_string_lossy().replace('\\', "/"))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn temp(name: &str) -> PathBuf {
        let dir =
            std::env::temp_dir().join(format!("scanner-secrets-{name}-{}", std::process::id()));
        std::fs::create_dir_all(&dir).expect("dir");
        dir
    }

    const KEY: &str = "00112233445566778899aabbccddeeff00112233445566778899aabbccddeeff";

    #[test]
    fn a_hit_carries_the_hmac_and_preview_never_the_value() {
        let dir = temp("hit");
        let report = dir.join("r.json");
        let secret = "AKIAZ4QKDWYTFPNLH6VB";
        std::fs::write(
            &report,
            serde_json::json!([{
                "RuleID": "aws-access-token",
                "Description": "an AWS key",
                "StartLine": 4, "EndLine": 4,
                "Match": format!("key = '{secret}'"),
                "Secret": secret,
                "File": format!("{}/src/config.js", dir.display()),
            }])
            .to_string(),
        )
        .expect("report");
        let hits = read_report(&report, &dir, KEY, SecretSource::Snapshot).expect("hits");
        assert_eq!(hits.len(), 1);
        let hit = &hits[0];
        assert_eq!(hit.file, "src/config.js");
        assert_eq!(hit.rule_id, "aws-access-token");
        assert_eq!(hit.hmac, fingerprint::secret_hmac(KEY, secret));
        assert_eq!(hit.preview.as_deref(), Some("AKIA\u{2026}H6VB"));
        let wire = serde_json::to_string(&hits).expect("json");
        assert!(
            !wire.contains(secret),
            "the value must not leave the module"
        );
        assert!(!report.exists(), "the report is deleted once read");
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn skips_paths_outside_the_root_and_empty_reports() {
        let dir = temp("skip");
        let report = dir.join("r.json");
        std::fs::write(
            &report,
            serde_json::json!([
                { "RuleID": "x", "Secret": "s3cret-value-which-is-long", "File": "/elsewhere/a.js", "StartLine": 1 },
                { "RuleID": "x", "Secret": "", "File": format!("{}/a.js", dir.display()) },
            ])
            .to_string(),
        )
        .expect("report");
        assert_eq!(
            read_report(&report, &dir, KEY, SecretSource::Diff).expect("hits"),
            Vec::new()
        );
        std::fs::write(&report, "").expect("empty");
        assert_eq!(
            read_report(&report, &dir, KEY, SecretSource::Diff).expect("hits"),
            Vec::new()
        );
        assert_eq!(
            read_report(&dir.join("missing.json"), &dir, KEY, SecretSource::Diff).expect("hits"),
            Vec::new()
        );
        std::fs::write(&report, "not json").expect("bad");
        assert!(read_report(&report, &dir, KEY, SecretSource::Diff).is_err());
        let _ = std::fs::remove_dir_all(&dir);
    }
}
