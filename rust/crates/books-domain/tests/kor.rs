//! `kor::status` on the real tenant schema (built by
//! `scripts/rust-test-db.ts`): what counts as the year's turnover, and the
//! invoice that takes it over the limit.
//!
//! Runs when `WELDSUITE_TEST_TENANT_URL` is set; otherwise it returns early.
#![allow(
    clippy::disallowed_methods,
    reason = "test fixtures are written in SQL"
)]

use serde_json::{Value, json};
use weldsuite_books_domain::kor::{invoice_turnover, status};
use weldsuite_db::{PgPool, master_pool};
use weldsuite_kit::generate_id;

struct Doc<'a> {
    kind: &'a str,
    day: &'a str,
    amount: &'a str,
    /// Foreign units per euro.
    rate: Option<&'a str>,
    booked: bool,
    tax_rate: Option<&'a str>,
}

const SALE: Doc<'static> = Doc {
    kind: "standard",
    day: "2026-03-01",
    amount: "1000.00",
    rate: None,
    booked: true,
    tax_rate: None,
};

async fn invoice(db: &PgPool, entity: &str, doc: &Doc<'_>) -> String {
    let id = generate_id("inv");
    sqlx::query(
        "insert into invoices (id, entity_id, contact_id, type, status, issue_date, due_date, currency, exchange_rate, journal_entry_id) \
         values ($1, $2, 'par_x', $3, case when $5 then 'finalized' else 'draft' end, $4::timestamp, $4::timestamp, \
                 case when $6::text is null then 'EUR' else 'USD' end, $6::numeric, case when $5 then 'jre_x' end)",
    )
    .bind(&id)
    .bind(entity)
    .bind(doc.kind)
    .bind(doc.day)
    .bind(doc.booked)
    .bind(doc.rate)
    .execute(db)
    .await
    .expect("invoice");
    sqlx::query(
        "insert into invoice_items (id, entity_id, invoice_id, description, unit_price, line_total, tax_rate_id) \
         values ($1, $2, $3, 'Work', $4::numeric, $4::numeric, $5)",
    )
    .bind(generate_id("ini"))
    .bind(entity)
    .bind(&id)
    .bind(doc.amount)
    .bind(doc.tax_rate)
    .execute(db)
    .await
    .expect("line");
    id
}

#[tokio::test]
#[allow(clippy::too_many_lines, reason = "one year, invoice by invoice")]
async fn the_turnover_of_the_year_against_the_limit() {
    let Ok(url) = std::env::var("WELDSUITE_TEST_TENANT_URL") else {
        eprintln!("WELDSUITE_TEST_TENANT_URL not set; skipping");
        return;
    };
    let db = master_pool(&url, 2).expect("tenant pool");
    let id = generate_id("ent");
    let entity = json!({
        "id": id, "jurisdictionCode": "NL", "baseCurrency": "EUR",
        "jurisdictionSettings": { "kor": { "enabled": true, "startDate": "2026-01-01" } },
    });
    let on = |day: &'static str| status(&db, &entity, day, None);

    invoice(&db, &id, &SALE).await;
    // 1,100 dollars at 1.10 dollars per euro.
    let dollars = Doc {
        amount: "1100.00",
        rate: Some("1.10"),
        ..SALE
    };
    invoice(&db, &id, &dollars).await;
    let credit = Doc {
        kind: "credit_note",
        amount: "250.00",
        ..SALE
    };
    invoice(&db, &id, &credit).await;
    // Not booked, another year, taxed in another country: not counted.
    invoice(
        &db,
        &id,
        &Doc {
            booked: false,
            ..SALE
        },
    )
    .await;
    invoice(
        &db,
        &id,
        &Doc {
            day: "2025-12-31",
            ..SALE
        },
    )
    .await;
    invoice(
        &db,
        &id,
        &Doc {
            tax_rate: Some("oss:DE:standard:goods"),
            ..SALE
        },
    )
    .await;
    let service = generate_id("txr");
    sqlx::query(
        "insert into tax_rates (id, entity_id, name, rate, type, jurisdiction_code, tax_category_code) \
         values ($1, $2, 'EU service', 0, 'sales', 'NL', 'eu_b2b_service')",
    )
    .bind(&service)
    .bind(&id)
    .execute(&db)
    .await
    .expect("rate");
    invoice(
        &db,
        &id,
        &Doc {
            tax_rate: Some(&service),
            ..SALE
        },
    )
    .await;

    let now = on("2026-06-30").await.expect("status");
    assert_eq!(now["turnover"], 1750);
    assert_eq!(now["limit"], 20_000);
    assert_eq!(now["level"], "ok");
    assert_eq!(now["active"], true);
    assert_eq!(now["crossedBy"], Value::Null);
    let before = on("2025-06-30").await.expect("status");
    assert_eq!(
        (&before["turnover"], &before["active"]),
        (&json!(1000), &json!(false))
    );

    let near = Doc {
        day: "2026-05-01",
        amount: "14250.00",
        ..SALE
    };
    invoice(&db, &id, &near).await;
    assert_eq!(on("2026-06-30").await.expect("status")["level"], "near");

    // A draft is not turnover yet, but its own amount is known.
    let last = Doc {
        day: "2026-07-01",
        amount: "4000.01",
        booked: false,
        ..SALE
    };
    let draft = invoice(&db, &id, &last).await;
    let added = invoice_turnover(&db, &draft, "EUR").await.expect("added");
    assert!((added - 4000.01).abs() < 0.001);

    let crossing = invoice(
        &db,
        &id,
        &Doc {
            booked: true,
            ..last
        },
    )
    .await;
    let over = on("2026-12-31").await.expect("status");
    assert_eq!(over["level"], "over");
    assert_eq!(over["crossedBy"]["invoiceId"], json!(crossing));
    assert_eq!(over["crossedBy"]["issueDate"], "2026-07-01");
    let without = status(&db, &entity, "2026-12-31", Some(&crossing)).await;
    assert_eq!(without.expect("status")["level"], "near");
}
