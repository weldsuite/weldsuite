//! A send needs a verified sender domain (`SENDER_DOMAIN_NOT_VERIFIED`):
//! an account on a custom domain whose DNS is not verified yet can't send,
//! one on a verified domain can, and a free WeldMail address
//! (`<name>.weldmail.eu`, no `mail_domains` row) always can.
//!
//! Runs against the real schema when `WELDSUITE_TEST_TENANT_URL` is set (as
//! CI does, `scripts/rust-test-db.ts`); otherwise it returns early.

#![allow(
    clippy::disallowed_methods,
    reason = "test fixtures are written in SQL"
)]

use std::sync::Arc;

use weldsuite_db::{PgPool, master_pool};
use weldsuite_mail_domain::outbound::OutboundGuard;
use weldsuite_mail_domain::recipients::MxLookup;
use weldsuite_mail_domain::send::{SendDeps, SendError, SendInput, SendOptions, send_and_persist};
use weldsuite_ports::{DynCache, MemoryCache, RecordingMailTransport};

fn tenant() -> Option<PgPool> {
    let url = std::env::var("WELDSUITE_TEST_TENANT_URL").ok()?;
    Some(master_pool(&url, 2).expect("tenant pool"))
}

async fn seed(tenant: &PgPool) {
    sqlx::raw_sql(
        r"delete from mail_messages where account_id like 'mail_sdg_%';
          delete from mail_accounts where id like 'mail_sdg_%';
          delete from mail_domains where id like 'mdom_sdg_%';
          insert into mail_domains (id, domain_name, is_active, dns_status, dkim_verified, catch_all_enabled, created_at, updated_at) values
              ('mdom_sdg_ok', 'verified.sdg.test', true, 'verified', null, false, now(), now()),
              ('mdom_sdg_dkim', 'dkim.sdg.test', true, 'pending', true, false, now(), now()),
              ('mdom_sdg_wait', 'pending.sdg.test', true, 'pending', false, false, now(), now());
          insert into mail_accounts (id, name, email, is_shared) values
              ('mail_sdg_ok', 'Verified', 'tom@verified.sdg.test', true),
              ('mail_sdg_wait', 'Pending', 'tom@pending.sdg.test', true),
              ('mail_sdg_dkim', 'Dkim', 'tom@dkim.sdg.test', true),
              ('mail_sdg_free', 'Free', 'tom@acme.weldmail.eu', true);",
    )
    .execute(tenant)
    .await
    .expect("seed");
}

async fn send_from(
    tenant: &PgPool,
    transport: &RecordingMailTransport,
    account_id: &str,
    options: &SendOptions,
) -> Result<(), SendError> {
    let cache = Arc::new(MemoryCache::new());
    cache
        .put_boxed("mx:recipient.sdg.test", "1", None)
        .await
        .expect("seeded");
    let mx = MxLookup {
        cache: Some(cache),
        doh: None,
    };
    let guard = OutboundGuard::default();
    let deps = SendDeps {
        db: tenant,
        guard: &guard,
        transport: Some(transport),
        connected: None,
        files: None,
        mx: &mx,
        public_url: None,
        after_send: None,
    };
    let input = SendInput {
        to: vec!["anna@recipient.sdg.test".to_owned()],
        subject: Some("Hello".to_owned()),
        body: Some("Hi Anna".to_owned()),
        ..SendInput::default()
    };
    send_and_persist(&deps, "org_sdg", "user_sdg", account_id, &input, options)
        .await
        .map(|_| ())
}

#[tokio::test]
async fn only_a_verified_sender_domain_sends() {
    let Some(tenant) = tenant() else {
        eprintln!("test database not set; skipping");
        return;
    };
    seed(&tenant).await;

    let platform = SendOptions::default();
    // The public API refuses free addresses (ADR MAIL-005).
    let api = SendOptions {
        allow_shared_domain: false,
        ..SendOptions::default()
    };

    // A custom domain with no verified DKIM record is refused.
    let transport = RecordingMailTransport::new();
    let refused = send_from(&tenant, &transport, "mail_sdg_wait", &platform)
        .await
        .expect_err("refused");
    let SendError::Mail { code, message, .. } = refused else {
        panic!("not a mail error: {refused:?}");
    };
    assert_eq!(code, "SENDER_DOMAIN_NOT_VERIFIED");
    assert!(message.contains("Settings › Apps › WeldMail › Domains"));
    assert!(message.contains("pending.sdg.test"));
    assert!(transport.sent().is_empty(), "nothing left the building");

    // A verified domain, a domain with only its DKIM verified (the MX is still
    // elsewhere) and a free WeldMail address send from the platform.
    for account in ["mail_sdg_ok", "mail_sdg_dkim", "mail_sdg_free"] {
        send_from(&tenant, &transport, account, &platform)
            .await
            .unwrap_or_else(|error| panic!("{account} sends: {error:?}"));
    }
    assert_eq!(transport.sent().len(), 3);

    // Through the API a free address is refused, a verified domain sends.
    let refused = send_from(&tenant, &transport, "mail_sdg_free", &api)
        .await
        .expect_err("refused");
    assert!(
        matches!(&refused, SendError::Mail { code, .. } if code == "SENDER_DOMAIN_NOT_VERIFIED")
    );
    send_from(&tenant, &transport, "mail_sdg_dkim", &api)
        .await
        .expect("dkim-verified domain sends through the API");
    assert_eq!(transport.sent().len(), 4);
}
