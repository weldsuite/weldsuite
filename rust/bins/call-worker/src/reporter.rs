//! Events to the server: `POST {CALL_SERVER_URL}/internal/call-worker/events`
//! and the startup `resume`. One queue per room, so a room's events arrive in
//! order (each carries a per-room `seq`), and a slow retry in one room does
//! not hold up another.

use std::{
    collections::HashMap,
    sync::{
        Arc, Mutex,
        atomic::{AtomicUsize, Ordering},
    },
    time::Duration,
};

use tokio::sync::mpsc;
use tracing::{info, warn};

use crate::protocol::{Event, EventBody, ResumeRequest, WorkerIdentity};

/// Where a session reports. A trait so session tests record instead of POST.
pub(crate) trait EventSink: Send + Sync {
    fn emit(&self, room: &str, body: EventBody);
}

/// How long to wait before each retry: three retries after the first try.
pub(crate) const DEFAULT_BACKOFF: [Duration; 3] = [
    Duration::from_millis(200),
    Duration::from_millis(800),
    Duration::from_secs(2),
];

#[derive(Clone)]
pub(crate) struct Reporter {
    inner: Arc<Inner>,
}

struct Inner {
    client: reqwest::Client,
    events_url: String,
    resume_url: String,
    secret: String,
    identity: WorkerIdentity,
    backoff: Vec<Duration>,
    /// Per-room counters. They outlive a room's queue: a room that is joined
    /// again keeps counting.
    seqs: Mutex<HashMap<String, u64>>,
    queues: Mutex<HashMap<String, mpsc::UnboundedSender<Event>>>,
    /// Events accepted and not yet delivered or given up on.
    pending: AtomicUsize,
}

impl Reporter {
    pub(crate) fn new(
        client: reqwest::Client,
        server_url: &str,
        secret: String,
        identity: WorkerIdentity,
        backoff: Vec<Duration>,
    ) -> Self {
        let base = server_url.trim_end_matches('/');
        Self {
            inner: Arc::new(Inner {
                client,
                events_url: format!("{base}/internal/call-worker/events"),
                resume_url: format!("{base}/internal/call-worker/resume"),
                secret,
                identity,
                backoff,
                seqs: Mutex::new(HashMap::new()),
                queues: Mutex::new(HashMap::new()),
                pending: AtomicUsize::new(0),
            }),
        }
    }

    /// One try at `POST .../resume`. True when the server answered 2xx.
    pub(crate) async fn resume(&self, request: &ResumeRequest) -> bool {
        let sent = self
            .inner
            .client
            .post(&self.inner.resume_url)
            .bearer_auth(&self.inner.secret)
            .json(request)
            .send()
            .await;
        match sent {
            Ok(response) if response.status().is_success() => true,
            Ok(response) => {
                warn!(status = response.status().as_u16(), "resume refused");
                false
            }
            Err(error) => {
                warn!(%error, "resume failed");
                false
            }
        }
    }

    /// Waits until every accepted event was delivered or abandoned, at most `limit`.
    pub(crate) async fn flush(&self, limit: Duration) {
        let deadline = tokio::time::Instant::now() + limit;
        while self.inner.pending.load(Ordering::SeqCst) > 0
            && tokio::time::Instant::now() < deadline
        {
            tokio::time::sleep(Duration::from_millis(25)).await;
        }
    }

    fn next_seq(&self, room: &str) -> u64 {
        let mut seqs = self
            .inner
            .seqs
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner);
        let seq = seqs.entry(room.to_owned()).or_insert(0);
        *seq += 1;
        *seq
    }

    fn queue(&self, room: &str, last: bool) -> mpsc::UnboundedSender<Event> {
        let mut queues = self
            .inner
            .queues
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner);
        let tx = if let Some(tx) = queues.get(room) {
            tx.clone()
        } else {
            let (tx, rx) = mpsc::unbounded_channel();
            tokio::spawn(deliver_all(Arc::clone(&self.inner), rx));
            queues.insert(room.to_owned(), tx.clone());
            tx
        };
        if last {
            // The queue ends once it has drained; the next event (a room that
            // is joined again) starts a new one.
            queues.remove(room);
        }
        tx
    }
}

