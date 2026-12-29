//! An invoice to a consumer in Germany under the One-Stop Shop, from the
//! request through the ledger to the quarterly return. Skipped without
//! `WELDSUITE_TEST_TENANT_URL`.

#![allow(
    clippy::disallowed_methods,
    clippy::unwrap_used,
    clippy::too_many_lines,
    reason = "test fixtures are written in SQL; each test is one scenario read top to bottom"
)]

use axum::body::Bytes;
use axum::extract::{Path, State};
use http::HeaderMap;
use serde_json::{Value, json};
use weldsuite_books_domain::document_posting::load_entity;
use weldsuite_books_domain::oss::{Quarter, quarter_return, status};

use crate::invoices::{actions, write};
use crate::test_support::{World, answer_of, customer, entity, fresh};

const GOODS: &str = "oss:DE:standard:goods";

async fn seller(world: &World, oss_from: Option<&str>, settings: Option<Value>) -> String {
    let ent = entity(&world.db, "Webwinkel B.V.", "nl-NL", settings).await;
    for (code, name, kind, side) in [
        ("1300", "Debiteuren", "asset", "debit"),
        ("8000", "Omzet", "revenue", "credit"),
        ("1700", "Btw", "liability", "credit"),
    ] {
        sqlx::query(
            "insert into accounts (id, entity_id, code, name, type, normal_side) values ($1, $2, $3, $4, $5, $6)",
        )
        .bind(fresh("acc"))
        .bind(&ent)
        .bind(code)
        .bind(name)
        .bind(kind)
        .bind(side)
        .execute(&world.db)
        .await
        .unwrap();
    }
    if let Some(from) = oss_from {
        sqlx::query(
            "insert into legal_entity_registrations (id, entity_id, type, number, valid_from) \
             values ($1, $2, 'oss', 'NL123456789B01', $3::date)",
        )
        .bind(fresh("reg"))
        .bind(&ent)
        .bind(from)
        .execute(&world.db)
        .await
        .unwrap();
    }
    ent
}

/// The answer to creating an invoice of one line for a consumer in `country`.
async fn create(
    world: &World,
    ent: &str,
    (rate, price, day, country): (&str, &str, &str, &str),
) -> (u16, Value) {
    let contact = customer(&world.db, "Hans Muster", true).await;
    let body = json!({
        "contactId": contact, "issueDate": day, "dueDate": day,
        "billingAddress": { "line1": "Hauptstr. 1", "city": "Berlin", "postalCode": "10115", "country": country },
        "items": [{ "description": "Lampe", "quantity": "1", "unitPrice": price, "taxRateId": rate }],
    });
    answer_of(
        write::create(
            world.caller(ent),
            State(world.state.clone()),
            json_headers(),
            Bytes::from(body.to_string()),
        )
        .await,
    )
    .await
}

fn json_headers() -> HeaderMap {
    let mut headers = HeaderMap::new();
    headers.insert("content-type", "application/json".parse().unwrap());
    headers
}

async fn finalize(world: &World, ent: &str, id: &str) -> (u16, Value) {
    answer_of(
        actions::finalize(
            world.caller(ent),
            State(world.state.clone()),
            Path(id.to_owned()),
        )
        .await,
    )
    .await
}

/// Create and book an invoice; its id and the answer to booking it.
async fn booked(world: &World, ent: &str, sale: (&str, &str, &str, &str)) -> (String, Value) {
    let (code, made) = create(world, ent, sale).await;
    assert_eq!(code, 201, "{made}");
    let id = made["data"]["id"].as_str().unwrap().to_owned();
    let (code, answer) = finalize(world, ent, &id).await;
    assert_eq!(code, 200, "{answer}");
    (id, answer)
}

async fn own_rate(world: &World, ent: &str) -> String {
    let id = fresh("txr");
    sqlx::query(
        "insert into tax_rates (id, entity_id, name, rate, type, jurisdiction_code, tax_category_code) \
         values ($1, $2, 'BTW 21%', 21, 'sales', 'NL', 'standard')",
    )
    .bind(&id)
    .bind(ent)
    .execute(&world.db)
    .await
    .unwrap();
    id
}

