//! `merge-vulndb`'s `/v1/match`: canonical SBOMs in, advisories and licences
//! out, turned into dependency and licence findings.
//!
//! Only purls go over the wire, from the SBOM the server rebuilt itself
//! ([`weldsuite_merge_scan::CanonicalSbom`]); nothing a repository wrote
//! reaches `merge-vulndb`.

use std::collections::{HashMap, HashSet};
use std::time::Duration;

use serde_json::json;
use weldsuite_merge_scan::fingerprint;
use weldsuite_merge_scan::sbom::{CanonicalSbom, Component};
use weldsuite_merge_scan::vulndb::{
    Advisory, LicenceMatch, MAX_PURLS_PER_MATCH, MAX_SBOMS_PER_MATCH, MatchRequest, MatchResponse,
    MatchResult, MatchSbom, Status, routes,
};
use weldsuite_merge_scan::{Kind, Severity};
use weldsuite_ports::HttpRequest;

use super::candidate::{Candidate, dedupe};
use super::licence::{Verdict, verdict};
use super::persist::{DependencyRow, dependency_key};
use super::policy::Policy;
use super::services::Vulndb;

/// How long a call to `merge-vulndb` may take (a match loads each
/// ecosystem's database once per call).
const MATCH_TIMEOUT: Duration = Duration::from_secs(180);
const STATUS_TIMEOUT: Duration = Duration::from_secs(5);

fn request(
    vulndb: &Vulndb,
    method: &str,
    path: &str,
    body: Option<&serde_json::Value>,
) -> HttpRequest {
    let url = format!("{}{path}", vulndb.url.trim_end_matches('/'));
    let mut request = match body {
        Some(body) => HttpRequest::json(method, url, body),
        None => HttpRequest::empty(method, url),
    }
    .header("accept", "application/json");
    if let Some(token) = &vulndb.token {
        request = request.header("authorization", format!("Bearer {token}"));
    }
    request
}

async fn call(
    vulndb: &Vulndb,
    request: HttpRequest,
    timeout: Duration,
) -> Result<weldsuite_ports::HttpResponse, String> {
    let response = tokio::time::timeout(timeout, vulndb.http.send(request))
        .await
        .map_err(|_| "merge-vulndb did not answer in time".to_owned())?
        .map_err(|error| format!("merge-vulndb is unreachable: {error}"))?;
    if !response.ok() {
        return Err(format!("merge-vulndb answered {}", response.status));
    }
    Ok(response)
}

/// `GET /v1/status`.
pub(crate) async fn status(vulndb: &Vulndb) -> Result<Status, String> {
    let response = call(
        vulndb,
        request(vulndb, "GET", routes::STATUS, None),
        STATUS_TIMEOUT,
    )
    .await?;
    serde_json::from_slice(&response.body)
        .map_err(|error| format!("merge-vulndb's status is not valid: {error}"))
}

/// Packs SBOMs into calls of at most [`MAX_SBOMS_PER_MATCH`] SBOMs and
/// [`MAX_PURLS_PER_MATCH`] purls, in order.
pub(crate) fn batches(sboms: Vec<MatchSbom>) -> Vec<Vec<MatchSbom>> {
    let mut out: Vec<Vec<MatchSbom>> = Vec::new();
    let mut purls = 0usize;
    for sbom in sboms {
        let fits = out.last().is_some_and(|batch| {
            batch.len() < MAX_SBOMS_PER_MATCH && purls + sbom.purls.len() <= MAX_PURLS_PER_MATCH
        });
        if fits {
            purls += sbom.purls.len();
            if let Some(batch) = out.last_mut() {
                batch.push(sbom);
            }
        } else {
            purls = sbom.purls.len();
            out.push(vec![sbom]);
        }
    }
    out
}

/// What `merge-vulndb` answered for a set of SBOMs.
#[derive(Debug, Default)]
pub(crate) struct Matched {
    /// The snapshot matched against (the last batch's; a refresh between
    /// batches is rare, and the next rematch catches up).
    pub(crate) vulndb_version: Option<String>,
    pub(crate) licence_bundle: Option<String>,
    pub(crate) results: HashMap<String, MatchResult>,
}

