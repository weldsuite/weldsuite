//! The download of an owner's export (Settings → Data export): one ZIP,
//! streamed while it is written, of the export's `manifest.json`, its
//! table parts and the workspace's files, read from where they are
//! ([`crate::workspace::list_owner_files`]).
//!
//! The entries keep the dump's paths (`manifest.json`, `master/…`,
//! `tenants/<workspace id>/…`, `files/<bucket>/<key>`) and are stored, not
//! compressed: the parts are gzipped already and most files are too. A ZIP
//! needs no seeking when each entry's sizes and checksum follow its data
//! (`ZipWriter::new_stream`), so nothing is held but the piece in hand: a
//! part (at most [`crate::manifest::PART_BYTES`] gzipped) or [`CHUNK`] of a
//! file. A file gone since the export was made is left out; one that grew
//! is cut at the size the manifest lists.

use std::io::{self, Write};

use tokio::runtime::Handle;
use tokio::sync::mpsc;
use weldsuite_ports::ByteRange;
use zip::write::SimpleFileOptions;
use zip::{CompressionMethod, ZipWriter};

use crate::manifest::{MANIFEST, Manifest};
use crate::store::Store;
use crate::workspace::Buckets;

/// How much of a file is read at a time.
pub const CHUNK: u64 = 8 * 1024 * 1024;

/// How much output is gathered before it goes to the reader.
const FLUSH_BYTES: usize = 256 * 1024;

/// Entries this large or larger are written with ZIP64 sizes.
const ZIP64_BYTES: u64 = 0xFFFF_0000;

/// The ZIP of the owner's export in `store` (its folder), whose `manifest`
/// was read from it, as a stream of byte chunks. An error ends the stream
/// with that error; dropping the receiver stops the writing.
pub fn zip_stream(
    store: Store,
    manifest: Manifest,
    buckets: Buckets,
) -> mpsc::Receiver<io::Result<Vec<u8>>> {
    let (sender, receiver) = mpsc::channel(4);
    let handle = Handle::current();
    tokio::task::spawn_blocking(move || {
        let output = ChannelWriter {
            sender: sender.clone(),
            buffer: Vec::with_capacity(FLUSH_BYTES),
        };
        if let Err(error) = write_zip(&handle, &store, &manifest, &buckets, output) {
            if error.kind() != io::ErrorKind::BrokenPipe {
                tracing::warn!(%error, export = manifest.id, "export download: stopped");
            }
            // Nobody is listening any more when the download was closed.
            let _ = sender.blocking_send(Err(error));
        }
    });
    receiver
}

/// Hands what the ZIP writer writes to the receiver, in pieces of about
/// [`FLUSH_BYTES`].
struct ChannelWriter {
    sender: mpsc::Sender<io::Result<Vec<u8>>>,
    buffer: Vec<u8>,
}

impl ChannelWriter {
    fn send(&mut self) -> io::Result<()> {
        if self.buffer.is_empty() {
            return Ok(());
        }
        let chunk = std::mem::replace(&mut self.buffer, Vec::with_capacity(FLUSH_BYTES));
        self.sender
            .blocking_send(Ok(chunk))
            .map_err(|_| io::Error::new(io::ErrorKind::BrokenPipe, "the download was closed"))
    }
}

impl Write for ChannelWriter {
    fn write(&mut self, bytes: &[u8]) -> io::Result<usize> {
        self.buffer.extend_from_slice(bytes);
        if self.buffer.len() >= FLUSH_BYTES {
            self.send()?;
        }
        Ok(bytes.len())
    }

    fn flush(&mut self) -> io::Result<()> {
        self.send()
    }
}

fn failed(error: impl std::fmt::Display) -> io::Error {
    io::Error::other(error.to_string())
}

/// The entries' modification time: when the export was made.
fn modified(manifest: &Manifest) -> zip::DateTime {
    let parsed = time::OffsetDateTime::parse(
        &manifest.created_at,
        &time::format_description::well_known::Rfc3339,
    );
    parsed
        .ok()
        .and_then(|at| {
            zip::DateTime::from_date_and_time(
                u16::try_from(at.year()).ok()?,
                u8::from(at.month()),
                at.day(),
                at.hour(),
                at.minute(),
                at.second(),
            )
            .ok()
        })
        .unwrap_or_default()
}

