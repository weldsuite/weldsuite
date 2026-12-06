//! What a scanner pod answers (`GET /v1/scan` once done), and how the
//! server reads it: as untrusted input. [`validate`] parses at most
//! [`MAX_RESULTS_BYTES`], keeps at most [`MAX_FINDINGS`] findings, clips every
//! string, strips control characters, normalises every path (no `..`,
//! inside the snapshot), drops what the policy ignores, recomputes
//! severities and fingerprints itself and rebuilds the SBOM canonically.
//! Nothing the pod says about severity or identity is taken as is.

use std::collections::BTreeMap;

use serde::{Deserialize, Serialize};
use serde_json::Value;

use crate::fingerprint;
use crate::kind::{Kind, Severity, secret_severity};
use crate::paths;
use crate::request::ScanRequest;
use crate::sbom::CanonicalSbom;

/// The largest results document the server reads.
pub const MAX_RESULTS_BYTES: usize = 20 * 1024 * 1024;
/// The most findings (secrets, code and config together) one scan keeps.
pub const MAX_FINDINGS: usize = 10_000;
/// The largest diff the server uploads for the secret scan.
pub const MAX_DIFF_BYTES: usize = 50 * 1024 * 1024;
/// The most lines of matched code a finding keeps.
pub const MAX_SNIPPET_LINES: usize = 10;
const MAX_SNIPPET_CHARS: usize = 4000;
const MAX_ID: usize = 300;
const MAX_TITLE: usize = 500;
const MAX_MESSAGE: usize = 4000;
const MAX_REFERENCES: usize = 20;
const MAX_STEPS: usize = 20;

/// How the scan ended in the pod.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum PodStatus {
    /// Every scanner asked for ran.
    Succeeded,
    /// Some ran; [`Stats::steps`] says which failed.
    Partial,
    /// None gave results (a broken snapshot, every scanner failed).
    Failed,
}

impl PodStatus {
    pub fn as_str(self) -> &'static str {
        match self {
            Self::Succeeded => "succeeded",
            Self::Partial => "partial",
            Self::Failed => "failed",
        }
    }
}

/// One scanner's run.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct Step {
    /// `extract`, `scalibr`, `betterleaks`, `betterleaks-diff`, `opengrep`,
    /// `trivy`.
    pub name: String,
    pub ok: bool,
    pub duration_ms: u64,
    pub exit_code: Option<i32>,
    /// Why it failed, for the scan row (never repository content).
    pub error: Option<String>,
    pub findings: Option<u64>,
}

#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct Stats {
    /// Files and bytes in the extracted snapshot.
    pub files: u64,
    pub bytes: u64,
    pub duration_ms: u64,
    pub steps: Vec<Step>,
    /// The peak memory of the scan's processes, when the pod can tell.
    pub max_rss_bytes: Option<u64>,
}

/// Where a secret was seen.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Default, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum SecretSource {
    /// The snapshot's files.
    #[default]
    Snapshot,
    /// A line the push or pull request adds (`PUT /v1/diff`).
    Diff,
}

impl SecretSource {
    pub fn as_str(self) -> &'static str {
        match self {
            Self::Snapshot => "snapshot",
            Self::Diff => "diff",
        }
    }
}

/// A Betterleaks hit as the pod answers it: never the value.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct SecretHit {
    pub rule_id: String,
    pub description: Option<String>,
    pub file: String,
    pub start_line: u32,
    pub end_line: Option<u32>,
    /// [`fingerprint::secret_preview`].
    pub preview: Option<String>,
    /// [`fingerprint::secret_hmac`] under the request's key.
    pub hmac: String,
    pub source: SecretSource,
}

/// An Opengrep result.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct CodeHit {
    pub rule_id: String,
    pub file: String,
    pub start_line: u32,
    pub end_line: Option<u32>,
    /// The rule's level: `ERROR`, `WARNING`, `INFO`.
    pub level: String,
    pub message: String,
    /// The matched lines, when the request asked for snippets.
    pub snippet: Option<String>,
    /// [`fingerprint::match_hash`] of the matched lines, always.
    pub match_hash: String,
    pub cwe: Vec<String>,
    pub owasp: Vec<String>,
    pub references: Vec<String>,
}

