//! WeldDocs through its router: a document and its Drive file, who may see
//! and change it, and its version history. The live room is a fake that
//! answers what collab-rooms does. Needs the migrated tenant database
//! (`WELDSUITE_TEST_TENANT_URL`); returns early without it.

#![allow(
    clippy::disallowed_methods,
    reason = "what the live room and Drive write, the tests write in SQL"
)]

use std::io::Write;
use std::sync::{Arc, Mutex};

use serde_json::{Value, json};
use weldsuite_db::PgPool;
use weldsuite_docs::DocsState;
use weldsuite_ports::collab::{CollabError, CollabRooms, bytes_value};
use weldsuite_ports::files::{DynFileStore, FileStores, MemoryFileStore, PutOptions};
use weldsuite_ports::{BoxFuture, PortError};
use weldsuite_testkit::{Api, Events, Person, gate, id_of, tenant_db};

const EDITOR: [&str; 4] = ["docs:read", "docs:create", "docs:update", "docs:delete"];

/// The room of every document: at revision 7, holding [`Room::text`].
struct Room {
    db: PgPool,
    files: Arc<MemoryFileStore>,
    /// (method, room name, arguments) of each call, in order.
    calls: Mutex<Vec<(String, String, Value)>>,
}

impl Room {
    fn text() -> Value {
        json!({ "version": 1, "text": "Live" })
    }

    async fn answer(&self, method: &str, args: &Value) -> Result<Value, CollabError> {
        let text = |value: &Value| value.as_str().unwrap_or_default().to_owned();
        Ok(match method {
            "newDocument" if args[0].as_str().is_some_and(|doc| doc.contains("broken")) => {
                json!({ "ok": false, "reason": "invalid_snapshot" })
            }
            "newDocument" => json!({ "ok": true, "checkpoint": bytes_value(b"checkpoint") }),
            "snapshot" => json!({ "revision": 7, "json": Self::text().to_string() }),
            "admit" => json!("ticket-1"),
            "saveVersion" => {
                let stored = json!({ "revision": 7, "doc": Self::text() });
                let mut gzip =
                    flate2::write::GzEncoder::new(Vec::new(), flate2::Compression::fast());
                gzip.write_all(stored.to_string().as_bytes())
                    .expect("a snapshot");
                let bytes = gzip.finish().expect("a snapshot");
                let size = bytes.len();
                self.files
                    .put_boxed(
                        &text(&args[1]),
                        bytes,
                        &PutOptions::content_type("application/gzip"),
                    )
                    .await
                    .map_err(CollabError::Unavailable)?;
                json!({ "revision": 7, "size": size })
            }
            "restoreVersion" => {
                sqlx::query(
                    "insert into doc_versions (id, doc_id, revision, snapshot_key, size, created_by_id) \
                     values ($1, $2, 7, 'auto', 1, $3)",
                )
                .bind(text(&args[0]["autoVersionId"]))
                .bind(text(&args[0]["doc"]["docId"]))
                .bind(text(&args[0]["userId"]))
                .execute(&self.db)
                .await
                .expect("the automatic version");
                json!({ "ok": true, "revision": 8 })
            }
            other => return Err(CollabError::Threw(format!("no method {other}"))),
        })
    }
}

impl CollabRooms for Room {
    fn call<'a>(
        &'a self,
        _binding: &'a str,
        name: &'a str,
        method: &'a str,
        args: Value,
    ) -> BoxFuture<'a, Result<Value, CollabError>> {
        self.calls.lock().expect("the calls").push((
            method.to_owned(),
            name.to_owned(),
            args.clone(),
        ));
        Box::pin(async move { self.answer(method, &args).await })
    }
}

/// collab-rooms that cannot be reached.
struct Down;

impl CollabRooms for Down {
    fn call<'a>(
        &'a self,
        _binding: &'a str,
        _name: &'a str,
        _method: &'a str,
        _args: Value,
    ) -> BoxFuture<'a, Result<Value, CollabError>> {
        Box::pin(std::future::ready(Err(CollabError::Unavailable(
            PortError::backend("down"),
        ))))
    }
}

