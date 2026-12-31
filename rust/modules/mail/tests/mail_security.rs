//! `/api/mail-security/settings` and "Report phishing", through the mail
//! router and the real schema (ADR MAIL-021).
//!
//! Runs when `WELDSUITE_TEST_MASTER_URL` and `WELDSUITE_TEST_TENANT_URL` are
//! set; otherwise returns early.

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
use tower::ServiceExt;
use weldsuite_auth::AuthContext;
use weldsuite_db::{PgPool, Tenant, TenantPermissionQueries, WorkspaceRestrictions, master_pool};
use weldsuite_events::{EntityEventPublisher, TaskTracker};
use weldsuite_kit::ApiError;
use weldsuite_mail::MailState;
use weldsuite_mail_domain::outbound::OutboundBindings;
use weldsuite_mail_domain::phishing::load_protection;
use weldsuite_permissions::{PermissionGate, Permissions, ResolvedPermissions};

const ADMIN: &str = "user_msec_admin";
const MEMBER: &str = "user_msec_member";

async fn run_sql(db: &PgPool, sql: &'static str) {
    sqlx::raw_sql(sql).execute(db).await.expect("sql");
}

async fn seed(tenant: &PgPool) {
    run_sql(
        tenant,
        "delete from mail_messages where account_id = 'mbx_msec';
         delete from mail_rules where account_id = 'mbx_msec';
         delete from mail_accounts where id = 'mbx_msec';
         delete from workspace_members where id in ('mbr_msec_1', 'mbr_msec_2');
         insert into workspace_members (id, user_id, email, role) values
           ('mbr_msec_1', 'user_msec_admin', 'admin@msec.test', 'ADMIN'),
           ('mbr_msec_2', 'user_msec_member', 'member@msec.test', 'MEMBER');
         insert into mail_accounts (id, name, email, is_shared)
           values ('mbx_msec', 'Inbox', 'inbox@msec.test', true);
         insert into mail_messages (id, account_id, message_id, \"from\", \"to\", subject, sent_date, labels, is_spam, dmarc_status) values
           ('msg_msec_1', 'mbx_msec', '<1@msec>', '{\"email\":\"Crook@evil-msec.test\"}', '[]', 'Pay', now(), '[\"INBOX\"]', false, 'pass'),
           ('msg_msec_2', 'mbx_msec', '<2@msec>', '{\"email\":\"victim@bank-msec.test\"}', '[]', 'Pay', now(), '[\"INBOX\"]', false, 'fail'),
           ('msg_msec_3', 'mbx_msec', '<3@msec>', '{\"email\":\"Admin@msec.test\"}', '[]', 'Pay', now(), '[\"INBOX\"]', false, 'none');",
    )
    .await;
}

fn app(master: &PgPool, tenant: &PgPool, user: &'static str) -> Router {
    let state = MailState {
        events: EntityEventPublisher::new(None, TaskTracker::new()),
        master: Some(master.clone()),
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
        env: Arc::new(HashMap::from([(
            "WELDMAIL_DOMAIN".to_owned(),
            "weldmail.eu".to_owned(),
        )])),
    };
    // The permissions are in the request, so the gate never asks.
    let gate = Arc::new(PermissionGate::new(|_| {
        Err::<TenantPermissionQueries, _>(ApiError::internal())
    }));
    let resolved = ResolvedPermissions {
        permissions: ["accounts:read", "accounts:update", "messages:update"]
            .map(str::to_owned)
            .to_vec(),
        ..ResolvedPermissions::default()
    };
    let api: Router = weldsuite_mail::router(state, &gate);
    let tenant = tenant.clone();
    Router::new()
        .nest("/api", api)
        .layer(axum::middleware::from_fn(
            move |mut request: axum::extract::Request, next: axum::middleware::Next| {
                let extensions = request.extensions_mut();
                extensions.insert(AuthContext {
                    user_id: user.to_owned(),
                    org_id: Some("org_msec".to_owned()),
                    session_id: "sess_msec".to_owned(),
                    factor_verification_age: None,
                });
                extensions.insert(Tenant {
                    workspace_id: "ws_msec".to_owned(),
                    clerk_org_id: Some("org_msec".to_owned()),
                    db: tenant.clone(),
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

async fn call(app: &Router, method: &str, path: &str, body: &Value) -> (StatusCode, Value) {
    let request = Request::builder()
        .method(method)
        .uri(format!("/api{path}"))
        .header("content-type", "application/json")
        .body(Body::from(body.to_string()))
        .expect("request");
    let response = app.clone().oneshot(request).await.expect("infallible");
    let status = response.status();
    let bytes = axum::body::to_bytes(response.into_body(), usize::MAX)
        .await
        .expect("body");
    (
        status,
        serde_json::from_slice(&bytes).unwrap_or(Value::Null),
    )
}

async fn labels(tenant: &PgPool, id: &str) -> Value {
    sqlx::query_scalar("select labels from mail_messages where id = $1")
        .bind(id)
        .fetch_one(tenant)
        .await
        .expect("the message")
}

async fn is_reported(tenant: &PgPool, sender: &str) -> bool {
    load_protection(tenant, sender)
        .await
        .expect("protection")
        .reported
}

#[tokio::test]
async fn an_admin_sets_the_level_and_anybody_reports_phishing() {
    let (Ok(master), Ok(tenant)) = (
        std::env::var("WELDSUITE_TEST_MASTER_URL"),
        std::env::var("WELDSUITE_TEST_TENANT_URL"),
    ) else {
        eprintln!("test databases not set; skipping");
        return;
    };
    let master = master_pool(&master, 2).expect("master pool");
    let tenant = master_pool(&tenant, 2).expect("tenant pool");
    seed(&tenant).await;
    let admin = app(&master, &tenant, ADMIN);
    let member = app(&master, &tenant, MEMBER);

    // The level: an admin's to change, everybody's to read.
    let path = "/mail-security/settings";
    let strict = json!({ "phishingProtection": "strict" });
    let (status, _) = call(&member, "PATCH", path, &strict).await;
    assert_eq!(status, StatusCode::FORBIDDEN);
    let (status, _) = call(
        &admin,
        "PATCH",
        path,
        &json!({ "phishingProtection": "off" }),
    )
    .await;
    assert_eq!(status, StatusCode::BAD_REQUEST);
    let (status, body) = call(&admin, "PATCH", path, &strict).await;
    assert_eq!((status, &body["data"]), (StatusCode::OK, &strict));
    let (_, body) = call(&member, "GET", path, &Value::Null).await;
    assert_eq!(body["data"], strict);
    let standard = json!({ "phishingProtection": "standard" });
    let (status, _) = call(&admin, "PATCH", path, &standard).await;
    assert_eq!(status, StatusCode::OK);

    // A report: to Spam, the sender blocked here and known everywhere.
    let report = |id: &str| format!("/mail-messages/{id}/report-phishing");
    let (status, body) = call(&member, "POST", &report("msg_msec_1"), &Value::Null).await;
    assert_eq!(status, StatusCode::OK, "{body}");
    assert_eq!(body["data"]["blockedSender"], "crook@evil-msec.test");
    assert_eq!(labels(&tenant, "msg_msec_1").await, json!(["SPAM"]));
    assert!(is_reported(&tenant, "crook@evil-msec.test").await);

    // An impersonated outsider and a colleague are not to blame.
    for (id, sender) in [
        ("msg_msec_2", "victim@bank-msec.test"),
        ("msg_msec_3", "admin@msec.test"),
    ] {
        let (status, body) = call(&member, "POST", &report(id), &Value::Null).await;
        assert_eq!(status, StatusCode::OK, "{body}");
        assert_eq!(body["data"]["blockedSender"], Value::Null);
        assert_eq!(labels(&tenant, id).await, json!(["SPAM"]));
        assert!(!is_reported(&tenant, sender).await);
    }

    // "Not spam" takes the report and the block back.
    let (status, body) = call(
        &member,
        "PATCH",
        "/mail-messages/msg_msec_1",
        &json!({ "isSpam": false }),
    )
    .await;
    assert_eq!(status, StatusCode::OK, "{body}");
    assert!(!is_reported(&tenant, "crook@evil-msec.test").await);
    let blocks: i64 = sqlx::query_scalar(
        "select count(*) from mail_rules where account_id = 'mbx_msec'
         and deleted_at is null and name like 'Block %'",
    )
    .fetch_one(&tenant)
    .await
    .expect("count");
    assert_eq!(blocks, 0);

    let (status, _) = call(&member, "POST", &report("msg_nowhere"), &Value::Null).await;
    assert_eq!(status, StatusCode::NOT_FOUND);
}
