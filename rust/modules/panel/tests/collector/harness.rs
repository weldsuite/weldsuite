//! The collector as the server mounts it (`fn panel_collector` in
//! `rust/bins/weldsuite/src/routes/mod.rs`): under `/public/panel` with the
//! public share routes beside it, and at the root of every host. What it
//! writes to:
//!
//! - the events and the recording chunk index: the real [`BusSink`]s over a
//!   bus that records each message, so the subjects (`panel.events.v1.<ws>`,
//!   `panel.replays.v1.<ws>`) and message ids are what the test reads;
//! - the replays bucket: the real [`PanelBucketReplays`] over an in-memory
//!   bucket;
//! - the day's salt, the usage counter and the rate limiter: doubles that
//!   record what they were asked (or the real cache-backed limiter);
//! - the project state: the shared [`FakeProjectState`].
//!
//! Projects are put in the cache as the project routes write them; the
//! tests that read the master registry need `WELDSUITE_TEST_MASTER_URL`.

use std::collections::HashSet;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex, PoisonError};

use axum::Router;
use axum::body::Body;
use http::Request;
use serde_json::{Value, json};
use sha2::{Digest, Sha256};
use weldsuite_db::PgPool;
use weldsuite_events::{EntityEventPublisher, TaskTracker};
use weldsuite_panel::collector::{self as collector};
use weldsuite_panel::project_state::PanelProjectState;
use weldsuite_panel::{
    Bundles, BusSink, CollectorState, EventSink, Limit, PanelBucketReplays, PanelState,
    RateLimiter, RequestCollector, SaltSource, UsageCounter,
};
use weldsuite_ports::{
    BoxFuture, BusMessage, Cache, DynCache, DynEventBus, DynFileStore, MemoryCache,
    MemoryFileStore, PortError, RecordingEventBus,
};

use crate::common::{Answered, FakeProjectState, fresh, send};

pub(crate) const EVENTS_SUBJECT: &str = "panel.events.v1";
pub(crate) const BOTS_SUBJECT: &str = "panel.bots.v1";
pub(crate) const REPLAYS_SUBJECT: &str = "panel.replays.v1";

fn lock<T>(mutex: &Mutex<T>) -> std::sync::MutexGuard<'_, T> {
    mutex.lock().unwrap_or_else(PoisonError::into_inner)
}

/// `PanelSalt`: one salt, counting the calls; fails while `failing`.
#[derive(Default)]
pub(crate) struct FakeSalt {
    pub(crate) calls: Mutex<Vec<i64>>,
    pub(crate) failing: AtomicBool,
}

pub(crate) const SALT: &str = "salt-of-the-day";

impl SaltSource for FakeSalt {
    fn today(&self, now_ms: i64) -> BoxFuture<'_, Result<String, PortError>> {
        lock(&self.calls).push(now_ms);
        let result = if self.failing.load(Ordering::Relaxed) {
            Err(PortError::backend("the salt is set to fail"))
        } else {
            Ok(SALT.to_owned())
        };
        Box::pin(std::future::ready(result))
    }
}

/// `PanelUsage`: what was counted, `(workspace, day, n)`.
#[derive(Default)]
pub(crate) struct FakeUsage {
    pub(crate) events: Mutex<Vec<(String, String, u64)>>,
    pub(crate) recordings: Mutex<Vec<(String, String, u64)>>,
}

impl UsageCounter for FakeUsage {
    fn add<'a>(
        &'a self,
        workspace_id: &'a str,
        day: &'a str,
        events: u64,
    ) -> BoxFuture<'a, Result<(), PortError>> {
        lock(&self.events).push((workspace_id.to_owned(), day.to_owned(), events));
        Box::pin(std::future::ready(Ok(())))
    }

    fn add_recordings<'a>(
        &'a self,
        workspace_id: &'a str,
        day: &'a str,
        recordings: u64,
    ) -> BoxFuture<'a, Result<(), PortError>> {
        lock(&self.recordings).push((workspace_id.to_owned(), day.to_owned(), recordings));
        Box::pin(std::future::ready(Ok(())))
    }
}

