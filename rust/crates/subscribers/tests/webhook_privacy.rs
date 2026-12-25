//! What an outgoing webhook tells about a `WeldDrive` file, from a Duo or
//! Family and from a business workspace: a receiver gets a family member's
//! file as ids, without its name.
//!
//! Runs when `WELDSUITE_TEST_TENANT_URL` is set; otherwise it returns early.
//! Every row here has a `_whp_` id and is removed before and after. Nothing
//! listens at the webhook's address: the payload is read from the delivery
//! that is kept for the retry.

#![allow(
    clippy::disallowed_methods,
    reason = "test fixtures are written in SQL"
)]

use serde_json::{Value, json};
use sqlx::postgres::{PgConnectOptions, PgPoolOptions};
use weldsuite_db::{PERSONAL_APPLICATION_NAME, PgPool};
use weldsuite_subscribers::WebhookHttp;
use weldsuite_subscribers::event::HubEvent;
use weldsuite_subscribers::webhooks::dispatch_webhook_deliveries;

const CLEANUP: &str = "
    delete from webhook_deliveries where webhook_id = 'whk_whp_1';
    delete from external_webhooks where id = 'whk_whp_1';
";

const SEED: &str = r#"
    insert into external_webhooks (id, name, url, events, secret, status, created_by) values
        ('whk_whp_1', 'Files', 'http://127.0.0.1:9/', '["file.moved","company.created"]', 's', 'active', 'u_whp');
"#;

/// The `data` a receiver gets of an event about `entity_type`.
async fn sent(db: &PgPool, entity_type: &str, action: &str) -> Value {
    let id = format!("evt_whp_{entity_type}");
    let event = json!({
        "id": id, "entityType": entity_type, "action": action, "entityId": "x1",
        "data": { "id": "x1", "folderId": "f1", "name": "zebra.txt" },
        "metadata": { "workspaceId": "org_whp", "userId": "u_whp" },
    });
    let event = HubEvent::parse(event.to_string().as_bytes()).expect("an event");
    let http = WebhookHttp::new(true).expect("client");
    dispatch_webhook_deliveries(db, &http, "org_whp", &event).await;
    let payload: String = sqlx::query_scalar(
        "select payload::text from webhook_deliveries where webhook_id = 'whk_whp_1' and event_id = $1",
    )
    .bind(&id)
    .fetch_one(db)
    .await
    .expect("a delivery");
    let mut payload: Value = serde_json::from_str(&payload).expect("JSON");
    // Kept as a JSON string or as the object itself.
    if let Some(text) = payload.as_str() {
        payload = serde_json::from_str(text).expect("JSON");
    }
    payload["data"].clone()
}

#[tokio::test]
async fn a_receiver_gets_no_file_names_from_a_family() {
    let Ok(url) = std::env::var("WELDSUITE_TEST_TENANT_URL") else {
        eprintln!("WELDSUITE_TEST_TENANT_URL is not set; skipping");
        return;
    };
    let options: PgConnectOptions = url.parse().expect("url");
    let pool = |options| {
        PgPoolOptions::new()
            .max_connections(2)
            .connect_lazy_with(options)
    };
    let family = pool(options.clone().application_name(PERSONAL_APPLICATION_NAME));
    let business = pool(options);
    let whole = json!({ "id": "x1", "folderId": "f1", "name": "zebra.txt" });
    let ids = json!({ "id": "x1", "folderId": "f1" });
    for (db, file) in [(&family, &ids), (&business, &whole)] {
        sqlx::raw_sql(CLEANUP).execute(db).await.expect("cleanup");
        sqlx::raw_sql(SEED).execute(db).await.expect("seed");
        assert_eq!(&sent(db, "file", "moved").await, file);
        assert_eq!(sent(db, "company", "created").await, whole);
    }
    sqlx::raw_sql(CLEANUP)
        .execute(&business)
        .await
        .expect("cleanup");
}
