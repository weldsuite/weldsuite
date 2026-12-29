//! A full workspace over the routes: a new upload is refused before a byte is
//! sent, in one request or in pieces, while opening, downloading, editing and
//! deleting go on.
//!
//! Runs when `WELDSUITE_TEST_MASTER_URL` and `WELDSUITE_TEST_TENANT_URL` are
//! set; otherwise it returns early. The count covers a whole tenant database,
//! so the test has copies of the tables in a schema of its own.

#![allow(
    clippy::disallowed_methods,
    reason = "test fixtures are written in SQL"
)]

use std::sync::Arc;

use axum::Router;
use axum::body::Body;
use axum::extract::Request;
use axum::middleware::Next;
use http_body_util::BodyExt;
use serde_json::{Value, json};
use tower::ServiceExt;
use weldsuite_auth::AuthContext;
use weldsuite_core_files::{
    CoreFilesState, StorageState, drive_router, files_router, storage_public_router, storage_router,
};
use weldsuite_db::{PgPool, Tenant, TenantPermissionQueries, WorkspaceRestrictions, master_pool};
use weldsuite_kit::ApiError;
use weldsuite_permissions::PermissionGate;
use weldsuite_ports::{DynCache, FileStores, MemoryCache, MemoryFileStore};

const GB: i64 = 1024 * 1024 * 1024;

async fn exec(db: &PgPool, sql: &str) {
    sqlx::raw_sql(sqlx::AssertSqlSafe(sql))
        .execute(db)
        .await
        .unwrap_or_else(|error| panic!("{error}: {sql}"));
}

/// The master and tenant databases, with the workspace on a plan of 1 GB.
async fn databases() -> Option<(PgPool, PgPool)> {
    let (Ok(master_url), Ok(tenant_url)) = (
        std::env::var("WELDSUITE_TEST_MASTER_URL"),
        std::env::var("WELDSUITE_TEST_TENANT_URL"),
    ) else {
        eprintln!("WELDSUITE_TEST_MASTER_URL / _TENANT_URL not set; skipping");
        return None;
    };
    let master = master_pool(&master_url, 2).expect("master pool");
    exec(
        &master,
        r#"delete from workspaces where id = 'ws_sl';
           delete from plans where id = 'plan_sl';
           insert into plans (id, name, slug, price_monthly, currency, sort_order, features)
             values ('plan_sl', 'Limit', 'storage-limit-test', 9, 'EUR', 90,
                     '{"limits": {"fileStorageGbPerSeat": 1}}');
           insert into workspaces (id, clerk_org_id, name, slug, plan_id, purchased_seats)
             values ('ws_sl', 'org_sl', 'Limit', 'storage-limit-test', 'plan_sl', 1);"#,
    )
    .await;
    let shared = master_pool(&tenant_url, 1).expect("tenant pool");
    exec(
        &shared,
        r"drop schema if exists storage_limit_routes cascade;
          create schema storage_limit_routes;
          do $$ declare t text; begin
            foreach t in array array['files', 'project_files', 'mail_messages', 'mail_attachments',
                                     'chat_messages', 'helpdesk_conversation_messages', 'voip_calls',
                    'documents', 'hr_declarations', 'social_media', 'sign_documents',
                    'form_response_files', 'storefront_deployments', 'pending_uploads', 'workspace_members'] loop
              execute format('create table storage_limit_routes.%I (like public.%I including all)', t, t);
            end loop;
          end $$;
          insert into storage_limit_routes.workspace_members (id, user_id, email, name, role, status)
            values ('wm_sl', 'u_1', 'ann@example.com', 'Ann', 'OWNER', 'ACTIVE');",
    )
    .await;
    let join = if tenant_url.contains('?') { '&' } else { '?' };
    let own = format!("{tenant_url}{join}options=-csearch_path%3Dstorage_limit_routes%2Cpublic");
    Some((master, master_pool(&own, 4).expect("tenant pool")))
}

fn app(master: PgPool, tenant: PgPool, cache: Arc<dyn DynCache>) -> Router {
    let state = CoreFilesState {
        events: weldsuite_events::EntityEventPublisher::new(
            None,
            weldsuite_events::TaskTracker::new(),
        ),
        files: Some(FileStores {
            private: Arc::new(MemoryFileStore::default()),
            public: None,
        }),
        public_files_url: None,
        storage: StorageState {
            cache: Some(cache),
            signing_key: Some(Arc::from("key")),
            environment: Arc::from("production"),
            ..StorageState::default()
        },
        ai: None,
        master: Some(master),
        notifier: weldsuite_notifications::Notifier::default(),
    };
    let gate = Arc::new(PermissionGate::new(|extensions: &http::Extensions| {
        extensions
            .get::<Tenant>()
            .map(|tenant| TenantPermissionQueries::new(tenant.db.clone()))
            .ok_or_else(ApiError::internal)
    }));
    let signed_in = Router::new()
        .nest("/api/storage", storage_router(state.clone(), &gate))
        .nest("/api/files", files_router(state.clone(), &gate))
        .nest("/api/drive", drive_router(state.clone(), &gate))
        .layer(axum::middleware::from_fn(
            move |mut request: Request, next: Next| {
                let db = tenant.clone();
                async move {
                    request.extensions_mut().insert(AuthContext {
                        user_id: "u_1".to_owned(),
                        org_id: None,
                        session_id: String::new(),
                        factor_verification_age: None,
                    });
                    request.extensions_mut().insert(Tenant {
                        workspace_id: "ws_sl".to_owned(),
                        clerk_org_id: Some("org_sl".to_owned()),
                        db,
                        suspended: false,
                        restrictions: WorkspaceRestrictions::default(),
                    });
                    next.run(request).await
                }
            },
        ));
    signed_in.merge(storage_public_router(state))
}

