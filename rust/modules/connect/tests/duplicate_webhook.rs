//! A duplicated workflow has a webhook address of its own, and so does one
//! that goes live from the list without being saved in the editor first.
//!
//! Needs `WELDSUITE_TEST_MASTER_URL` and `WELDSUITE_TEST_TENANT_URL` (built
//! by `scripts/rust-test-db.ts`); skips without them. Ids are fresh, so runs
//! share the databases.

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
use weldsuite_connect::ConnectState;
use weldsuite_db::{Tenant, WorkspaceRestrictions, master_pool};
use weldsuite_events::{EntityEventPublisher, TaskTracker};
use weldsuite_kit::generate_id;
use weldsuite_permissions::{
    MemberRow, PermissionGate, PermissionQueries, Permissions, ResolvedPermissions,
};

const USER: &str = "user_duplicate_webhook";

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

fn app(master: &PgPool, tenant: &PgPool) -> Router {
    let gate = Arc::new(PermissionGate::new(|_| Ok(NoQueries)));
    let state = ConnectState {
        events: EntityEventPublisher::new(None, TaskTracker::new()),
        cache: None,
        master: Some(master.clone()),
        http: None,
        feed_http: None,
        jobs: None,
        tenants: None,
        env: Arc::new(HashMap::new()),
        trusted_proxies: 0,
        ai: None,
    };
    let resolved = ResolvedPermissions {
        permissions: ["workflows:read", "workflows:create", "workflows:update"]
            .iter()
            .map(|p| (*p).to_owned())
            .collect(),
        ..ResolvedPermissions::default()
    };
    let db = tenant.clone();
    Router::new()
        .nest("/api", weldsuite_connect::router(state, &gate))
        .layer(axum::middleware::from_fn(
            move |mut request: axum::extract::Request, next: axum::middleware::Next| {
                let extensions = request.extensions_mut();
                extensions.insert(AuthContext {
                    user_id: USER.to_owned(),
                    org_id: Some("org_duplicate_webhook".to_owned()),
                    session_id: "sess_duplicate_webhook".to_owned(),
                    factor_verification_age: None,
                });
                extensions.insert(Tenant {
                    workspace_id: "ws_duplicate_webhook".to_owned(),
                    clerk_org_id: Some("org_duplicate_webhook".to_owned()),
                    db: db.clone(),
                    suspended: false,
                    restrictions: WorkspaceRestrictions::default(),
                });
                extensions.insert(Permissions::new(
                    resolved.clone(),
                    None,
                    false,
                    USER.to_owned(),
                ));
                next.run(request)
            },
        ))
}

async fn send(app: &Router, method: &str, path: &str, body: &Value) -> (StatusCode, Value) {
    let request = Request::builder()
        .method(method)
        .uri(path)
        .header("content-type", "application/json")
        .body(Body::from(body.to_string()))
        .unwrap();
    let response = app.clone().oneshot(request).await.unwrap();
    let status = response.status();
    let bytes = to_bytes(response.into_body(), usize::MAX).await.unwrap();
    (status, serde_json::from_slice(&bytes).unwrap_or_default())
}

/// The live webhooks of a workflow: id, trigger and whether it takes calls.
async fn webhooks(db: &PgPool, workflow: &str) -> Vec<(String, String, bool)> {
    sqlx::query_as(
        "select id, trigger_id, is_enabled from workflow_webhooks
          where workflow_id = $1 and deleted_at is null order by id",
    )
    .bind(workflow)
    .fetch_all(db)
    .await
    .unwrap()
}

#[tokio::test]
async fn a_copy_has_its_own_webhook_and_so_does_one_that_goes_live() {
    let (Ok(master), Ok(tenant)) = (
        std::env::var("WELDSUITE_TEST_MASTER_URL"),
        std::env::var("WELDSUITE_TEST_TENANT_URL"),
    ) else {
        eprintln!("WELDSUITE_TEST_MASTER_URL or WELDSUITE_TEST_TENANT_URL not set; skipping");
        return;
    };
    let master = master_pool(&master, 2).unwrap();
    let db = master_pool(&tenant, 2).unwrap();
    let app = app(&master, &db);
    let original = generate_id("wf");
    sqlx::query(
        "insert into workflows (id, name, status, triggers, steps, created_by)
         values ($1, 'Orders', 'draft', $2, $3, $4)",
    )
    .bind(&original)
    .bind(json!([{ "id": "t1", "type": "webhook", "config": { "type": "webhook", "method": "POST" } }]))
    .bind(json!([{ "id": "s1", "type": "send_notification", "name": "Tell", "config": { "title": "New order" } }]))
    .bind(USER)
    .execute(&db)
    .await
    .unwrap();

    let (status, body) = send(
        &app,
        "POST",
        &format!("/api/workflows/{original}/duplicate"),
        &json!({}),
    )
    .await;
    assert_eq!(status, StatusCode::CREATED, "{body}");
    let copy = body["data"]["id"].as_str().unwrap().to_owned();
    let copied = webhooks(&db, &copy).await;
    assert_eq!(copied.len(), 1, "{copied:?}");
    assert_eq!((copied[0].1.as_str(), copied[0].2), ("t1", true));

    // The original was never saved in the editor, so it has none until it
    // goes live; going live again keeps the address.
    let before = webhooks(&db, &original).await;
    assert_eq!(before.len(), 0, "{before:?}");
    let path = format!("/api/workflows/{original}/status");
    let mut address = None;
    for status in ["active", "paused", "active"] {
        let (code, body) = send(&app, "PATCH", &path, &json!({ "status": status })).await;
        assert_eq!(code, StatusCode::OK, "{body}");
        let live = webhooks(&db, &original).await;
        assert_eq!(live.len(), 1, "{status}: {live:?}");
        assert_eq!(*address.get_or_insert(live[0].0.clone()), live[0].0);
    }
    assert_ne!(address.as_deref(), Some(copied[0].0.as_str()));

    for id in [&original, &copy] {
        for sql in [
            "delete from workflow_webhooks where workflow_id = $1",
            "delete from workflows where id = $1",
        ] {
            sqlx::query(sql).bind(id).execute(&db).await.unwrap();
        }
    }
}
