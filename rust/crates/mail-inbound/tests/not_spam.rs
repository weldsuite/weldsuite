//! "Not spam" end to end on the real schema: mail nothing authenticates goes
//! to Spam; marking it as not spam makes the sender's allow rule (and lifts
//! their block), so the sender's next conversation lands in the inbox; a
//! DMARC fail from the same address, or the address posing as a brand, still
//! goes to Spam (ADR MAIL-018).
//!
//! Needs `WELDSUITE_TEST_MASTER_URL` and `WELDSUITE_TEST_TENANT_URL`
//! (`scripts/rust-test-db.ts`); skipped without them.

#![allow(
    clippy::disallowed_methods,
    reason = "test fixtures are written in SQL"
)]

use std::collections::HashMap;
use std::sync::Arc;

use serde_json::json;
use sqlx::PgPool;
use weldsuite_mail_domain::sender_rules::{remember_not_spam, spam_senders_in_thread};
use weldsuite_mail_inbound::{FanOut, InboundContext, MailInboundSubscriber, StaticDbs};
use weldsuite_ports::{
    BatchHandler, Delivery, Disposition, DynFileStore, MemoryFileStore, PutOptions,
};

const WS: &str = "ws_mailin_notspam";
const MAILBOX: &str = "mbx_notspam";

async fn pool(var: &str) -> Option<PgPool> {
    let url = std::env::var(var).ok()?;
    Some(
        sqlx::postgres::PgPoolOptions::new()
            .max_connections(2)
            .connect(&url)
            .await
            .expect("the test database"),
    )
}

async fn exec(db: &PgPool, statements: &[&str]) {
    for statement in statements {
        sqlx::raw_sql(sqlx::AssertSqlSafe((*statement).to_owned()))
            .execute(db)
            .await
            .expect("the statement runs");
    }
}

async fn seed(master: &PgPool, tenant: &PgPool) {
    exec(
        master,
        &[
            "delete from mail_account_registry where workspace_id = 'ws_mailin_notspam'",
            "delete from workspaces where id = 'ws_mailin_notspam'",
            "insert into workspaces (id, name, slug, clerk_org_id) values ('ws_mailin_notspam', 'Not spam', 'mailin-notspam', 'org_mailin_notspam')",
            "insert into mail_account_registry (id, email, tenant_kind, workspace_id, account_id, is_active) values
               ('mreg_notspam_1', 'inbox@mailin-notspam.test', 'workspace', 'ws_mailin_notspam', 'mbx_notspam', true)",
        ],
    )
    .await;
    exec(
        tenant,
        &[
            "delete from mail_messages where account_id = 'mbx_notspam'",
            "delete from mail_rules where account_id = 'mbx_notspam'",
            "delete from mail_accounts where id = 'mbx_notspam'",
            "insert into mail_accounts (id, name, email, is_shared) values ('mbx_notspam', 'Inbox', 'inbox@mailin-notspam.test', true)",
            // Block sender's rule for the address, from before.
            "insert into mail_rules (id, account_id, name, conditions, actions, priority, stop_processing, scope)
               values ('rule_notspam_block', 'mbx_notspam', 'Block alice@self-hosted-notspam.test',
                       '[{\"field\":\"from\",\"operator\":\"equals\",\"value\":\"alice@self-hosted-notspam.test\"}]',
                       '[{\"type\":\"mark_as_spam\"}]', 0, true, 'incoming')",
        ],
    )
    .await;
}

/// A new conversation from `name <alice@self-hosted-notspam.test>` with the
/// MX's verdicts `auth`.
fn message(id: &str, name: &str, auth: &str) -> String {
    [
        &format!("From: {name} <alice@self-hosted-notspam.test>"),
        "To: inbox@mailin-notspam.test",
        &format!("Subject: Project update {id}"),
        &format!("Message-ID: <{id}@self-hosted-notspam.test>"),
        "Date: Mon, 21 Dec 2026 09:00:00 +0000",
        &format!("Authentication-Results: mx.mailin-notspam.test; {auth}"),
        "Content-Type: text/plain",
        "",
        "Here is the weekly status.",
        "",
    ]
    .join("\r\n")
}

async fn deliver(subscriber: &MailInboundSubscriber, spool: &MemoryFileStore, id: &str, raw: &str) {
    let key = format!("inbound/{id}.eml");
    spool
        .put_boxed(
            &key,
            raw.as_bytes().to_vec(),
            &PutOptions::content_type("message/rfc822"),
        )
        .await
        .expect("spooled");
    let delivery = Delivery {
        subject: "mail.inbound".to_owned(),
        payload: json!({ "key": key, "rcptTo": ["inbox@mailin-notspam.test"] })
            .to_string()
            .into_bytes(),
        attempt: 1,
        deferrals: 0,
    };
    assert_eq!(
        subscriber.handle(std::slice::from_ref(&delivery)).await,
        [Disposition::Ack]
    );
}

