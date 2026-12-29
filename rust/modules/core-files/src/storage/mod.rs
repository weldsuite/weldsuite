//! `/api/storage` (`apps/workers/app-api/src/routes/storage/index.ts`): the
//! upload broker, the files cookie and signed URLs, the private-object read,
//! and the move of old private files out of the public bucket.
//!
//! Two routers, as the worker mounts two:
//!
//! - [`storage_router`], behind the session and tenant database like every
//!   `/api` route: `POST /generate-upload-url`, `POST /confirm-upload`,
//!   `GET /usage`, `POST|DELETE /access`, `POST /sign`, `POST /migrate-private`.
//! - [`storage_public_router`], before any authentication, at its full
//!   paths: `PUT /api/storage/upload/:token` (the token is the credential),
//!   the pieces, status and cancelling of a resumable upload ([`resumable`]),
//!   `GET /api/storage/private/*` (a files cookie, a session token or a
//!   signed URL for the key's workspace, whose holder may open the photo or
//!   Drive file) and the local-dev-only `GET /api/storage/public/*`.
//!
//! Upload tokens live in the cache port (`WORKSPACE_CACHE` in TypeScript),
//! ten minutes (a resumable one seven days), as the same JSON. Uploads go to the private bucket unless
//! they are public (avatars and logos always are).

mod links_layer;
mod migrate;
mod resumable;
mod signing;
mod upload;

use std::sync::Arc;

use axum::Router;
use axum::body::{Body, Bytes};
use axum::extract::{DefaultBodyLimit, FromRequestParts, OriginalUri, Path, State};
use axum::response::{IntoResponse, Response};
use axum::routing::{get, post, put};
use http::header::{
    ACCEPT_RANGES, AUTHORIZATION, CACHE_CONTROL, CONTENT_DISPOSITION, CONTENT_LENGTH,
    CONTENT_SECURITY_POLICY, CONTENT_TYPE, COOKIE, ETAG, IF_NONE_MATCH, SET_COOKIE,
    X_CONTENT_TYPE_OPTIONS,
};
use http::request::Parts;
use http::{HeaderMap, HeaderValue, StatusCode};
use http_body_util::BodyExt;
use sea_orm::{ColumnTrait, EntityTrait, PaginatorTrait, QueryFilter};
use serde_json::{Map, Value, json};
use weldsuite_auth::SessionVerifier;
use weldsuite_catalogs::entity_events::FILE_UPDATED;
use weldsuite_catalogs::permission_keys::FILES_READ;
use weldsuite_core_domain::storage_quota::{self, NewUpload};
use weldsuite_kit::validation::{Number, Presence, Text};
use weldsuite_kit::{ApiError, RequestEnv, generate_id, object_response, requested_range};
use weldsuite_permissions::{PermissionGate, PermissionQueries};
use weldsuite_ports::{
    CacheExt, DynCache, DynFileStore, DynJobs, FileStores, KeyAccess, ObjectInfo, PutOptions,
    RequestCache, SplitStore, StorageBuckets, key_access, open_requested,
};
use weldsuite_record_access::stored::StoredObjects;
use weldsuite_schema::master::workspaces;

pub use links_layer::{FileLinkSigner, sign_file_links};
pub use resumable::{UploadSweep, sweep_unfinished_uploads};

use crate::files::resolve_stored_content;
use crate::{
    Caller, CoreFilesState, LinkWorkspaces, json_response, private_object_url, query_param,
    request_origin, validate, workspace_of_key,
};
use signing::{
    FILES_COOKIE, Holder, cookie_values, files_cookie_path, now_seconds, sign_files_cookie,
    sign_private_object_url, verify_files_cookie, verify_private_object_signature,
};
use upload::{
    MAX_UPLOAD_BYTES, PendingUpload, UPLOAD_RESERVED_FOR, UPLOAD_TOKEN_PREFIX, UPLOAD_TOKEN_TTL,
    generate_upload_token, is_always_public, now_millis, read_upload_request,
};
pub(crate) use upload::{UploadRequest, build_upload_key};

/// `PRIVATE_OBJECT_PATH`: where private objects are served.
pub(crate) const PRIVATE_OBJECT_PATH: &str = "/api/storage/private/";

const PUBLIC_OBJECT_PATH: &str = "/api/storage/public/";

/// What only the storage routes need from the deployment.
#[derive(Clone, Default)]
pub struct StorageState {
    /// Where upload tokens live (Valkey; in-process without one).
    pub cache: Option<Arc<dyn DynCache>>,
    /// Session tokens, for a private read with a bearer header.
    pub verifier: Option<Arc<SessionVerifier>>,
    /// `STORAGE_SIGNING_KEY`: files cookies and signed URLs.
    pub signing_key: Option<Arc<str>>,
    /// `ENVIRONMENT`: `production` refuses private uploads without the
    /// private bucket; `development` opens the local public read.
    pub environment: Arc<str>,
    /// Starts the 30-day purge of a trashed file.
    pub jobs: Option<Arc<dyn DynJobs>>,
    /// `S3_PUBLIC_VIA_SERVER`: serve the public bucket's objects at
    /// `/api/storage/public/<key>` to anyone, for an object store with no
    /// public endpoint of its own (the one a self-hosted chart bundles).
    /// Off, that route answers only local development, as in TypeScript.
    pub serve_public_objects: bool,
    /// Opens the workspace of a key, to check who may read its photos and
    /// Drive files by link. Without it no such link opens.
    pub workspaces: Option<LinkWorkspaces>,
}

impl std::fmt::Debug for StorageState {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("StorageState")
            .field("cache", &self.cache.is_some())
            .field("verifier", &self.verifier.is_some())
            .field("signing_key", &self.signing_key.is_some())
            .field("environment", &self.environment)
            .field("jobs", &self.jobs.is_some())
            .field("serve_public_objects", &self.serve_public_objects)
            .field("workspaces", &self.workspaces.is_some())
            .finish()
    }
}

/// `/api/storage`, to nest under `/api` behind the session, tenant
/// database, licence and flag layers. No `requirePermission` on the broker
/// itself: it serves avatars, drive files, attachments and receipts alike,
/// and every key it hands out sits under the caller's own workspace.
pub fn storage_router<S, Q>(state: CoreFilesState, gate: &Arc<PermissionGate<Q>>) -> Router<S>
where
    S: Clone + Send + Sync + 'static,
    Q: PermissionQueries + 'static,
{
    Router::new()
        .route("/generate-upload-url", post(generate_upload_url))
        .route("/confirm-upload", post(confirm_upload))
        .route(
            "/usage",
            get(usage).route_layer(gate.require([FILES_READ.to_owned()])),
        )
        .route("/access", post(grant_access).delete(revoke_access))
        .route("/sign", post(sign))
        .route(
            "/migrate-private",
            post(migrate_private).route_layer(gate.require(["settings:general:update".to_owned()])),
        )
        .with_state(state)
}

/// The storage routes that run before authentication, at their full paths
/// (`/api/storage/upload/:token`, `/api/storage/private/*`,
/// `/api/storage/public/*`), to merge into the root router.
pub fn storage_public_router<S>(state: CoreFilesState) -> Router<S>
where
    S: Clone + Send + Sync + 'static,
{
    Router::new()
        .route(
            "/api/storage/upload/{token}",
            put(upload_object)
                .get(resumable::status)
                .delete(resumable::cancel)
                .layer(DefaultBodyLimit::disable()),
        )
        .route(
            "/api/storage/upload/{token}/parts/{number}",
            put(resumable::put_piece).layer(DefaultBodyLimit::disable()),
        )
        .route("/api/storage/private/", get(private_object))
        .route("/api/storage/private/{*key}", get(private_object))
        .route("/api/storage/public/", get(public_object))
        .route("/api/storage/public/{*key}", get(public_object))
        .with_state(state)
}

// ── What a request brings ──────────────────────────────────────────────────

/// What conformance builds put on a request (the test's env, buckets, KV
/// and session key); absent in a deployment, where the state's are used.
#[derive(Clone, Default)]
pub(crate) struct Overrides {
    env: Option<RequestEnv>,
    buckets: Option<StorageBuckets>,
    cache: Option<RequestCache>,
    verifier: Option<Arc<SessionVerifier>>,
}

