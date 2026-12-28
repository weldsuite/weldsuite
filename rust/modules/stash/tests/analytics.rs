//! WeldStash's Analytics overview and metrics (`/api/stash-analytics/overview`,
//! `/api/stash-analytics/metrics`; ADR EVT-023) through the stash router,
//! with the session, tenant and permission layers a request carries.
//!
//! The permission and range checks run without a database. The rest runs on
//! the real tenant schema when `WELDSUITE_TEST_TENANT_URL` is set and
//! returns early otherwise. The database is shared, so every row hangs on a
//! warehouse made for the run and the numbers are asked for it
//! (`filters.warehouseId`), never read from the workspace totals.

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
use weldsuite_db::{PgPool, Tenant, WorkspaceRestrictions, master_pool};
use weldsuite_events::{EntityEventPublisher, TaskTracker};
use weldsuite_permissions::{
    MemberRow, PermissionGate, PermissionQueries, Permissions, ResolvedPermissions,
};
use weldsuite_stash::StashState;

const ANALYTICS_READ: &str = "weldstash:analytics:read";
const INVENTORY_READ: &str = "inventory:read";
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

/// The stash router for a member who holds `permissions`.
fn app(db: PgPool, permissions: &[&str]) -> Router {
    let state = StashState {
        events: EntityEventPublisher::new(None, TaskTracker::new()),
        http: None,
    };
    let gate = Arc::new(PermissionGate::new(|_| Ok(NoQueries)));
    let resolved = ResolvedPermissions {
        permissions: permissions.iter().map(|p| (*p).to_owned()).collect(),
        ..ResolvedPermissions::default()
    };
    let api: Router = weldsuite_stash::router(state, &gate);
    Router::new()
        .nest("/api", api)
        .layer(axum::middleware::from_fn(
            move |mut request: axum::extract::Request, next: axum::middleware::Next| {
                request.extensions_mut().insert(AuthContext {
                    user_id: "user_stash_analytics".to_owned(),
                    org_id: Some("org_stash_analytics".to_owned()),
                    session_id: "sess_stash_analytics".to_owned(),
                    factor_verification_age: None,
                });
                request.extensions_mut().insert(Tenant {
                    workspace_id: "ws_stash_analytics".to_owned(),
                    clerk_org_id: Some("org_stash_analytics".to_owned()),
                    db: db.clone(),
                    suspended: false,
                    restrictions: WorkspaceRestrictions::default(),
                });
                request.extensions_mut().insert(Permissions::new(
                    resolved.clone(),
                    None,
                    false,
                    "user_stash_analytics".to_owned(),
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
    send(app, Request::get(uri).body(Body::empty()).expect("request")).await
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
    let reader = app(lazy_pool(), &[INVENTORY_READ]);
    let (status, _) = get(&reader, "/api/stash-analytics/overview").await;
    assert_eq!(status, StatusCode::FORBIDDEN);
    let body = json!({ "metrics": [{ "id": "stash.units_in" }] });
    let (status, _) = post(&reader, "/api/stash-analytics/metrics", &body).await;
    assert_eq!(status, StatusCode::FORBIDDEN);
}

#[tokio::test]
async fn a_bad_range_or_body_is_refused() {
    let analyst = app(lazy_pool(), &[ANALYTICS_READ]);
    let (status, body) = get(&analyst, "/api/stash-analytics/overview?range=last_decade").await;
    assert_eq!(status, StatusCode::BAD_REQUEST, "{body}");
    let (status, body) = get(
        &analyst,
        "/api/stash-analytics/overview?range=2026-03-31..2026-03-01",
    )
    .await;
    assert_eq!(status, StatusCode::BAD_REQUEST, "{body}");
    let (status, body) = post(&analyst, "/api/stash-analytics/metrics", &json!({})).await;
    assert_eq!(status, StatusCode::BAD_REQUEST, "{body}");
}

async fn product(db: &PgPool, id: &str, cost: Option<&str>, threshold: Option<i32>) {
    sqlx::query(
        "insert into products (id, name, slug, sku, cost_price, low_stock_threshold) \
         values ($1, 'Stash analytics test', $1, 'SKU-' || $1, $2::numeric, \
             coalesce($3, 5))",
    )
    .bind(id)
    .bind(cost)
    .bind(threshold)
    .execute(db)
    .await
    .expect("a product");
}

async fn bucket(
    db: &PgPool,
    product: &str,
    warehouse: &str,
    on_hand: i32,
    unit_cost: Option<&str>,
    deleted: bool,
) {
    sqlx::query(
        "insert into inventory (id, product_id, warehouse_id, quantity_on_hand, \
             quantity_allocated, quantity_available, unit_cost, deleted_at) \
         values ($1, $2, $3, $4, 0, $4, $5::numeric, \
             case when $6 then now() at time zone 'utc' end)",
    )
    .bind(fresh("stat_b"))
    .bind(product)
    .bind(warehouse)
    .bind(on_hand)
    .bind(unit_cost)
    .bind(deleted)
    .execute(db)
    .await
    .expect("a stock line");
}

/// One ledger row: `kind`, the signed quantity, where it came from, its
/// approval and when (`2026-MM-DD HH:MM`, UTC).
async fn ledger(
    db: &PgPool,
    product: &str,
    warehouse: &str,
    (kind, quantity, source, approval, at): (&str, i32, &str, &str, &str),
) {
    sqlx::query(
        "insert into stock_adjustments (id, product_id, warehouse_id, type, previous_quantity, \
             adjustment_quantity, new_quantity, source_type, approval_status, created_at) \
         values ($1, $2, $3, $4, 0, $5, $5, $6, $7, $8::timestamp)",
    )
    .bind(fresh("stat_a"))
    .bind(product)
    .bind(warehouse)
    .bind(kind)
    .bind(quantity)
    .bind(source)
    .bind(approval)
    .bind(at)
    .execute(db)
    .await
    .expect("a ledger row");
}

/// One pick list, completed and started at `2026-MM-DD HH:MM` (UTC) or not.
async fn pick_list(
    db: &PgPool,
    warehouse: &str,
    picker: &str,
    started: Option<&str>,
    completed: &str,
    deleted: bool,
) {
    let id = fresh("stat_p");
    sqlx::query(
        "insert into pick_lists (id, pick_list_number, warehouse_id, status, assigned_to, \
             started_at, completed_at, deleted_at) \
         values ($1, $1, $2, 'completed', $3, $4::timestamp, $5::timestamp, \
             case when $6 then now() at time zone 'utc' end)",
    )
    .bind(&id)
    .bind(warehouse)
    .bind(picker)
    .bind(started)
    .bind(completed)
    .bind(deleted)
    .execute(db)
    .await
    .expect("a pick list");
}

/// The ledger rows [`seed`] books on the costed product: type, quantity,
/// source, approval and when.
const LEDGER: [(&str, i32, &str, &str, &str); 12] = [
    ("increase", 10, "putaway", "approved", "2026-03-02 12:00"),
    (
        "received",
        5,
        "purchase_order",
        "approved",
        "2026-03-03 12:00",
    ),
    ("correction", 1, "manual", "approved", "2026-03-04 12:00"),
    ("shipped", -3, "pick_list", "approved", "2026-03-05 12:00"),
    ("decrease", -2, "manual", "approved", "2026-03-06 12:00"),
    ("cycle_count", 0, "manual", "approved", "2026-03-07 12:00"),
    ("transfer_in", 4, "transfer", "approved", "2026-03-08 12:00"),
    (
        "transfer_out",
        -4,
        "transfer",
        "approved",
        "2026-03-08 12:00",
    ),
    (
        "transfer_out",
        -2,
        "transfer",
        "approved",
        "2026-03-08 13:00",
    ),
    ("correction", 2, "transfer", "approved", "2026-03-08 13:00"),
    ("increase", 7, "manual", "pending", "2026-03-09 12:00"),
    ("increase", 100, "manual", "approved", "2026-02-20 12:00"),
];

/// A warehouse of the run's own, with stock lines, ledger rows and pick
/// lists in March 2026.
///
/// Stock lines: 3 of a product costing 2.00 at a unit cost of 4.00 (low,
/// worth 12.00), 0 of one with no cost (low and out), 10 of one costing
/// 3.00 with a low-stock level of 2 (not low, worth 30.00 by the product's
/// cost), 6 with no cost anywhere (not low, worth nothing); a deleted line
/// of 0 that doesn't count.
///
/// Ledger: in 10 (putaway) + 5 (receipt) + 1 (manual correction); out 3
/// (shipped) + 2 (manual decrease); a cycle count of 0; a transfer in and
/// out of 4 that count as neither, nor does a failed transfer's debit of 2
/// and the correction that gives it back; an unapproved increase and one
/// in February that don't count.
///
/// Pick lists: four completed in the range (two with a start time, 60 and
/// 30 minutes; one without; one started after it was completed), one
/// deleted and one completed in February that don't count.
async fn seed(db: &PgPool, warehouse: &str, picker: &str) {
    sqlx::query("insert into warehouses (id, name, code) values ($1, 'Stash analytics test', $1)")
        .bind(warehouse)
        .execute(db)
        .await
        .expect("a warehouse");
    let costed = fresh("stat_pa");
    let uncosted = fresh("stat_pb");
    let stocked = fresh("stat_pc");
    let free = fresh("stat_pd");
    let gone = fresh("stat_pe");
    product(db, &costed, Some("2.00"), None).await;
    product(db, &uncosted, None, None).await;
    product(db, &stocked, Some("3.00"), Some(2)).await;
    product(db, &free, None, None).await;
    product(db, &gone, None, None).await;
    bucket(db, &costed, warehouse, 3, Some("4.00"), false).await;
    bucket(db, &uncosted, warehouse, 0, None, false).await;
    bucket(db, &stocked, warehouse, 10, None, false).await;
    bucket(db, &free, warehouse, 6, None, false).await;
    bucket(db, &gone, warehouse, 0, None, true).await;

    for row in LEDGER {
        ledger(db, &costed, warehouse, row).await;
    }

    pick_list(
        db,
        warehouse,
        picker,
        Some("2026-03-10 11:00"),
        "2026-03-10 12:00",
        false,
    )
    .await;
    pick_list(
        db,
        warehouse,
        picker,
        Some("2026-03-11 11:30"),
        "2026-03-11 12:00",
        false,
    )
    .await;
    pick_list(db, warehouse, picker, None, "2026-03-12 12:00", false).await;
    pick_list(
        db,
        warehouse,
        picker,
        Some("2026-03-13 13:00"),
        "2026-03-13 12:00",
        false,
    )
    .await;
    pick_list(
        db,
        warehouse,
        picker,
        Some("2026-03-14 11:00"),
        "2026-03-14 12:00",
        true,
    )
    .await;
    pick_list(
        db,
        warehouse,
        picker,
        Some("2026-02-10 11:00"),
        "2026-02-10 12:00",
        false,
    )
    .await;
}

/// Takes away everything [`seed`] wrote for `warehouse`. The tests share one
/// tenant database: low-stock products left behind would be in every later
/// test's replenishment run.
async fn remove(db: &PgPool, warehouse: &str) {
    let products: Vec<String> =
        sqlx::query_scalar("select product_id from inventory where warehouse_id = $1")
            .bind(warehouse)
            .fetch_all(db)
            .await
            .expect("the products");
    for sql in [
        "delete from stock_adjustments where warehouse_id = $1",
        "delete from pick_lists where warehouse_id = $1",
        "delete from inventory where warehouse_id = $1",
    ] {
        sqlx::query(sql)
            .bind(warehouse)
            .execute(db)
            .await
            .expect("removed");
    }
    sqlx::query("delete from products where id = any($1)")
        .bind(&products)
        .execute(db)
        .await
        .expect("the products removed");
    sqlx::query("delete from warehouses where id = $1")
        .bind(warehouse)
        .execute(db)
        .await
        .expect("the warehouse removed");
}

#[tokio::test]
async fn the_numbers_follow_the_warehouse_the_ledger_and_the_pick_lists() {
    let Some(db) = tenant() else { return };
    let warehouse = fresh("stat_w");
    let picker = fresh("user_sa");
    seed(&db, &warehouse, &picker).await;
    let analyst = app(db.clone(), &[ANALYTICS_READ, INVENTORY_READ]);

    let (overview_status, overview) = get(
        &analyst,
        &format!("/api/stash-analytics/overview?range={RANGE}&compare=false"),
    )
    .await;

    let filters = json!({ "warehouseId": warehouse });
    let body = json!({
        "range": RANGE,
        "compare": false,
        "metrics": [
            { "id": "stash.units_in", "filters": filters },
            { "id": "stash.units_out", "filters": filters },
            { "id": "stash.stock_adjustments", "filters": filters },
            { "id": "stash.pick_lists_completed", "filters": filters },
            { "id": "stash.pick_time", "filters": filters },
            { "id": "stash.stock_value", "filters": filters },
            { "id": "stash.low_stock_items", "filters": filters },
            { "id": "stash.out_of_stock_items", "filters": filters },
            { "id": "stash.units_in", "groupBy": "type", "filters": filters },
            { "id": "stash.pick_lists_completed", "groupBy": "picker", "filters": filters },
            { "id": "stash.low_stock_items", "groupBy": "warehouse", "filters": filters },
        ],
    });
    let (status, metrics) = post(&analyst, "/api/stash-analytics/metrics", &body).await;
    // Before any assertion, so a failing one leaves nothing behind.
    remove(&db, &warehouse).await;

    assert_eq!(overview_status, StatusCode::OK, "{overview}");
    assert_eq!(overview["data"]["app"], "weldstash");
    assert_eq!(
        overview["data"]["kpis"].as_array().map(Vec::len),
        Some(8),
        "{overview}"
    );
    assert_eq!(status, StatusCode::OK, "{metrics}");
    let results = metrics["data"]["results"].as_array().expect("results");

    // A transfer counts in neither, a failed one's correction included; the
    // unapproved and February rows don't.
    assert_eq!(results[0]["value"]["value"], 16, "units in: {metrics}");
    assert_eq!(results[1]["value"]["value"], 5, "units out: {metrics}");
    // The manual correction, the manual decrease and the cycle count.
    assert_eq!(results[2]["value"]["value"], 3, "adjustments: {metrics}");
    assert_eq!(results[3]["value"]["value"], 4, "completed: {metrics}");
    // 60 and 30 minutes; the list with no start and the one started after
    // it was completed have no pick time.
    let time = &results[4]["value"];
    assert_eq!(time["count"], 2, "{time}");
    assert_eq!(time["medianSeconds"], 2_700, "{time}");
    assert_eq!(time["averageSeconds"], 2_700, "{time}");
    // 3 at 4.00 and 10 at the product's 3.00; no cost adds nothing.
    let totals = results[5]["value"]["totals"].as_array().expect("totals");
    assert_eq!(totals.len(), 1, "{metrics}");
    assert_eq!(totals[0]["minor"], 4_200, "value: {metrics}");
    assert_eq!(results[6]["value"]["value"], 2, "low stock: {metrics}");
    assert_eq!(results[7]["value"]["value"], 1, "out of stock: {metrics}");

    let types = results[8]["breakdown"]["rows"].as_array().expect("types");
    let by_type: Vec<(&str, i64)> = types
        .iter()
        .map(|row| {
            (
                row["key"].as_str().unwrap_or_default(),
                row["value"]["value"].as_i64().unwrap_or_default(),
            )
        })
        .collect();
    assert_eq!(
        by_type,
        [("increase", 10), ("received", 5), ("correction", 1)],
        "{metrics}"
    );
    let pickers = results[9]["breakdown"]["rows"].as_array().expect("pickers");
    assert_eq!(pickers.len(), 1, "{metrics}");
    assert_eq!(pickers[0]["key"], picker.as_str());
    assert_eq!(pickers[0]["value"]["value"], 4, "{metrics}");
    let warehouses = results[10]["breakdown"]["rows"].as_array().expect("rows");
    assert_eq!(warehouses.len(), 1, "{metrics}");
    assert_eq!(warehouses[0]["key"], warehouse.as_str());
    assert_eq!(warehouses[0]["label"], "Stash analytics test");
}

#[tokio::test]
async fn low_stock_counts_what_the_inventory_list_shows() {
    let Some(db) = tenant() else { return };
    let warehouse = fresh("stat_w");
    seed(&db, &warehouse, &fresh("user_sa")).await;
    // Out of stock, but its product has no low-stock level: never low.
    let unlevelled = fresh("stat_pf");
    product(&db, &unlevelled, None, None).await;
    sqlx::query("update products set low_stock_threshold = null where id = $1")
        .bind(&unlevelled)
        .execute(&db)
        .await
        .expect("no low-stock level");
    bucket(&db, &unlevelled, &warehouse, 0, None, false).await;
    let analyst = app(db.clone(), &[ANALYTICS_READ, INVENTORY_READ]);

    let (list_status, listed) = get(
        &analyst,
        &format!("/api/inventory?lowStockOnly=true&warehouseId={warehouse}"),
    )
    .await;
    let body = json!({
        "metrics": [
            { "id": "stash.low_stock_items", "filters": { "warehouseId": warehouse } },
        ],
    });
    let (status, metrics) = post(&analyst, "/api/stash-analytics/metrics", &body).await;
    remove(&db, &warehouse).await;

    assert_eq!(list_status, StatusCode::OK, "{listed}");
    let total = listed["pagination"]["totalCount"]
        .as_i64()
        .expect("a total");
    assert_eq!(status, StatusCode::OK, "{metrics}");
    assert_eq!(
        metrics["data"]["results"][0]["value"]["value"].as_i64(),
        Some(total),
        "{metrics}"
    );
    assert_eq!(total, 2);
}
