//! `POST /v1/match`: purls in, advisories out, by running OSV-Scanner
//! offline against the live snapshot.
//!
//! For each [`MatchSbom`] a minimal `CycloneDX` file `<n>.cdx.json` is written
//! (components with purls only; the name must end in `.cdx.json`), then
//!
//! ```text
//! osv-scanner scan source --offline --no-call-analysis=go -L 0.cdx.json -L 1.cdx.json … --format json
//! ```
//!
//! runs once for the whole batch, with
//! `OSV_SCANNER_LOCAL_DB_CACHE_DIRECTORY=<snapshot>/osv` (the databases are
//! only read, so a read-only mount works). Never `--licenses`: that calls
//! deps.dev. Exit codes: 0 no vulnerabilities, 1 vulnerabilities, 127 error,
//! 128 no packages.

use std::collections::{BTreeMap, HashMap, HashSet};
use std::path::Path;
use std::process::Stdio;
use std::time::Duration;

use serde_json::json;
use tokio::io::AsyncReadExt as _;
use tokio::process::Command;
use tokio::sync::Semaphore;
use weldsuite_merge_scan::Ecosystem;
use weldsuite_merge_scan::sbom::{Purl, display_name, parse_purl};
use weldsuite_merge_scan::vulndb::{
    Advisory, MAX_PURLS_PER_MATCH, MAX_SBOMS_PER_MATCH, MatchRequest, MatchResponse, MatchResult,
    PackageMatch,
};

use super::enrich;
use super::licences;
use super::osv::{self, MappedPackage};
use super::store::{EPSS_FILE, EUVD_FILE, KEV_FILE, LICENCES_FILE, Snapshot};
use super::util;

/// Why a match did not produce an answer.
#[derive(Debug, PartialEq, Eq)]
pub(super) enum MatchError {
    /// No snapshot yet: 503.
    NoData,
    /// The request breaks a cap: 413.
    TooLarge(String),
    /// The request is malformed: 400.
    Invalid(String),
    /// OSV-Scanner or the files failed: 500.
    Failed(String),
}

/// Checks the caps and the ids. Pure.
pub(super) fn validate(request: &MatchRequest) -> Result<(), MatchError> {
    if request.sboms.len() > MAX_SBOMS_PER_MATCH {
        return Err(MatchError::TooLarge(format!(
            "at most {MAX_SBOMS_PER_MATCH} sboms per call, got {}",
            request.sboms.len()
        )));
    }
    let total: usize = request.sboms.iter().map(|s| s.purls.len()).sum();
    if total > MAX_PURLS_PER_MATCH {
        return Err(MatchError::TooLarge(format!(
            "at most {MAX_PURLS_PER_MATCH} purls per call, got {total}"
        )));
    }
    let mut seen = HashSet::new();
    for sbom in &request.sboms {
        if sbom.id.is_empty() || sbom.id.len() > 200 {
            return Err(MatchError::Invalid(
                "every sbom needs an id of 1 to 200 characters".to_owned(),
            ));
        }
        if !seen.insert(sbom.id.as_str()) {
            return Err(MatchError::Invalid(format!(
                "sbom id {} appears twice",
                sbom.id
            )));
        }
        if sbom.purls.iter().any(|p| p.len() > 1000) {
            return Err(MatchError::Invalid(
                "a purl is longer than 1000 characters".to_owned(),
            ));
        }
    }
    Ok(())
}

/// A purl as a lookup key: the same package however it was spelled.
fn purl_key(purl: &Purl) -> String {
    format!(
        "{}|{}|{}|{}",
        purl.kind,
        purl.namespace.as_deref().unwrap_or(""),
        purl.name,
        purl.version.as_deref().unwrap_or("")
    )
}

/// The fallback key: OSV ecosystem, name as OSV spells it, version.
fn name_key(ecosystem: &str, name: &str, version: &str) -> String {
    format!("{ecosystem}|{name}|{version}")
}

fn purl_name_key(purl: &Purl) -> Option<String> {
    let ecosystem = Ecosystem::from_purl_type(&purl.kind)?;
    Some(name_key(
        ecosystem.osv_name(),
        &display_name(purl),
        purl.version.as_deref().unwrap_or(""),
    ))
}

