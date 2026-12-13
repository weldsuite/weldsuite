//! `POST /api/chat-calls/:id/leave` and `/decline` on 1:1 calls, as the
//! server mounts them, against the real tenant schema
//! (`WELDSUITE_TEST_TENANT_URL`, built by `scripts/rust-test-db.ts`; the test
//! returns early without it): a hang-up that names its connection ends an
//! answered DM call for both, once even when both people hang up at the same
//! moment; a declined ring ends the call without a missed-call notification
//! for the person who declined it; the leave of a connection the user's own
//! later join replaced changes nothing; group calls carry on, and so does a
//! DM call left without naming a connection. Calls run on a video provider
//! that has nobody connected. Ids are fresh, so runs share the database.

#![allow(
    clippy::disallowed_methods,
    clippy::unwrap_used,
    reason = "test fixtures are written in SQL; scenarios read top to bottom"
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
use weldsuite_ports::BoxFuture;
use weldsuite_ports::video_rooms::{
    DynVideoRooms, JoinToken, NewParticipant, RoomParticipant, VideoError,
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

/// A video provider with nobody connected; ending a room always works.
struct EmptyRooms;

impl DynVideoRooms for EmptyRooms {
    fn create_room<'a>(&'a self, _title: &'a str) -> BoxFuture<'a, Result<String, VideoError>> {
        Box::pin(async { Ok("room_hang_up".to_owned()) })
    }

    fn add_participant<'a>(
        &'a self,
        _room_id: &'a str,
        _participant: &'a NewParticipant,
    ) -> BoxFuture<'a, Result<JoinToken, VideoError>> {
        Box::pin(async {
            Ok(JoinToken {
                participant_id: "participant_hang_up".to_owned(),
                token: "join-token".to_owned(),
            })
        })
    }

    fn remove_participant<'a>(
        &'a self,
        _room_id: &'a str,
        _participant_id: &'a str,
    ) -> BoxFuture<'a, Result<(), VideoError>> {
        Box::pin(async { Ok(()) })
    }

    fn list_participants<'a>(
        &'a self,
        _room_id: &'a str,
    ) -> BoxFuture<'a, Result<Vec<RoomParticipant>, VideoError>> {
        Box::pin(async { Ok(Vec::new()) })
    }

    fn live_participant_count<'a>(
        &'a self,
        _room_id: &'a str,
    ) -> BoxFuture<'a, Result<u32, VideoError>> {
        Box::pin(async { Ok(0) })
    }

    fn kick_participants<'a>(
        &'a self,
        _room_id: &'a str,
        _participant_ids: &'a [String],
    ) -> BoxFuture<'a, Result<(), VideoError>> {
        Box::pin(async { Ok(()) })
    }

    fn kick_all<'a>(&'a self, _room_id: &'a str) -> BoxFuture<'a, Result<u32, VideoError>> {
        Box::pin(async { Ok(0) })
    }

    fn end_room<'a>(&'a self, _room_id: &'a str) -> BoxFuture<'a, Result<(), VideoError>> {
        Box::pin(async { Ok(()) })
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
        video: Some(Arc::new(EmptyRooms)),
        leave_meetings: None,
        ring_jobs: false,
        tenants: None,
        ai: None,
    }
}

