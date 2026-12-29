//! The audit log names an invoice or bill by its number, also when the event
//! has no number of its own (`invoice:sent` carries only ids).
//!
//! Runs when `WELDSUITE_TEST_TENANT_URL` is set; otherwise it returns early.
//! Every row here has an `_adn_` id and is removed before and after.

#![allow(
    clippy::disallowed_methods,
    reason = "test fixtures are written in SQL"
)]

use weldsuite_db::PgPool;
use weldsuite_subscribers::{HubEvent, audit::write_audit_log};

const CLEANUP: &str = "
    delete from audit_logs where entity_id like '%\\_adn\\_%';
    delete from invoices where id like 'inv\\_adn\\_%';
    delete from bills where id like 'bill\\_adn\\_%';
";

const SEED: &str = "
    insert into invoices (id, invoice_number, contact_id, contact_name, status, issue_date, due_date, entity_id) values
        ('inv_adn_1', 'INV-ADN-7', 'con_adn', 'Acme', 'sent', '2026-11-01', '2026-12-01', 'ent_adn');
    insert into bills (id, bill_number, contact_id, contact_name, status, issue_date, due_date, entity_id) values
        ('bill_adn_1', 'BILL-ADN-7', 'con_adn', 'Acme', 'open', '2026-11-01', '2026-12-01', 'ent_adn');
";

/// The description the event's audit row gets.
async fn description_of(db: &PgPool, entity_type: &str, entity_id: &str) -> String {
    let event = serde_json::json!({
        "id": format!("evt_adn_{entity_id}"),
        "eventType": format!("{entity_type}:sent"),
        "entityType": entity_type,
        "entityId": entity_id,
        "action": "sent",
        "data": { "id": entity_id },
        "metadata": { "workspaceId": "ws_adn" },
    });
    let event = HubEvent::parse(event.to_string().as_bytes()).expect("an event");
    write_audit_log(db, &event).await.expect("written");
    let (description,): (String,) =
        sqlx::query_as("select description from audit_logs where entity_id = $1")
            .bind(entity_id)
            .fetch_one(db)
            .await
            .expect("the row");
    description
}

#[tokio::test]
async fn an_event_without_a_number_still_names_the_document() {
    let Ok(url) = std::env::var("WELDSUITE_TEST_TENANT_URL") else {
        eprintln!("WELDSUITE_TEST_TENANT_URL is not set; skipping");
        return;
    };
    let db = PgPool::connect(&url).await.expect("the test database");
    sqlx::raw_sql(CLEANUP).execute(&db).await.expect("cleanup");
    sqlx::raw_sql(SEED).execute(&db).await.expect("seed");

    let invoice = description_of(&db, "invoice", "inv_adn_1").await;
    let bill = description_of(&db, "bill", "bill_adn_1").await;

    sqlx::raw_sql(CLEANUP).execute(&db).await.expect("cleanup");
    assert!(invoice.contains("INV-ADN-7"), "{invoice}");
    assert!(bill.contains("BILL-ADN-7"), "{bill}");
}