/// A rate limiter that refuses the limits in `refused`, and keeps every
/// `(limit, key)` it was asked about.
#[derive(Default)]
pub(crate) struct FakeLimiter {
    pub(crate) refused: Mutex<HashSet<Limit>>,
    pub(crate) asked: Mutex<Vec<(Limit, String)>>,
    pub(crate) failing: AtomicBool,
}

impl FakeLimiter {
    pub(crate) fn refuse(&self, limit: Limit) {
        lock(&self.refused).insert(limit);
    }

    pub(crate) fn asked(&self) -> Vec<(Limit, String)> {
        lock(&self.asked).clone()
    }
}

impl RateLimiter for FakeLimiter {
    fn limit<'a>(&'a self, limit: Limit, key: &'a str) -> BoxFuture<'a, Result<bool, PortError>> {
        lock(&self.asked).push((limit, key.to_owned()));
        let result = if self.failing.load(Ordering::Relaxed) {
            Err(PortError::backend("the limiter is set to fail"))
        } else {
            Ok(!lock(&self.refused).contains(&limit))
        };
        Box::pin(std::future::ready(result))
    }
}

/// What a collector test builds the collector from.
#[allow(
    clippy::struct_excessive_bools,
    reason = "each flag takes one port away, as an install without it runs"
)]
pub(crate) struct Options {
    pub(crate) master: Option<PgPool>,
    pub(crate) limits: Option<Arc<dyn RateLimiter>>,
    pub(crate) salt: bool,
    pub(crate) sink: bool,
    pub(crate) replays: bool,
    pub(crate) project_state: bool,
    pub(crate) bundles: Bundles,
    /// Proxies in front (`TRUSTED_PROXIES`).
    pub(crate) trusted_proxies: usize,
    pub(crate) cache: Option<Arc<MemoryCache>>,
}

impl Default for Options {
    fn default() -> Self {
        Self {
            master: None,
            limits: None,
            salt: true,
            sink: true,
            replays: true,
            project_state: true,
            bundles: Bundles::default(),
            trusted_proxies: 1,
            cache: None,
        }
    }
}

/// The collector, its doubles and what they recorded.
pub(crate) struct Collector {
    router: Router,
    tracker: TaskTracker,
    pub(crate) bus: Arc<RecordingEventBus>,
    pub(crate) cache: Arc<MemoryCache>,
    pub(crate) bucket: Arc<MemoryFileStore>,
    pub(crate) salt: Arc<FakeSalt>,
    pub(crate) usage: Arc<FakeUsage>,
    pub(crate) limiter: Arc<FakeLimiter>,
    pub(crate) project_state: Arc<FakeProjectState>,
}

/// The collector with every port, a limiter that refuses nothing.
pub(crate) fn collector() -> Collector {
    collector_with(Options::default())
}

