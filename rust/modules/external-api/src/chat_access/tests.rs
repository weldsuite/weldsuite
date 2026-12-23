//! WeldChat's objects over `/v1` against the real tenant schema (built from
//! the journaled migrations by `scripts/rust-test-db.ts`): a person reads and
//! changes what WeldChat lets them, and a workspace key reaches the public
//! channels.
//!
//! Runs when `WELDSUITE_TEST_TENANT_URL` is set; otherwise it returns early.
//! The tenant database is shared with other crates' tests, so every row here
//! hangs off a `_ca_` channel or user and is removed before and after.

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

use crate::{ExternalApiState, MailBindings};

const CLEANUP: &str = "
    delete from chat_bookmarks where user_id like 'u\\_ca\\_%';
    delete from chat_drafts where user_id like 'u\\_ca\\_%';
    delete from chat_messages where channel_id like 'ch\\_ca\\_%';
    delete from chat_channel_members where user_id like 'u\\_ca\\_%' or channel_id like 'ch\\_ca\\_%';
    delete from chat_channels where id like 'ch\\_ca\\_%' or created_by like 'u\\_ca\\_%';
    delete from companies where id like '%\\_ca\\_%';
    delete from workspace_members where id like '%\\_ca\\_%';
    delete from roles where id like '%\\_ca\\_%';
";

/// Ann owns the private channel and the company; Bob is a member of neither.
/// Both are in the public channel, which Ann moderates. Bob follows the
/// company's chat without access to the company.
const SEED: &str = r#"
    insert into roles (id, name, is_system, permissions) values
        ('role_ca_chat', 'Chat', false,
         '["channels:read","channels:create","messages:read","messages:create","companies:read"]');
    insert into workspace_members (id, user_id, name, role, role_id, permissions, member_type) values
        ('wm_ca_ann', 'u_ca_ann', 'Ann', 'MEMBER', 'role_ca_chat', '[]', 'INTERNAL'),
        ('wm_ca_bob', 'u_ca_bob', 'Bob', 'MEMBER', 'role_ca_chat', '[]', 'INTERNAL');
    insert into companies (id, name, display_name, owner_id) values
        ('cmp_ca_acme', 'Acme', 'Acme', 'u_ca_ann');
    insert into chat_channels (id, name, slug, type, entity_type, entity_id) values
        ('ch_ca_pub', 'ca public', 'ca-public', 'public', null, null),
        ('ch_ca_priv', 'ca private', 'ca-private', 'private', null, null),
        ('ch_ca_dm', 'ca dm', 'ca-dm', 'dm', null, null),
        ('ch_ca_rec', 'ca record', 'ca-record', 'entity', 'company', 'cmp_ca_acme');
    insert into chat_channel_members (id, channel_id, user_id, role) values
        ('chm_ca_pub_ann', 'ch_ca_pub', 'u_ca_ann', 'owner'),
        ('chm_ca_pub_bob', 'ch_ca_pub', 'u_ca_bob', 'member'),
        ('chm_ca_priv_ann', 'ch_ca_priv', 'u_ca_ann', 'owner'),
        ('chm_ca_dm_ann', 'ch_ca_dm', 'u_ca_ann', 'member'),
        ('chm_ca_rec_ann', 'ch_ca_rec', 'u_ca_ann', 'member'),
        ('chm_ca_rec_bob', 'ch_ca_rec', 'u_ca_bob', 'member');
    insert into chat_messages (id, channel_id, author_id, author_name, content) values
        ('msg_ca_pub', 'ch_ca_pub', 'u_ca_ann', 'Ann', 'caq7 hello'),
        ('msg_ca_bob', 'ch_ca_pub', 'u_ca_bob', 'Bob', 'caq7 hi'),
        ('msg_ca_priv', 'ch_ca_priv', 'u_ca_ann', 'Ann', 'caq7 private'),
        ('msg_ca_dm', 'ch_ca_dm', 'u_ca_ann', 'Ann', 'caq7 direct'),
        ('msg_ca_rec', 'ch_ca_rec', 'u_ca_ann', 'Ann', 'caq7 record');
    insert into chat_bookmarks (id, user_id, message_id, channel_id) values
        ('cbk_ca_ann', 'u_ca_ann', 'msg_ca_pub', 'ch_ca_pub');
    insert into chat_drafts (id, workspace_id, user_id, channel_id, content) values
        ('cdft_ca_ann', 'ws_ca', 'u_ca_ann', 'ch_ca_pub', 'unsent');
