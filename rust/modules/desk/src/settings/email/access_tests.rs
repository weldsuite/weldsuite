//! A private mailbox is connected to the helpdesk only after a second factor
//! (ADR SEC-022): its mail becomes tickets the agents read.
//!
//! Runs when `WELDSUITE_TEST_MASTER_URL` and `WELDSUITE_TEST_TENANT_URL` are
//! set; otherwise the test returns early. The databases are shared, so the
//! test's rows are named `deskstep`.

#![allow(
    clippy::disallowed_methods,
    reason = "test fixtures are written in SQL"
)]

use std::sync::Arc;

use axum::Router;
use axum::body::Body;
use http::{Request, StatusCode};
use serde_json::{Value, json};
use tower::ServiceExt;
use weldsuite_auth::{AuthContext, StepUpEnabled};
use weldsuite_db::{PgPool, Tenant, TenantPermissionQueries, WorkspaceRestrictions, master_pool};
use weldsuite_events::{EntityEventPublisher, TaskTracker};
use weldsuite_kit::ApiError;
use weldsuite_mail_domain::outbound::OutboundBindings;
use weldsuite_permissions::{PermissionGate, Permissions, ResolvedPermissions};

use crate::DeskState;

const ADMIN: &str = "user_deskstep_admin";
const PRIVATE: &str = "private@deskstep.test";
const SHARED: &str = "support@deskstep.test";

const CLEAN_MASTER: &str = "delete from mail_account_registry where email like '%@deskstep.test';
     delete from workspaces where id = 'ws_deskstep'";
const CLEAN: &str = "delete from mail_accounts where id like 'mail_deskstep%'";
const MAILBOXES: &str = "insert into mail_accounts
        (id, name, email, provider, status, is_shared, assigned_user_ids)
    values ('mail_deskstep_private', 'Colleague', 'private@deskstep.test', 'imap', 'active',
            false, '[\"user_deskstep_col\"]'),
           ('mail_deskstep_shared', 'Support', 'support@deskstep.test', 'imap', 'active',
            true, null)";

/// Minutes since the first and the second factor (-1: none).
const NO_SECOND_FACTOR: [f64; 2] = [1.0, -1.0];
const STALE: [f64; 2] = [90.0, 90.0];
const FRESH: [f64; 2] = [1.0, 1.0];

/// The desk router for the admin, whose factors are `ages` old, on an
/// install that asks for step-up.
fn app(master: &PgPool, db: &PgPool, ages: [f64; 2]) -> Router {
    let state = DeskState {
        events: EntityEventPublisher::new(None, TaskTracker::new()),
        realtime: None,
        files: None,
        cache: None,
        mail: None,
        workflow: Arc::new(weldsuite_desk_domain::workflow::Unavailable),
        http: None,
        push_http: None,
        outbound: OutboundBindings::default(),
        master: Some(master.clone()),
        assignment: None,
        ai: None,
    };
    // The permissions are in the request, so the gate never asks.
    let gate = Arc::new(PermissionGate::new(|_| {
        Err::<TenantPermissionQueries, _>(ApiError::internal())
    }));
    let resolved = ResolvedPermissions {
        permissions: vec!["settings:create".to_owned()],
        ..ResolvedPermissions::default()
    };
    let api: Router = crate::router(state, &gate);
    let db = db.clone();
    Router::new()
        .nest("/api", api)
        .layer(axum::middleware::from_fn(
            move |mut request: axum::extract::Request, next: axum::middleware::Next| {
                let extensions = request.extensions_mut();
                extensions.insert(StepUpEnabled);
                extensions.insert(AuthContext {
                    user_id: ADMIN.to_owned(),
                    org_id: Some("org_deskstep".to_owned()),
                    session_id: "sess_deskstep".to_owned(),
                    factor_verification_age: Some(ages),
                });
                extensions.insert(Tenant {
                    workspace_id: "ws_deskstep".to_owned(),
                    clerk_org_id: Some("org_deskstep".to_owned()),
                    db: db.clone(),
                    suspended: false,
                    restrictions: WorkspaceRestrictions::default(),
                });
                extensions.insert(Permissions::new(
                    resolved.clone(),
                    None,
                    false,
                    ADMIN.to_owned(),
                ));
                next.run(request)
            },
        ))
}

