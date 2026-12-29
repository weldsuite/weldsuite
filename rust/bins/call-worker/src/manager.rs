//! The rooms this worker is in.

use std::{
    collections::HashMap,
    sync::{
        Arc, Mutex,
        atomic::{AtomicBool, Ordering},
    },
    time::Duration,
};

use crate::{
    protocol::{
        ConverseRequest, GatherRequest, JoinRequest, JoinResponse, LeftReason, PlayRequest,
        RoomInfo, WorkerIdentity,
    },
    session::{self, Command, Deps, SessionHandle},
};

#[derive(Debug, PartialEq, Eq)]
pub(crate) enum ManagerError {
    ShuttingDown,
    NoSuchRoom,
    BadRoom,
}

type Sessions = Arc<Mutex<HashMap<String, SessionHandle>>>;

pub(crate) struct Manager {
    deps: Deps,
    sessions: Sessions,
    accepting: AtomicBool,
    identity: WorkerIdentity,
}

/// A room name is what the dispatch rule made: letters, digits and `-_.+`.
pub(crate) fn valid_room(room: &str) -> bool {
    !room.is_empty()
        && room.len() <= 128
        && room
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || matches!(c, '-' | '_' | '.' | '+'))
}

impl Manager {
    pub(crate) fn new(deps: Deps, identity: WorkerIdentity) -> Arc<Self> {
        Arc::new(Self {
            deps,
            sessions: Arc::new(Mutex::new(HashMap::new())),
            accepting: AtomicBool::new(true),
            identity,
        })
    }

    fn lock(&self) -> std::sync::MutexGuard<'_, HashMap<String, SessionHandle>> {
        self.sessions
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner)
    }

    /// Joins `room`; a room that is already joined (or joining) answers the same.
    pub(crate) fn join(
        &self,
        room: &str,
        request: JoinRequest,
    ) -> Result<JoinResponse, ManagerError> {
        if !valid_room(room) {
            return Err(ManagerError::BadRoom);
        }
        if !self.accepting.load(Ordering::SeqCst) {
            return Err(ManagerError::ShuttingDown);
        }
        let mut sessions = self.lock();
        if let Some(existing) = sessions.get(room) {
            let state = if existing.is_joined() {
                "joined"
            } else {
                "joining"
            };
            return Ok(self.response(room, state));
        }
        let sessions_ref = Arc::clone(&self.sessions);
        let name = room.to_owned();
        let handle = session::spawn(room.to_owned(), request, self.deps.clone(), move || {
            sessions_ref
                .lock()
                .unwrap_or_else(std::sync::PoisonError::into_inner)
                .remove(&name);
        });
        sessions.insert(room.to_owned(), handle);
        Ok(self.response(room, "joining"))
    }

    fn response(&self, room: &str, state: &str) -> JoinResponse {
        JoinResponse {
            room: room.to_owned(),
            worker_id: self.identity.worker_id.clone(),
            worker_url: self.identity.worker_url.clone(),
            state: state.to_owned(),
        }
    }

    fn command(&self, room: &str, command: Command) -> Result<(), ManagerError> {
        match self.lock().get(room) {
            Some(session) if session.send(command) => Ok(()),
            _ => Err(ManagerError::NoSuchRoom),
        }
    }

    pub(crate) fn play(&self, room: &str, request: PlayRequest) -> Result<(), ManagerError> {
        self.command(room, Command::Play(request))
    }

    pub(crate) fn gather(&self, room: &str, request: GatherRequest) -> Result<(), ManagerError> {
        self.command(room, Command::Gather(request))
    }

    pub(crate) fn converse(
        &self,
        room: &str,
        request: ConverseRequest,
    ) -> Result<(), ManagerError> {
        self.command(room, Command::Converse(request))
    }

    pub(crate) fn stop(&self, room: &str) -> Result<(), ManagerError> {
        self.command(room, Command::Stop)
    }

    pub(crate) fn leave(&self, room: &str) -> Result<(), ManagerError> {
        self.command(room, Command::Leave(LeftReason::Requested))
    }

    pub(crate) fn rooms(&self) -> Vec<RoomInfo> {
        let mut rooms: Vec<RoomInfo> = self.lock().values().map(|s| s.info.clone()).collect();
        rooms.sort_by(|a, b| a.room.cmp(&b.room));
        rooms
    }

    pub(crate) fn room_names(&self) -> Vec<String> {
        self.rooms().into_iter().map(|r| r.room).collect()
    }

    /// Whether new rooms are taken (false once shutdown began: `/readyz` says 503).
    pub(crate) fn is_accepting(&self) -> bool {
        self.accepting.load(Ordering::SeqCst)
    }

    /// Stops taking new rooms; the rooms it has go on.
    pub(crate) fn stop_accepting(&self) {
        self.accepting.store(false, Ordering::SeqCst);
    }

    /// Stops taking new rooms, leaves the ones it has (each reports `left`)
    /// and waits for them, at most `limit`.
    pub(crate) async fn shutdown(&self, limit: Duration) {
        self.stop_accepting();
        for session in self.lock().values() {
            session.send(Command::Leave(LeftReason::Shutdown));
        }
        let deadline = tokio::time::Instant::now() + limit;
        while !self.lock().is_empty() && tokio::time::Instant::now() < deadline {
            tokio::time::sleep(Duration::from_millis(25)).await;
        }
    }
}

#[cfg(test)]
mod tests {
    use std::sync::atomic::AtomicUsize;

