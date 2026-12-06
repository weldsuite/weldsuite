//! SCALIBR: the dependency inventory (`--offline --plugins=sourcecode`, which
//! parses lockfiles and manifests and never runs a package manager), then the
//! annotations the server reads (`weldsuite_merge_scan::sbom`): the manifest
//! each package came from, its scope, whether it is direct, whether its
//! version is a range's lower bound, and the licences the lockfiles declare
//! (npm lockfiles v2 and v3, `composer.lock`). Lockfiles win over manifests.

use std::collections::{HashMap, HashSet};
use std::path::Path;

use serde_json::{Value, json};
use weldsuite_merge_scan::paths;
use weldsuite_merge_scan::sbom::{self, MAX_COMPONENTS, Scope};

use super::exec::{self, Cmd};
use super::{Ctx, Outcome};

/// The largest lockfile read for its scopes and licences.
const MAX_LOCKFILE_BYTES: u64 = 64 * 1024 * 1024;

/// What the inventory step produced.
#[derive(Default)]
pub(crate) struct Inventory {
    /// `CycloneDX`, slimmed to what the server reads.
    pub sbom: Option<Value>,
    /// More components than the server keeps.
    pub truncated: bool,
}

/// One package in one manifest, before it is written as `CycloneDX`.
#[derive(Debug, Clone, PartialEq, Eq)]
struct Comp {
    purl: String,
    /// The purl's type (`npm`, `composer`, `golang`, …).
    kind: String,
    name: String,
    version: String,
    manifest: String,
    scope: Scope,
    direct: Option<bool>,
    from_range: bool,
    licences: Vec<String>,
}

pub(crate) async fn run(ctx: &Ctx) -> Outcome<Inventory> {
    let report = ctx.out.join("sbom.cdx.json");
    let ran = exec::run(Cmd {
        program: "scalibr",
        args: vec![
            "--offline".into(),
            format!("--root={}", ctx.src.display()).into(),
            "--plugins=sourcecode".into(),
            "--deterministic-ids".into(),
            "-o".into(),
            format!("cdx-json={}", report.display()).into(),
        ],
        cwd: ctx.empty.clone(),
        stdout: ctx.out.join("scalibr.out"),
        stderr: ctx.out.join("scalibr.err"),
        timeout: ctx.timeouts.scalibr,
        tmp: ctx.tmp.clone(),
        env: vec![],
    })
    .await;
    // Exit 1 is "some plugin failed" (a lockfile it could not parse): the
    // report still holds everything the others found, so it is read, and the
    // step says what happened.
    let mut step = ctx.step("scalibr", &ran, &[0, 1]);
    let partial = step.ok && ran.exit_code == Some(1);
    if !step.ok {
        tracing::warn!(
            stderr_bytes = exec::log_size(&ctx.out.join("scalibr.err")),
            "scalibr failed"
        );
        return Outcome::new(step, Inventory::default());
    }
    let src = ctx.src.clone();
    let built = tokio::task::spawn_blocking(move || read_report(&report, &src)).await;
    match built {
        Ok(Ok((sbom, count, truncated))) => {
            step.findings = Some(count);
            if partial {
                step.error = Some("some manifests could not be read".to_owned());
            }
            Outcome::new(
                step,
                Inventory {
                    sbom: Some(sbom),
                    truncated,
                },
            )
        }
        Ok(Err(error)) => {
            step.ok = false;
            step.error = Some(error);
            Outcome::new(step, Inventory::default())
        }
        Err(_) => {
            step.ok = false;
            step.error = Some("the inventory could not be read".to_owned());
            Outcome::new(step, Inventory::default())
        }
    }
}

