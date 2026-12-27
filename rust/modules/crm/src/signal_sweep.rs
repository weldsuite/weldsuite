//! `weldsuite cron crm-signals-sweep` (daily): signals nobody handled in time
//! expire, and handled ones go after 90 days. Only the workspaces the
//! `crm_signals` due index lists are opened (ADR DATA-008); raising a signal
//! marks them due.

use std::sync::{Arc, Mutex};

use time::{Duration, OffsetDateTime};
use weldsuite_crm_domain::signals::store;
use weldsuite_db::PgPool;
use weldsuite_db::due_index::{SweepResult, run_sweep};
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
