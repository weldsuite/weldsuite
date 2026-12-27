//! A campaign email's unsubscribe link from send to opt-out, on the real
//! schema (`WELDSUITE_TEST_MASTER_URL` and `WELDSUITE_TEST_TENANT_URL`;
//! skipped without them): the email carries the link and the one-click
//! header, opening it changes nothing, posting to it suppresses the address
//! and the next step is not sent.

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
use tower::ServiceExt;
use weldsuite_db::Keyring;
use weldsuite_events::{EntityEventPublisher, TaskTracker};
use weldsuite_ports::{BoxFuture, DefaultFlags};
use weldsuite_reach::send::{
    ReachSendMessage, SendEngine, SendOutcome, SendTenant, SendTenants, process_send_message,
};
use weldsuite_reach::{UnsubscribePages, public_router};
use weldsuite_reach_domain::smtp::{SmtpConfig, SmtpEnvelope, SmtpSendResult, SmtpTransport};
use weldsuite_reach_domain::unsubscribe::{LinkDomain, sign};
use weldsuite_reach_domain::{credentials, parse_iso};

const WS: &str = "ws_p8reachun";
const ORG: &str = "org_p8reachun";

struct Smtp(Mutex<Vec<String>>);

impl SmtpTransport for Smtp {
    fn send(
        &self,
        _config: SmtpConfig,
        _envelope: SmtpEnvelope,
        raw: String,
    ) -> BoxFuture<'_, Result<SmtpSendResult, String>> {
        self.0.lock().expect("calls").push(raw);
        Box::pin(std::future::ready(Ok(SmtpSendResult::from_json(
            &json!({ "ok": true, "response": "250 OK" }),
        ))))
    }
}

fn keyring() -> Keyring {
    Keyring {
        v1: Some(format!("{}1", "0".repeat(63))),
        v2: None,
    }
}

