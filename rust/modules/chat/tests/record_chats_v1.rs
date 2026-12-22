//! The record-chat routes `/v1/record-chats` and the MCP server run
//! (`record_chats_v1_router`), on a project task's chat against the real
//! tenant schema (`WELDSUITE_TEST_TENANT_URL`, built by
//! `scripts/rust-test-db.ts`; the test returns early without it). Ids carry
//! `_rc1_`, so runs share the database.

#![allow(
    clippy::disallowed_methods,
    clippy::too_many_lines,
    clippy::unwrap_used,
    reason = "test fixtures are written in SQL; one scenario read top to bottom"
)]

use std::collections::HashMap;
use std::sync::Arc;

use axum::Router;
use axum::body::{Body, to_bytes};
use http::{Request, StatusCode};
use serde_json::{Value, json};
use sqlx::PgPool;
use tower::ServiceExt;
use weldsuite_auth::AuthContext;
use weldsuite_chat::ChatState;
use weldsuite_db::{Tenant, TenantPermissionQueries, WorkspaceRestrictions, master_pool};
use weldsuite_events::{EntityEventPublisher, TaskTracker};
use weldsuite_permissions::PermissionGate;

const CLEANUP: &str = r"
    delete from chat_messages where channel_id in (select id from chat_channels where entity_id like '%\_rc1\_%');
    delete from chat_channel_members where channel_id in (select id from chat_channels where entity_id like '%\_rc1\_%');
    delete from chat_channels where entity_id like '%\_rc1\_%';
    delete from tasks where id like '%\_rc1\_%';
    delete from project_members where id like '%\_rc1\_%';
    delete from projects where id like '%\_rc1\_%';
    delete from workspace_members where id like '%\_rc1\_%';
    delete from roles where id like '%\_rc1\_%';
";

/// Ann is a member of the task's project, Bob has the same role and isn't.
const SEED: &str = r#"
    insert into roles (id, name, is_system, permissions) values
        ('role_rc1_', 'Flow', false, '["tasks:read","projects:read","channels:read","messages:create"]');
    insert into workspace_members (id, user_id, name, role, role_id, permissions, member_type) values
        ('wm_rc1_ann', 'u_rc1_ann', 'Ann', 'MEMBER', 'role_rc1_', '[]', 'INTERNAL'),
        ('wm_rc1_bob', 'u_rc1_bob', 'Bob', 'MEMBER', 'role_rc1_', '[]', 'INTERNAL');
    insert into projects (id, name, created_at, updated_at) values
        ('prj_rc1_', 'Launch', now(), now());
    insert into project_members (id, project_id, user_id) values
        ('pm_rc1_ann', 'prj_rc1_', 'u_rc1_ann');
    insert into tasks (id, title, project_id) values ('task_rc1_', 'Ship it', 'prj_rc1_');
"#;

const CHAT: &str = "/task/task_rc1_";

fn state() -> ChatState {
    ChatState {
        events: EntityEventPublisher::new(None, TaskTracker::new()),
        realtime: None,
        cache: None,
        files: None,
        jobs: None,
        unpin_jobs: false,
        http: None,
        presence: None,
        env: Arc::new(HashMap::new()),
        video: None,
        leave_meetings: None,
        ring_jobs: false,
        tenants: None,
        ai: None,
    }
}

/// The router as `/v1/record-chats` runs it: the person and the tenant on the
/// request, the permissions read from the database.
fn app(db: &PgPool) -> Router {
    let gate = Arc::new(PermissionGate::new(|extensions| {
        let tenant = extensions.get::<Tenant>().expect("tenant");
        Ok(TenantPermissionQueries::new(tenant.db.clone()))
    }));
    let db = db.clone();
    weldsuite_chat::record_chats_v1_router(state(), &gate).layer(axum::middleware::from_fn(
        move |mut request: axum::extract::Request, next: axum::middleware::Next| {
            let user = request.headers()["test-user"].to_str().unwrap().to_owned();
            request.extensions_mut().insert(AuthContext {
                user_id: user,
                org_id: Some("org_rc1".to_owned()),
                session_id: String::new(),
                factor_verification_age: None,
            });
            request.extensions_mut().insert(Tenant {
                workspace_id: "ws_rc1".to_owned(),
                clerk_org_id: Some("org_rc1".to_owned()),
                db: db.clone(),
                suspended: false,
                restrictions: WorkspaceRestrictions::default(),
            });
            next.run(request)
        },
    ))
}

async fn call(
    app: &Router,
    user: &str,
    method: &str,
    path: &str,
    body: Option<Value>,
) -> (StatusCode, Value) {
    let request = Request::builder()
        .method(method)
        .uri(path)
        .header("test-user", user)
        .header("content-type", "application/json")
        .body(body.map_or_else(Body::empty, |body| Body::from(body.to_string())))
        .unwrap();
    let response = app.clone().oneshot(request).await.unwrap();
    let status = response.status();
    let bytes = to_bytes(response.into_body(), usize::MAX).await.unwrap();
    (
        status,
        serde_json::from_slice(&bytes).unwrap_or(Value::Null),
    )
}