"#;

const ANN: &str = "u_ca_ann";
const BOB: &str = "u_ca_bob";
/// A workspace key: nobody behind it.
const KEY: &str = "";

/// One test, in sections: they share the seeded rows.
#[tokio::test]
async fn weldchats_rules_hold_over_v1() {
    let Ok(tenant_url) = std::env::var("WELDSUITE_TEST_TENANT_URL") else {
        eprintln!("WELDSUITE_TEST_TENANT_URL not set; skipping");
        return;
    };
    let db = master_pool(&tenant_url, 2).expect("tenant pool");
    sqlx::raw_sql(CLEANUP).execute(&db).await.expect("cleanup");
    sqlx::raw_sql(SEED).execute(&db).await.expect("seed");
    let app = app(&db);

    reading(&app).await;
    workspace_key(&app).await;
    posting(&app).await;
    send_checks(&app, &db).await;
    editing_and_deleting(&app).await;
    membership(&app).await;
    channels(&app).await;
    own_bookmarks_and_drafts(&app).await;

    sqlx::raw_sql(CLEANUP).execute(&db).await.expect("cleanup");
}

async fn reading(app: &Router) {
    let all = ["ch_ca_dm", "ch_ca_priv", "ch_ca_pub", "ch_ca_rec"];
    let messages = "/chat-messages?search=caq7&limit=200";
    let channels = "/channels?limit=200";
    assert_eq!(ids(app, channels, ANN, "id").await, all);
    assert_eq!(ids(app, messages, ANN, "channelId").await, all);
    let members = "/channel-members?limit=200";
    for caller in [BOB, KEY] {
        assert_eq!(ids(app, channels, caller, "id").await, ["ch_ca_pub"]);
        for list in [messages, members] {
            assert_eq!(ids(app, list, caller, "channelId").await, ["ch_ca_pub"]);
        }
    }

    for channel in ["priv", "dm", "rec"] {
        for path in [
            format!("/channels/ch_ca_{channel}"),
            format!("/chat-messages/msg_ca_{channel}"),
            format!("/channel-members/chm_ca_{channel}_ann"),
        ] {
            for caller in [BOB, KEY] {
                expect(app, "GET", &path, caller, None, StatusCode::NOT_FOUND).await;
            }
            expect(app, "GET", &path, ANN, None, StatusCode::OK).await;
        }
        for list in ["chat-messages", "channel-members"] {
            let path = format!("/{list}?channelId=ch_ca_{channel}");
            for caller in [BOB, KEY] {
                expect(app, "GET", &path, caller, None, StatusCode::FORBIDDEN).await;
            }
            expect(app, "GET", &path, ANN, None, StatusCode::OK).await;
        }
    }
}

