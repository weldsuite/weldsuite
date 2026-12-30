//! The bol connector against the real tenant schema, over the fake bol: what
//! an order becomes, that quiet runs leave no trace, what a listing sends,
//! how sales elsewhere lower the stock, and that a shipment is told once.
//!
//! Needs `WELDSUITE_TEST_TENANT_URL`; skips without it. Rows carry a fresh
//! suffix, so runs share the database with other tests.

#![allow(clippy::unwrap_used, clippy::too_many_lines)]
#![allow(clippy::disallowed_methods, reason = "test fixtures")]

use std::sync::Arc;

use serde_json::{Value, json};
use sqlx::PgPool;
use weldsuite_db::Keyring;
use weldsuite_events::{EntityEventPublisher, TaskTracker};

use super::fake::{FakeBol, order};
use super::listings::{Blocker, ListingError, Shop, overview, publish, status, unpublish};
use super::{TAG_CANCELLATION, TAG_SHIPMENT_FAILED};
use crate::sync::{SyncArgs, SyncEnv, Trigger, sync_connection};

struct Test {
    db: PgPool,
    fake: Arc<FakeBol>,
    env: SyncEnv,
    /// What makes this test's rows its own.
    tag: String,
    connection_id: String,
    ean: String,
}

/// A valid EAN of this test's own.
fn ean(tag: &str) -> String {
    let seed: u64 = tag.bytes().fold(7, |sum, byte| {
        sum.wrapping_mul(131).wrapping_add(u64::from(byte)) % 10_000_000_000
    });
    let body = format!("87{seed:010}");
    let sum: u32 = body
        .bytes()
        .enumerate()
        .map(|(at, b)| u32::from(b - b'0') * if at % 2 == 1 { 3 } else { 1 })
        .sum();
    format!("{body}{}", (10 - sum % 10) % 10)
}

impl Test {
    async fn new() -> Option<Self> {
        let url = std::env::var("WELDSUITE_TEST_TENANT_URL").ok()?;
        let db = sqlx::postgres::PgPoolOptions::new()
            .max_connections(2)
            .connect(&url)
            .await
            .unwrap();
        let tag: String = weldsuite_kit::generate_id("t")
            .trim_start_matches("t_")
            .chars()
            .rev()
            .take(10)
            .collect();
        let connection_id = format!("con_{tag}");
        sqlx::query(
            "insert into connector_connections (id, provider, display_name, status, credentials,
               external_account_id, enabled_syncs, settings, connected_at)
             values ($1, 'bol', 'bol test', 'active', $2, $1, '[\"orders\"]', '{}', now())",
        )
        .bind(&connection_id)
        .bind(json!({ "clientId": connection_id, "clientSecret": "secret" }))
        .execute(&db)
        .await
        .unwrap();
        let fake = Arc::new(FakeBol::default());
        let env = SyncEnv {
            keyring: Keyring::default(),
            storage: None,
            http: Some(fake.http()),
            events: EntityEventPublisher::new(None, TaskTracker::new()),
            due: None,
            exact: None,
        };
        Some(Self {
            ean: ean(&tag),
            db,
            fake,
            env,
            tag,
            connection_id,
        })
    }

    async fn run(&self, trigger: Trigger, full: bool) {
        let connection: Value =
            sqlx::query_scalar("select to_jsonb(c) from connector_connections c where id = $1")
                .bind(&self.connection_id)
                .fetch_one(&self.db)
                .await
                .unwrap();
        sync_connection(&SyncArgs {
            db: &self.db,
            env: &self.env,
            connection: &connection,
            owner_id: "user_bol_test",
            workspace_id: "ws_bol_test",
            trigger,
            full,
            syncs: None,
        })
        .await
        .unwrap();
    }

    async fn product(&self, stock: i32) -> String {
        let id = format!("prod_{}", self.tag);
        sqlx::query(
            "insert into products (id, name, slug, sku, barcode, price, status, track_inventory,
               inventory_quantity)
             values ($1, 'Mug', $1, $1, $2, 10, 'active', true, $3)",
        )
        .bind(&id)
        .bind(&self.ean)
        .bind(stock)
        .execute(&self.db)
        .await
        .unwrap();
        id
    }

    fn shop(&self) -> Shop<'_> {
        Shop {
            db: &self.db,
            http: self.env.http.as_ref(),
            keyring: &self.env.keyring,
        }
    }

    async fn runs(&self) -> Vec<(String, String)> {
        sqlx::query_as(
            "select sync_name, status from connector_sync_runs where connection_id = $1
             order by started_at, id",
        )
        .bind(&self.connection_id)
        .fetch_all(&self.db)
        .await
        .unwrap()
    }

    async fn order(&self, id: &str) -> Value {
        sqlx::query_scalar(
            "select to_jsonb(o) from orders o where external_order_id = $1 and deleted_at is null",
        )
        .bind(id)
        .fetch_one(&self.db)
        .await
        .unwrap()
    }

    async fn items(&self, order_id: &Value) -> Vec<Value> {
        sqlx::query_scalar("select to_jsonb(i) from order_items i where order_id = $1")
            .bind(order_id.as_str().unwrap())
            .fetch_all(&self.db)
            .await
            .unwrap()
    }

    /// Ship an order in WeldStash the way `picking::ship` leaves it.
    async fn ship(&self, order: &Value) -> String {
        let pick_list = format!("pl_{}", self.tag);
        let order_id = order["id"].as_str().unwrap();
        sqlx::query(
            "insert into pick_lists (id, pick_list_number, warehouse_id, status, shipped_at)
             values ($1, $1, 'wh_test', 'shipped', now() at time zone 'utc')",
        )
        .bind(&pick_list)
        .execute(&self.db)
        .await
        .unwrap();
        sqlx::query(
            "insert into pick_list_items (id, pick_list_id, product_id, name, order_id,
               order_item_id, quantity_picked)
             select 'pli_' || $1, $2, coalesce(product_id, 'none'), name, order_id, id, quantity
             from order_items where order_id = $3",
        )
        .bind(&self.tag)
        .bind(&pick_list)
        .bind(order_id)
        .execute(&self.db)
        .await
        .unwrap();
        sqlx::query(
            "insert into parcels (id, status, pick_list_id, order_id, carrier_code, tracking_number)
             values ($1, 'shipped', $2, $3, 'postnl', '3STEST123')",
        )
        .bind(format!("par_{}", self.tag))
        .bind(&pick_list)
        .bind(order_id)
        .execute(&self.db)
        .await
        .unwrap();
        pick_list
    }
}

