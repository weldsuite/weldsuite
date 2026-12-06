//! Tests of the refresh's downloads against local fake servers (a child
//! module of `refresh`).

use std::collections::HashMap;
use std::sync::Arc;

use axum::Router;
use axum::extract::RawQuery;
use axum::http::{HeaderMap, HeaderValue, StatusCode, header};
use axum::response::IntoResponse;
use axum::routing::get;
use base64::Engine as _;

use super::*;
use crate::vulndb::config::Config;
use crate::vulndb::util::{Crc32c, TestDir};

fn zip_bytes() -> Vec<u8> {
    let mut bytes = b"PK\x03\x04".to_vec();
    bytes.extend((0..5000_u32).map(|i| (i % 251) as u8));
    bytes
}

fn goog_headers(bytes: &[u8], tamper: bool) -> HeaderMap {
    let engine = base64::engine::general_purpose::STANDARD;
    let mut digests = Digests::new();
    digests.update(bytes);
    let digest = digests.finish();
    let mut md5 = digest.md5.clone();
    if tamper {
        md5[0] ^= 0xff;
    }
    let mut crc = Crc32c::new();
    crc.update(bytes);
    let mut headers = HeaderMap::new();
    headers.append(
        "x-goog-hash",
        HeaderValue::from_str(&format!(
            "crc32c={}",
            engine.encode(crc.finish().to_be_bytes())
        ))
        .expect("header"),
    );
    headers.append(
        "x-goog-hash",
        HeaderValue::from_str(&format!("md5={}", engine.encode(md5))).expect("header"),
    );
    headers
}

async fn serve(router: Router) -> String {
    let listener = tokio::net::TcpListener::bind("127.0.0.1:0")
        .await
        .expect("bind");
    let addr = listener.local_addr().expect("addr");
    tokio::spawn(async move {
        let _ = axum::serve(listener, router).await;
    });
    format!("http://{addr}")
}

fn shared(dir: &Path, extra: &[(&str, &str)]) -> Arc<Shared> {
    let mut vars: HashMap<String, String> = HashMap::new();
    vars.insert(
        "MERGE_VULNDB_DATA_DIR".to_owned(),
        dir.display().to_string(),
    );
    for (key, value) in extra {
        vars.insert((*key).to_owned(), (*value).to_owned());
    }
    Shared::open(Config::from_lookup(|name| vars.get(name).cloned()).expect("config"))
        .expect("shared")
}

#[tokio::test]
#[allow(
    clippy::too_many_lines,
    reason = "one scenario walks download, mismatch and skip in order"
)]
async fn osv_downloads_are_verified_and_unchanged_ones_skipped() {
    let bytes = Arc::new(zip_bytes());
    let ok = Arc::clone(&bytes);
    let tampered = Arc::clone(&bytes);
    let plain = Arc::clone(&bytes);
    let router = Router::new()
        .route(
            "/ok.zip",
            get(move || {
                let bytes = Arc::clone(&ok);
                async move { (goog_headers(&bytes, false), bytes.as_ref().clone()).into_response() }
            }),
        )
        .route(
            "/tampered.zip",
            get(move || {
                let bytes = Arc::clone(&tampered);
                async move { (goog_headers(&bytes, true), bytes.as_ref().clone()).into_response() }
            }),
        )
        .route(
            "/plain.zip",
            get(move || {
                let bytes = Arc::clone(&plain);
                async move { bytes.as_ref().clone().into_response() }
            }),
        )
        .route(
            "/html.zip",
            get(|| async { ([(header::CONTENT_TYPE, "text/html")], "<html>").into_response() }),
        )
        .route("/missing.zip", get(|| async { StatusCode::NOT_FOUND }));
    let base = serve(router).await;
    let dir = TestDir::new();
    let shared_strict = shared(&dir.0, &[]);
    let dest = dir.0.join("out").join("all.zip");

    let Fetched::Downloaded(entry) = fetch_osv(
        &shared_strict,
        &format!("{base}/ok.zip"),
        &dest,
        "osv/x/all.zip",
        None,
    )
    .await
    .expect("downloaded") else {
        panic!("expected a download");
    };
    assert_eq!(entry.size, bytes.len() as u64);
    assert_eq!(std::fs::read(&dest).expect("file"), *bytes);
    assert!(entry.upstream_md5.is_some());

    // The same md5 as the live snapshot: not downloaded again.
    let _ = std::fs::remove_file(&dest);
    let again = fetch_osv(
        &shared_strict,
        &format!("{base}/ok.zip"),
        &dest,
        "osv/x/all.zip",
        Some(&entry),
    )
    .await
    .expect("unchanged");
    assert!(matches!(again, Fetched::Unchanged));
    assert!(!dest.exists());

    let error = fetch_osv(
        &shared_strict,
        &format!("{base}/tampered.zip"),
        &dest,
        "p",
        None,
    )
    .await
    .err()
    .expect("md5 mismatch");
    assert!(error.contains("md5"), "{error}");
    assert!(!dest.exists(), "a failed download leaves no file");
    let error = fetch_osv(
        &shared_strict,
        &format!("{base}/plain.zip"),
        &dest,
        "p",
        None,
    )
    .await
    .err()
    .expect("no hash");
    assert!(error.contains("x-goog-hash"), "{error}");
    assert!(
        fetch_osv(
            &shared_strict,
            &format!("{base}/missing.zip"),
            &dest,
            "p",
            None
        )
        .await
        .is_err()
    );

    let lenient = shared(
        &dir.0.join("lenient"),
        &[("MERGE_VULNDB_OSV_ALLOW_UNHASHED", "true")],
    );
    assert!(matches!(
        fetch_osv(&lenient, &format!("{base}/plain.zip"), &dest, "p", None).await,
        Ok(Fetched::Downloaded(_))
    ));
    let error = fetch_osv(&lenient, &format!("{base}/html.zip"), &dest, "p", None)
        .await
        .err()
        .expect("not a zip");
    assert!(error.contains("not a zip"), "{error}");
}

