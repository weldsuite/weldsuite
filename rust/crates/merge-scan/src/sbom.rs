//! The canonical SBOM: the dependency inventory as the server keeps it,
//! rebuilt from the pod's CycloneDX so nothing a repository wrote reaches
//! `merge-vulndb` or an export.
//!
//! The pod (`weldsuite-scanner`) writes SCALIBR's inventory as CycloneDX and
//! annotates every component with properties the server reads here:
//!
//! | Property | Value |
//! |---|---|
//! | `weldsuite:manifest` | the snapshot path of the manifest or lockfile it came from |
//! | `weldsuite:scope` | `runtime`, `development` or `unknown` |
//! | `weldsuite:direct` | `true` or `false`, when the lockfile says |
//! | `weldsuite:fromRange` | `true` when the version is a range's lower bound (a manifest without a lockfile, `Pillow>=10.0.0`) |
//!
//! Declared licences (npm lockfiles v2+, `composer.lock`) go in the
//! component's CycloneDX `licenses` as SPDX ids or an expression.
//!
//! [`CanonicalSbom::from_cyclonedx`] keeps only the ecosystems the mirror
//! carries ([`Ecosystem`]): OSV-Scanner offline crashes on anything else
//! (phase 0: GitHub Actions `pkg:github` entries). What it drops is counted
//! per purl type, so the scan can say so.

use std::collections::{BTreeMap, BTreeSet};

use serde::{Deserialize, Serialize};
use serde_json::{Value, json};

/// The most components one SBOM keeps.
pub const MAX_COMPONENTS: usize = 50_000;
/// The longest name, version or licence kept.
const MAX_FIELD: usize = 300;
/// The longest purl kept.
const MAX_PURL: usize = 1000;

/// The ecosystems the vulnerability mirror carries.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, PartialOrd, Ord, Serialize, Deserialize)]
pub enum Ecosystem {
    #[serde(rename = "npm")]
    Npm,
    #[serde(rename = "crates.io")]
    Cargo,
    #[serde(rename = "Maven")]
    Maven,
    #[serde(rename = "PyPI")]
    PyPi,
    #[serde(rename = "Go")]
    Go,
    #[serde(rename = "Packagist")]
    Packagist,
    #[serde(rename = "RubyGems")]
    RubyGems,
    #[serde(rename = "NuGet")]
    NuGet,
}

impl Ecosystem {
    pub const ALL: [Self; 8] = [
        Self::Npm,
        Self::Cargo,
        Self::Maven,
        Self::PyPi,
        Self::Go,
        Self::Packagist,
        Self::RubyGems,
        Self::NuGet,
    ];

    /// OSV's ecosystem name: the folder under `osv-scalibr/` and the
    /// `osv-vulnerabilities` bucket's prefix (`npm`, `crates.io`, `PyPI`, …).
    pub fn osv_name(self) -> &'static str {
        match self {
            Self::Npm => "npm",
            Self::Cargo => "crates.io",
            Self::Maven => "Maven",
            Self::PyPi => "PyPI",
            Self::Go => "Go",
            Self::Packagist => "Packagist",
            Self::RubyGems => "RubyGems",
            Self::NuGet => "NuGet",
        }
    }

    /// The purl type (`pkg:<type>/…`).
    pub fn purl_type(self) -> &'static str {
        match self {
            Self::Npm => "npm",
            Self::Cargo => "cargo",
            Self::Maven => "maven",
            Self::PyPi => "pypi",
            Self::Go => "golang",
            Self::Packagist => "composer",
            Self::RubyGems => "gem",
            Self::NuGet => "nuget",
        }
    }

    pub fn from_purl_type(raw: &str) -> Option<Self> {
        Self::ALL
            .into_iter()
            .find(|ecosystem| ecosystem.purl_type() == raw)
    }

    pub fn from_osv_name(raw: &str) -> Option<Self> {
        Self::ALL
            .into_iter()
            .find(|ecosystem| ecosystem.osv_name() == raw)
    }
}