/// A Trivy misconfiguration.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct ConfigHit {
    /// Trivy's id (`AVD-KSV-0001`, `DS002`).
    pub check_id: String,
    pub file: String,
    pub start_line: Option<u32>,
    pub end_line: Option<u32>,
    /// `CRITICAL`, `HIGH`, `MEDIUM`, `LOW`, `UNKNOWN`.
    pub severity: String,
    pub title: String,
    pub message: String,
    /// What the check is about (`Deployment/api`, `aws_s3_bucket.logs`).
    pub resource: String,
    pub resolution: Option<String>,
    pub references: Vec<String>,
    pub snippet: Option<String>,
}

/// The results document a pod answers.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PodResults {
    pub scan_id: String,
    pub status: PodStatus,
    /// Tool and rule-pack versions: `scalibr`, `betterleaks`, `opengrep`,
    /// `trivy`, `rules`, `scanner` (the image's own).
    #[serde(default)]
    pub scanners: BTreeMap<String, String>,
    #[serde(default)]
    pub stats: Stats,
    /// SCALIBR's inventory as CycloneDX, annotated (see [`crate::sbom`]).
    #[serde(default)]
    pub sbom: Option<Value>,
    #[serde(default)]
    pub secrets: Vec<SecretHit>,
    #[serde(default)]
    pub code: Vec<CodeHit>,
    #[serde(default)]
    pub config: Vec<ConfigHit>,
    /// The pod stopped listing findings at its own cap.
    #[serde(default)]
    pub truncated: bool,
}

/// A secret the server keeps.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Secret {
    pub rule_id: String,
    pub title: String,
    pub file: String,
    pub start_line: u32,
    pub end_line: u32,
    pub preview: Option<String>,
    pub hmac: String,
    pub source: SecretSource,
    pub severity: Severity,
    /// `test` and/or `docs` (from the path).
    pub tags: Vec<&'static str>,
    pub fingerprint: String,
}

/// A code finding the server keeps.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Code {
    pub rule_id: String,
    pub file: String,
    pub start_line: u32,
    pub end_line: u32,
    pub severity: Severity,
    pub message: String,
    pub snippet: Option<String>,
    pub cwe: Vec<String>,
    pub owasp: Vec<String>,
    pub references: Vec<String>,
    pub fingerprint: String,
}

/// An IaC finding the server keeps.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Config {
    pub check_id: String,
    pub file: String,
    pub start_line: Option<u32>,
    pub end_line: Option<u32>,
    pub severity: Severity,
    pub title: String,
    pub message: String,
    pub resource: String,
    pub resolution: Option<String>,
    pub references: Vec<String>,
    pub snippet: Option<String>,
    pub fingerprint: String,
}

/// A pod's results after [`validate`].
#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ValidatedResults {
    pub status: PodStatus,
    pub scanners: BTreeMap<String, String>,
    pub stats: Stats,
    /// `None` when the inventory wasn't asked for or SCALIBR failed.
    pub sbom: Option<CanonicalSbom>,
    pub secrets: Vec<Secret>,
    pub code: Vec<Code>,
    pub config: Vec<Config>,
    /// The pod or the server stopped at a cap.
    pub truncated: bool,
    /// Entries left out: a bad path, a bad hash, an ignored path or a
    /// disabled rule.
    pub rejected: u32,
}

impl ValidatedResults {
    /// Open findings per kind and severity (dependencies and licences are
    /// counted by the server after matching).
    pub fn counts(&self) -> BTreeMap<Kind, BTreeMap<Severity, u32>> {
        let mut counts: BTreeMap<Kind, BTreeMap<Severity, u32>> = BTreeMap::new();
        let mut add = |kind: Kind, severity: Severity| {
            *counts.entry(kind).or_default().entry(severity).or_default() += 1;
        };
        self.secrets
            .iter()
            .for_each(|s| add(Kind::Secret, s.severity));
        self.code.iter().for_each(|c| add(Kind::Code, c.severity));
        self.config
            .iter()
            .for_each(|c| add(Kind::Config, c.severity));
        counts
    }
}

/// Why a results document was refused as a whole.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum ResultsError {
    TooLarge(usize),
    NotJson(String),
    /// The document is about another scan.
    WrongScan {
        expected: String,
        got: String,
    },
}