#[tokio::test]
async fn an_order_comes_in_once_and_follows_bol() {
    let Some(t) = Test::new().await else { return };
    let product = t.product(5).await;
    let id = format!("B{}", t.tag);
    t.fake.add_order(order(&id, &t.ean, 2, 12.99));
    t.run(Trigger::Manual, false).await;

    let row = t.order(&id).await;
    assert_eq!(row["status"], "processing");
    assert_eq!(row["payment_status"], "paid");
    assert_eq!(row["source"], "bol");
    assert_eq!(row["customer_name"], "Jan de Tester");
    assert_eq!(row["total"].as_f64(), Some(25.98));
    // Found by its EAN: it was never published from here.
    let items = t.items(&row["id"]).await;
    assert_eq!(items.len(), 1);
    assert_eq!(items[0]["product_id"], json!(product));
    assert_eq!(items[0]["quantity"], 2);
    assert_eq!(t.runs().await.len(), 1);

    // Nothing new: the order is not read again and no run is recorded.
    t.fake.take("GET");
    t.run(Trigger::Schedule, false).await;
    assert!(
        t.fake
            .take("GET")
            .iter()
            .all(|(_, path, _)| path.starts_with("/retailer/orders?"))
    );
    assert_eq!(t.runs().await.len(), 1);

    // The customer asks to cancel, and someone tagged the order meanwhile.
    sqlx::query("update orders set tags = '[\"vip\"]' where id = $1")
        .bind(row["id"].as_str().unwrap())
        .execute(&t.db)
        .await
        .unwrap();
    t.fake
        .change_item(&id, &json!({ "cancellationRequest": true }));
    t.run(Trigger::Schedule, false).await;
    assert_eq!(t.order(&id).await["tags"], json!(["vip", TAG_CANCELLATION]));
    assert_eq!(t.runs().await.len(), 2);

    // bol cancels it.
    t.fake.change_item(
        &id,
        &json!({ "cancellationRequest": false, "quantityCancelled": 2 }),
    );
    t.run(Trigger::Schedule, false).await;
    let row = t.order(&id).await;
    assert_eq!(row["status"], "cancelled");
    assert_eq!(row["payment_status"], "refunded");
    assert_eq!(row["tags"], json!(["vip"]));
    let orders: i64 =
        sqlx::query_scalar("select count(*) from orders where external_order_id = $1")
            .bind(&id)
            .fetch_one(&t.db)
            .await
            .unwrap();
    assert_eq!(orders, 1);
}

