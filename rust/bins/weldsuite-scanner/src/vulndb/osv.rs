//! OSV-Scanner's `--format json` output, and its mapping to [`Advisory`].
//!
//! Shape (v2.7.1): `results[]` per `-L` file (`source.path`, type `sbom`),
//! each with `packages[]`: `package` (`name`, `version`, `ecosystem`,
//! `purl`), `vulnerabilities[]` (full OSV records) and `groups[]` (ids and
//! aliases that are the same advisory: a GHSA and its RUSTSEC twin).
//!
//! One [`Advisory`] per group. Its `id` is the GHSA record when the group has
//! one (the richest record), else the first id; the other ids and all aliases
//! go to `aliases`.
//!
//! Severity, in order: the CVSS v4.0 base score, else the v3.x one, computed
//! from the record's vector (see `cvss.rs`; the highest score within a
//! version across the group); else GHSA's `database_specific.severity`; else
//! `unknown`.

use std::collections::{BTreeMap, HashMap};

use serde::Deserialize;
use serde_json::Value;
use weldsuite_merge_scan::Severity;
use weldsuite_merge_scan::vulndb::{Advisory, MAX_DETAILS};

use super::cvss::{self, Version};
use super::util::truncate_chars;

const MAX_TITLE: usize = 500;
const MAX_REFERENCES: usize = 50;
const MAX_REFERENCE_LEN: usize = 1000;
const MAX_ALIASES: usize = 100;
const MAX_FIXED: usize = 50;

#[derive(Debug, Deserialize)]
struct Output {
    #[serde(default)]
    results: Vec<OutResult>,
}

#[derive(Debug, Deserialize)]
struct OutResult {
    source: Source,
    #[serde(default)]
    packages: Vec<OutPackage>,
}

#[derive(Debug, Deserialize)]
struct Source {
    path: String,
}

#[derive(Debug, Deserialize)]
struct OutPackage {
    package: PackageInfo,
    #[serde(default)]
    groups: Vec<Group>,
    #[serde(default)]
    vulnerabilities: Vec<Vuln>,
}

#[derive(Debug, Deserialize)]
struct PackageInfo {
    name: String,
    #[serde(default)]
    version: String,
    #[serde(default)]
    ecosystem: String,
    #[serde(default)]
    purl: String,
}

#[derive(Debug, Deserialize)]
struct Group {
    #[serde(default)]
    ids: Vec<String>,
}

#[derive(Debug, Default, Deserialize)]
struct Vuln {
    id: String,
    #[serde(default)]
    aliases: Vec<String>,
    #[serde(default)]
    summary: String,
    #[serde(default)]
    details: String,
    #[serde(default)]
    severity: Vec<Sev>,
    #[serde(default)]
    affected: Vec<Affected>,
    #[serde(default)]
    references: Vec<Reference>,
    published: Option<String>,
    modified: Option<String>,
    #[serde(default)]
    database_specific: Value,
}

#[derive(Debug, Deserialize)]
struct Sev {
    #[serde(rename = "type", default)]
    kind: String,
    #[serde(default)]
    score: String,
}

#[derive(Debug, Default, Deserialize)]
struct Affected {
    #[serde(default)]
    package: AffectedPackage,
    #[serde(default)]
    ranges: Vec<Range>,
}

#[derive(Debug, Default, Deserialize)]
struct AffectedPackage {
    #[serde(default)]
    ecosystem: String,
    #[serde(default)]
    name: String,
}

#[derive(Debug, Deserialize)]
struct Range {
    #[serde(default)]
    events: Vec<Value>,
}

#[derive(Debug, Deserialize)]
struct Reference {
    #[serde(default)]
    url: String,
}

/// A package version with its advisories, as OSV-Scanner reported it.
#[derive(Debug, Clone, PartialEq)]
pub(super) struct MappedPackage {
    /// OSV-Scanner's own spelling of the package's purl.
    pub(super) purl: String,
    /// OSV-Scanner's name, ecosystem and version, for packages it gave no
    /// purl for.
    pub(super) name: String,
    pub(super) ecosystem: String,
    pub(super) version: String,
    pub(super) advisories: Vec<Advisory>,
}

/// The advisories per `-L` file, keyed by the file's name (the last path
/// segment of `source.path`).
pub(super) fn parse_output(json: &[u8]) -> Result<HashMap<String, Vec<MappedPackage>>, String> {
    let output: Output =
        serde_json::from_slice(json).map_err(|e| format!("osv-scanner output: {e}"))?;
    let mut out: HashMap<String, Vec<MappedPackage>> = HashMap::new();
    for result in output.results {
        let file = result
            .source
            .path
            .rsplit(['/', '\\'])
            .next()
            .unwrap_or(&result.source.path)
            .to_owned();
        let entry = out.entry(file).or_default();
        for package in &result.packages {
            let advisories = map_package(package);
            if !advisories.is_empty() {
                entry.push(MappedPackage {
                    purl: package.package.purl.clone(),
                    name: package.package.name.clone(),
                    ecosystem: package.package.ecosystem.clone(),
                    version: package.package.version.clone(),
                    advisories,
                });
            }
        }
    }
    Ok(out)
}

