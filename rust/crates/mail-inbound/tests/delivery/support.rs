//! One seeded mailbox and its `mail.inbound` consumer, for the delivery tests.
//! A mailbox is named after its test: `mbx_<name>` in `ws_mailin_<name>`.

use std::collections::HashMap;
use std::sync::Arc;

use serde_json::{Value, json};
use sqlx::PgPool;
use weldsuite_mail_inbound::{FanOut, InboundContext, MailInboundSubscriber, StaticDbs};
use weldsuite_ports::{
    BatchHandler, Delivery, Disposition, DynFileStore, MemoryFileStore, PutOptions,
    RecordingRealtime,
};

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

async fn exec(db: &PgPool, statement: &str) {
    sqlx::raw_sql(sqlx::AssertSqlSafe(statement.to_owned()))
        .execute(db)
        .await
        .expect("the statement runs");
}

/// A message from `billing@supplier-<name>.test` to the mailbox, with
/// `headers` added.
pub(crate) fn message(name: &str, id: &str, subject: &str, headers: &[&str]) -> String {
    let mut lines = vec![
        format!("From: Billing <billing@supplier-{}.test>", short(name)),
        format!("To: inbox@mailin-{name}.test"),
        format!("Subject: {subject}"),
        format!("Message-ID: <{id}@supplier.test>"),
        "Date: Mon, 21 Dec 2026 09:00:00 +0000".to_owned(),
        format!(
            "Authentication-Results: mx.mailin-{name}.test; spf=pass smtp.mailfrom=supplier-{0}.test; dkim=pass header.d=supplier-{0}.test; dmarc=pass header.from=supplier-{0}.test",
            short(name)
        ),
        "Content-Type: text/plain".to_owned(),
    ];
    lines.extend(headers.iter().map(|h| (*h).to_owned()));
    lines.extend([String::new(), "Here it is.".to_owned(), String::new()]);
    lines.join("\r\n")
}

/// The sender's domain part for `name`.
fn short(name: &str) -> &str {
    if name == "keywords" { "kw" } else { name }
}

pub(crate) struct Mailbox {
    name: String,
    pub(crate) tenant: PgPool,
    pub(crate) realtime: Arc<RecordingRealtime>,
    spool: Arc<MemoryFileStore>,
    subscriber: MailInboundSubscriber,
}

impl Mailbox {
    /// The mailbox of the test `name`, emptied. `None` (printed) without a
    /// database.
    pub(crate) async fn new(name: &str) -> Option<Self> {
        Self::with_ai(name, None).await
    }

    /// [`Mailbox::new`] on an install with this AI.
    pub(crate) async fn with_ai(name: &str, ai: Option<weldsuite_ai::Ai>) -> Option<Self> {
        let (Some(master), Some(tenant)) = (
            pool("WELDSUITE_TEST_MASTER_URL").await,
            pool("WELDSUITE_TEST_TENANT_URL").await,
        ) else {
            eprintln!("skipped: WELDSUITE_TEST_MASTER_URL / WELDSUITE_TEST_TENANT_URL are not set");
            return None;
        };
        let (ws, mbx) = (format!("ws_mailin_{name}"), format!("mbx_{name}"));
        for statement in [
            format!("delete from mail_account_registry where workspace_id = '{ws}'"),
            format!("delete from workspaces where id = '{ws}'"),
            format!(
                "insert into workspaces (id, name, slug, clerk_org_id) values ('{ws}', '{name}', 'mailin-{name}', 'org_mailin_{name}')"
            ),
            format!(
                "insert into mail_account_registry (id, email, tenant_kind, workspace_id, account_id, is_active) values
                   ('mreg_{name}', 'inbox@mailin-{name}.test', 'workspace', '{ws}', '{mbx}', true)"
            ),
        ] {
            exec(&master, &statement).await;
        }
        for statement in [
            format!("delete from mail_messages where account_id = '{mbx}'"),
            format!("delete from mail_labels where account_id = '{mbx}'"),
            format!("delete from mail_accounts where id = '{mbx}'"),
            format!("delete from notifications where user_id = 'user_{name}'"),
            format!("delete from workspace_members where id = 'wm_{name}'"),
            format!(
                "insert into mail_accounts (id, name, email, is_shared) values ('{mbx}', 'Inbox', 'inbox@mailin-{name}.test', true)"
            ),
            format!(
                "insert into workspace_members (id, user_id, email, role, status) values
                   ('wm_{name}', 'user_{name}', 'member@mailin-{name}.test', 'OWNER', 'ACTIVE')"
            ),
        ] {
            exec(&tenant, &statement).await;
        }
        let spool = Arc::new(MemoryFileStore::default());
        let realtime = Arc::new(RecordingRealtime::new());
        let ctx = InboundContext {
            master,
            tenants: Arc::new(StaticDbs(HashMap::from([(ws, tenant.clone())]))),
            storage: None,
            public_url: None,
            mail_storage: Some(spool.clone() as Arc<dyn DynFileStore>),
            realtime: Some(realtime.clone()),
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
            ai,
            scanner: None,
        };
        let subscriber = MailInboundSubscriber::new(ctx, spool.clone());
        Some(Self {
            name: name.to_owned(),
            tenant,
            realtime,
            spool,
            subscriber,
        })
    }

    pub(crate) async fn exec(&self, statement: &str) {
        exec(&self.tenant, statement).await;
    }

    pub(crate) async fn deliver(&self, raw: &str) {
        let key = format!("inbound/{}-{}.eml", self.name, self.spool.keys().len());
        self.spool
            .put_boxed(
                &key,
                raw.as_bytes().to_vec(),
                &PutOptions::content_type("message/rfc822"),
            )
            .await
            .expect("spooled");
        let delivery = Delivery {
            subject: "mail.inbound".to_owned(),
            payload: json!({ "key": key, "rcptTo": [format!("inbox@mailin-{}.test", self.name)] })
                .to_string()
                .into_bytes(),
            attempt: 1,
            deferrals: 0,
        };
        assert_eq!(
            self.subscriber
                .handle(std::slice::from_ref(&delivery))
                .await,
            [Disposition::Ack]
        );
    }

    /// The stored message's labels.
    pub(crate) async fn labels(&self, id: &str) -> Value {
        sqlx::query_scalar(
            "select labels from mail_messages where account_id = $1 and message_id = $2",
        )
        .bind(format!("mbx_{}", self.name))
        .bind(format!("<{id}@supplier.test>"))
        .fetch_one(&self.tenant)
        .await
        .expect("the message")
    }
}