/// Connects `email`; the answer's status and error code.
async fn connect(app: Router, email: &str) -> (StatusCode, String) {
    let request = Request::builder()
        .method("POST")
        .uri("/api/helpdesk-email/addresses")
        .header("content-type", "application/json")
        .body(Body::from(json!({ "email": email }).to_string()))
        .expect("request");
    let response = app.oneshot(request).await.expect("infallible");
    let status = response.status();
    let bytes = axum::body::to_bytes(response.into_body(), usize::MAX)
        .await
        .expect("body");
    let body: Value = serde_json::from_slice(&bytes).unwrap_or(Value::Null);
    let code = body["error"]["code"].as_str().unwrap_or_default();
    (status, code.to_owned())
}

/// Whether the mailbox with `email` is connected to the helpdesk.
async fn connected(db: &PgPool, email: &str) -> bool {
    sqlx::query_as::<_, (bool,)>(
        "select coalesce(metadata->>'helpdeskEnabled', '') = 'true'
         from mail_accounts where email = $1",
    )
    .bind(email)
    .fetch_one(db)
    .await
    .expect("the mailbox")
    .0
}

#[tokio::test]
async fn a_private_mailbox_is_connected_only_with_a_fresh_second_factor() {
    let (Ok(master_url), Ok(tenant_url)) = (
        std::env::var("WELDSUITE_TEST_MASTER_URL"),
        std::env::var("WELDSUITE_TEST_TENANT_URL"),
    ) else {
        eprintln!("test databases not set; skipping");
        return;
    };
    let master = master_pool(&master_url, 2).expect("master pool");
    let db = master_pool(&tenant_url, 2).expect("tenant pool");
    sqlx::raw_sql(CLEAN_MASTER)
        .execute(&master)
        .await
        .expect("clean master");
    sqlx::raw_sql(CLEAN).execute(&db).await.expect("clean");
    sqlx::raw_sql(MAILBOXES)
        .execute(&db)
        .await
        .expect("mailboxes");
    // The registry's rows of the two mailboxes, as creating them leaves them.
    sqlx::raw_sql(
        "insert into workspaces (id, clerk_org_id, name, slug)
         values ('ws_deskstep', 'org_deskstep', 'Desk step', 'desk-step');
         insert into mail_account_registry (id, email, workspace_id, account_id)
         values ('reg_deskstep_private', 'private@deskstep.test', 'ws_deskstep', 'mail_deskstep_private'),
                ('reg_deskstep_shared', 'support@deskstep.test', 'ws_deskstep', 'mail_deskstep_shared')",
    )
    .execute(&master)
    .await
    .expect("registry");

    for (ages, code) in [
        (NO_SECOND_FACTOR, "MFA_REQUIRED"),
        (STALE, "REVERIFICATION_REQUIRED"),
    ] {
        assert_eq!(
            connect(app(&master, &db, ages), PRIVATE).await,
            (StatusCode::FORBIDDEN, code.to_owned())
        );
        assert!(!connected(&db, PRIVATE).await);
    }

    // Everyone may open the shared one already.
    let (status, code) = connect(app(&master, &db, NO_SECOND_FACTOR), SHARED).await;
    assert_eq!(status, StatusCode::CREATED, "{code}");
    let (status, code) = connect(app(&master, &db, FRESH), PRIVATE).await;
    assert_eq!(status, StatusCode::CREATED, "{code}");
    assert!(connected(&db, PRIVATE).await);

    sqlx::raw_sql(CLEAN_MASTER)
        .execute(&master)
        .await
        .expect("clean master");
    sqlx::raw_sql(CLEAN).execute(&db).await.expect("clean");
}
