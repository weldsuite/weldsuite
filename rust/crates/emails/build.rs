//! Finds `rust/catalogs/emails/strings.<locale>.json` by name, so a language
//! the export wrote is compiled in without a line of Rust naming it.

use std::fmt::Write as _;
use std::path::PathBuf;
use std::{env, fs};

fn main() {
    let dir = PathBuf::from(env::var("CARGO_MANIFEST_DIR").expect("set by cargo"))
        .join("../../catalogs/emails");
    println!("cargo:rerun-if-changed={}", dir.display());
    let out = PathBuf::from(env::var("OUT_DIR").expect("set by cargo"));

    let mut entries: Vec<(String, PathBuf)> = fs::read_dir(&dir)
        .expect("catalogs/emails exists")
        .filter_map(Result::ok)
        .filter_map(|entry| {
            let file = entry.file_name().into_string().ok()?;
            let locale = file
                .strip_prefix("strings.")?
                .strip_suffix(".json")?
                .to_owned();
            Some((locale, entry.path()))
        })
        .collect();
    entries.sort();
    let mut code = String::from("pub(crate) const STRING_FILES: &[(&str, &str)] = &[\n");
    for (locale, path) in entries {
        let path = path
            .canonicalize()
            .expect("strings file exists")
            .display()
            .to_string()
            .replace('\\', "/");
        let path = path.strip_prefix("//?/").unwrap_or(&path);
        writeln!(code, "    ({locale:?}, include_str!({path:?})),").expect("string write");
    }
    code.push_str("];\n");
    fs::write(out.join("string_files.rs"), code).expect("string_files.rs is written");
}
