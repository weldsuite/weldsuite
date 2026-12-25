//! A store that refuses a piece without reading it, as Hetzner's does above
//! its limits: the client must hear that it can send the piece again.

use std::sync::atomic::{AtomicU32, Ordering};

use reqwest::Client;
use weldsuite_adapters_oss::{S3FileStore, S3Options};

use super::*;

const STARTED: &str = r#"<?xml version="1.0" encoding="UTF-8"?>
<InitiateMultipartUploadResult xmlns="http://s3.amazonaws.com/doc/2006-03-01/">
  <Bucket>b</Bucket><Key>k</Key><UploadId>u1</UploadId>
</InitiateMultipartUploadResult>"#;

#[tokio::test(flavor = "multi_thread")]
async fn a_piece_a_busy_store_refuses_can_be_sent_again() {
    let asked = Arc::new(AtomicU32::new(0));
    let seen = Arc::clone(&asked);
    let store = Router::new().fallback(move |request: Request| {
        let seen = Arc::clone(&seen);
        async move {
            if request.method() == http::Method::POST {
                return (StatusCode::OK, STARTED);
            }
            if seen.fetch_add(1, Ordering::Relaxed) == 0 {
                return (StatusCode::SERVICE_UNAVAILABLE, "");
            }
            let bytes = request.into_body().collect().await.expect("body");
            let whole = u64::try_from(bytes.to_bytes().len()).ok() == Some(PIECE_BYTES);
            let status = if whole { 200 } else { 400 };
            (StatusCode::from_u16(status).expect("status"), "")
        }
    });
    let listener = tokio::net::TcpListener::bind("127.0.0.1:0")
        .await
        .expect("a port");
    let options = S3Options {
        endpoint: format!("http://{}", listener.local_addr().expect("address")),
        region: "us-east-1".to_owned(),
        bucket: "b".to_owned(),
        access_key_id: "key".to_owned(),
        secret_access_key: "secret".to_owned(),
        path_style: true,
    };
    tokio::spawn(async move { axum::serve(listener, store).await });
    let store = S3FileStore::new(&options, Client::new()).expect("store");
    let app = App {
        router: router(Arc::new(store), Arc::new(MemoryCache::new())),
        private: Arc::default(),
    };

    let size = usize::try_from(PIECE_BYTES).expect("small");
    let (token, _) = app.start(size).await;
    // In chunks, as a connection delivers them.
    let piece = || {
        let chunks = (0..size / 65_536).map(|_| Ok::<_, std::io::Error>(vec![7_u8; 65_536]));
        Body::from_stream(futures_util::stream::iter(chunks))
    };
    assert_eq!(app.piece(&token, 1, piece()).await, 500, "not a 400");
    assert_eq!(app.piece(&token, 1, piece()).await, 204);
    assert_eq!(asked.load(Ordering::Relaxed), 2);
}
