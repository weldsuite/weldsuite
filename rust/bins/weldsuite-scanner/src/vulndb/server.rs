//! `vulndb serve`: the HTTP API of [`weldsuite_merge_scan::vulndb`].
//!
//! - `GET /v1/health`: `{ "ok": true }`, no auth (probes).
//! - `GET /v1/status`: a `Status`.
//! - `POST /v1/match`: a `MatchRequest` in, a `MatchResponse` out; 503 while
//!   there is no snapshot.
//! - `POST /v1/import`: an air-gapped bundle as the body, streamed to disk,
//!   verified and made live; the answer is `{ "version": … }`.
//!
//! Every route but health needs `Authorization: Bearer <MERGE_VULNDB_TOKEN>`
//! when the install sets one. `/v1/import` replaces the whole database, so
//! it also refuses to run when no token is set.
//!
//! Errors are `{ "error": { "code", "message" } }`.

use std::path::Path;
use std::sync::Arc;

use axum::Router;
use axum::body::{Body, Bytes};
use axum::extract::{DefaultBodyLimit, Request, State};
use axum::http::{StatusCode, header};
use axum::middleware::{self, Next};
use axum::response::{IntoResponse, Response};
use axum::routing::{get, post};
use futures_util::StreamExt as _;
use serde_json::json;
use tokio::io::AsyncWriteExt as _;
use weldsuite_merge_scan::vulndb::{MatchRequest, routes};

use super::bundle;
use super::matcher::MatchError;
use super::state::Shared;
use super::util;

/// The largest match request body: 200,000 purls at 1,000 characters is the
/// theoretical maximum; real ones are a tenth of that.
const MAX_MATCH_BODY: usize = 64 << 20;

struct HttpError {
    status: StatusCode,
    code: &'static str,
    message: String,
}

impl HttpError {
    fn with_status(status: StatusCode, code: &'static str, message: impl Into<String>) -> Self {
        Self {
            status,
            code,
            message: message.into(),
        }
    }
}

impl IntoResponse for HttpError {
    fn into_response(self) -> Response {
        (
            self.status,
            axum::Json(json!({ "error": { "code": self.code, "message": self.message } })),
        )
            .into_response()
    }
}

impl From<MatchError> for HttpError {
    fn from(error: MatchError) -> Self {
        match error {
            MatchError::NoData => Self::with_status(
                StatusCode::SERVICE_UNAVAILABLE,
                "no_data",
                "the vulnerability database has no snapshot yet (the first refresh or import has not finished)",
            ),
            MatchError::TooLarge(message) => {
                Self::with_status(StatusCode::PAYLOAD_TOO_LARGE, "too_large", message)
            }
            MatchError::Invalid(message) => {
                Self::with_status(StatusCode::BAD_REQUEST, "invalid_request", message)
            }
            MatchError::Failed(message) => {
                tracing::error!(%message, "match failed");
                Self::with_status(
                    StatusCode::INTERNAL_SERVER_ERROR,
                    "match_failed",
                    "the match failed",
                )
            }
        }
    }
}

/// Compares in time that does not depend on where the strings differ.
pub(super) fn tokens_equal(a: &[u8], b: &[u8]) -> bool {
    let mut diff = u8::from(a.len() != b.len());
    for (index, byte) in a.iter().enumerate() {
        diff |= byte ^ b.get(index).copied().unwrap_or(0);
    }
    diff == 0
}

async fn auth(State(shared): State<Arc<Shared>>, request: Request, next: Next) -> Response {
    if let Some(token) = &shared.cfg.token {
        let given = request
            .headers()
            .get(header::AUTHORIZATION)
            .and_then(|v| v.to_str().ok())
            .and_then(|v| v.strip_prefix("Bearer "))
            .unwrap_or("");
        if !tokens_equal(given.as_bytes(), token.as_bytes()) {
            return HttpError::with_status(
                StatusCode::UNAUTHORIZED,
                "unauthorized",
                "a bearer token is required",
            )
            .into_response();
        }
    }
    next.run(request).await
}

pub(super) fn router(shared: Arc<Shared>) -> Router {
    let protected = Router::new()
        .route(routes::STATUS, get(status))
        .route(
            routes::MATCH,
            post(match_handler).layer(DefaultBodyLimit::max(MAX_MATCH_BODY)),
        )
        .route(
            routes::IMPORT,
            post(import_handler).layer(DefaultBodyLimit::disable()),
        )
        .route_layer(middleware::from_fn_with_state(Arc::clone(&shared), auth));
    Router::new()
        .route(
            routes::HEALTH,
            get(|| async { axum::Json(json!({ "ok": true })) }),
        )
        .merge(protected)
        .with_state(shared)
}

