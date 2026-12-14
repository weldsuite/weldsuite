//! The lists' `unreadCount` (`/api/channels`, `/api/chat-dm`) as the server
//! mounts them, against the real tenant schema (`WELDSUITE_TEST_TENANT_URL`,
//! built by `scripts/rust-test-db.ts`; the test returns early without it):
//! the live top-level messages from others after the caller's read marker
//! count; the caller's own, thread replies, deleted messages, system notices
//! and messages before the marker don't; without a marker every message
//! counts, up to 100; a channel the caller isn't in counts none. Ids are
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
use serde_json::Value;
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

/// The channels' name, which the list's search finds them by.
const NAME: &str = "unread_count_test";
/// The other person, who writes the messages.
const OTHER: &str = "u_unread_count_other";
/// The caller's read marker in the first channel.
const MARKER: &str = "2026-01-01 12:30:00";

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

/// The channels and DM routers for `user`, who reads channels and messages.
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
        .nest("/api/chat-dm", weldsuite_chat::dm(state(), &gate))
        .layer(axum::middleware::from_fn(
            move |mut request: axum::extract::Request, next: axum::middleware::Next| {
                request.extensions_mut().insert(AuthContext {
                    user_id: user.clone(),
                    org_id: Some("org_unread_count".to_owned()),
                    session_id: "sess_unread_count".to_owned(),
                    factor_verification_age: None,
                });
                request.extensions_mut().insert(Tenant {
                    workspace_id: "ws_unread_count_test".to_owned(),
                    clerk_org_id: Some("org_unread_count".to_owned()),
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

async fn get(app: &Router, path: &str) -> (StatusCode, Value) {
    let request = Request::builder()
        .method("GET")
        .uri(path)
        .body(Body::empty())
        .unwrap();
    let response = app.clone().oneshot(request).await.unwrap();
    let status = response.status();
    let bytes = to_bytes(response.into_body(), usize::MAX).await.unwrap();
    (
        status,
        serde_json::from_slice(&bytes).unwrap_or(Value::Null),
    )
}

/// Everything this test writes, so no row of it outlives the run.
const CLEANUP: &str = "
    delete from chat_messages where channel_id in (select id from chat_channels where name = 'unread_count_test');
    delete from chat_channel_members where channel_id in (select id from chat_channels where name = 'unread_count_test');
    delete from chat_channels where name = 'unread_count_test';
";

async fn channel(db: &PgPool, kind: &str) -> String {
    let id = generate_id("chch");
    sqlx::query("insert into chat_channels (id, name, slug, type) values ($1, $2, $1, $3)")
        .bind(&id)
        .bind(NAME)
        .bind(kind)
        .execute(db)
        .await
        .unwrap();
    id
}

/// `user` in `channel`, with the read marker at `read_at` (none for `None`).
async fn member(db: &PgPool, channel: &str, user: &str, read_at: Option<&str>) {
    sqlx::query(
        "insert into chat_channel_members (id, channel_id, user_id, last_read_at) \
         values ($1, $2, $3, $4::timestamp)",
    )
    .bind(generate_id("chcm"))
    .bind(channel)
    .bind(user)
    .bind(read_at)
    .execute(db)
    .await
    .unwrap();
}

/// A message in `channel` by `author`, `minutes` after the marker.
struct Message<'a> {
    channel: &'a str,
    author: &'a str,
    minutes: i32,
    kind: &'a str,
    parent: Option<&'a str>,
    deleted: bool,
}

impl<'a> Message<'a> {
    fn new(channel: &'a str, author: &'a str, minutes: i32) -> Self {
        Self {
            channel,
            author,
            minutes,
            kind: "message",
            parent: None,
            deleted: false,
        }
    }

    async fn insert(&self, db: &PgPool) -> String {
        let id = generate_id("chm");
        sqlx::query(
            "insert into chat_messages \
               (id, channel_id, author_id, author_name, content, type, parent_id, created_at, deleted_at) \
             values ($1, $2, $3, 'Someone', 'hello', $4, $5, \
               $6::timestamp + make_interval(mins => $7), \
               case when $8 then $6::timestamp + make_interval(mins => $7) end)",
        )
        .bind(&id)
        .bind(self.channel)
        .bind(self.author)
        .bind(self.kind)
        .bind(self.parent)
        .bind(MARKER)
        .bind(self.minutes)
        .bind(self.deleted)
        .execute(db)
        .await
        .unwrap();
        id
    }
}

/// The `unreadCount` of each row of `body`'s `data`, by id.
fn counts(body: &Value) -> HashMap<String, Value> {
    body["data"]
        .as_array()
        .unwrap()
        .iter()
        .map(|row| {
            (
                row["id"].as_str().unwrap().to_owned(),
                row["unreadCount"].clone(),
            )
        })
        .collect()
}

#[tokio::test]
async fn lists_count_unread_messages_from_others() {
    let Ok(url) = std::env::var("WELDSUITE_TEST_TENANT_URL") else {
        eprintln!("WELDSUITE_TEST_TENANT_URL is not set; skipping");
        return;
    };
    let db = master_pool(&url, 4).unwrap();
    sqlx::raw_sql(CLEANUP).execute(&db).await.unwrap();
    let user = generate_id("u_unread_count");
    let app = app(&db, &user);
    scenario(&db, &app, &user).await;
    sqlx::raw_sql(CLEANUP).execute(&db).await.unwrap();
}

async fn scenario(db: &PgPool, app: &Router, user: &str) {
    // Read up to the marker: two messages from the other person count.
    let read = channel(db, "public").await;
    member(db, &read, user, Some(MARKER)).await;
    member(db, &read, OTHER, None).await;
    Message::new(&read, OTHER, -1).insert(db).await;
    let first = Message::new(&read, OTHER, 1).insert(db).await;
    Message::new(&read, OTHER, 2).insert(db).await;
    Message::new(&read, user, 3).insert(db).await;
    Message {
        parent: Some(&first),
        ..Message::new(&read, OTHER, 4)
    }
    .insert(db)
    .await;
    Message {
        deleted: true,
        ..Message::new(&read, OTHER, 5)
    }
    .insert(db)
    .await;
    Message {
        kind: "system",
        ..Message::new(&read, OTHER, 6)
    }
    .insert(db)
    .await;

    // Never read, with more messages than the lists count.
    let never = channel(db, "public").await;
    member(db, &never, user, None).await;
    for minutes in 0..105 {
        Message::new(&never, OTHER, minutes).insert(db).await;
    }

    // A public channel the caller isn't in.
    let outside = channel(db, "public").await;
    Message::new(&outside, OTHER, 1).insert(db).await;

    let (status, body) = get(app, &format!("/api/channels?search={NAME}&limit=100")).await;
    assert_eq!(status, StatusCode::OK, "{body}");
    let channels = counts(&body);
    assert_eq!(channels[&read], 2, "{body}");
    assert_eq!(channels[&never], 100, "{body}");
    assert_eq!(channels[&outside], 0, "{body}");

    // A DM, never read: every message from the other person.
    let dm = channel(db, "dm").await;
    member(db, &dm, user, None).await;
    member(db, &dm, OTHER, None).await;
    for minutes in 0..3 {
        Message::new(&dm, OTHER, minutes).insert(db).await;
    }
    Message::new(&dm, user, 4).insert(db).await;

    let (status, body) = get(app, "/api/chat-dm").await;
    assert_eq!(status, StatusCode::OK, "{body}");
    assert_eq!(counts(&body)[&dm], 3, "{body}");
}