fn read_report(report: &Path, src: &Path) -> Result<(Value, u64, bool), String> {
    let meta = std::fs::metadata(report).map_err(|_| "no inventory was written".to_owned())?;
    if meta.len() > 256 * 1024 * 1024 {
        return Err("the inventory is too large".to_owned());
    }
    let raw = std::fs::read(report).map_err(|_| "the inventory is unreadable".to_owned())?;
    let doc: Value =
        serde_json::from_slice(&raw).map_err(|_| "the inventory is not valid JSON".to_owned())?;
    let mut comps = components(&doc);
    enrich(&mut comps, src);
    let mut comps = lockfiles_win(comps);
    let truncated = comps.len() > MAX_COMPONENTS;
    comps.truncate(MAX_COMPONENTS);
    let count = u64::try_from(comps.len()).unwrap_or(u64::MAX);
    Ok((to_cyclonedx(&comps), count, truncated))
}

/// The packages of SCALIBR's `CycloneDX`, one per (manifest, package): the
/// manifest is the occurrence's location. The project's own `package.json`
/// is not a dependency and is left out.
fn components(doc: &Value) -> Vec<Comp> {
    let list = doc
        .get("components")
        .and_then(Value::as_array)
        .map(Vec::as_slice)
        .unwrap_or_default();
    let mut out = Vec::new();
    for component in list {
        let Some(purl_raw) = component.get("purl").and_then(Value::as_str) else {
            continue;
        };
        let Some(purl) = sbom::parse_purl(purl_raw) else {
            continue;
        };
        let Some(version) = purl.version.clone() else {
            continue;
        };
        let locations = component
            .get("evidence")
            .and_then(|e| e.get("occurrences"))
            .and_then(Value::as_array)
            .map(Vec::as_slice)
            .unwrap_or_default();
        for location in locations {
            let Some(manifest) = location
                .get("location")
                .and_then(Value::as_str)
                .and_then(paths::normalise)
            else {
                continue;
            };
            if purl.kind == "npm" && is_project_package_json(&manifest) {
                continue;
            }
            out.push(Comp {
                purl: purl_raw.to_owned(),
                kind: purl.kind.clone(),
                name: sbom::display_name(&purl),
                version: version.clone(),
                manifest,
                scope: Scope::Unknown,
                direct: None,
                from_range: false,
                licences: Vec::new(),
            });
        }
    }
    out
}

/// A `package.json` outside `node_modules` describes the project itself;
/// SCALIBR lists it as a package.
fn is_project_package_json(manifest: &str) -> bool {
    basename(manifest) == "package.json" && !manifest.split('/').any(|s| s == "node_modules")
}

fn basename(path: &str) -> &str {
    path.rsplit('/').next().unwrap_or(path)
}

fn dirname(path: &str) -> &str {
    path.rsplit_once('/').map_or("", |(dir, _)| dir)
}

/// What a lockfile says about one package.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
struct Info {
    scope: Option<Scope>,
    direct: Option<bool>,
    licence: Option<String>,
}

type Infos = HashMap<(String, String), Info>;

fn key(name: &str, version: &str) -> (String, String) {
    (
        name.to_ascii_lowercase(),
        version.trim_start_matches('v').to_owned(),
    )
}

fn read_json(path: &Path) -> Option<Value> {
    let meta = std::fs::metadata(path).ok()?;
    if meta.len() > MAX_LOCKFILE_BYTES {
        return None;
    }
    serde_json::from_slice(&std::fs::read(path).ok()?).ok()
}

fn read_text(path: &Path) -> Option<String> {
    let meta = std::fs::metadata(path).ok()?;
    if meta.len() > MAX_LOCKFILE_BYTES {
        return None;
    }
    String::from_utf8(std::fs::read(path).ok()?).ok()
}

