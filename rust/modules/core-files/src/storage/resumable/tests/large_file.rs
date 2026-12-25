//! A large file through the real thing: HTTP over TCP in front, an
//! S3-compatible store behind. The upload is cut off, the server restarted,
//! the download cut off, and what comes out is what went in, without the
//! process ever holding more than a sliver of it.
//!
//! Runs when `WELDSUITE_TEST_S3_ENDPOINT` is set, like the S3 store's own
//! tests, with a file of 160 MiB; `WELDSUITE_TEST_LARGE_FILE_MIB` sets
//! another size (up to 10,240).

use std::process::Command;

use aws_lc_rs::digest::{Context, SHA256};
use reqwest::{Client, Url};
use rusty_s3::{Bucket, Credentials, S3Action, UrlStyle};
use weldsuite_adapters_oss::{S3FileStore, S3Options};

use super::*;

const BUCKET: &str = "weldsuite-test-large";
const MIB: u64 = 1024 * 1024;
const BLOCK: usize = 64 * 1024;
/// More than the pieces and buffers in flight take, less than any part of
/// the file worth speaking of.
const MOST_GROWTH_MIB: u64 = 100;

fn options() -> Option<S3Options> {
    let endpoint = std::env::var("WELDSUITE_TEST_S3_ENDPOINT").ok()?;
    let var = |name: &str| std::env::var(name).unwrap_or_else(|_| "minioadmin".to_owned());
    Some(S3Options {
        endpoint,
        region: "us-east-1".to_owned(),
        bucket: BUCKET.to_owned(),
        access_key_id: var("WELDSUITE_TEST_S3_ACCESS_KEY_ID"),
        secret_access_key: var("WELDSUITE_TEST_S3_SECRET_ACCESS_KEY"),
        path_style: true,
    })
}

async fn ensure_bucket(options: &S3Options, client: &Client) {
    let endpoint = options.endpoint.parse().expect("endpoint");
    let region = options.region.clone();
    let bucket = Bucket::new(endpoint, UrlStyle::Path, BUCKET, region).expect("bucket");
    let credentials = Credentials::new(
        options.access_key_id.clone(),
        options.secret_access_key.clone(),
    );
    let url = bucket
        .create_bucket(&credentials)
        .sign(Duration::from_mins(1));
    let request = client.put(url).header("content-length", 0);
    let status = request.send().await.expect("create bucket").status();
    assert!(status.is_success() || status == 409, "{status}");
}

/// Serves the routes on a port of their own until the task is aborted.
async fn serve(
    options: &S3Options,
    cache: &Arc<dyn DynCache>,
) -> (String, tokio::task::JoinHandle<()>) {
    let store = S3FileStore::new(options, Client::new()).expect("store");
    let router = router(Arc::new(store), Arc::clone(cache));
    let listener = tokio::net::TcpListener::bind("127.0.0.1:0")
        .await
        .expect("a port");
    let origin = format!("http://{}", listener.local_addr().expect("address"));
    let server = tokio::spawn(async move {
        axum::serve(listener, router).await.expect("serve");
    });
    (origin, server)
}

/// Block `index` of the file: noise that can be made again.
fn block(index: u64) -> Bytes {
    let mut state = index.wrapping_mul(0x9e37_79b9_7f4a_7c15) | 1;
    let mut bytes = Vec::with_capacity(BLOCK);
    while bytes.len() < BLOCK {
        state ^= state << 13;
        state ^= state >> 7;
        state ^= state << 17;
        bytes.extend_from_slice(&state.to_le_bytes());
    }
    bytes.into()
}

/// The blocks of piece `number`, made as they are sent.
fn piece_blocks(number: u64, size: u64) -> impl Iterator<Item = Bytes> + Send + 'static {
    let block_size = u64::try_from(BLOCK).expect("small");
    let start = (number - 1) * PIECE_BYTES;
    let end = (start + PIECE_BYTES).min(size);
    (start / block_size..end.div_ceil(block_size)).map(block)
}

fn sent(blocks: impl Iterator<Item = Bytes> + Send + 'static) -> reqwest::Body {
    reqwest::Body::wrap_stream(futures_util::stream::iter(
        blocks.map(Ok::<_, std::io::Error>),
    ))
}

/// The memory this process holds, in MiB.
fn resident_mib() -> u64 {
    let digits = |text: &str| -> u64 {
        let digits: String = text.chars().filter(char::is_ascii_digit).collect();
        digits.parse().expect("a number")
    };
    let kib = if cfg!(windows) {
        let filter = format!("PID eq {}", std::process::id());
        let output = Command::new("tasklist")
            .args(["/FI", &filter, "/FO", "CSV", "/NH"])
            .output()
            .expect("tasklist");
        let line = String::from_utf8_lossy(&output.stdout).into_owned();
        digits(line.rsplit("\",\"").next().expect("the memory column"))
    } else {
        let output = Command::new("ps")
            .args(["-o", "rss=", "-p", &std::process::id().to_string()])
            .output()
            .expect("ps");
        digits(&String::from_utf8_lossy(&output.stdout))
    };
    kib / 1024
}