/// Whether a dependency ships with the code.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Default, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum Scope {
    Runtime,
    Development,
    #[default]
    Unknown,
}

impl Scope {
    pub fn as_str(self) -> &'static str {
        match self {
            Self::Runtime => "runtime",
            Self::Development => "development",
            Self::Unknown => "unknown",
        }
    }

    pub fn parse(raw: &str) -> Self {
        match raw {
            "runtime" | "required" => Self::Runtime,
            "development" | "dev" | "optional" | "excluded" => Self::Development,
            _ => Self::Unknown,
        }
    }
}

/// A package URL, split.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Purl {
    pub kind: String,
    /// Decoded; `None` without one.
    pub namespace: Option<String>,
    pub name: String,
    pub version: Option<String>,
}

fn percent_decode(raw: &str) -> String {
    let bytes = raw.as_bytes();
    let mut out = Vec::with_capacity(bytes.len());
    let mut i = 0;
    while i < bytes.len() {
        if bytes[i] == b'%'
            && i + 2 < bytes.len()
            && let Some(hex_pair) = raw.get(i + 1..i + 3)
            && let Ok(byte) = u8::from_str_radix(hex_pair, 16)
        {
            out.push(byte);
            i += 3;
            continue;
        }
        out.push(bytes[i]);
        i += 1;
    }
    String::from_utf8_lossy(&out).into_owned()
}

/// Splits `pkg:type/namespace/name@version?qualifiers#subpath`. `None` for
/// anything that is not a purl.
pub fn parse_purl(raw: &str) -> Option<Purl> {
    let rest = raw.trim().strip_prefix("pkg:")?;
    let rest = rest.split('#').next().unwrap_or(rest);
    let rest = rest.split('?').next().unwrap_or(rest);
    let (kind, path) = rest.split_once('/')?;
    // The version follows the last `@` after the last `/` (npm scopes are
    // `%40scope`, but a literal `@` in a namespace is tolerated).
    let (path, version) = match path.rfind('@') {
        Some(at) if path[at..].find('/').is_none() && at > 0 => {
            (&path[..at], Some(percent_decode(&path[at + 1..])))
        }
        _ => (path, None),
    };
    let path = path.trim_matches('/');
    let (namespace, name) = match path.rsplit_once('/') {
        Some((namespace, name)) => (Some(percent_decode(namespace)), percent_decode(name)),
        None => (None, percent_decode(path)),
    };
    if kind.is_empty() || name.is_empty() {
        return None;
    }
    Some(Purl {
        kind: kind.to_ascii_lowercase(),
        namespace,
        name,
        version: version.filter(|v| !v.is_empty()),
    })
}

/// The purl with its version (and qualifiers) cut off:
/// `pkg:npm/lodash@4.17.21` → `pkg:npm/lodash`.
pub fn purl_without_version(purl: &str) -> String {
    let base = purl.split(['?', '#']).next().unwrap_or(purl);
    match base.rfind('@') {
        Some(at) if base[at..].find('/').is_none() && base[..at].contains('/') => {
            base[..at].to_owned()
        }
        _ => base.to_owned(),
    }
}

/// The name people know a package by: `@babel/core` (npm),
/// `org.apache.commons:commons-text` (Maven), `github.com/x/y` (Go),
/// `vendor/package` (Composer), else the name.
pub fn display_name(purl: &Purl) -> String {
    match (purl.kind.as_str(), purl.namespace.as_deref()) {
        ("maven", Some(group)) => format!("{group}:{}", purl.name),
        (_, Some(namespace)) => format!("{namespace}/{}", purl.name),
        (_, None) => purl.name.clone(),
    }
}

