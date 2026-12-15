//! The tables' storage: `OpenDAL`'s, with every request counted and the
//! Iceberg metadata files kept in memory.
//!
//! - Counted: `weldsuite_panel_store_requests_total{op,status}` (`op` is
//!   `get`, `head`, `put` or `delete`; a ranged read of a Parquet file is
//!   one `get`, a delete counts objects), and [`StoreRequests`] for tests.
//!   Hetzner's Object Storage answers 750 requests a second per bucket, so
//!   this is the number to watch.
//! - Cached: metadata files (`…/metadata/*.metadata.json`, manifest lists
//!   and manifests, `…/metadata/*.avro`) never change once written (every
//!   commit writes new ones under new names), so they are kept in one cache
//!   per process ([`METADATA_CACHE_BYTES`]) that outlives the loaded
//!   tables: iceberg-rust's own manifest cache belongs to one `Table` and is
//!   thrown away with it on every reload. A file written here is cached as
//!   it is written. `weldsuite_panel_metadata_cache_total{outcome}` counts
//!   `hit` and `miss`.

use std::fmt;
use std::ops::Range;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Arc, Weak};

use async_trait::async_trait;
use bytes::Bytes;
use futures_util::StreamExt;
use futures_util::stream::BoxStream;
use iceberg::io::{
    FileMetadata, FileRead, FileWrite, InputFile, OutputFile, Storage, StorageConfig,
    StorageFactory,
};
use iceberg_storage_opendal::OpenDalResolvingStorageFactory;
use serde::{Deserialize, Deserializer, Serialize, Serializer};

/// Requests sent to the store, by operation and outcome.
pub const STORE_REQUESTS_METRIC: &str = "weldsuite_panel_store_requests_total";

/// Metadata reads answered from memory (`hit`) or the store (`miss`).
pub const METADATA_CACHE_METRIC: &str = "weldsuite_panel_metadata_cache_total";

/// Metadata the process keeps in memory, in bytes.
pub const METADATA_CACHE_BYTES: u64 = 64 * 1024 * 1024;

/// What the store was sent so far.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq)]
pub struct StoreRequests {
    /// Whole and ranged reads.
    pub get: u64,
    /// Existence and size checks.
    pub head: u64,
    /// Files written.
    pub put: u64,
    /// Objects deleted.
    pub delete: u64,
    /// Metadata reads answered from memory, sending nothing.
    pub cached: u64,
}

impl StoreRequests {
    /// Requests sent (cached reads are not).
    pub fn sent(&self) -> u64 {
        self.get + self.head + self.put + self.delete
    }
}

#[derive(Debug, Default)]
struct Counters {
    get: AtomicU64,
    head: AtomicU64,
    put: AtomicU64,
    delete: AtomicU64,
    cached: AtomicU64,
}

#[derive(Clone, Copy)]
enum Op {
    Get,
    Head,
    Put,
    Delete,
}

impl Op {
    fn label(self) -> &'static str {
        match self {
            Self::Get => "get",
            Self::Head => "head",
            Self::Put => "put",
            Self::Delete => "delete",
        }
    }
}

/// The counters and the metadata cache one catalog's storage shares.
#[derive(Clone)]
pub(crate) struct Meter {
    counters: Arc<Counters>,
    cache: moka::sync::Cache<String, Bytes>,
}

impl Default for Meter {
    fn default() -> Self {
        Self {
            counters: Arc::default(),
            cache: moka::sync::Cache::builder()
                .max_capacity(METADATA_CACHE_BYTES)
                .weigher(|path: &String, bytes: &Bytes| {
                    u32::try_from(path.len() + bytes.len()).unwrap_or(u32::MAX)
                })
                .build(),
        }
    }
}

impl fmt::Debug for Meter {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.debug_struct("Meter")
            .field("requests", &self.requests())
            .finish_non_exhaustive()
    }
}

impl Meter {
    pub(crate) fn requests(&self) -> StoreRequests {
        let read = |counter: &AtomicU64| counter.load(Ordering::Relaxed);
        StoreRequests {
            get: read(&self.counters.get),
            head: read(&self.counters.head),
            put: read(&self.counters.put),
            delete: read(&self.counters.delete),
            cached: read(&self.counters.cached),
        }
    }

    fn count(&self, op: Op, ok: bool, n: u64) {
        let counter = match op {
            Op::Get => &self.counters.get,
            Op::Head => &self.counters.head,
            Op::Put => &self.counters.put,
            Op::Delete => &self.counters.delete,
        };
        counter.fetch_add(n, Ordering::Relaxed);
        metrics::counter!(
            STORE_REQUESTS_METRIC,
            "op" => op.label(),
            "status" => if ok { "ok" } else { "error" }
        )
        .increment(n);
    }

    fn counted<T>(&self, op: Op, result: iceberg::Result<T>) -> iceberg::Result<T> {
        self.count(op, result.is_ok(), 1);
        result
    }

