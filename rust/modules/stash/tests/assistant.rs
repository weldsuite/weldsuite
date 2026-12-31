//! WeldStash's assistant (`/stash-assistant`) through the stash router, with
//! the permission gate and the session and tenant layers a request carries in
//! the server, and a recording event bus.
//!
//! The permission checks run without a database. The rest runs on the real
//! tenant schema when `WELDSUITE_TEST_TENANT_URL` is set and returns early
//! otherwise. The database is shared: every row is created with fresh ids and
//! the tests assert only on their own rows.

#![allow(
    clippy::disallowed_methods,
    reason = "test fixtures are written in SQL"
)]

use std::sync::Arc;

use axum::Router;
use axum::body::{Body, to_bytes};
use http::{Request, StatusCode};
use serde_json::{Value, json};
use tower::ServiceExt;
use weldsuite_ai::config::Endpoint;
use weldsuite_ai::{Ai, AiConfig, FakeProvider, ProviderId};
use weldsuite_auth::AuthContext;
use weldsuite_db::{PgPool, Tenant, WorkspaceRestrictions, master_pool};
use weldsuite_events::{EntityEventPublisher, TaskTracker};
use weldsuite_permissions::{
    MemberRow, PermissionGate, PermissionQueries, Permissions, ResolvedPermissions,
};
use weldsuite_ports::{DynEventBus, RecordingEventBus};
use weldsuite_stash::StashState;
use weldsuite_stash::assistant::Services;

const USER: &str = "user_stash_assistant_test";

const ALL: &[&str] = &[
    "inventory:read",
    "inventory:create",
    "inventory:update",
    "inventory:manage",
    "picklists:read",
    "picklists:create",
    "picklists:update",
    "purchase_orders:read",
    "purchase_orders:update",
    "weldstash:analytics:read",
];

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

/// Mistral as the install provider, answered by `fake`.
fn ai(fake: &FakeProvider) -> Ai {
    let config = AiConfig {
        default_provider: Some(ProviderId::Mistral),
        mistral: Endpoint {
            base_url: "https://api.mistral.ai/v1".to_owned(),
            api_key: Some("key".to_owned()),
        },
        ..AiConfig::default()
    };
    Ai::fake(config, fake.clone())
}

struct Harness {
    app: Router,
}

fn harness(db: PgPool, permissions: &[&str], ai: Option<Ai>) -> Harness {
    let bus = Arc::new(RecordingEventBus::new());
    let events = EntityEventPublisher::new(Some(bus as Arc<dyn DynEventBus>), TaskTracker::new());
    let state = StashState { events, http: None };
    let gate = Arc::new(PermissionGate::new(|_| Ok(NoQueries)));
    let resolved = ResolvedPermissions {
        permissions: permissions.iter().map(|p| (*p).to_owned()).collect(),
        ..ResolvedPermissions::default()
    };
    let app = weldsuite_stash::router(state, &gate)
        .layer(axum::Extension(Services { ai, master: None }))
        .layer(axum::middleware::from_fn(
            move |mut request: axum::extract::Request, next: axum::middleware::Next| {
                request.extensions_mut().insert(AuthContext {
                    user_id: USER.to_owned(),
                    org_id: Some("org_stash".to_owned()),
                    session_id: "sess_stash".to_owned(),
                    factor_verification_age: None,
                });
                request.extensions_mut().insert(Tenant {
                    workspace_id: "ws_stash_assistant_test".to_owned(),
                    clerk_org_id: Some("org_stash".to_owned()),
                    db: db.clone(),
                    suspended: false,
                    restrictions: WorkspaceRestrictions::default(),
                });
                request.extensions_mut().insert(Permissions::new(
                    resolved.clone(),
                    None,
                    false,
                    USER.to_owned(),
                ));
                next.run(request)
            },
        ));
    Harness { app }
}

impl Harness {
    async fn call(&self, method: &str, path: &str, body: Option<Value>) -> (StatusCode, Value) {
        let mut request = Request::builder().method(method).uri(path);
        let body = match body {
            Some(body) => {
                request = request.header("content-type", "application/json");
                Body::from(body.to_string())
            }
            None => Body::empty(),
        };
        let response = self
            .app
            .clone()
            .oneshot(request.body(body).expect("request"))
            .await
            .expect("response");
        let status = response.status();
        let bytes = to_bytes(response.into_body(), usize::MAX)
            .await
            .expect("body");
        let json = serde_json::from_slice(&bytes)
            .unwrap_or_else(|_| Value::String(String::from_utf8_lossy(&bytes).into_owned()));
        (status, json)
    }

