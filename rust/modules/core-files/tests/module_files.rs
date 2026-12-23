//! A file a module keeps for one of its records, over `/api/files`, against
//! the real tenant schema (built from the journaled migrations by
//! `scripts/rust-test-db.ts`): Drive lets it be read but not overwritten,
//! by its uploader neither; the module changes it. Who may see the task may
//! read it; anyone else gets a 404 (ADR EVT-021).
//!
//! Runs when `WELDSUITE_TEST_TENANT_URL` is set; otherwise it returns early.
//! Every row here has a `_mf_` id and is removed before and after.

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
use serde_json::Value;
use sqlx::PgPool;
use tower::ServiceExt;
use weldsuite_auth::AuthContext;
use weldsuite_core_files::{CoreFilesState, StorageState, files_router};
use weldsuite_db::{Tenant, TenantPermissionQueries, WorkspaceRestrictions, master_pool};
use weldsuite_events::{EntityEventPublisher, TaskTracker};
use weldsuite_kit::ApiError;
use weldsuite_permissions::PermissionGate;

const CLEANUP: &str = "
    delete from files where id like '%\\_mf\\_%';
    delete from tasks where id like '%\\_mf\\_%';
    delete from workspace_members where id like '%\\_mf\\_%';
";

/// The member is the task's assignee; the outsider has nothing to do with it.
const SEED: &str = "
    insert into workspace_members (id, user_id, role, permissions, member_type) values
        ('wm_mf_uploader', 'u_mf_uploader', 'MEMBER', '[]', 'INTERNAL'),
        ('wm_mf_member', 'u_mf_member', 'MEMBER', '[]', 'INTERNAL'),
        ('wm_mf_outsider', 'u_mf_outsider', 'MEMBER', '[]', 'INTERNAL');
    insert into tasks (id, title, assignee_id) values
        ('task_mf_private', 'Sign the contract', 'u_mf_member');
    insert into files (id, file_name, mime_type, file_size, storage_path, file_key,
                       uploaded_by_id, entity_type, entity_id) values
        ('file_mf_task', 'contract.pdf', 'application/pdf', 3,
         'workspaces/ws_mf/files/file_mf_task.pdf', 'workspaces/ws_mf/files/file_mf_task.pdf',
         'u_mf_uploader', 'task', 'task_mf_private');
";

#[tokio::test]
async fn drive_never_overwrites_a_records_file() {
    let Ok(tenant_url) = std::env::var("WELDSUITE_TEST_TENANT_URL") else {
        eprintln!("WELDSUITE_TEST_TENANT_URL not set; skipping");
        return;
    };
    let db = master_pool(&tenant_url, 2).expect("tenant pool");
    sqlx::raw_sql(CLEANUP).execute(&db).await.expect("cleanup");
    sqlx::raw_sql(SEED).execute(&db).await.expect("seed");
    let app = app(&db);

    for user in ["u_mf_member", "u_mf_uploader"] {
        let (status, body) = call(&app, "PUT", "/api/files/file_mf_task/content", user).await;
        assert_eq!(status, StatusCode::BAD_REQUEST, "{user}: {body}");
        assert!(
            body["error"]["message"]
                .as_str()
                .is_some_and(|m| m.contains("another module")),
            "{user}: {body}"
        );
    }
    let (status, body) = call(&app, "GET", "/api/files/file_mf_task", "u_mf_member").await;
    assert_eq!(status, StatusCode::OK, "{body}");
    // Not the task's: the file is hidden, as any Drive item they can't see.
    for method in ["GET", "PUT"] {
        let path = "/api/files/file_mf_task/content";
        let (status, body) = call(&app, method, path, "u_mf_outsider").await;
        assert_eq!(status, StatusCode::NOT_FOUND, "{method}: {body}");
    }

    sqlx::raw_sql(CLEANUP).execute(&db).await.expect("cleanup");
}

/// `/api/files` behind a session (the `x-user` header) and the tenant
/// database, its permissions resolved from the tenant's roles.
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
        .nest("/api/files", files_router(state, &gate))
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
                        workspace_id: "ws_mf".to_owned(),
                        clerk_org_id: None,
                        db,
                        suspended: false,
                        restrictions: WorkspaceRestrictions::default(),
                    });
                    next.run(request).await
                }
            },
        ))
}

async fn call(app: &Router, method: &str, path: &str, user: &str) -> (StatusCode, Value) {
    let request = Request::builder()
        .method(method)
        .uri(path)
        .header("x-user", user)
        .body(Body::from("new bytes"))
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
