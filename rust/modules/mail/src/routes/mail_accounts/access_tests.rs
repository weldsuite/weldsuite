//! Who may open a mailbox changes only after a second factor (ADR SEC-022),
//! through the mail router and the real tenant schema.
//!
//! Runs when `WELDSUITE_TEST_TENANT_URL` is set; otherwise the test returns
//! early. The database is shared, so the test's rows are named `mbxstep`.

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
use weldsuite_auth::{AuthContext, StepUpEnabled};
use weldsuite_db::{PgPool, Tenant, TenantPermissionQueries, WorkspaceRestrictions, master_pool};
use weldsuite_events::{EntityEventPublisher, TaskTracker};
use weldsuite_kit::ApiError;
use weldsuite_mail_domain::outbound::OutboundBindings;
use weldsuite_permissions::{PermissionGate, Permissions, ResolvedPermissions};

use crate::MailState;

const ADMIN: &str = "user_mbxstep_admin";
const COLLEAGUE: &str = "user_mbxstep_col";
const MAILBOX: &str = "/mail-accounts/mail_mbxstep";
const COLLEAGUES_ADDRESS: &str = "colleague@mbxstep.test";

const CLEAN: &str = "delete from mail_accounts where id in ('mail_mbxstep', 'mail_mbxstep_own');
     delete from workspace_members where id like 'mbr_mbxstep%';";

/// Minutes since the first and the second factor (-1: none).
const NO_SECOND_FACTOR: [f64; 2] = [1.0, -1.0];
const STALE: [f64; 2] = [90.0, 90.0];
const FRESH: [f64; 2] = [1.0, 1.0];

async fn run_sql(db: &PgPool, sql: &str) {
    sqlx::raw_sql(sqlx::AssertSqlSafe(sql.to_owned()))
        .execute(db)
        .await
        .expect("sql");
}

