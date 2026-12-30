//! WeldMail's Analytics overview and metrics (`/api/mail-analytics/overview`,
//! `/api/mail-analytics/metrics`; ADR EVT-023) through the mail router, with
//! the session, tenant and permission layers a request carries.
//!
//! The permission and range checks run without a database. The rest runs
//! on the real tenant schema when `WELDSUITE_TEST_TENANT_URL` is set and
//! returns early otherwise. The member is new on every run and gets a
//! mailbox of their own; a colleague's mailbox, assigned to someone else,
//! must never count. The database is shared, and its shared mailboxes are
//! open to every member, so the numbers are asked per mailbox
//! (`filters.mailboxId`), not read from the workspace totals.

#![allow(
    clippy::disallowed_methods,
    reason = "test fixtures are written in SQL"
)]

use std::collections::HashMap;
use std::sync::Arc;

use axum::Router;
use axum::body::{Body, to_bytes};
use http::{Request, StatusCode};
use serde_json::{Value, json};
use tower::ServiceExt;
use weldsuite_auth::AuthContext;
use weldsuite_catalogs::permission_keys::{ACCOUNTS_READ, MESSAGES_READ};
use weldsuite_db::{PgPool, Tenant, TenantPermissionQueries, WorkspaceRestrictions, master_pool};
use weldsuite_events::{EntityEventPublisher, TaskTracker};
use weldsuite_kit::ApiError;
use weldsuite_mail::MailState;
use weldsuite_mail_domain::outbound::OutboundBindings;
use weldsuite_permissions::{PermissionGate, Permissions, ResolvedPermissions};

const ANALYTICS_READ: &str = "weldmail:analytics:read";
/// The month the mail is in, and the range the numbers are asked for.
const RANGE: &str = "2026-03-01..2026-03-31";

fn state() -> MailState {
    MailState {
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
    }
}

