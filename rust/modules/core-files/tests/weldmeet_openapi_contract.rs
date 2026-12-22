//! A contact's files as the native WeldMeet apps list them (the contact's
//! page, `listFiles` in `apps/mobile-shared/openapi/weldmeet.yaml`), through
//! `/api/files` as the server mounts it, on the real tenant schema
//! (`weldsuite_kit::openapi_contract`). The same operation for WeldCRM is
//! checked in `weldcrm_openapi_contract.rs`.
//!
//! Runs when `WELDSUITE_TEST_TENANT_URL` is set; otherwise returns early.
//! The test's person and file have ids of their own, replaced at its start
//! and removed at its end.

use std::sync::Arc;

use axum::Router;
use weldsuite_auth::AuthContext;
use weldsuite_catalogs::permission_keys::{FILES_READ, PEOPLE_READ};
use weldsuite_core_files::{CoreFilesState, StorageState, files_router};
use weldsuite_db::{PgPool, Tenant, TenantPermissionQueries, WorkspaceRestrictions, master_pool};
use weldsuite_events::{EntityEventPublisher, TaskTracker};
use weldsuite_kit::ApiError;
use weldsuite_kit::openapi_contract::Contract;
use weldsuite_permissions::{PermissionGate, Permissions, ResolvedPermissions};

const USER: &str = "user_openapi_contract_meet_files";
const ORG: &str = "org_contract_meet_files";
const PERSON: &str = "pers_contract_meet_files";

const CLEAN: &str = "
delete from files where entity_type = 'person' and entity_id = 'pers_contract_meet_files';
delete from people where id = 'pers_contract_meet_files';
";

/// The salesperson's contact, and a contract a teammate filed on them: a
/// record file the salesperson opens through the record's rule.
const FIXTURES: &str = "
insert into people (id, display_name, first_name, last_name, email, owner_id) values
    ('pers_contract_meet_files', 'Fiona Files', 'Fiona', 'Files', 'fiona@meet-files.native-contract.test', 'user_openapi_contract_meet_files');
insert into files (id, file_name, mime_type, file_size, storage_path, file_key, uploaded_by_id, entity_type, entity_id) values
    ('file_contract_meet_a', 'contract.pdf', 'application/pdf', 48213,
     'workspaces/org_contract_meet_files/files/contract.pdf', 'workspaces/org_contract_meet_files/files/contract.pdf',
     'user_openapi_contract_meet_files_b', 'person', 'pers_contract_meet_files');
";

/// `/api/files` behind the session, tenant and permission layers, for a
/// salesperson (a member, not an admin) who may read their contacts and
/// files.
fn app(tenant: &PgPool) -> Router {
    // The permissions are in the request, so the gate never asks.
    let gate = Arc::new(PermissionGate::new(|_| {
        Err::<TenantPermissionQueries, _>(ApiError::internal())
    }));
    let state = CoreFilesState {
        events: EntityEventPublisher::new(None, TaskTracker::new()),
        files: None,
        public_files_url: None,
        storage: StorageState::default(),
        ai: None,
        master: None,
        notifier: weldsuite_notifications::Notifier::default(),
    };
    let resolved = ResolvedPermissions {
        permissions: [FILES_READ, PEOPLE_READ].map(str::to_owned).to_vec(),
        role: "MEMBER".to_owned(),
        ..ResolvedPermissions::default()
    };
    let db = tenant.clone();
    Router::new()
        .nest("/api/files", files_router(state, &gate))
        .layer(axum::middleware::from_fn(
            move |mut request: axum::extract::Request, next: axum::middleware::Next| {
                request.extensions_mut().insert(AuthContext {
                    user_id: USER.to_owned(),
                    org_id: Some(ORG.to_owned()),
                    session_id: "sess_openapi_contract_meet_files".to_owned(),
                    factor_verification_age: None,
                });
                request.extensions_mut().insert(Tenant {
                    workspace_id: "ws_openapi_contract_meet_files".to_owned(),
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

fn file_ids(body: &serde_json::Value) -> Vec<&str> {
    body["data"]
        .as_array()
        .into_iter()
        .flatten()
        .filter_map(|file| file["id"].as_str())
        .collect()
}

/// The contact's files, as a salesperson who owns the contact lists them.
#[tokio::test]
async fn person_files_are_what_the_weldmeet_apps_list() {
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
    let contract = Contract::load("weldmeet");

    let files = contract
        .success(
            &app,
            "listFiles",
            &[],
            &[
                ("entityType", "person"),
                ("entityId", PERSON),
                ("pageSize", "50"),
            ],
            None,
        )
        .await;
    assert_eq!(file_ids(&files), ["file_contract_meet_a"], "{files}");

    sqlx::raw_sql(CLEAN).execute(&tenant).await.expect("clean");
    contract.finish_only(&["listFiles"]);
}
