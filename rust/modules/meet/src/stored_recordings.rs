//! The recordings bucket of an install: its private file store, where
//! `WeldCall` keeps its call recordings too.
//!
//! A session names its files as Global's `MEETING_RECORDINGS` bucket did
//! (ADR MEET-002), `<owner>/<session>/<file>`, and the routes check a grant
//! against that prefix. The owner is `workspaces.id`, or the organization's id
//! in a recording from Global (ADR SEC-011). In the file store the same object
//! is at `workspaces/<owner>/meeting-recordings/<session>/<file>`, so a deleted
//! workspace's recordings go with its other files. Only the server reads
//! that area ([`weldsuite_ports::key_access`]): a recording is played through
//! a link `recording/access` minted, never by its key.

use std::sync::Arc;

use weldsuite_ports::{
    BoxFuture, ByteRange, ByteStream, DynFileStore, ObjectInfo, PortError, is_safe_key,
};

use crate::{Listed, RecordingsBucket};

/// The area of a workspace's files its meeting recordings are in.
const AREA: &str = "meeting-recordings";

/// [`RecordingsBucket`] over the private file store.
pub struct StoredRecordings(pub Arc<dyn DynFileStore>);

/// Where the file store keeps the recording `key`; an error for a key that
/// isn't `<owner>/<session>/<file>`.
fn object_key(key: &str) -> Result<String, PortError> {
    let stored = key
        .split_once('/')
        .filter(|(owner, rest)| !owner.is_empty() && rest.contains('/'))
        .map(|(owner, rest)| format!("workspaces/{owner}/{AREA}/{rest}"));
    stored
        .filter(|stored| is_safe_key(stored))
        .ok_or_else(|| PortError::backend(format!("not a recording's key: {key:?}")))
}

/// The file store's prefix for a session's recordings, `<owner>/<session>/`;
/// an error for anything wider, so a listing never spans two sessions.
fn object_prefix(prefix: &str) -> Result<String, PortError> {
    let session = prefix
        .strip_suffix('/')
        .and_then(|prefix| prefix.split_once('/'))
        .filter(|(owner, session)| {
            !owner.is_empty() && is_safe_key(session) && !session.contains('/')
        });
    match session {
        Some((owner, session)) => Ok(format!("workspaces/{owner}/{AREA}/{session}/")),
        None => Err(PortError::backend(format!(
            "not a session's recordings: {prefix:?}"
        ))),
    }
}

fn byte_range((offset, length): (u64, u64)) -> ByteRange {
    ByteRange::From {
        offset,
        length: Some(length),
    }
}

impl RecordingsBucket for StoredRecordings {
    fn head<'a>(&'a self, key: &'a str) -> BoxFuture<'a, Result<Option<ObjectInfo>, PortError>> {
        Box::pin(async move { self.0.head_boxed(&object_key(key)?).await })
    }

    fn get<'a>(
        &'a self,
        key: &'a str,
        range: Option<(u64, u64)>,
    ) -> BoxFuture<'a, Result<Option<Vec<u8>>, PortError>> {
        Box::pin(async move {
            let key = object_key(key)?;
            Ok(match range {
                Some(range) => self
                    .0
                    .get_range_boxed(&key, byte_range(range))
                    .await?
                    .map(|object| object.bytes),
                None => self.0.get_boxed(&key).await?.map(|object| object.bytes),
            })
        })
    }

    fn open<'a>(
        &'a self,
        key: &'a str,
        range: Option<(u64, u64)>,
    ) -> BoxFuture<'a, Result<Option<ByteStream>, PortError>> {
        Box::pin(async move {
            let opened = self
                .0
                .open_boxed(&object_key(key)?, range.map(byte_range))
                .await?;
            Ok(opened.map(|object| object.bytes))
        })
    }

    /// Everything under the prefix in one page: a session has a handful of
    /// files.
    fn list<'a>(
        &'a self,
        prefix: &'a str,
        _cursor: Option<&'a str>,
    ) -> BoxFuture<'a, Result<Listed, PortError>> {
        Box::pin(async move {
            let stored = object_prefix(prefix)?;
            let keys = self
                .0
                .list_boxed(&stored)
                .await?
                .iter()
                .filter_map(|object| object.key.strip_prefix(&stored))
                .map(|file| format!("{prefix}{file}"))
                .collect();
            Ok(Listed { keys, cursor: None })
        })
    }

    fn delete_many<'a>(&'a self, keys: &'a [String]) -> BoxFuture<'a, Result<(), PortError>> {
        Box::pin(async move {
            let keys = keys
                .iter()
                .map(|key| object_key(key))
                .collect::<Result<Vec<_>, _>>()?;
            self.0.delete_many_boxed(&keys).await
        })
    }
}

