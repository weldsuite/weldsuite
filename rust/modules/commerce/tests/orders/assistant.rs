//! `/api/commerce-assistant`: who may call it, what it answers from the real
//! order book, and what it refuses without AI.

use http::StatusCode;
use serde_json::{Value, json};

use crate::harness::{app, fresh, isolated, lazy_pool, priced, read, tenant};

const ALL: &[&str] = &[
    "products:read",
    "products:create",
    "products:update",
    "orders:read",
    "orders:create",
    "orders:update",
    "discounts:read",
    "discounts:create",
    "commerce_settings:read",
    "commerce_settings:update",
    "weldcommerce:analytics:read",
];

#[tokio::test]
async fn every_route_asks_for_its_permission() {
    let app = app(lazy_pool(), &[]);
    for path in [
        "/commerce-assistant/settings",
        "/commerce-assistant/today",
        "/commerce-assistant/orders",
        "/commerce-assistant/orders/counts",
        "/commerce-assistant/questions",
        "/commerce-assistant/done",
        "/commerce-assistant/new-products",
        "/commerce-assistant/products",
        "/commerce-assistant/offers",
    ] {
        let (status, body) = app.get(path).await;
        assert_eq!(status, StatusCode::FORBIDDEN, "{path}: {body}");
    }
    for path in [
        "/commerce-assistant/order-ideas",
        "/commerce-assistant/new-products",
        "/commerce-assistant/ask",
    ] {
        let (status, body) = app.post(path, &json!({})).await;
        assert_eq!(status, StatusCode::FORBIDDEN, "{path}: {body}");
    }
}

#[tokio::test]
async fn an_order_shows_in_the_list_and_figures_are_counted_without_ai() {
    let Some(db) = tenant().await else { return };
    let app = app(db, ALL);
    let product = priced(&app, "19.99").await;
    let who = fresh("asked-");
    let (status, created) = app
        .post(
            "/orders",
            &json!({
                "currency": "EUR",
                "customerName": &who,
                "items": [{ "productId": product, "quantity": 2 }],
            }),
        )
        .await;
    assert_eq!(status, StatusCode::CREATED, "{created}");
    let id = created["data"]["id"].clone();

    let (status, list) = app
        .get(&format!("/commerce-assistant/orders?view=all&search={who}"))
        .await;
    assert_eq!(status, StatusCode::OK, "{list}");
    assert_eq!(list["data"].as_array().map(Vec::len), Some(1), "{list}");
    assert_eq!(list["data"][0]["id"], id);

    // With an analysis named and no locale no model is asked.
    let (status, answer) = app
        .post(
            "/commerce-assistant/ask",
            &json!({ "analysis": "per_channel" }),
        )
        .await;
    assert_eq!(status, StatusCode::OK, "{answer}");
    assert_eq!(answer["data"]["analysis"], "per_channel");
    assert_eq!(answer["data"]["explanation"], Value::Null);

    for path in [
        "/commerce-assistant/today",
        "/commerce-assistant/orders/counts",
        "/commerce-assistant/questions",
        "/commerce-assistant/done",
        "/commerce-assistant/products",
        "/commerce-assistant/offers",
    ] {
        read(&app, path).await;
    }
}

/// A shop for consumers keeps its prices with VAT in them: the margin is of
/// what is left without it.
#[tokio::test]
async fn a_margin_leaves_out_the_vat_in_a_consumer_price() {
    let Some(iso) = isolated().await else { return };
    iso.seller("NL", true).await;
    let app = app(iso.db.clone(), ALL);
    let product = priced(&app, "12.10").await;
    sqlx::query("update products set cost_price = 8 where id = $1")
        .bind(&product)
        .execute(&iso.db)
        .await
        .expect("cost price");
    let margin = async || read(&app, "/commerce-assistant/products").await[0]["margin"].clone();
    assert_eq!(margin().await, json!(34), "no shop has VAT in its prices");
    sqlx::query(
        "insert into commerce_channels (id, name, type, audience, status, prices_include_tax) \
         values ($1, 'Shop', 'online_store', 'b2c', 'active', true)",
    )
    .bind(fresh("chan_"))
    .execute(&iso.db)
    .await
    .expect("channel");
    assert_eq!(margin().await, json!(20));
    read(&app, "/commerce-assistant/today").await;
    iso.drop_schema().await;
}

#[tokio::test]
async fn reading_text_needs_ai_and_unknown_things_are_not_found() {
    let Some(db) = tenant().await else { return };
    let app = app(db, ALL);
    let (status, body) = app
        .post(
            "/commerce-assistant/order-ideas",
            &json!({ "text": "Can I have two widgets?" }),
        )
        .await;
    assert_eq!(status, StatusCode::SERVICE_UNAVAILABLE, "{body}");
    let (status, body) = app
        .post("/commerce-assistant/done/nothing_here/undo", &json!({}))
        .await;
    assert_eq!(status, StatusCode::NOT_FOUND, "{body}");
    let (status, body) = app
        .patch("/commerce-assistant/settings", &json!({ "nonsense": true }))
        .await;
    assert_eq!(status, StatusCode::BAD_REQUEST, "{body}");
}

/// Two lines of one list with the same SKU or barcode are one product, and
/// "what was done" goes on from a row it knows.
#[tokio::test]
async fn a_line_that_is_on_the_list_twice_is_added_once() {
    let Some(db) = tenant().await else { return };
    let app = app(db, ALL);
    let (sku, code) = (fresh("SKU-"), fresh("EAN-"));
    let list = format!(
        "name,sku,ean,cost\nBowl,{sku},{code},4.00\nBowl again,{},,4.10\nBowl in blue,,{code},4.20\nLid,,,1.00\n",
        sku.to_uppercase()
    );
    let (status, batch) = app
        .post("/commerce-assistant/new-products", &json!({ "text": list }))
        .await;
    assert_eq!(status, StatusCode::CREATED, "{batch}");
    let names: Vec<&str> = batch["data"]["products"]
        .as_array()
        .expect("products")
        .iter()
        .filter_map(|p| p["name"].as_str())
        .collect();
    assert_eq!(names.len(), 2, "{batch}");
    assert!(names.contains(&"Bowl") && names.contains(&"Lid"), "{batch}");
    assert_eq!(batch["data"]["repeated"], 2);
    assert_eq!(batch["data"]["known"], json!([]));

    let (status, body) = app.get("/commerce-assistant/done?before=nothing").await;
    assert_eq!(status, StatusCode::BAD_REQUEST, "{body}");
}