/// Scope, directness, licences and range-ness from the files themselves.
fn enrich(comps: &mut [Comp], src: &Path) {
    let mut cache: HashMap<String, Option<Infos>> = HashMap::new();
    let mut gomod: HashMap<String, Option<HashMap<String, bool>>> = HashMap::new();
    let mut pins: HashMap<String, Option<HashSet<String>>> = HashMap::new();
    for comp in comps.iter_mut() {
        let file = src.join(&comp.manifest);
        let name = basename(&comp.manifest);
        comp.from_range = !sbom::is_lockfile(&comp.manifest);
        if name == "go.mod" {
            let direct = gomod
                .entry(comp.manifest.clone())
                .or_insert_with(|| read_text(&file).map(|t| go_mod_direct(&t)));
            comp.direct = direct.as_ref().and_then(|m| m.get(&comp.name).copied());
            continue;
        }
        if name.starts_with("requirements")
            && Path::new(name)
                .extension()
                .is_some_and(|ext| ext.eq_ignore_ascii_case("txt"))
        {
            let pinned = pins
                .entry(comp.manifest.clone())
                .or_insert_with(|| read_text(&file).map(|t| requirement_pins(&t)));
            if let Some(pinned) = pinned {
                comp.from_range = !pinned.contains(&normalise_python(&comp.name));
            }
            continue;
        }
        if !comp.from_range {
            let infos = cache
                .entry(comp.manifest.clone())
                .or_insert_with(|| match name {
                    "package-lock.json" | "npm-shrinkwrap.json" => {
                        read_json(&file).map(|j| npm_infos(&j))
                    }
                    "composer.lock" => {
                        let manifest = read_json(&file.with_file_name("composer.json"));
                        read_json(&file).map(|j| composer_infos(&j, manifest.as_ref()))
                    }
                    "Pipfile.lock" => read_json(&file).map(|j| pipfile_infos(&j)),
                    _ => None,
                });
            if let Some(info) = infos
                .as_ref()
                .and_then(|m| m.get(&key(&comp.name, &comp.version)))
            {
                comp.scope = info.scope.unwrap_or(Scope::Unknown);
                comp.direct = info.direct;
                if let Some(licence) = &info.licence {
                    comp.licences = vec![licence.clone()];
                }
            }
        } else if matches!(
            name,
            "pom.xml" | "build.gradle" | "build.gradle.kts" | "packages.config"
        ) && !looks_like_range(&comp.version)
            && !is_csproj_range(&comp.version)
        {
            // These declare the version they build with.
            comp.from_range = false;
        } else if name.ends_with(".csproj") && !is_csproj_range(&comp.version) {
            comp.from_range = false;
        }
    }
}

/// A version that is a range, not a pin (`[1.0,2.0)`, `1.+`, `*`).
fn looks_like_range(version: &str) -> bool {
    version.contains(['[', '(', ',', '*', '+', '^', '~', '>', '<'])
}

fn is_csproj_range(version: &str) -> bool {
    looks_like_range(version)
}

/// npm lockfile v2 and v3 (`packages`): `dev` and `devOptional` packages are
/// development dependencies; the root package's own dependency lists name
/// the direct ones. Version 1 lockfiles (`dependencies`) give `dev` only.
fn npm_infos(lock: &Value) -> Infos {
    let mut infos = Infos::new();
    if let Some(packages) = lock.get("packages").and_then(Value::as_object) {
        let root = packages.get("");
        let direct_names: HashSet<String> = [
            "dependencies",
            "devDependencies",
            "optionalDependencies",
            "peerDependencies",
        ]
        .iter()
        .filter_map(|field| root?.get(field)?.as_object())
        .flat_map(|deps| deps.keys().map(|k| k.to_ascii_lowercase()))
        .collect();
        for (path, entry) in packages {
            let Some((_, name)) = path.rsplit_once("node_modules/") else {
                continue;
            };
            let Some(version) = entry.get("version").and_then(Value::as_str) else {
                continue;
            };
            let dev = entry.get("dev").and_then(Value::as_bool).unwrap_or(false)
                || entry
                    .get("devOptional")
                    .and_then(Value::as_bool)
                    .unwrap_or(false);
            let top_level = path.matches("node_modules/").count() == 1;
            let direct = root
                .is_some()
                .then(|| top_level && direct_names.contains(&name.to_ascii_lowercase()));
            infos.insert(
                key(name, version),
                Info {
                    scope: Some(if dev {
                        Scope::Development
                    } else {
                        Scope::Runtime
                    }),
                    direct,
                    licence: entry.get("license").and_then(npm_licence),
                },
            );
        }
    } else if let Some(tree) = lock.get("dependencies").and_then(Value::as_object) {
        npm_v1(tree, &mut infos);
    }
    infos
}

