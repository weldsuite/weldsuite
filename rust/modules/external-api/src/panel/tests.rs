//! `/v1/panel` (`src/test/panel.test.ts` of the worker): the routes turn the
//! public API into calls to WeldPanel's read API, faked here. What the read
//! API does with them (the allow-list, who sees which reports, the
//! permissions) is `weldsuite-panel`'s own tests' business.

use std::collections::HashMap;
use std::sync::{Arc, Mutex};

use axum::Router;
use axum::body::{Body, to_bytes};
use axum::extract::{Request, State};
use axum::middleware::Next;
use axum::response::{IntoResponse, Response};
use http::StatusCode;
use serde_json::{Value, json};
use tower::ServiceExt;
use weldsuite_db::{Keyring, Tenant, WorkspaceConfig, WorkspaceRestrictions, Workspaces};
use weldsuite_events::{EntityEventPublisher, TaskTracker};

use crate::session::{ApiSession, KeyType};
use crate::{ExternalApiState, MailBindings};

/// One call the fake read API took.
#[derive(Debug, Clone)]
struct Call {
    method: String,
    uri: String,
    headers: HashMap<String, String>,
    body: String,
}

/// WeldPanel's read API, faked: it records each call and answers `status`
/// with a list, or a 404 as WeldPanel words it.
#[derive(Clone)]
struct FakePanel {
    calls: Arc<Mutex<Vec<Call>>>,
    status: StatusCode,
}

impl FakePanel {
    fn new(status: StatusCode) -> Self {
        Self {
            calls: Arc::default(),
            status,
        }
    }

    fn router(&self) -> Router {
        Router::new().fallback(answer).with_state(self.clone())
    }

    fn calls(&self) -> Vec<Call> {
        self.calls.lock().expect("calls").clone()
    }
}

async fn answer(State(panel): State<FakePanel>, request: Request) -> Response {
    let (parts, body) = request.into_parts();
    let body = to_bytes(body, usize::MAX).await.expect("body");
    panel.calls.lock().expect("calls").push(Call {
        method: parts.method.to_string(),
        uri: parts.uri.to_string(),
        headers: parts
            .headers
            .iter()
            .map(|(name, value)| {
                (
                    name.as_str().to_owned(),
                    value.to_str().unwrap_or_default().to_owned(),
                )
            })
            .collect(),
        body: String::from_utf8_lossy(&body).into_owned(),
    });
    let body = if panel.status == StatusCode::OK {
        json!({ "data": [{ "id": "pnp_a" }], "pagination": { "totalCount": 1, "hasMore": false, "cursor": null } })
    } else {
        json!({ "error": { "code": "NOT_FOUND", "message": "Report not found" } })
    };
    // A header the public API must not pass on.
    (panel.status, [("x-panel-internal", "1")], body.to_string()).into_response()
}

fn lazy_pool() -> weldsuite_db::PgPool {
    sqlx::postgres::PgPoolOptions::new()
        .connect_lazy("postgres://panel:unused@127.0.0.1:1/unused")
        .expect("a lazy pool")
}

fn state(panel: Option<Router>) -> ExternalApiState {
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
        panel,
        record_chats: None,
        agent_bridge: None,
        collab: None,
        http: None,
    }
}

