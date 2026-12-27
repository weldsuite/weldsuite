//! What a CRM list holds for the person asking (`GET /api/lists/:id/records`,
//! the live CRM list block, and `GET /api/lists/:id/members`) and who
//! works at a company, through the CRM router, with the session, tenant
//! and permission layers a request carries: a reader only gets the records
//! the Companies and People tables would show them.
//!
//! Runs on the real tenant schema when `WELDSUITE_TEST_TENANT_URL` is set and
//! returns early otherwise. The database is shared: rows get fresh ids,
//! nothing is truncated.

#![allow(
    clippy::disallowed_methods,
    reason = "test fixtures are written in SQL"
)]

use std::sync::Arc;
use std::sync::atomic::{AtomicU64, Ordering};

use axum::Router;
use axum::body::{Body, to_bytes};
use http::{Request, StatusCode};
use serde_json::{Value, json};
use tower::ServiceExt;
use weldsuite_auth::AuthContext;
use weldsuite_catalogs::permission_keys::{
    COMPANIES_READ, COMPANIES_SCOPE_ALL, PEOPLE_READ, PEOPLE_SCOPE_ALL,
};
use weldsuite_crm::{CrmServices, CrmState};
use weldsuite_db::{PgPool, Tenant, TenantPermissionQueries, WorkspaceRestrictions, master_pool};
use weldsuite_events::{EntityEventPublisher, TaskTracker};
use weldsuite_kit::ApiError;
use weldsuite_permissions::{PermissionGate, Permissions, ResolvedPermissions};

