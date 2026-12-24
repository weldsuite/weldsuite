//! The order of a folder's threads against the real tenant schema: a reply
//! sent from the inbox leaves its thread where it was, and a new message
//! received moves it to the top.
//!
//! Runs when `WELDSUITE_TEST_TENANT_URL` is set; otherwise it returns early.

#![allow(
    clippy::disallowed_methods,
    reason = "test fixtures are written in SQL"
)]

use time::macros::datetime;
use weldsuite_db::{PgPool, master_pool};
use weldsuite_mail_domain::threads::{ThreadCursor, ThreadPage, ThreadQuery, list_threads};

fn tenant() -> Option<PgPool> {
    let Ok(url) = std::env::var("WELDSUITE_TEST_TENANT_URL") else {
        eprintln!("WELDSUITE_TEST_TENANT_URL not set; skipping");
        return None;
    };
    Some(master_pool(&url, 1).expect("tenant pool"))
}

/// The mailbox `account`, emptied.
async fn mailbox(db: &PgPool, account: &str) {
    for statement in [
        "delete from mail_messages where account_id = $1",
        "delete from mail_accounts where id = $1",
        "insert into mail_accounts (id, name, email, is_shared) values ($1, 'Order', $1 || '@order.test', true)",
    ] {
        sqlx::query(statement)
            .bind(account)
            .execute(db)
            .await
            .expect("the mailbox");
    }
}

/// A message of `thread` on `2026-12-<day>`: received, or sent from the
/// mailbox when `sent`.
async fn message(db: &PgPool, account: &str, thread: &str, day: u8, sent: bool, labels: &str) {
    sqlx::query(
        "insert into mail_messages (id, account_id, message_id, thread_id, \"from\", \"to\", \
             subject, sent_date, received_date, labels, source) \
         values ($1, $2, '<' || $1 || '@order.test>', $3, '{\"email\":\"a@order.test\"}', \
             '[{\"email\":\"b@order.test\"}]', $3, $4::text::timestamp, \
             case when $5 then null else $4::text::timestamp end, $6::text::jsonb, \
             case when $5 then 'sent' else 'inbound' end)",
    )
    .bind(format!("{account}_{thread}_{day}"))
    .bind(account)
    .bind(thread)
    .bind(format!("2026-12-{day:02} 10:00:00"))
    .bind(sent)
    .bind(labels)
    .execute(db)
    .await
    .expect("a message");
}

async fn page(db: &PgPool, account: &str, query: ThreadQuery) -> ThreadPage {
    let now = datetime!(2026-12-24 12:00 UTC);
    list_threads(db, &[account.to_owned()], &query, now)
        .await
        .expect("the threads")
}

/// The folder's threads in order, each with the day it is listed under.
async fn order(db: &PgPool, account: &str, folder: &str) -> Vec<(String, String)> {
    let query = ThreadQuery {
        label_slug: folder.to_owned(),
        ..ThreadQuery::default()
    };
    page(db, account, query)
        .await
        .threads
        .iter()
        .map(|thread| {
            let text = |key: &str| thread[key].as_str().unwrap_or_default().to_owned();
            (text("threadId"), text("latestDate")[..10].to_owned())
        })
        .collect()
}

fn listed(threads: &[(&str, &str)]) -> Vec<(String, String)> {
    threads
        .iter()
        .map(|(id, day)| ((*id).to_owned(), (*day).to_owned()))
        .collect()
}

const INBOX: &str = r#"["INBOX"]"#;
const SENT: &str = r#"["SENT"]"#;

#[tokio::test]
async fn a_sent_reply_does_not_move_its_thread_up() {
    let Some(db) = tenant() else { return };
    let account = "mail_order_reply";
    mailbox(&db, account).await;
    message(&db, account, "older", 1, false, INBOX).await;
    message(&db, account, "newer", 2, false, INBOX).await;
    let before = listed(&[("newer", "2026-12-02"), ("older", "2026-12-01")]);
    assert_eq!(order(&db, account, "inbox").await, before);

    message(&db, account, "older", 3, true, SENT).await;
    assert_eq!(order(&db, account, "inbox").await, before);
    // The row still shows the reply as the thread's newest message.
    let inbox = ThreadQuery {
        label_slug: "inbox".to_owned(),
        ..ThreadQuery::default()
    };
    let replied = page(&db, account, inbox).await.threads.remove(1);
    assert_eq!(replied["latestMessageId"], "mail_order_reply_older_3");
    assert_eq!(replied["messageCount"], 2);

    // A scheduled reply doesn't move it either.
    message(&db, account, "older", 4, true, r#"["SENT","SCHEDULED"]"#).await;
    assert_eq!(order(&db, account, "inbox").await, before);

    // Their answer does.
    message(&db, account, "older", 5, false, INBOX).await;
    assert_eq!(
        order(&db, account, "inbox").await,
        listed(&[("older", "2026-12-05"), ("newer", "2026-12-02")])
    );
}

#[tokio::test]
async fn folders_with_outgoing_mail_sort_by_the_newest_message() {
    let Some(db) = tenant() else { return };
    let account = "mail_order_folders";
    mailbox(&db, account).await;
    message(&db, account, "answered", 1, false, r#"["INBOX","Work"]"#).await;
    message(&db, account, "answered", 4, true, SENT).await;
    message(&db, account, "waiting", 2, false, r#"["INBOX","Work"]"#).await;
    // Nothing received in it: dated by what was sent.
    message(&db, account, "started", 3, true, r#"["SENT","Work"]"#).await;

    assert_eq!(
        order(&db, account, "sent").await,
        listed(&[("answered", "2026-12-04"), ("started", "2026-12-03")])
    );
    assert_eq!(
        order(&db, account, "all").await,
        listed(&[
            ("answered", "2026-12-04"),
            ("started", "2026-12-03"),
            ("waiting", "2026-12-02"),
        ])
    );
    assert_eq!(
        order(&db, account, "Work").await,
        listed(&[
            ("started", "2026-12-03"),
            ("waiting", "2026-12-02"),
            ("answered", "2026-12-01"),
        ])
    );
}

#[tokio::test]
async fn the_cursor_follows_the_listed_dates() {
    let Some(db) = tenant() else { return };
    let account = "mail_order_cursor";
    mailbox(&db, account).await;
    for (day, thread) in [(1, "one"), (2, "two"), (3, "three"), (4, "four")] {
        message(&db, account, thread, day, false, INBOX).await;
    }
    message(&db, account, "one", 9, true, SENT).await;
    message(&db, account, "three", 8, true, SENT).await;

    let mut seen: Vec<String> = Vec::new();
    let mut cursor: Option<ThreadCursor> = None;
    loop {
        let query = ThreadQuery {
            label_slug: "inbox".to_owned(),
            page_size: Some(1),
            cursor: cursor.take(),
            ..ThreadQuery::default()
        };
        let next = page(&db, account, query).await;
        seen.extend(
            next.threads
                .iter()
                .filter_map(|thread| thread["threadId"].as_str().map(str::to_owned)),
        );
        assert!(seen.len() <= 4, "a thread came back twice: {seen:?}");
        cursor = next.next_cursor;
        if cursor.is_none() {
            break;
        }
    }
    assert_eq!(seen, ["four", "three", "two", "one"]);
}
