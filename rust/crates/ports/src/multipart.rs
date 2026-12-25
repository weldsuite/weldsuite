//! Uploads in parts (S3's multipart upload): how a file too large for one
//! request reaches a [`FileStore`](crate::FileStore). The parts are sent on
//! their own, in any order and again after a lost connection; the store keeps
//! them, and the object appears only once the upload is completed. Until then
//! they take up space and show in no listing, so an upload nobody finishes has
//! to be aborted ([`MultipartStore::unfinished`]).

use std::time::Duration;

use bytes::Bytes;
use futures_util::TryStreamExt;

use crate::files::{ByteStream, DynFileStore, PutOptions, byte_stream};
use crate::{BoxFuture, PortError};

/// S3's smallest part, the last one aside.
pub const MIN_PART_BYTES: u64 = 5 * 1024 * 1024;

/// S3 takes at most this many parts in one upload.
pub const MAX_PARTS: u16 = 10_000;

/// Which part is being sent.
#[derive(Debug, Clone, Copy)]
pub struct PartUpload<'a> {
    pub key: &'a str,
    pub upload_id: &'a str,
    /// From 1.
    pub number: u16,
    /// Exactly how many bytes the stream carries.
    pub length: u64,
}

/// A part the store has.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct UploadedPart {
    pub number: u16,
    pub size: u64,
    /// The part's entity tag, as the store lists it.
    pub etag: String,
}

/// An upload that was started and neither completed nor aborted.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct UnfinishedUpload {
    pub key: String,
    pub upload_id: String,
    /// When it started, milliseconds since 1970.
    pub initiated_ms: Option<i64>,
}

/// The part of a bucket that takes objects in parts. An upload the store
/// doesn't know (any more) is `false` or `None`, not an error.
pub trait MultipartStore: Send + Sync {
    /// Start an upload to `key`; its id. The object gets `options`
    /// (`create_only` is not checked: use a key nothing else writes).
    fn create<'a>(
        &'a self,
        key: &'a str,
        options: &'a PutOptions,
    ) -> BoxFuture<'a, Result<String, PortError>>;

    /// Store one part as its bytes arrive. A part sent again replaces the
    /// earlier one; one that breaks off, or isn't of its declared length, is
    /// an error and leaves nothing.
    fn put_part<'a>(
        &'a self,
        part: PartUpload<'a>,
        bytes: ByteStream,
    ) -> BoxFuture<'a, Result<bool, PortError>>;

    /// The parts the store has, by number.
    fn parts<'a>(
        &'a self,
        key: &'a str,
        upload_id: &'a str,
    ) -> BoxFuture<'a, Result<Option<Vec<UploadedPart>>, PortError>>;

    /// Make the object of `parts`, which are numbered 1, 2, 3, ….
    fn complete<'a>(
        &'a self,
        key: &'a str,
        upload_id: &'a str,
        parts: &'a [UploadedPart],
    ) -> BoxFuture<'a, Result<bool, PortError>>;

    /// Drop the upload and its parts; one that is gone is fine.
    fn abort<'a>(
        &'a self,
        key: &'a str,
        upload_id: &'a str,
    ) -> BoxFuture<'a, Result<(), PortError>>;

    /// The unfinished uploads to keys that start with `prefix`. For upkeep
    /// jobs, not request paths.
    fn unfinished<'a>(
        &'a self,
        prefix: &'a str,
    ) -> BoxFuture<'a, Result<Vec<UnfinishedUpload>, PortError>>;
}

/// What [`put_streamed`] holds of an object at a time, unless it would take
/// more than [`MAX_PARTS`] that way.
const STREAMED_PART_BYTES: u64 = 16 * 1024 * 1024;

/// How often [`put_streamed`] sends a part before it gives up: a store that is
/// busy for a moment must not cost a copy of gigabytes.
const PART_TRIES: u32 = 5;

