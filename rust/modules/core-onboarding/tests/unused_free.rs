//! The clean-up of unused workspaces on the free plan of private people, on
//! the real schema, with recorded mail and the in-memory identity provider.
//!
//! Runs when `WELDSUITE_TEST_MASTER_URL` and `WELDSUITE_TEST_TENANT_URL` are
//! set; otherwise it returns early. One test: a run handles every due
//! workspace in the shared master database.

#![allow(
    clippy::disallowed_methods,
    reason = "test fixtures are written in SQL"
)]

use std::sync::Arc;

use time::macros::datetime;
use time::{Duration, OffsetDateTime};
use weldsuite_core_onboarding::{TenantDatabases, UnusedFreeReport, UnusedFreeSweep};
use weldsuite_db::due_index::read_due;
use weldsuite_db::{PgPool, master_pool, unused_free};
use weldsuite_ports::{DynSystemMail, IdentityCall, MemoryIdentity, RecordingSystemMail};

const START: OffsetDateTime = datetime!(2026-01-10 09:00:00 UTC);

struct Fixture {
    master: PgPool,
    tenant: PgPool,
    mail: Arc<RecordingSystemMail>,
    identity: Arc<MemoryIdentity>,
}

fn fixture() -> Option<Fixture> {
    let master = std::env::var("WELDSUITE_TEST_MASTER_URL").ok()?;
    let tenant = std::env::var("WELDSUITE_TEST_TENANT_URL").ok()?;
    Some(Fixture {
        master: master_pool(&master, 4).expect("master"),
        tenant: master_pool(&tenant, 4).expect("tenant"),
        mail: Arc::default(),
        identity: Arc::new(MemoryIdentity::new()),
    })
}

impl Fixture {
    async fn exec(&self, sql: &'static str, bind: &str) {
        sqlx::query(sql)
            .bind(bind)
            .execute(&self.master)
            .await
            .unwrap_or_else(|error| panic!("{sql}: {error}"));
    }

    async fn clear(&self) {
        for sql in [
            "delete from workspace_due_index where kind like $1 || '%'",
            "delete from workspace_database_moves where workspace_id like 'ws_' || $1 || '%'",
            "delete from user_workspaces where workspace_id like 'ws_' || $1 || '%'",
            "delete from workspaces where id like 'ws_' || $1 || '%'",
        ] {
            self.exec(sql, "free_unused").await;
        }
    }

    /// A workspace on the free plan of private people, with one member, last
    /// used at [`START`].
    async fn workspace(&self, name: &str) -> String {
        let id = format!("ws_free_unused_{name}");
        self.exec(
            "insert into workspaces (id, clerk_org_id, name, slug, plan_id, audience)
             select $1, 'org_' || $1, 'Sanne', $1, id, 'personal' from plans
              where slug = 'personal-free'",
            &id,
        )
        .await;
        self.exec(
            "insert into users (id, email) values ('user_' || $1, $1 || '@home.test')
             on conflict do nothing",
            &id,
        )
        .await;
        self.exec(
            "insert into user_workspaces (id, user_id, workspace_id, role, status)
             values ('uw_' || $1, 'user_' || $1, $1, 'org:admin', 'ACTIVE')",
            &id,
        )
        .await;
        unused_free::track(&self.master, &id, START).await;
        id
    }

    fn sweep(&self, enabled: bool, mail: bool) -> UnusedFreeSweep {
        let tenant = self.tenant.clone();
        let tenants: TenantDatabases = Arc::new(move |_| {
            let tenant = tenant.clone();
            Box::pin(async move { Ok(tenant) })
        });
        UnusedFreeSweep {
            master: self.master.clone(),
            identity: self.identity.clone(),
            mail: mail.then(|| Arc::clone(&self.mail) as Arc<dyn DynSystemMail>),
            tenants,
            app_url: Some("https://app.weldsuite.test".to_owned()),
            enabled,
        }
    }

    async fn run(&self, now: OffsetDateTime) -> UnusedFreeReport {
        self.sweep(true, true).run(now).await.expect("run")
    }

    /// Subjects of the emails to a workspace's member so far.
    fn subjects(&self, workspace: &str) -> Vec<String> {
        let to = format!("{workspace}@home.test");
        self.mail
            .sent()
            .into_iter()
            .filter(|mail| mail.to.iter().any(|mailbox| mailbox.email == to))
            .map(|mail| mail.subject)
            .collect()
    }

    async fn deleted(&self, workspace: &str) -> bool {
        sqlx::query_scalar("select deleted_at is not null from workspaces where id = $1")
            .bind(workspace)
            .fetch_one(&self.master)
            .await
            .expect("workspace")
    }

    async fn next_look(&self, workspace: &str) -> Option<OffsetDateTime> {
        read_due(&self.master, unused_free::KIND, workspace)
            .await
            .expect("due index")
            .map(|row| row.next_due_at)
    }

    async fn tracked(&self, workspace: &str) -> bool {
        self.next_look(workspace).await.is_some()
    }
}

