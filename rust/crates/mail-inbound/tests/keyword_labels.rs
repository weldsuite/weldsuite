//! Keyword auto-labels end to end on the real schema: a label with keywords
//! and no description goes on matching mail without a model.
//!
//! Needs `WELDSUITE_TEST_MASTER_URL` and `WELDSUITE_TEST_TENANT_URL`
//! (`scripts/rust-test-db.ts`); skipped without them.

#![allow(
    clippy::disallowed_methods,
    reason = "test fixtures are written in SQL"
)]

mod support;

use serde_json::json;
use support::{Mailbox, message};

#[tokio::test]
async fn keywords_label_incoming_mail_without_ai() {
    let Some(mailbox) = Mailbox::new("keywords").await else {
        return;
    };
    mailbox
        .exec(
            "insert into mail_labels (id, account_id, name, message_count, ai_enabled, ai_keywords) values
               ('label_kw_inv', 'mbx_keywords', 'Invoices', 0, true, '[\"invoice\"]'),
               ('label_kw_off', 'mbx_keywords', 'Switched off', 0, false, '[\"invoice\"]'),
               ('label_kw_from', 'mbx_keywords', 'Supplier', 0, true, '[\"supplier-kw.test\"]'),
               ('label_kw_miss', 'mbx_keywords', 'Voices', 0, true, '[\"voice\"]')",
        )
        .await;

    mailbox
        .deliver(&message("keywords", "kw-1", "Your INVOICE #4", &[]))
        .await;
    assert_eq!(
        mailbox.labels("kw-1").await,
        json!(["INBOX", "Invoices", "Supplier"])
    );
}