struct Docs {
    db: PgPool,
    events: Events,
    files: Arc<MemoryFileStore>,
    room: Arc<Room>,
    owner: Person,
    api: Api,
}

fn docs() -> Option<Docs> {
    let db = tenant_db()?;
    let files = Arc::new(MemoryFileStore::default());
    let room = Arc::new(Room {
        db: db.clone(),
        files: Arc::clone(&files),
        calls: Mutex::default(),
    });
    let events = Events::new();
    let owner = Person::new(&db);
    let api = api(
        &events,
        &files,
        Arc::clone(&room) as _,
        &owner.holding(&EDITOR),
    );
    Some(Docs {
        db,
        events,
        files,
        room,
        owner,
        api,
    })
}

fn api(
    events: &Events,
    files: &Arc<MemoryFileStore>,
    room: Arc<dyn CollabRooms>,
    person: &Person,
) -> Api {
    let state = DocsState {
        events: events.publisher(),
        files: Some(FileStores {
            private: Arc::clone(files) as Arc<dyn DynFileStore>,
            public: None,
        }),
        collab: Some(room),
    };
    person.calls(weldsuite_docs::router(state, &gate()))
}

impl Docs {
    fn api_of(&self, person: &Person) -> Api {
        api(
            &self.events,
            &self.files,
            Arc::clone(&self.room) as _,
            person,
        )
    }

    async fn doc(&self, name: &str) -> Value {
        self.api.create("/", json!({ "name": name })).await
    }

    /// Who the document's Drive file is open to.
    async fn open_to(&self, doc: &Value, access: &str) {
        sqlx::query("update files set general_access = $2 where id = $1")
            .bind(doc["fileId"].as_str())
            .bind(access)
            .execute(&self.db)
            .await
            .expect("the file's access");
    }
}

/// A name no other file has: Drive numbers a second one in the same folder.
fn fresh(name: &str) -> String {
    format!("{name} {}", weldsuite_kit::generate_id("n"))
}

#[tokio::test]
async fn every_route_needs_its_permission() {
    let Some(docs) = docs() else { return };
    docs.api_of(&docs.owner.holding(&["docs:read"]))
        .refuses(&[
            ("POST", "/"),
            ("PATCH", "/x"),
            ("DELETE", "/x"),
            ("POST", "/x/versions"),
            ("PATCH", "/x/versions/y"),
            ("POST", "/x/versions/y/restore"),
        ])
        .await;
    docs.api_of(&docs.owner)
        .refuses(&[
            ("GET", "/"),
            ("GET", "/x"),
            ("GET", "/x/snapshot"),
            ("POST", "/x/session"),
            ("GET", "/x/versions"),
            ("GET", "/x/versions/y/snapshot"),
        ])
        .await;
}

#[tokio::test]
async fn a_new_document_is_a_drive_file_with_a_checkpoint() {
    let Some(docs) = docs() else { return };
    let name = fresh("Plan");
    let doc = docs.doc(&format!("  {name}  ")).await;
    assert_eq!(doc["name"], name);
    assert_eq!(doc["role"], "owner");
    assert_eq!(doc["canEdit"], true);
    assert_eq!(doc["revision"], 0);
    assert_eq!(docs.events.names().await, ["doc.created", "file.created"]);

    let id = id_of(&doc);
    let key = format!(
        "workspaces/{}/docs/{id}/document.json.gz",
        docs.owner.workspace()
    );
    let stored = docs.files.get_boxed(&key).await.expect("the store");
    assert_eq!(stored.expect("the checkpoint").bytes, b"checkpoint");
    let file: (String, String) =
        sqlx::query_as("select mime_type, uploaded_by_id from files where id = $1")
            .bind(doc["fileId"].as_str())
            .fetch_one(&docs.db)
            .await
            .expect("the file");
    assert_eq!(file.0, "application/vnd.weldsuite.doc+json");
    assert_eq!(file.1, docs.owner.user_id());

    let unnamed = docs.api.create("/", json!({})).await;
    let given = unnamed["name"].as_str().expect("a name");
    assert!(given.starts_with("Untitled document"), "{given}");
    docs.events.take().await;
    for snapshot in [json!("text"), json!({ "version": 1, "broken": true })] {
        let body = json!({ "name": "Import", "snapshot": snapshot });
        docs.api.expect(400, "POST", "/", body).await;
    }
    assert!(docs.events.take().await.is_empty(), "nothing was made");
}

