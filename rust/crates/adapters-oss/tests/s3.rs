//! The S3 file store against a real S3-compatible server.
//!
//! Runs when `WELDSUITE_TEST_S3_ENDPOINT` points at a throwaway MinIO (or any
//! S3 store), e.g. `http://127.0.0.1:9000`; otherwise each test returns early.
//! Credentials come from `WELDSUITE_TEST_S3_ACCESS_KEY_ID` and
//! `WELDSUITE_TEST_S3_SECRET_ACCESS_KEY` (MinIO's `minioadmin` defaults). The
//! test creates its bucket and uses a per-run key prefix.

use std::time::{Duration, SystemTime, UNIX_EPOCH};

use rusty_s3::{Bucket, Credentials, S3Action, UrlStyle};
use weldsuite_adapters_oss::{S3FileStore, S3Options};
use weldsuite_ports::{ByteRange, FileStore, PutOptions};

const BUCKET: &str = "weldsuite-test";

fn options() -> Option<S3Options> {
    let Ok(endpoint) = std::env::var("WELDSUITE_TEST_S3_ENDPOINT") else {
        eprintln!("WELDSUITE_TEST_S3_ENDPOINT is not set; skipping");
        return None;
    };
    let var =
        |name: &str, default: &str| std::env::var(name).unwrap_or_else(|_| default.to_owned());
    Some(S3Options {
        endpoint,
        region: var("WELDSUITE_TEST_S3_REGION", "us-east-1"),
        bucket: BUCKET.to_owned(),
        access_key_id: var("WELDSUITE_TEST_S3_ACCESS_KEY_ID", "minioadmin"),
        secret_access_key: var("WELDSUITE_TEST_S3_SECRET_ACCESS_KEY", "minioadmin"),
        path_style: true,
    })
}

/// Create the test bucket; one that exists already is fine.
async fn ensure_bucket(options: &S3Options) {
    let bucket = Bucket::new(
        options.endpoint.parse().expect("endpoint"),
        UrlStyle::Path,
        BUCKET,
        options.region.clone(),
    )
    .expect("bucket");
    let credentials = Credentials::new(
        options.access_key_id.clone(),
        options.secret_access_key.clone(),
    );
    let url = bucket
        .create_bucket(&credentials)
        .sign(Duration::from_secs(60));
    let client = reqwest::Client::new();
    // The tests create the bucket at the same moment, and the store may
    // answer some of them 503, S3's "slow down, retry" (RustFS on CI did on
    // 2026-12-16): retry those.
    let mut status = reqwest::StatusCode::SERVICE_UNAVAILABLE;
    for attempt in 0..5 {
        let response = client
            .put(url.clone())
            .header("content-length", 0)
            .send()
            .await
            .expect("create bucket");
        status = response.status();
        if status != reqwest::StatusCode::SERVICE_UNAVAILABLE {
            break;
        }
        tokio::time::sleep(Duration::from_millis(200 << attempt)).await;
    }
    assert!(
        status.is_success() || status.as_u16() == 409,
        "create bucket: {status}"
    );
}

fn prefix() -> String {
    let nanos = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map_or(0, |d| d.as_nanos());
    format!("workspaces/org_test/weldsign/run{nanos}")
}

#[tokio::test]
async fn objects_round_trip_with_type_and_metadata() {
    let Some(options) = options() else { return };
    ensure_bucket(&options).await;
    let store = S3FileStore::new(&options, reqwest::Client::new()).expect("store");
    let key = format!("{}/sgd_1.pdf", prefix());

    assert_eq!(store.get(&key).await.expect("get"), None);
    assert_eq!(store.head(&key).await.expect("head"), None);

    let pdf = b"%PDF-1.7 test".to_vec();
    store
        .put(
            &key,
            pdf.clone(),
            &PutOptions::content_type("application/pdf").with_metadata("sha256", "abc123"),
        )
        .await
        .expect("put");

    let object = store.get(&key).await.expect("get").expect("stored");
    assert_eq!(object.bytes, pdf);
    assert_eq!(object.info.size, 13);
    assert_eq!(object.info.content_type.as_deref(), Some("application/pdf"));
    assert_eq!(
        object.info.metadata.get("sha256").map(String::as_str),
        Some("abc123")
    );
    let info = store.head(&key).await.expect("head").expect("stored");
    assert_eq!(info, object.info);

    // A name no header carries as it is.
    let name = "Müller 4.47\u{202f}PM 🎉.pdf";
    let named = format!("{}/named.pdf", prefix());
    let options = PutOptions::content_type("application/pdf").with_metadata("fileName", name);
    let put = store.put(&named, pdf.clone(), &options).await;
    assert!(put.expect("put named").is_some());
    let info = store.head(&named).await.expect("head").expect("stored");
    assert_eq!(
        info.metadata.get("filename").map(String::as_str),
        Some(name)
    );
    store.delete(&named).await.expect("delete named");

    // An empty object, then the delete paths.
    let empty = format!("{}/empty", prefix());
    store
        .put(&empty, Vec::new(), &PutOptions::default())
        .await
        .expect("put empty");
    assert_eq!(
        store.get(&empty).await.expect("get").expect("stored").bytes,
        b""
    );

    store.delete(&empty).await.expect("delete");
    store.delete(&empty).await.expect("delete again");
    assert_eq!(store.head(&empty).await.expect("head"), None);
}