/// A workspace key writes in the public channels, and nowhere else.
async fn workspace_key(app: &Router) {
    let refused = StatusCode::FORBIDDEN;
    let edit = json!({ "body": "x", "topic": "x", "isMuted": true, "note": "x", "content": "x" });
    for channel in ["priv", "dm", "rec"] {
        for path in [
            format!("/channels/ch_ca_{channel}"),
            format!("/chat-messages/msg_ca_{channel}"),
            format!("/channel-members/chm_ca_{channel}_ann"),
        ] {
            for method in ["PATCH", "DELETE"] {
                expect(app, method, &path, KEY, Some(&edit), StatusCode::NOT_FOUND).await;
            }
        }
        let sent = json!({
            "channelId": format!("ch_ca_{channel}"), "body": "caq8", "authorId": ANN,
            "userId": "u_ca_cat",
        });
        for list in ["/chat-messages", "/channel-members"] {
            expect(app, "POST", list, KEY, Some(&sent), refused).await;
        }
        // Nor does a row move there.
        let path = "/chat-messages/msg_ca_pub";
        let moved = json!({ "channelId": format!("ch_ca_{channel}") });
        let (_, _) = call(app, "PATCH", path, KEY, Some(&moved)).await;
        let row = expect(app, "GET", path, KEY, None, StatusCode::OK).await;
        assert_eq!(row["channelId"], "ch_ca_pub");
    }
    let reply = json!({
        "channelId": "ch_ca_pub", "parentId": "msg_ca_priv", "body": "caq8", "authorId": ANN,
    });
    let bad = StatusCode::BAD_REQUEST;
    expect(app, "POST", "/chat-messages", KEY, Some(&reply), bad).await;

    let private = json!({ "name": "ca key", "type": "private", "createdBy": ANN });
    expect(app, "POST", "/channels", KEY, Some(&private), refused).await;
    let public = json!({ "name": "ca key", "createdBy": ANN });
    let row = expect(
        app,
        "POST",
        "/channels",
        KEY,
        Some(&public),
        StatusCode::CREATED,
    )
    .await;
    let path = format!("/channels/{}", row["id"].as_str().expect("an id"));
    let topic = json!({ "topic": "ca" });
    expect(app, "PATCH", &path, KEY, Some(&topic), StatusCode::OK).await;
    expect(app, "DELETE", &path, KEY, None, StatusCode::NO_CONTENT).await;

    // Bookmarks and drafts are a person's.
    let sent = json!({ "messageId": "msg_ca_pub", "channelId": "ch_ca_pub", "userId": ANN });
    for (list, id) in [
        ("/chat-bookmarks", "cbk_ca_ann"),
        ("/chat-drafts", "cdft_ca_ann"),
    ] {
        expect(app, "GET", list, KEY, None, refused).await;
        expect(app, "POST", list, KEY, Some(&sent), refused).await;
        for method in ["GET", "PATCH", "DELETE"] {
            let path = format!("{list}/{id}");
            expect(app, method, &path, KEY, Some(&edit), refused).await;
        }
    }
}

async fn posting(app: &Router) {
    let path = "/chat-messages";
    // The author is the person, whatever the body says.
    let sent = json!({
        "channelId": "ch_ca_pub", "body": "caq8", "authorId": ANN, "authorName": "Ann",
        "authorType": "system", "type": "system",
        "metadata": { "replyTo": { "content": "never said" }, "poll": { "options": [] }, "ref": 1 },
    });
    let row = expect(app, "POST", path, BOB, Some(&sent), StatusCode::CREATED).await;
    assert_eq!(row["authorId"], BOB);
    assert_eq!(row["authorName"], "Bob");
    assert_eq!(row["authorType"], "user");
    assert_ne!(row["type"], "system");
    assert_eq!(row["content"], "caq8");
    assert_eq!(row["metadata"], json!({ "ref": 1 }));
    // A workspace key names an author, as before.
    let row = expect(app, "POST", path, KEY, Some(&sent), StatusCode::CREATED).await;
    assert_eq!(row["authorId"], ANN);
    assert_eq!(row["metadata"].get("poll"), None);

    for channel in ["ch_ca_priv", "ch_ca_dm", "ch_ca_rec", "ch_ca_none"] {
        let sent = json!({ "channelId": channel, "body": "caq8" });
        expect(app, "POST", path, BOB, Some(&sent), StatusCode::FORBIDDEN).await;
    }
    for sent in [
        json!({ "body": "caq8" }),
        json!({ "channelId": "ch_ca_pub", "parentId": "msg_ca_priv", "body": "caq8" }),
    ] {
        expect(app, "POST", path, BOB, Some(&sent), StatusCode::BAD_REQUEST).await;
    }
    let reply = json!({ "channelId": "ch_ca_pub", "parentId": "msg_ca_pub", "body": "caq8" });
    expect(app, "POST", path, BOB, Some(&reply), StatusCode::CREATED).await;
}

