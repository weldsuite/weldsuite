//! Reading a chat reads its Activity items (`POST /api/channels/:id/read`),
//! against the real tenant schema (`WELDSUITE_TEST_TENANT_URL`, built by
//! `scripts/rust-test-db.ts`; the test returns early without it): opening a
//! channel reads its own mentions and missed calls, a thread's stay until that
//! thread is read, and other channels' and other people's items stay. Ids are
//! fresh, so runs share the database.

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
use weldsuite_db::{Tenant, WorkspaceRestrictions, master_pool};
use weldsuite_events::{EntityEventPublisher, TaskTracker};
use weldsuite_kit::generate_id;
use weldsuite_permissions::{
    MemberRow, PermissionGate, PermissionQueries, Permissions, ResolvedPermissions,
};

/// The channels' name, which the cleanup finds them by.
const NAME: &str = "activity_read_test";
/// The other person, who writes the messages.
const OTHER: &str = "u_activity_read_other";

struct NoQueries;

impl PermissionQueries for NoQueries {
    type Error = String;

    fn get_member(
        &self,
        _user_id: &str,
    ) -> impl Future<Output = Result<Option<MemberRow>, Self::Error>> + Send {
        std::future::ready(Ok(None))
    }

    fn get_role_permissions(
        &self,
        _role_id: &str,
    ) -> impl Future<Output = Result<Option<Vec<String>>, Self::Error>> + Send {
        std::future::ready(Ok(None))
    }

    fn get_team_permissions(
        &self,
        _member_id: &str,
    ) -> impl Future<Output = Result<Vec<Vec<String>>, Self::Error>> + Send {
        std::future::ready(Ok(Vec::new()))
    }
}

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

/// The channels and activity routers for `user`, who reads channels and messages.
fn app(db: &PgPool, user: &str) -> Router {
    let gate = Arc::new(PermissionGate::new(|_| Ok(NoQueries)));
    let resolved = ResolvedPermissions {
        permissions: ["channels:read", "messages:read"]
            .iter()
            .map(|p| (*p).to_owned())
            .collect(),
        ..ResolvedPermissions::default()
    };
    let db = db.clone();
    let user = user.to_owned();
    Router::new()
        .nest("/api/channels", weldsuite_chat::channels(state(), &gate))
        .nest(
            "/api/chat-activity",
            weldsuite_chat::activity(state(), &gate),
        )
        .layer(axum::middleware::from_fn(
            move |mut request: axum::extract::Request, next: axum::middleware::Next| {
                request.extensions_mut().insert(AuthContext {
                    user_id: user.clone(),
                    org_id: Some("org_activity_read".to_owned()),
                    session_id: "sess_activity_read".to_owned(),
                    factor_verification_age: None,
                });
                request.extensions_mut().insert(Tenant {
                    workspace_id: "ws_activity_read_test".to_owned(),
                    clerk_org_id: Some("org_activity_read".to_owned()),
                    db: db.clone(),
                    suspended: false,
                    restrictions: WorkspaceRestrictions::default(),
                });
                request.extensions_mut().insert(Permissions::new(
                    resolved.clone(),
                    None,
                    false,
                    user.clone(),
                ));
                next.run(request)
            },
        ))
}

async fn send(app: &Router, method: &str, path: &str, body: &Value) -> (StatusCode, Value) {
    let request = Request::builder()
        .method(method)
        .uri(path)
        .header("content-type", "application/json")
        .body(Body::from(body.to_string()))
        .unwrap();
    let response = app.clone().oneshot(request).await.unwrap();
    let status = response.status();
    let bytes = to_bytes(response.into_body(), usize::MAX).await.unwrap();
    (
        status,
        serde_json::from_slice(&bytes).unwrap_or(Value::Null),
    )
}

async fn read(app: &Router, channel: &str, body: Value) {
    let (status, answer) = send(app, "POST", &format!("/api/channels/{channel}/read"), &body).await;
    assert_eq!(status, StatusCode::OK, "{answer}");
}

/// The Activity badge.
async fn unread(app: &Router) -> i64 {
    let (status, body) = send(app, "GET", "/api/chat-activity/unread-count", &Value::Null).await;
    assert_eq!(status, StatusCode::OK, "{body}");
    body["data"]["count"].as_i64().unwrap()
}

/// Everything this test writes, so no row of it outlives the run.
const CLEANUP: &str = "
    delete from notifications where actor_id = 'u_activity_read_other';
    delete from chat_calls where channel_id in (select id from chat_channels where name = 'activity_read_test');
    delete from chat_message_reads where channel_id in (select id from chat_channels where name = 'activity_read_test');
    delete from chat_messages where channel_id in (select id from chat_channels where name = 'activity_read_test');
    delete from chat_channel_members where channel_id in (select id from chat_channels where name = 'activity_read_test');
    delete from chat_channels where name = 'activity_read_test';