/// One SBOM's purls, filtered to what the snapshot can match: the key, the
/// original spelling.
struct Prepared {
    purls: Vec<String>,
    /// purl key and fallback key to the original spellings.
    index: HashMap<String, Vec<String>>,
    dropped: usize,
}

fn prepare(purls: &[String], ecosystems: &HashSet<&str>) -> Prepared {
    let mut seen = HashSet::new();
    let mut out = Prepared {
        purls: Vec::new(),
        index: HashMap::new(),
        dropped: 0,
    };
    for raw in purls {
        if !seen.insert(raw.as_str()) {
            continue;
        }
        let Some(parsed) = parse_purl(raw) else {
            out.dropped += 1;
            continue;
        };
        let Some(ecosystem) = Ecosystem::from_purl_type(&parsed.kind) else {
            out.dropped += 1;
            continue;
        };
        if parsed.version.is_none() || !ecosystems.contains(ecosystem.osv_name()) {
            out.dropped += 1;
            continue;
        }
        out.purls.push(raw.clone());
        out.index
            .entry(purl_key(&parsed))
            .or_default()
            .push(raw.clone());
        if let Some(key) = purl_name_key(&parsed) {
            out.index.entry(key).or_default().push(raw.clone());
        }
    }
    out
}

/// A minimal `CycloneDX` SBOM of purls.
pub(super) fn cyclonedx(purls: &[String]) -> Vec<u8> {
    let components: Vec<_> = purls
        .iter()
        .enumerate()
        .filter_map(|(index, purl)| {
            let parsed = parse_purl(purl)?;
            Some(json!({
                "type": "library",
                "bom-ref": format!("c{index}"),
                "name": display_name(&parsed),
                "version": parsed.version,
                "purl": purl,
            }))
        })
        .collect();
    serde_json::to_vec(&json!({
        "bomFormat": "CycloneDX",
        "specVersion": "1.5",
        "version": 1,
        "components": components,
    }))
    .unwrap_or_default()
}

pub(super) struct Matcher {
    osv_scanner: String,
    timeout: Duration,
    permits: Semaphore,
}

impl Matcher {
    pub(super) fn new(osv_scanner: String, timeout: Duration, concurrency: usize) -> Self {
        Self {
            osv_scanner,
            timeout,
            permits: Semaphore::new(concurrency.max(1)),
        }
    }

    /// Runs OSV-Scanner once over `files` (`<name>.cdx.json`, purls) against
    /// `snapshot`, and maps its output. Returns the advisories per file
    /// name.
    pub(super) async fn run_osv(
        &self,
        snapshot: &Snapshot,
        files: &[(String, Vec<String>)],
    ) -> Result<HashMap<String, Vec<MappedPackage>>, String> {
        let _permit = self.permits.acquire().await.map_err(|e| e.to_string())?;
        let work = std::env::temp_dir().join(util::unique_name("vulndb-match"));
        tokio::fs::create_dir_all(&work)
            .await
            .map_err(|e| format!("create work dir: {e}"))?;
        let result = self.run_in(&work, snapshot, files).await;
        let _ = tokio::fs::remove_dir_all(&work).await;
        result
    }

