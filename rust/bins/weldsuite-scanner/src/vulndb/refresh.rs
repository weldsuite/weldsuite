//! `vulndb refresh`: the hourly bulk download of public files into a new
//! snapshot.
//!
//! - **OSV**: `<base>/<Ecosystem>/all.zip` for each mirrored ecosystem. The
//!   bucket sends `x-goog-hash` (md5 and crc32c) with every object; the
//!   download is checked against both over HTTPS. An object whose md5 is the
//!   one the live snapshot already holds is not downloaded again (the file
//!   is hard-linked from that snapshot).
//! - **EPSS, KEV**: one file each, parsed into the forms in `enrich.rs`.
//! - **EUVD**: incremental, see `enrich.rs`.
//! - **Licence bundle**: `MERGE_VULNDB_LICENCE_BUNDLE_URL`, see
//!   `licences.rs`; a conditional download on its `ETag`.
//!
//! A source that fails keeps the live snapshot's copy and shows
//! `ok: false` in `/v1/status`. The refresh as a whole fails (and nothing
//! changes) only when an ecosystem has no database at all, or the smoke
//! match fails. If nothing changed against the live snapshot, no new
//! snapshot is made.

use std::fs::{self, File};
use std::io::{BufReader, Read, Write};
use std::path::{Path, PathBuf};
use std::time::Duration;

use flate2::read::GzDecoder;
use time::{Duration as TimeDuration, OffsetDateTime};
use tokio::io::AsyncWriteExt as _;
use weldsuite_merge_scan::vulndb::SourceStatus;

use super::enrich;
use super::licences;
use super::state::Shared;
use super::store::{
    EPSS_FILE, EUVD_FILE, FORMAT, FileEntry, KEV_FILE, LICENCES_FILE, Manifest, Snapshot,
    link_or_copy, osv_zip_path,
};
use super::util::{self, Digests};

const MAX_OSV_BYTES: u64 = 4 << 30;
const MAX_EPSS_BYTES: u64 = 256 << 20;
const MAX_KEV_BYTES: u64 = 64 << 20;
const MAX_LICENCE_BYTES: u64 = 16 << 30;
const EUVD_PAGE_SIZE: usize = 100;

#[derive(Debug, PartialEq, Eq)]
pub(super) enum Outcome {
    /// Nothing differed from the live snapshot.
    Unchanged,
    /// A new snapshot went live.
    Switched(String),
}

fn source(name: &str, now: &str, bytes: u64) -> SourceStatus {
    SourceStatus {
        name: name.to_owned(),
        fetched_at: Some(now.to_owned()),
        bytes,
        ok: true,
        error: None,
    }
}

fn failed(name: &str, previous: Option<&SourceStatus>, error: &str) -> SourceStatus {
    SourceStatus {
        name: name.to_owned(),
        fetched_at: previous.and_then(|p| p.fetched_at.clone()),
        bytes: previous.map_or(0, |p| p.bytes),
        ok: false,
        error: Some(util::truncate_chars(error, 500)),
    }
}

fn previous_source<'a>(prev: Option<&'a Snapshot>, name: &str) -> Option<&'a SourceStatus> {
    prev.and_then(|p| p.manifest.sources.iter().find(|s| s.name == name))
}

/// What a refresh built, before it goes live.
struct Built {
    manifest: Manifest,
    euvd_cursor: Option<String>,
    licence_etag: Option<String>,
}

/// One refresh. Takes the write lock.
pub(super) async fn refresh(shared: &Shared) -> Result<Outcome, String> {
    let _guard = shared.write_lock.lock().await;
    let result = refresh_locked(shared).await;
    let mut state = shared.store.read_state();
    match &result {
        Ok(_) => {
            let now = util::now_rfc3339();
            state.last_ok_at = Some(now.clone());
            state.last_error = None;
            shared.set_last_ok(Some(now));
        }
        Err(error) => state.last_error = Some(util::truncate_chars(error, 1000)),
    }
    if let Err(error) = shared.store.write_state(&state) {
        tracing::warn!(%error, "could not save the refresh state");
    }
    result
}