/// Store the `length` bytes of a stream at `key`, in parts when they are more
/// than one part's worth: for copying objects too large to hold. A stream of
/// another length is an error, and leaves nothing.
pub async fn put_streamed(
    store: &dyn DynFileStore,
    key: &str,
    length: u64,
    mut bytes: ByteStream,
    options: &PutOptions,
) -> Result<(), PortError> {
    let part_bytes = STREAMED_PART_BYTES.max(length.div_ceil(u64::from(MAX_PARTS)));
    let multipart = store
        .multipart_dyn(key)
        .filter(|_| length > part_bytes && !options.create_only);
    let Some(multipart) = multipart else {
        let mut whole = Vec::new();
        while let Some(chunk) = bytes.try_next().await? {
            whole.extend_from_slice(&chunk);
        }
        if u64::try_from(whole.len()).ok() != Some(length) {
            return Err(wrong_length(length));
        }
        return store.put_boxed(key, whole, options).await.map(drop);
    };
    let upload_id = multipart.create(key, options).await?;
    let sent = send_parts(multipart, key, &upload_id, (length, part_bytes), bytes).await;
    if sent.is_err() {
        // The first failure is the one to tell.
        let _ = multipart.abort(key, &upload_id).await;
    }
    sent
}

fn wrong_length(length: u64) -> PortError {
    PortError::backend(format!("the stream did not carry its {length} bytes"))
}

/// Sends a part that is held here, again when that fails.
async fn send_part(
    multipart: &dyn MultipartStore,
    part: PartUpload<'_>,
    bytes: Bytes,
) -> Result<bool, PortError> {
    let mut wait = Duration::from_secs(1);
    for _ in 1..PART_TRIES {
        match multipart.put_part(part, byte_stream(bytes.clone())).await {
            Ok(stored) => return Ok(stored),
            Err(error) => {
                tracing::warn!(%error, number = part.number, "sending a part again");
                tokio::time::sleep(wait).await;
                wait *= 2;
            }
        }
    }
    multipart.put_part(part, byte_stream(bytes)).await
}

async fn send_parts(
    multipart: &dyn MultipartStore,
    key: &str,
    upload_id: &str,
    (length, part_bytes): (u64, u64),
    mut bytes: ByteStream,
) -> Result<(), PortError> {
    let gone = || PortError::backend("the store lost the upload");
    let part_size = usize::try_from(part_bytes).map_err(PortError::backend)?;
    let mut held = Vec::with_capacity(part_size);
    let mut sent = 0;
    for number in 1..=MAX_PARTS {
        // Filled to exactly a part; what a chunk has beyond it is the next one's.
        while held.len() < part_size {
            let Some(chunk) = bytes.try_next().await? else {
                break;
            };
            held.extend_from_slice(&chunk);
        }
        let rest = held.split_off(held.len().min(part_size));
        let part = std::mem::replace(&mut held, rest);
        if part.is_empty() {
            break;
        }
        let size = u64::try_from(part.len()).map_err(PortError::backend)?;
        sent += size;
        if sent > length {
            break;
        }
        let upload = PartUpload {
            key,
            upload_id,
            number,
            length: size,
        };
        if !send_part(multipart, upload, part.into()).await? {
            return Err(gone());
        }
    }
    if sent != length || !held.is_empty() {
        return Err(wrong_length(length));
    }
    let parts = multipart.parts(key, upload_id).await?.ok_or_else(gone)?;
    if multipart.complete(key, upload_id, &parts).await? {
        Ok(())
    } else {
        Err(gone())
    }
}

#[cfg(test)]
mod tests {
    use std::sync::atomic::{AtomicU32, Ordering};

    use super::*;
    use crate::{FileStore, MemoryFileStore};

    fn chunks(total: usize, chunk: usize) -> ByteStream {
        let whole: Vec<u8> = (0..=250).cycle().take(total).collect();
        let chunks: Vec<_> = whole.chunks(chunk).map(<[u8]>::to_vec).collect();
        Box::pin(futures_util::stream::iter(
            chunks.into_iter().map(|chunk| Ok(chunk.into())),
        ))
    }

