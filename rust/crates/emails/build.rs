//! Finds the exported files by name, so a language the export wrote is
//! compiled in without a line of Rust naming it:
//!
//! - `rust/catalogs/emails/strings.<locale>.json`: every language's strings
//!   (`STRING_FILES`, `string_files.rs`).
//! - `rust/catalogs/emails/locales/<locale>.json`: the layouts and templates of
//!   a language outside the hand-kept four (`MEMORY_FILES`, `memory_files.rs`),
//!   zlib-compressed: about 2 MB of JSON each and fifty times smaller
//!   compressed, since a template's variants repeat most of their HTML.

use std::fmt::Write as _;
use std::io::Write as _;
use std::path::{Path, PathBuf};
use std::{env, fs};

use flate2::Compression;
use flate2::write::ZlibEncoder;

fn main() {
    let dir = PathBuf::from(env::var("CARGO_MANIFEST_DIR").expect("set by cargo"))
        .join("../../catalogs/emails");
    println!("cargo:rerun-if-changed={}", dir.display());
    let out = PathBuf::from(env::var("OUT_DIR").expect("set by cargo"));

    let strings = files(&dir, "strings.");
    fs::write(
        out.join("string_files.rs"),
        table("STRING_FILES", "&str", "include_str", &strings),
    )
    .expect("string_files.rs is written");

    let memory = dir.join("locales");
    println!("cargo:rerun-if-changed={}", memory.display());
    let locales = if memory.is_dir() {
        files(&memory, "")
    } else {
        Vec::new()
    };
    let compressed: Vec<(String, PathBuf)> = locales
        .into_iter()
        .map(|(locale, path)| {
            let json = fs::read(&path).expect("an exported language file is readable");
            let mut encoder = ZlibEncoder::new(Vec::new(), Compression::default());
            encoder.write_all(&json).expect("compressing in memory");
            let target = out.join(format!("email-locale-{locale}.json.zz"));
            fs::write(&target, encoder.finish().expect("compressing in memory"))
                .expect("the compressed language file is written");
            (locale, target)
        })
        .collect();
    fs::write(
        out.join("memory_files.rs"),
        table("MEMORY_FILES", "&[u8]", "include_bytes", &compressed),
    )
    .expect("memory_files.rs is written");
}

/// `<prefix><locale>.json` in `dir`, by locale.
fn files(dir: &Path, prefix: &str) -> Vec<(String, PathBuf)> {
    let mut entries: Vec<(String, PathBuf)> = fs::read_dir(dir)
        .expect("the exported folder exists")
        .filter_map(Result::ok)
        .filter_map(|entry| {
            let file = entry.file_name().into_string().ok()?;
            let locale = file.strip_prefix(prefix)?.strip_suffix(".json")?.to_owned();
            Some((locale, entry.path()))
        })
        .collect();
    entries.sort();
    entries
}

/// `const NAME: &[(&str, TYPE)]`: each file's locale and its contents, read
/// with `include` (`include_str`, `include_bytes`).
fn table(name: &str, ty: &str, include: &str, entries: &[(String, PathBuf)]) -> String {
    let mut code = format!("pub(crate) const {name}: &[(&str, {ty})] = &[\n");
    for (locale, path) in entries {
        let path = path
            .canonicalize()
            .expect("exported file exists")
            .display()
            .to_string()
            .replace('\\', "/");
        let path = path.strip_prefix("//?/").unwrap_or(&path);
        writeln!(code, "    ({locale:?}, {include}!({path:?})),").expect("string write");
    }
    code.push_str("];\n");
    code
}
