//! WeldSign's Analytics overview and metrics (`/api/sign-analytics/overview`,
//! `/api/sign-analytics/metrics`; ADR EVT-023) through the sign routers, with
//! the session, tenant and permission layers a request carries.
//!
//! The permission and range checks run without a database. The rest runs on
//! the real tenant schema when `WELDSUITE_TEST_TENANT_URL` is set and
//! returns early otherwise. The database may be shared: every sender is new
//! on each run and the numbers are read by sender, never from the workspace
//! totals.

#![allow(
    clippy::disallowed_methods,
    reason = "test fixtures are written in SQL"
)]

use std::sync::Arc;

use axum::Router;
use axum::body::{Body, to_bytes};
use http::{Request, StatusCode};
use serde_json::{Value, json};
use tower::ServiceExt;
use weldsuite_auth::AuthContext;
use weldsuite_catalogs::permission_keys::{SIGN_ENVELOPES_MANAGE, SIGN_ENVELOPES_READ};
use weldsuite_db::{PgPool, Tenant, TenantPermissionQueries, WorkspaceRestrictions, master_pool};
use weldsuite_events::{EntityEventPublisher, TaskTracker};
use weldsuite_kit::ApiError;
use weldsuite_permissions::{PermissionGate, Permissions, ResolvedPermissions};
use weldsuite_ports::DefaultFlags;
use weldsuite_sign::{Eidas, SignState, analytics_router, router};

const ANALYTICS_READ: &str = "weldsign:analytics:read";
/// The month the fixtures are in, and the range the numbers are asked for.
const RANGE: &str = "2026-03-01..2026-03-31";

fn state() -> SignState {
    SignState {
        events: EntityEventPublisher::new(None, TaskTracker::new()),
        session_secret: None,
        files: None,
        master: None,
        mail: None,
        cache: None,
        flags: Arc::new(DefaultFlags),
        jobs: None,
        portal_url: None,
        environment: None,
        app_url: None,
        eidas: Eidas::default(),
    }
}