/// A member's personal key, or a workspace key.
fn session(user: Option<&str>, scopes: &[&str]) -> ApiSession {
    ApiSession {
        key_id: if user.is_some() {
            "key_personal"
        } else {
            "key_ws"
        }
        .to_owned(),
        key_type: if user.is_some() {
            KeyType::Personal
        } else {
            KeyType::Workspace
        },
        workspace_id: "ws_test".to_owned(),
        user_id: user.map(str::to_owned),
        scopes: scopes.iter().map(|scope| (*scope).to_owned()).collect(),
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

/// `/v1` with the key layer's work done for `session`, WeldPanel served
/// (`mounted`) with the read API `panel`, or not.
fn app_with(panel: Option<&FakePanel>, session: ApiSession, mounted: bool) -> Router {
    let api = crate::router::<()>(state(panel.map(FakePanel::router)), &|module| {
        mounted || module != "panel"
    });
    Router::new()
        .nest("/v1", api)
        .layer(axum::middleware::from_fn(
            move |mut request: Request, next: Next| {
                let session = session.clone();
                async move {
                    let tenant = Tenant {
                        workspace_id: session.workspace_id.clone(),
                        clerk_org_id: None,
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

/// A member's key with `panel:read`.
fn app(panel: Option<&FakePanel>) -> Router {
    app_with(panel, session(Some("user_test"), &["panel:read"]), true)
}

struct Answer {
    status: StatusCode,
    content_type: Option<String>,
    leaked: bool,
    body: Value,
}

async fn send(app: &Router, method: &str, path: &str, body: Option<String>) -> Answer {
    send_with(app, method, path, body, &[]).await
}

async fn send_with(
    app: &Router,
    method: &str,
    path: &str,
    body: Option<String>,
    headers: &[(&str, &str)],
) -> Answer {
    let mut request = Request::builder().method(method).uri(path);
    for (name, value) in headers {
        request = request.header(*name, *value);
    }
    let request = request
        .body(body.map_or_else(Body::empty, Body::from))
        .expect("request");
    let response = app.clone().oneshot(request).await.expect("response");
    let status = response.status();
    let content_type = response
        .headers()
        .get(http::header::CONTENT_TYPE)
        .and_then(|value| value.to_str().ok())
        .map(str::to_owned);
    let leaked = response.headers().contains_key("x-panel-internal");
    let bytes = to_bytes(response.into_body(), usize::MAX)
        .await
        .expect("body");
    Answer {
        status,
        content_type,
        leaked,
        body: serde_json::from_slice(&bytes).unwrap_or(Value::Null),
    }
}

#[tokio::test]
async fn every_read_route_goes_to_the_read_api_with_its_query_for_the_keys_person() {
    let panel = FakePanel::new(StatusCode::OK);
    let app = app(Some(&panel));
    let routes = [
        ("/v1/panel/projects", "/projects"),
        (
            "/v1/panel/reports?projectId=pnp_a&kind=trends",
            "/reports?projectId=pnp_a&kind=trends",
        ),
        ("/v1/panel/reports/pnr_1", "/reports/pnr_1"),
        (
            "/v1/panel/reports/pnr_1/results?preset=7d",
            "/reports/pnr_1/results?preset=7d",
        ),
        (
            "/v1/panel/dashboards?projectId=pnp_a",
            "/dashboards?projectId=pnp_a",
        ),
        ("/v1/panel/dashboards/pnd_1", "/dashboards/pnd_1"),
        (
            "/v1/panel/cohorts?projectId=pnp_a",
            "/cohorts?projectId=pnp_a",
        ),
        (
            "/v1/panel/events?projectId=pnp_a",
            "/lexicon?projectId=pnp_a",
        ),
        (
            "/v1/panel/people?projectId=pnp_a&search=ann",
            "/people?projectId=pnp_a&search=ann",
        ),
        (
            "/v1/panel/people/user%2F1?projectId=pnp_a",
            "/people/user%2F1?projectId=pnp_a",
        ),
        (
            "/v1/panel/groups?projectId=pnp_a&type=company",
            "/groups?projectId=pnp_a&type=company",
        ),
        (
            "/v1/panel/groups/company/acme%20inc?projectId=pnp_a",
            "/groups/company/acme%20inc?projectId=pnp_a",
        ),
    ];
    for (path, _) in routes {
        let answer = send(&app, "GET", path, None).await;
        assert_eq!(answer.status, StatusCode::OK, "{path}");
        assert_eq!(answer.body["data"][0]["id"], "pnp_a", "{path}");
        assert_eq!(answer.content_type.as_deref(), Some("application/json"));
        assert!(
            !answer.leaked,
            "{path}: the read API's own headers stay inside"
        );
    }
    let calls = panel.calls();
    let forwarded: Vec<&str> = calls
        .iter()
        .map(|call| call.uri.strip_prefix("/ws_test").unwrap_or(&call.uri))
        .collect();
    let wanted: Vec<&str> = routes.iter().map(|(_, internal)| *internal).collect();
    assert_eq!(forwarded, wanted);
    for call in &calls {
        assert_eq!(call.method, "GET");
        assert_eq!(
            call.headers.get("x-weld-user").map(String::as_str),
            Some("user_test")
        );
        assert!(!call.headers.contains_key("x-weld-workspace-key"));
    }
}

#[tokio::test]
async fn a_query_spec_is_posted_as_it_came_or_out_of_its_envelope() {
    let panel = FakePanel::new(StatusCode::OK);
    let app = app(Some(&panel));
    let spec =
        json!({ "kind": "trends", "projectId": "pnp_a", "series": [{ "event": "Signed up" }] });

    let answer = send(&app, "POST", "/v1/panel/query", Some(spec.to_string())).await;
    assert_eq!(answer.status, StatusCode::OK);
    // The `{ spec }` envelope a tool call sends is unwrapped.
    let wrapped = json!({ "spec": spec }).to_string();
    assert_eq!(
        send(&app, "POST", "/v1/panel/query", Some(wrapped))
            .await
            .status,
        StatusCode::OK
    );
    // A spec with a `spec` field of its own stays as it is.
    let own = json!({ "kind": "web", "spec": 1 });
    send(&app, "POST", "/v1/panel/query", Some(own.to_string())).await;
    // No body is an empty spec, for the read API to refuse.
    send(&app, "POST", "/v1/panel/query", None).await;

    let calls = panel.calls();
    assert_eq!(calls.len(), 4);
    for call in &calls {
        assert_eq!(call.method, "POST");
        assert_eq!(call.uri, "/ws_test/query");
        assert_eq!(
            call.headers.get("content-type").map(String::as_str),
            Some("application/json")
        );
    }
    let bodies: Vec<Value> = calls
        .iter()
        .map(|call| serde_json::from_str(&call.body).expect("JSON"))
        .collect();
    assert_eq!(bodies, [spec.clone(), spec, own, json!({})]);
}

#[tokio::test]
async fn a_body_that_is_not_json_or_too_large_never_reaches_the_read_api() {
    let panel = FakePanel::new(StatusCode::OK);
    let app = app(Some(&panel));
    let bad = send(&app, "POST", "/v1/panel/query", Some("{nope".to_owned())).await;
    assert_eq!(bad.status, StatusCode::BAD_REQUEST);
    assert_eq!(
        bad.body,
        json!({ "error": { "code": "BAD_REQUEST", "message": "The body is not JSON" } })
    );
    let padded = json!({ "pad": "x".repeat(70_000) }).to_string();
    let large = send(&app, "POST", "/v1/panel/query", Some(padded)).await;
    assert_eq!(large.status, StatusCode::BAD_REQUEST);
    assert_eq!(
        large.body["error"]["message"],
        "The query spec is too large"
    );
    assert!(panel.calls().is_empty());
}

#[tokio::test]
async fn a_workspace_key_acts_as_itself_whatever_the_caller_sends() {
    let panel = FakePanel::new(StatusCode::OK);
    let key = app_with(Some(&panel), session(None, &["panel:read"]), true);
    let answer = send_with(
        &key,
        "GET",
        "/v1/panel/reports",
        None,
        &[
            ("x-weld-user", "user_owner"),
            ("x-weld-workspace-key", "key_other"),
        ],
    )
    .await;
    assert_eq!(answer.status, StatusCode::OK);
    let calls = panel.calls();
    assert_eq!(
        calls[0]
            .headers
            .get("x-weld-workspace-key")
            .map(String::as_str),
        Some("key_ws")
    );
    assert!(!calls[0].headers.contains_key("x-weld-user"));

    // And a member's key acts as its owner, not as whoever the caller names.
    let member = app(Some(&panel));
    send_with(
        &member,
        "GET",
        "/v1/panel/projects",
        None,
        &[("x-weld-user", "user_owner")],
    )
    .await;
    assert_eq!(
        panel.calls()[1]
            .headers
            .get("x-weld-user")
            .map(String::as_str),
        Some("user_test")
    );
}

#[tokio::test]
async fn every_route_needs_panel_read() {
    let panel = FakePanel::new(StatusCode::OK);
    let others = app_with(
        Some(&panel),
        session(Some("user_test"), &["people:read", "panel_reports:read"]),
        true,
    );
    for (method, path) in [
        ("GET", "/v1/panel/projects"),
        ("POST", "/v1/panel/query"),
        ("GET", "/v1/panel/reports"),
        ("GET", "/v1/panel/reports/pnr_1"),
        ("GET", "/v1/panel/reports/pnr_1/results"),
        ("GET", "/v1/panel/dashboards"),
        ("GET", "/v1/panel/dashboards/pnd_1"),
        ("GET", "/v1/panel/cohorts"),
        ("GET", "/v1/panel/events"),
        ("GET", "/v1/panel/people"),
        ("GET", "/v1/panel/people/user_1"),
        ("GET", "/v1/panel/groups"),
        ("GET", "/v1/panel/groups/company/acme"),
    ] {
        let answer = send(&others, method, path, None).await;
        assert_eq!(answer.status, StatusCode::FORBIDDEN, "{method} {path}");
        assert_eq!(
            answer.body["error"]["message"], "Missing required scope: panel:read",
            "{method} {path}"
        );
    }
    assert!(panel.calls().is_empty());
    for scopes in [["panel:*"], ["*"]] {
        let app = app_with(Some(&panel), session(Some("user_test"), &scopes), true);
        let answer = send(&app, "GET", "/v1/panel/projects", None).await;
        assert_eq!(answer.status, StatusCode::OK, "{scopes:?}");
    }
}

#[tokio::test]
async fn the_read_apis_refusals_are_passed_through() {
    let panel = FakePanel::new(StatusCode::NOT_FOUND);
    let answer = send(
        &app(Some(&panel)),
        "GET",
        "/v1/panel/reports/pnr_none",
        None,
    )
    .await;
    assert_eq!(answer.status, StatusCode::NOT_FOUND);
    assert_eq!(
        answer.body,
        json!({ "error": { "code": "NOT_FOUND", "message": "Report not found" } })
    );
}

#[tokio::test]
async fn without_the_read_api_every_route_answers_503() {
    let app = app(None);
    for (method, path) in [("GET", "/v1/panel/projects"), ("POST", "/v1/panel/query")] {
        let answer = send(&app, method, path, Some("{}".to_owned())).await;
        assert_eq!(answer.status, StatusCode::SERVICE_UNAVAILABLE, "{path}");
        assert_eq!(
            answer.body,
            json!({ "error": { "code": "SERVICE_UNAVAILABLE", "message": "WeldPanel is not available on this server" } })
        );
    }
}

#[tokio::test]
async fn the_routes_are_mounted_only_where_weldpanel_is_served() {
    let panel = FakePanel::new(StatusCode::OK);
    let unmounted = app_with(Some(&panel), session(Some("user_test"), &["*"]), false);
    let answer = send(&unmounted, "GET", "/v1/panel/projects", None).await;
    assert_eq!(answer.status, StatusCode::NOT_FOUND);
    assert_eq!(answer.body["error"]["code"], "NOT_FOUND");
    assert!(panel.calls().is_empty());

    // The index lists the group.
    let index = send(&app(Some(&panel)), "GET", "/v1", None).await;
    let endpoints = index.body["data"]["endpoints"]
        .as_array()
        .expect("endpoints");
    assert!(endpoints.contains(&json!("/v1/panel")));
}

#[test]
fn the_envelope_is_unwrapped_only_around_a_spec() {
    use super::unwrap_spec;
    let spec = json!({ "kind": "web", "projectId": "pnp_a" });
    assert_eq!(unwrap_spec(json!({ "spec": spec })), spec);
    assert_eq!(unwrap_spec(spec.clone()), spec);
    let own = json!({ "kind": "web", "spec": 1 });
    assert_eq!(unwrap_spec(own.clone()), own);
    assert_eq!(unwrap_spec(json!([1])), json!([1]));
}
