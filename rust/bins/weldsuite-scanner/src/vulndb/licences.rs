//! The licence bundle (plan "Licence data"): package versions and their
//! SPDX licences, built centrally and downloaded from
//! `MERGE_VULNDB_LICENCE_BUNDLE_URL` like the OSV zips. Nothing here is
//! looked up per package outside the cluster.
//!
//! # Bundle format
//!
//! A gzip-compressed file of JSON lines, UTF-8, `\n` separated:
//!
//! ```text
//! {"bundle":"2026-12-01","generatedAt":"2026-12-01T03:00:00Z"}        <- optional header
//! {"purl":"pkg:cargo/serde@1.0.200","licences":["MIT OR Apache-2.0"]}
//! {"purl":"pkg:npm/lodash@4.17.21","licences":["MIT"]}
//! ```
//!
//! - **`purl`**: with a version, no qualifiers, spelled as the canonical SBOM
//!   spells it (`weldsuite_merge_scan::sbom`): lower-case type, `%40` for an
//!   npm scope, Maven as `pkg:maven/<group>/<artifact>@<version>`.
//! - **`licences`**: SPDX ids or expressions, one or more.
//! - **Sorted**: the lines are in strictly ascending byte order of `purl`.
//!   The mirror checks it while it unpacks, and fails the bundle if not
//!   (it answers lookups by binary search over the unpacked file, so a
//!   bundle of any size costs no memory).
//! - **Header**: a line with a `bundle` key and no `purl` names the bundle's
//!   version (reported as `licenceBundle`); without one the version is the
//!   first 12 hex digits of the file's SHA-256.
//!
//! Inside a snapshot it is `licences.tsv`: `purl<TAB>licence<TAB>licence…`.

use std::fs::File;
use std::io::{self, BufRead, BufReader, BufWriter, Read, Seek, SeekFrom, Write};
use std::path::Path;

use flate2::read::GzDecoder;
use serde::Deserialize;
use serde_json::Value;
use weldsuite_merge_scan::vulndb::LicenceMatch;

/// The longest line the unpacked file may have.
const MAX_LINE: usize = 8 * 1024;
const MAX_LICENCES: usize = 20;
const MAX_LICENCE_LEN: usize = 300;
const MAX_PURL: usize = 1000;

#[derive(Debug, Deserialize)]
struct Row {
    purl: String,
    licences: Vec<String>,
}

/// What unpacking a bundle found.
#[derive(Debug, PartialEq, Eq)]
pub(super) struct Converted {
    /// The header's `bundle` value, if it had one.
    pub(super) bundle: Option<String>,
    pub(super) rows: u64,
}

/// Unpacks a bundle (gzip JSON lines) into `licences.tsv` form.
pub(super) fn convert(gz: impl Read, out: &Path) -> Result<Converted, String> {
    let reader = BufReader::new(GzDecoder::new(gz));
    let mut writer =
        BufWriter::new(File::create(out).map_err(|e| format!("create {}: {e}", out.display()))?);
    let mut converted = Converted {
        bundle: None,
        rows: 0,
    };
    let mut previous = String::new();
    for (number, line) in reader.split(b'\n').enumerate() {
        let line = line.map_err(|e| format!("licence bundle: {e}"))?;
        if line.iter().all(u8::is_ascii_whitespace) {
            continue;
        }
        let line_no = number + 1;
        if line.len() > MAX_LINE {
            return Err(format!(
                "licence bundle line {line_no} is longer than {MAX_LINE} bytes"
            ));
        }
        let value: Value = serde_json::from_slice(&line)
            .map_err(|e| format!("licence bundle line {line_no}: {e}"))?;
        if value.get("purl").is_none() {
            if number == 0
                && let Some(bundle) = value.get("bundle").and_then(Value::as_str)
            {
                converted.bundle = Some(bundle.chars().take(64).collect());
                continue;
            }
            return Err(format!("licence bundle line {line_no} has no purl"));
        }
        let row: Row = serde_json::from_value(value)
            .map_err(|e| format!("licence bundle line {line_no}: {e}"))?;
        if !row.purl.starts_with("pkg:")
            || row.purl.len() > MAX_PURL
            || row.purl.contains(['\t', '\n', '\r'])
        {
            return Err(format!("licence bundle line {line_no}: not a usable purl"));
        }
        if row.licences.is_empty() || row.licences.len() > MAX_LICENCES {
            return Err(format!(
                "licence bundle line {line_no}: needs 1 to {MAX_LICENCES} licences"
            ));
        }
        if row.licences.iter().any(|l| {
            l.trim().is_empty() || l.len() > MAX_LICENCE_LEN || l.contains(['\t', '\n', '\r'])
        }) {
            return Err(format!(
                "licence bundle line {line_no}: not a usable licence"
            ));
        }
        match row.purl.as_str().cmp(previous.as_str()) {
            std::cmp::Ordering::Less => {
                return Err(format!(
                    "licence bundle line {line_no}: not sorted by purl ({} after {previous})",
                    row.purl
                ));
            }
            std::cmp::Ordering::Equal if converted.rows > 0 => continue,
            _ => {}
        }
        writer
            .write_all(row.purl.as_bytes())
            .map_err(|e| e.to_string())?;
        for licence in &row.licences {
            writer.write_all(b"\t").map_err(|e| e.to_string())?;
            writer
                .write_all(licence.trim().as_bytes())
                .map_err(|e| e.to_string())?;
        }
        writer.write_all(b"\n").map_err(|e| e.to_string())?;
        previous = row.purl;
        converted.rows += 1;
    }
    writer.flush().map_err(|e| e.to_string())?;
    if converted.rows == 0 {
        return Err("licence bundle has no rows".to_owned());
    }
    Ok(converted)
}