/// Lockfile names: a version read from one of these is what is installed.
/// Anything else (`package.json`, `requirements.txt` without `==`,
/// `pom.xml`, …) may give a range's lower bound.
pub const LOCKFILES: &[&str] = &[
    "package-lock.json",
    "npm-shrinkwrap.json",
    "yarn.lock",
    "pnpm-lock.yaml",
    "bun.lock",
    "Cargo.lock",
    "go.mod",
    "go.sum",
    "poetry.lock",
    "Pipfile.lock",
    "uv.lock",
    "pdm.lock",
    "composer.lock",
    "Gemfile.lock",
    "packages.lock.json",
    "gradle.lockfile",
];

/// Whether the file at `path` is a lockfile ([`LOCKFILES`]).
pub fn is_lockfile(path: &str) -> bool {
    let name = path.rsplit('/').next().unwrap_or(path);
    LOCKFILES.contains(&name)
}

/// Manifest and lockfile names the server fetches on its own when a
/// repository is too large for a snapshot (`manifests_only`).
pub const MANIFESTS: &[&str] = &[
    "package.json",
    "package-lock.json",
    "npm-shrinkwrap.json",
    "yarn.lock",
    "pnpm-lock.yaml",
    "bun.lock",
    "Cargo.toml",
    "Cargo.lock",
    "go.mod",
    "go.sum",
    "requirements.txt",
    "pyproject.toml",
    "poetry.lock",
    "Pipfile",
    "Pipfile.lock",
    "uv.lock",
    "pdm.lock",
    "setup.py",
    "setup.cfg",
    "pom.xml",
    "build.gradle",
    "build.gradle.kts",
    "gradle.lockfile",
    "composer.json",
    "composer.lock",
    "Gemfile",
    "Gemfile.lock",
    "packages.config",
    "packages.lock.json",
    "Directory.Packages.props",
];

/// Whether the file at `path` is a manifest or lockfile the
/// `manifests_only` fetch takes: [`MANIFESTS`], `requirements*.txt` and
/// `*.csproj`.
pub fn is_manifest(path: &str) -> bool {
    let name = path.rsplit('/').next().unwrap_or(path);
    let extension = |ext: &str| {
        std::path::Path::new(name)
            .extension()
            .is_some_and(|e| e.eq_ignore_ascii_case(ext))
    };
    MANIFESTS.contains(&name)
        || (name.starts_with("requirements") && extension("txt"))
        || extension("csproj")
}

/// One package in one manifest.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Component {
    pub ecosystem: Ecosystem,
    /// [`display_name`].
    pub name: String,
    pub version: String,
    /// Canonical, with the version.
    pub purl: String,
    pub manifest_path: String,
    pub scope: Scope,
    pub direct: Option<bool>,
    /// The version is a range's lower bound, not what is installed.
    pub from_range: bool,
    /// SPDX ids or expressions the manifest declares; empty when unknown.
    pub licences: Vec<String>,
}

/// The inventory of one scan.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CanonicalSbom {
    /// Sorted by manifest path, then purl; one per (manifest, purl).
    pub components: Vec<Component>,
    /// Components left out, per purl type (`github`, `generic`, …), or
    /// `invalid` for entries without a usable purl.
    pub dropped: BTreeMap<String, u32>,
    /// More than [`MAX_COMPONENTS`] were listed.
    pub truncated: bool,
}

fn clip(raw: &str, max: usize) -> String {
    raw.chars().filter(|c| !c.is_control()).take(max).collect()
}

fn property<'a>(component: &'a Value, name: &str) -> Option<&'a str> {
    component
        .get("properties")
        .and_then(Value::as_array)?
        .iter()
        .find(|p| p.get("name").and_then(Value::as_str) == Some(name))
        .and_then(|p| p.get("value"))
        .and_then(Value::as_str)
}