async fn status(State(shared): State<Arc<Shared>>) -> impl IntoResponse {
    axum::Json(shared.status())
}

async fn match_handler(
    State(shared): State<Arc<Shared>>,
    body: Bytes,
) -> Result<Response, HttpError> {
    let request: MatchRequest = serde_json::from_slice(&body).map_err(|e| {
        HttpError::with_status(
            StatusCode::BAD_REQUEST,
            "invalid_request",
            format!("the body is not a match request: {e}"),
        )
    })?;
    let snapshot = shared.current().ok_or(MatchError::NoData)?;
    let response = shared.matcher.execute(&snapshot, &request).await?;
    Ok(axum::Json(response).into_response())
}

/// Why an import failed.
pub(super) enum ImportError {
    /// The bundle is not acceptable.
    Invalid(String),
    /// It is, but could not go live (the smoke match, the disk).
    Failed(String),
}

/// Verifies the bundle at `path` and makes it live. Takes the write lock.
pub(super) async fn import_file(shared: &Shared, path: &Path) -> Result<String, ImportError> {
    let _guard = shared.write_lock.lock().await;
    let staging = shared.store.new_staging().map_err(ImportError::Failed)?;
    let bundle_path = path.to_path_buf();
    let unpack_into = staging.clone();
    let max = shared.cfg.max_import_bytes;
    let manifest =
        tokio::task::spawn_blocking(move || bundle::unpack(&bundle_path, &unpack_into, max))
            .await
            .map_err(|e| ImportError::Failed(e.to_string()))?;
    let manifest = match manifest {
        Ok(manifest) => manifest,
        Err(error) => {
            let _ = std::fs::remove_dir_all(&staging);
            return Err(ImportError::Invalid(error));
        }
    };
    // The same version again: switch to it when it is the same data.
    if shared.store.has_version(&manifest.version) {
        let _ = std::fs::remove_dir_all(&staging);
        let existing = shared
            .store
            .load(&manifest.version)
            .map_err(ImportError::Failed)?;
        if existing.manifest.content_key() != manifest.content_key() {
            return Err(ImportError::Invalid(format!(
                "snapshot {} exists here with different content",
                manifest.version
            )));
        }
        if shared
            .current()
            .is_some_and(|c| c.version() == manifest.version)
        {
            return Ok(manifest.version);
        }
        shared
            .store
            .switch(&manifest.version)
            .map_err(ImportError::Failed)?;
        shared.set_current(existing);
        return Ok(manifest.version);
    }
    let version = manifest.version.clone();
    shared
        .activate(staging.clone(), manifest)
        .await
        .map_err(|e| {
            let _ = std::fs::remove_dir_all(&staging);
            ImportError::Failed(e)
        })?;
    Ok(version)
}

async fn import_handler(
    State(shared): State<Arc<Shared>>,
    body: Body,
) -> Result<Response, HttpError> {
    if shared.cfg.token.is_none() {
        return Err(HttpError::with_status(
            StatusCode::FORBIDDEN,
            "import_needs_token",
            "importing replaces the database: set MERGE_VULNDB_TOKEN first",
        ));
    }
    let received = shared
        .store
        .staging_root()
        .join(format!("{}.tar.gz", util::unique_name("import")));
    let result = receive_and_import(&shared, body, &received).await;
    let _ = tokio::fs::remove_file(&received).await;
    result
}