    use tokio::sync::mpsc;

    use super::*;
    use crate::{
        audio::AudioCache,
        media::{AudioFetcher, BoxFuture, Joined, MediaEvent, RoomConnector, RoomHandle},
        protocol::EventBody,
        reporter::EventSink,
    };

    struct NullHandle;
    impl RoomHandle for NullHandle {
        fn push_frame<'a>(&'a self, _s: &'a [i16]) -> BoxFuture<'a, Result<(), String>> {
            Box::pin(async { Ok(()) })
        }
        fn close(&self) -> BoxFuture<'_, ()> {
            Box::pin(async {})
        }
    }

    #[derive(Default)]
    struct Counting(AtomicUsize, Mutex<Vec<(String, EventBody)>>);
    impl RoomConnector for Counting {
        fn connect(&self, _u: String, _t: String) -> BoxFuture<'static, Result<Joined, String>> {
            self.0.fetch_add(1, Ordering::SeqCst);
            let (tx, rx) = mpsc::unbounded_channel::<MediaEvent>();
            Box::pin(async move {
                // Keep the sender alive for as long as the test runs.
                std::mem::forget(tx);
                Ok((Box::new(NullHandle) as Box<dyn RoomHandle>, rx))
            })
        }
    }
    impl EventSink for Counting {
        fn emit(&self, room: &str, body: EventBody) {
            self.1.lock().expect("lock").push((room.to_owned(), body));
        }
    }
    struct NoFetch;
    impl AudioFetcher for NoFetch {
        fn fetch<'a>(&'a self, _u: &'a str) -> BoxFuture<'a, Result<Vec<u8>, String>> {
            Box::pin(async { Err("none".into()) })
        }
    }

    fn manager() -> (Arc<Manager>, Arc<Counting>) {
        let c = Arc::new(Counting::default());
        let deps = Deps {
            connector: Arc::clone(&c) as Arc<dyn RoomConnector>,
            fetcher: Arc::new(NoFetch),
            cache: Arc::new(Mutex::new(AudioCache::new(2))),
            sink: Arc::clone(&c) as Arc<dyn EventSink>,
        };
        (
            Manager::new(
                deps,
                WorkerIdentity {
                    worker_id: "w-1".into(),
                    worker_url: "http://10.0.0.7:8090".into(),
                },
            ),
            c,
        )
    }

    fn join_request() -> JoinRequest {
        JoinRequest {
            url: "wss://x".into(),
            token: "t".into(),
            call_id: "vcall_1".into(),
            workspace_id: "ws_1".into(),
        }
    }

    #[test]
    fn room_names_are_checked() {
        assert!(valid_room("in-31201234567-abc_1.x"));
        assert!(!valid_room(""));
        assert!(!valid_room("a/b"));
        assert!(!valid_room("a b"));
        assert!(!valid_room(&"a".repeat(129)));
    }

    #[tokio::test(start_paused = true)]
    async fn join_is_idempotent() {
        let (m, c) = manager();
        assert_eq!(
            m.join("in-a", join_request()).expect("join").state,
            "joining"
        );
        tokio::time::sleep(Duration::from_millis(50)).await;
        assert_eq!(
            m.join("in-a", join_request()).expect("join").state,
            "joined"
        );
        assert_eq!(c.0.load(Ordering::SeqCst), 1, "connected once");
        assert_eq!(m.rooms().len(), 1);
        assert_eq!(m.room_names(), vec!["in-a".to_owned()]);
    }

    #[tokio::test(start_paused = true)]
    async fn commands_for_unknown_rooms_are_refused() {
        let (m, _c) = manager();
        assert_eq!(m.stop("in-x"), Err(ManagerError::NoSuchRoom));
        assert_eq!(m.leave("in-x"), Err(ManagerError::NoSuchRoom));
        assert_eq!(
            m.join("bad/room", join_request()).err(),
            Some(ManagerError::BadRoom)
        );
    }

    #[tokio::test(start_paused = true)]
    async fn leaving_removes_the_room() {
        let (m, c) = manager();
        m.join("in-a", join_request()).expect("join");
        tokio::time::sleep(Duration::from_millis(50)).await;
        m.leave("in-a").expect("leave");
        tokio::time::sleep(Duration::from_millis(50)).await;
        assert_eq!(m.rooms().len(), 0);
        let bodies: Vec<_> =
            c.1.lock()
                .expect("lock")
                .iter()
                .map(|(_, b)| b.clone())
                .collect();
        assert_eq!(
            bodies.last(),
            Some(&EventBody::Left {
                reason: LeftReason::Requested
            })
        );
        // The same room can be joined again.
        assert!(m.join("in-a", join_request()).is_ok());
    }

    #[tokio::test(start_paused = true)]
    async fn shutdown_leaves_every_room_and_refuses_new_ones() {
        let (m, c) = manager();
        m.join("in-a", join_request()).expect("join");
        m.join("in-b", join_request()).expect("join");
        tokio::time::sleep(Duration::from_millis(50)).await;
        m.shutdown(Duration::from_secs(5)).await;
        assert_eq!(m.rooms().len(), 0);
        let lefts =
            c.1.lock()
                .expect("lock")
                .iter()
                .filter(|(_, b)| {
                    *b == EventBody::Left {
                        reason: LeftReason::Shutdown,
                    }
                })
                .count();
        assert_eq!(lefts, 2);
        assert_eq!(
            m.join("in-c", join_request()).err(),
            Some(ManagerError::ShuttingDown)
        );
    }
}
