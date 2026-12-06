//! The snapshot store on `MERGE_VULNDB_DATA_DIR`.
//!
//! ```text
//! <data>/current                      the live version (a text file)
//! <data>/state.json                   refresh bookkeeping (see [`State`])
//! <data>/snapshots/<version>/
//!     manifest.json                   written last: its presence makes a snapshot valid
//!     osv/osv-scalibr/<Ecosystem>/all.zip   OSV_SCANNER_LOCAL_DB_CACHE_DIRECTORY=<snapshot>/osv
//!     epss.tsv                        cve <TAB> epss <TAB> percentile
//!     kev.txt                         one CVE id per line
//!     euvd.tsv                        alias (CVE or GHSA id) <TAB> EUVD id
//!     licences.tsv                    purl <TAB> licence ..., sorted by purl (optional)
//! <data>/staging/                     snapshots being built, bundles being received
//! ```
//!
//! A snapshot never changes once it has a manifest, so unchanged files are
//! hard-linked from the previous one. `current` is switched with an atomic
//! rename. At most two snapshots stay: the live one and the one it replaced.

use std::collections::HashSet;
use std::fs;
use std::io;
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex, Weak};

use serde::{Deserialize, Serialize};
use weldsuite_merge_scan::vulndb::SourceStatus;

use super::util;

pub(super) const MANIFEST: &str = "manifest.json";
pub(super) const EPSS_FILE: &str = "epss.tsv";
pub(super) const KEV_FILE: &str = "kev.txt";
pub(super) const EUVD_FILE: &str = "euvd.tsv";
pub(super) const LICENCES_FILE: &str = "licences.tsv";
/// The manifest format [`Manifest::format`] this build writes and reads.
pub(super) const FORMAT: u32 = 1;

/// One file of a snapshot, as the manifest lists it.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub(super) struct FileEntry {
    /// Relative, `/`-separated.
    pub(super) path: String,
    pub(super) size: u64,
    pub(super) sha256: String,
    /// The upstream MD5 (hex) an OSV zip was verified against: the next
    /// refresh skips the download while the bucket still serves it.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub(super) upstream_md5: Option<String>,
}

/// `manifest.json`: also the first entry of an air-gapped bundle.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub(super) struct Manifest {
    pub(super) format: u32,
    pub(super) version: String,
    pub(super) created_at: String,
    /// OSV ecosystem names the snapshot has a database for.
    pub(super) ecosystems: Vec<String>,
    pub(super) sources: Vec<SourceStatus>,
    pub(super) files: Vec<FileEntry>,
    #[serde(default)]
    pub(super) licence_bundle: Option<String>,
}

impl Manifest {
    pub(super) fn file(&self, path: &str) -> Option<&FileEntry> {
        self.files.iter().find(|file| file.path == path)
    }

    /// The (path, sha256) pairs: what makes two snapshots the same data.
    pub(super) fn content_key(&self) -> Vec<(&str, &str)> {
        let mut key: Vec<_> = self
            .files
            .iter()
            .map(|f| (f.path.as_str(), f.sha256.as_str()))
            .collect();
        key.sort_unstable();
        key
    }
}

/// `osv/osv-scalibr/<Ecosystem>/all.zip`, relative to a snapshot.
pub(super) fn osv_zip_path(ecosystem: &str) -> String {
    format!("osv/osv-scalibr/{ecosystem}/all.zip")
}

/// Refresh bookkeeping that outlives snapshots.
#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub(super) struct State {
    /// The last refresh that ran to the end (changed anything or not).
    pub(super) last_ok_at: Option<String>,
    pub(super) last_error: Option<String>,
    /// The version `current` replaced.
    pub(super) previous: Option<String>,
    /// EUVD entries are fetched up to and including this day (`YYYY-MM-DD`).
    pub(super) euvd_cursor: Option<String>,
    /// The licence bundle's `ETag`, for a conditional download.
    pub(super) licence_etag: Option<String>,
}

/// A loaded snapshot.
#[derive(Debug)]
pub(super) struct Snapshot {
    pub(super) dir: PathBuf,
    pub(super) manifest: Manifest,
}

impl Snapshot {
    pub(super) fn version(&self) -> &str {
        &self.manifest.version
    }

    /// `OSV_SCANNER_LOCAL_DB_CACHE_DIRECTORY` for this snapshot.
    pub(super) fn osv_dir(&self) -> PathBuf {
        self.dir.join("osv")
    }

    pub(super) fn path(&self, relative: &str) -> PathBuf {
        self.dir.join(relative)
    }