async fn receive_and_import(
    shared: &Shared,
    body: Body,
    received: &Path,
) -> Result<Response, HttpError> {
    let mut file = tokio::fs::File::create(received).await.map_err(|e| {
        HttpError::with_status(
            StatusCode::INTERNAL_SERVER_ERROR,
            "import_failed",
            format!("create the upload file: {e}"),
        )
    })?;
    let mut stream = body.into_data_stream();
    let mut total = 0_u64;
    while let Some(chunk) = stream.next().await {
        let chunk = chunk.map_err(|e| {
            HttpError::with_status(
                StatusCode::BAD_REQUEST,
                "invalid_request",
                format!("reading the body: {e}"),
            )
        })?;
        total += chunk.len() as u64;
        if total > shared.cfg.max_import_bytes {
            return Err(HttpError::with_status(
                StatusCode::PAYLOAD_TOO_LARGE,
                "too_large",
                format!(
                    "a bundle may be at most {} bytes",
                    shared.cfg.max_import_bytes
                ),
            ));
        }
        file.write_all(&chunk).await.map_err(|e| {
            HttpError::with_status(
                StatusCode::INTERNAL_SERVER_ERROR,
                "import_failed",
                format!("write the upload file: {e}"),
            )
        })?;
    }
    file.flush().await.map_err(|e| {
        HttpError::with_status(
            StatusCode::INTERNAL_SERVER_ERROR,
            "import_failed",
            e.to_string(),
        )
    })?;
    drop(file);
    match import_file(shared, received).await {
        Ok(version) => Ok(axum::Json(json!({ "version": version })).into_response()),
        Err(ImportError::Invalid(message)) => Err(HttpError::with_status(
            StatusCode::BAD_REQUEST,
            "invalid_bundle",
            message,
        )),
        Err(ImportError::Failed(message)) => {
            tracing::error!(%message, "import failed");
            Err(HttpError::with_status(
                StatusCode::UNPROCESSABLE_ENTITY,
                "import_failed",
                message,
            ))
        }
    }
}

#[cfg(test)]
mod tests {
    use std::collections::HashMap;

    use axum::body::to_bytes;
    use axum::http::Request;
    use tower::ServiceExt as _;
    use weldsuite_merge_scan::vulndb::Status;

    use super::*;
    use crate::vulndb::config::Config;
    use crate::vulndb::store::{FileEntry, Manifest, Snapshot};
    use crate::vulndb::util::TestDir;

    fn shared(dir: &Path, token: Option<&str>) -> Arc<Shared> {
        let mut vars: HashMap<String, String> = HashMap::new();
        vars.insert(
            "MERGE_VULNDB_DATA_DIR".to_owned(),
            dir.display().to_string(),
        );
        if let Some(token) = token {
            vars.insert("MERGE_VULNDB_TOKEN".to_owned(), token.to_owned());
        }
        let cfg = Config::from_lookup(|name| vars.get(name).cloned()).expect("config");
        Shared::open(cfg).expect("shared")
    }

    async fn call(
        app: &Router,
        method: &str,
        uri: &str,
        token: Option<&str>,
        body: Body,
    ) -> (StatusCode, serde_json::Value) {
        let mut request = Request::builder().method(method).uri(uri);
        if let Some(token) = token {
            request = request.header("authorization", format!("Bearer {token}"));
        }
        let response = app
            .clone()
            .oneshot(request.body(body).expect("request"))
            .await
            .expect("response");
        let status = response.status();
        let bytes = to_bytes(response.into_body(), 1 << 20).await.expect("body");
        (
            status,
            serde_json::from_slice(&bytes).unwrap_or(serde_json::Value::Null),
        )
    }

    #[test]
    fn token_comparison() {
        assert!(tokens_equal(b"secret", b"secret"));
        assert!(!tokens_equal(b"secret", b"secreT"));
        assert!(!tokens_equal(b"secret", b"secre"));
        assert!(!tokens_equal(b"", b"secret"));
    }

    #[tokio::test]
    async fn health_is_open_and_the_rest_needs_the_token() {
        let dir = TestDir::new();
        let app = router(shared(&dir.0, Some("t0ken")));
        assert_eq!(
            call(&app, "GET", routes::HEALTH, None, Body::empty())
                .await
                .0,
            StatusCode::OK
        );
        assert_eq!(
            call(&app, "GET", routes::STATUS, None, Body::empty())
                .await
                .0,
            StatusCode::UNAUTHORIZED
        );
        assert_eq!(
            call(&app, "GET", routes::STATUS, Some("wrong"), Body::empty())
                .await
                .0,
            StatusCode::UNAUTHORIZED
        );
        let (status, body) = call(&app, "GET", routes::STATUS, Some("t0ken"), Body::empty()).await;
        assert_eq!(status, StatusCode::OK);
        let parsed: Status = serde_json::from_value(body).expect("status");
        assert!(parsed.version.is_none());
        assert_eq!(parsed.sources.len(), 0);
    }

    #[tokio::test]
    async fn without_a_token_status_and_match_are_open() {
        let dir = TestDir::new();
        let app = router(shared(&dir.0, None));
        assert_eq!(
            call(&app, "GET", routes::STATUS, None, Body::empty())
                .await
                .0,
            StatusCode::OK
        );
    }

