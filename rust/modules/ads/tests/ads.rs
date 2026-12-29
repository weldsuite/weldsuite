//! WeldAds through its router: which accounts campaigns can be made on, what
//! a campaign needs, the list's filters and pages, and what disconnecting a
//! platform takes with it. Needs the migrated tenant database
//! (`WELDSUITE_TEST_TENANT_URL`); returns early without it.

#![allow(
    clippy::disallowed_methods,
    reason = "connections and accounts come from an ad platform, so the tests write them in SQL"
)]

use serde_json::{Value, json};
use weldsuite_ads::AdsState;
use weldsuite_db::PgPool;
use weldsuite_testkit::{Api, Events, Person, gate, id_of, tenant_db};

const ALL: [&str; 5] = [
    "ad_accounts:read",
    "ad_accounts:update",
    "ad_campaigns:read",
    "ad_campaigns:create",
    "ad_campaigns:update",
];

struct Ads {
    db: PgPool,
    events: Events,
    person: Person,
    api: Api,
}

fn ads() -> Option<Ads> {
    let db = tenant_db()?;
    let events = Events::new();
    let person = Person::new(&db);
    let api = api(&events, &person.holding(&ALL));
    Some(Ads {
        db,
        events,
        person,
        api,
    })
}

fn api(events: &Events, person: &Person) -> Api {
    let state = AdsState {
        events: events.publisher(),
        master: None,
    };
    person.calls(weldsuite_ads::router(state, &gate()))
}

impl Ads {
    async fn connection(&self) -> String {
        let id = weldsuite_kit::generate_id("adcn");
        sqlx::query(
            "insert into ad_platform_connections (id, platform, status, oauth_tokens) \
             values ($1, 'facebook', 'active', $2)",
        )
        .bind(&id)
        .bind(json!({ "accessToken": "secret-token" }))
        .execute(&self.db)
        .await
        .expect("a connection");
        id
    }

    async fn account(&self, connection: &str, selected: bool) -> String {
        let id = weldsuite_kit::generate_id("adac");
        sqlx::query(
            "insert into ad_accounts (id, connection_id, platform_account_id, name, currency, is_selected) \
             values ($1, $2, $1, 'Shop', 'EUR', $3)",
        )
        .bind(&id)
        .bind(connection)
        .bind(selected)
        .execute(&self.db)
        .await
        .expect("an account");
        id
    }

    /// A campaign on `account` whose last change was `age` minutes ago.
    async fn campaign(&self, account: &str, name: &str, age: i32) -> String {
        let row = self
            .api
            .create("/ad-campaigns", campaign(account, name))
            .await;
        let id = id_of(&row);
        sqlx::query(
            "update ad_campaigns set updated_at = now() at time zone 'utc' - make_interval(mins => $2) where id = $1",
        )
        .bind(&id)
        .bind(age)
        .execute(&self.db)
        .await
        .expect("the campaign's age");
        id
    }
}

fn campaign(account: &str, name: &str) -> Value {
    json!({
        "adAccountId": account,
        "name": name,
        "objective": "OUTCOME_SALES",
        "dailyBudget": 1500,
    })
}

fn ids(list: &Value) -> Vec<String> {
    list["data"]
        .as_array()
        .expect("a list")
        .iter()
        .map(id_of)
        .collect()
}

#[tokio::test]
async fn every_route_needs_its_permission() {
    let Some(ads) = ads() else { return };
    let reader = api(
        &ads.events,
        &ads.person
            .holding(&["ad_accounts:read", "ad_campaigns:read"]),
    );
    reader
        .refuses(&[
            ("PATCH", "/ad-accounts/x"),
            ("DELETE", "/ad-connections/x"),
            ("POST", "/ad-campaigns"),
            ("PATCH", "/ad-campaigns/x"),
        ])
        .await;
    api(&ads.events, &ads.person)
        .refuses(&[
            ("GET", "/ad-accounts"),
            ("GET", "/ad-connections"),
            ("GET", "/ad-campaigns"),
            ("GET", "/ad-campaigns/x"),
        ])
        .await;
}

