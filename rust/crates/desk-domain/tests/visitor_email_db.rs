//! Which visitor an inbound email belongs to, against the real tenant schema
//! (`WELDSUITE_TEST_TENANT_URL`, built by `scripts/rust-test-db.ts`; the test
//! skips without it): a widget visitor is matched only on a verified email,
//! never on one it typed. Addresses are fresh, so runs share the database.

#![allow(
    clippy::disallowed_methods,
    reason = "test fixtures are written in SQL"
)]

use sqlx::PgPool;
use weldsuite_desk_domain::email::{IngestEmail, ingest_desk_email};
use weldsuite_desk_domain::webchat::visitor_by_email;
use weldsuite_kit::generate_id;

async fn tenant() -> Option<PgPool> {
    let url = std::env::var("WELDSUITE_TEST_TENANT_URL").ok()?;
    Some(PgPool::connect(&url).await.expect("the tenant database"))
}

/// A visitor row: `widget` for one the widget made, `verified` for a proven
/// email.
async fn visitor(db: &PgPool, email: &str, widget: Option<&str>, verified: bool) -> String {
    let id = generate_id("dvis");
    sqlx::query(
        "insert into desk_visitors (id, name, email, widget_id, verified_email, verified_at)
         values ($1, 'Visitor', $2, $3, $4, case when $4 is null then null else now() end)",
    )
    .bind(&id)
    .bind(email)
    .bind(widget)
    .bind(verified.then_some(email))
    .execute(db)
    .await
    .expect("visitor");
    id
}

/// Everything this test writes, so no row of it outlives the run.
const CLEANUP: &str = "
    delete from desk_messages where conversation_id in
        (select id from desk_conversations where email like '%@visitor-email.test');
    delete from desk_conversations where email like '%@visitor-email.test';
    delete from desk_visitors where email like '%@visitor-email.test';
";

fn address() -> String {
    format!("{}@visitor-email.test", generate_id("t").to_lowercase())
}

#[tokio::test]
async fn a_typed_widget_email_never_claims_inbound_mail() {
    let Some(db) = tenant().await else {
        return;
    };
    sqlx::raw_sql(CLEANUP).execute(&db).await.expect("cleanup");

    // A widget visitor typed someone's address: not theirs to receive.
    let email = address();
    let typed = visitor(&db, &email, Some("wdg_visitor_email_test"), false).await;
    assert_eq!(visitor_by_email(&db, &email).await.expect("lookup"), None);
    let ingested = ingest_desk_email(
        &db,
        IngestEmail {
            from_email: &email,
            to_address: "support@visitor-email.test",
            subject: "My invoice",
            body: "Hello",
            rfc_message_id: &format!("<{}@visitor-email.test>", generate_id("m")),
            ..IngestEmail::default()
        },
    )
    .await
    .expect("ingested");
    let owner = ingested.conversation["visitorId"]
        .as_str()
        .expect("visitor");
    assert_ne!(owner, typed);
    // The next email from the address finds the visitor its first one made.
    let found = visitor_by_email(&db, &email).await.expect("lookup");
    assert_eq!(found.as_ref().and_then(|v| v["id"].as_str()), Some(owner));

    // A widget visitor verified for an address is its owner.
    let email = address();
    let verified = visitor(&db, &email, Some("wdg_visitor_email_test"), true).await;
    let found = visitor_by_email(&db, &email).await.expect("lookup");
    assert_eq!(
        found.as_ref().and_then(|v| v["id"].as_str()),
        Some(verified.as_str())
    );

    // A visitor that came in by email is matched on its email.
    let email = address();
    let mailed = visitor(&db, &email, None, false).await;
    let found = visitor_by_email(&db, &email).await.expect("lookup");
    assert_eq!(
        found.as_ref().and_then(|v| v["id"].as_str()),
        Some(mailed.as_str())
    );
    sqlx::raw_sql(CLEANUP).execute(&db).await.expect("cleanup");
}
