//! `POST /api/api-keys` and `/api/workspace-api-keys` per plan, on the real
//! master and tenant schema (built by `scripts/rust-test-db.ts`) when
//! `WELDSUITE_TEST_MASTER_URL` and `WELDSUITE_TEST_TENANT_URL` are set, and
//! returning early otherwise: a plan for private people mints no key, leaves
//! nothing behind and gives an existing key no more scopes; a plan for work
//! without `has_api_access` still does both.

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
use weldsuite_core_platform::{
    AuditStreamGateway, AuditStreamTest, AuditStreamTestResult, CorePlatformState,
};
use weldsuite_db::{PgPool, Tenant, WorkspaceRestrictions, master_pool};
use weldsuite_events::{EntityEventPublisher, TaskTracker};
use weldsuite_permissions::{
    MemberRow, PermissionGate, PermissionQueries, Permissions, ResolvedPermissions,
};
use weldsuite_ports::BoxFuture;

const USER: &str = "user_api_keys_plan";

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

struct NoAudit;

impl AuditStreamGateway for NoAudit {
    fn check_url(&self, raw: &str) -> Result<String, String> {
        Ok(raw.to_owned())
    }

    fn send_test<'a>(&'a self, _test: AuditStreamTest<'a>) -> BoxFuture<'a, AuditStreamTestResult> {
        unreachable!("not used by API keys")
    }
}

/// Both routers as the server serves them, for [`USER`] in `workspace`.
fn app(tenant: &PgPool, master: &PgPool, workspace: &str) -> Router {
    let state = CorePlatformState {
        events: EntityEventPublisher::new(None, TaskTracker::new()),
        realtime: None,
        cache: None,
        master: master.clone(),
        identity: None,
        audit_streams: Arc::new(NoAudit),
        top_up: None,
        ai: None,
        mail: None,
        sso: None,
    };
    let gate = Arc::new(PermissionGate::new(|_| Ok(NoQueries)));
    let tenant = Tenant {
        workspace_id: workspace.to_owned(),
        clerk_org_id: Some(format!("org_{workspace}")),
        db: tenant.clone(),
        suspended: false,
        restrictions: WorkspaceRestrictions::default(),
    };
    let auth = AuthContext {
        user_id: USER.to_owned(),
        org_id: Some(format!("org_{workspace}")),
        session_id: "sess_1".to_owned(),
        factor_verification_age: None,
    };
    let resolved = ResolvedPermissions {
        permissions: vec!["apikeys:create".to_owned(), "apikeys:update".to_owned()],
        ..ResolvedPermissions::default()
    };
    Router::new()
        .nest(
            "/personal",
            weldsuite_core_platform::api_keys(state.clone(), &gate),
        )
        .nest(
            "/workspace",
            weldsuite_core_platform::workspace_api_keys(state, &gate),
        )
        .layer(axum::middleware::from_fn(
            move |mut request: axum::extract::Request, next: axum::middleware::Next| {
                let permissions = Permissions::new(resolved.clone(), None, false, USER.to_owned());
                request.extensions_mut().insert(auth.clone());
                request.extensions_mut().insert(tenant.clone());
                request.extensions_mut().insert(permissions);
                next.run(request)
            },
        ))
}

async fn call(app: &Router, method: &str, path: &str, body: &Value) -> (StatusCode, Value) {
    let request = Request::builder()
        .method(method)
        .uri(path)
        .header("content-type", "application/json")
        .body(Body::from(body.to_string()))
        .expect("request");
    let response = app.clone().oneshot(request).await.expect("response");
    let status = response.status();
    let bytes = to_bytes(response.into_body(), usize::MAX)
        .await
        .expect("body");
    (status, serde_json::from_slice(&bytes).unwrap_or_default())
}

async fn mint(app: &Router, path: &str) -> (StatusCode, Value) {
    let body = json!({ "name": "Plan test", "scopes": ["contacts:read"] });
    call(app, "POST", path, &body).await
}

/// A workspace on a plan of its own without `has_api_access`.
async fn workspace(master: &PgPool, id: &str, features: &Value) {
    sqlx::query(
        "insert into plans (id, name, slug, features, has_api_access)
         values ('plan_' || $1, $1, $1, $2, false)
         on conflict (id) do update set features = excluded.features",
    )
    .bind(id)
    .bind(features)
    .execute(master)
    .await
    .expect("plan");
    sqlx::query(
        "insert into workspaces (id, name, slug, clerk_org_id, plan_id)
         values ($1, $1, $1, 'org_' || $1, 'plan_' || $1)
         on conflict (id) do update set plan_id = excluded.plan_id",
    )
    .bind(id)
    .execute(master)
    .await
    .expect("workspace");
}

async fn stored(tenant: &PgPool) -> i64 {
    sqlx::query_scalar(
        "select (select count(*) from api_keys where user_id = $1)
              + (select count(*) from workspace_api_keys where created_by = $1)",
    )
    .bind(USER)
    .fetch_one(tenant)
    .await
    .expect("count")
}

#[tokio::test]
async fn private_plans_mint_no_api_keys() {
    let (Ok(master_url), Ok(tenant_url)) = (
        std::env::var("WELDSUITE_TEST_MASTER_URL"),
        std::env::var("WELDSUITE_TEST_TENANT_URL"),
    ) else {
        eprintln!("WELDSUITE_TEST_MASTER_URL / WELDSUITE_TEST_TENANT_URL not set; skipping");
        return;
    };
    let master = master_pool(&master_url, 2).expect("master pool");
    let tenant = master_pool(&tenant_url, 2).expect("tenant pool");
    for table in [
        "delete from api_keys where user_id = $1",
        "delete from workspace_api_keys where created_by = $1",
    ] {
        sqlx::query(table)
            .bind(USER)
            .execute(&tenant)
            .await
            .expect("clean keys");
    }
    workspace(
        &master,
        "ws_keys_private",
        &json!({ "audience": "personal" }),
    )
    .await;
    workspace(&master, "ws_keys_work", &json!({})).await;

    let private = app(&tenant, &master, "ws_keys_private");
    for path in ["/personal", "/workspace"] {
        let (status, body) = mint(&private, path).await;
        assert_eq!(status, StatusCode::FORBIDDEN, "{path}: {body}");
        assert_eq!(body["error"]["code"], "PLAN_LIMIT_REACHED", "{path}");
    }
    assert_eq!(stored(&tenant).await, 0);

    let work = app(&tenant, &master, "ws_keys_work");
    for (path, method) in [("/personal", "PATCH"), ("/workspace", "PUT")] {
        let (status, body) = mint(&work, path).await;
        assert_eq!(status, StatusCode::CREATED, "{path}: {body}");
        let key = format!("{path}/{}", body["data"]["id"].as_str().expect("id"));

        // On the private plan the key can be renamed, with the scopes it
        // has, and can't gain one; on the plan for work it can.
        let same = json!({ "name": "Renamed", "scopes": ["contacts:read"] });
        let (status, body) = call(&private, method, &key, &same).await;
        assert_eq!(status, StatusCode::OK, "{path}: {body}");
        let wider = json!({ "scopes": ["contacts:read", "contacts:write"] });
        let (status, body) = call(&private, method, &key, &wider).await;
        assert_eq!(status, StatusCode::FORBIDDEN, "{path}: {body}");
        assert_eq!(body["error"]["code"], "PLAN_LIMIT_REACHED", "{path}");
        let (status, body) = call(&work, method, &key, &wider).await;
        assert_eq!(status, StatusCode::OK, "{path}: {body}");
    }
    assert_eq!(stored(&tenant).await, 2);
}
