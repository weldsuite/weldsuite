//! What a scan found, between the steps of `merge.scan`: the validated pod
//! results turned into candidates (secrets, code, configuration), then the
//! dependency and licence candidates from `merge-vulndb`, parked in the
//! private store as one JSON blob (the job's journal keeps small values
//! only). Pure: everything here is a function of its inputs.

use std::collections::BTreeMap;

use serde::{Deserialize, Serialize};
use serde_json::{Map, Value, json};
use weldsuite_merge_scan::results::Step;
use weldsuite_merge_scan::sbom::CanonicalSbom;
use weldsuite_merge_scan::{Kind, ScanRequest, ValidatedResults};

use super::candidate::{Candidate, dedupe};
use super::model::{scan_mode, scan_status};
use super::persist::DependencyRow;

/// What the job parks between steps (names under
/// `merge-security-tmp/<workspace>/<scan>/`).
pub(crate) const TEMP_POD: &str = "pod";
pub(crate) const TEMP_REQUEST: &str = "request";
pub(crate) const TEMP_ANALYSIS: &str = "analysis";
/// The files a pull request changes (from its diff).
pub(crate) const TEMP_CHANGED: &str = "changed";
pub(crate) const TEMPS: [&str; 4] = [TEMP_POD, TEMP_REQUEST, TEMP_ANALYSIS, TEMP_CHANGED];

/// How the match against `merge-vulndb` went.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Default, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub(crate) enum VulndbState {
    /// Not matched yet.
    #[default]
    Pending,
    Ok,
    /// This install has no `merge-vulndb`: the inventory is stored, nothing
    /// is matched.
    Off,
    /// It did not answer: the scan ends `partial`, and the next rematch
    /// catches up.
    Unavailable,
}

/// A scan's results, as the later steps need them.
#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct Analysis {
    /// Secrets, code and configuration findings from the pod.
    pub(crate) base: Vec<Candidate>,
    /// Dependency and licence findings from the match.
    pub(crate) derived: Vec<Candidate>,
    /// The inventory with its licences (for `merge_dependencies`).
    pub(crate) rows: Vec<DependencyRow>,
    pub(crate) sbom: Option<CanonicalSbom>,
    pub(crate) scanners: BTreeMap<String, String>,
    pub(crate) steps: Vec<Step>,
    /// The kinds that ran to the end (what a scan may mark `fixed`).
    pub(crate) ran: Vec<Kind>,
    /// `succeeded` or `partial` (the pod's verdict).
    pub(crate) pod_status: String,
    /// `full` or `manifests_only`.
    pub(crate) mode: String,
    pub(crate) files: u64,
    pub(crate) bytes: u64,
    pub(crate) duration_ms: u64,
    pub(crate) truncated: bool,
    pub(crate) rejected: u32,
    pub(crate) vulndb: VulndbState,
    pub(crate) vulndb_version: Option<String>,
}

/// Whether a step of the pod ran to the end.
fn step_ok(steps: &[Step], name: &str) -> bool {
    steps.iter().any(|step| step.name == name && step.ok)
}

/// The kinds that ran to the end: requested, and the scanner behind them
/// finished. Secrets from a diff alone (a pull request) are not a full look
/// at the repository, so they never count (nor are they ever marked
/// `fixed`).
pub(crate) fn ran_kinds(request: &ScanRequest, steps: &[Step]) -> Vec<Kind> {
    Kind::ALL
        .into_iter()
        .filter(|kind| request.wants(*kind))
        .filter(|kind| match kind {
            Kind::Dependency | Kind::Licence => step_ok(steps, "scalibr"),
            Kind::Secret => request.secrets_in_snapshot && step_ok(steps, "betterleaks"),
            Kind::Code => step_ok(steps, "opengrep"),
            Kind::Config => step_ok(steps, "trivy"),
        })
        .collect()
}

