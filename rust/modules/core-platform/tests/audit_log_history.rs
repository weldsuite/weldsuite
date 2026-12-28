//! `/api/audit-logs` goes back as far as the workspace's plan shows
//! (`limits.historyDays`): older entries are left out, not deleted. Against
//! the real schema.
//!
//! Runs when `WELDSUITE_TEST_MASTER_URL` and `WELDSUITE_TEST_TENANT_URL` are
//! set; otherwise returns early. Its rows are named `ahist`.

#![allow(
    clippy::disallowed_methods,
    reason = "test fixtures are written in SQL"
)]

use std::sync::Arc;

use axum::Router;
use axum::body::{Body, to_bytes};
use axum::extract::Request;
use axum::middleware::Next;
use http::StatusCode;
use serde_json::{Value, json};
use tower::ServiceExt;
use weldsuite_auth::AuthContext;
use weldsuite_core_platform::{AuditStreamGateway, AuditStreamTest, CorePlatformState};
use weldsuite_db::{
    MasterDb, PgPool, Tenant, TenantPermissionQueries, WorkspaceRestrictions, master_pool,
};
use weldsuite_events::{EntityEventPublisher, TaskTracker};
use weldsuite_kit::ApiError;
use weldsuite_permissions::{PermissionGate, Permissions, ResolvedPermissions};
use weldsuite_ports::BoxFuture;

const OWNER: &str = "user_ahist";

struct NoAudit;

impl AuditStreamGateway for NoAudit {
    fn check_url(&self, raw: &str) -> Result<String, String> {
        Ok(raw.to_owned())
    }

    fn send_test<'a>(
        &'a self,
        _test: AuditStreamTest<'a>,
    ) -> BoxFuture<'a, weldsuite_core_platform::AuditStreamTestResult> {
        unreachable!("not used here")
    }
}

async fn run_sql(db: &PgPool, sql: &'static str) {
    sqlx::raw_sql(sql).execute(db).await.expect("sql");
}

async fn clean(master: &PgPool, tenant: &PgPool) {
    run_sql(
        master,
        "delete from workspaces where id like 'ws_ahist%';
         delete from plans where id like 'plan_ahist%';",
    )
    .await;
    run_sql(tenant, "delete from audit_logs where id like 'al_ahist%'").await;
}

/// `/api/audit-logs` of `workspace`. Each plan has a workspace of its own,
/// because a workspace's limits are kept for a minute.
fn app(master: &PgPool, tenant: &PgPool, workspace: &'static str) -> Router {
    // The permissions are in the request, so the gate never asks.
    let gate = Arc::new(PermissionGate::new(|_| {
        Err::<TenantPermissionQueries, _>(ApiError::internal())
    }));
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
    let (master, tenant) = (master.clone(), tenant.clone());
    weldsuite_core_platform::audit_logs(state, &gate).layer(axum::middleware::from_fn(
        move |mut request: Request, next: Next| {
            let extensions = request.extensions_mut();
            extensions.insert(AuthContext {
                user_id: OWNER.to_owned(),
                org_id: None,
                session_id: String::new(),
                factor_verification_age: None,
            });
            extensions.insert(MasterDb(master.clone()));
            extensions.insert(Tenant {
                workspace_id: workspace.to_owned(),
                clerk_org_id: None,
                db: tenant.clone(),
                suspended: false,
                restrictions: WorkspaceRestrictions::default(),
            });
            extensions.insert(Permissions::new(
                ResolvedPermissions {
                    permissions: vec!["general:read".to_owned()],
                    ..ResolvedPermissions::default()
                },
                None,
                false,
                OWNER.to_owned(),
            ));
            next.run(request)
        },
    ))
}

async fn get(app: &Router, path: &str) -> Value {
    let request = Request::builder()
        .uri(path)
        .body(Body::empty())
        .expect("request");
    let response = app.clone().oneshot(request).await.expect("infallible");
    let status = response.status();
    let bytes = to_bytes(response.into_body(), usize::MAX)
        .await
        .expect("body");
    let body: Value = serde_json::from_slice(&bytes).unwrap_or(Value::Null);
    assert_eq!(status, StatusCode::OK, "{path}: {body}");
    body
}

fn ids(body: &Value) -> Vec<&str> {
    let rows = body["data"].as_array().expect("rows");
    rows.iter().filter_map(|row| row["id"].as_str()).collect()
}

#[tokio::test]
async fn the_log_goes_back_as_far_as_the_plan_shows() {
    let (Ok(master), Ok(tenant)) = (
        std::env::var("WELDSUITE_TEST_MASTER_URL"),
        std::env::var("WELDSUITE_TEST_TENANT_URL"),
    ) else {
        eprintln!("test databases not set; skipping");
        return;
    };
    let master = master_pool(&master, 2).expect("master pool");
    let tenant = master_pool(&tenant, 2).expect("tenant pool");
    clean(&master, &tenant).await;
    run_sql(
        &master,
        r#"insert into plans (id, name, slug, price_monthly, price_yearly, currency, features) values
             ('plan_ahist_week', 'Week', 'ahist-week', 5, 50, 'EUR',
              '{"limits": {"historyDays": {"audit_log": 7}}}'),
             ('plan_ahist_all', 'All', 'ahist-all', 5, 50, 'EUR',
              '{"limits": {"historyDays": {"audit_log": null}}}');
           insert into workspaces (id, name, slug, plan_id) values
             ('ws_ahist_week', 'Week', 'ahist-week', 'plan_ahist_week'),
             ('ws_ahist_all', 'All', 'ahist-all', 'plan_ahist_all');"#,
    )
    .await;
    run_sql(
        &tenant,
        "insert into audit_logs
             (id, entity_type, entity_id, action, description, performed_by, created_at) values
           ('al_ahist_new', 'company', 'co_ahist', 'updated', 'New', 'user_ahist', now()),
           ('al_ahist_old', 'company', 'co_ahist', 'created', 'Old', 'user_ahist',
            now() - interval '8 days');",
    )
    .await;

    let week = app(&master, &tenant, "ws_ahist_week");
    let all = app(&master, &tenant, "ws_ahist_all");
    for path in [
        "/?entityId=co_ahist",
        "/?entityId=co_ahist&startDate=2020-01-01",
        "/company/co_ahist",
    ] {
        let shown = get(&week, path).await;
        assert_eq!(ids(&shown), ["al_ahist_new"], "{path}");
        let shown = get(&all, path).await;
        assert_eq!(ids(&shown), ["al_ahist_new", "al_ahist_old"], "{path}");
    }
    let page = get(&week, "/?entityId=co_ahist").await;
    assert_eq!(page["pagination"]["totalCount"], json!(1));
    // By its own address an old entry still opens.
    let one = get(&week, "/al_ahist_old").await;
    assert_eq!(one["data"]["description"], "Old");

    clean(&master, &tenant).await;
}