    async fn run_in(
        &self,
        work: &Path,
        snapshot: &Snapshot,
        files: &[(String, Vec<String>)],
    ) -> Result<HashMap<String, Vec<MappedPackage>>, String> {
        let mut command = Command::new(&self.osv_scanner);
        command
            .args(["scan", "source", "--offline", "--no-call-analysis=go"])
            .current_dir(work)
            .env("OSV_SCANNER_LOCAL_DB_CACHE_DIRECTORY", snapshot.osv_dir())
            .stdin(Stdio::null())
            .stdout(Stdio::piped())
            .stderr(Stdio::piped())
            .kill_on_drop(true);
        for (name, purls) in files {
            tokio::fs::write(work.join(name), cyclonedx(purls))
                .await
                .map_err(|e| format!("write {name}: {e}"))?;
            command.arg("-L").arg(name);
        }
        command.args(["--format", "json"]);

        let mut child = command
            .spawn()
            .map_err(|e| format!("start {}: {e}", self.osv_scanner))?;
        let mut stdout = child.stdout.take().ok_or("no stdout")?;
        let mut stderr = child.stderr.take().ok_or("no stderr")?;
        let run = async {
            let mut out = Vec::new();
            let mut err = Vec::new();
            let (read_out, read_err) =
                tokio::join!(stdout.read_to_end(&mut out), stderr.read_to_end(&mut err));
            read_out.map_err(|e| format!("read osv-scanner output: {e}"))?;
            read_err.map_err(|e| format!("read osv-scanner log: {e}"))?;
            let status = child.wait().await.map_err(|e| e.to_string())?;
            Ok::<_, String>((status, out, err))
        };
        let (status, out, err) = match tokio::time::timeout(self.timeout, run).await {
            Ok(done) => done?,
            Err(_) => {
                return Err(format!(
                    "osv-scanner did not finish in {} seconds",
                    self.timeout.as_secs()
                ));
            }
        };
        match status.code() {
            Some(0 | 1) => osv::parse_output(&out),
            Some(128) => Ok(HashMap::new()),
            code => {
                let tail: String = String::from_utf8_lossy(&err)
                    .lines()
                    .rev()
                    .take(5)
                    .collect::<Vec<_>>()
                    .into_iter()
                    .rev()
                    .collect::<Vec<_>>()
                    .join(" | ");
                Err(format!(
                    "osv-scanner exited with {code:?}: {}",
                    util::truncate_chars(&tail, 600)
                ))
            }
        }
    }

    /// Matches a request against `snapshot`.
    pub(super) async fn execute(
        &self,
        snapshot: &Snapshot,
        request: &MatchRequest,
    ) -> Result<MatchResponse, MatchError> {
        validate(request)?;
        let ecosystems: HashSet<&str> = snapshot
            .manifest
            .ecosystems
            .iter()
            .map(String::as_str)
            .collect();

        let prepared: Vec<Prepared> = request
            .sboms
            .iter()
            .map(|s| prepare(&s.purls, &ecosystems))
            .collect();
        let dropped: usize = prepared.iter().map(|p| p.dropped).sum();
        if dropped > 0 {
            tracing::debug!(dropped, "purls the snapshot cannot match were left out");
        }

        // One file per SBOM that has something to match.
        let files: Vec<(String, Vec<String>)> = prepared
            .iter()
            .enumerate()
            .filter(|(_, p)| !p.purls.is_empty())
            .map(|(index, p)| (format!("{index}.cdx.json"), p.purls.clone()))
            .collect();
        let mut osv_results = if files.is_empty() {
            HashMap::new()
        } else {
            self.run_osv(snapshot, &files)
                .await
                .map_err(MatchError::Failed)?
        };

        let mut results: Vec<MatchResult> = Vec::with_capacity(request.sboms.len());
        for (index, (sbom, prepared)) in request.sboms.iter().zip(&prepared).enumerate() {
            let mapped = osv_results
                .remove(&format!("{index}.cdx.json"))
                .unwrap_or_default();
            results.push(MatchResult {
                id: sbom.id.clone(),
                packages: group(&mapped, prepared),
                licences: Vec::new(),
            });
        }

        let version = snapshot.version().to_owned();
        let want_licences = request.licences && snapshot.has(LICENCES_FILE);
        let licence_purls: Vec<Vec<String>> = if want_licences {
            request
                .sboms
                .iter()
                .map(|s| {
                    let mut seen = HashSet::new();
                    s.purls
                        .iter()
                        .filter(|p| seen.insert(p.as_str()))
                        .cloned()
                        .collect()
                })
                .collect()
        } else {
            Vec::new()
        };
        let epss_path = snapshot.path(EPSS_FILE);
        let euvd_path = snapshot.path(EUVD_FILE);
        let kev_path = snapshot.path(KEV_FILE);
        let licences_path = snapshot.path(LICENCES_FILE);
        let licence_bundle = if want_licences {
            snapshot
                .manifest
                .licence_bundle
                .clone()
                .or_else(|| Some(version.clone()))
        } else {
            None
        };

        let enriched = tokio::task::spawn_blocking(move || -> std::io::Result<Vec<MatchResult>> {
            enrich_results(&mut results, &epss_path, &euvd_path, &kev_path)?;
            if want_licences {
                for (result, purls) in results.iter_mut().zip(&licence_purls) {
                    result.licences = licences::lookup(&licences_path, purls)?;
                }
            }
            Ok(results)
        })
        .await
        .map_err(|e| MatchError::Failed(e.to_string()))?
        .map_err(|e| MatchError::Failed(format!("enrichment: {e}")))?;

        Ok(MatchResponse {
            vulndb_version: version,
            results: enriched,
            licence_bundle,
        })
    }

