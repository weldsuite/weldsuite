//! `WeldCRM`'s records over its routes: companies, people, pipelines and
//! deals are created, changed, listed and deleted; a deal follows its stage;
//! someone without the wider scope reaches only their own records; and each
//! step asks its permission and publishes its event.

use std::sync::Arc;

use axum::Router;
use serde_json::{Value, json};
use weldsuite_crm::{CompanyLookup, CrmServices, CrmState};
use weldsuite_testkit::{Api, Events, Person, gate, id_of, tenant_db};

struct Crm {
    events: Events,
    person: Person,
    admin: Api,
}

impl Crm {
    async fn new() -> Option<Self> {
        let db = tenant_db()?;
        let events = Events::new();
        let person = Person::new(&db);
        person.join().await;
        let admin = calls(&events, &person.with_role("ADMIN"));
        Some(Self {
            events,
            person,
            admin,
        })
    }

    fn holding(&self, person: &Person, keys: &[&str]) -> Api {
        calls(&self.events, &person.holding(keys))
    }

    async fn company(&self, name: &str) -> String {
        id_of(
            &self
                .admin
                .create("/companies", json!({ "name": name }))
                .await,
        )
    }

    async fn stage(&self, pipeline: &str, name: &str, more: Value) -> String {
        let mut body = more;
        body["name"] = json!(name);
        body["pipeline"] = json!(pipeline);
        id_of(&self.admin.create("/pipeline-stages", body).await)
    }
}

fn calls(events: &Events, person: &Person) -> Api {
    let state = CrmState {
        services: CrmServices {
            events: events.publisher(),
            realtime: None,
            files: None,
            cache: None,
            jobs: None,
            env: Arc::default(),
        },
        chat_api: None,
        master: None,
        lookup: CompanyLookup::default(),
    };
    let routes: Router = weldsuite_crm::router(state, &gate());
    person.calls(routes)
}

/// A name no other test uses.
fn fresh(name: &str) -> String {
    weldsuite_kit::generate_id(name)
}

/// The ids `path` lists.
async fn listed(api: &Api, path: &str) -> Vec<String> {
    let rows = api.get(path).await;
    rows.as_array().expect("rows").iter().map(id_of).collect()
}

#[tokio::test]
async fn a_company_is_created_changed_found_and_deleted() {
    let Some(crm) = Crm::new().await else { return };
    let name = fresh("acme");
    let id = crm.company(&name).await;
    assert_eq!(crm.events.names().await, ["company.created"]);
    let search = format!("/companies?search={name}");
    assert_eq!(listed(&crm.admin, &search).await, [id.as_str()]);

    let path = format!("/companies/{id}");
    let change = json!({ "industry": "Bakery", "website": "https://acme.example" });
    crm.admin.patch(&path, change).await;
    assert_eq!(crm.events.names().await, ["company.updated"]);
    let company = crm.admin.get(&path).await;
    assert_eq!(company["industry"], "Bakery");
    assert_eq!(company["name"], json!(name));

    let bad = json!({ "email": "not an address" });
    crm.admin.expect(400, "PATCH", &path, bad).await;
    crm.admin.expect(400, "POST", "/companies", json!({})).await;
    assert_eq!(crm.events.names().await, Vec::<String>::new());

    crm.admin.delete(&path).await;
    assert_eq!(crm.events.names().await, ["company.deleted"]);
    crm.admin.expect(404, "GET", &path, Value::Null).await;
    assert_eq!(listed(&crm.admin, &search).await, Vec::<String>::new());
}

#[tokio::test]
#[allow(clippy::disallowed_methods, reason = "one check of a stored row")]
async fn a_lead_becomes_a_named_customer_once() {
    let Some(crm) = Crm::new().await else { return };
    let name = fresh("lead");
    let lead = json!({ "email": format!("{name}@acme.example"), "companyName": name });
    let path = format!(
        "/leads/{}/convert",
        id_of(&crm.admin.create("/leads", lead).await)
    );
    let options = json!({ "createCustomer": true, "createOpportunity": true });
    let first = crm.admin.expect(200, "POST", &path, options.clone()).await;
    let customer: (Option<String>, Option<String>) =
        sqlx::query_as("select display_name, kind from parties where id = $1")
            .bind(first["data"]["customerId"].as_str())
            .fetch_one(&tenant_db().expect("tenant database"))
            .await
            .expect("the customer");
    assert_eq!(customer, (Some(name), Some("company".to_owned())));
    let again = crm.admin.expect(200, "POST", &path, options).await;
    assert_eq!(again, first);
}

