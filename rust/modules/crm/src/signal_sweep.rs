//! `weldsuite cron crm-signals-sweep` (daily): signals nobody handled in time
//! expire, and handled ones go after 90 days. Only the workspaces the
//! `crm_signals` due index lists are opened (ADR DATA-008); raising a signal
//! marks them due.
//!
//! The same job first runs the rules workspaces wrote themselves (ADR
//! CRM-012), for the workspaces the `crm_inbox_rules` due index lists: those
//! with a rule that is on.

use std::sync::{Arc, Mutex};

use time::{Duration, OffsetDateTime};
use weldsuite_crm_domain::signals::{rules, store};
use weldsuite_db::PgPool;
use weldsuite_db::due_index::{SweepResult, mark_due, run_sweep};
use weldsuite_events::{EntityEvent, EntityEventPublisher, EventContext, EventSource};
use weldsuite_ports::BoxFuture;

/// A workspace that failed is retried after six hours.
const RETRY_AFTER: Duration = Duration::hours(6);
/// How many due workspaces one tick opens at most.
const SWEEP_LIMIT: i64 = 500;

/// Opens a workspace's tenant database outside a request.
pub type SweepTenants =
    Arc<dyn Fn(String) -> BoxFuture<'static, Result<PgPool, String>> + Send + Sync>;

/// One tick: the due-index sweep and what it cleared.
#[derive(Debug, Default, Clone, Copy, PartialEq, Eq)]
pub struct SignalSweepTick {
    pub sweep: SweepResult,
    pub expired: u64,
    pub deleted: u64,
}

/// One daily tick over the due workspaces.
pub async fn run_signal_sweep(
    master: &PgPool,
    tenants: &SweepTenants,
    now: OffsetDateTime,
) -> SignalSweepTick {
    let total = Mutex::new((0, 0));
    let sweep = run_sweep(
        master,
        store::DUE_KIND,
        now,
        SWEEP_LIMIT,
        Some(RETRY_AFTER),
        |workspace_id, now| {
            let tenants = Arc::clone(tenants);
            let total = &total;
            async move {
                let db = tenants(workspace_id).await?;
                let swept = store::sweep(&db, now)
                    .await
                    .map_err(|error| format!("{error:?}"))?;
                if let Ok(mut total) = total.lock() {
                    total.0 += swept.expired;
                    total.1 += swept.deleted;
                }
                Ok::<_, String>(swept.next)
            }
        },
    )
    .await;
    let (expired, deleted) = total.into_inner().unwrap_or_default();
    SignalSweepTick {
        sweep,
        expired,
        deleted,
    }
}

/// How long after a check the rules are due again: a little under a day, so
/// the next daily tick finds them whatever minute it starts.
const CHECK_AFTER: Duration = Duration::hours(20);

/// One tick of the rules: the due-index sweep and what the rules changed.
#[derive(Debug, Default, Clone, Copy, PartialEq, Eq)]
pub struct RuleCheckTick {
    pub sweep: SweepResult,
    pub raised: usize,
    pub closed: usize,
}

/// Runs the rules of the due workspaces. One without a rule that is on
/// leaves the index until someone saves a rule.
pub async fn run_rule_check(
    master: &PgPool,
    tenants: &SweepTenants,
    events: &EntityEventPublisher,
    now: OffsetDateTime,
) -> RuleCheckTick {
    let total = Mutex::new((0, 0));
    let sweep = run_sweep(
        master,
        rules::DUE_KIND,
        now,
        SWEEP_LIMIT,
        Some(RETRY_AFTER),
        |workspace_id, now| {
            let tenants = Arc::clone(tenants);
            let total = &total;
            async move {
                let db = tenants(workspace_id.clone()).await?;
                let changes = rules::check(&db, now)
                    .await
                    .map_err(|error| format!("{error:?}"))?;
                let Some(changes) = changes else {
                    return Ok::<_, String>(None);
                };
                let context = EventContext::new(&workspace_id, "system", EventSource::System);
                let mut raised = 0;
                for change in &changes {
                    if change.created {
                        raised += 1;
                        let at = change.row.expires_at;
                        mark_due(master, store::DUE_KIND, &workspace_id, at).await;
                    }
                    let said =
                        EntityEvent::new(change.event(), &change.row.id, change.event_data());
                    events.publish_and_wait(&context, said).await;
                }
                if let Ok(mut total) = total.lock() {
                    total.0 += raised;
                    total.1 += changes.len() - raised;
                }
                Ok(Some(now + CHECK_AFTER))
            }
        },
    )
    .await;
    let (raised, closed) = total.into_inner().unwrap_or_default();
    RuleCheckTick {
        sweep,
        raised,
        closed,
    }
}
