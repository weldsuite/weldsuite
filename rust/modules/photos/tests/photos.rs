//! WeldPhotos over `/api/photos` against the real tenant schema (built from
//! the journaled migrations by `scripts/rust-test-db.ts`): the timeline, who
//! sees a photo and an album in a family, the trash, and what the workspace's
//! storage counts.
//!
//! Runs when `WELDSUITE_TEST_TENANT_URL` is set; otherwise it returns early.
//! Each test has users and an organisation of its own, removed before and
//! after.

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
use weldsuite_core_domain::{files, storage_quota};
use weldsuite_db::{
    PERSONAL_APPLICATION_NAME, Tenant, TenantPermissionQueries, WorkspaceRestrictions,
};
use weldsuite_events::{EntityEventPublisher, TaskTracker};
use weldsuite_kit::ApiError;
use weldsuite_permissions::PermissionGate;
use weldsuite_photos::{PhotosState, router};
use weldsuite_ports::{DynFileStore, FileStore as _, FileStores, MemoryFileStore, PutOptions};

const JPEG: &[u8] = &[0xff, 0xd8, 0xff, 0xe0, 1, 2, 3, 4];

/// A family of its own: owner Ann, members Kim and Sam, guest Vic.
struct Family {
    app: Router,
    db: PgPool,
    store: Arc<MemoryFileStore>,
    tag: &'static str,
}

impl Family {
    async fn start(tag: &'static str) -> Option<Self> {
        let Ok(url) = std::env::var("WELDSUITE_TEST_TENANT_URL") else {
            eprintln!("WELDSUITE_TEST_TENANT_URL not set; skipping");
            return None;
        };
        let options: PgConnectOptions = url.parse().expect("tenant URL");
        let db = PgPoolOptions::new()
            .max_connections(3)
            .connect_lazy_with(options.application_name(PERSONAL_APPLICATION_NAME));
        let store = Arc::new(MemoryFileStore::default());
        let family = Self {
            app: app(&db, &store, tag),
            db,
            store,
            tag,
        };
        family.clean().await;
        for (name, role) in [
            ("ann", "OWNER"),
            ("kim", "MEMBER"),
            ("sam", "MEMBER"),
            ("vic", "VIEWER"),
        ] {
            sqlx::query(
                "insert into workspace_members (id, user_id, role, permissions, member_type, status)
                 values ($1, $2, $3, '[]', 'INTERNAL', 'ACTIVE')",
            )
            .bind(format!("wm_{tag}_{name}"))
            .bind(family.user(name))
            .bind(role)
            .execute(&family.db)
            .await
            .expect("member");
        }
        Some(family)
    }

    fn user(&self, name: &str) -> String {
        format!("u_{}_{name}", self.tag)
    }

    async fn clean(&self) {
        for sql in [
            "delete from photo_albums where owner_id like $1",
            "delete from files where uploaded_by_id like $1",
            "delete from workspace_members where user_id like $1",
        ] {
            sqlx::query(sql)
                .bind(format!("u\\_{}\\_%", self.tag))
                .execute(&self.db)
                .await
                .expect("cleanup");
        }
    }

