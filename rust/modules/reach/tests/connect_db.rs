//! A mailbox the workspace connects itself, on the real schema
//! (`WELDSUITE_TEST_MASTER_URL` and `WELDSUITE_TEST_TENANT_URL`; skipped
//! without them): both logins are checked before anything is stored, the
//! limits hold, a new password brings it back, and of its mail only what
//! answers a campaign is read.

#![allow(
    clippy::disallowed_methods,
    reason = "test fixtures are written in SQL"
)]

use std::sync::{Arc, Mutex};

use axum::Router;
use axum::body::{Body, to_bytes};
use http::{Request, StatusCode};
use serde_json::{Value, json};
use sqlx::PgPool;
use time::OffsetDateTime;
use tower::ServiceExt;
use weldsuite_auth::AuthContext;
use weldsuite_db::{Keyring, Tenant, WorkspaceRestrictions};
use weldsuite_events::{EntityEventPublisher, TaskTracker};
use weldsuite_outside_eu::{Enforcement, OFF_CODE};
use weldsuite_permissions::{
    MemberRow, PermissionGate, PermissionQueries, Permissions, ResolvedPermissions,
};
use weldsuite_pipeline::AppAccess;
use weldsuite_ports::{BoxFuture, MemoryImap, SpecialUse};
use weldsuite_reach::ReachState;
use weldsuite_reach::replies::{REPLY_DUE_KIND, ReplyEngine, run_reply_sweep};
use weldsuite_reach::send::{SendTenant, SendTenants};
use weldsuite_reach::warmup::{WarmupEngine, WarmupTenant, run_warmup_sweep};
use weldsuite_reach_domain::credentials;
use weldsuite_reach_domain::smtp::{SmtpConfig, SmtpEnvelope, SmtpSendResult, SmtpTransport};

const WS: &str = "ws_p8reachco";
const ORG: &str = "org_p8reachco";
const EMAIL: &str = "sam@getacme.com";

/// A password made at run time: the code scan's hard-coded credential check flags
/// a literal one, in a test too.
fn secret() -> String {
    let mut bytes = [0u8; 16];
    getrandom::fill(&mut bytes).expect("randomness");
    bytes.iter().map(|b| char::from(b'a' + b % 26)).collect()
}

/// Takes the login `password`; never sends.
struct Smtp {
    password: Mutex<String>,
}

impl SmtpTransport for Smtp {
    fn send(
        &self,
        _config: SmtpConfig,
        _envelope: SmtpEnvelope,
        _raw: String,
    ) -> BoxFuture<'_, Result<SmtpSendResult, String>> {
        Box::pin(std::future::ready(Err("nothing is sent here".to_owned())))
    }

    fn verify(&self, config: SmtpConfig) -> BoxFuture<'_, Result<SmtpSendResult, String>> {
        let ok = config.password == *self.password.lock().expect("password");
        let result = if ok {
            json!({ "ok": true })
        } else {
            json!({ "ok": false, "stage": "auth", "authFailed": true, "response": "535 5.7.8 Bad credentials" })
        };
        Box::pin(std::future::ready(Ok(SmtpSendResult::from_json(&result))))
    }
}

struct NoQueries;

impl PermissionQueries for NoQueries {
    type Error = String;

    fn get_member(
        &self,
        _user_id: &str,
    ) -> impl Future<Output = Result<Option<MemberRow>, Self::Error>> + Send {
        std::future::ready(Ok(None))
    }

    fn get_role_permissions(
        &self,
        _role_id: &str,
    ) -> impl Future<Output = Result<Option<Vec<String>>, Self::Error>> + Send {
        std::future::ready(Ok(None))
    }

    fn get_team_permissions(
        &self,
        _member_id: &str,
    ) -> impl Future<Output = Result<Vec<Vec<String>>, Self::Error>> + Send {
        std::future::ready(Ok(Vec::new()))
    }
}

fn keyring() -> Keyring {
    Keyring {
        v1: Some(format!("{}1", "0".repeat(63))),
        v2: None,
    }
}