#[tokio::test]
async fn a_german_consumer_pays_german_vat_and_the_return_shows_it() {
    let Some(world) = World::new() else { return };
    let ent = seller(&world, Some("2026-04-01"), None).await;

    // Not registered yet on this date.
    let (code, refused) = create(&world, &ent, (GOODS, "100", "2026-03-31", "DE")).await;
    assert_eq!(code, 400, "{refused}");
    assert!(refused.to_string().contains("One-Stop Shop"), "{refused}");

    let (id, _) = booked(&world, &ent, (GOODS, "100", "2026-05-10", "DE")).await;
    let row: Value = sqlx::query_scalar("select to_jsonb(t) from tax_lines t where source_id = $1")
        .bind(&id)
        .fetch_one(&world.db)
        .await
        .unwrap();
    assert_eq!(row["tax_category_code"], "oss");
    assert_eq!(row["jurisdiction_code"], "DE");
    assert_eq!(row["reporting_code"], "goods");
    assert_eq!(row["tax_rate_name"], "VAT 19% DE");
    booked(
        &world,
        &ent,
        ("oss:FR:standard:services", "50", "2026-06-30", "FR"),
    )
    .await;

    // Credited in the next quarter: a correction there, this quarter stays.
    let (code, credit) = answer_of(
        actions::credit_note(
            world.caller(&ent),
            State(world.state.clone()),
            Path(id.clone()),
        )
        .await,
    )
    .await;
    assert!(code < 300, "{credit}");
    let credit = credit["data"]["id"].as_str().unwrap().to_owned();
    sqlx::query(
        "update invoices set issue_date = '2026-08-01', due_date = '2026-08-01' where id = $1",
    )
    .bind(&credit)
    .execute(&world.db)
    .await
    .unwrap();
    let (code, answer) = finalize(&world, &ent, &credit).await;
    assert_eq!(code, 200, "{answer}");

    let row = load_entity(&world.db, &ent).await.unwrap();
    let second = quarter_return(&world.db, &row, Quarter::new(2026, 2).unwrap())
        .await
        .unwrap();
    assert_eq!(
        second["lines"],
        json!([
            { "country": "DE", "supply": "goods", "rate": 19, "taxable": 100, "tax": 19 },
            { "country": "FR", "supply": "services", "rate": 20, "taxable": 50, "tax": 10 },
        ])
    );
    assert_eq!(second["totals"], json!({ "taxable": 150, "tax": 29 }));
    assert_eq!(second["dueDate"], "2026-07-31");
    assert_eq!(second["corrections"], json!([]));
    let third = quarter_return(&world.db, &row, Quarter::new(2026, 3).unwrap())
        .await
        .unwrap();
    assert_eq!(third["lines"], json!([]));
    assert_eq!(
        third["corrections"],
        json!([{ "year": 2026, "quarter": 2, "country": "DE", "taxable": -100, "tax": -19 }])
    );
}

#[tokio::test]
async fn the_vat_must_be_the_customers_countrys() {
    let Some(world) = World::new() else { return };
    let ent = seller(&world, Some("2026-01-01"), None).await;
    let (code, made) = create(&world, &ent, (GOODS, "100", "2026-05-10", "FR")).await;
    assert_eq!(code, 201, "{made}");
    let (code, refused) = finalize(&world, &ent, made["data"]["id"].as_str().unwrap()).await;
    assert_eq!(code, 400, "{refused}");
    assert!(refused.to_string().contains("goes to FR"), "{refused}");
    // The seller's own country is no destination.
    let (code, _) = create(
        &world,
        &ent,
        ("oss:NL:standard:goods", "100", "2026-05-10", "NL"),
    )
    .await;
    assert_eq!(code, 400);
}

#[tokio::test]
async fn the_threshold_counts_consumers_abroad_and_warns() {
    let Some(world) = World::new() else { return };
    let ent = seller(&world, None, None).await;
    let rate = own_rate(&world, &ent).await;
    let level = async |day: &'static str| {
        let row = load_entity(&world.db, &ent).await.unwrap();
        status(&world.db, &row, day, None).await.unwrap()
    };
    let (_, fine) = booked(&world, &ent, (&rate, "8500", "2026-03-01", "DE")).await;
    assert!(!fine.to_string().contains("threshold"), "{fine}");
    // At home and outside the EU: not counted.
    booked(&world, &ent, (&rate, "5000", "2026-03-02", "NL")).await;
    booked(&world, &ent, (&rate, "5000", "2026-03-02", "US")).await;
    let near = level("2026-06-01").await;
    assert_eq!(
        (&near["turnover"], &near["level"]),
        (&json!(8500), &json!("near"))
    );

    let (over, told) = booked(&world, &ent, (&rate, "2000", "2026-04-01", "FR")).await;
    assert!(told.to_string().contains("consumer in FR"), "{told}");
    let now = level("2026-06-01").await;
    assert_eq!(now["level"], "over");
    assert_eq!(now["crossedBy"]["invoiceId"], over.as_str());
    // The year after the threshold was passed is over from its first day.
    let next = level("2027-01-01").await;
    assert_eq!(
        (&next["turnover"], &next["level"]),
        (&json!(0), &json!("over"))
    );
    assert_eq!(next["registered"], false);
}

