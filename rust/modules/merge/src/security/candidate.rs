//! A finding as a scan saw it, before it is stored or compared: the one shape
//! every kind (dependency, licence, secret, code, config) is turned into, so
//! persistence, the pull request comparison and the counts are written once.
//!
//! Pure: nothing here reads the database or the network.

use std::collections::{BTreeMap, HashSet};

use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use weldsuite_merge_scan::results::{Code, Config, Secret, ValidatedResults};
use weldsuite_merge_scan::{Kind, Severity, paths};

use super::model::IntroducedFinding;

/// One finding a scan saw. Never holds a secret's value: a secret carries its
/// preview (first and last four characters, only for long secrets) and its
/// keyed hash.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct Candidate {
    pub(crate) kind: Kind,
    pub(crate) fingerprint: String,
    /// The advisory or rule id.
    pub(crate) rule_id: String,
    pub(crate) aliases: Vec<String>,
    pub(crate) title: String,
    pub(crate) summary: Option<String>,
    pub(crate) severity: Severity,
    pub(crate) cvss_score: Option<f64>,
    pub(crate) cvss_vector: Option<String>,
    pub(crate) epss: Option<f64>,
    pub(crate) epss_percentile: Option<f64>,
    pub(crate) known_exploited: bool,
    pub(crate) purl: Option<String>,
    pub(crate) package_name: Option<String>,
    pub(crate) installed_version: Option<String>,
    pub(crate) fixed_versions: Vec<String>,
    pub(crate) from_range: bool,
    pub(crate) dependency_scope: Option<String>,
    /// `merge_dependencies.dependency_key` of the package, to link the row.
    pub(crate) dependency_key: Option<String>,
    pub(crate) file_path: Option<String>,
    pub(crate) start_line: Option<i32>,
    pub(crate) end_line: Option<i32>,
    pub(crate) snippet: Option<String>,
    pub(crate) secret_preview: Option<String>,
    pub(crate) secret_hmac: Option<String>,
    pub(crate) tags: Vec<String>,
    pub(crate) details: Value,
}

fn line(raw: u32) -> Option<i32> {
    i32::try_from(raw).ok()
}

fn path_tags(path: &str) -> Vec<String> {
    let mut tags = Vec::new();
    if paths::is_test_like(path) {
        tags.push("test".to_owned());
    }
    if paths::is_docs(path) {
        tags.push("docs".to_owned());
    }
    tags
}

impl Candidate {
    /// A blank candidate of `kind`, to fill in.
    pub(crate) fn new(kind: Kind, fingerprint: String, rule_id: String, title: String) -> Self {
        Self {
            kind,
            fingerprint,
            rule_id,
            aliases: Vec::new(),
            title,
            summary: None,
            severity: Severity::Unknown,
            cvss_score: None,
            cvss_vector: None,
            epss: None,
            epss_percentile: None,
            known_exploited: false,
            purl: None,
            package_name: None,
            installed_version: None,
            fixed_versions: Vec::new(),
            from_range: false,
            dependency_scope: None,
            dependency_key: None,
            file_path: None,
            start_line: None,
            end_line: None,
            snippet: None,
            secret_preview: None,
            secret_hmac: None,
            tags: Vec::new(),
            details: json!({}),
        }
    }

    /// A development-only dependency (or licence of one).
    pub(crate) fn development(&self) -> bool {
        self.dependency_scope.as_deref() == Some("development")
    }

    /// What a pull request scan stores for the finding (no snippet, no
    /// secret value).
    pub(crate) fn to_introduced(&self) -> IntroducedFinding {
        IntroducedFinding {
            kind: self.kind.as_str().to_owned(),
            severity: self.severity.as_str().to_owned(),
            fingerprint: self.fingerprint.clone(),
            rule_id: self.rule_id.clone(),
            title: self.title.clone(),
            file_path: self.file_path.clone(),
            start_line: self.start_line,
            end_line: self.end_line,
            package_name: self.package_name.clone(),
            installed_version: self.installed_version.clone(),
            fixed_versions: self.fixed_versions.clone(),
            licence: (self.kind == Kind::Licence).then(|| self.rule_id.clone()),
            secret_preview: self.secret_preview.clone(),
            known_exploited: self.known_exploited,
            from_range: self.from_range,
            development: self.development(),
        }
    }

    fn from_secret(secret: &Secret) -> Self {
        let mut candidate = Self::new(
            Kind::Secret,
            secret.fingerprint.clone(),
            secret.rule_id.clone(),
            secret.title.clone(),
        );
        candidate.severity = secret.severity;
        candidate.file_path = Some(secret.file.clone());
        candidate.start_line = line(secret.start_line);
        candidate.end_line = line(secret.end_line);
        candidate.secret_preview.clone_from(&secret.preview);
        candidate.secret_hmac = Some(secret.hmac.clone());
        candidate.tags = secret.tags.iter().map(|tag| (*tag).to_owned()).collect();
        candidate.details = json!({ "source": secret.source.as_str() });
        candidate
    }