/// Write the whole ZIP to `output`. Runs on a blocking thread; the reads go
/// through `handle`.
fn write_zip(
    handle: &Handle,
    store: &Store,
    manifest: &Manifest,
    buckets: &Buckets,
    output: ChannelWriter,
) -> io::Result<()> {
    let options = SimpleFileOptions::default()
        .compression_method(CompressionMethod::Stored)
        .last_modified_time(modified(manifest));
    let mut zip = ZipWriter::new_stream(output);

    let text = serde_json::to_vec_pretty(manifest).map_err(failed)?;
    zip.start_file(MANIFEST, options).map_err(failed)?;
    zip.write_all(&text)?;

    let databases = manifest
        .master
        .iter()
        .chain(manifest.tenants.iter().map(|tenant| &tenant.database));
    for database in databases {
        for part in database.tables.iter().flat_map(|table| &table.parts) {
            let bytes = handle
                .block_on(store.get(&part.file))
                .map_err(failed)?
                .ok_or_else(|| failed(format!("{} is missing from the export", part.file)))?;
            zip.start_file(part.file.as_str(), options)
                .map_err(failed)?;
            zip.write_all(&bytes)?;
        }
    }

    for object in manifest.files.iter().flat_map(|files| &files.objects) {
        let Some(bucket) = buckets.by_name(&object.bucket) else {
            continue;
        };
        let first = handle
            .block_on(bucket.get_range_boxed(
                &object.key,
                ByteRange::From {
                    offset: 0,
                    length: Some(CHUNK),
                },
            ))
            .map_err(failed)?;
        // Deleted since the export was made.
        let Some(first) = first else { continue };
        let size = first.info.size.min(object.size);
        let name = format!("files/{}/{}", object.bucket, object.key);
        zip.start_file(name, options.large_file(size >= ZIP64_BYTES))
            .map_err(failed)?;
        let mut written = write_up_to(&mut zip, &first.bytes, 0, size)?;
        // Served whole: there is no more.
        let mut more = first.range.is_some();
        while more && written < size {
            let next = handle
                .block_on(bucket.get_range_boxed(
                    &object.key,
                    ByteRange::From {
                        offset: written,
                        length: Some(CHUNK.min(size - written)),
                    },
                ))
                .map_err(failed)?
                .ok_or_else(|| failed(format!("{} went away while it was read", object.key)))?;
            // A range the object can no longer satisfy (it shrank) is served
            // whole: stop there.
            if next.range.is_none() || next.bytes.is_empty() {
                more = false;
            } else {
                written = write_up_to(&mut zip, &next.bytes, written, size)?;
            }
        }
    }

    let mut output = zip.finish().map_err(failed)?.into_inner();
    output.flush()
}

/// Write `bytes`, which start at `offset` of a file, but nothing past
/// `size`; where the file now stands.
fn write_up_to(
    zip: &mut ZipWriter<zip::write::StreamWriter<ChannelWriter>>,
    bytes: &[u8],
    offset: u64,
    size: u64,
) -> io::Result<u64> {
    let room = usize::try_from(size.saturating_sub(offset)).unwrap_or(usize::MAX);
    let take = bytes.len().min(room);
    zip.write_all(&bytes[..take])?;
    Ok(offset + take as u64)
}

#[cfg(test)]
mod tests {
    use std::collections::BTreeMap;
    use std::io::Read as _;
    use std::sync::Arc;

    use weldsuite_ports::DynFileStore;

    use super::*;
    use crate::manifest::{
        Database, FORMAT, FileObject, Files, Kind, Part, Table, Tenant, VERSION, WrittenBy,
    };

    fn manifest(files: Vec<FileObject>) -> Manifest {
        Manifest {
            format: FORMAT.to_owned(),
            version: VERSION,
            kind: Kind::Workspace,
            id: "workspace-ws_1-20261219T120000Z".to_owned(),
            edition: Some("eu".to_owned()),
            release: None,
            written_by: WrittenBy::default(),
            created_at: "2026-12-19T12:00:00Z".to_owned(),
            session: BTreeMap::new(),
            master: Some(Database {
                path: "master".to_owned(),
                tables: vec![Table {
                    name: "workspaces".to_owned(),
                    columns: vec!["id".to_owned()],
                    rows: 1,
                    parts: vec![Part {
                        file: "master/workspaces.0000.tsv.gz".to_owned(),
                        ..Part::default()
                    }],
                    ..Table::default()
                }],
                ..Database::default()
            }),
            tenants: vec![Tenant {
                workspace_id: "ws_1".to_owned(),
                database: Database {
                    path: "tenants/ws_1".to_owned(),
                    tables: vec![Table {
                        name: "tasks".to_owned(),
                        columns: vec!["id".to_owned(), "title".to_owned()],
                        rows: 2,
                        parts: vec![Part {
                            file: "tenants/ws_1/tasks.0000.tsv.gz".to_owned(),
                            ..Part::default()
                        }],
                        ..Table::default()
                    }],
                    ..Database::default()
                },
            }],
            skipped: Vec::new(),
            workspace: None,
            files: Some(Files { objects: files }),
        }
    }