/// A company `WeldBooks` keeps to itself shows in `WeldCRM` once an import
/// names it.
#[tokio::test]
#[allow(clippy::disallowed_methods, reason = "one stored row is set up")]
async fn an_import_brings_a_matched_company_into_the_crm() {
    let Some(crm) = Crm::new().await else { return };
    let name = fresh("books");
    let id = crm.company(&name).await;
    let email = format!("{name}@example.test").to_lowercase();
    sqlx::query("update companies set in_crm = false, email = $2 where id = $1")
        .bind(&id)
        .bind(&email)
        .execute(&tenant_db().expect("a database"))
        .await
        .expect("hidden");
    let search = format!("/companies?search={name}");
    assert_eq!(listed(&crm.admin, &search).await, Vec::<String>::new());

    let body = json!({ "records": [{ "name": name, "email": email }] });
    crm.admin
        .expect(200, "POST", "/companies/import", body)
        .await;
    assert_eq!(listed(&crm.admin, &search).await, [id.as_str()]);
}

#[tokio::test]
async fn a_person_is_created_changed_found_and_deleted() {
    let Some(crm) = Crm::new().await else { return };
    let last_name = fresh("doe");
    let body = json!({ "firstName": "Jo", "lastName": last_name, "email": format!("{last_name}@example.com") });
    let id = id_of(&crm.admin.create("/people", body).await);
    assert_eq!(crm.events.names().await, ["person.created"]);
    let search = format!("/people?search={last_name}");
    assert_eq!(listed(&crm.admin, &search).await, [id.as_str()]);

    let path = format!("/people/{id}");
    crm.admin.patch(&path, json!({ "title": "Buyer" })).await;
    assert_eq!(crm.events.names().await, ["person.updated"]);
    let person = crm.admin.get(&path).await;
    assert_eq!(
        (&person["title"], &person["firstName"]),
        (&json!("Buyer"), &json!("Jo"))
    );

    crm.admin.delete(&path).await;
    assert_eq!(crm.events.names().await, ["person.deleted"]);
    crm.admin.expect(404, "GET", &path, Value::Null).await;
    assert_eq!(listed(&crm.admin, &search).await, Vec::<String>::new());
}

#[tokio::test]
async fn a_search_ignores_capitals_and_takes_signs_as_text() {
    let Some(crm) = Crm::new().await else { return };
    let name = fresh("Hundred%Chairs");
    let company = crm.company("Buyer").await;
    let deal = json!({ "name": name, "customerId": company });
    let deal = id_of(&crm.admin.create("/opportunities", deal).await);
    let listed_for =
        async |search: String| listed(&crm.admin, &format!("/opportunities?search={search}")).await;
    let lower = name.to_lowercase().replace('%', "%25");
    assert_eq!(listed_for(lower.clone()).await, [deal.as_str()]);
    // An underscore is no wildcard.
    let wild = lower.replace("%25", "_");
    assert_eq!(listed_for(wild).await, Vec::<String>::new());
}