impl Overrides {
    pub(crate) fn from_parts(parts: &Parts) -> Self {
        let extensions = &parts.extensions;
        Self {
            env: extensions.get::<RequestEnv>().cloned(),
            buckets: extensions
                .get::<StorageBuckets>()
                .cloned()
                .or_else(|| extensions.get::<FileStores>().cloned().map(Into::into)),
            cache: extensions.get::<RequestCache>().cloned(),
            verifier: extensions.get::<Arc<SessionVerifier>>().cloned(),
        }
    }

    fn env(&self, name: &str) -> Option<&str> {
        self.env.as_ref().and_then(|env| env.get(name))
    }

    /// `c.env.ENVIRONMENT`.
    fn environment<'a>(&'a self, state: &'a CoreFilesState) -> &'a str {
        self.env("ENVIRONMENT")
            .unwrap_or(&state.storage.environment)
    }

    /// `c.env.STORAGE_SIGNING_KEY`, when set.
    pub(crate) fn signing_key(&self, state: &CoreFilesState) -> Option<String> {
        self.env("STORAGE_SIGNING_KEY")
            .map(str::to_owned)
            .or_else(|| state.storage.signing_key.as_deref().map(str::to_owned))
            .filter(|key| !key.is_empty())
    }

    /// `c.env.STORAGE` and `c.env.PRIVATE_STORAGE`, each when bound.
    fn buckets(&self, state: &CoreFilesState) -> StorageBuckets {
        self.buckets
            .clone()
            .or_else(|| state.files.clone().map(Into::into))
            .unwrap_or_default()
    }

    /// `bucketFor(env, name)`.
    fn bucket(&self, state: &CoreFilesState, name: &str) -> Option<Arc<dyn DynFileStore>> {
        let buckets = self.buckets(state);
        if name == "private" {
            buckets.private
        } else {
            buckets.public
        }
    }

    /// `c.env.WORKSPACE_CACHE`.
    pub(crate) fn cache(&self, state: &CoreFilesState) -> Option<Arc<dyn DynCache>> {
        self.cache
            .as_ref()
            .map(|RequestCache(cache)| Arc::clone(cache))
            .or_else(|| state.storage.cache.clone())
    }

    fn verifier(&self, state: &CoreFilesState) -> Option<Arc<SessionVerifier>> {
        self.verifier
            .clone()
            .or_else(|| state.storage.verifier.clone())
    }

    /// `c.env.R2_PUBLIC_URL`.
    fn public_files_url(&self, state: &CoreFilesState) -> Option<String> {
        self.env("R2_PUBLIC_URL")
            .map(str::to_owned)
            .or_else(|| state.public_files_url.as_deref().map(str::to_owned))
            .filter(|url| !url.is_empty())
    }
}

/// A request to a public route: its origin and what it brings.
pub(crate) struct Visitor {
    origin: String,
    overrides: Overrides,
}

impl<S: Send + Sync> FromRequestParts<S> for Visitor {
    type Rejection = ApiError;

    fn from_request_parts(
        parts: &mut Parts,
        _state: &S,
    ) -> impl Future<Output = Result<Self, Self::Rejection>> + Send {
        std::future::ready(Ok(Self {
            origin: request_origin(&parts.headers),
            overrides: Overrides::from_parts(parts),
        }))
    }
}

/// `c.json({ error: message }, status)`: the broker's own error shape.
fn plain_error(status: StatusCode, message: &str) -> Response {
    json_response(status, json!({ "error": message }))
}

/// `c.json({ success: false, error: message }, status)`.
fn unsuccessful(status: StatusCode, message: &str) -> Response {
    json_response(status, json!({ "success": false, "error": message }))
}

/// `c.json({ error: { code: 'NOT_FOUND', message: 'File not found' } }, 404)`.
fn file_not_found() -> Response {
    ApiError::new(StatusCode::NOT_FOUND, "NOT_FOUND", "File not found").into_response()
}

fn header_value(text: &str) -> HeaderValue {
    HeaderValue::from_bytes(text.as_bytes()).unwrap_or_else(|_| HeaderValue::from_static(""))
}

async fn read_pending(
    cache: &Arc<dyn DynCache>,
    token: &str,
) -> Result<Option<PendingUpload>, Box<Response>> {
    cache
        .get_json(&format!("{UPLOAD_TOKEN_PREFIX}{token}"))
        .await
        .map_err(|error| {
            tracing::error!(%error, "storage: reading an upload token failed");
            Box::new(ApiError::internal().into_response())
        })
}

async fn write_pending(
    cache: &Arc<dyn DynCache>,
    token: &str,
    pending: &PendingUpload,
    ttl: std::time::Duration,
) -> Result<(), weldsuite_ports::PortError> {
    cache
        .put_json(&format!("{UPLOAD_TOKEN_PREFIX}{token}"), pending, Some(ttl))
        .await
}

// ── POST /generate-upload-url ──────────────────────────────────────────────

async fn generate_upload_url(
    State(state): State<CoreFilesState>,
    caller: Caller,
    headers: HeaderMap,
    body: Bytes,
) -> Response {
    let input = match validate(&headers, &body, read_upload_request) {
        Ok(input) => input,
        Err(fail) => return crate::answer(Err(fail), ""),
    };
    let Some(user_id) = caller.user_id.clone() else {
        return ApiError::unauthorized().into_response();
    };
    // R2 keys stay under the Clerk org id (workspace-id plan, phase 3).
    let Some(org_id) = caller.clerk_org_id.clone() else {
        return ApiError::org_required().into_response();
    };
    let overrides = &caller.storage;
    let Some(bucket) = choose_upload_bucket(overrides, &state, &input) else {
        return ApiError::unavailable("Private storage is not configured").into_response();
    };
    let Some(cache) = overrides.cache(&state) else {
        tracing::error!("storage: no cache for upload tokens");
        return ApiError::internal()
            .with_message("Failed to generate upload URL")
            .into_response();
    };
    let token = generate_upload_token();
    let (file_key, create_only) = build_upload_key(&org_id, &input);
    // The size is declared here and can't change, so this is where a full
    // workspace is told, before a byte is sent.
    let upload = NewUpload {
        key: &file_key,
        file_name: &input.file_name,
        content_type: &input.content_type,
        user_id: &user_id,
        bytes: input.file_size,
        valid_for: if input.resumable {
            resumable::RESUMABLE_TTL
        } else {
            UPLOAD_RESERVED_FOR
        },
    };
    let reservation = match caller.reserve_storage(&state, upload).await {
        Ok(reservation) => reservation,
        Err(full) => return full.error().into_response(),
    };
    let pending = PendingUpload {
        file_key: file_key.clone(),
        content_type: input.content_type.clone(),
        file_name: input.file_name.clone(),
        file_size: input.file_size,
        is_public: bucket == "public",
        bucket: Some(bucket.to_owned()),
        user_id,
        created_at: now_millis(),
        create_only: Some(create_only),
        uploaded: Some(false),
        uploaded_at: None,
        multipart: None,
        reservation: reservation.clone(),
    };
    let mut answer = json!({
        "success": true,
        "uploadUrl": format!("{}/api/storage/upload/{token}", caller.origin),
        "uploadToken": token,
        "fileKey": file_key,
        "bucket": bucket,
    });
    let begun = if input.resumable {
        match overrides.bucket(&state, bucket) {
            Some(store) => resumable::begin(&*store, &cache, &token, pending).await,
            None => Err(weldsuite_ports::PortError::backend(
                "storage is not configured",
            )),
        }
    } else {
        write_pending(&cache, &token, &pending, UPLOAD_TOKEN_TTL)
            .await
            .map(|()| None)
    };
    match begun {
        Ok(Some((chunk_size, expires_at))) => {
            answer["chunkSize"] = json!(chunk_size);
            answer["expiresAt"] = json!(expires_at);
        }
        Ok(None) => {}
        Err(error) => {
            tracing::error!(%error, "storage: generate-upload-url failed");
            if let Some(reservation) = &reservation {
                storage_quota::release(Some(&cache), reservation).await;
            }
            return ApiError::internal()
                .with_message("Failed to generate upload URL")
                .into_response();
        }
    }
    json_response(StatusCode::OK, answer)
}

/// `chooseUploadBucket`: public uploads (and avatars, logos) to the public
/// bucket; private ones to the private bucket, refused in production
/// without it and put in the public one elsewhere.
fn choose_upload_bucket(
    overrides: &Overrides,
    state: &CoreFilesState,
    input: &upload::UploadRequest,
) -> Option<&'static str> {
    let always_public = input.entity_type.as_deref().is_some_and(is_always_public);
    if input.is_public || always_public {
        return Some("public");
    }
    if overrides.buckets(state).private.is_some() {
        return Some("private");
    }
    if overrides.environment(state) == "production" {
        return None;
    }
    tracing::warn!("storage: no private bucket; a private upload goes to the public bucket");
    Some("public")
}

