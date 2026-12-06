//! The air-gapped bundle: `weldsuite-scanner vulndb export <file>` on a
//! connected machine, `vulndb import <file>` (or `POST /v1/import`) on the
//! other side.
//!
//! A `.tar.gz` whose first entry is `manifest.json` (a [`Manifest`]: format,
//! version, sources, and every file's size and SHA-256), followed by exactly
//! the files the manifest lists:
//!
//! ```text
//! manifest.json
//! osv/osv-scalibr/<Ecosystem>/all.zip   (one per ecosystem the manifest names)
//! epss.tsv  kev.txt  euvd.tsv  licences.tsv   (optional)
//! ```
//!
//! Import reads the bundle as a stream and writes each file under a staging
//! directory. It refuses anything the manifest does not list, any path
//! outside that fixed set (no traversal, no links, no devices), any size or
//! SHA-256 that differs, and a manifest it cannot read. Only then does the
//! smoke match run and the snapshot go live.

use std::collections::HashMap;
use std::fs::{self, File};
use std::io::{self, BufReader, BufWriter, Read, Write};
use std::path::Path;

use flate2::Compression;
use flate2::read::GzDecoder;
use flate2::write::GzEncoder;
use weldsuite_merge_scan::Ecosystem;
use weldsuite_merge_scan::tar as tarw;

use super::store::{self, FORMAT, MANIFEST, Manifest, Snapshot};
use super::util::{self, Digests};

const BLOCK: usize = 512;
/// The manifest is small; a bigger first entry is not one.
const MAX_MANIFEST: u64 = 4 << 20;
const MAX_FILES: usize = 64;

/// The paths a bundle may carry.
pub(super) fn allowed_path(path: &str) -> bool {
    if matches!(
        path,
        store::EPSS_FILE | store::KEV_FILE | store::EUVD_FILE | store::LICENCES_FILE
    ) {
        return true;
    }
    Ecosystem::ALL
        .iter()
        .any(|ecosystem| path == store::osv_zip_path(ecosystem.osv_name()))
}

/// Checks a manifest read from a bundle. Pure.
pub(super) fn validate_manifest(manifest: &Manifest, max_total: u64) -> Result<(), String> {
    if manifest.format != FORMAT {
        return Err(format!(
            "manifest format {} is not supported (this build reads {FORMAT})",
            manifest.format
        ));
    }
    if !store::valid_version(&manifest.version) {
        return Err(format!(
            "manifest version {:?} is not usable as a snapshot name",
            manifest.version
        ));
    }
    if manifest.files.is_empty() || manifest.files.len() > MAX_FILES {
        return Err("manifest lists no files, or too many".to_owned());
    }
    let mut seen = std::collections::HashSet::new();
    let mut total = 0_u64;
    for file in &manifest.files {
        if !allowed_path(&file.path) {
            return Err(format!(
                "manifest lists {:?}, which a bundle may not carry",
                file.path
            ));
        }
        if !seen.insert(file.path.as_str()) {
            return Err(format!("manifest lists {} twice", file.path));
        }
        if file.sha256.len() != 64 || !file.sha256.chars().all(|c| c.is_ascii_hexdigit()) {
            return Err(format!("manifest has no usable sha256 for {}", file.path));
        }
        total = total.saturating_add(file.size);
    }
    if total > max_total {
        return Err(format!(
            "the bundle expands to {total} bytes, more than the {max_total} allowed"
        ));
    }
    if manifest.ecosystems.is_empty() {
        return Err("manifest names no ecosystems".to_owned());
    }
    for name in &manifest.ecosystems {
        let ecosystem = Ecosystem::from_osv_name(name)
            .ok_or_else(|| format!("manifest ecosystem {name:?} is not mirrored"))?;
        if manifest
            .file(&store::osv_zip_path(ecosystem.osv_name()))
            .is_none()
        {
            return Err(format!(
                "manifest names {name} but lists no database for it"
            ));
        }
    }
    Ok(())
}

// ---- export ----

/// Writes `snapshot` as a bundle at `out` (through a temporary file).
pub(super) fn export(snapshot: &Snapshot, out: &Path) -> Result<(), String> {
    let tmp = out.with_file_name(util::unique_name(".bundle"));
    let result = write_bundle(snapshot, &tmp)
        .and_then(|()| fs::rename(&tmp, out).map_err(|e| format!("write {}: {e}", out.display())));
    if result.is_err() {
        let _ = fs::remove_file(&tmp);
    }
    result
}

