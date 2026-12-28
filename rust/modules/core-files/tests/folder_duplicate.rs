//! Duplicating a folder over the routes, on the real tenant schema: the files
//! are copied in the store, the subfolders come along, what the caller cannot
//! see stays out, and a module's document is answered with where its copy
//! goes. And the lists say when such a document last changed.
//!
//! Runs when `WELDSUITE_TEST_TENANT_URL` is set; otherwise returns early. The
//! test's members, files and folders are its own, removed at its start and end.

#![allow(
    clippy::disallowed_methods,
    reason = "test fixtures are written in SQL"
)]

use std::sync::Arc;

use axum::Router;
use axum::body::Body;
use http_body_util::BodyExt;
use serde_json::{Value, json};
use tower::ServiceExt;
use weldsuite_auth::AuthContext;
use weldsuite_catalogs::permission_keys::{FILES_CREATE, FILES_READ, FOLDERS_CREATE, FOLDERS_READ};
use weldsuite_core_files::{
    CoreFilesState, StorageState, drive_router, files_router, folders_router,
};
use weldsuite_db::{PgPool, Tenant, TenantPermissionQueries, WorkspaceRestrictions, master_pool};
use weldsuite_events::{EntityEventPublisher, TaskTracker};
use weldsuite_kit::ApiError;
use weldsuite_permissions::{PermissionGate, Permissions, ResolvedPermissions};
use weldsuite_ports::{DynFileStore, FileStores, MemoryFileStore, PutOptions};

const USER: &str = "user_dup_folder";
const ORG: &str = "org_dup_folder";
const WORKSPACE: &str = "ws_dup_folder";
const KEY: &str = "workspaces/org_dup_folder/drive/general/1_a/plan.pdf";

const CLEAN: &str = "
delete from sheets where id = 'sht_dup';
delete from files where uploaded_by_id like 'user_dup_folder%';
delete from folders where created_by_id like 'user_dup_folder%';
delete from workspace_members where user_id like 'user_dup_folder%';
";

/// A folder with a stored file and a sheet, a subfolder with a file whose
/// object is gone, and a teammate's restricted folder in it.
const FIXTURES: &str = "
insert into workspace_members (id, user_id, email, name, role, status, member_type) values
    ('wm_dup_a', 'user_dup_folder', 'dora@dup.test', 'Dora', 'MEMBER', 'ACTIVE', 'INTERNAL'),
    ('wm_dup_b', 'user_dup_folder_b', null, null, 'MEMBER', 'ACTIVE', 'INTERNAL');
insert into folders (id, name, parent_id, color, created_by_id, general_access) values
    ('fold_dup', 'Photos', null, 'blue', 'user_dup_folder_b', 'workspace_view'),
    ('fold_dup_in', 'Raw', 'fold_dup', null, 'user_dup_folder', 'workspace_edit'),
    ('fold_dup_mate', 'Private', 'fold_dup', null, 'user_dup_folder_b', 'restricted');
insert into files (id, file_name, mime_type, file_size, file_type, storage_path, file_key, bucket, folder_id, uploaded_by_id, general_access, metadata, updated_at) values
    ('fil_dup_pdf', 'plan.pdf', 'application/pdf', 5, 'pdf', 'KEY', 'KEY', 'private', 'fold_dup', 'user_dup_folder', 'workspace_edit', '{\"description\": \"The plan\"}', now()),
    ('fil_dup_sheet', 'Budget', 'application/vnd.weldsuite.sheet', 0, 'spreadsheet', '', null, 'private', 'fold_dup', 'user_dup_folder', 'workspace_edit', '{\"weldsheetId\": \"sht_dup\"}', '2026-11-19'),
    ('fil_dup_gone', 'gone.pdf', 'application/pdf', 5, 'pdf', 'KEY-gone', 'KEY-gone', 'private', 'fold_dup_in', 'user_dup_folder', 'workspace_edit', null, now());
insert into sheets (id, file_id, updated_at) values ('sht_dup', 'fil_dup_sheet', '2026-12-22');
";