fn licences_of(component: &Value) -> Vec<String> {
    let Some(list) = component.get("licenses").and_then(Value::as_array) else {
        return Vec::new();
    };
    let mut out: Vec<String> = list
        .iter()
        .filter_map(|entry| {
            entry
                .get("expression")
                .and_then(Value::as_str)
                .or_else(|| {
                    let licence = entry.get("license")?;
                    licence
                        .get("id")
                        .and_then(Value::as_str)
                        .or_else(|| licence.get("name").and_then(Value::as_str))
                })
                .map(str::trim)
                .filter(|l| !l.is_empty())
                .map(|l| clip(l, MAX_FIELD))
        })
        .take(10)
        .collect();
    out.sort();
    out.dedup();
    out
}

impl CanonicalSbom {
    /// Rebuilds the inventory from the pod's CycloneDX (any version 1.x),
    /// strictly: only components with a purl of a mirrored ecosystem and a
    /// version, every field clipped, paths normalised, at most
    /// [`MAX_COMPONENTS`].
    pub fn from_cyclonedx(raw: &Value) -> Self {
        let mut sbom = Self::default();
        let mut seen = BTreeSet::new();
        let list = raw
            .get("components")
            .and_then(Value::as_array)
            .map(Vec::as_slice)
            .unwrap_or_default();
        for component in list {
            let Some(purl) = component
                .get("purl")
                .and_then(Value::as_str)
                .filter(|p| p.len() <= MAX_PURL)
                .and_then(parse_purl)
            else {
                *sbom.dropped.entry("invalid".to_owned()).or_default() += 1;
                continue;
            };
            let Some(ecosystem) = Ecosystem::from_purl_type(&purl.kind) else {
                *sbom.dropped.entry(clip(&purl.kind, 40)).or_default() += 1;
                continue;
            };
            let version = purl
                .version
                .clone()
                .or_else(|| {
                    component
                        .get("version")
                        .and_then(Value::as_str)
                        .map(str::to_owned)
                })
                .map(|v| clip(v.trim(), MAX_FIELD))
                .filter(|v| !v.is_empty());
            let Some(version) = version else {
                *sbom.dropped.entry("invalid".to_owned()).or_default() += 1;
                continue;
            };
            let manifest_path = property(component, "weldsuite:manifest")
                .and_then(crate::paths::normalise)
                .unwrap_or_default();
            let name = clip(&display_name(&purl), MAX_FIELD);
            let canonical = canonical_purl(ecosystem, &purl, &version);
            let key = (manifest_path.clone(), canonical.clone());
            if seen.contains(&key) {
                continue;
            }
            if sbom.components.len() >= MAX_COMPONENTS {
                sbom.truncated = true;
                break;
            }
            let from_range = property(component, "weldsuite:fromRange")
                .map_or_else(|| !is_lockfile(&manifest_path), |v| v == "true");
            seen.insert(key);
            sbom.components.push(Component {
                ecosystem,
                name,
                version,
                purl: canonical,
                scope: property(component, "weldsuite:scope")
                    .map(Scope::parse)
                    .unwrap_or_default(),
                direct: property(component, "weldsuite:direct").map(|v| v == "true"),
                from_range,
                licences: licences_of(component),
                manifest_path,
            });
        }
        sbom.components.sort_by(|a, b| {
            (a.manifest_path.as_str(), a.purl.as_str())
                .cmp(&(b.manifest_path.as_str(), b.purl.as_str()))
        });
        sbom
    }

    /// The distinct purls (with versions), sorted: what goes to
    /// `merge-vulndb`.
    pub fn purls(&self) -> Vec<String> {
        let mut purls: Vec<String> = self.components.iter().map(|c| c.purl.clone()).collect();
        purls.sort();
        purls.dedup();
        purls
    }

