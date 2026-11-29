//! Who may send onboarding invitations (`POST /api/onboarding/invitations`
//! names its workspace in the body): an active admin of that workspace, by
//! its id or its organization id, and nobody else.
//!
//! Runs when `WELDSUITE_TEST_MASTER_URL` is set; otherwise it returns early.

#![allow(
    clippy::disallowed_methods,
    reason = "test fixtures are written in SQL"
)]

use weldsuite_core_onboarding::is_workspace_admin;
use weldsuite_db::{PgPool, master_pool};

const WS: &str = "ws_inviterights";
const ORG: &str = "org_inviterights";

fn master() -> Option<PgPool> {
    let master = std::env::var("WELDSUITE_TEST_MASTER_URL").ok()?;
    Some(master_pool(&master, 4).expect("master"))
}

async fn member(master: &PgPool, user: &str, role: &str, status: &str) {
    sqlx::query("insert into users (id, email) values ($1, $1 || '@inviterights.test')")
        .bind(user)
        .execute(master)
        .await
        .expect("user");
    sqlx::query(
        "insert into user_workspaces (id, user_id, workspace_id, role, status)
         values ('uw_' || $1, $1, $2, $3, $4::membership_status)",
    )
    .bind(user)
    .bind(WS)
    .bind(role)
    .bind(status)
    .execute(master)
    .await
    .expect("membership");
}

#[tokio::test(flavor = "multi_thread")]
async fn only_an_active_admin_of_the_workspace_may_invite() {
    let Some(master) = master() else {
        eprintln!("WELDSUITE_TEST_MASTER_URL not set; skipping");
        return;
    };
    let (admin, plain, pending, outsider) = (
        "usr_inviterights_admin",
        "usr_inviterights_member",
        "usr_inviterights_pending",
        "usr_inviterights_outsider",
    );
    for user in [admin, plain, pending, outsider] {
        sqlx::query("delete from user_workspaces where user_id = $1")
            .bind(user)
            .execute(&master)
            .await
            .expect("clean memberships");
        sqlx::query("delete from users where id = $1")
            .bind(user)
            .execute(&master)
            .await
            .expect("clean users");
    }
    sqlx::query(
        "insert into workspaces (id, name, slug, clerk_org_id) values ($1, 'Invite rights', $1, $2)
         on conflict (id) do update set deleted_at = null, clerk_org_id = excluded.clerk_org_id",
    )
    .bind(WS)
    .bind(ORG)
    .execute(&master)
    .await
    .expect("workspace");
    member(&master, admin, "org:admin", "ACTIVE").await;
    member(&master, plain, "org:member", "ACTIVE").await;
    member(&master, pending, "org:admin", "PENDING").await;
    sqlx::query("insert into users (id, email) values ($1, 'out@inviterights.test')")
        .bind(outsider)
        .execute(&master)
        .await
        .expect("outsider");

    let may = |user: &'static str, org: &'static str| {
        let master = master.clone();
        async move { is_workspace_admin(&master, user, org).await.expect("check") }
    };
    // The admin, by the workspace's id and by its organization id.
    assert!(may(admin, WS).await);
    assert!(may(admin, ORG).await);
    // A member, an admin who hasn't joined yet and someone outside the workspace may not.
    assert!(!may(plain, WS).await);
    assert!(!may(pending, ORG).await);
    assert!(!may(outsider, ORG).await);
    assert!(!may(outsider, WS).await);
    // A workspace that doesn't exist, or is deleted, has no admins.
    assert!(!may(admin, "org_inviterights_missing").await);
    sqlx::query("update workspaces set deleted_at = now() where id = $1")
        .bind(WS)
        .execute(&master)
        .await
        .expect("delete");
    assert!(!may(admin, WS).await);
    sqlx::query("update workspaces set deleted_at = null where id = $1")
        .bind(WS)
        .execute(&master)
        .await
        .expect("restore");
}
