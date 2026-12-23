//! A record's files as the native WeldCRM apps use them (the Files tab of a
//! company or person: `listFiles`, `createFile` after the upload, and
//! `deleteFile`, in `apps/mobile-shared/openapi/weldcrm.yaml`), through
//! `/api/files` as the server mounts it, on the real tenant schema
//! (`weldsuite_kit::openapi_contract`). The file's CRM operations are
//! checked in `modules/crm/tests/openapi_contract.rs`.
//!
//! Runs when `WELDSUITE_TEST_TENANT_URL` is set; otherwise returns early.
//! The test's company and files have ids of their own, replaced at its start
//! and removed at its end. Without buckets the new file's bucket stays
//! unknown, which `createFile` allows.

use std::sync::Arc;

use axum::Router;
use serde_json::json;
use weldsuite_auth::AuthContext;
use weldsuite_catalogs::permission_keys::{COMPANIES_READ, FILES_CREATE, FILES_DELETE, FILES_READ};
use weldsuite_core_files::{CoreFilesState, StorageState, files_router};
use weldsuite_db::{PgPool, Tenant, TenantPermissionQueries, WorkspaceRestrictions, master_pool};
use weldsuite_events::{EntityEventPublisher, TaskTracker};
use weldsuite_kit::ApiError;
use weldsuite_kit::openapi_contract::Contract;
use weldsuite_permissions::{PermissionGate, Permissions, ResolvedPermissions};

const USER: &str = "user_openapi_contract_crm_files";
const ORG: &str = "org_contract_crm_files";
const COMPANY: &str = "comp_contract_crm_files";

const CLEAN: &str = "
delete from files where entity_type = 'company' and entity_id = 'comp_contract_crm_files';
delete from companies where id = 'comp_contract_crm_files';
";

/// The salesperson's company, and a contract a teammate filed on it: a
/// record file the salesperson opens through the record's rule.
const FIXTURES: &str = "
insert into companies (id, name, display_name, owner_id) values
    ('comp_contract_crm_files', 'Native CRM Files BV', 'Native CRM Files BV', 'user_openapi_contract_crm_files');
insert into files (id, file_name, mime_type, file_size, storage_path, file_key, uploaded_by_id, entity_type, entity_id) values
    ('file_contract_crm_a', 'contract.pdf', 'application/pdf', 48213,
     'workspaces/org_contract_crm_files/files/contract.pdf', 'workspaces/org_contract_crm_files/files/contract.pdf',
     'user_openapi_contract_crm_files_b', 'company', 'comp_contract_crm_files');
";

/// `/api/files` behind the session, tenant and permission layers, for a
/// salesperson (a member, not an admin) who may read their companies and
/// read, add and remove files.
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
        permissions: [FILES_READ, FILES_CREATE, FILES_DELETE, COMPANIES_READ]
            .map(str::to_owned)
            .to_vec(),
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
                    session_id: "sess_openapi_contract_crm_files".to_owned(),
                    factor_verification_age: None,
                });
                request.extensions_mut().insert(Tenant {
                    workspace_id: "ws_openapi_contract_crm_files".to_owned(),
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

/// The company's files; a new one filed on it after its upload (and one
/// without the upload's size and key, refused); the new one to the trash.
#[tokio::test]
async fn record_files_are_what_the_weldcrm_apps_use() {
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
    let on_company = [
        ("entityType", "company"),
        ("entityId", COMPANY),
        ("pageSize", "50"),
    ];

    let before = contract
        .success(&app, "listFiles", &[], &on_company, None)
        .await;
    assert_eq!(file_ids(&before), ["file_contract_crm_a"], "{before}");

    let new = contract
        .success(
            &app,
            "createFile",
            &[],
            &[],
            Some(&json!({
                "fileName": "visit-report.jpg",
                "mimeType": "image/jpeg",
                "fileSize": 182_044,
                "fileType": "image",
                "storagePath": "workspaces/org_contract_crm_files/files/visit-report.jpg",
                "fileKey": "workspaces/org_contract_crm_files/files/visit-report.jpg",
                "entityType": "company",
                "entityId": COMPANY,
            })),
        )
        .await;
    let file = new["data"]["id"].as_str().expect("the new file's id");
    let refused = contract
        .failure(
            &app,
            "createFile",
            &[],
            Some(&json!({
                "fileName": "no-upload.jpg",
                "mimeType": "image/jpeg",
                "entityType": "company",
                "entityId": COMPANY,
            })),
        )
        .await;
    assert_eq!(refused.status, 400, "{:?}", refused.body);

    let after = contract
        .success(&app, "listFiles", &[], &on_company, None)
        .await;
    assert!(file_ids(&after).contains(&file), "{after}");

    let deleted = contract
        .success(&app, "deleteFile", &[("id", file)], &[], None)
        .await;
    assert_eq!(deleted["data"]["deleted"], true, "{deleted}");
    let gone = contract
        .success(&app, "listFiles", &[], &on_company, None)
        .await;
    assert_eq!(file_ids(&gone), ["file_contract_crm_a"], "{gone}");

    sqlx::raw_sql(CLEAN).execute(&tenant).await.expect("clean");
    contract.finish_only(&["listFiles", "createFile", "deleteFile"]);
}
