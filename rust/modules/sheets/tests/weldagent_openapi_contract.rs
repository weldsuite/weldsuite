//! The cells the native WeldAgent apps show of a spreadsheet, held against the
//! file they generate their client from
//! (`apps/mobile-shared/openapi/weldagent.yaml`), and who may read them.
//!
//! Runs on the real tenant schema when `WELDSUITE_TEST_TENANT_URL` is set and
//! returns early otherwise. The engine is a stand-in; what it answers is
//! tested in `packages/domains/sheets/src/room/sheet-room-review.test.ts`.

#![allow(
    clippy::disallowed_methods,
    reason = "test fixtures are written in SQL"
)]

mod common;

use http::StatusCode;
use serde_json::json;
use weldsuite_db::PgPool;
use weldsuite_kit::openapi_contract::Contract;

use common::{Engine, OWNER, READER, app, get, tenant};

/// A sheet of [`OWNER`], replaced on every run.
async fn seed(db: &PgPool, name: &str, access: &str) -> String {
    let (sheet, file) = (format!("sht_cells_{name}"), format!("fil_cells_{name}"));
    for (delete, id) in [
        ("delete from sheets where id = $1", &sheet),
        ("delete from files where id = $1", &file),
    ] {
        sqlx::query(delete)
            .bind(id)
            .execute(db)
            .await
            .expect("an earlier run removed");
    }
    sqlx::query(
        "insert into files (id, file_name, mime_type, file_size, storage_path, general_access, uploaded_by_id) \
         values ($1, 'Tickets', 'application/vnd.weldsuite.spreadsheet', 0, 'x', $2, $3)",
    )
    .bind(&file)
    .bind(access)
    .bind(OWNER)
    .execute(db)
    .await
    .expect("a file");
    sqlx::query("insert into sheets (id, file_id) values ($1, $2)")
        .bind(&sheet)
        .bind(&file)
        .execute(db)
        .await
        .expect("a sheet");
    sheet
}

#[tokio::test]
async fn the_cells_are_what_the_weldagent_apps_read() {
    let Some(db) = tenant() else { return };
    let sheet = seed(&db, "contract", "workspace_view").await;
    let engine = Engine::new(json!({
        "ok": true, "tab": "Tickets", "tabs": ["Tickets"], "firstRow": 0, "more": false,
        "rows": [[{ "text": "Acme", "number": false }, { "text": "6,4", "number": true }]],
    }));
    let reader = app(&db, &engine, READER, &["sheets:read"]);
    let contract = Contract::load("weldagent");
    let shown = contract
        .success(
            &reader,
            "getSheetCells",
            &[("sheetId", &sheet)],
            &[("tab", "Tickets"), ("row", "4"), ("locale", "nl")],
            None,
        )
        .await;
    contract.finish_only(&["getSheetCells"]);
    assert_eq!(shown["data"]["name"], "Tickets");
    assert_eq!(shown["data"]["rows"][0][1]["text"], "6,4");
    let calls = engine.calls.lock().expect("calls");
    let [(method, args)] = calls.as_slice() else {
        panic!("one call");
    };
    assert_eq!(method, "shownCells");
    assert_eq!(
        args[1],
        json!({ "tab": "Tickets", "row": 4, "locale": "nl" })
    );
}

#[tokio::test]
async fn cells_are_only_for_who_may_open_the_sheet() {
    let Some(db) = tenant() else { return };
    let private = seed(&db, "private", "restricted").await;
    let shared = seed(&db, "shared", "workspace_view").await;
    let engine = Engine::new(json!({ "ok": false, "error": "There is no tab \"Nope\"" }));
    let reader = app(&db, &engine, READER, &["sheets:read"]);
    let uri = |id: &str, query: &str| format!("/api/sheets/{id}/cells{query}");
    assert_eq!(
        get(&reader, &uri(&private, "")).await.0,
        StatusCode::NOT_FOUND
    );
    let outsider = app(&db, &engine, READER, &[]);
    assert_eq!(
        get(&outsider, &uri(&shared, "")).await.0,
        StatusCode::FORBIDDEN
    );
    assert_eq!(
        get(&reader, &uri(&shared, "?row=-1")).await.0,
        StatusCode::BAD_REQUEST
    );
    assert!(engine.calls.lock().expect("calls").is_empty());
    assert_eq!(
        get(&reader, &uri(&shared, "?tab=Nope")).await.0,
        StatusCode::NOT_FOUND
    );
}