    fn file(key: &str, size: u64) -> FileObject {
        FileObject {
            bucket: "private".to_owned(),
            key: key.to_owned(),
            size,
            ..FileObject::default()
        }
    }

    async fn collect(mut receiver: mpsc::Receiver<io::Result<Vec<u8>>>) -> io::Result<Vec<u8>> {
        let mut zip = Vec::new();
        while let Some(chunk) = receiver.recv().await {
            zip.extend(chunk?);
        }
        Ok(zip)
    }

    fn entries(zip: Vec<u8>) -> BTreeMap<String, Vec<u8>> {
        let mut archive = zip::ZipArchive::new(io::Cursor::new(zip)).expect("a ZIP");
        let mut entries = BTreeMap::new();
        for index in 0..archive.len() {
            let mut entry = archive.by_index(index).expect("an entry");
            let mut bytes = Vec::new();
            entry.read_to_end(&mut bytes).expect("read");
            entries.insert(entry.name().expect("a name").into_owned(), bytes);
        }
        entries
    }

    #[tokio::test(flavor = "multi_thread")]
    async fn the_zip_holds_the_manifest_the_parts_and_the_files() {
        let root = std::env::temp_dir().join(format!(
            "weldsuite-dump-archive-{}",
            weldsuite_kit::generate_id("t")
        ));
        let export = Store::local(&root);
        export
            .put("master/workspaces.0000.tsv.gz", b"master part".to_vec())
            .await
            .expect("written");
        export
            .put("tenants/ws_1/tasks.0000.tsv.gz", b"tenant part".to_vec())
            .await
            .expect("written");

        let files = Arc::new(weldsuite_ports::MemoryFileStore::default());
        let big: Vec<u8> = (0..(2 * CHUNK + 5)).map(|i| (i % 251) as u8).collect();
        files
            .put_boxed(
                "workspaces/ws_1/big.bin",
                big.clone(),
                &weldsuite_ports::PutOptions::default(),
            )
            .await
            .expect("stored");
        files
            .put_boxed(
                "workspaces/ws_1/a.txt",
                b"hello".to_vec(),
                &weldsuite_ports::PutOptions::default(),
            )
            .await
            .expect("stored");
        let buckets = Buckets {
            private: Some(files as Arc<dyn DynFileStore>),
            public: None,
        };
        let manifest = manifest(vec![
            file("workspaces/ws_1/a.txt", 5),
            file("workspaces/ws_1/big.bin", big.len() as u64),
            // Deleted after the export was made.
            file("workspaces/ws_1/gone.txt", 3),
        ]);

        let zip = collect(zip_stream(export, manifest.clone(), buckets))
            .await
            .expect("streamed");
        let entries = entries(zip);
        assert_eq!(
            entries.keys().map(String::as_str).collect::<Vec<_>>(),
            [
                "files/private/workspaces/ws_1/a.txt",
                "files/private/workspaces/ws_1/big.bin",
                "manifest.json",
                "master/workspaces.0000.tsv.gz",
                "tenants/ws_1/tasks.0000.tsv.gz",
            ]
        );
        assert_eq!(entries["files/private/workspaces/ws_1/a.txt"], b"hello");
        assert_eq!(entries["files/private/workspaces/ws_1/big.bin"], big);
        assert_eq!(entries["master/workspaces.0000.tsv.gz"], b"master part");
        let read: Manifest =
            serde_json::from_slice(&entries["manifest.json"]).expect("the manifest");
        assert_eq!(read, manifest);
        let _ = std::fs::remove_dir_all(root);
    }

    #[tokio::test(flavor = "multi_thread")]
    async fn a_missing_part_ends_the_stream_with_an_error() {
        let root = std::env::temp_dir().join(format!(
            "weldsuite-dump-archive-{}",
            weldsuite_kit::generate_id("t")
        ));
        let zip = collect(zip_stream(
            Store::local(&root),
            manifest(Vec::new()),
            Buckets::default(),
        ))
        .await;
        assert!(zip.is_err(), "a part is missing");
    }
}
