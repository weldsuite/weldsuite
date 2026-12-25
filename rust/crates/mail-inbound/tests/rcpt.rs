//! The `RCPT TO` check over HTTP: a mailbox whose storage has been full for
//! too long is deferred, and a storage check that fails never holds up mail.
//!
//! Runs when `WELDSUITE_TEST_MASTER_URL` is set; otherwise it returns early.

#![allow(
    clippy::disallowed_methods,
    reason = "test fixtures are written in SQL"
)]

use std::sync::Arc;

use axum::Router;
use axum::body::Body;
use axum::http::{Request, StatusCode};
use tower::ServiceExt;
use weldsuite_db::{PgPool, master_pool};
use weldsuite_mail_inbound::rcpt::{MailboxFull, router_with};

async fn seed(master: &PgPool) {
    for sql in [
        "delete from mail_account_registry where workspace_id in ('ws_rcpt_full', 'ws_rcpt_broken', 'ws_rcpt_room')",
        "delete from workspaces where id in ('ws_rcpt_full', 'ws_rcpt_broken', 'ws_rcpt_room')",
        "insert into workspaces (id, name, slug, clerk_org_id) values
           ('ws_rcpt_full', 'Full', 'rcpt-full', 'org_rcpt_full'),
           ('ws_rcpt_broken', 'Broken', 'rcpt-broken', 'org_rcpt_broken'),
           ('ws_rcpt_room', 'Room', 'rcpt-room', 'org_rcpt_room')",
        "insert into mail_account_registry (id, email, tenant_kind, workspace_id, account_id, is_active) values
           ('mreg_rcpt_1', 'me@rcpt-full.test', 'workspace', 'ws_rcpt_full', 'mbx_1', true),
           ('mreg_rcpt_2', 'me@rcpt-broken.test', 'workspace', 'ws_rcpt_broken', 'mbx_2', true),
           ('mreg_rcpt_3', 'me@rcpt-room.test', 'workspace', 'ws_rcpt_room', 'mbx_3', true)",
    ] {
        sqlx::query(sql).execute(master).await.expect("seeds");
    }
}

async fn check(app: &Router, address: &str) -> StatusCode {
    let request = Request::post("/recipients")
        .header("authorization", "Bearer secret")
        .body(Body::from(format!(r#"{{"address":"{address}"}}"#)))
        .expect("a request");
    app.clone()
        .oneshot(request)
        .await
        .expect("answers")
        .status()
}

#[tokio::test]
async fn only_a_full_mailbox_is_deferred() {
    let Ok(url) = std::env::var("WELDSUITE_TEST_MASTER_URL") else {
        eprintln!("WELDSUITE_TEST_MASTER_URL not set; skipping");
        return;
    };
    let master = master_pool(&url, 2).expect("master pool");
    seed(&master).await;
    let full: MailboxFull = Arc::new(|workspace| {
        Box::pin(async move {
            match workspace.as_str() {
                "ws_rcpt_full" => Ok(true),
                "ws_rcpt_broken" => Err("no database".to_owned()),
                _ => Ok(false),
            }
        })
    });
    let app: Router = router_with(master, Some("secret".to_owned()), None, Some(full));
    assert_eq!(
        check(&app, "me@rcpt-full.test").await,
        StatusCode::INSUFFICIENT_STORAGE
    );
    assert_eq!(check(&app, "me@rcpt-broken.test").await, StatusCode::OK);
    assert_eq!(check(&app, "me@rcpt-room.test").await, StatusCode::OK);
    assert_eq!(
        check(&app, "nobody@rcpt-full.test").await,
        StatusCode::NOT_FOUND
    );
}