/// The calls router for `user`.
fn app(db: &PgPool, user: &str) -> Router {
    let gate = Arc::new(PermissionGate::new(|_| Ok(NoQueries)));
    let resolved = ResolvedPermissions {
        permissions: ["channels:read", "channels:create", "channels:update"]
            .iter()
            .map(|p| (*p).to_owned())
            .collect(),
        ..ResolvedPermissions::default()
    };
    let db = db.clone();
    let user = user.to_owned();
    Router::new()
        .nest("/api/chat-calls", weldsuite_chat::calls(state(), &gate))
        .layer(axum::middleware::from_fn(
            move |mut request: axum::extract::Request, next: axum::middleware::Next| {
                request.extensions_mut().insert(AuthContext {
                    user_id: user.clone(),
                    org_id: Some("org_hang_up".to_owned()),
                    session_id: "sess_hang_up".to_owned(),
                    factor_verification_age: None,
                });
                request.extensions_mut().insert(Tenant {
                    workspace_id: "ws_hang_up_test".to_owned(),
                    clerk_org_id: Some("org_hang_up".to_owned()),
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

/// `POST /api/chat-calls/:id/leave` with `body` (none: no body at all, as
/// the native apps send it).
async fn leave(app: &Router, call: &str, body: Option<&Value>) {
    post(app, call, "leave", body).await;
}

/// `POST /api/chat-calls/:id/decline`, as the native apps send it.
async fn decline(app: &Router, call: &str) {
    post(app, call, "decline", None).await;
}

/// `POST /api/chat-calls/:id/<action>`, which must answer 200.
async fn post(app: &Router, call: &str, action: &str, body: Option<&Value>) {
    let mut request = Request::builder()
        .method("POST")
        .uri(format!("/api/chat-calls/{call}/{action}"));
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
    assert_eq!(
        status,
        StatusCode::OK,
        "{}",
        String::from_utf8_lossy(&bytes)
    );
}

const ANN: &str = "u_hang_up_ann";
const BOB: &str = "u_hang_up_bob";

/// Everything this test writes.
const CLEANUP: &str = "
    delete from notifications where user_id in ('u_hang_up_ann', 'u_hang_up_bob');
    delete from chat_calls where channel_id in (select id from chat_channels where name = 'hang_up_test');
    delete from chat_messages where channel_id in (select id from chat_channels where name = 'hang_up_test');
    delete from chat_channel_members where channel_id in (select id from chat_channels where name = 'hang_up_test');
    delete from chat_channels where name = 'hang_up_test';
";

/// A channel of `kind` (`dm`, `group`) with Ann and Bob in it.
async fn channel(db: &PgPool, kind: &str) -> String {
    let id = generate_id("chch");
    sqlx::query(
        "insert into chat_channels (id, name, slug, type) values ($1, 'hang_up_test', $1, $2)",
    )
    .bind(&id)
    .bind(kind)
    .execute(db)
    .await
    .unwrap();
    for user in [ANN, BOB] {
        sqlx::query(
            "insert into chat_channel_members (id, channel_id, user_id) values ($1, $2, $3)",
        )
        .bind(generate_id("chcm"))
        .bind(&id)
        .bind(user)
        .execute(db)
        .await
        .unwrap();
    }
    id
}

fn entry(user: &str, session: &str) -> Value {
    json!({
        "userId": user,
        "userName": user,
        "joinedAt": "2026-11-30T10:00:00.000Z",
        "cfSessionId": session,
        "hasAudio": true,
        "hasVideo": false,
        "hasScreenShare": false,
    })
}

/// An active call Ann started, with these entries: with Bob's he answered
/// it, without it it is still ringing for him.
async fn active_call(db: &PgPool, channel: &str, participants: Value) -> String {
    let id = generate_id("call");
    sqlx::query(
        "insert into chat_calls (id, channel_id, call_type, status, cf_app_id, initiator_id, \
         initiator_name, participants, max_participants, started_at, created_at, updated_at) \
         values ($1, $2, 'voice', 'active', 'room_hang_up', $3, 'Ann', $4, 2, \
         (now() at time zone 'utc'), (now() at time zone 'utc'), (now() at time zone 'utc'))",
    )
    .bind(&id)
    .bind(channel)
    .bind(ANN)
    .bind(participants)
    .execute(db)
    .await
    .unwrap();
    id
}

async fn status(db: &PgPool, call: &str) -> String {
    sqlx::query_scalar("select status from chat_calls where id = $1")
        .bind(call)
        .fetch_one(db)
        .await
        .unwrap()
}

/// Who the call still counts in (entries without `leftAt`).
async fn in_call(db: &PgPool, call: &str) -> Vec<String> {
    let participants: Value =
        sqlx::query_scalar("select participants from chat_calls where id = $1")
            .bind(call)
            .fetch_one(db)
            .await
            .unwrap();
    participants
        .as_array()
        .unwrap()
        .iter()
        .filter(|p| p.get("leftAt").is_none_or(Value::is_null))
        .map(|p| p["userId"].as_str().unwrap().to_owned())
        .collect()
}

/// The "Call ended" notices posted in the channel.
async fn ended_notices(db: &PgPool, channel: &str) -> i64 {
    sqlx::query_scalar(
        "select count(*) from chat_messages where channel_id = $1 \
         and metadata->'call'->>'event' = 'ended'",
    )
    .bind(channel)
    .fetch_one(db)
    .await
    .unwrap()
}

/// The missed-call notifications `user` got for `call`.
async fn missed_call_notifications(db: &PgPool, user: &str, call: &str) -> i64 {
    sqlx::query_scalar(
        "select count(*) from notifications where user_id = $1 \
         and notification_type = 'chat_missed_call' and entity_id = $2",
    )
    .bind(user)
    .bind(call)
    .fetch_one(db)
    .await
    .unwrap()
}

/// One test, so its cleanup never runs in the middle of another's scenario.
#[tokio::test]
async fn a_hang_up_or_decline_ends_a_dm_call_for_both_and_nothing_else_does() {
    let Ok(url) = std::env::var("WELDSUITE_TEST_TENANT_URL") else {
        eprintln!("WELDSUITE_TEST_TENANT_URL is not set; skipping");
        return;
    };
    let db = master_pool(&url, 4).unwrap();
    sqlx::raw_sql(CLEANUP).execute(&db).await.unwrap();
    hang_ups_end_dm_calls(&db).await;
    a_decline_is_not_a_missed_call(&db).await;
    other_leaves_keep_the_call_going(&db).await;
    sqlx::raw_sql(CLEANUP).execute(&db).await.unwrap();
}

async fn a_decline_is_not_a_missed_call(db: &PgPool) {
    let db = db.clone();
    let bob = app(&db, BOB);

    // Bob declines Ann's call while it rings: it ends as declined, and Bob,
    // who turned it down, isn't told he missed it.
    let dm = channel(&db, "dm").await;
    let call = active_call(&db, &dm, json!([entry(ANN, "sess_ann")])).await;
    decline(&bob, &call).await;
    assert_eq!(status(&db, &call).await, "declined");
    assert_eq!(missed_call_notifications(&db, BOB, &call).await, 0);
}

async fn hang_ups_end_dm_calls(db: &PgPool) {
    let db = db.clone();
    let (ann, bob) = (app(&db, ANN), app(&db, BOB));

    // Ann hangs up: the call is over for Bob too, with one notice.
    let dm = channel(&db, "dm").await;
    let call = active_call(
        &db,
        &dm,
        json!([entry(ANN, "sess_ann"), entry(BOB, "sess_bob")]),
    )
    .await;
    leave(&ann, &call, Some(&json!({ "participantId": "sess_ann" }))).await;
    assert_eq!(status(&db, &call).await, "ended");
    assert_eq!(ended_notices(&db, &dm).await, 1);
    // Bob's app leaves after it was removed from the room: nothing more.
    leave(&bob, &call, Some(&json!({ "participantId": "sess_bob" }))).await;
    assert_eq!(ended_notices(&db, &dm).await, 1);

    // Both hang up at the same moment: still ended once.
    let dm = channel(&db, "dm").await;
    let call = active_call(
        &db,
        &dm,
        json!([entry(ANN, "sess_ann"), entry(BOB, "sess_bob")]),
    )
    .await;
    let (ann_leaves, bob_leaves) = (
        json!({ "participantId": "sess_ann" }),
        json!({ "participantId": "sess_bob" }),
    );
    tokio::join!(
        leave(&ann, &call, Some(&ann_leaves)),
        leave(&bob, &call, Some(&bob_leaves)),
    );
    assert_eq!(status(&db, &call).await, "ended");
    assert_eq!(ended_notices(&db, &dm).await, 1);
}

async fn other_leaves_keep_the_call_going(db: &PgPool) {
    let db = db.clone();
    let ann = app(&db, ANN);

    // Ann moved the call to her phone: her laptop's leave is not hers.
    let dm = channel(&db, "dm").await;
    let mut on_phone = entry(ANN, "sess_ann_phone");
    on_phone["replacedSessionIds"] = json!(["sess_ann_laptop"]);
    let call = active_call(&db, &dm, json!([on_phone, entry(BOB, "sess_bob")])).await;
    leave(
        &ann,
        &call,
        Some(&json!({ "participantId": "sess_ann_laptop" })),
    )
    .await;
    assert_eq!(status(&db, &call).await, "active");
    assert_eq!(in_call(&db, &call).await, vec![ANN, BOB]);

    // An older app's leave names no connection: Ann is out, Bob's app hangs
    // up by itself.
    let dm = channel(&db, "dm").await;
    let call = active_call(
        &db,
        &dm,
        json!([entry(ANN, "sess_ann"), entry(BOB, "sess_bob")]),
    )
    .await;
    leave(&ann, &call, None).await;
    assert_eq!(status(&db, &call).await, "active");
    assert_eq!(in_call(&db, &call).await, vec![BOB]);

    // A group call carries on with whoever is left.
    let group = channel(&db, "group").await;
    let call = active_call(
        &db,
        &group,
        json!([entry(ANN, "sess_ann"), entry(BOB, "sess_bob")]),
    )
    .await;
    leave(&ann, &call, Some(&json!({ "participantId": "sess_ann" }))).await;
    assert_eq!(status(&db, &call).await, "active");
    assert_eq!(in_call(&db, &call).await, vec![BOB]);
    assert_eq!(ended_notices(&db, &group).await, 0);
}