";

async fn channel(db: &PgPool, user: &str) -> String {
    let id = generate_id("chch");
    sqlx::query("insert into chat_channels (id, name, slug, type) values ($1, $2, $1, 'public')")
        .bind(&id)
        .bind(NAME)
        .execute(db)
        .await
        .unwrap();
    sqlx::query("insert into chat_channel_members (id, channel_id, user_id) values ($1, $2, $3)")
        .bind(generate_id("chcm"))
        .bind(&id)
        .bind(user)
        .execute(db)
        .await
        .unwrap();
    id
}

async fn message(db: &PgPool, channel: &str, parent: Option<&str>) -> String {
    let id = generate_id("chm");
    sqlx::query(
        "insert into chat_messages (id, channel_id, author_id, author_name, content, parent_id) \
         values ($1, $2, $3, 'Someone', 'hello', $4)",
    )
    .bind(&id)
    .bind(channel)
    .bind(OTHER)
    .bind(parent)
    .execute(db)
    .await
    .unwrap();
    id
}

/// An Activity item for `user`, stored as `create_and_deliver` stores it.
async fn activity(db: &PgPool, user: &str, kind: &str, entity: (&str, &str)) {
    sqlx::query(
        "insert into notifications \
           (id, user_id, title, category, notification_type, entity_type, entity_id, actor_id) \
         values ($1, $2, 'Someone', 'weldchat', $3, $4, $5, $6)",
    )
    .bind(generate_id("ntf"))
    .bind(user)
    .bind(kind)
    .bind(entity.0)
    .bind(entity.1)
    .bind(OTHER)
    .execute(db)
    .await
    .unwrap();
}

#[tokio::test]
async fn reading_a_chat_reads_its_activity() {
    let Ok(url) = std::env::var("WELDSUITE_TEST_TENANT_URL") else {
        eprintln!("WELDSUITE_TEST_TENANT_URL is not set; skipping");
        return;
    };
    let db = master_pool(&url, 4).unwrap();
    sqlx::raw_sql(CLEANUP).execute(&db).await.unwrap();
    scenario(&db).await;
    sqlx::raw_sql(CLEANUP).execute(&db).await.unwrap();
}

async fn scenario(db: &PgPool) {
    let user = generate_id("u_act_read");
    let colleague = generate_id("u_act_read");
    let mine = app(db, &user);
    let theirs = app(db, &colleague);

    let opened = channel(db, &user).await;
    let other = channel(db, &user).await;
    let mention = message(db, &opened, None).await;
    let reply = message(db, &opened, Some(&mention)).await;
    let second = message(db, &opened, None).await;
    let second_reply = message(db, &opened, Some(&second)).await;
    let elsewhere = message(db, &other, None).await;
    let call = generate_id("chcall");
    sqlx::query(
        "insert into chat_calls (id, channel_id, initiator_id, initiator_name) values ($1, $2, $3, 'Someone')",
    )
    .bind(&call)
    .bind(&opened)
    .bind(OTHER)
    .execute(db)
    .await
    .unwrap();

    activity(db, &user, "chat_mention", ("chat_message", &mention)).await;
    activity(db, &user, "chat_missed_call", ("chat_call", &call)).await;
    activity(db, &user, "chat_thread_reply", ("chat_message", &reply)).await;
    activity(db, &user, "chat_mention", ("chat_message", &second_reply)).await;
    activity(db, &user, "chat_mention", ("chat_message", &elsewhere)).await;
    activity(db, &colleague, "chat_mention", ("chat_message", &mention)).await;
    assert_eq!(unread(&mine).await, 5);

    // Opening the channel: its mention and its missed call are read.
    read(&mine, &opened, json!({})).await;
    assert_eq!(unread(&mine).await, 3);
    assert_eq!(unread(&theirs).await, 1);

    // Opening one thread reads that thread's, and only that.
    read(&mine, &opened, json!({ "threadParentMessageId": mention })).await;
    assert_eq!(unread(&mine).await, 2);
    // A thread named under another channel reads nothing.
    read(&mine, &other, json!({ "threadParentMessageId": second })).await;
    assert_eq!(unread(&mine).await, 2);
    read(&mine, &opened, json!({ "threadParentMessageId": second })).await;
    assert_eq!(unread(&mine).await, 1);

    read(&mine, &other, json!({})).await;
    assert_eq!(unread(&mine).await, 0);

    // A thread id that isn't text is refused.
    let path = format!("/api/channels/{opened}/read");
    let (status, _) = send(&mine, "POST", &path, &json!({ "threadParentMessageId": 1 })).await;
    assert_eq!(status, StatusCode::BAD_REQUEST);
}