impl Analysis {
    /// From a pod's validated results.
    pub(crate) fn from_results(results: &ValidatedResults, request: &ScanRequest) -> Self {
        Self {
            base: Candidate::from_results(results),
            sbom: results.sbom.clone(),
            scanners: results.scanners.clone(),
            steps: results.stats.steps.clone(),
            ran: ran_kinds(request, &results.stats.steps),
            pod_status: results.status.as_str().to_owned(),
            mode: request.mode.as_str().to_owned(),
            files: results.stats.files,
            bytes: results.stats.bytes,
            duration_ms: results.stats.duration_ms,
            truncated: results.truncated,
            rejected: results.rejected,
            ..Self::default()
        }
    }

    /// Every candidate, deduplicated.
    pub(crate) fn candidates(&self) -> Vec<Candidate> {
        dedupe(self.base.iter().chain(&self.derived).cloned())
    }

    /// The scan row's status: `partial` when a scanner failed or the
    /// vulnerability data was out of reach.
    pub(crate) fn status(&self) -> &'static str {
        if self.pod_status == "succeeded" && self.vulndb != VulndbState::Unavailable {
            scan_status::SUCCEEDED
        } else {
            scan_status::PARTIAL
        }
    }

    /// `merge_scans.mode`.
    pub(crate) fn mode(&self) -> &'static str {
        if self.mode == scan_mode::MANIFESTS_ONLY {
            scan_mode::MANIFESTS_ONLY
        } else {
            scan_mode::FULL
        }
    }

    /// The vulnerability data could not be used (none on this install, or it
    /// did not answer): no dependency finding was computed and the licences
    /// are the lockfiles' own, so neither kind may be marked `fixed`.
    pub(crate) fn without_vulndb(&mut self) {
        self.ran
            .retain(|kind| !matches!(kind, Kind::Dependency | Kind::Licence));
    }

    /// `merge_scans.scanners`.
    pub(crate) fn scanners_json(&self) -> Value {
        json!(self.scanners)
    }

    /// `merge_scans.notes`: what a reader should know about the scan, never
    /// repository content. `extra` adds to it (the baseline, the checks
    /// permission).
    pub(crate) fn notes(&self, extra: &[(&str, Value)]) -> Value {
        let mut notes = Map::new();
        if let Some(sbom) = self.sbom.as_ref().filter(|sbom| !sbom.dropped.is_empty()) {
            notes.insert("dropped".to_owned(), json!(sbom.dropped));
        }
        if self.truncated || self.sbom.as_ref().is_some_and(|sbom| sbom.truncated) {
            notes.insert("truncated".to_owned(), json!(true));
        }
        if self.rejected > 0 {
            notes.insert("rejected".to_owned(), json!(self.rejected));
        }
        match self.vulndb {
            VulndbState::Off => {
                notes.insert("vulndb".to_owned(), json!("off"));
            }
            VulndbState::Unavailable => {
                notes.insert("vulndb".to_owned(), json!("unavailable"));
            }
            VulndbState::Pending | VulndbState::Ok => {}
        }
        if self.mode == scan_mode::MANIFESTS_ONLY {
            notes.insert("manifestsOnly".to_owned(), json!(true));
        }
        notes.insert(
            "steps".to_owned(),
            json!(
                self.steps
                    .iter()
                    .map(|step| {
                        let mut entry = json!({
                            "name": step.name,
                            "ok": step.ok,
                            "durationMs": step.duration_ms,
                        });
                        if let Some(error) = &step.error {
                            entry["error"] = json!(error);
                        }
                        entry
                    })
                    .collect::<Vec<_>>()
            ),
        );
        for (key, value) in extra {
            notes.insert((*key).to_owned(), value.clone());
        }
        Value::Object(notes)
    }
}

#[cfg(test)]
mod tests {
    use weldsuite_merge_scan::request::ScanMode;

    use super::*;

    fn request(kinds: &[Kind], secrets_in_snapshot: bool) -> ScanRequest {
        ScanRequest {
            scan_id: "msc_1".to_owned(),
            kinds: kinds.to_vec(),
            mode: ScanMode::Full,
            ignore_paths: Vec::new(),
            disabled_rules: Vec::new(),
            secret_key: "k".to_owned(),
            targets: None,
            secrets_in_snapshot,
            store_snippets: true,
        }
    }