#[tokio::test]
async fn a_document_is_renamed_found_and_deleted() {
    let Some(docs) = docs() else { return };
    let marker = weldsuite_kit::generate_id("q");
    let doc = docs.doc(&format!("{marker} 100%_done")).await;
    docs.doc(&format!("{marker} 100 done")).await;
    docs.events.take().await;
    let path = format!("/{}", id_of(&doc));

    let found = async |search: &str| {
        let answer = docs
            .api
            .expect(200, "GET", &format!("/?search={search}"), Value::Null)
            .await;
        answer["pagination"]["totalCount"].as_u64()
    };
    assert_eq!(found(&marker).await, Some(2));
    // `%` and `_` are looked for, not wildcards.
    assert_eq!(found(&format!("{marker}%20100%25_")).await, Some(1));

    docs.api.expect(400, "PATCH", &path, json!({})).await;
    docs.api
        .expect(400, "PATCH", &path, json!({ "name": " " }))
        .await;
    let renamed = docs
        .api
        .patch(&path, json!({ "name": format!("{marker} Final") }))
        .await;
    assert_eq!(renamed["name"], format!("{marker} Final"));
    let events = docs.events.take().await;
    let update = events
        .iter()
        .find(|event| event["entityType"] == "doc")
        .expect("the document's event");
    assert_eq!(update["changes"]["name"]["new"], renamed["name"]);
    assert_eq!(update["changes"]["name"]["old"], doc["name"]);

    docs.api.delete(&path).await;
    assert_eq!(docs.events.names().await, ["doc.deleted", "file.deleted"]);
    docs.api.expect(404, "GET", &path, Value::Null).await;
    docs.api.expect(404, "DELETE", &path, Value::Null).await;
    assert_eq!(found(&marker).await, Some(1));
}

#[tokio::test]
async fn the_list_pages_newest_first() {
    let Some(docs) = docs() else { return };
    let marker = weldsuite_kit::generate_id("q");
    for number in 1..=3 {
        docs.doc(&format!("{marker} {number}")).await;
        tokio::time::sleep(std::time::Duration::from_millis(5)).await;
    }
    let page = async |rest: &str| {
        docs.api
            .expect(
                200,
                "GET",
                &format!("/?search={marker}&limit=2{rest}"),
                Value::Null,
            )
            .await
    };
    let first = page("").await;
    assert_eq!(first["data"][0]["name"], format!("{marker} 3"));
    assert_eq!(first["pagination"]["hasMore"], true);
    let cursor = first["pagination"]["cursor"].as_str().expect("a cursor");
    let last = page(&format!("&cursor={cursor}")).await;
    assert_eq!(last["data"].as_array().map(Vec::len), Some(1));
    assert_eq!(last["data"][0]["name"], format!("{marker} 1"));
    assert_eq!(last["pagination"]["hasMore"], false);
}

#[tokio::test]
async fn drive_sharing_decides_who_sees_and_who_edits() {
    let Some(docs) = docs() else { return };
    let doc = docs.doc("Salaries").await;
    let path = format!("/{}", id_of(&doc));
    let visitor = docs.api_of(&docs.owner.colleague().holding(&EDITOR));

    docs.open_to(&doc, "restricted").await;
    visitor.expect(404, "GET", &path, Value::Null).await;
    visitor
        .expect(404, "PATCH", &path, json!({ "name": "Mine" }))
        .await;
    docs.open_to(&doc, "workspace_view").await;
    let seen = visitor.get(&path).await;
    assert_eq!(seen["role"], "viewer");
    assert_eq!(seen["canEdit"], false);
    let ours = fresh("Ours");
    let rename = json!({ "name": ours });
    visitor.expect(403, "PATCH", &path, rename.clone()).await;
    visitor.expect(403, "DELETE", &path, Value::Null).await;
    visitor
        .expect(403, "POST", &format!("{path}/versions"), rename.clone())
        .await;
    docs.open_to(&doc, "workspace_edit").await;
    assert_eq!(visitor.patch(&path, rename).await["name"], ours);
}

