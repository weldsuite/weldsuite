//! The files of earlier releases of the platform SPA, for tabs that are still
//! open on one.
//!
//! Every release names its chunks by their content, and an image carries only
//! its own. A tab that was open before the release loads a screen's code the
//! first time that screen is opened, so without the old files the screen
//! fails until the tab is reloaded, which would end the call it is in.
//!
//! So each server copies its build's `/assets/` files to the private bucket
//! ([`SpaArchive::keep`]), and [`crate::spa`] looks there for one its own
//! image doesn't have ([`SpaArchive::respond`]).
//!
//! - `platform-builds/assets/<name>`: the files, uploaded once (a name is its
//!   content), gzipped when the image has a `.gz` of it.
//! - `platform-builds/builds/<id>.json`: which files a build has, and when a
//!   server last ran it. Its servers write it again every [`SYNC_EVERY`].
//!
//! A file no build of the last [`KEEP`] has is deleted. After that a tab
//! still open on the old release reloads as it did before
//! (`apps/web/platform/lib/chunk-reload.ts`).

use std::collections::{BTreeMap, BTreeSet, HashSet};
use std::fmt;
use std::hash::{DefaultHasher, Hash, Hasher};
use std::path::{Path, PathBuf};
use std::sync::Arc;
use std::time::{Duration, SystemTime, UNIX_EPOCH};

use axum::body::Body;
use axum::http::{HeaderMap, HeaderValue, header};
use axum::response::{IntoResponse, Response};
use futures_util::{StreamExt, TryStreamExt, stream};
use serde::{Deserialize, Serialize};
use tokio::sync::watch;
use weldsuite_ports::{DynFileStore, PortError, PutOptions, is_safe_key};

const ASSETS_PREFIX: &str = "platform-builds/assets/";
const BUILDS_PREFIX: &str = "platform-builds/builds/";

/// The object metadata that names a stored file's `Content-Encoding`.
const ENCODING: &str = "encoding";
const GZIP: &str = "gzip";

/// How long a build's files stay after its last server stopped.
const KEEP: Duration = Duration::from_hours(7 * 24);
/// How often a server says that its build still runs.
const SYNC_EVERY: Duration = Duration::from_hours(12);
/// How soon a sync that failed is tried again.
const RETRY_AFTER: Duration = Duration::from_mins(5);
/// Files copied at the same time.
const UPLOADS: usize = 8;
/// Keys deleted at a time.
const DELETES: usize = 500;

/// A build's record in the bucket.
#[derive(Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct Build {
    /// When a server last ran it, milliseconds since 1970.
    seen_at_ms: u64,
    files: BTreeSet<String>,
}

/// What a sync did.
#[derive(Debug, PartialEq, Eq)]
struct Synced {
    files: usize,
    uploaded: usize,
    deleted: usize,
}

pub(crate) struct SpaArchive {
    store: Arc<dyn DynFileStore>,
}

impl fmt::Debug for SpaArchive {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.debug_struct("SpaArchive").finish_non_exhaustive()
    }
}

impl SpaArchive {
    pub(crate) fn new(store: Arc<dyn DynFileStore>) -> Self {
        Self { store }
    }

    /// An earlier build's file `name` (its path under `/assets/`), without
    /// cache headers; `None` when no build of the last week has it, or when
    /// the store can't say.
    pub(crate) async fn respond(&self, name: &str, request: &HeaderMap) -> Option<Response> {
        if !is_asset_name(name) {
            return None;
        }
        let object = match self
            .store
            .open_boxed(&format!("{ASSETS_PREFIX}{name}"), None)
            .await
        {
            Ok(object) => object?,
            Err(error) => {
                tracing::warn!(%error, name, "an earlier release's file could not be read");
                return None;
            }
        };
        let gzipped = object
            .info
            .metadata
            .get(ENCODING)
            .is_some_and(|encoding| encoding == GZIP);
        if gzipped && !accepts_gzip(request) {
            return None;
        }
        let length = object.length();
        let content_type = object
            .info
            .content_type
            .as_deref()
            .and_then(|value| HeaderValue::from_str(value).ok())
            .unwrap_or(HeaderValue::from_static("application/octet-stream"));
        let mut response = Body::from_stream(object.bytes).into_response();
        let headers = response.headers_mut();
        headers.insert(header::CONTENT_TYPE, content_type);
        headers.insert(header::CONTENT_LENGTH, HeaderValue::from(length));
        if gzipped {
            headers.insert(header::CONTENT_ENCODING, HeaderValue::from_static(GZIP));
            headers.insert(header::VARY, HeaderValue::from_static("accept-encoding"));
        }
        Some(response)
    }

