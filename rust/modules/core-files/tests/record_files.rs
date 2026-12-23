//! Files a module keeps for one of its records, over `/api/files` and
//! `/api/drive`, against the real tenant schema (built from the journaled
//! migrations by `scripts/rust-test-db.ts`): such a file opens through Drive
//! only to who may see its record (ADR EVT-021), its uploader and workspace
//! admins; a record file of a type without a rule only to the latter two; and
//! only a record the caller may see takes a new file.
//!
//! Runs when `WELDSUITE_TEST_TENANT_URL` is set; otherwise it returns early.
//! The tenant database is shared with other crates' tests, so every row here
//! has an `_rf_` id (or name) and is removed before and after, and the search
//! term (`rfq9`) matches only these files.

#![allow(
    clippy::disallowed_methods,
    reason = "test fixtures are written in SQL"
)]

use std::sync::Arc;

use axum::Router;
use axum::body::Body;
use axum::extract::Request;
use axum::middleware::Next;
use http::{Extensions, StatusCode};
use http_body_util::BodyExt;
use serde_json::{Value, json};
use sqlx::PgPool;
use tower::ServiceExt;
use weldsuite_auth::AuthContext;
use weldsuite_core_files::{CoreFilesState, StorageState, drive_router, files_router};
use weldsuite_db::{Tenant, TenantPermissionQueries, WorkspaceRestrictions, master_pool};
use weldsuite_events::{EntityEventPublisher, TaskTracker};
use weldsuite_kit::ApiError;
use weldsuite_permissions::PermissionGate;

const CLEANUP: &str = "
    delete from files where id like '%\\_rf\\_%' or file_name like 'rfq9\\_rf\\_%';
    delete from project_members where id like '%\\_rf\\_%';
    delete from projects where id like '%\\_rf\\_%';
    delete from companies where id like '%\\_rf\\_%';
    delete from workspace_members where id like '%\\_rf\\_%';
    delete from roles where id like '%\\_rf\\_%';
";

/// Ann owns the company and is in the project; Bob has the same role and
/// neither; Una uploaded the record files and may read Drive only.
const SEED: &str = r#"
    insert into roles (id, name, is_system, permissions) values
        ('role_rf_crm', 'Sales', false,
         '["files:read","files:create","companies:read","projects:read","tasks:read"]'),
        ('role_rf_files', 'Files only', false, '["files:read","files:create"]');
    insert into workspace_members (id, user_id, role, role_id, permissions, member_type) values
        ('wm_rf_ann', 'u_rf_ann', 'MEMBER', 'role_rf_crm', '[]', 'INTERNAL'),
        ('wm_rf_bob', 'u_rf_bob', 'MEMBER', 'role_rf_crm', '[]', 'INTERNAL'),
        ('wm_rf_una', 'u_rf_una', 'MEMBER', 'role_rf_files', '[]', 'INTERNAL'),
        ('wm_rf_admin', 'u_rf_admin', 'ADMIN', null, '[]', 'INTERNAL');
    insert into companies (id, name, display_name, owner_id) values
        ('cmp_rf_acme', 'Acme', 'Acme', 'u_rf_ann');
    insert into projects (id, created_at, updated_at, name) values
        ('prj_rf_launch', now(), now(), 'Launch');
    insert into project_members (id, project_id, user_id, role) values
        ('pm_rf_ann', 'prj_rf_launch', 'u_rf_ann', 'member');
    insert into files (id, file_name, mime_type, file_size, storage_path, file_key,
                       uploaded_by_id, entity_type, entity_id) values
        ('file_rf_company', 'rfq9-contract.pdf', 'application/pdf', 3,
         'workspaces/org_rf/files/a.pdf', 'workspaces/org_rf/files/a.pdf',
         'u_rf_una', 'company', 'cmp_rf_acme'),
        ('file_rf_project', 'rfq9-plan.pdf', 'application/pdf', 3,
         'workspaces/org_rf/files/b.pdf', 'workspaces/org_rf/files/b.pdf',
         'u_rf_una', 'project', 'prj_rf_launch'),
        ('file_rf_unmapped', 'rfq9-logo.png', 'image/png', 3,
         'workspaces/org_rf/files/c.png', 'workspaces/org_rf/files/c.png',
         'u_rf_una', 'not_a_record_type', 'x_rf_1'),
        ('file_rf_drive', 'rfq9-notes.txt', 'text/plain', 3,
         'workspaces/org_rf/files/d.txt', 'workspaces/org_rf/files/d.txt',
         'u_rf_una', null, null);
"#;

