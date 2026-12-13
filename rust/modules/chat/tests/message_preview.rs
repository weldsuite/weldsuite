//! `/api/chat-messages` keeps the channel's denormalised preview
//! (`last_message_preview`, `last_message_at`, what the DM list and the
//! channel list show) in step with its newest message, against the real
//! tenant schema (`WELDSUITE_TEST_TENANT_URL`, built by
//! `scripts/rust-test-db.ts`; the test returns early without it): deleting
//! the newest message falls back to the one before it, editing it shows the
//! new text, deleting an older one leaves the preview alone, and deleting the
//! last one clears it. Ids are fresh, so runs share the database.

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

/// The messages router for `user`, who reads, edits and deletes messages.
fn app(db: &PgPool, user: &str) -> Router {
    let gate = Arc::new(PermissionGate::new(|_| Ok(NoQueries)));
    let resolved = ResolvedPermissions {
        permissions: ["channels:read", "messages:update", "messages:delete"]
            .iter()
            .map(|p| (*p).to_owned())
            .collect(),
        ..ResolvedPermissions::default()
    };
    let db = db.clone();
    let user = user.to_owned();
    Router::new()
        .nest(
            "/api/chat-messages",
            weldsuite_chat::messages(state(), &gate),
        )
        .layer(axum::middleware::from_fn(
            move |mut request: axum::extract::Request, next: axum::middleware::Next| {
                request.extensions_mut().insert(AuthContext {
                    user_id: user.clone(),
                    org_id: Some("org_preview".to_owned()),
                    session_id: "sess_preview".to_owned(),
                    factor_verification_age: None,
                });
                request.extensions_mut().insert(Tenant {
                    workspace_id: "ws_preview_test".to_owned(),
                    clerk_org_id: Some("org_preview".to_owned()),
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

/// Everything this test writes, so no row of it outlives the run.
const CLEANUP: &str = "
    delete from chat_messages where author_id like 'u\\_preview%';
    delete from chat_channels where name = 'preview_test';
";

/// A public channel with no preview yet; `shows` sets it.
async fn channel(db: &PgPool) -> String {
    let id = generate_id("chch");
    sqlx::query(
        "insert into chat_channels (id, name, slug, type) values ($1, 'preview_test', $1, 'public')",
    )
    .bind(&id)
    .execute(db)
    .await
    .unwrap();
    id
}

/// Points the channel's preview at `message`, as posting it does: its text,
/// and `last_message_at` at its `created_at`. Stamping the channel with its
/// own `now()` would put it a few milliseconds off the message.
async fn shows(db: &PgPool, channel: &str, message: &str) {
    sqlx::query(
        "update chat_channels c \
         set last_message_preview = m.content, last_message_at = m.created_at \
         from chat_messages m where c.id = $1 and m.id = $2",
    )
    .bind(channel)
    .bind(message)
    .execute(db)
    .await
    .unwrap();
}

/// A message by `author`, posted `minutes_ago`.
async fn message(
    db: &PgPool,
    channel: &str,
    author: &str,
    content: &str,
    minutes_ago: i32,
) -> String {
    let id = generate_id("chm");
    sqlx::query(
        "insert into chat_messages (id, channel_id, author_id, author_name, content, created_at, updated_at) \
         values ($1, $2, $3, 'Author', $4, \
                 (now() at time zone 'utc') - make_interval(mins => $5), \
                 (now() at time zone 'utc') - make_interval(mins => $5))",
    )
    .bind(&id)
    .bind(channel)
    .bind(author)
    .bind(content)
    .bind(minutes_ago)
    .execute(db)
    .await
    .unwrap();
    id
}

/// The channel's preview, and whether its `last_message_at` is that of `message`.
async fn preview(db: &PgPool, channel: &str, message: &str) -> (Option<String>, bool) {
    sqlx::query_as::<_, (Option<String>, bool)>(
        "select c.last_message_preview, \
                coalesce(c.last_message_at = (select created_at from chat_messages where id = $2), false) \
         from chat_channels c where c.id = $1",
    )
    .bind(channel)
    .bind(message)
    .fetch_one(db)
    .await
    .unwrap()
}

#[tokio::test]
async fn edits_and_deletes_keep_the_channel_preview_current() {
    let Ok(url) = std::env::var("WELDSUITE_TEST_TENANT_URL") else {
        eprintln!("WELDSUITE_TEST_TENANT_URL is not set; skipping");
        return;
    };
    let db = master_pool(&url, 4).unwrap();
    sqlx::raw_sql(CLEANUP).execute(&db).await.unwrap();
    let user = generate_id("u_preview");
    let app = app(&db, &user);
    scenario(&db, &app, &user).await;
    sqlx::raw_sql(CLEANUP).execute(&db).await.unwrap();
}

async fn scenario(db: &PgPool, app: &Router, user: &str) {
    let channel = channel(db).await;
    let oldest = message(db, &channel, user, "oldest", 3).await;
    let older = message(db, &channel, user, "older", 2).await;
    let newest = message(db, &channel, user, "newest", 1).await;
    shows(db, &channel, &newest).await;

    // An older message going leaves the preview on the newest.
    let (status, body) = call(app, "DELETE", &format!("/api/chat-messages/{oldest}"), None).await;
    assert_eq!(status, StatusCode::NO_CONTENT, "{body}");
    assert_eq!(
        preview(db, &channel, &newest).await,
        (Some("newest".to_owned()), true)
    );

    // The newest going falls back to the one before it.
    let (status, body) = call(app, "DELETE", &format!("/api/chat-messages/{newest}"), None).await;
    assert_eq!(status, StatusCode::NO_CONTENT, "{body}");
    assert_eq!(
        preview(db, &channel, &older).await,
        (Some("older".to_owned()), true)
    );

    // Editing what is now the newest shows its new text.
    let (status, body) = call(
        app,
        "PATCH",
        &format!("/api/chat-messages/{older}"),
        Some(&json!({ "content": "older, edited" })),
    )
    .await;
    assert_eq!(status, StatusCode::OK, "{body}");
    assert_eq!(
        preview(db, &channel, &older).await,
        (Some("older, edited".to_owned()), true)
    );

    // The last one going clears it.
    let (status, body) = call(app, "DELETE", &format!("/api/chat-messages/{older}"), None).await;
    assert_eq!(status, StatusCode::NO_CONTENT, "{body}");
    assert_eq!(preview(db, &channel, &older).await.0, None);

    // A forward without a comment previews as the forward does when posted.
    let channel = self::channel(db).await;
    let forward = forwarded(db, &channel, user, "the original", 2).await;
    let after = message(db, &channel, user, "after", 1).await;
    shows(db, &channel, &after).await;
    let (status, body) = call(app, "DELETE", &format!("/api/chat-messages/{after}"), None).await;
    assert_eq!(status, StatusCode::NO_CONTENT, "{body}");
    assert_eq!(
        preview(db, &channel, &forward).await,
        (Some("Forwarded: the original".to_owned()), true)
    );
}

/// A forward of a message reading `original`, with no comment, posted `minutes_ago`.
async fn forwarded(
    db: &PgPool,
    channel: &str,
    author: &str,
    original: &str,
    minutes_ago: i32,
) -> String {
    let id = generate_id("chm");
    sqlx::query(
        "insert into chat_messages (id, channel_id, author_id, author_name, content, forwarded_from, created_at, updated_at) \
         values ($1, $2, $3, 'Author', '', $4, \
                 (now() at time zone 'utc') - make_interval(mins => $5), \
                 (now() at time zone 'utc') - make_interval(mins => $5))",
    )
    .bind(&id)
    .bind(channel)
    .bind(author)
    .bind(json!({ "content": original }))
    .bind(minutes_ago)
    .execute(db)
    .await
    .unwrap();
    id
}
