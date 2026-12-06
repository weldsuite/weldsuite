//! The month's responses against the plan's allowance (`services/usage.ts`),
//! on the meter engine (ADR BILL-017): every completed response counts on
//! the `form_responses` meter in master, and the engine decides whether the
//! next one is taken. Until the install enforces the meter, only a plan that
//! stops (Free) stops at its allowance, as WeldForms' own quota did.

use serde_json::{Value, json};
use time::OffsetDateTime;
use weldsuite_core_domain::meters::{self, LimitReached, Meter, MeterContext, MeterUse};
use weldsuite_core_domain::plan_limits::{WorkspacePlan, load_workspace_plan, utc_month_range};

use crate::common::{Ctx, FormsResult, iso};

/// `Usage`: `FormsUsage` and the plan it was read from.
#[derive(Debug, Clone)]
pub(crate) struct Usage {
    pub(crate) period_start: String,
    pub(crate) period_end: String,
    pub(crate) used: i64,
    /// The plan's monthly allowance; `None` is unlimited.
    pub(crate) limit: Option<i64>,
    pub(crate) workspace_plan: WorkspacePlan,
    /// What the next response would meet, when the engine would refuse it.
    pub(crate) refusal: Option<LimitReached>,
}

impl Usage {
    /// `FormsUsage` (without the plan row).
    pub(crate) fn to_json(&self) -> Value {
        json!({
            "periodStart": self.period_start,
            "periodEnd": self.period_end,
            "used": self.used,
            "limit": self.limit,
            "plan": self.workspace_plan.slug,
        })
    }

    /// The workspace takes no more responses this month: the plan stops at
    /// its allowance, or the wallet can't pay the next block.
    pub(crate) fn over_quota(&self) -> bool {
        self.refusal.is_some()
    }
}

fn at(ms: i64) -> OffsetDateTime {
    OffsetDateTime::from_unix_timestamp_nanos(i128::from(ms) * 1_000_000)
        .unwrap_or(OffsetDateTime::UNIX_EPOCH)
}

fn ms_of(at: OffsetDateTime) -> i64 {
    i64::try_from(at.unix_timestamp_nanos() / 1_000_000).unwrap_or_default()
}

/// The meter engine's view of this workspace.
pub(crate) fn meter_ctx(ctx: &Ctx) -> FormsResult<MeterContext<'_>> {
    Ok(MeterContext::new(ctx.master()?, Some(&ctx.svc.cache)))
}

/// `loadUsage(ctx, now)`.
pub(crate) async fn load_usage(ctx: &Ctx, now_ms: i64) -> FormsResult<Usage> {
    let now = at(now_ms);
    let (start, end) = utc_month_range(now);
    let plan = load_workspace_plan(ctx.master()?, &ctx.workspace_id).await?;
    let mode = meters::meters_enforce().mode(Meter::FormResponses);
    let status = meters::meter_status_as(
        meter_ctx(ctx)?,
        &ctx.workspace_id,
        Meter::FormResponses,
        mode,
        now,
    )
    .await?;
    Ok(Usage {
        limit: status.allowance,
        period_start: iso(ms_of(start)),
        period_end: iso(ms_of(end)),
        used: status.used,
        workspace_plan: plan,
        refusal: status.refusal,
    })
}

/// Counts a completed response on the `form_responses` meter, once per
/// response. The response is stored already, so it is never refused; past
/// the allowance its block takes what the wallet holds (ADR BILL-019).
pub(crate) async fn count_response(ctx: &Ctx, response_id: &str) {
    let Ok(meter_ctx) = meter_ctx(ctx) else {
        tracing::warn!(
            response = response_id,
            "forms: no master database; response not counted"
        );
        return;
    };
    let key = format!("form_responses:{response_id}");
    meters::record_done(
        meter_ctx,
        MeterUse {
            workspace_id: &ctx.workspace_id,
            meter: Meter::FormResponses,
            quantity: 1,
            idempotency_key: &key,
        },
    )
    .await;
}
