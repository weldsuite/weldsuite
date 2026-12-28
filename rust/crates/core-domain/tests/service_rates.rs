//! A priced service use on the real wallet: checked before, charged once.
//!
//! Runs when `WELDSUITE_TEST_MASTER_URL` is set; otherwise returns early.

use weldsuite_core_domain::service_rates::{Service, ServiceUse, can_pay_at, charge_done_at};
use weldsuite_db::master_pool;

const CLEAN: &str = "delete from credit_transactions where workspace_id = 'ws_rates';
     delete from workspace_credits where workspace_id = 'ws_rates';
     delete from workspaces where id = 'ws_rates';";

#[tokio::test]
async fn a_use_is_charged_once_up_to_the_balance() {
    let Ok(url) = std::env::var("WELDSUITE_TEST_MASTER_URL") else {
        eprintln!("WELDSUITE_TEST_MASTER_URL not set; skipping");
        return;
    };
    let master = master_pool(&url, 2).expect("master pool");
    sqlx::raw_sql(CLEAN).execute(&master).await.expect("clean");
    sqlx::raw_sql(
        "insert into workspaces (id, name, slug, clerk_org_id)
           values ('ws_rates', 'Rates', 'rates-test', 'org_rates');
         insert into workspace_credits (id, workspace_id, current_balance, plan_credits,
           subscribed_credits, monthly_allocation, rolled_over_credits, period_start, period_end)
           values ('wcr_rates', 'ws_rates', 4, 0, 0, 0, 0, now(), now() + interval '30 days');",
    )
    .execute(&master)
    .await
    .expect("seed");
    // By the Clerk org id, as jobs hold it.
    let search = |key: &'static str| ServiceUse {
        workspace_ref: "org_rates",
        service: Service::WebSearch,
        quantity: 1,
        idempotency_key: key,
    };
    assert!(can_pay_at(&master, search("a"), 300).await);
    assert!(!can_pay_at(&master, search("a"), 500).await);
    for _ in 0..2 {
        let charged = charge_done_at(&master, search("a"), 300)
            .await
            .expect("charged")
            .expect("due");
        assert_eq!((charged.taken, charged.written_off), (3, 0));
    }
    let charged = charge_done_at(&master, search("b"), 300)
        .await
        .expect("charged")
        .expect("due");
    assert_eq!((charged.taken, charged.written_off), (1, 2));
    assert!(!can_pay_at(&master, search("c"), 300).await);
    // Free: neither checked nor charged.
    assert!(can_pay_at(&master, search("d"), 0).await);
    assert!(
        charge_done_at(&master, search("d"), 0)
            .await
            .expect("free")
            .is_none()
    );
    sqlx::raw_sql(CLEAN).execute(&master).await.expect("clean");
}
