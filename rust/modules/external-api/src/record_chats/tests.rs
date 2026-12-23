//! `/v1/record-chats`: who the call acts for and what reaches WeldChat, faked
//! here. What WeldChat does with it is `weldsuite-chat`'s own tests' business
//! (`tests/record_chats_v1.rs`).

use std::sync::{Arc, Mutex};

use axum::Router;
use axum::body::{Body, to_bytes};
use axum::extract::{Request, State};
use axum::middleware::Next;
use http::StatusCode;
use serde_json::{Value, json};
use tower::ServiceExt;
use weldsuite_auth::AuthContext;
use weldsuite_db::{Keyring, Tenant, WorkspaceConfig, WorkspaceRestrictions, Workspaces};
use weldsuite_events::{EntityEventPublisher, TaskTracker};

use super::task_number;
use crate::session::{ApiSession, KeyType};
use crate::{ExternalApiState, MailBindings};

/// One call the fake chat routes took.
#[derive(Debug, Clone)]
struct Call {
    method: String,
    uri: String,
    person: Option<String>,
    headers: Vec<String>,
    body: String,
}

#[derive(Clone, Default)]
struct FakeChat(Arc<Mutex<Vec<Call>>>);

impl FakeChat {
    fn router(&self) -> Router {
        Router::new().fallback(answer).with_state(self.clone())
    }

    fn calls(&self) -> Vec<Call> {
        self.0.lock().expect("calls").clone()
    }
}

async fn answer(State(chat): State<FakeChat>, request: Request) -> &'static str {
    let (parts, body) = request.into_parts();
    let body = to_bytes(body, usize::MAX).await.expect("body");
    chat.0.lock().expect("calls").push(Call {
        method: parts.method.to_string(),
        uri: parts.uri.to_string(),
        person: parts
            .extensions
            .get::<AuthContext>()
            .map(|auth| auth.user_id.clone()),
        headers: parts.headers.keys().map(ToString::to_string).collect(),
        body: String::from_utf8_lossy(&body).into_owned(),
    });
    r#"{"data":null}"#
}

fn lazy_pool() -> weldsuite_db::PgPool {
    sqlx::postgres::PgPoolOptions::new()
        .connect_lazy("postgres://chat:unused@127.0.0.1:1/unused")
        .expect("a lazy pool")
}

/// The public API's state, with `chat` as WeldChat.
pub(crate) fn state_with(chat: Option<Router>) -> ExternalApiState {
    ExternalApiState {
        events: EntityEventPublisher::new(None, TaskTracker::new()),
        master: lazy_pool(),
        workspaces: Arc::new(Workspaces::new(
            lazy_pool(),
            Keyring::default(),
            WorkspaceConfig::default(),
        )),
        cache: None,
        env: Arc::default(),
        public_files: None,
        files: None,
        realtime: None,
        assignment: None,
        mail: MailBindings::default(),
        panel: None,
        record_chats: chat,
        agent_bridge: None,
        collab: None,
        http: None,
    }
}

/// A key of `user` (`None`: a workspace key) with every scope.
pub(crate) fn personal_session(user: Option<&str>) -> ApiSession {
    ApiSession {
        key_id: "key_test".to_owned(),
        key_type: if user.is_some() {
            KeyType::Personal
        } else {
            KeyType::Workspace
        },
        workspace_id: "ws_test".to_owned(),
        user_id: user.map(str::to_owned),
        scopes: vec!["*".to_owned()],
        tier: "enterprise".to_owned(),
        requests_per_minute: None,
        clerk_org_id: None,
        licensed_apps: None,
        plan_limited: false,
        read_only: false,
        read_only_reason: None,
        app_id: None,
        app_code: None,
        install_id: None,
        member: None,
    }
}

/// `/v1` for a key of `user` (`None`: a workspace key).
fn app(chat: Option<&FakeChat>, user: Option<&str>) -> Router {
    with_session(
        state_with(chat.map(FakeChat::router)),
        personal_session(user),
    )
}

/// `/v1` for `session`.
pub(crate) fn with_session(state: ExternalApiState, session: ApiSession) -> Router {
    Router::new()
        .nest("/v1", crate::router::<()>(state, &|_| true))
        .layer(axum::middleware::from_fn(
            move |mut request: Request, next: Next| {
                let session = session.clone();
                async move {
                    let tenant = Tenant {
                        workspace_id: session.workspace_id.clone(),
                        clerk_org_id: Some("org_test".to_owned()),
                        db: lazy_pool(),
                        suspended: false,
                        restrictions: WorkspaceRestrictions::default(),
                    };
                    crate::insert_session(request.extensions_mut(), session, tenant);
                    next.run(request).await
                }
            },
        ))
}

