//! Uploads in pieces over the routes, against the in-memory store and cache.
//! The database pool is never connected: none of this may need a tenant.

use axum::Router;
use axum::body::{Body, Bytes};
use axum::extract::Request;
use axum::middleware::Next;
use http_body_util::BodyExt;
use serde_json::Value;
use tower::ServiceExt;
use weldsuite_auth::AuthContext;
use weldsuite_db::{Tenant, TenantPermissionQueries, WorkspaceRestrictions};
use weldsuite_permissions::PermissionGate;
use weldsuite_ports::{FileStore, MemoryCache, MemoryFileStore};

use super::*;
use crate::{StorageState, storage_public_router, storage_router};

const DAY_MS: i64 = 24 * 60 * 60 * 1000;

mod busy_store;
mod large_file;

struct App {
    router: Router,
    private: Arc<MemoryFileStore>,
}

fn app() -> App {
    let private = Arc::new(MemoryFileStore::default());
    App {
        router: router(
            Arc::clone(&private) as Arc<dyn DynFileStore>,
            Arc::new(MemoryCache::new()),
        ),
        private,
    }
}

/// The storage routes, for whoever `x-user` names. Links to Drive files need
/// the tenant database (`WELDSUITE_TEST_TENANT_URL`).
fn router(private: Arc<dyn DynFileStore>, cache: Arc<dyn DynCache>) -> Router {
    let url = std::env::var("WELDSUITE_TEST_TENANT_URL")
        .unwrap_or_else(|_| "postgres://nobody@127.0.0.1:1/none".to_owned());
    let db = weldsuite_db::master_pool(&url, 1).expect("a pool");
    let tenant = db.clone();
    let state = CoreFilesState {
        events: weldsuite_events::EntityEventPublisher::new(
            None,
            weldsuite_events::TaskTracker::new(),
        ),
        files: Some(FileStores {
            private,
            public: None,
        }),
        public_files_url: None,
        storage: StorageState {
            cache: Some(cache),
            signing_key: Some(Arc::from("key")),
            environment: Arc::from("production"),
            workspaces: Some(Arc::new(move |_| {
                let db = tenant.clone();
                Box::pin(async move {
                    Ok(Some(crate::LinkWorkspace {
                        db,
                        clerk_org_id: Some("org_1".to_owned()),
                        suspended: false,
                    }))
                })
            })),
            ..StorageState::default()
        },
        ai: None,
        master: None,
        notifier: weldsuite_notifications::Notifier::default(),
    };
    let gate = Arc::new(PermissionGate::new(|extensions: &http::Extensions| {
        extensions
            .get::<Tenant>()
            .map(|tenant| TenantPermissionQueries::new(tenant.db.clone()))
            .ok_or_else(ApiError::internal)
    }));
    let signed_in = storage_router(state.clone(), &gate).layer(axum::middleware::from_fn(
        move |mut request: Request, next: Next| {
            let db = db.clone();
            async move {
                let user = request.headers()["x-user"].to_str().expect("text");
                let user_id = user.to_owned();
                request.extensions_mut().insert(AuthContext {
                    user_id,
                    org_id: None,
                    session_id: String::new(),
                    factor_verification_age: None,
                });
                request.extensions_mut().insert(Tenant {
                    workspace_id: "ws_1".to_owned(),
                    clerk_org_id: Some("org_1".to_owned()),
                    db,
                    suspended: false,
                    restrictions: WorkspaceRestrictions::default(),
                });
                next.run(request).await
            }
        },
    ));
    Router::new()
        .nest("/api/storage", signed_in)
        .merge(storage_public_router(state))
}

impl App {
    async fn send(&self, method: &str, path: &str, user: &str, body: Body) -> (u16, Value) {
        let request = Request::builder()
            .method(method)
            .uri(path)
            .header("host", "app.example")
            .header("x-user", user)
            .header("content-type", "application/json")
            .body(body)
            .expect("request");
        let response = self.router.clone().oneshot(request).await.expect("answer");
        let status = response.status().as_u16();
        let bytes = response.into_body().collect().await.expect("body");
        let body = serde_json::from_slice(&bytes.to_bytes()).unwrap_or(Value::Null);
        (status, body)
    }

    async fn post(&self, path: &str, user: &str, body: Value) -> (u16, Value) {
        self.send("POST", path, user, Body::from(body.to_string()))
            .await
    }