#[tokio::test]
async fn create_only_puts_ranges_and_entity_tags() {
    let Some(options) = options() else { return };
    ensure_bucket(&options).await;
    let store = S3FileStore::new(&options, reqwest::Client::new()).expect("store");
    let key = format!("{}/upload.bin", prefix());
    let once = PutOptions {
        content_type: Some("application/octet-stream".to_owned()),
        content_disposition: Some("attachment".to_owned()),
        create_only: true,
        ..PutOptions::default()
    };
    let stored = store
        .put(&key, b"0123456789".to_vec(), &once)
        .await
        .expect("put")
        .expect("the key was free");
    assert!(stored.etag.as_deref().is_some_and(|etag| !etag.is_empty()));
    assert_eq!(
        store
            .put(&key, b"other".to_vec(), &once)
            .await
            .expect("put"),
        None
    );
    let info = store.head(&key).await.expect("head").expect("stored");
    assert_eq!(info.size, 10);
    assert_eq!(info.etag, stored.etag);
    assert_eq!(info.content_disposition.as_deref(), Some("attachment"));

    let part = store
        .get_range(&key, ByteRange::parse("bytes=2-4").expect("range"))
        .await
        .expect("get")
        .expect("stored");
    assert_eq!(part.bytes, b"234");
    assert_eq!((part.range, part.info.size), (Some((2, 3)), 10));
    let tail = store
        .get_range(&key, ByteRange::Suffix(3))
        .await
        .expect("get")
        .expect("stored");
    assert_eq!(
        (tail.bytes.as_slice(), tail.range),
        (&b"789"[..], Some((7, 3)))
    );
    let beyond = store
        .get_range(&key, ByteRange::parse("bytes=50-").expect("range"))
        .await
        .expect("get")
        .expect("stored");
    assert_eq!((beyond.bytes.len(), beyond.range), (10, None));
    store.delete(&key).await.expect("delete");
}

#[tokio::test]
async fn many_objects_go_in_one_delete() {
    let Some(options) = options() else { return };
    ensure_bucket(&options).await;
    let store = S3FileStore::new(&options, reqwest::Client::new()).expect("store");
    let prefix = prefix();
    let keys: Vec<String> = (0..5).map(|i| format!("{prefix}/sig_{i}.png")).collect();
    for key in &keys {
        store
            .put(key, vec![1, 2, 3], &PutOptions::content_type("image/png"))
            .await
            .expect("put");
    }
    let mut with_missing = keys.clone();
    with_missing.push(format!("{prefix}/never-stored"));
    with_missing.push(keys[0].clone());
    store.delete_many(&with_missing).await.expect("delete many");
    for key in &keys {
        assert_eq!(store.head(key).await.expect("head"), None, "{key}");
    }
    store.delete_many(&[]).await.expect("nothing to delete");
}

#[tokio::test]
async fn ensure_bucket_creates_a_missing_bucket_once() {
    let Some(options) = options() else { return };
    let nanos = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map_or(0, |d| d.as_nanos());
    let options = S3Options {
        bucket: format!("weldsuite-ensure-{nanos}"),
        ..options
    };
    let store = S3FileStore::new(&options, reqwest::Client::new()).expect("store");
    assert!(store.ensure_bucket().await.expect("create"), "created");
    assert!(
        !store.ensure_bucket().await.expect("exists"),
        "already there"
    );
    // The new bucket takes objects.
    let key = format!("{}/probe.txt", prefix());
    store
        .put(&key, b"ok".to_vec(), &PutOptions::default())
        .await
        .expect("put");
    store.delete(&key).await.expect("delete");
}

/// `length` bytes that differ from place to place, starting at `seed`.
fn pattern(seed: usize, length: usize) -> Vec<u8> {
    (seed..seed + length)
        .map(|i| u8::try_from((i * 31 + i / 251) % 256).expect("a byte"))
        .collect()
}

async fn read(object: weldsuite_ports::OpenedObject) -> Vec<u8> {
    use futures_util::StreamExt as _;
    let mut bytes = object.bytes;
    let mut read = Vec::new();
    while let Some(chunk) = bytes.next().await {
        read.extend_from_slice(&chunk.expect("a chunk"));
    }
    read
}