async fn refresh_locked(shared: &Shared) -> Result<Outcome, String> {
    let prev = shared.current();
    let staging = shared.store.new_staging()?;
    let mut sources = Vec::new();
    let built = build(shared, prev.as_deref(), &staging, &mut sources).await;
    shared.set_sources(sources.clone());
    let built = match built {
        Ok(built) => built,
        Err(error) => {
            let _ = fs::remove_dir_all(&staging);
            return Err(error);
        }
    };

    let unchanged = prev.as_deref().is_some_and(|p| {
        p.manifest.content_key() == built.manifest.content_key()
            && p.manifest.ecosystems == built.manifest.ecosystems
    });
    let euvd_cursor = built.euvd_cursor;
    let licence_etag = built.licence_etag;
    if unchanged {
        let _ = fs::remove_dir_all(&staging);
        save_fetch_state(shared, euvd_cursor, licence_etag)?;
        tracing::info!("refresh: nothing changed");
        return Ok(Outcome::Unchanged);
    }
    let snapshot = shared
        .activate(staging.clone(), built.manifest)
        .await
        .inspect_err(|_| {
            let _ = fs::remove_dir_all(&staging);
        })?;
    // Saved only once the snapshot is live: when activation fails the EUVD
    // days and the licence bundle are fetched again, not skipped (a 304 on the
    // new ETag would keep stale licences).
    save_fetch_state(shared, euvd_cursor, licence_etag)?;
    tracing::info!(
        version = snapshot.version(),
        "refresh: new snapshot is live"
    );
    Ok(Outcome::Switched(snapshot.version().to_owned()))
}

/// Remembers how far EUVD was read and the licence bundle `ETag`.
fn save_fetch_state(
    shared: &Shared,
    euvd_cursor: Option<String>,
    licence_etag: Option<String>,
) -> Result<(), String> {
    let mut state = shared.store.read_state();
    state.euvd_cursor = euvd_cursor.or(state.euvd_cursor);
    state.licence_etag = licence_etag;
    shared.store.write_state(&state)
}

