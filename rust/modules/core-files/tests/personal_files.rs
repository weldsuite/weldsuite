//! Who opens a new `WeldDrive` file, over `/api/files`, in a Duo or Family and
//! in a business workspace, against the real tenant schema (built from the
//! journaled migrations by `scripts/rust-test-db.ts`): in a family it is its
//! maker's alone until shared, for whoever runs the family too.
//!
//! Runs when `WELDSUITE_TEST_TENANT_URL` is set; otherwise it returns early.
//! Every row here belongs to a `u_pf_` user and is removed before and after.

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
use sqlx::postgres::{PgConnectOptions, PgPoolOptions};
use tower::ServiceExt;
use weldsuite_auth::AuthContext;
use weldsuite_core_files::{CoreFilesState, StorageState, files_router};
use weldsuite_db::{
    PERSONAL_APPLICATION_NAME, Tenant, TenantPermissionQueries, WorkspaceRestrictions,
};
use weldsuite_events::{EntityEventPublisher, TaskTracker};
use weldsuite_kit::ApiError;
use weldsuite_permissions::PermissionGate;

const CLEANUP: &str = "
    delete from drive_shares where shared_by like 'u\\_pf\\_%';
    delete from files where uploaded_by_id like 'u\\_pf\\_%';
    delete from workspace_members where id like 'wm\\_pf\\_%';
";

const SEED: &str = "
    insert into workspace_members (id, user_id, role, permissions, member_type, status) values
        ('wm_pf_owner', 'u_pf_owner', 'OWNER', '[]', 'INTERNAL', 'ACTIVE'),
        ('wm_pf_kim', 'u_pf_kim', 'MEMBER', '[]', 'INTERNAL', 'ACTIVE'),
        ('wm_pf_sam', 'u_pf_sam', 'MEMBER', '[]', 'INTERNAL', 'ACTIVE');
";

/// Kim's new file, uploaded over the API.
async fn upload(app: &Router, name: &str) -> String {
    let file = json!({
        "fileName": name, "mimeType": "text/plain", "fileSize": 3,
        "storagePath": format!("workspaces/org_pf/files/{name}"),
    });
    let (status, body) = call(app, "POST", "/api/files", "u_pf_kim", &file).await;
    assert_eq!(status, StatusCode::CREATED, "{body}");
    body["data"]["id"].as_str().expect("id").to_owned()
}

/// Whether `user` opens the file by id, and finds it in the list: the same.
async fn opens(app: &Router, user: &str, id: &str) -> bool {
    let (status, body) = call(app, "GET", &format!("/api/files/{id}"), user, &Value::Null).await;
    let open = status == StatusCode::OK;
    assert!(open || status == StatusCode::NOT_FOUND, "{status} {body}");
    let (status, list) = call(app, "GET", "/api/files", user, &Value::Null).await;
    assert_eq!(status, StatusCode::OK, "{list}");
    let listed = list["data"]
        .as_array()
        .expect("files")
        .iter()
        .any(|file| file["id"] == id);
    assert_eq!(listed, open, "{user}: {list}");
    open
}

#[tokio::test]
async fn a_new_file_is_private_in_a_family_and_open_in_a_business() {
    let Ok(tenant_url) = std::env::var("WELDSUITE_TEST_TENANT_URL") else {
        eprintln!("WELDSUITE_TEST_TENANT_URL not set; skipping");
        return;
    };
    let options: PgConnectOptions = tenant_url.parse().expect("tenant URL");
    let pool = |options| {
        PgPoolOptions::new()
            .max_connections(2)
            .connect_lazy_with(options)
    };
    let family_db = pool(options.clone().application_name(PERSONAL_APPLICATION_NAME));
    let db = pool(options);
    sqlx::raw_sql(CLEANUP).execute(&db).await.expect("cleanup");
    sqlx::raw_sql(SEED).execute(&db).await.expect("seed");

    let family = app(&family_db);
    let id = upload(&family, "diary.txt").await;
    assert!(opens(&family, "u_pf_kim", &id).await);
    assert!(!opens(&family, "u_pf_sam", &id).await);
    assert!(!opens(&family, "u_pf_owner", &id).await);
    // Nor may whoever runs the family open it up or throw it away.
    let path = format!("/api/files/{id}");
    let open_up = json!({ "generalAccess": "workspace_edit" });
    let (status, body) = call(&family, "PATCH", &path, "u_pf_owner", &open_up).await;
    assert_eq!(status, StatusCode::NOT_FOUND, "{body}");
    let (status, body) = call(&family, "PATCH", &path, "u_pf_kim", &open_up).await;
    assert_eq!(status, StatusCode::OK, "{body}");
    assert!(opens(&family, "u_pf_sam", &id).await);
    assert!(opens(&family, "u_pf_owner", &id).await);

    let business = app(&db);
    let id = upload(&business, "report.txt").await;
    assert!(opens(&business, "u_pf_sam", &id).await);
    let restrict = json!({ "generalAccess": "restricted" });
    let path = format!("/api/files/{id}");
    let (status, body) = call(&business, "PATCH", &path, "u_pf_kim", &restrict).await;
    assert_eq!(status, StatusCode::OK, "{body}");
    assert!(!opens(&business, "u_pf_sam", &id).await);
    assert!(opens(&business, "u_pf_owner", &id).await);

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
                        workspace_id: "ws_pf".to_owned(),
                        clerk_org_id: Some("org_pf".to_owned()),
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
    body: &Value,
) -> (StatusCode, Value) {
    let request = Request::builder()
        .method(method)
        .uri(path)
        .header("x-user", user)
        .header("content-type", "application/json")
        .body(Body::from(body.to_string()))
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
