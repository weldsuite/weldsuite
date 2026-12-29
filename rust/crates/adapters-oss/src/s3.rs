//! `FileStore` over the S3 API: MinIO, Garage, Ceph RGW, Hetzner Object
//! Storage or AWS. `rusty-s3` signs each request (SigV4, presigned URLs with
//! the content type and metadata among the signed headers); reqwest sends it.
//!
//! A create-only put sends `If-None-Match: *` (conditional writes: AWS S3,
//! MinIO, Ceph RGW and RustFS honour it; a store that ignores it overwrites).
//!
//! Large files go up in parts (`multipart`) and come back as a stream
//! ([`FileStore::open`]), so neither is held in memory whole. What does read
//! an object whole can be capped ([`S3FileStore::with_read_limit`]).

mod multipart;

use std::collections::BTreeMap;
use std::time::Duration;

use base64::Engine as _;
use base64::engine::general_purpose::STANDARD;
use futures_util::{StreamExt, stream};
use reqwest::header::{
    CONTENT_DISPOSITION, CONTENT_LENGTH, CONTENT_RANGE, CONTENT_TYPE, ETAG, HeaderMap, RANGE,
};
use reqwest::{Client, Method, StatusCode, Url};
use rusty_s3::actions::{DeleteObjectsResponse, ListObjectsV2, ObjectIdentifier};
use rusty_s3::{Bucket, Credentials, S3Action, UrlStyle};
use weldsuite_ports::{
    ByteRange, ByteStream, FileStore, ListedObject, MultipartStore, ObjectInfo, OpenedObject,
    PortError, PutOptions, RangedObject, Stored, StoredObject, is_safe_key, unsafe_key,
};

/// How long a signed request stays valid. Each one is sent at once; the margin
/// covers clock skew between the pod and the store.
const SIGNED_FOR: Duration = Duration::from_mins(5);

/// S3 accepts at most this many keys in one `DeleteObjects`.
const DELETE_BATCH: usize = 1000;

/// How long a streamed read may take in all: a large file on a slow
/// connection. The client's own timeout covers whole requests, so it would cut
/// a long download short.
const STREAM_TIMEOUT: Duration = Duration::from_hours(24);

/// How long the store may take to start answering a streamed read, and how
/// long it may pause in one.
const STALL_TIMEOUT: Duration = Duration::from_mins(1);

/// How often a request is sent in all while the store answers 503, S3's "slow
/// down": it did nothing with the request, so any may be sent again. Hetzner
/// answers it above its limits on requests and upload speed.
const BUSY_TRIES: u32 = 4;

/// The wait before the second try; it doubles with every one after.
const BUSY_WAIT: Duration = Duration::from_millis(500);

const META_PREFIX: &str = "x-amz-meta-";

/// Around a metadata value a header can't carry as it is: an RFC 2047 encoded
/// word, the form S3 itself uses for such values.
const ENCODED_START: &str = "=?UTF-8?B?";
const ENCODED_END: &str = "?=";

/// Where one bucket is and how to sign for it.
#[derive(Clone)]
pub struct S3Options {
    /// `https://fsn1.your-objectstorage.com`, `http://minio:9000`, …
    pub endpoint: String,
    pub region: String,
    pub bucket: String,
    pub access_key_id: String,
    pub secret_access_key: String,
    /// Path-style URLs (`<endpoint>/<bucket>/<key>`), which MinIO, Garage and
    /// endpoints reached by IP need; virtual-hosted style otherwise.
    pub path_style: bool,
}

impl std::fmt::Debug for S3Options {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("S3Options")
            .field("endpoint", &self.endpoint)
            .field("region", &self.region)
            .field("bucket", &self.bucket)
            .field("path_style", &self.path_style)
            .finish_non_exhaustive()
    }
}

/// One S3 bucket as a [`FileStore`].
#[derive(Debug, Clone)]
pub struct S3FileStore {
    client: Client,
    bucket: Bucket,
    credentials: Credentials,
    read_limit: Option<u64>,
}