impl std::fmt::Display for ResultsError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            Self::TooLarge(bytes) => write!(
                f,
                "the scan results are {bytes} bytes, over the {MAX_RESULTS_BYTES} cap"
            ),
            Self::NotJson(error) => write!(f, "the scan results are not valid: {error}"),
            Self::WrongScan { expected, got } => {
                write!(f, "the scan results are for {got}, not {expected}")
            }
        }
    }
}

impl std::error::Error for ResultsError {}

/// Clips to `max` characters, without control characters (newlines and tabs
/// kept only when `multiline`).
fn clip(raw: &str, max: usize, multiline: bool) -> String {
    raw.chars()
        .filter(|c| !c.is_control() || (multiline && (*c == '\n' || *c == '\t')))
        .take(max)
        .collect()
}

fn clip_opt(raw: Option<&str>, max: usize, multiline: bool) -> Option<String> {
    raw.map(|r| clip(r, max, multiline))
        .filter(|r| !r.trim().is_empty())
}

fn snippet(raw: Option<&str>, wanted: bool) -> Option<String> {
    if !wanted {
        return None;
    }
    let raw = raw?;
    let lines: Vec<&str> = raw.lines().take(MAX_SNIPPET_LINES).collect();
    clip_opt(Some(&lines.join("\n")), MAX_SNIPPET_CHARS, true)
}

/// CWEs of credentials written into the source: hard-coded password,
/// credentials and keys, insufficiently protected credentials, a secret in
/// a source file.
const CREDENTIAL_CWES: [u32; 6] = [259, 321, 522, 540, 547, 798];

/// Words in a rule id, title or message that say the hit is about a
/// credential.
const CREDENTIAL_WORDS: [&str; 13] = [
    "secret",
    "password",
    "passwd",
    "credential",
    "token",
    "api-key",
    "api_key",
    "apikey",
    "private-key",
    "private_key",
    "privatekey",
    "hardcoded",
    "hard-coded",
];

fn cwe_number(id: &str) -> Option<u32> {
    let id = id.trim();
    let rest = id
        .get(..4)
        .filter(|p| p.eq_ignore_ascii_case("CWE-"))
        .and(id.get(4..))?;
    let digits: String = rest.chars().take_while(char::is_ascii_digit).collect();
    digits.parse().ok()
}

/// Whether a code or configuration hit is about a credential in the code,
/// so the lines it matched may hold the credential itself. Such a hit keeps
/// no snippet: a value only ever leaves the pod as a secret finding's HMAC
/// and preview, whichever rule matched it.
fn credential_like(texts: &[&str], cwe: &[String]) -> bool {
    cwe.iter()
        .filter_map(|id| cwe_number(id))
        .any(|number| CREDENTIAL_CWES.contains(&number))
        || texts.iter().any(|text| {
            let text = text.to_ascii_lowercase();
            CREDENTIAL_WORDS.iter().any(|word| text.contains(word))
        })
}

fn is_hex64(raw: &str) -> bool {
    raw.len() == 64 && raw.bytes().all(|b| b.is_ascii_hexdigit())
}

fn references(raw: &[String]) -> Vec<String> {
    raw.iter()
        .filter(|r| r.starts_with("https://") || r.starts_with("http://"))
        .take(MAX_REFERENCES)
        .map(|r| clip(r, 1000, false))
        .collect()
}

fn ids(raw: &[String]) -> Vec<String> {
    raw.iter().take(20).map(|r| clip(r, 200, false)).collect()
}

/// A path the policy keeps: normalised, not ignored.
fn keep_path(raw: &str, request: &ScanRequest) -> Option<String> {
    let path = paths::normalise(raw)?;
    (!paths::ignored(&request.ignore_paths, &path)).then_some(path)
}

fn in_targets(path: &str, request: &ScanRequest) -> bool {
    request
        .targets
        .as_ref()
        .is_none_or(|targets| targets.iter().any(|t| t == path))
}