    async fn send(
        &self,
        user: &str,
        method: &str,
        path: &str,
        body: Vec<u8>,
    ) -> (StatusCode, Value) {
        let request = Request::builder()
            .method(method)
            .uri(format!("/api/photos{path}"))
            .header("x-user", self.user(user))
            .header("host", "app.example.test")
            .header("content-type", "application/json")
            .body(Body::from(body))
            .expect("request");
        let response = self.app.clone().oneshot(request).await.expect("infallible");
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

    /// What a request that must work answers.
    async fn ok(&self, user: &str, method: &str, path: &str, body: Value) -> Value {
        let (status, answer) = self
            .send(user, method, path, body.to_string().into_bytes())
            .await;
        assert!(
            status.is_success(),
            "{user} {method} {path}: {status} {answer}"
        );
        answer
    }

    async fn status(&self, user: &str, method: &str, path: &str, body: Value) -> StatusCode {
        self.send(user, method, path, body.to_string().into_bytes())
            .await
            .0
    }

    fn key(&self, name: &str) -> String {
        format!("workspaces/org_{}/photos/{name}", self.tag)
    }

    async fn object(&self, key: &str) {
        self.store
            .put(key, vec![7; 1000], &PutOptions::default())
            .await
            .expect("object");
    }

    /// A photo of `user`'s, taken at `taken_at`; its id.
    async fn photo(&self, user: &str, name: &str, taken_at: &str) -> String {
        let key = self.key(name);
        self.object(&key).await;
        let body = json!({
            "fileKey": key, "name": name, "mimeType": "image/jpeg", "takenAt": taken_at,
            "width": 4032, "height": 3024, "camera": "Pixel 9",
            "latitude": 52.37, "longitude": 4.9,
        });
        let answer = self.ok(user, "POST", "", body).await;
        answer["data"]["id"].as_str().expect("id").to_owned()
    }

    /// The ids `user` lists at `query`.
    async fn ids(&self, user: &str, query: &str) -> Vec<String> {
        let answer = self
            .ok(user, "GET", &format!("?{query}"), Value::Null)
            .await;
        ids(&answer["data"])
    }
}

fn ids(list: &Value) -> Vec<String> {
    list.as_array()
        .expect("a list")
        .iter()
        .map(|item| item["id"].as_str().expect("id").to_owned())
        .collect()
}

fn app(db: &PgPool, store: &Arc<MemoryFileStore>, tag: &'static str) -> Router {
    let gate = Arc::new(PermissionGate::new(|extensions: &Extensions| {
        extensions
            .get::<Tenant>()
            .map(|tenant| TenantPermissionQueries::new(tenant.db.clone()))
            .ok_or_else(ApiError::internal)
    }));
    let private: Arc<dyn DynFileStore> = store.clone();
    let state = PhotosState {
        events: EntityEventPublisher::new(None, TaskTracker::new()),
        files: Some(FileStores {
            public: None,
            private,
        }),
        master: None,
    };
    let db = db.clone();
    Router::new()
        .nest("/api/photos", router(state, &gate))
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
                        workspace_id: format!("ws_{tag}"),
                        clerk_org_id: Some(format!("org_{tag}")),
                        db,
                        suspended: false,
                        restrictions: WorkspaceRestrictions::default(),
                    });
                    next.run(request).await
                }
            },
        ))
}

#[tokio::test]
async fn the_timeline_pages_by_when_a_photo_was_taken() {
    let Some(family) = Family::start("phtime").await else {
        return;
    };
    let old = family
        .photo("kim", "a.jpg", "2024-02-29T23:59:59.000Z")
        .await;
    let new = family
        .photo("kim", "b.jpg", "2026-12-24T20:00:00.000Z")
        .await;
    let mid = family
        .photo("kim", "c.jpg", "2026-12-01T08:00:00.000Z")
        .await;
    // Taken in the same second: the id decides, and no page skips one.
    let twin = family
        .photo("kim", "d.jpg", "2026-12-01T08:00:00.000Z")
        .await;

    let mut seen = Vec::new();
    let mut cursor = String::new();
    loop {
        let page = family
            .ok(
                "kim",
                "GET",
                &format!("?limit=1&cursor={}", cursor.replace('|', "%7C")),
                Value::Null,
            )
            .await;
        seen.extend(ids(&page["data"]));
        if page["pagination"]["hasMore"] == false {
            break;
        }
        cursor = page["pagination"]["cursor"]
            .as_str()
            .expect("cursor")
            .to_owned();
    }
    let mut twins = vec![mid.clone(), twin.clone()];
    twins.sort_unstable();
    twins.reverse();
    assert_eq!(seen, [vec![new.clone()], twins, vec![old.clone()]].concat());

    let months = family.ok("kim", "GET", "/months", Value::Null).await;
    assert_eq!(
        months["data"],
        json!([{ "month": "2026-12", "count": 3 }, { "month": "2024-02", "count": 1 }])
    );
    assert_eq!(family.ids("kim", "month=2024-02").await, [old.as_str()]);
    assert_eq!(family.ids("kim", "q=b.jp").await, [new.as_str()]);
    assert_eq!(family.ids("kim", "kind=video").await, Vec::<String>::new());

    // Whoever runs the family sees none of them.
    assert_eq!(family.ids("ann", "").await, Vec::<String>::new());
    let path = format!("/{new}");
    assert_eq!(
        family.status("ann", "GET", &path, Value::Null).await,
        StatusCode::NOT_FOUND
    );

    let body = json!({ "ids": [new, old], "favorite": true });
    family.ok("kim", "POST", "/favorite", body.clone()).await;
    assert_eq!(family.ids("kim", "view=favorites").await.len(), 2);
    let none = family.ok("sam", "POST", "/favorite", body).await;
    assert_eq!(none["data"]["ids"], json!([]));

    let body = json!({ "description": " Oliebollen ", "takenAt": "2020-01-01T10:00:00.000Z" });
    let changed = family.ok("kim", "PATCH", &path, body).await;
    assert_eq!(changed["data"]["description"], "Oliebollen");
    assert_eq!(changed["data"]["takenAt"], "2020-01-01T10:00:00.000Z");
    assert_eq!(family.ids("kim", "q=OLIEBOLLEN").await, [new.as_str()]);
    family.clean().await;
}