#[tokio::test]
async fn a_seller_in_the_kor_still_charges_the_other_countrys_vat() {
    let Some(world) = World::new() else { return };
    let kor = json!({ "kor": { "enabled": true, "startDate": "2026-01-01" } });
    let ent = seller(&world, Some("2026-01-01"), Some(kor)).await;
    let (id, _) = booked(&world, &ent, (GOODS, "100", "2026-05-10", "DE")).await;
    let tax: String = sqlx::query_scalar("select tax_total::text from invoices where id = $1")
        .bind(&id)
        .fetch_one(&world.db)
        .await
        .unwrap();
    assert_eq!(tax, "19.00");
}

#[tokio::test]
async fn the_eu_kor_counts_turnover_per_country_and_in_the_whole_eu() {
    use weldsuite_books_domain::eu_kor;
    let Some(world) = World::new() else { return };
    let scheme = json!({ "euKor": {
        "startDate": "2026-01-01",
        "countries": [{ "country": "DE", "limit": 5000 }, { "country": "FR", "limit": null }],
    } });
    let ent = seller(&world, None, Some(scheme)).await;
    let rate = own_rate(&world, &ent).await;
    booked(&world, &ent, (&rate, "5000", "2026-02-01", "NL")).await;
    // Below the threshold for sales to consumers abroad: Dutch turnover.
    let (_, fine) = booked(&world, &ent, ("", "8000", "2026-03-01", "DE")).await;
    assert_eq!(fine["warnings"].to_string().matches("EU-KOR").count(), 0);
    // The invoice that passes it, and those after it, count there; the lines
    // should have no VAT.
    let (_, told) = booked(&world, &ent, (&rate, "4500", "2026-04-01", "DE")).await;
    assert!(told.to_string().contains("(EU-KOR) in DE"), "{told}");
    let (last, told) = booked(&world, &ent, ("", "90000", "2026-05-01", "FR")).await;
    assert!(!told.to_string().contains("One-Stop Shop"), "{told}");

    let row = load_entity(&world.db, &ent).await.unwrap();
    let of = async |quarter: u8| {
        let quarter = Quarter::new(2026, quarter).unwrap();
        eu_kor::statement(&world.db, &row, quarter).await.unwrap()
    };
    let first = of(1).await;
    assert_eq!(
        first["lines"],
        json!([{ "country": "NL", "turnover": 13000 }])
    );
    assert_eq!(first["registered"], true);
    assert_eq!(first["dueDate"], "2026-04-30");
    let second = of(2).await;
    assert_eq!(
        second["lines"],
        json!([
            { "country": "NL", "turnover": 0 },
            { "country": "DE", "turnover": 4500 },
            { "country": "FR", "turnover": 90000 },
        ])
    );
    assert_eq!(second["total"], 94500);

    let year = eu_kor::status(&world.db, &row, "2026-12-01").await.unwrap();
    assert_eq!(year["turnover"], 107_500);
    assert_eq!(year["level"], "over");
    assert_eq!(year["crossedBy"]["invoiceId"], last.as_str());
    let levels: Vec<String> = year["countries"]
        .as_array()
        .unwrap()
        .iter()
        .map(|c| format!("{} {} {}", c["country"], c["exempt"], c["level"]))
        .collect();
    assert_eq!(
        levels,
        [
            "\"DE\" true \"near\"",
            "\"FR\" true \"ok\"",
            "\"NL\" false \"ok\""
        ]
    );

    // The limits are in euros: they say nothing about books in another currency.
    let mut other = row.clone();
    other["baseCurrency"] = json!("USD");
    let other = eu_kor::status(&world.db, &other, "2026-12-01")
        .await
        .unwrap();
    assert_eq!(
        (&other["level"], &other["limit"]),
        (&json!("ok"), &Value::Null)
    );
    assert_eq!(other["active"], true);
}

#[tokio::test]
async fn the_threshold_in_euros_is_not_held_against_another_currency() {
    let Some(world) = World::new() else { return };
    let ent = seller(&world, None, None).await;
    let rate = own_rate(&world, &ent).await;
    booked(&world, &ent, (&rate, "50000", "2026-03-01", "DE")).await;
    let mut row = load_entity(&world.db, &ent).await.unwrap();
    row["baseCurrency"] = json!("SEK");
    let now = status(&world.db, &row, "2026-06-01", None).await.unwrap();
    assert_eq!((&now["level"], &now["limit"]), (&json!("ok"), &Value::Null));
    assert_eq!(now["available"], true);
}
