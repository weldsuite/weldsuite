//! WeldForms' Analytics overview and metrics (`/api/forms-analytics/overview`,
//! `/api/forms-analytics/metrics`; ADR EVT-023) through the forms routers,
//! with the session, tenant and permission layers a request carries.
//!
//! The permission and range checks run without a database. The rest runs on
//! the real tenant schema when `WELDSUITE_TEST_TENANT_URL` is set and returns
//! early otherwise. The database may be shared, so every number is asked per
//! form (`filters.formId`) of this run's own fixtures.

#![allow(
    clippy::disallowed_methods,
    reason = "test fixtures are written in SQL"
)]

use std::collections::HashMap;
use std::sync::Arc;
use std::sync::atomic::{AtomicU64, Ordering};

use axum::Router;
use axum::body::{Body, to_bytes};
use http::{Request, StatusCode};
use serde_json::{Value, json};
use tower::ServiceExt;
use weldsuite_analytics::Via;
use weldsuite_auth::AuthContext;
use weldsuite_catalogs::permission_keys::{FORM_RESPONSES_READ, FORMS_READ};
use weldsuite_db::{PgPool, Tenant, TenantPermissionQueries, WorkspaceRestrictions, master_pool};
use weldsuite_events::{EntityEventPublisher, TaskTracker};
use weldsuite_forms::FormsState;
use weldsuite_forms_domain::analytics::{FormsAccess, scope};
use weldsuite_kit::ApiError;
use weldsuite_permissions::{PermissionGate, Permissions, ResolvedPermissions};

const ANALYTICS_READ: &str = "weldforms:analytics:read";
/// The month the responses are in, and the range the numbers are asked for.
const RANGE: &str = "2026-03-01..2026-03-31";

fn state() -> FormsState {
    FormsState {
        events: EntityEventPublisher::new(None, TaskTracker::new()),
        master: None,
        files: None,
        cache: None,
        jobs: None,
        realtime: None,
        mail: None,
        http: None,
        tenants: None,
        outbound: weldsuite_mail_domain::outbound::OutboundBindings::default(),
        env: Arc::new(HashMap::new()),
        local_cache: Arc::default(),
        ai: None,
        domains: None,
    }
}