    pub(super) fn has(&self, relative: &str) -> bool {
        self.manifest.file(relative).is_some()
    }
}

pub(super) struct Store {
    root: PathBuf,
    live: Mutex<Vec<Weak<Snapshot>>>,
}

fn io_err(context: &str, error: &io::Error) -> String {
    format!("{context}: {error}")
}

/// The versions to delete: everything but the live one and the one before
/// it.
pub(super) fn prune_plan(all: &[String], current: &str, previous: Option<&str>) -> Vec<String> {
    all.iter()
        .filter(|version| version.as_str() != current && Some(version.as_str()) != previous)
        .cloned()
        .collect()
}

/// A snapshot version is a directory name: letters, digits, `.`, `_`, `-`.
pub(super) fn valid_version(version: &str) -> bool {
    !version.is_empty()
        && version.len() <= 64
        && version
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || matches!(c, '.' | '_' | '-'))
        && !version.starts_with('.')
}

impl Store {
    pub(super) fn open(root: &Path) -> Result<Self, String> {
        for sub in ["snapshots", "staging"] {
            fs::create_dir_all(root.join(sub))
                .map_err(|e| io_err(&format!("create {}", root.join(sub).display()), &e))?;
        }
        Ok(Self {
            root: root.to_path_buf(),
            live: Mutex::new(Vec::new()),
        })
    }

    fn snapshots_dir(&self) -> PathBuf {
        self.root.join("snapshots")
    }

    pub(super) fn staging_root(&self) -> PathBuf {
        self.root.join("staging")
    }

    /// A new empty directory to build a snapshot in.
    pub(super) fn new_staging(&self) -> Result<PathBuf, String> {
        let dir = self.staging_root().join(util::unique_name("snap"));
        fs::create_dir_all(&dir).map_err(|e| io_err("create staging", &e))?;
        Ok(dir)
    }

    /// Reads a snapshot directory (its manifest) without registering it.
    pub(super) fn read_dir(dir: &Path) -> Result<Snapshot, String> {
        let raw = fs::read(dir.join(MANIFEST))
            .map_err(|e| io_err(&format!("read {}", dir.join(MANIFEST).display()), &e))?;
        let manifest: Manifest = serde_json::from_slice(&raw)
            .map_err(|e| format!("manifest of {}: {e}", dir.display()))?;
        if manifest.format != FORMAT {
            return Err(format!(
                "manifest format {} is not supported",
                manifest.format
            ));
        }
        Ok(Snapshot {
            dir: dir.to_path_buf(),
            manifest,
        })
    }

    pub(super) fn load(&self, version: &str) -> Result<Arc<Snapshot>, String> {
        if !valid_version(version) {
            return Err(format!("{version:?} is not a snapshot version"));
        }
        let snapshot = Arc::new(Self::read_dir(&self.snapshots_dir().join(version))?);
        self.register(&snapshot);
        Ok(snapshot)
    }

    /// Tracks a snapshot a request may still be reading, so pruning leaves it.
    pub(super) fn register(&self, snapshot: &Arc<Snapshot>) {
        if let Ok(mut live) = self.live.lock() {
            live.retain(|weak| weak.strong_count() > 0);
            live.push(Arc::downgrade(snapshot));
        }
    }

    fn in_use(&self, version: &str) -> bool {
        self.live.lock().is_ok_and(|live| {
            live.iter()
                .filter_map(Weak::upgrade)
                .any(|snapshot| snapshot.version() == version)
        })
    }

    /// The live snapshot, `None` before the first refresh or import.
    pub(super) fn load_current(&self) -> Result<Option<Arc<Snapshot>>, String> {
        let raw = match fs::read_to_string(self.root.join("current")) {
            Ok(raw) => raw,
            Err(error) if error.kind() == io::ErrorKind::NotFound => return Ok(None),
            Err(error) => return Err(io_err("read current", &error)),
        };
        let version = raw.trim();
        if version.is_empty() {
            return Ok(None);
        }
        self.load(version).map(Some)
    }

    pub(super) fn versions(&self) -> Vec<String> {
        let Ok(entries) = fs::read_dir(self.snapshots_dir()) else {
            return Vec::new();
        };
        let mut out: Vec<String> = entries
            .filter_map(Result::ok)
            .filter(|entry| entry.path().join(MANIFEST).is_file())
            .filter_map(|entry| entry.file_name().into_string().ok())
            .collect();
        out.sort();
        out
    }

    pub(super) fn has_version(&self, version: &str) -> bool {
        valid_version(version) && self.snapshots_dir().join(version).join(MANIFEST).is_file()
    }

