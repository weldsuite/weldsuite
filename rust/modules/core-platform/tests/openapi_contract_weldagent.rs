//! The credits wallet as the native WeldAgent apps read it (Home's credits
//! card, the Credits screen and the out-of-credits notice in a chat,
//! `apps/mobile-shared/openapi/weldagent.yaml`), through `/api/credits` as
//! the server mounts it, on the real master schema
//! (`weldsuite_kit::openapi_contract`). The file's agent and chat operations
//! are checked in `modules/agent/tests/openapi_contract.rs`.
//!
//! Runs when `WELDSUITE_TEST_MASTER_URL` is set; otherwise returns early.
//! The wallet belongs to a workspace of the test's own, replaced at its
//! start: first a wallet with credits left, then one used up, then none at
//! all (made empty on the first read).

use std::sync::Arc;

use axum::Router;
use weldsuite_auth::AuthContext;
use weldsuite_core_platform::{
    AuditStreamGateway, AuditStreamTest, AuditStreamTestResult, CorePlatformState,
};
use weldsuite_db::{PgPool, Tenant, WorkspaceRestrictions, master_pool};
use weldsuite_events::{EntityEventPublisher, TaskTracker};
use weldsuite_kit::openapi_contract::Contract;
use weldsuite_permissions::{
    MemberRow, PermissionGate, PermissionQueries, Permissions, ResolvedPermissions,
};
use weldsuite_ports::BoxFuture;

const USER: &str = "user_openapi_contract_weldagent_credits";
const WORKSPACE: &str = "ws_openapi_contract_weldagent_credits";

const WORKSPACE_ROW: &str = "
insert into workspaces (id, name, slug) values
    ('ws_openapi_contract_weldagent_credits', 'Agent credits', 'ws_openapi_contract_weldagent_credits')
on conflict (id) do nothing;
";

/// A wallet of `balance` credits out of a monthly 1000, this month.
fn wallet(balance: i32) -> String {
    format!(
        "delete from workspace_credits where workspace_id = '{WORKSPACE}';
insert into workspace_credits (id, workspace_id, current_balance, plan_credits, monthly_allocation, rolled_over_credits, period_start, period_end) values
    ('wcr_contract_weldagent', '{WORKSPACE}', {balance}, 1000, 1000, 0, date_trunc('month', now()), date_trunc('month', now()) + interval '1 month');"
    )
}

/// The operation of weldagent.yaml this file checks.
const CREDITS_OPERATIONS: &[&str] = &["getCreditsBalance"];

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
        unreachable!("not used by credits")
    }
}

/// `/api/credits` behind the session, tenant and permission layers, for a
/// member without any particular permission (the wallet needs none).
fn app(master: &PgPool, tenant: &PgPool) -> Router {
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
    let db = tenant.clone();
    Router::new()
        .nest(
            "/api/credits",
            weldsuite_core_platform::credits(state, &gate),
        )
        .layer(axum::middleware::from_fn(
            move |mut request: axum::extract::Request, next: axum::middleware::Next| {
                request.extensions_mut().insert(AuthContext {
                    user_id: USER.to_owned(),
                    org_id: Some("org_openapi_contract_weldagent_credits".to_owned()),
                    session_id: "sess_openapi_contract_weldagent_credits".to_owned(),
                    factor_verification_age: None,
                });
                request.extensions_mut().insert(Tenant {
                    workspace_id: WORKSPACE.to_owned(),
                    clerk_org_id: Some("org_openapi_contract_weldagent_credits".to_owned()),
                    db: db.clone(),
                    suspended: false,
                    restrictions: WorkspaceRestrictions::default(),
                });
                request.extensions_mut().insert(Permissions::new(
                    ResolvedPermissions::default(),
                    None,
                    false,
                    USER.to_owned(),
                ));
                next.run(request)
            },
        ))
}

/// The wallet with credits left, used up, and not there yet.
#[tokio::test]
async fn the_credits_wallet_is_what_the_weldagent_apps_read() {
    let Ok(master_url) = std::env::var("WELDSUITE_TEST_MASTER_URL") else {
        eprintln!("WELDSUITE_TEST_MASTER_URL not set; skipping");
        return;
    };
    let master = master_pool(&master_url, 2).expect("master pool");
    // The wallet reads only the master database; the tenant is whatever the
    // test has (the master pool stands in without one).
    let tenant = match std::env::var("WELDSUITE_TEST_TENANT_URL") {
        Ok(url) if url != master_url => master_pool(&url, 2).expect("tenant pool"),
        _ => master.clone(),
    };
    sqlx::raw_sql(WORKSPACE_ROW)
        .execute(&master)
        .await
        .expect("workspace");
    let app = app(&master, &tenant);
    let contract = Contract::load("weldagent");

    sqlx::raw_sql(sqlx::AssertSqlSafe(wallet(640)))
        .execute(&master)
        .await
        .expect("wallet");
    let left = contract
        .success(&app, "getCreditsBalance", &[], &[], None)
        .await;
    assert_eq!(left["data"]["currentBalance"], 640, "{left}");
    assert_eq!(left["data"]["usagePercentage"], 36, "{left}");
    assert_eq!(left["data"]["isExhausted"], false, "{left}");

    sqlx::raw_sql(sqlx::AssertSqlSafe(wallet(0)))
        .execute(&master)
        .await
        .expect("wallet");
    let empty = contract
        .success(&app, "getCreditsBalance", &[], &[], None)
        .await;
    assert_eq!(empty["data"]["isExhausted"], true, "{empty}");
    assert_eq!(empty["data"]["isLow"], true, "{empty}");

    sqlx::raw_sql(sqlx::AssertSqlSafe(format!(
        "delete from workspace_credits where workspace_id = '{WORKSPACE}';"
    )))
    .execute(&master)
    .await
    .expect("no wallet");
    let first = contract
        .success(&app, "getCreditsBalance", &[], &[], None)
        .await;
    assert_eq!(first["data"]["currentBalance"], 0, "{first}");
    assert_eq!(first["data"]["usagePercentage"], 0, "{first}");

    contract.finish_only(CREDITS_OPERATIONS);
}