async fn send(app: &Router, method: &str, path: &str, body: impl Into<Body>) -> (u16, Value) {
    let request = Request::builder()
        .method(method)
        .uri(path)
        .header("host", "app.example")
        .header("content-type", "application/json")
        .body(body.into())
        .expect("request");
    let response = app.clone().oneshot(request).await.expect("answer");
    let status = response.status().as_u16();
    let bytes = response
        .into_body()
        .collect()
        .await
        .expect("body")
        .to_bytes();
    let text = || Value::from(String::from_utf8_lossy(&bytes).into_owned());
    (
        status,
        serde_json::from_slice(&bytes).unwrap_or_else(|_| text()),
    )
}

fn wants(size: i64, resumable: bool) -> String {
    json!({ "fileName": "a.txt", "contentType": "text/plain", "fileSize": size,
        "folder": "drive", "resumable": resumable })
    .to_string()
}

const START: &str = "/api/storage/generate-upload-url";

#[tokio::test]
async fn a_full_workspace_refuses_uploads_and_nothing_else() {
    let Some((master, tenant)) = databases().await else {
        return;
    };
    let cache: Arc<dyn DynCache> = Arc::new(MemoryCache::new());
    let app = app(master, tenant.clone(), Arc::clone(&cache));
    let text = |value: &Value| value.as_str().expect("text").to_owned();

    // A file of 5 bytes, as the platform uploads it, whatever size it says.
    let (status, started) = send(&app, "POST", START, wants(5, false)).await;
    assert_eq!(status, 200, "{started}");
    let (token, key) = (text(&started["uploadToken"]), text(&started["fileKey"]));
    let put = send(
        &app,
        "PUT",
        &format!("/api/storage/upload/{token}"),
        "hello",
    )
    .await;
    assert_eq!(put.0, 200, "{}", put.1);
    let confirm = json!({ "uploadToken": token, "fileKey": key }).to_string();
    let (status, answer) = send(&app, "POST", "/api/storage/confirm-upload", confirm).await;
    assert_eq!(status, 200, "{answer}");
    let row = json!({ "fileName": "a.txt", "originalName": "a.txt", "mimeType": "text/plain",
        "fileSize": 0, "fileType": "file", "storagePath": key, "fileKey": key });
    let (status, file) = send(&app, "POST", "/api/files", row.to_string()).await;
    assert_eq!(status, 201, "{file}");
    assert_eq!(file["data"]["fileSize"], 5);
    let id = text(&file["data"]["id"]);

    exec(
        &tenant,
        &format!(
            "insert into files (id, file_name, mime_type, file_size, storage_path)
             values ('fil_rest', 'rest.bin', 'x', {}, 'rest')",
            GB - 5
        ),
    )
    .await;
    // Written past the routes, so the sum of the first upload doesn't know it.
    let recount = async || {
        cache
            .delete_boxed("storage:count:ws_sl")
            .await
            .expect("cache");
    };
    recount().await;
    let (status, usage) = send(&app, "GET", "/api/storage/usage", "").await;
    assert_eq!(status, 200, "{usage}");
    assert_eq!(
        usage["data"],
        json!({ "usedBytes": GB, "filesBytes": GB, "mailBytes": 0, "limitBytes": GB })
    );

    for resumable in [false, true] {
        let (status, refused) = send(&app, "POST", START, wants(1_000, resumable)).await;
        assert_eq!(status, 402, "{refused}");
        assert_eq!(refused["error"]["code"], "STORAGE_FULL");
        assert_eq!(
            refused["error"]["details"],
            json!({ "usedBytes": GB, "limitBytes": GB, "uploadBytes": 1_000 })
        );
    }

    // Opening, downloading and editing go on; an edit as large as an upload
    // doesn't.
    let path = format!("/api/files/{id}");
    let content = format!("{path}/content");
    assert_eq!(send(&app, "GET", &path, "").await.0, 200);
    assert_eq!(send(&app, "GET", &content, "").await, (200, json!("hello")));
    assert_eq!(send(&app, "PUT", &content, "hello, more").await.0, 200);
    let large = vec![b'x'; 2 * 1024 * 1024];
    let (status, refused) = send(&app, "PUT", &content, large).await;
    assert_eq!(
        (status, &refused["error"]["code"]),
        (402, &json!("STORAGE_FULL"))
    );
    assert_eq!(send(&app, "GET", &content, "").await.1, "hello, more");

    // To the trash is not gone yet; deleted for good is.
    assert!(send(&app, "DELETE", "/api/files/fil_rest", "").await.0 < 300);
    assert_eq!(send(&app, "POST", START, wants(1_000, false)).await.0, 402);
    let (status, answer) = send(&app, "DELETE", "/api/drive/trash/file/fil_rest", "").await;
    assert!(status < 300, "{answer}");
    let (status, started) = send(&app, "POST", START, wants(GB / 1024, true)).await;
    assert_eq!(status, 200, "{started}");

    // A cancelled upload gives its room back.
    exec(
        &tenant,
        &format!(
            "update files set file_size = {} where id = '{id}'",
            GB - GB / 1024
        ),
    )
    .await;
    recount().await;
    assert_eq!(send(&app, "POST", START, wants(1_000, true)).await.0, 402);
    let token = text(&started["uploadToken"]);
    let cancelled = send(&app, "DELETE", &format!("/api/storage/upload/{token}"), "").await;
    assert_eq!(cancelled.0, 204);
    assert_eq!(send(&app, "POST", START, wants(1_000, true)).await.0, 200);
}
