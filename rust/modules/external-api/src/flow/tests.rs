//! WeldFlow's agile fields over `/v1` against the real tenant schema (built
//! from the journaled migrations by `scripts/rust-test-db.ts`): sprints and
//! story points follow the platform's rules, and an update says what changed.
//!
//! Runs when `WELDSUITE_TEST_TENANT_URL` is set; otherwise it returns early.
//! The database is shared: every row has a fresh id.

#![allow(
    clippy::disallowed_methods,
    reason = "test fixtures are written in SQL"
)]

use std::collections::HashMap;
use std::sync::Arc;

use axum::Router;
use axum::body::Body;
use axum::extract::Request;
use axum::middleware::Next;
use http::StatusCode;
use http_body_util::BodyExt;
use serde_json::{Value, json};
use tower::ServiceExt;
use weldsuite_db::{
    Keyring, PgPool, Tenant, WorkspaceConfig, WorkspaceRestrictions, Workspaces, master_pool,
};
use weldsuite_events::{EntityEventPublisher, TaskTracker};
use weldsuite_kit::generate_id;
use weldsuite_ports::{DynEventBus, RecordingEventBus};

use crate::{ExternalApiState, MailBindings};

struct Harness {
    app: Router,
    db: PgPool,
    bus: Arc<RecordingEventBus>,
    tracker: TaskTracker,
}

impl Harness {
    /// `None` without a test database.
    fn new() -> Option<Self> {
        let Ok(url) = std::env::var("WELDSUITE_TEST_TENANT_URL") else {
            eprintln!("WELDSUITE_TEST_TENANT_URL not set; skipping");
            return None;
        };
        let db = master_pool(&url, 2).expect("tenant pool");
        let bus = Arc::new(RecordingEventBus::new());
        let tracker = TaskTracker::new();
        let state = ExternalApiState {
            events: EntityEventPublisher::new(
                Some(Arc::clone(&bus) as Arc<dyn DynEventBus>),
                tracker.clone(),
            ),
            master: db.clone(),
            workspaces: Arc::new(Workspaces::new(
                db.clone(),
                Keyring { v1: None, v2: None },
                WorkspaceConfig::default(),
            )),
            cache: None,
            env: Arc::new(HashMap::new()),
            public_files: None,
            files: None,
            realtime: None,
            assignment: None,
            mail: MailBindings::default(),
            panel: None,
            collab: None,
            http: None,
            record_chats: None,
            agent_bridge: None,
        };
        let tenant = db.clone();
        let app = super::routes(Router::new())
            .with_state(state)
            .layer(axum::middleware::from_fn(
                move |mut request: Request, next: Next| {
                    let db = tenant.clone();
                    async move {
                        let session = serde_json::from_value::<crate::session::ApiSession>(json!({
                            "keyId": "key_flow",
                            "keyType": "workspace",
                            "workspaceId": "ws_flow",
                            "userId": null,
                            "scopes": ["*"],
                        }))
                        .expect("a session");
                        request.extensions_mut().insert(session);
                        request.extensions_mut().insert(Tenant {
                            workspace_id: "ws_flow".to_owned(),
                            clerk_org_id: None,
                            db,
                            suspended: false,
                            restrictions: WorkspaceRestrictions::default(),
                        });
                        next.run(request).await
                    }
                },
            ));
        Some(Self {
            app,
            db,
            bus,
            tracker,
        })
    }

    async fn call(&self, method: &str, path: &str, body: Value, want: StatusCode) -> Value {
        let request = Request::builder()
            .method(method)
            .uri(path)
            .header("content-type", "application/json")
            .body(if body.is_null() {
                Body::empty()
            } else {
                Body::from(body.to_string())
            })
            .expect("request");
        let response = self.app.clone().oneshot(request).await.expect("infallible");
        let status = response.status();
        let bytes = response
            .into_body()
            .collect()
            .await
            .expect("body")
            .to_bytes();
        let answer: Value = serde_json::from_slice(&bytes).unwrap_or(Value::Null);
        assert_eq!(status, want, "{method} {path}: {answer}");
        answer
    }

