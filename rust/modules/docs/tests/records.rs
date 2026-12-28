//! `POST /api/docs/records`: what the record chips of a document show, each
//! as far as the one who asks may see the record.
//!
//! Runs on the real tenant schema when `WELDSUITE_TEST_TENANT_URL` is set and
//! returns early otherwise. The people are new on each run, so a shared
//! database does not matter.

#![allow(
    clippy::disallowed_methods,
    reason = "test fixtures are written in SQL"
)]

use std::sync::Arc;

use axum::Router;
use axum::body::{Body, to_bytes};
use http::header::{CACHE_CONTROL, CONTENT_TYPE};
use http::{Request, StatusCode};
use serde_json::{Value, json};
use time::OffsetDateTime;
use tower::ServiceExt;
use weldsuite_auth::AuthContext;
use weldsuite_db::{PgPool, Tenant, TenantPermissionQueries, WorkspaceRestrictions, master_pool};
use weldsuite_docs::{DocsState, router};
use weldsuite_events::{EntityEventPublisher, TaskTracker, iso_timestamp};
use weldsuite_kit::{ApiError, generate_id};
use weldsuite_permissions::{PermissionGate, Permissions, ResolvedPermissions};

/// The docs router for `user`, who holds `permissions`.
fn app(db: &PgPool, user: &str, permissions: &[&str]) -> Router {
    let state = DocsState {
        events: EntityEventPublisher::new(None, TaskTracker::new()),
        files: None,
        collab: None,
    };
    // The permissions are in the request, so the gate never asks.
    let gate = Arc::new(PermissionGate::new(|_| {
        Err::<TenantPermissionQueries, _>(ApiError::internal())
    }));
    let docs: Router = router(state, &gate);
    let (db, user) = (db.clone(), user.to_owned());
    let resolved = ResolvedPermissions {
        permissions: permissions.iter().map(|p| (*p).to_owned()).collect(),
        ..ResolvedPermissions::default()
    };
    Router::new()
        .nest("/api/docs", docs)
        .layer(axum::middleware::from_fn(
            move |mut request: axum::extract::Request, next: axum::middleware::Next| {
                let extensions = request.extensions_mut();
                extensions.insert(AuthContext {
                    user_id: user.clone(),
                    org_id: Some("org_doc_records".to_owned()),
                    session_id: "sess_doc_records".to_owned(),
                    factor_verification_age: None,
                });
                extensions.insert(Tenant {
                    workspace_id: "ws_doc_records".to_owned(),
                    clerk_org_id: Some("org_doc_records".to_owned()),
                    db: db.clone(),
                    suspended: false,
                    restrictions: WorkspaceRestrictions::default(),
                });
                extensions.insert(Permissions::new(
                    resolved.clone(),
                    None,
                    false,
                    user.clone(),
                ));
                next.run(request)
            },
        ))
}

async fn ask(app: &Router, body: &Value) -> (StatusCode, Option<String>, Value) {
    let request = Request::post("/api/docs/records")
        .header(CONTENT_TYPE, "application/json")
        .body(Body::from(body.to_string()))
        .expect("request");
    let response = app.clone().oneshot(request).await.expect("response");
    let status = response.status();
    let cache = response
        .headers()
        .get(CACHE_CONTROL)
        .and_then(|value| value.to_str().ok())
        .map(str::to_owned);
    let bytes = to_bytes(response.into_body(), usize::MAX)
        .await
        .expect("body");
    let body = serde_json::from_slice(&bytes).unwrap_or(Value::Null);
    (status, cache, body)
}

/// The test's task number: far above those the tests that share this database are given.
const TASK_NUMBER: i32 = 2_000_000_007;

/// Removes the test's rows, so no other test meets them (a task number is taken once).
async fn clean(db: &PgPool) {
    for sql in [
        "delete from tasks where title like 'Docs record %' or number = 2000000007",
        "delete from companies where name like 'Docs record %'",
    ] {
        sqlx::query(sql).execute(db).await.expect("a clean start");
    }
}