/// The forms routers for `user`, who holds `permissions`.
fn app(db: PgPool, user: &str, permissions: &[&str]) -> Router {
    // The permissions are in the request, so the gate never asks.
    let gate = Arc::new(PermissionGate::new(|_| {
        Err::<TenantPermissionQueries, _>(ApiError::internal())
    }));
    let resolved = ResolvedPermissions {
        permissions: permissions.iter().map(|p| (*p).to_owned()).collect(),
        ..ResolvedPermissions::default()
    };
    let user = user.to_owned();
    let state = state();
    let forms: Router = weldsuite_forms::router(state.clone(), &gate);
    let analytics: Router = weldsuite_forms::analytics_router(state, &gate);
    Router::new()
        .nest("/api/forms", forms)
        .nest("/api/forms-analytics", analytics)
        .layer(axum::middleware::from_fn(
            move |mut request: axum::extract::Request, next: axum::middleware::Next| {
                request.extensions_mut().insert(AuthContext {
                    user_id: user.clone(),
                    org_id: Some("org_forms_analytics".to_owned()),
                    session_id: "sess_forms_analytics".to_owned(),
                    factor_verification_age: None,
                });
                request.extensions_mut().insert(Tenant {
                    workspace_id: "ws_forms_analytics".to_owned(),
                    clerk_org_id: Some("org_forms_analytics".to_owned()),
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

async fn send(app: &Router, request: Request<Body>) -> (StatusCode, Value) {
    let response = app.clone().oneshot(request).await.expect("response");
    let status = response.status();
    let bytes = to_bytes(response.into_body(), usize::MAX)
        .await
        .expect("body");
    let json = serde_json::from_slice(&bytes)
        .unwrap_or_else(|_| Value::String(String::from_utf8_lossy(&bytes).into_owned()));
    (status, json)
}

async fn get(app: &Router, uri: &str) -> (StatusCode, Value) {
    let request = Request::get(uri).body(Body::empty()).expect("request");
    send(app, request).await
}

async fn post(app: &Router, uri: &str, body: &Value) -> (StatusCode, Value) {
    let request = Request::post(uri)
        .header("content-type", "application/json")
        .body(Body::from(body.to_string()))
        .expect("request");
    send(app, request).await
}

fn lazy_pool() -> PgPool {
    sqlx::postgres::PgPoolOptions::new()
        .acquire_timeout(std::time::Duration::from_millis(200))
        .connect_lazy("postgres://nobody@127.0.0.1:1/none")
        .expect("lazy pool")
}

fn tenant() -> Option<PgPool> {
    let Ok(url) = std::env::var("WELDSUITE_TEST_TENANT_URL") else {
        eprintln!("WELDSUITE_TEST_TENANT_URL not set; skipping");
        return None;
    };
    Some(master_pool(&url, 1).expect("tenant pool"))
}

/// A fresh id: ids are varchar(30), so `prefix` is at most 13 characters
/// (an underscore and up to 16 hex digits follow). Tests run side by side and
/// may read the clock at the same instant, so a counter goes with it.
fn fresh(prefix: &str) -> String {
    static NEXT: AtomicU64 = AtomicU64::new(0);
    let nanos = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .expect("clock")
        .as_nanos()
        + u128::from(NEXT.fetch_add(1, Ordering::Relaxed)) * 1_000_000_000;
    format!("{prefix}_{nanos:x}")
}

#[tokio::test]
async fn the_overview_and_metrics_need_analytics_read() {
    let reader = app(
        lazy_pool(),
        "user_forms_no_analytics",
        &[FORMS_READ, FORM_RESPONSES_READ],
    );
    let (status, _) = get(&reader, "/api/forms-analytics/overview").await;
    assert_eq!(status, StatusCode::FORBIDDEN);
    let body = json!({ "metrics": [{ "id": "forms.responses" }] });
    let (status, _) = post(&reader, "/api/forms-analytics/metrics", &body).await;
    assert_eq!(status, StatusCode::FORBIDDEN);
}

#[tokio::test]
async fn a_bad_range_or_body_is_refused() {
    let analyst = app(lazy_pool(), "user_forms_analyst", &[ANALYTICS_READ]);
    let (status, body) = get(&analyst, "/api/forms-analytics/overview?range=last_decade").await;
    assert_eq!(status, StatusCode::BAD_REQUEST, "{body}");
    let (status, body) = get(
        &analyst,
        "/api/forms-analytics/overview?range=2026-03-31..2026-03-01",
    )
    .await;
    assert_eq!(status, StatusCode::BAD_REQUEST, "{body}");
    let (status, body) = post(&analyst, "/api/forms-analytics/metrics", &json!({})).await;
    assert_eq!(status, StatusCode::BAD_REQUEST, "{body}");
}

async fn form(db: &PgPool, id: &str, title: &str, owner: &str, access: &str) {
    sqlx::query(
        "insert into forms (id, title, status, definition, settings, access, owner_user_id) \
         values ($1, $2, 'published', '{}'::jsonb, '{}'::jsonb, $3, $4)",
    )
    .bind(id)
    .bind(title)
    .bind(access)
    .bind(owner)
    .execute(db)
    .await
    .expect("a form");
}

/// One response of the fixture; times are `2026-MM-DDTHH:MM:SSZ`.
struct Response<'a> {
    started: &'a str,
    /// Set for a completed response.
    submitted: Option<&'a str>,
    duration_ms: Option<i32>,
    source: Option<&'a str>,
}

async fn response(db: &PgPool, form_id: &str, response: &Response<'_>) {
    let metadata = response
        .source
        .map_or_else(|| json!({}), |source| json!({ "source": source }));
    sqlx::query(
        "insert into form_responses (id, form_id, version_id, status, started_at, submitted_at, \
             duration_ms, metadata) \
         values ($1, $2, 'fver_analytics', $3, $4::timestamptz, $5::timestamptz, $6, $7::jsonb)",
    )
    .bind(fresh("fres_fa"))
    .bind(form_id)
    .bind(if response.submitted.is_some() {
        "completed"
    } else {
        "in_progress"
    })
    .bind(response.started)
    .bind(response.submitted)
    .bind(response.duration_ms)
    .bind(metadata.to_string())
    .execute(db)
    .await
    .expect("a response");
}

/// The member's open form in March 2026, with the cases that tell a
/// response counted by its submission from one counted by its start.
async fn seed_open_form(db: &PgPool, form_id: &str, owner: &str) {
    form(db, form_id, "Forms analytics open", owner, "workspace").await;
    let responses = [
        // Started and submitted in the range.
        Response {
            started: "2026-03-02T10:00:00Z",
            submitted: Some("2026-03-02T10:01:30Z"),
            duration_ms: Some(90_000),
            source: None,
        },
        Response {
            started: "2026-03-03T10:00:00Z",
            submitted: Some("2026-03-03T10:00:30Z"),
            duration_ms: Some(30_000),
            source: Some("email"),
        },
        // Started, never finished.
        Response {
            started: "2026-03-04T10:00:00Z",
            submitted: None,
            duration_ms: None,
            source: None,
        },
        // Started before the range, submitted inside it: a response, not a start.
        Response {
            started: "2026-02-28T23:00:00Z",
            submitted: Some("2026-03-01T00:30:00Z"),
            duration_ms: Some(5_400_000),
            source: None,
        },
        // Started inside the range, submitted after it: a start, completed.
        Response {
            started: "2026-03-30T12:00:00Z",
            submitted: Some("2026-04-02T12:01:00Z"),
            duration_ms: Some(60_000),
            source: None,
        },
    ];
    for fixture in &responses {
        response(db, form_id, fixture).await;
    }
}

async fn seed_restricted_form(db: &PgPool, form_id: &str, owner: &str) {
    form(
        db,
        form_id,
        "Forms analytics restricted",
        owner,
        "restricted",
    )
    .await;
    for day in ["03-05", "03-06"] {
        let started = format!("2026-{day}T09:00:00Z");
        let submitted = format!("2026-{day}T09:02:00Z");
        response(
            db,
            form_id,
            &Response {
                started: &started,
                submitted: Some(&submitted),
                duration_ms: Some(120_000),
                source: None,
            },
        )
        .await;
    }
}

/// `results` for each of `ids`, as one request.
fn ask(form_id: &str) -> Value {
    let filters = json!({ "formId": form_id });
    json!({
        "range": RANGE,
        "compare": false,
        "metrics": [
            { "id": "forms.responses", "filters": filters },
            { "id": "forms.started", "filters": filters },
            { "id": "forms.completion_rate", "filters": filters },
            { "id": "forms.time_to_complete", "filters": filters },
            { "id": "forms.responses", "groupBy": "form", "filters": filters },
            { "id": "forms.responses", "groupBy": "source", "filters": filters },
            { "id": "forms.responses", "groupBy": "day", "filters": filters },
        ],
    })
}

#[tokio::test]
async fn the_numbers_match_the_insights_tab_and_the_response_list() {
    let Some(db) = tenant() else { return };
    let member = fresh("user_fa");
    let open = fresh("form_fa");
    seed_open_form(&db, &open, &member).await;
    let reader = [ANALYTICS_READ, FORMS_READ, FORM_RESPONSES_READ];
    let analyst = app(db.clone(), &member, &reader);

    let (status, overview) = get(
        &analyst,
        &format!("/api/forms-analytics/overview?range={RANGE}&compare=false"),
    )
    .await;
    assert_eq!(status, StatusCode::OK, "{overview}");
    assert_eq!(overview["data"]["app"], "weldforms");
    assert_eq!(
        overview["data"]["kpis"].as_array().map(Vec::len),
        Some(4),
        "{overview}"
    );

    let (status, metrics) = post(&analyst, "/api/forms-analytics/metrics", &ask(&open)).await;
    assert_eq!(status, StatusCode::OK, "{metrics}");
    let results = metrics["data"]["results"].as_array().expect("results");
    let responses = &results[0]["value"];
    let started = &results[1]["value"];
    let rate = &results[2]["value"];
    let time = &results[3]["value"];
    // Submitted in March: the first, the second and the one started in February.
    assert_eq!(responses["value"], 3, "{metrics}");
    // Started in March: the first, the second, the unfinished and the late submit.
    assert_eq!(started["value"], 4, "{metrics}");
    assert_eq!(rate["numerator"], 3, "{metrics}");
    assert_eq!(rate["denominator"], 4, "{metrics}");
    assert_eq!(rate["value"], 0.75, "{metrics}");
    // 90 s, 30 s and 60 s: the completed responses started in March.
    assert_eq!(time["count"], 3, "{metrics}");
    assert_eq!(time["averageSeconds"], 60, "{metrics}");
    assert_eq!(time["medianSeconds"], 60, "{metrics}");

    let rows = results[4]["breakdown"]["rows"].as_array().expect("rows");
    assert_eq!(rows.len(), 1, "{metrics}");
    assert_eq!(rows[0]["key"], open.as_str());
    assert_eq!(rows[0]["label"], "Forms analytics open");
    let sources = results[5]["breakdown"]["rows"].as_array().expect("sources");
    let source = |name: &str| {
        sources
            .iter()
            .find(|row| row["key"] == name)
            .map(|row| row["value"]["value"].clone())
    };
    assert_eq!(source("link"), Some(json!(2)), "{metrics}");
    assert_eq!(source("email"), Some(json!(1)), "{metrics}");

    // The Insights tab of the form says the same.
    let (status, insights) = get(
        &analyst,
        &format!(
            "/api/forms/forms/{open}/insights?from=2026-03-01T00:00:00.000Z&to=2026-03-31T23:59:59.999Z"
        ),
    )
    .await;
    assert_eq!(status, StatusCode::OK, "{insights}");
    let insights = &insights["data"];
    assert_eq!(insights["starts"], started["value"], "{insights}");
    assert_eq!(insights["completionRate"], rate["value"], "{insights}");
    assert_eq!(
        insights["averageDurationMs"].as_f64().map(|ms| ms / 1000.0),
        time["averageSeconds"].as_f64(),
        "{insights}"
    );

    // The list of completed responses, by the days the overview counted.
    let (status, list) = get(
        &analyst,
        &format!(
            "/api/forms/forms/{open}/responses?status=completed&from=2026-03-01T00:00:00.000Z&to=2026-03-31T23:59:59.999Z"
        ),
    )
    .await;
    assert_eq!(status, StatusCode::OK, "{list}");
    assert_eq!(
        list["pagination"]["totalCount"], responses["value"],
        "{list}"
    );
}

#[tokio::test]
async fn a_restricted_form_of_a_colleague_counts_nothing_and_the_scope_matches_the_routes() {
    let Some(db) = tenant() else { return };
    let owner = fresh("user_fo");
    let results_member = fresh("user_fr");
    let stranger = fresh("user_fs");
    let restricted = fresh("form_fb");
    seed_restricted_form(&db, &restricted, &owner).await;
    sqlx::query(
        "insert into form_access (id, form_id, user_id, role) values ($1, $2, $3, 'results')",
    )
    .bind(fresh("facc_fa"))
    .bind(&restricted)
    .bind(&results_member)
    .execute(&db)
    .await
    .expect("an access entry");
    let reader = [ANALYTICS_READ, FORMS_READ, FORM_RESPONSES_READ];

    // The numbers of a stranger leave the form out; the owner's and the
    // results member's count it.
    for (user, counted) in [(&stranger, 0), (&owner, 2), (&results_member, 2)] {
        let analyst = app(db.clone(), user, &reader);
        let (status, metrics) =
            post(&analyst, "/api/forms-analytics/metrics", &ask(&restricted)).await;
        assert_eq!(status, StatusCode::OK, "{metrics}");
        let results = metrics["data"]["results"].as_array().expect("results");
        assert_eq!(results[0]["value"]["value"], counted, "{user}: {metrics}");
        assert_eq!(results[1]["value"]["value"], counted, "{user}: {metrics}");
    }

    // The domain's scope and the module's own read-responses rule agree.
    for user in [&stranger, &owner, &results_member] {
        let scope = scope(
            &db,
            "ws_forms_analytics",
            Some(user.clone()),
            Via::Platform,
            FormsAccess {
                read_responses: true,
                manage: false,
            },
        )
        .await
        .expect("a scope");
        let in_scope = scope
            .within()
            .is_some_and(|forms| forms.contains(&restricted));
        let routes = app(db.clone(), user, &[FORMS_READ, FORM_RESPONSES_READ]);
        let (status, _) = get(&routes, &format!("/api/forms/forms/{restricted}/responses")).await;
        assert_eq!(status == StatusCode::OK, in_scope, "{user}: {status}");
        assert_eq!(in_scope, user != &stranger, "{user}");
    }
}