#[tokio::test]
async fn only_an_upload_of_the_family_becomes_a_photo() {
    let Some(family) = Family::start("phkey").await else {
        return;
    };
    let new = |key: String| {
        json!({ "fileKey": key, "name": "x.jpg", "mimeType": "image/jpeg",
                "takenAt": "2026-01-01T00:00:00.000Z" })
    };
    // Not there; another workspace's; a Drive file; a photo's small picture.
    for key in [
        family.key("missing.jpg"),
        "workspaces/org_other/photos/x.jpg".to_owned(),
        "workspaces/org_phkey/drive/x.jpg".to_owned(),
        family.key("pictures/file_1/thumb-x.jpg"),
        family.key("../drive/x.jpg"),
    ] {
        if !key.contains("missing") && !key.contains("..") {
            family.object(&key).await;
        }
        let status = family.status("kim", "POST", "", new(key.clone())).await;
        assert_eq!(status, StatusCode::BAD_REQUEST, "{key}");
    }
    family
        .photo("kim", "mine.jpg", "2026-01-01T00:00:00.000Z")
        .await;
    // Sam can't make Kim's object theirs, and then purge it.
    let status = family
        .status("sam", "POST", "", new(family.key("mine.jpg")))
        .await;
    assert_eq!(status, StatusCode::BAD_REQUEST);
    // A viewer adds nothing, and a document is no photo.
    family.object(&family.key("v.jpg")).await;
    let body = new(family.key("v.jpg"));
    assert_eq!(
        family.status("vic", "POST", "", body.clone()).await,
        StatusCode::FORBIDDEN
    );
    let mut document = body;
    document["mimeType"] = json!("application/pdf");
    assert_eq!(
        family.status("kim", "POST", "", document.clone()).await,
        StatusCode::BAD_REQUEST
    );

    // The same file again is known, also when it is in the trash.
    let fingerprint = "ab".repeat(32);
    document["mimeType"] = json!("video/mp4");
    document["fingerprint"] = json!(fingerprint);
    document["durationMs"] = json!(1500);
    let video = family.ok("kim", "POST", "", document).await;
    assert_eq!(video["data"]["kind"], "video");
    assert_eq!(video["data"]["durationMs"], 1500);
    let id = video["data"]["id"].clone();
    family
        .ok("kim", "POST", "/trash", json!({ "ids": [id] }))
        .await;
    let ask = json!({ "fingerprints": [fingerprint, "cd".repeat(32)] });
    let known = family.ok("kim", "POST", "/known", ask.clone()).await;
    assert_eq!(
        known["data"],
        json!([{ "id": id, "fingerprint": fingerprint, "inTrash": true }])
    );
    let known = family.ok("sam", "POST", "/known", ask).await;
    assert_eq!(known["data"], json!([]));
    family.clean().await;
}