/// `POST /v1/match` for `sboms` (batched), with licences.
pub(crate) async fn match_sboms(vulndb: &Vulndb, sboms: Vec<MatchSbom>) -> Result<Matched, String> {
    let mut matched = Matched::default();
    for batch in batches(sboms) {
        let body = serde_json::to_value(MatchRequest {
            sboms: batch,
            licences: true,
        })
        .map_err(|error| error.to_string())?;
        let response = call(
            vulndb,
            request(vulndb, "POST", routes::MATCH, Some(&body)),
            MATCH_TIMEOUT,
        )
        .await?;
        let answer: MatchResponse = serde_json::from_slice(&response.body)
            .map_err(|error| format!("merge-vulndb's answer is not valid: {error}"))?;
        matched.vulndb_version = Some(answer.vulndb_version);
        matched.licence_bundle = answer.licence_bundle.or(matched.licence_bundle);
        for result in answer.results {
            matched.results.insert(result.id.clone(), result);
        }
    }
    Ok(matched)
}

/// One SBOM as a match request entry.
pub(crate) fn match_sbom(id: &str, sbom: &CanonicalSbom) -> MatchSbom {
    MatchSbom {
        id: id.to_owned(),
        purls: sbom.purls(),
    }
}

fn advisory_severity(advisory: &Advisory) -> Severity {
    match (advisory.severity, advisory.cvss_score) {
        (Severity::Unknown, Some(score)) => Severity::from_cvss(score),
        (severity, _) => severity,
    }
}

fn aliases_of(advisory: &Advisory) -> Vec<String> {
    let mut aliases: Vec<String> = Vec::new();
    for alias in advisory.aliases.iter().chain(&advisory.euvd_ids) {
        if alias != &advisory.id && !aliases.contains(alias) {
            aliases.push(alias.clone());
        }
    }
    aliases.truncate(20);
    aliases
}

/// The inventory's rows with the licences each ended up with: the
/// manifest's own, else the bundle's.
pub(crate) fn dependency_rows(
    sbom: &CanonicalSbom,
    licences: &[LicenceMatch],
) -> Vec<DependencyRow> {
    let bundle: HashMap<&str, &Vec<String>> = licences
        .iter()
        .map(|entry| (entry.purl.as_str(), &entry.licences))
        .collect();
    sbom.components
        .iter()
        .map(|component| {
            if !component.licences.is_empty() {
                (component.licences.clone(), Some("lockfile"))
            } else if let Some(found) = bundle
                .get(component.purl.as_str())
                .filter(|l| !l.is_empty())
            {
                ((*found).clone(), Some("bundle"))
            } else {
                (Vec::new(), None)
            }
        })
        .zip(&sbom.components)
        .map(|((licences, source), component)| DependencyRow {
            component: component.clone(),
            licences,
            licence_source: source.map(str::to_owned),
        })
        .collect()
}

fn dependency_finding(component: &Component, advisory: &Advisory) -> Candidate {
    let title = if advisory.title.trim().is_empty() {
        advisory.id.clone()
    } else {
        advisory.title.clone()
    };
    let mut candidate = Candidate::new(
        Kind::Dependency,
        fingerprint::dependency(&advisory.id, &component.purl, &component.manifest_path),
        advisory.id.clone(),
        title,
    );
    candidate.aliases = aliases_of(advisory);
    candidate.summary = Some(advisory.details.clone()).filter(|details| !details.is_empty());
    candidate.severity = advisory_severity(advisory);
    candidate.cvss_score = advisory.cvss_score;
    candidate.cvss_vector.clone_from(&advisory.cvss_vector);
    candidate.epss = advisory.epss;
    candidate.epss_percentile = advisory.epss_percentile;
    candidate.known_exploited = advisory.known_exploited;
    candidate.purl = Some(component.purl.clone());
    candidate.package_name = Some(component.name.clone());
    candidate.installed_version = Some(component.version.clone());
    candidate
        .fixed_versions
        .clone_from(&advisory.fixed_versions);
    candidate.from_range = component.from_range;
    candidate.dependency_scope = Some(component.scope.as_str().to_owned());
    candidate.dependency_key = Some(dependency_key(&component.manifest_path, &component.purl));
    candidate.file_path = Some(component.manifest_path.clone());
    candidate.details = json!({
        "references": advisory.references,
        "cwe": [],
        "owasp": [],
        "rangeManifest": component.from_range.then(|| component.manifest_path.clone()),
    });
    let mut tags = Vec::new();
    if component.scope.as_str() == "development" {
        tags.push("development".to_owned());
    }
    if component.from_range {
        tags.push("from_range".to_owned());
    }
    candidate.tags = tags;
    candidate
}