impl S3FileStore {
    /// Fails on a malformed endpoint; nothing is sent until the first call.
    pub fn new(options: &S3Options, client: Client) -> Result<Self, PortError> {
        let endpoint: Url = options.endpoint.parse().map_err(PortError::backend)?;
        let style = if options.path_style {
            UrlStyle::Path
        } else {
            UrlStyle::VirtualHost
        };
        let bucket = Bucket::new(
            endpoint,
            style,
            options.bucket.clone(),
            options.region.clone(),
        )
        .map_err(|error| PortError::backend(format!("S3 bucket {}: {error:?}", options.bucket)))?;
        Ok(Self {
            client,
            bucket,
            credentials: Credentials::new(
                options.access_key_id.clone(),
                options.secret_access_key.clone(),
            ),
            read_limit: None,
        })
    }

    /// Refuse to read more than `bytes` into memory at once ([`FileStore::get`]
    /// and [`FileStore::get_range`]): a server that holds a few large files
    /// whole runs out of memory. [`FileStore::open`] streams, and has no limit.
    #[must_use]
    pub fn with_read_limit(mut self, bytes: u64) -> Self {
        self.read_limit = Some(bytes);
        self
    }

    /// The body, unless it is over the read limit.
    async fn read_whole(
        &self,
        key: &str,
        response: reqwest::Response,
    ) -> Result<Vec<u8>, PortError> {
        if let Some(limit) = self.read_limit
            && let Some(length) = response.content_length()
            && length > limit
        {
            return Err(PortError::backend(format!(
                "S3 get {key}: {length} bytes are too many to read whole (at most {limit})"
            )));
        }
        let bytes = response.bytes().await.map_err(PortError::backend)?;
        Ok(bytes.to_vec())
    }

    pub fn bucket_name(&self) -> &str {
        self.bucket.name()
    }

    /// Creates the bucket when the store doesn't have it yet (`S3_ENSURE_BUCKETS`,
    /// for the object store a self-hosted chart bundles). `true` when it was
    /// created. A store that answers anything else to the existence check
    /// (wrong keys, no access) is an error, not a reason to create it.
    pub async fn ensure_bucket(&self) -> Result<bool, PortError> {
        let url = self
            .bucket
            .head_bucket(Some(&self.credentials))
            .sign(SIGNED_FOR);
        let response = self.send(Method::HEAD, url, HeaderMap::new(), None).await?;
        match response.status() {
            status if status.is_success() => return Ok(false),
            StatusCode::NOT_FOUND => {}
            _ => return Err(Self::refused(response, "head bucket").await),
        }
        let action = self.bucket.create_bucket(&self.credentials);
        let body = action.body();
        let url = action.sign(SIGNED_FOR);
        let response = self
            .send(Method::PUT, url, HeaderMap::new(), Some(body.into_bytes()))
            .await?;
        match response.status() {
            status if status.is_success() => Ok(true),
            // Another replica created it first.
            StatusCode::CONFLICT => Ok(false),
            _ => Err(Self::refused(response, "create bucket").await),
        }
    }

    fn check(key: &str) -> Result<(), PortError> {
        if is_safe_key(key) {
            Ok(())
        } else {
            Err(unsafe_key(key))
        }
    }

    /// Send a signed request with the signed headers, and fail on an error
    /// status other than the ones the caller handles.
    async fn send(
        &self,
        method: Method,
        url: Url,
        headers: HeaderMap,
        body: Option<Vec<u8>>,
    ) -> Result<reqwest::Response, PortError> {
        let mut request = self.client.request(method, url).headers(headers);
        if let Some(body) = body {
            // S3 needs a length even for an empty body (reqwest leaves it out).
            request = request.header(CONTENT_LENGTH, body.len()).body(body);
        }
        send_patiently(request).await
    }

    async fn refused(response: reqwest::Response, what: &str) -> PortError {
        let status = response.status();
        let body = response.text().await.unwrap_or_default();
        let detail: String = body.chars().take(300).collect();
        PortError::backend(format!("S3 {what}: {status}: {detail}"))
    }
}

/// Sends `request`, again while the store is too busy for it. A streamed body
/// can't be sent twice: such a request gets one try, and whoever has the bytes
/// repeats it.
async fn send_patiently(
    mut request: reqwest::RequestBuilder,
) -> Result<reqwest::Response, PortError> {
    let mut wait = BUSY_WAIT;
    for _ in 1..BUSY_TRIES {
        let Some(again) = request.try_clone() else {
            break;
        };
        let response = request.send().await.map_err(PortError::backend)?;
        if response.status() != StatusCode::SERVICE_UNAVAILABLE {
            return Ok(response);
        }
        tokio::time::sleep(wait).await;
        wait *= 2;
        request = again;
    }
    request.send().await.map_err(PortError::backend)
}

