//! Files a module keeps for one of its records, over `/v1/files` and
//! `/v1/drive`, against the real tenant schema (built from the journaled
//! migrations by `scripts/rust-test-db.ts`): such a file opens only to a
//! person who may see its record (ADR EVT-021), never to a workspace key, and
//! only such a record takes a new file. The lists page in the database, so
//! they read the records first and filter in SQL.
//!
//! Runs when `WELDSUITE_TEST_TENANT_URL` is set; otherwise it returns early.
//! The tenant database is shared with other crates' tests, so every row here
//! has an `_rv_` id (or name) and is removed before and after, and the search
//! term (`rvq9`) matches only these files.

#![allow(
    clippy::disallowed_methods,
    reason = "test fixtures are written in SQL"
)]

use std::collections::HashMap;
use std::sync::Arc;

use axum::Router;
use axum::body::Body;
use axum::extract::Request;
use axum::middleware::Next;
use http::StatusCode;
use http_body_util::BodyExt;
use serde_json::{Value, json};
use tower::ServiceExt;
use weldsuite_db::{
    Keyring, PgPool, Tenant, WorkspaceConfig, WorkspaceRestrictions, Workspaces, master_pool,
};
use weldsuite_events::{EntityEventPublisher, TaskTracker};

use crate::{ExternalApiState, MailBindings};

const CLEANUP: &str = "
    delete from files where id like '%\\_rv\\_%' or file_name like 'rvq9\\_rv\\_%';
    delete from companies where id like '%\\_rv\\_%';
    delete from workspace_members where id like '%\\_rv\\_%';
    delete from roles where id like '%\\_rv\\_%';
";

/// Ann owns the company; Bob has the same role and doesn't; Una uploaded the
/// company's file.
const SEED: &str = r#"
    insert into roles (id, name, is_system, permissions) values
        ('role_rv_crm', 'Sales', false, '["files:read","files:create","companies:read"]');
    insert into workspace_members (id, user_id, role, role_id, permissions, member_type) values
        ('wm_rv_ann', 'u_rv_ann', 'MEMBER', 'role_rv_crm', '[]', 'INTERNAL'),
        ('wm_rv_bob', 'u_rv_bob', 'MEMBER', 'role_rv_crm', '[]', 'INTERNAL'),
        ('wm_rv_una', 'u_rv_una', 'MEMBER', 'role_rv_crm', '[]', 'INTERNAL');
    insert into companies (id, name, display_name, owner_id) values
        ('cmp_rv_acme', 'Acme', 'Acme', 'u_rv_ann');
    insert into files (id, file_name, mime_type, file_size, storage_path, file_key,
                       uploaded_by_id, entity_type, entity_id) values
        ('file_rv_company', 'rvq9-contract.pdf', 'application/pdf', 3,
         'workspaces/ws_rv/files/a.pdf', 'workspaces/ws_rv/files/a.pdf',
         'u_rv_una', 'company', 'cmp_rv_acme'),
        ('file_rv_drive', 'rvq9-notes.txt', 'text/plain', 3,
         'workspaces/ws_rv/files/b.txt', 'workspaces/ws_rv/files/b.txt',
         'u_rv_una', null, null);
"#;

/// A workspace key: nobody behind it.
const KEY: &str = "";