async fn send(app: &Router, method: &str, path: &str, body: &str) -> (StatusCode, Value) {
    let request = Request::builder()
        .method(method)
        .uri(path)
        .header("x-weld-user", "user_other")
        .header("authorization", "Bearer wsk_secret")
        .body(Body::from(body.to_owned()))
        .expect("request");
    let response = app.clone().oneshot(request).await.expect("response");
    let status = response.status();
    let bytes = to_bytes(response.into_body(), usize::MAX)
        .await
        .expect("body");
    (
        status,
        serde_json::from_slice(&bytes).unwrap_or(Value::Null),
    )
}

const ROUTES: [(&str, &str); 5] = [
    ("GET", "/v1/record-chats"),
    ("GET", "/v1/record-chats/project/prj_1"),
    ("POST", "/v1/record-chats/project/prj_1/open"),
    ("GET", "/v1/record-chats/project/prj_1/messages"),
    ("POST", "/v1/record-chats/project/prj_1/messages"),
];

#[tokio::test]
async fn a_workspace_key_is_refused_on_every_route() {
    let chat = FakeChat::default();
    let app = app(Some(&chat), None);
    for (method, path) in ROUTES {
        let (status, body) = send(&app, method, path, r#"{"body":"hi"}"#).await;
        assert_eq!(status, StatusCode::FORBIDDEN, "{method} {path}: {body}");
    }
    assert!(chat.calls().is_empty());
}

#[tokio::test]
async fn without_weldchat_the_routes_answer_503() {
    let app = app(None, Some("user_ann"));
    for (method, path) in ROUTES {
        let (status, _) = send(&app, method, path, r#"{"body":"hi"}"#).await;
        assert_eq!(status, StatusCode::SERVICE_UNAVAILABLE, "{method} {path}");
    }
}

#[tokio::test]
async fn each_route_reaches_weldchat_as_the_keys_owner() {
    let chat = FakeChat::default();
    let app = app(Some(&chat), Some("user_ann"));
    for (method, path) in ROUTES {
        let (status, body) = send(
            &app,
            method,
            path,
            r#"{"body":"hi","parentId":"msg_1","authorId":"user_other"}"#,
        )
        .await;
        assert_eq!(status, StatusCode::OK, "{method} {path}: {body}");
    }
    let calls = chat.calls();
    assert_eq!(
        calls
            .iter()
            .map(|c| format!("{} {}", c.method, c.uri))
            .collect::<Vec<_>>(),
        [
            "GET /",
            "GET /project/prj_1/channel",
            "POST /project/prj_1/follow",
            "GET /project/prj_1/messages",
            "POST /project/prj_1/messages",
        ]
    );
    for call in &calls {
        assert_eq!(call.person.as_deref(), Some("user_ann"), "{}", call.uri);
        // Nothing the caller sent travels on as a header.
        assert_eq!(call.headers, ["content-type"], "{}", call.uri);
    }
    let sent: Value = serde_json::from_str(&calls[4].body).expect("JSON");
    assert_eq!(sent, json!({ "content": "hi", "parentId": "msg_1" }));
}

#[test]
fn a_poll_travels_on_for_weldchat_to_check() {
    let poll = json!({ "options": [{ "text": "Yes" }, { "text": "No" }] });
    let body = json!({ "body": "Ship it?", "poll": poll, "metadata": { "poll": {} } });
    let message = super::message_of(body.to_string().as_bytes()).expect("a message");
    assert_eq!(message, json!({ "content": "Ship it?", "poll": poll }));
}

#[tokio::test]
async fn a_message_needs_a_body_and_a_real_parent_id() {
    let chat = FakeChat::default();
    let app = app(Some(&chat), Some("user_ann"));
    let path = "/v1/record-chats/project/prj_1/messages";
    for body in [
        "",
        "{}",
        r#"{"body":"  "}"#,
        r#"{"body":1}"#,
        r#"{"body":"hi","parentId":5}"#,
    ] {
        let (status, _) = send(&app, "POST", path, body).await;
        assert_eq!(status, StatusCode::BAD_REQUEST, "{body}");
    }
    assert!(chat.calls().is_empty());
}

#[test]
fn task_references_are_numbers_and_ids_are_not() {
    for (reference, number) in [
        ("36", Some(36)),
        ("#36", Some(36)),
        ("TASK-36", Some(36)),
        ("task-36", Some(36)),
        ("task_36", None),
        ("task_V1StGXR8", None),
        ("TASK-", None),
        ("+36", None),
        ("", None),
    ] {
        assert_eq!(task_number(reference), number, "{reference}");
    }
}
