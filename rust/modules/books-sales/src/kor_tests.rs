//! An invoice of a company in the Dutch small-business scheme (KOR), from the
//! request to what the customer sees. Skipped without
//! `WELDSUITE_TEST_TENANT_URL`.

#![allow(
    clippy::disallowed_methods,
    clippy::unwrap_used,
    reason = "test fixtures are written in SQL"
)]

use axum::body::Bytes;
use axum::extract::State;
use http::HeaderMap;
use serde_json::{Value, json};
use weldsuite_books_domain::http::now_ms;

use crate::delivery::view::invoice_document;
use crate::finalize::{load_invoice, load_items};
use crate::invoices::write;
use crate::test_support::{World, answer_of, customer, entity, fresh};

async fn invoice_on(world: &World, entity: &str, rate: &str, day: &str) -> (Value, Value) {
    let contact = customer(&world.db, "Klant", false).await;
    let body = json!({
        "contactId": contact, "issueDate": day, "dueDate": day, "notes": "Dank u wel",
        "items": [{ "description": "Advies", "quantity": "1", "unitPrice": "100", "taxRateId": rate }],
    });
    let mut headers = HeaderMap::new();
    headers.insert("content-type", "application/json".parse().unwrap());
    let response = write::create(
        world.caller(entity),
        State(world.state.clone()),
        headers,
        Bytes::from(body.to_string()),
    )
    .await;
    let (status, answer) = answer_of(response).await;
    assert_eq!(status, 201, "{answer}");
    let id = answer["data"]["id"].as_str().unwrap();
    let row = load_invoice(&world.db, id).await.unwrap().unwrap();
    let items = load_items(&world.db, id, true).await.unwrap();
    let seen = invoice_document(&world.db, &world.state.keyring, &row, &items, now_ms())
        .await
        .unwrap()
        .unwrap();
    (row, seen.json)
}

#[tokio::test]
async fn an_invoice_under_the_kor_has_no_vat_and_the_note() {
    let Some(world) = World::new() else { return };
    let kor =
        json!({ "kor": { "enabled": true, "startDate": "2026-01-01", "endDate": "2026-10-01" } });
    let ent = entity(&world.db, "Klein B.V.", "nl-NL", Some(kor)).await;
    let rate = fresh("txr");
    sqlx::query(
        "insert into tax_rates (id, entity_id, name, rate, type, jurisdiction_code, tax_category_code) \
         values ($1, $2, 'BTW 21%', 21, 'sales', 'NL', 'standard')",
    )
    .bind(&rate)
    .bind(&ent)
    .execute(&world.db)
    .await
    .unwrap();

    let (row, seen) = invoice_on(&world, &ent, &rate, "2026-09-30").await;
    assert_eq!(
        (&row["taxTotal"], &row["total"]),
        (&json!("0.00"), &json!("100.00"))
    );
    let notes = seen["notes"].as_str().unwrap();
    assert!(notes.contains("artikel 25 Wet OB"), "{notes}");
    assert!(notes.ends_with("\nDank u wel"), "{notes}");

    // The scheme has ended: VAT again, and no note.
    let (row, seen) = invoice_on(&world, &ent, &rate, "2026-10-01").await;
    assert_eq!(row["taxTotal"], "21.00");
    assert_eq!(seen["notes"], "Dank u wel");
}
