//! The worker's HTTP API (design 4.1). Bearer auth on `/v1`; the probes are open.

use std::sync::{
    Arc,
    atomic::{AtomicBool, Ordering},
};

use axum::{
    Json, Router,
    extract::{DefaultBodyLimit, Path, Request, State},
    http::{StatusCode, header::AUTHORIZATION},
    middleware::{self, Next},
    response::{IntoResponse, Response},
    routing::{get, post, put},
};

use crate::{
    manager::{Manager, ManagerError},
    protocol::{
        ConverseRequest, ErrorBody, GatherRequest, JoinRequest, JoinResponse, PlayRequest,
        RoomsResponse,
    },
};

/// The largest `converse` or `play`: about two minutes of speech at 24 kHz in base64.
const MAX_SPOKEN_BODY: usize = 8 * 1024 * 1024;

#[derive(Clone)]
pub(crate) struct AppState {
    pub(crate) manager: Arc<Manager>,
    pub(crate) secret: Arc<str>,
    /// Set once the startup `resume` reached the server.
    pub(crate) ready: Arc<AtomicBool>,
}

/// Compares two secrets in time that depends only on their lengths.
pub(crate) fn constant_time_eq(a: &[u8], b: &[u8]) -> bool {
    let mut diff = a.len() ^ b.len();
    for i in 0..a.len().max(b.len()) {
        diff |= usize::from(a.get(i).copied().unwrap_or(0) ^ b.get(i).copied().unwrap_or(0));
    }
    diff == 0
}

/// Whether an `Authorization` header value is `Bearer <secret>`.
pub(crate) fn bearer_matches(header: Option<&str>, secret: &str) -> bool {
    let Some(value) = header else { return false };
    let Some((scheme, token)) = value.split_once(' ') else {
        return false;
    };
    scheme.eq_ignore_ascii_case("bearer")
        && constant_time_eq(token.trim().as_bytes(), secret.as_bytes())
}

async fn require_bearer(State(state): State<AppState>, request: Request, next: Next) -> Response {
    let header = request
        .headers()
        .get(AUTHORIZATION)
        .and_then(|v| v.to_str().ok());
    if bearer_matches(header, &state.secret) {
        next.run(request).await
    } else {
        error(
            StatusCode::UNAUTHORIZED,
            "UNAUTHORIZED",
            "missing or wrong bearer token",
        )
    }
}

fn error(status: StatusCode, code: &'static str, message: &str) -> Response {
    (status, Json(ErrorBody::new(code, message))).into_response()
}

impl IntoResponse for ManagerError {
    fn into_response(self) -> Response {
        match self {
            Self::ShuttingDown => error(
                StatusCode::SERVICE_UNAVAILABLE,
                "SHUTTING_DOWN",
                "worker is shutting down",
            ),
            Self::NoSuchRoom => error(
                StatusCode::NOT_FOUND,
                "NOT_FOUND",
                "the worker is not in that room",
            ),
            Self::BadRoom => error(StatusCode::BAD_REQUEST, "BAD_ROOM", "invalid room name"),
        }
    }
}

pub(crate) fn router(state: AppState) -> Router {
    let v1 = Router::new()
        .route("/rooms", get(list_rooms))
        .route("/rooms/{room}", put(join).delete(leave))
        .route(
            "/rooms/{room}/play",
            post(play).layer(DefaultBodyLimit::max(MAX_SPOKEN_BODY)),
        )
        .route(
            "/rooms/{room}/converse",
            post(converse).layer(DefaultBodyLimit::max(MAX_SPOKEN_BODY)),
        )
        .route("/rooms/{room}/gather", post(gather))
        .route("/rooms/{room}/stop", post(stop))
        .route_layer(middleware::from_fn_with_state(
            state.clone(),
            require_bearer,
        ));
    Router::new()
        .nest("/v1", v1)
        .route("/healthz", get(|| async { "ok" }))
        .route("/readyz", get(readyz))
        .with_state(state)
}