/// The chat rows of the task: `(count, member_count, message_count, has last_message_at)`.
async fn chats(db: &PgPool) -> Vec<(i32, i32, bool)> {
    sqlx::query_as(
        "select member_count, message_count, last_message_at is not null \
         from chat_channels where entity_id = 'task_rc1_'",
    )
    .fetch_all(db)
    .await
    .unwrap()
}

#[tokio::test]
async fn a_task_chat_is_opened_posted_in_and_threaded() {
    let Ok(url) = std::env::var("WELDSUITE_TEST_TENANT_URL") else {
        return;
    };
    let db = master_pool(&url, 4).unwrap();
    sqlx::raw_sql(CLEANUP).execute(&db).await.unwrap();
    sqlx::raw_sql(SEED).execute(&db).await.unwrap();
    let app = app(&db);
    let ann = "u_rc1_ann";
    let messages = format!("{CHAT}/messages");

    // Nobody has written yet: no chat, no messages.
    let (status, body) = call(&app, ann, "GET", &format!("{CHAT}/channel"), None).await;
    assert_eq!((status, &body["data"]), (StatusCode::OK, &Value::Null));
    let (status, body) = call(&app, ann, "GET", &messages, None).await;
    assert_eq!((status, &body["data"]), (StatusCode::OK, &json!([])));
    assert_eq!(chats(&db).await, [] as [(i32, i32, bool); 0]);

    // Opening creates it and makes the caller follow it.
    let (status, body) = call(&app, ann, "POST", &format!("{CHAT}/follow"), None).await;
    assert_eq!(status, StatusCode::OK, "{body}");
    assert_eq!(body["data"]["createdChannel"], true);
    let channel = body["data"]["channel"]["id"].as_str().unwrap().to_owned();
    assert_eq!(chats(&db).await, [(1, 0, false)]);
    let (_, listed) = call(&app, ann, "GET", "/", None).await;
    assert_eq!(listed["data"][0]["id"], channel.as_str());
    assert_eq!(listed["data"][0]["isFollowing"], true);

    // Posting twice uses the same chat.
    let mut ids = Vec::new();
    for text in ["First", "Second"] {
        let (status, body) = call(
            &app,
            ann,
            "POST",
            &messages,
            Some(json!({ "content": text })),
        )
        .await;
        assert_eq!(status, StatusCode::CREATED, "{body}");
        assert_eq!(body["data"]["channel"]["id"], channel.as_str());
        assert_eq!(body["data"]["createdChannel"], false);
        assert_eq!(body["data"]["message"]["authorId"], ann);
        ids.push(body["data"]["message"]["id"].as_str().unwrap().to_owned());
    }
    assert_eq!(chats(&db).await, [(1, 2, true)]);

    // A reply lands under its parent, not at the top.
    let (status, body) = call(
        &app,
        ann,
        "POST",
        &messages,
        Some(json!({ "content": "Reply", "parentId": ids[0] })),
    )
    .await;
    assert_eq!(status, StatusCode::CREATED, "{body}");
    let (_, thread) = call(
        &app,
        ann,
        "GET",
        &format!("{messages}?parentId={}", ids[0]),
        None,
    )
    .await;
    assert_eq!(thread["data"].as_array().unwrap().len(), 1, "{thread}");
    assert_eq!(thread["data"][0]["content"], "Reply");
    let (_, top) = call(
        &app,
        ann,
        "GET",
        &format!("{messages}?channelId=ch_other"),
        None,
    )
    .await;
    let contents: Vec<&str> = top["data"]
        .as_array()
        .unwrap()
        .iter()
        .map(|m| m["content"].as_str().unwrap())
        .collect();
    assert_eq!(contents, ["Second", "First"], "{top}");
    assert_eq!(chats(&db).await.len(), 1);

    // Someone who may not see the task's project is refused everywhere.
    for (method, path, body) in [
        ("GET", format!("{CHAT}/channel"), None),
        ("POST", format!("{CHAT}/follow"), None),
        ("GET", messages.clone(), None),
        (
            "POST",
            messages.clone(),
            Some(json!({ "content": "Let me in" })),
        ),
    ] {
        let (status, answer) = call(&app, "u_rc1_bob", method, &path, body).await;
        assert_eq!(status, StatusCode::FORBIDDEN, "{method} {path}: {answer}");
    }
    let (status, listed) = call(&app, "u_rc1_bob", "GET", "/?filter=all", None).await;
    assert_eq!(status, StatusCode::OK);
    assert!(
        listed["data"]
            .as_array()
            .unwrap()
            .iter()
            .all(|row| row["id"] != channel.as_str()),
        "{listed}"
    );

    // Nothing else of chat is reachable through this router.
    let (status, _) = call(&app, ann, "DELETE", &format!("{CHAT}/follow"), None).await;
    assert_ne!(status, StatusCode::NO_CONTENT);

    sqlx::raw_sql(CLEANUP).execute(&db).await.unwrap();
}