    /// CycloneDX 1.6 JSON: the export and what the private bucket keeps.
    /// `serial` is a UUID (`urn:uuid:` is prefixed), `subject` names the
    /// repository and commit.
    pub fn to_cyclonedx(&self, serial: &str, subject: &str, timestamp: &str) -> Value {
        let components: Vec<Value> = self
            .components
            .iter()
            .map(|c| {
                let mut component = json!({
                    "type": "library",
                    "bom-ref": format!("{}|{}", c.purl, c.manifest_path),
                    "name": c.name,
                    "version": c.version,
                    "purl": c.purl,
                    "scope": match c.scope {
                        Scope::Development => "optional",
                        _ => "required",
                    },
                    "properties": [
                        { "name": "weldsuite:manifest", "value": c.manifest_path },
                        { "name": "weldsuite:scope", "value": c.scope.as_str() },
                        { "name": "weldsuite:fromRange", "value": c.from_range.to_string() },
                    ],
                });
                if let Some(direct) = c.direct
                    && let Some(properties) = component
                        .get_mut("properties")
                        .and_then(Value::as_array_mut)
                {
                    properties
                        .push(json!({ "name": "weldsuite:direct", "value": direct.to_string() }));
                }
                if !c.licences.is_empty()
                    && let Some(map) = component.as_object_mut()
                {
                    let licences: Vec<Value> = c
                        .licences
                        .iter()
                        .map(|l| {
                            if l.contains(' ') {
                                json!({ "expression": l })
                            } else {
                                json!({ "license": { "id": l } })
                            }
                        })
                        .collect();
                    map.insert("licenses".to_owned(), Value::Array(licences));
                }
                component
            })
            .collect();
        json!({
            "bomFormat": "CycloneDX",
            "specVersion": "1.6",
            "serialNumber": format!("urn:uuid:{serial}"),
            "version": 1,
            "metadata": {
                "timestamp": timestamp,
                "tools": { "components": [{ "type": "application", "name": "WeldMerge" }] },
                "component": { "type": "application", "name": subject, "bom-ref": "subject" },
            },
            "components": components,
        })
    }

    /// SPDX 2.3 JSON: the export's other format. `namespace` is a unique URI
    /// for this document.
    pub fn to_spdx(&self, namespace: &str, subject: &str, created: &str) -> Value {
        let mut packages = vec![json!({
            "SPDXID": "SPDXRef-Subject",
            "name": subject,
            "downloadLocation": "NOASSERTION",
            "filesAnalyzed": false,
        })];
        let mut relationships = vec![json!({
            "spdxElementId": "SPDXRef-DOCUMENT",
            "relationshipType": "DESCRIBES",
            "relatedSpdxElement": "SPDXRef-Subject",
        })];
        for (index, c) in self.components.iter().enumerate() {
            let id = format!("SPDXRef-Package-{index}");
            let licence = if c.licences.is_empty() {
                "NOASSERTION".to_owned()
            } else {
                c.licences
                    .iter()
                    .map(|l| {
                        if l.contains(' ') {
                            format!("({l})")
                        } else {
                            l.clone()
                        }
                    })
                    .collect::<Vec<_>>()
                    .join(" AND ")
            };
            packages.push(json!({
                "SPDXID": id,
                "name": c.name,
                "versionInfo": c.version,
                "downloadLocation": "NOASSERTION",
                "filesAnalyzed": false,
                "licenseDeclared": licence,
                "licenseConcluded": "NOASSERTION",
                "copyrightText": "NOASSERTION",
                "externalRefs": [{
                    "referenceCategory": "PACKAGE-MANAGER",
                    "referenceType": "purl",
                    "referenceLocator": c.purl,
                }],
                "comment": format!("Found in {}", c.manifest_path),
            }));
            relationships.push(json!({
                "spdxElementId": "SPDXRef-Subject",
                "relationshipType": if c.scope == Scope::Development { "DEV_DEPENDENCY_OF" } else { "DEPENDS_ON" },
                "relatedSpdxElement": id,
            }));
        }
        json!({
            "spdxVersion": "SPDX-2.3",
            "dataLicense": "CC0-1.0",
            "SPDXID": "SPDXRef-DOCUMENT",
            "name": subject,
            "documentNamespace": namespace,
            "creationInfo": { "created": created, "creators": ["Tool: WeldMerge"] },
            "packages": packages,
            "relationships": relationships,
        })
    }
}