fn header_map(pairs: impl Iterator<Item = (String, String)>) -> Result<HeaderMap, PortError> {
    let mut headers = HeaderMap::new();
    for (name, value) in pairs {
        let name =
            reqwest::header::HeaderName::from_bytes(name.as_bytes()).map_err(PortError::backend)?;
        let value = reqwest::header::HeaderValue::from_str(&value).map_err(PortError::backend)?;
        headers.insert(name, value);
    }
    Ok(headers)
}

/// A metadata value as a header. S3 metadata is printable ASCII and a store
/// refuses the signature of anything else, so a file name with an accent, or
/// with the narrow space iOS writes before "PM", goes encoded. So does a value
/// that already looks encoded, or it would come back changed.
fn metadata_to_header(value: &str) -> String {
    let plain = value.bytes().all(|byte| (b' '..=b'~').contains(&byte))
        && value.trim() == value
        && !value.starts_with(ENCODED_START);
    if plain {
        return value.to_owned();
    }
    format!("{ENCODED_START}{}{ENCODED_END}", STANDARD.encode(value))
}

/// The metadata value a header stands for; anything not encoded is itself.
fn metadata_from_header(header: &str) -> String {
    header
        .strip_prefix(ENCODED_START)
        .and_then(|rest| rest.strip_suffix(ENCODED_END))
        .and_then(|encoded| STANDARD.decode(encoded).ok())
        .and_then(|bytes| String::from_utf8(bytes).ok())
        .unwrap_or_else(|| header.to_owned())
}

/// The headers an object is stored with, `create_only` aside.
fn object_headers(options: &PutOptions) -> Vec<(String, String)> {
    let mut headers = Vec::new();
    if let Some(content_type) = &options.content_type {
        headers.push(("content-type".to_owned(), content_type.clone()));
    }
    if let Some(disposition) = &options.content_disposition {
        headers.push(("content-disposition".to_owned(), disposition.clone()));
    }
    for (name, value) in &options.metadata {
        headers.push((
            format!("{META_PREFIX}{}", name.to_ascii_lowercase()),
            metadata_to_header(value),
        ));
    }
    headers
}

/// The body as it arrives; a store that stops sending ends it with an error.
fn body_stream(response: reqwest::Response) -> ByteStream {
    let chunks = Box::pin(response.bytes_stream());
    Box::pin(stream::unfold(Some(chunks), |chunks| async move {
        let mut chunks = chunks?;
        match tokio::time::timeout(STALL_TIMEOUT, chunks.next()).await {
            Ok(None) => None,
            Ok(Some(Ok(bytes))) => Some((Ok(bytes), Some(chunks))),
            Ok(Some(Err(error))) => Some((Err(PortError::backend(error)), None)),
            Err(_) => Some((Err(PortError::backend("the object store stalled")), None)),
        }
    }))
}

/// What the response headers say about the object.
fn info_of(headers: &HeaderMap, size: Option<u64>) -> ObjectInfo {
    let text = |value: &reqwest::header::HeaderValue| value.to_str().ok().map(str::to_owned);
    let metadata: BTreeMap<String, String> = headers
        .iter()
        .filter_map(|(name, value)| {
            let key = name.as_str().strip_prefix(META_PREFIX)?;
            Some((key.to_owned(), metadata_from_header(&text(value)?)))
        })
        .collect();
    ObjectInfo {
        size: size.unwrap_or_else(|| {
            headers
                .get(CONTENT_LENGTH)
                .and_then(|value| value.to_str().ok()?.parse().ok())
                .unwrap_or(0)
        }),
        content_type: headers.get(CONTENT_TYPE).and_then(text),
        content_disposition: headers.get(CONTENT_DISPOSITION).and_then(text),
        etag: etag_of(headers),
        metadata,
    }
}

/// The `ETag` header without its quotes.
fn etag_of(headers: &HeaderMap) -> Option<String> {
    let value = headers.get(ETAG)?.to_str().ok()?;
    let value = value.strip_prefix("W/").unwrap_or(value);
    Some(value.trim_matches('"').to_owned())
}

