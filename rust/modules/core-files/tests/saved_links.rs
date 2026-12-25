//! A saved link to a photo or a `WeldDrive` file stops working for whoever
//! loses access to it, over `/api/storage` and `/api/files` against the real
//! tenant schema (built from the journaled migrations by
//! `scripts/rust-test-db.ts`).
//!
//! Runs when `WELDSUITE_TEST_TENANT_URL` is set; otherwise it returns early.
//! Every row here belongs to a `u_sl_` user and is removed before and after.

#![allow(
    clippy::disallowed_methods,
    reason = "test fixtures are written in SQL"
)]

use std::sync::Arc;

use axum::Router;
use axum::body::Body;
use axum::extract::Request;
use axum::middleware::Next;
use http::{Extensions, HeaderMap, StatusCode};
use http_body_util::BodyExt;
use serde_json::{Value, json};
use sqlx::PgPool;
use sqlx::postgres::{PgConnectOptions, PgPoolOptions};
use tower::ServiceExt;
use weldsuite_auth::AuthContext;
use weldsuite_core_files::{
    CoreFilesState, LinkWorkspace, StorageState, files_router, storage_public_router,
    storage_router,
};
use weldsuite_db::{
    PERSONAL_APPLICATION_NAME, Tenant, TenantPermissionQueries, WorkspaceRestrictions,
};
use weldsuite_events::{EntityEventPublisher, TaskTracker};
use weldsuite_kit::ApiError;
use weldsuite_permissions::PermissionGate;
use weldsuite_ports::{FileStore as _, FileStores, MemoryFileStore, PutOptions};

const ORG: &str = "org_sl";

const CLEANUP: &str = "
    delete from photo_albums where owner_id like 'u\\_sl\\_%';
    delete from drive_shares where shared_by like 'u\\_sl\\_%';
    delete from files where uploaded_by_id like 'u\\_sl\\_%';
    delete from workspace_members where id like 'wm\\_sl\\_%';
";

/// Ann runs the family. Kim has a photo, in an album shared with Sam, and three
/// Drive files, two of them shared with Sam; and a task's file.
const SEED: &str = "
    insert into workspace_members (id, user_id, role, permissions, member_type, status) values
        ('wm_sl_ann', 'u_sl_ann', 'OWNER', '[]', 'INTERNAL', 'ACTIVE'),
        ('wm_sl_kim', 'u_sl_kim', 'MEMBER', '[]', 'INTERNAL', 'ACTIVE'),
        ('wm_sl_sam', 'u_sl_sam', 'MEMBER', '[]', 'INTERNAL', 'ACTIVE');
    insert into files (id, file_name, mime_type, file_size, file_type, storage_path, file_key,
                       uploaded_by_id, general_access, entity_type, entity_id) values
        ('f_sl_photo', 'beach.jpg', 'image/jpeg', 5, 'image',
         'workspaces/org_sl/photos/general/1_a/beach.jpg',
         'workspaces/org_sl/photos/general/1_a/beach.jpg',
         'u_sl_kim', 'restricted', 'photo', 'f_sl_photo'),
        ('f_sl_diary', 'diary.txt', 'text/plain', 5, 'document',
         'workspaces/org_sl/drive/general/1_a/diary.txt', null,
         'u_sl_kim', 'restricted', null, null),
        ('f_sl_doc', 'letter.docx', 'text/plain', 5, 'document',
         'workspaces/org_sl/documents/drive/1_letter.docx', null,
         'u_sl_kim', 'restricted', null, null),
        ('f_sl_open', 'menu.txt', 'text/plain', 5, 'document',
         'workspaces/org_sl/drive/general/1_a/menu.txt', null,
         'u_sl_kim', 'workspace_view', null, null),
        ('f_sl_task', 'plan.txt', 'text/plain', 5, 'document',
         'workspaces/org_sl/projects/general/1_a/plan.txt', null,
         'u_sl_kim', 'workspace_edit', 'task', 't_sl');
    insert into photos (file_id, owner_id, kind, taken_at, thumb_key) values
        ('f_sl_photo', 'u_sl_kim', 'photo', now(),
         'workspaces/org_sl/photos/pictures/f_sl_photo/thumb-a.webp');
    insert into photo_albums (id, owner_id, name, access) values
        ('al_sl', 'u_sl_kim', 'Holiday', 'people');
    insert into photo_album_items (id, album_id, file_id, added_by) values
        ('ai_sl', 'al_sl', 'f_sl_photo', 'u_sl_kim');
    insert into photo_album_shares (id, album_id, user_id) values
        ('as_sl', 'al_sl', 'u_sl_sam');
    insert into drive_shares (id, file_id, user_id, role, shared_by) values
        ('ds_sl', 'f_sl_diary', 'u_sl_sam', 'viewer', 'u_sl_kim'),
        ('ds_sl_doc', 'f_sl_doc', 'u_sl_sam', 'viewer', 'u_sl_kim');
";