#[tokio::test]
#[allow(
    clippy::too_many_lines,
    reason = "one album, from private to shared and back"
)]
async fn an_album_shows_its_photos_to_who_it_is_shared_with() {
    let Some(family) = Family::start("phalbum").await else {
        return;
    };
    let kims = family
        .photo("kim", "k.jpg", "2026-07-01T10:00:00.000Z")
        .await;
    let sams = family
        .photo("sam", "s.jpg", "2026-07-02T10:00:00.000Z")
        .await;
    let body = json!({ "name": "Zeeland", "access": "people",
                       "people": [family.user("sam"), "u_nobody"] });
    let album = family.ok("kim", "POST", "/albums", body).await;
    let id = album["data"]["id"].as_str().expect("id").to_owned();
    assert_eq!(album["data"]["people"], json!([family.user("sam")]));
    let path = format!("/albums/{id}");
    let add = format!("{path}/add");
    let list = format!("albumId={id}");

    // Only the photos of who adds them.
    let added = family
        .ok("kim", "POST", &add, json!({ "ids": [kims, sams] }))
        .await;
    assert_eq!(added["data"]["ids"], json!([kims]));
    // Twice is once.
    family
        .ok("kim", "POST", &add, json!({ "ids": [kims] }))
        .await;

    // Sam sees it, without where it was taken; Ann, who runs the family, not.
    assert_eq!(family.ids("sam", &list).await, [kims.as_str()]);
    let photo = family
        .ok("sam", "GET", &format!("/{kims}"), Value::Null)
        .await;
    assert_eq!(photo["data"]["latitude"], Value::Null);
    assert_eq!(photo["data"]["isMine"], false);
    let own = family
        .ok("kim", "GET", &format!("/{kims}"), Value::Null)
        .await;
    assert_eq!(own["data"]["latitude"], json!(52.37));
    for path in [path.clone(), format!("?{list}"), format!("/{kims}")] {
        assert_eq!(
            family.status("ann", "GET", &path, Value::Null).await,
            StatusCode::NOT_FOUND
        );
    }
    let albums = family.ok("ann", "GET", "/albums", Value::Null).await;
    assert_eq!(albums["data"], json!([]));

    // Sam may add only when Kim says so, and never manages it.
    let sams_photo = json!({ "ids": [sams] });
    assert_eq!(
        family.status("sam", "POST", &add, sams_photo.clone()).await,
        StatusCode::FORBIDDEN
    );
    for method in ["PATCH", "DELETE"] {
        assert_eq!(
            family
                .status("sam", method, &path, json!({ "name": "Mine" }))
                .await,
            StatusCode::FORBIDDEN
        );
    }
    family
        .ok("kim", "PATCH", &path, json!({ "othersCanAdd": true }))
        .await;
    family.ok("sam", "POST", &add, sams_photo).await;
    assert_eq!(
        family.ids("kim", &list).await,
        [sams.as_str(), kims.as_str()]
    );
    // Sam takes out their own, not Kim's.
    let taken = family
        .ok(
            "sam",
            "POST",
            &format!("{path}/remove"),
            json!({ "ids": [kims] }),
        )
        .await;
    assert_eq!(taken["data"]["ids"], json!([]));
    assert_eq!(family.ids("kim", &list).await.len(), 2);

    // The cover is a photo in the album; its count and picture show.
    family
        .send(
            "kim",
            "POST",
            &format!("/{kims}/picture/thumb"),
            JPEG.to_vec(),
        )
        .await;
    let shown = family
        .ok("kim", "PATCH", &path, json!({ "coverPhotoId": kims }))
        .await;
    assert_eq!(shown["data"]["photoCount"], 2);
    assert_eq!(shown["data"]["coverPhotoId"], json!(kims));
    assert_eq!(
        family
            .status("kim", "PATCH", &path, json!({ "coverPhotoId": "file_no" }))
            .await,
        StatusCode::NOT_FOUND
    );

    // Private again: Sam is out, and so is Sam's photo.
    family
        .ok("kim", "PATCH", &path, json!({ "access": "private" }))
        .await;
    assert_eq!(family.ids("kim", &list).await, [kims.as_str()]);
    assert_eq!(
        family.status("sam", "GET", &path, Value::Null).await,
        StatusCode::NOT_FOUND
    );
    // For everyone: Ann and the viewer too.
    family
        .ok("kim", "PATCH", &path, json!({ "access": "workspace" }))
        .await;
    assert_eq!(family.ids("vic", &list).await, [kims.as_str()]);

    // Without the album the photo is still there.
    family.ok("kim", "DELETE", &path, Value::Null).await;
    assert_eq!(family.ids("kim", "").await, [kims.as_str()]);
    assert_eq!(
        family
            .status("vic", "GET", &format!("/{kims}"), Value::Null)
            .await,
        StatusCode::NOT_FOUND
    );
    family.clean().await;
}