/// S3's `LastModified` (`2026-11-18T03:00:00.000Z`) in milliseconds since 1970.
fn modified_ms(text: &str) -> Option<i64> {
    text.parse::<jiff::Timestamp>()
        .ok()
        .map(jiff::Timestamp::as_millisecond)
}

/// `bytes <first>-<last>/<size>` from a 206's `Content-Range`.
fn content_range(headers: &HeaderMap) -> Option<(u64, u64, u64)> {
    let value = headers.get(CONTENT_RANGE)?.to_str().ok()?;
    let (span, size) = value.strip_prefix("bytes ")?.split_once('/')?;
    let (first, last) = span.split_once('-')?;
    let (first, last): (u64, u64) = (first.trim().parse().ok()?, last.trim().parse().ok()?);
    let size = size.trim().parse().ok()?;
    (last >= first).then(|| (first, last - first + 1, size))
}

impl FileStore for S3FileStore {
    async fn put(
        &self,
        key: &str,
        bytes: Vec<u8>,
        options: &PutOptions,
    ) -> Result<Option<Stored>, PortError> {
        Self::check(key)?;
        let mut action = self.bucket.put_object(Some(&self.credentials), key);
        let mut signed = object_headers(options);
        if options.create_only {
            signed.push(("if-none-match".to_owned(), "*".to_owned()));
        }
        for (name, value) in &signed {
            action.headers_mut().insert(name.clone(), value.clone());
        }
        let url = action.sign(SIGNED_FOR);
        let response = self
            .send(
                Method::PUT,
                url,
                header_map(signed.into_iter())?,
                Some(bytes),
            )
            .await?;
        match response.status() {
            status if status.is_success() => Ok(Some(Stored {
                etag: etag_of(response.headers()),
            })),
            // The key is taken (412), or another conditional write to it is
            // in flight (409, AWS).
            StatusCode::PRECONDITION_FAILED | StatusCode::CONFLICT if options.create_only => {
                Ok(None)
            }
            _ => Err(Self::refused(response, &format!("put {key}")).await),
        }
    }

    async fn get_range(
        &self,
        key: &str,
        range: ByteRange,
    ) -> Result<Option<RangedObject>, PortError> {
        Self::check(key)?;
        let url = self
            .bucket
            .get_object(Some(&self.credentials), key)
            .sign(SIGNED_FOR);
        let headers = header_map(std::iter::once((RANGE.to_string(), range.header())))?;
        let response = self.send(Method::GET, url, headers, None).await?;
        match response.status() {
            StatusCode::NOT_FOUND => Ok(None),
            StatusCode::PARTIAL_CONTENT => {
                let headers = response.headers().clone();
                let bytes = self.read_whole(key, response).await?;
                let Some((offset, length, size)) = content_range(&headers) else {
                    return Err(PortError::backend(format!(
                        "S3 get {key}: a 206 without a Content-Range"
                    )));
                };
                Ok(Some(RangedObject {
                    info: info_of(&headers, Some(size)),
                    bytes,
                    range: Some((offset, length)),
                }))
            }
            // The store ignored the range: cut it here.
            StatusCode::OK => {
                let headers = response.headers().clone();
                let bytes = self.read_whole(key, response).await?;
                let size = u64::try_from(bytes.len()).unwrap_or(u64::MAX);
                let object = StoredObject {
                    info: info_of(&headers, Some(size)),
                    bytes,
                };
                Ok(Some(RangedObject::slice(object, range)))
            }
            // Past the end: the whole object, as the default does.
            StatusCode::RANGE_NOT_SATISFIABLE => {
                Ok(self.get(key).await?.map(|object| RangedObject {
                    info: object.info,
                    bytes: object.bytes,
                    range: None,
                }))
            }
            _ => Err(Self::refused(response, &format!("get {key}")).await),
        }
    }

