//! `merge-vulndb`'s API (ADR MERGE-008): the mirror of OSV, EPSS, KEV and
//! EUVD in the cluster. The server sends purls (from the canonical SBOM it
//! rebuilt, never what a repository wrote) and gets advisories back, enriched.
//! Nothing is looked up per package outside the cluster.
//!
//! - `GET /v1/health`: `{ ok }`.
//! - `GET /v1/status`: a [`Status`].
//! - `POST /v1/match`: a [`MatchRequest`] in, a [`MatchResponse`] out. Several
//!   SBOMs per call (OSV-Scanner loads each ecosystem's database once per
//!   run, the slow part), at most [`MAX_SBOMS_PER_MATCH`] and
//!   [`MAX_PURLS_PER_MATCH`] purls in all.
//! - `POST /v1/import` (`Authorization: Bearer <MERGE_VULNDB_TOKEN>`): an
//!   air-gapped bundle (`weldsuite-scanner vulndb export`), as the body.
//!
//! The server's calls carry `Authorization: Bearer <MERGE_VULNDB_TOKEN>` too
//! when the install sets one; the network policy admits only the server's
//! components either way.

use serde::{Deserialize, Serialize};

use crate::kind::Severity;

pub mod routes {
    pub const HEALTH: &str = "/v1/health";
    pub const STATUS: &str = "/v1/status";
    pub const MATCH: &str = "/v1/match";
    pub const IMPORT: &str = "/v1/import";
}

/// The most SBOMs one match call carries.
pub const MAX_SBOMS_PER_MATCH: usize = 50;
/// The most purls one match call carries, all SBOMs together.
pub const MAX_PURLS_PER_MATCH: usize = 200_000;
/// The longest advisory details kept (Markdown).
pub const MAX_DETAILS: usize = 20_000;

/// One SBOM to match: an id the caller chooses (the scan or repository id)
/// and its purls, with versions.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MatchSbom {
    pub id: String,
    pub purls: Vec<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MatchRequest {
    pub sboms: Vec<MatchSbom>,
    /// Also answer licences from the licence bundle, when one is loaded.
    #[serde(default)]
    pub licences: bool,
}

/// One advisory that affects a package version.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Advisory {
    /// The OSV id (`GHSA-…`, `PYSEC-…`, `RUSTSEC-…`, `GO-…`).
    pub id: String,
    /// CVE and other aliases.
    #[serde(default)]
    pub aliases: Vec<String>,
    /// ENISA's EUVD ids for those CVEs.
    #[serde(default)]
    pub euvd_ids: Vec<String>,
    /// OSV's `summary`.
    pub title: String,
    /// OSV's `details` (Markdown), at most [`MAX_DETAILS`] characters.
    #[serde(default)]
    pub details: String,
    /// From the CVSS base score, else GHSA's severity, else `Unknown`.
    pub severity: Severity,
    pub cvss_score: Option<f64>,
    pub cvss_vector: Option<String>,
    /// FIRST's EPSS probability and percentile (0–1) for the advisory's CVE.
    pub epss: Option<f64>,
    pub epss_percentile: Option<f64>,
    /// On CISA's Known Exploited Vulnerabilities catalogue.
    #[serde(default)]
    pub known_exploited: bool,
    /// The versions that fix it, for this package.
    #[serde(default)]
    pub fixed_versions: Vec<String>,
    #[serde(default)]
    pub references: Vec<String>,
    pub published: Option<String>,
    pub modified: Option<String>,
}

/// The advisories of one package version.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PackageMatch {
    pub purl: String,
    pub advisories: Vec<Advisory>,
}

/// A package version's licences from the licence bundle.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LicenceMatch {
    pub purl: String,
    /// SPDX ids or expressions.
    pub licences: Vec<String>,
}

/// The answer for one [`MatchSbom`]: only packages with advisories are
/// listed.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MatchResult {
    pub id: String,
    pub packages: Vec<PackageMatch>,
    #[serde(default)]
    pub licences: Vec<LicenceMatch>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MatchResponse {
    /// The snapshot matched against (`merge_scans.vulndb_version`).
    pub vulndb_version: String,
    pub results: Vec<MatchResult>,
    /// The licence bundle's version, when one answered.
    pub licence_bundle: Option<String>,
}

/// One data source of the mirror.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SourceStatus {
    /// `osv:npm`, `epss`, `kev`, `euvd`, `licences`.
    pub name: String,
    pub fetched_at: Option<String>,
    pub bytes: u64,
    pub ok: bool,
    pub error: Option<String>,
}

/// `GET /v1/status`.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Status {
    /// The live snapshot; `None` before the first refresh or import.
    pub version: Option<String>,
    pub refreshed_at: Option<String>,
    pub sources: Vec<SourceStatus>,
    /// The licence bundle's version, when one is loaded.
    pub licence_bundle: Option<String>,
}

#[cfg(test)]
mod tests {
    use serde_json::json;

    use super::*;

    #[test]
    fn wire_shapes() {
        let request: MatchRequest = serde_json::from_value(json!({
            "sboms": [{ "id": "msc_1", "purls": ["pkg:npm/lodash@4.17.20"] }]
        }))
        .expect("request");
        assert!(!request.licences);
        let advisory: Advisory = serde_json::from_value(json!({
            "id": "GHSA-35jh-r3h4-6jhm",
            "aliases": ["CVE-2021-23337"],
            "title": "Command injection in lodash",
            "severity": "high",
            "cvssScore": 7.2,
            "cvssVector": "CVSS:3.1/AV:N/AC:L/PR:H/UI:N/S:U/C:H/I:H/A:H",
            "epss": 0.01,
            "epssPercentile": 0.8,
            "knownExploited": false,
            "fixedVersions": ["4.17.21"],
            "published": null,
            "modified": null
        }))
        .expect("advisory");
        assert_eq!(advisory.severity, Severity::High);
        assert!(advisory.euvd_ids.is_empty());
        let wire = serde_json::to_value(&advisory).expect("json");
        assert_eq!(wire["fixedVersions"][0], "4.17.21");
        assert_eq!(wire["euvdIds"], json!([]));
    }
}