/// A row of `table` with the columns in `row`, and its id.
async fn insert(db: &PgPool, table: &str, prefix: &str, mut row: Value) -> String {
    let id = generate_id(prefix);
    let now = iso_timestamp(OffsetDateTime::now_utc());
    row["id"] = json!(id);
    row["created_at"] = json!(now);
    row["updated_at"] = json!(now);
    let columns: Vec<&str> = row
        .as_object()
        .expect("a row")
        .keys()
        .map(String::as_str)
        .collect();
    let columns = columns.join(", ");
    let sql = format!(
        "insert into {table} ({columns}) select {columns} from jsonb_populate_record(null::{table}, $1)"
    );
    sqlx::query(sqlx::AssertSqlSafe(sql))
        .bind(row)
        .execute(db)
        .await
        .expect("a row");
    id
}

#[tokio::test]
async fn shows_each_record_only_to_who_may_see_it() {
    let Ok(url) = std::env::var("WELDSUITE_TEST_TENANT_URL") else {
        eprintln!("WELDSUITE_TEST_TENANT_URL not set; skipping");
        return;
    };
    let db = master_pool(&url, 1).expect("tenant pool");
    clean(&db).await;
    let (me, other) = (generate_id("user"), generate_id("user"));
    let mine = insert(
        &db,
        "companies",
        "cmp",
        json!({ "name": "Docs record Acme", "display_name": "Acme", "email": "hi@acme.test", "status": "active", "owner_id": me }),
    )
    .await;
    let theirs = insert(
        &db,
        "companies",
        "cmp",
        json!({ "name": "Docs record Globex", "display_name": "Globex", "status": "active", "owner_id": other }),
    )
    .await;
    let task = insert(
        &db,
        "tasks",
        "tsk",
        json!({ "title": "Docs record call", "number": TASK_NUMBER, "status": "in_progress", "assignee_id": me }),
    )
    .await;
    let hidden = insert(
        &db,
        "tasks",
        "tsk",
        json!({ "title": "Docs record of another", "status": "todo", "assignee_id": other }),
    )
    .await;
    let refs = json!({ "refs": [
        { "kind": "company", "id": mine },
        { "kind": "company", "id": theirs },
        { "kind": "task", "id": task },
        { "kind": "task", "id": hidden },
        { "kind": "person", "id": "per_gone" },
    ] });

    // Own companies and own tasks only.
    let own = app(
        &db,
        &me,
        &["docs:read", "companies:read", "people:read", "tasks:read"],
    );
    let (status, cache, body) = ask(&own, &refs).await;
    assert_eq!(status, StatusCode::OK, "{body}");
    assert_eq!(cache.as_deref(), Some("private, no-store"));
    assert_eq!(
        body["data"]["views"],
        json!({
            format!("company:{mine}"): { "title": "Acme", "subtitle": "hi@acme.test", "status": "active" },
            format!("company:{theirs}"): null,
            format!("task:{task}"): { "title": "Docs record call", "subtitle": format!("#{TASK_NUMBER}"), "status": "in_progress" },
            format!("task:{hidden}"): null,
            "person:per_gone": null,
        })
    );

    // Everyone's companies, and no task without `tasks:read`.
    let sales = app(
        &db,
        &me,
        &["docs:read", "companies:read", "companies:scope:all"],
    );
    let (_, _, body) = ask(&sales, &refs).await;
    let views = &body["data"]["views"];
    assert_eq!(views[format!("company:{theirs}")]["title"], "Globex");
    assert_eq!(views[format!("task:{task}")], Value::Null);
    clean(&db).await;
}

#[tokio::test]
async fn refuses_a_bad_request_and_a_member_without_documents() {
    let db = master_pool("postgres://unused@localhost/unused", 1).expect("a lazy pool");
    let reader = app(&db, "user_1", &["docs:read"]);
    for refs in [
        json!([]),
        json!([{ "kind": "invoice", "id": "inv_1" }]),
        json!([{ "kind": "task", "id": "" }]),
    ] {
        let (status, _, _) = ask(&reader, &json!({ "refs": refs })).await;
        assert_eq!(status, StatusCode::BAD_REQUEST);
    }
    let stranger = app(&db, "user_1", &["tasks:read"]);
    let (status, _, _) = ask(
        &stranger,
        &json!({ "refs": [{ "kind": "task", "id": "tsk_1" }] }),
    )
    .await;
    assert_eq!(status, StatusCode::FORBIDDEN);
}
