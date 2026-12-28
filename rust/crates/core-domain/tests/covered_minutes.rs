//! Minutes with their own price: a plan's allowance covers them first, only
//! when the workspace is held to it, and a retry covers nothing twice.
//!
//! Runs when `WELDSUITE_TEST_MASTER_URL` is set; otherwise returns early.

use std::sync::Arc;

use time::macros::datetime;
use weldsuite_core_domain::meters::{
    Covered, Meter, MeterContext, MeterMode, MeterUse, cover_done_as, give_back_at,
    left_to_cover_as,
};
use weldsuite_db::{PgPool, master_pool};
use weldsuite_ports::{DynCache, MemoryCache};

const WS: &str = "ws_covered";
const NOW: time::OffsetDateTime = datetime!(2026-12-10 12:00 UTC);

async fn run_sql(db: &PgPool, sql: &'static str) {
    sqlx::raw_sql(sql).execute(db).await.expect("sql");
}

const CLEAN: &str = "delete from usage_meters where workspace_id = 'ws_covered';
     delete from workspaces where id = 'ws_covered';
     delete from plans where id = 'plan_covered';";

fn call(minutes: i64, key: &str) -> MeterUse<'_> {
    MeterUse {
        workspace_id: WS,
        meter: Meter::CallMinutes,
        quantity: minutes,
        idempotency_key: key,
    }
}

#[tokio::test]
async fn the_allowance_covers_minutes_before_the_wallet() {
    let Ok(url) = std::env::var("WELDSUITE_TEST_MASTER_URL") else {
        eprintln!("WELDSUITE_TEST_MASTER_URL not set; skipping");
        return;
    };
    let master = master_pool(&url, 2).expect("master pool");
    run_sql(&master, CLEAN).await;
    run_sql(
        &master,
        r#"insert into plans (id, name, slug, price_monthly, price_yearly, currency, features)
             values ('plan_covered', 'Covered', 'covered', 5, 50, 'EUR',
                     '{"limits": {"pastAllowance": "spend",
                       "meters": {"call_minutes": {"perWorkspace": 10, "block": 1, "tokensPerBlock": 3}}}}');
           insert into workspaces (id, name, slug, clerk_org_id, plan_id)
             values ('ws_covered', 'Covered', 'covered', 'org_covered', 'plan_covered');"#,
    )
    .await;
    let cache: Arc<dyn DynCache> = Arc::new(MemoryCache::default());
    let ctx = MeterContext::new(&master, Some(&cache));
    let shadow = MeterMode::Shadow;
    let enforce = MeterMode::Enforce;

    // Shadow: counted, nothing covered, also not on a retry.
    for _ in 0..2 {
        assert_eq!(
            cover_done_as(ctx, call(4, "a"), shadow, NOW).await,
            Covered::Uses(0)
        );
    }
    assert_eq!(
        left_to_cover_as(ctx, WS, Meter::CallMinutes, shadow, NOW).await,
        0
    );
    // Enforced: the six minutes left, then none.
    assert_eq!(
        left_to_cover_as(ctx, WS, Meter::CallMinutes, enforce, NOW).await,
        6
    );
    assert_eq!(
        cover_done_as(ctx, call(5, "b"), enforce, NOW).await,
        Covered::Uses(5)
    );
    assert_eq!(
        cover_done_as(ctx, call(5, "b"), enforce, NOW).await,
        Covered::Repeat
    );
    assert_eq!(
        cover_done_as(ctx, call(3, "c"), enforce, NOW).await,
        Covered::Uses(1)
    );
    assert_eq!(
        cover_done_as(ctx, call(3, "d"), enforce, NOW).await,
        Covered::Uses(0)
    );
    // Given back, the call finds its minute again.
    give_back_at(ctx, call(3, "d"), NOW).await;
    give_back_at(ctx, call(3, "c"), NOW).await;
    assert_eq!(
        cover_done_as(ctx, call(3, "c"), enforce, NOW).await,
        Covered::Uses(1)
    );
    // A plan that states no allowance covers nothing.
    let unlisted = MeterUse {
        meter: Meter::TranscriptionMinutes,
        ..call(3, "e")
    };
    assert_eq!(
        cover_done_as(ctx, unlisted, enforce, NOW).await,
        Covered::Uses(0)
    );
    run_sql(&master, CLEAN).await;
}