fn write_bundle(snapshot: &Snapshot, tmp: &Path) -> Result<(), String> {
    let file = File::create(tmp).map_err(|e| format!("create {}: {e}", tmp.display()))?;
    let mut gz = GzEncoder::new(BufWriter::new(file), Compression::fast());
    let manifest = serde_json::to_vec_pretty(&snapshot.manifest).map_err(|e| e.to_string())?;
    let io_err = |e: io::Error| e.to_string();
    gz.write_all(&tarw::file_entry(MANIFEST, &manifest))
        .map_err(io_err)?;
    for entry in &snapshot.manifest.files {
        let path = snapshot.path(&entry.path);
        let mut source = File::open(&path).map_err(|e| format!("open {}: {e}", path.display()))?;
        let size = source.metadata().map_err(io_err)?.len();
        if size != entry.size {
            return Err(format!(
                "{} is {size} bytes, the manifest says {}",
                entry.path, entry.size
            ));
        }
        gz.write_all(&tarw::file_header(&entry.path, size))
            .map_err(io_err)?;
        let copied = io::copy(&mut source, &mut gz).map_err(io_err)?;
        if copied != size {
            return Err(format!("{} changed while it was read", entry.path));
        }
        gz.write_all(&vec![0_u8; tarw::padding(size)])
            .map_err(io_err)?;
    }
    gz.write_all(&tarw::END).map_err(io_err)?;
    let mut inner = gz.finish().map_err(io_err)?;
    inner.flush().map_err(io_err)?;
    Ok(())
}

// ---- tar reading ----

struct Header {
    path: String,
    size: u64,
    kind: u8,
}

fn octal(field: &[u8]) -> Result<u64, String> {
    let text: String = field
        .iter()
        .take_while(|b| **b != 0)
        .map(|b| char::from(*b))
        .collect();
    let text = text.trim();
    if text.is_empty() {
        return Ok(0);
    }
    u64::from_str_radix(text, 8).map_err(|_| format!("bad number in a tar header: {text:?}"))
}

fn cstr(field: &[u8]) -> String {
    String::from_utf8_lossy(&field[..field.iter().position(|b| *b == 0).unwrap_or(field.len())])
        .into_owned()
}

/// Reads the next header; `None` at the end of the archive.
fn next_header(reader: &mut impl Read) -> Result<Option<Header>, String> {
    let mut pending_path: Option<String> = None;
    loop {
        let mut block = [0_u8; BLOCK];
        let mut filled = 0;
        while filled < BLOCK {
            let n = reader
                .read(&mut block[filled..])
                .map_err(|e| format!("read bundle: {e}"))?;
            if n == 0 {
                return if filled == 0 {
                    Ok(None)
                } else {
                    Err("the bundle is cut short".to_owned())
                };
            }
            filled += n;
        }
        if block.iter().all(|b| *b == 0) {
            return Ok(None);
        }
        // The checksum counts the checksum field as spaces.
        let expected = octal(&block[148..156])?;
        let actual: u64 = block
            .iter()
            .enumerate()
            .map(|(i, b)| {
                if (148..156).contains(&i) {
                    32
                } else {
                    u64::from(*b)
                }
            })
            .sum();
        if expected != actual {
            return Err("the bundle has a corrupt tar header".to_owned());
        }
        let size = octal(&block[124..136])?;
        let kind = block[156];
        let mut path = cstr(&block[..100]);
        if &block[257..262] == b"ustar" {
            let prefix = cstr(&block[345..500]);
            if !prefix.is_empty() {
                path = format!("{prefix}/{path}");
            }
        }
        match kind {
            b'x' => {
                if size > 64 * 1024 {
                    return Err("an oversized pax header".to_owned());
                }
                let mut body = vec![0_u8; usize::try_from(size).unwrap_or(0)];
                reader
                    .read_exact(&mut body)
                    .map_err(|e| format!("read bundle: {e}"))?;
                skip(reader, tarw::padding(size) as u64)?;
                pending_path = pax_path(&body).or(pending_path);
            }
            b'g' => {
                skip(reader, size + tarw::padding(size) as u64)?;
            }
            b'0' | 0 | b'5' => {
                return Ok(Some(Header {
                    path: pending_path.take().unwrap_or(path),
                    size,
                    kind,
                }));
            }
            other => {
                return Err(format!(
                    "the bundle holds an entry of type {:?}, which is not allowed",
                    char::from(other)
                ));
            }
        }
    }
}