#[tokio::test(flavor = "multi_thread")]
#[allow(clippy::too_many_lines)] // one file up and down, step by step
async fn a_large_file_survives_interruptions_in_flat_memory() {
    let Some(options) = options() else {
        eprintln!("WELDSUITE_TEST_S3_ENDPOINT is not set; skipping");
        return;
    };
    let size = std::env::var("WELDSUITE_TEST_LARGE_FILE_MIB")
        .map_or(160, |mib| mib.parse::<u64>().expect("a number of MiB"))
        * MIB;
    let client = Client::new();
    ensure_bucket(&options, &client).await;
    let cache: Arc<dyn DynCache> = Arc::new(MemoryCache::new());
    let (origin, server) = serve(&options, &cache).await;

    let post = |url: String, body: Value| {
        let request = client.post(url).header("x-user", "u_1");
        let request = request.header("content-type", "application/json");
        async move {
            let response = request.body(body.to_string()).send().await;
            let response = response.expect("answer");
            let status = response.status().as_u16();
            let text = response.text().await.expect("text");
            assert_eq!(status, 200, "{text}");
            serde_json::from_str::<Value>(&text).expect("json")
        }
    };
    let started = post(
        format!("{origin}/api/storage/generate-upload-url"),
        json!({ "fileName": "large.bin", "contentType": "application/octet-stream",
            "fileSize": size, "folder": "drive", "resumable": true }),
    )
    .await;
    let token = started["uploadToken"].as_str().expect("a token").to_owned();
    let key = started["fileKey"].as_str().expect("a key").to_owned();
    let put = |origin: &str, number: u64, body: reqwest::Body| {
        let url = format!("{origin}/api/storage/upload/{token}/parts/{number}");
        let request = client.put(url).body(body).send();
        async move { request.await.map(|response| response.status().as_u16()) }
    };

    // Half the pieces, then the connection drops halfway through one, and the
    // server is replaced.
    let pieces = size.div_ceil(PIECE_BYTES);
    let half = pieces / 2;
    let mut whole = Context::new(&SHA256);
    let mut memory = Vec::new();
    for number in 1..=half {
        let answer = put(&origin, number, sent(piece_blocks(number, size))).await;
        assert_eq!(answer.expect("answer"), 204, "piece {number}");
        piece_blocks(number, size).for_each(|bytes| whole.update(&bytes));
        memory.push(resident_mib());
    }
    let cut = piece_blocks(half + 1, size).take(60).map(Ok);
    let cut = cut.chain([Err(std::io::Error::other("the connection broke"))]);
    let cut = reqwest::Body::wrap_stream(futures_util::stream::iter(cut));
    assert!(!matches!(put(&origin, half + 1, cut).await, Ok(204)));
    server.abort();
    let (origin, server) = serve(&options, &cache).await;

    // What arrived is still there, and only that.
    let status = client.get(format!("{origin}/api/storage/upload/{token}"));
    let status = status.send().await.expect("answer").text().await;
    let status: Value = serde_json::from_str(&status.expect("text")).expect("json");
    let arrived: Vec<u64> = (1..=half).collect();
    assert_eq!(status["uploadedParts"], json!(arrived));
    for number in half + 1..=pieces {
        let answer = put(&origin, number, sent(piece_blocks(number, size))).await;
        assert_eq!(answer.expect("answer"), 204, "piece {number}");
        piece_blocks(number, size).for_each(|bytes| whole.update(&bytes));
        memory.push(resident_mib());
    }
    let confirmed = post(
        format!("{origin}/api/storage/confirm-upload"),
        json!({ "uploadToken": token, "fileKey": key }),
    )
    .await;
    assert_eq!(confirmed["file"]["fileSize"], size);

    // The download breaks off halfway as well, and goes on from there.
    let signed = post(
        format!("{origin}/api/storage/sign"),
        json!({ "files": [key], "ttlSeconds": 86400 }),
    )
    .await;
    let url: Url = signed["data"][&key]["url"]
        .as_str()
        .and_then(|url| url.parse().ok())
        .expect("a url");
    let mut came_back = Context::new(&SHA256);
    let mut received = 0;
    for stop_at in [size / 2, size] {
        let request = client.get(url.clone());
        let request = request.header("range", format!("bytes={received}-"));
        let response = request.send().await.expect("answer");
        assert_eq!(response.status(), 206);
        let mut chunks = response.bytes_stream();
        let mut next_look = received;
        while received < stop_at {
            let chunk = chunks.next().await.expect("more").expect("chunk");
            came_back.update(&chunk);
            received += u64::try_from(chunk.len()).expect("small");
            if received >= next_look {
                memory.push(resident_mib());
                next_look += PIECE_BYTES;
            }
        }
    }
    assert_eq!(received, size);
    assert_eq!(came_back.finish().as_ref(), whole.finish().as_ref());

    server.abort();
    let store = S3FileStore::new(&options, Client::new()).expect("store");
    store.delete(&key).await.expect("delete");
    // The first piece brings the buffers and connections into being.
    let (first, most) = (memory[0], memory.iter().max().expect("measured"));
    eprintln!(
        "{} MiB: {first} MiB of memory at first, {most} at most",
        size / MIB
    );
    assert!(most - first < MOST_GROWTH_MIB, "{memory:?}");
}
