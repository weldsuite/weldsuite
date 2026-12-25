//! WeldMail's timed purge against the real tenant schema (built from the
//! journaled migrations by `scripts/rust-test-db.ts`): what goes, what
//! stays, and that no file something still uses is deleted.
//!
//! Runs when `WELDSUITE_TEST_TENANT_URL` is set; otherwise it returns early.

#![allow(
    clippy::disallowed_methods,
    reason = "test fixtures are written in SQL"
)]

use std::sync::{Arc, Mutex};

use time::macros::datetime;
use weldsuite_core_domain::retention::{PurgeMode, PurgeOptions, TrashWindow, due_at};
use weldsuite_db::{PgPool, master_pool};
use weldsuite_mail_domain::purge::{ExpiredMessage, MailObjects, next_due_at, purge_mail};
use weldsuite_ports::{BoxFuture, FileStore as _, MemoryFileStore, PutOptions};

/// Years nothing else in the test database is dated in.
const WINDOW: TrashWindow = TrashWindow {
    from: datetime!(2032-01-01 00:00),
    until: datetime!(2032-02-01 00:00),
};

const PURGED_FILES: [&str; 4] = [
    "workspaces/ws_mp/mail/attachments/msg_mp_trash/1_a.pdf",
    "workspaces/org_mp/mail/attachments/msg_mp_spam/1_b.pdf",
    "workspaces/ws_mp/mail/attachments/msg_mp_deleted/1_c.pdf",
    "workspaces/ws_mp/mail/attachments/msg_mp_quoted/2_other.pdf",
];
const KEPT_FILES: [&str; 6] = [
    // Another message has the same file.
    "workspaces/ws_mp/mail/attachments/msg_mp_trash/2_shared.pdf",
    // A Drive file someone sent.
    "workspaces/ws_mp/drive/report.pdf",
    // Another workspace's, whatever the row says.
    "workspaces/ws_other/mail/attachments/x/1_a.pdf",
    "workspaces/ws_mp/mail/attachments/msg_mp_archive/1_d.pdf",
    "workspaces/ws_mp/mail/attachments/msg_mp_draft/1_e.pdf",
    // Its link went out in a sent mail.
    "workspaces/ws_mp/mail-attachments/mail-attachment/mail_mp/1_ab/pic 1.png",
];

