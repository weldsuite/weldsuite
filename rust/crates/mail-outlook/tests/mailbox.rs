//! A mailbox connected at Outlook, against a stand-in for Microsoft Graph:
//! what is read ends up in `WeldMail` once, and what is sent goes out through
//! the person's own mailbox.
//!
//! Needs `WELDSUITE_TEST_MASTER_URL` and `WELDSUITE_TEST_TENANT_URL`
//! (`scripts/rust-test-db.ts`); skipped without them.

#![allow(
    clippy::disallowed_methods,
    clippy::too_many_lines,
    reason = "test fixtures are written in SQL; one scenario read top to bottom"
)]

use std::collections::HashMap;
use std::sync::{Arc, Mutex};

use base64::Engine as _;
use base64::engine::general_purpose::STANDARD as BASE64;
use serde_json::{Value, json};
use time::format_description::well_known::Rfc3339;
use time::{Duration, OffsetDateTime};
use weldsuite_db::{Keyring, PgPool, master_pool};
use weldsuite_events::EntityEventPublisher;
use weldsuite_mail_domain::outbound::{
    ConnectedMailboxes, ConnectedSendError, MimeAttachment, SendEmailParams,
};
use weldsuite_mail_inbound::{FanOut, InboundContext, StaticDbs};
use weldsuite_mail_outlook::graph::{Profile, Tokens};
use weldsuite_mail_outlook::{
    Outlook, OutlookMailRouter, OutlookSender, SyncRequest, account, request_sync,
};
use weldsuite_ports::{
    BatchHandler, BoxFuture, Delivery, Disposition, DynEventBus, DynOutboundHttp, HttpRequest,
    HttpResponse, MemoryCache, OutboundHttp, PortError, RecordingEventBus,
};

const API: &str = "https://graph.microsoft.com/v1.0";
const SUBJECT: &str = "mail.inbound";

/// Graph: one mailbox, whose Inbox comes in two pages.
#[derive(Default)]
struct Graph {
    inbox: Vec<Value>,
    sent: Vec<Value>,
    raw: HashMap<&'static str, String>,
    /// Microsoft ended the sign-in.
    signed_out: bool,
    calls: Mutex<Vec<(String, String, Vec<u8>)>>,
}

impl Graph {
    fn calls(&self) -> Vec<String> {
        let calls = self.calls.lock().expect("calls");
        calls.iter().map(|(m, u, _)| format!("{m} {u}")).collect()
    }

    fn body(&self, method: &str, path: &str) -> Vec<u8> {
        let calls = self.calls.lock().expect("calls");
        calls
            .iter()
            .find(|(m, u, _)| m == method && u == path)
            .unwrap_or_else(|| panic!("no {method} {path}"))
            .2
            .clone()
    }

    fn answer(&self, method: &str, path: &str) -> Option<Value> {
        let page = |items: &[Value], link: &str, to: &str| json!({ "value": items, link: format!("{API}/{to}") });
        Some(match (method, path) {
            ("POST", "/subscriptions") => json!({ "id": "sub-1" }),
            ("GET", "/inbox?page=2") => page(&self.inbox[1..], "@odata.deltaLink", "inbox?new"),
            ("GET", "/inbox?new") => page(&[], "@odata.deltaLink", "inbox?new"),
            ("GET", "/sent?new") => page(&[], "@odata.deltaLink", "sent?new"),
            ("GET", path) if path.starts_with("/me/mailFolders/inbox/messages/delta?") => {
                page(&self.inbox[..1], "@odata.nextLink", "inbox?page=2")
            }
            ("GET", path) if path.starts_with("/me/mailFolders/sentitems/messages/delta?") => {
                page(&self.sent, "@odata.deltaLink", "sent?new")
            }
            ("POST", "/me/messages") => {
                json!({ "id": "draft=1", "internetMessageId": "<sent-1@outlook.test>" })
            }
            ("PATCH", "/me/messages/draft%3D1")
            | ("POST", "/me/messages/draft%3D1/attachments" | "/me/messages/draft%3D1/send")
            | ("DELETE", "/subscriptions/sub-1") => json!({}),
            _ => return None,
        })
    }
}