#[tokio::test]
async fn a_product_is_published_and_its_stock_follows() {
    let Some(t) = Test::new().await else { return };
    let product = t.product(5).await;
    let before = overview(&t.db, &product).await.unwrap();
    assert_eq!(before["ean"], json!(t.ean));
    assert_eq!(before["blocker"], Value::Null);
    let mine = |all: &Value| -> Value {
        all["marketplaces"]
            .as_array()
            .unwrap()
            .iter()
            .find(|m| m["connectionId"] == json!(t.connection_id))
            .cloned()
            .unwrap()
    };
    assert_eq!(mine(&before)["listing"], Value::Null);

    let entry = publish(&t.shop(), &product, &t.connection_id, 1999)
        .await
        .unwrap();
    assert_eq!(entry["listing"]["price"], "19.99");
    assert_eq!(entry["listing"]["stock"], 5);
    let offer = format!("offer-{}", t.ean);
    let sent = t.fake.offers.lock().unwrap()[&offer].clone();
    assert_eq!(sent["pricing"]["bundlePrices"][0]["unitPrice"], 19.99);
    assert_eq!(
        sent["stock"],
        json!({ "amount": 5, "managedByRetailer": false })
    );
    assert_eq!(sent["fulfilment"]["method"], "FBR");

    // A new price changes the offer; there is no second one.
    t.fake.take("POST");
    publish(&t.shop(), &product, &t.connection_id, 2099)
        .await
        .unwrap();
    assert_eq!(t.fake.take("POST"), []);
    let after = mine(&overview(&t.db, &product).await.unwrap());
    assert_eq!(after["listing"]["price"], "20.99");

    // Two sold in the shop, one sold on bol (which bol counts itself).
    let shop_order = format!("ord_{}", t.tag);
    sqlx::query(
        "insert into orders (id, order_number, status, payment_status, created_at)
         values ($1, $1, 'processing', 'paid', now() at time zone 'utc')",
    )
    .bind(&shop_order)
    .execute(&t.db)
    .await
    .unwrap();
    sqlx::query(
        "insert into order_items (id, order_id, product_id, name, quantity, unit_price, total)
         values ($1, $2, $3, 'Mug', 2, 10, 20)",
    )
    .bind(format!("oi_{}", t.tag))
    .bind(&shop_order)
    .bind(&product)
    .execute(&t.db)
    .await
    .unwrap();
    t.fake
        .add_order(order(&format!("C{}", t.tag), &t.ean, 1, 20.99));
    t.fake.take("PATCH");
    t.run(Trigger::Schedule, false).await;
    let changes = t.fake.take("PATCH");
    assert_eq!(changes.len(), 1);
    // Only the stock: the price and the promise did not change.
    assert_eq!(
        changes[0].2,
        Some(json!({ "stock": { "amount": 3, "managedByRetailer": false } }))
    );
    t.run(Trigger::Schedule, false).await;
    assert_eq!(t.fake.take("PATCH"), []);

    // Another promise reaches every offer.
    sqlx::query("update connector_connections set settings = $2 where id = $1")
        .bind(&t.connection_id)
        .bind(json!({ "bol": { "delivery": "0-1", "cutoff": "21:00" } }))
        .execute(&t.db)
        .await
        .unwrap();
    t.run(Trigger::Schedule, false).await;
    let changes = t.fake.take("PATCH");
    assert_eq!(
        changes[0].2.as_ref().unwrap()["fulfilment"]["deliveryPromise"]["ultimateOrderTime"],
        "21:00"
    );

    let why = status(&t.shop(), &product, &t.connection_id).await.unwrap();
    assert_eq!(why["countries"][0]["forSale"], true);
    assert_eq!(why["countries"][1]["reasons"][0]["code"], "4003");

    unpublish(&t.shop(), &product, &t.connection_id)
        .await
        .unwrap();
    assert!(t.fake.offers.lock().unwrap().is_empty());
    assert!(matches!(
        unpublish(&t.shop(), &product, &t.connection_id).await,
        Err(ListingError::NotListed)
    ));
}

#[tokio::test]
async fn an_offer_the_account_has_is_taken_over() {
    let Some(t) = Test::new().await else { return };
    let product = t.product(4).await;
    t.fake.offers.lock().unwrap().insert(
        "offer-of-before".to_owned(),
        json!({
            "offerId": "offer-of-before",
            "ean": t.ean,
            "condition": { "category": "NEW" },
            "fulfilment": { "method": "FBR" },
        }),
    );
    let entry = publish(&t.shop(), &product, &t.connection_id, 1500)
        .await
        .unwrap();
    assert_eq!(entry["listing"]["externalId"], "offer-of-before");
    assert_eq!(t.fake.take("POST"), []);

    *t.fake.refuse_offers.lock().unwrap() = Some("Price too high".to_owned());
    let refused = publish(&t.shop(), &product, &t.connection_id, 999_900).await;
    assert!(
        matches!(&refused, Err(ListingError::Bol(error)) if error.message == "bol: Price too high"),
        "{refused:?}"
    );
    let row = overview(&t.db, &product).await.unwrap();
    assert!(row.to_string().contains("\"price\":\"15.00\""));

    sqlx::query("update products set barcode = $2 where id = $1")
        .bind(&product)
        .bind(format!("no-ean-{}", t.tag))
        .execute(&t.db)
        .await
        .unwrap();
    assert!(matches!(
        publish(&t.shop(), &product, &t.connection_id, 1500).await,
        Err(ListingError::Blocked(Blocker::InvalidEan))
    ));
}