fn same_package(name: &str, other: &str) -> bool {
    // PyPI normalises `_`, `.` and case; harmless for the others.
    let norm = |s: &str| s.to_ascii_lowercase().replace(['_', '.'], "-");
    norm(name) == norm(other)
}

fn map_package(package: &OutPackage) -> Vec<Advisory> {
    let by_id: HashMap<&str, &Vuln> = package
        .vulnerabilities
        .iter()
        .map(|v| (v.id.as_str(), v))
        .collect();
    let mut groups: Vec<Vec<&Vuln>> = Vec::new();
    let mut placed: Vec<&str> = Vec::new();
    for group in &package.groups {
        let members: Vec<&Vuln> = group
            .ids
            .iter()
            .filter_map(|id| by_id.get(id.as_str()).copied())
            .collect();
        if members.is_empty() {
            continue;
        }
        placed.extend(members.iter().map(|v| v.id.as_str()));
        groups.push(members);
    }
    // A record in no group still counts.
    for vuln in &package.vulnerabilities {
        if !placed.contains(&vuln.id.as_str()) {
            groups.push(vec![vuln]);
        }
    }
    let mut advisories: Vec<Advisory> = groups
        .iter()
        .map(|group| map_group(group, &package.package))
        .collect();
    advisories.sort_by(|a, b| b.severity.cmp(&a.severity).then_with(|| a.id.cmp(&b.id)));
    advisories
}

fn dedup_push(into: &mut Vec<String>, value: &str, max: usize) {
    if !value.is_empty() && into.len() < max && !into.iter().any(|v| v == value) {
        into.push(value.to_owned());
    }
}

fn map_group(group: &[&Vuln], package: &PackageInfo) -> Advisory {
    // The record that names the advisory: GHSA's, else the first.
    let primary = group
        .iter()
        .find(|v| v.id.starts_with("GHSA-"))
        .unwrap_or(&group[0]);

    let mut aliases = Vec::new();
    for vuln in std::iter::once(primary).chain(group.iter().filter(|v| v.id != primary.id)) {
        if vuln.id != primary.id {
            dedup_push(&mut aliases, &vuln.id, MAX_ALIASES);
        }
        for alias in &vuln.aliases {
            if alias != &primary.id {
                dedup_push(&mut aliases, alias, MAX_ALIASES);
            }
        }
    }

    let summary = if primary.summary.trim().is_empty() {
        group
            .iter()
            .map(|v| v.summary.trim())
            .find(|s| !s.is_empty())
            .unwrap_or("")
    } else {
        primary.summary.trim()
    };
    let title = if summary.is_empty() {
        let first_line = primary
            .details
            .lines()
            .map(str::trim)
            .find(|l| !l.is_empty())
            .unwrap_or("");
        if first_line.is_empty() {
            primary.id.clone()
        } else {
            truncate_chars(first_line, MAX_TITLE)
        }
    } else {
        truncate_chars(summary, MAX_TITLE)
    };
    let details = if primary.details.trim().is_empty() {
        group
            .iter()
            .map(|v| v.details.trim())
            .find(|d| !d.is_empty())
            .unwrap_or("")
    } else {
        primary.details.trim()
    };

    let (severity, cvss_score, cvss_vector) = severity_of(group);

    let mut references = Vec::new();
    for vuln in std::iter::once(primary).chain(group.iter().filter(|v| v.id != primary.id)) {
        for reference in &vuln.references {
            let url = reference.url.trim();
            let lower = url.to_ascii_lowercase();
            if (lower.starts_with("https://") || lower.starts_with("http://"))
                && url.len() <= MAX_REFERENCE_LEN
                && !url.contains(char::is_whitespace)
            {
                dedup_push(&mut references, url, MAX_REFERENCES);
            }
        }
    }

    Advisory {
        id: primary.id.clone(),
        aliases,
        euvd_ids: Vec::new(),
        title,
        details: truncate_chars(details, MAX_DETAILS),
        severity,
        cvss_score,
        cvss_vector,
        epss: None,
        epss_percentile: None,
        known_exploited: false,
        fixed_versions: fixed_versions(group, package),
        references,
        published: group.iter().filter_map(|v| v.published.clone()).min(),
        modified: group.iter().filter_map(|v| v.modified.clone()).max(),
    }
}

