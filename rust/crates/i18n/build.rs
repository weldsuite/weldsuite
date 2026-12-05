//! Compiles `rust/catalogs/i18n/*.json` (written by `pnpm rust:i18n` from the
//! TypeScript locale modules) into the crate. The files are found by name, so
//! a new language is its JSON files and no Rust:
//!
//! - `locales.json`: `{ "default": "en", "locales": ["en", "nl", ...] }`
//! - `strings.<locale>.json`: the server's own text, flat `area.key` keys
//! - `errors.<locale>.json`: English API error message to translation

use std::fmt::Write as _;
use std::path::{Path, PathBuf};
use std::{env, fs};

fn main() {
    let dir = PathBuf::from(env::var("CARGO_MANIFEST_DIR").expect("set by cargo"))
        .join("../../catalogs/i18n");
    println!("cargo:rerun-if-changed={}", dir.display());
    let out = PathBuf::from(env::var("OUT_DIR").expect("set by cargo"));

    let locales: serde_json::Value = serde_json::from_str(
        &fs::read_to_string(dir.join("locales.json")).expect("locales.json is exported"),
    )
    .expect("locales.json parses");
    let mut code = String::from("pub(crate) const LOCALES: &[&str] = &[");
    for locale in locales["locales"].as_array().expect("locales is a list") {
        write!(code, "{locale}, ").expect("string write");
    }
    code.push_str("];\n");
    code.push_str(&table(&dir, "strings", "STRINGS"));
    code.push_str(&table(&dir, "errors", "ERRORS"));
    fs::write(out.join("catalogs.rs"), code).expect("catalogs.rs is written");
}

/// `const NAME: &[(&str, &str)]`: each `<kind>.<locale>.json` with its locale.
fn table(dir: &Path, kind: &str, name: &str) -> String {
    let mut entries: Vec<(String, PathBuf)> = fs::read_dir(dir)
        .expect("catalogs/i18n exists")
        .filter_map(Result::ok)
        .filter_map(|entry| {
            let file = entry.file_name().into_string().ok()?;
            let locale = file
                .strip_prefix(&format!("{kind}."))?
                .strip_suffix(".json")?
                .to_owned();
            Some((locale, entry.path()))
        })
        .collect();
    entries.sort();
    let mut code = format!("pub(crate) const {name}: &[(&str, &str)] = &[\n");
    for (locale, path) in entries {
        let path = path
            .canonicalize()
            .expect("catalog exists")
            .display()
            .to_string()
            .replace('\\', "/");
        let path = path.strip_prefix("//?/").unwrap_or(&path);
        writeln!(code, "    ({locale:?}, include_str!({path:?})),").expect("string write");
    }
    code.push_str("];\n");
    code
}
