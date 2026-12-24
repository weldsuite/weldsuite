//! The due index on the migrated master schema (master migration 0063).
//!
//! Runs when `WELDSUITE_TEST_MASTER_URL` is set (`scripts/rust-test-db.ts`
//! builds the database; CI's `Rust · checks` sets it), and skips otherwise.

#![allow(
    clippy::disallowed_methods,
    reason = "test fixtures are written in SQL"
)]

use sqlx::postgres::PgPoolOptions;
use time::{Duration, OffsetDateTime};
use weldsuite_db::due_index::{
    insert_due, list_due, mark_due, read_due, run_sweep, set_due, settle,
};
use weldsuite_db::{Keyring, WorkspaceConfig, Workspaces, unused_free};

#[tokio::test]
async fn marks_only_pull_earlier_and_settles_respect_concurrent_writes() {
    let Ok(url) = std::env::var("WELDSUITE_TEST_MASTER_URL") else {
        eprintln!("WELDSUITE_TEST_MASTER_URL not set; skipping");
        return;
    };
    let pool = PgPoolOptions::new()
        .max_connections(2)
        .connect(&url)
        .await
        .expect("master database");
    let kind = format!("test_{}", weldsuite_kit::generate_id("k"));
    let now = OffsetDateTime::now_utc()
        .replace_nanosecond(0)
        .expect("whole second");

    // A later mark never pushes the due time out.
    mark_due(&pool, &kind, "org_a", now + Duration::hours(2)).await;
    mark_due(&pool, &kind, "org_a", now + Duration::hours(5)).await;
    mark_due(&pool, &kind, "org_b", now - Duration::minutes(1)).await;
    let due = list_due(&pool, &kind, now + Duration::hours(3), 10)
        .await
        .expect("list");
    let ids: Vec<&str> = due.iter().map(|r| r.workspace_id.as_str()).collect();
    assert_eq!(ids, ["org_b", "org_a"], "earliest first");
    assert_eq!(due[1].next_due_at, now + Duration::hours(2));

    // A write after listing wins over the sweep's settle.
    let row = due[0].clone();
    mark_due(&pool, &kind, "org_b", now - Duration::minutes(5)).await;
    assert!(!settle(&pool, &kind, &row, None).await.expect("settle"));

    // The sweep processes due rows and drops the ones with nothing left.
    let result = run_sweep(&pool, &kind, now, 10, None, |workspace, _| async move {
        Ok::<_, String>(if workspace == "org_b" {
            None
        } else {
            Some(now + Duration::days(1))
        })
    })
    .await;
    assert_eq!((result.due, result.processed, result.failed), (1, 1, 0));
    let left = list_due(&pool, &kind, now + Duration::hours(1), 10)
        .await
        .expect("list");
    assert_eq!(left, Vec::new(), "nothing due within the hour");

    sqlx::query("delete from workspace_due_index where kind = $1")
        .bind(&kind)
        .execute(&pool)
        .await
        .expect("cleanup");
}

#[tokio::test]
async fn a_set_moves_the_due_time_either_way() {
    let Ok(url) = std::env::var("WELDSUITE_TEST_MASTER_URL") else {
        eprintln!("WELDSUITE_TEST_MASTER_URL not set; skipping");
        return;
    };
    let pool = PgPoolOptions::new()
        .max_connections(2)
        .connect(&url)
        .await
        .expect("master database");
    let kind = format!("test_{}", weldsuite_kit::generate_id("k"));
    let now = OffsetDateTime::now_utc()
        .replace_nanosecond(0)
        .expect("whole second");
    let due = |as_of: OffsetDateTime| {
        let (pool, kind) = (pool.clone(), kind.clone());
        async move { list_due(&pool, &kind, as_of, 10).await.expect("list") }
    };

    // A schedule moved later: the earlier time goes.
    mark_due(&pool, &kind, "org_a", now + Duration::hours(2)).await;
    let listed = due(now + Duration::hours(2)).await;
    set_due(&pool, &kind, "org_a", now + Duration::hours(5)).await;
    assert_eq!(due(now + Duration::hours(4)).await, Vec::new());
    let moved = due(now + Duration::hours(5)).await;
    assert_eq!(moved.len(), 1);
    assert_eq!(moved[0].next_due_at, now + Duration::hours(5));
    // A sweep that listed the row before the set doesn't overwrite it.
    assert!(
        !settle(&pool, &kind, &listed[0], Some(now + Duration::days(1)))
            .await
            .expect("settle")
    );
    // And earlier, or for a workspace with no row yet.
    set_due(&pool, &kind, "org_a", now + Duration::hours(1)).await;
    set_due(&pool, &kind, "org_b", now + Duration::hours(1)).await;
    let ids: Vec<String> = due(now + Duration::hours(1))
        .await
        .into_iter()
        .map(|row| row.workspace_id)
        .collect();
    assert_eq!(ids.len(), 2, "{ids:?}");

    sqlx::query("delete from workspace_due_index where kind = $1")
        .bind(&kind)
        .execute(&pool)
        .await
        .expect("cleanup");
}