// ── GET /usage ─────────────────────────────────────────────────────────────

/// What the workspace uses of its storage, mail and files together, and what
/// its plan gives it (`limitBytes` null: no limit).
async fn usage(State(state): State<CoreFilesState>, caller: Caller) -> Response {
    let Some(master) = caller.master(&state) else {
        tracing::error!("storage: no master database to read the plan from");
        return ApiError::internal().into_response();
    };
    let cache = caller.cache(&state);
    match storage_quota::storage_usage(caller.storage_context(&master, cache.as_ref())).await {
        Ok(usage) => weldsuite_kit::Data(usage.json()).into_response(),
        Err(error) => {
            tracing::error!(%error, "storage: adding up the used storage failed");
            ApiError::internal().into_response()
        }
    }
}

// ── PUT /api/storage/upload/:token ─────────────────────────────────────────

/// What the body turned out to be.
enum ExactBody {
    Bytes(Vec<u8>),
    TooLarge,
    SizeMismatch,
}

/// `checkDeclaredLength`: why a `Content-Length` rules the body out, if it
/// does.
fn check_declared_length(header: Option<&str>, expected: u64) -> Option<ExactBody> {
    let header = header?;
    let declared = weldsuite_kit::validation::js_number(header);
    if !declared.is_finite() || declared.fract() != 0.0 || declared < 0.0 {
        return Some(ExactBody::SizeMismatch);
    }
    #[allow(clippy::cast_precision_loss)] // sizes are below 2^53
    let expected_f = expected as f64;
    if declared > expected_f {
        return Some(ExactBody::TooLarge);
    }
    (declared < expected_f).then_some(ExactBody::SizeMismatch)
}

/// `readBodyOfExactSize`: a body of exactly `expected` bytes, cut off as
/// soon as it passes that.
async fn read_exact_body(
    headers: &HeaderMap,
    body: Body,
    expected: u64,
) -> Result<ExactBody, axum::Error> {
    let declared = headers.get(CONTENT_LENGTH).and_then(|v| v.to_str().ok());
    if let Some(refusal) = check_declared_length(declared, expected) {
        return Ok(refusal);
    }
    let limit = usize::try_from(expected).unwrap_or(usize::MAX);
    let mut bytes = Vec::with_capacity(limit);
    let mut body = body;
    while let Some(frame) = body.frame().await {
        let Ok(data) = frame?.into_data() else {
            continue;
        };
        if bytes.len() + data.len() > limit {
            return Ok(ExactBody::TooLarge);
        }
        bytes.extend_from_slice(&data);
    }
    if bytes.len() == limit {
        Ok(ExactBody::Bytes(bytes))
    } else {
        Ok(ExactBody::SizeMismatch)
    }
}

async fn upload_object(
    State(state): State<CoreFilesState>,
    visitor: Visitor,
    Path(token): Path<String>,
    headers: HeaderMap,
    body: Body,
) -> Response {
    let overrides = &visitor.overrides;
    let Some(cache) = overrides.cache(&state) else {
        tracing::error!("storage: no cache for upload tokens");
        return ApiError::internal().into_response();
    };
    let pending = match read_pending(&cache, &token).await {
        Ok(Some(pending)) => pending,
        Ok(None) => return plain_error(StatusCode::BAD_REQUEST, "Invalid or expired upload token"),
        Err(response) => return *response,
    };
    // This one goes up in pieces, which `/parts/:number` takes.
    if pending.multipart.is_some() {
        return plain_error(StatusCode::BAD_REQUEST, "Upload this file in parts");
    }
    // One token, one write. The cache flag is the fast path; keys with a
    // random segment are also written create-only, which is atomic.
    if pending.uploaded == Some(true) {
        return plain_error(StatusCode::CONFLICT, "Upload token already used");
    }
    let Some(bucket) = overrides.bucket(&state, pending.bucket()) else {
        return plain_error(
            StatusCode::INTERNAL_SERVER_ERROR,
            "Storage is not configured",
        );
    };
    // Tokens minted before the cap existed may carry a larger declared size.
    if pending.file_size > MAX_UPLOAD_BYTES {
        return plain_error(StatusCode::PAYLOAD_TOO_LARGE, "File is too large");
    }
    let bytes = match read_exact_body(&headers, body, pending.file_size).await {
        Ok(ExactBody::Bytes(bytes)) => bytes,
        Ok(ExactBody::TooLarge) => {
            return plain_error(
                StatusCode::PAYLOAD_TOO_LARGE,
                "Upload is larger than the declared file size",
            );
        }
        Ok(ExactBody::SizeMismatch) => {
            return plain_error(
                StatusCode::BAD_REQUEST,
                "Upload size does not match the declared file size",
            );
        }
        Err(error) => {
            tracing::error!(%error, "storage: upload failed");
            return plain_error(StatusCode::INTERNAL_SERVER_ERROR, "Upload failed");
        }
    };
    // The type declared at mint time, never the PUT's own header, and only
    // allowlisted types as themselves.
    let (content_type, attachment) = resolve_stored_content(&pending.content_type);
    let options = PutOptions {
        content_type: Some(content_type),
        content_disposition: attachment.then(|| "attachment".to_owned()),
        create_only: pending.create_only == Some(true),
        ..PutOptions::default()
    }
    .with_metadata("fileName", pending.file_name.clone());
    let stored = match bucket.put_boxed(&pending.file_key, bytes, &options).await {
        Ok(Some(stored)) => stored,
        // The create-only precondition failed: the key was written already.
        Ok(None) => return plain_error(StatusCode::CONFLICT, "Upload token already used"),
        Err(error) => {
            tracing::error!(%error, "storage: upload failed");
            return plain_error(StatusCode::INTERNAL_SERVER_ERROR, "Upload failed");
        }
    };
    let done = PendingUpload {
        uploaded: Some(true),
        uploaded_at: Some(now_millis()),
        ..pending
    };
    if let Err(error) = write_pending(&cache, &token, &done, UPLOAD_TOKEN_TTL).await {
        tracing::error!(%error, "storage: upload failed");
        return plain_error(StatusCode::INTERNAL_SERVER_ERROR, "Upload failed");
    }
    let mut response = StatusCode::OK.into_response();
    let headers = response.headers_mut();
    headers.insert(
        ETAG,
        header_value(stored.etag.as_deref().unwrap_or_default()),
    );
    headers.insert(
        http::header::ACCESS_CONTROL_ALLOW_ORIGIN,
        HeaderValue::from_static("*"),
    );
    headers.insert(
        http::header::ACCESS_CONTROL_EXPOSE_HEADERS,
        HeaderValue::from_static("ETag"),
    );
    response
}

// ── POST /confirm-upload ───────────────────────────────────────────────────