    pub(super) fn read_state(&self) -> State {
        fs::read(self.root.join("state.json"))
            .ok()
            .and_then(|raw| serde_json::from_slice(&raw).ok())
            .unwrap_or_default()
    }

    pub(super) fn write_state(&self, state: &State) -> Result<(), String> {
        let raw = serde_json::to_vec_pretty(state).map_err(|e| e.to_string())?;
        util::write_atomic(&self.root.join("state.json"), &raw)
            .map_err(|e| io_err("write state", &e))
    }

    /// Moves a finished staging directory into place as `version` and
    /// returns it. The manifest is written first inside the staging
    /// directory, so a directory under `snapshots/` is always complete.
    pub(super) fn commit(
        &self,
        staging: &Path,
        manifest: &Manifest,
    ) -> Result<Arc<Snapshot>, String> {
        if !valid_version(&manifest.version) {
            return Err(format!("{:?} is not a snapshot version", manifest.version));
        }
        let raw = serde_json::to_vec_pretty(manifest).map_err(|e| e.to_string())?;
        util::write_atomic(&staging.join(MANIFEST), &raw)
            .map_err(|e| io_err("write manifest", &e))?;
        let target = self.snapshots_dir().join(&manifest.version);
        if target.exists() {
            return Err(format!("snapshot {} already exists", manifest.version));
        }
        fs::rename(staging, &target).map_err(|e| io_err("move snapshot into place", &e))?;
        let snapshot = Arc::new(Snapshot {
            dir: target,
            manifest: manifest.clone(),
        });
        self.register(&snapshot);
        Ok(snapshot)
    }

    /// Makes `version` live; the version it replaces becomes `previous`.
    /// Then deletes everything older.
    pub(super) fn switch(&self, version: &str) -> Result<(), String> {
        if !self.has_version(version) {
            return Err(format!("snapshot {version} does not exist"));
        }
        let mut state = self.read_state();
        let before = fs::read_to_string(self.root.join("current"))
            .ok()
            .map(|raw| raw.trim().to_owned())
            .filter(|raw| !raw.is_empty());
        if before.as_deref() != Some(version) {
            state.previous = before;
        }
        util::write_atomic(&self.root.join("current"), version.as_bytes())
            .map_err(|e| io_err("write current", &e))?;
        self.write_state(&state)?;
        self.prune(version, state.previous.as_deref());
        Ok(())
    }

    /// Deletes snapshots other than `current` and `previous` (unless a
    /// request still reads one), and stale staging directories.
    pub(super) fn prune(&self, current: &str, previous: Option<&str>) {
        let all = self.versions();
        for version in prune_plan(&all, current, previous) {
            if self.in_use(&version) {
                continue;
            }
            let _ = fs::remove_dir_all(self.snapshots_dir().join(&version));
        }
        // Snapshots without a manifest are leftovers of a crash.
        if let Ok(entries) = fs::read_dir(self.snapshots_dir()) {
            let valid: HashSet<String> = self.versions().into_iter().collect();
            for entry in entries.filter_map(Result::ok) {
                let name = entry.file_name().to_string_lossy().into_owned();
                if !valid.contains(&name) {
                    let _ = fs::remove_dir_all(entry.path());
                }
            }
        }
        self.clean_staging(std::time::Duration::from_hours(24));
    }

    /// Deletes staging entries older than `max_age`.
    pub(super) fn clean_staging(&self, max_age: std::time::Duration) {
        let Ok(entries) = fs::read_dir(self.staging_root()) else {
            return;
        };
        for entry in entries.filter_map(Result::ok) {
            let old = entry
                .metadata()
                .and_then(|meta| meta.modified())
                .ok()
                .and_then(|modified| modified.elapsed().ok())
                .is_some_and(|age| age >= max_age);
            if old {
                let path = entry.path();
                let _ = if path.is_dir() {
                    fs::remove_dir_all(&path)
                } else {
                    fs::remove_file(&path)
                };
            }
        }
    }
}

