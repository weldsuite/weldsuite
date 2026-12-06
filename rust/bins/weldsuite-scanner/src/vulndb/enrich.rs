//! The enrichment sources: FIRST's EPSS, CISA's KEV catalogue and ENISA's
//! EUVD. Parsing, the on-disk forms inside a snapshot, and lookups.
//!
//! - **EPSS**: the daily `epss_scores-current.csv.gz`: a `#model_version:…,
//!   score_date:…` comment line, a `cve,epss,percentile` header, then rows.
//!   Kept as `epss.tsv` (`cve<TAB>epss<TAB>percentile`).
//! - **KEV**: `known_exploited_vulnerabilities.json`, `vulnerabilities[].cveID`.
//!   Kept as `kev.txt`.
//! - **EUVD**: ENISA offers no bulk download (as of 2026-12), only a paged
//!   search API (`/api/search`, at most 100 entries a page, filters
//!   `fromUpdatedDate` and `toUpdatedDate`). The mirror therefore ingests it
//!   incrementally: one day of updates at a time, oldest first, from a
//!   cursor kept in `state.json`, starting `MERGE_VULNDB_EUVD_BACKFILL_DAYS`
//!   back and at most `MERGE_VULNDB_EUVD_MAX_PAGES` requests per refresh (so
//!   the backfill spreads over several refreshes). Each entry's `aliases`
//!   (newline separated CVE and GHSA ids) become `euvd.tsv` rows
//!   (`alias<TAB>EUVD id`). It is a public feed of the whole catalogue, not
//!   a lookup per package. Any failure leaves the previous data in place and
//!   shows in the `euvd` source of `/v1/status`.

use std::collections::{BTreeSet, HashMap, HashSet};
use std::fs::File;
use std::io::{self, BufRead, BufReader, Write};
use std::path::Path;

use serde_json::Value;

/// One EPSS row.
#[derive(Debug, Clone, Copy, PartialEq)]
pub(super) struct Epss {
    pub(super) score: f64,
    pub(super) percentile: f64,
}

/// Parses the EPSS CSV into `epss.tsv` rows, calling `sink` per row.
/// Returns the number of rows. Malformed rows are skipped; a file with no
/// valid row at all is an error (an HTML error page, say).
pub(super) fn parse_epss(
    reader: impl BufRead,
    mut sink: impl FnMut(&str, f64, f64),
) -> Result<usize, String> {
    let mut rows = 0;
    let mut saw_header = false;
    for line in reader.lines() {
        let line = line.map_err(|e| format!("read EPSS: {e}"))?;
        let line = line.trim();
        if line.is_empty() || line.starts_with('#') {
            continue;
        }
        if !saw_header {
            saw_header = true;
            if line.to_ascii_lowercase().starts_with("cve,") {
                continue;
            }
            return Err(
                "EPSS: the file does not start with a cve,epss,percentile header".to_owned(),
            );
        }
        let mut cols = line.split(',');
        let (Some(cve), Some(score), Some(percentile)) = (cols.next(), cols.next(), cols.next())
        else {
            continue;
        };
        let cve = cve.trim().trim_matches('"');
        let (Ok(score), Ok(percentile)) = (
            score.trim().trim_matches('"').parse::<f64>(),
            percentile.trim().trim_matches('"').parse::<f64>(),
        ) else {
            continue;
        };
        if cve.starts_with("CVE-")
            && (0.0..=1.0).contains(&score)
            && (0.0..=1.0).contains(&percentile)
        {
            sink(cve, score, percentile);
            rows += 1;
        }
    }
    if rows == 0 {
        return Err("EPSS: no rows".to_owned());
    }
    Ok(rows)
}

/// The CVE ids of a KEV catalogue (`vulnerabilities[].cveID`).
pub(super) fn parse_kev(json: &[u8]) -> Result<Vec<String>, String> {
    let value: Value = serde_json::from_slice(json).map_err(|e| format!("KEV: {e}"))?;
    let entries = value
        .get("vulnerabilities")
        .and_then(Value::as_array)
        .ok_or("KEV: no vulnerabilities array")?;
    let mut ids: Vec<String> = entries
        .iter()
        .filter_map(|entry| entry.get("cveID").and_then(Value::as_str))
        .map(|id| id.trim().to_ascii_uppercase())
        .filter(|id| id.starts_with("CVE-"))
        .collect();
    ids.sort();
    ids.dedup();
    if ids.is_empty() {
        return Err("KEV: no entries".to_owned());
    }
    Ok(ids)
}

/// One page of EUVD's search API.
#[derive(Debug, Default, PartialEq, Eq)]
pub(super) struct EuvdPage {
    /// `(alias, EUVD id)` rows.
    pub(super) rows: Vec<(String, String)>,
    /// Entries on the page, before filtering aliases.
    pub(super) entries: usize,
    pub(super) total: u64,
}