impl EventSink for Reporter {
    fn emit(&self, room: &str, body: EventBody) {
        let last = matches!(body, EventBody::Left { .. });
        let event = Event {
            room: room.to_owned(),
            seq: self.next_seq(room),
            worker_id: self.inner.identity.worker_id.clone(),
            worker_url: self.inner.identity.worker_url.clone(),
            body,
        };
        self.inner.pending.fetch_add(1, Ordering::SeqCst);
        if self.queue(room, last).send(event).is_err() {
            self.inner.pending.fetch_sub(1, Ordering::SeqCst);
        }
    }
}

async fn deliver_all(inner: Arc<Inner>, mut rx: mpsc::UnboundedReceiver<Event>) {
    while let Some(event) = rx.recv().await {
        deliver(&inner, &event).await;
        inner.pending.fetch_sub(1, Ordering::SeqCst);
    }
}

/// Posts one event; 5xx and connection errors are retried with the backoff,
/// anything else is final.
async fn deliver(inner: &Inner, event: &Event) {
    let tries = inner.backoff.len() + 1;
    for attempt in 0..tries {
        let sent = inner
            .client
            .post(&inner.events_url)
            .bearer_auth(&inner.secret)
            .json(event)
            .send()
            .await;
        let retry = match sent {
            Ok(response) if response.status().is_success() => return,
            Ok(response) if response.status().is_server_error() => {
                warn!(room = %event.room, seq = event.seq, status = response.status().as_u16(), "event refused, retrying");
                true
            }
            Ok(response) => {
                warn!(room = %event.room, seq = event.seq, status = response.status().as_u16(), "event rejected, dropped");
                false
            }
            Err(error) => {
                warn!(room = %event.room, seq = event.seq, %error, "event not delivered, retrying");
                true
            }
        };
        if !retry {
            return;
        }
        if let Some(delay) = inner.backoff.get(attempt) {
            tokio::time::sleep(*delay).await;
        } else {
            warn!(room = %event.room, seq = event.seq, "event dropped after {tries} tries");
        }
    }
    info!(room = %event.room, seq = event.seq, "event given up on");
}

#[cfg(test)]
mod tests {
    use std::sync::atomic::AtomicU16;

    use axum::{
        Json, Router,
        extract::State,
        http::{HeaderMap, StatusCode},
        routing::post,
    };

    use super::*;
    use crate::protocol::LeftReason;

    type Received = Arc<Mutex<Vec<(Option<String>, serde_json::Value)>>>;

    #[derive(Clone, Default)]
    struct Server {
        received: Received,
        fail_first: Arc<AtomicU16>,
        status: Arc<AtomicU16>,
    }

    async fn events(
        State(s): State<Server>,
        headers: HeaderMap,
        Json(body): Json<serde_json::Value>,
    ) -> StatusCode {
        if s.fail_first.load(Ordering::SeqCst) > 0 {
            s.fail_first.fetch_sub(1, Ordering::SeqCst);
            return StatusCode::SERVICE_UNAVAILABLE;
        }
        let status = s.status.load(Ordering::SeqCst);
        if status != 0 {
            return StatusCode::from_u16(status).unwrap_or(StatusCode::BAD_REQUEST);
        }
        let auth = headers
            .get("authorization")
            .and_then(|v| v.to_str().ok())
            .map(str::to_owned);
        s.received.lock().expect("lock").push((auth, body));
        StatusCode::NO_CONTENT
    }

    async fn serve(server: Server) -> String {
        let app = Router::new()
            .route("/internal/call-worker/events", post(events))
            .route("/internal/call-worker/resume", post(events))
            .with_state(server);
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0")
            .await
            .expect("bind");
        let url = format!("http://{}", listener.local_addr().expect("addr"));
        tokio::spawn(async move {
            let _ = axum::serve(listener, app).await;
        });
        url
    }

    fn reporter(url: &str) -> Reporter {
        crate::install_crypto_provider();
        Reporter::new(
            reqwest::Client::new(),
            url,
            "s3cret".into(),
            WorkerIdentity {
                worker_id: "w-1".into(),
                worker_url: "http://10.0.0.7:8090".into(),
            },
            vec![Duration::from_millis(5); 3],
        )
    }