impl DynOutboundHttp for Graph {
    fn send(&self, request: HttpRequest) -> BoxFuture<'_, Result<HttpResponse, PortError>> {
        Box::pin(async move {
            if request
                .url
                .starts_with("https://login.microsoftonline.com/")
            {
                return Ok(if self.signed_out {
                    HttpResponse::new(400, br#"{"error":"invalid_grant"}"#.to_vec())
                } else {
                    let tokens = json!({ "access_token": "fresh", "refresh_token": "r2", "expires_in": 3600 });
                    HttpResponse::new(200, tokens.to_string().into_bytes())
                });
            }
            let path = request.url.strip_prefix(API).expect("Graph").to_owned();
            let has = |name: &str, value: &str| {
                request
                    .headers
                    .iter()
                    .any(|(n, v)| n == name && v.contains(value))
            };
            assert!(has("Prefer", "ImmutableId"), "{path}");
            if !has("Authorization", "Bearer fresh") {
                return Ok(HttpResponse::new(401, Vec::new()));
            }
            self.calls.lock().expect("calls").push((
                request.method.clone(),
                path.clone(),
                request.body.clone().unwrap_or_default(),
            ));
            if let Some(id) = path
                .strip_prefix("/me/messages/")
                .and_then(|rest| rest.strip_suffix("/$value"))
            {
                return Ok(self.raw.get(id).map_or_else(
                    || HttpResponse::new(404, Vec::new()),
                    |raw| HttpResponse::new(200, raw.clone().into_bytes()),
                ));
            }
            Ok(self.answer(&request.method, &path).map_or_else(
                || HttpResponse::new(404, Vec::new()),
                |body| HttpResponse::new(200, body.to_string().into_bytes()),
            ))
        })
    }
}

fn message(id: &str, from: &str, to: &str, subject: &str, extra: &str) -> String {
    format!(
        "From: {from}\r\nTo: {to}\r\nSubject: {subject}\r\nMessage-ID: <{id}@outlook-test.example>\r\n\
         Date: Mon, 26 Oct 2026 09:00:00 +0000\r\n{extra}MIME-Version: 1.0\r\n\
         Content-Type: text/plain; charset=utf-8\r\n\r\nHello there.\r\n"
    )
}

fn item(id: &str, received: OffsetDateTime, is_read: bool) -> Value {
    json!({
        "id": id,
        "receivedDateTime": received.format(&Rfc3339).expect("a time"),
        "isRead": is_read,
    })
}

struct Dbs {
    master: PgPool,
    tenant: PgPool,
}

/// The test databases with a workspace and a mailbox of their own.
async fn dbs(tag: &str) -> Option<Dbs> {
    // One connection, as a workspace's pool has by default.
    let pool = |var: &str| {
        let url = std::env::var(var).ok()?;
        Some(master_pool(&url, 1).expect("the test database"))
    };
    let (Some(master), Some(tenant)) = (
        pool("WELDSUITE_TEST_MASTER_URL"),
        pool("WELDSUITE_TEST_TENANT_URL"),
    ) else {
        eprintln!("skipped: WELDSUITE_TEST_MASTER_URL / WELDSUITE_TEST_TENANT_URL are not set");
        return None;
    };
    let sql = |db: &PgPool, sql: String| {
        let db = db.clone();
        async move {
            sqlx::raw_sql(sqlx::AssertSqlSafe(sql))
                .execute(&db)
                .await
                .expect("the statement runs");
        }
    };
    sql(
        &master,
        format!(
            "delete from workspaces where id = 'ws_{tag}';
             insert into workspaces (id, name, slug, clerk_org_id)
                 values ('ws_{tag}', '{tag}', '{tag}', 'org_{tag}');"
        ),
    )
    .await;
    sql(
        &tenant,
        format!(
            "delete from mail_messages where account_id = 'mail_{tag}';
             delete from mail_labels where account_id = 'mail_{tag}';
             delete from mail_accounts where id = 'mail_{tag}';
             insert into mail_accounts (id, name, email, provider, auth_type, is_shared)
                 values ('mail_{tag}', 'Ann', 'ann@{tag}.example', 'outlook', 'oauth2', true);"
        ),
    )
    .await;
    Some(Dbs { master, tenant })
}

fn outlook(graph: &Arc<Graph>) -> Arc<Outlook> {
    Arc::new(Outlook {
        http: OutboundHttp(Arc::clone(graph) as Arc<dyn DynOutboundHttp>),
        client_id: "app".to_owned(),
        client_secret: "secret".to_owned(),
        keyring: Keyring {
            v2: Some("5a".repeat(32)),
            ..Keyring::default()
        },
        public_url: Some("https://api.weldsuite.example".to_owned()),
    })
}