fn npm_v1(tree: &serde_json::Map<String, Value>, infos: &mut Infos) {
    for (name, entry) in tree {
        if let Some(version) = entry.get("version").and_then(Value::as_str) {
            let dev = entry.get("dev").and_then(Value::as_bool).unwrap_or(false);
            infos.insert(
                key(name, version),
                Info {
                    scope: Some(if dev {
                        Scope::Development
                    } else {
                        Scope::Runtime
                    }),
                    direct: None,
                    licence: None,
                },
            );
        }
        if let Some(nested) = entry.get("dependencies").and_then(Value::as_object) {
            npm_v1(nested, infos);
        }
    }
}

/// An npm `license` field: an SPDX expression string, or the legacy object
/// (`{ "type": "MIT" }`) or list of them.
fn npm_licence(value: &Value) -> Option<String> {
    let text = match value {
        Value::String(s) => s.clone(),
        Value::Object(o) => o.get("type")?.as_str()?.to_owned(),
        Value::Array(items) => {
            let parts: Vec<String> = items.iter().filter_map(npm_licence).collect();
            if parts.is_empty() {
                return None;
            }
            if parts.len() == 1 {
                parts[0].clone()
            } else {
                format!("({})", parts.join(" OR "))
            }
        }
        _ => return None,
    };
    clean_licence(&text)
}

fn clean_licence(raw: &str) -> Option<String> {
    let text: String = raw.chars().filter(|c| !c.is_control()).collect();
    let text = text.trim();
    (!text.is_empty()).then(|| text.chars().take(300).collect())
}

/// `composer.lock`: `packages` ship, `packages-dev` are development; the
/// sibling `composer.json`'s `require` and `require-dev` name the direct
/// ones. `license` is a list: one entry is that licence, several are a choice.
fn composer_infos(lock: &Value, manifest: Option<&Value>) -> Infos {
    let direct_names: Option<HashSet<String>> = manifest.map(|m| {
        ["require", "require-dev"]
            .iter()
            .filter_map(|field| m.get(field)?.as_object())
            .flat_map(|deps| deps.keys().map(|k| k.to_ascii_lowercase()))
            .collect()
    });
    let mut infos = Infos::new();
    for (field, scope) in [
        ("packages", Scope::Runtime),
        ("packages-dev", Scope::Development),
    ] {
        let Some(list) = lock.get(field).and_then(Value::as_array) else {
            continue;
        };
        for package in list {
            let (Some(name), Some(version)) = (
                package.get("name").and_then(Value::as_str),
                package.get("version").and_then(Value::as_str),
            ) else {
                continue;
            };
            let licence = package
                .get("license")
                .and_then(|l| match l {
                    Value::String(s) => Some(s.clone()),
                    Value::Array(items) => {
                        let parts: Vec<&str> = items.iter().filter_map(Value::as_str).collect();
                        match parts.len() {
                            0 => None,
                            1 => Some(parts[0].to_owned()),
                            _ => Some(format!("({})", parts.join(" OR "))),
                        }
                    }
                    _ => None,
                })
                .and_then(|l| clean_licence(&l));
            infos.insert(
                key(name, version),
                Info {
                    scope: Some(scope),
                    direct: direct_names
                        .as_ref()
                        .map(|names| names.contains(&name.to_ascii_lowercase())),
                    licence,
                },
            );
        }
    }
    infos
}

/// `Pipfile.lock`: `default` ships, `develop` is development.
fn pipfile_infos(lock: &Value) -> Infos {
    let mut infos = Infos::new();
    for (field, scope) in [("default", Scope::Runtime), ("develop", Scope::Development)] {
        let Some(map) = lock.get(field).and_then(Value::as_object) else {
            continue;
        };
        for (name, entry) in map {
            let Some(version) = entry
                .get("version")
                .and_then(Value::as_str)
                .map(|v| v.trim_start_matches('='))
            else {
                continue;
            };
            infos.insert(
                (normalise_python(name), version.to_owned()),
                Info {
                    scope: Some(scope),
                    direct: None,
                    licence: None,
                },
            );
        }
    }
    infos
}