async fn readyz(State(state): State<AppState>) -> Response {
    // Shutting down: 503 at once, so the Service stops sending new rooms here.
    if state.ready.load(Ordering::SeqCst) && state.manager.is_accepting() {
        "ready".into_response()
    } else {
        error(
            StatusCode::SERVICE_UNAVAILABLE,
            "NOT_READY",
            "has not reached the server yet",
        )
    }
}

async fn join(
    State(state): State<AppState>,
    Path(room): Path<String>,
    Json(request): Json<JoinRequest>,
) -> Result<Json<JoinResponse>, ManagerError> {
    state.manager.join(&room, request).map(Json)
}

async fn play(
    State(state): State<AppState>,
    Path(room): Path<String>,
    Json(request): Json<PlayRequest>,
) -> Result<StatusCode, ManagerError> {
    state
        .manager
        .play(&room, request)
        .map(|()| StatusCode::NO_CONTENT)
}

async fn gather(
    State(state): State<AppState>,
    Path(room): Path<String>,
    Json(request): Json<GatherRequest>,
) -> Result<StatusCode, ManagerError> {
    state
        .manager
        .gather(&room, request)
        .map(|()| StatusCode::NO_CONTENT)
}

async fn converse(
    State(state): State<AppState>,
    Path(room): Path<String>,
    Json(request): Json<ConverseRequest>,
) -> Result<StatusCode, ManagerError> {
    state
        .manager
        .converse(&room, request)
        .map(|()| StatusCode::NO_CONTENT)
}

/// The body, if any, is ignored (`{}` or nothing).
async fn stop(
    State(state): State<AppState>,
    Path(room): Path<String>,
) -> Result<StatusCode, ManagerError> {
    state.manager.stop(&room).map(|()| StatusCode::NO_CONTENT)
}

async fn leave(
    State(state): State<AppState>,
    Path(room): Path<String>,
) -> Result<StatusCode, ManagerError> {
    state.manager.leave(&room).map(|()| StatusCode::NO_CONTENT)
}

async fn list_rooms(State(state): State<AppState>) -> Json<RoomsResponse> {
    Json(RoomsResponse {
        rooms: state.manager.rooms(),
    })
}

#[cfg(test)]
mod tests {
    use std::{sync::Mutex, time::Duration};

    use axum::body::Body;
    use http_body_util::BodyExt;
    use tokio::sync::mpsc;
    use tower::ServiceExt;

    use super::*;
    use crate::{
        audio::AudioCache,
        media::{AudioFetcher, BoxFuture, Joined, MediaEvent, RoomConnector, RoomHandle},
        protocol::{EventBody, WorkerIdentity},
        reporter::EventSink,
        session::Deps,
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
    struct Connector;
    impl RoomConnector for Connector {
        fn connect(&self, _u: String, _t: String) -> BoxFuture<'static, Result<Joined, String>> {
            let (tx, rx) = mpsc::unbounded_channel::<MediaEvent>();
            std::mem::forget(tx);
            Box::pin(async move { Ok((Box::new(NullHandle) as Box<dyn RoomHandle>, rx)) })
        }
    }
    struct Fetch;
    impl AudioFetcher for Fetch {
        fn fetch<'a>(&'a self, _u: &'a str) -> BoxFuture<'a, Result<Vec<u8>, String>> {
            Box::pin(async { Err("none".into()) })
        }
    }
    struct Sink;
    impl EventSink for Sink {
        fn emit(&self, _r: &str, _b: EventBody) {}
    }

    fn identity() -> WorkerIdentity {
        WorkerIdentity {
            worker_id: "w-1".into(),
            worker_url: "http://10.0.0.7:8090".into(),
        }
    }