/// The channel's own settings hold here as in WeldChat, for a person and for
/// a workspace key.
async fn send_checks(app: &Router, db: &PgPool) {
    let plain = json!({ "channelId": "ch_ca_pub", "body": "caq8" });
    let reply = json!({ "channelId": "ch_ca_pub", "parentId": "msg_ca_pub", "body": "caq8" });
    let file =
        json!({ "channelId": "ch_ca_pub", "body": "caq8", "attachments": [{ "name": "a" }] });
    for (setting, sent) in [
        ("is_archived = true", &plain),
        ("threads_enabled = false", &reply),
        ("attachments_enabled = false", &file),
        // Both have just posted.
        ("slow_mode_seconds = 600", &plain),
    ] {
        let set = format!("update chat_channels set {setting} where id = 'ch_ca_pub'");
        sqlx::raw_sql(sqlx::AssertSqlSafe(set))
            .execute(db)
            .await
            .expect("set");
        let path = "/chat-messages";
        for caller in [BOB, KEY] {
            expect(
                app,
                "POST",
                path,
                caller,
                Some(sent),
                StatusCode::BAD_REQUEST,
            )
            .await;
        }
        sqlx::raw_sql(
            "update chat_channels set is_archived = false, threads_enabled = true,
                 attachments_enabled = true, slow_mode_seconds = 0 where id = 'ch_ca_pub'",
        )
        .execute(db)
        .await
        .expect("reset");
        for caller in [BOB, KEY] {
            expect(app, "POST", path, caller, Some(sent), StatusCode::CREATED).await;
        }
    }
}

async fn editing_and_deleting(app: &Router) {
    let edit = json!({ "body": "caq7 edited", "channelId": "ch_ca_priv", "authorId": ANN });
    let path = "/chat-messages/msg_ca_pub";
    expect(app, "PATCH", path, BOB, Some(&edit), StatusCode::FORBIDDEN).await;
    expect(app, "DELETE", path, BOB, None, StatusCode::FORBIDDEN).await;
    for method in ["PATCH", "DELETE"] {
        let path = "/chat-messages/msg_ca_priv";
        expect(app, method, path, BOB, Some(&edit), StatusCode::NOT_FOUND).await;
    }
    // One's own: the text, never the channel or the author.
    let path = "/chat-messages/msg_ca_bob";
    let row = expect(app, "PATCH", path, BOB, Some(&edit), StatusCode::OK).await;
    assert_eq!(row["content"], "caq7 edited");
    assert_eq!(row["channelId"], "ch_ca_pub");
    assert_eq!(row["authorId"], BOB);
    // The channel's owner may not edit it, but may delete it.
    expect(app, "PATCH", path, ANN, Some(&edit), StatusCode::FORBIDDEN).await;
    expect(app, "DELETE", path, ANN, None, StatusCode::NO_CONTENT).await;
}

async fn membership(app: &Router) {
    let path = "/channel-members";
    let add = |channel: &str, user: &str, role: &str| json!({ "channelId": channel, "userId": user, "role": role });
    // Joining, or adding someone, where the person has no access.
    for channel in ["ch_ca_priv", "ch_ca_dm"] {
        for user in [BOB, "u_ca_cat"] {
            let sent = add(channel, user, "owner");
            expect(app, "POST", path, BOB, Some(&sent), StatusCode::FORBIDDEN).await;
        }
    }
    // Adding someone else takes a moderator, in a public channel too.
    let sent = add("ch_ca_pub", "u_ca_cat", "member");
    expect(app, "POST", path, BOB, Some(&sent), StatusCode::FORBIDDEN).await;
    let row = expect(app, "POST", path, ANN, Some(&sent), StatusCode::CREATED).await;
    let cat = format!("{path}/{}", row["id"].as_str().expect("an id"));

    // Leaving and joining a public channel by oneself; never as its owner.
    let bob = "/channel-members/chm_ca_pub_bob";
    expect(app, "DELETE", &cat, BOB, None, StatusCode::FORBIDDEN).await;
    expect(app, "DELETE", bob, BOB, None, StatusCode::NO_CONTENT).await;
    let sent = add("ch_ca_pub", BOB, "owner");
    let row = expect(app, "POST", path, BOB, Some(&sent), StatusCode::CREATED).await;
    assert_eq!(row["role"], "member");
    let bob = format!("{path}/{}", row["id"].as_str().expect("an id"));

    // A membership stays in its channel, and its role is a moderator's to set.
    let edit = json!({ "channelId": "ch_ca_priv", "role": "owner", "isMuted": true });
    let row = expect(app, "PATCH", &bob, BOB, Some(&edit), StatusCode::OK).await;
    assert_eq!(row["channelId"], "ch_ca_pub");
    assert_eq!(row["role"], "member");
    assert_eq!(row["isMuted"], true);
    let edit = json!({ "channelId": "ch_ca_priv" });
    let row = expect(app, "PATCH", &bob, BOB, Some(&edit), StatusCode::OK).await;
    assert_eq!(row["channelId"], "ch_ca_pub");
    let edit = json!({ "role": "admin" });
    expect(app, "PATCH", &cat, BOB, Some(&edit), StatusCode::FORBIDDEN).await;
    let row = expect(app, "PATCH", &cat, ANN, Some(&edit), StatusCode::OK).await;
    assert_eq!(row["role"], "admin");
    let private = "/channel-members/chm_ca_priv_ann";
    for method in ["PATCH", "DELETE"] {
        expect(
            app,
            method,
            private,
            BOB,
            Some(&edit),
            StatusCode::NOT_FOUND,
        )
        .await;
    }
}