/// Reads a pod's results for `request`: see the module docs.
#[allow(
    clippy::too_many_lines,
    reason = "one pass over the untrusted document, each kind checked in turn"
)]
pub fn validate(raw: &[u8], request: &ScanRequest) -> Result<ValidatedResults, ResultsError> {
    if raw.len() > MAX_RESULTS_BYTES {
        return Err(ResultsError::TooLarge(raw.len()));
    }
    let results: PodResults =
        serde_json::from_slice(raw).map_err(|error| ResultsError::NotJson(error.to_string()))?;
    if results.scan_id != request.scan_id {
        return Err(ResultsError::WrongScan {
            expected: request.scan_id.clone(),
            got: clip(&results.scan_id, 40, false),
        });
    }
    let mut rejected = 0u32;
    let mut kept = 0usize;
    let mut truncated = results.truncated;
    let mut room = |truncated: &mut bool| {
        if kept >= MAX_FINDINGS {
            *truncated = true;
            false
        } else {
            kept += 1;
            true
        }
    };

    let mut secrets = Vec::new();
    if request.wants(Kind::Secret) {
        for hit in &results.secrets {
            let rule_id = clip(&hit.rule_id, MAX_ID, false);
            let path = keep_path(&hit.file, request);
            let (Some(file), true, false) = (
                path,
                is_hex64(&hit.hmac),
                rule_id.is_empty() || request.rule_disabled(&rule_id),
            ) else {
                rejected += 1;
                continue;
            };
            if !room(&mut truncated) {
                break;
            }
            let hmac = hit.hmac.to_ascii_lowercase();
            let mut tags = Vec::new();
            if paths::is_test_like(&file) {
                tags.push("test");
            }
            if paths::is_docs(&file) {
                tags.push("docs");
            }
            let start_line = hit.start_line.max(1);
            secrets.push(Secret {
                fingerprint: fingerprint::secret(&rule_id, &hmac, &file),
                severity: secret_severity(&file),
                title: clip_opt(hit.description.as_deref(), MAX_TITLE, false)
                    .unwrap_or_else(|| rule_id.clone()),
                start_line,
                end_line: hit.end_line.unwrap_or(start_line).max(start_line),
                // A preview is at most four characters, an ellipsis and four.
                preview: clip_opt(hit.preview.as_deref(), 9, false),
                source: hit.source,
                rule_id,
                file,
                hmac,
                tags,
            });
        }
    }

    let mut code = Vec::new();
    if request.wants(Kind::Code) {
        for hit in &results.code {
            let rule_id = clip(&hit.rule_id, MAX_ID, false);
            let path = keep_path(&hit.file, request);
            let (Some(file), true, false) = (
                path,
                is_hex64(&hit.match_hash),
                rule_id.is_empty() || request.rule_disabled(&rule_id),
            ) else {
                rejected += 1;
                continue;
            };
            if !in_targets(&file, request) {
                rejected += 1;
                continue;
            }
            if !room(&mut truncated) {
                break;
            }
            let start_line = hit.start_line.max(1);
            let keep_snippet =
                request.store_snippets && !credential_like(&[&rule_id, &hit.message], &hit.cwe);
            code.push(Code {
                fingerprint: fingerprint::code(
                    &rule_id,
                    &file,
                    &hit.match_hash.to_ascii_lowercase(),
                ),
                severity: Severity::from_opengrep(&hit.level),
                start_line,
                end_line: hit.end_line.unwrap_or(start_line).max(start_line),
                message: clip(&hit.message, MAX_MESSAGE, true),
                snippet: snippet(hit.snippet.as_deref(), keep_snippet),
                cwe: ids(&hit.cwe),
                owasp: ids(&hit.owasp),
                references: references(&hit.references),
                rule_id,
                file,
            });
        }
    }

    let mut config = Vec::new();
    if request.wants(Kind::Config) {
        for hit in &results.config {
            let check_id = clip(&hit.check_id, MAX_ID, false);
            let path = keep_path(&hit.file, request);
            let (Some(file), false) = (
                path,
                check_id.is_empty() || request.rule_disabled(&check_id),
            ) else {
                rejected += 1;
                continue;
            };
            if !in_targets(&file, request) {
                rejected += 1;
                continue;
            }
            if !room(&mut truncated) {
                break;
            }
            let resource = clip(&hit.resource, MAX_TITLE, false);
            let keep_snippet = request.store_snippets
                && !credential_like(&[&check_id, &hit.title, &hit.message], &[]);
            config.push(Config {
                fingerprint: fingerprint::config(&check_id, &file, &resource),
                severity: Severity::from_trivy(&hit.severity),
                start_line: hit.start_line.filter(|l| *l > 0),
                end_line: hit.end_line.filter(|l| *l > 0),
                title: clip(&hit.title, MAX_TITLE, false),
                message: clip(&hit.message, MAX_MESSAGE, true),
                resolution: clip_opt(hit.resolution.as_deref(), MAX_MESSAGE, true),
                references: references(&hit.references),
                snippet: snippet(hit.snippet.as_deref(), keep_snippet),
                check_id,
                file,
                resource,
            });
        }
    }

    let sbom = if request.wants_inventory() {
        results.sbom.as_ref().map(|raw| {
            let mut sbom = CanonicalSbom::from_cyclonedx(raw);
            sbom.components
                .retain(|c| !paths::ignored(&request.ignore_paths, &c.manifest_path));
            sbom
        })
    } else {
        None
    };

    let steps = results
        .stats
        .steps
        .iter()
        .take(MAX_STEPS)
        .map(|step| Step {
            name: clip(&step.name, 40, false),
            ok: step.ok,
            duration_ms: step.duration_ms,
            exit_code: step.exit_code,
            error: clip_opt(step.error.as_deref(), 1000, false),
            findings: step.findings,
        })
        .collect();

    Ok(ValidatedResults {
        status: results.status,
        scanners: results
            .scanners
            .iter()
            .take(20)
            .map(|(k, v)| (clip(k, 40, false), clip(v, 100, false)))
            .collect(),
        stats: Stats {
            steps,
            ..results.stats
        },
        sbom,
        secrets,
        code,
        config,
        truncated,
        rejected,
    })
}

