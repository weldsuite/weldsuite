//! "Remind me if nobody replies" against the real tenant schema: one open
//! reminder per person and thread, a reply cancels it, and one that comes due
//! puts its thread on top of the inbox.
//!
//! Runs when `WELDSUITE_TEST_TENANT_URL` is set; otherwise it returns early.

#![allow(
    clippy::disallowed_methods,
    reason = "test fixtures are written in SQL"
)]

use time::OffsetDateTime;
use time::macros::datetime;
use weldsuite_db::{PgPool, master_pool};
use weldsuite_mail_domain::follow_ups::{
    cancel_follow_up, cancel_for_reply, find_message, fire_due, next_due_at, set_follow_up,
    thread_follow_up,
};
use weldsuite_mail_domain::threads::{ThreadCursor, ThreadQuery, list_threads};

const NOW: OffsetDateTime = datetime!(2026-12-10 09:00 UTC);
const LATER: OffsetDateTime = datetime!(2026-12-12 09:00 UTC);

fn url() -> Option<String> {
    let url = std::env::var("WELDSUITE_TEST_TENANT_URL").ok();
    if url.is_none() {
        eprintln!("WELDSUITE_TEST_TENANT_URL not set; skipping");
    }
    url
}

/// The sweep takes a whole tenant's reminders, so these tests take turns.
static TURN: tokio::sync::Mutex<()> = tokio::sync::Mutex::const_new(());

/// The mailbox `account`, emptied, and no one's reminders open.
async fn mailbox(url: &str, account: &str) -> PgPool {
    let db = master_pool(url, 1).expect("tenant pool");
    sqlx::query("delete from mail_follow_ups")
        .execute(&db)
        .await
        .expect("no reminders");
    for statement in [
        "delete from mail_messages where account_id = $1",
        "delete from mail_accounts where id = $1",
        "insert into mail_accounts (id, name, email, is_shared) values ($1, 'Follow', $1 || '@follow.test', true)",
    ] {
        sqlx::query(statement)
            .bind(account)
            .execute(&db)
            .await
            .expect("the mailbox");
    }
    db
}

/// A mail in `thread` on `2026-12-<day>`; its id is `<account>_<thread>`.
async fn message(db: &PgPool, account: &str, thread: &str, day: u8, sent: bool) -> String {
    let id = format!("{account}_{thread}");
    sqlx::query(
        "insert into mail_messages (id, account_id, message_id, thread_id, \"from\", \"to\", \
             subject, sent_date, received_date, labels, source) \
         values ($1, $2, '<' || $1 || '@follow.test>', $3, '{\"email\":\"a@follow.test\"}', \
             '[{\"email\":\"b@follow.test\"}]', $3, $4::text::timestamp, \
             case when $5 then null else $4::text::timestamp end, \
             case when $5 then '[\"SENT\"]'::jsonb else '[\"INBOX\"]'::jsonb end, \
             case when $5 then 'sent' else 'inbound' end)",
    )
    .bind(&id)
    .bind(account)
    .bind(thread)
    .bind(format!("2026-12-{day:02} 10:00:00"))
    .bind(sent)
    .execute(db)
    .await
    .expect("a message");
    id
}

async fn update(db: &PgPool, id: &str, set: &str) {
    let sql = format!("update mail_messages set {set} where id = $1");
    sqlx::query(sqlx::AssertSqlSafe(sql))
        .bind(id)
        .execute(db)
        .await
        .expect("the message changes");
}

async fn remind(db: &PgPool, message: &str, user: &str, at: OffsetDateTime) -> String {
    let (message, sent) = find_message(db, message)
        .await
        .expect("read")
        .expect("the message");
    assert!(sent, "reminders are set on sent mail");
    set_follow_up(db, &message, user, at, NOW)
        .await
        .expect("the reminder")
        .id
}

/// The inbox's threads in order, read a page of one at a time.
async fn inbox(db: &PgPool, account: &str) -> Vec<String> {
    let mut seen = Vec::new();
    let mut cursor: Option<ThreadCursor> = None;
    loop {
        let query = ThreadQuery {
            label_slug: "inbox".to_owned(),
            page_size: Some(1),
            cursor: cursor.take(),
            ..ThreadQuery::default()
        };
        let page = list_threads(db, &[account.to_owned()], &query, LATER)
            .await
            .expect("the threads");
        for thread in &page.threads {
            seen.push(thread["threadId"].as_str().unwrap_or_default().to_owned());
        }
        assert!(seen.len() <= 5, "a thread came back twice: {seen:?}");
        cursor = page.next_cursor;
        if cursor.is_none() {
            return seen;
        }
    }
}