/// The offset where the line containing byte `at` starts.
fn line_start(file: &mut File, at: u64) -> io::Result<u64> {
    let mut end = at;
    let mut scanned = 0_u64;
    while end > 0 {
        let from = end.saturating_sub(4096);
        file.seek(SeekFrom::Start(from))?;
        let mut buf = vec![0_u8; usize::try_from(end - from).unwrap_or(0)];
        file.read_exact(&mut buf)?;
        if let Some(position) = buf.iter().rposition(|byte| *byte == b'\n') {
            return Ok(from + position as u64 + 1);
        }
        scanned += end - from;
        if scanned > MAX_LINE as u64 * 2 {
            return Err(io::Error::new(io::ErrorKind::InvalidData, "line too long"));
        }
        end = from;
    }
    Ok(0)
}

/// The line that contains byte `at`: its start offset and its content
/// (without the newline).
fn line_at(file: &mut File, at: u64) -> io::Result<(u64, Vec<u8>)> {
    let start = line_start(file, at)?;
    file.seek(SeekFrom::Start(start))?;
    let mut line = Vec::new();
    BufReader::new(&mut *file).read_until(b'\n', &mut line)?;
    if line.last() == Some(&b'\n') {
        line.pop();
    }
    Ok((start, line))
}

/// The licences of one purl in a `licences.tsv`, by binary search.
pub(super) fn find(file: &mut File, size: u64, purl: &str) -> io::Result<Option<Vec<String>>> {
    let key = purl.as_bytes();
    let (mut lo, mut hi) = (0_u64, size);
    while lo < hi {
        let mid = lo + (hi - lo) / 2;
        let (start, line) = line_at(file, mid)?;
        let end = start + line.len() as u64 + 1;
        let row_key = line.split(|b| *b == b'\t').next().unwrap_or(&[]);
        match row_key.cmp(key) {
            std::cmp::Ordering::Equal => {
                let text = String::from_utf8_lossy(&line);
                return Ok(Some(text.split('\t').skip(1).map(str::to_owned).collect()));
            }
            std::cmp::Ordering::Less => lo = end,
            std::cmp::Ordering::Greater => hi = start,
        }
    }
    Ok(None)
}

/// The licences of `purls` (those the bundle knows), in input order.
pub(super) fn lookup(path: &Path, purls: &[String]) -> io::Result<Vec<LicenceMatch>> {
    let mut file = File::open(path)?;
    let size = file.metadata()?.len();
    let mut out = Vec::new();
    for purl in purls {
        if let Some(licences) = find(&mut file, size, purl)? {
            out.push(LicenceMatch {
                purl: purl.clone(),
                licences,
            });
        }
    }
    Ok(out)
}

#[cfg(test)]
mod tests {
    use flate2::Compression;
    use flate2::write::GzEncoder;

    use std::fmt::Write as _;

    use super::*;
    use crate::vulndb::util::TestDir;

    fn gz(lines: &str) -> Vec<u8> {
        let mut encoder = GzEncoder::new(Vec::new(), Compression::fast());
        encoder.write_all(lines.as_bytes()).expect("write");
        encoder.finish().expect("finish")
    }