/// The sign routers for `user`, who holds `permissions`.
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
    let sign: Router = router(state(), &gate);
    let analytics: Router = analytics_router(state(), &gate);
    Router::new()
        .nest("/api/sign", sign)
        .nest("/api/sign-analytics", analytics)
        .layer(axum::middleware::from_fn(
            move |mut request: axum::extract::Request, next: axum::middleware::Next| {
                request.extensions_mut().insert(AuthContext {
                    user_id: user.clone(),
                    org_id: Some("org_sign_analytics".to_owned()),
                    session_id: "sess_sign_analytics".to_owned(),
                    factor_verification_age: None,
                });
                request.extensions_mut().insert(Tenant {
                    workspace_id: "ws_sign_analytics".to_owned(),
                    clerk_org_id: Some("org_sign_analytics".to_owned()),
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
        "user_sign_no_analytics",
        &[SIGN_ENVELOPES_READ],
    );
    let (status, _) = get(&reader, "/api/sign-analytics/overview").await;
    assert_eq!(status, StatusCode::FORBIDDEN);
    let body = json!({ "metrics": [{ "id": "sign.sent" }] });
    let (status, _) = post(&reader, "/api/sign-analytics/metrics", &body).await;
    assert_eq!(status, StatusCode::FORBIDDEN);
}

#[tokio::test]
async fn a_bad_range_or_body_is_refused() {
    let analyst = app(lazy_pool(), "user_sign_analyst", &[ANALYTICS_READ]);
    let (status, body) = get(&analyst, "/api/sign-analytics/overview?range=last_decade").await;
    assert_eq!(status, StatusCode::BAD_REQUEST, "{body}");
    let (status, body) = get(
        &analyst,
        "/api/sign-analytics/overview?range=2026-03-31..2026-03-01",
    )
    .await;
    assert_eq!(status, StatusCode::BAD_REQUEST, "{body}");
    let (status, body) = post(
        &analyst,
        "/api/sign-analytics/metrics",
        &json!({ "metrics": "sign.sent" }),
    )
    .await;
    assert_eq!(status, StatusCode::BAD_REQUEST, "{body}");
    // Nothing asked: refused before the database is read.
    let (status, body) = post(&analyst, "/api/sign-analytics/metrics", &json!({})).await;
    assert_eq!(status, StatusCode::BAD_REQUEST, "{body}");
}

/// An envelope of the fixture.
struct Envelope<'a> {
    id: &'a str,
    kind: &'a str,
    status: &'a str,
    sender: &'a str,
    sent_at: Option<&'a str>,
    completed_at: Option<&'a str>,
    expires_at: Option<&'a str>,
}

async fn envelope(db: &PgPool, row: &Envelope<'_>) {
    let row = json!({
        "id": row.id, "kind": row.kind, "status": row.status,
        "title": format!("Sign analytics {}", row.id),
        "sender_user_id": row.sender, "signing_order_enabled": false,
        "sent_at": row.sent_at, "completed_at": row.completed_at,
        "expires_at": row.expires_at,
        "created_at": "2026-02-20T09:00:00Z", "updated_at": "2026-02-20T09:00:00Z",
    });
    sqlx::query(
        "insert into sign_envelopes select * from jsonb_populate_record(null::sign_envelopes, $1)",
    )
    .bind(row)
    .execute(db)
    .await
    .expect("an envelope");
}

async fn recipient(
    db: &PgPool,
    envelope: &str,
    email: &str,
    status: &str,
    declined_at: Option<&str>,
) {
    let row = json!({
        "id": fresh("rcp_sa"), "envelope_id": envelope, "role": "signer", "name": "Signer",
        "email": email, "locale": "en", "routing_order": 1, "auth_mode": "link",
        "status": status, "reminders_sent": 0, "declined_at": declined_at,
        "created_at": "2026-02-20T09:00:00Z", "updated_at": "2026-02-20T09:00:00Z",
    });
    sqlx::query(
        "insert into sign_recipients select * from jsonb_populate_record(null::sign_recipients, $1)",
    )
    .bind(row)
    .execute(db)
    .await
    .expect("a recipient");
}

/// The member's envelopes in March 2026, and a colleague's sent to them.
///
/// The member sent four that count (completed after two hours, declined,
/// still out, and one that expired on 10 March without the sweep having
/// marked it), a template and a draft that never count; the colleague sent
/// one to the member's address, which only the manager's numbers count.
async fn seed(db: &PgPool, member: &str, member_email: &str, colleague: &str) -> Vec<String> {
    let ids: Vec<String> = (0..7).map(|_| fresh("env_sa")).collect();
    let id = |index: usize| ids[index].as_str();
    let mine = |index: usize, kind, status, sent_at, completed_at, expires_at| Envelope {
        id: id(index),
        kind,
        status,
        sender: member,
        sent_at,
        completed_at,
        expires_at,
    };
    let envelopes = [
        mine(
            0,
            "envelope",
            "completed",
            Some("2026-03-02T09:00:00Z"),
            Some("2026-03-02T11:00:00Z"),
            None,
        ),
        mine(
            1,
            "envelope",
            "declined",
            Some("2026-03-03T10:00:00Z"),
            None,
            None,
        ),
        mine(
            2,
            "envelope",
            "in_progress",
            Some("2026-03-05T10:00:00Z"),
            None,
            Some("2099-01-01T00:00:00Z"),
        ),
        mine(
            3,
            "envelope",
            "sent",
            Some("2026-03-06T10:00:00Z"),
            None,
            Some("2026-03-10T00:00:00Z"),
        ),
        mine(
            4,
            "template",
            "sent",
            Some("2026-03-07T10:00:00Z"),
            None,
            None,
        ),
        mine(5, "envelope", "draft", None, None, None),
        Envelope {
            sender: colleague,
            ..mine(
                6,
                "envelope",
                "sent",
                Some("2026-03-08T10:00:00Z"),
                None,
                None,
            )
        },
    ];
    for row in &envelopes {
        envelope(db, row).await;
    }
    recipient(
        db,
        id(1),
        "declines@example.com",
        "declined",
        Some("2026-03-04T12:00:00Z"),
    )
    .await;
    recipient(db, id(6), member_email, "sent", None).await;
    ids
}

/// Takes away the envelopes [`seed`] wrote. The tests share one tenant
/// database, and the overdue one would be expired by every later lifecycle
/// sweep.
async fn remove(db: &PgPool, envelopes: &[String]) {
    for sql in [
        "delete from sign_recipients where envelope_id = any($1)",
        "delete from sign_envelopes where id = any($1)",
    ] {
        sqlx::query(sql)
            .bind(envelopes)
            .execute(db)
            .await
            .expect("removed");
    }
}

/// The value of metric `index` of an answer.
fn value(metrics: &Value, index: usize) -> &Value {
    &metrics["data"]["results"][index]["value"]
}

/// The row of a breakdown with `key`, if any.
fn row<'a>(metrics: &'a Value, index: usize, key: &str) -> Option<&'a Value> {
    metrics["data"]["results"][index]["breakdown"]["rows"]
        .as_array()?
        .iter()
        .find(|row| row["key"] == key)
}