    #[tokio::test]
    async fn a_stream_is_stored_whole_or_not_at_all() {
        let store = MemoryFileStore::default();
        let options = PutOptions::content_type("video/mp4");
        let part = usize::try_from(STREAMED_PART_BYTES).expect("small");
        // One request, exactly a part, parts and a rest; chunks that cross
        // the seams.
        for (total, chunk) in [
            (0, 1),
            (1000, 7),
            (part, 1 << 20),
            (2 * part + 5, 3_000_017),
        ] {
            let length = u64::try_from(total).expect("small");
            put_streamed(&store, "a/film.mp4", length, chunks(total, chunk), &options)
                .await
                .expect("stored");
            let stored = store.get("a/film.mp4").await.expect("get").expect("there");
            let expected: Vec<u8> = (0..=250).cycle().take(total).collect();
            let same = stored.bytes == expected;
            assert!(same, "{total} bytes in chunks of {chunk}");
            assert_eq!(stored.info.content_type.as_deref(), Some("video/mp4"));
        }
        for total in [10, 2 * part, 2 * part + 10] {
            for wrong in [total - 1, total + 1] {
                let length = u64::try_from(wrong).expect("small");
                let bytes = chunks(total, 1 << 20);
                let put = put_streamed(&store, "a/other.mp4", length, bytes, &options).await;
                assert!(put.is_err(), "{total} bytes said to be {wrong}");
            }
        }
        assert!(store.head("a/other.mp4").await.expect("head").is_none());
        let left = MultipartStore::unfinished(&store, "a/").await;
        assert_eq!(left.expect("list"), []);
    }

    /// The memory store, whose first `failures` parts don't arrive.
    struct Busy {
        store: MemoryFileStore,
        failures: AtomicU32,
    }

    impl MultipartStore for Busy {
        fn create<'a>(
            &'a self,
            key: &'a str,
            options: &'a PutOptions,
        ) -> BoxFuture<'a, Result<String, PortError>> {
            MultipartStore::create(&self.store, key, options)
        }

        fn put_part<'a>(
            &'a self,
            part: PartUpload<'a>,
            bytes: ByteStream,
        ) -> BoxFuture<'a, Result<bool, PortError>> {
            let left = self.failures.load(Ordering::Relaxed);
            if left > 0 {
                self.failures.store(left - 1, Ordering::Relaxed);
                return Box::pin(std::future::ready(Err(PortError::backend("503"))));
            }
            self.store.put_part(part, bytes)
        }

        fn parts<'a>(
            &'a self,
            key: &'a str,
            upload_id: &'a str,
        ) -> BoxFuture<'a, Result<Option<Vec<UploadedPart>>, PortError>> {
            self.store.parts(key, upload_id)
        }

        fn complete<'a>(
            &'a self,
            key: &'a str,
            upload_id: &'a str,
            parts: &'a [UploadedPart],
        ) -> BoxFuture<'a, Result<bool, PortError>> {
            self.store.complete(key, upload_id, parts)
        }

        fn abort<'a>(
            &'a self,
            key: &'a str,
            upload_id: &'a str,
        ) -> BoxFuture<'a, Result<(), PortError>> {
            self.store.abort(key, upload_id)
        }

        fn unfinished<'a>(
            &'a self,
            prefix: &'a str,
        ) -> BoxFuture<'a, Result<Vec<UnfinishedUpload>, PortError>> {
            self.store.unfinished(prefix)
        }
    }

    #[tokio::test(start_paused = true)]
    async fn a_part_a_busy_store_refuses_is_sent_again() {
        for (failures, arrives) in [(PART_TRIES - 1, true), (PART_TRIES, false)] {
            let busy = Busy {
                store: MemoryFileStore::default(),
                failures: AtomicU32::new(failures),
            };
            let options = PutOptions::default();
            let id = busy.create("a.bin", &options).await.expect("started");
            let sent = send_parts(&busy, "a.bin", &id, (30, 10), chunks(30, 7)).await;
            assert_eq!(sent.is_ok(), arrives, "{failures} failures");
        }
    }
}