/// Links `from` to `to` (a hard link; a copy when the file system refuses).
pub(super) fn link_or_copy(from: &Path, to: &Path) -> io::Result<()> {
    if let Some(parent) = to.parent() {
        fs::create_dir_all(parent)?;
    }
    if fs::hard_link(from, to).is_ok() {
        return Ok(());
    }
    fs::copy(from, to).map(|_| ())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::vulndb::util::TestDir;

    fn manifest(version: &str, files: &[(&str, &str)]) -> Manifest {
        Manifest {
            format: FORMAT,
            version: version.to_owned(),
            created_at: "2026-12-05T00:00:00Z".to_owned(),
            ecosystems: vec!["crates.io".to_owned()],
            sources: Vec::new(),
            files: files
                .iter()
                .map(|(path, sha)| FileEntry {
                    path: (*path).to_owned(),
                    size: 1,
                    sha256: (*sha).to_owned(),
                    upstream_md5: None,
                })
                .collect(),
            licence_bundle: None,
        }
    }

    fn build(store: &Store, version: &str) {
        let staging = store.new_staging().expect("staging");
        fs::write(staging.join("kev.txt"), version).expect("file");
        store
            .commit(&staging, &manifest(version, &[("kev.txt", version)]))
            .expect("commit");
    }

    #[test]
    fn prune_keeps_current_and_previous() {
        let all: Vec<String> = ["a", "b", "c", "d"]
            .iter()
            .map(ToString::to_string)
            .collect();
        assert_eq!(
            prune_plan(&all, "d", Some("c")),
            vec!["a".to_owned(), "b".to_owned()]
        );
        assert_eq!(
            prune_plan(&all, "d", None),
            vec!["a".to_owned(), "b".to_owned(), "c".to_owned()]
        );
        assert!(prune_plan(&all, "a", Some("b")).contains(&"d".to_owned()));
    }

    #[test]
    fn versions_are_directory_safe() {
        assert!(valid_version("20261205T204500Z"));
        assert!(valid_version("2026-12-05.custom_1"));
        for bad in ["", ".hidden", "a/b", "..", "a b", "a\\b"] {
            assert!(!valid_version(bad), "{bad:?}");
        }
    }

    #[test]
    fn switching_keeps_two_snapshots() {
        let dir = TestDir::new();
        let store = Store::open(&dir.0).expect("store");
        assert!(store.load_current().expect("none").is_none());

        for version in ["v1", "v2", "v3"] {
            build(&store, version);
            store.switch(version).expect("switch");
        }
        let current = store.load_current().expect("current").expect("some");
        assert_eq!(current.version(), "v3");
        assert_eq!(store.versions(), vec!["v2".to_owned(), "v3".to_owned()]);
        assert_eq!(store.read_state().previous.as_deref(), Some("v2"));

        // Switching to the live version again changes nothing.
        store.switch("v3").expect("again");
        assert_eq!(store.read_state().previous.as_deref(), Some("v2"));
        // A rollback is a switch to the previous one.
        store.switch("v2").expect("rollback");
        assert_eq!(store.load_current().expect("c").expect("s").version(), "v2");
        assert_eq!(store.versions(), vec!["v2".to_owned(), "v3".to_owned()]);
    }

    #[test]
    fn a_snapshot_in_use_is_not_pruned() {
        let dir = TestDir::new();
        let store = Store::open(&dir.0).expect("store");
        build(&store, "v1");
        store.switch("v1").expect("switch");
        let held = store.load("v1").expect("held");
        build(&store, "v2");
        store.switch("v2").expect("switch");
        build(&store, "v3");
        store.switch("v3").expect("switch");
        assert!(store.has_version("v1"), "a running match still reads v1");
        drop(held);
        store.prune("v3", Some("v2"));
        assert!(!store.has_version("v1"));
    }

    #[test]
    fn incomplete_snapshots_are_cleaned_up_and_never_listed() {
        let dir = TestDir::new();
        let store = Store::open(&dir.0).expect("store");
        build(&store, "v1");
        store.switch("v1").expect("switch");
        fs::create_dir_all(dir.0.join("snapshots").join("half")).expect("half");
        assert_eq!(store.versions(), vec!["v1".to_owned()]);
        store.prune("v1", None);
        assert!(!dir.0.join("snapshots").join("half").exists());
    }

    #[test]
    fn commit_refuses_an_existing_version() {
        let dir = TestDir::new();
        let store = Store::open(&dir.0).expect("store");
        build(&store, "v1");
        let staging = store.new_staging().expect("staging");
        assert!(store.commit(&staging, &manifest("v1", &[])).is_err());
    }

    #[test]
    fn state_round_trips_and_defaults() {
        let dir = TestDir::new();
        let store = Store::open(&dir.0).expect("store");
        assert!(store.read_state().last_ok_at.is_none());
        store
            .write_state(&State {
                euvd_cursor: Some("2026-12-01".to_owned()),
                ..State::default()
            })
            .expect("write");
        assert_eq!(
            store.read_state().euvd_cursor.as_deref(),
            Some("2026-12-01")
        );
    }
}
