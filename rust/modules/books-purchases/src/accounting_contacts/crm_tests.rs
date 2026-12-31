//! What a contact made in `WeldBooks` leaves in `WeldCRM`
//! (`WELDSUITE_TEST_TENANT_URL`; the test returns early without it).

#![allow(
    clippy::disallowed_methods,
    clippy::unwrap_used,
    reason = "test fixtures are read with SQL; each test is one scenario read top to bottom"
)]

use serde_json::{Value, json};
use sqlx::PgPool;

use super::body::{normalize, read_payload};
use super::create_contact;
use crate::test_support::{World, answer_of, company, fresh};
use weldsuite_kit::validation::Issues;

async fn create(world: &World, entity: &str, body: &Value) -> Value {
    let body = normalize(body, false);
    let mut issues = Issues::default();
    let mut data = issues
        .object(&body)
        .map(|fields| read_payload(&mut issues, fields, false))
        .unwrap();
    let reply = create_contact(&world.caller(entity), &world.state, &mut data)
        .await
        .unwrap()
        .unwrap_or_else(|_| panic!("refused"));
    let (status, answer) = answer_of(reply).await;
    assert_eq!(status, 201, "{answer}");
    answer["data"].clone()
}

async fn in_crm(db: &PgPool, table: &str, id: &Value) -> bool {
    sqlx::query_scalar(sqlx::AssertSqlSafe(format!(
        "select in_crm from {table} where id = $1"
    )))
    .bind(id.as_str().unwrap())
    .fetch_one(db)
    .await
    .unwrap()
}

#[tokio::test]
async fn a_new_contact_stays_out_of_weldcrm_and_a_linked_record_stays_in() {
    let Some(world) = World::new() else { return };
    let db = &world.db;
    let entity = company(db, "NL91ABNA0417164300").await.entity;
    let tag = fresh("t").to_lowercase();

    let business = create(
        &world,
        &entity,
        &json!({
            "kind": "company", "name": "Books Only", "companyName": "Books Only",
            "contactPerson": { "firstName": "Ann", "email": format!("ann-{tag}@books.test") },
        }),
    )
    .await;
    assert_eq!(business["inCrm"], json!(false));
    assert!(!in_crm(db, "companies", &business["companyId"]).await);
    assert_eq!(business["contactPerson"]["inCrm"], json!(false));
    assert!(!in_crm(db, "people", &business["contactPerson"]["personId"]).await);

    let person = create(
        &world,
        &entity,
        &json!({ "kind": "person", "name": "Bob Lee", "email": format!("bob-{tag}@books.test") }),
    )
    .await;
    assert_eq!(person["inCrm"], json!(false));
    assert!(!in_crm(db, "people", &person["personId"]).await);

    // Records already in WeldCRM keep their place when a contact links them.
    let (com, per) = (fresh("com"), fresh("per"));
    sqlx::query("insert into companies (id, name, display_name) values ($1, 'Known', 'Known')")
        .bind(&com)
        .execute(db)
        .await
        .unwrap();
    sqlx::query("insert into people (id, first_name, display_name) values ($1, 'Eve', 'Eve')")
        .bind(&per)
        .execute(db)
        .await
        .unwrap();
    let known = create(
        &world,
        &entity,
        &json!({ "kind": "company", "name": "Known", "companyId": com }),
    )
    .await;
    assert_eq!(known["inCrm"], json!(true));
    let eve = create(
        &world,
        &entity,
        &json!({ "kind": "person", "name": "Eve", "personId": per }),
    )
    .await;
    assert_eq!(eve["inCrm"], json!(true));
}