    fn step(name: &str, ok: bool) -> Step {
        Step {
            name: name.to_owned(),
            ok,
            duration_ms: 5,
            exit_code: None,
            error: (!ok).then(|| "exit 2".to_owned()),
            findings: None,
        }
    }

    #[test]
    fn a_kind_ran_when_its_scanner_finished() {
        let steps = [
            step("extract", true),
            step("scalibr", true),
            step("betterleaks", true),
            step("opengrep", false),
            step("trivy", true),
        ];
        let all = request(&Kind::ALL, true);
        let ran = ran_kinds(&all, &steps);
        assert!(ran.contains(&Kind::Dependency));
        assert!(ran.contains(&Kind::Licence));
        assert!(ran.contains(&Kind::Config));
        assert!(!ran.contains(&Kind::Code));
    }

    #[test]
    fn a_diff_only_secret_scan_is_not_a_full_look() {
        let steps = [step("betterleaks-diff", true), step("betterleaks", true)];
        let pull_request = request(&[Kind::Secret], false);
        assert_eq!(ran_kinds(&pull_request, &steps).len(), 0);
        let push = request(&[Kind::Secret], true);
        assert_eq!(ran_kinds(&push, &steps), vec![Kind::Secret]);
        // Not requested: not run.
        assert_eq!(
            ran_kinds(&request(&[Kind::Code], true), &[step("trivy", true)]).len(),
            0
        );
    }

    #[test]
    fn the_status_is_partial_when_anything_was_missing() {
        let mut analysis = Analysis {
            pod_status: "succeeded".to_owned(),
            ..Analysis::default()
        };
        assert_eq!(analysis.status(), scan_status::SUCCEEDED);
        analysis.vulndb = VulndbState::Unavailable;
        assert_eq!(analysis.status(), scan_status::PARTIAL);
        analysis.vulndb = VulndbState::Off;
        assert_eq!(analysis.status(), scan_status::SUCCEEDED);
        analysis.pod_status = "partial".to_owned();
        assert_eq!(analysis.status(), scan_status::PARTIAL);
    }

    #[test]
    fn no_vulnerability_data_means_no_dependency_or_licence_fixes() {
        let mut analysis = Analysis {
            ran: vec![Kind::Dependency, Kind::Licence, Kind::Code],
            ..Analysis::default()
        };
        analysis.without_vulndb();
        assert_eq!(analysis.ran, vec![Kind::Code]);
    }

    #[test]
    fn the_notes_say_what_a_reader_needs_and_nothing_more() {
        let analysis = Analysis {
            steps: vec![step("scalibr", true), step("trivy", false)],
            mode: scan_mode::MANIFESTS_ONLY.to_owned(),
            rejected: 2,
            vulndb: VulndbState::Unavailable,
            ..Analysis::default()
        };
        let notes = analysis.notes(&[("baseline", json!("none"))]);
        assert_eq!(notes["manifestsOnly"], true);
        assert_eq!(notes["rejected"], 2);
        assert_eq!(notes["vulndb"], "unavailable");
        assert_eq!(notes["baseline"], "none");
        assert_eq!(notes["steps"][1]["error"], "exit 2");
        assert!(notes["steps"][0].get("error").is_none());
        assert!(notes.get("truncated").is_none());
        assert!(notes.get("dropped").is_none());
        let quiet = Analysis::default().notes(&[]);
        assert!(quiet.get("vulndb").is_none());
    }

    #[test]
    fn an_analysis_survives_the_private_store() {
        let mut analysis = Analysis {
            pod_status: "succeeded".to_owned(),
            ran: vec![Kind::Code],
            vulndb: VulndbState::Ok,
            ..Analysis::default()
        };
        analysis.base.push(Candidate::new(
            Kind::Code,
            "fp".to_owned(),
            "rule".to_owned(),
            "title".to_owned(),
        ));
        let wire = serde_json::to_vec(&analysis).unwrap_or_default();
        let back: Analysis = serde_json::from_slice(&wire).unwrap_or_default();
        assert_eq!(back.base.len(), 1);
        assert_eq!(back.vulndb, VulndbState::Ok);
        assert_eq!(back.ran, vec![Kind::Code]);
    }
}
