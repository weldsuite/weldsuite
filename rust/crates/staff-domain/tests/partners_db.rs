//! Staff make and run a partner, against a real master database
//! (`WELDSUITE_TEST_MASTER_URL`).

#![allow(
    clippy::disallowed_methods,
    reason = "the test's own rows, written and counted in SQL"
)]

use sea_orm::{ColumnTrait, EntityTrait, QueryFilter};
use weldsuite_db::orm;
use weldsuite_schema::master::partners as table;
use weldsuite_staff_domain::partners::{self, PartnerChange};
use weldsuite_staff_domain::staff;

#[tokio::test]
async fn staff_run_a_partner() {
    let Ok(url) = std::env::var("WELDSUITE_TEST_MASTER_URL") else {
        eprintln!("skipped: WELDSUITE_TEST_MASTER_URL unset");
        return;
    };
    let master = weldsuite_db::master_pool(&url, 2).expect("pool");
    for statement in [
        "delete from partner_members where partner_id in (select id from partners where name = 'Admin Partner IT')",
        "delete from partners where name = 'Admin Partner IT'",
        "insert into users (id, email) values ('user_admptr_1', 'Owner@admptr.test'), ('user_admptr_2', 'help@admptr.test') on conflict do nothing",
        "insert into admin_users (id, email, role) values ('adm_admptr', 'staff@admptr.test', 'admin') on conflict do nothing",
    ] {
        sqlx::query(statement)
            .execute(&master)
            .await
            .unwrap_or_else(|error| panic!("{statement}: {error}"));
    }
    let actor = staff::writer(&master, "staff@admptr.test")
        .await
        .expect("staff");
    let run = async |change: PartnerChange, dry_run: bool| {
        partners::change(&master, &actor, &change, "partner test", dry_run)
            .await
            .map_err(|error| error.to_string())
    };
    let name = "Admin Partner IT".to_owned();
    let add = |owner: &str| PartnerChange::Add {
        name: name.clone(),
        owner: owner.to_owned(),
        country: Some("NL".to_owned()),
        billing_email: None,
    };
    let stored = async || {
        table::Entity::find()
            .filter(table::Column::Name.eq("Admin Partner IT"))
            .one(&orm(&master))
            .await
            .expect("partners")
    };

    // Nobody without an account, and nothing on a dry run.
    let error = run(add("nobody@admptr.test"), false)
        .await
        .expect_err("no account");
    assert!(error.contains("no WeldSuite account"), "{error}");
    run(add("owner@admptr.test"), true).await.expect("dry run");
    assert!(stored().await.is_none());
    run(add("owner@admptr.test"), false).await.expect("added");
    assert!(run(add("owner@admptr.test"), false).await.is_err(), "twice");
    assert_eq!(
        stored().await.expect("partner").billing_email,
        "owner@admptr.test"
    );

    // Its people: the last owner stays.
    let remove = |email: &str| PartnerChange::RemoveMember {
        partner: name.to_lowercase(),
        email: email.to_owned(),
    };
    let help = PartnerChange::AddMember {
        partner: name.clone(),
        email: "help@admptr.test".to_owned(),
        role: "billing".to_owned(),
    };
    run(help.clone(), false).await.expect("member");
    assert!(run(help, false).await.is_err(), "twice");
    assert!(run(remove("owner@admptr.test"), false).await.is_err());
    run(remove("help@admptr.test"), false)
        .await
        .expect("removed");

    // It asked to collect: approval applies it.
    let approve = PartnerChange::ApproveCollecting {
        partner: name.clone(),
    };
    sqlx::query("update partners set collects = 'weldsuite', collect_requested_at = now() where name = 'Admin Partner IT'")
        .execute(&master)
        .await
        .expect("asked");
    run(approve.clone(), false).await.expect("approved");
    let partner = stored().await.expect("partner");
    assert!(partner.may_collect);
    assert_eq!(partner.collects.as_deref(), Some("partner"));
    assert!(run(approve, false).await.is_err(), "twice");

    let suspend = PartnerChange::Suspend {
        partner: partner.id.clone(),
        suspend: true,
    };
    run(suspend, false).await.expect("suspended");
    let listed = partners::list(&master).await.expect("list");
    let shown = listed
        .iter()
        .find(|listed| listed.partner.id == partner.id)
        .expect("listed");
    assert_eq!(shown.partner.status, "suspended");
    assert_eq!((shown.members.len(), shown.customers), (1, 0));
    assert_eq!(shown.collects(), "partner");
    let audited: i64 = sqlx::query_scalar(
        "select count(*) from admin_audit_events where target_id = $1 and actor_email = 'staff@admptr.test'",
    )
    .bind(&partner.id)
    .fetch_one(&master)
    .await
    .expect("audit");
    assert_eq!(audited, 5);
}