    async fn open(
        &self,
        key: &str,
        range: Option<ByteRange>,
    ) -> Result<Option<OpenedObject>, PortError> {
        Self::check(key)?;
        let mut range = range;
        loop {
            let url = self
                .bucket
                .get_object(Some(&self.credentials), key)
                .sign(SIGNED_FOR);
            let mut request = self.client.get(url).timeout(STREAM_TIMEOUT);
            if let Some(range) = range {
                request = request.header(RANGE, range.header());
            }
            let response = tokio::time::timeout(STALL_TIMEOUT, send_patiently(request))
                .await
                .map_err(|_| PortError::backend(format!("S3 get {key}: no answer")))??;
            let (size, served) = match response.status() {
                StatusCode::NOT_FOUND => return Ok(None),
                // Past the end: the whole object, as `get_range` does.
                StatusCode::RANGE_NOT_SATISFIABLE if range.is_some() => {
                    range = None;
                    continue;
                }
                StatusCode::PARTIAL_CONTENT => {
                    let Some((offset, length, size)) = content_range(response.headers()) else {
                        return Err(PortError::backend(format!(
                            "S3 get {key}: a 206 without a Content-Range"
                        )));
                    };
                    (Some(size), Some((offset, length)))
                }
                // Without a range, or the store ignored it: all of it.
                status if status.is_success() => (None, None),
                _ => return Err(Self::refused(response, &format!("get {key}")).await),
            };
            return Ok(Some(OpenedObject {
                info: info_of(response.headers(), size),
                range: served,
                bytes: body_stream(response),
            }));
        }
    }

    fn multipart(&self, _key: &str) -> Option<&dyn MultipartStore> {
        Some(self)
    }

    async fn get(&self, key: &str) -> Result<Option<StoredObject>, PortError> {
        Self::check(key)?;
        let url = self
            .bucket
            .get_object(Some(&self.credentials), key)
            .sign(SIGNED_FOR);
        let response = self.send(Method::GET, url, HeaderMap::new(), None).await?;
        match response.status() {
            StatusCode::NOT_FOUND => Ok(None),
            status if status.is_success() => {
                let headers = response.headers().clone();
                let bytes = self.read_whole(key, response).await?;
                let size = u64::try_from(bytes.len()).unwrap_or(u64::MAX);
                Ok(Some(StoredObject {
                    info: info_of(&headers, Some(size)),
                    bytes,
                }))
            }
            _ => Err(Self::refused(response, &format!("get {key}")).await),
        }
    }

    async fn head(&self, key: &str) -> Result<Option<ObjectInfo>, PortError> {
        Self::check(key)?;
        let url = self
            .bucket
            .head_object(Some(&self.credentials), key)
            .sign(SIGNED_FOR);
        let response = self.send(Method::HEAD, url, HeaderMap::new(), None).await?;
        match response.status() {
            StatusCode::NOT_FOUND => Ok(None),
            status if status.is_success() => Ok(Some(info_of(response.headers(), None))),
            _ => Err(Self::refused(response, &format!("head {key}")).await),
        }
    }

    async fn delete(&self, key: &str) -> Result<(), PortError> {
        Self::check(key)?;
        let url = self
            .bucket
            .delete_object(Some(&self.credentials), key)
            .sign(SIGNED_FOR);
        let response = self
            .send(Method::DELETE, url, HeaderMap::new(), None)
            .await?;
        // Deleting a missing object is a success in S3 already (204); some
        // compatible stores answer 404.
        if response.status().is_success() || response.status() == StatusCode::NOT_FOUND {
            Ok(())
        } else {
            Err(Self::refused(response, &format!("delete {key}")).await)
        }
    }

    async fn delete_many(&self, keys: &[String]) -> Result<(), PortError> {
        let mut unique: Vec<&String> = Vec::with_capacity(keys.len());
        for key in keys {
            Self::check(key)?;
            if !unique.contains(&key) {
                unique.push(key);
            }
        }
        for batch in unique.chunks(DELETE_BATCH) {
            let objects: Vec<ObjectIdentifier> = batch
                .iter()
                .map(|key| ObjectIdentifier::new((*key).clone()))
                .collect();
            let mut action = self
                .bucket
                .delete_objects(Some(&self.credentials), objects.iter());
            action.set_quiet(true);
            let url = action.sign(SIGNED_FOR);
            let (body, content_md5) = action.body_with_md5();
            let headers = header_map(std::iter::once(("content-md5".to_owned(), content_md5)))?;
            let response = self
                .send(Method::POST, url, headers, Some(body.into_bytes()))
                .await?;
            if !response.status().is_success() {
                return Err(Self::refused(response, "delete objects").await);
            }
            let text = response.text().await.map_err(PortError::backend)?;
            let result = DeleteObjectsResponse::parse(&text).map_err(|error| {
                PortError::backend(format!("S3 delete objects response: {error}"))
            })?;
            if let Some(failed) = result.errors.first() {
                return Err(PortError::backend(format!(
                    "S3 delete objects: {} of {} failed, first {}: {} {}",
                    result.errors.len(),
                    batch.len(),
                    failed.key,
                    failed.code,
                    failed.message
                )));
            }
        }
        Ok(())
    }

