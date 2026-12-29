//! A connected table listed for the person looking at it
//! (`GET /api/sheets/:id/data-sources/:sourceId/records`, the live table
//! block) through the sheets router: who is refused, and as whom the sheets
//! engine lists.
//!
//! Runs on the real tenant schema when `WELDSUITE_TEST_TENANT_URL` is set and
//! returns early otherwise. The engine is a stand-in that records its calls;
//! the listing itself is tested where it lives
//! (`packages/domains/sheets/src/services/data-sources/live.test.ts`).

#![allow(
    clippy::disallowed_methods,
    reason = "test fixtures are written in SQL"
)]

use std::sync::{Arc, Mutex};

use axum::Router;
use axum::body::{Body, to_bytes};
use http::{Request, StatusCode};
use serde_json::{Value, json};
use tower::ServiceExt;
use weldsuite_auth::AuthContext;
use weldsuite_db::{PgPool, Tenant, TenantPermissionQueries, WorkspaceRestrictions, master_pool};
use weldsuite_events::{EntityEventPublisher, TaskTracker};
use weldsuite_kit::ApiError;
use weldsuite_permissions::{PermissionGate, Permissions, ResolvedPermissions};
use weldsuite_ports::BoxFuture;
use weldsuite_ports::collab::{CollabError, CollabRooms};
use weldsuite_sheets::SheetsState;

const OWNER: &str = "user_live_owner";
const READER: &str = "user_live_reader";

/// Answers every call with `answer` and keeps what was asked.
struct Engine {
    answer: Value,
    calls: Mutex<Vec<(String, Value)>>,
}

impl Engine {
    fn new(answer: Value) -> Arc<Self> {
        Arc::new(Self {
            answer,
            calls: Mutex::default(),
        })
    }
}

impl CollabRooms for Engine {
    fn call<'a>(
        &'a self,
        _binding: &'a str,
        _name: &'a str,
        method: &'a str,
        args: Value,
    ) -> BoxFuture<'a, Result<Value, CollabError>> {
        self.calls
            .lock()
            .expect("calls")
            .push((method.to_owned(), args));
        Box::pin(std::future::ready(Ok(self.answer.clone())))
    }
}

fn app(db: &PgPool, engine: &Arc<Engine>, user: &'static str, permissions: &[&str]) -> Router {
    let state = SheetsState {
        events: EntityEventPublisher::new(None, TaskTracker::new()),
        files: None,
        collab: Some(Arc::clone(engine) as Arc<dyn CollabRooms>),
    };
    // The permissions are in the request, so the gate never asks.
    let gate = Arc::new(PermissionGate::new(|_| {
        Err::<TenantPermissionQueries, _>(ApiError::internal())
    }));
    let resolved = ResolvedPermissions {
        permissions: permissions.iter().map(|p| (*p).to_owned()).collect(),
        ..ResolvedPermissions::default()
    };
    let db = db.clone();
    let api: Router = weldsuite_sheets::router(state, &gate);
    Router::new()
        .nest("/api/sheets", api)
        .layer(axum::middleware::from_fn(
            move |mut request: axum::extract::Request, next: axum::middleware::Next| {
                request.extensions_mut().insert(AuthContext {
                    user_id: user.to_owned(),
                    org_id: Some("org_live_records".to_owned()),
                    session_id: "sess_live_records".to_owned(),
                    factor_verification_age: None,
                });
                request.extensions_mut().insert(Tenant {
                    workspace_id: "ws_live_records".to_owned(),
                    clerk_org_id: Some("org_live_records".to_owned()),
                    db: db.clone(),
                    suspended: false,
                    restrictions: WorkspaceRestrictions::default(),
                });
                request.extensions_mut().insert(Permissions::new(
                    resolved.clone(),
                    None,
                    false,
                    user.to_owned(),
                ));
                next.run(request)
            },
        ))
}

async fn get(app: &Router, uri: &str) -> (StatusCode, Value) {
    let request = Request::get(uri).body(Body::empty()).expect("request");
    let response = app.clone().oneshot(request).await.expect("response");
    let status = response.status();
    let bytes = to_bytes(response.into_body(), usize::MAX)
        .await
        .expect("body");
    (status, serde_json::from_slice(&bytes).unwrap_or_default())
}