    async fn ok(&self, method: &str, path: &str, body: Option<Value>) -> Value {
        let (status, answer) = self.call(method, path, body).await;
        assert!(status.is_success(), "{method} {path}: {status} {answer}");
        answer["data"].clone()
    }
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
    // One connection, as the server gives a workspace.
    Some(master_pool(&url, 1).expect("tenant pool"))
}

async fn exec(db: &PgPool, sql: &'static str, values: Value) {
    sqlx::query(sql).bind(values).execute(db).await.expect(sql);
}

/// A warehouse with one bin holding 10 of one product.
struct Stock {
    warehouse: String,
    bin: String,
    product: String,
    name: String,
    bucket: String,
}

async fn stock(db: &PgPool) -> Stock {
    let tag = weldsuite_kit::generate_id("");
    let id = |key: &str| format!("{key}_{tag}");
    let stock = Stock {
        warehouse: id("wh"),
        bin: id("loc"),
        product: id("prd"),
        name: format!("Tea {tag}"),
        bucket: id("inv"),
    };
    exec(
        db,
        "insert into warehouses (id, name, code) values ($1->>0, $1->>0, $1->>0)",
        json!([stock.warehouse]),
    )
    .await;
    exec(
        db,
        "insert into warehouse_locations (id, warehouse_id, name, code, picking_sequence) \
         values ($1->>0, $1->>1, 'A1', 'A1', 1)",
        json!([stock.bin, stock.warehouse]),
    )
    .await;
    exec(
        db,
        "insert into products (id, name, slug, sku, cost_price) \
         values ($1->>0, $1->>1, $1->>0, $1->>0, 1.25)",
        json!([stock.product, stock.name]),
    )
    .await;
    exec(
        db,
        "insert into inventory (id, product_id, warehouse_id, location_id, quantity_on_hand) \
         values ($1->>0, $1->>1, $1->>2, $1->>3, 10)",
        json!([stock.bucket, stock.product, stock.warehouse, stock.bin]),
    )
    .await;
    stock
}

async fn on_hand(db: &PgPool, bucket: &str) -> i32 {
    sqlx::query_scalar("select quantity_on_hand from inventory where id = $1")
        .bind(bucket)
        .fetch_one(db)
        .await
        .expect("bucket")
}

/// Counts the stock's one bucket and says what came out.
async fn count(app: &Harness, stock: &Stock, counted: i64) -> (String, Value) {
    let round = app
        .ok(
            "POST",
            "/stash-assistant/counts",
            Some(json!({ "warehouseId": stock.warehouse, "locationIds": [stock.bin] })),
        )
        .await;
    assert!(
        round["lines"][0].get("expected").is_none(),
        "a count is blind: {round}"
    );
    let id = round["id"].as_str().expect("count id");
    let line = round["lines"][0]["id"]
        .as_str()
        .expect("line id")
        .to_owned();
    let result = app
        .ok(
            "POST",
            &format!("/stash-assistant/counts/{id}/lines/{line}"),
            Some(json!({ "counted": counted })),
        )
        .await;
    (line, result)
}

#[tokio::test]
async fn the_routes_check_their_permission_first() {
    let nobody = harness(lazy_pool(), &[], None);
    for path in [
        "/stash-assistant/today",
        "/stash-assistant/settings",
        "/stash-assistant/questions",
        "/stash-assistant/buying",
        "/stash-assistant/stock",
        "/stash-assistant/rounds",
        "/stash-assistant/packing",
        "/stash-assistant/warehouse",
        "/stash-assistant/counts",
        "/stash-assistant/done",
    ] {
        let (status, _) = nobody.call("GET", path, None).await;
        assert_eq!(status, StatusCode::FORBIDDEN, "GET {path}");
    }
    let reader = harness(lazy_pool(), &["inventory:read", "picklists:read"], None);
    for (method, path) in [
        ("PATCH", "/stash-assistant/settings"),
        ("POST", "/stash-assistant/counts"),
        ("POST", "/stash-assistant/rounds"),
        ("POST", "/stash-assistant/warehouse/moves/move:a:b"),
        ("POST", "/stash-assistant/buying/choose-supplier"),
        ("POST", "/stash-assistant/receiving/read"),
        ("POST", "/stash-assistant/done/act_x/undo"),
        ("POST", "/stash-assistant/ask"),
    ] {
        let (status, _) = reader.call(method, path, Some(json!({}))).await;
        assert_eq!(status, StatusCode::FORBIDDEN, "{method} {path}");
    }
}