#[tokio::test]
async fn record_files_open_through_drive_only_to_who_may_see_the_record() {
    let Ok(tenant_url) = std::env::var("WELDSUITE_TEST_TENANT_URL") else {
        eprintln!("WELDSUITE_TEST_TENANT_URL not set; skipping");
        return;
    };
    let db = master_pool(&tenant_url, 2).expect("tenant pool");
    sqlx::raw_sql(CLEANUP).execute(&db).await.expect("cleanup");
    sqlx::raw_sql(SEED).execute(&db).await.expect("seed");
    let app = app(&db);

    // The company's Files tab: its owner, its uploader and an admin see the
    // file; a colleague who can't open the company doesn't.
    let company = "/api/files?entityType=company&entityId=cmp_rf_acme";
    for user in ["u_rf_ann", "u_rf_una", "u_rf_admin"] {
        assert_eq!(
            ids(&app, company, user).await,
            ["file_rf_company"],
            "{user}"
        );
    }
    assert_eq!(ids(&app, company, "u_rf_bob").await, Vec::<String>::new());

    // One file and its content: a 404 for whoever can't see the
    // record, as for any hidden Drive item.
    for path in [
        "/api/files/file_rf_company",
        "/api/files/file_rf_company/content",
        "/api/files/file_rf_project",
        "/api/files/file_rf_unmapped",
    ] {
        let (status, body) = call(&app, "GET", path, "u_rf_bob", None).await;
        assert_eq!(status, StatusCode::NOT_FOUND, "{path}: {body}");
    }
    // A project member opens the project's file (WeldFlow documents and
    // sheets read their content this way).
    let (status, body) = call(&app, "GET", "/api/files/file_rf_project", "u_rf_ann", None).await;
    assert_eq!(status, StatusCode::OK, "{body}");
    // A type with no rule: its uploader and admins only.
    for (user, expected) in [
        ("u_rf_ann", StatusCode::NOT_FOUND),
        ("u_rf_una", StatusCode::OK),
        ("u_rf_admin", StatusCode::OK),
    ] {
        let (status, body) = call(&app, "GET", "/api/files/file_rf_unmapped", user, None).await;
        assert_eq!(status, expected, "{user}: {body}");
    }

    // The lists that span the workspace: Drive files as before, record
    // files by their record.
    let everything = "/api/files?search=rfq9&pageSize=200";
    assert_eq!(ids(&app, everything, "u_rf_bob").await, ["file_rf_drive"]);
    assert_eq!(
        sorted(ids(&app, everything, "u_rf_ann").await),
        ["file_rf_company", "file_rf_drive", "file_rf_project"]
    );
    let all = "/api/drive/all?source=drive&search=rfq9&pageSize=200";
    assert_eq!(ids(&app, all, "u_rf_bob").await, ["file_rf_drive"]);
    assert_eq!(
        sorted(ids(&app, all, "u_rf_una").await),
        [
            "file_rf_company",
            "file_rf_drive",
            "file_rf_project",
            "file_rf_unmapped"
        ]
    );

    // Attaching: only to a record the caller may see, of a type with a rule.
    let attach = |entity_type: &str, entity_id: &str| {
        json!({
            "fileName": "rfq9_rf_new.pdf", "mimeType": "application/pdf", "fileSize": 3,
            "storagePath": "workspaces/org_rf/files/new.pdf",
            "entityType": entity_type, "entityId": entity_id,
        })
    };
    for (user, body) in [
        ("u_rf_bob", attach("company", "cmp_rf_acme")),
        ("u_rf_ann", attach("not_a_record_type", "x_rf_1")),
        ("u_rf_ann", attach("company", "cmp_rf_missing")),
    ] {
        let (status, answer) = call(&app, "POST", "/api/files", user, Some(&body)).await;
        assert_eq!(status, StatusCode::BAD_REQUEST, "{user} {body}: {answer}");
    }
    let body = attach("company", "cmp_rf_acme");
    let (status, answer) = call(&app, "POST", "/api/files", "u_rf_ann", Some(&body)).await;
    assert_eq!(status, StatusCode::CREATED, "{answer}");

    sqlx::raw_sql(CLEANUP).execute(&db).await.expect("cleanup");
}

fn sorted(mut ids: Vec<String>) -> Vec<String> {
    ids.sort();
    ids
}

/// The `_rf_` ids a list answers with.
async fn ids(app: &Router, path: &str, user: &str) -> Vec<String> {
    let (status, body) = call(app, "GET", path, user, None).await;
    assert_eq!(status, StatusCode::OK, "{path} as {user}: {body}");
    body["data"]
        .as_array()
        .expect("a list")
        .iter()
        .filter_map(|file| file["id"].as_str())
        .filter(|id| id.contains("_rf_"))
        .map(str::to_owned)
        .collect()
}

/// `/api/files` and `/api/drive` behind a session (the `x-user` header) and
/// the tenant database, its permissions resolved from the tenant's roles.
fn app(db: &PgPool) -> Router {
    let gate = Arc::new(PermissionGate::new(|extensions: &Extensions| {
        extensions
            .get::<Tenant>()
            .map(|tenant| TenantPermissionQueries::new(tenant.db.clone()))
            .ok_or_else(ApiError::internal)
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
    let db = db.clone();
    Router::new()
        .nest("/api/files", files_router(state.clone(), &gate))
        .nest("/api/drive", drive_router(state, &gate))
        .layer(axum::middleware::from_fn(
            move |mut request: Request, next: Next| {
                let db = db.clone();
                async move {
                    let user = request
                        .headers()
                        .get("x-user")
                        .and_then(|value| value.to_str().ok())
                        .unwrap_or_default()
                        .to_owned();
                    request.extensions_mut().insert(AuthContext {
                        user_id: user,
                        org_id: None,
                        session_id: String::new(),
                        factor_verification_age: None,
                    });
                    request.extensions_mut().insert(Tenant {
                        workspace_id: "ws_rf".to_owned(),
                        clerk_org_id: Some("org_rf".to_owned()),
                        db,
                        suspended: false,
                        restrictions: WorkspaceRestrictions::default(),
                    });
                    next.run(request).await
                }
            },
        ))
}

async fn call(
    app: &Router,
    method: &str,
    path: &str,
    user: &str,
    body: Option<&Value>,
) -> (StatusCode, Value) {
    let request = Request::builder()
        .method(method)
        .uri(path)
        .header("x-user", user)
        .header("content-type", "application/json")
        .body(body.map_or_else(Body::empty, |body| Body::from(body.to_string())))
        .expect("request");
    let response = app.clone().oneshot(request).await.expect("infallible");
    let status = response.status();
    let bytes = response
        .into_body()
        .collect()
        .await
        .expect("body")
        .to_bytes();
    (
        status,
        serde_json::from_slice(&bytes).unwrap_or(Value::Null),
    )
}
