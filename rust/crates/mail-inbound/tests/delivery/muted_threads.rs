//! A muted thread end to end on the real schema: muting archives it, its
//! replies skip the inbox and ring no bell, and unmuting brings it back.
//!
//! Needs `WELDSUITE_TEST_MASTER_URL` and `WELDSUITE_TEST_TENANT_URL`
//! (`scripts/rust-test-db.ts`); skipped without them.

use crate::support::{Mailbox, message};
use serde_json::json;
use time::OffsetDateTime;
use weldsuite_mail_domain::labels::apply_label_to_thread;
use weldsuite_mail_domain::messages::change_message_labels;

/// The member's bells for this mailbox: the other tests' mail rings them too.
async fn bells(mailbox: &Mailbox) -> i64 {
    sqlx::query_scalar(
        "select count(*) from notifications
         where user_id = 'user_muted' and starts_with(action_url, '/weldmail/mbx_muted/')",
    )
    .fetch_one(&mailbox.tenant)
    .await
    .expect("count")
}

fn reply(id: &str, to: &str) -> String {
    message(
        "muted",
        id,
        "Re: Weekly status",
        &[&format!("In-Reply-To: <{to}@supplier.test>")],
    )
}

async fn mute(mailbox: &Mailbox, thread: &str, on: bool) {
    apply_label_to_thread(
        &mailbox.tenant,
        "mbx_muted",
        thread,
        "muted",
        on,
        OffsetDateTime::now_utc(),
    )
    .await
    .expect("applied");
}

#[tokio::test]
async fn replies_to_a_muted_thread_skip_the_inbox_until_it_is_unmuted() {
    let Some(mailbox) = Mailbox::new("muted").await else {
        return;
    };
    mailbox
        .deliver(&message("muted", "muted-1", "Weekly status", &[]))
        .await;
    assert_eq!(mailbox.labels("muted-1").await, json!(["INBOX"]));
    assert_eq!(bells(&mailbox).await, 1);
    let thread: String = sqlx::query_scalar(
        "select coalesce(thread_id, id) from mail_messages where account_id = 'mbx_muted'",
    )
    .fetch_one(&mailbox.tenant)
    .await
    .expect("the thread");

    mute(&mailbox, &thread, true).await;
    assert_eq!(mailbox.labels("muted-1").await, json!(["muted", "ARCHIVE"]));

    mailbox.deliver(&reply("muted-2", "muted-1")).await;
    assert_eq!(mailbox.labels("muted-2").await, json!(["muted", "ARCHIVE"]));
    assert_eq!(bells(&mailbox).await, 1);
    // The lists still hear of it, marked so that no client announces it.
    let last = mailbox.realtime.messages();
    let new_mail: Vec<_> = last
        .iter()
        .filter(|m| m.payload["event"] == "mail:new")
        // The test database holds other tests' members too.
        .filter(|m| m.payload["data"]["_access"]["userIds"][0] == "user_muted")
        .collect();
    assert_eq!(new_mail.len(), 2);
    assert_eq!(new_mail[1].payload["data"]["isMuted"], true, "{new_mail:?}");

    mute(&mailbox, &thread, false).await;
    assert_eq!(mailbox.labels("muted-1").await, json!(["INBOX"]));
    assert_eq!(mailbox.labels("muted-2").await, json!(["INBOX"]));
    mailbox.deliver(&reply("muted-3", "muted-1")).await;
    assert_eq!(mailbox.labels("muted-3").await, json!(["INBOX"]));
    assert_eq!(bells(&mailbox).await, 2);
}

#[tokio::test]
async fn a_message_muted_on_its_own_comes_back_when_unmuted() {
    let Some(mailbox) = Mailbox::new("mutedone").await else {
        return;
    };
    mailbox
        .deliver(&message("mutedone", "mutedone-1", "Weekly status", &[]))
        .await;
    let id: String =
        sqlx::query_scalar("select id from mail_messages where account_id = 'mbx_mutedone'")
            .fetch_one(&mailbox.tenant)
            .await
            .expect("the message");
    let change = async |labels: &[&str], add: bool| {
        let labels: Vec<String> = labels.iter().map(|&l| l.to_owned()).collect();
        let now = OffsetDateTime::now_utc();
        change_message_labels(&mailbox.tenant, &id, &labels, add, now)
            .await
            .expect("changed")
            .expect("the message is there")
    };

    assert_eq!(change(&["muted"], true).await, ["muted", "ARCHIVE"]);
    assert_eq!(change(&["muted"], false).await, ["INBOX"]);
    assert_eq!(mailbox.labels("mutedone-1").await, json!(["INBOX"]));

    // Another label in the same call doesn't undo the move.
    assert_eq!(
        change(&["muted", "STARRED"], true).await,
        ["muted", "ARCHIVE", "STARRED"]
    );
    assert_eq!(change(&["muted", "STARRED"], false).await, ["INBOX"]);
}