    /// The smoke match before a snapshot goes live: one known-vulnerable
    /// package per mirrored ecosystem must match something.
    pub(super) async fn smoke(&self, snapshot: &Snapshot) -> Result<(), String> {
        let samples: Vec<String> = snapshot
            .manifest
            .ecosystems
            .iter()
            .filter_map(|name| Ecosystem::from_osv_name(name))
            .map(|ecosystem| smoke_purl(ecosystem).to_owned())
            .collect();
        if samples.is_empty() {
            return Err("the snapshot has no ecosystems".to_owned());
        }
        let files = vec![("smoke.cdx.json".to_owned(), samples)];
        let out = self.run_osv(snapshot, &files).await?;
        let found: usize = out.values().flatten().map(|p| p.advisories.len()).sum();
        if found == 0 {
            return Err("the smoke match found no advisory for any sample package: the databases look empty".to_owned());
        }
        Ok(())
    }
}

/// A package version that has advisories in each ecosystem's database.
fn smoke_purl(ecosystem: Ecosystem) -> &'static str {
    match ecosystem {
        Ecosystem::Npm => "pkg:npm/lodash@4.17.20",
        Ecosystem::Cargo => "pkg:cargo/smallvec@1.6.0",
        Ecosystem::Maven => "pkg:maven/org.apache.logging.log4j/log4j-core@2.14.1",
        Ecosystem::PyPi => "pkg:pypi/django@2.0",
        Ecosystem::Go => "pkg:golang/golang.org/x/text@0.3.0",
        Ecosystem::Packagist => "pkg:composer/symfony/http-kernel@4.4.0",
        Ecosystem::RubyGems => "pkg:gem/rails@5.0.0",
        Ecosystem::NuGet => "pkg:nuget/Newtonsoft.Json@9.0.0",
    }
}

/// Maps OSV-Scanner's packages back to the purls the caller sent. A package
/// the caller listed under two spellings gets an entry for each.
fn group(mapped: &[MappedPackage], prepared: &Prepared) -> Vec<PackageMatch> {
    let mut out: BTreeMap<String, Vec<Advisory>> = BTreeMap::new();
    for package in mapped {
        let originals = parse_purl(&package.purl)
            .and_then(|parsed| prepared.index.get(&purl_key(&parsed)))
            .or_else(|| {
                prepared.index.get(&name_key(
                    &package.ecosystem,
                    &package.name,
                    &package.version,
                ))
            });
        let targets: Vec<String> = match originals {
            Some(list) => {
                let mut unique = list.clone();
                unique.sort();
                unique.dedup();
                unique
            }
            None => vec![package.purl.clone()],
        };
        for target in targets {
            let entry = out.entry(target).or_default();
            for advisory in &package.advisories {
                if !entry.iter().any(|a| a.id == advisory.id) {
                    entry.push(advisory.clone());
                }
            }
        }
    }
    out.into_iter()
        .filter(|(_, advisories)| !advisories.is_empty())
        .map(|(purl, advisories)| PackageMatch { purl, advisories })
        .collect()
}