#[allow(
    clippy::too_many_lines,
    reason = "one block per source, in the order they are fetched"
)]
async fn build(
    shared: &Shared,
    prev: Option<&Snapshot>,
    staging: &Path,
    sources: &mut Vec<SourceStatus>,
) -> Result<Built, String> {
    let cfg = &shared.cfg;
    let now_dt = OffsetDateTime::now_utc();
    let now = util::rfc3339(now_dt);
    let mut files: Vec<FileEntry> = Vec::new();

    // OSV: the databases. Without one for an ecosystem the refresh fails.
    let mut missing = Vec::new();
    for ecosystem in &cfg.ecosystems {
        let name = format!("osv:{}", ecosystem.osv_name());
        let rel = osv_zip_path(ecosystem.osv_name());
        let prev_entry = prev.and_then(|p| p.manifest.file(&rel));
        let url = format!("{}/{}/all.zip", cfg.osv_base, ecosystem.osv_name());
        match fetch_osv(shared, &url, &staging.join(&rel), &rel, prev_entry).await {
            Ok(Fetched::Downloaded(entry)) => {
                sources.push(source(&name, &now, entry.size));
                files.push(entry);
            }
            Ok(Fetched::Unchanged) => {
                if let (Some(p), Some(entry)) = (prev, prev_entry) {
                    link_or_copy(&p.path(&rel), &staging.join(&rel))
                        .map_err(|e| format!("link {rel}: {e}"))?;
                    sources.push(source(&name, &now, entry.size));
                    files.push(entry.clone());
                }
            }
            Err(error) => {
                tracing::warn!(source = %name, %error, "refresh: download failed");
                if let (Some(p), Some(entry)) = (prev, prev_entry) {
                    link_or_copy(&p.path(&rel), &staging.join(&rel))
                        .map_err(|e| format!("link {rel}: {e}"))?;
                    sources.push(failed(&name, previous_source(prev, &name), &error));
                    files.push(entry.clone());
                } else {
                    sources.push(failed(&name, None, &error));
                    missing.push(format!("{}: {error}", ecosystem.osv_name()));
                }
            }
        }
    }
    if !missing.is_empty() {
        return Err(format!("no database for {}", missing.join("; ")));
    }

    // EPSS and KEV: small files, parsed.
    enrichment_file(
        shared,
        prev,
        staging,
        sources,
        &mut files,
        "epss",
        EPSS_FILE,
        &now,
        parse_epss_bytes,
        &cfg.epss_url,
        MAX_EPSS_BYTES,
    )
    .await;
    enrichment_file(
        shared,
        prev,
        staging,
        sources,
        &mut files,
        "kev",
        KEV_FILE,
        &now,
        parse_kev_bytes,
        &cfg.kev_url,
        MAX_KEV_BYTES,
    )
    .await;

    // EUVD.
    let mut euvd_cursor = None;
    match &cfg.euvd_url {
        None => {
            sources.push(SourceStatus {
                name: "euvd".to_owned(),
                fetched_at: None,
                bytes: 0,
                ok: false,
                error: Some("skipped: MERGE_VULNDB_EUVD is off".to_owned()),
            });
            carry(prev, staging, &mut files, EUVD_FILE)?;
        }
        Some(base) => {
            let cursor = shared
                .store
                .read_state()
                .euvd_cursor
                .as_deref()
                .and_then(util::parse_date);
            let outcome = fetch_euvd(shared, base, cursor, now_dt.date()).await;
            let old = prev.map(|p| p.path(EUVD_FILE));
            let rows = outcome.rows;
            let written = enrich::write_euvd(
                old.as_deref().filter(|p| p.is_file()),
                &rows,
                &staging.join(EUVD_FILE),
            );
            match (written, outcome.error) {
                (Ok(count), None) => {
                    let bytes = fs::metadata(staging.join(EUVD_FILE)).map_or(0, |m| m.len());
                    sources.push(source("euvd", &now, bytes));
                    tracing::info!(rows = rows.len(), total = count, "refresh: EUVD ingested");
                    euvd_cursor = outcome.cursor.map(util::date_string);
                    files.push(
                        file_entry(staging, EUVD_FILE).map_err(|e| format!("hash euvd: {e}"))?,
                    );
                }
                (Ok(count), Some(error)) => {
                    // What arrived is kept; the cursor only moves over complete days.
                    let bytes = fs::metadata(staging.join(EUVD_FILE)).map_or(0, |m| m.len());
                    tracing::warn!(%error, total = count, "refresh: EUVD ingested partially");
                    sources.push(SourceStatus {
                        name: "euvd".to_owned(),
                        fetched_at: Some(now.clone()),
                        bytes,
                        ok: false,
                        error: Some(util::truncate_chars(&error, 500)),
                    });
                    euvd_cursor = outcome.cursor.map(util::date_string);
                    files.push(
                        file_entry(staging, EUVD_FILE).map_err(|e| format!("hash euvd: {e}"))?,
                    );
                }
                (Err(error), _) => {
                    sources.push(failed(
                        "euvd",
                        previous_source(prev, "euvd"),
                        &format!("write euvd: {error}"),
                    ));
                    let _ = fs::remove_file(staging.join(EUVD_FILE));
                    carry(prev, staging, &mut files, EUVD_FILE)?;
                }
            }
        }
    }

    // The licence bundle.
    let mut licence_bundle = None;
    let mut licence_etag = None;
    if let Some(url) = &cfg.licence_url {
        let prev_etag = shared
            .store
            .read_state()
            .licence_etag
            .filter(|_| prev.is_some_and(|p| p.has(LICENCES_FILE)));
        match fetch_licences(shared, url, staging, prev_etag.as_deref()).await {
            Ok(Licences::NotModified) => {
                carry(prev, staging, &mut files, LICENCES_FILE)?;
                licence_bundle = prev.and_then(|p| p.manifest.licence_bundle.clone());
                licence_etag = prev_etag;
                let bytes = prev
                    .and_then(|p| p.manifest.file(LICENCES_FILE))
                    .map_or(0, |f| f.size);
                sources.push(source("licences", &now, bytes));
            }
            Ok(Licences::Fresh { bundle, etag }) => {
                let entry = file_entry(staging, LICENCES_FILE)
                    .map_err(|e| format!("hash licences: {e}"))?;
                sources.push(source("licences", &now, entry.size));
                files.push(entry);
                licence_bundle = Some(bundle);
                licence_etag = etag;
            }
            Err(error) => {
                tracing::warn!(%error, "refresh: licence bundle failed");
                sources.push(failed(
                    "licences",
                    previous_source(prev, "licences"),
                    &error,
                ));
                carry(prev, staging, &mut files, LICENCES_FILE)?;
                licence_bundle = prev.and_then(|p| p.manifest.licence_bundle.clone());
                licence_etag = prev_etag;
            }
        }
    }

    files.sort_by(|a, b| a.path.cmp(&b.path));
    let manifest = Manifest {
        format: FORMAT,
        version: util::version_stamp(now_dt),
        created_at: now,
        ecosystems: cfg
            .ecosystems
            .iter()
            .map(|e| e.osv_name().to_owned())
            .collect(),
        sources: sources.clone(),
        files,
        licence_bundle,
    };
    Ok(Built {
        manifest,
        euvd_cursor,
        licence_etag,
    })
}