#[cfg(test)]
mod tests {
    use weldsuite_ports::{FileStore, KeyAccess, MemoryFileStore, PutOptions, key_access};

    use super::*;

    const KEY: &str = "ws_1/msn_1/rec_1.mp4";
    const STORED: &str = "workspaces/ws_1/meeting-recordings/msn_1/rec_1.mp4";

    async fn read(stream: ByteStream) -> Vec<u8> {
        axum::body::to_bytes(axum::body::Body::from_stream(stream), usize::MAX)
            .await
            .expect("bytes")
            .to_vec()
    }

    async fn bucket() -> (Arc<MemoryFileStore>, StoredRecordings) {
        let files = Arc::new(MemoryFileStore::default());
        for key in [
            STORED,
            "workspaces/ws_1/meeting-recordings/msn_1/rec_1.mp3",
            // The session next door, another workspace's and a call's.
            "workspaces/ws_1/meeting-recordings/msn_10/rec_2.mp4",
            "workspaces/ws_2/meeting-recordings/msn_1/rec_3.mp4",
            "workspaces/ws_1/call-recordings/msn_1.mp3",
        ] {
            files
                .put(key, b"0123456789".to_vec(), &PutOptions::default())
                .await
                .expect("put");
        }
        let recordings = StoredRecordings(Arc::clone(&files) as Arc<dyn DynFileStore>);
        (files, recordings)
    }

    #[test]
    fn a_recording_is_among_the_workspaces_files_and_only_the_server_reads_it() {
        assert_eq!(object_key(KEY).expect("key"), STORED);
        assert_eq!(key_access(STORED), KeyAccess::Server);
        assert_eq!(
            object_prefix("ws_1/msn_1/").expect("prefix"),
            "workspaces/ws_1/meeting-recordings/msn_1/"
        );
    }

    #[test]
    fn a_key_can_not_leave_its_session() {
        for key in [
            "",
            "rec_1.mp4",
            "ws_1/rec_1.mp4",
            "/msn_1/rec_1.mp4",
            "ws_1//rec_1.mp4",
            "ws_1/msn_1/",
            "ws_1/msn_1/../msn_2/rec.mp4",
            "../msn_1/rec_1.mp4",
        ] {
            assert!(object_key(key).is_err(), "{key:?}");
        }
        for prefix in [
            "",
            "/",
            "ws_1/",
            "ws_1//",
            "/msn_1/",
            "ws_1/msn_1",
            "ws_1/../",
        ] {
            assert!(object_prefix(prefix).is_err(), "{prefix:?}");
        }
    }

    #[tokio::test]
    async fn plays_a_recording_whole_and_in_part() {
        let (_, bucket) = bucket().await;
        let head = bucket.head(KEY).await.expect("head").expect("found");
        assert_eq!(head.size, 10);
        let whole = bucket.open(KEY, None).await.expect("open").expect("found");
        assert_eq!(read(whole).await, b"0123456789");
        let part = bucket.open(KEY, Some((2, 3))).await.expect("open");
        assert_eq!(read(part.expect("found")).await, b"234");
        assert_eq!(
            bucket.get(KEY, Some((8, 2))).await.expect("get").as_deref(),
            Some(b"89".as_slice())
        );
        assert_eq!(
            bucket.get(KEY, None).await.expect("get").as_deref(),
            Some(b"0123456789".as_slice())
        );
        let missing = "ws_1/msn_1/gone.mp4";
        assert!(bucket.head(missing).await.expect("head").is_none());
        assert!(bucket.open(missing, None).await.expect("open").is_none());
    }

    #[tokio::test]
    async fn deleting_a_sessions_recordings_leaves_every_other_file() {
        let (files, bucket) = bucket().await;
        let listed = bucket.list("ws_1/msn_1/", None).await.expect("list");
        assert_eq!(listed.keys, ["ws_1/msn_1/rec_1.mp3", KEY]);
        assert_eq!(listed.cursor, None);
        bucket.delete_many(&listed.keys).await.expect("delete");
        let left: Vec<String> = files
            .list("workspaces/")
            .await
            .expect("list")
            .into_iter()
            .map(|object| object.key)
            .collect();
        assert_eq!(
            left,
            [
                "workspaces/ws_1/call-recordings/msn_1.mp3",
                "workspaces/ws_1/meeting-recordings/msn_10/rec_2.mp4",
                "workspaces/ws_2/meeting-recordings/msn_1/rec_3.mp4",
            ]
        );
    }
}
