//! Every column the company list can be sorted by, against the real tenant
//! schema (built by `scripts/rust-test-db.ts`, as CI does): the order it
//! gives, with companies without a value last both ways.
//!
//! Runs when `WELDSUITE_TEST_TENANT_URL` is set; otherwise it returns early.

use serde_json::{Map, Value, json};
use weldsuite_crm_domain::companies::{
    COMPANY_SORTS, CompanyFilter, ListOptions, create_company, list_companies,
};
use weldsuite_db::PgPool;

/// The names of the companies tagged `tag`, as `sort` orders them.
async fn sorted(db: &PgPool, tag: &str, sort: &str, dir: &str) -> Vec<String> {
    let filter = CompanyFilter {
        search: Some(tag.to_owned()),
        ..CompanyFilter::default()
    };
    let options = ListOptions {
        limit: 50,
        sort: Some(sort.to_owned()),
        sort_dir: Some(dir.to_owned()),
        ..ListOptions::default()
    };
    let page = list_companies(db, &filter, &options, None)
        .await
        .unwrap_or_else(|error| panic!("sort by {sort}: {error:?}"));
    page.data
        .iter()
        .map(|row| {
            let name = row["name"].as_str().unwrap_or_default();
            name.split(' ').next().unwrap_or_default().to_owned()
        })
        .collect()
}

#[tokio::test]
async fn every_sortable_column_orders_the_companies() {
    let Ok(url) = std::env::var("WELDSUITE_TEST_TENANT_URL") else {
        return;
    };
    let db = PgPool::connect(&url).await.expect("tenant database");
    let tag = weldsuite_kit::generate_id("t").to_lowercase();
    // `B` comes first everywhere but by name; `C` has nothing filled in.
    for (name, extra) in [
        (
            "A",
            json!({
                "primaryAddress": { "city": "utrecht", "province": "Utrecht", "country": "NL" },
                "annualRevenue": { "amount": 1000, "currency": "EUR" },
                "fundingRaised": { "amount": 20.5, "currency": "EUR" },
                "twitterFollowerCount": 100, "description": "zeta",
            }),
        ),
        (
            "B",
            json!({
                "primaryAddress": { "city": "Delft", "state": "Holland", "country": "BE" },
                "annualRevenue": { "amount": 200, "currency": "EUR" },
                "fundingRaised": { "amount": 3, "currency": "EUR" },
                "twitterFollowerCount": 20, "description": "Alpha",
            }),
        ),
        ("C", json!({})),
    ] {
        let mut input: Map<String, Value> = extra.as_object().cloned().unwrap_or_default();
        input.insert("name".into(), json!(format!("{name} {tag}")));
        create_company(&db, &input, None).await.expect("company");
    }

    for sort in [
        "location.city",
        "location.state",
        "location.country",
        "annualRevenue",
        "fundingRaised",
        "twitterFollowerCount",
        "description",
    ] {
        assert_eq!(
            sorted(&db, &tag, sort, "asc").await,
            ["B", "A", "C"],
            "{sort}"
        );
        assert_eq!(
            sorted(&db, &tag, sort, "desc").await,
            ["A", "B", "C"],
            "{sort}"
        );
    }
    assert_eq!(
        sorted(&db, &tag, "companyName", "desc").await,
        ["C", "B", "A"]
    );
    // The rest at least answers.
    for (sort, _) in COMPANY_SORTS {
        assert_eq!(sorted(&db, &tag, sort, "asc").await.len(), 3, "{sort}");
    }
}
