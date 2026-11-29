//! The MTA's Prometheus metrics, recorded through the `metrics` facade; the
//! binary exports them on `METRICS_ADDR` (`weldsuite mta`). The alert rules
//! and dashboards read these names: don't rename them.
//!
//! - [`MESSAGES_METRIC`] `{pool, outcome}`: delivery attempts whose outcome
//!   was recorded, one per recipient: `delivered`, `deferred` (4xx or a
//!   broken connection; retried) or `bounced` (5xx, or out of retries).
//! - [`WARMUP_CAPPED_METRIC`] `{pool, decision}`: recipients over their IP's
//!   warm-up cap: `held` (they wait for the next UTC day) or `sent` (a soft
//!   pool, `MTA_WARMUP_SOFT_POOLS`).
//! - [`DB_POOL_CONNECTIONS_METRIC`] `{pool="mta", state}` (`idle`,
//!   `in_use`) and [`DB_POOL_MAX_METRIC`] `{pool="mta"}`: the queue
//!   database's pool, sampled every [`POOL_SAMPLE_INTERVAL`]. The same names
//!   the binary uses for `serve` and `consume`.
//! - [`BLOCKLIST_LISTED_METRIC`] `{pool, kind, target, list}`: 1 when the
//!   node's IPv4 (`kind="ip"`) or a sending or bounce domain (`kind="domain"`)
//!   was listed on `list` at the last check that gave an answer, 0 when it was
//!   not (also 0 for a target that left the pool). Kept through a failed
//!   check, which [`BLOCKLIST_UNCHECKED_METRIC`] reports.
//! - [`BLOCKLIST_UNCHECKED_METRIC`] `{pool, kind, target, list}`: 1 when the
//!   last check of that target on that list gave no verdict (timeout,
//!   SERVFAIL, a refusal such as Spamhaus' 127.255.255.x): not checked is not
//!   clean. Absent series are lists that do not apply (domains need
//!   `MTA_SPAMHAUS_DQS_KEY`).
//! - [`BLOCKLIST_LAST_CHECK_METRIC`] `{pool}`: Unix time the last blocklist
//!   round finished; absent until the first one (after a short start-up
//!   delay), or with `MTA_BLOCKLIST_INTERVAL=off`.
//! - [`BLOCKLIST_DQS_METRIC`] `{pool}`: 1 when a Spamhaus DQS key is set (so
//!   Spamhaus and the sending domains are checked), else 0.

use std::time::Duration;

use sqlx::PgPool;
use tokio_util::sync::CancellationToken;

use crate::store::Outcome;

pub const MESSAGES_METRIC: &str = "weldsuite_mta_messages_total";
pub const WARMUP_CAPPED_METRIC: &str = "weldsuite_mta_warmup_capped_total";
pub const DB_POOL_CONNECTIONS_METRIC: &str = "weldsuite_db_pool_connections";
pub const DB_POOL_MAX_METRIC: &str = "weldsuite_db_pool_max_connections";
pub const BLOCKLIST_LISTED_METRIC: &str = "weldsuite_mta_blocklist_listed";
pub const BLOCKLIST_UNCHECKED_METRIC: &str = "weldsuite_mta_blocklist_unchecked";
pub const BLOCKLIST_LAST_CHECK_METRIC: &str =
    "weldsuite_mta_blocklist_last_check_timestamp_seconds";
pub const BLOCKLIST_DQS_METRIC: &str = "weldsuite_mta_blocklist_dqs_configured";
pub const POOL_SAMPLE_INTERVAL: Duration = Duration::from_secs(15);

/// The `outcome` label of a recorded delivery attempt.
pub fn outcome_label(outcome: &Outcome) -> &'static str {
    match outcome {
        Outcome::Delivered { .. } => "delivered",
        Outcome::Deferred { .. } => "deferred",
        Outcome::Bounced { .. } | Outcome::Expired { .. } => "bounced",
    }
}

/// Count one recorded delivery attempt of a recipient in `pool`.
pub(crate) fn count_delivery(pool: &str, outcome: &Outcome) {
    metrics::counter!(
        MESSAGES_METRIC,
        "pool" => pool.to_owned(),
        "outcome" => outcome_label(outcome)
    )
    .increment(1);
}

/// Count one recipient of `pool` over its IP's warm-up cap: `decision` is
/// `held` or `sent`.
pub(crate) fn count_warmup_capped(pool: &str, decision: &'static str) {
    metrics::counter!(
        WARMUP_CAPPED_METRIC,
        "pool" => pool.to_owned(),
        "decision" => decision
    )
    .increment(1);
}

/// Record the pool's connections now.
pub fn record_pool(pool: &PgPool) {
    let open = pool.size();
    let idle = u32::try_from(pool.num_idle()).unwrap_or(u32::MAX).min(open);
    metrics::gauge!(DB_POOL_CONNECTIONS_METRIC, "pool" => "mta", "state" => "idle")
        .set(f64::from(idle));
    metrics::gauge!(DB_POOL_CONNECTIONS_METRIC, "pool" => "mta", "state" => "in_use")
        .set(f64::from(open - idle));
    metrics::gauge!(DB_POOL_MAX_METRIC, "pool" => "mta")
        .set(f64::from(pool.options().get_max_connections()));
}

/// Record the pool every [`POOL_SAMPLE_INTERVAL`] until `shutdown`.
pub(crate) async fn sample_pool(pool: PgPool, shutdown: CancellationToken) {
    let mut ticker = tokio::time::interval(POOL_SAMPLE_INTERVAL);
    loop {
        tokio::select! {
            () = shutdown.cancelled() => return,
            _ = ticker.tick() => record_pool(&pool),
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn outcomes_fold_into_three_labels() {
        let response = || "250 ok".to_owned();
        assert_eq!(
            outcome_label(&Outcome::Delivered {
                response: response()
            }),
            "delivered"
        );
        assert_eq!(
            outcome_label(&Outcome::Deferred {
                response: response(),
                delay: Duration::from_secs(60),
            }),
            "deferred"
        );
        assert_eq!(
            outcome_label(&Outcome::Bounced {
                response: response(),
                hard: true,
            }),
            "bounced"
        );
        assert_eq!(
            outcome_label(&Outcome::Expired {
                response: response()
            }),
            "bounced"
        );
    }
}
