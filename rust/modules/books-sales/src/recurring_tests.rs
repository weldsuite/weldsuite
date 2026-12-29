//! Runs of a recurring invoice on the real tenant schema. Skipped without
//! `WELDSUITE_TEST_TENANT_URL`.

#![allow(
    clippy::disallowed_methods,
    clippy::unwrap_used,
    reason = "test fixtures are written in SQL"
)]

use serde_json::{Value, json};
use sqlx::PgPool;
use weldsuite_books_domain::sales_tax::document_tax::Runtime;

use crate::recurring::{SystemGenerateError, generate_recurring_invoice_as_system};
use crate::test_support::{World, customer, entity, fresh, row_of};

async fn schedule(db: &PgPool, entity: &str, next: &str, price: f64) -> String {
    let contact = customer(db, "Monthly", false).await;
    let id = fresh("ri");
    sqlx::query(
        "insert into recurring_invoices \
           (id, entity_id, contact_id, frequency, next_issue_date, status, template_data) \
         values ($1, $2, $3, 'monthly', $4::timestamp, 'active', $5)",
    )
    .bind(&id)
    .bind(entity)
    .bind(&contact)
    .bind(next)
    .bind(json!({
        "currency": "EUR",
        "items": [{ "description": "Hosting", "quantity": 1, "unitPrice": price }],
    }))
    .execute(db)
    .await
    .unwrap();
    id
}

async fn run(db: &PgPool, id: &str) -> Result<String, SystemGenerateError> {
    let rec = row_of(db, "recurring_invoices", id).await;
    let runtime = Runtime::default();
    generate_recurring_invoice_as_system(db, &runtime, &camel(&rec))
        .await
        .map(|made| made.invoice_id)
}

/// The row with the keys the API gives it.
fn camel(row: &Value) -> Value {
    let keys = row.as_object().unwrap().iter().map(|(key, value)| {
        let mut parts = key.split('_');
        let first = parts.next().unwrap_or_default().to_owned();
        let name = parts.fold(first, |name, part| {
            name + &part[..1].to_uppercase() + &part[1..]
        });
        (name, value.clone())
    });
    Value::Object(keys.collect())
}

async fn state_of(db: &PgPool, id: &str) -> (String, String, Option<i32>, i64) {
    sqlx::query_as(
        "select next_issue_date::date::text, status, day_of_month, \
           (select count(*) from invoices where recurring_invoice_id = r.id) \
         from recurring_invoices r where id = $1",
    )
    .bind(id)
    .fetch_one(db)
    .await
    .unwrap()
}

#[tokio::test]
async fn a_failed_run_leaves_its_period_due() {
    let Some(w) = World::new() else { return };
    let entity = entity(&w.db, "Monthly B.V.", "nl", None).await;
    // More than an amount column holds: the invoice cannot be stored.
    let id = schedule(&w.db, &entity, "2026-10-15", 1e20).await;
    let failed = run(&w.db, &id).await;
    assert!(
        matches!(failed, Err(SystemGenerateError::Failed(_))),
        "{failed:?}"
    );
    assert_eq!(
        state_of(&w.db, &id).await,
        ("2026-10-15".to_owned(), "active".to_owned(), None, 0)
    );
}

#[tokio::test]
async fn a_schedule_on_the_31st_keeps_its_day() {
    let Some(w) = World::new() else { return };
    let entity = entity(&w.db, "Monthly B.V.", "nl", None).await;
    let id = schedule(&w.db, &entity, "2026-08-31", 10.0).await;
    for (next, made) in [("2026-09-30", 1), ("2026-10-31", 2)] {
        run(&w.db, &id).await.unwrap();
        assert_eq!(
            state_of(&w.db, &id).await,
            (next.to_owned(), "active".to_owned(), Some(31), made)
        );
    }
}
