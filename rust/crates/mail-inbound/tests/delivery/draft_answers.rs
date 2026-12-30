//! A draft answer for mail that asks something: only in a mailbox that
//! switched them on, kept with the message, announced to its members, and
//! gone from Home once the conversation goes on or the draft is removed.

use std::time::Duration;

use serde_json::{Value, json};
use weldsuite_ai::{Ai, AiConfig, FakeProvider};
use weldsuite_mail_domain::draft_answers::{remove, waiting};

use crate::support::{Mailbox, message};

/// AI that says yes and writes an answer. The wallet isn't seeded, so the
/// install only counts what is used.
fn writes_an_answer() -> (Ai, FakeProvider) {
    let fake = FakeProvider::new()
        .reply_json(&json!({ "needsAnswer": true }))
        .reply_json(&json!({ "subject": "Re: Invoice?", "body": "Hi,\n\nHere it is." }));
    let lookup = |name: &str| match name {
        "AI_DEFAULT_PROVIDER" => Some("mistral".to_owned()),
        "MISTRAL_API_KEY" => Some("k".to_owned()),
        "AI_BILLING" => Some("display".to_owned()),
        _ => None,
    };
    let config = AiConfig::from_lookup(&lookup, &mut Vec::new());
    (Ai::fake(config, fake.clone()), fake)
}

async fn draft(mailbox: &Mailbox, id: &str) -> Option<Value> {
    sqlx::query_scalar(
        "select custom_fields -> 'draftAnswer' from mail_messages where message_id = $1",
    )
    .bind(format!("<{id}@supplier.test>"))
    .fetch_one(&mailbox.tenant)
    .await
    .expect("the message")
}

/// The draft is written after the delivery: wait for it to be announced.
async fn announced(mailbox: &Mailbox) -> bool {
    for _ in 0..100 {
        let messages = mailbox.realtime.messages();
        if messages
            .iter()
            .any(|m| m.payload["event"] == "mail:draft_answer")
        {
            return true;
        }
        tokio::time::sleep(Duration::from_millis(50)).await;
    }
    false
}

#[tokio::test]
async fn a_mailbox_that_wants_them_gets_a_draft_until_someone_acts() {
    let (ai, _) = writes_an_answer();
    let Some(mailbox) = Mailbox::with_ai("draftson", Some(ai)).await else {
        return;
    };
    mailbox
        .exec(
            r#"update mail_accounts set ai_settings = '{"draftAnswers":true}' where id = 'mbx_draftson'"#,
        )
        .await;
    mailbox
        .deliver(&message("draftson", "ask1", "Invoice?", &[]))
        .await;
    assert!(announced(&mailbox).await);
    let kept = draft(&mailbox, "ask1").await.expect("a draft");
    assert_eq!(kept["body"], "Hi,\n\nHere it is.");

    // The mail of the fixture is of 21 December.
    let now = time::macros::datetime!(2026-12-22 09:00);
    let accounts = ["mbx_draftson".to_owned()];
    let on_home = async || {
        waiting(&mailbox.tenant, &accounts, now)
            .await
            .expect("the list")
    };
    let list = on_home().await;
    assert_eq!(list.len(), 1);
    assert_eq!(list[0].subject.as_deref(), Some("Invoice?"));
    let later = waiting(&mailbox.tenant, &accounts, now + time::Duration::days(9))
        .await
        .expect("the list");
    assert_eq!(later, []);

    // A reply being written, or sent, takes it off Home.
    mailbox
        .exec(
            "insert into mail_drafts (id, account_id, in_reply_to) values ('dr_draftson', 'mbx_draftson', '<ask1@supplier.test>')",
        )
        .await;
    assert_eq!(on_home().await, []);
    mailbox
        .exec("delete from mail_drafts where id = 'dr_draftson'")
        .await;
    assert_eq!(on_home().await.len(), 1);
    mailbox
        .exec(
            r#"insert into mail_messages (id, account_id, message_id, thread_id, "from", "to", sent_date)
               select 'msg_draftson', account_id, '<answered@mailin.test>', thread_id, "to" -> 0, '[]', sent_date + interval '1 hour'
                 from mail_messages where message_id = '<ask1@supplier.test>'"#,
        )
        .await;
    assert_eq!(on_home().await, []);
    mailbox
        .exec("delete from mail_messages where id = 'msg_draftson'")
        .await;

    remove(&mailbox.tenant, &list[0].message_id)
        .await
        .expect("removed");
    assert_eq!(draft(&mailbox, "ask1").await, None);
    assert_eq!(on_home().await, []);
}

#[tokio::test]
async fn nothing_is_asked_of_the_ai_until_the_mailbox_switches_it_on() {
    let (ai, fake) = writes_an_answer();
    let Some(mailbox) = Mailbox::with_ai("draftsoff", Some(ai)).await else {
        return;
    };
    mailbox
        .deliver(&message("draftsoff", "ask2", "Invoice?", &[]))
        .await;
    tokio::time::sleep(Duration::from_millis(500)).await;
    assert_eq!(fake.calls().len(), 0);
    assert_eq!(draft(&mailbox, "ask2").await, None);
}
