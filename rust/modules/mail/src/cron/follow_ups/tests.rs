//! A tick against the real schemas: a due reminder rings its owner's bell
//! once, and the workspace leaves the due index when none is left.
//!
//! Runs when `WELDSUITE_TEST_MASTER_URL` and `WELDSUITE_TEST_TENANT_URL` are
//! set; otherwise the test returns early.

#![allow(
    clippy::disallowed_methods,
    reason = "test fixtures are written in SQL"
)]

use std::sync::Arc;

use time::{Duration, OffsetDateTime};
use weldsuite_db::due_index::{mark_due, read_due};
use weldsuite_db::{PgPool, master_pool};
use weldsuite_events::{EntityEventPublisher, TaskTracker};
use weldsuite_mail_domain::follow_ups::FOLLOW_UP_KIND;
use weldsuite_notifications::Notifier;

use super::{SweepTenants, run_follow_ups};

const WORKSPACE: &str = "ws_mfucron";

const FIXTURES: &str = r#"
    delete from notifications where user_id = 'user_mfucron';
    delete from mail_messages where account_id = 'mail_mfucron';
    delete from mail_accounts where id = 'mail_mfucron';
    insert into mail_accounts (id, name, email, is_shared)
      values ('mail_mfucron', 'Sales', 'sales@mfucron.test', true);
    insert into mail_messages (id, account_id, message_id, thread_id, "from", "to", subject,
                               sent_date, labels, source)
      values ('msg_mfucron', 'mail_mfucron', '<asked@mfucron.test>', 'thr_mfucron',
              '{"email":"sales@mfucron.test"}', '[]', 'Quote 7', now() - interval '3 days',
              '["SENT"]', 'sent');
    insert into mail_follow_ups (id, account_id, message_id, thread_key, user_id, remind_at)
      values ('mfu_mfucron', 'mail_mfucron', 'msg_mfucron', 'thr_mfucron', 'user_mfucron',
              now() - interval '1 minute');"#;

/// The bells of the reminder's owner: title, body and link.
async fn bells(db: &PgPool) -> Vec<(String, String, String)> {
    sqlx::query_as("select title, body, action_url from notifications where user_id = $1")
        .bind("user_mfucron")
        .fetch_all(db)
        .await
        .expect("the notifications")
}

#[tokio::test]
async fn a_due_reminder_rings_once_and_leaves_the_index() {
    let (Ok(master), Ok(tenant)) = (
        std::env::var("WELDSUITE_TEST_MASTER_URL"),
        std::env::var("WELDSUITE_TEST_TENANT_URL"),
    ) else {
        eprintln!("test databases not set; skipping");
        return;
    };
    let master = master_pool(&master, 2).expect("master pool");
    let tenant = master_pool(&tenant, 2).expect("tenant pool");
    sqlx::raw_sql(FIXTURES).execute(&tenant).await.expect("sql");
    let now = OffsetDateTime::now_utc();
    mark_due(&master, FOLLOW_UP_KIND, WORKSPACE, now - Duration::MINUTE).await;

    let db = tenant.clone();
    let tenants: SweepTenants = Arc::new(move |_| {
        let db = db.clone();
        Box::pin(async move { Ok((db, "org_mfucron".to_owned())) })
    });
    let events = EntityEventPublisher::new(None, TaskTracker::new());
    let tick = run_follow_ups(&master, &tenants, &events, &Notifier::default(), now).await;
    assert_eq!((tick.sweep.processed, tick.sweep.failed), (1, 0));
    assert!(tick.fired >= 1, "{tick:?}");
    let expected = (
        "No reply yet".to_owned(),
        "Quote 7".to_owned(),
        "/weldmail/mail_mfucron/inbox/msg_mfucron".to_owned(),
    );
    assert_eq!(bells(&tenant).await, [expected]);

    // Whatever the other tests left open is later than this tick.
    let left = read_due(&master, FOLLOW_UP_KIND, WORKSPACE)
        .await
        .expect("the index");
    assert!(left.is_none_or(|row| row.next_due_at > now));
    run_follow_ups(&master, &tenants, &events, &Notifier::default(), now).await;
    assert_eq!(bells(&tenant).await.len(), 1);
}
