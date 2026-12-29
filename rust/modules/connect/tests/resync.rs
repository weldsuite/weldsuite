//! A workflow the public API or an MCP tool wrote starts like one saved in
//! the editor: the `weldconnect` subscriber fills the trigger index and the
//! schedules from the workflow's own events, and empties them when it is
//! paused or deleted.
//!
//! Needs `WELDSUITE_TEST_MASTER_URL` and `WELDSUITE_TEST_TENANT_URL` (built
//! by `scripts/rust-test-db.ts`); skips without them.

#![allow(
    clippy::disallowed_methods,
    reason = "test fixtures are written in SQL"
)]
#![allow(clippy::unwrap_used)]

use std::sync::{Arc, Mutex, PoisonError};
use std::time::Duration;

use serde_json::{Value, json};
use sqlx::PgPool;
use sqlx::postgres::PgPoolOptions;
use weldsuite_connect::{EntityWorkflowsSubscriber, WorkflowRuns};
use weldsuite_ports::{BoxFuture, Delivery, Disposition};
use weldsuite_subscribers::{ResolvedTenant, TenantError, Tenants};

const WORKSPACE: &str = "ws_resync";

struct OneTenant(PgPool);

impl Tenants for OneTenant {
    fn tenant<'a>(
        &'a self,
        _reference: &'a str,
    ) -> BoxFuture<'a, Result<ResolvedTenant, TenantError>> {
        Box::pin(async {
            Ok(ResolvedTenant {
                workspace_id: WORKSPACE.to_owned(),
                clerk_org_id: None,
                db: self.0.clone(),
            })
        })
    }

    fn hub_key<'a>(&'a self, reference: &'a str) -> BoxFuture<'a, Result<String, TenantError>> {
        Box::pin(async move { Ok(reference.to_owned()) })
    }
}

#[derive(Default)]
struct Started(Mutex<Vec<String>>);

impl WorkflowRuns for Started {
    fn create<'a>(&'a self, params: &'a Value) -> BoxFuture<'a, Result<String, String>> {
        self.0
            .lock()
            .unwrap_or_else(PoisonError::into_inner)
            .push(params["workflowId"].as_str().unwrap_or_default().to_owned());
        Box::pin(async { Ok("inst".to_owned()) })
    }

    fn start<'a>(
        &'a self,
        _id: Option<&'a str>,
        params: &'a Value,
    ) -> BoxFuture<'a, Result<String, String>> {
        self.create(params)
    }

    fn terminate<'a>(&'a self, _id: &'a str) -> BoxFuture<'a, Result<(), String>> {
        Box::pin(async { Ok(()) })
    }

    fn send_event<'a>(
        &'a self,
        _id: &'a str,
        _event_type: &'a str,
        _payload: &'a Value,
    ) -> BoxFuture<'a, Result<(), String>> {
        Box::pin(async { Ok(()) })
    }
}

/// One connection, as a tenant pool has by default: work that waits for a
/// second one inside a transaction fails here too.
async fn pool(var: &str) -> Option<PgPool> {
    let url = std::env::var(var).ok()?;
    Some(
        PgPoolOptions::new()
            .max_connections(1)
            .acquire_timeout(Duration::from_secs(5))
            .connect(&url)
            .await
            .unwrap(),
    )
}

async fn exec(db: &PgPool, sql: &str) {
    sqlx::raw_sql(sqlx::AssertSqlSafe(sql.to_owned()))
        .execute(db)
        .await
        .unwrap();
}

async fn count(db: &PgPool, sql: &str) -> i64 {
    sqlx::query_scalar(sqlx::AssertSqlSafe(sql.to_owned()))
        .fetch_one(db)
        .await
        .unwrap()
}

/// Rows in the trigger index, and schedules that are on.
async fn triggers(db: &PgPool) -> (i64, i64) {
    (
        count(db, "select count(*) from workflow_trigger_index where workflow_id = 'wf_resync'").await,
        count(db, "select count(*) from workflow_schedules where workflow_id = 'wf_resync' and is_enabled and deleted_at is null").await,
    )
}