    /// Starts an upload of `size` bytes: its token and key.
    async fn start(&self, size: usize) -> (String, String) {
        let body = json!({ "fileName": "film.mp4", "contentType": "video/mp4",
            "fileSize": size, "folder": "drive", "resumable": true });
        let (status, answer) = self
            .post("/api/storage/generate-upload-url", "u_1", body)
            .await;
        assert_eq!(status, 200, "{answer}");
        assert_eq!(answer["chunkSize"], PIECE_BYTES);
        assert!(answer["expiresAt"].as_u64() > Some(now_millis() + 6 * 86_400_000));
        assert_eq!(answer["bucket"], "private");
        let text = |key: &str| answer[key].as_str().expect("text").to_owned();
        (text("uploadToken"), text("fileKey"))
    }

    async fn piece(&self, token: &str, number: u16, bytes: impl Into<Body>) -> u16 {
        let path = format!("/api/storage/upload/{token}/parts/{number}");
        self.send("PUT", &path, "", bytes.into()).await.0
    }

    async fn status(&self, token: &str) -> (u16, Value) {
        let path = format!("/api/storage/upload/{token}");
        self.send("GET", &path, "", Body::empty()).await
    }

    async fn confirm(&self, token: &str, key: &str, user: &str) -> (u16, Value) {
        let body = json!({ "uploadToken": token, "fileKey": key });
        self.post("/api/storage/confirm-upload", user, body).await
    }
}

const PIECE: usize = 8 * 1024 * 1024;

#[tokio::test]
async fn an_interrupted_upload_goes_on_where_it_stopped() {
    let app = app();
    let (first, second, last) = (vec![1u8; PIECE], vec![2u8; PIECE], vec![3u8; 10]);
    let (token, key) = app.start(2 * PIECE + 10).await;
    assert_eq!(app.piece(&token, 1, first.clone()).await, 204);
    assert_eq!(app.piece(&token, 3, last.clone()).await, 204);

    // The connection drops halfway through a piece: nothing of it stays.
    let broken = futures_util::stream::iter([
        Ok(Bytes::from(second[..1000].to_vec())),
        Err(std::io::Error::other("the connection broke")),
    ]);
    assert_eq!(app.piece(&token, 2, Body::from_stream(broken)).await, 400);
    let (status, answer) = app.status(&token).await;
    assert_eq!(status, 200, "{answer}");
    assert_eq!(answer["uploadedParts"], json!([1, 3]));
    assert_eq!(answer["fileSize"], 2 * PIECE + 10);
    let (status, answer) = app.confirm(&token, &key, "u_1").await;
    assert_eq!((status, &answer["success"]), (409, &json!(false)));
    assert!(app.private.head(&key).await.expect("head").is_none());

    assert_eq!(app.piece(&token, 2, second.clone()).await, 204);
    // Someone else's token, or another key, confirms nothing.
    assert_eq!(app.confirm(&token, &key, "u_2").await.0, 400);
    assert_eq!(
        app.confirm(&token, "workspaces/org_1/x", "u_1").await.0,
        400
    );
    let (status, answer) = app.confirm(&token, &key, "u_1").await;
    assert_eq!(status, 200, "{answer}");
    assert_eq!(answer["file"]["fileSize"], 2 * PIECE + 10);
    assert_eq!(answer["file"]["mimeType"], "video/mp4");
    let stored = app.private.get(&key).await.expect("get").expect("stored");
    let whole = stored.bytes == [first, second, last].concat();
    assert!(whole, "the stored bytes differ");
    assert_eq!(
        stored.info.metadata.get("filename").map(String::as_str),
        Some("film.mp4")
    );

    // The answer got lost: asked again, it says the same.
    assert_eq!(app.confirm(&token, &key, "u_1").await.0, 200);
    let (status, answer) = app.status(&token).await;
    assert_eq!((status, &answer["uploadedParts"]), (200, &json!([1, 2, 3])));
    // But nothing more is written, and cancelling leaves the file.
    assert_eq!(app.piece(&token, 1, vec![9u8; PIECE]).await, 409);
    let path = format!("/api/storage/upload/{token}");
    let cancelled = app.send("DELETE", &path, "", Body::empty()).await;
    assert_eq!(cancelled.0, 204);
    assert!(app.private.head(&key).await.expect("head").is_some());
    assert_eq!(app.status(&token).await.0, 400);
}