#[tokio::test]
async fn a_session_edits_comments_or_only_watches() {
    let Some(docs) = docs() else { return };
    let doc = docs.doc("Minutes").await;
    let path = format!("/{}/session", id_of(&doc));
    docs.open_to(&doc, "workspace_view").await;
    let visitor = docs.owner.colleague();
    for (api, mode) in [
        (docs.api.clone(), "edit"),
        (
            docs.api_of(&visitor.holding(&["docs:read", "docs:comment"])),
            "comment",
        ),
        (docs.api_of(&visitor.holding(&["docs:read"])), "view"),
    ] {
        let answer = api.expect(200, "POST", &path, Value::Null).await;
        assert_eq!(answer["data"]["ticket"], "ticket-1");
        assert_eq!(answer["data"]["mode"], mode);
        let (method, room, args) = docs
            .room
            .calls
            .lock()
            .expect("the calls")
            .last()
            .cloned()
            .expect("an admission");
        assert_eq!(method, "admit");
        assert_eq!(room, format!("{}:{}", docs.owner.workspace(), id_of(&doc)));
        assert_eq!(args[0]["canEdit"], mode == "edit");
        assert_eq!(args[0]["canComment"], mode == "comment");
    }

    let down = api(
        &docs.events,
        &docs.files,
        Arc::new(Down),
        &docs.owner.holding(&EDITOR),
    );
    down.expect(503, "POST", &path, Value::Null).await;
}

#[tokio::test]
async fn a_version_is_saved_named_read_and_restored() {
    let Some(docs) = docs() else { return };
    let doc = docs.doc("Contract").await;
    let path = format!("/{}", id_of(&doc));
    let live = docs.api.get(&format!("{path}/snapshot")).await;
    assert_eq!(live["snapshot"], Room::text());
    docs.events.take().await;

    let versions = format!("{path}/versions");
    docs.api.expect(400, "POST", &versions, json!({})).await;
    let version = docs
        .api
        .create(&versions, json!({ "name": "Signed" }))
        .await;
    assert_eq!(version["revision"], 7);
    assert_eq!(docs.events.names().await, ["doc_version.created"]);
    let one = format!("{versions}/{}", id_of(&version));
    let renamed = docs
        .api
        .patch(&one, json!({ "name": "Countersigned" }))
        .await;
    assert_eq!(renamed["name"], "Countersigned");
    let events = docs.events.take().await;
    assert_eq!(events[0]["changes"]["name"]["old"], "Signed");
    let stored = docs.api.get(&format!("{one}/snapshot")).await;
    assert_eq!(stored, json!({ "revision": 7, "snapshot": Room::text() }));

    let restored = docs
        .api
        .expect(200, "POST", &format!("{one}/restore"), Value::Null)
        .await;
    assert_eq!(restored["data"]["revision"], 8);
    assert_eq!(
        docs.events.names().await,
        ["doc.updated", "doc_version.created"],
        "what was there is a version of its own"
    );
    let page = docs
        .api
        .expect(200, "GET", &format!("{versions}?limit=1"), Value::Null)
        .await;
    assert_eq!(page["pagination"]["totalCount"], 2);
    assert_eq!(page["data"][0], restored["data"]["autoVersion"]);
    let cursor = page["pagination"]["cursor"].as_str().expect("a cursor");
    let rest = docs.api.get(&format!("{versions}?cursor={cursor}")).await;
    assert_eq!(rest.as_array().map(Vec::len), Some(1));
    assert_eq!(rest[0]["id"], version["id"]);

    // A version of another document is not this one's.
    let other = format!(
        "/{}/versions/{}",
        id_of(&docs.doc("Other").await),
        id_of(&version)
    );
    docs.api
        .expect(404, "GET", &format!("{other}/snapshot"), Value::Null)
        .await;
    docs.api
        .expect(404, "POST", &format!("{other}/restore"), Value::Null)
        .await;
}