/// PEP 503 names: lower case, runs of `-`, `_` and `.` as one `-`.
fn normalise_python(name: &str) -> String {
    let mut out = String::new();
    let mut dash = false;
    for c in name.chars() {
        if matches!(c, '-' | '_' | '.') {
            dash = true;
        } else {
            if dash && !out.is_empty() {
                out.push('-');
            }
            dash = false;
            out.push(c.to_ascii_lowercase());
        }
    }
    out
}

/// The names `requirements.txt` pins with `==` (or `===`).
fn requirement_pins(text: &str) -> HashSet<String> {
    let mut pins = HashSet::new();
    for line in text.lines() {
        let line = line.split(" #").next().unwrap_or(line).trim();
        if line.is_empty() || line.starts_with(['#', '-']) {
            continue;
        }
        let spec = line.split(';').next().unwrap_or(line);
        let Some((name, rest)) = spec.split_once("==") else {
            continue;
        };
        let name = name.split('[').next().unwrap_or(name).trim();
        let version = rest.trim_start_matches('=').trim();
        if !name.is_empty() && !version.is_empty() && !version.contains(['*', ',', ' ']) {
            pins.insert(normalise_python(name));
        }
    }
    pins
}

/// `go.mod` requirements: a `// indirect` comment marks a transitive one.
fn go_mod_direct(text: &str) -> HashMap<String, bool> {
    let mut out = HashMap::new();
    let mut in_block = false;
    for line in text.lines() {
        let trimmed = line.trim();
        let body = if in_block {
            if trimmed == ")" {
                in_block = false;
                continue;
            }
            trimmed
        } else if let Some(rest) = trimmed.strip_prefix("require") {
            let rest = rest.trim();
            if rest == "(" {
                in_block = true;
                continue;
            }
            rest
        } else {
            continue;
        };
        let (spec, comment) = body.split_once("//").unwrap_or((body, ""));
        if let Some(module) = spec.split_whitespace().next() {
            out.insert(module.to_owned(), !comment.contains("indirect"));
        }
    }
    out
}

/// A package a lockfile pins beats the same ecosystem's manifest in the same
/// folder or above it (`Cargo.toml` next to `Cargo.lock`).
fn lockfiles_win(comps: Vec<Comp>) -> Vec<Comp> {
    let locked: HashSet<(String, String)> = comps
        .iter()
        .filter(|c| sbom::is_lockfile(&c.manifest))
        .map(|c| (c.kind.clone(), dirname(&c.manifest).to_owned()))
        .collect();
    comps
        .into_iter()
        .filter(|c| {
            if sbom::is_lockfile(&c.manifest) {
                return true;
            }
            let mut dir = dirname(&c.manifest);
            loop {
                if locked.contains(&(c.kind.clone(), dir.to_owned())) {
                    return false;
                }
                if dir.is_empty() {
                    return true;
                }
                dir = dirname(dir);
            }
        })
        .collect()
}