/// The purl the server keeps: lowercase type, the canonical name parts
/// percent-encoded where purl requires it (`@` in npm scopes), the version.
fn canonical_purl(ecosystem: Ecosystem, purl: &Purl, version: &str) -> String {
    let encode = |part: &str| part.replace('%', "%25").replace('@', "%40");
    let name = match ecosystem {
        // PyPI names are case-insensitive, `_` and `.` equal `-`.
        Ecosystem::PyPi => purl.name.to_ascii_lowercase().replace(['_', '.'], "-"),
        _ => purl.name.clone(),
    };
    let path = match &purl.namespace {
        Some(namespace) => format!(
            "{}/{}",
            namespace
                .split('/')
                .map(encode)
                .collect::<Vec<_>>()
                .join("/"),
            encode(&name)
        ),
        None => encode(&name),
    };
    format!(
        "pkg:{}/{path}@{}",
        ecosystem.purl_type(),
        encode(version).replace('/', "%2F")
    )
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_purls() {
        let npm = parse_purl("pkg:npm/%40babel/core@7.24.0").expect("purl");
        assert_eq!(npm.namespace.as_deref(), Some("@babel"));
        assert_eq!(npm.name, "core");
        assert_eq!(npm.version.as_deref(), Some("7.24.0"));
        assert_eq!(display_name(&npm), "@babel/core");
        let maven =
            parse_purl("pkg:maven/org.apache.commons/commons-text@1.9?type=jar").expect("purl");
        assert_eq!(display_name(&maven), "org.apache.commons:commons-text");
        let go = parse_purl("pkg:golang/github.com/gin-gonic/gin@v1.9.0").expect("purl");
        assert_eq!(display_name(&go), "github.com/gin-gonic/gin");
        assert_eq!(parse_purl("not-a-purl"), None);
        assert_eq!(parse_purl("pkg:npm/"), None);
        assert_eq!(
            purl_without_version("pkg:npm/%40babel/core@7.24.0"),
            "pkg:npm/%40babel/core"
        );
        assert_eq!(
            purl_without_version("pkg:cargo/serde@1.0.0?x=y"),
            "pkg:cargo/serde"
        );
        assert_eq!(purl_without_version("pkg:cargo/serde"), "pkg:cargo/serde");
    }

    fn component(purl: &str, manifest: &str, extra: &[(&str, &str)]) -> Value {
        let mut properties = vec![json!({ "name": "weldsuite:manifest", "value": manifest })];
        for (name, value) in extra {
            properties.push(json!({ "name": name, "value": value }));
        }
        json!({ "purl": purl, "properties": properties })
    }

    #[test]
    fn keeps_mirrored_ecosystems_and_counts_the_rest() {
        let raw = json!({
            "components": [
                component("pkg:npm/lodash@4.17.20", "web/package-lock.json", &[("weldsuite:scope", "runtime"), ("weldsuite:direct", "true")]),
                component("pkg:npm/lodash@4.17.20", "web/package-lock.json", &[]),
                component("pkg:github/actions/checkout@v4", ".github/workflows/ci.yml", &[]),
                component("pkg:pypi/Pillow@10.0.0", "scripts/requirements.txt", &[]),
                component("pkg:cargo/serde@1.0.0", "../../etc/Cargo.lock", &[]),
                { "name": "no-purl" },
                { "purl": "pkg:npm/no-version" },
            ]
        });
        let sbom = CanonicalSbom::from_cyclonedx(&raw);
        assert_eq!(sbom.components.len(), 3);
        assert_eq!(sbom.dropped.get("github"), Some(&1));
        assert_eq!(sbom.dropped.get("invalid"), Some(&2));
        let pillow = sbom
            .components
            .iter()
            .find(|c| c.ecosystem == Ecosystem::PyPi)
            .expect("pillow");
        assert_eq!(pillow.purl, "pkg:pypi/pillow@10.0.0");
        assert!(pillow.from_range, "requirements.txt without a lockfile");
        let lodash = sbom
            .components
            .iter()
            .find(|c| c.ecosystem == Ecosystem::Npm)
            .expect("lodash");
        assert!(!lodash.from_range);
        assert_eq!(lodash.scope, Scope::Runtime);
        assert_eq!(lodash.direct, Some(true));
        // A manifest path that escapes the snapshot is dropped, not trusted.
        let serde = sbom
            .components
            .iter()
            .find(|c| c.ecosystem == Ecosystem::Cargo)
            .expect("serde");
        assert_eq!(serde.manifest_path, "");
        assert_eq!(
            sbom.purls(),
            vec![
                "pkg:cargo/serde@1.0.0".to_owned(),
                "pkg:npm/lodash@4.17.20".to_owned(),
                "pkg:pypi/pillow@10.0.0".to_owned(),
            ]
        );
    }

    #[test]
    fn reads_declared_licences_and_exports() {
        let mut c = component("pkg:npm/%40scope/pkg@1.0.0", "package-lock.json", &[]);
        if let Some(map) = c.as_object_mut() {
            map.insert(
                "licenses".to_owned(),
                json!([{ "license": { "id": "MIT" } }, { "expression": "Apache-2.0 OR MIT" }]),
            );
        }
        let sbom = CanonicalSbom::from_cyclonedx(&json!({ "components": [c] }));
        let only = &sbom.components[0];
        assert_eq!(only.licences, vec!["Apache-2.0 OR MIT", "MIT"]);
        assert_eq!(only.purl, "pkg:npm/%40scope/pkg@1.0.0");
        assert_eq!(only.name, "@scope/pkg");
        let cdx = sbom.to_cyclonedx(
            "00000000-0000-0000-0000-000000000000",
            "acme/web@abc",
            "2026-12-05T00:00:00Z",
        );
        assert_eq!(cdx["specVersion"], "1.6");
        assert_eq!(cdx["components"][0]["purl"], "pkg:npm/%40scope/pkg@1.0.0");
        assert_eq!(
            cdx["components"][0]["licenses"][0]["expression"],
            "Apache-2.0 OR MIT"
        );
        // The canonical CycloneDX reads back to the same inventory.
        assert_eq!(
            CanonicalSbom::from_cyclonedx(&cdx).components,
            sbom.components
        );
        let spdx = sbom.to_spdx(
            "https://example.test/spdx/1",
            "acme/web@abc",
            "2026-12-05T00:00:00Z",
        );
        assert_eq!(spdx["spdxVersion"], "SPDX-2.3");
        assert_eq!(
            spdx["packages"][1]["licenseDeclared"],
            "(Apache-2.0 OR MIT) AND MIT"
        );
    }

    #[test]
    fn the_stored_cyclonedx_reads_back_with_its_direct_flag() {
        let raw = json!({
            "components": [
                component("pkg:npm/lodash@4.17.20", "web/package-lock.json", &[("weldsuite:scope", "development"), ("weldsuite:direct", "true")]),
                component("pkg:npm/left-pad@1.3.0", "web/package-lock.json", &[]),
            ]
        });
        let sbom = CanonicalSbom::from_cyclonedx(&raw);
        let stored = sbom.to_cyclonedx("1", "o/r@abc", "2026-12-05T00:00:00Z");
        let back = CanonicalSbom::from_cyclonedx(&stored);
        assert_eq!(back.components, sbom.components);
        assert!(back.components.iter().any(|c| c.direct == Some(true)));
    }

    #[test]
    fn manifests_and_lockfiles() {
        assert!(is_lockfile("web/pnpm-lock.yaml"));
        assert!(!is_lockfile("web/package.json"));
        assert!(is_manifest("api/requirements-dev.txt"));
        assert!(is_manifest("src/App/App.csproj"));
        assert!(!is_manifest("src/main.rs"));
    }
}