/// `(severity, score, vector)`: see the module docs.
fn severity_of(group: &[&Vuln]) -> (Severity, Option<f64>, Option<String>) {
    let mut best: BTreeMap<Version, cvss::Scored> = BTreeMap::new();
    for vuln in group {
        for severity in &vuln.severity {
            // OSV types: CVSS_V2, CVSS_V3, CVSS_V4; the score is the vector.
            if !severity.kind.starts_with("CVSS_V3") && !severity.kind.starts_with("CVSS_V4") {
                continue;
            }
            let Some(scored) = cvss::score(&severity.score) else {
                continue;
            };
            let better = best
                .get(&scored.version)
                .is_none_or(|have| scored.score > have.score);
            if better {
                best.insert(scored.version, scored);
            }
        }
    }
    if let Some(scored) = best
        .remove(&Version::V4)
        .or_else(|| best.remove(&Version::V3))
    {
        return (
            Severity::from_cvss(scored.score),
            Some(scored.score),
            Some(scored.vector),
        );
    }
    let ghsa = group
        .iter()
        .filter_map(|v| v.database_specific.get("severity").and_then(Value::as_str))
        .map(Severity::from_ghsa)
        .max()
        .unwrap_or(Severity::Unknown);
    (ghsa, None, None)
}

/// The `fixed` events of the ranges that concern this package, in order.
fn fixed_versions(group: &[&Vuln], package: &PackageInfo) -> Vec<String> {
    let mut out = Vec::new();
    for vuln in group {
        let relevant: Vec<&Affected> = vuln
            .affected
            .iter()
            .filter(|a| {
                same_package(&a.package.name, &package.name)
                    && (a.package.ecosystem.is_empty()
                        || a.package.ecosystem.split(':').next()
                            == package.ecosystem.split(':').next())
            })
            .collect();
        for affected in relevant {
            for range in &affected.ranges {
                for event in &range.events {
                    if let Some(fixed) = event.get("fixed").and_then(Value::as_str) {
                        dedup_push(&mut out, fixed, MAX_FIXED);
                    }
                }
            }
        }
    }
    out
}

#[cfg(test)]
mod tests {
    use serde_json::json;

    use super::*;

    /// Captured from `osv-scanner scan source --offline --no-call-analysis=go
    /// -L a.cdx.json -L b.cdx.json --format json` v2.7.1 against the
    /// crates.io and Packagist databases of 2026-12-05, reduced to the
    /// packages below.
    const FIXTURE: &str = include_str!("osv_fixture.json");

    fn parse() -> HashMap<String, Vec<MappedPackage>> {
        parse_output(FIXTURE.as_bytes()).expect("fixture parses")
    }

    #[test]
    fn groups_per_file_and_package() {
        let parsed = parse();
        let a = &parsed["a.cdx.json"];
        let b = &parsed["b.cdx.json"];
        assert!(a.iter().any(|p| p.purl == "pkg:cargo/smallvec@1.6.0"));
        assert!(b.iter().all(|p| p.purl.starts_with("pkg:composer/")));
        assert!(
            !a.iter().any(|p| p.purl.contains("serde")),
            "clean packages are not listed"
        );
    }

    #[test]
    fn a_ghsa_and_rustsec_twin_are_one_advisory() {
        let parsed = parse();
        let smallvec = parsed["a.cdx.json"]
            .iter()
            .find(|p| p.purl == "pkg:cargo/smallvec@1.6.0")
            .expect("smallvec");
        let advisory = smallvec
            .advisories
            .iter()
            .find(|a| a.aliases.iter().any(|alias| alias == "CVE-2021-25900"))
            .expect("the insert_many advisory");
        assert_eq!(advisory.id, "GHSA-43w2-9j62-hq99");
        assert!(advisory.aliases.contains(&"RUSTSEC-2021-0003".to_owned()));
        assert!(!advisory.aliases.contains(&advisory.id));
        assert_eq!(advisory.severity, Severity::Critical);
        assert_eq!(advisory.cvss_score, Some(9.8));
        assert_eq!(
            advisory.cvss_vector.as_deref(),
            Some("CVSS:3.1/AV:N/AC:L/PR:N/UI:N/S:U/C:H/I:H/A:H")
        );
        assert_eq!(
            advisory.fixed_versions,
            vec!["0.6.14".to_owned(), "1.6.1".to_owned()]
        );
        assert!(advisory.title.contains("SmallVec") || advisory.title.contains("smallvec"));
        assert!(advisory.references.iter().all(|r| r.starts_with("http")));
        assert!(advisory.published.is_some() && advisory.modified.is_some());
        let twin_ids = smallvec
            .advisories
            .iter()
            .filter(|a| a.id == "RUSTSEC-2021-0003")
            .count();
        assert_eq!(
            twin_ids, 0,
            "the RUSTSEC record is folded into the GHSA advisory"
        );
    }