#[tokio::test]
async fn connections_are_listed_without_their_tokens() {
    let Some(ads) = ads() else { return };
    let id = ads.connection().await;
    let listed = ads.api.get("/ad-connections").await;
    let row = listed
        .as_array()
        .expect("a list")
        .iter()
        .find(|row| row["id"] == id.as_str())
        .expect("the connection");
    assert_eq!(row["platform"], "facebook");
    assert!(row.get("oauthTokens").is_none(), "{row}");
}

#[tokio::test]
async fn an_account_is_selected_before_campaigns_are_made_on_it() {
    let Some(ads) = ads() else { return };
    let connection = ads.connection().await;
    let account = ads.account(&connection, false).await;
    let body = campaign(&account, "Spring");

    let refused = ads
        .api
        .expect(400, "POST", "/ad-campaigns", body.clone())
        .await;
    assert_eq!(refused["error"]["message"], "Ad account is not selected");
    assert_eq!(ads.events.names().await, Vec::<String>::new());

    let path = format!("/ad-accounts/{account}");
    ads.api.expect(400, "PATCH", &path, json!({})).await;
    let selected = ads.api.patch(&path, json!({ "isSelected": true })).await;
    assert_eq!(selected["isSelected"], true);
    assert_eq!(ads.events.names().await, ["ad_account.updated"]);

    let created = ads.api.create("/ad-campaigns", body).await;
    assert_eq!(created["currency"], "EUR", "the account's currency");
    assert_eq!(created["status"], "PAUSED", "nothing runs by itself");
    assert_eq!(created["syncStatus"], "local");
    let events = ads.events.take().await;
    assert_eq!(events.len(), 1);
    assert_eq!(events[0]["entityId"], created["id"]);

    let accounts = ads
        .api
        .get(&format!("/ad-accounts?connectionId={connection}"))
        .await;
    assert_eq!(accounts.as_array().map(Vec::len), Some(1));
}

#[tokio::test]
async fn a_campaign_needs_a_name_an_objective_and_a_budget() {
    let Some(ads) = ads() else { return };
    let account = ads.account(&ads.connection().await, true).await;
    for (field, value) in [
        ("name", json!("   ")),
        ("objective", json!("SELL_MORE")),
        ("dailyBudget", json!(0)),
        ("dailyBudget", json!(12.5)),
        ("dailyBudget", Value::Null),
        ("status", json!("DELETED")),
    ] {
        let mut body = campaign(&account, "Spring");
        body[field] = value.clone();
        let (status, answer) = ads.api.call("POST", "/ad-campaigns", body).await;
        assert_eq!(status.as_u16(), 400, "{field} = {value}: {answer}");
    }
}

#[tokio::test]
async fn an_edit_changes_what_it_names_and_keeps_a_budget() {
    let Some(ads) = ads() else { return };
    let account = ads.account(&ads.connection().await, true).await;
    let id = ads.campaign(&account, "Spring", 0).await;
    ads.events.take().await;
    let path = format!("/ad-campaigns/{id}");

    let edited = ads
        .api
        .patch(&path, json!({ "name": "Summer", "status": "ACTIVE" }))
        .await;
    assert_eq!(edited["name"], "Summer");
    assert_eq!(edited["status"], "ACTIVE");
    assert_eq!(edited["dailyBudget"], 1500);
    assert_eq!(edited["objective"], "OUTCOME_SALES");
    assert_eq!(ads.events.names().await, ["ad_campaign.updated"]);

    ads.api.expect(400, "PATCH", &path, json!({})).await;
    let refused = ads
        .api
        .expect(400, "PATCH", &path, json!({ "dailyBudget": null }))
        .await;
    assert_eq!(
        refused["error"]["message"],
        "Either dailyBudget or lifetimeBudget is required"
    );
    let moved = ads
        .api
        .patch(
            &path,
            json!({ "dailyBudget": null, "lifetimeBudget": 90_000 }),
        )
        .await;
    assert_eq!(moved["dailyBudget"], Value::Null);
    assert_eq!(moved["lifetimeBudget"], 90_000);
    assert_eq!(ads.api.get(&path).await["lifetimeBudget"], 90_000);

    ads.api
        .expect(
            404,
            "PATCH",
            "/ad-campaigns/adcp_gone",
            json!({ "name": "x" }),
        )
        .await;
}

