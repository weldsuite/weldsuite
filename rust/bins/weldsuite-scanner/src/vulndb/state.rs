//! The state `serve`, `refresh`, `export` and `import` share: the store, the
//! live snapshot, the matcher and the one lock that keeps a refresh and an
//! import from building at the same time.

use std::path::PathBuf;
use std::sync::{Arc, Mutex, RwLock};
use std::time::Duration;

use weldsuite_merge_scan::vulndb::{SourceStatus, Status};

use super::config::Config;
use super::matcher::Matcher;
use super::store::{Manifest, Snapshot, Store};

pub(super) struct Shared {
    pub(super) cfg: Config,
    pub(super) store: Store,
    pub(super) matcher: Matcher,
    pub(super) client: reqwest::Client,
    current: RwLock<Option<Arc<Snapshot>>>,
    /// Held while a snapshot is built or imported.
    pub(super) write_lock: tokio::sync::Mutex<()>,
    /// The sources of the latest refresh attempt, for `/v1/status`.
    last_sources: Mutex<Option<Vec<SourceStatus>>>,
    last_ok_at: Mutex<Option<String>>,
}

impl Shared {
    pub(super) fn open(cfg: Config) -> Result<Arc<Self>, String> {
        let store = Store::open(&cfg.data_dir)?;
        let current = store.load_current()?;
        let last_ok_at = store.read_state().last_ok_at;
        let client = reqwest::Client::builder()
            .connect_timeout(Duration::from_secs(20))
            .read_timeout(Duration::from_secs(120))
            .user_agent(concat!(
                "weldsuite-merge-vulndb/",
                env!("CARGO_PKG_VERSION")
            ))
            .build()
            .map_err(|e| format!("http client: {e}"))?;
        let matcher = Matcher::new(
            cfg.osv_scanner.clone(),
            cfg.match_timeout,
            cfg.match_concurrency,
        );
        Ok(Arc::new(Self {
            cfg,
            store,
            matcher,
            client,
            current: RwLock::new(current),
            write_lock: tokio::sync::Mutex::new(()),
            last_sources: Mutex::new(None),
            last_ok_at: Mutex::new(last_ok_at),
        }))
    }

    /// The live snapshot, `None` before the first refresh or import.
    pub(super) fn current(&self) -> Option<Arc<Snapshot>> {
        self.current.read().ok().and_then(|guard| guard.clone())
    }

    /// Makes an already stored snapshot the live one, as a rollback does.
    pub(super) fn set_current(&self, snapshot: Arc<Snapshot>) {
        let sources = snapshot.manifest.sources.clone();
        if let Ok(mut guard) = self.current.write() {
            *guard = Some(snapshot);
        }
        self.set_sources(sources);
    }

    pub(super) fn set_sources(&self, sources: Vec<SourceStatus>) {
        if let Ok(mut guard) = self.last_sources.lock() {
            *guard = Some(sources);
        }
    }

    pub(super) fn set_last_ok(&self, at: Option<String>) {
        if let Ok(mut guard) = self.last_ok_at.lock() {
            *guard = at;
        }
    }

    /// `GET /v1/status`.
    pub(super) fn status(&self) -> Status {
        let Some(snapshot) = self.current() else {
            return Status {
                version: None,
                refreshed_at: None,
                sources: self
                    .last_sources
                    .lock()
                    .ok()
                    .and_then(|g| g.clone())
                    .unwrap_or_default(),
                licence_bundle: None,
            };
        };
        let created = snapshot.manifest.created_at.clone();
        let last_ok = self.last_ok_at.lock().ok().and_then(|g| g.clone());
        // RFC 3339 in one zone sorts as text.
        let refreshed_at = match last_ok {
            Some(ok) if ok > created => ok,
            _ => created,
        };
        let sources = self
            .last_sources
            .lock()
            .ok()
            .and_then(|g| g.clone())
            .unwrap_or_else(|| snapshot.manifest.sources.clone());
        Status {
            version: Some(snapshot.version().to_owned()),
            refreshed_at: Some(refreshed_at),
            sources,
            licence_bundle: snapshot.manifest.licence_bundle.clone(),
        }
    }

    /// Smoke-matches a finished staging directory, moves it into place and
    /// makes it live. The caller holds `write_lock`.
    pub(super) async fn activate(
        &self,
        staging: PathBuf,
        manifest: Manifest,
    ) -> Result<Arc<Snapshot>, String> {
        let candidate = Snapshot {
            dir: staging.clone(),
            manifest: manifest.clone(),
        };
        self.matcher
            .smoke(&candidate)
            .await
            .map_err(|e| format!("smoke match failed, the previous snapshot stays live: {e}"))?;
        let snapshot = self.store.commit(&staging, &manifest)?;
        self.store.switch(snapshot.version())?;
        if let Ok(mut guard) = self.current.write() {
            *guard = Some(Arc::clone(&snapshot));
        }
        self.set_sources(manifest.sources);
        Ok(snapshot)
    }
}