fn app(
    master: &PgPool,
    db: &PgPool,
    smtp: &Arc<Smtp>,
    imap: &MemoryImap,
    permissions: &[&str],
) -> Router {
    let state = ReachState {
        events: EntityEventPublisher::new(None, TaskTracker::new()),
        master: Some(master.clone()),
        http: None,
        files: None,
        keyring: keyring(),
        smtp: Some(Arc::clone(smtp) as Arc<dyn SmtpTransport>),
        imap: Some(Arc::new(imap.clone())),
        access_gate: None,
        link_domain: None,
    };
    let gate = Arc::new(PermissionGate::new(|_| Ok(NoQueries)));
    let resolved = ResolvedPermissions {
        permissions: permissions.iter().map(|p| (*p).to_owned()).collect(),
        ..ResolvedPermissions::default()
    };
    let db = db.clone();
    Router::new()
        .nest("/api/reach", weldsuite_reach::router(state, &gate))
        .layer(axum::middleware::from_fn(
            move |mut request: axum::extract::Request, next: axum::middleware::Next| {
                let extensions = request.extensions_mut();
                extensions.insert(AuthContext {
                    user_id: "user_p8reachco".to_owned(),
                    org_id: Some(ORG.to_owned()),
                    session_id: "sess_p8reachco".to_owned(),
                    factor_verification_age: None,
                });
                extensions.insert(Tenant {
                    workspace_id: WS.to_owned(),
                    clerk_org_id: Some(ORG.to_owned()),
                    db: db.clone(),
                    suspended: false,
                    restrictions: WorkspaceRestrictions::default(),
                });
                extensions.insert(Permissions::new(
                    resolved.clone(),
                    None,
                    false,
                    "user_p8reachco".to_owned(),
                ));
                extensions.insert(AppAccess {
                    workspace_id: Some(WS.to_owned()),
                    status: "approved".to_owned(),
                    limits: json!({ "maxMailboxes": 1 }),
                    billing_status: "none".to_owned(),
                    billing_status_at: None,
                });
                next.run(request)
            },
        ))
}

async fn call(app: &Router, method: &str, path: &str, body: &Value) -> (StatusCode, Value) {
    let request = Request::builder()
        .method(method)
        .uri(path)
        .header("content-type", "application/json")
        .body(Body::from(body.to_string()))
        .expect("request");
    let response = app.clone().oneshot(request).await.expect("response");
    let status = response.status();
    let bytes = to_bytes(response.into_body(), 100_000).await.expect("body");
    (
        status,
        serde_json::from_slice(&bytes).unwrap_or(Value::Null),
    )
}

