//! "Remind me if nobody replies": a person's reply in the thread cancels the
//! reminder; an automatic answer, a bounce or another thread's mail doesn't.

use crate::support::{Mailbox, message};

/// Whether the reminder on the sent mail is still open.
async fn is_open(mailbox: &Mailbox) -> bool {
    sqlx::query_scalar("select cancelled_at is null from mail_follow_ups where id = 'mfu_followup'")
        .fetch_one(&mailbox.tenant)
        .await
        .expect("the reminder")
}

#[tokio::test]
async fn only_a_persons_reply_cancels_the_reminder() {
    let Some(mailbox) = Mailbox::new("followup").await else {
        return;
    };
    mailbox
        .exec(
            r#"insert into mail_messages (id, account_id, message_id, thread_id, "from", "to",
                                          subject, sent_date, labels, source)
                 values ('msg_followup', 'mbx_followup', '<asked@mailin-followup.test>',
                         'thr_followup', '{"email":"inbox@mailin-followup.test"}',
                         '[{"email":"billing@supplier-followup.test"}]', 'Quote', now(),
                         '["SENT"]', 'sent');
               insert into mail_follow_ups (id, account_id, message_id, thread_key, user_id,
                                            remind_at)
                 values ('mfu_followup', 'mbx_followup', 'msg_followup', 'thr_followup',
                         'user_followup', now() + interval '3 days');"#,
        )
        .await;
    let answers = "In-Reply-To: <asked@mailin-followup.test>";
    let deliver = async |id: &str, subject: &str, headers: &[&str]| {
        mailbox
            .deliver(&message("followup", id, subject, headers))
            .await;
    };

    deliver("followup-1", "Something else", &[]).await;
    assert!(is_open(&mailbox).await, "mail in another thread");
    let away = [answers, "Auto-Submitted: auto-replied"];
    deliver("followup-2", "Re: Quote", &away).await;
    assert!(is_open(&mailbox).await, "an out-of-office");
    let bounce = message("followup", "followup-3", "Undeliverable: Quote", &[answers])
        .replace("billing@", "MAILER-DAEMON@");
    mailbox.deliver(&bounce).await;
    assert!(is_open(&mailbox).await, "a bounce");

    deliver("followup-4", "Re: Quote", &[answers]).await;
    assert!(!is_open(&mailbox).await, "a reply");
}