fn event(entity: &str, action: &str, data: &Value) -> Delivery {
    let id = data["id"].as_str().unwrap_or_default();
    Delivery {
        subject: format!("entity-events.{entity}.{action}"),
        payload: json!({
            "id": format!("evt_{entity}{action}"), "eventType": format!("{entity}:{action}"),
            "entityType": entity, "entityId": id, "action": action, "data": data,
            "metadata": { "workspaceId": WORKSPACE, "timestamp": "2026-01-01T00:00:00Z" },
        })
        .to_string()
        .into_bytes(),
        attempt: 1,
        deferrals: 0,
    }
}

#[tokio::test(flavor = "multi_thread")]
async fn a_workflow_written_by_the_api_starts() {
    let (Some(master), Some(tenant)) = (
        pool("WELDSUITE_TEST_MASTER_URL").await,
        pool("WELDSUITE_TEST_TENANT_URL").await,
    ) else {
        eprintln!("WELDSUITE_TEST_MASTER_URL / WELDSUITE_TEST_TENANT_URL are not set; skipping");
        return;
    };
    exec(
        &tenant,
        r#"delete from workflow_trigger_index where workflow_id = 'wf_resync';
         delete from workflow_schedules where workflow_id = 'wf_resync';
         delete from workflows where id = 'wf_resync';
         insert into workflows (id, name, status, version, steps, settings, triggers) values
           ('wf_resync', 'New mail', 'active', 1, '[]', '{}', '[
             {"id": "t1", "type": "entity_event", "entityType": "email", "eventType": "created",
              "config": {"filters": [{"field": "accountId", "operator": "eq", "value": "mail_1"}]}},
             {"id": "t2", "type": "schedule", "scheduleType": "recurring", "cronExpression": "0 9 * * *"}]')"#,
    )
    .await;
    exec(
        &master,
        &format!("delete from workspace_due_index where workspace_id = '{WORKSPACE}'"),
    )
    .await;

    let runs = Arc::new(Started::default());
    let subscriber = EntityWorkflowsSubscriber::new(
        Arc::new(OneTenant(tenant.clone())),
        Some(Arc::clone(&runs) as Arc<dyn WorkflowRuns>),
        master.clone(),
    );
    let handle = async |entity: &str, action: &str, data: Value| {
        let done = subscriber.handle_one(&event(entity, action, &data)).await;
        assert!(matches!(done, Disposition::Ack), "{entity} {action}");
    };
    let mail = |account: &str| json!({ "id": "msg_1", "accountId": account });

    // Before the workflow's own event it can't start; after it, it does.
    handle("email", "created", mail("mail_1")).await;
    assert_eq!(triggers(&tenant).await, (0, 0));
    handle("workflow", "created", json!({ "id": "wf_resync" })).await;
    assert_eq!(triggers(&tenant).await, (2, 1));
    handle("email", "created", mail("mail_2")).await;
    handle("email", "created", mail("mail_1")).await;
    assert_eq!(
        *runs.0.lock().unwrap_or_else(PoisonError::into_inner),
        ["wf_resync"]
    );
    assert_eq!(
        count(
            &master,
            &format!("select count(*) from workspace_due_index where kind = 'workflow_schedule' and workspace_id = '{WORKSPACE}'"),
        )
        .await,
        1
    );

    // The same events again, also at the same time, change nothing.
    exec(
        &tenant,
        "delete from workflow_schedules where workflow_id = 'wf_resync'",
    )
    .await;
    let again = || handle("workflow", "updated", json!({ "id": "wf_resync" }));
    tokio::join!(again(), again(), again());
    assert_eq!(triggers(&tenant).await, (2, 1));

    exec(
        &tenant,
        "update workflows set status = 'paused' where id = 'wf_resync'",
    )
    .await;
    handle("workflow", "updated", json!({ "id": "wf_resync" })).await;
    assert_eq!(triggers(&tenant).await, (0, 0));

    exec(
        &tenant,
        "update workflows set status = 'active', deleted_at = now() where id = 'wf_resync'",
    )
    .await;
    handle("workflow", "deleted", json!({ "id": "wf_resync" })).await;
    assert_eq!(triggers(&tenant).await, (0, 0));
}
