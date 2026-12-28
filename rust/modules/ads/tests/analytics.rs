//! WeldAds's Analytics overview and metrics (`/api/ads-analytics/overview`,
//! `/api/ads-analytics/metrics`; ADR EVT-023) through the ads router, with the
//! session, tenant and permission layers a request carries.
//!
//! The permission and range checks run without a database. The rest runs on
//! the real tenant schema when `WELDSUITE_TEST_TENANT_URL` is set and
//! returns early otherwise. The database is shared: the test's rows have ids
//! starting `waa_`, replaced at its start and removed at its end, and the
//! numbers are asked for them with a filter.

#![allow(
    clippy::disallowed_methods,
    reason = "test fixtures are written in SQL"
)]

use std::sync::Arc;

use axum::Router;
use axum::body::{Body, to_bytes};
use http::{Request, StatusCode};
use serde_json::{Value, json};
use tower::ServiceExt as _;
use weldsuite_ads::AdsState;
use weldsuite_auth::AuthContext;
use weldsuite_db::{PgPool, Tenant, WorkspaceRestrictions, master_pool};
use weldsuite_events::{EntityEventPublisher, TaskTracker};
use weldsuite_permissions::{
    MemberRow, PermissionGate, PermissionQueries, Permissions, ResolvedPermissions,
};

const ANALYTICS_READ: &str = "weldads:analytics:read";
const RANGE: &str = "2026-03-01..2026-03-31";

struct NoQueries;

impl PermissionQueries for NoQueries {
    type Error = String;

    fn get_member(
        &self,
        _user_id: &str,
    ) -> impl Future<Output = Result<Option<MemberRow>, Self::Error>> + Send {
        std::future::ready(Ok(None))
    }

    fn get_role_permissions(
        &self,
        _role_id: &str,
    ) -> impl Future<Output = Result<Option<Vec<String>>, Self::Error>> + Send {
        std::future::ready(Ok(None))
    }

    fn get_team_permissions(
        &self,
        _member_id: &str,
    ) -> impl Future<Output = Result<Vec<Vec<String>>, Self::Error>> + Send {
        std::future::ready(Ok(Vec::new()))
    }
}