async fn confirm_upload(
    State(state): State<CoreFilesState>,
    caller: Caller,
    headers: HeaderMap,
    body: Bytes,
) -> Response {
    let input = validate(&headers, &body, |issues, fields| {
        let token = issues
            .text(fields, "uploadToken", Presence::Required, Some(1), None)
            .into_option();
        let key = issues
            .text(fields, "fileKey", Presence::Required, Some(1), None)
            .into_option();
        issues.text(fields, "etag", Presence::Optional, None, None);
        (token.unwrap_or_default(), key.unwrap_or_default())
    });
    let (token, requested_key) = match input {
        Ok(input) => input,
        Err(fail) => return crate::answer(Err(fail), ""),
    };
    let Some(user_id) = caller.user_id.clone() else {
        return ApiError::unauthorized().into_response();
    };
    let overrides = &caller.storage;
    let Some(cache) = overrides.cache(&state) else {
        tracing::error!("storage: no cache for upload tokens");
        return ApiError::internal().into_response();
    };
    let pending = match read_pending(&cache, &token).await {
        Ok(Some(pending)) if pending.user_id == user_id => pending,
        Ok(_) => return unsuccessful(StatusCode::BAD_REQUEST, "Invalid or expired upload token"),
        Err(response) => return *response,
    };
    // The key comes from the token, never from the request: a caller's key
    // would turn this into a size and URL oracle for any object.
    let file_key = pending.file_key.clone();
    if requested_key != file_key {
        return ApiError::bad_request("File key does not match the upload token").into_response();
    }
    let bucket_name = pending.bucket();
    let Some(bucket) = overrides.bucket(&state, bucket_name) else {
        return ApiError::internal()
            .with_message("Storage is not configured")
            .into_response();
    };
    if let Some(pieces) = &pending.multipart {
        // The token stays for a few minutes: putting a large file together
        // takes a while, and an answer that got lost is asked for again.
        match resumable::finish(&*bucket, &cache, &token, &pending, pieces).await {
            Ok(resumable::Finish::Stored) => {}
            Ok(resumable::Finish::Incomplete) => {
                return unsuccessful(StatusCode::CONFLICT, "The upload is not complete");
            }
            Ok(resumable::Finish::Gone) => {
                return unsuccessful(StatusCode::BAD_REQUEST, "Invalid or expired upload token");
            }
            Err(error) => {
                tracing::error!(%error, "storage: putting an upload together failed");
                return unsuccessful(
                    StatusCode::INTERNAL_SERVER_ERROR,
                    "Failed to confirm upload",
                );
            }
        }
    } else if let Err(error) = cache
        .delete_boxed(&format!("{UPLOAD_TOKEN_PREFIX}{token}"))
        .await
    {
        tracing::error!(%error, "storage: deleting an upload token failed");
        return ApiError::internal().into_response();
    }
    let file_size = match arrived(&*bucket, &caller, &pending).await {
        Ok(size) => size,
        Err(response) => return *response,
    };
    let url = if bucket_name == "private" {
        private_object_url(&caller.origin, &file_key)
    } else {
        resolve_public_url(
            &caller.origin,
            overrides.public_files_url(&state).as_deref(),
            &file_key,
        )
    };
    let (mime_type, _) = resolve_stored_content(&pending.content_type);
    json_response(
        StatusCode::OK,
        json!({
            "success": true,
            "file": {
                "id": generate_id("file"),
                "fileName": pending.file_name,
                "fileKey": file_key,
                "fileSize": file_size,
                "mimeType": mime_type,
                "url": url,
                "isPublic": bucket_name == "public",
                "bucket": bucket_name,
            },
        }),
    )
}

/// The size of the object an upload left in the store. Its room in the
/// workspace's storage then stays only until the file has its row.
async fn arrived(
    bucket: &dyn DynFileStore,
    caller: &Caller,
    pending: &PendingUpload,
) -> Result<u64, Box<Response>> {
    let head = match bucket.head_boxed(&pending.file_key).await {
        Ok(Some(head)) => head,
        Ok(None) => {
            return Err(Box::new(unsuccessful(
                StatusCode::BAD_REQUEST,
                "File not found in storage",
            )));
        }
        Err(error) => {
            tracing::error!(%error, "storage: confirm-upload failed");
            return Err(Box::new(unsuccessful(
                StatusCode::INTERNAL_SERVER_ERROR,
                "Failed to confirm upload",
            )));
        }
    };
    if let Some(reservation) = &pending.reservation {
        storage_quota::settle(&caller.db, reservation).await;
    }
    Ok(head.size)
}

/// `^https?://(localhost|127\.0\.0\.1)(:\d+)?$`, case-insensitive.
fn is_local_origin(origin: &str) -> bool {
    let lower = origin.to_ascii_lowercase();
    let Some(rest) = lower
        .strip_prefix("http://")
        .or_else(|| lower.strip_prefix("https://"))
    else {
        return false;
    };
    let (host, port) = rest
        .split_once(':')
        .map_or((rest, None), |(h, p)| (h, Some(p)));
    matches!(host, "localhost" | "127.0.0.1")
        && port.is_none_or(|port| !port.is_empty() && port.bytes().all(|b| b.is_ascii_digit()))
}

/// `resolvePublicUrl`: the public bucket's own URL for a key, or this
/// server's local public read when the request came to localhost.
fn resolve_public_url(origin: &str, public_url: Option<&str>, key: &str) -> String {
    if is_local_origin(origin) {
        return format!("{origin}{PUBLIC_OBJECT_PATH}{key}");
    }
    // The TypeScript route's own fallback, kept for parity; the Kubernetes
    // editions set `S3_PUBLIC_URL`.
    let base = public_url.unwrap_or("https://weldsuite-storage-test.weldsuite.org");
    format!("{base}/{key}")
}

// ── POST /access, DELETE /access ───────────────────────────────────────────

fn files_cookie_header(origin: &str, workspace_id: &str, value: &str, max_age: i64) -> String {
    let secure = if origin.starts_with("https:") {
        "; Secure"
    } else {
        ""
    };
    format!(
        "{FILES_COOKIE}={value}; Path={}; Max-Age={max_age}; HttpOnly; SameSite=Lax{secure}",
        files_cookie_path(workspace_id)
    )
}

/// The ids the workspace's keys may carry: its organization id (uploads),
/// and `workspaces.id` (inbound mail) when that is another one.
fn key_workspaces<'a>(caller: &'a Caller, org_id: &'a str) -> impl Iterator<Item = &'a str> {
    let id = caller.workspace_id.as_str();
    std::iter::once(org_id).chain((!id.is_empty() && id != org_id).then_some(id))
}

async fn grant_access(State(state): State<CoreFilesState>, caller: Caller) -> Response {
    let Some(user_id) = caller.user_id.as_deref() else {
        return ApiError::unauthorized().into_response();
    };
    let Some(org_id) = caller.clerk_org_id.clone() else {
        return ApiError::org_required().into_response();
    };
    let Some(secret) = caller.storage.signing_key(&state) else {
        return ApiError::unavailable("File access signing is not configured").into_response();
    };
    let now = now_seconds();
    let expires_at = now + signing::FILES_COOKIE_TTL_SECONDS;
    let mut response =
        weldsuite_kit::Data(json!({ "workspaceId": org_id, "expiresAt": expires_at }))
            .into_response();
    // A cookie per id the workspace's keys may carry, each on its own path.
    for id in key_workspaces(&caller, &org_id) {
        let (value, _) = sign_files_cookie(&secret, id, user_id, now);
        let cookie = files_cookie_header(&caller.origin, id, &value, expires_at - now);
        response
            .headers_mut()
            .append(SET_COOKIE, header_value(&cookie));
    }
    response
        .headers_mut()
        .insert(CACHE_CONTROL, HeaderValue::from_static("no-store"));
    response
}

async fn revoke_access(caller: Caller) -> Response {
    let Some(org_id) = caller.clerk_org_id.clone() else {
        return ApiError::org_required().into_response();
    };
    let mut response = StatusCode::NO_CONTENT.into_response();
    for id in key_workspaces(&caller, &org_id) {
        let cookie = files_cookie_header(&caller.origin, id, "", 0);
        response
            .headers_mut()
            .append(SET_COOKIE, header_value(&cookie));
    }
    response
}

// ── POST /sign ─────────────────────────────────────────────────────────────

async fn sign(
    State(state): State<CoreFilesState>,
    caller: Caller,
    headers: HeaderMap,
    body: Bytes,
) -> Response {
    let input = validate(&headers, &body, |issues, fields| {
        let files = issues
            .list(
                fields,
                "files",
                Presence::Required,
                Some(1),
                Some(100),
                |issues, item| issues.item_text(item, Text::length(Some(1), None)),
            )
            .into_option();
        let ttl = issues
            .whole_number(
                fields,
                "ttlSeconds",
                Presence::Optional,
                Number {
                    int: true,
                    min: Some(30.0),
                    max: Some(86_400.0),
                    ..Number::default()
                },
            )
            .into_option();
        (files.unwrap_or_default(), ttl)
    });
    let (files, ttl) = match input {
        Ok(input) => input,
        Err(fail) => return crate::answer(Err(fail), ""),
    };
    if caller.user_id.is_none() {
        return ApiError::unauthorized().into_response();
    }
    let Some(org_id) = caller.clerk_org_id.clone() else {
        return ApiError::org_required().into_response();
    };
    let Some(secret) = caller.storage.signing_key(&state) else {
        return ApiError::unavailable("File access signing is not configured").into_response();
    };
    let now = now_seconds();
    let mut urls = Map::new();
    let mut objects = StoredObjects::new(&caller.db, caller.user_id.as_deref());
    for reference in files {
        let key = key_from_private_object_url(&reference)
            .or_else(|| weldsuite_ports::is_safe_key(&reference).then(|| reference.clone()));
        let own = |key: &String| {
            workspace_of_key(key)
                .is_some_and(|id| key_workspaces(&caller, &org_id).any(|w| w == id))
        };
        let Some(key) = key.filter(own) else {
            continue;
        };
        // Checked again when the link is opened; here so that a link nobody
        // could use isn't handed out.
        if checked_by_file(&key) {
            match objects.may_open(&key).await {
                Ok(true) => {}
                Ok(false) => continue,
                Err(error) => {
                    tracing::error!(%error, "storage: checking a file to sign failed");
                    return ApiError::internal().into_response();
                }
            }
        }
        let user_id = caller.user_id.as_deref();
        let (url, expires_at) =
            sign_private_object_url(&secret, &caller.origin, &key, user_id, ttl, now);
        urls.insert(reference, json!({ "url": url, "expiresAt": expires_at }));
    }
    weldsuite_kit::Data(Value::Object(urls)).into_response()
}