async fn run(db: &PgPool, statements: &[&'static str]) {
    for sql in statements {
        sqlx::query(sqlx::AssertSqlSafe(*sql))
            .execute(db)
            .await
            .unwrap_or_else(|e| panic!("{sql}: {e}"));
    }
}

async fn one(db: &PgPool, sql: &'static str) -> Value {
    sqlx::query_scalar(sql)
        .fetch_one(db)
        .await
        .unwrap_or_else(|e| panic!("{sql}: {e}"))
}

async fn reset(master: &PgPool, tenant: &PgPool) {
    run(
        master,
        &[
            "delete from workspace_due_index where workspace_id = 'ws_p8reachco'",
            "delete from workspace_app_access where workspace_id = 'ws_p8reachco'",
            "delete from workspaces where id = 'ws_p8reachco'",
            "insert into workspaces (id, name, slug, clerk_org_id) values ('ws_p8reachco', 'Reach', 'p8reachco', 'org_p8reachco')",
            "insert into workspace_app_access (id, workspace_id, app_code, status) values ('waa_p8reachco', 'ws_p8reachco', 'weldreach', 'approved')",
        ],
    )
    .await;
    run(
        tenant,
        &[
            "delete from reach_messages",
            "delete from reach_enrollments",
            "delete from reach_campaign_mailboxes",
            "delete from reach_campaign_steps",
            "delete from reach_campaigns",
            "delete from reach_prospects",
            "delete from reach_suppressions",
            "delete from reach_mailboxes",
            "delete from reach_domains",
            "delete from reach_settings",
        ],
    )
    .await;
}

fn body(email: &str, password: &str) -> Value {
    json!({
        "email": email, "firstName": "Sam", "lastName": "Taylor", "password": password,
        "smtpHost": "smtp.getacme.com", "smtpPort": 587, "imapHost": "imap.getacme.com",
    })
}

fn mail(id: &str, from: &str, extra: &str, text: &str) -> Vec<u8> {
    format!("Message-ID: <{id}>\r\nFrom: {from}\r\nTo: {EMAIL}\r\nSubject: Hello\r\n{extra}\r\n{text}\r\n")
        .into_bytes()
}

const MAILBOX: &str = "select jsonb_build_object('status', status, 'reason', paused_reason, 'error', last_error, 'ramp', ramp_current, 'cap', daily_cap, 'deleted', deleted_at is not null) from reach_mailboxes where email = 'sam@getacme.com'";

#[tokio::test]
#[allow(
    clippy::too_many_lines,
    reason = "one mailbox through its life in turn"
)]
async fn a_connected_mailbox() {
    let (Ok(master), Ok(tenant)) = (
        std::env::var("WELDSUITE_TEST_MASTER_URL"),
        std::env::var("WELDSUITE_TEST_TENANT_URL"),
    ) else {
        eprintln!("WELDSUITE_TEST_MASTER_URL / _TENANT_URL not set: skipping");
        return;
    };
    let master = PgPool::connect(&master).await.expect("master");
    let tenant = PgPool::connect(&tenant).await.expect("tenant");
    reset(&master, &tenant).await;

    let (right, wrong, changed) = (secret(), secret(), secret());
    let smtp = Arc::new(Smtp {
        password: Mutex::new(right.clone()),
    });
    let imap = MemoryImap::new();
    imap.add_account(EMAIL, &right);
    imap.add_folder(EMAIL, "Spam", Some(SpecialUse::Junk));
    let all = [
        "reach_mailboxes:read",
        "reach_mailboxes:create",
        "reach_mailboxes:update",
        "reach_mailboxes:delete",
    ];
    let api = app(&master, &tenant, &smtp, &imap, &all);
    let path = "/api/reach/mailboxes";

    // On the EU edition a mailbox at Google needs the workspace's switch.
    assert!(Enforcement::Enforced.install());
    let mut google = body(EMAIL, &right);
    google["imapHost"] = json!("imap.gmail.com");
    let (status, answer) = call(&api, "POST", path, &google).await;
    assert_eq!(status, StatusCode::FORBIDDEN);
    assert_eq!(answer["error"]["code"], OFF_CODE);
    assert_eq!(answer["error"]["details"]["service"], "google");

    // Refused: no permission, a personal address, a bad host, a wrong password.
    let reader = app(&master, &tenant, &smtp, &imap, &all[..1]);
    let (status, _) = call(&reader, "POST", path, &body(EMAIL, &right)).await;
    assert_eq!(status, StatusCode::FORBIDDEN);
    let (status, answer) = call(&api, "POST", path, &body("sam@gmail.com", &right)).await;
    assert_eq!(status, StatusCode::BAD_REQUEST);
    assert_eq!(answer["error"]["code"], "CONSUMER_MAILBOX");
    let mut bad = body(EMAIL, &right);
    bad["smtpHost"] = json!("localhost");
    let (status, _) = call(&api, "POST", path, &bad).await;
    assert_eq!(status, StatusCode::BAD_REQUEST);
    let (status, answer) = call(&api, "POST", path, &body(EMAIL, &wrong)).await;
    assert_eq!(status, StatusCode::UNPROCESSABLE_ENTITY, "{answer}");
    assert_eq!(answer["error"]["code"], "SMTP_LOGIN_FAILED");
    assert_eq!(
        answer["error"]["details"]["server"],
        "535 5.7.8 Bad credentials"
    );
    imap.add_account(EMAIL, &wrong);
    let (_, answer) = call(&api, "POST", path, &body(EMAIL, &right)).await;
    assert_eq!(answer["error"]["code"], "IMAP_LOGIN_FAILED");
    assert_eq!(
        one(&tenant, "select to_jsonb(count(*)) from reach_mailboxes").await,
        json!(0)
    );

    // Connected: ready to send at the low end of the ramp, its login sealed.
    imap.add_account(EMAIL, &right);
    imap.add_folder(EMAIL, "Spam", Some(SpecialUse::Junk));
    let (status, answer) = call(&api, "POST", path, &body("Sam@GetAcme.com", &right)).await;
    assert_eq!(status, StatusCode::CREATED, "{answer}");
    assert_eq!(answer["data"]["email"], EMAIL);
    assert_eq!(answer["data"]["status"], "active");
    assert_eq!(answer["data"]["type"], "connected");
    assert_eq!(answer["data"]["domainName"], "getacme.com");
    assert!(!answer.to_string().contains(&right));
    let id = answer["data"]["id"].as_str().expect("id").to_owned();
    let sealed: String = sqlx::query_scalar("select smtp_credentials from reach_mailboxes")
        .fetch_one(&tenant)
        .await
        .expect("sealed");
    assert!(!sealed.contains(&right));
    let login = credentials::open(&keyring(), Some(&sealed)).expect("opened");
    assert_eq!(
        (login.host.as_str(), login.port, login.username.as_str()),
        ("smtp.getacme.com", 587, EMAIL)
    );
    let (status, answer) = call(&api, "POST", path, &body("ann@getacme.com", &right)).await;
    assert_eq!(status, StatusCode::FORBIDDEN);
    assert_eq!(answer["error"]["code"], "MAILBOX_LIMIT_REACHED");

    // Pausing and resuming doesn't send it into a warmup it never had.
    let (status, _) = call(&api, "POST", &format!("{path}/{id}/pause"), &json!({})).await;
    assert_eq!(status, StatusCode::OK);
    let (_, answer) = call(&api, "POST", &format!("{path}/{id}/resume"), &json!({})).await;
    assert_eq!(answer["data"]["status"], "active", "{answer}");

    // The hourly sweep raises the cap, and doesn't look for a WeldHost domain.
    let tomorrow = OffsetDateTime::now_utc() + time::Duration::days(1);
    let warmup = WarmupEngine {
        master: master.clone(),
        tenants: {
            let db = tenant.clone();
            Arc::new(move |_| {
                Box::pin(std::future::ready(Ok(WarmupTenant {
                    db: db.clone(),
                    workspace_id: WS.to_owned(),
                    clerk_org_id: Some(ORG.to_owned()),
                })))
            })
        },
        events: EntityEventPublisher::new(None, TaskTracker::new()),
    };
    run_warmup_sweep(&warmup, tomorrow).await;
    let mailbox = one(&tenant, MAILBOX).await;
    assert_eq!(mailbox["status"], "active", "{mailbox}");
    assert_eq!(mailbox["ramp"], 15);

    // A campaign wrote to Jane and Bob; Eve is a stranger.
    run(
        &tenant,
        &[
            "insert into reach_campaigns (id, name, status, timezone, send_days, window_start, window_end, daily_limit, min_gap_minutes) values ('rcmp_c1', 'C', 'active', 'UTC', '[1,2,3,4,5,6,7]', '00:00', '23:59', 100, 8)",
            "insert into reach_prospects (id, email, first_name, company_domain) values ('rpro_c1', 'jane@bigco.io', 'Jane', 'bigco.io'), ('rpro_c2', 'bob@otherco.io', 'Bob', 'otherco.io')",
            "insert into reach_enrollments (id, campaign_id, prospect_id, mailbox_id, status, current_step, next_send_at) select 'renr_c1', 'rcmp_c1', 'rpro_c1', id, 'active', 1, now() + interval '1 day' from reach_mailboxes",
            "insert into reach_enrollments (id, campaign_id, prospect_id, mailbox_id, status, current_step, next_send_at) select 'renr_c2', 'rcmp_c1', 'rpro_c2', id, 'active', 1, now() + interval '1 day' from reach_mailboxes",
            "insert into reach_messages (id, direction, campaign_id, enrollment_id, mailbox_id, prospect_id, thread_key, message_id_header, from_email, to_email, status, sent_at) select 'rmsg_c1', 'out', 'rcmp_c1', 'renr_c1', id, 'rpro_c1', 'out1@getacme.com', 'out1@getacme.com', email, 'jane@bigco.io', 'sent', now() - interval '1 hour' from reach_mailboxes",
            "insert into reach_messages (id, direction, campaign_id, enrollment_id, mailbox_id, prospect_id, thread_key, message_id_header, from_email, to_email, status, sent_at) select 'rmsg_c2', 'out', 'rcmp_c1', 'renr_c2', id, 'rpro_c2', 'out2@getacme.com', 'out2@getacme.com', email, 'bob@otherco.io', 'sent', now() - interval '1 hour' from reach_mailboxes",
        ],
    )
    .await;
    let now = OffsetDateTime::now_utc();
    let at = now.unix_timestamp();
    let put = |folder: &str, id: &str, raw: Vec<u8>, received: i64| {
        imap.deliver_raw(EMAIL, folder, id, raw, received)
            .expect("delivered");
    };
    // Bob wrote about something else before the campaign did.
    put(
        "INBOX",
        "old@otherco.io",
        mail("old@otherco.io", "bob@otherco.io", "", "Lunch?"),
        at - 7200,
    );
    put(
        "INBOX",
        "eve@private.io",
        mail("eve@private.io", "eve@private.io", "", "A private matter"),
        at,
    );
    put(
        "INBOX",
        "report@private.io",
        mail(
            "report@private.io",
            "mailer-daemon@private.io",
            "",
            "<stranger@nowhere.io>: 550 5.1.1 user unknown",
        ),
        at,
    );
    // Jane's answer landed in the junk folder.
    put(
        "Spam",
        "re1@bigco.io",
        mail(
            "re1@bigco.io",
            "Jane <jane@bigco.io>",
            "In-Reply-To: <out1@getacme.com>\r\n",
            "Sounds good, call me.",
        ),
        at,
    );
    let tenants: SendTenants = {
        let db = tenant.clone();
        Arc::new(move |_| {
            Box::pin(std::future::ready(Ok(SendTenant {
                db: db.clone(),
                clerk_org_id: Some(ORG.to_owned()),
            })))
        })
    };
    let replies = ReplyEngine {
        master: master.clone(),
        tenants,
        keyring: keyring(),
        imap: Arc::new(imap.clone()),
        storage: None,
        events: EntityEventPublisher::new(None, TaskTracker::new()),
        classifier: None,
    };
    let swept = run_reply_sweep(&replies, now + time::Duration::seconds(1)).await;
    assert_eq!((swept.due, swept.failed), (1, 0));
    let inbound = one(
        &tenant,
        "select coalesce(jsonb_agg(jsonb_build_array(message_id_header, kind, prospect_id)), '[]') from reach_messages where direction = 'in'",
    )
    .await;
    assert_eq!(inbound, json!([["re1@bigco.io", "reply", "rpro_c1"]]));
    let enrolled = "select jsonb_agg(status order by id) from reach_enrollments";
    assert_eq!(one(&tenant, enrolled).await, json!(["replied", "active"]));
    // Nothing private was fetched whole, and nothing was marked as read.
    let log = imap.log().join("\n");
    assert!(!log.contains("UID STORE"), "{log}");
    assert!(
        !log.contains("UID FETCH 1 BODY\nsam@getacme.com: UID FETCH 2 BODY"),
        "{log}"
    );
    for folder in ["INBOX", "Spam"] {
        for message in imap.messages(EMAIL, folder) {
            assert!(message.flags.is_empty());
        }
    }

    // Bob's own mail after ours counts as an answer; a second pass stores
    // nothing twice.
    put(
        "INBOX",
        "new@otherco.io",
        mail(
            "new@otherco.io",
            "bob@otherco.io",
            "",
            "Please unsubscribe me",
        ),
        at + 60,
    );
    run_reply_sweep(&replies, now + time::Duration::minutes(5)).await;
    assert_eq!(
        one(
            &tenant,
            "select to_jsonb(count(*)) from reach_messages where direction = 'in'"
        )
        .await,
        json!(2)
    );
    assert_ne!(one(&tenant, enrolled).await[1], "active");

    // The same mailbox at Google, with Google switched off: left alone, and it
    // says so. Back at its own server the note goes.
    let sealed_for = |host: &str| {
        credentials::seal(
            &keyring(),
            &credentials::MailServerCredentials {
                host: host.to_owned(),
                port: 993,
                tls: true,
                username: EMAIL.to_owned(),
                password: right.clone(),
            },
        )
        .expect("sealed")
    };
    for (host, noted) in [("imap.gmail.com", true), ("imap.getacme.com", false)] {
        sqlx::query("update reach_mailboxes set imap_credentials = $1")
            .bind(sealed_for(host))
            .execute(&tenant)
            .await
            .expect("moved");
        let before = imap.log().len();
        let at = now + time::Duration::minutes(if noted { 11 } else { 17 });
        assert_eq!(run_reply_sweep(&replies, at).await.due, 1);
        assert_eq!(imap.log().len() == before, noted, "{host}");
        let mailbox = one(&tenant, MAILBOX).await;
        assert_eq!(mailbox["status"], "active");
        assert_eq!(mailbox["error"].is_string(), noted, "{mailbox}");
    }

    // A changed password: noted first, out of use the second time, not tried
    // again after that.
    imap.add_account(EMAIL, &changed);
    run_reply_sweep(&replies, now + time::Duration::minutes(23)).await;
    let mailbox = one(&tenant, MAILBOX).await;
    assert_eq!(mailbox["status"], "active");
    assert!(mailbox["error"].is_string());
    run_reply_sweep(&replies, now + time::Duration::minutes(29)).await;
    let mailbox = one(&tenant, MAILBOX).await;
    assert_eq!(mailbox["status"], "error");
    assert_eq!(mailbox["reason"], "imap_login_failed");
    let swept = run_reply_sweep(&replies, now + time::Duration::minutes(35)).await;
    assert_eq!(swept.due, 1);
    let due: Option<OffsetDateTime> = sqlx::query_scalar(
        "select next_due_at from workspace_due_index where workspace_id = 'ws_p8reachco' and kind = $1",
    )
    .bind(REPLY_DUE_KIND)
    .fetch_optional(&master)
    .await
    .expect("due");
    assert_eq!(due, None);

    // The new password brings it back, with the ramp it had.
    changed.clone_into(&mut smtp.password.lock().expect("password"));
    let (status, answer) = call(&api, "POST", path, &body(EMAIL, &changed)).await;
    assert_eq!(status, StatusCode::OK, "{answer}");
    assert_eq!(answer["data"]["id"], id.as_str());
    let mailbox = one(&tenant, MAILBOX).await;
    assert_eq!(mailbox["status"], "active");
    assert_eq!(mailbox["error"], Value::Null);
    assert_eq!(mailbox["ramp"], 15);

    // Deleted and connected again: the same mailbox, from the start.
    let (status, _) = call(&api, "DELETE", &format!("{path}/{id}"), &json!({})).await;
    assert_eq!(status, StatusCode::NO_CONTENT);
    let (status, answer) = call(&api, "POST", path, &body(EMAIL, &changed)).await;
    assert_eq!(status, StatusCode::OK, "{answer}");
    let mailbox = one(&tenant, MAILBOX).await;
    assert_eq!(mailbox["deleted"], false);
    assert_eq!(mailbox["ramp"], 10);
}
