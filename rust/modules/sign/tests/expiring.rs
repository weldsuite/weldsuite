//! `GET /api/sign/envelopes?expiresBefore=`: the requests out for signature
//! that expire soon, for the "Important dates" overview on the home page.
//!
//! Runs on the real tenant schema when `WELDSUITE_TEST_TENANT_URL` is set and
//! returns early otherwise. The sender is new on each run, so a shared
//! database does not matter.

#![allow(
    clippy::disallowed_methods,
    reason = "test fixtures are written in SQL"
)]

use std::sync::Arc;

use axum::Router;
use axum::body::{Body, to_bytes};
use http::{Request, StatusCode};
use serde_json::{Value, json};
use time::{Duration, OffsetDateTime};
use tower::ServiceExt;
use weldsuite_auth::AuthContext;
use weldsuite_catalogs::permission_keys::SIGN_ENVELOPES_READ;
use weldsuite_db::{PgPool, Tenant, TenantPermissionQueries, WorkspaceRestrictions, master_pool};
use weldsuite_events::{EntityEventPublisher, TaskTracker, iso_timestamp};
use weldsuite_kit::{ApiError, generate_id};
use weldsuite_permissions::{PermissionGate, Permissions, ResolvedPermissions};
use weldsuite_ports::DefaultFlags;
use weldsuite_sign::{Eidas, SignState, router};

/// The sign router for `user`, who may read their own requests.
fn app(db: PgPool, user: &str) -> Router {
    let state = SignState {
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
    };
    // The permissions are in the request, so the gate never asks.
    let gate = Arc::new(PermissionGate::new(|_| {
        Err::<TenantPermissionQueries, _>(ApiError::internal())
    }));
    let user = user.to_owned();
    let sign: Router = router(state, &gate);
    Router::new()
        .nest("/api/sign", sign)
        .layer(axum::middleware::from_fn(
            move |mut request: axum::extract::Request, next: axum::middleware::Next| {
                let extensions = request.extensions_mut();
                extensions.insert(AuthContext {
                    user_id: user.clone(),
                    org_id: Some("org_sign_expiring".to_owned()),
                    session_id: "sess_sign_expiring".to_owned(),
                    factor_verification_age: None,
                });
                extensions.insert(Tenant {
                    workspace_id: "ws_sign_expiring".to_owned(),
                    clerk_org_id: Some("org_sign_expiring".to_owned()),
                    db: db.clone(),
                    suspended: false,
                    restrictions: WorkspaceRestrictions::default(),
                });
                extensions.insert(Permissions::new(
                    ResolvedPermissions {
                        permissions: std::iter::once(SIGN_ENVELOPES_READ.to_owned()).collect(),
                        ..ResolvedPermissions::default()
                    },
                    None,
                    false,
                    user.clone(),
                ));
                next.run(request)
            },
        ))
}

async fn list(app: &Router, query: &str) -> (StatusCode, Value) {
    let request = Request::get(format!("/api/sign/envelopes?{query}"))
        .body(Body::empty())
        .expect("request");
    let response = app.clone().oneshot(request).await.expect("response");
    let status = response.status();
    let bytes = to_bytes(response.into_body(), usize::MAX)
        .await
        .expect("body");
    (status, serde_json::from_slice(&bytes).expect("json"))
}

/// A request of `sender`, titled after what it is, expiring in `days`.
async fn envelope(db: &PgPool, sender: &str, title: &str, status: &str, days: Option<i64>) {
    let now = OffsetDateTime::now_utc();
    let row = json!({
        "id": generate_id("env"), "kind": "envelope", "status": status, "title": title,
        "sender_user_id": sender, "signing_order_enabled": false,
        "expires_at": days.map(|d| iso_timestamp(now + Duration::days(d))),
        "created_at": iso_timestamp(now), "updated_at": iso_timestamp(now),
    });
    sqlx::query(
        "insert into sign_envelopes select * from jsonb_populate_record(null::sign_envelopes, $1)",
    )
    .bind(row)
    .execute(db)
    .await
    .expect("an envelope");
}

#[tokio::test]
async fn lists_the_open_requests_that_expire_first() {
    let Ok(url) = std::env::var("WELDSUITE_TEST_TENANT_URL") else {
        eprintln!("WELDSUITE_TEST_TENANT_URL not set; skipping");
        return;
    };
    let db = master_pool(&url, 1).expect("tenant pool");
    let sender = generate_id("user");
    let colleague = generate_id("user");
    envelope(&db, &sender, "later", "in_progress", Some(20)).await;
    envelope(&db, &sender, "soon", "sent", Some(2)).await;
    envelope(&db, &sender, "too far", "sent", Some(40)).await;
    envelope(&db, &sender, "already past", "sent", Some(-1)).await;
    envelope(&db, &sender, "no expiry", "sent", None).await;
    envelope(&db, &sender, "completed", "completed", Some(3)).await;
    envelope(&db, &sender, "draft", "draft", Some(3)).await;
    envelope(&db, &colleague, "not theirs", "sent", Some(3)).await;

    let app = app(db.clone(), &sender);
    let before = iso_timestamp(OffsetDateTime::now_utc() + Duration::days(30));
    let (status, body) = list(&app, &format!("folder=in_progress&expiresBefore={before}")).await;
    assert_eq!(status, StatusCode::OK, "{body}");
    let titles: Vec<&str> = body["data"]
        .as_array()
        .expect("rows")
        .iter()
        .filter_map(|row| row["title"].as_str())
        .collect();
    assert_eq!(titles, ["soon", "later"]);
    assert_eq!(body["pagination"]["totalCount"], 2);

    // A moment without seconds is valid too, and filters the same.
    let short = format!("{}Z", &before[..16]);
    let (_, body) = list(&app, &format!("folder=in_progress&expiresBefore={short}")).await;
    assert_eq!(body["pagination"]["totalCount"], 2, "{short}");

    // Without it the folder lists every open request, as before.
    let (_, body) = list(&app, "folder=in_progress").await;
    assert_eq!(body["pagination"]["totalCount"], 5);
    let refused = list(&app, "expiresBefore=tomorrow").await.0;

    // The lifecycle sweep's test expires whatever is past its date in this database.
    sqlx::query("delete from sign_envelopes where sender_user_id in ($1, $2)")
        .bind(&sender)
        .bind(&colleague)
        .execute(&db)
        .await
        .expect("clear");
    assert_eq!(refused, StatusCode::BAD_REQUEST);
}