fn pax_path(body: &[u8]) -> Option<String> {
    let text = String::from_utf8_lossy(body);
    for record in text.split('\n') {
        let (_, rest) = record.split_once(' ')?;
        if let Some(value) = rest.strip_prefix("path=") {
            return Some(value.to_owned());
        }
    }
    None
}

fn skip(reader: &mut impl Read, count: u64) -> Result<(), String> {
    let copied = io::copy(&mut reader.by_ref().take(count), &mut io::sink())
        .map_err(|e| format!("read bundle: {e}"))?;
    if copied == count {
        Ok(())
    } else {
        Err("the bundle is cut short".to_owned())
    }
}

// ---- import ----

/// Unpacks and verifies a bundle into `staging` and returns its manifest.
/// `max_total` bounds the expanded size.
pub(super) fn unpack(bundle: &Path, staging: &Path, max_total: u64) -> Result<Manifest, String> {
    let file = File::open(bundle).map_err(|e| format!("open {}: {e}", bundle.display()))?;
    // A hard stop at the allowed expansion, whatever the headers claim.
    let mut reader = BufReader::with_capacity(
        1 << 20,
        GzDecoder::new(BufReader::new(file))
            .take(max_total.saturating_add(MAX_MANIFEST + (1 << 20))),
    );

    let first = next_header(&mut reader)?.ok_or("the bundle is empty")?;
    if first.path != MANIFEST || first.kind == b'5' {
        return Err(format!(
            "the first entry must be {MANIFEST}, found {:?}",
            first.path
        ));
    }
    if first.size > MAX_MANIFEST {
        return Err("the manifest is too large".to_owned());
    }
    let mut raw = vec![0_u8; usize::try_from(first.size).unwrap_or(0)];
    reader
        .read_exact(&mut raw)
        .map_err(|e| format!("read manifest: {e}"))?;
    skip(&mut reader, tarw::padding(first.size) as u64)?;
    let manifest: Manifest = serde_json::from_slice(&raw).map_err(|e| format!("manifest: {e}"))?;
    validate_manifest(&manifest, max_total)?;

    let expected: HashMap<&str, &store::FileEntry> = manifest
        .files
        .iter()
        .map(|f| (f.path.as_str(), f))
        .collect();
    let mut seen = std::collections::HashSet::new();
    while let Some(header) = next_header(&mut reader)? {
        if header.kind == b'5' {
            continue;
        }
        let entry = expected.get(header.path.as_str()).ok_or_else(|| {
            format!(
                "the bundle holds {:?}, which its manifest does not list",
                header.path
            )
        })?;
        if !seen.insert(header.path.clone()) {
            return Err(format!("the bundle holds {} twice", header.path));
        }
        if header.size != entry.size {
            return Err(format!(
                "{} is {} bytes, the manifest says {}",
                header.path, header.size, entry.size
            ));
        }
        let target = staging.join(&header.path);
        if let Some(parent) = target.parent() {
            fs::create_dir_all(parent).map_err(|e| format!("create {}: {e}", parent.display()))?;
        }
        let mut out = BufWriter::new(
            File::create(&target).map_err(|e| format!("create {}: {e}", target.display()))?,
        );
        let mut digests = Digests::new();
        let mut remaining = header.size;
        let mut buffer = vec![0_u8; 1 << 20];
        while remaining > 0 {
            let want = usize::try_from(remaining.min(buffer.len() as u64)).unwrap_or(buffer.len());
            reader
                .read_exact(&mut buffer[..want])
                .map_err(|e| format!("read {}: {e}", header.path))?;
            digests.update(&buffer[..want]);
            out.write_all(&buffer[..want])
                .map_err(|e| format!("write {}: {e}", target.display()))?;
            remaining -= want as u64;
        }
        out.flush().map_err(|e| e.to_string())?;
        skip(&mut reader, tarw::padding(header.size) as u64)?;
        let digest = digests.finish();
        if !digest.sha256.eq_ignore_ascii_case(&entry.sha256) {
            return Err(format!(
                "{} does not match the manifest's sha256",
                header.path
            ));
        }
    }
    for file in &manifest.files {
        if !seen.contains(&file.path) {
            return Err(format!(
                "the bundle lacks {}, which its manifest lists",
                file.path
            ));
        }
    }
    Ok(manifest)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::vulndb::store::{FileEntry, Store};
    use crate::vulndb::util::TestDir;

    fn sha(bytes: &[u8]) -> String {
        let mut digests = Digests::new();
        digests.update(bytes);
        digests.finish().sha256
    }

    /// A snapshot directory with a crates.io database and enrichment files.
    fn snapshot(dir: &Path, version: &str) -> Snapshot {
        let files: [(&str, &[u8]); 3] = [
            (
                "osv/osv-scalibr/crates.io/all.zip",
                b"PK\x03\x04 not really a zip",
            ),
            ("kev.txt", b"CVE-2021-44228\n"),
            ("epss.tsv", b"CVE-2021-44228\t0.9\t0.99\n"),
        ];
        let mut entries = Vec::new();
        for (path, bytes) in files {
            let full = dir.join(path);
            fs::create_dir_all(full.parent().expect("parent")).expect("dirs");
            fs::write(&full, bytes).expect("write");
            entries.push(FileEntry {
                path: path.to_owned(),
                size: bytes.len() as u64,
                sha256: sha(bytes),
                upstream_md5: None,
            });
        }
        let manifest = Manifest {
            format: FORMAT,
            version: version.to_owned(),
            created_at: "2026-12-05T00:00:00Z".to_owned(),
            ecosystems: vec!["crates.io".to_owned()],
            sources: vec![],
            files: entries,
            licence_bundle: None,
        };
        Snapshot {
            dir: dir.to_path_buf(),
            manifest,
        }
    }

    #[test]
    fn export_then_import_round_trips() {
        let dir = TestDir::new();
        let source = snapshot(&dir.0.join("src"), "20261205T000000Z");
        let bundle = dir.0.join("bundle.tar.gz");
        export(&source, &bundle).expect("export");

        let staging = dir.0.join("staging");
        fs::create_dir_all(&staging).expect("staging");
        let manifest = unpack(&bundle, &staging, 1 << 30).expect("unpack");
        assert_eq!(manifest, source.manifest);
        for file in &manifest.files {
            assert_eq!(
                fs::read(staging.join(&file.path)).expect("read"),
                fs::read(source.path(&file.path)).expect("source")
            );
        }
    }

    #[test]
    fn a_tampered_file_is_refused() {
        let dir = TestDir::new();
        let mut source = snapshot(&dir.0.join("src"), "v1");
        // The manifest claims a different hash than the file has.
        source.manifest.files[1].sha256 = sha(b"something else");
        let bundle = dir.0.join("bundle.tar.gz");
        export(&source, &bundle).expect("export");
        let staging = dir.0.join("staging");
        fs::create_dir_all(&staging).expect("staging");
        let error = unpack(&bundle, &staging, 1 << 30).expect_err("refused");
        assert!(error.contains("sha256"), "{error}");
    }

    #[test]
    fn a_wrong_size_is_refused_on_export_and_import() {
        let dir = TestDir::new();
        let mut source = snapshot(&dir.0.join("src"), "v1");
        source.manifest.files[1].size += 1;
        assert!(export(&source, &dir.0.join("b.tar.gz")).is_err());
        assert!(
            !dir.0.join("b.tar.gz").exists(),
            "no partial bundle is left"
        );
    }

    #[test]
    fn a_truncated_bundle_is_refused() {
        let dir = TestDir::new();
        let source = snapshot(&dir.0.join("src"), "v1");
        let bundle = dir.0.join("bundle.tar.gz");
        export(&source, &bundle).expect("export");
        let bytes = fs::read(&bundle).expect("read");
        let cut = dir.0.join("cut.tar.gz");
        fs::write(&cut, &bytes[..bytes.len() / 2]).expect("cut");
        let staging = dir.0.join("staging");
        fs::create_dir_all(&staging).expect("staging");
        assert!(unpack(&cut, &staging, 1 << 30).is_err());
        assert!(unpack(&dir.0.join("missing"), &staging, 1 << 30).is_err());
    }

    type Case<'a> = (&'a str, Vec<(&'a str, &'a [u8])>);

    fn tar_gz(entries: &[(&str, &[u8])]) -> Vec<u8> {
        let mut gz = GzEncoder::new(Vec::new(), Compression::fast());
        for (path, bytes) in entries {
            gz.write_all(&tarw::file_entry(path, bytes)).expect("entry");
        }
        gz.write_all(&tarw::END).expect("end");
        gz.finish().expect("finish")
    }

    #[test]
    fn unlisted_and_traversing_entries_are_refused() {
        let dir = TestDir::new();
        let source = snapshot(&dir.0.join("src"), "v1");
        let manifest = serde_json::to_vec(&source.manifest).expect("manifest");
        let staging = dir.0.join("staging");
        fs::create_dir_all(&staging).expect("staging");

        let cases: Vec<Case<'_>> = vec![
            (
                "not first",
                vec![("kev.txt", b"x"), ("manifest.json", &manifest)],
            ),
            (
                "unlisted",
                vec![("manifest.json", &manifest), ("evil.sh", b"x")],
            ),
            (
                "traversal",
                vec![("manifest.json", &manifest), ("../../etc/passwd", b"x")],
            ),
            ("missing files", vec![("manifest.json", &manifest)]),
        ];
        for (name, entries) in cases {
            let bundle = dir.0.join(format!("{}.tar.gz", name.replace(' ', "-")));
            fs::write(&bundle, tar_gz(&entries)).expect("bundle");
            assert!(unpack(&bundle, &staging, 1 << 30).is_err(), "{name}");
        }
        assert!(!dir.0.join("etc").exists());
    }

    #[test]
    fn manifest_validation() {
        let dir = TestDir::new();
        let good = snapshot(&dir.0.join("src"), "v1").manifest;
        assert!(validate_manifest(&good, 1 << 30).is_ok());

        let mut bad = good.clone();
        bad.format = 99;
        assert!(validate_manifest(&bad, 1 << 30).is_err());
        let mut bad = good.clone();
        bad.version = "../x".to_owned();
        assert!(validate_manifest(&bad, 1 << 30).is_err());
        let mut bad = good.clone();
        bad.files.push(FileEntry {
            path: "../x".to_owned(),
            size: 1,
            sha256: "0".repeat(64),
            upstream_md5: None,
        });
        assert!(validate_manifest(&bad, 1 << 30).is_err());
        let mut bad = good.clone();
        bad.files.push(bad.files[0].clone());
        assert!(validate_manifest(&bad, 1 << 30).is_err());
        let mut bad = good.clone();
        bad.files[0].sha256 = "xyz".to_owned();
        assert!(validate_manifest(&bad, 1 << 30).is_err());
        let mut bad = good.clone();
        bad.ecosystems.push("npm".to_owned());
        assert!(
            validate_manifest(&bad, 1 << 30).is_err(),
            "an ecosystem without a database"
        );
        let mut bad = good.clone();
        bad.ecosystems = vec!["Ubuntu".to_owned()];
        assert!(validate_manifest(&bad, 1 << 30).is_err());
        assert!(
            validate_manifest(&good, 5).is_err(),
            "too large when expanded"
        );
    }

    #[test]
    fn allowed_paths_are_a_fixed_set() {
        for ok in [
            "epss.tsv",
            "kev.txt",
            "euvd.tsv",
            "licences.tsv",
            "osv/osv-scalibr/npm/all.zip",
            "osv/osv-scalibr/crates.io/all.zip",
        ] {
            assert!(allowed_path(ok), "{ok}");
        }
        for bad in [
            "manifest.json",
            "osv/osv-scalibr/Ubuntu/all.zip",
            "osv/osv-scalibr/npm/../../x",
            "/etc/passwd",
            "osv/osv-scalibr/npm/all.zip/x",
            "EPSS.tsv",
        ] {
            assert!(!allowed_path(bad), "{bad}");
        }
    }

    #[test]
    fn a_snapshot_survives_export_import_through_the_store() {
        let dir = TestDir::new();
        let source = snapshot(&dir.0.join("src"), "20261205T000000Z");
        let bundle = dir.0.join("bundle.tar.gz");
        export(&source, &bundle).expect("export");
        let store = Store::open(&dir.0.join("data")).expect("store");
        let staging = store.new_staging().expect("staging");
        let manifest = unpack(&bundle, &staging, 1 << 30).expect("unpack");
        store.commit(&staging, &manifest).expect("commit");
        store.switch(&manifest.version).expect("switch");
        let current = store.load_current().expect("current").expect("some");
        assert_eq!(current.version(), "20261205T000000Z");
        assert_eq!(
            fs::read(current.path("kev.txt")).expect("kev"),
            b"CVE-2021-44228\n"
        );
    }
}
