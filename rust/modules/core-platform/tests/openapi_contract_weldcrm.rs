//! A record's history as the native WeldCRM apps read it (the History tab
//! of a company or person, `listRecordHistory` in
//! `apps/mobile-shared/openapi/weldcrm.yaml`), through `/api/audit-logs` as
//! the server mounts it, on the real tenant schema
//! (`weldsuite_kit::openapi_contract`). The file's CRM operations are
//! checked in `modules/crm/tests/openapi_contract.rs`.
//!
//! Runs when `WELDSUITE_TEST_TENANT_URL` is set; otherwise returns early.
//! The test's entries are on a record id of its own, replaced at its start.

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

const USER: &str = "user_openapi_contract_crm_history";
const COMPANY: &str = "comp_contract_crm_history";

/// A change by a member, with the fields it changed, and an entry the
/// system wrote without a performer: the list's nullable fields both ways.
const FIXTURES: &str = "
delete from audit_logs where entity_type = 'company' and entity_id = 'comp_contract_crm_history';
insert into audit_logs (id, entity_type, entity_id, action, description, changes, performed_by, performed_by_name, created_at) values
    ('aud_contract_crm_a', 'company', 'comp_contract_crm_history', 'updated', 'Changed the industry', '{\"industry\":{\"old\":\"Retail\",\"new\":\"Software\"}}', 'user_openapi_contract_crm_history', 'Cora Owner', now() - interval '1 minute'),
    ('aud_contract_crm_b', 'company', 'comp_contract_crm_history', 'created', 'Created the company', null, null, null, now() - interval '2 days');
";

const CLEAN: &str = "delete from audit_logs where entity_type = 'company' and entity_id = 'comp_contract_crm_history';";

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
        unreachable!("not used by the record history")
    }
}

/// `/api/audit-logs` behind the session, tenant and permission layers, for
/// a workspace member (`general:read`).
fn app(tenant: &PgPool) -> Router {
    let state = CorePlatformState {
        events: EntityEventPublisher::new(None, TaskTracker::new()),
        realtime: None,
        cache: None,
        master: tenant.clone(),
        identity: None,
        audit_streams: Arc::new(NoAudit),
        top_up: None,
        ai: None,
        mail: None,
        sso: None,
    };
    let gate = Arc::new(PermissionGate::new(|_| Ok(NoQueries)));
    let resolved = ResolvedPermissions {
        permissions: vec!["general:read".to_owned(), "companies:read".to_owned()],
        ..ResolvedPermissions::default()
    };
    let db = tenant.clone();
    Router::new()
        .nest(
            "/api/audit-logs",
            weldsuite_core_platform::audit_logs(state, &gate),
        )
        .layer(axum::middleware::from_fn(
            move |mut request: axum::extract::Request, next: axum::middleware::Next| {
                request.extensions_mut().insert(AuthContext {
                    user_id: USER.to_owned(),
                    org_id: Some("org_openapi_contract_crm_history".to_owned()),
                    session_id: "sess_openapi_contract_crm_history".to_owned(),
                    factor_verification_age: None,
                });
                request.extensions_mut().insert(Tenant {
                    workspace_id: "ws_openapi_contract_crm_history".to_owned(),
                    clerk_org_id: Some("org_openapi_contract_crm_history".to_owned()),
                    db: db.clone(),
                    suspended: false,
                    restrictions: WorkspaceRestrictions::default(),
                });
                request.extensions_mut().insert(Permissions::new(
                    resolved.clone(),
                    None,
                    false,
                    USER.to_owned(),
                ));
                next.run(request)
            },
        ))
}

/// The company's history, newest first, with and without a performer, and
/// a record without any.
#[tokio::test]
async fn record_history_is_what_the_weldcrm_apps_read() {
    let Ok(url) = std::env::var("WELDSUITE_TEST_TENANT_URL") else {
        eprintln!("WELDSUITE_TEST_TENANT_URL not set; skipping");
        return;
    };
    let tenant = master_pool(&url, 2).expect("tenant pool");
    sqlx::raw_sql(FIXTURES)
        .execute(&tenant)
        .await
        .expect("fixtures");
    let app = app(&tenant);
    let contract = Contract::load("weldcrm");

    let history = contract
        .success(
            &app,
            "listRecordHistory",
            &[("entityType", "company"), ("entityId", COMPANY)],
            &[("limit", "50")],
            None,
        )
        .await;
    let ids: Vec<&str> = history["data"]
        .as_array()
        .into_iter()
        .flatten()
        .filter_map(|entry| entry["id"].as_str())
        .collect();
    assert_eq!(
        ids,
        ["aud_contract_crm_a", "aud_contract_crm_b"],
        "{history}"
    );

    let empty = contract
        .success(
            &app,
            "listRecordHistory",
            &[("entityType", "person"), ("entityId", COMPANY)],
            &[],
            None,
        )
        .await;
    assert_eq!(empty["data"], serde_json::json!([]), "{empty}");

    sqlx::raw_sql(CLEAN).execute(&tenant).await.expect("clean");
    contract.finish_only(&["listRecordHistory"]);
}