    fn app() -> Router {
        let deps = Deps {
            connector: Arc::new(Connector),
            fetcher: Arc::new(Fetch),
            cache: Arc::new(Mutex::new(AudioCache::new(2))),
            sink: Arc::new(Sink),
        };
        router(AppState {
            manager: Manager::new(deps, identity()),
            secret: Arc::from("s3cret"),
            ready: Arc::new(AtomicBool::new(false)),
        })
    }

    fn fixture(name: &str) -> String {
        std::fs::read_to_string(
            std::path::PathBuf::from(env!("CARGO_MANIFEST_DIR"))
                .join("../../modules/call/tests/fixtures/call-worker")
                .join(name),
        )
        .expect("fixture")
    }

    async fn call(
        app: &Router,
        method: &str,
        uri: &str,
        auth: Option<&str>,
        body: Option<String>,
    ) -> (StatusCode, String) {
        let mut builder = axum::http::Request::builder().method(method).uri(uri);
        if let Some(a) = auth {
            builder = builder.header("authorization", a);
        }
        if body.is_some() {
            builder = builder.header("content-type", "application/json");
        }
        let request = builder
            .body(body.map_or_else(Body::empty, Body::from))
            .expect("request");
        let response = app.clone().oneshot(request).await.expect("response");
        let status = response.status();
        let bytes = response
            .into_body()
            .collect()
            .await
            .expect("body")
            .to_bytes();
        (status, String::from_utf8_lossy(&bytes).into_owned())
    }

    #[test]
    fn constant_time_compare() {
        assert!(constant_time_eq(b"abc", b"abc"));
        assert!(!constant_time_eq(b"abc", b"abd"));
        assert!(!constant_time_eq(b"abc", b"abcd"));
        assert!(!constant_time_eq(b"", b"a"));
        assert!(constant_time_eq(b"", b""));
    }

    #[test]
    fn bearer_header_parsing() {
        assert!(bearer_matches(Some("Bearer s3cret"), "s3cret"));
        assert!(bearer_matches(Some("bearer s3cret"), "s3cret"));
        assert!(!bearer_matches(Some("Bearer wrong"), "s3cret"));
        assert!(!bearer_matches(Some("Basic s3cret"), "s3cret"));
        assert!(!bearer_matches(Some("s3cret"), "s3cret"));
        assert!(!bearer_matches(None, "s3cret"));
    }

    #[tokio::test(start_paused = true)]
    async fn v1_needs_the_bearer_and_probes_do_not() {
        let app = app();
        assert_eq!(
            call(&app, "GET", "/v1/rooms", None, None).await.0,
            StatusCode::UNAUTHORIZED
        );
        assert_eq!(
            call(&app, "GET", "/v1/rooms", Some("Bearer nope"), None)
                .await
                .0,
            StatusCode::UNAUTHORIZED
        );
        assert_eq!(
            call(&app, "GET", "/v1/rooms", Some("Bearer s3cret"), None)
                .await
                .0,
            StatusCode::OK
        );
        assert_eq!(
            call(&app, "GET", "/healthz", None, None).await.0,
            StatusCode::OK
        );
        assert_eq!(
            call(&app, "GET", "/readyz", None, None).await.0,
            StatusCode::SERVICE_UNAVAILABLE
        );
    }

