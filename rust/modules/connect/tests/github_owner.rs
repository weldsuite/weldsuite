//! A workspace with several GitHub organisations: a workflow step uses the
//! installation of the organisation that owns the repository.
//!
//! Needs `WELDSUITE_TEST_TENANT_URL` (built by `scripts/rust-test-db.ts`);
//! skips without it.

#![allow(
    clippy::disallowed_methods,
    reason = "test fixtures are written in SQL"
)]
#![allow(clippy::unwrap_used)]

use weldsuite_connect_domain::github_connections::{
    installation_of_owner, is_connected_installation,
};

#[tokio::test]
async fn an_organisation_uses_its_own_installation() {
    let Ok(url) = std::env::var("WELDSUITE_TEST_TENANT_URL") else {
        eprintln!("WELDSUITE_TEST_TENANT_URL is not set; skipping");
        return;
    };
    let db = sqlx::PgPool::connect(&url).await.unwrap();
    sqlx::raw_sql(
        "delete from merge_connections where id like 'mcn_owner%';
         insert into merge_connections
           (id, provider, external_account_id, account_login, status, created_by_user_id) values
           ('mcn_owner1', 'github', '9101', 'Owner-One', 'active', 'user_1'),
           ('mcn_owner2', 'github', '9102', 'owner-two', 'active', 'user_1'),
           ('mcn_owner3', 'github', '9103', 'owner-three', 'revoked', 'user_1'),
           ('mcn_owner4', 'gitlab', '9104', 'owner-four', 'active', 'user_1')",
    )
    .execute(&db)
    .await
    .unwrap();

    for (owner, installation) in [
        ("owner-one", Some(9101)),
        ("Owner-Two", Some(9102)),
        ("owner-three", None),
        ("owner-four", None),
        ("someone-else", None),
    ] {
        assert_eq!(
            installation_of_owner(&db, owner).await.unwrap(),
            installation,
            "{owner}"
        );
    }
    // Only an installation the workspace connected is its own: not a revoked
    // one, another provider's account, or an id it never connected.
    for (installation, connected) in [(9101, true), (9103, false), (9104, false), (9199, false)] {
        assert_eq!(
            is_connected_installation(&db, installation).await.unwrap(),
            connected,
            "{installation}"
        );
    }
    sqlx::raw_sql("delete from merge_connections where id like 'mcn_owner%'")
        .execute(&db)
        .await
        .unwrap();
}