/// `decodeURIComponent`: `None` where JavaScript throws (a bad escape, or
/// bytes that are not UTF-8).
fn decode_uri_component(text: &str) -> Option<String> {
    let bytes = text.as_bytes();
    let mut out = Vec::with_capacity(bytes.len());
    let mut i = 0;
    while i < bytes.len() {
        if bytes[i] == b'%' {
            let hex = bytes.get(i + 1..i + 3)?;
            let hex = std::str::from_utf8(hex).ok()?;
            out.push(u8::from_str_radix(hex, 16).ok()?);
            i += 3;
        } else {
            out.push(bytes[i]);
            i += 1;
        }
    }
    String::from_utf8(out).ok()
}

/// The key of a private object path (`/api/storage/private/<key>`, already
/// normalised as `new URL(...).pathname` does), or `None`.
fn key_from_private_path(pathname: &str) -> Option<String> {
    let encoded = pathname.strip_prefix(PRIVATE_OBJECT_PATH)?;
    decode_uri_component(encoded).filter(|key| weldsuite_ports::is_safe_key(key))
}

/// `keyFromPrivateObjectUrl`: the key of a private object URL (any host),
/// or `None` for any other URL or a bare key.
fn key_from_private_object_url(url: &str) -> Option<String> {
    let parsed = url::Url::parse(url).ok()?;
    key_from_private_path(parsed.path())
}

// ── POST /migrate-private ──────────────────────────────────────────────────

async fn migrate_private(
    State(state): State<CoreFilesState>,
    caller: Caller,
    headers: HeaderMap,
    body: Bytes,
) -> Response {
    let input = validate(&headers, &body, |issues, fields| {
        let cursor = issues
            .text(fields, "cursor", Presence::Nullish, None, None)
            .into_option();
        let dry_run = issues
            .boolean(fields, "dryRun", Presence::Optional)
            .into_option()
            .unwrap_or(false);
        (cursor, dry_run)
    });
    let (cursor, dry_run) = match input {
        Ok(input) => input,
        Err(fail) => return crate::answer(Err(fail), ""),
    };
    // Stored file keys sit under the org id prefix.
    let Some(org_id) = caller.clerk_org_id.clone() else {
        return ApiError::org_required().into_response();
    };
    let buckets = caller.storage.buckets(&state);
    let (Some(public), Some(private)) = (buckets.public, buckets.private) else {
        return ApiError::unavailable("Private storage is not configured").into_response();
    };
    let result = migrate::migrate_private_files_batch(
        &caller.db,
        &migrate::Buckets {
            public: &*public,
            private: &*private,
        },
        &migrate::Batch {
            workspace_id: &org_id,
            api_origin: &caller.origin,
            cursor: cursor.as_deref(),
            dry_run,
        },
    )
    .await;
    match result {
        Ok(batch) => {
            // The moved rows have a new URL and their public object is gone:
            // tell realtime, search and every open drive view.
            for file in &batch.updated {
                caller.publish(
                    &state,
                    FILE_UPDATED,
                    &file.id,
                    &json!({
                        "id": file.id, "name": file.name,
                        "folderId": file.folder_id, "fileType": file.file_type,
                    }),
                );
            }
            weldsuite_kit::Data(batch.to_json()).into_response()
        }
        Err(error) => {
            tracing::error!(%error, "storage: migrate-private failed");
            ApiError::internal()
                .with_message("Failed to move private files")
                .into_response()
        }
    }
}

// ── GET /api/storage/private/* ─────────────────────────────────────────────

/// The request's path as `new URL(c.req.url).pathname` gives it: dot
/// segments (`%2e%2e` included) resolved, as a WHATWG URL parser does.
fn normalised_path(uri: &http::Uri) -> String {
    let path_and_query = uri.path_and_query().map_or("/", |p| p.as_str());
    url::Url::parse(&format!("http://localhost{path_and_query}"))
        .map_or_else(|_| uri.path().to_owned(), |url| url.path().to_owned())
}

/// `authorizePrivateRead`: whom a signed URL for the key, a files cookie for
/// the workspace, or a session token whose active organisation is it was made
/// for. `None` without a valid one.
async fn private_reader(
    state: &CoreFilesState,
    overrides: &Overrides,
    headers: &HeaderMap,
    query: Option<&str>,
    key: &str,
    workspace_id: &str,
) -> Option<Holder> {
    let now = now_seconds();
    if let Some(secret) = overrides.signing_key(state) {
        let exp = query_param(query, "exp");
        let sig = query_param(query, "sig");
        let signed =
            verify_private_object_signature(&secret, key, exp.as_deref(), sig.as_deref(), now);
        if signed.is_some() {
            return signed;
        }
        let cookie = headers.get(COOKIE).and_then(|v| v.to_str().ok());
        let holder = cookie_values(cookie, FILES_COOKIE)
            .iter()
            .find_map(|value| verify_files_cookie(&secret, value, workspace_id, now));
        if holder.is_some() {
            return holder;
        }
    }
    let token = headers
        .get(AUTHORIZATION)
        .and_then(|v| v.to_str().ok())
        .and_then(|v| v.strip_prefix("Bearer "))?;
    // `verify` checks the signature, the times, `sub` and the `azp` rule.
    let auth = overrides
        .verifier(state)?
        .verify(token, u64::try_from(now).unwrap_or_default())
        .await
        .ok()
        .filter(|auth| !auth.user_id.is_empty())?;
    let org = auth.org_id.as_deref()?;
    (org == workspace_id || is_same_workspace(state, org, workspace_id).await).then_some(Holder {
        user_id: Some(auth.user_id),
    })
}

/// Whether the object's photo or Drive file says who may open it. A document
/// made in Drive is kept under `documents/`. The other member files are a
/// module's own (mail, chat, `WeldBooks`' inbox), not Drive's.
fn checked_by_file(key: &str) -> bool {
    key_access(key) != KeyAccess::Members
        || matches!(key.split('/').nth(2), Some("photos" | "documents"))
}

/// Whether `reader`, someone of the key's workspace, may open the object now:
/// a link they saved doesn't outlive their access to the photo or file.
async fn may_open_object(
    state: &CoreFilesState,
    reader: &Holder,
    key: &str,
    workspace_id: &str,
) -> Result<bool, String> {
    if !checked_by_file(key) {
        return Ok(true);
    }
    let Some(open) = &state.storage.workspaces else {
        return Err("no workspaces to check the reader in".to_owned());
    };
    let Some(workspace) = open(workspace_id.to_owned()).await? else {
        return Ok(false);
    };
    StoredObjects::new(&workspace.db, reader.user_id.as_deref())
        .may_open(key)
        .await
        .map_err(|error| error.to_string())
}

/// Whether `workspace_id` (a key's) is `workspaces.id` of the organization
/// `org` (a session's): inbound mail is keyed by it (ADR SEC-011).
async fn is_same_workspace(state: &CoreFilesState, org: &str, workspace_id: &str) -> bool {
    let Some(master) = &state.master else {
        return false;
    };
    let found = workspaces::Entity::find_by_id(workspace_id)
        .filter(workspaces::Column::ClerkOrgId.eq(org))
        .count(&weldsuite_db::orm(master))
        .await;
    match found {
        Ok(count) => count > 0,
        Err(error) => {
            tracing::error!(%error, "storage: looking up a key's workspace failed");
            false
        }
    }
}