    /// Keeps the build in `root` in the bucket while this server runs, until
    /// `stop` changes. A failure is logged and tried again; the server
    /// serves its own files meanwhile.
    pub(crate) async fn keep(self: Arc<Self>, root: PathBuf, mut stop: watch::Receiver<bool>) {
        let work = async {
            loop {
                let wait = match self.sync(&root, now_ms()).await {
                    Ok(synced) => {
                        tracing::info!(
                            files = synced.files,
                            uploaded = synced.uploaded,
                            deleted = synced.deleted,
                            "this release's platform files are kept for open tabs"
                        );
                        SYNC_EVERY
                    }
                    Err(error) => {
                        tracing::warn!(%error, "this release's platform files could not be kept; trying again");
                        RETRY_AFTER
                    }
                };
                tokio::time::sleep(wait).await;
            }
        };
        tokio::select! {
            () = work => {}
            _ = stop.changed() => {}
        }
    }

    /// Records the build in `root`, uploads its files the bucket lacks, and
    /// deletes the ones no recent build has.
    async fn sync(&self, root: &Path, now_ms: u64) -> Result<Synced, PortError> {
        let assets = root.join("assets");
        let files = tokio::task::spawn_blocking(move || build_files(&assets))
            .await
            .map_err(PortError::backend)?
            .map_err(PortError::backend)?;
        let own = Build {
            seen_at_ms: now_ms,
            files: files.keys().cloned().collect(),
        };
        // The record goes first: from here on no other server deletes these.
        let record = serde_json::to_vec(&own).map_err(PortError::backend)?;
        self.store
            .put_boxed(
                &format!("{BUILDS_PREFIX}{}.json", build_id(&own.files)),
                record,
                &PutOptions::content_type("application/json"),
            )
            .await?;

        let stored: HashSet<String> = self
            .store
            .list_boxed(ASSETS_PREFIX)
            .await?
            .into_iter()
            .map(|object| object.key)
            .collect();
        let missing: Vec<(String, PathBuf)> = files
            .iter()
            .filter(|(name, _)| !stored.contains(&format!("{ASSETS_PREFIX}{name}")))
            .map(|(name, path)| (name.clone(), path.clone()))
            .collect();
        let uploaded = missing.len();
        stream::iter(missing)
            .map(|(name, path)| self.upload(name, path))
            .buffer_unordered(UPLOADS)
            .try_collect::<()>()
            .await?;

        let deleted = self.delete_old(stored, own.files, now_ms).await?;
        Ok(Synced {
            files: files.len(),
            uploaded,
            deleted,
        })
    }

    async fn upload(&self, name: String, path: PathBuf) -> Result<(), PortError> {
        let mut options = PutOptions::content_type(content_type(&name));
        let mut gzip = path.as_os_str().to_owned();
        gzip.push(".gz");
        let bytes = match tokio::fs::read(&gzip).await {
            Ok(bytes) => {
                options = options.with_metadata(ENCODING, GZIP);
                bytes
            }
            Err(error) if error.kind() == std::io::ErrorKind::NotFound => {
                tokio::fs::read(path).await.map_err(PortError::backend)?
            }
            Err(error) => return Err(PortError::backend(error)),
        };
        self.store
            .put_boxed(&format!("{ASSETS_PREFIX}{name}"), bytes, &options)
            .await?;
        Ok(())
    }

    /// Deletes the records of builds not seen for [`KEEP`], and the `stored`
    /// files only they had. A record that can't be read ends it before
    /// anything is deleted.
    async fn delete_old(
        &self,
        stored: HashSet<String>,
        own: BTreeSet<String>,
        now_ms: u64,
    ) -> Result<usize, PortError> {
        let keep_ms = u64::try_from(KEEP.as_millis()).unwrap_or(u64::MAX);
        let mut kept = own;
        let mut old_records = Vec::new();
        for record in self.store.list_boxed(BUILDS_PREFIX).await? {
            let Some(object) = self.store.get_boxed(&record.key).await? else {
                continue;
            };
            let build: Build = serde_json::from_slice(&object.bytes).map_err(PortError::backend)?;
            if now_ms.saturating_sub(build.seen_at_ms) > keep_ms {
                old_records.push(record.key);
            } else {
                kept.extend(build.files);
            }
        }
        let old_files: Vec<String> = stored
            .into_iter()
            .filter(|key| {
                key.strip_prefix(ASSETS_PREFIX)
                    .is_some_and(|name| !kept.contains(name))
            })
            .collect();
        // The files first: a record that is still there gets them deleted on
        // the next try.
        for keys in old_files.chunks(DELETES).chain(old_records.chunks(DELETES)) {
            self.store.delete_many_boxed(keys).await?;
        }
        Ok(old_files.len())
    }
}