/// A sheet of [`OWNER`] with one connected table of companies, replaced on every run.
async fn seed(db: &PgPool, name: &str, access: &str) -> String {
    let id = format!("sht_live_{name}");
    for delete in [
        "delete from sheet_data_sources where id like $1",
        "delete from sheets where id like $1",
        "delete from files where id like $1",
    ] {
        sqlx::query(delete)
            .bind(format!("%live_{name}"))
            .execute(db)
            .await
            .expect("an earlier run removed");
    }
    sqlx::query(
        "insert into files (id, file_name, mime_type, file_size, storage_path, general_access, uploaded_by_id) \
         values ($1, 'Pipeline', 'application/vnd.weldsuite.spreadsheet', 0, 'x', $2, $3)",
    )
    .bind(format!("fil_live_{name}"))
    .bind(access)
    .bind(OWNER)
    .execute(db)
    .await
    .expect("a file");
    sqlx::query("insert into sheets (id, file_id) values ($1, $2)")
        .bind(&id)
        .bind(format!("fil_live_{name}"))
        .execute(db)
        .await
        .expect("a sheet");
    sqlx::query(
        "insert into sheet_data_sources (id, sheet_id, object_type, definition, created_by_id) \
         values ($1, $2, 'companies', $3, $4)",
    )
    .bind(format!("sds_live_{name}"))
    .bind(&id)
    .bind(json!({ "columns": ["name"], "headers": ["Name"], "filters": [], "limit": 100 }))
    .bind(OWNER)
    .execute(db)
    .await
    .expect("a connected table");
    format!("/api/sheets/{id}/data-sources/sds_live_{name}/records")
}

fn tenant() -> Option<PgPool> {
    let Ok(url) = std::env::var("WELDSUITE_TEST_TENANT_URL") else {
        eprintln!("WELDSUITE_TEST_TENANT_URL not set; skipping");
        return None;
    };
    Some(master_pool(&url, 1).expect("tenant pool"))
}

#[tokio::test]
async fn the_engine_lists_as_the_reader_not_as_who_connected_the_table() {
    let Some(db) = tenant() else { return };
    let uri = seed(&db, "shared", "workspace_view").await;
    let engine = Engine::new(json!({
        "ok": true,
        "columns": [{ "key": "name", "label": "Name", "type": "text" }],
        "rows": [{ "id": null, "cells": ["Acme"] }],
        "hasMore": false,
    }));
    let reader = app(&db, &engine, READER, &["sheets:read", "companies:read"]);
    let (status, body) = get(&reader, &format!("{uri}?limit=20")).await;
    assert_eq!(status, StatusCode::OK, "{body}");
    assert_eq!(body["data"]["title"], "Pipeline");
    assert_eq!(body["data"]["objectType"], "companies");
    assert_eq!(body["data"]["rows"][0]["cells"], json!(["Acme"]));
    let calls = engine.calls.lock().expect("calls");
    let [(method, args)] = calls.as_slice() else {
        panic!("one call");
    };
    assert_eq!(method, "listDataRecords");
    assert_eq!(args[0], "org_live_records");
    assert_eq!(args[2], READER);
    assert_eq!(args[3], 20);
}

#[tokio::test]
async fn a_reader_without_the_records_or_the_sheet_is_refused() {
    let Some(db) = tenant() else { return };
    let shared = seed(&db, "norecords", "workspace_view").await;
    let private = seed(&db, "private", "restricted").await;
    let engine = Engine::new(json!({ "ok": false, "error": "no_permission" }));

    let sheets_only = app(&db, &engine, READER, &["sheets:read"]);
    assert_eq!(get(&sheets_only, &shared).await.0, StatusCode::FORBIDDEN);
    let reader = app(&db, &engine, READER, &["sheets:read", "companies:read"]);
    assert_eq!(get(&reader, &private).await.0, StatusCode::NOT_FOUND);
    assert!(engine.calls.lock().expect("calls").is_empty());

    // The engine's own refusal (it resolves the member's permissions again).
    assert_eq!(get(&reader, &shared).await.0, StatusCode::FORBIDDEN);
    let unread = shared.replace("/data-sources/sds_live", "/data-sources/sds_gone");
    assert_eq!(get(&reader, &unread).await.0, StatusCode::NOT_FOUND);
}