#[tokio::test]
async fn the_list_filters_and_pages_through_every_campaign_once() {
    let Some(ads) = ads() else { return };
    let account = ads.account(&ads.connection().await, true).await;
    // Made in this order, changed in another.
    let oldest_change = ads.campaign(&account, "Alpha", 30).await;
    let newest_change = ads.campaign(&account, "Beta", 5).await;
    let middle_change = ads.campaign(&account, "Gamma", 10).await;
    ads.api
        .patch(
            &format!("/ad-campaigns/{newest_change}"),
            json!({ "status": "ACTIVE" }),
        )
        .await;

    let list = format!("/ad-campaigns?adAccountId={account}");
    let everything = ads.api.expect(200, "GET", &list, Value::Null).await;
    let order = [newest_change.clone(), middle_change, oldest_change];
    assert_eq!(ids(&everything), order, "last changed first");
    assert_eq!(everything["pagination"]["totalCount"], 3);
    assert_eq!(everything["pagination"]["hasMore"], false);
    assert_eq!(everything["data"][0]["accountName"], "Shop");

    let mut seen = Vec::new();
    let mut path = format!("{list}&limit=1");
    loop {
        let page = ads.api.expect(200, "GET", &path, Value::Null).await;
        assert_eq!(
            page["pagination"]["totalCount"], 3,
            "of the list, not the page"
        );
        seen.extend(ids(&page));
        assert!(seen.len() <= 3, "a campaign came back twice: {seen:?}");
        let Some(cursor) = page["pagination"]["cursor"].as_str() else {
            break;
        };
        path = format!("{list}&limit=1&cursor={cursor}");
    }
    assert_eq!(seen, order);

    for (filter, expected) in [
        ("status=ACTIVE", vec![newest_change]),
        ("search=Gam", vec![order[1].clone()]),
        ("syncStatus=synced", vec![]),
    ] {
        let found = ads
            .api
            .expect(200, "GET", &format!("{list}&{filter}"), Value::Null)
            .await;
        assert_eq!(ids(&found), expected, "{filter}");
    }
}

#[tokio::test]
async fn disconnecting_takes_the_accounts_and_campaigns_along() {
    let Some(ads) = ads() else { return };
    let (gone, kept) = (ads.connection().await, ads.connection().await);
    let account = ads.account(&gone, true).await;
    let other = ads.account(&kept, true).await;
    let campaign = ads.campaign(&account, "Spring", 0).await;
    let survivor = ads.campaign(&other, "Autumn", 0).await;
    ads.events.take().await;

    let path = format!("/ad-connections/{gone}");
    ads.api.delete(&path).await;
    let events = ads.events.take().await;
    assert_eq!(events.len(), 1);
    assert_eq!(events[0]["entityType"], "ad_platform_connection");
    assert_eq!(events[0]["data"]["platform"], "facebook");

    ads.api.expect(404, "DELETE", &path, Value::Null).await;
    ads.api
        .expect(
            404,
            "GET",
            &format!("/ad-campaigns/{campaign}"),
            Value::Null,
        )
        .await;
    let accounts = ads
        .api
        .get(&format!("/ad-accounts?connectionId={gone}"))
        .await;
    assert_eq!(accounts, json!([]));
    let status: String =
        sqlx::query_scalar("select status::text from ad_platform_connections where id = $1")
            .bind(&gone)
            .fetch_one(&ads.db)
            .await
            .expect("the connection's status");
    assert_eq!(status, "error");
    assert_eq!(
        ads.api.get(&format!("/ad-campaigns/{survivor}")).await["name"],
        "Autumn"
    );
}
