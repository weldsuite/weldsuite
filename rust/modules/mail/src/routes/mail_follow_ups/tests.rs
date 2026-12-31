//! Setting, reading and removing a reminder through the mail router and the
//! real tenant schema.
//!
//! Runs when `WELDSUITE_TEST_TENANT_URL` is set; otherwise the test returns
//! early. The database is shared, so the test's rows are named `mfuroute`.

#![allow(
    clippy::disallowed_methods,
    reason = "test fixtures are written in SQL"
)]

use std::collections::HashMap;
use std::sync::Arc;

use axum::Router;
use axum::body::Body;
use http::{Request, StatusCode};
use serde_json::{Value, json};
use time::format_description::well_known::Rfc3339;
use time::{Duration, OffsetDateTime};
use tower::ServiceExt;
use weldsuite_auth::AuthContext;
use weldsuite_db::{PgPool, Tenant, TenantPermissionQueries, WorkspaceRestrictions, master_pool};
use weldsuite_events::{EntityEventPublisher, TaskTracker};
use weldsuite_kit::ApiError;
use weldsuite_mail_domain::outbound::OutboundBindings;
use weldsuite_permissions::{PermissionGate, Permissions, ResolvedPermissions};

use crate::MailState;

const USER: &str = "user_mfuroute";
const OUTSIDER: &str = "user_mfuroute_out";
const ALL: &[&str] = &["messages:read", "messages:create"];

/// `{box}` is the name of the test's own mailbox: the tests run side by side.
const FIXTURES: &str = r#"
    delete from mail_messages where account_id = 'mail_{box}';
    delete from mail_accounts where id = 'mail_{box}';
    insert into mail_accounts (id, name, email, is_shared, assigned_user_ids)
      values ('mail_{box}', 'Mine', 'mine@{box}.test', false, '["user_mfuroute"]');
    insert into mail_messages (id, account_id, message_id, thread_id, "from", "to", subject,
                               sent_date, labels, source, send_status, scheduled_for)
      values ('msg_{box}_sent', 'mail_{box}', '<sent@{box}.test>', 'thr_{box}',
              '{"email":"mine@{box}.test"}', '[]', 'Quote', now(), '["SENT"]', 'sent',
              null, null),
             ('msg_{box}_got', 'mail_{box}', '<got@{box}.test>', 'thr_{box}_got',
              '{"email":"other@{box}.test"}', '[]', 'Hello', now(), '["INBOX"]', 'inbound',
              null, null),
             ('msg_{box}_later', 'mail_{box}', '<later@{box}.test>', 'thr_{box}_later',
              '{"email":"mine@{box}.test"}', '[]', 'Later', now(), '["SENT","SCHEDULED"]',
              'sent', 'scheduled', now() + interval '5 days');"#;

fn app(db: &PgPool, user: &'static str, permissions: &[&str]) -> Router {
    let state = MailState {
        events: EntityEventPublisher::new(None, TaskTracker::new()),
        master: None,
        cache: None,
        outbound: OutboundBindings::default(),
        files: None,
        jobs: None,
        system_mail: None,
        http: None,
        doh: None,
        domains: None,
        workspace_tenants: None,
        ai: None,
        outlook: None,
        env: Arc::new(HashMap::new()),
    };
    // The permissions are in the request, so the gate never asks.
    let gate = Arc::new(PermissionGate::new(|_| {
        Err::<TenantPermissionQueries, _>(ApiError::internal())
    }));
    let resolved = ResolvedPermissions {
        permissions: permissions.iter().map(|key| (*key).to_owned()).collect(),
        ..ResolvedPermissions::default()
    };
    let db = db.clone();
    Router::new()
        .nest("/api", crate::router(state, &gate))
        .layer(axum::middleware::from_fn(
            move |mut request: axum::extract::Request, next: axum::middleware::Next| {
                let extensions = request.extensions_mut();
                extensions.insert(AuthContext {
                    user_id: user.to_owned(),
                    org_id: Some("org_mfuroute".to_owned()),
                    session_id: "sess_mfuroute".to_owned(),
                    factor_verification_age: None,
                });
                extensions.insert(Tenant {
                    workspace_id: "ws_mfuroute".to_owned(),
                    clerk_org_id: Some("org_mfuroute".to_owned()),
                    db: db.clone(),
                    suspended: false,
                    restrictions: WorkspaceRestrictions::default(),
                });
                extensions.insert(Permissions::new(
                    resolved.clone(),
                    None,
                    false,
                    user.to_owned(),
                ));
                next.run(request)
            },
        ))
}

