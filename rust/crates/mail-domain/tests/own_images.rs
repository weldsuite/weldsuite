//! A reply that quotes a mail with inline images carries those images: their
//! links open for signed-in members only. No signed link leaves, and a link
//! to another conversation's file is not turned into the file.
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
use weldsuite_mail_domain::send::{SendDeps, SendInput, SendOptions, send_and_persist};
use weldsuite_ports::{
    DynCache, FileStore as _, FileStores, MemoryCache, MemoryFileStore, PutOptions,
    RecordingMailTransport,
};

const PUBLIC: &str = "https://app.example/api/storage/public";

async fn seed(tenant: &PgPool) {
    sqlx::raw_sql(
        r#"delete from mail_attachments where id like 'att_oim_%';
          delete from mail_messages where account_id = 'mail_oim';
          delete from mail_accounts where id = 'mail_oim';
          delete from mail_domains where id = 'mdom_oim';
          insert into mail_domains (id, domain_name, is_active, dns_status, catch_all_enabled, created_at, updated_at)
              values ('mdom_oim', 'oim.test', true, 'verified', false, now(), now());
          insert into mail_accounts (id, name, email, is_shared) values ('mail_oim', 'Tom', 'tom@oim.test', true);
          insert into mail_messages (id, account_id, message_id, thread_id, "from", "to", sent_date) values
              ('msg_oim_a', 'mail_oim', '<a@oim>', '<a@oim>', '{}', '[]', now()),
              ('msg_oim_b', 'mail_oim', '<b@oim>', '<b@oim>', '{}', '[]', now());
          insert into mail_attachments (id, message_id, file_name, content_type, size, storage_path) values
              ('att_oim_a', 'msg_oim_a', 'logo.png', 'image/png', 4, 'workspaces/ws_oim/mail/attachments/msg_oim_a/1_logo.png'),
              ('att_oim_b', 'msg_oim_b', 'secret.png', 'image/png', 6, 'workspaces/ws_oim/mail/attachments/msg_oim_b/1_secret.png');"#,
    )
    .execute(tenant)
    .await
    .expect("seed");
}

#[tokio::test]
async fn a_reply_carries_the_images_it_quotes() {
    let Ok(url) = std::env::var("WELDSUITE_TEST_TENANT_URL") else {
        eprintln!("test database not set; skipping");
        return;
    };
    let tenant = master_pool(&url, 2).expect("tenant pool");
    seed(&tenant).await;
    let (private, public) = (MemoryFileStore::default(), MemoryFileStore::default());
    let options = PutOptions::content_type("image/png");
    let logo = "workspaces/ws_oim/mail/attachments/msg_oim_a/1_logo.png";
    let secret = "workspaces/ws_oim/mail/attachments/msg_oim_b/1_secret.png";
    // One from before the private bucket, one from after.
    public
        .put(logo, b"LOGO".to_vec(), &options)
        .await
        .expect("put");
    private
        .put(secret, b"SECRET".to_vec(), &options)
        .await
        .expect("put");
    let files = FileStores {
        private: Arc::new(private),
        public: Some(Arc::new(public)),
    };
    let cache = Arc::new(MemoryCache::new());
    cache
        .put_boxed("mx:recipient.oim.test", "1", None)
        .await
        .expect("seeded");
    let mx = MxLookup {
        cache: Some(cache),
        doh: None,
    };
    let guard = OutboundGuard::default();
    let transport = RecordingMailTransport::new();
    let deps = SendDeps {
        db: &tenant,
        guard: &guard,
        transport: Some(&transport),
        connected: None,
        files: Some(&files),
        mx: &mx,
        public_url: Some(PUBLIC),
        after_send: None,
    };
    let signed =
        format!("https://app.example/api/storage/private/{secret}?exp=1793275252&amp;sig=c2ln");
    let input = SendInput {
        to: vec!["anna@recipient.oim.test".to_owned()],
        subject: Some("Re: Hello".to_owned()),
        html_body: Some(format!(
            "<p>Hi</p><blockquote><img src=\"{PUBLIC}/{logo}\"><img src=\"{signed}\"></blockquote>"
        )),
        in_reply_to: Some("<a@oim>".to_owned()),
        ..SendInput::default()
    };
    let sent = send_and_persist(
        &deps,
        "org_oim",
        "user_oim",
        "mail_oim",
        &input,
        &SendOptions::default(),
    )
    .await
    .expect("sent");
    // Quoted-printable's soft line breaks and `=` undone.
    let raw = String::from_utf8_lossy(&transport.sent()[0].raw)
        .replace("=\r\n", "")
        .replace("=3D", "=");
    assert!(raw.contains("cid:att_oim_a@inline"), "{raw}");
    // "LOGO" in base64; its last `=` went with the line break above.
    assert!(raw.contains("TE9HTw="), "the image itself: {raw}");
    assert!(!raw.contains("U0VDUkVU"), "another thread's file: {raw}");
    assert!(!raw.contains("sig=") && !raw.contains("c2ln"), "{raw}");
    // The SENT copy keeps links its readers can open, without a signature.
    let html: String = sqlx::query_scalar("select html_body from mail_messages where id = $1")
        .bind(&sent.message_id)
        .fetch_one(&tenant)
        .await
        .expect("the copy");
    assert!(html.contains(&format!("{PUBLIC}/{logo}")), "{html}");
    assert!(html.contains(secret) && !html.contains("sig="), "{html}");
}