    fn cache_outcome(&self, hit: bool) {
        if hit {
            self.counters.cached.fetch_add(1, Ordering::Relaxed);
        }
        metrics::counter!(METADATA_CACHE_METRIC, "outcome" => if hit { "hit" } else { "miss" })
            .increment(1);
    }
}

/// Metadata files: written once under a new name, never changed.
#[allow(
    clippy::case_sensitive_file_extension_comparisons,
    reason = "Iceberg names its files in lower case"
)]
fn immutable(path: &str) -> bool {
    path.contains("/metadata/") && (path.ends_with(".avro") || path.ends_with(".metadata.json"))
}

/// `OpenDAL`'s storage factory, building [`MeteredStorage`].
#[derive(Debug, Serialize, Deserialize)]
pub(crate) struct MeteredStorageFactory {
    inner: OpenDalResolvingStorageFactory,
    #[serde(skip)]
    meter: Meter,
}

impl MeteredStorageFactory {
    pub(crate) fn new(meter: Meter) -> Self {
        Self {
            inner: OpenDalResolvingStorageFactory::new(),
            meter,
        }
    }
}

#[typetag::serde(name = "WeldsuiteMeteredStorageFactory")]
impl StorageFactory for MeteredStorageFactory {
    fn build(&self, config: &StorageConfig) -> iceberg::Result<Arc<dyn Storage>> {
        let inner = self.inner.build(config)?;
        let meter = self.meter.clone();
        Ok(Arc::new_cyclic(|me: &Weak<MeteredStorage>| {
            MeteredStorage {
                inner,
                meter,
                me: me.clone(),
            }
        }))
    }
}

/// A storage that counts what it sends and caches the metadata files.
pub(crate) struct MeteredStorage {
    inner: Arc<dyn Storage>,
    meter: Meter,
    /// Itself, for the input and output files it hands out.
    me: Weak<MeteredStorage>,
}

impl fmt::Debug for MeteredStorage {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.debug_struct("MeteredStorage")
            .field("inner", &self.inner)
            .finish_non_exhaustive()
    }
}

// Built in the process, never sent anywhere: `FileIO` serializes its
// factory, not the storage.
impl Serialize for MeteredStorage {
    fn serialize<S: Serializer>(&self, _serializer: S) -> Result<S::Ok, S::Error> {
        Err(serde::ser::Error::custom(
            "the metered storage is not serialized",
        ))
    }
}

impl<'de> Deserialize<'de> for MeteredStorage {
    fn deserialize<D: Deserializer<'de>>(_deserializer: D) -> Result<Self, D::Error> {
        Err(serde::de::Error::custom(
            "the metered storage is not deserialized",
        ))
    }
}

impl MeteredStorage {
    fn this(&self) -> Option<Arc<dyn Storage>> {
        self.me.upgrade().map(|me| me as Arc<dyn Storage>)
    }
}

#[async_trait]
#[typetag::serde(name = "WeldsuiteMeteredStorage")]
impl Storage for MeteredStorage {
    async fn exists(&self, path: &str) -> iceberg::Result<bool> {
        self.meter.counted(Op::Head, self.inner.exists(path).await)
    }

    async fn metadata(&self, path: &str) -> iceberg::Result<FileMetadata> {
        if immutable(path)
            && let Some(bytes) = self.meter.cache.get(path)
        {
            self.meter.cache_outcome(true);
            return Ok(FileMetadata {
                size: bytes.len() as u64,
            });
        }
        self.meter
            .counted(Op::Head, self.inner.metadata(path).await)
    }

    async fn read(&self, path: &str) -> iceberg::Result<Bytes> {
        if !immutable(path) {
            return self.meter.counted(Op::Get, self.inner.read(path).await);
        }
        if let Some(bytes) = self.meter.cache.get(path) {
            self.meter.cache_outcome(true);
            return Ok(bytes);
        }
        self.meter.cache_outcome(false);
        let bytes = self.meter.counted(Op::Get, self.inner.read(path).await)?;
        self.meter.cache.insert(path.to_owned(), bytes.clone());
        Ok(bytes)
    }

    async fn reader(&self, path: &str) -> iceberg::Result<Box<dyn FileRead>> {
        if immutable(path)
            && let Some(bytes) = self.meter.cache.get(path)
        {
            self.meter.cache_outcome(true);
            return Ok(Box::new(CachedRead(bytes)));
        }
        let inner = self.inner.reader(path).await?;
        Ok(Box::new(MeteredRead {
            inner,
            meter: self.meter.clone(),
        }))
    }

    async fn write(&self, path: &str, bs: Bytes) -> iceberg::Result<()> {
        let cache = immutable(path).then(|| bs.clone());
        self.meter
            .counted(Op::Put, self.inner.write(path, bs).await)?;
        if let Some(bytes) = cache {
            self.meter.cache.insert(path.to_owned(), bytes);
        }
        Ok(())
    }