    /// `ListObjectsV2` under `prefix`, page after page (1,000 keys each).
    async fn list(&self, prefix: &str) -> Result<Vec<ListedObject>, PortError> {
        // A prefix may end in a slash; its segments must still be safe.
        if !prefix.is_empty() {
            Self::check(prefix.trim_end_matches('/'))?;
        }
        let mut listed = Vec::new();
        let mut token: Option<String> = None;
        loop {
            let mut action = self.bucket.list_objects_v2(Some(&self.credentials));
            action.with_prefix(prefix);
            if let Some(token) = &token {
                action.with_continuation_token(token.clone());
            }
            let url = action.sign(SIGNED_FOR);
            let response = self.send(Method::GET, url, HeaderMap::new(), None).await?;
            if !response.status().is_success() {
                return Err(Self::refused(response, &format!("list {prefix}")).await);
            }
            let text = response.text().await.map_err(PortError::backend)?;
            let page = ListObjectsV2::parse_response(&text).map_err(|error| {
                PortError::backend(format!("S3 list objects response: {error}"))
            })?;
            listed.extend(page.contents.into_iter().map(|object| ListedObject {
                last_modified_ms: object.last_modified.as_deref().and_then(modified_ms),
                size: object.size.unwrap_or(0),
                key: object.key,
            }));
            match page.next_continuation_token {
                Some(next) => token = Some(next),
                None => break,
            }
        }
        Ok(listed)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn store(path_style: bool) -> S3FileStore {
        S3FileStore::new(
            &S3Options {
                endpoint: "http://minio:9000".to_owned(),
                region: "us-east-1".to_owned(),
                bucket: "weldsuite-private".to_owned(),
                access_key_id: "key".to_owned(),
                secret_access_key: "secret".to_owned(),
                path_style,
            },
            Client::new(),
        )
        .expect("a valid endpoint")
    }

    /// A store that is busy twice and then takes the request, and one that
    /// stays busy.
    #[tokio::test]
    async fn a_busy_store_is_asked_again() {
        use std::sync::Arc;
        use std::sync::atomic::{AtomicU32, Ordering};

        use axum::body::Bytes;

        let asked = Arc::new(AtomicU32::new(0));
        let seen = Arc::clone(&asked);
        let answer = move |method: axum::http::Method, body: Bytes| {
            let before = seen.fetch_add(1, Ordering::Relaxed);
            async move {
                if method == Method::DELETE || before < 2 {
                    return (StatusCode::SERVICE_UNAVAILABLE, Bytes::new());
                }
                assert_eq!(body, "all of it", "the body is sent again");
                (StatusCode::OK, Bytes::new())
            }
        };
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0")
            .await
            .expect("a port");
        let address = listener.local_addr().expect("address");
        let app = axum::Router::new().fallback(answer);
        tokio::spawn(async move { axum::serve(listener, app).await });

        let options = S3Options {
            endpoint: format!("http://{address}"),
            region: "us-east-1".to_owned(),
            bucket: "b".to_owned(),
            access_key_id: "key".to_owned(),
            secret_access_key: "secret".to_owned(),
            path_style: true,
        };
        let store = S3FileStore::new(&options, Client::new()).expect("a valid endpoint");
        let options = PutOptions::default();
        let put = store.put("a.txt", b"all of it".to_vec(), &options);
        assert!(put.await.expect("stored in the end").is_some());
        assert_eq!(asked.swap(0, Ordering::Relaxed), 3);

        let error = store.delete("a.txt").await.expect_err("still busy");
        assert!(error.to_string().contains("503"), "{error}");
        assert_eq!(asked.load(Ordering::Relaxed), BUSY_TRIES);
    }

    #[test]
    fn urls_follow_the_style() {
        let path = store(true);
        assert_eq!(
            path.bucket.object_url("workspaces/o/a.pdf").as_str(),
            "http://minio:9000/weldsuite-private/workspaces/o/a.pdf"
        );
        let host = store(false);
        assert_eq!(
            host.bucket.object_url("workspaces/o/a.pdf").as_str(),
            "http://weldsuite-private.minio:9000/workspaces/o/a.pdf"
        );
        assert!(
            format!(
                "{:?}",
                S3Options {
                    endpoint: String::new(),
                    region: String::new(),
                    bucket: String::new(),
                    access_key_id: "AKIA".to_owned(),
                    secret_access_key: "very-secret".to_owned(),
                    path_style: true,
                }
            )
            .find("very-secret")
            .is_none()
        );
    }

    #[test]
    fn metadata_comes_from_x_amz_meta_headers() {
        let headers = header_map(
            [
                ("content-type".to_owned(), "application/pdf".to_owned()),
                ("content-length".to_owned(), "12".to_owned()),
                ("x-amz-meta-sha256".to_owned(), "abc".to_owned()),
                ("etag".to_owned(), "\"x\"".to_owned()),
            ]
            .into_iter(),
        )
        .expect("valid headers");
        let info = info_of(&headers, None);
        assert_eq!(info.size, 12);
        assert_eq!(info.content_type.as_deref(), Some("application/pdf"));
        assert_eq!(info.metadata.len(), 1);
        assert_eq!(info.metadata.get("sha256").map(String::as_str), Some("abc"));
        assert_eq!(info.etag.as_deref(), Some("x"));
    }

    #[test]
    fn metadata_survives_the_trip_through_a_header() {
        for (value, plain) in [
            ("plan 100%.pdf", true),
            ("", true),
            ("Photo Dec 29, 2026 at 4.47\u{202f}PM.jpeg", false),
            ("Müller 🎉.pdf", false),
            ("line\r\nbreak.txt", false),
            (" edge ", false),
            ("=?UTF-8?B?YWJj?=", false),
        ] {
            let options = PutOptions::default().with_metadata("fileName", value);
            let headers = object_headers(&options);
            assert_eq!(headers[0].1 == value, plain, "{value:?}");
            assert!(headers[0].1.bytes().all(|b| (b' '..=b'~').contains(&b)));
            let info = info_of(&header_map(headers.into_iter()).expect("headers"), None);
            assert_eq!(
                info.metadata.get("filename").map(String::as_str),
                Some(value)
            );
        }
        // Not an encoding of anything: left alone.
        assert_eq!(metadata_from_header("=?UTF-8?B?*?="), "=?UTF-8?B?*?=");
    }

    #[test]
    fn partial_content_ranges() {
        let headers = header_map(std::iter::once((
            "content-range".to_owned(),
            "bytes 2-4/10".to_owned(),
        )))
        .expect("valid headers");
        assert_eq!(content_range(&headers), Some((2, 3, 10)));
        let weak = header_map(std::iter::once(("etag".to_owned(), "W/\"abc\"".to_owned())))
            .expect("valid headers");
        assert_eq!(etag_of(&weak).as_deref(), Some("abc"));
    }

    #[test]
    fn listings_carry_the_modification_time() {
        assert_eq!(
            modified_ms("2026-11-18T03:00:00.000Z"),
            Some(1_794_970_800_000)
        );
        assert_eq!(modified_ms("yesterday"), None);
        let page = ListObjectsV2::parse_response(
            r#"<?xml version="1.0" encoding="UTF-8"?>
<ListBucketResult xmlns="http://s3.amazonaws.com/doc/2006-03-01/">
  <Name>weldsuite-panel</Name><Prefix>lake/</Prefix><KeyCount>1</KeyCount><MaxKeys>1000</MaxKeys>
  <IsTruncated>false</IsTruncated><EncodingType>url</EncodingType>
  <Contents><Key>lake/panel/events_v1/data/a%3Db.parquet</Key><LastModified>2026-11-18T03:00:00.000Z</LastModified><ETag>"x"</ETag><Size>12</Size><StorageClass>STANDARD</StorageClass></Contents>
</ListBucketResult>"#,
        )
        .expect("a page");
        assert_eq!(
            page.contents[0].key,
            "lake/panel/events_v1/data/a=b.parquet"
        );
        assert!(page.next_continuation_token.is_none());
    }

    #[tokio::test]
    async fn unsafe_keys_never_reach_the_store() {
        let store = store(true);
        assert!(store.get("a/../b").await.is_err());
        assert!(
            store
                .delete_many(&["ok/key".to_owned(), "../x".to_owned()])
                .await
                .is_err()
        );
        assert!(store.list("lake/../other/").await.is_err());
    }
}