/// The dependency findings of an SBOM against `merge-vulndb`'s answer: one
/// per advisory, package version and manifest.
pub(crate) fn dependency_candidates(
    sbom: &CanonicalSbom,
    result: Option<&MatchResult>,
) -> Vec<Candidate> {
    let Some(result) = result else {
        return Vec::new();
    };
    let advisories: HashMap<&str, &Vec<Advisory>> = result
        .packages
        .iter()
        .map(|package| (package.purl.as_str(), &package.advisories))
        .collect();
    let found = sbom.components.iter().flat_map(|component| {
        advisories
            .get(component.purl.as_str())
            .into_iter()
            .flat_map(move |list| {
                list.iter()
                    .map(move |advisory| dependency_finding(component, advisory))
            })
    });
    dedupe(found)
}

/// The licence findings of an inventory: denied licences `high`, those
/// needing review `medium`; an unknown licence gives none.
pub(crate) fn licence_candidates(rows: &[DependencyRow], policy: &Policy) -> Vec<Candidate> {
    let mut seen_licences: HashSet<(String, String)> = HashSet::new();
    let mut out = Vec::new();
    for row in rows {
        let component = &row.component;
        for licence in &row.licences {
            let found = verdict(licence, &policy.licence_allow, &policy.licence_deny);
            let Some(name) = found.as_str() else {
                continue;
            };
            if !seen_licences.insert((component.purl.clone(), licence.clone())) {
                continue;
            }
            let mut candidate = Candidate::new(
                Kind::Licence,
                fingerprint::licence(&component.purl, licence),
                licence.chars().take(300).collect(),
                match found {
                    Verdict::Denied => format!(
                        "{} is licensed {licence}, which is not allowed",
                        component.name
                    ),
                    _ => format!(
                        "{} is licensed {licence}, which needs review",
                        component.name
                    ),
                },
            );
            candidate.severity = if found == Verdict::Denied {
                Severity::High
            } else {
                Severity::Medium
            };
            candidate.purl = Some(component.purl.clone());
            candidate.package_name = Some(component.name.clone());
            candidate.installed_version = Some(component.version.clone());
            candidate.from_range = component.from_range;
            candidate.dependency_scope = Some(component.scope.as_str().to_owned());
            candidate.dependency_key =
                Some(dependency_key(&component.manifest_path, &component.purl));
            candidate.file_path = Some(component.manifest_path.clone());
            if component.scope.as_str() == "development" {
                candidate.tags.push("development".to_owned());
            }
            candidate.details = json!({
                "licenceVerdict": name,
                "references": [],
                "cwe": [],
                "owasp": [],
            });
            out.push(candidate);
        }
    }
    dedupe(out)
}

#[cfg(test)]
mod tests {
    use weldsuite_merge_scan::sbom::{Ecosystem, Scope};

    use super::*;

    fn component(name: &str, version: &str, manifest: &str, licences: &[&str]) -> Component {
        Component {
            ecosystem: Ecosystem::Npm,
            name: name.to_owned(),
            version: version.to_owned(),
            purl: format!("pkg:npm/{name}@{version}"),
            manifest_path: manifest.to_owned(),
            scope: Scope::Runtime,
            direct: Some(true),
            from_range: false,
            licences: licences.iter().map(|l| (*l).to_owned()).collect(),
        }
    }

    fn advisory(id: &str, severity: Severity) -> Advisory {
        Advisory {
            id: id.to_owned(),
            aliases: vec!["CVE-1".to_owned(), id.to_owned()],
            euvd_ids: vec!["EUVD-1".to_owned()],
            title: "A flaw".to_owned(),
            details: "More".to_owned(),
            severity,
            cvss_score: Some(7.5),
            cvss_vector: None,
            epss: Some(0.1),
            epss_percentile: Some(0.9),
            known_exploited: true,
            fixed_versions: vec!["1.0.1".to_owned()],
            references: vec!["https://example.test/a".to_owned()],
            published: None,
            modified: None,
        }
    }

    fn sbom(components: Vec<Component>) -> CanonicalSbom {
        CanonicalSbom {
            components,
            ..CanonicalSbom::default()
        }
    }