/// Hard-links `relative` from the live snapshot into the staging directory
/// and lists it, when the live snapshot has it.
fn carry(
    prev: Option<&Snapshot>,
    staging: &Path,
    files: &mut Vec<FileEntry>,
    relative: &str,
) -> Result<(), String> {
    if let Some(p) = prev
        && let Some(entry) = p.manifest.file(relative)
    {
        link_or_copy(&p.path(relative), &staging.join(relative))
            .map_err(|e| format!("link {relative}: {e}"))?;
        files.push(entry.clone());
    }
    Ok(())
}

/// Size and SHA-256 of a file under the staging directory.
fn file_entry(root: &Path, relative: &str) -> std::io::Result<FileEntry> {
    let mut file = File::open(root.join(relative))?;
    let mut digests = Digests::new();
    let mut buffer = vec![0_u8; 1 << 20];
    loop {
        let n = file.read(&mut buffer)?;
        if n == 0 {
            break;
        }
        digests.update(&buffer[..n]);
    }
    let digest = digests.finish();
    Ok(FileEntry {
        path: relative.to_owned(),
        size: digest.bytes,
        sha256: digest.sha256,
        upstream_md5: None,
    })
}

// ---- OSV ----

enum Fetched {
    Downloaded(FileEntry),
    /// The bucket's md5 is the one the live snapshot has.
    Unchanged,
}