    async fn writer(&self, path: &str) -> iceberg::Result<Box<dyn FileWrite>> {
        let inner = self.inner.writer(path).await?;
        Ok(Box::new(MeteredWrite {
            inner,
            meter: self.meter.clone(),
            path: path.to_owned(),
            kept: immutable(path).then(Vec::new),
        }))
    }

    async fn delete(&self, path: &str) -> iceberg::Result<()> {
        self.meter.cache.invalidate(path);
        self.meter
            .counted(Op::Delete, self.inner.delete(path).await)
    }

    async fn delete_prefix(&self, path: &str) -> iceberg::Result<()> {
        self.meter
            .counted(Op::Delete, self.inner.delete_prefix(path).await)
    }

    async fn delete_stream(&self, paths: BoxStream<'static, String>) -> iceberg::Result<()> {
        let cache = self.meter.cache.clone();
        let deleted = Arc::new(AtomicU64::new(0));
        let counted = deleted.clone();
        let paths = paths
            .inspect(move |path| {
                cache.invalidate(path);
                counted.fetch_add(1, Ordering::Relaxed);
            })
            .boxed();
        let result = self.inner.delete_stream(paths).await;
        self.meter
            .count(Op::Delete, result.is_ok(), deleted.load(Ordering::Relaxed));
        result
    }

    fn new_input(&self, path: &str) -> iceberg::Result<InputFile> {
        match self.this() {
            Some(me) => Ok(InputFile::new(me, path.to_owned())),
            None => self.inner.new_input(path),
        }
    }

    fn new_output(&self, path: &str) -> iceberg::Result<OutputFile> {
        match self.this() {
            Some(me) => Ok(OutputFile::new(me, path.to_owned())),
            None => self.inner.new_output(path),
        }
    }
}

/// A file read in ranges, each range one request.
struct MeteredRead {
    inner: Box<dyn FileRead>,
    meter: Meter,
}

#[async_trait]
impl FileRead for MeteredRead {
    async fn read(&self, range: Range<u64>) -> iceberg::Result<Bytes> {
        self.meter.counted(Op::Get, self.inner.read(range).await)
    }
}

/// A cached metadata file read in ranges.
struct CachedRead(Bytes);

#[async_trait]
impl FileRead for CachedRead {
    async fn read(&self, range: Range<u64>) -> iceberg::Result<Bytes> {
        let len = self.0.len() as u64;
        if range.start > range.end || range.end > len {
            return Err(iceberg::Error::new(
                iceberg::ErrorKind::DataInvalid,
                format!("range {range:?} is outside the file's {len} bytes"),
            ));
        }
        let (Ok(start), Ok(end)) = (usize::try_from(range.start), usize::try_from(range.end))
        else {
            return Err(iceberg::Error::new(
                iceberg::ErrorKind::DataInvalid,
                "range too large",
            ));
        };
        Ok(self.0.slice(start..end))
    }
}

/// A file written in parts, one request counted when it is closed; a
/// metadata file is kept to be cached then.
struct MeteredWrite {
    inner: Box<dyn FileWrite>,
    meter: Meter,
    path: String,
    kept: Option<Vec<u8>>,
}

#[async_trait]
impl FileWrite for MeteredWrite {
    async fn write(&mut self, bs: Bytes) -> iceberg::Result<()> {
        if let Some(kept) = &mut self.kept {
            kept.extend_from_slice(&bs);
        }
        self.inner.write(bs).await
    }

    async fn close(&mut self) -> iceberg::Result<FileMetadata> {
        let metadata = self.meter.counted(Op::Put, self.inner.close().await)?;
        if let Some(kept) = self.kept.take() {
            self.meter
                .cache
                .insert(self.path.clone(), Bytes::from(kept));
        }
        Ok(metadata)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_metadata_files_are_immutable() {
        assert!(immutable(
            "s3://b/lake/panel/events_v1/metadata/00012-1f3c.metadata.json"
        ));
        assert!(immutable(
            "s3://b/lake/panel/events_v1/metadata/snap-1-1-1f3c.avro"
        ));
        assert!(immutable(
            "s3://b/lake/panel/events_v1/metadata/1f3c-m0.avro"
        ));
        assert!(!immutable(
            "s3://b/lake/panel/events_v1/data/workspace_id=ws_1/ts_day=2026-12-15/x.parquet"
        ));
        assert!(!immutable(
            "s3://b/lake/panel/events_v1/metadata/version-hint.text"
        ));
    }

    #[tokio::test]
    async fn a_cached_file_reads_in_ranges() {
        let read = CachedRead(Bytes::from_static(b"0123456789"));
        assert_eq!(read.read(2..5).await.expect("a range"), "234");
        assert!(read.read(8..12).await.is_err());
    }
}