fn app(tenant: &PgPool, store: Arc<dyn DynFileStore>) -> Router {
    // The permissions are in the request, so the gate never asks.
    let gate = Arc::new(PermissionGate::new(|_| {
        Err::<TenantPermissionQueries, _>(ApiError::internal())
    }));
    let state = CoreFilesState {
        events: EntityEventPublisher::new(None, TaskTracker::new()),
        files: Some(FileStores {
            private: store,
            public: None,
        }),
        public_files_url: None,
        storage: StorageState::default(),
        ai: None,
        master: None,
        notifier: weldsuite_notifications::Notifier::default(),
    };
    let resolved = ResolvedPermissions {
        permissions: [FILES_READ, FILES_CREATE, FOLDERS_READ, FOLDERS_CREATE]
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
                    session_id: "sess_dup_folder".to_owned(),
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

async fn send(app: &Router, method: &str, path: &str, body: Option<Value>) -> (u16, Value) {
    let request = axum::extract::Request::builder()
        .method(method)
        .uri(path)
        .header("content-type", "application/json")
        .body(body.map_or_else(Body::empty, |body| Body::from(body.to_string())))
        .expect("a request");
    let response = app.clone().oneshot(request).await.expect("an answer");
    let status = response.status().as_u16();
    let bytes = response.into_body().collect().await.expect("a body");
    let body = serde_json::from_slice(&bytes.to_bytes()).unwrap_or(Value::Null);
    (status, body)
}

#[tokio::test]
async fn a_duplicated_folder_has_what_was_in_it() {
    let Ok(url) = std::env::var("WELDSUITE_TEST_TENANT_URL") else {
        eprintln!("WELDSUITE_TEST_TENANT_URL not set; skipping");
        return;
    };
    let tenant = master_pool(&url, 2).expect("tenant pool");
    let exec = async |sql: &str| {
        sqlx::raw_sql(sqlx::AssertSqlSafe(sql))
            .execute(&tenant)
            .await
            .unwrap_or_else(|error| panic!("{error}"));
    };
    exec(CLEAN).await;
    exec(&FIXTURES.replace("KEY", KEY)).await;
    let store: Arc<dyn DynFileStore> = Arc::new(MemoryFileStore::default());
    let pdf = PutOptions::content_type("application/pdf");
    store
        .put_boxed(KEY, b"%PDF-".to_vec(), &pdf)
        .await
        .expect("stored");
    let app = app(&tenant, Arc::clone(&store));

    // The sheet was changed after its file row was.
    let (_, listed) = send(&app, "GET", "/api/files?folderId=fold_dup", None).await;
    let sheet = listed["data"]
        .as_array()
        .and_then(|files| files.iter().find(|file| file["id"] == "fil_dup_sheet"))
        .expect("the sheet");
    assert_eq!(sheet["updatedAt"], "2026-12-22T00:00:00.000Z");

    let name = json!({ "name": "Photos (copy)" });
    let (status, answer) = send(&app, "POST", "/api/folders/fold_dup/duplicate", Some(name)).await;
    assert_eq!(status, 201, "{answer}");
    let data = &answer["data"];
    assert_eq!(data["folder"]["name"], "Photos (copy)");
    assert_eq!(data["folder"]["color"], "blue");
    assert_eq!(
        (&data["filesCopied"], &data["filesFailed"]),
        (&json!(1), &json!(1))
    );
    // As open as the original, no further.
    assert_eq!(data["folder"]["generalAccess"], "workspace_view");
    let root = data["folder"]["id"].as_str().expect("an id");
    assert_eq!(
        data["documents"],
        json!([{ "kind": "sheet", "id": "sht_dup", "name": "Budget", "folderId": root }])
    );

    // The subfolder came along, the teammate's private one did not.
    let (_, inner) = send(&app, "GET", &format!("/api/folders?parentId={root}"), None).await;
    let names: Vec<_> = inner["data"]
        .as_array()
        .expect("folders")
        .iter()
        .map(|f| &f["name"])
        .collect();
    assert_eq!(names, ["Raw"], "{inner}");

    // The copy has an object of its own, with the same bytes.
    let (_, files) = send(&app, "GET", &format!("/api/files?folderId={root}"), None).await;
    let copy = &files["data"][0];
    assert_eq!(
        (&copy["name"], &copy["description"]),
        (&json!("plan.pdf"), &json!("The plan"))
    );
    let (key,): (String,) = sqlx::query_as("select file_key from files where id = $1")
        .bind(copy["id"].as_str())
        .fetch_one(&tenant)
        .await
        .expect("the copy's row");
    assert_ne!(key, KEY);
    let object = store
        .get_boxed(&key)
        .await
        .expect("the store")
        .expect("an object");
    assert_eq!(object.bytes, b"%PDF-");

    let missing = send(
        &app,
        "POST",
        "/api/folders/fold_dup_mate/duplicate",
        Some(json!({ "name": "x" })),
    )
    .await;
    assert_eq!(missing.0, 404, "{}", missing.1);
    exec(CLEAN).await;
}