#[tokio::test]
async fn a_deal_follows_its_stage_to_won() {
    let Some(crm) = Crm::new().await else { return };
    let pipeline = json!({ "name": fresh("sales"), "template": "blank" });
    let pipeline = id_of(&crm.admin.create("/pipelines", pipeline).await);
    let open = crm.stage(&pipeline, "Talking", json!({})).await;
    let won = crm
        .stage(&pipeline, "Signed", json!({ "isWon": true }))
        .await;
    let company = crm.company("Buyer").await;
    crm.events.take().await;

    let deal = json!({
        "name": "Hundred chairs",
        "customerId": company,
        "pipeline": pipeline,
        "stageId": open,
        "amount": 2500,
        "currency": "EUR",
        "ownerId": crm.person.user_id(),
    });
    let deal = id_of(&crm.admin.create("/opportunities", deal).await);
    assert_eq!(crm.events.names().await, ["opportunity.created"]);
    let path = format!("/opportunities/{deal}");
    assert_eq!(crm.admin.get(&path).await["status"], "open");

    // A stage that holds deals stays.
    let stage = format!("/pipeline-stages/{open}");
    crm.admin.expect(400, "DELETE", &stage, Value::Null).await;
    let unknown = json!({ "stageId": "nowhere" });
    crm.admin.expect(400, "PATCH", &path, unknown).await;
    assert_eq!(crm.events.names().await, Vec::<String>::new());

    crm.admin.patch(&path, json!({ "stageId": won })).await;
    let names = crm.events.names().await;
    assert!(names.contains(&"opportunity.won".to_owned()), "{names:?}");
    let deal = crm.admin.get(&path).await;
    assert_eq!(
        (&deal["status"], &deal["stageId"]),
        (&json!("won"), &json!(won))
    );

    crm.admin.delete(&stage).await;
    assert_eq!(crm.events.names().await, ["pipeline_stage.deleted"]);
    crm.admin.delete(&path).await;
    assert_eq!(crm.events.names().await, ["opportunity.deleted"]);
    crm.admin.expect(404, "GET", &path, Value::Null).await;
}

#[tokio::test]
async fn deleting_a_pipeline_takes_its_stages_along() {
    let Some(crm) = Crm::new().await else { return };
    let body = json!({ "name": fresh("pipeline"), "template": "blank" });
    let pipeline = id_of(&crm.admin.create("/pipelines", body).await);
    let stage = crm.stage(&pipeline, "First", json!({})).await;
    crm.events.take().await;

    let path = format!("/pipelines/{pipeline}");
    let name = fresh("renamed");
    crm.admin.patch(&path, json!({ "name": name })).await;
    assert_eq!(crm.events.names().await, ["pipeline.updated"]);
    assert_eq!(crm.admin.get(&path).await["name"], json!(name));

    crm.admin.delete(&path).await;
    assert_eq!(crm.events.names().await, ["pipeline.deleted"]);
    for gone in [path, format!("/pipeline-stages/{stage}")] {
        crm.admin.expect(404, "GET", &gone, Value::Null).await;
    }
}

#[tokio::test]
async fn without_the_wider_scope_only_ones_own_companies_are_there() {
    let Some(crm) = Crm::new().await else { return };
    let name = fresh("scoped");
    let theirs = crm.company(&name).await;
    let seller = crm.person.colleague();
    seller.join().await;
    let keys = [
        "companies:read",
        "companies:create",
        "companies:update",
        "companies:delete",
    ];
    let api = crm.holding(&seller, &keys);
    let own = json!({ "name": name, "ownerId": seller.user_id() });
    let own = id_of(&api.create("/companies", own).await);
    crm.events.take().await;

    assert_eq!(
        listed(&api, &format!("/companies?search={name}")).await,
        [own.as_str()]
    );
    api.get(&format!("/companies/{own}")).await;
    let path = format!("/companies/{theirs}");
    api.expect(404, "GET", &path, Value::Null).await;
    api.expect(404, "PATCH", &path, json!({ "industry": "Mine now" }))
        .await;
    api.expect(404, "DELETE", &path, Value::Null).await;
    assert_eq!(crm.events.names().await, Vec::<String>::new());
    crm.admin.get(&path).await;
}

#[tokio::test]
async fn each_step_asks_its_permission() {
    let Some(crm) = Crm::new().await else { return };
    let company = format!("/companies/{}", crm.company("Guarded").await);
    let nobody = crm.holding(&crm.person.colleague(), &[]);
    let mut requests = Vec::new();
    for list in [
        "/companies",
        "/people",
        "/pipelines",
        "/pipeline-stages",
        "/opportunities",
    ] {
        requests.extend([("GET", list), ("POST", list)]);
    }
    nobody.refuses(&requests).await;
    let reader = crm.holding(
        &crm.person.colleague(),
        &["companies:read", "companies:scope:all"],
    );
    reader.get(&company).await;
    reader
        .refuses(&[
            ("POST", "/companies"),
            ("PATCH", &company),
            ("DELETE", &company),
        ])
        .await;
}