pub(super) fn parse_euvd_page(json: &[u8]) -> Result<EuvdPage, String> {
    let value: Value = serde_json::from_slice(json).map_err(|e| format!("EUVD: {e}"))?;
    let items = value
        .get("items")
        .and_then(Value::as_array)
        .ok_or("EUVD: no items array")?;
    let mut page = EuvdPage {
        entries: items.len(),
        total: value.get("total").and_then(Value::as_u64).unwrap_or(0),
        ..EuvdPage::default()
    };
    for item in items {
        let Some(id) = item.get("id").and_then(Value::as_str) else {
            continue;
        };
        if !id.starts_with("EUVD-") || id.contains(['\t', '\n']) {
            continue;
        }
        let aliases = item.get("aliases").and_then(Value::as_str).unwrap_or("");
        for alias in aliases.split(['\n', ',', ' ']).map(str::trim) {
            let upper = alias.to_ascii_uppercase();
            if (upper.starts_with("CVE-") || upper.starts_with("GHSA-")) && !alias.contains('\t') {
                // GHSA ids are lower case after the prefix in OSV; keep both
                // spellings out of the file by normalising to the OSV form.
                page.rows.push((normalise_alias(alias), id.to_owned()));
            }
        }
    }
    Ok(page)
}

/// `CVE-2021-1` and `ghsa-xxxx-…` as OSV spells them: `CVE-` upper case,
/// `GHSA-` upper case prefix with a lower case body.
pub(super) fn normalise_alias(alias: &str) -> String {
    let alias = alias.trim();
    match alias.split_at_checked(5) {
        Some((prefix, rest)) if prefix.eq_ignore_ascii_case("GHSA-") => {
            format!("GHSA-{}", rest.to_ascii_lowercase())
        }
        _ => alias.to_ascii_uppercase(),
    }
}

/// Writes the merged EUVD rows: the old file's, plus `new`, sorted, once
/// each.
pub(super) fn write_euvd(
    old: Option<&Path>,
    new: &[(String, String)],
    out: &Path,
) -> io::Result<usize> {
    let mut lines: BTreeSet<String> = BTreeSet::new();
    if let Some(old) = old
        && let Ok(file) = File::open(old)
    {
        for line in BufReader::new(file).lines() {
            let line = line?;
            if line.contains('\t') {
                lines.insert(line);
            }
        }
    }
    for (alias, id) in new {
        lines.insert(format!("{alias}\t{id}"));
    }
    let mut writer = io::BufWriter::new(File::create(out)?);
    for line in &lines {
        writeln!(writer, "{line}")?;
    }
    writer.flush()?;
    Ok(lines.len())
}

/// Rows of a TSV whose first column is in `needed`: `(first column, rest)`.
/// A single pass over the file, so a match costs the file's size in reads
/// and no memory.
pub(super) fn scan_tsv(
    path: &Path,
    needed: &HashSet<String>,
) -> io::Result<Vec<(String, Vec<String>)>> {
    if needed.is_empty() {
        return Ok(Vec::new());
    }
    let file = match File::open(path) {
        Ok(file) => file,
        Err(error) if error.kind() == io::ErrorKind::NotFound => return Ok(Vec::new()),
        Err(error) => return Err(error),
    };
    let mut out = Vec::new();
    for line in BufReader::with_capacity(1 << 20, file).lines() {
        let line = line?;
        let mut cols = line.split('\t');
        let Some(key) = cols.next() else { continue };
        if needed.contains(key) {
            out.push((key.to_owned(), cols.map(str::to_owned).collect()));
        }
    }
    Ok(out)
}

/// The EPSS rows for `cves`.
pub(super) fn lookup_epss(
    path: &Path,
    cves: &HashSet<String>,
) -> io::Result<HashMap<String, Epss>> {
    let mut out = HashMap::new();
    for (cve, rest) in scan_tsv(path, cves)? {
        if let (Some(score), Some(percentile)) = (rest.first(), rest.get(1))
            && let (Ok(score), Ok(percentile)) = (score.parse::<f64>(), percentile.parse::<f64>())
        {
            out.insert(cve, Epss { score, percentile });
        }
    }
    Ok(out)
}

/// The EUVD ids for `aliases`.
pub(super) fn lookup_euvd(
    path: &Path,
    aliases: &HashSet<String>,
) -> io::Result<HashMap<String, Vec<String>>> {
    let mut out: HashMap<String, Vec<String>> = HashMap::new();
    for (alias, rest) in scan_tsv(path, aliases)? {
        if let Some(id) = rest.into_iter().next() {
            let ids = out.entry(alias).or_default();
            if !ids.contains(&id) {
                ids.push(id);
            }
        }
    }
    Ok(out)
}