/// The build's files by their path under `/assets/`. Not the compressed
/// copies, source maps, or the 404 page.
fn build_files(assets: &Path) -> std::io::Result<BTreeMap<String, PathBuf>> {
    let mut files = BTreeMap::new();
    let mut directories = vec![(assets.to_owned(), String::new())];
    while let Some((directory, prefix)) = directories.pop() {
        for entry in std::fs::read_dir(directory)? {
            let entry = entry?;
            let Ok(name) = entry.file_name().into_string() else {
                continue;
            };
            let name = format!("{prefix}{name}");
            let kind = entry.file_type()?;
            if kind.is_dir() {
                directories.push((entry.path(), format!("{name}/")));
            } else if kind.is_file()
                && is_asset_name(&name)
                && !matches!(extension(&name), "br" | "gz" | "map" | "html")
            {
                files.insert(name, entry.path());
            }
        }
    }
    Ok(files)
}

/// The names Vite gives its output, which need no decoding in a URL.
fn is_asset_name(name: &str) -> bool {
    is_safe_key(name)
        && name
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'/' | b'.' | b'_' | b'-' | b'~'))
}

fn extension(name: &str) -> &str {
    name.rsplit_once('.').map_or("", |(_, extension)| extension)
}

fn content_type(name: &str) -> &'static str {
    match extension(name) {
        "js" | "mjs" => "text/javascript",
        "css" => "text/css",
        "json" => "application/json",
        "wasm" => "application/wasm",
        "svg" => "image/svg+xml",
        "png" => "image/png",
        "jpg" | "jpeg" => "image/jpeg",
        "gif" => "image/gif",
        "webp" => "image/webp",
        "avif" => "image/avif",
        "ico" => "image/x-icon",
        "woff2" => "font/woff2",
        "woff" => "font/woff",
        "ttf" => "font/ttf",
        "mp3" => "audio/mpeg",
        "ogg" => "audio/ogg",
        "wav" => "audio/wav",
        "mp4" => "video/mp4",
        "webm" => "video/webm",
        "pdf" => "application/pdf",
        "txt" => "text/plain; charset=utf-8",
        _ => "application/octet-stream",
    }
}

/// The same for every server of one build.
fn build_id(files: &BTreeSet<String>) -> String {
    let mut hasher = DefaultHasher::new();
    files.hash(&mut hasher);
    format!("{:016x}", hasher.finish())
}

fn accepts_gzip(request: &HeaderMap) -> bool {
    request
        .get_all(header::ACCEPT_ENCODING)
        .iter()
        .filter_map(|value| value.to_str().ok())
        .flat_map(|value| value.split(','))
        .any(|coding| {
            let (name, quality) = coding.split_once(';').unwrap_or((coding, ""));
            let refused = quality
                .trim()
                .strip_prefix("q=")
                .and_then(|q| q.parse::<f32>().ok())
                .is_some_and(|q| q <= 0.0);
            matches!(name.trim(), "gzip" | "*") && !refused
        })
}

fn now_ms() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .ok()
        .and_then(|elapsed| u64::try_from(elapsed.as_millis()).ok())
        .unwrap_or(0)
}

#[cfg(test)]
mod tests {
    use http_body_util::BodyExt;
    use weldsuite_ports::MemoryFileStore;

    use super::*;

    const DAY_MS: u64 = 24 * 60 * 60 * 1000;

    /// A build with `files` under `assets/`, in a fresh temporary directory.
    struct TestBuild(PathBuf);

    impl TestBuild {
        fn new(name: &str, files: &[(&str, &str)]) -> Self {
            let root = std::env::temp_dir().join(format!(
                "weldsuite-spa-archive-{}-{name}",
                std::process::id()
            ));
            let _ = std::fs::remove_dir_all(&root);
            for (path, content) in files {
                let path = root.join("assets").join(path);
                std::fs::create_dir_all(path.parent().expect("parent")).expect("mkdir");
                std::fs::write(path, content).expect("write");
            }
            Self(root)
        }
    }

    impl Drop for TestBuild {
        fn drop(&mut self) {
            let _ = std::fs::remove_dir_all(&self.0);
        }
    }

    fn archive() -> (Arc<MemoryFileStore>, SpaArchive) {
        let store = Arc::new(MemoryFileStore::default());
        let archive = SpaArchive::new(Arc::clone(&store) as Arc<dyn DynFileStore>);
        (store, archive)
    }

    fn assets(store: &MemoryFileStore) -> Vec<String> {
        store
            .keys()
            .iter()
            .filter_map(|key| key.strip_prefix(ASSETS_PREFIX).map(str::to_owned))
            .collect()
    }