async fn seed(db: &PgPool) {
    sqlx::raw_sql(
        r#"delete from mail_attachments where id like 'att_mp_%';
          delete from mail_drafts where id like 'drf_mp_%';
          delete from mail_messages where account_id like 'mail_mp%';
          delete from mail_accounts where id like 'mail_mp%';
          delete from mail_domains where id = 'mdom_mp';
          insert into mail_domains (id, domain_name, is_active, dns_status, catch_all_enabled, created_at, updated_at)
              values ('mdom_mp', 'mp.test', true, 'verified', false, now(), now());
          insert into mail_accounts (id, name, email, is_shared, metadata) values
              ('mail_mp', 'Tom', 'tom@mp.test', true, null),
              ('mail_mp_keep', 'Books', 'books@mp.test', true, '{"keepTrash": true}');
          insert into mail_messages (id, account_id, message_id, "from", "to", subject, sent_date, labels, is_trash, is_spam, send_status, source, html_body, updated_at, deleted_at) values
              ('msg_mp_trash', 'mail_mp', '<1@mp>', '{}', '[]', 'Old', now(), '["TRASH"]', true, false, null, null, null, '2032-01-10', null),
              ('msg_mp_spam', 'mail_mp', '<2@mp>', '{}', '[]', 'Win', now(), '["SPAM"]', false, true, null, null, null, '2032-01-10', null),
              ('msg_mp_deleted', 'mail_mp', '<3@mp>', '{}', '[]', 'Gone', now(), '["INBOX"]', false, false, null, null, null, '2032-01-10', '2032-01-10'),
              ('msg_mp_young', 'mail_mp', '<4@mp>', '{}', '[]', 'New', now(), '["TRASH"]', true, false, null, null, null, '2032-02-10', null),
              ('msg_mp_archive', 'mail_mp', '<5@mp>', '{}', '[]', 'Kept', now(), '["ARCHIVE"]', false, false, null, null, null, '2032-01-10', null),
              ('msg_mp_later', 'mail_mp', '<6@mp>', '{}', '[]', 'Later', now(), '["TRASH"]', true, false, 'scheduled', null, null, '2032-01-10', null),
              ('msg_mp_keep_trash', 'mail_mp_keep', '<7@mp>', '{}', '[]', 'Invoice', now(), '["TRASH"]', true, false, null, null, null, '2032-01-10', null),
              ('msg_mp_keep_gone', 'mail_mp_keep', '<8@mp>', '{}', '[]', 'By hand', now(), '["INBOX"]', false, false, null, null, null, '2032-01-10', '2032-01-10'),
              ('msg_mp_quoted', 'mail_mp', '<9@mp>', '{}', '[]', 'Logo', now(), '["TRASH"]', true, false, null, null,
                  '<img src="https://app.example/api/storage/public/workspaces/ws_mp/mail/attachments/msg_mp_quoted/1_logo.png">', '2032-01-10', null),
              ('msg_mp_draft', 'mail_mp', '<10@mp>', '{}', '[]', 'To forward', now(), '["TRASH"]', true, false, null, null, null, '2032-01-10', null),
              ('msg_mp_reply', 'mail_mp', '<11@mp>', '{}', '[]', 'Re: Other', now(), '["SENT"]', false, false, 'sent', 'sent',
                  '<img src="https://app.example/api/storage/public/workspaces/ws_mp/mail/attachments/msg_mp_other/1_logo.png">', '2032-01-10', null),
              ('msg_mp_other', 'mail_mp', '<12@mp>', '{}', '[]', 'Other', now(), '["TRASH"]', true, false, null, null, null, '2032-01-10', null),
              ('msg_mp_sent', 'mail_mp', '<13@mp>', '{}', '[]', 'Sent', now(), '["TRASH","SENT"]', true, false, 'sent', 'sent',
                  '<img src="https://app.example/api/storage/public/workspaces/ws_mp/mail-attachments/mail-attachment/mail_mp/1_ab/pic%201.png">', '2032-01-10', null);
          insert into mail_attachments (id, message_id, file_name, size, storage_path) values
              ('att_mp_1', 'msg_mp_trash', 'a.pdf', 3, 'workspaces/ws_mp/mail/attachments/msg_mp_trash/1_a.pdf'),
              ('att_mp_2', 'msg_mp_trash', 'shared.pdf', 3, 'workspaces/ws_mp/mail/attachments/msg_mp_trash/2_shared.pdf'),
              ('att_mp_3', 'msg_mp_archive', 'shared.pdf', 3, 'workspaces/ws_mp/mail/attachments/msg_mp_trash/2_shared.pdf'),
              ('att_mp_4', 'msg_mp_spam', 'b.pdf', 3, 'workspaces/org_mp/mail/attachments/msg_mp_spam/1_b.pdf'),
              ('att_mp_5', 'msg_mp_spam', 'q.pdf', 3, 'mail/ws_mp/mail_mp/msg_mp_spam/quarantine/2_q.pdf'),
              ('att_mp_6', 'msg_mp_deleted', 'c.pdf', 3, 'workspaces/ws_mp/mail/attachments/msg_mp_deleted/1_c.pdf'),
              ('att_mp_7', 'msg_mp_deleted', 'report.pdf', 3, 'workspaces/ws_mp/drive/report.pdf'),
              ('att_mp_8', 'msg_mp_deleted', 'a.pdf', 3, 'workspaces/ws_other/mail/attachments/x/1_a.pdf'),
              ('att_mp_9', 'msg_mp_archive', 'd.pdf', 3, 'workspaces/ws_mp/mail/attachments/msg_mp_archive/1_d.pdf'),
              ('att_mp_10', 'msg_mp_draft', 'e.pdf', 3, 'workspaces/ws_mp/mail/attachments/msg_mp_draft/1_e.pdf'),
              ('att_mp_11', 'msg_mp_quoted', 'logo.png', 3, 'workspaces/ws_mp/mail/attachments/msg_mp_quoted/1_logo.png'),
              ('att_mp_12', 'msg_mp_quoted', 'other.pdf', 3, 'workspaces/ws_mp/mail/attachments/msg_mp_quoted/2_other.pdf'),
              ('att_mp_13', 'msg_mp_other', 'logo.png', 3, 'workspaces/ws_mp/mail/attachments/msg_mp_other/1_logo.png'),
              ('att_mp_14', 'msg_mp_sent', 'pic 1.png', 3, 'workspaces/ws_mp/mail-attachments/mail-attachment/mail_mp/1_ab/pic 1.png');
          insert into mail_drafts (id, account_id, attachment_ids) values
              ('drf_mp_1', 'mail_mp', '["att_mp_10"]');"#,
    )
    .execute(db)
    .await
    .expect("seed");
}

async fn put(store: &MemoryFileStore, keys: &[&str]) {
    for key in keys {
        store
            .put(key, b"pdf".to_vec(), &PutOptions::default())
            .await
            .expect("put");
    }
}

