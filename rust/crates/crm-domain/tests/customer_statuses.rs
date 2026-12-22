//! Customer statuses against the real tenant schema (built from the journaled
//! migrations by `scripts/rust-test-db.ts`, as CI does): the built-in ones are
//! rows, added once however many requests add them; a deleted one stays
//! deleted and stops being a valid status; a new company gets the first
//! status; and a write that wants a deleted built-in gets the default.
//!
//! Runs when `WELDSUITE_TEST_TENANT_URL` is set; otherwise it returns early.

#![allow(
    clippy::disallowed_methods,
    reason = "test fixtures are written in SQL"
)]

use serde_json::{Map, json};
use tokio::sync::Mutex;
use weldsuite_crm_domain::customer_statuses::{
    BUILT_IN_STATUSES, built_in_id, default_status, ensure_built_ins, status_or_default,
};
use weldsuite_crm_domain::validation::load_status_lookup;
use weldsuite_db::PgPool;

/// The tests share the workspace's statuses, and each changes which one is the
/// default or valid, so they take turns.
static STATUSES: Mutex<()> = Mutex::const_new(());

/// Soft-delete (`true`) or bring back (`false`) a status by id.
async fn set_deleted(db: &PgPool, id: &str, deleted: bool) {
    sqlx::query(
        "update crm_customer_statuses
            set deleted_at = case when $2 then now() else null end
          where id = $1",
    )
    .bind(id)
    .bind(deleted)
    .execute(db)
    .await
    .expect("status");
}

#[tokio::test]
async fn built_in_statuses_are_rows_a_workspace_can_delete() {
    let Ok(url) = std::env::var("WELDSUITE_TEST_TENANT_URL") else {
        return;
    };
    let _turn = STATUSES.lock().await;
    let db = PgPool::connect(&url).await.expect("tenant database");

    // Two requests at once add each built-in once.
    let (first, second) = tokio::join!(ensure_built_ins(&db), ensure_built_ins(&db));
    first.expect("built-ins");
    second.expect("built-ins again");
    let ids: Vec<String> = BUILT_IN_STATUSES
        .iter()
        .map(|status| built_in_id(status.slug))
        .collect();
    let rows: Vec<(String, String)> =
        sqlx::query_as("select id, slug from crm_customer_statuses where id = any($1)")
            .bind(&ids)
            .fetch_all(&db)
            .await
            .expect("built-in rows");
    assert_eq!(rows.len(), BUILT_IN_STATUSES.len(), "{rows:?}");
    for (id, slug) in &rows {
        assert_eq!(id, &built_in_id(slug));
    }

    // Deleted, a built-in is no longer a status a record can have, and it
    // isn't added again.
    let blacklisted = built_in_id("blacklisted");
    set_deleted(&db, &blacklisted, true).await;
    ensure_built_ins(&db)
        .await
        .expect("built-ins after a delete");
    let lookup = load_status_lookup(&db).await.expect("lookup");
    assert!(!lookup.keys.contains("blacklisted"));
    let live: Option<String> = sqlx::query_scalar(
        "select id from crm_customer_statuses where id = $1 and deleted_at is null",
    )
    .bind(&blacklisted)
    .fetch_optional(&db)
    .await
    .expect("deleted built-in");
    assert_eq!(live, None);
    let wanted = status_or_default(&db, "blacklisted")
        .await
        .expect("status or default");
    assert_eq!(wanted, default_status(&db).await.expect("default"));
    set_deleted(&db, &blacklisted, false).await;
    let lookup = load_status_lookup(&db).await.expect("lookup");
    assert!(lookup.keys.contains("blacklisted"));
    assert_eq!(
        status_or_default(&db, "blacklisted").await.expect("live"),
        "blacklisted"
    );
}

#[tokio::test]
async fn a_new_company_gets_the_first_status() {
    let Ok(url) = std::env::var("WELDSUITE_TEST_TENANT_URL") else {
        return;
    };
    let _turn = STATUSES.lock().await;
    let db = PgPool::connect(&url).await.expect("tenant database");
    ensure_built_ins(&db).await.expect("built-ins");
    let tag = weldsuite_kit::generate_id("t").to_lowercase();
    let slug = format!("first_{}", &tag[tag.len().saturating_sub(10)..]);
    let status_id = format!("ccst_{slug}");
    let lowest: i32 =
        sqlx::query_scalar("select coalesce(min(sort_order), 0) from crm_customer_statuses")
            .fetch_one(&db)
            .await
            .expect("lowest sort order");
    sqlx::query(
        "insert into crm_customer_statuses (id, name, slug, color, sort_order)
         values ($1, 'First', $2, 'teal', $3)",
    )
    .bind(&status_id)
    .bind(&slug)
    .bind(lowest - 1)
    .execute(&db)
    .await
    .expect("first status");

    assert_eq!(default_status(&db).await.expect("default"), slug);
    let lookup = load_status_lookup(&db).await.expect("lookup");
    assert_eq!(lookup.default, slug);
    let mut input = Map::new();
    input.insert("name".into(), json!(format!("Statusless {tag}")));
    let company = weldsuite_crm_domain::companies::create_company(&db, &input, None)
        .await
        .expect("company");
    let given = company
        .get("status")
        .and_then(serde_json::Value::as_str)
        .map(str::to_owned);
    let id = company
        .get("id")
        .and_then(serde_json::Value::as_str)
        .unwrap_or_default()
        .to_owned();

    for statement in [
        "delete from parties where company_id = $1",
        "delete from companies where id = $1",
    ] {
        sqlx::query(statement)
            .bind(&id)
            .execute(&db)
            .await
            .expect(statement);
    }
    sqlx::query("delete from crm_customer_statuses where id = $1")
        .bind(&status_id)
        .execute(&db)
        .await
        .expect("clean up");
    assert_eq!(given.as_deref(), Some(slug.as_str()));
}