async fn run(db: &PgPool, statements: &[&'static str]) {
    for sql in statements {
        sqlx::query(sqlx::AssertSqlSafe(*sql))
            .execute(db)
            .await
            .unwrap_or_else(|e| panic!("{sql}: {e}"));
    }
}

async fn reset(master: &PgPool, tenant: &PgPool) {
    run(
        master,
        &[
            "delete from workspace_due_index where workspace_id = 'ws_p8reachun'",
            "delete from workspace_app_access where workspace_id = 'ws_p8reachun'",
            "delete from workspaces where id = 'ws_p8reachun'",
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
            "delete from reach_settings",
        ],
    )
    .await;
}

async fn seed(master: &PgPool, tenant: &PgPool) {
    run(
        master,
        &[
            "insert into workspaces (id, name, slug, clerk_org_id) values ('ws_p8reachun', 'Reach', 'p8reachun', 'org_p8reachun')",
            "insert into workspace_app_access (id, workspace_id, app_code, status) values ('waa_p8reachun', 'ws_p8reachun', 'weldreach', 'approved')",
        ],
    )
    .await;
    let login = credentials::seal(
        &keyring(),
        &credentials::MailServerCredentials {
            host: "smtp.getacme.com".to_owned(),
            port: 465,
            tls: true,
            username: "sam@getacme.com".to_owned(),
            password: "pw".to_owned(),
        },
    )
    .expect("sealed");
    sqlx::query(
        "insert into reach_mailboxes (id, domain_id, email, first_name, last_name, type, status, daily_cap, ramp_current, inbound_token, smtp_credentials)
         values ('rmbx_u1', 'rdom_u1', 'sam@getacme.com', 'Sam', 'Taylor', 'shared', 'active', 30, 30, 'tok_u1', $1)",
    )
    .bind(&login)
    .execute(tenant)
    .await
    .expect("mailbox");
    run(
        tenant,
        &[
            "insert into reach_settings (id, sender_company_name, sender_address, default_timezone) values ('rset_u1', 'Acme <BV>', 'Street 1', 'UTC')",
            "insert into reach_campaigns (id, name, status, timezone, send_days, window_start, window_end, daily_limit, min_gap_minutes) values ('rcmp_u1', 'C', 'active', 'UTC', '[1,2,3,4,5,6,7]', '00:00', '23:59', 100, 8)",
            "insert into reach_campaign_steps (id, campaign_id, \"order\", subject, body, delay_days, delay_hours, reply_in_thread) values ('rstp_u0', 'rcmp_u1', 0, 'Hi', 'Hello', 0, 0, true), ('rstp_u1', 'rcmp_u1', 1, 'Again', 'Bump', 2, 0, true)",
            "insert into reach_campaign_mailboxes (id, campaign_id, mailbox_id) values ('rcmb_u1', 'rcmp_u1', 'rmbx_u1')",
            "insert into reach_prospects (id, email, first_name, company_domain) values ('rpro_u1', 'jane@bigco.io', 'Jane', 'bigco.io')",
            "insert into reach_enrollments (id, campaign_id, prospect_id, status, current_step, next_send_at) values ('renr_u1', 'rcmp_u1', 'rpro_u1', 'active', 0, '2026-10-12T09:00:00Z')",
        ],
    )
    .await;
}

async fn one(db: &PgPool, sql: &'static str) -> Value {
    sqlx::query_scalar(sql)
        .fetch_one(db)
        .await
        .unwrap_or_else(|e| panic!("{sql}: {e}"))
}

async fn call(app: &Router, method: &str, path: &str, language: &str) -> (StatusCode, String) {
    let request = Request::builder()
        .method(method)
        .uri(path)
        .header("accept-language", language)
        .header("content-type", "application/x-www-form-urlencoded")
        .body(Body::from("List-Unsubscribe=One-Click"))
        .expect("request");
    let response = app.clone().oneshot(request).await.expect("response");
    assert!(response.headers().contains_key("content-security-policy"));
    assert_eq!(response.headers()["cache-control"], "no-store");
    let status = response.status();
    let body = to_bytes(response.into_body(), 100_000).await.expect("body");
    (status, String::from_utf8(body.to_vec()).expect("text"))
}

#[tokio::test]
#[allow(
    clippy::too_many_lines,
    reason = "one recipient through every step in turn"
)]
async fn an_unsubscribe_link_from_send_to_opt_out() {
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
    seed(&master, &tenant).await;

    let db = tenant.clone();
    let tenants: SendTenants = Arc::new(move |reference| {
        let db = db.clone();
        Box::pin(async move {
            assert_eq!(reference, WS);
            Ok(SendTenant {
                db,
                clerk_org_id: Some(ORG.to_owned()),
            })
        })
    });
    let smtp = Arc::new(Smtp(Mutex::new(Vec::new())));
    let events = EntityEventPublisher::new(None, TaskTracker::new());
    let engine = SendEngine {
        master: master.clone(),
        tenants: Arc::clone(&tenants),
        keyring: keyring(),
        transport: Arc::clone(&smtp) as Arc<dyn SmtpTransport>,
        events: events.clone(),
        flags: Arc::new(DefaultFlags),
        link_domain: LinkDomain::new("links.example.eu"),
    };
    let message = ReachSendMessage {
        workspace_id: WS.to_owned(),
        enqueued_at: 0,
    };
    let sent_at = |at: &'static str| move || parse_iso(at).expect("time");

    // The first step goes out with the link and the one-click header.
    let outcome = process_send_message(&engine, &message, &sent_at("2026-10-12T10:00:00.000Z"))
        .await
        .expect("processed");
    assert!(
        matches!(&outcome, SendOutcome::Ticked(t) if t.sent == 1),
        "{outcome:?}"
    );
    let row = one(&tenant, "select to_jsonb(m) from reach_messages m").await;
    let token = sign(&keyring(), WS, row["id"].as_str().expect("id")).expect("token");
    let path = format!("/public/reach/unsubscribe/{token}");
    let url = format!("https://links.example.eu{path}");
    assert_eq!(
        row["body_text"].as_str().expect("body"),
        format!(
            "Hello\n\n-- \n{}\n{url}\nAcme <BV>\nStreet 1",
            weldsuite_reach_domain::render::DEFAULT_OPT_OUT_TEXT
        )
    );
    let raw = smtp.0.lock().expect("calls")[0].replace("\r\n ", " ");
    assert!(
        raw.contains(&format!(
            "\r\nList-Unsubscribe: <{url}>, <mailto:sam@getacme.com?subject=unsubscribe>\r\n"
        )),
        "{raw}"
    );
    assert!(raw.contains("\r\nList-Unsubscribe-Post: List-Unsubscribe=One-Click\r\n"));

    let app: Router = public_router(UnsubscribePages {
        keyring: keyring(),
        tenants,
        events,
    });

    // Opening the link (a person, or a link scanner) changes nothing.
    let (status, page) = call(&app, "GET", &path, "nl-NL").await;
    assert_eq!(status, StatusCode::OK);
    assert!(page.contains("<html lang=\"nl\">") && page.contains("<form method=\"post\">"));
    assert!(page.contains("Acme &lt;BV&gt;") && page.contains("j***@bigco.io"));
    assert!(!page.contains("jane@bigco.io"));
    let count = "select to_jsonb(count(*)) from reach_suppressions";
    assert_eq!(one(&tenant, count).await, json!(0));

    // A forged token names nobody.
    let forged = path.replace("rmsg_", "rmsg_x");
    assert_eq!(
        call(&app, "GET", &forged, "en").await.0,
        StatusCode::NOT_FOUND
    );
    assert_eq!(
        call(&app, "POST", &forged, "en").await.0,
        StatusCode::NOT_FOUND
    );
    assert_eq!(one(&tenant, count).await, json!(0));

    // Posting to it opts out, once however often it is pressed.
    for _ in 0..2 {
        let (status, page) = call(&app, "POST", &path, "en").await;
        assert_eq!(status, StatusCode::OK);
        assert!(page.contains("You are unsubscribed") && !page.contains("<form"));
    }
    assert_eq!(
        one(&tenant, "select jsonb_agg(jsonb_build_object('value', value, 'type', type, 'reason', reason)) from reach_suppressions").await,
        json!([{ "value": "jane@bigco.io", "type": "email", "reason": "unsubscribed" }])
    );
    assert_eq!(
        one(&tenant, "select jsonb_build_object('status', e.status, 'next', e.next_send_at, 'validation', p.validation, 'count', c.stats->'unsubscribed', 'campaign', c.status) from reach_enrollments e join reach_prospects p on p.id = e.prospect_id join reach_campaigns c on c.id = e.campaign_id").await,
        json!({ "status": "unsubscribed", "next": null, "validation": "suppressed", "count": 1, "campaign": "completed" })
    );

    // Even an enrollment that is due again is stopped by the suppression
    // instead of sent its next step.
    run(
        &tenant,
        &[
            "update reach_campaigns set status = 'active', completed_at = null",
            "update reach_enrollments set status = 'active', next_send_at = '2026-10-14T09:00:00Z'",
        ],
    )
    .await;
    let outcome = process_send_message(&engine, &message, &sent_at("2026-10-14T10:00:00.000Z"))
        .await
        .expect("processed");
    assert!(
        matches!(&outcome, SendOutcome::Ticked(t) if t.claimed == 1 && t.sent == 0),
        "{outcome:?}"
    );
    assert_eq!(smtp.0.lock().expect("calls").len(), 1);
    assert_eq!(
        one(&tenant, "select to_jsonb(status) from reach_enrollments").await,
        json!("unsubscribed")
    );
    reset(&master, &tenant).await;
}