    fn from_code(code: &Code) -> Self {
        let title = code
            .message
            .lines()
            .next()
            .unwrap_or(&code.rule_id)
            .chars()
            .take(500)
            .collect::<String>();
        let mut candidate = Self::new(
            Kind::Code,
            code.fingerprint.clone(),
            code.rule_id.clone(),
            if title.trim().is_empty() {
                code.rule_id.clone()
            } else {
                title
            },
        );
        candidate.summary = Some(code.message.clone()).filter(|m| !m.is_empty());
        candidate.severity = code.severity;
        candidate.file_path = Some(code.file.clone());
        candidate.start_line = line(code.start_line);
        candidate.end_line = line(code.end_line);
        candidate.snippet.clone_from(&code.snippet);
        candidate.tags = path_tags(&code.file);
        candidate.details = json!({
            "references": code.references,
            "cwe": code.cwe,
            "owasp": code.owasp,
        });
        candidate
    }

    fn from_config(config: &Config) -> Self {
        let mut candidate = Self::new(
            Kind::Config,
            config.fingerprint.clone(),
            config.check_id.clone(),
            if config.title.trim().is_empty() {
                config.check_id.clone()
            } else {
                config.title.clone()
            },
        );
        candidate.summary = Some(config.message.clone()).filter(|m| !m.is_empty());
        candidate.severity = config.severity;
        candidate.file_path = Some(config.file.clone());
        candidate.start_line = config.start_line.and_then(line);
        candidate.end_line = config.end_line.and_then(line);
        candidate.snippet.clone_from(&config.snippet);
        candidate.tags = path_tags(&config.file);
        candidate.details = json!({
            "references": config.references,
            "resolution": config.resolution,
            "resource": config.resource,
        });
        candidate
    }

    /// The secret, code and config findings of a validated pod result, one
    /// per fingerprint.
    pub(crate) fn from_results(results: &ValidatedResults) -> Vec<Self> {
        let all = results
            .secrets
            .iter()
            .map(Self::from_secret)
            .chain(results.code.iter().map(Self::from_code))
            .chain(results.config.iter().map(Self::from_config));
        dedupe(all)
    }
}

/// The first candidate of each fingerprint, in order.
pub(crate) fn dedupe(candidates: impl IntoIterator<Item = Candidate>) -> Vec<Candidate> {
    let mut seen = HashSet::new();
    candidates
        .into_iter()
        .filter(|candidate| seen.insert(candidate.fingerprint.clone()))
        .collect()
}

/// `{ kind: { severity: n } }`, the shape of `merge_scans.counts`.
pub(crate) fn counts_json<'a>(candidates: impl IntoIterator<Item = &'a Candidate>) -> Value {
    let mut counts: BTreeMap<&'static str, BTreeMap<&'static str, u64>> = BTreeMap::new();
    for candidate in candidates {
        *counts
            .entry(candidate.kind.as_str())
            .or_default()
            .entry(candidate.severity.as_str())
            .or_default() += 1;
    }
    json!(counts)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn dependency(severity: Severity, kev: bool, range: bool) -> Candidate {
        let mut candidate = Candidate::new(
            Kind::Dependency,
            "fp".to_owned(),
            "GHSA-1".to_owned(),
            "t".to_owned(),
        );
        candidate.severity = severity;
        candidate.known_exploited = kev;
        candidate.from_range = range;
        candidate
    }

    #[test]
    fn counts_group_by_kind_and_severity() {
        let a = dependency(Severity::High, false, false);
        let b = dependency(Severity::High, false, false);
        let mut c = Candidate::new(Kind::Secret, "s".into(), "r".into(), "t".into());
        c.severity = Severity::Low;
        let counts = counts_json([&a, &b, &c]);
        assert_eq!(counts["dependency"]["high"], 2);
        assert_eq!(counts["secret"]["low"], 1);
    }

    #[test]
    fn dedupe_keeps_the_first_of_a_fingerprint() {
        let a = dependency(Severity::High, false, false);
        let mut b = a.clone();
        b.severity = Severity::Low;
        let kept = dedupe([a, b]);
        assert_eq!(kept.len(), 1);
        assert_eq!(kept[0].severity, Severity::High);
    }

    #[test]
    fn the_introduced_form_has_no_snippet_and_names_the_licence() {
        let mut candidate = Candidate::new(
            Kind::Licence,
            "l".into(),
            "GPL-3.0-only".into(),
            "Licence".into(),
        );
        candidate.snippet = Some("code".into());
        candidate.secret_preview = Some("abcd…wxyz".into());
        let introduced = candidate.to_introduced();
        assert_eq!(introduced.licence.as_deref(), Some("GPL-3.0-only"));
        let wire = serde_json::to_string(&introduced).expect("json");
        assert!(!wire.contains("snippet"));
    }
}
