//! `/api/products/:id/marketplaces`: a product put on a bol account, over a
//! fake bol. What is sent and kept is tested in `weldsuite-connect-domain`;
//! here the answers, the refusals and the event.

use std::sync::Arc;

use http::StatusCode;
use serde_json::{Value, json};
use weldsuite_connect_domain::bol::fake::FakeBol;

use crate::harness::{ALL, app_with, fresh, product, read, tenant};

/// A valid EAN no other product has: barcodes are unique.
fn fresh_ean() -> String {
    let nanos = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .expect("clock")
        .as_nanos();
    let digits = format!("87{:010}", nanos / 100 % 10_000_000_000);
    let sum: u32 = digits
        .bytes()
        .zip([1, 3].into_iter().cycle())
        .map(|(digit, weight)| u32::from(digit - b'0') * weight)
        .sum();
    format!("{digits}{}", (10 - sum % 10) % 10)
}

#[tokio::test]
async fn a_product_goes_on_bol_and_off_again() {
    let Some(db) = tenant() else { return };
    let connection = fresh("con_");
    sqlx::query(
        "insert into connector_connections (id, provider, display_name, status, credentials,
           external_account_id, enabled_syncs, settings, connected_at)
         values ($1, 'bol', 'My bol shop', 'active', $2, $1, '[\"orders\"]', '{}', now())",
    )
    .bind(&connection)
    .bind(json!({ "clientId": connection, "clientSecret": "secret" }))
    .execute(&db)
    .await
    .expect("connection");
    let fake = Arc::new(FakeBol::default());
    let app = app_with(db, ALL, Some(fake.http()));
    let mug = product(
        &app,
        &json!({ "name": "Mug", "slug": fresh("mug-"), "sku": fresh("MUG-"), "price": "10.00", "currency": "EUR" }),
    )
    .await;
    let base = format!("/products/{mug}/marketplaces");
    let path = format!("{base}/{connection}");
    let ean = fresh_ean();
    let no_ean = format!("no-ean-{ean}");
    let price = |price: &str| json!({ "price": price });

    // Without an EAN it cannot be sold there.
    let all = read(&app, &base).await;
    assert_eq!(all["ean"], Value::Null);
    assert_eq!(all["blocker"], "NO_EAN");
    let (status, body) = app.call("PUT", &path, Some(&price("19.99"))).await;
    assert_eq!(status, StatusCode::BAD_REQUEST, "{body}");
    let set = |barcode: &str| json!({ "barcode": barcode });
    app.patch(&format!("/products/{mug}"), &set(&no_ean)).await;
    let all = read(&app, &base).await;
    assert_eq!(all["blocker"], "INVALID_EAN");
    assert_eq!(all["ean"], no_ean.as_str());
    app.patch(&format!("/products/{mug}"), &set(&ean)).await;
    assert_eq!(read(&app, &base).await["blocker"], Value::Null);

    for wrong in ["0.99", "10000", "abc"] {
        let (status, body) = app.call("PUT", &path, Some(&price(wrong))).await;
        assert_eq!(status, StatusCode::BAD_REQUEST, "{wrong}: {body}");
    }
    let (status, body) = app
        .call("PUT", &format!("{base}/con_none"), Some(&price("19.99")))
        .await;
    assert_eq!(status, StatusCode::NOT_FOUND, "{body}");

    let (status, body) = app.call("PUT", &path, Some(&price("19.99"))).await;
    assert_eq!(status, StatusCode::OK, "{body}");
    assert_eq!(body["data"]["accountName"], "My bol shop");
    assert_eq!(body["data"]["connectionStatus"], "active");
    assert_eq!(body["data"]["listing"]["price"], "19.99");
    assert_eq!(
        body["data"]["listing"]["externalId"],
        format!("offer-{ean}")
    );

    // bol's own reason reaches the user.
    *fake.refuse_offers.lock().expect("lock") = Some("This brand is not allowed".to_owned());
    let (status, body) = app.call("PUT", &path, Some(&price("20.00"))).await;
    assert_eq!(status, StatusCode::BAD_REQUEST);
    assert_eq!(body["error"]["message"], "bol: This brand is not allowed");
    *fake.refuse_offers.lock().expect("lock") = None;

    let why = read(&app, &format!("{path}/status")).await;
    assert_eq!(why["countries"][0]["countryCode"], "NL");
    assert_eq!(why["countries"][0]["forSale"], true);
    assert_eq!(why["countries"][1]["reasons"][0]["category"], "CONTENT");

    let (status, _) = app.delete(&path).await;
    assert_eq!(status, StatusCode::NO_CONTENT);
    let (status, body) = app.delete(&path).await;
    assert_eq!(status, StatusCode::NOT_FOUND);
    assert_eq!(body["error"]["code"], "NOT_LISTED");
    // Two barcodes, the publication and the removal.
    assert_eq!(app.events_of("product:updated", &mug).await.len(), 4);
}
