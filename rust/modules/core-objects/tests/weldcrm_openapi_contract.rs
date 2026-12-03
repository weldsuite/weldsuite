//! The workspace's own fields as the native WeldCRM apps read them (the
//! custom fields on a company, person or deal, `listCustomFields` in
//! `apps/mobile-shared/openapi/weldcrm.yaml`), through `/api/custom-fields`
//! as the server mounts it, on the real tenant schema
//! (`weldsuite_kit::openapi_contract`). The file's CRM operations are
//! checked in `modules/crm/tests/openapi_contract.rs`.
//!
//! Runs when `WELDSUITE_TEST_TENANT_URL` is set; otherwise returns early.
//! The test's fields have ids and slugs of their own, replaced at its start
//! and removed at its end.

use std::sync::Arc;

use axum::Router;
use weldsuite_auth::AuthContext;
use weldsuite_catalogs::permission_keys::SETTINGS_READ;
use weldsuite_core_objects::{CoreObjectsState, custom_fields_router};
use weldsuite_db::{PgPool, Tenant, TenantPermissionQueries, WorkspaceRestrictions, master_pool};
use weldsuite_events::{EntityEventPublisher, TaskTracker};
use weldsuite_kit::ApiError;
use weldsuite_kit::openapi_contract::Contract;
use weldsuite_permissions::{PermissionGate, Permissions, ResolvedPermissions};

const USER: &str = "user_openapi_contract_crm_fields";

const CLEAN: &str = "
delete from custom_field_definitions
 where id in ('cfd_contract_crm_tier', 'cfd_contract_crm_note')
    or (entity_type = 'company' and slug in ('native_crm_tier', 'native_crm_note') and ticket_type_id is null);
";

/// A select with its choices (and a choice without a colour) and a plain
/// text field without options: `options` both ways.
const FIXTURES: &str = "
insert into custom_field_definitions (id, entity_type, name, slug, field_type, options, required, sort_order) values
    ('cfd_contract_crm_tier', 'company', 'Native CRM tier', 'native_crm_tier', 'single_select',
     '[{\"label\":\"Gold\",\"value\":\"gold\",\"color\":\"#d4a017\"},{\"label\":\"Silver\",\"value\":\"silver\"}]', true, 9001),
    ('cfd_contract_crm_note', 'company', 'Native CRM note', 'native_crm_note', 'text', null, false, 9002);
";

/// `/api/custom-fields` behind the session, tenant and permission layers,
/// for a member who may read the settings.
fn app(tenant: &PgPool) -> Router {
    // The permissions are in the request, so the gate never asks.
    let gate = Arc::new(PermissionGate::new(|_| {
        Err::<TenantPermissionQueries, _>(ApiError::internal())
    }));
    let state = CoreObjectsState {
        events: EntityEventPublisher::new(None, TaskTracker::new()),
    };
    let resolved = ResolvedPermissions {
        permissions: vec![SETTINGS_READ.to_owned(), "companies:read".to_owned()],
        ..ResolvedPermissions::default()
    };
    let db = tenant.clone();
    Router::new()
        .nest("/api/custom-fields", custom_fields_router(state, &gate))
        .layer(axum::middleware::from_fn(
            move |mut request: axum::extract::Request, next: axum::middleware::Next| {
                request.extensions_mut().insert(AuthContext {
                    user_id: USER.to_owned(),
                    org_id: Some("org_openapi_contract_crm_fields".to_owned()),
                    session_id: "sess_openapi_contract_crm_fields".to_owned(),
                    factor_verification_age: None,
                });
                request.extensions_mut().insert(Tenant {
                    workspace_id: "ws_openapi_contract_crm_fields".to_owned(),
                    clerk_org_id: Some("org_openapi_contract_crm_fields".to_owned()),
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

/// A company's fields, by sort order: the test's select and text field
/// among the workspace's own.
#[tokio::test]
async fn custom_fields_are_what_the_weldcrm_apps_read() {
    let Ok(url) = std::env::var("WELDSUITE_TEST_TENANT_URL") else {
        eprintln!("WELDSUITE_TEST_TENANT_URL not set; skipping");
        return;
    };
    let tenant = master_pool(&url, 2).expect("tenant pool");
    sqlx::raw_sql(CLEAN).execute(&tenant).await.expect("clean");
    sqlx::raw_sql(FIXTURES)
        .execute(&tenant)
        .await
        .expect("fixtures");
    let app = app(&tenant);
    let contract = Contract::load("weldcrm");

    let fields = contract
        .success(
            &app,
            "listCustomFields",
            &[],
            &[("entityType", "company")],
            None,
        )
        .await;
    let ids: Vec<&str> = fields["data"]
        .as_array()
        .into_iter()
        .flatten()
        .filter_map(|field| field["id"].as_str())
        .filter(|id| id.starts_with("cfd_contract_crm_"))
        .collect();
    assert_eq!(
        ids,
        ["cfd_contract_crm_tier", "cfd_contract_crm_note"],
        "{fields}"
    );

    sqlx::raw_sql(CLEAN).execute(&tenant).await.expect("clean");
    contract.finish_only(&["listCustomFields"]);
}