#[tokio::test]
#[allow(clippy::too_many_lines)] // one mailbox, every case in it
async fn the_purge_takes_what_is_over_and_nothing_else() {
    let Ok(tenant_url) = std::env::var("WELDSUITE_TEST_TENANT_URL") else {
        eprintln!("WELDSUITE_TEST_TENANT_URL not set; skipping");
        return;
    };
    let db = master_pool(&tenant_url, 2).expect("tenant pool");
    seed(&db).await;
    let files = Arc::new(MemoryFileStore::default());
    let mail = Arc::new(MemoryFileStore::default());
    put(&files, &PURGED_FILES).await;
    put(&files, &KEPT_FILES).await;
    let quoted = [
        // Only its own message shows it.
        "workspaces/ws_mp/mail/attachments/msg_mp_quoted/1_logo.png",
        // A sent reply shows it.
        "workspaces/ws_mp/mail/attachments/msg_mp_other/1_logo.png",
    ];
    put(&files, &quoted).await;
    put(
        &mail,
        &[
            "mail/ws_mp/mail_mp/msg_mp_trash/raw.eml.gz",
            "mail/ws_mp/mail_mp/msg_mp_deleted/raw.eml",
            "mail/org_mp/mail_mp/msg_mp_spam/raw.eml",
            "mail/ws_mp/mail_mp/msg_mp_spam/quarantine/2_q.pdf",
            "mail/ws_mp/mail_mp/msg_mp_archive/raw.eml.gz",
            "mail/ws_mp/mail_mp_keep/msg_mp_keep_trash/raw.eml.gz",
        ],
    )
    .await;
    let objects = MailObjects {
        files: vec![files.clone()],
        mail: mail.clone(),
    };
    let refs = ["ws_mp".to_owned(), "org_mp".to_owned()];
    let told: Arc<Mutex<Vec<ExpiredMessage>>> = Arc::default();
    let sink = Arc::clone(&told);
    let on_expired = move |expired: Vec<ExpiredMessage>| -> BoxFuture<'static, ()> {
        sink.lock().expect("told").extend(expired);
        Box::pin(async {})
    };
    let run = |mode| {
        let options = PurgeOptions {
            window: WINDOW,
            mode,
            max_batches: 10,
        };
        purge_mail(&db, &objects, &refs, options, &on_expired)
    };

    // Counting says what goes, and touches nothing.
    let before = files.keys();
    let counted = run(PurgeMode::Count).await.expect("counted");
    assert_eq!(files.keys(), before);
    assert_eq!(mail.keys().len(), 6);
    assert_eq!(told.lock().expect("told").len(), 0);
    assert_eq!((counted.messages, counted.expired), (7, 5));
    // Four files, the logo only its own message shows, three raw copies and
    // the quarantined file: three bytes each.
    assert_eq!((counted.objects, counted.bytes), (9, 27));

    let purged = run(PurgeMode::Delete).await.expect("purged");
    assert_eq!((purged.messages, purged.expired), (7, 5));

    let left: Vec<String> = sqlx::query_scalar(
        "select id from mail_messages where account_id like 'mail_mp%' order by id",
    )
    .fetch_all(&db)
    .await
    .expect("left");
    assert_eq!(
        left,
        [
            "msg_mp_archive",
            // A draft still carries its file.
            "msg_mp_draft",
            // Its mailbox keeps its Trash; what was deleted by hand went.
            "msg_mp_keep_trash",
            "msg_mp_later",
            "msg_mp_reply",
            "msg_mp_young",
        ]
    );
    let mut kept: Vec<&str> = KEPT_FILES.to_vec();
    kept.push(quoted[1]);
    kept.sort_unstable();
    assert_eq!(files.keys(), kept);
    assert_eq!(
        mail.keys(),
        [
            "mail/ws_mp/mail_mp/msg_mp_archive/raw.eml.gz",
            "mail/ws_mp/mail_mp_keep/msg_mp_keep_trash/raw.eml.gz",
        ]
    );
    let mut announced: Vec<(String, Option<String>)> = told
        .lock()
        .expect("told")
        .iter()
        .map(|message| (message.id.clone(), message.subject.clone()))
        .collect();
    announced.sort();
    assert_eq!(
        announced
            .iter()
            .map(|(id, _)| id.as_str())
            .collect::<Vec<_>>(),
        [
            "msg_mp_other",
            "msg_mp_quoted",
            "msg_mp_sent",
            "msg_mp_spam",
            "msg_mp_trash",
        ],
        "only what was still in Trash or Spam, not what was deleted before"
    );
    assert_eq!(announced[4].1.as_deref(), Some("Old"));

    // A second run finds nothing.
    let again = run(PurgeMode::Delete).await.expect("purged");
    assert_eq!(again.messages, 0);

    let next = next_due_at(&db, datetime!(2032-03-01 00:00 UTC))
        .await
        .expect("due")
        .expect("something left");
    assert!(next <= due_at(datetime!(2032-02-10 00:00)));
}