#[tokio::test]
async fn parts_are_streamed_listed_and_completed() {
    use weldsuite_ports::{MultipartStore as _, PartUpload, byte_stream};
    let Some(options) = options() else { return };
    ensure_bucket(&options).await;
    let store = S3FileStore::new(&options, reqwest::Client::new())
        .expect("store")
        .with_read_limit(1024);
    let key = format!("{}/film.mp4", prefix());
    let options =
        PutOptions::content_type("video/mp4").with_metadata("fileName", "film 4.47\u{202f}PM.mp4");
    let id = store.create(&key, &options).await.expect("create");
    let first = pattern(0, 5 * 1024 * 1024);
    let last = pattern(7, 1000);
    let part = |number, length: usize| PartUpload {
        key: &key,
        upload_id: &id,
        number,
        length: u64::try_from(length).expect("small"),
    };
    assert_eq!(store.parts(&key, &id).await.expect("parts"), Some(vec![]));

    // A part that breaks off leaves nothing.
    let broken: weldsuite_ports::ByteStream = Box::pin(futures_util::stream::iter(vec![
        Ok(bytes::Bytes::from(first[..1000].to_vec())),
        Err(weldsuite_ports::PortError::backend("the connection broke")),
    ]));
    assert!(store.put_part(part(1, first.len()), broken).await.is_err());
    assert_eq!(store.parts(&key, &id).await.expect("parts"), Some(vec![]));

    // The last part first.
    for (number, bytes) in [(2, &last), (1, &first)] {
        let sent = store
            .put_part(part(number, bytes.len()), byte_stream(bytes.clone()))
            .await;
        assert!(sent.expect("part"), "part {number}");
    }
    let parts = store.parts(&key, &id).await.expect("parts").expect("known");
    let sizes: Vec<(u16, u64)> = parts.iter().map(|p| (p.number, p.size)).collect();
    assert_eq!(sizes, [(1, 5 * 1024 * 1024), (2, 1000)]);
    assert_eq!(store.head(&key).await.expect("head"), None);
    let mine = |uploads: Vec<weldsuite_ports::UnfinishedUpload>| {
        uploads.into_iter().find(|upload| upload.key == key)
    };
    let listed = mine(store.unfinished("workspaces/").await.expect("list"));
    let listed = listed.expect("listed while unfinished");
    assert_eq!(listed.upload_id, id);
    assert!(listed.initiated_ms.is_some_and(|ms| ms > 1_700_000_000_000));

    assert!(store.complete(&key, &id, &parts).await.expect("complete"));
    assert_eq!(
        mine(store.unfinished("workspaces/").await.expect("list")),
        None
    );

    let whole = store.open(&key, None).await.expect("open").expect("stored");
    assert_eq!(whole.info.content_type.as_deref(), Some("video/mp4"));
    assert_eq!(
        whole.info.metadata.get("filename").map(String::as_str),
        Some("film 4.47\u{202f}PM.mp4")
    );
    assert_eq!(whole.length(), 5 * 1024 * 1024 + 1000);
    let same = read(whole).await == [first.clone(), last.clone()].concat();
    assert!(same, "the stored bytes differ");
    // Across the seam between the parts.
    let range = ByteRange::parse("bytes=5242870-5242889").expect("range");
    let seam = store.open(&key, Some(range)).await.expect("open");
    let seam = seam.expect("stored");
    assert_eq!(
        seam.content_range().as_deref(),
        Some("bytes 5242870-5242889/5243880")
    );
    assert_eq!(
        read(seam).await,
        [&first[first.len() - 10..], &last[..10]].concat()
    );
    let beyond = ByteRange::parse("bytes=9999999-").expect("range");
    let beyond = store.open(&key, Some(beyond)).await.expect("open");
    assert_eq!(beyond.expect("stored").range, None);

    // Too large to read whole here; a small part of it isn't.
    assert!(store.get(&key).await.is_err());
    assert!(store.get_range(&key, range).await.is_ok());
    store.delete(&key).await.expect("delete");
    assert!(store.open(&key, None).await.expect("open").is_none());
}

#[tokio::test]
async fn an_aborted_upload_is_gone() {
    use weldsuite_ports::{MultipartStore as _, PartUpload, byte_stream};
    let Some(options) = options() else { return };
    ensure_bucket(&options).await;
    let store = S3FileStore::new(&options, reqwest::Client::new()).expect("store");
    let key = format!("{}/left.bin", prefix());
    let id = store
        .create(&key, &PutOptions::default())
        .await
        .expect("create");
    let part = PartUpload {
        key: &key,
        upload_id: &id,
        number: 1,
        length: 4,
    };
    assert!(
        store
            .put_part(part, byte_stream("left"))
            .await
            .expect("part")
    );
    store.abort(&key, &id).await.expect("abort");
    store.abort(&key, &id).await.expect("abort again");
    assert_eq!(store.parts(&key, &id).await.expect("parts"), None);
    assert!(
        !store
            .put_part(part, byte_stream("late"))
            .await
            .expect("part")
    );
    let gone = weldsuite_ports::UploadedPart {
        number: 1,
        size: 4,
        etag: "\"8c7dd922ad47494fc02c388e12c00eac\"".to_owned(),
    };
    assert!(!store.complete(&key, &id, &[gone]).await.expect("complete"));
}