const PHOTO: &str = "photos/general/1_a/beach.jpg";
const THUMB: &str = "photos/pictures/f_sl_photo/thumb-a.webp";
const DIARY: &str = "drive/general/1_a/diary.txt";
/// Made in Drive, not uploaded.
const DOCUMENT: &str = "documents/drive/1_letter.docx";
const OPEN: &str = "drive/general/1_a/menu.txt";
const TASK: &str = "projects/general/1_a/plan.txt";
/// In the public bucket only: no private link reads it from there.
const MISPLACED: &str = "drive/general/1_a/old.txt";
/// An image in a document: in the store, and no file.
const IMAGE: &str = "welddocs/general/1_a/logo.png";

fn key(path: &str) -> String {
    format!("workspaces/{ORG}/{path}")
}

async fn run(db: &PgPool, sql: &'static str) {
    sqlx::raw_sql(sql).execute(db).await.expect("fixture");
}

struct App {
    router: Router,
}

impl App {
    async fn send(
        &self,
        request: http::request::Builder,
        body: Body,
    ) -> (StatusCode, HeaderMap, Value) {
        let request = request
            .header("host", "app.example")
            .header("content-type", "application/json")
            .body(body)
            .expect("request");
        let response = self
            .router
            .clone()
            .oneshot(request)
            .await
            .expect("infallible");
        let (parts, body) = response.into_parts();
        let bytes = body.collect().await.expect("body").to_bytes();
        let body = serde_json::from_slice(&bytes).unwrap_or(Value::Null);
        (parts.status, parts.headers, body)
    }

    async fn post(&self, user: &str, path: &str, body: &Value) -> (StatusCode, HeaderMap, Value) {
        let request = Request::post(path).header("x-user", user);
        self.send(request, Body::from(body.to_string())).await
    }

    /// The user's files cookie, as their browser holds it.
    async fn cookie(&self, user: &str) -> String {
        let (status, headers, body) = self.post(user, "/api/storage/access", &json!({})).await;
        assert_eq!(status, StatusCode::OK, "{body}");
        let cookie = headers[http::header::SET_COOKIE].to_str().expect("text");
        cookie.split(';').next().expect("a value").to_owned()
    }

    /// The saved link with that cookie.
    async fn open(&self, cookie: &str, path: &str) -> StatusCode {
        let request =
            Request::get(format!("/api/storage/private/{}", key(path))).header("cookie", cookie);
        self.send(request, Body::empty()).await.0
    }

    /// A download link for the user, if they get one.
    async fn download_link(&self, user: &str, path: &str) -> Option<String> {
        let key = key(path);
        let body = json!({ "files": [key], "ttlSeconds": 86_400 });
        let (status, _, body) = self.post(user, "/api/storage/sign", &body).await;
        assert_eq!(status, StatusCode::OK, "{body}");
        let url = body["data"][&key]["url"].as_str()?;
        Some(url.replace("http://app.example", ""))
    }

    async fn download(&self, link: &str) -> StatusCode {
        self.send(Request::get(link), Body::empty()).await.0
    }

    /// Whether the user can make a file of their own of a stored object.
    async fn takes(&self, user: &str, path: &str) -> bool {
        let file = json!({
            "fileName": "mine", "mimeType": "text/plain", "fileSize": 5, "storagePath": key(path),
        });
        let (status, _, body) = self.post(user, "/api/files", &file).await;
        assert!(
            matches!(status, StatusCode::CREATED | StatusCode::BAD_REQUEST),
            "{status} {body}"
        );
        status == StatusCode::CREATED
    }
}