async fn fetch_osv(
    shared: &Shared,
    url: &str,
    dest: &Path,
    relative: &str,
    prev: Option<&FileEntry>,
) -> Result<Fetched, String> {
    let mut response = shared
        .client
        .get(url)
        .send()
        .await
        .map_err(|e| format!("GET {url}: {e}"))?;
    if !response.status().is_success() {
        return Err(format!("GET {url}: HTTP {}", response.status()));
    }
    let header_values: Vec<String> = response
        .headers()
        .get_all("x-goog-hash")
        .iter()
        .filter_map(|v| v.to_str().ok().map(str::to_owned))
        .collect();
    let hashes = util::parse_goog_hash(header_values.iter().map(String::as_str));
    if hashes.md5.is_none() && hashes.crc32c.is_none() && !shared.cfg.osv_allow_unhashed {
        return Err(format!(
            "GET {url}: no x-goog-hash header, so the download cannot be verified"
        ));
    }
    if let (Some(md5), Some(prev_md5)) = (&hashes.md5, prev.and_then(|p| p.upstream_md5.as_deref()))
        && hex::encode(md5) == prev_md5
    {
        return Ok(Fetched::Unchanged);
    }
    if response
        .content_length()
        .is_some_and(|len| len > MAX_OSV_BYTES)
    {
        return Err(format!("GET {url}: larger than {MAX_OSV_BYTES} bytes"));
    }
    if let Some(parent) = dest.parent() {
        tokio::fs::create_dir_all(parent)
            .await
            .map_err(|e| format!("create {}: {e}", parent.display()))?;
    }
    let mut file = tokio::fs::File::create(dest)
        .await
        .map_err(|e| format!("create {}: {e}", dest.display()))?;
    let mut digests = Digests::new();
    let mut first = true;
    let result: Result<(), String> = async {
        while let Some(chunk) = response
            .chunk()
            .await
            .map_err(|e| format!("GET {url}: {e}"))?
        {
            if first {
                first = false;
                if !chunk.starts_with(b"PK") {
                    return Err(format!("GET {url}: not a zip file"));
                }
            }
            digests.update(&chunk);
            if digests.bytes > MAX_OSV_BYTES {
                return Err(format!("GET {url}: larger than {MAX_OSV_BYTES} bytes"));
            }
            file.write_all(&chunk)
                .await
                .map_err(|e| format!("write {}: {e}", dest.display()))?;
        }
        file.flush().await.map_err(|e| e.to_string())?;
        Ok(())
    }
    .await;
    drop(file);
    if let Err(error) = result {
        let _ = tokio::fs::remove_file(dest).await;
        return Err(error);
    }
    let digest = digests.finish();
    if let Some(expected) = &hashes.md5
        && expected != &digest.md5
    {
        let _ = tokio::fs::remove_file(dest).await;
        return Err(format!("GET {url}: md5 does not match x-goog-hash"));
    }
    if let Some(expected) = hashes.crc32c
        && expected != digest.crc32c
    {
        let _ = tokio::fs::remove_file(dest).await;
        return Err(format!("GET {url}: crc32c does not match x-goog-hash"));
    }
    if digest.bytes == 0 {
        let _ = tokio::fs::remove_file(dest).await;
        return Err(format!("GET {url}: empty"));
    }
    Ok(Fetched::Downloaded(FileEntry {
        path: relative.to_owned(),
        size: digest.bytes,
        sha256: digest.sha256,
        upstream_md5: Some(hex::encode(&digest.md5)),
    }))
}

// ---- EPSS and KEV ----

async fn download_small(shared: &Shared, url: &str, max: u64) -> Result<Vec<u8>, String> {
    let mut response = shared
        .client
        .get(url)
        .send()
        .await
        .map_err(|e| format!("GET {url}: {e}"))?;
    if !response.status().is_success() {
        return Err(format!("GET {url}: HTTP {}", response.status()));
    }
    let mut body = Vec::new();
    while let Some(chunk) = response
        .chunk()
        .await
        .map_err(|e| format!("GET {url}: {e}"))?
    {
        if body.len() as u64 + chunk.len() as u64 > max {
            return Err(format!("GET {url}: larger than {max} bytes"));
        }
        body.extend_from_slice(&chunk);
    }
    Ok(body)
}

/// The EPSS CSV (gzip or plain) as `epss.tsv`.
fn parse_epss_bytes(bytes: &[u8], out: &Path) -> Result<(), String> {
    let reader: Box<dyn Read + '_> = if bytes.starts_with(&[0x1f, 0x8b]) {
        Box::new(GzDecoder::new(bytes))
    } else {
        Box::new(bytes)
    };
    let mut writer = std::io::BufWriter::new(File::create(out).map_err(|e| e.to_string())?);
    let mut write_error = None;
    enrich::parse_epss(BufReader::new(reader), |cve, score, percentile| {
        if write_error.is_none()
            && let Err(e) = writeln!(writer, "{cve}\t{score}\t{percentile}")
        {
            write_error = Some(e.to_string());
        }
    })?;
    if let Some(error) = write_error {
        return Err(error);
    }
    writer.flush().map_err(|e| e.to_string())
}

fn parse_kev_bytes(bytes: &[u8], out: &Path) -> Result<(), String> {
    let ids = enrich::parse_kev(bytes)?;
    let mut text = ids.join("\n");
    text.push('\n');
    fs::write(out, text).map_err(|e| e.to_string())
}