/// `isInlineSafeContentType`: what a browser may render from this origin.
fn is_inline_safe(content_type: &str) -> bool {
    const INLINE_TYPES: [&str; 11] = [
        "image/png",
        "image/jpeg",
        "image/jpg",
        "image/gif",
        "image/webp",
        "image/avif",
        "image/bmp",
        "image/heic",
        "image/heif",
        "application/pdf",
        "text/plain",
    ];
    let base = content_type
        .split(';')
        .next()
        .unwrap_or_default()
        .trim()
        .to_lowercase();
    if INLINE_TYPES.contains(&base.as_str()) {
        return true;
    }
    // `^(?:video|audio)\/[\w.+-]+$`
    base.split_once('/').is_some_and(|(kind, subtype)| {
        matches!(kind, "video" | "audio")
            && !subtype.is_empty()
            && subtype
                .bytes()
                .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'_' | b'.' | b'+' | b'-'))
    })
}

/// `privateObjectHeaders`: no shared caching, no script, a filename.
fn private_object_headers(info: &ObjectInfo, key: &str) -> HeaderMap {
    let mut headers = HeaderMap::new();
    // `writeHttpMetadata`
    let content_type = info.content_type.clone().unwrap_or_default();
    if !content_type.is_empty() {
        headers.insert(CONTENT_TYPE, header_value(&content_type));
    }
    if let Some(etag) = &info.etag {
        headers.insert(ETAG, header_value(&format!("\"{etag}\"")));
    }
    // Not for long: whoever loses access to the file loses this copy too.
    // After that the browser asks again with the `ETag`.
    headers.insert(
        CACHE_CONTROL,
        HeaderValue::from_static("private, max-age=300"),
    );
    insert_no_script_headers(&mut headers, &content_type);
    headers.insert(ACCEPT_RANGES, HeaderValue::from_static("bytes"));
    let disposition = if is_inline_safe(&content_type) {
        "inline"
    } else {
        "attachment"
    };
    headers.insert(
        CONTENT_DISPOSITION,
        header_value(&object_disposition(
            disposition,
            &object_file_name(info, key),
        )),
    );
    headers
}

/// No sniffing and no script for an object served from the app's own origin:
/// `nosniff`, and a sandboxing CSP (except for a PDF: Chrome refuses to render
/// one in a sandboxed document).
fn insert_no_script_headers(headers: &mut HeaderMap, content_type: &str) {
    headers.insert(X_CONTENT_TYPE_OPTIONS, HeaderValue::from_static("nosniff"));
    let is_pdf = content_type
        .to_ascii_lowercase()
        .strip_prefix("application/pdf")
        .is_some_and(|rest| {
            rest.chars()
                .next()
                .is_none_or(|c| !(c.is_ascii_alphanumeric() || c == '_'))
        });
    if !is_pdf {
        headers.insert(
            CONTENT_SECURITY_POLICY,
            HeaderValue::from_static("default-src 'none'; sandbox"),
        );
    }
}

/// The name a download is saved under: the stored `filename`, else the key's
/// last segment, with quotes, backslashes and line breaks made harmless.
fn object_file_name(info: &ObjectInfo, key: &str) -> String {
    info.metadata
        .get("filename")
        .map(String::as_str)
        .or_else(|| key.rsplit('/').next())
        .unwrap_or("file")
        .replace(['"', '\\', '\r', '\n'], "_")
}

/// The `Content-Disposition` an object is served with. A name outside ASCII
/// goes along encoded (`filename*`), beside a plain one for old clients.
fn object_disposition(kind: &str, name: &str) -> String {
    let name: String = name.chars().filter(|c| !c.is_control()).collect();
    let plain = name.replace(|c: char| !c.is_ascii(), "_");
    if name.is_ascii() {
        return format!("{kind}; filename=\"{plain}\"");
    }
    format!(
        "{kind}; filename=\"{plain}\"; filename*=UTF-8''{}",
        crate::encode_uri_component(&name)
    )
}

/// `GET /api/storage/private/<key>`: the only way to read a private object.
/// No credential is a 401; a wrong one, or an unknown key, a 404, so the
/// route never confirms another workspace's key exists.
async fn private_object(
    State(state): State<CoreFilesState>,
    visitor: Visitor,
    OriginalUri(uri): OriginalUri,
    headers: HeaderMap,
) -> Response {
    let overrides = &visitor.overrides;
    // A file only the server reads is no file here, whoever asks.
    let key = key_from_private_path(&normalised_path(&uri))
        .filter(|key| key_access(key) != KeyAccess::Server);
    let Some((key, workspace_id)) = key.and_then(|key| {
        let workspace = workspace_of_key(&key)?.to_owned();
        Some((key, workspace))
    }) else {
        return file_not_found();
    };
    let query = uri.query();
    let reader = private_reader(&state, overrides, &headers, query, &key, &workspace_id).await;
    let Some(reader) = reader else {
        let cookie = headers.get(COOKIE).and_then(|v| v.to_str().ok());
        let has_credential = query_param(query, "sig").is_some_and(|sig| !sig.is_empty())
            || headers
                .get(AUTHORIZATION)
                .is_some_and(|value| !value.is_empty())
            || !cookie_values(cookie, FILES_COOKIE).is_empty();
        return if has_credential {
            file_not_found()
        } else {
            ApiError::new(
                StatusCode::UNAUTHORIZED,
                "UNAUTHORIZED",
                "Sign in to open this file",
            )
            .into_response()
        };
    };
    match may_open_object(&state, &reader, &key, &workspace_id).await {
        Ok(true) => {}
        Ok(false) => return file_not_found(),
        Err(error) => {
            tracing::error!(%error, "storage: checking who may open an object failed");
            return ApiError::internal().into_response();
        }
    }
    let buckets = overrides.buckets(&state);
    // Mail attachments and chat files from before they went to the private
    // bucket are still in the public one.
    let bucket = match (buckets.private, buckets.public) {
        (Some(private), Some(public)) if key_access(&key) == KeyAccess::Members => {
            Some(Arc::new(SplitStore::new(private, public)) as Arc<dyn DynFileStore>)
        }
        (None, public) if key_access(&key) == KeyAccess::Members => public,
        (private, _) => private,
    };
    let Some(bucket) = bucket else {
        return ApiError::internal()
            .with_message("Private storage is not configured")
            .into_response();
    };
    let (range, if_range) = requested_range(&headers);
    let object = match open_requested(&*bucket, &key, range, if_range).await {
        Ok(Some(object)) => object,
        Ok(None) => return file_not_found(),
        Err(error) => {
            tracing::error!(%error, "storage: reading a private object failed");
            return ApiError::internal().into_response();
        }
    };
    let mut response_headers = private_object_headers(&object.info, &key);
    if is_unchanged(&headers, &response_headers) {
        return (StatusCode::NOT_MODIFIED, response_headers).into_response();
    }
    if query_param(query, "download").as_deref() == Some("1") {
        let name = query_param(query, "name")
            .filter(|name| !name.is_empty())
            .unwrap_or_else(|| object_file_name(&object.info, &key));
        response_headers.insert(
            CONTENT_DISPOSITION,
            header_value(&attachment_disposition(&name)),
        );
    }
    // A 206 only when a sub-range was served. (TypeScript answers a suffix
    // range, `bytes=-n`, as a 200 with the whole size; this answers 206.)
    let mut response = object_response(object);
    response.headers_mut().extend(response_headers);
    response
}

/// Whether the browser's copy (`If-None-Match`) is the object as it is.
fn is_unchanged(request: &HeaderMap, response: &HeaderMap) -> bool {
    let Some(etag) = response.get(ETAG).and_then(|etag| etag.to_str().ok()) else {
        return false;
    };
    request
        .get_all(IF_NONE_MATCH)
        .iter()
        .filter_map(|value| value.to_str().ok())
        .flat_map(|value| value.split(','))
        .any(|tag| tag.trim().trim_start_matches("W/") == etag)
}

/// Saves the file as `name`, whatever its type and whatever is in the name.
fn attachment_disposition(name: &str) -> String {
    let name: String = name.chars().filter(|c| !c.is_control()).take(255).collect();
    let plain = name.replace(|c: char| !c.is_ascii() || matches!(c, '"' | '\\'), "_");
    format!(
        "attachment; filename=\"{plain}\"; filename*=UTF-8''{}",
        crate::encode_uri_component(&name)
    )
}

/// A redirect to `key` on the private route, with the request's own query (a
/// signature). Never cached, so the answer follows the reader.
fn to_private_object(key: &str, query: Option<&str>) -> Response {
    let query = query.map(|query| format!("?{query}")).unwrap_or_default();
    let location = format!("{}{query}", private_object_url("", key));
    let mut response = StatusCode::FOUND.into_response();
    let headers = response.headers_mut();
    headers.insert(http::header::LOCATION, header_value(&location));
    headers.insert(CACHE_CONTROL, HeaderValue::from_static("no-store"));
    response
}