/// Connects the mailbox with a token that has ended, so that the first
/// request renews it.
async fn connect(outlook: &Outlook, db: &PgPool, tag: &str) {
    outlook
        .attach(
            db,
            &format!("mail_{tag}"),
            &Tokens {
                access: "ended".to_owned(),
                refresh: "r1".to_owned(),
                expires_at: OffsetDateTime::now_utc(),
            },
            &Profile {
                id: "ms-user".to_owned(),
                email: format!("ann@{tag}.example"),
                name: Some("Ann".to_owned()),
            },
        )
        .await
        .expect("attached");
}

/// The rows of the mailbox by subject.
async fn stored(db: &PgPool, account: &str) -> HashMap<String, Value> {
    let rows: Vec<Value> =
        sqlx::query_scalar("select to_jsonb(m) from mail_messages m where account_id = $1")
            .bind(account)
            .fetch_all(db)
            .await
            .expect("messages");
    rows.into_iter()
        .map(|row| (row["subject"].as_str().unwrap_or_default().to_owned(), row))
        .collect()
}

#[tokio::test(flavor = "multi_thread")]
async fn new_mail_comes_in_once_and_what_was_sent_from_here_is_not_doubled() {
    let Some(dbs) = dbs("outlookread").await else {
        return;
    };
    let me = "ann@outlookread.example";
    let now = OffsetDateTime::now_utc();
    let graph = Arc::new(Graph {
        inbox: vec![
            item("in-new", now + Duration::minutes(1), false),
            item("in-old", now - Duration::days(3), true),
        ],
        sent: vec![
            item("out-elsewhere", now - Duration::hours(2), true),
            item("out-here", now - Duration::hours(1), true),
        ],
        raw: HashMap::from([
            (
                "in-new",
                message("new", "Bob <bob@client.example>", me, "A question", ""),
            ),
            (
                "in-old",
                message("old", "Bob <bob@client.example>", me, "Last week", ""),
            ),
            (
                "out-elsewhere",
                message("out", me, "bob@client.example", "From my phone", ""),
            ),
            (
                "out-here",
                message(
                    "here",
                    me,
                    "bob@client.example",
                    "From WeldMail",
                    "X-WeldSuite-Mailbox: mail_outlookread\r\n",
                ),
            ),
        ]),
        ..Graph::default()
    });
    let outlook = outlook(&graph);
    connect(&outlook, &dbs.tenant, "outlookread").await;

    let bus = Arc::new(RecordingEventBus::new());
    let router = OutlookMailRouter {
        outlook: Some(Arc::clone(&outlook)),
        ctx: InboundContext {
            master: dbs.master.clone(),
            tenants: Arc::new(StaticDbs(HashMap::from([(
                "ws_outlookread".to_owned(),
                dbs.tenant.clone(),
            )]))),
            storage: None,
            public_url: None,
            mail_storage: None,
            realtime: None,
            events: EntityEventPublisher::new(None, tokio_util::task::TaskTracker::new()),
            http: None,
            fan_out: FanOut {
                desk: false,
                books: false,
            },
            assignment_router: None,
            ai: None,
            scanner: None,
        },
        bus: Arc::clone(&bus) as Arc<dyn DynEventBus>,
        cache: Some(Arc::new(MemoryCache::default())),
        subject: SUBJECT.to_owned(),
        mail: Arc::new(Refuses),
    };
    let request = SyncRequest {
        workspace_id: "ws_outlookread".to_owned(),
        account_id: "mail_outlookread".to_owned(),
    };
    request_sync(bus.as_ref(), SUBJECT, request)
        .await
        .expect("asked");
    // Each page asks for the next; the last one asks for nothing.
    let mut reads = 0;
    while let Some(payload) = bus.payloads().first().cloned() {
        bus.clear();
        let delivery = Delivery {
            subject: SUBJECT.to_owned(),
            payload: payload.to_string().into_bytes(),
            attempt: 1,
            deferrals: 0,
        };
        assert_eq!(router.handle(&[delivery]).await, [Disposition::Ack]);
        reads += 1;
        assert!(reads < 5, "the reading ends");
    }
    assert_eq!(reads, 2);

    let mail = stored(&dbs.tenant, "mail_outlookread").await;
    let mut subjects: Vec<&str> = mail.keys().map(String::as_str).collect();
    subjects.sort_unstable();
    assert_eq!(subjects, ["A question", "From my phone", "Last week"]);
    assert_eq!(mail["A question"]["is_read"], json!(false));
    assert_eq!(mail["Last week"]["is_read"], json!(true));
    assert!(
        mail["From my phone"]["labels"]
            .as_array()
            .is_some_and(|labels| labels.contains(&json!("SENT"))),
        "{}",
        mail["From my phone"]
    );

    // Graph tells this server of what comes next, and the reading goes on
    // from there.
    let mailbox = account::load(&dbs.tenant, "mail_outlookread")
        .await
        .expect("read")
        .expect("connected");
    let connection = &mailbox.connection;
    assert_eq!(connection.subscription_id.as_deref(), Some("sub-1"));
    assert_eq!(
        connection.inbox_cursor.as_deref(),
        Some("https://graph.microsoft.com/v1.0/inbox?new")
    );
    let asked: Value = serde_json::from_slice(&graph.body("POST", "/subscriptions")).expect("json");
    assert_eq!(
        asked["notificationUrl"],
        "https://api.weldsuite.example/webhook/outlook-mail/ws_outlookread/mail_outlookread"
    );
    assert_eq!(
        asked["clientState"].as_str(),
        connection.client_state.as_deref()
    );

    // Deleted here: Graph stops telling, and the tokens are gone.
    outlook
        .detach(&dbs.tenant, &mailbox)
        .await
        .expect("detached");
    assert!(
        graph
            .calls()
            .contains(&"DELETE /subscriptions/sub-1".to_owned())
    );
    assert_eq!(
        account::load(&dbs.tenant, "mail_outlookread")
            .await
            .expect("read"),
        None
    );
}