#[allow(clippy::too_many_arguments, reason = "one call site per source")]
async fn enrichment_file(
    shared: &Shared,
    prev: Option<&Snapshot>,
    staging: &Path,
    sources: &mut Vec<SourceStatus>,
    files: &mut Vec<FileEntry>,
    name: &str,
    file: &str,
    now: &str,
    parse: fn(&[u8], &Path) -> Result<(), String>,
    url: &str,
    max: u64,
) {
    let result = async {
        let bytes = download_small(shared, url, max).await?;
        let target = staging.join(file);
        let target_for_task = target.clone();
        tokio::task::spawn_blocking(move || parse(&bytes, &target_for_task))
            .await
            .map_err(|e| e.to_string())??;
        file_entry(staging, file).map_err(|e| format!("hash {file}: {e}"))
    }
    .await;
    match result {
        Ok(entry) => {
            sources.push(source(name, now, entry.size));
            files.push(entry);
        }
        Err(error) => {
            tracing::warn!(source = name, %error, "refresh: download failed");
            let _ = fs::remove_file(staging.join(file));
            sources.push(failed(name, previous_source(prev, name), &error));
            if let Err(carry_error) = carry(prev, staging, files, file) {
                tracing::warn!(source = name, error = %carry_error, "refresh: could not keep the previous copy");
            }
        }
    }
}

// ---- EUVD ----

/// What the EUVD ingest got.
struct EuvdOutcome {
    rows: Vec<(String, String)>,
    /// The last day fully ingested (before today); `None` when the cursor
    /// did not move.
    cursor: Option<time::Date>,
    error: Option<String>,
}

async fn euvd_page(
    shared: &Shared,
    base: &str,
    day: &str,
    page: usize,
) -> Result<enrich::EuvdPage, String> {
    let url = format!(
        "{base}/api/search?fromUpdatedDate={day}&toUpdatedDate={day}&page={page}&size={EUVD_PAGE_SIZE}"
    );
    let mut last_error = String::new();
    for attempt in 0..2 {
        if attempt > 0 {
            tokio::time::sleep(Duration::from_secs(2)).await;
        }
        let request = async {
            let response = shared
                .client
                .get(&url)
                .header("accept", "application/json")
                .send()
                .await
                .map_err(|e| format!("GET {url}: {e}"))?;
            if !response.status().is_success() {
                return Err(format!("GET {url}: HTTP {}", response.status()));
            }
            let bytes = response
                .bytes()
                .await
                .map_err(|e| format!("GET {url}: {e}"))?;
            if bytes.len() > 32 << 20 {
                return Err(format!("GET {url}: unexpectedly large"));
            }
            enrich::parse_euvd_page(&bytes)
        };
        match tokio::time::timeout(Duration::from_secs(60), request).await {
            Ok(Ok(page)) => return Ok(page),
            Ok(Err(error)) => last_error = error,
            Err(_) => last_error = format!("GET {url}: timed out"),
        }
    }
    Err(last_error)
}

async fn fetch_euvd(
    shared: &Shared,
    base: &str,
    cursor: Option<time::Date>,
    today: time::Date,
) -> EuvdOutcome {
    let cfg = &shared.cfg;
    let mut start = match cursor {
        Some(done) => done.next_day().unwrap_or(today),
        None => today - TimeDuration::days(i64::from(cfg.euvd_backfill_days)),
    };
    if start > today {
        start = today;
    }
    let mut outcome = EuvdOutcome {
        rows: Vec::new(),
        cursor: None,
        error: None,
    };
    let mut pages_used = 0_u32;
    let mut day = start;
    'days: loop {
        let label = util::date_string(day);
        let mut page_no = 0_usize;
        loop {
            if pages_used >= cfg.euvd_max_pages {
                break 'days;
            }
            pages_used += 1;
            match euvd_page(shared, base, &label, page_no).await {
                Ok(page) => {
                    let more = page.entries >= EUVD_PAGE_SIZE
                        && (((page_no + 1) * EUVD_PAGE_SIZE) as u64) < page.total;
                    outcome.rows.extend(page.rows);
                    if !more {
                        break;
                    }
                    page_no += 1;
                    tokio::time::sleep(cfg.euvd_page_delay).await;
                }
                Err(error) => {
                    outcome.error = Some(error);
                    break 'days;
                }
            }
        }
        // Today is never complete: more may be updated later today.
        if day < today {
            outcome.cursor = Some(day);
        }
        match day.next_day() {
            Some(next) if next <= today => day = next,
            _ => break,
        }
        tokio::time::sleep(cfg.euvd_page_delay).await;
    }
    outcome
}