// ── GET /api/storage/public/* (local development only) ─────────────────────

/// Streams a public object back for local development, where the bucket's
/// public domain does not serve what was just uploaded. Fails closed: only
/// with `ENVIRONMENT=development` and only for requests to localhost, so it
/// never becomes an open proxy for the bucket; or, on an install that turned
/// it on (`StorageState::serve_public_objects`), for anyone. A key that is
/// not public by its kind (`key_access`) is never served here.
async fn public_object(
    State(state): State<CoreFilesState>,
    visitor: Visitor,
    OriginalUri(uri): OriginalUri,
    request_headers: HeaderMap,
) -> Response {
    let overrides = &visitor.overrides;
    let local_development =
        overrides.environment(&state) == "development" && is_local_origin(&visitor.origin);
    if !local_development && !state.storage.serve_public_objects {
        return plain_error(StatusCode::NOT_FOUND, "Not found");
    }
    let Some(bucket) = overrides.buckets(&state).public else {
        return plain_error(
            StatusCode::INTERNAL_SERVER_ERROR,
            "Storage is not configured",
        );
    };
    let pathname = normalised_path(&uri);
    let encoded = pathname
        .find(PUBLIC_OBJECT_PATH)
        .map_or("", |at| &pathname[at + PUBLIC_OBJECT_PATH.len()..]);
    let key = decode_uri_component(encoded).unwrap_or_default();
    if key.is_empty() || key.starts_with('/') || key.split('/').any(|s| s == "..") {
        return plain_error(StatusCode::BAD_REQUEST, "Missing or invalid file key");
    }
    // The bucket still holds private files from before they had their own,
    // and stored links to them point here: those open where the reader is
    // checked.
    match key_access(&key) {
        KeyAccess::Public => {}
        KeyAccess::Members => return to_private_object(&key, uri.query()),
        KeyAccess::Server => return plain_error(StatusCode::NOT_FOUND, "File not found"),
    }
    let (range, if_range) = requested_range(&request_headers);
    let object = match open_requested(&*bucket, &key, range, if_range).await {
        Ok(Some(object)) => object,
        Ok(None) => return plain_error(StatusCode::NOT_FOUND, "File not found"),
        Err(error) => {
            tracing::error!(%error, "storage: reading a public object failed");
            return ApiError::internal().into_response();
        }
    };
    let info = object.info.clone();
    let mut response = object_response(object);
    let headers = response.headers_mut();
    if let Some(content_type) = &info.content_type {
        headers.insert(CONTENT_TYPE, header_value(content_type));
    }
    if let Some(disposition) = &info.content_disposition {
        headers.insert(CONTENT_DISPOSITION, header_value(disposition));
    }
    headers.insert(
        CACHE_CONTROL,
        HeaderValue::from_static("public, max-age=31536000, immutable"),
    );
    headers.insert(
        http::header::ACCESS_CONTROL_ALLOW_ORIGIN,
        HeaderValue::from_static("*"),
    );
    if state.storage.serve_public_objects {
        // Served from the app's own origin to anyone, so nothing in the
        // public bucket (a WeldApps bundle's index.html, say) may run as the
        // platform: no sniffing, no script, and a download for anything a
        // browser shouldn't render inline, as private objects get.
        let content_type = info.content_type.clone().unwrap_or_default();
        insert_no_script_headers(headers, &content_type);
        if !is_inline_safe(&content_type) {
            headers.insert(
                CONTENT_DISPOSITION,
                header_value(&object_disposition(
                    "attachment",
                    &object_file_name(&info, &key),
                )),
            );
        }
    }
    response
}

#[cfg(test)]
mod tests {
    use super::*;

    /// `GET /api/storage/public/<key>` against a state whose public bucket
    /// holds one object of `content_type`, from a remote origin in production.
    async fn read_public_object(
        serve_public_objects: bool,
        key: &str,
        content_type: &str,
    ) -> (StatusCode, HeaderMap, Vec<u8>) {
        use tower::ServiceExt as _;
        use weldsuite_ports::{FileStore as _, MemoryFileStore, PutOptions};
        let public = Arc::new(MemoryFileStore::default());
        public
            .put(
                key,
                b"bytes".to_vec(),
                &PutOptions::content_type(content_type),
            )
            .await
            .expect("put");
        let state = CoreFilesState {
            events: weldsuite_events::EntityEventPublisher::new(
                None,
                weldsuite_events::TaskTracker::new(),
            ),
            files: Some(FileStores {
                private: Arc::new(MemoryFileStore::default()),
                public: Some(public),
            }),
            public_files_url: None,
            storage: StorageState {
                environment: Arc::from("production"),
                serve_public_objects,
                ..StorageState::default()
            },
            ai: None,
            master: None,
            notifier: weldsuite_notifications::Notifier::default(),
        };
        let request = axum::http::Request::get(format!("/api/storage/public/{key}"))
            .header("host", "weldsuite.example.com")
            .header("origin", "https://weldsuite.example.com")
            .body(axum::body::Body::empty())
            .expect("request");
        let response = storage_public_router::<()>(state)
            .oneshot(request)
            .await
            .expect("response");
        let status = response.status();
        let headers = response.headers().clone();
        let body = http_body_util::BodyExt::collect(response.into_body())
            .await
            .expect("body")
            .to_bytes()
            .to_vec();
        (status, headers, body)
    }

    #[tokio::test]
    async fn public_objects_are_served_only_where_turned_on() {
        let png = |on| read_public_object(on, "workspaces/o/logo.png", "image/png");
        assert_eq!(png(false).await.0, StatusCode::NOT_FOUND);
        let (status, headers, body) = png(true).await;
        assert_eq!((status, body), (StatusCode::OK, b"bytes".to_vec()));
        // An image still shows inline, but nothing in it can run.
        assert_eq!(headers[X_CONTENT_TYPE_OPTIONS], "nosniff");
        assert_eq!(
            headers[CONTENT_SECURITY_POLICY],
            "default-src 'none'; sandbox"
        );
        assert!(headers.get(CONTENT_DISPOSITION).is_none());
    }

    #[tokio::test]
    async fn served_public_html_cannot_run_as_the_platform() {
        // A WeldApps bundle's page sits in the public bucket as text/html.
        let (status, headers, _) =
            read_public_object(true, "user-apps/app_1/uav_1/index.html", "text/html").await;
        assert_eq!(status, StatusCode::OK);
        assert_eq!(headers[X_CONTENT_TYPE_OPTIONS], "nosniff");
        assert_eq!(
            headers[CONTENT_SECURITY_POLICY],
            "default-src 'none'; sandbox"
        );
        assert_eq!(
            headers[CONTENT_DISPOSITION],
            "attachment; filename=\"index.html\""
        );
    }

