//! A plan for private people is held to its monthly allowances on an install
//! that enforces no meter (`METERS_ENFORCE` unset); a plan for work isn't.
//!
//! Runs when `WELDSUITE_TEST_MASTER_URL` is set; otherwise returns early.

use weldsuite_core_domain::meters::{
    LimitReason, Meter, MeterContext, MeterDecision, MeterUse, meter_status, record_use,
};
use weldsuite_db::{PgPool, master_pool};

const WS: &str = "ws_privmeter";

async fn run_sql(db: &PgPool, sql: &'static str) {
    sqlx::raw_sql(sql).execute(db).await.expect("sql");
}

async fn clean(master: &PgPool) {
    run_sql(
        master,
        "delete from usage_meters where workspace_id = 'ws_privmeter';
         delete from workspaces where id = 'ws_privmeter';
         delete from plans where id = 'plan_privmeter';",
    )
    .await;
}

async fn send(master: &PgPool, recipients: i64) -> MeterDecision {
    record_use(
        MeterContext::new(master, None),
        MeterUse {
            workspace_id: WS,
            meter: Meter::Emails,
            quantity: recipients,
            idempotency_key: "emails:privmeter",
        },
    )
    .await
}

#[tokio::test]
async fn emails_stop_at_a_private_plans_allowance() {
    let Ok(url) = std::env::var("WELDSUITE_TEST_MASTER_URL") else {
        eprintln!("WELDSUITE_TEST_MASTER_URL not set; skipping");
        return;
    };
    let master = master_pool(&url, 2).expect("master pool");
    clean(&master).await;
    run_sql(
        &master,
        r#"insert into plans (id, name, slug, price_monthly, price_yearly, currency, features)
             values ('plan_privmeter', 'Private', 'privmeter', 5, 50, 'EUR',
                     '{"audience": "personal", "limits": {"pastAllowance": "stop",
                       "meters": {"emails": {"perWorkspace": 3, "block": 1000, "tokensPerBlock": 100}}}}');
           insert into workspaces (id, name, slug, clerk_org_id, plan_id)
             values ('ws_privmeter', 'Family', 'privmeter', 'org_privmeter', 'plan_privmeter');"#,
    )
    .await;

    assert_eq!(send(&master, 2).await, MeterDecision::Included);
    let MeterDecision::LimitReached(reached) = send(&master, 2).await else {
        panic!("two more pass the allowance of three");
    };
    assert_eq!((reached.used, reached.allowance), (2, 3));
    assert_eq!(reached.reason, LimitReason::PlanStops);
    // The refused email isn't counted: the last one of the month still goes.
    assert_eq!(send(&master, 1).await, MeterDecision::Included);
    let status = meter_status(MeterContext::new(&master, None), WS, Meter::Emails)
        .await
        .expect("status");
    assert_eq!(status.used, 3);
    assert!(status.refusal.is_some());

    // The same plan for work only counts, as before.
    run_sql(
        &master,
        "update plans set features = jsonb_set(features, '{audience}', '\"business\"')
         where id = 'plan_privmeter'",
    )
    .await;
    assert_eq!(send(&master, 5).await, MeterDecision::Included);

    clean(&master).await;
}