#[tokio::test]
async fn a_small_count_difference_is_booked_and_can_be_taken_back() {
    let Some(db) = tenant() else {
        return;
    };
    let stock = stock(&db).await;
    let app = harness(db.clone(), ALL, None);

    let (_, result) = count(&app, &stock, 8).await;
    assert_eq!(result["outcome"], "booked");
    assert_eq!(on_hand(&db, &stock.bucket).await, 8);

    let done = app.ok("GET", "/stash-assistant/done?limit=100", None).await;
    let row = done["items"]
        .as_array()
        .expect("items")
        .iter()
        .find(|row| row["params"]["product"] == json!(stock.name))
        .expect("the booking is listed")
        .clone();
    let undo = format!(
        "/stash-assistant/done/{}/undo",
        row["id"].as_str().expect("id")
    );
    app.ok("POST", &undo, None).await;
    assert_eq!(on_hand(&db, &stock.bucket).await, 10);
    let (status, _) = app.call("POST", &undo, None).await;
    assert_eq!(status, StatusCode::CONFLICT);
}

/// The next page of what was done starts after the row named.
#[tokio::test]
async fn what_was_done_goes_on_after_the_last_row_shown() {
    let Some(db) = tenant() else {
        return;
    };
    let app = harness(db.clone(), ALL, None);
    for _ in 0..2 {
        let stock = stock(&db).await;
        count(&app, &stock, 9).await;
    }
    let first = app.ok("GET", "/stash-assistant/done?limit=1", None).await;
    assert_eq!(first["hasMore"], true);
    let row = first["items"][0]["id"].as_str().expect("id");
    let next = app
        .ok(
            "GET",
            &format!("/stash-assistant/done?limit=100&before={row}"),
            None,
        )
        .await;
    let ids: Vec<&str> = next["items"]
        .as_array()
        .expect("items")
        .iter()
        .filter_map(|item| item["id"].as_str())
        .collect();
    assert!(!ids.is_empty() && !ids.contains(&row), "{ids:?}");

    let (status, _) = app
        .call("GET", "/stash-assistant/done?before=2026-12-01", None)
        .await;
    assert_eq!(status, StatusCode::BAD_REQUEST);
}

#[tokio::test]
async fn a_big_count_difference_is_a_question_until_answered() {
    let Some(db) = tenant() else {
        return;
    };
    let stock = stock(&db).await;
    let app = harness(db.clone(), ALL, None);

    let (line, result) = count(&app, &stock, 0).await;
    assert_eq!(result["outcome"], "question");
    assert_eq!(on_hand(&db, &stock.bucket).await, 10);

    let questions = app.ok("GET", "/stash-assistant/questions", None).await;
    let id = format!("count:{line}");
    let question = questions
        .as_array()
        .expect("questions")
        .iter()
        .find(|q| q["id"] == json!(id))
        .expect("asked");
    assert_eq!(question["difference"], -10);

    app.ok(
        "POST",
        &format!("/stash-assistant/questions/{id}/answer"),
        Some(json!({ "how": "write_off" })),
    )
    .await;
    assert_eq!(on_hand(&db, &stock.bucket).await, 0);
}

/// An answer that can't be booked sets no rule for next time either.
#[tokio::test]
async fn an_answer_that_fails_changes_no_rule() {
    let Some(db) = tenant() else {
        return;
    };
    let stock = stock(&db).await;
    let app = harness(db.clone(), ALL, None);
    let (line, _) = count(&app, &stock, 0).await;
    let answer = format!("/stash-assistant/questions/count:{line}/answer");
    let settings = async || app.ok("GET", "/stash-assistant/settings", None).await;
    let before = settings().await;

    // Less is left than the count takes off, so the ledger refuses.
    exec(
        &db,
        "update inventory set quantity_on_hand = 5 where id = $1->>0",
        json!([stock.bucket]),
    )
    .await;
    let remember =
        |limit: i64| Some(json!({ "how": "write_off", "remember": true, "countValue": limit }));
    let (status, body) = app.call("POST", &answer, remember(77)).await;
    assert!(status.is_client_error(), "{status} {body}");
    assert_eq!(settings().await, before);

    // A limit out of range books nothing.
    exec(
        &db,
        "update inventory set quantity_on_hand = 10 where id = $1->>0",
        json!([stock.bucket]),
    )
    .await;
    let (status, body) = app.call("POST", &answer, remember(-1)).await;
    assert_eq!(status, StatusCode::BAD_REQUEST, "{body}");
    assert_eq!(on_hand(&db, &stock.bucket).await, 10);
    assert_eq!(settings().await, before);
}