/// The mail router for the admin, whose factors are `ages` old, on an
/// install that asks for step-up.
fn app(db: &PgPool, ages: [f64; 2]) -> Router {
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
        permissions: ["accounts:read", "accounts:update", "accounts:delete"]
            .map(str::to_owned)
            .into_iter()
            .collect(),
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
                    org_id: Some("org_mbxstep".to_owned()),
                    session_id: "sess_mbxstep".to_owned(),
                    factor_verification_age: Some(ages),
                });
                extensions.insert(Tenant {
                    workspace_id: "ws_mbxstep".to_owned(),
                    clerk_org_id: Some("org_mbxstep".to_owned()),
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

/// The answer's status and error code.
async fn call(
    db: &PgPool,
    ages: [f64; 2],
    method: &str,
    path: &str,
    body: &Value,
) -> (StatusCode, String) {
    let request = Request::builder()
        .method(method)
        .uri(format!("/api{path}"))
        .header("content-type", "application/json")
        .body(if body.is_null() {
            Body::empty()
        } else {
            Body::from(body.to_string())
        })
        .expect("request");
    let response = app(db, ages).oneshot(request).await.expect("infallible");
    let status = response.status();
    let bytes = axum::body::to_bytes(response.into_body(), usize::MAX)
        .await
        .expect("body");
    let body: Value = serde_json::from_slice(&bytes).unwrap_or(Value::Null);
    let code = body["error"]["code"].as_str().unwrap_or_default();
    (status, code.to_owned())
}

/// Who the mailbox is assigned to; `None` once it is deleted.
async fn assigned(db: &PgPool) -> Option<Value> {
    sqlx::query_as::<_, (Value,)>(
        "select assigned_user_ids from mail_accounts
         where id = 'mail_mbxstep' and deleted_at is null",
    )
    .fetch_optional(db)
    .await
    .expect("the mailbox")
    .map(|(ids,)| ids)
}

async fn email_of(db: &PgPool, id: &str) -> String {
    sqlx::query_as::<_, (String,)>("select email from mail_accounts where id = $1")
        .bind(id)
        .fetch_one(db)
        .await
        .expect("the mailbox")
        .0
}

#[tokio::test]
#[allow(clippy::too_many_lines)] // one flow, way in by way in
async fn an_admin_opens_a_colleagues_mailbox_only_with_a_fresh_second_factor() {
    let Ok(url) = std::env::var("WELDSUITE_TEST_TENANT_URL") else {
        eprintln!("test database not set; skipping");
        return;
    };
    let db = master_pool(&url, 2).expect("tenant pool");
    run_sql(&db, CLEAN).await;
    run_sql(
        &db,
        &format!(
            "insert into workspace_members (id, user_id, role)
               values ('mbr_mbxstep_admin', '{ADMIN}', 'ADMIN'),
                      ('mbr_mbxstep_col', '{COLLEAGUE}', 'MEMBER');
             insert into mail_accounts (id, name, email, provider, is_shared, assigned_user_ids)
               values ('mail_mbxstep', 'Colleague', 'colleague@mbxstep.test', 'imap', false,
                       '[\"{COLLEAGUE}\"]'),
                      ('mail_mbxstep_own', 'Admin', 'admin@mbxstep.test', 'imap', false,
                       '[\"{ADMIN}\"]');"
        ),
    )
    .await;

    // Every way to the colleague's mail is refused, and changes nothing.
    let both = json!({ "isShared": false, "assignedUserIds": [COLLEAGUE, ADMIN] });
    let assign = format!("{MAILBOX}/assign-users");
    let none = Value::Null;
    for (method, path, body) in [
        ("PATCH", assign.as_str(), &both),
        ("PATCH", assign.as_str(), &json!({ "isShared": true })),
        ("PATCH", MAILBOX, &both),
        ("PATCH", MAILBOX, &json!({ "isShared": true })),
        ("PUT", MAILBOX, &json!({ "assignedUserIds": [] })),
        // Either frees the address for a new mailbox, which gets the mail.
        ("PATCH", MAILBOX, &json!({ "email": "parked@mbxstep.test" })),
        (
            "PUT",
            MAILBOX,
            &json!({ "email": "Colleague@mbxstep.test" }),
        ),
        ("DELETE", MAILBOX, &none),
    ] {
        for (ages, code) in [
            (NO_SECOND_FACTOR, "MFA_REQUIRED"),
            (STALE, "REVERIFICATION_REQUIRED"),
        ] {
            assert_eq!(
                call(&db, ages, method, path, body).await,
                (StatusCode::FORBIDDEN, code.to_owned()),
                "{method} {path} {body}"
            );
            assert_eq!(assigned(&db).await, Some(json!([COLLEAGUE])));
            assert_eq!(email_of(&db, "mail_mbxstep").await, COLLEAGUES_ADDRESS);
        }
    }

    // Nor does a mailbox of the admin's own take the colleague's address.
    let own = "/mail-accounts/mail_mbxstep_own";
    let taken = json!({ "email": COLLEAGUES_ADDRESS });
    let (status, _) = call(&db, FRESH, "PATCH", own, &taken).await;
    assert_eq!(status, StatusCode::CONFLICT);
    assert_eq!(
        email_of(&db, "mail_mbxstep_own").await,
        "admin@mbxstep.test"
    );

    // Other settings, and the same people, need no confirmation.
    let same = json!({ "isShared": false, "assignedUserIds": [COLLEAGUE] });
    for (path, body) in [
        (
            MAILBOX,
            &json!({ "displayName": "Colleague", "email": COLLEAGUES_ADDRESS }),
        ),
        (own, &json!({ "email": "admin.new@mbxstep.test" })),
        (assign.as_str(), &same),
    ] {
        let (status, code) = call(&db, NO_SECOND_FACTOR, "PATCH", path, body).await;
        assert_eq!(status, StatusCode::OK, "{path} {body}: {code}");
    }

    // With one, the admin gets in, and may leave again without.
    let (status, code) = call(&db, FRESH, "PATCH", &assign, &both).await;
    assert_eq!(status, StatusCode::OK, "{code}");
    assert_eq!(assigned(&db).await, Some(json!([COLLEAGUE, ADMIN])));
    let (status, code) = call(&db, NO_SECOND_FACTOR, "PATCH", &assign, &same).await;
    assert_eq!(status, StatusCode::OK, "{code}");
    assert_eq!(assigned(&db).await, Some(json!([COLLEAGUE])));

    run_sql(&db, CLEAN).await;
}