#[cfg(test)]
mod tests {
    use serde_json::json;

    use super::*;

    fn request(kinds: &[Kind]) -> ScanRequest {
        ScanRequest {
            scan_id: "msc_1".to_owned(),
            kinds: kinds.to_vec(),
            mode: crate::ScanMode::Full,
            ignore_paths: vec!["generated/".to_owned()],
            disabled_rules: vec!["off-rule".to_owned()],
            secret_key: "00".repeat(32),
            targets: None,
            secrets_in_snapshot: true,
            store_snippets: true,
        }
    }

    fn hex(c: char) -> String {
        std::iter::repeat_n(c, 64).collect()
    }

    #[test]
    fn refuses_other_scans_and_garbage() {
        let raw = json!({ "scanId": "msc_2", "status": "succeeded" }).to_string();
        assert!(matches!(
            validate(raw.as_bytes(), &request(&Kind::ALL)),
            Err(ResultsError::WrongScan { .. })
        ));
        assert!(matches!(
            validate(b"nope", &request(&Kind::ALL)),
            Err(ResultsError::NotJson(_))
        ));
        let big = vec![b' '; MAX_RESULTS_BYTES + 1];
        assert!(matches!(
            validate(&big, &request(&Kind::ALL)),
            Err(ResultsError::TooLarge(_))
        ));
    }

