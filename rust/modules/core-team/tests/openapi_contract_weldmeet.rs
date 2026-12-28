//! The members the native WeldMeet apps read (`listTeamMembers` in
//! `apps/mobile-shared/openapi/weldmeet.yaml`: the owner and account manager
//! names and pictures of a contact), through `/api/team-members` as the
//! server mounts it, on the real tenant schema
//! (`weldsuite_kit::openapi_contract`). The file's other operations are
//! checked in `modules/crm/tests/weldmeet_openapi_contract.rs` and
//! `modules/meet/tests/openapi_contract.rs`.
//!
//! Runs when `WELDSUITE_TEST_TENANT_URL` is set; otherwise returns early.
//! The test's members have their own ids, replaced at its start.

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

const USER: &str = "user_openapi_contract_meet";
const ORG: &str = "org_openapi_contract_meet";

/// A member with a name and a picture, and a teammate with neither: the
/// list's nullable fields both ways.
const FIXTURES: &str = "
delete from workspace_members where id in ('wm_contract_meet_a', 'wm_contract_meet_b');
insert into workspace_members (id, user_id, email, name, role, status, member_type) values
    ('wm_contract_meet_a', 'user_openapi_contract_meet', 'meet@example.test', 'Mia Meeting', 'ADMIN', 'ACTIVE', 'INTERNAL'),
    ('wm_contract_meet_b', 'user_openapi_contract_meet_b', null, null, 'MEMBER', 'ACTIVE', 'INTERNAL');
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

/// `/api/team-members` behind the session, tenant and permission layers, for
/// a user with `general:read` (every member has it), without `team:read`.
fn app(tenant: &PgPool) -> Router {
    // The permissions are in the request, so the gate never asks.
    let gate = Arc::new(PermissionGate::new(|_| {
        Err::<TenantPermissionQueries, _>(ApiError::internal())
    }));
    let resolved = ResolvedPermissions {
        permissions: ["general:read", "people:read"].map(str::to_owned).to_vec(),
        ..ResolvedPermissions::default()
    };
    let db = tenant.clone();
    Router::new()
        .nest(
            "/api/team-members",
            weldsuite_core_team::team_members(state(tenant), &gate),
        )
        .layer(axum::middleware::from_fn(
            move |mut request: axum::extract::Request, next: axum::middleware::Next| {
                request.extensions_mut().insert(AuthContext {
                    user_id: USER.to_owned(),
                    org_id: Some(ORG.to_owned()),
                    session_id: "sess_openapi_contract_meet".to_owned(),
                    factor_verification_age: None,
                });
                request.extensions_mut().insert(Tenant {
                    workspace_id: "ws_openapi_contract_meet".to_owned(),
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

/// The member list: a first page and the next.
#[tokio::test]
async fn members_are_what_the_weldmeet_apps_read() {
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
    let contract = Contract::load("weldmeet");

    let list = contract
        .success(&app, "listTeamMembers", &[], &[("limit", "100")], None)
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

    contract.finish_only(&["listTeamMembers"]);
}
