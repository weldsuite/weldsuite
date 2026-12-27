//! Phishing protection end to end on the real schema (ADR MAIL-021): a
//! colleague's name on a Gmail address is delivered with a warning, or goes
//! to Spam at the strict level; a reported sender's mail warns in the
//! workspace's other mailboxes until "Not spam" forgets the report.
//!
//! Needs `WELDSUITE_TEST_MASTER_URL` and `WELDSUITE_TEST_TENANT_URL`
//! (`scripts/rust-test-db.ts`); skipped without them.

#![allow(
    clippy::disallowed_methods,
    reason = "test fixtures are written in SQL"
)]

use std::collections::HashMap;
use std::sync::Arc;

use serde_json::{Value, json};
use sqlx::PgPool;
use time::OffsetDateTime;
use weldsuite_mail_domain::phishing::{
    LEVEL_KEY, ProtectionLevel, forget_reports, protection_level, report_sender,
    set_protection_level,
};
use weldsuite_mail_domain::sender_rules::{block_sender, remember_not_spam};
use weldsuite_mail_inbound::{FanOut, InboundContext, MailInboundSubscriber, StaticDbs};
use weldsuite_ports::{
    BatchHandler, Delivery, Disposition, DynFileStore, MemoryFileStore, PutOptions,
};

const WS: &str = "ws_mailin_phishing";
const MAILBOX: &str = "mbx_phishing";
const IMPOSTOR: &str = "director.office@gmail.com";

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
            "delete from mail_account_registry where workspace_id = 'ws_mailin_phishing'",
            "delete from workspaces where id = 'ws_mailin_phishing'",
            "insert into workspaces (id, name, slug, clerk_org_id) values ('ws_mailin_phishing', 'Phishing', 'mailin-phishing', 'org_mailin_phishing')",
            "insert into mail_account_registry (id, email, tenant_kind, workspace_id, account_id, is_active) values
               ('mreg_phishing_1', 'inbox@mailin-phishing.test', 'workspace', 'ws_mailin_phishing', 'mbx_phishing', true)",
        ],
    )
    .await;
    exec(
        tenant,
        &[
            "delete from mail_messages where account_id = 'mbx_phishing'",
            "delete from mail_rules where account_id = 'mbx_phishing'",
            "delete from mail_accounts where id = 'mbx_phishing'",
            "delete from workspace_members where id = 'wm_phishing'",
            "insert into mail_accounts (id, name, email, is_shared) values ('mbx_phishing', 'Inbox', 'inbox@mailin-phishing.test', true)",
            "insert into workspace_members (id, user_id, email, name, role, status)
               values ('wm_phishing', 'user_phishing', 'noor@mailin-phishing.test', 'Noor el Amrani', 'MEMBER', 'ACTIVE')",
        ],
    )
    .await;
    for key in [LEVEL_KEY.to_owned(), format!("{LEVEL_KEY}.report:%")] {
        sqlx::query("delete from system_settings where key like $1")
            .bind(key)
            .execute(tenant)
            .await
            .expect("no settings");
    }
}