#[tokio::test]
async fn a_due_reminder_puts_the_thread_on_top_of_the_inbox() {
    let Some(url) = url() else { return };
    let _turn = TURN.lock().await;
    let account = "mail_follow_due";
    let db = mailbox(&url, account).await;
    message(&db, account, "received", 9, false).await;
    message(&db, account, "newest", 11, false).await;
    let asked = message(&db, account, "asked", 1, true).await;
    let id = remind(&db, &asked, "user_a", LATER).await;
    assert_eq!(next_due_at(&db).await.expect("due"), Some(LATER));

    // Not before its time.
    assert_eq!(fire_due(&db, NOW).await.expect("nothing due"), []);
    assert_eq!(inbox(&db, account).await, ["newest", "received"]);

    let fired = fire_due(&db, LATER).await.expect("one due");
    assert_eq!(fired.len(), 1);
    assert_eq!(fired[0].id, id);
    assert_eq!(fired[0].user_id, "user_a");
    assert_eq!(fired[0].subject.as_deref(), Some("asked"));
    assert_eq!(inbox(&db, account).await, ["asked", "newest", "received"]);

    // Once.
    assert_eq!(fire_due(&db, LATER).await.expect("nothing left"), []);
    assert_eq!(next_due_at(&db).await.expect("due"), None);
}

#[tokio::test]
async fn a_reply_cancels_everyones_reminder_in_its_thread_only() {
    let Some(url) = url() else { return };
    let _turn = TURN.lock().await;
    let account = "mail_follow_reply";
    let db = mailbox(&url, account).await;
    let answered = message(&db, account, "answered", 1, true).await;
    let silent = message(&db, account, "silent", 1, true).await;
    remind(&db, &answered, "user_a", LATER).await;
    remind(&db, &answered, "user_b", LATER).await;
    remind(&db, &silent, "user_a", LATER).await;

    let cancelled = cancel_for_reply(&db, account, "answered", NOW)
        .await
        .expect("cancelled");
    assert_eq!(cancelled.len(), 2);
    let fired = fire_due(&db, LATER).await.expect("the other");
    assert_eq!(fired.len(), 1);
    assert_eq!(fired[0].message_id, silent);
}

#[tokio::test]
async fn setting_it_again_moves_the_reminder_and_only_its_owner_removes_it() {
    let Some(url) = url() else { return };
    let _turn = TURN.lock().await;
    let account = "mail_follow_again";
    let db = mailbox(&url, account).await;
    let mail = message(&db, account, "thread", 1, true).await;
    let first = remind(&db, &mail, "user_a", datetime!(2026-12-11 09:00 UTC)).await;
    let second = remind(&db, &mail, "user_a", LATER).await;
    assert_eq!(first, second);
    assert_eq!(next_due_at(&db).await.expect("due"), Some(LATER));

    let of = |user: &'static str| thread_follow_up(&db, account, "thread", user);
    assert!(of("user_a").await.expect("read").is_some());
    assert!(of("user_b").await.expect("read").is_none());

    let not_theirs = cancel_follow_up(&db, &first, "user_b", NOW).await;
    assert!(not_theirs.expect("no error").is_none());
    let theirs = cancel_follow_up(&db, &first, "user_a", NOW).await;
    assert!(theirs.expect("no error").is_some());
    assert!(of("user_a").await.expect("read").is_none());

    // A closed reminder does not stand in the way of a new one.
    let third = remind(&db, &mail, "user_a", LATER).await;
    assert_ne!(third, first);
}

#[tokio::test]
async fn mail_that_is_gone_or_not_out_yet_does_not_come_back() {
    let Some(url) = url() else { return };
    let _turn = TURN.lock().await;
    let account = "mail_follow_moot";
    let db = mailbox(&url, account).await;
    for (thread, change) in [
        ("trashed", "labels = '[\"TRASH\"]'::jsonb"),
        ("deleted", "deleted_at = now()"),
        ("failed", "send_status = 'failed'"),
        (
            "waiting",
            "send_status = 'scheduled', scheduled_for = '2026-12-15 09:00:00'",
        ),
    ] {
        let mail = message(&db, account, thread, 1, true).await;
        remind(&db, &mail, "user_a", LATER).await;
        update(&db, &mail, change).await;
    }
    assert_eq!(fire_due(&db, LATER).await.expect("none"), []);
    // The scheduled one is asked about a day after it goes out.
    assert_eq!(
        next_due_at(&db).await.expect("due"),
        Some(datetime!(2026-12-16 09:00 UTC))
    );
}

#[tokio::test]
async fn someone_who_lost_the_mailbox_is_not_reminded() {
    let Some(url) = url() else { return };
    let _turn = TURN.lock().await;
    let account = "mail_follow_access";
    let db = mailbox(&url, account).await;
    let mail = message(&db, account, "thread", 1, true).await;
    remind(&db, &mail, "user_follow_former", LATER).await;
    sqlx::query(
        "update mail_accounts set is_shared = false, \
         assigned_user_ids = '[\"user_follow_other\"]'::jsonb where id = $1",
    )
    .bind(account)
    .execute(&db)
    .await
    .expect("the mailbox closes");
    assert_eq!(fire_due(&db, LATER).await.expect("none"), []);
    assert_eq!(next_due_at(&db).await.expect("due"), None);
}
