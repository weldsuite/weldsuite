//! The daily usage check behind the `WeldCRM` Inbox (ADR CRM-010), through
//! `weldsuite cron panel-schedule`: a project gets its row, waits while
//! nothing leads to `WeldCRM`, wakes when a group is linked, and raises and
//! closes the signals of the linked company.

use std::sync::{Arc, Mutex};

use http::StatusCode;
use serde_json::{Value, json};
use time::{Duration, OffsetDateTime};
use weldsuite_crm_domain::signals::usage;
use weldsuite_db::PgPool;
use weldsuite_events::EntityEventPublisher;
use weldsuite_panel::monitor::scheduled::{
    ScheduleDeps, ScheduleTenants, WorkspaceHandle, run_scheduled,
};
use weldsuite_ports::BoxFuture;

use crate::common::{ALL, databases, fresh, keys, panel};
use crate::crm_links::crm_company;

struct Opener {
    db: PgPool,
    opened: Mutex<Vec<String>>,
}

impl ScheduleTenants for Opener {
    fn open<'a>(&'a self, workspace_id: &'a str) -> BoxFuture<'a, Result<WorkspaceHandle, String>> {
        self.opened
            .lock()
            .expect("lock")
            .push(workspace_id.to_owned());
        Box::pin(std::future::ready(Ok(WorkspaceHandle {
            db: self.db.clone(),
            workspace_id: workspace_id.to_owned(),
            clerk_org_id: format!("org_{workspace_id}"),
            suspended: false,
        })))
    }
}

/// Four usual weeks of ten events a day, then a week of `last` a day.
fn counted(customer: &str, last: u32) -> Value {
    let mut row = json!({ "customer": customer });
    for day in 0..35 {
        row[format!("d{day}")] = json!(if day < 28 { 10 } else { last });
    }
    row
}

async fn next_run(master: &PgPool, project_id: &str) -> Option<OffsetDateTime> {
    sqlx::query_scalar(
        "select next_run_at from panel_schedule_registry where kind = 'crm_signals' and object_id = $1",
    )
    .bind(project_id)
    .fetch_optional(master)
    .await
    .expect("registry")
}

/// Runs the cron as if the project's check were due, and no other project's.
async fn run(deps: &ScheduleDeps, project_id: &str) {
    let now = OffsetDateTime::now_utc();
    // Every project has a row before the clock is set, so the run seeds none.
    while usage::seed(&deps.master, now).await.expect("seeded") > 0 {}
    sqlx::query(
        "update panel_schedule_registry set locked_until = null, next_run_at = \
         case when object_id = $1 then $2 else $2 + interval '5 days' end where kind = 'crm_signals'",
    )
    .bind(project_id)
    .bind(now - Duration::MINUTE)
    .execute(&deps.master)
    .await
    .expect("due");
    let millis = i64::try_from(now.unix_timestamp_nanos() / 1_000_000).expect("millis");
    run_scheduled(deps, millis).await.expect("ran");
}

async fn signals(db: &PgPool, project_id: &str) -> Vec<(String, String, String)> {
    sqlx::query_as(
        "select kind, status, company_id from crm_signals where source_id = $1 order by created_at",
    )
    .bind(project_id)
    .fetch_all(db)
    .await
    .expect("signals")
}

#[tokio::test]
async fn a_linked_group_that_uses_it_less_is_a_signal_until_it_is_back() {
    let Some((db, master)) = databases() else {
        return;
    };
    let permissions: Vec<&str> = ALL
        .iter()
        .copied()
        .chain([
            keys::COMPANIES_READ,
            keys::COMPANIES_SCOPE_ALL,
            keys::COMPANIES_UPDATE,
        ])
        .collect();
    let app = panel(db.clone())
        .master(master.clone())
        .permissions(&permissions)
        .build();
    let (project_id, _) = app.website(&fresh("Usage ")).await;
    let company = crm_company(&db, "Acme", "https://acme.example").await;
    let opener = Arc::new(Opener {
        db: db.clone(),
        opened: Mutex::default(),
    });
    let deps = ScheduleDeps {
        master: master.clone(),
        tenants: opener.clone(),
        events: EntityEventPublisher::new(Some(app.bus.clone()), app.tracker.clone()),
        mail: None,
        http: None,
        push_http: None,
        realtime: None,
        cache: None,
        sql: Some(app.engine.clone()),
        project_state: Some(app.project_state.clone()),
        domains: None,
        keyring: weldsuite_db::Keyring::default(),
        platform_url: None,
    };

    // Nothing leads to WeldCRM: no query, and no next time.
    run(&deps, &project_id).await;
    let year = Duration::days(365);
    let now = OffsetDateTime::now_utc();
    let parked = next_run(&master, &project_id).await.expect("a row");
    assert!(parked > now + year, "{parked}");
    let usage_queries = || {
        app.engine
            .queries()
            .iter()
            .filter(|query| query.name == "crm_signals.usage")
            .count()
    };
    assert_eq!(usage_queries(), 0);

    // Linking a group wakes it.
    let (status, linked) = app
        .put(
            "/panel/crm-links/profile",
            &json!({ "projectId": project_id, "kind": "group", "groupType": "company", "key": "acme", "crmId": company }),
        )
        .await;
    assert_eq!(status, StatusCode::OK, "{linked}");
    let woken = next_run(&master, &project_id).await.expect("a row");
    assert!(woken <= OffsetDateTime::now_utc(), "{woken}");

    // Down for the linked group, and for one nobody linked.
    app.engine.answer_with(|query| {
        Ok(if query.name == "crm_signals.usage" {
            vec![counted("acme", 2), counted("someone-else", 1)]
        } else {
            Vec::new()
        })
    });
    run(&deps, &project_id).await;
    assert_eq!(usage_queries(), 1);
    let down = ("usage_down".to_owned(), "open".to_owned(), company.clone());
    assert_eq!(signals(&db, &project_id).await, vec![down]);
    let next = next_run(&master, &project_id).await.expect("a row") - OffsetDateTime::now_utc();
    assert!(
        next > Duration::hours(23) && next <= Duration::DAY,
        "{next}"
    );
    let created: Vec<Value> = app
        .events()
        .await
        .into_iter()
        .filter(|event| event["entityType"] == "crm_signal")
        .collect();
    assert_eq!(created.len(), 1, "{created:?}");
    assert_eq!(created[0]["action"], "created");
    assert!(!created[0].to_string().contains("acme"), "{created:?}");

    // A failed query is tried again in an hour, and closes nothing.
    app.engine.answer_with(|_| Err("down".to_owned()));
    run(&deps, &project_id).await;
    assert_eq!(signals(&db, &project_id).await[0].1, "open");
    let next = next_run(&master, &project_id).await.expect("a row") - OffsetDateTime::now_utc();
    assert!(
        next > Duration::minutes(50) && next <= Duration::HOUR,
        "{next}"
    );

    // Back in the usual range.
    app.engine.answer_with(|_| Ok(vec![counted("acme", 10)]));
    run(&deps, &project_id).await;
    assert_ne!(signals(&db, &project_id).await[0].1, "open");

    // A deleted project has no check.
    sqlx::query("update panel_projects set deleted_at = now() where id = $1")
        .bind(&project_id)
        .execute(&db)
        .await
        .expect("deleted");
    run(&deps, &project_id).await;
    assert_eq!(next_run(&master, &project_id).await, None);
}