fn euvd_router(per_day: usize) -> Router {
    Router::new().route(
        "/api/search",
        get(move |RawQuery(query): RawQuery| async move {
            let query = query.unwrap_or_default();
            let param = |name: &str| {
                query
                    .split('&')
                    .find_map(|pair| pair.strip_prefix(&format!("{name}=")))
                    .unwrap_or("")
                    .to_owned()
            };
            let day = param("fromUpdatedDate");
            let page: usize = param("page").parse().unwrap_or(0);
            if day == "2026-12-03" {
                return StatusCode::INTERNAL_SERVER_ERROR.into_response();
            }
            let start = page * 100;
            let end = ((page + 1) * 100).min(per_day);
            let items: Vec<serde_json::Value> = (start..end.max(start))
                .map(|i| {
                    serde_json::json!({
                        "id": format!("EUVD-{day}-{i}"),
                        "aliases": format!("CVE-{day}-{i}\nGHSA-aaaa-bbbb-{i:04}\n"),
                    })
                })
                .collect();
            axum::Json(serde_json::json!({ "items": items, "total": per_day })).into_response()
        }),
    )
}

fn date(raw: &str) -> time::Date {
    util::parse_date(raw).expect("date")
}

#[tokio::test]
async fn euvd_walks_days_oldest_first_and_pages_through_a_day() {
    let base = serve(euvd_router(150)).await;
    let dir = TestDir::new();
    let shared = shared(&dir.0, &[]);
    // No cursor: the backfill starts `euvd_backfill_days` (365) back, so give
    // the walk a cursor two days before "today" instead.
    let outcome = fetch_euvd(&shared, &base, Some(date("2026-11-30")), date("2026-12-02")).await;
    assert_eq!(outcome.error, None);
    // 12-01 and 12-02, 150 entries each over two pages, two aliases each.
    assert_eq!(outcome.rows.len(), 2 * 150 * 2);
    assert_eq!(
        outcome.cursor,
        Some(date("2026-12-01")),
        "today is never marked complete"
    );
    assert!(
        outcome
            .rows
            .iter()
            .any(|(alias, id)| alias == "CVE-2026-12-01-149" && id == "EUVD-2026-12-01-149")
    );
    assert!(
        outcome
            .rows
            .iter()
            .any(|(alias, _)| alias == "GHSA-aaaa-bbbb-0000")
    );
}