fn to_cyclonedx(comps: &[Comp]) -> Value {
    let components: Vec<Value> = comps
        .iter()
        .map(|c| {
            let mut properties = vec![
                json!({ "name": "weldsuite:manifest", "value": c.manifest }),
                json!({ "name": "weldsuite:scope", "value": c.scope.as_str() }),
                json!({ "name": "weldsuite:fromRange", "value": c.from_range.to_string() }),
            ];
            if let Some(direct) = c.direct {
                properties.push(json!({ "name": "weldsuite:direct", "value": direct.to_string() }));
            }
            let mut component = json!({
                "type": "library",
                "purl": c.purl,
                "properties": properties,
            });
            if !c.licences.is_empty()
                && let Some(map) = component.as_object_mut()
            {
                let licences: Vec<Value> = c
                    .licences
                    .iter()
                    .map(|l| {
                        if l.contains([' ', '(']) {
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
        "version": 1,
        "components": components,
    })
}

#[cfg(test)]
mod tests {
    use weldsuite_merge_scan::sbom::CanonicalSbom;

    use super::*;

    fn comp(purl: &str, manifest: &str) -> Comp {
        let parsed = sbom::parse_purl(purl).expect("purl");
        Comp {
            purl: purl.to_owned(),
            kind: parsed.kind.clone(),
            name: sbom::display_name(&parsed),
            version: parsed.version.clone().expect("version"),
            manifest: manifest.to_owned(),
            scope: Scope::Unknown,
            direct: None,
            from_range: !sbom::is_lockfile(manifest),
            licences: vec![],
        }
    }

    #[test]
    fn reads_scalibrs_cyclonedx_and_drops_the_project_itself() {
        let doc = json!({ "components": [
            { "purl": "pkg:npm/lodash@4.17.15?source=PUBLIC_REGISTRY", "evidence": { "occurrences": [{ "location": "package-lock.json" }] } },
            { "purl": "pkg:npm/scan-fixture@1.0.0?source=UNKNOWN", "evidence": { "occurrences": [{ "location": "package.json" }] } },
            { "purl": "pkg:npm/dep@2.0.0", "evidence": { "occurrences": [{ "location": "vendored/node_modules/dep/package.json" }] } },
            { "purl": "pkg:pypi/pillow@10.0.0", "evidence": { "occurrences": [{ "location": "../escape/requirements.txt" }, { "location": "requirements.txt" }] } },
            { "purl": "pkg:pypi/noversion", "evidence": { "occurrences": [{ "location": "requirements.txt" }] } },
        ]});
        let comps = components(&doc);
        let manifests: Vec<_> = comps
            .iter()
            .map(|c| (c.name.as_str(), c.manifest.as_str()))
            .collect();
        assert_eq!(
            manifests,
            vec![
                ("lodash", "package-lock.json"),
                ("dep", "vendored/node_modules/dep/package.json"),
                ("pillow", "requirements.txt"),
            ]
        );
    }

    #[test]
    fn npm_lockfiles_give_scope_direct_and_licence() {
        let lock = json!({ "lockfileVersion": 3, "packages": {
            "": { "dependencies": { "lodash": "4.17.15" }, "devDependencies": { "minimist": "1.2.0" } },
            "node_modules/lodash": { "version": "4.17.15", "license": "MIT" },
            "node_modules/minimist": { "version": "1.2.0", "dev": true, "license": "(MIT OR Apache-2.0)" },
            "node_modules/lodash/node_modules/inner": { "version": "1.0.0", "license": { "type": "ISC" } },
            "node_modules/@babel/core": { "version": "7.0.0", "devOptional": true },
        }});
        let infos = npm_infos(&lock);
        let lodash = &infos[&key("lodash", "4.17.15")];
        assert_eq!(lodash.scope, Some(Scope::Runtime));
        assert_eq!(lodash.direct, Some(true));
        assert_eq!(lodash.licence.as_deref(), Some("MIT"));
        let minimist = &infos[&key("minimist", "1.2.0")];
        assert_eq!(minimist.scope, Some(Scope::Development));
        assert_eq!(minimist.licence.as_deref(), Some("(MIT OR Apache-2.0)"));
        let inner = &infos[&key("inner", "1.0.0")];
        assert_eq!(inner.direct, Some(false), "nested is transitive");
        assert_eq!(inner.licence.as_deref(), Some("ISC"));
        let babel = &infos[&key("@babel/core", "7.0.0")];
        assert_eq!(babel.scope, Some(Scope::Development));
        assert_eq!(babel.direct, Some(false));
        assert_eq!(babel.licence, None);
    }

    #[test]
    fn composer_lockfiles_give_scope_direct_and_licence() {
        let lock = json!({
            "packages": [{ "name": "monolog/monolog", "version": "v2.9.1", "license": ["MIT"] }],
            "packages-dev": [{ "name": "phpunit/phpunit", "version": "9.6.0", "license": ["BSD-3-Clause", "MIT"] }],
        });
        let manifest = json!({ "require": { "monolog/monolog": "^2.0" } });
        let infos = composer_infos(&lock, Some(&manifest));
        let monolog = &infos[&key("monolog/monolog", "2.9.1")];
        assert_eq!(monolog.scope, Some(Scope::Runtime));
        assert_eq!(monolog.direct, Some(true));
        assert_eq!(monolog.licence.as_deref(), Some("MIT"));
        let phpunit = &infos[&key("phpunit/phpunit", "9.6.0")];
        assert_eq!(phpunit.scope, Some(Scope::Development));
        assert_eq!(phpunit.direct, Some(false));
        assert_eq!(phpunit.licence.as_deref(), Some("(BSD-3-Clause OR MIT)"));
        assert_eq!(
            composer_infos(&lock, None)[&key("monolog/monolog", "2.9.1")].direct,
            None
        );
    }

    #[test]
    fn go_mod_marks_indirect_requirements() {
        let direct = go_mod_direct(
            "module x\n\nrequire github.com/a/b v1.0.0\n\nrequire (\n\tgithub.com/c/d v1.2.3\n\tgithub.com/e/f v0.1.0 // indirect\n)\n",
        );
        assert!(direct["github.com/a/b"]);
        assert!(direct["github.com/c/d"]);
        assert!(!direct["github.com/e/f"]);
    }

    #[test]
    fn requirements_pins_are_not_ranges() {
        let pins = requirement_pins(
            "Pillow>=10.0.0\nrequests==2.31.0  # pinned\nDjango_REST[extra]==3.14.0 ; python_version > '3'\n-r other.txt\nloose==1.*\n",
        );
        assert!(pins.contains("requests"));
        assert!(pins.contains("django-rest"));
        assert!(!pins.contains("pillow"));
        assert!(!pins.contains("loose"));
        assert_eq!(normalise_python("Foo.Bar_baz"), "foo-bar-baz");
    }

    #[test]
    fn lockfiles_win_over_manifests_in_the_same_folder_or_above() {
        let comps = vec![
            comp("pkg:cargo/serde@1.0.0", "Cargo.lock"),
            comp("pkg:cargo/serde@1.0.0", "Cargo.toml"),
            comp("pkg:cargo/serde@1.0.0", "crates/a/Cargo.toml"),
            comp("pkg:pypi/pillow@10.0.0", "requirements.txt"),
            comp("pkg:npm/x@1.0.0", "web/package-lock.json"),
            comp("pkg:npm/x@1.0.0", "api/node_modules/x/package.json"),
        ];
        let kept: Vec<_> = lockfiles_win(comps)
            .into_iter()
            .map(|c| c.manifest)
            .collect();
        assert_eq!(
            kept,
            vec![
                "Cargo.lock",
                "requirements.txt",
                "web/package-lock.json",
                "api/node_modules/x/package.json"
            ]
        );
    }

    #[test]
    fn the_cyclonedx_passes_the_servers_reader() {
        let mut lodash = comp("pkg:npm/lodash@4.17.15", "package-lock.json");
        lodash.scope = Scope::Runtime;
        lodash.direct = Some(true);
        lodash.licences = vec!["MIT".to_owned()];
        let mut pillow = comp("pkg:pypi/pillow@10.0.0", "requirements.txt");
        pillow.licences = vec!["(MIT OR Apache-2.0)".to_owned()];
        let github = comp("pkg:github/actions/checkout@v4", ".github/workflows/ci.yml");
        let cdx = to_cyclonedx(&[lodash, pillow, github]);
        let canonical = CanonicalSbom::from_cyclonedx(&cdx);
        assert_eq!(canonical.components.len(), 2);
        assert_eq!(canonical.dropped["github"], 1);
        let lodash = &canonical.components[0];
        assert_eq!(lodash.manifest_path, "package-lock.json");
        assert_eq!(lodash.scope, Scope::Runtime);
        assert_eq!(lodash.direct, Some(true));
        assert!(!lodash.from_range);
        assert_eq!(lodash.licences, vec!["MIT"]);
        let pillow = &canonical.components[1];
        assert!(pillow.from_range);
        assert_eq!(pillow.direct, None);
        assert_eq!(pillow.licences, vec!["(MIT OR Apache-2.0)"]);
    }
}