async fn channels(app: &Router) {
    let edit = json!({ "topic": "ca topic", "type": "public" });
    let private = "/channels/ch_ca_priv";
    let public = "/channels/ch_ca_pub";
    for method in ["PATCH", "DELETE"] {
        expect(
            app,
            method,
            private,
            BOB,
            Some(&edit),
            StatusCode::NOT_FOUND,
        )
        .await;
        expect(app, method, public, BOB, Some(&edit), StatusCode::FORBIDDEN).await;
    }
    // Its owner reconfigures it, but does not open it to everyone.
    let row = expect(app, "PATCH", private, ANN, Some(&edit), StatusCode::OK).await;
    assert_eq!(row["topic"], "ca topic");
    assert_eq!(row["type"], "private");

    // Whoever makes a channel owns it.
    let sent = json!({ "name": "ca new", "type": "private", "createdBy": ANN });
    let row = expect(
        app,
        "POST",
        "/channels",
        BOB,
        Some(&sent),
        StatusCode::CREATED,
    )
    .await;
    assert_eq!(row["createdBy"], BOB);
    let path = format!("/channels/{}", row["id"].as_str().expect("an id"));
    expect(app, "GET", &path, ANN, None, StatusCode::NOT_FOUND).await;
    expect(app, "GET", &path, BOB, None, StatusCode::OK).await;
    expect(app, "DELETE", &path, BOB, None, StatusCode::NO_CONTENT).await;
    for kind in ["dm", "entity"] {
        let sent = json!({ "name": "ca other", "type": kind });
        expect(
            app,
            "POST",
            "/channels",
            BOB,
            Some(&sent),
            StatusCode::BAD_REQUEST,
        )
        .await;
    }
}

async fn own_bookmarks_and_drafts(app: &Router) {
    for (list, id) in [
        ("chat-bookmarks", "cbk_ca_ann"),
        ("chat-drafts", "cdft_ca_ann"),
    ] {
        let path = format!("/{list}?userId={ANN}");
        assert!(ids(app, &path, BOB, "id").await.is_empty(), "{list}");
        assert_eq!(ids(app, &path, ANN, "id").await, [id]);
        let path = format!("/{list}/{id}");
        let edit = json!({ "note": "x", "content": "x" });
        for method in ["GET", "PATCH", "DELETE"] {
            expect(app, method, &path, BOB, Some(&edit), StatusCode::NOT_FOUND).await;
        }
        expect(app, "PATCH", &path, ANN, Some(&edit), StatusCode::OK).await;
    }

    let sent = json!({ "messageId": "msg_ca_priv", "userId": ANN });
    expect(
        app,
        "POST",
        "/chat-bookmarks",
        BOB,
        Some(&sent),
        StatusCode::NOT_FOUND,
    )
    .await;
    let sent = json!({ "messageId": "msg_ca_pub", "userId": ANN });
    let row = expect(
        app,
        "POST",
        "/chat-bookmarks",
        BOB,
        Some(&sent),
        StatusCode::CREATED,
    )
    .await;
    assert_eq!(row["userId"], BOB);
    assert_eq!(row["channelId"], "ch_ca_pub");
    let sent = json!({ "channelId": "ch_ca_pub", "body": "later", "userId": ANN });
    let row = expect(
        app,
        "POST",
        "/chat-drafts",
        BOB,
        Some(&sent),
        StatusCode::CREATED,
    )
    .await;
    assert_eq!(row["userId"], BOB);
    assert_eq!(row["content"], "later");
}