#[tokio::test]
async fn euvd_stops_at_an_error_and_keeps_the_days_before_it() {
    let base = serve(euvd_router(3)).await;
    let dir = TestDir::new();
    let shared = shared(&dir.0, &[]);
    // The fake server fails on 2026-12-03.
    let outcome = fetch_euvd(&shared, &base, Some(date("2026-11-30")), date("2026-12-05")).await;
    assert!(
        outcome.error.as_deref().is_some_and(|e| e.contains("500")),
        "{:?}",
        outcome.error
    );
    assert_eq!(outcome.cursor, Some(date("2026-12-02")));
    assert_eq!(outcome.rows.len(), 2 * 3 * 2);
}

#[tokio::test]
async fn euvd_respects_the_page_budget() {
    let base = serve(euvd_router(3)).await;
    let dir = TestDir::new();
    let shared = shared(&dir.0, &[("MERGE_VULNDB_EUVD_MAX_PAGES", "2")]);
    let outcome = fetch_euvd(&shared, &base, Some(date("2026-12-04")), date("2026-12-10")).await;
    assert_eq!(outcome.error, None);
    // Two requests: 12-05 and 12-06, both complete.
    assert_eq!(outcome.cursor, Some(date("2026-12-06")));
    assert_eq!(outcome.rows.len(), 2 * 3 * 2);
}

#[tokio::test]
async fn licence_bundle_download_uses_the_etag() {
    use flate2::Compression;
    use flate2::write::GzEncoder;
    let mut encoder = GzEncoder::new(Vec::new(), Compression::fast());
    encoder
        .write_all(b"{\"bundle\":\"b1\"}\n{\"purl\":\"pkg:npm/a@1\",\"licences\":[\"MIT\"]}\n")
        .expect("write");
    let gz = Arc::new(encoder.finish().expect("finish"));
    let router = Router::new().route(
        "/licences.gz",
        get(move |headers: HeaderMap| {
            let gz = Arc::clone(&gz);
            async move {
                if headers.get("if-none-match").and_then(|v| v.to_str().ok()) == Some("\"v1\"") {
                    return StatusCode::NOT_MODIFIED.into_response();
                }
                ([(header::ETAG, "\"v1\"")], gz.as_ref().clone()).into_response()
            }
        }),
    );
    let base = serve(router).await;
    let dir = TestDir::new();
    let shared = shared(&dir.0, &[]);
    let staging = dir.0.join("staging-x");
    std::fs::create_dir_all(&staging).expect("staging");
    let url = format!("{base}/licences.gz");
    let Licences::Fresh { bundle, etag } = fetch_licences(&shared, &url, &staging, None)
        .await
        .expect("fresh")
    else {
        panic!("expected a fresh bundle");
    };
    assert_eq!(bundle, "b1");
    assert_eq!(etag.as_deref(), Some("\"v1\""));
    assert!(staging.join(LICENCES_FILE).is_file());
    assert!(!staging.join("licences.bundle.gz").exists());
    assert!(matches!(
        fetch_licences(&shared, &url, &staging, Some("\"v1\"")).await,
        Ok(Licences::NotModified)
    ));
}

#[test]
fn epss_and_kev_files_are_written_in_their_stored_forms() {
    let dir = TestDir::new();
    let out = dir.0.join("epss.tsv");
    parse_epss_bytes(
        b"#model_version:v1\ncve,epss,percentile\nCVE-1-1,0.5,0.9\n",
        &out,
    )
    .expect("plain csv");
    assert_eq!(
        std::fs::read_to_string(&out).expect("read"),
        "CVE-1-1\t0.5\t0.9\n"
    );

    let mut encoder = flate2::write::GzEncoder::new(Vec::new(), flate2::Compression::fast());
    encoder
        .write_all(b"cve,epss,percentile\nCVE-2-2,0.25,0.5\n")
        .expect("write");
    parse_epss_bytes(&encoder.finish().expect("finish"), &out).expect("gz csv");
    assert_eq!(
        std::fs::read_to_string(&out).expect("read"),
        "CVE-2-2\t0.25\t0.5\n"
    );

    let kev = dir.0.join("kev.txt");
    parse_kev_bytes(
        br#"{"vulnerabilities":[{"cveID":"CVE-9-9"},{"cveID":"CVE-1-1"}]}"#,
        &kev,
    )
    .expect("kev");
    assert_eq!(
        std::fs::read_to_string(&kev).expect("read"),
        "CVE-1-1\nCVE-9-9\n"
    );
    assert!(parse_kev_bytes(b"<html>", &kev).is_err());
}