/// Delivers a new conversation from the impostor, DMARC passing as Gmail's
/// does, and reads back its labels and threats.
async fn deliver(
    subscriber: &MailInboundSubscriber,
    spool: &MemoryFileStore,
    tenant: &PgPool,
    id: &str,
    name: &str,
) -> (Value, Option<Value>) {
    let raw = [
        &format!("From: {name} <{IMPOSTOR}>"),
        "To: inbox@mailin-phishing.test",
        &format!("Subject: Quick question {id}"),
        &format!("Message-ID: <{id}@mail.gmail.com>"),
        "Date: Mon, 21 Dec 2026 09:00:00 +0000",
        "Authentication-Results: mx.mailin-phishing.test; spf=pass smtp.mailfrom=gmail.com; dkim=pass header.d=gmail.com; dmarc=pass header.from=gmail.com",
        "Content-Type: text/plain",
        "",
        "Are you at your desk?",
        "",
    ]
    .join("\r\n");
    let key = format!("inbound/{id}.eml");
    spool
        .put_boxed(
            &key,
            raw.into_bytes(),
            &PutOptions::content_type("message/rfc822"),
        )
        .await
        .expect("spooled");
    let delivery = Delivery {
        subject: "mail.inbound".to_owned(),
        payload: json!({ "key": key, "rcptTo": ["inbox@mailin-phishing.test"] })
            .to_string()
            .into_bytes(),
        attempt: 1,
        deferrals: 0,
    };
    assert_eq!(
        subscriber.handle(std::slice::from_ref(&delivery)).await,
        [Disposition::Ack]
    );
    sqlx::query_as(
        "select labels, threats from mail_messages
         where account_id = 'mbx_phishing' and message_id = $1",
    )
    .bind(format!("<{id}@mail.gmail.com>"))
    .fetch_one(tenant)
    .await
    .expect("the message")
}

#[tokio::test]
async fn a_colleagues_name_on_gmail_and_a_reported_sender() {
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
    let now = OffsetDateTime::now_utc();

    // The default level: in the inbox, with the warning.
    let (labels, threats) = deliver(&subscriber, &spool, &tenant, "ph-1", "Noor el Amrani").await;
    assert_eq!(labels, json!(["INBOX"]));
    assert_eq!(
        threats,
        Some(json!([{
            "kind": "signal", "verdict": "suspicious", "reason": "colleague_name",
            "name": "Noor el Amrani", "domain": "gmail.com",
        }]))
    );

    // Strict: to Spam.
    set_protection_level(&tenant, ProtectionLevel::Strict, "user_phishing", now)
        .await
        .expect("saved");
    let (labels, threats) = deliver(&subscriber, &spool, &tenant, "ph-2", "Noor el Amrani").await;
    assert_eq!(labels, json!(["SPAM"]));
    assert_eq!(threats.expect("threats")[0]["verdict"], "phishing");
    set_protection_level(&tenant, ProtectionLevel::Standard, "user_phishing", now)
        .await
        .expect("saved over the first");
    assert_eq!(
        protection_level(&tenant).await.expect("read"),
        ProtectionLevel::Standard
    );

    // Under another name nothing is wrong, until somebody reports the address.
    let (_, threats) = deliver(&subscriber, &spool, &tenant, "ph-3", "Office").await;
    assert_eq!(threats, None);
    for _ in 0..2 {
        report_sender(&tenant, IMPOSTOR, "user_phishing", now)
            .await
            .expect("reported, twice");
    }
    let (labels, threats) = deliver(&subscriber, &spool, &tenant, "ph-4", "Office").await;
    assert_eq!(labels, json!(["INBOX"]));
    assert_eq!(threats.expect("threats")[0]["reason"], "reported_sender");

    // In the mailbox that reported it, the block rule sends it to Spam.
    let blocked = block_sender(&tenant, MAILBOX, IMPOSTOR, now)
        .await
        .expect("blocked");
    assert_eq!((blocked.created.len(), blocked.removed.len()), (1, 0));
    let (labels, _) = deliver(&subscriber, &spool, &tenant, "ph-5", "Office").await;
    assert_eq!(labels, json!(["SPAM"]));

    // "Not spam" lifts both, and keeps the colleague's name quiet too.
    let senders = [IMPOSTOR.to_owned()];
    let allowed = remember_not_spam(&tenant, MAILBOX, &senders, now)
        .await
        .expect("allowed");
    assert_eq!((allowed.created.len(), allowed.removed.len()), (1, 1));
    forget_reports(&tenant, &senders).await.expect("forgotten");
    let (labels, threats) = deliver(&subscriber, &spool, &tenant, "ph-6", "Noor el Amrani").await;
    assert_eq!(labels, json!(["INBOX"]));
    assert_eq!(threats, None);
}