pub(crate) fn collector_with(options: Options) -> Collector {
    let bus = Arc::new(RecordingEventBus::new());
    let tracker = TaskTracker::new();
    let cache = options.cache.unwrap_or_default();
    let bucket = Arc::new(MemoryFileStore::default());
    let salt = Arc::new(FakeSalt::default());
    let usage = Arc::new(FakeUsage::default());
    let limiter = Arc::new(FakeLimiter::default());
    let project_state = Arc::new(FakeProjectState::default());
    let dyn_bus = || Arc::clone(&bus) as Arc<dyn DynEventBus>;
    let ports = RequestCollector {
        salt: options
            .salt
            .then(|| Arc::clone(&salt) as Arc<dyn SaltSource>),
        usage: Some(Arc::clone(&usage) as Arc<dyn UsageCounter>),
        sink: options
            .sink
            .then(|| Arc::new(BusSink::new(dyn_bus(), EVENTS_SUBJECT)) as Arc<dyn EventSink>),
        bots: Some(Arc::new(BusSink::new(dyn_bus(), BOTS_SUBJECT)) as Arc<dyn EventSink>),
        chunks: Some(
            Arc::new(BusSink::replay_chunks(dyn_bus(), REPLAYS_SUBJECT)) as Arc<dyn EventSink>
        ),
        replays: options.replays.then(|| {
            Arc::new(PanelBucketReplays::new(
                Arc::clone(&bucket) as Arc<dyn DynFileStore>
            )) as Arc<dyn DynFileStore>
        }),
        limits: Some(
            options
                .limits
                .unwrap_or_else(|| Arc::clone(&limiter) as Arc<dyn RateLimiter>),
        ),
        project_state: options
            .project_state
            .then(|| Arc::clone(&project_state) as Arc<dyn PanelProjectState>),
    };
    let state = CollectorState::new(
        EntityEventPublisher::new(None, tracker.clone()),
        Some(Arc::clone(&cache) as Arc<dyn DynCache>),
        options.master.clone(),
        ports,
        "test".to_owned(),
        options.bundles,
        options.trusted_proxies,
    );
    let share = PanelState {
        events: EntityEventPublisher::new(None, tracker.clone()),
        cache: Some(Arc::clone(&cache) as Arc<dyn DynCache>),
        master: options.master,
        collector_url: None,
        sql: None,
        project_state: None,
        replays: None,
        realtime: None,
        tenants: None,
        trusted_proxies: options.trusted_proxies,
        ai: None,
        bill_overage: false,
        mail: None,
    };
    Collector {
        router: mount(state, share),
        tracker,
        bus,
        cache,
        bucket,
        salt,
        usage,
        limiter,
        project_state,
    }
}

/// `panel_collector`'s composition: the collector and the public share
/// routes under `/public/panel`, the collector again at the root.
pub(crate) fn mount(state: CollectorState, share: PanelState) -> Router {
    let prefixed =
        collector::router(state.clone()).merge(weldsuite_panel::public_share_router(share));
    Router::new()
        .nest("/public/panel", prefixed)
        .merge(collector::root_router(state))
}

impl Collector {
    pub(crate) async fn send(&self, request: Request<Body>) -> Answered {
        send(&self.router, request).await
    }

    /// Waits for the background writes (`waitUntil`) of the requests so far.
    pub(crate) async fn settle(&self) {
        self.tracker.close();
        self.tracker.wait().await;
    }

    /// The messages published under `prefix` (`panel.events.v1`), once the
    /// background writes ran.
    pub(crate) async fn messages(&self, prefix: &str) -> Vec<BusMessage> {
        self.settle().await;
        self.bus
            .messages()
            .into_iter()
            .filter(|message| message.subject.starts_with(&format!("{prefix}.")))
            .collect()
    }

    /// The event rows written to the events stream.
    pub(crate) async fn rows(&self) -> Vec<Value> {
        self.messages(EVENTS_SUBJECT)
            .await
            .iter()
            .map(|message| message.payload_json().expect("a JSON row"))
            .collect()
    }

    /// Puts a project record where the project routes put it.
    pub(crate) async fn put_project(&self, project: &Project) {
        self.cache
            .put(
                &format!("panel:project:{}", project.token),
                &project.record().to_string(),
                None,
            )
            .await
            .expect("cache write");
    }

    /// Sets the workspace's quota state, as the usage settlement does.
    pub(crate) async fn set_quota(&self, workspace_id: &str, state: &str) {
        self.cache
            .put(&format!("panel:quota:{workspace_id}"), state, None)
            .await
            .expect("cache write");
    }
}

/// A project as the collector reads it from the cache.
#[derive(Clone)]
pub(crate) struct Project {
    pub(crate) id: String,
    pub(crate) workspace_id: String,
    pub(crate) token: String,
    pub(crate) status: String,
    pub(crate) allowed_domains: Vec<String>,
    pub(crate) settings: Value,
}