#[tokio::test]
async fn v1_drive_opens_record_files_only_to_who_may_see_the_record() {
    let Ok(tenant_url) = std::env::var("WELDSUITE_TEST_TENANT_URL") else {
        eprintln!("WELDSUITE_TEST_TENANT_URL not set; skipping");
        return;
    };
    let db = master_pool(&tenant_url, 2).expect("tenant pool");
    sqlx::raw_sql(CLEANUP).execute(&db).await.expect("cleanup");
    sqlx::raw_sql(SEED).execute(&db).await.expect("seed");
    let app = app(&db);

    // The lists that page in the database.
    for list in [
        "/files?search=rvq9&pageSize=200",
        "/drive/all?search=rvq9&limit=100",
    ] {
        assert_eq!(
            sorted(ids(&app, list, "u_rv_ann").await),
            ["file_rv_company", "file_rv_drive"],
            "{list}"
        );
        assert_eq!(
            sorted(ids(&app, list, "u_rv_una").await),
            ["file_rv_company", "file_rv_drive"],
            "{list}"
        );
        for caller in ["u_rv_bob", KEY] {
            assert_eq!(
                ids(&app, list, caller).await,
                ["file_rv_drive"],
                "{list} {caller:?}"
            );
        }
    }

    // One file and its content.
    for path in ["/files/file_rv_company", "/files/file_rv_company/content"] {
        for caller in ["u_rv_bob", KEY] {
            let (status, body) = call(&app, "GET", path, caller, None).await;
            assert_eq!(status, StatusCode::NOT_FOUND, "{path} {caller:?}: {body}");
        }
    }
    let (status, body) = call(&app, "GET", "/files/file_rv_company", "u_rv_ann", None).await;
    assert_eq!(status, StatusCode::OK, "{body}");

    // Attaching: only to a record the person behind the key may see.
    let attach = json!({
        "fileName": "rvq9_rv_new.pdf", "mimeType": "application/pdf", "fileSize": 3,
        "storagePath": "workspaces/ws_rv/files/new.pdf",
        "entityType": "company", "entityId": "cmp_rv_acme",
    });
    for caller in ["u_rv_bob", KEY] {
        let (status, body) = call(&app, "POST", "/files", caller, Some(&attach)).await;
        assert_eq!(status, StatusCode::BAD_REQUEST, "{caller:?}: {body}");
    }
    let (status, body) = call(&app, "POST", "/files", "u_rv_ann", Some(&attach)).await;
    assert_eq!(status, StatusCode::CREATED, "{body}");

    sqlx::raw_sql(CLEANUP).execute(&db).await.expect("cleanup");
}

fn sorted(mut ids: Vec<String>) -> Vec<String> {
    ids.sort();
    ids
}

/// The `_rv_` ids a list answers with.
async fn ids(app: &Router, path: &str, caller: &str) -> Vec<String> {
    let (status, body) = call(app, "GET", path, caller, None).await;
    assert_eq!(status, StatusCode::OK, "{path} as {caller:?}: {body}");
    body["data"]
        .as_array()
        .expect("a list")
        .iter()
        .filter_map(|file| file["id"].as_str())
        .filter(|id| id.contains("_rv_"))
        .map(str::to_owned)
        .collect()
}

/// Drive's `/v1` routes behind a session: a personal key of the `x-user`
/// header's member, or a workspace key when it is empty, with Drive's scopes.
fn app(db: &PgPool) -> Router {
    let state = ExternalApiState {
        events: EntityEventPublisher::new(None, TaskTracker::new()),
        master: db.clone(),
        workspaces: Arc::new(Workspaces::new(
            db.clone(),
            Keyring { v1: None, v2: None },
            WorkspaceConfig::default(),
        )),
        cache: None,
        env: Arc::new(HashMap::new()),
        public_files: None,
        files: None,
        realtime: None,
        assignment: None,
        mail: MailBindings::default(),
        panel: None,
        record_chats: None,
        agent_bridge: None,
        collab: None,
        http: None,
    };
    let db = db.clone();
    super::routes(Router::new())
        .with_state(state)
        .layer(axum::middleware::from_fn(
            move |mut request: Request, next: Next| {
                let db = db.clone();
                async move {
                    let user = request
                        .headers()
                        .get("x-user")
                        .and_then(|value| value.to_str().ok())
                        .filter(|value| !value.is_empty())
                        .map(str::to_owned);
                    let session = serde_json::from_value::<crate::session::ApiSession>(json!({
                        "keyId": "key_rv",
                        "keyType": if user.is_some() { "personal" } else { "workspace" },
                        "workspaceId": "ws_rv",
                        "userId": user,
                        "scopes": ["files:read", "files:write", "drive:read"],
                    }))
                    .expect("a session");
                    request.extensions_mut().insert(session);
                    request.extensions_mut().insert(Tenant {
                        workspace_id: "ws_rv".to_owned(),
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

async fn call(
    app: &Router,
    method: &str,
    path: &str,
    caller: &str,
    body: Option<&Value>,
) -> (StatusCode, Value) {
    let request = Request::builder()
        .method(method)
        .uri(path)
        .header("x-user", caller)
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