fn app(db: PgPool, permissions: &[&str]) -> Router {
    let state = AdsState {
        events: EntityEventPublisher::new(None, TaskTracker::new()),
        master: None,
    };
    let gate = Arc::new(PermissionGate::new(|_| Ok(NoQueries)));
    let resolved = ResolvedPermissions {
        permissions: permissions.iter().map(|p| (*p).to_owned()).collect(),
        ..ResolvedPermissions::default()
    };
    Router::new()
        .nest("/api", weldsuite_ads::router(state, &gate))
        .layer(axum::middleware::from_fn(
            move |mut request: axum::extract::Request, next: axum::middleware::Next| {
                let extensions = request.extensions_mut();
                extensions.insert(AuthContext {
                    user_id: "user_ads_analytics".to_owned(),
                    org_id: None,
                    session_id: "sess_ads_analytics".to_owned(),
                    factor_verification_age: None,
                });
                extensions.insert(Tenant {
                    workspace_id: "ws_ads_analytics".to_owned(),
                    clerk_org_id: None,
                    db: db.clone(),
                    suspended: false,
                    restrictions: WorkspaceRestrictions::default(),
                });
                extensions.insert(Permissions::new(
                    resolved.clone(),
                    None,
                    false,
                    "user_ads_analytics".to_owned(),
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

async fn overview(app: &Router, query: &str) -> (StatusCode, Value) {
    let uri = format!("/api/ads-analytics/overview{query}");
    send(app, Request::get(uri).body(Body::empty()).expect("request")).await
}

async fn metrics(app: &Router, body: &Value) -> (StatusCode, Value) {
    let request = Request::post("/api/ads-analytics/metrics")
        .header("content-type", "application/json")
        .body(Body::from(body.to_string()))
        .expect("request");
    send(app, request).await
}

/// The results of `asks` over `range`, in order.
async fn results(app: &Router, range: &str, asks: &Value) -> Vec<Value> {
    let (status, body) = metrics(app, &json!({ "range": range, "metrics": asks })).await;
    assert_eq!(status, StatusCode::OK, "{body}");
    body["data"]["results"].as_array().expect("results").clone()
}

/// Each row of a breakdown: its label and its value.
fn rows(result: &Value) -> Vec<(String, Value)> {
    let mut rows: Vec<(String, Value)> = result["breakdown"]["rows"]
        .as_array()
        .unwrap_or_else(|| panic!("no breakdown: {result}"))
        .iter()
        .map(|row| {
            let label = row["label"].as_str().expect("a label").to_owned();
            (label, row["value"].clone())
        })
        .collect();
    rows.sort_by(|a, b| a.0.cmp(&b.0));
    rows
}

fn count(value: i64) -> Value {
    json!({ "kind": "count", "value": value })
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

async fn run(db: &PgPool, sql: &'static str) {
    sqlx::raw_sql(sql).execute(db).await.expect("the fixtures");
}

#[tokio::test]
async fn the_overview_and_metrics_need_analytics_read() {
    let reader = app(lazy_pool(), &["ad_campaigns:read"]);
    let (status, _) = overview(&reader, "").await;
    assert_eq!(status, StatusCode::FORBIDDEN);
    let (status, _) = metrics(
        &reader,
        &json!({ "metrics": [{ "id": "ads.active_campaigns" }] }),
    )
    .await;
    assert_eq!(status, StatusCode::FORBIDDEN);
}

#[tokio::test]
async fn a_bad_range_or_body_is_refused() {
    let analyst = app(lazy_pool(), &[ANALYTICS_READ]);
    let (status, body) = overview(&analyst, "?range=last_decade").await;
    assert_eq!(status, StatusCode::BAD_REQUEST, "{body}");
    let (status, body) = metrics(&analyst, &json!({})).await;
    assert_eq!(status, StatusCode::BAD_REQUEST, "{body}");
}

const CLEANUP: &str = r"
delete from ad_campaigns where id like 'waa\_%';
delete from ad_accounts where id like 'waa\_%';
delete from ad_platform_connections where id like 'waa\_%';
";

/// Two active campaigns (one in its account's currency), a paused one and a
/// deleted one; two of the live ones were made in March.
const FIXTURES: &str = r#"
insert into ad_platform_connections (id, platform) values ('waa_conn', 'facebook');
insert into ad_accounts (id, connection_id, platform_account_id, name, currency) values
    ('waa_acc', 'waa_conn', 'waa_1', 'Main account', 'USD');
insert into ad_campaigns (id, ad_account_id, name, status, objective, daily_budget, lifetime_budget, currency, created_at, deleted_at) values
    ('waa_1', 'waa_acc', 'One', 'ACTIVE', 'OUTCOME_SALES', 1050, null, 'EUR', '2026-03-02 12:00', null),
    ('waa_2', 'waa_acc', 'Two', 'ACTIVE', null, null, 90000, null, '2026-02-02 12:00', null),
    ('waa_3', 'waa_acc', 'Three', 'PAUSED', 'OUTCOME_LEADS', 5000, null, 'EUR', '2026-03-03 12:00', null),
    ('waa_4', 'waa_acc', 'Four', 'ACTIVE', 'OUTCOME_LEADS', 5000, null, 'EUR', '2026-03-03 12:00', '2026-03-04 12:00');
"#;

#[tokio::test]
async fn campaigns_are_counted_as_the_list_shows_them() {
    let Some(db) = tenant() else { return };
    run(&db, CLEANUP).await;
    run(&db, FIXTURES).await;
    let analyst = app(db.clone(), &[ANALYTICS_READ, "ad_campaigns:read"]);
    let ask = |id: &str, group_by: Option<&str>| {
        let mut ask = json!({ "id": id, "filters": { "adAccountId": "waa_acc" } });
        if let Some(group_by) = group_by {
            ask["groupBy"] = json!(group_by);
        }
        ask
    };
    let found = results(
        &analyst,
        RANGE,
        &json!([
            ask("ads.campaigns_created", None),
            ask("ads.active_campaigns", None),
            ask("ads.daily_budget", None),
            ask("ads.lifetime_budget", None),
            ask("ads.active_campaigns", Some("objective")),
            ask("ads.active_campaigns", Some("account")),
        ]),
    )
    .await;
    assert_eq!(found[0]["value"], count(2));
    assert_eq!(found[0]["previous"], count(1));
    assert_eq!(found[1]["value"], count(2));
    let money = |currency: &str, minor: i64| json!({ "kind": "money", "totals": [{ "currency": currency, "minor": minor }] });
    assert_eq!(found[2]["value"], money("EUR", 1_050));
    assert_eq!(found[3]["value"], money("USD", 90_000));
    assert_eq!(
        rows(&found[4]),
        [
            ("Not set".to_owned(), count(1)),
            ("OUTCOME_SALES".to_owned(), count(1)),
        ]
    );
    assert_eq!(rows(&found[5]), [("Main account".to_owned(), count(2))]);
    run(&db, CLEANUP).await;
}

#[tokio::test]
async fn the_overview_answers_what_the_caller_may_read() {
    let Some(db) = tenant() else { return };
    let analyst = app(db.clone(), &[ANALYTICS_READ, "ad_campaigns:read"]);
    let (status, body) = overview(&analyst, "?range=all_time").await;
    assert_eq!(status, StatusCode::OK, "{body}");
    assert_eq!(body["data"]["kpis"].as_array().map(Vec::len), Some(4));
    assert_eq!(body["data"]["breakdowns"].as_array().map(Vec::len), Some(4));
    let other = app(db, &[ANALYTICS_READ]);
    let (status, body) = overview(&other, "").await;
    assert_eq!(status, StatusCode::OK, "{body}");
    assert_eq!(body["data"]["kpis"], json!([]));
}
