//! What the native WeldDrive apps call
//! (`apps/mobile-shared/openapi/welddrive.yaml`), through `/api/files`,
//! `/api/folders` and `/api/drive` as the server mounts them, on the real
//! tenant schema (`weldsuite_kit::openapi_contract`). `listTeamMembers` is
//! checked in `modules/core-team/tests/openapi_contract_welddrive.rs`.
//!
//! Runs when `WELDSUITE_TEST_TENANT_URL` is set (and the public link with
//! `WELDSUITE_TEST_MASTER_URL`); otherwise returns early. The test's members,
//! files and folders are its own, removed at its start and end.

use std::sync::Arc;

use axum::Router;
use serde_json::{Value, json};
use weldsuite_auth::AuthContext;
use weldsuite_catalogs::permission_keys::{
    FILES_CREATE, FILES_DELETE, FILES_READ, FILES_UPDATE, FOLDERS_CREATE, FOLDERS_DELETE,
    FOLDERS_READ, FOLDERS_UPDATE,
};
use weldsuite_core_files::{
    CoreFilesState, StorageState, drive_router, files_router, folders_router,
};
use weldsuite_db::{PgPool, Tenant, TenantPermissionQueries, WorkspaceRestrictions, master_pool};
use weldsuite_events::{EntityEventPublisher, TaskTracker};
use weldsuite_kit::ApiError;
use weldsuite_kit::openapi_contract::Contract;
use weldsuite_permissions::{PermissionGate, Permissions, ResolvedPermissions};

const USER: &str = "user_contract_drive";
const MATE: &str = "user_contract_drive_b";
const ORG: &str = "org_contract_drive";
const WORKSPACE: &str = "ws_contract_drive";

const CLEAN: &str = "
delete from drive_shares where user_id like 'user_contract_drive%';
delete from files where uploaded_by_id like 'user_contract_drive%';
delete from folders where created_by_id like 'user_contract_drive%';
delete from workspace_members where user_id like 'user_contract_drive%';
";

/// The caller and a teammate, and what the teammate shared with the caller:
/// a WeldDocs document and a folder.
const FIXTURES: &str = "
insert into workspace_members (id, user_id, email, name, role, status, member_type) values
    ('wm_contract_drive_a', 'user_contract_drive', 'dora@drive.test', 'Dora Drive', 'MEMBER', 'ACTIVE', 'INTERNAL'),
    ('wm_contract_drive_b', 'user_contract_drive_b', null, null, 'MEMBER', 'ACTIVE', 'INTERNAL');
insert into folders (id, name, created_by_id, general_access) values
    ('fold_contract_drive_mate', 'Mate folder', 'user_contract_drive_b', 'restricted');
insert into files (id, file_name, mime_type, file_size, file_type, storage_path, uploaded_by_id, general_access, metadata) values
    ('file_contract_drive_mate', 'Notes', 'text/html', 0, 'document', '', 'user_contract_drive_b', 'restricted', '{\"weldDocId\": \"doc_1\"}');
insert into drive_shares (id, file_id, folder_id, user_id, role, shared_by) values
    ('shr_contract_drive_a', 'file_contract_drive_mate', null, 'user_contract_drive', 'viewer', 'user_contract_drive_b'),
    ('shr_contract_drive_b', null, 'fold_contract_drive_mate', 'user_contract_drive', 'editor', 'user_contract_drive_b');
";