    fn gzip() -> HeaderMap {
        HeaderMap::from_iter([(
            header::ACCEPT_ENCODING,
            HeaderValue::from_static("gzip, deflate, br"),
        )])
    }

    #[tokio::test]
    async fn a_build_is_kept_until_a_week_after_its_last_server() {
        let first = TestBuild::new("first", &[("crm-1.js", "crm 1"), ("vendor-1.js", "vendor")]);
        let second = TestBuild::new(
            "second",
            &[("crm-2.js", "crm 2"), ("vendor-1.js", "vendor")],
        );
        let (store, archive) = archive();

        let synced = archive.sync(&first.0, 0).await.expect("sync");
        assert_eq!((synced.uploaded, synced.deleted), (2, 0));
        // Still running weeks later: nothing is uploaded again.
        let synced = archive.sync(&first.0, 30 * DAY_MS).await.expect("sync");
        assert_eq!((synced.uploaded, synced.deleted), (0, 0));

        // The next release brings one changed file, and the old one stays.
        let synced = archive.sync(&second.0, 31 * DAY_MS).await.expect("sync");
        assert_eq!((synced.uploaded, synced.deleted), (1, 0));
        assert_eq!(assets(&store), ["crm-1.js", "crm-2.js", "vendor-1.js"]);

        // Over a week after the first release's last sign of life.
        let synced = archive.sync(&second.0, 38 * DAY_MS).await.expect("sync");
        assert_eq!((synced.uploaded, synced.deleted), (0, 1));
        assert_eq!(assets(&store), ["crm-2.js", "vendor-1.js"]);
        assert_eq!(store.keys().len(), 3, "one build's record is left");
    }

    #[tokio::test]
    async fn an_unreadable_record_deletes_nothing() {
        let first = TestBuild::new("bad-first", &[("crm-1.js", "crm 1")]);
        let second = TestBuild::new("bad-second", &[("crm-2.js", "crm 2")]);
        let (store, archive) = archive();
        archive.sync(&first.0, 0).await.expect("sync");
        store
            .put_boxed(
                &format!("{BUILDS_PREFIX}broken.json"),
                b"{".to_vec(),
                &PutOptions::default(),
            )
            .await
            .expect("put");
        assert!(archive.sync(&second.0, 30 * DAY_MS).await.is_err());
        assert_eq!(assets(&store), ["crm-1.js", "crm-2.js"]);
    }

    #[tokio::test]
    async fn files_are_served_as_the_build_served_them() {
        let build = TestBuild::new(
            "serve",
            &[
                ("app-1.js", "plain"),
                ("app-1.js.gz", "gzip bytes"),
                ("app-1.js.br", "brotli bytes"),
                ("app-1.js.map", "{}"),
                ("404.html", "missing"),
                ("fonts/inter-1.woff2", "font"),
            ],
        );
        let (store, archive) = archive();
        archive.sync(&build.0, 0).await.expect("sync");
        assert_eq!(assets(&store), ["app-1.js", "fonts/inter-1.woff2"]);

        let response = archive.respond("app-1.js", &gzip()).await.expect("found");
        let headers = response.headers().clone();
        assert_eq!(headers[header::CONTENT_TYPE], "text/javascript");
        assert_eq!(headers[header::CONTENT_ENCODING], "gzip");
        assert_eq!(headers[header::CONTENT_LENGTH], "10");
        let body = response.into_body().collect().await.expect("body");
        assert_eq!(body.to_bytes(), "gzip bytes");

        let response = archive
            .respond("fonts/inter-1.woff2", &HeaderMap::new())
            .await
            .expect("found");
        assert_eq!(response.headers()[header::CONTENT_TYPE], "font/woff2");
        assert!(!response.headers().contains_key(header::CONTENT_ENCODING));

        for (name, request) in [
            ("app-1.js", HeaderMap::new()),
            ("app-2.js", gzip()),
            ("../builds/x.json", gzip()),
            ("%2e%2e/builds/x.json", gzip()),
            ("", gzip()),
        ] {
            assert!(archive.respond(name, &request).await.is_none(), "{name}");
        }
    }

    #[test]
    fn gzip_is_accepted_unless_refused() {
        for (value, accepted) in [
            ("gzip", true),
            ("br, gzip;q=0.5", true),
            ("*", true),
            ("br", false),
            ("gzip;q=0", false),
        ] {
            let request =
                HeaderMap::from_iter([(header::ACCEPT_ENCODING, HeaderValue::from_static(value))]);
            assert_eq!(accepts_gzip(&request), accepted, "{value}");
        }
    }
}