/// The distinct `_ca_` values of `field` a list answers with, sorted.
async fn ids(app: &Router, path: &str, caller: &str, field: &str) -> Vec<String> {
    let (status, body) = call(app, "GET", path, caller, None).await;
    assert_eq!(status, StatusCode::OK, "{path} as {caller:?}: {body}");
    let mut found: Vec<String> = body["data"]
        .as_array()
        .expect("a list")
        .iter()
        .filter_map(|row| row[field].as_str())
        .filter(|id| id.contains("_ca_"))
        .map(str::to_owned)
        .collect();
    found.sort();
    found.dedup();
    found
}

/// The `data` of a call that answers `want`.
async fn expect(
    app: &Router,
    method: &str,
    path: &str,
    caller: &str,
    body: Option<&Value>,
    want: StatusCode,
) -> Value {
    let (status, answer) = call(app, method, path, caller, body).await;
    assert_eq!(status, want, "{method} {path} as {caller:?}: {answer}");
    answer["data"].clone()
}

/// WeldChat's `/v1` routes behind a session with every scope: the `x-user`
/// header's person, or a workspace key when it is empty.
fn app(db: &PgPool) -> Router {
    let state = ExternalApiState {
        events: EntityEventPublisher::new(None, TaskTracker::new()),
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
    let db = db.clone();
    crate::chat::routes(Router::new())
        .with_state(state)
        .layer(axum::middleware::from_fn(
            move |mut request: Request, next: Next| {
                let db = db.clone();
                async move {
                    let user = request
                        .headers()
                        .get("x-user")
                        .and_then(|value| value.to_str().ok())
                        .filter(|value| !value.is_empty())
                        .map(str::to_owned);
                    let session = serde_json::from_value::<crate::session::ApiSession>(json!({
                        "keyId": "key_ca",
                        "keyType": if user.is_some() { "personal" } else { "workspace" },
                        "workspaceId": "ws_ca",
                        "userId": user,
                        "scopes": ["*"],
                    }))
                    .expect("a session");
                    request.extensions_mut().insert(session);
                    request.extensions_mut().insert(Tenant {
                        workspace_id: "ws_ca".to_owned(),
                        clerk_org_id: None,
                        db,
                        suspended: false,
                        restrictions: WorkspaceRestrictions::default(),
                    });
                    next.run(request).await
                }
            },
        ))
}

async fn call(
    app: &Router,
    method: &str,
    path: &str,
    caller: &str,
    body: Option<&Value>,
) -> (StatusCode, Value) {
    let request = Request::builder()
        .method(method)
        .uri(path)
        .header("x-user", caller)
        .header("content-type", "application/json")
        .body(body.map_or_else(Body::empty, |body| Body::from(body.to_string())))
        .expect("request");
    let response = app.clone().oneshot(request).await.expect("infallible");
    let status = response.status();
    let bytes = response
        .into_body()
        .collect()
        .await
        .expect("body")
        .to_bytes();
    (
        status,
        serde_json::from_slice(&bytes).unwrap_or(Value::Null),
    )
}

#[test]
fn metadata_keeps_the_polls_votes() {
    let poll = json!({ "options": [{ "id": "1", "votes": [ANN] }] });
    let row = json!({ "metadata": { "poll": poll } });
    for (row, sent, want) in [
        (
            &row,
            json!({ "poll": {}, "ref": 1 }),
            json!({ "poll": poll, "ref": 1 }),
        ),
        (&row, Value::Null, json!({ "poll": poll })),
        (
            &Value::Null,
            json!({ "poll": {}, "ref": 1 }),
            json!({ "ref": 1 }),
        ),
    ] {
        let mut body = json!({ "metadata": sent });
        super::keep_poll(row, body.as_object_mut().expect("an object"));
        assert_eq!(body["metadata"], want);
    }
    let mut body = json!({ "content": "edited" });
    super::keep_poll(&row, body.as_object_mut().expect("an object"));
    assert_eq!(body, json!({ "content": "edited" }));
}