/// Adds EPSS, KEV and EUVD ids, by the CVE (and GHSA) ids an advisory has.
fn enrich_results(
    results: &mut [MatchResult],
    epss: &Path,
    euvd: &Path,
    kev: &Path,
) -> std::io::Result<()> {
    let mut cves: HashSet<String> = HashSet::new();
    let mut aliases: HashSet<String> = HashSet::new();
    for advisory in results
        .iter()
        .flat_map(|r| &r.packages)
        .flat_map(|p| &p.advisories)
    {
        for id in std::iter::once(&advisory.id).chain(&advisory.aliases) {
            if id.starts_with("CVE-") {
                cves.insert(id.clone());
            }
            if id.starts_with("CVE-") || id.starts_with("GHSA-") {
                aliases.insert(id.clone());
            }
        }
    }
    if cves.is_empty() && aliases.is_empty() {
        return Ok(());
    }
    let epss = enrich::lookup_epss(epss, &cves)?;
    let euvd = enrich::lookup_euvd(euvd, &aliases)?;
    let kev = enrich::load_kev(kev)?;
    for advisory in results
        .iter_mut()
        .flat_map(|r| &mut r.packages)
        .flat_map(|p| &mut p.advisories)
    {
        let ids: Vec<String> = std::iter::once(advisory.id.clone())
            .chain(advisory.aliases.iter().cloned())
            .collect();
        advisory.known_exploited = ids.iter().any(|id| kev.contains(id));
        // The highest EPSS of the advisory's CVEs.
        if let Some(best) = ids
            .iter()
            .filter_map(|id| epss.get(id))
            .max_by(|a, b| a.score.total_cmp(&b.score))
        {
            advisory.epss = Some(best.score);
            advisory.epss_percentile = Some(best.percentile);
        }
        for id in &ids {
            for euvd_id in euvd.get(id).into_iter().flatten() {
                if !advisory.euvd_ids.contains(euvd_id) {
                    advisory.euvd_ids.push(euvd_id.clone());
                }
            }
        }
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use weldsuite_merge_scan::Severity;
    use weldsuite_merge_scan::vulndb::MatchSbom;

    use super::*;
    use crate::vulndb::util::TestDir;

    fn sbom(id: &str, purls: &[&str]) -> MatchSbom {
        MatchSbom {
            id: id.to_owned(),
            purls: purls.iter().map(ToString::to_string).collect(),
        }
    }

    #[test]
    fn caps_are_enforced() {
        let many = MatchRequest {
            sboms: (0..=MAX_SBOMS_PER_MATCH)
                .map(|i| sbom(&format!("s{i}"), &[]))
                .collect(),
            licences: false,
        };
        assert!(matches!(validate(&many), Err(MatchError::TooLarge(_))));
        let heavy = MatchRequest {
            sboms: vec![MatchSbom {
                id: "x".to_owned(),
                purls: vec!["pkg:npm/a@1".to_owned(); MAX_PURLS_PER_MATCH + 1],
            }],
            licences: false,
        };
        assert!(matches!(validate(&heavy), Err(MatchError::TooLarge(_))));
        let dup = MatchRequest {
            sboms: vec![sbom("a", &[]), sbom("a", &[])],
            licences: false,
        };
        assert!(matches!(validate(&dup), Err(MatchError::Invalid(_))));
        let empty_id = MatchRequest {
            sboms: vec![sbom("", &[])],
            licences: false,
        };
        assert!(matches!(validate(&empty_id), Err(MatchError::Invalid(_))));
        let fine = MatchRequest {
            sboms: vec![sbom("a", &["pkg:npm/a@1"])],
            licences: true,
        };
        assert!(validate(&fine).is_ok());
    }

    #[test]
    fn cyclonedx_is_minimal_and_has_purls() {
        let doc: serde_json::Value = serde_json::from_slice(&cyclonedx(&[
            "pkg:npm/%40babel/core@7.0.0".to_owned(),
            "pkg:maven/org.apache.logging.log4j/log4j-core@2.14.1".to_owned(),
            "not a purl".to_owned(),
        ]))
        .expect("json");
        assert_eq!(doc["bomFormat"], "CycloneDX");
        let components = doc["components"].as_array().expect("components");
        assert_eq!(components.len(), 2);
        assert_eq!(components[0]["name"], "@babel/core");
        assert_eq!(components[0]["version"], "7.0.0");
        assert_eq!(components[0]["purl"], "pkg:npm/%40babel/core@7.0.0");
        assert_eq!(components[1]["name"], "org.apache.logging.log4j:log4j-core");
    }

    #[test]
    fn preparing_drops_what_cannot_match() {
        let ecosystems: HashSet<&str> = ["npm", "crates.io"].into_iter().collect();
        let prepared = prepare(
            &[
                "pkg:npm/lodash@4.17.20".to_owned(),
                "pkg:npm/lodash@4.17.20".to_owned(),
                "pkg:pypi/django@2.0".to_owned(),
                "pkg:github/actions/checkout@v4".to_owned(),
                "pkg:npm/no-version".to_owned(),
                "junk".to_owned(),
            ],
            &ecosystems,
        );
        assert_eq!(prepared.purls, vec!["pkg:npm/lodash@4.17.20".to_owned()]);
        assert_eq!(prepared.dropped, 4);
    }

    fn mapped(purl: &str, id: &str, severity: Severity) -> MappedPackage {
        let parsed = parse_purl(purl).expect("purl");
        MappedPackage {
            purl: purl.to_owned(),
            name: display_name(&parsed),
            ecosystem: Ecosystem::from_purl_type(&parsed.kind)
                .expect("eco")
                .osv_name()
                .to_owned(),
            version: parsed.version.clone().unwrap_or_default(),
            advisories: vec![Advisory {
                id: id.to_owned(),
                aliases: vec![],
                euvd_ids: vec![],
                title: "t".to_owned(),
                details: String::new(),
                severity,
                cvss_score: None,
                cvss_vector: None,
                epss: None,
                epss_percentile: None,
                known_exploited: false,
                fixed_versions: vec![],
                references: vec![],
                published: None,
                modified: None,
            }],
        }
    }

    #[test]
    fn grouping_maps_back_to_the_callers_spelling() {
        let ecosystems: HashSet<&str> = ["npm"].into_iter().collect();
        let prepared = prepare(&["pkg:npm/@babel/core@7.0.0".to_owned()], &ecosystems);
        // OSV-Scanner spells the scope percent-encoded.
        let packages = group(
            &[mapped(
                "pkg:npm/%40babel/core@7.0.0",
                "GHSA-1",
                Severity::High,
            )],
            &prepared,
        );
        assert_eq!(packages.len(), 1);
        assert_eq!(packages[0].purl, "pkg:npm/@babel/core@7.0.0");
    }

    #[test]
    fn enrichment_uses_aliases_and_the_best_epss() {
        let dir = TestDir::new();
        std::fs::write(
            dir.0.join("epss.tsv"),
            "CVE-1\t0.2\t0.5\nCVE-2\t0.9\t0.99\n",
        )
        .expect("epss");
        std::fs::write(
            dir.0.join("euvd.tsv"),
            "CVE-1\tEUVD-2026-7\nGHSA-aaaa\tEUVD-2026-7\nGHSA-aaaa\tEUVD-2026-8\n",
        )
        .expect("euvd");
        std::fs::write(dir.0.join("kev.txt"), "CVE-2\n").expect("kev");
        let mut advisory = mapped("pkg:npm/a@1", "GHSA-aaaa", Severity::High)
            .advisories
            .remove(0);
        advisory.aliases = vec!["CVE-1".to_owned(), "CVE-2".to_owned()];
        let mut results = vec![MatchResult {
            id: "s".to_owned(),
            packages: vec![PackageMatch {
                purl: "pkg:npm/a@1".to_owned(),
                advisories: vec![advisory],
            }],
            licences: vec![],
        }];
        enrich_results(
            &mut results,
            &dir.0.join("epss.tsv"),
            &dir.0.join("euvd.tsv"),
            &dir.0.join("kev.txt"),
        )
        .expect("enrich");
        let advisory = &results[0].packages[0].advisories[0];
        assert_eq!(advisory.epss, Some(0.9));
        assert_eq!(advisory.epss_percentile, Some(0.99));
        assert!(advisory.known_exploited);
        assert_eq!(
            advisory.euvd_ids,
            vec!["EUVD-2026-7".to_owned(), "EUVD-2026-8".to_owned()]
        );
    }

    #[test]
    fn enrichment_without_files_is_a_no_op() {
        let dir = TestDir::new();
        let advisory = mapped("pkg:npm/a@1", "GHSA-aaaa", Severity::Low)
            .advisories
            .remove(0);
        let mut results = vec![MatchResult {
            id: "s".to_owned(),
            packages: vec![PackageMatch {
                purl: "p".to_owned(),
                advisories: vec![advisory],
            }],
            licences: vec![],
        }];
        enrich_results(
            &mut results,
            &dir.0.join("a"),
            &dir.0.join("b"),
            &dir.0.join("c"),
        )
        .expect("enrich");
        assert!(!results[0].packages[0].advisories[0].known_exploited);
    }
}