    #[test]
    fn advisories_sort_most_severe_first() {
        let parsed = parse();
        for package in parsed.values().flatten() {
            let severities: Vec<_> = package.advisories.iter().map(|a| a.severity).collect();
            let mut sorted = severities.clone();
            sorted.sort_by(|a, b| b.cmp(a));
            assert_eq!(severities, sorted, "{}", package.purl);
        }
    }

    fn vuln(value: &Value) -> Vuln {
        serde_json::from_value(value.clone()).expect("vuln")
    }

    #[test]
    fn v4_is_preferred_over_v3() {
        let record = vuln(&json!({
            "id": "GHSA-x",
            "severity": [
                {"type": "CVSS_V3", "score": "CVSS:3.1/AV:N/AC:L/PR:N/UI:N/S:U/C:H/I:H/A:H"},
                {"type": "CVSS_V4", "score": "CVSS:4.0/AV:N/AC:L/AT:N/PR:N/UI:N/VC:H/VI:H/VA:H/SC:N/SI:N/SA:N"}
            ]
        }));
        let (severity, score, vector) = severity_of(&[&record]);
        assert_eq!(severity, Severity::Critical);
        assert_eq!(score, Some(9.3));
        assert!(vector.expect("vector").starts_with("CVSS:4.0/"));
    }

    #[test]
    fn falls_back_to_ghsa_then_unknown() {
        let ghsa = vuln(
            &json!({"id": "GHSA-y", "severity": [{"type": "CVSS_V2", "score": "AV:N/AC:L/Au:N/C:P/I:P/A:P"}], "database_specific": {"severity": "MODERATE"}}),
        );
        assert_eq!(severity_of(&[&ghsa]), (Severity::Medium, None, None));
        let none = vuln(&json!({"id": "PYSEC-1"}));
        assert_eq!(severity_of(&[&none]), (Severity::Unknown, None, None));
        let garbage =
            vuln(&json!({"id": "X", "severity": [{"type": "CVSS_V3", "score": "nonsense"}]}));
        assert_eq!(severity_of(&[&garbage]).0, Severity::Unknown);
    }

    #[test]
    fn an_empty_or_odd_output_does_not_panic() {
        assert!(
            parse_output(br#"{"results":[]}"#)
                .expect("empty")
                .is_empty()
        );
        assert!(parse_output(b"{}").expect("no results key").is_empty());
        assert!(parse_output(b"nope").is_err());
        let odd = br#"{"results":[{"source":{"path":"C:\\x\\1.cdx.json"},"packages":[{"package":{"name":"p"},"vulnerabilities":[{"id":"A-1"}]}]}]}"#;
        let parsed = parse_output(odd).expect("odd");
        let advisory = &parsed["1.cdx.json"][0].advisories[0];
        assert_eq!(advisory.id, "A-1");
        assert_eq!(advisory.title, "A-1");
        assert_eq!(advisory.severity, Severity::Unknown);
    }

    #[test]
    fn references_are_http_only_and_details_capped() {
        let long = "x".repeat(MAX_DETAILS + 50);
        let record = vuln(&json!({
            "id": "GHSA-z", "details": long, "summary": "S",
            "references": [{"url": "javascript:alert(1)"}, {"url": "https://example.com/a"}, {"url": "https://example.com/a"}, {"url": "ftp://x"}, {"url": "http://example.com/b c"}]
        }));
        let package = PackageInfo {
            name: "p".into(),
            version: "1".into(),
            ecosystem: "npm".into(),
            purl: String::new(),
        };
        let advisory = map_group(&[&record], &package);
        assert_eq!(
            advisory.references,
            vec!["https://example.com/a".to_owned()]
        );
        assert_eq!(advisory.details.chars().count(), MAX_DETAILS);
    }

    #[test]
    fn fixed_versions_follow_the_package() {
        let record = vuln(&json!({
            "id": "GHSA-f",
            "affected": [
                {"package": {"ecosystem": "PyPI", "name": "Django"}, "ranges": [{"type": "ECOSYSTEM", "events": [{"introduced": "0"}, {"fixed": "3.2.1"}, {"introduced": "4.0"}, {"fixed": "4.0.5"}]}]},
                {"package": {"ecosystem": "PyPI", "name": "other"}, "ranges": [{"type": "ECOSYSTEM", "events": [{"fixed": "9.9"}]}]}
            ]
        }));
        let package = PackageInfo {
            name: "django".into(),
            version: "3.0".into(),
            ecosystem: "PyPI".into(),
            purl: String::new(),
        };
        assert_eq!(
            fixed_versions(&[&record], &package),
            vec!["3.2.1".to_owned(), "4.0.5".to_owned()]
        );
    }
}