async fn call(app: Router, method: &str, path: &str, body: Option<Value>) -> (StatusCode, Value) {
    let request = Request::builder()
        .method(method)
        .uri(format!("/api/mail-follow-ups{path}"))
        .header("content-type", "application/json")
        .body(body.map_or_else(Body::empty, |body| Body::from(body.to_string())))
        .expect("request");
    let response = app.oneshot(request).await.expect("infallible");
    let status = response.status();
    let bytes = axum::body::to_bytes(response.into_body(), usize::MAX)
        .await
        .expect("body");
    let body = serde_json::from_slice(&bytes).unwrap_or(Value::Null);
    (status, body)
}

/// `days` from now, as the browser sends a time.
fn ahead(days: i64) -> String {
    let at = OffsetDateTime::now_utc() + Duration::days(days);
    let at = at.replace_nanosecond(0).expect("whole seconds");
    at.format(&Rfc3339).expect("a time")
}

async fn fixtures(mailbox: &str) -> Option<PgPool> {
    let Ok(url) = std::env::var("WELDSUITE_TEST_TENANT_URL") else {
        eprintln!("test database not set; skipping");
        return None;
    };
    let db = master_pool(&url, 2).expect("tenant pool");
    sqlx::raw_sql(sqlx::AssertSqlSafe(FIXTURES.replace("{box}", mailbox)))
        .execute(&db)
        .await
        .expect("sql");
    Some(db)
}

#[tokio::test]
async fn a_reminder_is_set_read_moved_and_removed_by_its_owner() {
    let Some(db) = fixtures("mfuroute").await else {
        return;
    };
    let mine = || app(&db, USER, ALL);
    let thread = "?accountId=mail_mfuroute&threadId=thr_mfuroute";

    assert_eq!(
        call(mine(), "GET", thread, None).await,
        (StatusCode::OK, json!({ "data": null }))
    );

    let set = |message: &str, at: String| Some(json!({ "messageId": message, "remindAt": at }));
    // What a reminder can't be: past, beyond a year, on received mail, or
    // before the mail goes out.
    for (message, days) in [
        ("msg_mfuroute_sent", -1),
        ("msg_mfuroute_sent", 400),
        ("msg_mfuroute_got", 3),
        ("msg_mfuroute_later", 3),
    ] {
        let (status, body) = call(mine(), "POST", "", set(message, ahead(days))).await;
        assert_eq!(status, StatusCode::BAD_REQUEST, "{message} {days}: {body}");
    }
    let (status, _) = call(mine(), "POST", "", set("msg_nope", ahead(3))).await;
    assert_eq!(status, StatusCode::NOT_FOUND);
    let (status, _) = call(mine(), "POST", "", set("msg_mfuroute_later", ahead(8))).await;
    assert_eq!(status, StatusCode::CREATED);

    let (status, first) = call(mine(), "POST", "", set("msg_mfuroute_sent", ahead(3))).await;
    assert_eq!(status, StatusCode::CREATED, "{first}");
    let (_, second) = call(mine(), "POST", "", set("msg_mfuroute_sent", ahead(5))).await;
    assert_eq!(first["data"]["id"], second["data"]["id"]);
    assert_ne!(first["data"]["remindAt"], second["data"]["remindAt"]);
    let (_, read) = call(mine(), "GET", thread, None).await;
    assert_eq!(read["data"]["remindAt"], second["data"]["remindAt"]);

    let id = format!("/{}", second["data"]["id"].as_str().expect("an id"));
    let (status, _) = call(app(&db, OUTSIDER, ALL), "DELETE", &id, None).await;
    assert_eq!(status, StatusCode::NOT_FOUND);
    let (status, _) = call(mine(), "DELETE", &id, None).await;
    assert_eq!(status, StatusCode::NO_CONTENT);
    let (_, read) = call(mine(), "GET", thread, None).await;
    assert_eq!(read["data"], Value::Null);
}

#[tokio::test]
async fn a_closed_mailbox_or_a_missing_permission_refuses() {
    let Some(db) = fixtures("mfudenied").await else {
        return;
    };
    let body = || Some(json!({ "messageId": "msg_mfudenied_sent", "remindAt": ahead(3) }));
    let thread = "?accountId=mail_mfudenied&threadId=thr_mfudenied";
    for (app, method, path, body) in [
        (app(&db, OUTSIDER, ALL), "POST", "", body()),
        (app(&db, OUTSIDER, ALL), "GET", thread, None),
        (app(&db, USER, &["messages:read"]), "POST", "", body()),
        (app(&db, USER, &["messages:create"]), "GET", thread, None),
    ] {
        let (status, answer) = call(app, method, path, body).await;
        assert_eq!(status, StatusCode::FORBIDDEN, "{method} {path}: {answer}");
    }
}
