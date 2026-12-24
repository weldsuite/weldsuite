//! Email groups on the inbound path: a group's registry row stands for its
//! member mailboxes (each as its own recipient, at its own address), one
//! mailbox is one recipient however many ways it was addressed, and a group
//! that is switched off, empty or lists a deleted mailbox is skipped, never
//! an error.
//!
//! Needs `WELDSUITE_TEST_MASTER_URL` and `WELDSUITE_TEST_TENANT_URL`
//! (`scripts/rust-test-db.ts`); skipped without them.

#![allow(
    clippy::disallowed_methods,
    reason = "test fixtures are written in SQL"
)]

use std::collections::HashMap;
use std::sync::Arc;

use sqlx::PgPool;
use weldsuite_mail_inbound::recipients::{
    RecipientMatch, find_recipient_accounts, lookup_recipient,
};
use weldsuite_mail_inbound::{FanOut, InboundContext, StaticDbs};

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

const WS: &str = "ws_mailin_groups";

async fn seed(master: &PgPool, tenant: &PgPool) {
    exec(
        master,
        &[
            "delete from mail_account_registry where workspace_id = 'ws_mailin_groups'",
            "delete from workspaces where id = 'ws_mailin_groups'",
            "insert into workspaces (id, name, slug, clerk_org_id) values ('ws_mailin_groups', 'Groups', 'mailin-groups', 'org_mailin_groups')",
            "insert into mail_account_registry (id, email, tenant_kind, workspace_id, account_id, is_active) values
               ('mreg_grp_a', 'anna@mailin-groups.test', 'workspace', 'ws_mailin_groups', 'mbx_grp_anna', true),
               ('mreg_grp_i', 'info@mailin-groups.test', 'workspace', 'ws_mailin_groups', 'mgrp_grp_info', true),
               ('mreg_grp_s', 'sales@mailin-groups.test', 'workspace', 'ws_mailin_groups', 'mgrp_grp_sales', true),
               ('mreg_grp_o', 'off@mailin-groups.test', 'workspace', 'ws_mailin_groups', 'mgrp_grp_off', true),
               ('mreg_grp_e', 'empty@mailin-groups.test', 'workspace', 'ws_mailin_groups', 'mgrp_grp_empty', true),
               ('mreg_grp_x', 'closed@mailin-groups.test', 'workspace', 'ws_mailin_groups', 'mgrp_grp_closed', false)",
        ],
    )
    .await;
    exec(
        tenant,
        &[
            "delete from mail_groups where id like 'mgrp_grp_%'",
            "delete from mail_accounts where id like 'mbx_grp_%'",
            "delete from workspace_members where id like 'wm_grp_%'",
            "insert into mail_accounts (id, name, email, is_shared) values
               ('mbx_grp_anna', 'Anna', 'anna@mailin-groups.test', true),
               ('mbx_grp_bob', 'Bob', 'bob@mailin-groups.test', true)",
            "insert into mail_accounts (id, name, email, is_shared, deleted_at) values
               ('mbx_grp_gone', 'Gone', 'gone@mailin-groups.test', true, now())",
            "insert into mail_groups (id, name, email, member_account_ids, is_active) values
               ('mgrp_grp_info', 'Info', 'info@mailin-groups.test', '[\"mbx_grp_anna\", \"mbx_grp_bob\", \"mbx_grp_gone\", \"mbx_grp_unknown\"]', true),
               ('mgrp_grp_sales', 'Sales', 'sales@mailin-groups.test', '[\"mbx_grp_bob\"]', true),
               ('mgrp_grp_empty', 'Empty', 'empty@mailin-groups.test', '[]', true)",
            "insert into mail_groups (id, name, email, member_account_ids, is_active) values
               ('mgrp_grp_off', 'Off', 'off@mailin-groups.test', '[\"mbx_grp_anna\"]', false)",
            "insert into workspace_members (id, user_id, email, role, status) values
               ('wm_grp_1', 'user_grp_1', 'one@mailin-groups.test', 'OWNER', 'ACTIVE')",
        ],
    )
    .await;
}

fn context(master: &PgPool, tenant: &PgPool) -> InboundContext {
    InboundContext {
        master: master.clone(),
        tenants: Arc::new(StaticDbs(HashMap::from([(WS.to_owned(), tenant.clone())]))),
        storage: None,
        public_url: None,
        mail_storage: None,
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
    }
}

fn none() -> Vec<(String, String)> {
    Vec::new()
}

fn to(addresses: &[&str]) -> Vec<String> {
    addresses.iter().map(|a| (*a).to_owned()).collect()
}

/// The recipients as `(account id, address it was delivered at)`.
async fn deliveries(ctx: &InboundContext, addresses: &[&str]) -> Vec<(String, String)> {
    let mut found: Vec<(String, String)> = find_recipient_accounts(ctx, &to(addresses))
        .await
        .expect("resolves")
        .into_iter()
        .map(|account| (account.account_id, account.account_email))
        .collect();
    // The registry answers in no particular order.
    found.sort();
    found
}

#[tokio::test]
async fn a_group_address_delivers_into_each_member_mailbox_once() {
    let (Some(master), Some(tenant)) = (
        pool("WELDSUITE_TEST_MASTER_URL").await,
        pool("WELDSUITE_TEST_TENANT_URL").await,
    ) else {
        eprintln!("skipped: WELDSUITE_TEST_MASTER_URL / WELDSUITE_TEST_TENANT_URL are not set");
        return;
    };
    seed(&master, &tenant).await;
    let ctx = context(&master, &tenant);

    // The RCPT TO check: an active group answers like a mailbox, a group
    // switched off at the registry is refused.
    assert_eq!(
        lookup_recipient(&master, "Info@MailIn-Groups.test")
            .await
            .expect("looks up")
            .map(|recipient| recipient.matched),
        Some(RecipientMatch::Exact)
    );
    assert_eq!(
        lookup_recipient(&master, "closed@mailin-groups.test")
            .await
            .expect("looks up")
            .map(|recipient| recipient.matched),
        None
    );

    // The members, each at its own address; the deleted and the unknown
    // mailbox are skipped.
    let by_group = deliveries(&ctx, &["info@mailin-groups.test"]).await;
    assert_eq!(
        by_group,
        [
            (
                "mbx_grp_anna".to_owned(),
                "anna@mailin-groups.test".to_owned()
            ),
            (
                "mbx_grp_bob".to_owned(),
                "bob@mailin-groups.test".to_owned()
            ),
        ]
    );

    // Addressed directly and through two groups: one copy each.
    let mixed = deliveries(
        &ctx,
        &[
            "anna@mailin-groups.test",
            "info@mailin-groups.test",
            "sales@mailin-groups.test",
        ],
    )
    .await;
    assert_eq!(
        mixed,
        [
            (
                "mbx_grp_anna".to_owned(),
                "anna@mailin-groups.test".to_owned()
            ),
            (
                "mbx_grp_bob".to_owned(),
                "bob@mailin-groups.test".to_owned()
            ),
        ]
    );

    // A group switched off, an empty one and one the registry has switched
    // off deliver nothing, and none of them is an error.
    assert_eq!(deliveries(&ctx, &["off@mailin-groups.test"]).await, none());
    assert_eq!(
        deliveries(&ctx, &["empty@mailin-groups.test"]).await,
        none()
    );
    assert_eq!(
        deliveries(&ctx, &["closed@mailin-groups.test"]).await,
        none()
    );
}