// ---- licence bundle ----

enum Licences {
    NotModified,
    Fresh {
        bundle: String,
        etag: Option<String>,
    },
}

async fn fetch_licences(
    shared: &Shared,
    url: &str,
    staging: &Path,
    etag: Option<&str>,
) -> Result<Licences, String> {
    let mut request = shared.client.get(url);
    if let Some(etag) = etag {
        request = request.header("if-none-match", etag);
    }
    let mut response = request
        .send()
        .await
        .map_err(|e| format!("GET {url}: {e}"))?;
    if response.status() == reqwest::StatusCode::NOT_MODIFIED && etag.is_some() {
        return Ok(Licences::NotModified);
    }
    if !response.status().is_success() {
        return Err(format!("GET {url}: HTTP {}", response.status()));
    }
    let new_etag = response
        .headers()
        .get("etag")
        .and_then(|v| v.to_str().ok())
        .map(str::to_owned);
    let raw: PathBuf = staging.join("licences.bundle.gz");
    let mut file = tokio::fs::File::create(&raw)
        .await
        .map_err(|e| format!("create {}: {e}", raw.display()))?;
    let mut digests = Digests::new();
    let downloaded: Result<(), String> = async {
        while let Some(chunk) = response
            .chunk()
            .await
            .map_err(|e| format!("GET {url}: {e}"))?
        {
            digests.update(&chunk);
            if digests.bytes > MAX_LICENCE_BYTES {
                return Err(format!("GET {url}: larger than {MAX_LICENCE_BYTES} bytes"));
            }
            file.write_all(&chunk).await.map_err(|e| e.to_string())?;
        }
        file.flush().await.map_err(|e| e.to_string())
    }
    .await;
    drop(file);
    if let Err(error) = downloaded {
        let _ = tokio::fs::remove_file(&raw).await;
        return Err(error);
    }
    let sha = digests.finish().sha256;
    let out = staging.join(LICENCES_FILE);
    let raw_for_task = raw.clone();
    let converted = tokio::task::spawn_blocking(move || {
        let file = File::open(&raw_for_task).map_err(|e| e.to_string())?;
        licences::convert(BufReader::new(file), &out)
    })
    .await
    .map_err(|e| e.to_string())?;
    let _ = tokio::fs::remove_file(&raw).await;
    let converted = converted.inspect_err(|_| {
        let _ = fs::remove_file(staging.join(LICENCES_FILE));
    })?;
    let bundle = converted
        .bundle
        .unwrap_or_else(|| sha.chars().take(12).collect());
    Ok(Licences::Fresh {
        bundle,
        etag: new_etag,
    })
}

/// Runs `refresh` forever: now, then every interval. A failure is retried
/// sooner while there is no snapshot at all.
pub(super) async fn run_loop(shared: std::sync::Arc<Shared>) {
    loop {
        let wait = match refresh(&shared).await {
            Ok(_) => shared.cfg.refresh_interval,
            Err(error) => {
                tracing::error!(%error, "refresh failed");
                if shared.current().is_none() {
                    Duration::from_secs(300).min(shared.cfg.refresh_interval)
                } else {
                    shared.cfg.refresh_interval
                }
            }
        };
        tokio::time::sleep(wait).await;
    }
}

#[cfg(test)]
#[path = "refresh_tests.rs"]
mod tests;