#[tokio::test]
async fn saved_links_stop_with_the_access_they_were_saved_under() {
    const OK: StatusCode = StatusCode::OK;
    const GONE: StatusCode = StatusCode::NOT_FOUND;
    let Ok(tenant_url) = std::env::var("WELDSUITE_TEST_TENANT_URL") else {
        eprintln!("WELDSUITE_TEST_TENANT_URL not set; skipping");
        return;
    };
    let options: PgConnectOptions = tenant_url.parse().expect("tenant URL");
    let db = PgPoolOptions::new()
        .max_connections(3)
        .connect_lazy_with(options.application_name(PERSONAL_APPLICATION_NAME));
    run(&db, CLEANUP).await;
    run(&db, SEED).await;
    let app = app(&db).await;
    let kim = app.cookie("u_sl_kim").await;
    let sam = app.cookie("u_sl_sam").await;
    let ann = app.cookie("u_sl_ann").await;

    // Shared with Sam, not with Ann, who runs the family.
    for path in [PHOTO, THUMB, DIARY, DOCUMENT] {
        assert_eq!(app.open(&kim, path).await, OK, "{path}");
        assert_eq!(app.open(&sam, path).await, OK, "{path}");
        assert_eq!(app.open(&ann, path).await, GONE, "{path}");
        assert_eq!(app.download_link("u_sl_ann", path).await, None, "{path}");
    }
    // Open to the family, a task's, and in no file at all.
    for path in [OPEN, TASK, IMAGE] {
        assert_eq!(app.open(&sam, path).await, OK, "{path}");
        assert_eq!(app.open(&ann, path).await, OK, "{path}");
    }
    assert_eq!(app.open(&kim, MISPLACED).await, GONE);
    let mut links = Vec::new();
    for path in [PHOTO, THUMB, DIARY, DOCUMENT] {
        let link = app.download_link("u_sl_sam", path).await.expect("a link");
        assert_eq!(app.download(&link).await, OK, "{link}");
        links.push(link);
    }

    // Kim stops sharing. The cookie and the links are as good as before.
    run(
        &db,
        "delete from photo_album_shares where album_id = 'al_sl';
         delete from drive_shares where shared_by = 'u_sl_kim'",
    )
    .await;
    for path in [PHOTO, THUMB, DIARY, DOCUMENT] {
        assert_eq!(app.open(&sam, path).await, GONE, "{path}");
        assert_eq!(app.open(&kim, path).await, OK, "{path}");
        assert_eq!(app.download_link("u_sl_sam", path).await, None, "{path}");
        // Nor does a file of Sam's own, made of the same object, open it.
        assert!(!app.takes("u_sl_sam", path).await, "{path}");
    }
    for link in &links {
        assert_eq!(app.download(link).await, GONE, "{link}");
    }
    assert_eq!(app.open(&sam, OPEN).await, OK);

    // In an album open to the family, until the photo goes to the trash.
    run(
        &db,
        "update photo_albums set access = 'workspace' where id = 'al_sl'",
    )
    .await;
    assert_eq!(app.open(&ann, THUMB).await, OK);
    run(
        &db,
        "update files set deleted_at = now() where id = 'f_sl_photo'",
    )
    .await;
    assert_eq!(app.open(&ann, THUMB).await, GONE);
    assert_eq!(app.open(&kim, THUMB).await, OK);
    run(
        &db,
        "update files set general_access = 'restricted' where id = 'f_sl_open'",
    )
    .await;
    assert_eq!(app.open(&sam, OPEN).await, GONE);

    run(&db, CLEANUP).await;
}

/// A browser asks again after five minutes, and gets no second copy.
#[tokio::test]
async fn an_unchanged_picture_is_not_sent_again() {
    let Ok(tenant_url) = std::env::var("WELDSUITE_TEST_TENANT_URL") else {
        eprintln!("WELDSUITE_TEST_TENANT_URL not set; skipping");
        return;
    };
    let db = PgPoolOptions::new()
        .max_connections(1)
        .connect_lazy(&tenant_url)
        .expect("tenant URL");
    let app = app(&db).await;
    let cookie = app.cookie("u_sl_nobody").await;
    let path = format!("/api/storage/private/{}", key(IMAGE));
    let get = || Request::get(&path).header("cookie", &cookie);
    let (status, headers, _) = app.send(get(), Body::empty()).await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(headers["cache-control"], "private, max-age=300");
    let again = get().header("if-none-match", &headers["etag"]);
    let (status, headers, _) = app.send(again, Body::empty()).await;
    assert_eq!(status, StatusCode::NOT_MODIFIED);
    assert_eq!(headers["cache-control"], "private, max-age=300");
}

/// The storage and files routes behind a session (the `x-user` header) and
/// the tenant database, and the file links behind neither.
async fn app(db: &PgPool) -> App {
    let gate = Arc::new(PermissionGate::new(|extensions: &Extensions| {
        extensions
            .get::<Tenant>()
            .map(|tenant| TenantPermissionQueries::new(tenant.db.clone()))
            .ok_or_else(ApiError::internal)
    }));
    let private = Arc::new(MemoryFileStore::default());
    for path in [PHOTO, THUMB, DIARY, DOCUMENT, OPEN, TASK, IMAGE] {
        private
            .put(
                &key(path),
                b"bytes".to_vec(),
                &PutOptions::content_type("text/plain"),
            )
            .await
            .expect("put");
    }
    let public = Arc::new(MemoryFileStore::default());
    let options = PutOptions::content_type("text/plain");
    public
        .put(&key(MISPLACED), b"bytes".to_vec(), &options)
        .await
        .expect("put");
    let tenant = db.clone();
    let state = CoreFilesState {
        events: EntityEventPublisher::new(None, TaskTracker::new()),
        files: Some(FileStores {
            private,
            public: Some(public),
        }),
        public_files_url: None,
        storage: StorageState {
            signing_key: Some(Arc::from("key")),
            workspaces: Some(Arc::new(move |id| {
                let db = tenant.clone();
                Box::pin(async move {
                    Ok((id == ORG).then(|| LinkWorkspace {
                        db,
                        clerk_org_id: Some(ORG.to_owned()),
                        suspended: false,
                    }))
                })
            })),
            ..StorageState::default()
        },
        ai: None,
        master: None,
        notifier: weldsuite_notifications::Notifier::default(),
    };
    let db = db.clone();
    let router = Router::new()
        .nest("/api/files", files_router(state.clone(), &gate))
        .nest("/api/storage", storage_router(state.clone(), &gate))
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
                        workspace_id: ORG.to_owned(),
                        clerk_org_id: Some(ORG.to_owned()),
                        db,
                        suspended: false,
                        restrictions: WorkspaceRestrictions::default(),
                    });
                    next.run(request).await
                }
            },
        ))
        .merge(storage_public_router(state));
    App { router }
}