    async fn created(&self, path: &str, body: Value) -> String {
        let answer = self.call("POST", path, body, StatusCode::CREATED).await;
        answer["data"]["id"].as_str().expect("an id").to_owned()
    }

    /// The events since the last call: `type:action`, the id and the changes.
    async fn events(&self) -> Vec<(String, String, Value)> {
        self.tracker.close();
        self.tracker.wait().await;
        self.tracker.reopen();
        let events = self.bus.payloads();
        self.bus.clear();
        events
            .into_iter()
            .map(|event| {
                let text = |key: &str| event[key].as_str().unwrap_or_default().to_owned();
                (
                    format!("{}:{}", text("entityType"), text("action")),
                    text("entityId"),
                    event["changes"].clone(),
                )
            })
            .collect()
    }

    async fn project(&self) -> String {
        let id = generate_id("prj");
        sqlx::query(
            "insert into projects (id, name, created_at, updated_at) values ($1, 'V1', now(), now())",
        )
        .bind(&id)
        .execute(&self.db)
        .await
        .expect("project");
        id
    }
}

fn message(answer: &Value) -> &str {
    answer["error"]["message"].as_str().unwrap_or_default()
}

fn named(events: &[(String, String, Value)]) -> Vec<(&str, &str)> {
    events
        .iter()
        .map(|(name, id, _)| (name.as_str(), id.as_str()))
        .collect()
}

#[tokio::test]
async fn a_task_takes_only_the_sprint_and_points_the_platform_takes() {
    let Some(h) = Harness::new() else { return };
    let (project, other) = (h.project().await, h.project().await);
    let sprint = h
        .created("/sprints", json!({ "name": "S1", "projectId": project }))
        .await;
    let elsewhere = h
        .created("/sprints", json!({ "name": "S2", "projectId": other }))
        .await;
    let bad = StatusCode::BAD_REQUEST;

    let task = json!({ "title": "A", "projectId": project, "sprintId": elsewhere });
    let refused = h.call("POST", "/tasks", task, bad).await;
    assert!(message(&refused).contains("print"), "{refused}");
    let task = json!({ "title": "A", "projectId": project, "storyPoints": 2.5 });
    h.call("POST", "/tasks", task, bad).await;

    let task = h
        .created(
            "/tasks",
            json!({ "title": "A", "projectId": project, "storyPoints": 3 }),
        )
        .await;
    let path = format!("/tasks/{task}");
    h.call("PATCH", &path, json!({ "sprintId": elsewhere }), bad)
        .await;
    h.call("PATCH", &path, json!({ "storyPoints": 1.5 }), bad)
        .await;

    // `none` is the backlog.
    let listed = |answer: Value| -> Vec<String> {
        answer["data"]
            .as_array()
            .expect("rows")
            .iter()
            .map(|row| row["id"].as_str().unwrap_or_default().to_owned())
            .collect()
    };
    let backlog = format!("/tasks?projectId={project}&sprintId=none");
    let in_sprint = format!("/tasks?projectId={project}&sprintId={sprint}");
    let ok = StatusCode::OK;
    let one = [task.clone()];
    assert_eq!(listed(h.call("GET", &backlog, Value::Null, ok).await), one);
    h.events().await;

    let sent =
        json!({ "sprintId": sprint, "storyPoints": 5, "title": "A", "status": "in_progress" });
    h.call("PATCH", &path, sent, ok).await;
    let left = listed(h.call("GET", &backlog, Value::Null, ok).await);
    assert_eq!(left, Vec::<String>::new());
    assert_eq!(
        listed(h.call("GET", &in_sprint, Value::Null, ok).await),
        one
    );

    // The event lists what changed, and only that.
    let events = h.events().await;
    assert_eq!(named(&events), [("project_task:updated", task.as_str())]);
    assert_eq!(
        events[0].2,
        json!({
            "sprintId": { "old": null, "new": sprint },
            "storyPoints": { "old": 3, "new": 5 },
            "status": { "old": "todo", "new": "in_progress" },
        })
    );
}

