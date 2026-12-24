//! Posting (`POST /api/chat-messages`) honours each member's mute and
//! notification level, against the real tenant schema
//! (`WELDSUITE_TEST_TENANT_URL`, built by `scripts/rust-test-db.ts`; the test
//! returns early without it): a mention, a DM and a thread reply notify a
//! member at `all`, only the mention at `mentions`, and nothing at `none` or
//! when muted, the unread-mention counter included. Ids are fresh, so runs
//! share the database.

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

/// The channels and messages routers for `user`, a member: the role holds
/// `channels:read` and `channels:create`, and no `channels:update`.
fn app(db: &PgPool, user: &str) -> Router {
    let gate = Arc::new(PermissionGate::new(|_| Ok(NoQueries)));
    let resolved = ResolvedPermissions {
        permissions: ["channels:read", "channels:create"]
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
            "/api/chat-messages",
            weldsuite_chat::messages(state(), &gate),
        )
        .layer(axum::middleware::from_fn(
            move |mut request: axum::extract::Request, next: axum::middleware::Next| {
                request.extensions_mut().insert(AuthContext {
                    user_id: user.clone(),
                    org_id: Some("org_notify_level".to_owned()),
                    session_id: "sess_notify_level".to_owned(),
                    factor_verification_age: None,
                });
                request.extensions_mut().insert(Tenant {
                    workspace_id: "ws_notify_level_test".to_owned(),
                    clerk_org_id: Some("org_notify_level".to_owned()),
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

/// One member per setting, in the order the assertions list them.
struct People {
    all: String,
    mentions: String,
    none: String,
    muted: String,
}

impl People {
    fn new() -> Self {
        let person = || generate_id("u_nl");
        Self {
            all: person(),
            mentions: person(),
            none: person(),
            muted: person(),
        }
    }

    fn settings(&self) -> [(&str, bool, &str); 4] {
        [
            (&self.all, false, "all"),
            (&self.mentions, false, "mentions"),
            (&self.none, false, "none"),
            (&self.muted, true, "all"),
        ]
    }
}

async fn member(db: &PgPool, channel: &str, user: &str, muted: bool, level: &str) {
    sqlx::query(
        "insert into chat_channel_members (id, channel_id, user_id, is_muted, notification_preference) \
         values ($1, $2, $3, $4, $5)",
    )
    .bind(generate_id("chcm"))
    .bind(channel)
    .bind(user)
    .bind(muted)
    .bind(level)
    .execute(db)
    .await
    .unwrap();
}

/// A channel of `kind` with `author` and one member per setting.
async fn channel(db: &PgPool, kind: &str, author: &str, people: &People) -> String {
    let id = generate_id("chch");
    sqlx::query(
        "insert into chat_channels (id, name, slug, type) values ($1, 'notify_level_test', $1, $2)",
    )
    .bind(&id)
    .bind(kind)
    .execute(db)
    .await
    .unwrap();
    member(db, &id, author, false, "all").await;
    for (user, muted, level) in people.settings() {
        member(db, &id, user, muted, level).await;
    }
    id
}

/// How many notifications each person has, in `People::settings`' order.
async fn notified(db: &PgPool, people: &People) -> Vec<i64> {
    let mut counts = Vec::new();
    for (user, _, _) in people.settings() {
        let count: i64 =
            sqlx::query_scalar("select count(*) from notifications where user_id = $1")
                .bind(user)
                .fetch_one(db)
                .await
                .unwrap();
        counts.push(count);
    }
    counts
}

async fn post(app: &Router, body: &Value) -> String {
    let (status, answer) = call(app, "POST", "/api/chat-messages", Some(body)).await;
    assert_eq!(status, StatusCode::CREATED, "{answer}");
    answer["data"]["id"].as_str().unwrap().to_owned()
}

#[tokio::test]
async fn posting_honours_mute_and_level() {
    let Ok(url) = std::env::var("WELDSUITE_TEST_TENANT_URL") else {
        eprintln!("WELDSUITE_TEST_TENANT_URL is not set; skipping");
        return;
    };
    let db = master_pool(&url, 4).unwrap();
    let author = generate_id("u_nl");
    let app = app(&db, &author);
    let mut channels = Vec::new();

    // Mentioned by name: `all` and `mentions` hear it, and only their
    // unread-mention counters go up.
    let people = People::new();
    let id = channel(&db, "private", &author, &people).await;
    let everyone: Vec<&str> = people.settings().iter().map(|(user, _, _)| *user).collect();
    post(
        &app,
        &json!({ "channelId": id, "content": "hello all", "mentions": everyone }),
    )
    .await;
    assert_eq!(notified(&db, &people).await, [1, 1, 0, 0]);
    let mut counters = Vec::new();
    for user in &everyone {
        let count: i32 = sqlx::query_scalar(
            "select unread_mention_count from chat_channel_members \
             where channel_id = $1 and user_id = $2",
        )
        .bind(&id)
        .bind(user)
        .fetch_one(&db)
        .await
        .unwrap();
        counters.push(count);
    }
    assert_eq!(counters, [1, 1, 0, 0]);
    // Without a mention, a channel message notifies nobody, `all` included.
    post(&app, &json!({ "channelId": id, "content": "no names" })).await;
    assert_eq!(notified(&db, &people).await, [1, 1, 0, 0]);
    channels.push((id, people));

    // A DM: `all` only.
    let people = People::new();
    let id = channel(&db, "dm", &author, &people).await;
    post(&app, &json!({ "channelId": id, "content": "hello" })).await;
    assert_eq!(notified(&db, &people).await, [1, 0, 0, 0]);
    channels.push((id, people));

    // A reply in a thread all four take part in: `all` only.
    let people = People::new();
    let id = channel(&db, "private", &author, &people).await;
    let parent = post(&app, &json!({ "channelId": id, "content": "a thread" })).await;
    let participants: Vec<&str> = people.settings().iter().map(|(user, _, _)| *user).collect();
    sqlx::query("update chat_messages set thread_participant_ids = $2 where id = $1")
        .bind(&parent)
        .bind(json!(participants))
        .execute(&db)
        .await
        .unwrap();
    post(
        &app,
        &json!({ "channelId": id, "content": "a reply", "parentId": parent }),
    )
    .await;
    assert_eq!(notified(&db, &people).await, [1, 0, 0, 0]);
    channels.push((id, people));

    for (id, people) in channels {
        for (user, _, _) in people.settings() {
            sqlx::query("delete from notifications where user_id = $1")
                .bind(user)
                .execute(&db)
                .await
                .unwrap();
        }
        for sql in [
            "delete from chat_messages where channel_id = $1",
            "delete from chat_channel_members where channel_id = $1",
            "delete from chat_channels where id = $1",
        ] {
            sqlx::query(sql).bind(&id).execute(&db).await.unwrap();
        }
    }
}

/// Muting a channel changes the caller's own membership, so a member may, and
/// only their own row changes.
#[tokio::test]
async fn a_member_mutes_a_channel_for_themselves() {
    let Ok(url) = std::env::var("WELDSUITE_TEST_TENANT_URL") else {
        eprintln!("WELDSUITE_TEST_TENANT_URL is not set; skipping");
        return;
    };
    let db = master_pool(&url, 2).unwrap();
    let caller = generate_id("u_nl");
    let app = app(&db, &caller);
    let people = People::new();
    let id = channel(&db, "public", &caller, &people).await;
    let me = format!("/api/channels/{id}/me");

    for muted in [true, false] {
        let (status, answer) = call(&app, "PATCH", &me, Some(&json!({ "isMuted": muted }))).await;
        assert_eq!(status, StatusCode::OK, "{answer}");
        for (user, expected) in [
            (&caller, muted),
            (&people.all, false),
            (&people.muted, true),
        ] {
            let stored: bool = sqlx::query_scalar(
                "select is_muted from chat_channel_members where channel_id = $1 and user_id = $2",
            )
            .bind(&id)
            .bind(user)
            .fetch_one(&db)
            .await
            .unwrap();
            assert_eq!(stored, expected);
        }
    }

    // The channel itself still needs `channels:update`, and someone who is
    // not in it has no membership to change.
    let channel_path = format!("/api/channels/{id}");
    let rename = json!({ "name": "renamed" });
    let (status, _) = call(&app, "PATCH", &channel_path, Some(&rename)).await;
    assert_eq!(status, StatusCode::FORBIDDEN);
    let outsider = self::app(&db, &generate_id("u_nl"));
    let (status, _) = call(&outsider, "PATCH", &me, Some(&json!({ "isMuted": true }))).await;
    assert_eq!(status, StatusCode::NOT_FOUND);

    for sql in [
        "delete from chat_channel_members where channel_id = $1",
        "delete from chat_channels where id = $1",
    ] {
        sqlx::query(sql).bind(&id).execute(&db).await.unwrap();
    }
}
