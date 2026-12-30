//! Reading mail takes its notifications off the phones, against the real
//! schema (`WELDSUITE_TEST_TENANT_URL`; returns early without it).

#![allow(
    clippy::disallowed_methods,
    reason = "test fixtures are written in SQL"
)]

use serde_json::json;
use sqlx::PgPool;
use weldsuite_mail_domain::notices::settle;
use weldsuite_notifications::{ApnsConfig, Notifier};
use weldsuite_testkit::phones::{Phones, apns_private_key};

const CLEAN: &str = "
    delete from notifications where user_id in ('u_notices_ann', 'u_notices_bob');
    delete from device_tokens where user_id in ('u_notices_ann', 'u_notices_bob');
    delete from mail_messages where account_id = 'mbx_notices';
    delete from mail_accounts where id = 'mbx_notices';
";

/// A shared mailbox with an email read, one archived, one deleted and one
/// that waits. Ann and Bob were notified of each; Ann has an iPhone.
const SEED: &str = "
    insert into mail_accounts (id, name, email, is_shared)
      values ('mbx_notices', 'Info', 'info@notices.test', true);
    insert into mail_messages
      (id, account_id, message_id, \"from\", \"to\", subject, sent_date, labels, is_read, deleted_at)
    select 'msg_notices_' || name, 'mbx_notices', '<' || name || '@notices>', '{}', '[]', name, now(),
           labels::jsonb, is_read, deleted_at
    from (values
      ('read', '[\"INBOX\"]', true, null::timestamp),
      ('archived', '[\"ARCHIVE\"]', false, null),
      ('deleted', '[\"INBOX\"]', false, now()::timestamp),
      ('waits', '[\"INBOX\"]', false, null)
    ) as m (name, labels, is_read, deleted_at);
    insert into notifications
      (id, user_id, title, category, notification_type, entity_type, entity_id, delivered_push)
    select 'n_' || who || '_' || name, 'u_notices_' || who, 'New email', 'mail', 'email_received',
           'email', 'msg_notices_' || name, true
    from unnest(array['ann', 'bob']) who,
         unnest(array['read', 'archived', 'deleted', 'waits']) name;
";

fn ids() -> Vec<String> {
    ["read", "archived", "deleted", "waits"]
        .map(|name| format!("msg_notices_{name}"))
        .to_vec()
}

async fn unread(db: &PgPool) -> Vec<String> {
    sqlx::query_scalar(
        "select id::text from notifications \
         where user_id in ('u_notices_ann', 'u_notices_bob') and not is_read order by id",
    )
    .fetch_all(db)
    .await
    .expect("the unread notifications")
}

#[tokio::test]
async fn mail_that_was_dealt_with_leaves_the_bell_and_the_phones() {
    let Some(db) = weldsuite_testkit::tenant_db() else {
        return;
    };
    sqlx::raw_sql(CLEAN).execute(&db).await.expect("clean");
    sqlx::raw_sql(SEED).execute(&db).await.expect("seed");
    let iphone = "a1".repeat(32);
    sqlx::query(
        "insert into device_tokens (id, user_id, device_id, platform, token, token_type, app_code) \
         values ('dt_notices', 'u_notices_ann', 'iphone', 'ios', $1, 'apns', 'weldmail')",
    )
    .bind(&iphone)
    .execute(&db)
    .await
    .expect("the iPhone");

    let phones = Phones::new();
    let notifier = Notifier {
        http: Some(phones.http()),
        apns: ApnsConfig::from_values(Some("KEY"), Some("TEAM"), Some(&apns_private_key())),
        ..Notifier::default()
    };
    settle(&db, &notifier, &ids()).await.expect("settle");

    // Everyone who was notified, except of what still waits.
    assert_eq!(unread(&db).await, ["n_ann_waits", "n_bob_waits"]);
    let pushed = phones.take();
    assert_eq!(pushed.len(), 1, "{pushed:?}");
    assert_eq!(pushed[0].token, iphone);
    assert_eq!(pushed[0].push_type, "alert");
    let aps = &pushed[0].payload["aps"];
    assert_eq!(aps["content-available"], 1);
    assert!(
        aps["badge"].as_i64().is_some_and(|unread| unread >= 1),
        "{aps}"
    );
    assert!(aps["alert"].is_null() && aps["sound"].is_null(), "{aps}");
    let data = &pushed[0].payload["data"];
    assert_eq!(data["notificationType"], json!("notifications_read"));
    let mut cleared: Vec<&str> = data["notificationIds"]
        .as_str()
        .unwrap_or_default()
        .split(',')
        .collect();
    cleared.sort_unstable();
    assert_eq!(cleared, ["n_ann_archived", "n_ann_deleted", "n_ann_read"]);

    // Nothing new was read: nothing is pushed.
    settle(&db, &notifier, &ids()).await.expect("settle again");
    assert_eq!(phones.take(), []);
    sqlx::raw_sql(CLEAN).execute(&db).await.expect("clean");
}
