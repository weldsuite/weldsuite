//! A recording in the install's private file store plays through
//! `GET /public/meeting-recordings/:token`, whole and in the ranges a video
//! player asks for, and only for the session its link was made for.

use std::sync::Arc;

use axum::Router;
use axum::body::Body;
use http::{Request, Response, StatusCode, header};
use serde_json::json;
use tower::ServiceExt;
use weldsuite_events::{EntityEventPublisher, TaskTracker};
use weldsuite_mail_domain::outbound::OutboundBindings;
use weldsuite_meet::{MeetState, MeetWorkflows, RecordingsBucket, StoredRecordings};
use weldsuite_ports::{
    DynCache, DynFileStore, FileStore, MemoryCache, MemoryFileStore, PutOptions,
};

const TOKEN: &str = "0123456789abcdefghijklmnopqrstuv";
const VIDEO: &[u8] = b"a short video";

fn state(cache: Arc<dyn DynCache>, files: Option<Arc<dyn DynFileStore>>) -> MeetState {
    MeetState {
        events: EntityEventPublisher::new(None, TaskTracker::new()),
        cache: Some(cache),
        master: None,
        realtime: None,
        video: None,
        http: None,
        outbound: OutboundBindings::default(),
        files: None,
        recordings: files
            .map(|files| Arc::new(StoredRecordings(files)) as Arc<dyn RecordingsBucket>),
        workflows: MeetWorkflows::default(),
        tenants: None,
        livekit: None,
        ai: None,
        trusted_proxies: 0,
    }
}

/// The public routes, with one stored recording and a link to `key`.
async fn app(key: &str) -> Router {
    let files = MemoryFileStore::default();
    files
        .put(
            "workspaces/ws_1/meeting-recordings/msn_1/rec_1.mp4",
            VIDEO.to_vec(),
            &PutOptions::content_type("video/mp4"),
        )
        .await
        .expect("put");
    let cache: Arc<dyn DynCache> = Arc::new(MemoryCache::new());
    let grant = json!({
        "workspaceId": "ws_1",
        "orgId": "org_1",
        "sessionId": "msn_1",
        "key": key,
        "kind": "video",
        "contentType": "video/mp4",
        "filename": "Demo.mp4",
        "userId": "user_1",
    });
    cache
        .put_boxed(&format!("rec-token:{TOKEN}"), &grant.to_string(), None)
        .await
        .expect("grant");
    weldsuite_meet::public_router(state(cache, Some(Arc::new(files))))
}

async fn get(app: Router, range: Option<&str>) -> Response<Body> {
    let mut request = Request::get(format!("/public/meeting-recordings/{TOKEN}"));
    if let Some(range) = range {
        request = request.header(header::RANGE, range);
    }
    app.oneshot(request.body(Body::empty()).expect("request"))
        .await
        .expect("response")
}

fn text<'a>(response: &'a Response<Body>, name: &header::HeaderName) -> &'a str {
    response
        .headers()
        .get(name)
        .and_then(|value| value.to_str().ok())
        .unwrap_or_default()
}

async fn body(response: Response<Body>) -> Vec<u8> {
    axum::body::to_bytes(response.into_body(), usize::MAX)
        .await
        .expect("body")
        .to_vec()
}

#[tokio::test]
async fn plays_a_stored_recording() {
    let app = app("ws_1/msn_1/rec_1.mp4").await;

    let whole = get(app.clone(), None).await;
    assert_eq!(whole.status(), StatusCode::OK);
    assert_eq!(text(&whole, &header::CONTENT_TYPE), "video/mp4");
    assert_eq!(text(&whole, &header::CONTENT_LENGTH), "13");
    assert_eq!(text(&whole, &header::ACCEPT_RANGES), "bytes");
    assert_eq!(body(whole).await, VIDEO);

    // What a player sends first, and when someone skips ahead.
    let first = get(app.clone(), Some("bytes=0-")).await;
    assert_eq!(first.status(), StatusCode::PARTIAL_CONTENT);
    assert_eq!(text(&first, &header::CONTENT_RANGE), "bytes 0-12/13");
    assert_eq!(body(first).await, VIDEO);
    let later = get(app.clone(), Some("bytes=2-6")).await;
    assert_eq!(later.status(), StatusCode::PARTIAL_CONTENT);
    assert_eq!(text(&later, &header::CONTENT_RANGE), "bytes 2-6/13");
    assert_eq!(text(&later, &header::CONTENT_LENGTH), "5");
    assert_eq!(body(later).await, &VIDEO[2..=6]);

    let past = get(app, Some("bytes=99-")).await;
    assert_eq!(past.status(), StatusCode::RANGE_NOT_SATISFIABLE);
}

#[tokio::test]
async fn a_link_opens_only_its_own_sessions_recording() {
    for key in [
        // Another session's, another workspace's, and one that isn't there.
        "ws_1/msn_2/rec_1.mp4",
        "ws_2/msn_1/rec_1.mp4",
        "ws_1/msn_1/gone.mp4",
        // The file store's own name for it.
        "workspaces/ws_1/meeting-recordings/msn_1/rec_1.mp4",
    ] {
        let response = get(app(key).await, None).await;
        assert_eq!(response.status(), StatusCode::NOT_FOUND, "{key}");
    }
}

#[tokio::test]
async fn without_file_storage_there_is_nothing_to_play() {
    let app = weldsuite_meet::public_router(state(Arc::new(MemoryCache::new()), None));
    let response = get(app, None).await;
    assert_eq!(response.status(), StatusCode::SERVICE_UNAVAILABLE);
}