#[tokio::test]
async fn a_shipment_is_told_once_with_its_track_and_trace() {
    let Some(t) = Test::new().await else { return };
    t.product(5).await;
    let id = format!("D{}", t.tag);
    t.fake.add_order(order(&id, &t.ean, 2, 10.0));
    t.run(Trigger::Manual, false).await;
    let row = t.order(&id).await;
    let pick_list = t.ship(&row).await;

    // bol takes it, but the answer is lost on the way.
    *t.fake.lose_answer.lock().unwrap() = true;
    t.fake.take("POST");
    t.run(Trigger::Schedule, false).await;
    let sent = t.fake.take("POST");
    assert_eq!(sent.len(), 1);
    assert_eq!(
        sent[0].2,
        Some(json!({
            "orderItems": [{ "orderItemId": format!("{id}-1"), "quantity": 2 }],
            "shipmentReference": pick_list,
            "transport": { "transporterCode": "TNT", "trackAndTrace": "3STEST123" },
        }))
    );
    // Nobody knows whether bol has it: it is left alone for a while.
    t.run(Trigger::Schedule, false).await;
    assert_eq!(t.fake.take("POST"), []);
    // Then bol says nothing is open any more, and nothing is sent.
    sqlx::query(
        "update integration_entity_mappings set sync_checksum = 'claimed:1'
         where connection_id = $1 and external_entity_type = 'bol_shipment'",
    )
    .bind(&t.connection_id)
    .execute(&t.db)
    .await
    .unwrap();
    t.run(Trigger::Schedule, false).await;
    assert_eq!(t.fake.take("POST"), []);
    let row = t.order(&id).await;
    assert_eq!(row["status"], "completed");
    assert_eq!(row["fulfillment_status"], "fulfilled");
}

#[tokio::test]
async fn a_refused_shipment_is_marked_and_tried_again_by_hand() {
    let Some(t) = Test::new().await else { return };
    t.product(5).await;
    let id = format!("E{}", t.tag);
    t.fake.add_order(order(&id, &t.ean, 1, 10.0));
    t.run(Trigger::Manual, false).await;
    let row = t.order(&id).await;
    t.ship(&row).await;

    *t.fake.refuse_shipments.lock().unwrap() = Some("Unknown transporter".to_owned());
    t.fake.take("POST");
    t.run(Trigger::Schedule, false).await;
    assert_eq!(t.fake.take("POST").len(), 1);
    assert_eq!(t.order(&id).await["tags"], json!([TAG_SHIPMENT_FAILED]));
    let last = t.runs().await.pop().unwrap();
    assert_eq!(last, ("bol-push".to_owned(), "partial".to_owned()));
    // Not again on its own.
    t.run(Trigger::Schedule, false).await;
    assert_eq!(t.fake.take("POST"), []);

    *t.fake.refuse_shipments.lock().unwrap() = None;
    t.run(Trigger::Manual, false).await;
    assert_eq!(t.fake.take("POST").len(), 1);
    assert_eq!(t.order(&id).await["tags"], json!([]));
}

#[tokio::test]
async fn a_shipment_bol_is_still_checking_is_not_sent_again() {
    let Some(t) = Test::new().await else { return };
    t.product(5).await;
    let id = format!("F{}", t.tag);
    t.fake.add_order(order(&id, &t.ean, 1, 10.0));
    t.run(Trigger::Manual, false).await;
    let row = t.order(&id).await;
    t.ship(&row).await;
    *t.fake.slow_shipments.lock().unwrap() = true;
    t.fake.take("POST");
    t.run(Trigger::Schedule, false).await;
    t.run(Trigger::Schedule, false).await;
    assert_eq!(t.fake.take("POST").len(), 1);
    *t.fake.slow_shipments.lock().unwrap() = false;
    t.run(Trigger::Schedule, false).await;
    assert_eq!(t.fake.take("POST"), []);
    let state: String = sqlx::query_scalar(
        "select sync_checksum from integration_entity_mappings
         where connection_id = $1 and external_entity_type = 'bol_shipment'",
    )
    .bind(&t.connection_id)
    .fetch_one(&t.db)
    .await
    .unwrap();
    assert_eq!(state, "done");
}