    #[test]
    fn batches_respect_both_caps() {
        let many: Vec<MatchSbom> = (0..120)
            .map(|n| MatchSbom {
                id: n.to_string(),
                purls: vec!["pkg:npm/a@1".to_owned()],
            })
            .collect();
        let packed = batches(many);
        assert_eq!(packed.len(), 3);
        assert_eq!(packed[0].len(), MAX_SBOMS_PER_MATCH);
        let big = |id: &str, n: usize| MatchSbom {
            id: id.to_owned(),
            purls: vec!["x".to_owned(); n],
        };
        let packed = batches(vec![
            big("a", MAX_PURLS_PER_MATCH - 1),
            big("b", 2),
            big("c", 1),
        ]);
        assert_eq!(packed.len(), 2);
        assert_eq!(packed[1].len(), 2);
        assert_eq!(batches(Vec::new()).len(), 0);
    }

    #[test]
    fn an_advisory_becomes_one_finding_per_package_version_and_manifest() {
        let lodash_web = component("lodash", "4.17.20", "web/package-lock.json", &[]);
        let lodash_api = component("lodash", "4.17.20", "api/package-lock.json", &[]);
        let sbom = sbom(vec![lodash_api, lodash_web]);
        let result = MatchResult {
            id: "msc_1".to_owned(),
            packages: vec![weldsuite_merge_scan::vulndb::PackageMatch {
                purl: "pkg:npm/lodash@4.17.20".to_owned(),
                advisories: vec![advisory("GHSA-1", Severity::High)],
            }],
            licences: Vec::new(),
        };
        let found = dependency_candidates(&sbom, Some(&result));
        assert_eq!(found.len(), 2);
        assert_ne!(found[0].fingerprint, found[1].fingerprint);
        let first = &found[0];
        assert_eq!(first.rule_id, "GHSA-1");
        assert_eq!(first.aliases, vec!["CVE-1".to_owned(), "EUVD-1".to_owned()]);
        assert!(first.known_exploited);
        assert_eq!(first.fixed_versions, vec!["1.0.1".to_owned()]);
        assert!(first.dependency_key.is_some());
        assert_eq!(dependency_candidates(&sbom, None).len(), 0);
    }

    #[test]
    fn a_score_fills_in_an_unknown_severity() {
        let mut a = advisory("GHSA-2", Severity::Unknown);
        a.cvss_score = Some(9.8);
        assert_eq!(advisory_severity(&a), Severity::Critical);
        a.cvss_score = None;
        assert_eq!(advisory_severity(&a), Severity::Unknown);
    }

    #[test]
    fn licences_come_from_the_manifest_else_the_bundle() {
        let sbom = sbom(vec![
            component("a", "1.0.0", "package-lock.json", &["MIT"]),
            component("b", "1.0.0", "package-lock.json", &[]),
            component("c", "1.0.0", "package-lock.json", &[]),
        ]);
        let bundle = vec![LicenceMatch {
            purl: "pkg:npm/b@1.0.0".to_owned(),
            licences: vec!["GPL-3.0-only".to_owned()],
        }];
        let rows = dependency_rows(&sbom, &bundle);
        assert_eq!(rows[0].licence_source.as_deref(), Some("lockfile"));
        assert_eq!(rows[1].licences, vec!["GPL-3.0-only".to_owned()]);
        assert_eq!(rows[1].licence_source.as_deref(), Some("bundle"));
        assert_eq!(rows[2].licences.len(), 0);
        assert_eq!(rows[2].licence_source, None);
    }

    #[test]
    fn licence_findings_follow_the_policy_and_skip_unknowns() {
        let sbom = sbom(vec![
            component("a", "1.0.0", "package-lock.json", &["GPL-3.0-only"]),
            component("b", "1.0.0", "package-lock.json", &["BSD-3-Clause"]),
            component("c", "1.0.0", "package-lock.json", &["SEE LICENSE IN x"]),
            component("d", "1.0.0", "package-lock.json", &["MIT"]),
        ]);
        let rows = dependency_rows(&sbom, &[]);
        let policy = Policy {
            licence_allow: vec!["MIT".to_owned()],
            licence_deny: vec!["GPL-3.0-only".to_owned()],
            ..Policy::default()
        };
        let found = licence_candidates(&rows, &policy);
        assert_eq!(found.len(), 2);
        assert_eq!(found[0].severity, Severity::High);
        assert_eq!(found[0].details["licenceVerdict"], "denied");
        assert_eq!(found[1].severity, Severity::Medium);
        assert_eq!(found[1].details["licenceVerdict"], "review");
        assert_eq!(licence_candidates(&rows, &Policy::default()).len(), 0);
    }
}