/// The mail router for `user`, who holds `permissions`.
fn app(db: PgPool, user: &str, permissions: &[&str]) -> Router {
    // The permissions are in the request, so the gate never asks.
    let gate = Arc::new(PermissionGate::new(|_| {
        Err::<TenantPermissionQueries, _>(ApiError::internal())
    }));
    let resolved = ResolvedPermissions {
        permissions: permissions.iter().map(|p| (*p).to_owned()).collect(),
        ..ResolvedPermissions::default()
    };
    let user = user.to_owned();
    let api: Router = weldsuite_mail::router(state(), &gate);
    Router::new()
        .nest("/api", api)
        .layer(axum::middleware::from_fn(
            move |mut request: axum::extract::Request, next: axum::middleware::Next| {
                request.extensions_mut().insert(AuthContext {
                    user_id: user.clone(),
                    org_id: Some("org_mail_analytics".to_owned()),
                    session_id: "sess_mail_analytics".to_owned(),
                    factor_verification_age: None,
                });
                request.extensions_mut().insert(Tenant {
                    workspace_id: "ws_mail_analytics".to_owned(),
                    clerk_org_id: Some("org_mail_analytics".to_owned()),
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

async fn send(app: &Router, request: Request<Body>) -> (StatusCode, Value) {
    let response = app.clone().oneshot(request).await.expect("response");
    let status = response.status();
    let bytes = to_bytes(response.into_body(), usize::MAX)
        .await
        .expect("body");
    let json = serde_json::from_slice(&bytes)
        .unwrap_or_else(|_| Value::String(String::from_utf8_lossy(&bytes).into_owned()));
    (status, json)
}

async fn get(app: &Router, uri: &str) -> (StatusCode, Value) {
    let request = Request::get(uri).body(Body::empty()).expect("request");
    send(app, request).await
}

async fn post(app: &Router, uri: &str, body: &Value) -> (StatusCode, Value) {
    let request = Request::post(uri)
        .header("content-type", "application/json")
        .body(Body::from(body.to_string()))
        .expect("request");
    send(app, request).await
}

fn lazy_pool() -> PgPool {
    sqlx::postgres::PgPoolOptions::new()
        .acquire_timeout(std::time::Duration::from_millis(200))
        .connect_lazy("postgres://nobody@127.0.0.1:1/none")
        .expect("lazy pool")
}

fn tenant() -> Option<PgPool> {
    let Ok(url) = std::env::var("WELDSUITE_TEST_TENANT_URL") else {
        eprintln!("WELDSUITE_TEST_TENANT_URL not set; skipping");
        return None;
    };
    Some(master_pool(&url, 1).expect("tenant pool"))
}

fn fresh(prefix: &str) -> String {
    let nanos = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .expect("clock")
        .as_nanos();
    format!("{prefix}_{nanos:x}")
}

#[tokio::test]
async fn the_overview_and_metrics_need_analytics_read() {
    let reader = app(
        lazy_pool(),
        "user_mail_no_analytics",
        &[ACCOUNTS_READ, MESSAGES_READ],
    );
    let (status, _) = get(&reader, "/api/mail-analytics/overview").await;
    assert_eq!(status, StatusCode::FORBIDDEN);
    let body = json!({ "metrics": [{ "id": "mail.received" }] });
    let (status, _) = post(&reader, "/api/mail-analytics/metrics", &body).await;
    assert_eq!(status, StatusCode::FORBIDDEN);
}

#[tokio::test]
async fn a_bad_range_or_body_is_refused() {
    let analyst = app(lazy_pool(), "user_mail_analyst", &[ANALYTICS_READ]);
    let (status, body) = get(&analyst, "/api/mail-analytics/overview?range=last_decade").await;
    assert_eq!(status, StatusCode::BAD_REQUEST, "{body}");
    let (status, body) = get(
        &analyst,
        "/api/mail-analytics/overview?range=2026-03-31..2026-03-01",
    )
    .await;
    assert_eq!(status, StatusCode::BAD_REQUEST, "{body}");
    let (status, body) = post(&analyst, "/api/mail-analytics/metrics", &json!({})).await;
    assert_eq!(status, StatusCode::BAD_REQUEST, "{body}");
}

/// One message of the fixture.
struct Mail<'a> {
    thread: &'a str,
    /// `inbound` mail is received; `sent` is a sent copy.
    source: &'a str,
    labels: &'a str,
    /// `2026-03-DD HH:MM`, in UTC.
    at: &'a str,
    send_status: Option<&'a str>,
    draft: bool,
    deleted: bool,
}

const fn received<'a>(thread: &'a str, labels: &'a str, at: &'a str) -> Mail<'a> {
    Mail {
        thread,
        source: "inbound",
        labels,
        at,
        send_status: None,
        draft: false,
        deleted: false,
    }
}

const fn sent<'a>(thread: &'a str, at: &'a str) -> Mail<'a> {
    Mail {
        thread,
        source: "sent",
        labels: r#"["SENT"]"#,
        at,
        send_status: Some("sent"),
        draft: false,
        deleted: false,
    }
}

async fn mailbox(db: &PgPool, id: &str, assigned_to: &str) {
    sqlx::query(
        "insert into mail_accounts (id, name, email, assigned_user_ids) \
         values ($1, 'Mail analytics test', $1 || '@mail-analytics.test', \
             jsonb_build_array($2::text))",
    )
    .bind(id)
    .bind(assigned_to)
    .execute(db)
    .await
    .expect("a mailbox");
}

async fn insert(db: &PgPool, account: &str, mail: &Mail<'_>) {
    let id = fresh("msg_ma");
    let thread = format!("{account}_{}", mail.thread);
    sqlx::query(
        "insert into mail_messages (id, account_id, message_id, thread_id, \"from\", \"to\", \
             subject, sent_date, received_date, labels, source, send_status, is_draft, \
             deleted_at) \
         values ($1, $2, '<' || $1 || '@mail-analytics.test>', $3, \
             '{\"email\": \"someone@example.com\"}'::jsonb, \
             '[{\"email\": \"someone@example.com\"}]'::jsonb, 'Mail analytics test', \
             ('2026-' || $4)::timestamp, \
             case when $5 = 'inbound' then ('2026-' || $4)::timestamp end, \
             $6::jsonb, $5, $7, $8, case when $9 then now() at time zone 'utc' end)",
    )
    .bind(&id)
    .bind(account)
    .bind(&thread)
    .bind(mail.at)
    .bind(mail.source)
    .bind(mail.labels)
    .bind(mail.send_status)
    .bind(mail.draft)
    .bind(mail.deleted)
    .execute(db)
    .await
    .expect("a message");
}

/// The member's mailbox in March 2026, and a colleague's that must not
/// count.
///
/// The member's: four received messages that count (an answered thread,
/// one waiting in the inbox, an archived one, a promotion), spam and a
/// deleted message that don't; two sends that count (the reply two hours
/// after the first message, a new thread), a scheduled send and a draft
/// that don't.
async fn seed(db: &PgPool, own: &str, colleague: &str, member: &str) {
    mailbox(db, own, member).await;
    mailbox(db, colleague, &fresh("user_ma_colleague")).await;
    let inbox = r#"["INBOX"]"#;
    let mail = [
        received("answered", inbox, "03-02 09:00"),
        sent("answered", "03-02 11:00"),
        received("waiting", inbox, "03-03 10:00"),
        received("archived", r#"["ARCHIVE"]"#, "03-04 10:00"),
        received("promotion", r#"["PROMOTIONS"]"#, "03-05 10:00"),
        received("spam", r#"["SPAM"]"#, "03-06 10:00"),
        Mail {
            deleted: true,
            ..received("deleted", inbox, "03-07 10:00")
        },
        sent("outbound", "03-08 10:00"),
        Mail {
            send_status: Some("scheduled"),
            ..sent("scheduled", "03-09 10:00")
        },
        Mail {
            draft: true,
            labels: r#"["DRAFT"]"#,
            send_status: None,
            ..sent("draft", "03-10 10:00")
        },
    ];
    for message in &mail {
        insert(db, own, message).await;
    }
    for message in [
        received("theirs", inbox, "03-02 09:00"),
        sent("theirs", "03-02 10:00"),
    ] {
        insert(db, colleague, &message).await;
    }
}

#[tokio::test]
async fn every_number_counts_the_mailboxes_the_member_opens() {
    let Some(db) = tenant() else { return };
    let member = fresh("user_ma");
    let own = fresh("macc_ma");
    // Ids are varchar(30): a prefix of at most 13 characters leaves room for
    // fresh()'s underscore and 16 hex digits.
    let colleague = fresh("macc_mb");
    seed(&db, &own, &colleague, &member).await;
    let analyst = app(db.clone(), &member, &[ANALYTICS_READ]);

    let (status, overview) = get(
        &analyst,
        &format!("/api/mail-analytics/overview?range={RANGE}&compare=false"),
    )
    .await;
    assert_eq!(status, StatusCode::OK, "{overview}");
    assert_eq!(overview["data"]["app"], "weldmail");
    assert_eq!(
        overview["data"]["kpis"].as_array().map(Vec::len),
        Some(4),
        "{overview}"
    );

    let ask = |mailbox: &str| {
        let filters = json!({ "mailboxId": mailbox });
        json!({
            "range": RANGE,
            "compare": false,
            "metrics": [
                { "id": "mail.received", "filters": filters },
                { "id": "mail.sent", "filters": filters },
                { "id": "mail.first_reply_time", "filters": filters },
                { "id": "mail.unanswered_threads", "filters": filters },
                { "id": "mail.received", "groupBy": "mailbox", "filters": filters },
            ],
        })
    };

    let (status, metrics) = post(&analyst, "/api/mail-analytics/metrics", &ask(&own)).await;
    assert_eq!(status, StatusCode::OK, "{metrics}");
    let results = metrics["data"]["results"].as_array().expect("results");
    assert_eq!(results[0]["value"]["value"], 4, "received: {metrics}");
    assert_eq!(results[1]["value"]["value"], 2, "sent: {metrics}");
    // The answered thread: received at 09:00, answered at 11:00.
    let reply = &results[2]["value"];
    assert_eq!(reply["count"], 1, "{reply}");
    assert_eq!(reply["averageSeconds"], 2 * 3_600, "{reply}");
    assert_eq!(results[3]["value"]["value"], 1, "unanswered: {metrics}");
    let rows = results[4]["breakdown"]["rows"].as_array().expect("rows");
    assert_eq!(rows.len(), 1, "{metrics}");
    assert_eq!(rows[0]["key"], own.as_str());
    assert_eq!(rows[0]["label"], "Mail analytics test");

    // The colleague's mailbox is not the member's to open: nothing counts.
    let (status, metrics) = post(&analyst, "/api/mail-analytics/metrics", &ask(&colleague)).await;
    assert_eq!(status, StatusCode::OK, "{metrics}");
    let results = metrics["data"]["results"].as_array().expect("results");
    assert_eq!(results[0]["value"]["value"], 0, "{metrics}");
    assert_eq!(results[1]["value"]["value"], 0, "{metrics}");
    assert_eq!(results[2]["value"]["count"], 0, "{metrics}");
    assert_eq!(results[3]["value"]["value"], 0, "{metrics}");
}
