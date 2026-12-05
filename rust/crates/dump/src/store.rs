//! Where dumps are kept: a folder (a mounted volume) or a prefix in an
//! object store (the install's own bucket, through the file store port).
//! Paths inside a dump use `/`.

use std::path::{Path, PathBuf};
use std::sync::Arc;

use weldsuite_ports::{DynFileStore, PutOptions};

use crate::manifest::{Kind, dump_time};
use crate::{DumpError, DumpResult};

/// A place to write a dump to or read one from.
#[derive(Clone)]
pub enum Store {
    /// A folder on a volume.
    Local(PathBuf),
    /// Keys under `prefix` (no leading or trailing `/`) in `store`;
    /// `describe` says which bucket, for messages.
    Objects {
        store: Arc<dyn DynFileStore>,
        prefix: String,
        describe: String,
    },
}

impl std::fmt::Debug for Store {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str(&self.describe())
    }
}

/// `a/b` joined with `c`, either side possibly empty.
fn join(prefix: &str, path: &str) -> String {
    match (prefix.is_empty(), path.is_empty()) {
        (true, _) => path.to_owned(),
        (_, true) => prefix.to_owned(),
        _ => format!("{prefix}/{path}"),
    }
}

/// A dump path refused if it could leave its folder.
fn checked(path: &str) -> DumpResult<&str> {
    if path.is_empty()
        || path.starts_with('/')
        || path.contains('\\')
        || path.split('/').any(|part| part.is_empty() || part == "..")
    {
        return Err(DumpError::refused(format!(
            "not a path inside a dump: {path:?}"
        )));
    }
    Ok(path)
}

impl Store {
    pub fn local(path: impl Into<PathBuf>) -> Self {
        Self::Local(path.into())
    }

    pub fn objects(store: Arc<dyn DynFileStore>, prefix: &str, describe: &str) -> Self {
        Self::Objects {
            store,
            prefix: prefix.trim_matches('/').to_owned(),
            describe: describe.to_owned(),
        }
    }

    /// Where it is, for messages.
    pub fn describe(&self) -> String {
        match self {
            Self::Local(path) => path.display().to_string(),
            Self::Objects {
                prefix, describe, ..
            } => join(describe, prefix),
        }
    }

    /// The folder `name` inside this one (a dump's own).
    pub fn child(&self, name: &str) -> DumpResult<Self> {
        let name = checked(name)?;
        Ok(match self {
            Self::Local(path) => Self::Local(local_path(path, name)),
            Self::Objects {
                store,
                prefix,
                describe,
            } => Self::Objects {
                store: Arc::clone(store),
                prefix: join(prefix, name),
                describe: describe.clone(),
            },
        })
    }

    /// Write `bytes` at `path`. A local file appears whole or not at all.
    pub async fn put(&self, path: &str, bytes: Vec<u8>) -> DumpResult<()> {
        let path = checked(path)?;
        match self {
            Self::Local(root) => {
                let target = local_path(root, path);
                if let Some(parent) = target.parent() {
                    tokio::fs::create_dir_all(parent).await.map_err(|error| {
                        DumpError::failed(&format!("creating {}", parent.display()), error)
                    })?;
                }
                let partial = target.with_extension("partial");
                tokio::fs::write(&partial, bytes).await.map_err(|error| {
                    DumpError::failed(&format!("writing {}", partial.display()), error)
                })?;
                tokio::fs::rename(&partial, &target).await.map_err(|error| {
                    DumpError::failed(&format!("writing {}", target.display()), error)
                })
            }
            Self::Objects { store, prefix, .. } => {
                let key = join(prefix, path);
                store
                    .put_boxed(&key, bytes, &PutOptions::default())
                    .await
                    .map(drop)
                    .map_err(|error| DumpError::failed(&format!("writing {key}"), error))
            }
        }
    }

    /// The bytes at `path`, `None` when there is nothing there.
    pub async fn get(&self, path: &str) -> DumpResult<Option<Vec<u8>>> {
        let path = checked(path)?;
        match self {
            Self::Local(root) => {
                let target = local_path(root, path);
                match tokio::fs::read(&target).await {
                    Ok(bytes) => Ok(Some(bytes)),
                    Err(error) if error.kind() == std::io::ErrorKind::NotFound => Ok(None),
                    Err(error) => Err(DumpError::failed(
                        &format!("reading {}", target.display()),
                        error,
                    )),
                }
            }
            Self::Objects { store, prefix, .. } => {
                let key = join(prefix, path);
                store
                    .get_boxed(&key)
                    .await
                    .map(|object| object.map(|object| object.bytes))
                    .map_err(|error| DumpError::failed(&format!("reading {key}"), error))
            }
        }
    }