#[tokio::test]
async fn a_stock_adjustment_changes_the_stock() {
    let Some(db) = tenant() else {
        return;
    };
    let stock = stock(&db).await;
    let app = harness(db.clone(), ALL, None);
    app.ok(
        "POST",
        "/stock-adjustments",
        Some(json!({
            "productId": stock.product,
            "warehouseId": stock.warehouse,
            "inventoryId": stock.bucket,
            "type": "damaged",
            "previousQuantity": 10,
            "adjustmentQuantity": -3,
            "newQuantity": 7,
        })),
    )
    .await;
    assert_eq!(on_hand(&db, &stock.bucket).await, 7);
}

#[tokio::test]
async fn a_round_is_proposed_started_and_cancelled() {
    let Some(db) = tenant() else {
        return;
    };
    let stock = stock(&db).await;
    let order = format!("ord_{}", stock.product);
    let order = order[..order.len().min(30)].to_owned();
    exec(
        &db,
        "insert into orders (id, order_number, subtotal, total, currency, customer_name, \
         payment_status, fulfillment_status, shipping_address) \
         values ($1->>0, $1->>0, 20, 20, 'EUR', 'A Customer', 'paid', 'unfulfilled', \
         '{\"line1\": \"Street 1\", \"city\": \"City\", \"postalCode\": \"1000\", \"country\": \"NL\"}'::jsonb)",
        json!([order]),
    )
    .await;
    exec(
        &db,
        "insert into order_items (id, order_id, product_id, name, quantity, unit_price, total) \
         values ($1->>0, $1->>1, $1->>2, 'Tea', 2, 10, 20)",
        json!([format!("li_{}", &order[4..]), order, stock.product]),
    )
    .await;
    let app = harness(db.clone(), ALL, None);
    let walk = app
        .ok(
            "POST",
            "/stash-assistant/rounds",
            Some(json!({ "orderIds": [order], "warehouseId": stock.warehouse })),
        )
        .await;
    assert_eq!(walk["stops"][0]["quantity"], 2);
    assert_eq!(walk["boxes"][0]["orderId"], json!(order));
    let id = walk["id"].as_str().expect("round id");
    let cancelled = app
        .ok(
            "POST",
            &format!("/stash-assistant/rounds/{id}/cancel"),
            None,
        )
        .await;
    assert_eq!(cancelled["pickListIds"].as_array().map(Vec::len), Some(1));
}

#[tokio::test]
async fn a_number_the_model_invents_never_reaches_the_answer() {
    let Some(db) = tenant() else {
        return;
    };
    let stock = stock(&db).await;
    let ask = json!({ "analysis": "stock_value", "productId": stock.product, "locale": "en" });

    // Without AI the computed answer stands, without words.
    let app = harness(db.clone(), ALL, None);
    let plain = app
        .ok("POST", "/stash-assistant/ask", Some(ask.clone()))
        .await;
    assert_eq!(plain["finding"], "value");
    assert_eq!(plain["explanation"], Value::Null);

    let fake = FakeProvider::new().reply_json(&json!({ "text": "Your stock is worth 987654." }));
    let app = harness(db.clone(), ALL, Some(ai(&fake)));
    let answer = app.ok("POST", "/stash-assistant/ask", Some(ask)).await;
    assert_eq!(answer["explanation"], Value::Null);
    assert_eq!(answer["figures"][0]["value"], 12.5);
    assert!(!answer.to_string().contains("987654"), "{answer}");

    // Without a language no model is called at all.
    let calls = fake.calls().len();
    app.ok(
        "POST",
        "/stash-assistant/ask",
        Some(json!({ "analysis": "stock_value" })),
    )
    .await;
    assert_eq!(fake.calls().len(), calls);
}
