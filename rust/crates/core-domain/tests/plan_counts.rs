//! The counts of a plan stop one more at the plan's number: each count adds
//! up what its app keeps, and a request behind the tenant layer is refused.
//! Against the real schema.
//!
//! Runs when `WELDSUITE_TEST_MASTER_URL` and `WELDSUITE_TEST_TENANT_URL` are
//! set; otherwise returns early. The tenant database is shared, so the limits
//! are set from the rows other tests left; its own are named `pcount`. It
//! counts the whole database, so it stays the only test in this file: test
//! files run one after another, the tests in one side by side.

#![allow(
    clippy::disallowed_methods,
    reason = "test fixtures are written in SQL"
)]

use axum::extract::FromRequestParts;
use http::{Request, StatusCode};
use serde_json::{Map, json};
use weldsuite_core_domain::plan_counts::{
    Count, CountsEnforce, PlanRoom, check_count_as, count_in_use,
};
use weldsuite_db::{MasterDb, PgPool, Tenant, WorkspaceRestrictions, master_pool};

const WORKSPACE: &str = "ws_pcount";

async fn run_sql(db: &PgPool, sql: &'static str) {
    sqlx::raw_sql(sql).execute(db).await.expect("sql");
}

async fn clean(master: &PgPool, tenant: &PgPool) {
    run_sql(
        master,
        "delete from workspaces where id = 'ws_pcount';
         delete from plans where id = 'plan_pcount';",
    )
    .await;
    run_sql(
        tenant,
        "delete from bank_connections where id like 'pcount%';
         delete from storefront_sites where id like 'pcount%';
         delete from dns_zones where id like 'pcount%';
         delete from domains where id like 'pcount%';
         delete from mail_domains where id like 'pcount%';
         delete from workflows where id like 'pcount%';
         delete from social_accounts where id like 'pcount%';
         delete from warehouses where id like 'pcount%';
         delete from entities where id like 'pcount%';",
    )
    .await;
}

/// The counts this test adds one row to; `WeldMail` counts its own two.
fn counted() -> impl Iterator<Item = Count> {
    Count::ALL
        .into_iter()
        .filter(|count| !matches!(count, Count::SharedMailboxes | Count::MailAccounts))
}

async fn in_use(tenant: &PgPool, count: Count) -> i64 {
    count_in_use(tenant, count)
        .await
        .expect("count")
        .expect("counted here")
}

/// The plan's audience, and each limit as many as there are now plus `room`.
async fn set_plan(master: &PgPool, tenant: &PgPool, audience: &str, room: i64) {
    let mut counts = Map::new();
    for count in counted() {
        counts.insert(
            count.key().to_owned(),
            json!(in_use(tenant, count).await + room),
        );
    }
    sqlx::query("update plans set features = $1 where id = 'plan_pcount'")
        .bind(json!({ "audience": audience, "limits": { "counts": counts } }))
        .execute(master)
        .await
        .expect("plan");
}

/// The room of a request the tenant layer let through.
async fn room_of(master: &PgPool, tenant: &PgPool) -> PlanRoom {
    let mut request = Request::new(());
    request.extensions_mut().insert(MasterDb(master.clone()));
    request.extensions_mut().insert(Tenant {
        workspace_id: WORKSPACE.to_owned(),
        clerk_org_id: None,
        db: tenant.clone(),
        suspended: false,
        restrictions: WorkspaceRestrictions::default(),
    });
    let (mut parts, ()) = request.into_parts();
    let Ok(room) = PlanRoom::from_request_parts(&mut parts, &()).await;
    room
}

