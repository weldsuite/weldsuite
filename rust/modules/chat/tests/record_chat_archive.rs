//! Archiving a record chat (`PATCH /api/chat-entity-channels/:type/:id/archive`)
//! against the real tenant schema (`WELDSUITE_TEST_TENANT_URL`, built by
//! `scripts/rust-test-db.ts`; the test returns early without it): it is the
//! follower's own setting, so nobody else loses the chat or can't post in it.
//! Ids carry `_rca_`, so runs share the database.

#![allow(
    clippy::disallowed_methods,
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
    delete from chat_messages where channel_id in (select id from chat_channels where entity_id like '%\_rca\_%');
    delete from chat_channel_members where channel_id in (select id from chat_channels where entity_id like '%\_rca\_%');
    delete from chat_channels where entity_id like '%\_rca\_%';
    delete from tasks where id like '%\_rca\_%';
    delete from project_members where id like '%\_rca\_%';
    delete from projects where id like '%\_rca\_%';
    delete from workspace_members where id like '%\_rca\_%';
    delete from roles where id like '%\_rca\_%';
";

/// Ann and Bob are members of the task's project, Eve has the same role and isn't.
const SEED: &str = r#"
    insert into roles (id, name, is_system, permissions) values
        ('role_rca_', 'Flow', false, '["tasks:read","projects:read","channels:read","channels:update","messages:create"]');
    insert into workspace_members (id, user_id, name, role, role_id, permissions, member_type) values
        ('wm_rca_ann', 'u_rca_ann', 'Ann', 'MEMBER', 'role_rca_', '[]', 'INTERNAL'),
        ('wm_rca_bob', 'u_rca_bob', 'Bob', 'MEMBER', 'role_rca_', '[]', 'INTERNAL'),
        ('wm_rca_eve', 'u_rca_eve', 'Eve', 'MEMBER', 'role_rca_', '[]', 'INTERNAL');
    insert into projects (id, name, created_at, updated_at) values
        ('prj_rca_', 'Launch', now(), now());
    insert into project_members (id, project_id, user_id) values
        ('pm_rca_ann', 'prj_rca_', 'u_rca_ann'),
        ('pm_rca_bob', 'prj_rca_', 'u_rca_bob');
    insert into tasks (id, title, project_id) values ('task_rca_', 'Ship it', 'prj_rca_');
"#;

const CHAT: &str = "/task/task_rca_";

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

/// The router as `/api/chat-entity-channels` runs it: the person and the tenant on the
/// request, the permissions read from the database.
fn app(db: &PgPool) -> Router {
    let gate = Arc::new(PermissionGate::new(|extensions| {
        let tenant = extensions.get::<Tenant>().expect("tenant");
        Ok(TenantPermissionQueries::new(tenant.db.clone()))
    }));
    let db = db.clone();
    weldsuite_chat::record_chats(state(), &gate).layer(axum::middleware::from_fn(
        move |mut request: axum::extract::Request, next: axum::middleware::Next| {
            let user = request.headers()["test-user"].to_str().unwrap().to_owned();
            request.extensions_mut().insert(AuthContext {
                user_id: user,
                org_id: Some("org_rca".to_owned()),
                session_id: String::new(),
                factor_verification_age: None,
            });
            request.extensions_mut().insert(Tenant {
                workspace_id: "ws_rca".to_owned(),
                clerk_org_id: Some("org_rca".to_owned()),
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

/// The task's chat as the user's list shows it: `(isArchived, isArchivedForMe)`,
/// or `None` when it isn't there.
async fn listed(app: &Router, user: &str) -> Option<(bool, bool)> {
    let (status, body) = call(app, user, "GET", "/?filter=following", None).await;
    assert_eq!(status, StatusCode::OK, "{body}");
    let row = body["data"]
        .as_array()
        .unwrap()
        .iter()
        .find(|row| row["entityId"] == "task_rca_")?;
    Some((
        row["isArchived"].as_bool().unwrap(),
        row["isArchivedForMe"].as_bool().unwrap(),
    ))
}

async fn archive(app: &Router, user: &str, archived: bool) -> (StatusCode, Value) {
    let body = json!({ "isArchived": archived });
    call(app, user, "PATCH", &format!("{CHAT}/archive"), Some(body)).await
}

async fn post(app: &Router, user: &str) {
    let body = json!({ "content": "Still open" });
    let (status, answer) = call(app, user, "POST", &format!("{CHAT}/messages"), Some(body)).await;
    assert_eq!(status, StatusCode::CREATED, "{user}: {answer}");
}

#[tokio::test]
async fn a_follower_archives_the_chat_for_themselves_only() {
    let Ok(url) = std::env::var("WELDSUITE_TEST_TENANT_URL") else {
        eprintln!("WELDSUITE_TEST_TENANT_URL is not set; skipping");
        return;
    };
    let db = master_pool(&url, 4).unwrap();
    sqlx::raw_sql(CLEANUP).execute(&db).await.unwrap();
    sqlx::raw_sql(SEED).execute(&db).await.unwrap();
    let app = app(&db);
    let (ann, bob, eve) = ("u_rca_ann", "u_rca_bob", "u_rca_eve");
    let follow = format!("{CHAT}/follow");

    // Nothing to archive before the chat exists.
    let (status, _) = archive(&app, bob, true).await;
    assert_eq!(status, StatusCode::NOT_FOUND);

    for user in [ann, bob] {
        let (status, body) = call(&app, user, "POST", &follow, None).await;
        assert_eq!(status, StatusCode::OK, "{body}");
    }

    // Bob archives it, twice: only his list says so, and both can still post.
    for _ in 0..2 {
        let (status, body) = archive(&app, bob, true).await;
        assert_eq!(status, StatusCode::OK, "{body}");
        assert_eq!(body["data"]["isArchivedForMe"], true);
    }
    assert_eq!(listed(&app, bob).await, Some((false, true)));
    assert_eq!(listed(&app, ann).await, Some((false, false)));
    post(&app, ann).await;
    post(&app, bob).await;
    assert_eq!(listed(&app, bob).await, Some((false, true)));

    // Ann's own archive doesn't touch Bob's, nor does undoing his touch hers.
    assert_eq!(archive(&app, ann, true).await.0, StatusCode::OK);
    assert_eq!(archive(&app, bob, false).await.0, StatusCode::OK);
    assert_eq!(listed(&app, bob).await, Some((false, false)));
    assert_eq!(listed(&app, ann).await, Some((false, true)));

    // Unfollowing forgets it, so following again shows the chat.
    let (status, _) = call(&app, ann, "DELETE", &follow, None).await;
    assert_eq!(status, StatusCode::NO_CONTENT);
    assert_eq!(listed(&app, ann).await, None);
    let (status, _) = call(&app, ann, "POST", &follow, None).await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(listed(&app, ann).await, Some((false, false)));

    // Who may not see the task may not archive its chat, and the body is checked.
    assert_eq!(archive(&app, eve, true).await.0, StatusCode::FORBIDDEN);
    let (status, _) = call(
        &app,
        bob,
        "PATCH",
        &format!("{CHAT}/archive"),
        Some(json!({})),
    )
    .await;
    assert_eq!(status, StatusCode::BAD_REQUEST);

    sqlx::raw_sql(CLEANUP).execute(&db).await.unwrap();
}