/// The KEV catalogue as a set.
pub(super) fn load_kev(path: &Path) -> io::Result<HashSet<String>> {
    match std::fs::read_to_string(path) {
        Ok(raw) => Ok(raw
            .lines()
            .map(str::trim)
            .filter(|l| !l.is_empty())
            .map(str::to_owned)
            .collect()),
        Err(error) if error.kind() == io::ErrorKind::NotFound => Ok(HashSet::new()),
        Err(error) => Err(error),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::vulndb::util::TestDir;

    const EPSS_CSV: &str = "#model_version:v2025.03.14,score_date:2026-12-05T12:55:00Z\n\
cve,epss,percentile\n\
CVE-2021-23337,0.00812,0.74500\n\
CVE-2021-44228,0.94358,0.99990\n\
CVE-BAD,not-a-number,0.1\n\
garbage line\n\
CVE-2020-0001,1.5,0.1\n";

    #[test]
    fn epss_csv() {
        let mut rows = Vec::new();
        let count = parse_epss(EPSS_CSV.as_bytes(), |cve, s, p| {
            rows.push((cve.to_owned(), s, p));
        })
        .expect("parse");
        assert_eq!(count, 2);
        assert_eq!(rows[1], ("CVE-2021-44228".to_owned(), 0.94358, 0.9999));
    }

    #[test]
    fn epss_rejects_a_non_csv() {
        assert!(parse_epss("<html>nope</html>".as_bytes(), |_, _, _| {}).is_err());
        assert!(parse_epss("cve,epss,percentile\n".as_bytes(), |_, _, _| {}).is_err());
    }

    #[test]
    fn kev_json() {
        let json = br#"{"title":"CISA KEV","vulnerabilities":[
            {"cveID":"CVE-2021-44228","vendorProject":"Apache"},
            {"cveID":"cve-2022-22965"},
            {"cveID":"CVE-2021-44228"},
            {"notACve":true}]}"#;
        assert_eq!(
            parse_kev(json).expect("kev"),
            vec!["CVE-2021-44228", "CVE-2022-22965"]
        );
        assert!(parse_kev(b"{}").is_err());
        assert!(parse_kev(b"{\"vulnerabilities\":[]}").is_err());
        assert!(parse_kev(b"nope").is_err());
    }

    #[test]
    fn euvd_page_aliases() {
        // The shape the API returned on 2026-12-05.
        let json = br#"{"items":[
          {"id":"EUVD-2026-145387","aliases":"GHSA-27QH-5p33-9982\nCVE-2026-136048\n","baseScore":4.3},
          {"id":"EUVD-2026-1","aliases":"OTHER-1"},
          {"aliases":"CVE-2026-2"},
          {"id":"EUVD-2026-2"}],"total":437348}"#;
        let page = parse_euvd_page(json).expect("page");
        assert_eq!(page.entries, 4);
        assert_eq!(page.total, 437_348);
        assert_eq!(
            page.rows,
            vec![
                (
                    "GHSA-27qh-5p33-9982".to_owned(),
                    "EUVD-2026-145387".to_owned()
                ),
                ("CVE-2026-136048".to_owned(), "EUVD-2026-145387".to_owned()),
            ]
        );
        assert!(parse_euvd_page(b"{}").is_err());
    }

    #[test]
    fn alias_spelling() {
        assert_eq!(
            normalise_alias("ghsa-ABCD-efgh-1234"),
            "GHSA-abcd-efgh-1234"
        );
        assert_eq!(normalise_alias("cve-2021-23337"), "CVE-2021-23337");
    }

    #[test]
    fn euvd_file_merges_and_dedupes() {
        let dir = TestDir::new();
        let old = dir.0.join("old.tsv");
        std::fs::write(&old, "CVE-2026-1\tEUVD-2026-1\nGHSA-a\tEUVD-2026-1\n").expect("old");
        let out = dir.0.join("new.tsv");
        let rows = vec![
            ("CVE-2026-1".to_owned(), "EUVD-2026-1".to_owned()),
            ("CVE-2026-2".to_owned(), "EUVD-2026-2".to_owned()),
        ];
        assert_eq!(write_euvd(Some(&old), &rows, &out).expect("write"), 3);
        let needed: HashSet<String> = ["CVE-2026-2", "GHSA-a", "CVE-9"]
            .iter()
            .map(ToString::to_string)
            .collect();
        let found = lookup_euvd(&out, &needed).expect("lookup");
        assert_eq!(found["CVE-2026-2"], vec!["EUVD-2026-2".to_owned()]);
        assert_eq!(found["GHSA-a"], vec!["EUVD-2026-1".to_owned()]);
        assert!(!found.contains_key("CVE-9"));
    }

    #[test]
    fn epss_lookup_streams_the_file() {
        let dir = TestDir::new();
        let path = dir.0.join("epss.tsv");
        std::fs::write(&path, "CVE-1\t0.5\t0.9\nCVE-2\t0.1\t0.2\n").expect("file");
        let needed: HashSet<String> = ["CVE-2"].iter().map(ToString::to_string).collect();
        let found = lookup_epss(&path, &needed).expect("lookup");
        assert_eq!(
            found["CVE-2"],
            Epss {
                score: 0.1,
                percentile: 0.2
            }
        );
        assert!(
            lookup_epss(&dir.0.join("missing"), &needed)
                .expect("missing")
                .is_empty()
        );
    }

    #[test]
    fn kev_set() {
        let dir = TestDir::new();
        let path = dir.0.join("kev.txt");
        std::fs::write(&path, "CVE-1\nCVE-2\n\n").expect("file");
        let kev = load_kev(&path).expect("kev");
        assert!(kev.contains("CVE-2") && kev.len() == 2);
        assert!(load_kev(&dir.0.join("none")).expect("none").is_empty());
    }
}