#[tokio::test]
async fn an_insert_claims_a_workspace_only_once() {
    let Ok(url) = std::env::var("WELDSUITE_TEST_MASTER_URL") else {
        eprintln!("WELDSUITE_TEST_MASTER_URL not set; skipping");
        return;
    };
    let pool = PgPoolOptions::new()
        .max_connections(4)
        .connect(&url)
        .await
        .expect("master database");
    let kind = format!("test_{}", weldsuite_kit::generate_id("k"));
    let now = OffsetDateTime::now_utc()
        .replace_nanosecond(0)
        .expect("whole second");

    // Two runs racing for the same first claim: exactly one gets it.
    let (first, second) = tokio::join!(
        insert_due(&pool, &kind, "org_a", now + Duration::days(1)),
        insert_due(&pool, &kind, "org_a", now + Duration::days(2)),
    );
    let won = [first.expect("insert"), second.expect("insert")];
    assert_eq!(won.iter().filter(|won| **won).count(), 1, "{won:?}");
    // A row that is there is left alone, whoever wrote it.
    set_due(&pool, &kind, "org_b", now).await;
    assert!(
        !insert_due(&pool, &kind, "org_b", now + Duration::days(1))
            .await
            .expect("insert")
    );
    let row = read_due(&pool, &kind, "org_b")
        .await
        .expect("read")
        .expect("row");
    assert_eq!(row.next_due_at, now);

    sqlx::query("delete from workspace_due_index where kind = $1")
        .bind(&kind)
        .execute(&pool)
        .await
        .expect("cleanup");
}

#[tokio::test]
async fn a_use_moves_only_a_tracked_workspace_on() {
    let Ok(url) = std::env::var("WELDSUITE_TEST_MASTER_URL") else {
        eprintln!("WELDSUITE_TEST_MASTER_URL not set; skipping");
        return;
    };
    let pool = PgPoolOptions::new()
        .max_connections(2)
        .connect(&url)
        .await
        .expect("master database");
    let tracked = weldsuite_kit::generate_id("ws_unused");
    let paying = weldsuite_kit::generate_id("ws_unused");
    let start = OffsetDateTime::now_utc()
        .replace_nanosecond(0)
        .expect("whole second");
    let row = async || {
        read_due(&pool, unused_free::KIND, &tracked)
            .await
            .expect("read")
            .expect("tracked")
    };

    unused_free::track(&pool, &tracked, start).await;
    let listed = row().await;
    assert_eq!(listed.next_due_at, start + Duration::days(305));

    // The same day again changes nothing, a later one does.
    let soon = start + Duration::hours(3);
    assert!(
        !unused_free::note_use(&pool, &tracked, soon)
            .await
            .expect("noted")
    );
    let later = start + Duration::days(300);
    assert!(
        unused_free::note_use(&pool, &tracked, later)
            .await
            .expect("noted")
    );
    assert_eq!(row().await.next_due_at, later + Duration::days(305));
    // A sweep that listed the workspace before the visit leaves it alone.
    assert!(
        !settle(&pool, unused_free::KIND, &listed, None)
            .await
            .expect("settle")
    );

    // A request in the app counts by the workspace's id alone: here there is no
    // workspace or plan to look at, and a use must never be missed over one.
    unused_free::track(&pool, &tracked, start - Duration::days(200)).await;
    let before = row().await;
    let workspaces = Workspaces::new(pool.clone(), Keyring::default(), WorkspaceConfig::default());
    workspaces.note_use(&tracked);
    let mut now = row().await;
    for _ in 0..100 {
        if now != before {
            break;
        }
        tokio::time::sleep(std::time::Duration::from_millis(50)).await;
        now = row().await;
    }
    assert!(now.next_due_at >= start + Duration::days(305), "{now:?}");

    // A workspace that isn't tracked stays that way.
    assert!(
        !unused_free::note_use(&pool, &paying, later)
            .await
            .expect("noted")
    );
    assert_eq!(
        read_due(&pool, unused_free::KIND, &paying)
            .await
            .expect("read"),
        None
    );

    sqlx::query("delete from workspace_due_index where workspace_id = $1")
        .bind(&tracked)
        .execute(&pool)
        .await
        .expect("cleanup");
}