#[tokio::test]
async fn pictures_count_as_storage_and_go_with_the_photo() {
    let Some(family) = Family::start("phtrash").await else {
        return;
    };
    let id = family
        .photo("kim", "p.jpg", "2026-07-01T10:00:00.000Z")
        .await;
    let picture = format!("/{id}/picture/thumb");
    let (status, answer) = family.send("kim", "POST", &picture, JPEG.to_vec()).await;
    assert_eq!(status, StatusCode::OK, "{answer}");
    let url = answer["data"]["url"].as_str().expect("url");
    let served = "http://app.example.test/api/storage/private/workspaces/org_phtrash/photos/";
    assert!(url.starts_with(served), "{url}");
    let first = url.split_once("/private/").expect("key").1.to_owned();
    // Sent again it replaces the first.
    family.send("kim", "POST", &picture, JPEG.to_vec()).await;
    assert!(family.store.head(&first).await.expect("head").is_none());

    // Not someone else's, not another size, and nothing a browser would run.
    let (status, _) = family.send("sam", "POST", &picture, JPEG.to_vec()).await;
    assert_eq!(status, StatusCode::NOT_FOUND);
    let huge = format!("/{id}/picture/huge");
    let (status, _) = family.send("kim", "POST", &huge, JPEG.to_vec()).await;
    assert_eq!(status, StatusCode::NOT_FOUND);
    let (status, _) = family
        .send("kim", "POST", &picture, b"<svg/>".to_vec())
        .await;
    assert_eq!(status, StatusCode::BAD_REQUEST);

    let (bytes,): (i32,) = sqlx::query_as("select preview_bytes from photos where file_id = $1")
        .bind(&id)
        .fetch_one(&family.db)
        .await
        .expect("photo");
    assert_eq!(usize::try_from(bytes).expect("size"), JPEG.len() * 2);

    // The workspace's storage counts the photo with its pictures.
    let mut conn = family.db.acquire().await.expect("connection");
    let stored = storage_quota::stored_kinds(&mut conn).await.expect("sum");
    drop(conn);
    let bytes = stored.bytes().files;
    assert!(bytes >= 1000 + 16, "{bytes}");
    // WeldDrive lists no photos, in its files or in its trash.
    let everything = files::ListFiles::default();
    let drive = files::list_files(&family.db, &everything);
    assert!(!ids(&json!(drive.await.expect("files"))).contains(&id));

    // In the trash it is only there, and only its owner opens it.
    let body = json!({ "ids": [id] });
    let none = family.ok("sam", "POST", "/trash", body.clone()).await;
    assert_eq!(none["data"]["ids"], json!([]));
    // Purging takes only what is in the trash.
    let none = family.ok("kim", "POST", "/purge", body.clone()).await;
    assert_eq!(none["data"]["ids"], json!([]));
    family.ok("kim", "POST", "/trash", body.clone()).await;
    assert_eq!(family.ids("kim", "").await, Vec::<String>::new());
    assert_eq!(family.ids("kim", "view=trash").await, [id.as_str()]);
    family.ok("kim", "POST", "/restore", body.clone()).await;
    assert_eq!(family.ids("kim", "").await, [id.as_str()]);

    family.ok("kim", "POST", "/trash", body.clone()).await;
    let drive = files::list_trashed_files(&family.db).await.expect("trash");
    assert!(!ids(&json!(drive)).contains(&id));
    let keys = files::list_document_snapshot_keys(&family.db, std::slice::from_ref(&id));
    assert_eq!(keys.await.expect("keys").len(), 1);
    let none = family.ok("ann", "POST", "/purge", body.clone()).await;
    assert_eq!(none["data"]["ids"], json!([]));
    family.ok("kim", "POST", "/purge", body).await;
    assert_eq!(family.ids("kim", "view=trash").await, Vec::<String>::new());
    let left = family.store.head(&family.key("p.jpg")).await.expect("head");
    assert!(left.is_none());
    let (rows,): (i64,) = sqlx::query_as("select count(*) from photos where file_id = $1")
        .bind(&id)
        .fetch_one(&family.db)
        .await
        .expect("count");
    assert_eq!(rows, 0);
    family.clean().await;
}