    /// The dumps directly in this folder that have a manifest: their names,
    /// oldest first by the time their ids end with ([`dump_time`]).
    pub async fn dumps(&self) -> DumpResult<Vec<String>> {
        let mut names = match self {
            Self::Local(root) => {
                let mut names = Vec::new();
                let mut entries = match tokio::fs::read_dir(root).await {
                    Ok(entries) => entries,
                    Err(error) if error.kind() == std::io::ErrorKind::NotFound => return Ok(names),
                    Err(error) => {
                        return Err(DumpError::failed(
                            &format!("listing {}", root.display()),
                            error,
                        ));
                    }
                };
                while let Some(entry) = entries.next_entry().await.map_err(|error| {
                    DumpError::failed(&format!("listing {}", root.display()), error)
                })? {
                    let name = entry.file_name().to_string_lossy().into_owned();
                    if tokio::fs::try_exists(entry.path().join(crate::manifest::MANIFEST))
                        .await
                        .unwrap_or(false)
                    {
                        names.push(name);
                    }
                }
                names
            }
            Self::Objects { store, prefix, .. } => {
                let listed = store
                    .list_boxed(&join(prefix, ""))
                    .await
                    .map_err(|error| DumpError::failed(&format!("listing {prefix}"), error))?;
                let own = if prefix.is_empty() {
                    String::new()
                } else {
                    format!("{prefix}/")
                };
                listed
                    .into_iter()
                    .filter_map(|object| {
                        let rest = object.key.strip_prefix(&own)?;
                        let (name, file) = rest.split_once('/')?;
                        (file == crate::manifest::MANIFEST).then(|| name.to_owned())
                    })
                    .collect()
            }
        };
        names.sort_by(|a, b| dump_time(a).cmp(&dump_time(b)).then_with(|| a.cmp(b)));
        names.dedup();
        Ok(names)
    }

    /// The newest dump of `kind` directly in this folder, by the time its id
    /// ends with: one target may hold backups and workspace exports both.
    pub async fn newest(&self, kind: Kind) -> DumpResult<Option<String>> {
        Ok(self
            .dumps()
            .await?
            .into_iter()
            .rev()
            .find(|name| name.starts_with(kind.prefix())))
    }
}

/// `root` with the `/`-separated `path` under it.
fn local_path(root: &Path, path: &str) -> PathBuf {
    path.split('/')
        .fold(root.to_path_buf(), |dir, part| dir.join(part))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn paths_stay_inside_the_dump() {
        assert!(checked("master/users.0000.tsv.gz").is_ok());
        assert!(checked("../etc/passwd").is_err());
        assert!(checked("/abs").is_err());
        assert!(checked("a//b").is_err());
        assert!(checked("a\\b").is_err());
        assert_eq!(join("", "x"), "x");
        assert_eq!(join("backups", ""), "backups");
        assert_eq!(join("backups", "b-1"), "backups/b-1");
    }

    #[tokio::test]
    async fn a_local_store_writes_reads_and_lists_dumps() {
        let root = std::env::temp_dir().join(format!(
            "weldsuite-dump-store-{}",
            weldsuite_kit::generate_id("t")
        ));
        let store = Store::local(&root);
        let dump = store.child("backup-1").expect("a name");
        dump.put("master/a.0000.tsv.gz", b"abc".to_vec())
            .await
            .expect("written");
        assert_eq!(
            dump.get("master/a.0000.tsv.gz").await.expect("read"),
            Some(b"abc".to_vec())
        );
        assert_eq!(dump.get("master/none").await.expect("read"), None);
        assert!(
            store.dumps().await.expect("listed").is_empty(),
            "no manifest yet"
        );
        dump.put(crate::manifest::MANIFEST, b"{}".to_vec())
            .await
            .expect("written");
        assert_eq!(store.dumps().await.expect("listed"), ["backup-1"]);
        let _ = std::fs::remove_dir_all(root);
    }

    /// Backups and workspace exports in one folder: listed by time, and the
    /// newest of each kind is the newest by time, not the last name.
    #[tokio::test]
    async fn the_newest_dump_is_the_newest_of_its_kind() {
        let root = std::env::temp_dir().join(format!(
            "weldsuite-dump-newest-{}",
            weldsuite_kit::generate_id("t")
        ));
        let store = Store::local(&root);
        assert_eq!(store.newest(Kind::Backup).await.expect("listed"), None);
        for name in [
            "workspace-ws_zzz-20261201T000000Z",
            "backup-20261205T000000Z",
            "backup-20261203T000000Z",
            "workspace-ws_aaa-20261206T000000Z",
        ] {
            store
                .child(name)
                .expect("a name")
                .put(crate::manifest::MANIFEST, b"{}".to_vec())
                .await
                .expect("written");
        }
        assert_eq!(
            store.dumps().await.expect("listed"),
            [
                "workspace-ws_zzz-20261201T000000Z",
                "backup-20261203T000000Z",
                "backup-20261205T000000Z",
                "workspace-ws_aaa-20261206T000000Z",
            ]
        );
        assert_eq!(
            store.newest(Kind::Backup).await.expect("listed").as_deref(),
            Some("backup-20261205T000000Z")
        );
        assert_eq!(
            store
                .newest(Kind::Workspace)
                .await
                .expect("listed")
                .as_deref(),
            Some("workspace-ws_aaa-20261206T000000Z")
        );
        let _ = std::fs::remove_dir_all(root);
    }
}