    const BUNDLE: &str = "{\"bundle\":\"2026-12-01\"}\n\
{\"purl\":\"pkg:cargo/serde@1.0.200\",\"licences\":[\"MIT OR Apache-2.0\"]}\n\
{\"purl\":\"pkg:composer/symfony/console@5.4.0\",\"licences\":[\"MIT\"]}\n\
{\"purl\":\"pkg:npm/%40babel/core@7.0.0\",\"licences\":[\"MIT\"]}\n\
{\"purl\":\"pkg:npm/lodash@4.17.21\",\"licences\":[\"MIT\"]}\n\
{\"purl\":\"pkg:npm/lodash@4.17.21\",\"licences\":[\"ignored duplicate\"]}\n\
{\"purl\":\"pkg:pypi/pillow@10.0.0\",\"licences\":[\"HPND\",\"MIT\"]}\n";

    #[test]
    fn converts_and_looks_up() {
        let dir = TestDir::new();
        let out = dir.0.join("licences.tsv");
        let converted = convert(gz(BUNDLE).as_slice(), &out).expect("convert");
        assert_eq!(
            converted,
            Converted {
                bundle: Some("2026-12-01".to_owned()),
                rows: 5
            }
        );

        let purls: Vec<String> = [
            "pkg:npm/lodash@4.17.21",
            "pkg:pypi/pillow@10.0.0",
            "pkg:cargo/serde@1.0.200",
            "pkg:npm/%40babel/core@7.0.0",
            "pkg:npm/lodash@9.9.9",
            "pkg:aaa/first@1",
            "pkg:zzz/last@1",
        ]
        .iter()
        .map(ToString::to_string)
        .collect();
        let found = lookup(&out, &purls).expect("lookup");
        let by_purl: Vec<(&str, Vec<&str>)> = found
            .iter()
            .map(|m| {
                (
                    m.purl.as_str(),
                    m.licences.iter().map(String::as_str).collect(),
                )
            })
            .collect();
        assert_eq!(
            by_purl,
            vec![
                ("pkg:npm/lodash@4.17.21", vec!["MIT"]),
                ("pkg:pypi/pillow@10.0.0", vec!["HPND", "MIT"]),
                ("pkg:cargo/serde@1.0.200", vec!["MIT OR Apache-2.0"]),
                ("pkg:npm/%40babel/core@7.0.0", vec!["MIT"]),
            ]
        );
    }

    #[test]
    fn a_bigger_bundle_is_found_by_binary_search() {
        let dir = TestDir::new();
        let mut text = String::new();
        for i in 0..5000 {
            writeln!(
                text,
                "{{\"purl\":\"pkg:npm/p{i:05}@1.0.0\",\"licences\":[\"L{i}\"]}}\n"
            )
            .expect("string write");
        }
        let out = dir.0.join("licences.tsv");
        convert(gz(&text).as_slice(), &out).expect("convert");
        let wanted: Vec<String> = [0, 1, 2499, 4998, 4999]
            .iter()
            .map(|i| format!("pkg:npm/p{i:05}@1.0.0"))
            .chain([
                "pkg:npm/p05000@1.0.0".to_owned(),
                "pkg:npm/p00000@0.0.1".to_owned(),
            ])
            .collect();
        let found = lookup(&out, &wanted).expect("lookup");
        assert_eq!(found.len(), 5);
        assert_eq!(found[2].licences, vec!["L2499".to_owned()]);
    }

    #[test]
    fn rejects_bad_bundles() {
        let dir = TestDir::new();
        let out = dir.0.join("out.tsv");
        let unsorted = "{\"purl\":\"pkg:npm/b@1\",\"licences\":[\"MIT\"]}\n{\"purl\":\"pkg:npm/a@1\",\"licences\":[\"MIT\"]}\n";
        assert!(
            convert(gz(unsorted).as_slice(), &out)
                .expect_err("unsorted")
                .contains("not sorted")
        );
        for bad in [
            "",
            "{\"purl\":\"npm/a\",\"licences\":[\"MIT\"]}\n",
            "{\"purl\":\"pkg:npm/a@1\",\"licences\":[]}\n",
            "{\"purl\":\"pkg:npm/a@1\",\"licences\":[\"a\\tb\"]}\n",
            "not json\n",
            "{\"bundle\":\"x\"}\n",
        ] {
            assert!(convert(gz(bad).as_slice(), &out).is_err(), "{bad:?}");
        }
        assert!(convert(&b"not gzip"[..], &out).is_err());
    }
}