/// The handler of delivered mail, which gets none here.
struct Refuses;

impl BatchHandler for Refuses {
    fn handle<'a>(&'a self, batch: &'a [Delivery]) -> BoxFuture<'a, Vec<Disposition>> {
        panic!("{} deliveries that are not for Outlook", batch.len());
    }
}

fn letter() -> SendEmailParams {
    SendEmailParams {
        from: "Ann <ann@outlooksend.example>".to_owned(),
        to: vec!["bob@client.example".to_owned()],
        bcc: vec!["boss@client.example".to_owned()],
        subject: "Offer".to_owned(),
        text: Some("See the file.".to_owned()),
        attachments: vec![MimeAttachment {
            filename: "offer.pdf".to_owned(),
            content: vec![7; 2 * 1024 * 1024],
            content_type: Some("application/pdf".to_owned()),
            cid: None,
        }],
        ..SendEmailParams::default()
    }
}

#[tokio::test(flavor = "multi_thread")]
async fn mail_goes_out_through_the_persons_own_mailbox() {
    let Some(dbs) = dbs("outlooksend").await else {
        return;
    };
    let graph = Arc::new(Graph::default());
    let outlook = outlook(&graph);
    connect(&outlook, &dbs.tenant, "outlooksend").await;
    let sent = OutlookSender(outlook)
        .send(&dbs.tenant, "mail_outlooksend", &letter())
        .await
        .expect("sent");
    assert_eq!(sent.message_id, "<sent-1@outlook.test>");
    assert_eq!(
        graph.calls(),
        [
            "POST /me/messages",
            "PATCH /me/messages/draft%3D1",
            "POST /me/messages/draft%3D1/attachments",
            "POST /me/messages/draft%3D1/send",
        ]
    );
    let mime = String::from_utf8(
        BASE64
            .decode(graph.body("POST", "/me/messages"))
            .expect("base64"),
    )
    .expect("text");
    assert!(
        mime.contains("X-WeldSuite-Mailbox: mail_outlooksend"),
        "{mime}"
    );
    assert!(!mime.contains("boss@client.example"), "{mime}");
    let blind: Value =
        serde_json::from_slice(&graph.body("PATCH", "/me/messages/draft%3D1")).expect("json");
    assert_eq!(
        blind["bccRecipients"][0]["emailAddress"]["address"],
        "boss@client.example"
    );
}

#[tokio::test(flavor = "multi_thread")]
async fn a_sign_in_that_ended_is_said() {
    let Some(dbs) = dbs("outlookended").await else {
        return;
    };
    let graph = Arc::new(Graph {
        signed_out: true,
        ..Graph::default()
    });
    let outlook = outlook(&graph);
    connect(&outlook, &dbs.tenant, "outlookended").await;
    let refused = OutlookSender(outlook)
        .send(&dbs.tenant, "mail_outlookended", &letter())
        .await
        .expect_err("not sent");
    assert!(
        matches!(refused, ConnectedSendError::SignedOut),
        "{refused:?}"
    );
    assert!(graph.calls().is_empty(), "nothing reached the mailbox");
}
