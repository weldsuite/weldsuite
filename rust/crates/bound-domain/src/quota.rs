//! The `campaign_emails` monthly allowance (ADR BOUND-003), on the meter
//! engine (ADR BILL-017): one per recipient handed to the MTA. Test sends
//! and double opt-in mails are not counted (they are not `bound_sends`).
//!
//! The worker counts a batch before it is submitted ([`take`]) and gives
//! back what didn't go out ([`Taken::settle`]). Until the install enforces
//! the meter, only a plan that stops (Free) stops at its allowance, as
//! WeldBound's own quota did; a plan that spends is only counted.

use sea_orm::DbErr;
use time::OffsetDateTime;
use weldsuite_core_domain::meters::{
    self, LimitReason, Meter, MeterContext, MeterDecision, MeterUse,
};
use weldsuite_db::PgPool;

/// The meter campaigns count on.
pub const METER: Meter = Meter::CampaignEmails;

/// The workspace's month: what it sent and what may still go.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Quota {
    /// The plan's emails a month; `None` is unlimited.
    pub monthly: Option<i64>,
    /// Recipients handed to the MTA this calendar month (UTC).
    pub used: i64,
    /// Emails that may still go out, those the wallet can pay included;
    /// `None` when nothing holds the workspace to a limit.
    pub left: Option<i64>,
    /// The plan pays for more from the wallet, so a top-up helps.
    pub spends: bool,
}

/// No cache: the plan and the seats are read once per batch, so a plan
/// change counts at once.
fn context(master: &PgPool) -> MeterContext<'_> {
    MeterContext::new(master, None)
}

/// The workspace's quota now.
///
/// # Errors
/// The master database failed.
pub async fn quota(
    master: &PgPool,
    workspace_id: &str,
    now: OffsetDateTime,
) -> Result<Quota, DbErr> {
    let mode = meters::meters_enforce().mode(METER);
    let status = meters::meter_status_as(context(master), workspace_id, METER, mode, now).await?;
    let spends = meters::meter_plan(context(master), workspace_id)
        .await?
        .spends;
    Ok(Quota {
        monthly: status.allowance,
        used: status.used,
        left: status.left,
        spends,
    })
}

/// Emails counted for a batch that is about to go.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Taken {
    /// How many may go; at least 1.
    pub count: i64,
    /// Whether the engine counted them (not when it failed open).
    counted: bool,
    key: String,
    /// When they were counted: they go back to the same month.
    at: OffsetDateTime,
}

/// Counts up to `wanted` emails before they go. When fewer are left, those
/// few; `Err` with the reason when none are.
///
/// # Errors
/// The plan stops here, or the wallet can't pay the next block.
pub async fn take(
    master: &PgPool,
    workspace_id: &str,
    batch: &str,
    wanted: i64,
) -> Result<Taken, LimitReason> {
    let at = OffsetDateTime::now_utc();
    let key = format!("{}:{batch}", METER.key());
    match record(master, workspace_id, &key, wanted, at).await {
        Ok(taken) => Ok(taken),
        Err(reason) => {
            let left = match quota(master, workspace_id, at).await {
                Ok(quota) => quota.left.unwrap_or(0),
                Err(error) => {
                    tracing::warn!(%error, workspace_id, "[bound-send] could not read what is left of the allowance");
                    0
                }
            };
            let fewer = Ord::min(left, wanted - 1);
            if fewer <= 0 {
                return Err(reason);
            }
            record(master, workspace_id, &key, fewer, at).await
        }
    }
}

async fn record(
    master: &PgPool,
    workspace_id: &str,
    key: &str,
    quantity: i64,
    at: OffsetDateTime,
) -> Result<Taken, LimitReason> {
    let item = MeterUse {
        workspace_id,
        meter: METER,
        quantity,
        idempotency_key: key,
    };
    let mode = meters::meters_enforce().mode(METER);
    match meters::record_use_as(context(master), item, mode, at).await {
        MeterDecision::LimitReached(reached) => Err(reached.reason),
        decision => Ok(Taken {
            count: quantity,
            counted: decision.counted(),
            key: key.to_owned(),
            at,
        }),
    }
}

impl Taken {
    /// Gives back the emails that didn't go out after all (`submitted` did):
    /// skipped, refused by the MTA, or still queued.
    pub async fn settle(self, master: &PgPool, workspace_id: &str, submitted: i64) {
        let unsent = self.count - submitted;
        if !self.counted || unsent <= 0 {
            return;
        }
        let item = MeterUse {
            workspace_id,
            meter: METER,
            quantity: unsent,
            idempotency_key: &self.key,
        };
        meters::give_back_at(context(master), item, self.at).await;
    }
}