impl Project {
    /// An active project on `example.com`, with the default settings.
    pub(crate) fn new() -> Self {
        Self {
            id: fresh("pnp_"),
            workspace_id: fresh("ws_c"),
            token: token(),
            status: "active".to_owned(),
            allowed_domains: vec!["example.com".to_owned()],
            settings: json!({}),
        }
    }

    pub(crate) fn record(&self) -> Value {
        json!({
            "v": 1,
            "projectId": self.id,
            "workspaceId": self.workspace_id,
            "status": self.status,
            "allowedDomains": self.allowed_domains,
            "settings": self.settings,
        })
    }
}

/// A fresh project token (`wpk_` and 32 hex).
pub(crate) fn token() -> String {
    let digest = hex::encode(Sha256::digest(fresh("token").as_bytes()));
    format!("wpk_{}", &digest[..32])
}

/// A fresh secret key (`wps_` and 32 hex).
pub(crate) fn secret_key() -> String {
    let digest = hex::encode(Sha256::digest(fresh("secret").as_bytes()));
    format!("wps_{}", &digest[..32])
}

/// Now, as an ISO moment with milliseconds, moved by `offset_ms`.
pub(crate) fn iso_now(offset_ms: i64) -> String {
    let now = time::OffsetDateTime::now_utc() + time::Duration::milliseconds(offset_ms);
    let millis = now.millisecond();
    let base = now
        .replace_millisecond(0)
        .expect("a millisecond")
        .format(&time::format_description::well_known::Rfc3339)
        .expect("a time");
    // `2026-11-28T10:00:00Z` → `2026-11-28T10:00:00.123Z`.
    format!("{}.{millis:03}Z", base.trim_end_matches('Z'))
}

/// One browser event (`wireEventSchema`).
pub(crate) fn event(id: &str, extra: &Value) -> Value {
    let mut event = json!({
        "event_id": format!("evt-{id:0>8}"),
        "name": "$pageview",
        "ts": iso_now(0),
        "anon_id": "a-visitor-1",
        "session_id": "s-session-1",
        "url": "https://example.com/pricing",
        "title": "Pricing",
    });
    if let (Some(event), Some(extra)) = (event.as_object_mut(), extra.as_object()) {
        for (key, value) in extra {
            event.insert(key.clone(), value.clone());
        }
    }
    event
}

/// A `POST /e` batch.
pub(crate) fn batch(token: &str, consent: bool, events: &[Value]) -> Value {
    json!({
        "token": token,
        "sent_at": iso_now(0),
        "lib": "web",
        "lib_version": "1.4.0",
        "consent": consent,
        "events": events,
    })
}

/// A browser request with a body, from `origin` and the visitor `ip`.
pub(crate) fn browser(
    method: &str,
    path: &str,
    content_type: Option<&str>,
    body: Vec<u8>,
    origin: Option<&str>,
    ip: &str,
) -> Request<Body> {
    let mut request = Request::builder()
        .method(method)
        .uri(path)
        .header("user-agent", "Mozilla/5.0 (Macintosh; Intel Mac OS X 14_0) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Safari/605.1.15")
        // The ingress in front appends the address that connected to it.
        .header("x-forwarded-for", ip);
    if let Some(content_type) = content_type {
        request = request.header("content-type", content_type);
    }
    if let Some(origin) = origin {
        request = request.header("origin", origin);
    }
    request.body(Body::from(body)).expect("request")
}

/// `POST /e` of `body` from `https://example.com`.
pub(crate) fn post_events(path: &str, body: &Value) -> Request<Body> {
    browser(
        "POST",
        path,
        Some("text/plain;charset=UTF-8"),
        body.to_string().into_bytes(),
        Some("https://example.com"),
        "203.0.113.7",
    )
}

/// A gzip body (the collector only checks the magic bytes and size).
pub(crate) fn gzip(payload: &[u8]) -> Vec<u8> {
    use std::io::Write;
    let mut encoder = flate2::write::GzEncoder::new(Vec::new(), flate2::Compression::default());
    encoder.write_all(payload).expect("gzip");
    encoder.finish().expect("gzip")
}