    #[tokio::test]
    async fn match_answers_503_before_the_first_snapshot() {
        let dir = TestDir::new();
        let app = router(shared(&dir.0, None));
        let body = Body::from(r#"{"sboms":[{"id":"a","purls":["pkg:npm/lodash@4.17.20"]}]}"#);
        let (status, body) = call(&app, "POST", routes::MATCH, None, body).await;
        assert_eq!(status, StatusCode::SERVICE_UNAVAILABLE);
        assert_eq!(body["error"]["code"], "no_data");
    }

    #[tokio::test]
    async fn match_rejects_a_bad_body() {
        let dir = TestDir::new();
        let app = router(shared(&dir.0, None));
        let (status, body) = call(&app, "POST", routes::MATCH, None, Body::from("{nope")).await;
        assert_eq!(status, StatusCode::BAD_REQUEST);
        assert_eq!(body["error"]["code"], "invalid_request");
    }

    #[tokio::test]
    async fn import_needs_a_token_to_be_configured() {
        let dir = TestDir::new();
        let app = router(shared(&dir.0, None));
        let (status, body) = call(&app, "POST", routes::IMPORT, None, Body::from("x")).await;
        assert_eq!(status, StatusCode::FORBIDDEN);
        assert_eq!(body["error"]["code"], "import_needs_token");
    }

    #[tokio::test]
    async fn a_bad_bundle_is_a_400_and_leaves_nothing_behind() {
        let dir = TestDir::new();
        let app = router(shared(&dir.0, Some("t")));
        let (status, body) = call(
            &app,
            "POST",
            routes::IMPORT,
            Some("t"),
            Body::from("this is not a bundle"),
        )
        .await;
        assert_eq!(status, StatusCode::BAD_REQUEST);
        assert_eq!(body["error"]["code"], "invalid_bundle");
        let leftovers = std::fs::read_dir(dir.0.join("staging"))
            .expect("staging")
            .count();
        assert_eq!(leftovers, 0);
    }

    /// Commits a one-database snapshot straight into the store.
    fn commit_snapshot(shared: &Shared, version: &str) -> Arc<Snapshot> {
        let staging = shared.store.new_staging().expect("staging");
        let rel = crate::vulndb::store::osv_zip_path("crates.io");
        let bytes = version.as_bytes();
        let full = staging.join(&rel);
        std::fs::create_dir_all(full.parent().expect("parent")).expect("dirs");
        std::fs::write(&full, bytes).expect("write");
        let mut digests = crate::vulndb::util::Digests::new();
        digests.update(bytes);
        let manifest = Manifest {
            format: crate::vulndb::store::FORMAT,
            version: version.to_owned(),
            created_at: "2026-12-05T00:00:00Z".to_owned(),
            ecosystems: vec!["crates.io".to_owned()],
            sources: Vec::new(),
            files: vec![FileEntry {
                path: rel,
                size: bytes.len() as u64,
                sha256: digests.finish().sha256,
                upstream_md5: None,
            }],
            licence_bundle: None,
        };
        shared.store.commit(&staging, &manifest).expect("commit")
    }

    /// A rollback: importing a bundle of the snapshot that is already on disk
    /// (not the live one) switches the files and the live snapshot together.
    #[tokio::test]
    async fn re_importing_a_stored_snapshot_makes_it_live() {
        let dir = TestDir::new();
        let shared = shared(&dir.0, Some("t"));
        let first = commit_snapshot(&shared, "v1");
        let second = commit_snapshot(&shared, "v2");
        shared.store.switch("v1").expect("switch");
        shared.store.switch("v2").expect("switch");
        shared.set_current(Arc::clone(&second));
        assert_eq!(shared.current().expect("live").version(), "v2");

        let bundle = dir.0.join("rollback.tar.gz");
        crate::vulndb::bundle::export(&first, &bundle).expect("export");
        let version = import_file(&shared, &bundle)
            .await
            .unwrap_or_else(|_| panic!("import"));

        assert_eq!(version, "v1");
        assert_eq!(shared.current().expect("live").version(), "v1");
        assert_eq!(shared.status().version.as_deref(), Some("v1"));
        let on_disk = std::fs::read_to_string(dir.0.join("current")).expect("current");
        assert_eq!(on_disk.trim(), "v1");
    }
}
