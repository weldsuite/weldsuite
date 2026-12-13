//! `/api/chat-bookmarks` as the server mounts it (the chat router, with the
//! gate and the session, tenant and permission layers of a request) against
//! the real tenant schema (`WELDSUITE_TEST_TENANT_URL`, built by
//! `scripts/rust-test-db.ts`; the test returns early without it): a bookmark
//! is made only on a message the caller may read, in its own channel, and a
//! bookmark into a channel the caller cannot read shows no message. Ids are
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
use http::{Request, StatusCode, header};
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

/// The bookmarks router for `user`, who reads and writes messages.
fn app(db: &PgPool, user: &str) -> Router {
    let gate = Arc::new(PermissionGate::new(|_| Ok(NoQueries)));
    let resolved = ResolvedPermissions {
        permissions: ["messages:read", "messages:create", "channels:read"]
            .iter()
            .map(|p| (*p).to_owned())
            .collect(),
        ..ResolvedPermissions::default()
    };
    let db = db.clone();
    let user = user.to_owned();
    Router::new()
        .nest(
            "/api/chat-bookmarks",
            weldsuite_chat::bookmarks(state(), &gate),
        )
        .layer(axum::middleware::from_fn(
            move |mut request: axum::extract::Request, next: axum::middleware::Next| {
                request.extensions_mut().insert(AuthContext {
                    user_id: user.clone(),
                    org_id: Some("org_bookmarks".to_owned()),
                    session_id: "sess_bookmarks".to_owned(),
                    factor_verification_age: None,
                });
                request.extensions_mut().insert(Tenant {
                    workspace_id: "ws_bookmarks_test".to_owned(),
                    clerk_org_id: Some("org_bookmarks".to_owned()),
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

async fn call(app: &Router, method: &str, path: &str, body: Option<&Value>) -> (StatusCode, Value) {
    let mut request = Request::builder().method(method).uri(path);
    let body = match body {
        Some(body) => {
            request = request.header(header::CONTENT_TYPE, "application/json");
            Body::from(body.to_string())
        }
        None => Body::empty(),
    };
    let response = app
        .clone()
        .oneshot(request.body(body).unwrap())
        .await
        .unwrap();
    let status = response.status();
    let bytes = to_bytes(response.into_body(), usize::MAX).await.unwrap();
    (
        status,
        serde_json::from_slice(&bytes).unwrap_or(Value::Null),
    )
}

/// Everything this test writes, so no row of it outlives the run (other
/// suites clear `chat_messages` on the shared database, and a bookmark
/// left pointing at a message would block them).
const CLEANUP: &str = "
    delete from chat_bookmarks where user_id like 'u\\_bookmarks%'
        or message_id in (select id from chat_messages where author_id = 'u_bookmarks_author');
    delete from chat_messages where author_id = 'u_bookmarks_author';
    delete from chat_channels where name = 'bookmarks_test';
";

async fn channel(db: &PgPool, kind: &str) -> String {
    let id = generate_id("chch");
    sqlx::query(
        "insert into chat_channels (id, name, slug, type) values ($1, 'bookmarks_test', $1, $2)",
    )
    .bind(&id)
    .bind(kind)
    .execute(db)
    .await
    .unwrap();
    id
}

async fn message(db: &PgPool, channel: &str, content: &str) -> String {
    let id = generate_id("chm");
    sqlx::query(
        "insert into chat_messages (id, channel_id, author_id, author_name, content) \
         values ($1, $2, 'u_bookmarks_author', 'Author', $3)",
    )
    .bind(&id)
    .bind(channel)
    .bind(content)
    .execute(db)
    .await
    .unwrap();
    id
}

#[tokio::test]
async fn bookmarks_only_show_messages_the_caller_may_read() {
    let Ok(url) = std::env::var("WELDSUITE_TEST_TENANT_URL") else {
        eprintln!("WELDSUITE_TEST_TENANT_URL is not set; skipping");
        return;
    };
    let db = master_pool(&url, 4).unwrap();
    sqlx::raw_sql(CLEANUP).execute(&db).await.unwrap();
    let user = generate_id("u_bookmarks");
    let app = app(&db, &user);
    scenario(&db, &app, &user).await;
    sqlx::raw_sql(CLEANUP).execute(&db).await.unwrap();
}

async fn scenario(db: &PgPool, app: &Router, user: &str) {
    let public = channel(db, "public").await;
    let private = channel(db, "private").await;
    let open = message(db, &public, "hello all").await;
    let secret = message(db, &private, "the secret").await;

    // A message in a channel the caller is not in, under either channel id.
    for channel_id in [&private, &public] {
        let (status, body) = call(
            app,
            "POST",
            "/api/chat-bookmarks",
            Some(&json!({ "messageId": secret, "channelId": channel_id })),
        )
        .await;
        assert_eq!(status, StatusCode::NOT_FOUND, "{body}");
    }
    let (status, body) = call(
        app,
        "POST",
        "/api/chat-bookmarks",
        Some(&json!({ "messageId": open, "channelId": public })),
    )
    .await;
    assert_eq!(status, StatusCode::CREATED, "{body}");

    // A bookmark into the private channel that is already there (made
    // before, or the caller has since left): listed without the message.
    let stale = generate_id("cbk");
    sqlx::query(
        "insert into chat_bookmarks (id, user_id, message_id, channel_id) values ($1, $2, $3, $4)",
    )
    .bind(&stale)
    .bind(user)
    .bind(&secret)
    .bind(&private)
    .execute(db)
    .await
    .unwrap();

    let (status, body) = call(app, "GET", "/api/chat-bookmarks?limit=50", None).await;
    assert_eq!(status, StatusCode::OK, "{body}");
    let rows = body["data"].as_array().unwrap();
    assert_eq!(rows.len(), 2, "{body}");
    for row in rows {
        if row["id"] == stale.as_str() {
            assert!(row["messageContent"].is_null(), "{row}");
            assert!(row["channelName"].is_null(), "{row}");
        } else {
            assert_eq!(row["messageContent"], "hello all", "{row}");
        }
    }
    let (status, body) = call(app, "GET", &format!("/api/chat-bookmarks/{stale}"), None).await;
    assert_eq!(status, StatusCode::OK, "{body}");
    assert!(body["data"]["messageContent"].is_null(), "{body}");
    assert!(!body.to_string().contains("the secret"), "{body}");
}