/// The Drive routes behind the session, tenant and permission layers, for a
/// member who may use WeldDrive.
fn app(tenant: &PgPool, master: Option<PgPool>) -> Router {
    // The permissions are in the request, so the gate never asks.
    let gate = Arc::new(PermissionGate::new(|_| {
        Err::<TenantPermissionQueries, _>(ApiError::internal())
    }));
    let state = CoreFilesState {
        events: EntityEventPublisher::new(None, TaskTracker::new()),
        files: None,
        public_files_url: None,
        storage: StorageState {
            signing_key: Some(Arc::from("contract-signing-key-of-32-chars!")),
            ..StorageState::default()
        },
        ai: None,
        master,
        notifier: weldsuite_notifications::Notifier::default(),
    };
    let resolved = ResolvedPermissions {
        permissions: [
            FILES_READ,
            FILES_CREATE,
            FILES_UPDATE,
            FILES_DELETE,
            FOLDERS_READ,
            FOLDERS_CREATE,
            FOLDERS_UPDATE,
            FOLDERS_DELETE,
        ]
        .map(str::to_owned)
        .to_vec(),
        role: "MEMBER".to_owned(),
        ..ResolvedPermissions::default()
    };
    let db = tenant.clone();
    Router::new()
        .nest("/api/files", files_router(state.clone(), &gate))
        .nest("/api/folders", folders_router(state.clone(), &gate))
        .nest("/api/drive", drive_router(state, &gate))
        .layer(axum::middleware::from_fn(
            move |mut request: axum::extract::Request, next: axum::middleware::Next| {
                request.extensions_mut().insert(AuthContext {
                    user_id: USER.to_owned(),
                    org_id: Some(ORG.to_owned()),
                    session_id: "sess_contract_drive".to_owned(),
                    factor_verification_age: None,
                });
                request.extensions_mut().insert(Tenant {
                    workspace_id: WORKSPACE.to_owned(),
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

/// The ids in a list of records.
fn ids(records: &Value) -> Vec<&str> {
    records
        .as_array()
        .into_iter()
        .flatten()
        .filter_map(|record| record["id"].as_str())
        .collect()
}

/// `data.id` of an answer.
fn id_of(answer: &Value) -> String {
    answer["data"]["id"].as_str().expect("an id").to_owned()
}

async fn upload(contract: &Contract, app: &Router, name: &str, folder: Option<&str>) -> String {
    let mut body = json!({
        "fileName": name,
        "originalName": name,
        "mimeType": "application/pdf",
        "fileSize": 48213,
        "fileType": "pdf",
        "storagePath": format!("workspaces/{ORG}/drive/{name}"),
        "fileKey": format!("workspaces/{ORG}/drive/{name}"),
    });
    if let Some(folder) = folder {
        body["folderId"] = json!(folder);
    }
    id_of(
        &contract
            .success(app, "createFile", &[], &[], Some(&body))
            .await,
    )
}

#[tokio::test]
#[allow(clippy::too_many_lines, reason = "one walk through every operation")]
async fn drive_answers_what_the_welddrive_apps_read() {
    let Ok(url) = std::env::var("WELDSUITE_TEST_TENANT_URL") else {
        eprintln!("WELDSUITE_TEST_TENANT_URL not set; skipping");
        return;
    };
    let master = std::env::var("WELDSUITE_TEST_MASTER_URL")
        .ok()
        .map(|url| master_pool(&url, 2).expect("master pool"));
    let tenant = master_pool(&url, 2).expect("tenant pool");
    sqlx::raw_sql(CLEAN).execute(&tenant).await.expect("clean");
    sqlx::raw_sql(FIXTURES)
        .execute(&tenant)
        .await
        .expect("fixtures");
    let app = app(&tenant, master.clone());
    let contract = Contract::load("welddrive");

    // Folders.
    let folder = id_of(
        &contract
            .success(
                &app,
                "createFolder",
                &[],
                &[],
                Some(&json!({ "name": "Contracts" })),
            )
            .await,
    );
    let inner = id_of(
        &contract
            .success(
                &app,
                "createFolder",
                &[],
                &[],
                Some(&json!({ "name": "2026", "parentId": folder })),
            )
            .await,
    );
    let tree = contract
        .success(&app, "listFolders", &[], &[("all", "true")], None)
        .await;
    assert!(ids(&tree["data"]).contains(&inner.as_str()), "{tree}");
    let children = contract
        .success(&app, "listFolders", &[], &[("parentId", &folder)], None)
        .await;
    assert_eq!(ids(&children["data"]), [inner.as_str()], "{children}");
    contract
        .success(&app, "getFolder", &[("id", &folder)], &[], None)
        .await;
    contract
        .success(
            &app,
            "updateFolder",
            &[("id", &inner)],
            &[],
            Some(&json!({ "name": "2027", "generalAccess": "restricted" })),
        )
        .await;
    // Out of its folder: the apps send the null themselves.
    let moved = contract
        .success(
            &app,
            "updateFolder",
            &[("id", &inner)],
            &[],
            Some(&json!({ "parentId": null })),
        )
        .await;
    assert_eq!(moved["data"]["parentId"], Value::Null, "{moved}");

    // Files.
    let file = upload(&contract, &app, "quote.pdf", Some(&folder)).await;
    let loose = upload(&contract, &app, "loose.pdf", None).await;
    let inside = contract
        .success(
            &app,
            "listFiles",
            &[],
            &[
                ("folderId", &folder),
                ("sortBy", "name"),
                ("sortOrder", "asc"),
                ("page", "1"),
                ("pageSize", "200"),
            ],
            None,
        )
        .await;
    assert_eq!(ids(&inside["data"]), [file.as_str()], "{inside}");
    let found = contract
        .success(&app, "listFiles", &[], &[("search", "loose")], None)
        .await;
    assert!(ids(&found["data"]).contains(&loose.as_str()), "{found}");
    contract
        .success(&app, "getFile", &[("id", &file)], &[], None)
        .await;
    let changed = contract
        .success(
            &app,
            "updateFile",
            &[("id", &file)],
            &[],
            Some(&json!({ "fileName": "offer.pdf", "description": "For Acme" })),
        )
        .await;
    assert_eq!(changed["data"]["fileName"], "offer.pdf");
    assert_eq!(changed["data"]["metadata"]["description"], "For Acme");
    let starred = contract
        .success(&app, "starFile", &[("id", &file)], &[], None)
        .await;
    assert_eq!(starred["data"]["isStarred"], true);
    contract
        .success(
            &app,
            "moveFile",
            &[("id", &loose)],
            &[],
            Some(&json!({ "folderId": folder })),
        )
        .await;

    // Sharing.
    let shared = contract
        .success(
            &app,
            "shareFile",
            &[("id", &file), ("userId", MATE)],
            &[],
            Some(&json!({ "role": "viewer", "notify": true, "message": "Have a look" })),
        )
        .await;
    assert_eq!(shared["data"]["shares"][0]["userId"], MATE, "{shared}");
    contract
        .success(&app, "getFileSharing", &[("id", &file)], &[], None)
        .await;
    contract
        .success(
            &app,
            "unshareFile",
            &[("id", &file), ("userId", MATE)],
            &[],
            None,
        )
        .await;
    contract
        .success(
            &app,
            "shareFolder",
            &[("id", &folder), ("userId", MATE)],
            &[],
            Some(&json!({ "role": "editor" })),
        )
        .await;
    contract
        .success(&app, "getFolderSharing", &[("id", &folder)], &[], None)
        .await;
    // The file has the folder's people as inherited access.
    let inherited = contract
        .success(&app, "getFileSharing", &[("id", &file)], &[], None)
        .await;
    assert_eq!(
        inherited["data"]["inherited"][0]["folderName"], "Contracts",
        "{inherited}"
    );
    contract
        .success(
            &app,
            "unshareFolder",
            &[("id", &folder), ("userId", MATE)],
            &[],
            None,
        )
        .await;
    let mine = contract
        .success(&app, "listSharedWithMe", &[], &[], None)
        .await;
    assert_eq!(
        ids(&mine["data"]["files"]),
        ["file_contract_drive_mate"],
        "{mine}"
    );
    assert_eq!(
        ids(&mine["data"]["folders"]),
        ["fold_contract_drive_mate"],
        "{mine}"
    );
    // Leaving what was shared: no longer there to describe.
    let left = contract
        .success(
            &app,
            "unshareFile",
            &[("id", "file_contract_drive_mate"), ("userId", USER)],
            &[],
            None,
        )
        .await;
    assert_eq!(left["data"], Value::Null, "{left}");

    // The public link.
    contract
        .success(&app, "getPublicLink", &[("id", &file)], &[], None)
        .await;
    if master.is_some() {
        contract
            .success(
                &app,
                "savePublicLink",
                &[("id", &file)],
                &[],
                Some(&json!({
                    "password": "open sesame",
                    "expiresAt": "2099-01-01T00:00:00.000Z",
                    "allowDownload": false,
                })),
            )
            .await;
        let link = contract
            .success(&app, "getPublicLink", &[("id", &file)], &[], None)
            .await;
        assert_eq!(link["data"]["link"]["hasPassword"], true, "{link}");
        contract
            .success(&app, "deletePublicLink", &[("id", &file)], &[], None)
            .await;
    }

    // The trash.
    contract
        .success(&app, "deleteFile", &[("id", &file)], &[], None)
        .await;
    contract
        .success(&app, "deleteFolder", &[("id", &inner)], &[], None)
        .await;
    let trash = contract.success(&app, "listTrash", &[], &[], None).await;
    assert!(
        ids(&trash["data"]["files"]).contains(&file.as_str()),
        "{trash}"
    );
    contract
        .success(&app, "restoreFile", &[("id", &file)], &[], None)
        .await;
    contract
        .success(&app, "restoreFolder", &[("id", &inner)], &[], None)
        .await;
    contract
        .success(&app, "deleteFile", &[("id", &file)], &[], None)
        .await;
    contract
        .success(&app, "deleteFolder", &[("id", &inner)], &[], None)
        .await;
    contract
        .success(&app, "purgeFile", &[("id", &file)], &[], None)
        .await;
    contract
        .success(&app, "purgeFolder", &[("id", &inner)], &[], None)
        .await;
    contract
        .success(&app, "deleteFile", &[("id", &loose)], &[], None)
        .await;
    contract.success(&app, "emptyTrash", &[], &[], None).await;

    sqlx::raw_sql(CLEAN).execute(&tenant).await.expect("clean");
    let mut checked: Vec<String> = contract.operation_ids();
    checked.retain(|id| {
        id != "listTeamMembers"
            && (master.is_some() || !["savePublicLink", "deletePublicLink"].contains(&id.as_str()))
    });
    let checked: Vec<&str> = checked.iter().map(String::as_str).collect();
    contract.finish_only(&checked);
}