/// The CRM router for `user`, who holds `permissions`.
fn app(db: PgPool, user: &str, permissions: &[&str]) -> Router {
    let state = CrmState {
        services: CrmServices {
            events: EntityEventPublisher::new(None, TaskTracker::new()),
            realtime: None,
            files: None,
            cache: None,
            jobs: None,
            env: Arc::default(),
        },
        chat_api: None,
        master: None,
        lookup: weldsuite_crm::CompanyLookup::default(),
    };
    // The permissions are in the request, so the gate never asks.
    let gate = Arc::new(PermissionGate::new(|_| {
        Err::<TenantPermissionQueries, _>(ApiError::internal())
    }));
    let resolved = ResolvedPermissions {
        permissions: permissions.iter().map(|p| (*p).to_owned()).collect(),
        ..ResolvedPermissions::default()
    };
    let user = user.to_owned();
    let api: Router = weldsuite_crm::router(state, &gate);
    Router::new()
        .nest("/api", api)
        .layer(axum::middleware::from_fn(
            move |mut request: axum::extract::Request, next: axum::middleware::Next| {
                request.extensions_mut().insert(AuthContext {
                    user_id: user.clone(),
                    org_id: Some("org_list_records".to_owned()),
                    session_id: "sess_list_records".to_owned(),
                    factor_verification_age: None,
                });
                request.extensions_mut().insert(Tenant {
                    workspace_id: "ws_list_records".to_owned(),
                    clerk_org_id: Some("org_list_records".to_owned()),
                    db: db.clone(),
                    suspended: false,
                    restrictions: WorkspaceRestrictions::default(),
                });
                request.extensions_mut().insert(Permissions::new(
                    resolved.clone(),
                    None,
                    false,
                    user.clone(),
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
    let json = serde_json::from_slice(&bytes)
        .unwrap_or_else(|_| Value::String(String::from_utf8_lossy(&bytes).into_owned()));
    (status, json)
}

fn tenant() -> Option<PgPool> {
    let Ok(url) = std::env::var("WELDSUITE_TEST_TENANT_URL") else {
        eprintln!("WELDSUITE_TEST_TENANT_URL not set; skipping");
        return None;
    };
    Some(master_pool(&url, 1).expect("tenant pool"))
}

/// A fresh id of at most 30 characters.
fn fresh(prefix: &str) -> String {
    static NEXT: AtomicU64 = AtomicU64::new(0);
    let nanos = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .expect("clock")
        .as_nanos()
        + u128::from(NEXT.fetch_add(1, Ordering::Relaxed)) * 1_000_000_000;
    format!("{prefix}_{nanos:x}")
}

async fn list(db: &PgPool, kind: &str, rules: Option<&Value>) -> String {
    let id = fresh("ls_lr");
    sqlx::query("insert into lists (id, name, kind, type, filter_rules) values ($1, 'Key accounts', $2, $3, $4)")
        .bind(&id)
        .bind(kind)
        .bind(if rules.is_some() { "smart" } else { "static" })
        .bind(rules)
        .execute(db)
        .await
        .expect("a list");
    id
}

/// A company (or person) named `name` of `owner`, on `list` when one is given.
async fn record(db: &PgPool, kind: &str, name: &str, owner: &str, list: Option<&str>) -> String {
    let id = fresh("rec_lr");
    let insert = if kind == "company" {
        "insert into companies (id, name, display_name, email, industry, owner_id) \
         values ($1, $2, $2, 'info@list-records.test', $4, $3)"
    } else {
        "insert into people (id, display_name, title, owner_id) values ($1, $2, $4, $3)"
    };
    sqlx::query(insert)
        .bind(&id)
        .bind(name)
        .bind(owner)
        .bind(owner)
        .execute(db)
        .await
        .expect("a record");
    if let Some(list) = list {
        sqlx::query("insert into list_members (id, list_id, entity_id) values ($1, $2, $3)")
            .bind(fresh("lm_lr"))
            .bind(list)
            .bind(&id)
            .execute(db)
            .await
            .expect("a member");
    }
    id
}

/// The first cell (the name) of every row.
fn names(body: &Value) -> Vec<&str> {
    body["data"]["rows"]
        .as_array()
        .unwrap_or_else(|| panic!("rows: {body}"))
        .iter()
        .map(|row| row["cells"][0].as_str().expect("a name"))
        .collect()
}

#[tokio::test]
async fn a_company_list_shows_the_records_the_reader_may_see() {
    let Some(db) = tenant() else { return };
    let (me, other) = (fresh("user_me"), fresh("user_ot"));
    let id = list(&db, "company", None).await;
    let mine = record(&db, "company", "Mine", &me, Some(&id)).await;
    record(&db, "company", "Theirs", &other, Some(&id)).await;
    let gone = record(&db, "company", "Gone", &me, Some(&id)).await;
    sqlx::query("update companies set deleted_at = now() where id = $1")
        .bind(&gone)
        .execute(&db)
        .await
        .expect("a deleted company");
    record(&db, "company", "Not on the list", &me, None).await;
    let uri = format!("/api/lists/{id}/records");

    let all = app(db.clone(), &me, &[COMPANIES_READ, COMPANIES_SCOPE_ALL]);
    let (status, body) = get(&all, &uri).await;
    assert_eq!(status, StatusCode::OK, "{body}");
    let mut found = names(&body);
    found.sort_unstable();
    assert_eq!(found, ["Mine", "Theirs"]);
    assert_eq!(body["data"]["title"], "Key accounts");
    assert_eq!(body["data"]["objectType"], "companies");
    assert_eq!(body["data"]["totalCount"], 2);
    assert_eq!(body["data"]["hasMore"], false);
    assert_eq!(body["data"]["columns"][3]["key"], "industry");

    // Without `companies:scope:all`: their own companies only, counted as such.
    let own = app(db.clone(), &me, &[COMPANIES_READ]);
    let (status, body) = get(&own, &uri).await;
    assert_eq!(status, StatusCode::OK, "{body}");
    assert_eq!(names(&body), ["Mine"]);
    assert_eq!(body["data"]["rows"][0]["id"], json!(mine));
    assert_eq!(body["data"]["totalCount"], 1);

    let none = app(db.clone(), &me, &[PEOPLE_READ]);
    assert_eq!(get(&none, &uri).await.0, StatusCode::FORBIDDEN);

    let (status, body) = get(&all, &format!("{uri}?limit=1")).await;
    assert_eq!(status, StatusCode::OK, "{body}");
    assert_eq!(names(&body).len(), 1);
    assert_eq!(body["data"]["totalCount"], 2);
    assert_eq!(body["data"]["hasMore"], true);
    assert_eq!(
        get(&all, &format!("{uri}?limit=0")).await.0,
        StatusCode::BAD_REQUEST
    );
    assert_eq!(
        get(&all, "/api/lists/ls_nope/records").await.0,
        StatusCode::NOT_FOUND
    );
}

#[tokio::test]
async fn a_person_list_needs_people_read_and_follows_its_scope() {
    let Some(db) = tenant() else { return };
    let (me, other) = (fresh("user_me"), fresh("user_ot"));
    let id = list(&db, "person", None).await;
    record(&db, "person", "Ada", &me, Some(&id)).await;
    record(&db, "person", "Grace", &other, Some(&id)).await;
    let uri = format!("/api/lists/{id}/records");

    let companies_only = app(db.clone(), &me, &[COMPANIES_READ, COMPANIES_SCOPE_ALL]);
    assert_eq!(get(&companies_only, &uri).await.0, StatusCode::FORBIDDEN);

    let own = app(db.clone(), &me, &[COMPANIES_READ, PEOPLE_READ]);
    let (status, body) = get(&own, &uri).await;
    assert_eq!(status, StatusCode::OK, "{body}");
    assert_eq!(names(&body), ["Ada"]);
    assert_eq!(body["data"]["objectType"], "people");

    let all = app(
        db.clone(),
        &me,
        &[COMPANIES_READ, PEOPLE_READ, PEOPLE_SCOPE_ALL],
    );
    let (_, body) = get(&all, &uri).await;
    assert_eq!(names(&body), ["Grace", "Ada"], "newest first");
}

#[tokio::test]
async fn a_smart_list_shows_what_its_rules_select_within_the_scope() {
    let Some(db) = tenant() else { return };
    let (me, other) = (fresh("user_me"), fresh("user_ot"));
    // The fixture's industry is the owner's id, so the rules match this run's rows alone.
    let rules = json!({
        "match": "any",
        "rules": [
            { "field": "industry", "op": "eq", "value": me },
            { "field": "industry", "op": "eq", "value": other },
        ],
    });
    let id = list(&db, "company", Some(&rules)).await;
    record(&db, "company", "Mine", &me, None).await;
    record(&db, "company", "Theirs", &other, None).await;
    let uri = format!("/api/lists/{id}/records");

    let all = app(db.clone(), &me, &[COMPANIES_READ, COMPANIES_SCOPE_ALL]);
    let (status, body) = get(&all, &uri).await;
    assert_eq!(status, StatusCode::OK, "{body}");
    assert_eq!(names(&body), ["Theirs", "Mine"], "newest first");

    let own = app(db.clone(), &me, &[COMPANIES_READ]);
    let (_, body) = get(&own, &uri).await;
    assert_eq!(names(&body), ["Mine"]);

    // Rules that no longer read select nothing, rather than everything.
    let broken = list(&db, "company", Some(&json!({ "rules": "?" }))).await;
    let (status, body) = get(&all, &format!("/api/lists/{broken}/records")).await;
    assert_eq!(status, StatusCode::OK, "{body}");
    assert_eq!(names(&body), [] as [&str; 0]);
}

#[tokio::test]
async fn the_members_of_a_person_list_need_people_read() {
    let Some(db) = tenant() else { return };
    let me = fresh("user_me");
    let people = list(&db, "person", None).await;
    let ada = record(&db, "person", "Ada", &me, Some(&people)).await;
    // An address of this run's own, so the rule matches Ada alone.
    let email = format!("{me}@list-records.test");
    sqlx::query("update people set email = $2 where id = $1")
        .bind(&ada)
        .bind(&email)
        .execute(&db)
        .await
        .expect("an address");
    let rules = json!({
        "match": "all",
        "rules": [{ "field": "email", "op": "eq", "value": email }],
    });
    let smart = list(&db, "person", Some(&rules)).await;
    let companies = list(&db, "company", None).await;
    let acme = record(&db, "company", "Acme", &me, Some(&companies)).await;

    let companies_only = app(db.clone(), &me, &[COMPANIES_READ, COMPANIES_SCOPE_ALL]);
    let both = app(
        db.clone(),
        &me,
        &[COMPANIES_READ, PEOPLE_READ, PEOPLE_SCOPE_ALL],
    );
    for id in [&people, &smart] {
        let uri = format!("/api/lists/{id}/members");
        let (status, body) = get(&companies_only, &uri).await;
        assert_eq!(status, StatusCode::FORBIDDEN, "{body}");
        assert!(!body.to_string().contains("Ada"), "{body}");

        let (status, body) = get(&both, &uri).await;
        assert_eq!(status, StatusCode::OK, "{body}");
        assert_eq!(body["data"].as_array().map(Vec::len), Some(1), "{body}");
        assert_eq!(body["data"][0]["entityId"], json!(ada));
    }

    // The list itself and the companies on a company list stay open.
    let (status, _) = get(&companies_only, &format!("/api/lists/{people}")).await;
    assert_eq!(status, StatusCode::OK);
    let (status, body) = get(&companies_only, &format!("/api/lists/{companies}/members")).await;
    assert_eq!(status, StatusCode::OK, "{body}");
    assert_eq!(body["data"][0]["entityId"], json!(acme));
}

#[tokio::test]
async fn list_members_follow_the_owner_scope() {
    let Some(db) = tenant() else { return };
    let (me, other) = (fresh("user_me"), fresh("user_ot"));
    let own = app(db.clone(), &me, &[COMPANIES_READ, PEOPLE_READ]);
    let all = app(
        db.clone(),
        &me,
        &[
            COMPANIES_READ,
            COMPANIES_SCOPE_ALL,
            PEOPLE_READ,
            PEOPLE_SCOPE_ALL,
        ],
    );
    for kind in ["company", "person"] {
        let fixed = list(&db, kind, None).await;
        let mine = record(&db, kind, "Mine", &me, Some(&fixed)).await;
        let theirs = record(&db, kind, "Theirs", &other, Some(&fixed)).await;
        // A value of this run's own, so the rule matches these two alone.
        let value = format!("{mine}@list-records.test");
        let (field, update) = if kind == "company" {
            (
                "industry",
                "update companies set industry = $3 where id in ($1, $2)",
            )
        } else {
            ("email", "update people set email = $3 where id in ($1, $2)")
        };
        sqlx::query(update)
            .bind(&mine)
            .bind(&theirs)
            .bind(&value)
            .execute(&db)
            .await
            .expect("a value");
        let rules = json!({
            "match": "all",
            "rules": [{ "field": field, "op": "eq", "value": value }],
        });
        let smart = list(&db, kind, Some(&rules)).await;
        for id in [&fixed, &smart] {
            let uri = format!("/api/lists/{id}/members");
            let (status, body) = get(&own, &uri).await;
            assert_eq!(status, StatusCode::OK, "{body}");
            assert_eq!(body["data"].as_array().map(Vec::len), Some(1), "{body}");
            assert_eq!(body["data"][0]["entityId"], json!(mine));
            let (_, body) = get(&all, &uri).await;
            assert_eq!(body["data"].as_array().map(Vec::len), Some(2), "{body}");
        }
    }
}

#[tokio::test]
async fn the_people_of_a_company_need_people_read_and_follow_its_scope() {
    let Some(db) = tenant() else { return };
    let (me, other) = (fresh("user_me"), fresh("user_ot"));
    let acme = record(&db, "company", "Acme", &me, None).await;
    let ada = record(&db, "person", "Ada", &me, None).await;
    let grace = record(&db, "person", "Grace", &other, None).await;
    for person in [&ada, &grace] {
        sqlx::query("insert into person_companies (id, person_id, company_id) values ($1, $2, $3)")
            .bind(fresh("pc_lr"))
            .bind(person)
            .bind(&acme)
            .execute(&db)
            .await
            .expect("a link");
    }
    let companies_only = app(db.clone(), &me, &[COMPANIES_READ, COMPANIES_SCOPE_ALL]);
    let own = app(
        db.clone(),
        &me,
        &[COMPANIES_READ, COMPANIES_SCOPE_ALL, PEOPLE_READ],
    );
    let people = format!("/api/companies/{acme}/people");
    let aggregate = format!("/api/companies/{acme}/detail");

    let (status, body) = get(&companies_only, &people).await;
    assert_eq!(status, StatusCode::OK, "{body}");
    assert_eq!(body["data"], json!([]));
    let (status, body) = get(&companies_only, &aggregate).await;
    assert_eq!(status, StatusCode::OK, "{body}");
    assert_eq!(body["data"]["company"]["id"], json!(acme));
    assert_eq!(body["data"]["people"], json!([]));
    assert_eq!(body["data"]["counts"]["people"], 0);

    let (_, body) = get(&own, &people).await;
    assert_eq!(body["data"].as_array().map(Vec::len), Some(1), "{body}");
    assert_eq!(body["data"][0]["personId"], json!(ada));
    let (_, body) = get(&own, &aggregate).await;
    assert_eq!(body["data"]["people"][0]["personId"], json!(ada));
    assert_eq!(body["data"]["counts"]["people"], 1);

    let all = app(
        db.clone(),
        &me,
        &[
            COMPANIES_READ,
            COMPANIES_SCOPE_ALL,
            PEOPLE_READ,
            PEOPLE_SCOPE_ALL,
        ],
    );
    let (_, body) = get(&all, &people).await;
    assert_eq!(body["data"].as_array().map(Vec::len), Some(2), "{body}");
    let (_, body) = get(&all, &aggregate).await;
    assert_eq!(body["data"]["counts"]["people"], 2);
}