#[tokio::test]
async fn the_declared_size_is_the_only_size() {
    let app = app();
    let (token, _) = app.start(PIECE + 10).await;
    for (number, length, expected) in [
        (1, PIECE + 1, 413),
        (1, 10, 400),
        (2, 11, 413),
        (2, 9, 400),
        (0, 10, 400),
        (3, 10, 400),
    ] {
        let bytes = Bytes::from(vec![0u8; length]);
        assert_eq!(
            app.piece(&token, number, bytes.clone()).await,
            expected,
            "piece {number} of {length}"
        );
        // Without a declared length, what arrives is counted.
        let chunks = futures_util::stream::iter([Ok::<_, std::io::Error>(bytes)]);
        assert_eq!(
            app.piece(&token, number, Body::from_stream(chunks)).await,
            expected,
            "piece {number} of {length}, undeclared"
        );
    }
    assert_eq!(app.status(&token).await.1["uploadedParts"], json!([]));
    // The single PUT doesn't take it either.
    let path = format!("/api/storage/upload/{token}");
    let whole = app.send("PUT", &path, "", Body::from(vec![0; 10])).await;
    assert_eq!(whole.0, 400);
    assert_eq!(app.piece("upl_unknown", 1, vec![0; 10]).await, 400);
    assert_eq!(app.status("upl_unknown").await.0, 400);
}

#[tokio::test]
async fn cancelled_and_forgotten_uploads_leave_nothing() {
    let app = app();
    let (cancelled, _) = app.start(10).await;
    assert_eq!(app.piece(&cancelled, 1, vec![0; 10]).await, 204);
    let path = format!("/api/storage/upload/{cancelled}");
    for _ in 0..2 {
        assert_eq!(app.send("DELETE", &path, "", Body::empty()).await.0, 204);
    }
    let store: &dyn DynFileStore = &*app.private;
    let left = || async {
        let multipart = store.multipart_dyn("workspaces/").expect("multipart");
        multipart.unfinished("workspaces/").await.expect("list")
    };
    assert_eq!(left().await, []);

    let (forgotten, _) = app.start(10).await;
    assert_eq!(app.piece(&forgotten, 1, vec![0; 10]).await, 204);
    let files = FileStores {
        private: Arc::clone(&app.private) as Arc<dyn DynFileStore>,
        public: None,
    };
    let sweep = || async { sweep_unfinished_uploads(&files).await.expect("sweep") };
    let kept = UploadSweep {
        kept: 1,
        ..UploadSweep::default()
    };
    app.private.age_uploads(7 * DAY_MS);
    assert_eq!(sweep().await, kept);
    app.private.age_uploads(DAY_MS);
    let dropped = UploadSweep {
        dropped: 1,
        ..UploadSweep::default()
    };
    assert_eq!(sweep().await, dropped);
    assert_eq!(left().await, []);
    assert_eq!(app.status(&forgotten).await.0, 400);
    assert_eq!(app.piece(&forgotten, 1, vec![0; 10]).await, 400);
}

/// A signed link downloads the file under its own name, and goes on where a
/// broken-off download stopped.
#[tokio::test]
async fn signed_downloads_resume() {
    let app = app();
    let key = "workspaces/org_1/chat/ch_1/files/1_a/film.mp4";
    app.private
        .put(
            key,
            b"0123456789".to_vec(),
            &PutOptions::content_type("video/mp4"),
        )
        .await
        .expect("put");
    let body = json!({ "files": [key], "ttlSeconds": 86400 });
    let (status, answer) = app.post("/api/storage/sign", "u_1", body).await;
    assert_eq!(status, 200, "{answer}");
    let url = answer["data"][key]["url"].as_str().expect("a url");
    let path = url.split_once("app.example").expect("the host").1;
    let get = |range: Option<&'static str>, tag: Option<String>| {
        let mut request =
            Request::get(format!("{path}&download=1&name=Caf%C3%A9.mp4")).header("host", "a");
        if let Some(range) = range {
            request = request.header("range", range);
        }
        if let Some(tag) = tag {
            request = request.header("if-range", tag);
        }
        let request = request.body(Body::empty()).expect("request");
        let router = app.router.clone();
        async move {
            let response = router.oneshot(request).await.expect("answer");
            let status = response.status().as_u16();
            let headers = response.headers().clone();
            let bytes = response.into_body().collect().await.expect("body");
            (status, headers, bytes.to_bytes().to_vec())
        }
    };
    let (status, headers, bytes) = get(None, None).await;
    assert_eq!((status, bytes), (200, b"0123456789".to_vec()));
    assert_eq!(
        headers["content-disposition"],
        "attachment; filename=\"Caf_.mp4\"; filename*=UTF-8''Caf%C3%A9.mp4"
    );
    let tag = headers["etag"].to_str().expect("text").to_owned();
    let (status, headers, bytes) = get(Some("bytes=6-"), Some(tag)).await;
    assert_eq!((status, bytes), (206, b"6789".to_vec()));
    assert_eq!(headers["content-range"], "bytes 6-9/10");
    let (status, _, bytes) = get(Some("bytes=6-"), Some("\"older\"".to_owned())).await;
    assert_eq!((status, bytes.len()), (200, 10));
}