#[tokio::test]
async fn each_count_stops_at_the_plans_number() {
    let (Ok(master), Ok(tenant)) = (
        std::env::var("WELDSUITE_TEST_MASTER_URL"),
        std::env::var("WELDSUITE_TEST_TENANT_URL"),
    ) else {
        eprintln!("test databases not set; skipping");
        return;
    };
    let master = master_pool(&master, 2).expect("master pool");
    let tenant = master_pool(&tenant, 2).expect("tenant pool");
    clean(&master, &tenant).await;
    run_sql(
        &master,
        "insert into plans (id, name, slug, price_monthly, price_yearly, currency)
           values ('plan_pcount', 'Counts', 'pcount', 5, 50, 'EUR');
         insert into workspaces (id, name, slug, plan_id)
           values ('ws_pcount', 'Acme', 'acme-pcount', 'plan_pcount');",
    )
    .await;
    let mut before = Vec::new();
    for count in counted() {
        before.push((count, in_use(&tenant, count).await));
    }

    // One live row each, next to a deleted one and a draft workflow.
    run_sql(
        &tenant,
        "insert into entities (id, name, jurisdiction_code, deleted_at) values
           ('pcount_1', 'Acme', 'NL', null), ('pcount_2', 'Old', 'NL', now());
         insert into warehouses (id, name, deleted_at) values
           ('pcount_1', 'North', null), ('pcount_2', 'Old', now());
         insert into workflows (id, name, status, deleted_at) values
           ('pcount_1', 'On', 'active', null), ('pcount_2', 'Old', 'active', now()),
           ('pcount_3', 'Draft', 'draft', null);
         insert into social_accounts
             (id, platform, platform_account_id, name, connected_by_user_id, deleted_at) values
           ('pcount_1', 'linkedin', 'pcount_1', 'Acme', 'user_pcount', null),
           ('pcount_2', 'linkedin', 'pcount_2', 'Old', 'user_pcount', now());
         insert into mail_domains (id, domain_name, deleted_at) values
           ('pcount_1', 'one.pcount.example', null), ('pcount_2', 'two.pcount.example', now());
         insert into domains (id, name, tld, full_domain) values
           ('pcount_1', 'pcount', 'example', 'pcount.example');
         insert into dns_zones (id, domain_id, name, deleted_at) values
           ('pcount_1', 'pcount_1', 'pcount.example', null),
           ('pcount_2', 'pcount_1', 'pcount.example', now());
         insert into storefront_sites (id, channel_id, deleted_at) values
           ('pcount_1', 'pcount_1', null), ('pcount_2', 'pcount_2', now());
         insert into bank_connections
             (id, entity_id, provider, provider_connection_id, deleted_at) values
           ('pcount_1', 'pcount_1', 'mock', 'pcount_1', null),
           ('pcount_2', 'pcount_1', 'mock', 'pcount_2', now());",
    )
    .await;
    for (count, was) in before {
        assert_eq!(in_use(&tenant, count).await, was + 1, "{count:?}");
    }

    // A plan for work at its limits: refused where enforced, else let through.
    let all = CountsEnforce::parse(Some("true")).expect("true");
    let shadow = CountsEnforce::default();
    set_plan(&master, &tenant, "business", 0).await;
    for count in counted() {
        let refused = check_count_as(&master, &tenant, WORKSPACE, count, &all)
            .await
            .expect_err(count.key());
        assert_eq!(refused.status(), StatusCode::FORBIDDEN);
        assert_eq!(refused.code(), "PLAN_LIMIT_REACHED");
        assert!(
            check_count_as(&master, &tenant, WORKSPACE, count, &shadow)
                .await
                .is_ok()
        );
    }
    // Room for one more.
    set_plan(&master, &tenant, "business", 1).await;
    for count in counted() {
        assert!(
            check_count_as(&master, &tenant, WORKSPACE, count, &all)
                .await
                .is_ok(),
            "{count:?}"
        );
    }

    // A plan for private people is held to its counts in shadow too, through
    // the request the handlers get.
    set_plan(&master, &tenant, "personal", 0).await;
    let room = room_of(&master, &tenant).await;
    for count in counted() {
        assert!(room.for_one_more(count).await.is_err(), "{count:?}");
    }
    // Without the tenant layer nothing is checked.
    assert!(
        PlanRoom::default()
            .for_one_more(Count::DnsZones)
            .await
            .is_ok()
    );

    clean(&master, &tenant).await;
}