    #[tokio::test]
    async fn events_carry_the_bearer_and_a_per_room_seq() {
        let server = Server::default();
        let r = reporter(&serve(server.clone()).await);
        r.emit("in-a", EventBody::Joined);
        r.emit("in-b", EventBody::Joined);
        r.emit(
            "in-a",
            EventBody::PlayEnded {
                command_id: "c".into(),
            },
        );
        r.flush(Duration::from_secs(5)).await;
        let got = server.received.lock().expect("lock").clone();
        assert_eq!(got.len(), 3);
        assert!(
            got.iter()
                .all(|(auth, _)| auth.as_deref() == Some("Bearer s3cret"))
        );
        assert!(
            got.iter().all(|(_, v)| {
                v["workerId"] == "w-1" && v["workerUrl"] == "http://10.0.0.7:8090"
            })
        );
        let seqs: Vec<(String, u64)> = got
            .iter()
            .map(|(_, v)| {
                (
                    v["room"].as_str().unwrap_or_default().to_owned(),
                    v["seq"].as_u64().unwrap_or(0),
                )
            })
            .collect();
        assert!(seqs.contains(&("in-a".into(), 1)));
        assert!(seqs.contains(&("in-a".into(), 2)));
        assert!(seqs.contains(&("in-b".into(), 1)));
    }

    #[tokio::test]
    async fn a_room_keeps_its_order_and_counting_after_left() {
        let server = Server::default();
        let r = reporter(&serve(server.clone()).await);
        r.emit("in-a", EventBody::Joined);
        r.emit(
            "in-a",
            EventBody::Left {
                reason: LeftReason::Requested,
            },
        );
        r.emit("in-a", EventBody::Joined);
        r.flush(Duration::from_secs(5)).await;
        let got = server.received.lock().expect("lock").clone();
        let a: Vec<u64> = got.iter().filter_map(|(_, v)| v["seq"].as_u64()).collect();
        assert_eq!(a.len(), 3);
        assert!(a.contains(&3), "the seq kept counting: {a:?}");
    }

    #[tokio::test]
    async fn server_errors_are_retried_three_times() {
        let server = Server::default();
        server.fail_first.store(3, Ordering::SeqCst);
        let r = reporter(&serve(server.clone()).await);
        r.emit("in-a", EventBody::Joined);
        r.flush(Duration::from_secs(5)).await;
        assert_eq!(
            server.received.lock().expect("lock").len(),
            1,
            "delivered on the fourth try"
        );
    }

    #[tokio::test]
    async fn more_failures_than_retries_drop_the_event() {
        let server = Server::default();
        server.fail_first.store(10, Ordering::SeqCst);
        let r = reporter(&serve(server.clone()).await);
        r.emit("in-a", EventBody::Joined);
        r.flush(Duration::from_secs(5)).await;
        assert_eq!(server.received.lock().expect("lock").len(), 0);
        assert_eq!(
            server.fail_first.load(Ordering::SeqCst),
            6,
            "four tries, no more"
        );
    }

    #[tokio::test]
    async fn a_client_error_is_not_retried() {
        let server = Server::default();
        server.status.store(400, Ordering::SeqCst);
        let r = reporter(&serve(server.clone()).await);
        r.emit("in-a", EventBody::Joined);
        r.flush(Duration::from_secs(5)).await;
        assert_eq!(server.received.lock().expect("lock").len(), 0);
    }

    #[tokio::test]
    async fn unreachable_servers_do_not_block_the_flush_forever() {
        let r = reporter("http://127.0.0.1:1");
        r.emit("in-a", EventBody::Joined);
        // Windows takes about a second to refuse each connection.
        r.flush(Duration::from_secs(30)).await;
        assert_eq!(r.inner.pending.load(Ordering::SeqCst), 0);
    }

    #[tokio::test]
    async fn resume_reports_success_and_failure() {
        let server = Server::default();
        let url = serve(server.clone()).await;
        let r = reporter(&url);
        let request = ResumeRequest {
            worker_id: "w".into(),
            worker_url: "http://10.0.0.7:8090".into(),
            rooms: vec![],
        };
        assert!(r.resume(&request).await);
        server.status.store(500, Ordering::SeqCst);
        assert!(!r.resume(&request).await);
        assert!(!reporter("http://127.0.0.1:1").resume(&request).await);
    }
}
