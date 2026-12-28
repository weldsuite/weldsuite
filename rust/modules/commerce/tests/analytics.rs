//! WeldCommerce's Analytics overview and metrics (`/api/commerce-analytics/overview`,
//! `/api/commerce-analytics/metrics`; ADR EVT-023) through the commerce router, with the
//! session, tenant and permission layers a request carries.
//!
//! The permission and range checks run without a database. The rest runs on
//! the real tenant schema when `WELDSUITE_TEST_TENANT_URL` is set and
//! returns early otherwise. The database is shared: the test's rows have ids
//! starting `wca_`, replaced at its start and removed at its end, and the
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
use weldsuite_auth::AuthContext;
use weldsuite_commerce::CommerceState;
use weldsuite_db::{PgPool, Tenant, WorkspaceRestrictions, master_pool};
use weldsuite_events::{EntityEventPublisher, TaskTracker};
use weldsuite_permissions::{
    MemberRow, PermissionGate, PermissionQueries, Permissions, ResolvedPermissions,
};

const ANALYTICS_READ: &str = "weldcommerce:analytics:read";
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
    let state = CommerceState {
        mail: None,
        events: EntityEventPublisher::new(None, TaskTracker::new()),
        http: None,
        payments: weldsuite_commerce::PaymentsConfig::default(),
        online_store: weldsuite_commerce::online_store::OnlineStoreConfig::default(),
        keyring: weldsuite_db::Keyring::default(),
    };
    let gate = Arc::new(PermissionGate::new(|_| Ok(NoQueries)));
    let resolved = ResolvedPermissions {
        permissions: permissions.iter().map(|p| (*p).to_owned()).collect(),
        ..ResolvedPermissions::default()
    };
    Router::new()
        .nest("/api", weldsuite_commerce::router(state, &gate))
        .layer(axum::middleware::from_fn(
            move |mut request: axum::extract::Request, next: axum::middleware::Next| {
                let extensions = request.extensions_mut();
                extensions.insert(AuthContext {
                    user_id: "user_commerce_analytics".to_owned(),
                    org_id: None,
                    session_id: "sess_commerce_analytics".to_owned(),
                    factor_verification_age: None,
                });
                extensions.insert(Tenant {
                    workspace_id: "ws_commerce_analytics".to_owned(),
                    clerk_org_id: None,
                    db: db.clone(),
                    suspended: false,
                    restrictions: WorkspaceRestrictions::default(),
                });
                extensions.insert(Permissions::new(
                    resolved.clone(),
                    None,
                    false,
                    "user_commerce_analytics".to_owned(),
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
    let uri = format!("/api/commerce-analytics/overview{query}");
    send(app, Request::get(uri).body(Body::empty()).expect("request")).await
}

async fn metrics(app: &Router, body: &Value) -> (StatusCode, Value) {
    let request = Request::post("/api/commerce-analytics/metrics")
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
    let reader = app(lazy_pool(), &["orders:read"]);
    let (status, _) = overview(&reader, "").await;
    assert_eq!(status, StatusCode::FORBIDDEN);
    let (status, _) = metrics(
        &reader,
        &json!({ "metrics": [{ "id": "commerce.orders" }] }),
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
delete from commerce_refunds where id like 'wca\_%';
delete from order_items where id like 'wca\_%';
delete from orders where id like 'wca\_%';
delete from products where id like 'wca\_%';
delete from commerce_channels where id like 'wca\_%';
";

/// Three sales in March (two in euros, one in dollars), one cancelled, one
/// failed and one deleted order, and a sale in February whose refund was
/// paid in March; a second refund is still pending.
const FIXTURES: &str = r#"
insert into commerce_channels (id, name, type, currency) values
    ('wca_shop', 'Test shop', 'online_store', 'EUR');
insert into products (id, name, slug, status, price, currency) values
    ('wca_chair', 'Chair', 'wca_chair', 'active', 10, 'EUR');
insert into orders (id, order_number, channel_id, status, fulfillment_status, currency, total, source, destination_country, created_at, deleted_at) values
    ('wca_1', 'wca_1', 'wca_shop', 'processing', 'unfulfilled', 'EUR', 100.00, 'storefront', 'NL', '2026-03-02 12:00', null),
    ('wca_2', 'wca_2', 'wca_shop', 'completed', 'fulfilled', null, 50.00, 'shopify', 'be', '2026-03-10 12:00', null),
    ('wca_3', 'wca_3', 'wca_shop', 'processing', null, 'USD', 30.00, 'storefront', 'NL', '2026-03-10 13:00', null),
    ('wca_4', 'wca_4', 'wca_shop', 'canceled', 'unfulfilled', 'EUR', 999.00, 'storefront', 'NL', '2026-03-11 12:00', null),
    ('wca_5', 'wca_5', 'wca_shop', 'failed', 'unfulfilled', 'EUR', 999.00, 'storefront', 'NL', '2026-03-11 12:00', null),
    ('wca_6', 'wca_6', 'wca_shop', 'processing', 'unfulfilled', 'EUR', 999.00, 'storefront', 'NL', '2026-03-12 12:00', '2026-03-13 12:00'),
    ('wca_7', 'wca_7', 'wca_shop', 'completed', 'fulfilled', 'EUR', 80.00, 'manual', null, '2026-02-10 12:00', null);
insert into order_items (id, order_id, product_id, name, quantity, unit_price, total) values
    ('wca_i1', 'wca_1', 'wca_chair', 'Chair, old name', 2, 30, 60.00),
    ('wca_i2', 'wca_1', null, 'Gift card', 1, 40, 40.00),
    ('wca_i3', 'wca_2', 'wca_chair', 'Chair', 1, 50, 50.00),
    ('wca_i4', 'wca_3', 'wca_chair', 'Chair', 3, 10, 30.00),
    ('wca_i5', 'wca_4', 'wca_chair', 'Chair', 9, 111, 999.00);
insert into commerce_refunds (id, order_id, payment_id, status, amount, currency, refunded_at) values
    ('wca_r1', 'wca_7', 'wca_pay', 'refunded', 20.00, 'EUR', '2026-03-15 12:00'),
    ('wca_r2', 'wca_1', 'wca_pay', 'pending', 5.00, 'EUR', null);
"#;

fn money(totals: &[(&str, i64)]) -> Value {
    let totals: Vec<Value> = totals
        .iter()
        .map(|(currency, minor)| json!({ "currency": currency, "minor": minor }))
        .collect();
    json!({ "kind": "money", "totals": totals })
}

#[tokio::test]
async fn sales_are_counted_as_the_overview_counts_them() {
    let Some(db) = tenant() else { return };
    run(&db, CLEANUP).await;
    run(&db, FIXTURES).await;
    let seller = app(db.clone(), &[ANALYTICS_READ, "orders:read"]);
    let ask = |id: &str, group_by: Option<&str>| {
        let mut ask = json!({ "id": id, "filters": { "channelId": "wca_shop" } });
        if let Some(group_by) = group_by {
            ask["groupBy"] = json!(group_by);
        }
        ask
    };
    let found = results(
        &seller,
        RANGE,
        &json!([
            ask("commerce.revenue", None),
            ask("commerce.orders", None),
            ask("commerce.average_order_value", None),
            ask("commerce.units_sold", None),
            ask("commerce.refunds", None),
            ask("commerce.cancellation_rate", None),
            ask("commerce.awaiting_fulfilment", None),
        ]),
    )
    .await;
    assert_eq!(found[0]["value"], money(&[("EUR", 15_000), ("USD", 3_000)]));
    assert_eq!(found[0]["previous"], money(&[("EUR", 8_000)]));
    assert_eq!(found[1]["value"], count(3));
    assert_eq!(found[1]["previous"], count(1));
    assert_eq!(found[2]["value"], money(&[("EUR", 7_500), ("USD", 3_000)]));
    assert_eq!(found[3]["value"], count(7));
    assert_eq!(found[4]["value"], money(&[("EUR", 2_000)]));
    assert_eq!(
        found[5]["value"],
        json!({ "kind": "ratio", "numerator": 1, "denominator": 4, "value": 0.25 })
    );
    assert_eq!(found[6]["value"], count(2));
    assert_eq!(found[6]["previous"], Value::Null);

    let found = results(
        &seller,
        RANGE,
        &json!([
            ask("commerce.product_revenue", Some("product")),
            ask("commerce.revenue", Some("channel")),
            ask("commerce.orders", Some("source")),
            ask("commerce.orders", Some("country")),
            ask("commerce.orders", Some("week")),
        ]),
    )
    .await;
    // The product by its name today, a line without one by its own.
    assert_eq!(
        rows(&found[0]),
        [
            (
                "Chair".to_owned(),
                money(&[("EUR", 11_000), ("USD", 3_000)])
            ),
            ("Gift card".to_owned(), money(&[("EUR", 4_000)])),
        ]
    );
    assert_eq!(rows(&found[1])[0].0, "Test shop");
    assert_eq!(
        rows(&found[2]),
        [
            ("shopify".to_owned(), count(1)),
            ("storefront".to_owned(), count(2)),
        ]
    );
    assert_eq!(
        rows(&found[3]),
        [("BE".to_owned(), count(1)), ("NL".to_owned(), count(2))]
    );
    let weeks: Vec<i64> = found[4]["series"]["points"]
        .as_array()
        .expect("points")
        .iter()
        .map(|point| point["value"]["value"].as_i64().expect("a count"))
        .collect();
    assert_eq!(weeks, [0, 1, 2, 0, 0, 0]);
    run(&db, CLEANUP).await;
}

#[tokio::test]
async fn without_orders_read_the_page_is_empty() {
    let Some(db) = tenant() else { return };
    let analyst = app(db, &[ANALYTICS_READ]);
    let (status, body) = overview(&analyst, "").await;
    assert_eq!(status, StatusCode::OK, "{body}");
    for part in ["kpis", "series", "breakdowns", "metrics"] {
        assert_eq!(body["data"][part], json!([]), "{part}");
    }
    // A headline nobody named is left out, a metric by name is refused.
    let (status, body) = metrics(&analyst, &json!({ "headlines": true })).await;
    assert_eq!(status, StatusCode::OK, "{body}");
    assert_eq!(body["data"]["results"], json!([]));
    let refused = results(&analyst, RANGE, &json!([{ "id": "commerce.orders" }])).await;
    assert_eq!(refused[0]["error"]["code"], "FORBIDDEN");
}

#[tokio::test]
async fn the_overview_answers_its_whole_layout() {
    let Some(db) = tenant() else { return };
    let seller = app(db, &[ANALYTICS_READ, "orders:read"]);
    for range in ["last_30_days", "all_time"] {
        let (status, body) = overview(&seller, &format!("?range={range}")).await;
        assert_eq!(status, StatusCode::OK, "{body}");
        assert_eq!(body["data"]["kpis"].as_array().map(Vec::len), Some(7));
        assert_eq!(body["data"]["series"].as_array().map(Vec::len), Some(3));
        assert_eq!(body["data"]["breakdowns"].as_array().map(Vec::len), Some(5));
    }
}