/// The stored message's id, thread and labels.
async fn stored(tenant: &PgPool, id: &str) -> (String, String, serde_json::Value) {
    sqlx::query_as(
        "select id, coalesce(thread_id, id), labels from mail_messages
         where account_id = 'mbx_notspam' and message_id = $1",
    )
    .bind(format!("<{id}@self-hosted-notspam.test>"))
    .fetch_one(tenant)
    .await
    .expect("the message")
}

const UNAUTHENTICATED: &str = "spf=none smtp.mailfrom=self-hosted-notspam.test; dkim=none; dmarc=none header.from=self-hosted-notspam.test";
const DMARC_FAIL: &str = "spf=none smtp.mailfrom=self-hosted-notspam.test; dkim=none; dmarc=fail header.from=self-hosted-notspam.test";

#[tokio::test]
async fn not_spam_remembers_the_sender_but_not_against_a_dmarc_fail() {
    let (Some(master), Some(tenant)) = (
        pool("WELDSUITE_TEST_MASTER_URL").await,
        pool("WELDSUITE_TEST_TENANT_URL").await,
    ) else {
        eprintln!("skipped: WELDSUITE_TEST_MASTER_URL / WELDSUITE_TEST_TENANT_URL are not set");
        return;
    };
    seed(&master, &tenant).await;

    let spool = Arc::new(MemoryFileStore::default());
    let ctx = InboundContext {
        master: master.clone(),
        tenants: Arc::new(StaticDbs(HashMap::from([(WS.to_owned(), tenant.clone())]))),
        storage: None,
        public_url: None,
        mail_storage: Some(spool.clone() as Arc<dyn DynFileStore>),
        realtime: None,
        events: weldsuite_events::EntityEventPublisher::new(
            None,
            tokio_util::task::TaskTracker::new(),
        ),
        http: None,
        fan_out: FanOut {
            desk: false,
            books: false,
        },
        assignment_router: None,
        ai: None,
        scanner: None,
    };
    let subscriber = MailInboundSubscriber::new(ctx, spool.clone());

    // 1. Nothing authenticates the sender: Spam.
    deliver(
        &subscriber,
        &spool,
        "notspam-1",
        &message("notspam-1", "Alice", UNAUTHENTICATED),
    )
    .await;
    let (_, thread, labels) = stored(&tenant, "notspam-1").await;
    assert_eq!(labels, json!(["SPAM"]));

    // 2. "Not spam": the route reads whose mail it was, then remembers them.
    let senders = spam_senders_in_thread(&tenant, MAILBOX, &thread)
        .await
        .expect("the senders");
    assert_eq!(senders, ["alice@self-hosted-notspam.test"]);
    let changed = remember_not_spam(&tenant, MAILBOX, &senders, time::OffsetDateTime::now_utc())
        .await
        .expect("remembered");
    assert_eq!(changed.created.len(), 1);
    assert_eq!(
        changed.created[0].actions,
        json!([{ "type": "never_spam" }])
    );
    assert_eq!(
        changed
            .removed
            .iter()
            .map(|r| r.id.as_str())
            .collect::<Vec<_>>(),
        ["rule_notspam_block"]
    );
    // Again: nothing new.
    let again = remember_not_spam(&tenant, MAILBOX, &senders, time::OffsetDateTime::now_utc())
        .await
        .expect("remembered");
    assert!(again.created.is_empty() && again.removed.is_empty());

    // 3. The sender's next conversation lands in the inbox.
    deliver(
        &subscriber,
        &spool,
        "notspam-2",
        &message("notspam-2", "Alice", UNAUTHENTICATED),
    )
    .await;
    assert_eq!(stored(&tenant, "notspam-2").await.2, json!(["INBOX"]));

    // 4. A DMARC fail is someone else using the address: still Spam.
    deliver(
        &subscriber,
        &spool,
        "notspam-3",
        &message("notspam-3", "Alice", DMARC_FAIL),
    )
    .await;
    assert_eq!(stored(&tenant, "notspam-3").await.2, json!(["SPAM"]));

    // 5. So is the address posing as a brand.
    deliver(
        &subscriber,
        &spool,
        "notspam-4",
        &message("notspam-4", "PayPal", UNAUTHENTICATED),
    )
    .await;
    assert_eq!(stored(&tenant, "notspam-4").await.2, json!(["SPAM"]));
}