    #[test]
    fn keeps_only_what_is_valid_and_wanted() {
        let raw = json!({
            "scanId": "msc_1",
            "status": "partial",
            "scanners": { "betterleaks": "1.10.1" },
            "stats": { "files": 3, "steps": [{ "name": "opengrep", "ok": false, "error": "parse" }] },
            "secrets": [
                { "ruleId": "aws-key", "file": "./src/a.rs", "startLine": 3, "hmac": hex('A'), "preview": "AKIA\u{2026}WXYZ" },
                { "ruleId": "aws-key", "file": "../escape", "startLine": 1, "hmac": hex('a') },
                { "ruleId": "aws-key", "file": "src/b.rs", "startLine": 1, "hmac": "not-a-hash" },
                { "ruleId": "off-rule", "file": "src/c.rs", "startLine": 1, "hmac": hex('b') },
                { "ruleId": "jwt", "file": "tests/fixtures/t.json", "startLine": 0, "hmac": hex('c'), "source": "diff" },
                { "ruleId": "jwt", "file": "generated/x.json", "startLine": 2, "hmac": hex('d') },
            ],
            "code": [
                { "ruleId": "eval", "file": "web/a.js", "startLine": 10, "level": "ERROR", "message": "eval\u{7}", "matchHash": hex('e'),
                  "snippet": "1\n2\n3\n4\n5\n6\n7\n8\n9\n10\n11\n12", "references": ["https://cwe.mitre.org/x", "javascript:alert(1)"] },
            ],
            "config": [
                { "checkId": "DS002", "file": "Dockerfile", "severity": "HIGH", "title": "root", "resource": "Dockerfile" },
            ],
            "sbom": { "components": [
                { "purl": "pkg:npm/a@1.0.0", "properties": [{ "name": "weldsuite:manifest", "value": "package-lock.json" }] },
                { "purl": "pkg:npm/b@1.0.0", "properties": [{ "name": "weldsuite:manifest", "value": "generated/package-lock.json" }] },
            ] },
        })
        .to_string();
        let results = validate(raw.as_bytes(), &request(&Kind::ALL)).expect("valid");
        assert_eq!(results.status, PodStatus::Partial);
        assert_eq!(results.secrets.len(), 2);
        assert_eq!(results.rejected, 4);
        let first = &results.secrets[0];
        assert_eq!(first.file, "src/a.rs");
        assert_eq!(first.hmac, hex('a'), "lowercased");
        assert_eq!(first.severity, Severity::High);
        assert_eq!(
            first.fingerprint,
            fingerprint::secret("aws-key", &hex('a'), "src/a.rs")
        );
        let fixture = &results.secrets[1];
        assert_eq!(fixture.severity, Severity::Low);
        assert_eq!(fixture.tags, vec!["test"]);
        assert_eq!(fixture.start_line, 1);
        assert_eq!(fixture.source, SecretSource::Diff);
        let code = &results.code[0];
        assert_eq!(code.severity, Severity::High);
        assert_eq!(code.message, "eval");
        assert_eq!(code.snippet.as_deref().map(|s| s.lines().count()), Some(10));
        assert_eq!(code.references, vec!["https://cwe.mitre.org/x"]);
        assert_eq!(results.config[0].severity, Severity::High);
        let sbom = results.sbom.as_ref().expect("sbom");
        assert_eq!(sbom.components.len(), 1, "ignored manifest left out");
        let counts = results.counts();
        assert_eq!(counts[&Kind::Secret][&Severity::High], 1);
        assert_eq!(counts[&Kind::Secret][&Severity::Low], 1);
    }

    #[test]
    fn a_hit_about_a_credential_keeps_no_snippet() {
        assert!(credential_like(&["python.lang.hardcoded-password"], &[]));
        assert!(credential_like(
            &["r"],
            &["CWE-798: Use of Hard-coded Credentials".to_owned()]
        ));
        assert!(credential_like(
            &["KSV-0109", "ConfigMap with secrets"],
            &[]
        ));
        assert!(!credential_like(
            &["javascript.eval"],
            &["CWE-95".to_owned()]
        ));
        assert_eq!(cwe_number("cwe-259"), Some(259));
        assert_eq!(cwe_number("CWE-"), None);
        assert_eq!(cwe_number("C"), None);
    }

    #[test]
    fn drops_unasked_kinds_targets_and_snippets() {
        let raw = json!({
            "scanId": "msc_1",
            "status": "succeeded",
            "secrets": [{ "ruleId": "x", "file": "a", "startLine": 1, "hmac": hex('a') }],
            "code": [
                { "ruleId": "r", "file": "changed.js", "startLine": 1, "level": "WARNING", "matchHash": hex('b'), "snippet": "x" },
                { "ruleId": "r", "file": "other.js", "startLine": 1, "level": "WARNING", "matchHash": hex('c') },
            ],
        })
        .to_string();
        let mut request = request(&[Kind::Code]);
        request.targets = Some(vec!["changed.js".to_owned()]);
        request.store_snippets = false;
        let results = validate(raw.as_bytes(), &request).expect("valid");
        assert!(results.secrets.is_empty());
        assert_eq!(results.code.len(), 1);
        assert_eq!(results.code[0].snippet, None);
        assert!(results.sbom.is_none());
    }
}