    /// Private files stored before they went to the private bucket: their old
    /// public links lead to the private route, which asks who reads.
    #[tokio::test]
    async fn old_public_links_to_private_files_need_a_sign_in() {
        use tower::ServiceExt as _;
        use weldsuite_ports::{FileStore as _, MemoryFileStore, PutOptions};
        const SECRET: &str = "key";
        let mail = "workspaces/ws_1/mail/attachments/msg_1/1_a b.png";
        let slip = "workspaces/org_1/hr/payslips/2026/slip.pdf";
        let drive = "workspaces/org_1/drive/general/1_a/x.png";
        let public = Arc::new(MemoryFileStore::default());
        for key in [mail, slip, drive, "port-orders/org_1/o/loa.pdf"] {
            let options = PutOptions::content_type("image/png");
            public
                .put(key, b"bytes".to_vec(), &options)
                .await
                .expect("put");
        }
        let state = CoreFilesState {
            events: weldsuite_events::EntityEventPublisher::new(
                None,
                weldsuite_events::TaskTracker::new(),
            ),
            files: Some(FileStores {
                private: Arc::new(MemoryFileStore::default()),
                public: Some(public),
            }),
            public_files_url: None,
            storage: StorageState {
                environment: Arc::from("production"),
                signing_key: Some(Arc::from(SECRET)),
                serve_public_objects: true,
                ..StorageState::default()
            },
            ai: None,
            master: None,
            notifier: weldsuite_notifications::Notifier::default(),
        };
        let get = |path: String, cookie: Option<String>| {
            let router = storage_public_router::<()>(state.clone());
            async move {
                let mut request = axum::http::Request::get(path).header("host", "app.example");
                if let Some(cookie) = cookie {
                    request = request.header("cookie", format!("{FILES_COOKIE}={cookie}"));
                }
                let request = request.body(axum::body::Body::empty()).expect("request");
                router.oneshot(request).await.expect("response")
            }
        };
        let old = "/api/storage/public/workspaces/ws_1/mail/attachments/msg_1/1_a%20b.png";
        let moved = "/api/storage/private/workspaces/ws_1/mail/attachments/msg_1/1_a%20b.png";
        // Written another way, the key is the same one.
        for path in [old.to_owned(), old.replace("/mail/", "%2Fmail%2F")] {
            let response = get(path, None).await;
            assert_eq!(response.status(), StatusCode::FOUND);
            assert_eq!(response.headers()[http::header::LOCATION], moved);
            assert_eq!(response.headers()[CACHE_CONTROL], "no-store");
        }
        let status = |path: String, cookie| async { get(path, cookie).await.status() };
        assert_eq!(
            status(moved.to_owned(), None).await,
            StatusCode::UNAUTHORIZED
        );
        let cookie =
            |workspace: &str| Some(sign_files_cookie(SECRET, workspace, "u_1", now_seconds()).0);
        assert_eq!(
            status(moved.to_owned(), cookie("ws_1")).await,
            StatusCode::OK
        );
        assert_eq!(
            status(moved.to_owned(), cookie("ws_2")).await,
            StatusCode::NOT_FOUND
        );
        let (signed, _) =
            sign_private_object_url(SECRET, "", mail, Some("u_1"), None, now_seconds());
        assert_eq!(status(signed, None).await, StatusCode::OK);
        // Only the server reads these, whoever asks.
        for key in [slip, "port-orders/org_1/o/loa.pdf"] {
            for route in ["public", "private"] {
                let path = format!("/api/storage/{route}/{key}");
                assert_eq!(
                    status(path.clone(), cookie("org_1")).await,
                    StatusCode::NOT_FOUND,
                    "{path}"
                );
            }
        }
        // With nowhere to check who may open a Drive file, it opens to nobody.
        assert_eq!(
            status(format!("/api/storage/private/{drive}"), cookie("org_1")).await,
            StatusCode::INTERNAL_SERVER_ERROR
        );
    }

    #[test]
    fn local_origins() {
        for local in [
            "http://localhost",
            "http://localhost:8787",
            "https://127.0.0.1:3000",
            "HTTP://LOCALHOST",
        ] {
            assert!(is_local_origin(local), "{local}");
        }
        for remote in [
            "https://my-tunnel.example",
            "http://localhost.example",
            "http://localhost:",
            "ftp://localhost",
        ] {
            assert!(!is_local_origin(remote), "{remote}");
        }
        assert_eq!(
            resolve_public_url(
                "http://localhost:8787",
                Some("https://files.example"),
                "workspaces/o/a b"
            ),
            "http://localhost:8787/api/storage/public/workspaces/o/a b"
        );
        assert_eq!(
            resolve_public_url(
                "https://api.example",
                Some("https://files.example"),
                "workspaces/o/a"
            ),
            "https://files.example/workspaces/o/a"
        );
    }

    #[test]
    fn private_keys_from_paths_and_urls() {
        assert_eq!(
            key_from_private_path("/api/storage/private/workspaces/org_a/a%20b.pdf").as_deref(),
            Some("workspaces/org_a/a b.pdf")
        );
        assert_eq!(
            key_from_private_path("/api/storage/private/workspaces/org_a/..%2Fx/y"),
            None
        );
        assert_eq!(key_from_private_path("/api/storage/private/%zz"), None);
        assert_eq!(key_from_private_path("/api/storage/private/"), None);
        assert_eq!(
            key_from_private_object_url(
                "https://api.example/api/storage/private/workspaces/org_a/x.pdf?exp=1"
            )
            .as_deref(),
            Some("workspaces/org_a/x.pdf")
        );
        // `new URL` resolves `%2e%2e` segments before the key is read.
        assert_eq!(
            key_from_private_object_url(
                "https://h/api/storage/private/workspaces/org_a/%2e%2e/org_b/x"
            )
            .as_deref(),
            Some("workspaces/org_b/x")
        );
        assert_eq!(key_from_private_object_url("workspaces/org_a/x.pdf"), None);
        assert_eq!(
            key_from_private_object_url("https://h/other/workspaces/org_a/x"),
            None
        );
    }

    #[test]
    fn declared_lengths() {
        assert!(check_declared_length(None, 5).is_none());
        assert!(check_declared_length(Some("5"), 5).is_none());
        assert!(matches!(
            check_declared_length(Some("9999999"), 5),
            Some(ExactBody::TooLarge)
        ));
        assert!(matches!(
            check_declared_length(Some("2"), 5),
            Some(ExactBody::SizeMismatch)
        ));
        assert!(matches!(
            check_declared_length(Some("abc"), 5),
            Some(ExactBody::SizeMismatch)
        ));
        assert!(matches!(
            check_declared_length(Some("-1"), 5),
            Some(ExactBody::SizeMismatch)
        ));
    }

    #[tokio::test]
    async fn bodies_are_read_to_exactly_their_size() {
        let read = |bytes: &'static [u8], expected| async move {
            read_exact_body(&HeaderMap::new(), Body::from(bytes), expected)
                .await
                .expect("a body")
        };
        assert!(matches!(read(b"12345", 5).await, ExactBody::Bytes(b) if b == b"12345"));
        assert!(matches!(read(b"123", 5).await, ExactBody::SizeMismatch));
        assert!(matches!(read(b"123456", 5).await, ExactBody::TooLarge));
        assert!(matches!(read(b"", 0).await, ExactBody::Bytes(b) if b.is_empty()));
    }

    #[test]
    fn served_headers_never_run_script() {
        let html = ObjectInfo {
            content_type: Some("text/html".to_owned()),
            ..ObjectInfo::default()
        };
        let headers = private_object_headers(&html, "workspaces/o/x/page.html");
        assert_eq!(
            headers[CONTENT_DISPOSITION],
            "attachment; filename=\"page.html\""
        );
        assert_eq!(
            headers[CONTENT_SECURITY_POLICY],
            "default-src 'none'; sandbox"
        );
        assert_eq!(headers[X_CONTENT_TYPE_OPTIONS], "nosniff");
        let pdf = ObjectInfo {
            content_type: Some("application/pdf".to_owned()),
            metadata: [("filename".to_owned(), "pay\"roll.pdf".to_owned())].into(),
            ..ObjectInfo::default()
        };
        let headers = private_object_headers(&pdf, "workspaces/o/x/1.pdf");
        assert_eq!(
            headers[CONTENT_DISPOSITION],
            "inline; filename=\"pay_roll.pdf\""
        );
        assert!(!headers.contains_key(CONTENT_SECURITY_POLICY));
        let photo = ObjectInfo {
            content_type: Some("image/jpeg".to_owned()),
            metadata: [("filename".to_owned(), "é 4.47\u{202f}PM.jpeg".to_owned())].into(),
            ..ObjectInfo::default()
        };
        assert_eq!(
            private_object_headers(&photo, "workspaces/o/x/1.jpeg")[CONTENT_DISPOSITION],
            "inline; filename=\"_ 4.47_PM.jpeg\"; filename*=UTF-8''%C3%A9%204.47%E2%80%AFPM.jpeg"
        );
        assert!(is_inline_safe("video/webm;codecs=vp9"));
        assert!(!is_inline_safe("image/svg+xml"));
    }

    #[test]
    fn downloads_are_saved_under_a_harmless_name() {
        assert_eq!(
            attachment_disposition("plan \"é\".pdf\r\nX: 1"),
            "attachment; filename=\"plan ___.pdfX: 1\"; filename*=UTF-8''plan%20%22%C3%A9%22.pdfX%3A%201"
        );
    }

    #[test]
    fn cookie_headers() {
        assert_eq!(
            files_cookie_header("https://api.example", "org_a", "v", 3600),
            "ws_files=v; Path=/api/storage/private/workspaces/org_a/; Max-Age=3600; HttpOnly; SameSite=Lax; Secure"
        );
        assert_eq!(
            files_cookie_header("http://localhost", "org_a", "", 0),
            "ws_files=; Path=/api/storage/private/workspaces/org_a/; Max-Age=0; HttpOnly; SameSite=Lax"
        );
    }
}
