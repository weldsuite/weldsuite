//! The members and the workspace settings the native WeldCRM apps read
//! (`listTeamMembers` for the owner and assignee pickers,
//! `getWorkspaceSettings` for the deal currency in
//! `apps/mobile-shared/openapi/weldcrm.yaml`), through `/api/team-members`
//! and `/api/workspace-settings` as the server mounts them, on the real
//! tenant schema (`weldsuite_kit::openapi_contract`). The file's CRM
//! operations are checked in `modules/crm/tests/openapi_contract.rs`.
//!
//! Runs when `WELDSUITE_TEST_TENANT_URL` is set; otherwise returns early.
//! The test's members have their own ids, replaced at its start. The
//! settings are the tenant's: a workspace without any answers `null`, which
//! the file allows too.

use std::sync::Arc;

use axum::Router;
use weldsuite_auth::AuthContext;
use weldsuite_core_team::CoreTeamState;
use weldsuite_db::{
    Keyring, PgPool, Tenant, TenantPermissionQueries, WorkspaceConfig, WorkspaceRestrictions,
    Workspaces, master_pool,
};
use weldsuite_events::{EntityEventPublisher, TaskTracker};
use weldsuite_kit::ApiError;
use weldsuite_kit::openapi_contract::Contract;
use weldsuite_permissions::{PermissionGate, Permissions, ResolvedPermissions};

const USER: &str = "user_openapi_contract_crm";
const ORG: &str = "org_openapi_contract_crm";

/// A salesperson with a name and an email, and a teammate without either:
/// the list's nullable fields both ways.
const FIXTURES: &str = "
delete from workspace_members where id in ('wm_contract_crm_a', 'wm_contract_crm_b');
insert into workspace_members (id, user_id, email, name, role, status, member_type) values
    ('wm_contract_crm_a', 'user_openapi_contract_crm', 'sales@example.test', 'Sam Sales', 'ADMIN', 'ACTIVE', 'INTERNAL'),
    ('wm_contract_crm_b', 'user_openapi_contract_crm_b', null, null, 'MEMBER', 'ACTIVE', 'INTERNAL');
";

fn state(tenant: &PgPool) -> CoreTeamState {
    CoreTeamState {
        events: EntityEventPublisher::new(None, TaskTracker::new()),
        realtime: None,
        cache: None,
        files: None,
        master: tenant.clone(),
        workspaces: Arc::new(Workspaces::new(
            tenant.clone(),
            Keyring::default(),
            WorkspaceConfig::default(),
        )),
        identity: None,
        mail: None,
        plan_seat_limits: false,
        vpn: None,
    }
}

/// `/api/team-members` and `/api/workspace-settings` behind the session,
/// tenant and permission layers, for a CRM user: `general:read` (every
/// member has it) and the CRM's own permissions, without `team:read` (so
/// teammates come without their email).
fn app(tenant: &PgPool) -> Router {
    // The permissions are in the request, so the gate never asks.
    let gate = Arc::new(PermissionGate::new(|_| {
        Err::<TenantPermissionQueries, _>(ApiError::internal())
    }));
    let resolved = ResolvedPermissions {
        permissions: ["general:read", "companies:read", "people:read"]
            .map(str::to_owned)
            .to_vec(),
        ..ResolvedPermissions::default()
    };
    let db = tenant.clone();
    Router::new()
        .nest(
            "/api/team-members",
            weldsuite_core_team::team_members(state(tenant), &gate),
        )
        .nest(
            "/api/workspace-settings",
            weldsuite_core_team::workspace_settings(state(tenant), &gate),
        )
        .layer(axum::middleware::from_fn(
            move |mut request: axum::extract::Request, next: axum::middleware::Next| {
                request.extensions_mut().insert(AuthContext {
                    user_id: USER.to_owned(),
                    org_id: Some(ORG.to_owned()),
                    session_id: "sess_openapi_contract_crm".to_owned(),
                    factor_verification_age: None,
                });
                request.extensions_mut().insert(Tenant {
                    workspace_id: "ws_openapi_contract_crm".to_owned(),
                    clerk_org_id: Some(ORG.to_owned()),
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

/// The pickers' member list (a first page and the next) and the settings.
#[tokio::test]
async fn members_and_settings_are_what_the_weldcrm_apps_read() {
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

    let list = contract
        .success(
            &app,
            "listTeamMembers",
            &[],
            &[("memberType", "INTERNAL"), ("limit", "100")],
            None,
        )
        .await;
    let users: Vec<&str> = list["data"]
        .as_array()
        .into_iter()
        .flatten()
        .filter_map(|member| member["userId"].as_str())
        .collect();
    assert!(users.contains(&USER), "{list}");
    let first = contract
        .success(&app, "listTeamMembers", &[], &[("limit", "1")], None)
        .await;
    if let Some(cursor) = first["pagination"]["cursor"].as_str() {
        contract
            .success(
                &app,
                "listTeamMembers",
                &[],
                &[("cursor", cursor), ("limit", "1")],
                None,
            )
            .await;
    }

    contract
        .success(&app, "getWorkspaceSettings", &[], &[], None)
        .await;

    contract.finish_only(&["listTeamMembers", "getWorkspaceSettings"]);
}