#[tokio::test(flavor = "multi_thread")]
#[allow(clippy::too_many_lines)] // a year without use, day by day
async fn an_unused_free_workspace_is_warned_twice_and_then_deleted() {
    let Some(test) = fixture() else {
        eprintln!("skipped: WELDSUITE_TEST_MASTER_URL / WELDSUITE_TEST_TENANT_URL unset");
        return;
    };
    test.clear().await;
    test.exec(
        "insert into plans (id, name, slug, max_users, monthly_credits, is_active)
         values ($1, 'Free', 'personal-free', 1, 0, false) on conflict do nothing",
        "plan_onb_pfree",
    )
    .await;
    // Another test's row in the shared tenant database would pick the language.
    sqlx::query("delete from workspace_settings")
        .execute(&test.tenant)
        .await
        .expect("settings");
    let unused = test.workspace("unused").await;
    let back = test.workspace("back").await;
    let paying = test.workspace("paying").await;
    let asked = test.workspace("asked").await;
    test.exec(
        "update workspaces set plan_id = null where id = $1",
        &paying,
    )
    .await;
    test.exec(
        "update workspaces set scheduled_deletion_at = '2027-06-01' where id = $1",
        &asked,
    )
    .await;

    // Nothing is due within ten months.
    let early = test.run(START + Duration::days(304)).await;
    assert_eq!((early.due, early.warned), (0, 0), "{early:?}");

    // Off, the due ones are counted and nothing else happens.
    let first = START + Duration::days(305);
    let off = test.sweep(false, true).run(first).await.expect("run");
    assert_eq!(
        off,
        UnusedFreeReport {
            due: 4,
            ..UnusedFreeReport::default()
        }
    );
    assert_eq!(test.mail.sent(), []);

    // Nobody can be told: tried again the next day, however long that takes.
    let silent = test.sweep(true, false).run(first).await.expect("run");
    assert_eq!((silent.postponed, silent.warned), (2, 0), "{silent:?}");
    assert!(!test.tracked(&paying).await, "not on this plan");
    assert!(test.tracked(&asked).await, "its own date stands");

    // The first warning, with the date two months on.
    let first = first + Duration::days(1);
    let report = test.run(first).await;
    assert_eq!((report.warned, report.skipped), (2, 1), "{report:?}");
    assert_eq!(
        test.subjects(&unused),
        ["Sanne will be deleted on Monday, January 11, 2027"]
    );
    assert!(test.subjects(&paying).is_empty() && test.subjects(&asked).is_empty());
    let quiet = test.run(first + Duration::days(20)).await;
    assert_eq!((quiet.warned, quiet.warned_last), (0, 0), "{quiet:?}");

    // One visit calls it off.
    assert!(
        unused_free::note_use(&test.master, &back, first + Duration::days(30))
            .await
            .expect("noted")
    );

    // The last warning, two weeks before the date.
    let last = first + Duration::days(46);
    let report = test.run(last).await;
    assert_eq!((report.warned, report.warned_last), (0, 1), "{report:?}");
    assert_eq!(
        test.subjects(&unused)[1..],
        ["Last reminder: Sanne will be deleted on Monday, January 11, 2027"]
    );
    let quiet = test.run(last + Duration::days(13)).await;
    assert_eq!(quiet.deleted, 0, "{quiet:?}");
    assert!(!test.deleted(&unused).await);

    // The date: its organization goes, and the workspace is marked deleted.
    let report = test.run(last + Duration::days(14)).await;
    assert_eq!(report.deleted, 1, "{report:?}");
    assert!(test.deleted(&unused).await);
    assert!(!test.tracked(&unused).await);
    assert!(
        test.identity
            .calls()
            .contains(&IdentityCall::DeleteOrganization(format!("org_{unused}")))
    );
    assert_eq!(test.subjects(&unused).len(), 2);
    assert!(!test.deleted(&back).await);

    // Unused for ten months again, the other one starts over with a first
    // warning: the date it was told before is void.
    let again = first + Duration::days(30 + 305);
    let report = test.run(again).await;
    assert_eq!((report.warned, report.deleted), (1, 0), "{report:?}");
    assert_eq!(test.subjects(&back).len(), 2);
    assert!(!test.subjects(&back)[1].starts_with("Last"));

    // A visit while its deletion is under way, which then doesn't go through
    // (its database is being moved), still counts.
    let last = again + Duration::days(46);
    assert_eq!(test.run(last).await.warned_last, 1);
    let date = last + Duration::days(14);
    let listed = test.next_look(&back).await;
    // The deletion waits here, to ask for moves.
    let mut held = test.master.begin().await.expect("begin");
    sqlx::query("lock table workspace_database_moves in access exclusive mode")
        .execute(&mut *held)
        .await
        .expect("lock");
    sqlx::query(
        "insert into workspace_database_moves (id, workspace_id, status, kind,
             requested_target, source_neon_project_id, source_neon_branch_id,
             source_database_name, source_role_name, started_by)
         values ('move_unused', $1, 'copying', 'manual', '', '', '', '', '', '')",
    )
    .bind(&back)
    .execute(&mut *held)
    .await
    .expect("move");
    let visit = async {
        for _ in 0..200 {
            if test.next_look(&back).await != listed {
                break;
            }
            tokio::time::sleep(std::time::Duration::from_millis(20)).await;
        }
        let noted = unused_free::note_use(&test.master, &back, date)
            .await
            .expect("noted");
        held.commit().await.expect("commit");
        noted
    };
    let (report, noted) = tokio::join!(test.run(date), visit);
    assert_eq!((report.deleted, report.postponed), (0, 1), "{report:?}");
    assert!(noted);
    test.exec(
        "delete from workspace_database_moves where workspace_id = $1",
        &back,
    )
    .await;
    assert_eq!(test.run(date + Duration::days(2)).await.deleted, 0);
    assert!(!test.deleted(&back).await);

    test.clear().await;
}
