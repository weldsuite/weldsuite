//! Polls against the real tenant schema (`WELDSUITE_TEST_TENANT_URL`, built by
//! `scripts/rust-test-db.ts`; the test returns early without it): what a send
//! stores, and whose votes count. Ids carry `_poll_`, so runs share the
//! database.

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
    delete from chat_messages where channel_id in (select id from chat_channels where entity_id like '%\_poll\_%');
    delete from chat_channel_members where channel_id in (select id from chat_channels where entity_id like '%\_poll\_%');
    delete from chat_channels where entity_id like '%\_poll\_%';
    delete from tasks where id like '%\_poll\_%';
    delete from project_members where id like '%\_poll\_%';
    delete from projects where id like '%\_poll\_%';
    delete from workspace_members where id like '%\_poll\_%';
    delete from roles where id like '%\_poll\_%';
";

/// Ann and Cas are members of the task's project, Bob has the same role and
/// isn't.
const SEED: &str = r#"
    insert into roles (id, name, is_system, permissions) values
        ('role_poll_', 'Flow', false, '["tasks:read","projects:read","channels:read","messages:read","messages:create"]');
    insert into workspace_members (id, user_id, name, role, role_id, permissions, member_type) values
        ('wm_poll_ann', 'u_poll_ann', 'Ann', 'MEMBER', 'role_poll_', '[]', 'INTERNAL'),
        ('wm_poll_bob', 'u_poll_bob', 'Bob', 'MEMBER', 'role_poll_', '[]', 'INTERNAL'),
        ('wm_poll_cas', 'u_poll_cas', 'Cas', 'MEMBER', 'role_poll_', '[]', 'INTERNAL');
    insert into projects (id, name, created_at, updated_at) values
        ('prj_poll_', 'Launch', now(), now());
    insert into project_members (id, project_id, user_id) values
        ('pm_poll_ann', 'prj_poll_', 'u_poll_ann'),
        ('pm_poll_cas', 'prj_poll_', 'u_poll_cas');
    insert into tasks (id, title, project_id) values ('task_poll_', 'Ship it', 'prj_poll_');
"#;

const SEND: &str = "/record/task/task_poll_/messages";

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
    Router::new()
        .nest(
            "/record",
            weldsuite_chat::record_chats_v1_router(state(), &gate),
        )
        .nest("/messages", weldsuite_chat::messages(state(), &gate))
        .layer(axum::middleware::from_fn(
            move |mut request: axum::extract::Request, next: axum::middleware::Next| {
                let user = request.headers()["test-user"].to_str().unwrap().to_owned();
                request.extensions_mut().insert(AuthContext {
                    user_id: user,
                    org_id: Some("org_poll".to_owned()),
                    session_id: String::new(),
                    factor_verification_age: None,
                });
                request.extensions_mut().insert(Tenant {
                    workspace_id: "ws_poll".to_owned(),
                    clerk_org_id: Some("org_poll".to_owned()),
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

const ANN: &str = "u_poll_ann";
const BOB: &str = "u_poll_bob";
const CAS: &str = "u_poll_cas";

fn votes(poll: &Value) -> Vec<&Value> {
    let options = poll["options"].as_array().expect("options");
    options.iter().map(|option| &option["votes"]).collect()
}

/// One test, in sections: they share the seeded rows.
#[tokio::test]
async fn a_poll_takes_everyones_own_vote() {
    let Ok(url) = std::env::var("WELDSUITE_TEST_TENANT_URL") else {
        return;
    };
    let db = master_pool(&url, 4).unwrap();
    sqlx::raw_sql(CLEANUP).execute(&db).await.unwrap();
    sqlx::raw_sql(SEED).execute(&db).await.unwrap();
    let app = app(&db);

    sending(&app).await;
    voting(&app).await;

    sqlx::raw_sql(CLEANUP).execute(&db).await.unwrap();
}

async fn sending(app: &Router) {
    let options = json!([{ "text": "Yes" }, { "text": "No" }]);
    for refused in [
        json!({ "content": " ", "poll": { "options": options } }),
        json!({ "content": "Ship it?", "poll": { "options": [{ "text": "Yes" }] } }),
        json!({ "content": "Ship it?", "poll": { "options": [{ "text": "Yes" }, {}] } }),
    ] {
        let (status, body) = call(app, ANN, "POST", SEND, Some(refused)).await;
        assert_eq!(status, StatusCode::BAD_REQUEST, "{body}");
    }
    // A poll with votes in it, sent as metadata, is not a poll.
    let forged = json!({
        "content": "Ship it?",
        "metadata": { "poll": { "options": [{ "id": "1", "text": "Yes", "votes": [CAS] }] } },
    });
    let (status, body) = call(app, ANN, "POST", SEND, Some(forged)).await;
    assert_eq!(status, StatusCode::CREATED, "{body}");
    assert_eq!(body["data"]["message"]["metadata"].get("poll"), None);
}

async fn voting(app: &Router) {
    let sent = json!({
        "content": "Ship it?",
        "poll": { "options": [
            { "text": " Yes ", "description": "Today", "votes": [CAS] },
            { "text": "No" },
        ] },
    });
    let (status, body) = call(app, ANN, "POST", SEND, Some(sent)).await;
    assert_eq!(status, StatusCode::CREATED, "{body}");
    let message = &body["data"]["message"];
    assert_eq!(
        message["metadata"]["poll"],
        json!({ "multiple": false, "options": [
            { "id": "1", "text": "Yes", "description": "Today", "votes": [] },
            { "id": "2", "text": "No", "votes": [] },
        ] })
    );
    let path = format!("/messages/{}/poll-vote", message["id"].as_str().unwrap());

    for (user, chosen, want) in [
        (ANN, json!(["1"]), [json!([ANN]), json!([])]),
        (CAS, json!(["1"]), [json!([ANN, CAS]), json!([])]),
        (ANN, json!(["2"]), [json!([CAS]), json!([ANN])]),
        (ANN, json!([]), [json!([CAS]), json!([])]),
    ] {
        let vote = Some(json!({ "optionIds": chosen }));
        let (status, body) = call(app, user, "PUT", &path, vote).await;
        assert_eq!(status, StatusCode::OK, "{body}");
        assert_eq!(
            votes(&body["data"]["poll"]),
            want.iter().collect::<Vec<_>>()
        );
    }

    for (user, chosen, want) in [
        (ANN, json!(["1", "2"]), StatusCode::BAD_REQUEST),
        (ANN, json!(["3"]), StatusCode::BAD_REQUEST),
        (ANN, json!("1"), StatusCode::BAD_REQUEST),
        // Bob can't see the task.
        (BOB, json!(["1"]), StatusCode::NOT_FOUND),
    ] {
        let vote = Some(json!({ "optionIds": chosen }));
        let (status, body) = call(app, user, "PUT", &path, vote).await;
        assert_eq!(status, want, "{body}");
    }
    let (_, body) = call(app, CAS, "GET", SEND, None).await;
    let poll = &body["data"][0]["metadata"]["poll"];
    assert_eq!(votes(poll), [&json!([CAS]), &json!([])], "{body}");
}
