//! Finding the company of a website (`domain`), against the real tenant
//! schema (built by `scripts/rust-test-db.ts`, as CI does).
//!
//! Runs when `WELDSUITE_TEST_TENANT_URL` is set; otherwise it returns early.

use serde_json::{Map, Value, json};
use weldsuite_crm_domain::companies::{
    CompanyFilter, ListOptions, add_company_to_crm, create_company, list_companies,
};
use weldsuite_db::PgPool;

async fn found(db: &PgPool, domain: &str) -> Vec<String> {
    let filter = CompanyFilter {
        domain: Some(domain.to_owned()),
        ..CompanyFilter::default()
    };
    let options = ListOptions {
        limit: 50,
        ..ListOptions::default()
    };
    let page = list_companies(db, &filter, &options, None)
        .await
        .unwrap_or_else(|error| panic!("domain {domain}: {error:?}"));
    let mut names: Vec<String> = page
        .data
        .iter()
        .map(|row| row["name"].as_str().unwrap_or_default().to_owned())
        .collect();
    names.sort();
    names
}

#[tokio::test]
async fn a_website_finds_its_company_and_no_look_alike() {
    let Ok(url) = std::env::var("WELDSUITE_TEST_TENANT_URL") else {
        return;
    };
    let db = PgPool::connect(&url).await.expect("tenant database");
    let site = format!(
        "{}.example",
        weldsuite_kit::generate_id("t")
            .to_lowercase()
            .replace('_', "-")
    );
    for (name, extra) in [
        (
            "Site",
            json!({ "website": format!("https://WWW.{site}/about?x=1") }),
        ),
        ("Bare", json!({ "website": site })),
        ("Mail", json!({ "email": format!("Info@{site}") })),
        (
            "Other",
            json!({ "website": format!("https://not{site}"), "email": format!("a@not{site}") }),
        ),
        (
            "Path",
            json!({ "website": format!("https://other.example/{site}") }),
        ),
    ] {
        let mut input: Map<String, Value> = extra.as_object().cloned().unwrap_or_default();
        input.insert("name".into(), json!(name));
        create_company(&db, &input, None).await.expect("company");
    }
    let all = ["Bare", "Mail", "Site"];
    assert_eq!(found(&db, &site).await, all);
    assert_eq!(found(&db, &format!("www.{site}")).await, all);
    assert_eq!(found(&db, &format!("shop.{site}")).await, all);
    assert_eq!(found(&db, "example").await, [""; 0]);
}

/// The names a list of companies named like `name` shows.
async fn listed(db: &PgPool, name: &str, outside_crm: bool) -> usize {
    let filter = CompanyFilter {
        search: Some(name.to_owned()),
        outside_crm,
        ..CompanyFilter::default()
    };
    let options = ListOptions {
        limit: 10,
        ..ListOptions::default()
    };
    list_companies(db, &filter, &options, None)
        .await
        .expect("the list")
        .data
        .len()
}

#[tokio::test]
async fn a_company_outside_weldcrm_shows_once_someone_adds_it() {
    let Ok(url) = std::env::var("WELDSUITE_TEST_TENANT_URL") else {
        return;
    };
    let db = PgPool::connect(&url).await.expect("tenant database");
    let name = weldsuite_kit::generate_id("hidden");
    let input: Map<String, Value> = [
        ("name".to_owned(), json!(name)),
        ("inCrm".to_owned(), json!(false)),
    ]
    .into_iter()
    .collect();
    let company = create_company(&db, &input, None).await.expect("created");
    let id = company["id"].as_str().expect("an id");
    assert_eq!(listed(&db, &name, false).await, 0);
    assert_eq!(listed(&db, &name, true).await, 1);

    let added = add_company_to_crm(&db, id, Some("user_1"), Some("user_1"))
        .await
        .expect("added")
        .expect("the company");
    assert_eq!(added["inCrm"], json!(true));
    assert_eq!(added["ownerId"], json!("user_1"));
    assert_eq!(listed(&db, &name, false).await, 1);
    // Someone else's company is not theirs to add.
    let other = add_company_to_crm(&db, id, Some("user_2"), Some("user_2")).await;
    assert!(other.expect("an answer").is_none());
}