    #[tokio::test(start_paused = true)]
    async fn the_fixture_requests_drive_the_api() {
        let app = app();
        let auth = Some("Bearer s3cret");
        let (status, body) = call(
            &app,
            "PUT",
            "/v1/rooms/in-abc",
            auth,
            Some(fixture("join.json")),
        )
        .await;
        assert_eq!(status, StatusCode::OK);
        assert!(body.contains("\"state\":\"joining\""), "{body}");
        assert!(body.contains("\"workerId\":\"w-1\""), "{body}");
        assert!(
            body.contains("\"workerUrl\":\"http://10.0.0.7:8090\""),
            "{body}"
        );
        tokio::time::sleep(Duration::from_millis(50)).await;
        let (_, again) = call(
            &app,
            "PUT",
            "/v1/rooms/in-abc",
            auth,
            Some(fixture("join.json")),
        )
        .await;
        assert!(again.contains("\"state\":\"joined\""), "{again}");

        for (path, file) in [
            ("play", "play-tone-ringback.json"),
            ("play", "play-audio.json"),
            ("gather", "gather.json"),
            ("gather", "gather-silent.json"),
            ("converse", "converse.json"),
            ("converse", "converse-silent.json"),
        ] {
            let (status, _) = call(
                &app,
                "POST",
                &format!("/v1/rooms/in-abc/{path}"),
                auth,
                Some(fixture(file)),
            )
            .await;
            assert_eq!(status, StatusCode::NO_CONTENT, "{file}");
        }
        assert_eq!(
            call(
                &app,
                "POST",
                "/v1/rooms/in-abc/stop",
                auth,
                Some(fixture("stop.json"))
            )
            .await
            .0,
            StatusCode::NO_CONTENT
        );
        assert_eq!(
            call(&app, "POST", "/v1/rooms/in-abc/stop", auth, None)
                .await
                .0,
            StatusCode::NO_CONTENT
        );

        let (_, listed) = call(&app, "GET", "/v1/rooms", auth, None).await;
        assert!(
            listed.contains("in-abc") && listed.contains("vcall_01HXTEST0001"),
            "{listed}"
        );

        assert_eq!(
            call(&app, "DELETE", "/v1/rooms/in-abc", auth, None).await.0,
            StatusCode::NO_CONTENT
        );
        tokio::time::sleep(Duration::from_millis(50)).await;
        assert_eq!(
            call(&app, "POST", "/v1/rooms/in-abc/stop", auth, None)
                .await
                .0,
            StatusCode::NOT_FOUND
        );
    }

    #[tokio::test(start_paused = true)]
    async fn readyz_turns_503_the_moment_shutdown_begins() {
        let deps = Deps {
            connector: Arc::new(Connector),
            fetcher: Arc::new(Fetch),
            cache: Arc::new(Mutex::new(AudioCache::new(2))),
            sink: Arc::new(Sink),
        };
        let manager = Manager::new(deps, identity());
        let ready = Arc::new(AtomicBool::new(true));
        let app = router(AppState {
            manager: Arc::clone(&manager),
            secret: Arc::from("s3cret"),
            ready,
        });
        assert_eq!(
            call(&app, "GET", "/readyz", None, None).await.0,
            StatusCode::OK
        );
        manager.stop_accepting();
        assert_eq!(
            call(&app, "GET", "/readyz", None, None).await.0,
            StatusCode::SERVICE_UNAVAILABLE
        );
        assert_eq!(
            call(&app, "GET", "/healthz", None, None).await.0,
            StatusCode::OK
        );
        let auth = Some("Bearer s3cret");
        assert_eq!(
            call(
                &app,
                "PUT",
                "/v1/rooms/in-abc",
                auth,
                Some(fixture("join.json"))
            )
            .await
            .0,
            StatusCode::SERVICE_UNAVAILABLE
        );
    }

    #[tokio::test(start_paused = true)]
    async fn bad_bodies_and_rooms_are_rejected() {
        let app = app();
        let auth = Some("Bearer s3cret");
        assert_eq!(
            call(
                &app,
                "PUT",
                "/v1/rooms/in-abc",
                auth,
                Some("{\"nope\":1}".into())
            )
            .await
            .0,
            StatusCode::UNPROCESSABLE_ENTITY
        );
        assert_eq!(
            call(
                &app,
                "PUT",
                "/v1/rooms/bad%20room",
                auth,
                Some(fixture("join.json"))
            )
            .await
            .0,
            StatusCode::BAD_REQUEST
        );
        assert_eq!(
            call(
                &app,
                "POST",
                "/v1/rooms/in-none/play",
                auth,
                Some(fixture("play-tone-beep.json"))
            )
            .await
            .0,
            StatusCode::NOT_FOUND
        );
    }
}