#[tokio::test]
async fn a_task_update_lists_its_epic_and_an_unchanged_date_is_no_change() {
    let Some(h) = Harness::new() else { return };
    let project = h.project().await;
    let epic = h
        .created(
            "/tasks",
            json!({ "title": "E", "projectId": project, "type": "epic" }),
        )
        .await;
    let due = "2026-12-01T09:00:00.000Z";
    let task = h
        .created(
            "/tasks",
            json!({ "title": "A", "projectId": project, "dueDate": due }),
        )
        .await;
    h.events().await;
    h.call(
        "PATCH",
        &format!("/tasks/{task}"),
        json!({ "epicId": epic, "dueDate": due }),
        StatusCode::OK,
    )
    .await;
    let events = h.events().await;
    assert_eq!(
        events[0].2,
        json!({ "epicId": { "old": null, "new": epic } })
    );
}

#[tokio::test]
async fn a_sprint_follows_its_status() {
    let Some(h) = Harness::new() else { return };
    let project = h.project().await;
    let refused = h
        .call(
            "POST",
            "/sprints",
            json!({ "name": "S" }),
            StatusCode::BAD_REQUEST,
        )
        .await;
    assert_eq!(message(&refused), "Missing required field: projectId");

    let sprint = h
        .created("/sprints", json!({ "name": "S", "projectId": project }))
        .await;
    let path = format!("/sprints/{sprint}");
    let id = sprint.as_str();
    assert_eq!(named(&h.events().await), [("project_sprint:created", id)]);

    let ok = StatusCode::OK;
    let row = h
        .call("PATCH", &path, json!({ "status": "active" }), ok)
        .await;
    assert!(row["data"]["startedAt"].is_string(), "{row}");
    assert!(row["data"]["completedAt"].is_null(), "{row}");
    assert_eq!(
        named(&h.events().await),
        [
            ("project_sprint:updated", id),
            ("project_sprint:started", id)
        ]
    );
    let row = h
        .call("PATCH", &path, json!({ "status": "completed" }), ok)
        .await;
    assert!(row["data"]["completedAt"].is_string(), "{row}");
    assert_eq!(
        named(&h.events().await),
        [
            ("project_sprint:updated", id),
            ("project_sprint:completed", id)
        ]
    );
    // Another change leaves the stamps alone.
    let renamed = h.call("PATCH", &path, json!({ "name": "T" }), ok).await;
    assert_eq!(renamed["data"]["completedAt"], row["data"]["completedAt"]);
    assert_eq!(named(&h.events().await), [("project_sprint:updated", id)]);
}

#[tokio::test]
async fn a_deleted_sprint_puts_its_tasks_back_in_the_backlog() {
    let Some(h) = Harness::new() else { return };
    let project = h.project().await;
    let sprint = h
        .created("/sprints", json!({ "name": "S", "projectId": project }))
        .await;
    let task = h
        .created(
            "/tasks",
            json!({ "title": "A", "projectId": project, "sprintId": sprint }),
        )
        .await;
    h.events().await;
    let path = format!("/sprints/{sprint}");
    h.call("DELETE", &path, Value::Null, StatusCode::NO_CONTENT)
        .await;
    let events = h.events().await;
    assert_eq!(
        named(&events),
        [
            ("project_sprint:deleted", sprint.as_str()),
            ("project_task:updated", task.as_str())
        ]
    );
    assert_eq!(
        events[1].2,
        json!({ "sprintId": { "old": sprint, "new": null } })
    );
    let row = h
        .call(
            "GET",
            &format!("/tasks/{task}"),
            Value::Null,
            StatusCode::OK,
        )
        .await;
    assert!(row["data"]["sprintId"].is_null(), "{row}");
    h.call("DELETE", &path, Value::Null, StatusCode::NOT_FOUND)
        .await;
}