fn ask() -> Value {
    json!({
        "range": RANGE,
        "compare": false,
        "metrics": [
            { "id": "sign.sent" },
            { "id": "sign.completed" },
            { "id": "sign.declined" },
            { "id": "sign.time_to_sign" },
            { "id": "sign.outstanding" },
            { "id": "sign.sent", "groupBy": "sender" },
        ],
    })
}

#[tokio::test]
async fn a_member_counts_what_they_sent_and_a_manager_everything() {
    let Some(db) = tenant() else { return };
    // Ids are varchar(30): a prefix of at most 13 characters leaves room for
    // fresh()'s underscore and 16 hex digits.
    let member = fresh("user_sa");
    let colleague = fresh("user_sb");
    let email = format!("{member}@sign-analytics.test");
    let envelopes = seed(&db, &member, &email, &colleague).await;

    let analyst = app(db.clone(), &member, &[ANALYTICS_READ, SIGN_ENVELOPES_READ]);
    let (overview_status, overview) = get(
        &analyst,
        &format!("/api/sign-analytics/overview?range={RANGE}&compare=false"),
    )
    .await;
    let (status, metrics) = post(&analyst, "/api/sign-analytics/metrics", &ask()).await;
    let (list_status, list) = get(&analyst, "/api/sign/envelopes?limit=200").await;
    let manager = app(
        db.clone(),
        &fresh("user_sm"),
        &[ANALYTICS_READ, SIGN_ENVELOPES_MANAGE],
    );
    let (manager_status, workspace) = post(&manager, "/api/sign-analytics/metrics", &ask()).await;
    // Before any assertion, so a failing one leaves nothing behind.
    remove(&db, &envelopes).await;

    assert_eq!(overview_status, StatusCode::OK, "{overview}");
    assert_eq!(overview["data"]["app"], "weldsign");
    assert_eq!(overview["data"]["kpis"].as_array().map(Vec::len), Some(5));

    // The member: their four sent, never the template, the draft or the
    // colleague's request to them.
    assert_eq!(status, StatusCode::OK, "{metrics}");
    assert_eq!(value(&metrics, 0)["value"], 4, "sent: {metrics}");
    assert_eq!(value(&metrics, 1)["value"], 1, "completed: {metrics}");
    assert_eq!(value(&metrics, 2)["value"], 1, "declined: {metrics}");
    let time = value(&metrics, 3);
    assert_eq!(time["count"], 1, "{time}");
    assert_eq!(time["averageSeconds"], 2 * 3_600, "{time}");
    // The expired one is past its date, whatever its status says.
    assert_eq!(value(&metrics, 4)["value"], 1, "outstanding: {metrics}");
    let rows = metrics["data"]["results"][5]["breakdown"]["rows"]
        .as_array()
        .expect("rows");
    assert_eq!(rows.len(), 1, "{metrics}");
    assert_eq!(rows[0]["key"], member.as_str());

    // The member's count matches what their own list shows as theirs.
    assert_eq!(list_status, StatusCode::OK, "{list}");
    let listed = list["data"]
        .as_array()
        .expect("envelopes")
        .iter()
        .filter(|envelope| {
            envelope["senderUserId"] == member.as_str()
                && envelope["sentAt"]
                    .as_str()
                    .is_some_and(|at| ("2026-03-01".."2026-04-01").contains(&at))
        })
        .count();
    assert_eq!(listed, 4, "{list}");
    assert_eq!(value(&metrics, 0)["value"], listed, "{metrics}");

    // A manager sees the workspace: the colleague's request counts, per sender.
    assert_eq!(manager_status, StatusCode::OK, "{workspace}");
    let sent = |key: &str| row(&workspace, 5, key).map(|row| row["value"]["value"].clone());
    assert_eq!(sent(&member), Some(json!(4)), "{workspace}");
    assert_eq!(sent(&colleague), Some(json!(1)), "{workspace}");
}
