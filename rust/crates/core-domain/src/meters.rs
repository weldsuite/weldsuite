//! The meter engine (ADR BILL-017): every monthly allowance a plan grants
//! (workflow runs, signature requests, emails, …) is counted and decided
//! the same way. The Rust successor of `packages/core/credits/src/meters.ts`.
//!
//! - **Counting.** A use adds to the workspace's row in the master table
//!   `usage_meters` (one per workspace, meter and UTC calendar month), and
//!   the new total comes back from the same statement. No tenant database
//!   is opened.
//! - **Deciding.** Inside the allowance a use is included. Past it, a plan
//!   that spends (`pastAllowance: spend`) prepays the next block from the
//!   wallet when the use that opens it comes, idempotent on
//!   `meter:<ws>:<meter>:<period>:<block>`. A plan that stops (Free), or a
//!   wallet that can't pay the block, refuses the use: the route answers
//!   402 `USAGE_LIMIT_REACHED` ([`LimitReached::error`]), and the use is
//!   taken off the count again.
//! - **Four entry points.** [`record_use`] before a use, which may refuse
//!   it; [`give_back`] when a use it allowed didn't happen after all;
//!   [`record_done`] for a use that already happened and can't be refused,
//!   whose block takes what the wallet holds and writes off the rest (ADR
//!   BILL-019); and [`would_refuse`], which reads whether the next use
//!   would be refused without counting anything.
//! - **Allowance.** Per-seat allowances are pooled over the seats at the
//!   moment of the check ([`pooled_seats`]): the billed seats on a paid
//!   plan, the active members on an unpaid one. A meter the plan doesn't
//!   limit is counted and never refused.
//! - **Warnings.** Crossing 80% and 100% of an allowance stamps the row; the
//!   hourly billing renewals job emails the billing owners, once a month
//!   per meter and level.
//! - **Shadow mode** ([`MeterMode`], `METERS_ENFORCE`). A meter that isn't
//!   enforced counts and decides, logs what it would have done, and never
//!   charges, refuses or warns. Every new meter starts there. The plans
//!   for private people never run in it ([`MeterMode::on_plan`]).
//! - **Failure.** When the master database can't be written or read, the use
//!   is allowed and logged (fail open, like AI metering under BILL-006).
//!   Nothing ever goes over the workspaces to catch up.

use std::collections::BTreeSet;
use std::sync::{Arc, LazyLock};
use std::time::Duration;

use sea_orm::sea_query::{Expr, Func, OnConflict};
use sea_orm::{
    ActiveValue::Set, ColumnTrait, Condition, DbErr, EntityTrait, QueryFilter, QuerySelect,
};
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use time::OffsetDateTime;
use weldsuite_db::{PgPool, orm};
use weldsuite_events::iso_timestamp;
use weldsuite_kit::ApiError;
use weldsuite_kit::portal::tokens::sha256_hex;
use weldsuite_ports::DynCache;
use weldsuite_schema::master::usage_meters::{self, Column as U};
use weldsuite_schema::master::workspaces;

use crate::credits::{
    Consumed, CreditsError, LedgerEntry, charge_up_to, check_credits, consume_credits,
};
use crate::plan_catalogue::{MeterLimit, PastAllowance, load_plan_allowances, pooled_seats};
use crate::plan_limits::{WorkspacePlan, utc_month_range};
use crate::wallet::active_members;

/// How long a workspace's [`MeterPlan`] is cached: a plan or seat change
/// bites within five minutes.
const PLAN_CACHE_TTL: Duration = Duration::from_secs(300);

/// How long a use's idempotency key is remembered: long enough for a
/// queue's retries.
const USE_KEY_TTL: Duration = Duration::from_hours(72);

/// A metered use: a key of `PLAN_METERS` in
/// `@weldsuite/app-api-client/schemas/plan-limits`. The meters later phases
/// add (minutes, events, …) join this list when something counts them.
#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Hash)]
pub enum Meter {
    /// A WeldConnect workflow run, or a CRM sequence run (one contact
    /// enrolled): the pricing sheet gives them one allowance.
    WorkflowRuns,
    /// A WeldSign signature request sent.
    SignRequests,
    /// A recipient of user-written mail WeldSuite delivers for the
    /// workspace: not WeldSuite's own notifications, and not mail sent from
    /// a mailbox's own server (WeldReach).
    Emails,
    /// A recipient of a WeldBound campaign handed to the MTA: not a test
    /// send, and not a double opt-in mail.
    CampaignEmails,
    /// A completed WeldForms response.
    FormResponses,
    /// A minute of a meeting's transcript. Paid per minute from the wallet
    /// past the allowance ([`cover_done`]).
    TranscriptionMinutes,
    /// A minute of a meeting recorded in the cloud.
    RecordingMinutes,
    /// A minute of a call in the app, an inbound call or one to a
    /// destination at the flat rate or less. Paid per minute from the wallet
    /// past the allowance ([`cover_done`]).
    CallMinutes,
    /// A minute in which an agent used its browser.
    AgentBrowserMinutes,
    /// An attempt to deliver an event to one of the workspace's own webhooks.
    WebhookDeliveries,
    /// A secret of a WeldPass project handed out in the clear: one per
    /// secret, also in an export.
    SecretReads,
}

impl Meter {
    pub const ALL: [Self; 11] = [
        Self::WorkflowRuns,
        Self::SignRequests,
        Self::Emails,
        Self::CampaignEmails,
        Self::FormResponses,
        Self::TranscriptionMinutes,
        Self::RecordingMinutes,
        Self::CallMinutes,
        Self::AgentBrowserMinutes,
        Self::WebhookDeliveries,
        Self::SecretReads,
    ];

    /// The meter's key in `rust/catalogs/plan-limits.json`.
    pub const fn key(self) -> &'static str {
        match self {
            Self::WorkflowRuns => "workflow_runs",
            Self::SignRequests => "sign_requests",
            Self::Emails => "emails",
            Self::CampaignEmails => "campaign_emails",
            Self::FormResponses => "form_responses",
            Self::TranscriptionMinutes => "transcription_minutes",
            Self::RecordingMinutes => "recording_minutes",
            Self::CallMinutes => "call_minutes",
            Self::AgentBrowserMinutes => "agent_browser_minutes",
            Self::WebhookDeliveries => "webhook_deliveries",
            Self::SecretReads => "secret_reads",
        }
    }

    pub fn parse(key: &str) -> Option<Self> {
        Self::ALL.into_iter().find(|meter| meter.key() == key)
    }

    /// Refused at its allowance before the engine existed: the monthly
    /// quotas of WeldForms' responses and WeldBound's campaign emails, which
    /// shadow mode doesn't lift (see [`MeterMode::Stop`]).
    const fn stopped_before_the_engine(self) -> bool {
        matches!(self, Self::FormResponses | Self::CampaignEmails)
    }
}

/// How the engine treats one meter on this install.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum MeterMode {
    /// Counts and decides, and logs what it would have done: no charge, no
    /// refusal, no warning.
    Shadow,
    /// A plan that stops (Free) is refused at the allowance and warned, as
    /// WeldForms' and WeldBound's quotas were before they moved onto the
    /// engine; a plan that spends runs in shadow. Kept until the meter is
    /// enforced, so the move takes nothing away from anyone.
    Stop,
    /// The plan's rules: blocks prepaid from the wallet past the allowance,
    /// or a stop.
    Enforce,
}

impl MeterMode {
    /// Whether the plan's rules apply to a plan that spends (or stops).
    pub const fn applies(self, spends: bool) -> bool {
        match self {
            Self::Shadow => false,
            Self::Stop => !spends,
            Self::Enforce => true,
        }
    }

    /// The mode as it works for a plan that spends (or stops): [`Self::Stop`]
    /// is shadow on a plan that spends.
    #[must_use]
    pub const fn for_plan(self, spends: bool) -> Self {
        if self.applies(spends) {
            self
        } else {
            Self::Shadow
        }
    }

    /// The mode on a plan for private people (`private`,
    /// [`WorkspacePlan::is_private`]): always enforced. Those plans are new,
    /// so no shadow period protects anyone on them.
    #[must_use]
    pub const fn on_plan(self, private: bool) -> Self {
        if private { Self::Enforce } else { self }
    }

    pub const fn as_str(self) -> &'static str {
        match self {
            Self::Shadow => "shadow",
            Self::Stop => "stop",
            Self::Enforce => "enforce",
        }
    }
}

/// `METERS_ENFORCE`: the meters this install enforces.
#[derive(Debug, Clone, PartialEq, Eq, Default)]
pub struct MetersEnforce {
    all: bool,
    meters: BTreeSet<Meter>,
}

impl MetersEnforce {
    /// `METERS_ENFORCE`: empty, `false` or unset is none (shadow), `true`
    /// is all, or a comma-separated list of meter keys. An unknown key is an
    /// error.
    pub fn parse(value: Option<&str>) -> Result<Self, String> {
        let text = value.map(str::trim).unwrap_or_default();
        match text {
            "" | "false" => return Ok(Self::default()),
            "true" => {
                return Ok(Self {
                    all: true,
                    meters: BTreeSet::new(),
                });
            }
            _ => {}
        }
        let mut meters = BTreeSet::new();
        for key in text.split(',').map(str::trim).filter(|key| !key.is_empty()) {
            let meter = Meter::parse(key).ok_or_else(|| {
                format!("METERS_ENFORCE: {key:?} is not a meter (true, false or meter keys)")
            })?;
            meters.insert(meter);
        }
        Ok(Self { all: false, meters })
    }

    pub fn enforces(&self, meter: Meter) -> bool {
        self.all || self.meters.contains(&meter)
    }

    /// How `meter` runs under this setting.
    pub fn mode(&self, meter: Meter) -> MeterMode {
        if self.enforces(meter) {
            MeterMode::Enforce
        } else if meter.stopped_before_the_engine() {
            MeterMode::Stop
        } else {
            MeterMode::Shadow
        }
    }
}

static METERS_ENFORCE: LazyLock<MetersEnforce> = LazyLock::new(|| {
    MetersEnforce::parse(std::env::var("METERS_ENFORCE").ok().as_deref()).unwrap_or_else(|error| {
        tracing::error!(%error, "[meters] METERS_ENFORCE unreadable; every meter runs in shadow");
        MetersEnforce::default()
    })
});

/// This install's `METERS_ENFORCE`.
pub fn meters_enforce() -> &'static MetersEnforce {
    &METERS_ENFORCE
}

/// The 402's message when the plan stops at its allowance, in English
/// (translated per request through `rust/catalogs/i18n/errors.*.json`).
pub const PLAN_STOPS_MESSAGE: &str =
    "This workspace has used this month's allowance of its plan. Upgrade the plan to continue.";

/// The 402's message when the wallet can't pay the next block.
pub const WALLET_EMPTY_MESSAGE: &str = "This workspace has used this month's allowance of its plan and has no credits left to pay for more. Top up to continue.";

/// Why a use was refused.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum LimitReason {
    /// The plan stops at its allowance (Free): an upgrade helps.
    PlanStops,
    /// The wallet can't pay the next block: a top-up helps.
    WalletEmpty,
}

impl LimitReason {
    pub const fn as_str(self) -> &'static str {
        match self {
            Self::PlanStops => "plan_stops",
            Self::WalletEmpty => "wallet_empty",
        }
    }

    pub fn parse(value: &str) -> Option<Self> {
        [Self::PlanStops, Self::WalletEmpty]
            .into_iter()
            .find(|reason| reason.as_str() == value)
    }

    /// The refusal's message, in English (translated per request through
    /// `rust/catalogs/i18n/errors.*.json`).
    pub const fn message(self) -> &'static str {
        match self {
            Self::PlanStops => PLAN_STOPS_MESSAGE,
            Self::WalletEmpty => WALLET_EMPTY_MESSAGE,
        }
    }
}

/// A refused use: what the 402 tells the client.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct LimitReached {
    pub meter: Meter,
    /// The uses counted this month, without the refused one.
    pub used: i64,
    /// The pooled allowance this month.
    pub allowance: i64,
    pub reason: LimitReason,
    /// The month, `2026-12`.
    pub period: String,
    /// When the allowance starts again: the 1st of next month, UTC.
    pub resets_at: OffsetDateTime,
}

impl LimitReached {
    /// A top-up would let the use through.
    pub fn top_up_helps(&self) -> bool {
        self.reason == LimitReason::WalletEmpty
    }

    /// A paid plan would let the use through.
    pub fn upgrade_helps(&self) -> bool {
        self.reason == LimitReason::PlanStops
    }

    /// [`Self::resets_at`] as the API writes a moment.
    pub fn resets_at_iso(&self) -> String {
        iso_timestamp(self.resets_at)
    }

    /// `error.details` of the 402.
    pub fn details(&self) -> Value {
        json!({
            "meter": self.meter.key(),
            "used": self.used,
            "allowance": self.allowance,
            "reason": self.reason,
            "period": self.period,
            "resetsAt": self.resets_at_iso(),
            "topUp": self.top_up_helps(),
            "upgrade": self.upgrade_helps(),
        })
    }

    /// The error's message, in English (translated per request through
    /// `rust/catalogs/i18n/errors.*.json`).
    pub fn message(&self) -> &'static str {
        self.reason.message()
    }

    /// 402 `USAGE_LIMIT_REACHED`, with [`Self::details`].
    pub fn error(&self) -> ApiError {
        // One call per message, so `pnpm rust:i18n` lists both.
        let error = match self.reason {
            LimitReason::PlanStops => {
                ApiError::payment_required("USAGE_LIMIT_REACHED", PLAN_STOPS_MESSAGE)
            }
            LimitReason::WalletEmpty => {
                ApiError::payment_required("USAGE_LIMIT_REACHED", WALLET_EMPTY_MESSAGE)
            }
        };
        error.with_details(self.details())
    }
}

/// What the engine decided about a use.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum MeterDecision {
    /// Counted: inside the allowance, inside a block already paid for,
    /// unlimited, or in shadow mode.
    Included,
    /// Counted, and the use opened one or more blocks, paid for now.
    Charged { tokens: i64 },
    /// Allowed without counting: the same use was counted already (a
    /// retry), or the engine couldn't count it (fail open).
    NotCounted,
    /// Refused, and not counted; the use must not happen.
    LimitReached(LimitReached),
}

impl MeterDecision {
    /// `Err` with the 402 for a refusal, for a route to `?`.
    pub fn allowed(self) -> Result<Self, ApiError> {
        match self {
            Self::LimitReached(limit) => Err(limit.error()),
            other => Ok(other),
        }
    }

    pub fn is_refused(&self) -> bool {
        matches!(self, Self::LimitReached(_))
    }

    /// This call counted the use: [`give_back`] it if the use doesn't happen.
    pub fn counted(&self) -> bool {
        matches!(self, Self::Included | Self::Charged { .. })
    }
}

/// What the engine needs to reach.
#[derive(Clone, Copy)]
pub struct MeterContext<'a> {
    pub master: &'a PgPool,
    /// Valkey: the plan cache and the idempotency keys. Without it the plan
    /// is read on every use and a retried use counts again.
    pub cache: Option<&'a Arc<dyn DynCache>>,
}

impl<'a> MeterContext<'a> {
    pub fn new(master: &'a PgPool, cache: Option<&'a Arc<dyn DynCache>>) -> Self {
        Self { master, cache }
    }
}

/// What the engine reads from a workspace's plan.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MeterPlan {
    pub slug: Option<String>,
    /// A plan for private people, whose allowances are always enforced.
    /// Without a default: a plan cached before this field is read again.
    pub private: bool,
    /// `true`: past an allowance blocks are prepaid; `false`: a stop.
    pub spends: bool,
    pub seats: i64,
    /// The limited meters, pooled over the seats.
    pub limits: Vec<PooledLimit>,
}

/// A meter's limit, pooled over the workspace's seats.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PooledLimit {
    #[serde(with = "meter_key")]
    pub meter: Meter,
    pub allowance: i64,
    pub block: i64,
    pub tokens_per_block: i64,
}

mod meter_key {
    use serde::{Deserialize, Deserializer, Serializer, de::Error as _};

    use super::Meter;

    #[allow(
        clippy::trivially_copy_pass_by_ref,
        reason = "serde's `with` passes the field by reference"
    )]
    pub(super) fn serialize<S: Serializer>(meter: &Meter, out: S) -> Result<S::Ok, S::Error> {
        out.serialize_str(meter.key())
    }

    pub(super) fn deserialize<'de, D: Deserializer<'de>>(input: D) -> Result<Meter, D::Error> {
        let key = String::deserialize(input)?;
        Meter::parse(&key).ok_or_else(|| D::Error::custom(format!("unknown meter {key}")))
    }
}

impl MeterPlan {
    /// `meter`'s limit; none when the plan doesn't limit it.
    pub fn limit(&self, meter: Meter) -> Option<PooledLimit> {
        self.limits
            .iter()
            .find(|limit| limit.meter == meter)
            .copied()
    }

    fn of(
        plan: WorkspacePlan,
        past: PastAllowance,
        seats: i64,
        limits: impl IntoIterator<Item = (Meter, MeterLimit)>,
    ) -> Self {
        Self {
            private: plan.is_private(),
            slug: plan.slug,
            spends: past == PastAllowance::Spend,
            seats,
            limits: limits
                .into_iter()
                .map(|(meter, limit)| PooledLimit {
                    meter,
                    allowance: limit.pooled(seats),
                    block: Ord::max(limit.block, 1),
                    tokens_per_block: limit.tokens_per_block,
                })
                .collect(),
        }
    }
}

/// The seats a workspace's per-seat allowances pool over, as
/// `GET /api/billing/limits` counts them.
pub(crate) async fn workspace_seats(
    master: &PgPool,
    workspace_id: &str,
    plan: &WorkspacePlan,
) -> Result<i64, DbErr> {
    let db = orm(master);
    if !plan.paid {
        let members = active_members(&db, workspace_id).await?;
        return Ok(pooled_seats(false, 0, plan.pooled_members(members)));
    }
    let purchased: Option<i32> = workspaces::Entity::find()
        .select_only()
        .column(workspaces::Column::PurchasedSeats)
        .filter(workspaces::Column::Id.eq(workspace_id))
        .into_tuple()
        .one(&db)
        .await?;
    Ok(pooled_seats(true, i64::from(purchased.unwrap_or(0)), 0))
}

/// The workspace's [`MeterPlan`], from the cache (`meters:plan:<ws>`) or
/// the master database.
pub async fn meter_plan(ctx: MeterContext<'_>, workspace_id: &str) -> Result<MeterPlan, DbErr> {
    let cache_key = format!("meters:plan:{workspace_id}");
    if let Some(cache) = ctx.cache
        && let Ok(Some(raw)) = cache.get_boxed(&cache_key).await
        && let Ok(plan) = serde_json::from_str::<MeterPlan>(&raw)
    {
        return Ok(plan);
    }
    let (plan, allowances) = load_plan_allowances(ctx.master, workspace_id).await?;
    let seats = workspace_seats(ctx.master, workspace_id, &plan).await?;
    let limits = allowances
        .meters
        .iter()
        .filter_map(|(key, limit)| Meter::parse(key).map(|meter| (meter, *limit)));
    let meter_plan = MeterPlan::of(plan, allowances.past_allowance, seats, limits);
    if let (Some(cache), Ok(raw)) = (ctx.cache, serde_json::to_string(&meter_plan))
        && let Err(error) = cache
            .put_boxed(&cache_key, &raw, Some(PLAN_CACHE_TTL))
            .await
    {
        tracing::warn!(%error, "[meters] plan cache write failed");
    }
    Ok(meter_plan)
}

/// The month a use falls in, `2026-12`.
pub fn period_of(now: OffsetDateTime) -> String {
    let now = now.to_offset(time::UtcOffset::UTC);
    format!("{:04}-{:02}", now.year(), u8::from(now.month()))
}

/// The blocks past `allowance` that `used` uses need.
pub fn blocks_needed(used: i64, allowance: i64, block: i64) -> i64 {
    let over = used - allowance;
    if over <= 0 {
        return 0;
    }
    let block = Ord::max(block, 1);
    (over + block - 1) / block
}

/// What the rules say about a use that took the count to `after`, before
/// anything is charged or refused.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Verdict {
    Included,
    /// Blocks `from..=to` must be paid, `tokens_per_block` each.
    Blocks {
        from: i64,
        to: i64,
        tokens_per_block: i64,
    },
    /// The plan stops here.
    Stop,
}

/// The rules' [`Verdict`] for a use, given the blocks already paid.
pub fn verdict(limit: &PooledLimit, spends: bool, after: i64, blocks_charged: i64) -> Verdict {
    if after <= limit.allowance {
        return Verdict::Included;
    }
    if !spends {
        return Verdict::Stop;
    }
    let needed = blocks_needed(after, limit.allowance, limit.block);
    if needed <= blocks_charged || limit.tokens_per_block <= 0 {
        return Verdict::Included;
    }
    Verdict::Blocks {
        from: blocks_charged + 1,
        to: needed,
        tokens_per_block: limit.tokens_per_block,
    }
}

/// The warnings a use crossing from `before` to `after` makes due: 80% and
/// 100% of `allowance`. An allowance of 0 ("not on this plan") warns of
/// nothing.
pub fn crossings(before: i64, after: i64, allowance: i64) -> (bool, bool) {
    if allowance <= 0 {
        return (false, false);
    }
    let near = |used: i64| used.saturating_mul(5) >= allowance.saturating_mul(4);
    (
        !near(before) && near(after),
        before < allowance && after >= allowance,
    )
}

/// The key a use is remembered under, hashed to a fixed length.
fn use_key(workspace_id: &str, meter: Meter, idempotency_key: &str) -> String {
    let digest = sha256_hex(&format!(
        "{workspace_id}\n{}\n{idempotency_key}",
        meter.key()
    ));
    format!("meters:use:{}", &digest[..40])
}

/// Whether this use was counted already (a retry). Without a cache, or
/// when it can't be reached, it is counted.
async fn seen_before(ctx: MeterContext<'_>, key: &str) -> bool {
    let Some(cache) = ctx.cache else {
        return false;
    };
    match cache.increment_boxed(key, 1, Some(USE_KEY_TTL)).await {
        Ok(count) => count > 1,
        Err(error) => {
            tracing::warn!(%error, "[meters] idempotency key unavailable; counting the use");
            false
        }
    }
}

/// Forgets a use's key, so the use counts when it is tried again.
async fn forget(ctx: MeterContext<'_>, key: &str) {
    if let Some(cache) = ctx.cache
        && let Err(error) = cache.delete_boxed(key).await
    {
        tracing::warn!(%error, "[meters] idempotency key not removed");
    }
}

/// The row of one workspace, meter and month.
fn row_of(workspace_id: &str, meter: Meter, period: &str) -> Condition {
    Condition::all()
        .add(U::WorkspaceId.eq(workspace_id))
        .add(U::Meter.eq(meter.key()))
        .add(U::Period.eq(period))
}

/// Adds `quantity` to the month's row: `(used, blocks charged)` after it.
async fn count(
    master: &PgPool,
    workspace_id: &str,
    meter: Meter,
    period: &str,
    quantity: i64,
) -> Result<(i64, i64), DbErr> {
    use sea_orm::ExprTrait as _;

    let row = usage_meters::Entity::insert(usage_meters::ActiveModel {
        workspace_id: Set(workspace_id.to_owned()),
        meter: Set(meter.key().to_owned()),
        period: Set(period.to_owned()),
        used: Set(quantity),
        ..Default::default()
    })
    .on_conflict(
        OnConflict::columns([U::WorkspaceId, U::Meter, U::Period])
            .value(
                U::Used,
                Expr::col((usage_meters::Entity, U::Used)).add(quantity),
            )
            .value(U::UpdatedAt, Expr::value(OffsetDateTime::now_utc()))
            .to_owned(),
    )
    .exec_with_returning(&orm(master))
    .await?;
    Ok((row.used, i64::from(row.blocks_charged)))
}

/// Takes `quantity` uses off the month's row again.
async fn uncount(
    master: &PgPool,
    workspace_id: &str,
    meter: Meter,
    period: &str,
    quantity: i64,
) -> Result<(), DbErr> {
    use sea_orm::ExprTrait as _;

    usage_meters::Entity::update_many()
        .col_expr(
            U::Used,
            Func::greatest([Expr::col(U::Used).sub(quantity), Expr::val(0)]).into(),
        )
        .col_expr(U::UpdatedAt, Expr::value(OffsetDateTime::now_utc()))
        .filter(row_of(workspace_id, meter, period))
        .exec(&orm(master))
        .await?;
    Ok(())
}

/// The month's `(used, blocks charged)`; none before the first use.
async fn read_row(
    master: &PgPool,
    workspace_id: &str,
    meter: Meter,
    period: &str,
) -> Result<(i64, i64), DbErr> {
    let row: Option<(i64, i32)> = usage_meters::Entity::find()
        .select_only()
        .columns([U::Used, U::BlocksCharged])
        .filter(row_of(workspace_id, meter, period))
        .into_tuple()
        .one(&orm(master))
        .await?;
    Ok(row.map_or((0, 0), |(used, blocks)| (used, i64::from(blocks))))
}

/// Records block `block` as paid with `tokens`, once: a concurrent use that
/// paid the same block (its ledger key made it one charge) doesn't add the
/// tokens again.
async fn mark_block_paid(
    master: &PgPool,
    workspace_id: &str,
    meter: Meter,
    period: &str,
    block: i64,
    tokens: i64,
) -> Result<(), DbErr> {
    use sea_orm::ExprTrait as _;

    let block_number = i32::try_from(block).unwrap_or(i32::MAX);
    usage_meters::Entity::update_many()
        .col_expr(U::BlocksCharged, Expr::value(block_number))
        .col_expr(U::TokensCharged, Expr::col(U::TokensCharged).add(tokens))
        .col_expr(U::UpdatedAt, Expr::value(OffsetDateTime::now_utc()))
        .filter(row_of(workspace_id, meter, period))
        .filter(U::BlocksCharged.lt(block_number))
        .exec(&orm(master))
        .await?;
    Ok(())
}

/// Stamps the warnings a use made due, unless that month's warning went
/// out or is due already.
async fn stamp_warnings(
    master: &PgPool,
    workspace_id: &str,
    meter: Meter,
    period: &str,
    (near, full): (bool, bool),
) -> Result<(), DbErr> {
    let now = OffsetDateTime::now_utc();
    for (due, column, sent) in [
        (near, U::Warn80DueAt, U::Warned80At),
        (full, U::Warn100DueAt, U::Warned100At),
    ] {
        if !due {
            continue;
        }
        usage_meters::Entity::update_many()
            .col_expr(column, Expr::value(Some(now)))
            .filter(row_of(workspace_id, meter, period))
            .filter(column.is_null())
            .filter(sent.is_null())
            .exec(&orm(master))
            .await?;
    }
    Ok(())
}

/// The ledger row of block `block`.
fn block_entry<'a>(
    workspace_id: &'a str,
    meter: Meter,
    period: &str,
    block: i64,
    tokens: i64,
) -> LedgerEntry<'a> {
    LedgerEntry {
        workspace_id,
        amount: tokens,
        service_type: Some(meter.key()),
        idempotency_key: Some(format!(
            "meter:{workspace_id}:{}:{period}:{block}",
            meter.key()
        )),
        reference_id: None,
        reference_type: Some("usage_meter"),
        description: Some(format!(
            "{}: block {block} past the allowance ({period})",
            meter.key()
        )),
        metadata: Some(json!({ "meter": meter.key(), "period": period, "block": block })),
    }
}

/// Prepays block `block` from the wallet, plan tokens first: `false` when
/// the wallet can't pay it.
async fn prepay_block(
    master: &PgPool,
    workspace_id: &str,
    meter: Meter,
    period: &str,
    block: i64,
    tokens: i64,
) -> Result<bool, CreditsError> {
    let entry = block_entry(workspace_id, meter, period, block, tokens);
    match consume_credits(master, &entry).await? {
        Consumed::Ok { .. } => {
            mark_block_paid(master, workspace_id, meter, period, block, tokens).await?;
            Ok(true)
        }
        Consumed::Insufficient { .. } => Ok(false),
    }
}

/// Charges block `block` of use that already happened: what the wallet
/// holds of it, the rest written off (ADR BILL-019). The tokens taken.
async fn charge_block_up_to(
    master: &PgPool,
    workspace_id: &str,
    meter: Meter,
    period: &str,
    block: i64,
    tokens: i64,
) -> Result<i64, CreditsError> {
    let entry = block_entry(workspace_id, meter, period, block, tokens);
    let charged = charge_up_to(master, &entry, None).await?;
    mark_block_paid(master, workspace_id, meter, period, block, charged.taken).await?;
    Ok(charged.taken)
}

/// One use to record.
#[derive(Debug, Clone, Copy)]
pub struct MeterUse<'a> {
    /// `workspaces.id`.
    pub workspace_id: &'a str,
    pub meter: Meter,
    /// Uses at once (the recipients of one email); at least 1 to count.
    pub quantity: i64,
    /// Stable for the use, across retries: `sign_requests:<envelopeId>`.
    pub idempotency_key: &'a str,
}

/// Whether the use may still be refused.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum Timing {
    /// Before the use: a refusal stops it.
    Before,
    /// The use happened: counted and charged up to the balance, never
    /// refused.
    Done,
}

/// Counts a use before it happens and decides it (ADR BILL-017), as this
/// install's `METERS_ENFORCE` says. On [`MeterDecision::LimitReached`] the
/// use must not happen (it was taken off the count again); when a use it
/// allowed doesn't happen after all, [`give_back`] it. Never fails: when the
/// engine can't count, the use is allowed and logged.
pub async fn record_use(ctx: MeterContext<'_>, item: MeterUse<'_>) -> MeterDecision {
    let mode = meters_enforce().mode(item.meter);
    Box::pin(record(
        ctx,
        item,
        mode,
        OffsetDateTime::now_utc(),
        Timing::Before,
    ))
    .await
}

/// [`record_use`] for a caller that holds either id of the workspace (its
/// own or its Clerk org id), as queue jobs do. A workspace that can't be
/// found or read is allowed, uncounted (fail open).
pub async fn record_use_by_ref(
    ctx: MeterContext<'_>,
    workspace_ref: &str,
    meter: Meter,
    idempotency_key: &str,
) -> MeterDecision {
    let workspace_id = match crate::credits::resolve_internal_workspace_id(
        ctx.master,
        workspace_ref,
    )
    .await
    {
        Ok(Some(id)) => id,
        Ok(None) => {
            tracing::warn!(
                workspace = workspace_ref,
                meter = meter.key(),
                "[meters] workspace not found; not counted"
            );
            return MeterDecision::NotCounted;
        }
        Err(error) => {
            tracing::warn!(%error, workspace = workspace_ref, meter = meter.key(), "[meters] workspace not read; not counted (fail open)");
            return MeterDecision::NotCounted;
        }
    };
    record_use(
        ctx,
        MeterUse {
            workspace_id: &workspace_id,
            meter,
            quantity: 1,
            idempotency_key,
        },
    )
    .await
}

/// Counts a use that already happened and can't be refused (work already
/// running, a response already stored). Past the allowance its block takes
/// what the wallet holds and the rest is written off (ADR BILL-019); a plan
/// that stops only counts it. Never refuses.
pub async fn record_done(ctx: MeterContext<'_>, item: MeterUse<'_>) -> MeterDecision {
    let mode = meters_enforce().mode(item.meter);
    Box::pin(record(
        ctx,
        item,
        mode,
        OffsetDateTime::now_utc(),
        Timing::Done,
    ))
    .await
}

/// [`record_use`] with the mode and the time given.
pub async fn record_use_as(
    ctx: MeterContext<'_>,
    item: MeterUse<'_>,
    mode: MeterMode,
    now: OffsetDateTime,
) -> MeterDecision {
    Box::pin(record(ctx, item, mode, now, Timing::Before)).await
}

/// [`record_done`] with the mode and the time given.
pub async fn record_done_as(
    ctx: MeterContext<'_>,
    item: MeterUse<'_>,
    mode: MeterMode,
    now: OffsetDateTime,
) -> MeterDecision {
    Box::pin(record(ctx, item, mode, now, Timing::Done)).await
}

/// How much of a use that has its own price the plan's allowance covers.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Covered {
    /// This many of the uses, which cost nothing; the rest is charged at the
    /// service's own price. 0 in shadow mode and on a plan that states no
    /// allowance, so everything is charged as before.
    Uses(i64),
    /// Counted and covered before (a retry): what that charged stands.
    Repeat,
}

/// Counts a use that happened and has its own price (a call's minutes at the
/// destination's rate), and answers how much of it the allowance covers.
/// Unlike [`record_done`] nothing is charged here, and a plan's block price
/// for the meter isn't used: the caller charges the rest at the service's
/// price. When that charge fails, [`give_back`] the use, so a retry finds
/// the allowance again. When the engine can't tell, nothing is covered.
pub async fn cover_done(ctx: MeterContext<'_>, item: MeterUse<'_>) -> Covered {
    let mode = meters_enforce().mode(item.meter);
    Box::pin(cover_done_as(ctx, item, mode, OffsetDateTime::now_utc())).await
}

/// [`cover_done`] with the mode and the time given.
pub async fn cover_done_as(
    ctx: MeterContext<'_>,
    item: MeterUse<'_>,
    mode: MeterMode,
    now: OffsetDateTime,
) -> Covered {
    let MeterUse {
        workspace_id,
        meter,
        quantity,
        idempotency_key,
    } = item;
    if quantity <= 0 || workspace_id.is_empty() {
        return Covered::Uses(0);
    }
    let limit = match enforced_limit(ctx, workspace_id, meter, mode).await {
        Ok(limit) => limit,
        Err(error) => {
            tracing::warn!(%error, workspace = workspace_id, meter = meter.key(), "[meters] plan not read; nothing covered");
            None
        }
    };
    let key = use_key(workspace_id, meter, idempotency_key);
    if seen_before(ctx, &key).await {
        return if limit.is_some() {
            Covered::Repeat
        } else {
            Covered::Uses(0)
        };
    }
    let period = period_of(now);
    let after = match count(ctx.master, workspace_id, meter, &period, quantity).await {
        Ok((after, _)) => after,
        Err(error) => {
            tracing::error!(%error, workspace = workspace_id, meter = meter.key(), "[meters] use not counted; nothing covered");
            forget(ctx, &key).await;
            return Covered::Uses(0);
        }
    };
    let Some(limit) = limit else {
        return Covered::Uses(0);
    };
    let before = after - quantity;
    let warnings = crossings(before, after, limit.allowance);
    if (warnings.0 || warnings.1)
        && let Err(error) = stamp_warnings(ctx.master, workspace_id, meter, &period, warnings).await
    {
        tracing::warn!(%error, workspace = workspace_id, meter = meter.key(), "[meters] warning not stamped");
    }
    Covered::Uses((limit.allowance - before).clamp(0, quantity))
}

/// The meter's limit, when this workspace is held to it: none in shadow mode
/// or when the plan states none.
async fn enforced_limit(
    ctx: MeterContext<'_>,
    workspace_id: &str,
    meter: Meter,
    mode: MeterMode,
) -> Result<Option<PooledLimit>, DbErr> {
    let plan = meter_plan(ctx, workspace_id).await?;
    Ok(plan
        .limit(meter)
        .filter(|_| mode.on_plan(plan.private).applies(plan.spends)))
}

/// How many more uses of `meter` the allowance covers this month, for a
/// check before the use ([`cover_done`] settles it after). 0 whenever
/// [`cover_done`] would cover nothing, also when the engine can't tell.
pub async fn left_to_cover(ctx: MeterContext<'_>, workspace_id: &str, meter: Meter) -> i64 {
    let mode = meters_enforce().mode(meter);
    left_to_cover_as(ctx, workspace_id, meter, mode, OffsetDateTime::now_utc()).await
}

/// [`left_to_cover`] with the mode and the time given.
pub async fn left_to_cover_as(
    ctx: MeterContext<'_>,
    workspace_id: &str,
    meter: Meter,
    mode: MeterMode,
    now: OffsetDateTime,
) -> i64 {
    let left = async {
        let Some(limit) = enforced_limit(ctx, workspace_id, meter, mode).await? else {
            return Ok(0);
        };
        let (used, _) = read_row(ctx.master, workspace_id, meter, &period_of(now)).await?;
        Ok::<_, DbErr>((limit.allowance - used).max(0))
    }
    .await;
    left.unwrap_or_else(|error| {
        tracing::warn!(%error, workspace = workspace_id, meter = meter.key(), "[meters] allowance not read; nothing covered");
        0
    })
}

/// Takes back a use [`record_use`] allowed that didn't happen after all
/// (the send failed, a concurrent request won). Blocks it paid for stay
/// paid: the next uses fill them.
pub async fn give_back(ctx: MeterContext<'_>, item: MeterUse<'_>) {
    Box::pin(give_back_at(ctx, item, OffsetDateTime::now_utc())).await;
}

/// [`give_back`] at the time given.
pub async fn give_back_at(ctx: MeterContext<'_>, item: MeterUse<'_>, now: OffsetDateTime) {
    if item.quantity <= 0 || item.workspace_id.is_empty() {
        return;
    }
    let period = period_of(now);
    if let Err(error) = uncount(
        ctx.master,
        item.workspace_id,
        item.meter,
        &period,
        item.quantity,
    )
    .await
    {
        tracing::warn!(%error, workspace = item.workspace_id, meter = item.meter.key(), "[meters] use not given back");
    }
    forget(
        ctx,
        &use_key(item.workspace_id, item.meter, item.idempotency_key),
    )
    .await;
}

async fn record(
    ctx: MeterContext<'_>,
    item: MeterUse<'_>,
    mode: MeterMode,
    now: OffsetDateTime,
    timing: Timing,
) -> MeterDecision {
    let MeterUse {
        workspace_id,
        meter,
        quantity,
        idempotency_key,
    } = item;
    if quantity <= 0 || workspace_id.is_empty() {
        return MeterDecision::NotCounted;
    }
    let key = use_key(workspace_id, meter, idempotency_key);
    if seen_before(ctx, &key).await {
        return MeterDecision::NotCounted;
    }
    let plan = match meter_plan(ctx, workspace_id).await {
        Ok(plan) => Some(plan),
        Err(error) => {
            tracing::warn!(%error, workspace = workspace_id, meter = meter.key(), "[meters] plan not read; counting without a limit");
            None
        }
    };
    let period = period_of(now);
    let (after, blocks_charged) = match count(ctx.master, workspace_id, meter, &period, quantity)
        .await
    {
        Ok(counted) => counted,
        Err(error) => {
            tracing::error!(%error, workspace = workspace_id, meter = meter.key(), "[meters] use not counted; allowed (fail open)");
            forget(ctx, &key).await;
            return MeterDecision::NotCounted;
        }
    };
    let Some((plan, limit)) = plan.and_then(|plan| plan.limit(meter).map(|limit| (plan, limit)))
    else {
        return MeterDecision::Included;
    };
    let mode = mode.on_plan(plan.private);
    let before = after - quantity;
    let verdict = verdict(&limit, plan.spends, after, blocks_charged);
    if !mode.applies(plan.spends) {
        if verdict != Verdict::Included {
            tracing::info!(
                workspace = workspace_id,
                meter = meter.key(),
                plan = plan.slug.as_deref().unwrap_or("none"),
                used = after,
                allowance = limit.allowance,
                verdict = ?verdict,
                "[meters] shadow: past the allowance; not charged or refused"
            );
        }
        return MeterDecision::Included;
    }
    let warnings = crossings(before, after, limit.allowance);
    if (warnings.0 || warnings.1)
        && let Err(error) = stamp_warnings(ctx.master, workspace_id, meter, &period, warnings).await
    {
        tracing::warn!(%error, workspace = workspace_id, meter = meter.key(), "[meters] warning not stamped");
    }
    let (_, resets_at) = utc_month_range(now);
    let refusal = LimitReached {
        meter,
        used: before,
        allowance: limit.allowance,
        reason: LimitReason::PlanStops,
        period: period.clone(),
        resets_at,
    };
    let outcome = match (verdict, timing) {
        (Verdict::Included, _) | (Verdict::Stop, Timing::Done) => Ok(MeterDecision::Included),
        (Verdict::Stop, Timing::Before) => Err(refusal),
        (
            Verdict::Blocks {
                from,
                to,
                tokens_per_block,
            },
            timing,
        ) => pay_blocks(ctx, item, &period, (from, to, tokens_per_block), timing)
            .await
            .map_err(|reason| LimitReached { reason, ..refusal }),
    };
    match outcome {
        Ok(decision) => decision,
        Err(reached) => {
            if let Err(error) = uncount(ctx.master, workspace_id, meter, &period, quantity).await {
                tracing::error!(%error, workspace = workspace_id, meter = meter.key(), "[meters] refused use left on the count");
            }
            forget(ctx, &key).await;
            MeterDecision::LimitReached(reached)
        }
    }
}

/// Pays blocks `from..=to`: prepaid before the use (a block the wallet
/// can't pay refuses it), or charged up to the balance after it.
async fn pay_blocks(
    ctx: MeterContext<'_>,
    item: MeterUse<'_>,
    period: &str,
    (from, to, tokens_per_block): (i64, i64, i64),
    timing: Timing,
) -> Result<MeterDecision, LimitReason> {
    let MeterUse {
        workspace_id,
        meter,
        ..
    } = item;
    let mut tokens = 0;
    for block in from..=to {
        let paid = match timing {
            Timing::Before => prepay_block(
                ctx.master,
                workspace_id,
                meter,
                period,
                block,
                tokens_per_block,
            )
            .await
            .map(|paid| paid.then_some(tokens_per_block)),
            Timing::Done => charge_block_up_to(
                ctx.master,
                workspace_id,
                meter,
                period,
                block,
                tokens_per_block,
            )
            .await
            .map(Some),
        };
        match paid {
            Ok(Some(taken)) => tokens += taken,
            Ok(None) => return Err(LimitReason::WalletEmpty),
            Err(error) => {
                tracing::error!(%error, workspace = workspace_id, meter = meter.key(), block, "[meters] block not charged; allowed (fail open)");
                return Ok(MeterDecision::Included);
            }
        }
    }
    Ok(if tokens > 0 {
        MeterDecision::Charged { tokens }
    } else {
        MeterDecision::Included
    })
}

/// A meter's month for one workspace, read without counting anything.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct MeterStatus {
    /// The uses counted this month.
    pub used: i64,
    /// The pooled allowance; `None` is unlimited.
    pub allowance: Option<i64>,
    /// The plan's slug.
    pub plan: Option<String>,
    /// What the next use would meet, when it would be refused.
    pub refusal: Option<LimitReached>,
    /// The uses that may still happen: what is left of the allowance and of
    /// the blocks already paid, and the blocks the wallet can pay now. `None`
    /// when nothing holds the workspace to a limit, or the wallet can't be
    /// read.
    pub left: Option<i64>,
}

/// [`MeterStatus::left`] for a plan held to `limit`; `balance` is the
/// wallet's on a plan that spends, `None` on one that stops.
fn uses_left(limit: &PooledLimit, used: i64, blocks_charged: i64, balance: Option<i64>) -> i64 {
    let blocks = match balance {
        None => 0,
        Some(balance) => {
            blocks_charged.saturating_add(balance.max(0) / limit.tokens_per_block.max(1))
        }
    };
    limit
        .allowance
        .saturating_add(blocks.saturating_mul(limit.block))
        .saturating_sub(used)
        .max(0)
}

/// The workspace's month of `meter`, and whether the next use would be
/// refused: the plan stops and the allowance is used, or the next use opens
/// a block the wallet can't pay. No refusal in shadow mode or when
/// unlimited; when the wallet can't be read, none either (fail open).
pub async fn meter_status(
    ctx: MeterContext<'_>,
    workspace_id: &str,
    meter: Meter,
) -> Result<MeterStatus, DbErr> {
    let mode = meters_enforce().mode(meter);
    meter_status_as(ctx, workspace_id, meter, mode, OffsetDateTime::now_utc()).await
}

/// [`meter_status`] with the mode and the time given.
pub async fn meter_status_as(
    ctx: MeterContext<'_>,
    workspace_id: &str,
    meter: Meter,
    mode: MeterMode,
    now: OffsetDateTime,
) -> Result<MeterStatus, DbErr> {
    let plan = meter_plan(ctx, workspace_id).await?;
    let period = period_of(now);
    let (used, blocks_charged) = read_row(ctx.master, workspace_id, meter, &period).await?;
    let limit = plan.limit(meter);
    let mut status = MeterStatus {
        used,
        allowance: limit.map(|limit| limit.allowance),
        plan: plan.slug.clone(),
        refusal: None,
        left: None,
    };
    let Some(limit) = limit else {
        return Ok(status);
    };
    if !mode.on_plan(plan.private).applies(plan.spends) {
        return Ok(status);
    }
    // A block that costs nothing never ends.
    if plan.spends && limit.tokens_per_block <= 0 {
        return Ok(status);
    }
    let balance = if plan.spends {
        match check_credits(ctx.master, workspace_id, limit.tokens_per_block).await {
            Ok(check) => Some(check.current_balance),
            Err(error) => {
                tracing::warn!(%error, workspace = workspace_id, meter = meter.key(), "[meters] wallet not read; not refused (fail open)");
                return Ok(status);
            }
        }
    } else {
        None
    };
    let left = uses_left(&limit, used, blocks_charged, balance);
    status.left = Some(left);
    if left > 0 {
        return Ok(status);
    }
    let reason = if plan.spends {
        LimitReason::WalletEmpty
    } else {
        LimitReason::PlanStops
    };
    let (_, resets_at) = utc_month_range(now);
    status.refusal = Some(LimitReached {
        meter,
        used,
        allowance: limit.allowance,
        reason,
        period,
        resets_at,
    });
    Ok(status)
}

/// Whether the next use of `meter` would be refused, without counting it
/// ([`meter_status`]). `None` also when the engine can't tell (fail open).
pub async fn would_refuse(
    ctx: MeterContext<'_>,
    workspace_id: &str,
    meter: Meter,
) -> Option<LimitReached> {
    match meter_status(ctx, workspace_id, meter).await {
        Ok(status) => status.refusal,
        Err(error) => {
            tracing::warn!(%error, workspace = workspace_id, meter = meter.key(), "[meters] status not read; not refused (fail open)");
            None
        }
    }
}

/// One meter's row this month, as `GET /api/billing/limits` shows it.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct MeterUsage {
    pub meter: String,
    pub used: i64,
    pub blocks_charged: i64,
    pub tokens_charged: i64,
}

/// The workspace's rows for the month `now` falls in.
pub async fn usage_this_month(
    master: &PgPool,
    workspace_id: &str,
    now: OffsetDateTime,
) -> Result<Vec<MeterUsage>, DbErr> {
    let rows: Vec<(String, i64, i32, i64)> = usage_meters::Entity::find()
        .select_only()
        .columns([U::Meter, U::Used, U::BlocksCharged, U::TokensCharged])
        .filter(U::WorkspaceId.eq(workspace_id))
        .filter(U::Period.eq(period_of(now)))
        .into_tuple()
        .all(&orm(master))
        .await?;
    Ok(rows
        .into_iter()
        .map(|(meter, used, blocks, tokens)| MeterUsage {
            meter,
            used,
            blocks_charged: i64::from(blocks),
            tokens_charged: tokens,
        })
        .collect())
}

/// One meter's use this month: what a module that showed its own quota
/// (WeldForms' `GET /api/forms/usage`) reads instead.
pub async fn used_this_month(
    master: &PgPool,
    workspace_id: &str,
    meter: Meter,
    now: OffsetDateTime,
) -> Result<i64, DbErr> {
    Ok(read_row(master, workspace_id, meter, &period_of(now))
        .await?
        .0)
}

#[cfg(test)]
mod tests {
    use time::macros::datetime;

    use super::*;
    use crate::plan_catalogue::meter_keys;

    fn limit(allowance: i64, block: i64, tokens_per_block: i64) -> PooledLimit {
        PooledLimit {
            meter: Meter::SignRequests,
            allowance,
            block,
            tokens_per_block,
        }
    }

    #[test]
    fn a_plan_for_private_people_is_always_enforced() {
        for mode in [MeterMode::Shadow, MeterMode::Stop, MeterMode::Enforce] {
            assert_eq!(mode.on_plan(true), MeterMode::Enforce);
            assert_eq!(mode.on_plan(false), mode);
        }
    }

    #[test]
    fn a_plan_cached_without_its_audience_is_read_again() {
        let cached = r#"{"slug":"family","spends":false,"seats":1,"limits":[]}"#;
        assert!(serde_json::from_str::<MeterPlan>(cached).is_err());
    }

    #[test]
    fn every_meter_is_in_the_catalogue() {
        for meter in Meter::ALL {
            assert!(
                meter_keys().iter().any(|key| key == meter.key()),
                "{} is not in rust/catalogs/plan-limits.json",
                meter.key()
            );
            assert_eq!(Meter::parse(meter.key()), Some(meter));
        }
        assert_eq!(Meter::parse("analytics_events"), None);
    }

    #[test]
    fn meters_enforce_reads_none_all_or_a_list() {
        let none = MetersEnforce::parse(None).expect("unset");
        assert_eq!(none, MetersEnforce::parse(Some(" false ")).expect("false"));
        assert_eq!(none.mode(Meter::Emails), MeterMode::Shadow);
        // WeldForms' and WeldBound's quotas keep stopping until their meters
        // are enforced.
        assert_eq!(none.mode(Meter::FormResponses), MeterMode::Stop);
        assert_eq!(none.mode(Meter::CampaignEmails), MeterMode::Stop);

        let all = MetersEnforce::parse(Some("true")).expect("true");
        assert!(Meter::ALL.iter().all(|meter| all.enforces(*meter)));
        assert_eq!(all.mode(Meter::FormResponses), MeterMode::Enforce);

        let some = MetersEnforce::parse(Some("sign_requests, form_responses")).expect("list");
        assert_eq!(some.mode(Meter::SignRequests), MeterMode::Enforce);
        assert_eq!(some.mode(Meter::FormResponses), MeterMode::Enforce);
        assert_eq!(some.mode(Meter::WorkflowRuns), MeterMode::Shadow);

        assert!(MetersEnforce::parse(Some("sign_requests,spaceships")).is_err());
    }

    #[test]
    fn stop_mode_applies_to_plans_that_stop_only() {
        assert!(!MeterMode::Shadow.applies(false));
        assert!(!MeterMode::Shadow.applies(true));
        assert!(MeterMode::Stop.applies(false));
        assert!(!MeterMode::Stop.applies(true));
        assert!(MeterMode::Enforce.applies(false));
        assert!(MeterMode::Enforce.applies(true));
    }

    #[test]
    fn blocks_round_up_past_the_allowance() {
        assert_eq!(blocks_needed(100, 100, 10), 0);
        assert_eq!(blocks_needed(101, 100, 10), 1);
        assert_eq!(blocks_needed(110, 100, 10), 1);
        assert_eq!(blocks_needed(111, 100, 10), 2);
        assert_eq!(blocks_needed(5, 0, 1), 5);
        assert_eq!(blocks_needed(3, 0, 0), 3, "a block is at least one use");
    }

    #[test]
    fn a_use_inside_the_allowance_or_a_paid_block_is_included() {
        let l = limit(100, 10, 50);
        assert_eq!(verdict(&l, true, 100, 0), Verdict::Included);
        assert_eq!(verdict(&l, true, 105, 1), Verdict::Included);
        assert_eq!(verdict(&l, false, 100, 0), Verdict::Included);
    }

    #[test]
    fn past_the_allowance_a_plan_spends_on_the_next_block_or_stops() {
        let l = limit(100, 10, 50);
        assert_eq!(
            verdict(&l, true, 101, 0),
            Verdict::Blocks {
                from: 1,
                to: 1,
                tokens_per_block: 50
            }
        );
        // A batch can open several blocks at once.
        assert_eq!(
            verdict(&l, true, 125, 1),
            Verdict::Blocks {
                from: 2,
                to: 3,
                tokens_per_block: 50
            }
        );
        assert_eq!(verdict(&l, false, 101, 0), Verdict::Stop);
        // A block that costs nothing is free.
        assert_eq!(verdict(&limit(100, 10, 0), true, 150, 0), Verdict::Included);
        // 0 is "not on this plan": every use is a block on a spending plan.
        assert_eq!(
            verdict(&limit(0, 1, 5), true, 1, 0),
            Verdict::Blocks {
                from: 1,
                to: 1,
                tokens_per_block: 5
            }
        );
        assert_eq!(verdict(&limit(0, 1, 5), false, 1, 0), Verdict::Stop);
    }

    #[test]
    fn what_is_left_is_the_allowance_the_paid_blocks_and_the_wallet() {
        let l = limit(100, 10, 50);
        // A plan that stops.
        assert_eq!(uses_left(&l, 30, 0, None), 70);
        assert_eq!(uses_left(&l, 130, 0, None), 0);
        // A plan that spends: two blocks fit in 149 tokens.
        assert_eq!(uses_left(&l, 30, 0, Some(0)), 70);
        assert_eq!(uses_left(&l, 100, 0, Some(149)), 20);
        assert_eq!(uses_left(&l, 104, 1, Some(0)), 6);
        assert_eq!(uses_left(&l, 110, 1, Some(49)), 0);
        assert_eq!(uses_left(&l, 110, 1, Some(-5)), 0);
    }

    #[test]
    fn warnings_are_due_when_a_use_crosses_80_and_100_percent() {
        assert_eq!(crossings(78, 79, 100), (false, false));
        assert_eq!(crossings(79, 80, 100), (true, false));
        assert_eq!(crossings(80, 81, 100), (false, false));
        assert_eq!(crossings(99, 100, 100), (false, true));
        assert_eq!(crossings(50, 120, 100), (true, true));
        assert_eq!(crossings(100, 101, 100), (false, false));
        assert_eq!(crossings(0, 5, 0), (false, false));
    }

    #[test]
    fn periods_are_utc_months() {
        assert_eq!(period_of(datetime!(2026-12-31 23:59:59 UTC)), "2026-12");
        assert_eq!(period_of(datetime!(2027-01-01 00:30:00 +01:00)), "2026-12");
        assert_eq!(period_of(datetime!(2027-01-01 00:00:00 UTC)), "2027-01");
    }

    #[test]
    fn a_plan_pools_per_seat_allowances_and_reads_back_from_the_cache() {
        use crate::plan_catalogue::MeterAllowance;

        let plan = MeterPlan::of(
            WorkspacePlan {
                slug: Some("starter".to_owned()),
                ..WorkspacePlan::none()
            },
            PastAllowance::Spend,
            3,
            [
                (
                    Meter::WorkflowRuns,
                    MeterLimit {
                        allowance: MeterAllowance::PerSeat(1000),
                        block: 100,
                        tokens_per_block: 20,
                    },
                ),
                (
                    Meter::FormResponses,
                    MeterLimit {
                        allowance: MeterAllowance::PerWorkspace(5000),
                        block: 100,
                        tokens_per_block: 10,
                    },
                ),
            ],
        );
        assert!(plan.spends);
        assert_eq!(
            plan.limit(Meter::WorkflowRuns).map(|l| l.allowance),
            Some(3000)
        );
        assert_eq!(
            plan.limit(Meter::FormResponses).map(|l| l.allowance),
            Some(5000)
        );
        assert_eq!(plan.limit(Meter::Emails), None);
        let raw = serde_json::to_string(&plan).expect("json");
        assert!(raw.contains("\"meter\":\"workflow_runs\""), "{raw}");
        assert_eq!(serde_json::from_str::<MeterPlan>(&raw).expect("back"), plan);
    }

    #[test]
    fn a_refusal_says_what_would_help() {
        let reached = LimitReached {
            meter: Meter::SignRequests,
            used: 10,
            allowance: 10,
            reason: LimitReason::PlanStops,
            period: "2026-12".to_owned(),
            resets_at: datetime!(2027-01-01 00:00:00 UTC),
        };
        let error = reached.error();
        assert_eq!(error.status().as_u16(), 402);
        assert_eq!(error.code(), "USAGE_LIMIT_REACHED");
        assert_eq!(
            reached.details(),
            json!({
                "meter": "sign_requests",
                "used": 10,
                "allowance": 10,
                "reason": "plan_stops",
                "period": "2026-12",
                "resetsAt": "2027-01-01T00:00:00.000Z",
                "topUp": false,
                "upgrade": true,
            })
        );
        let empty = LimitReached {
            reason: LimitReason::WalletEmpty,
            ..reached
        };
        assert!(empty.top_up_helps());
        assert!(!empty.upgrade_helps());
        assert!(MeterDecision::LimitReached(empty).allowed().is_err());
        assert!(MeterDecision::Included.allowed().is_ok());
        assert!(MeterDecision::NotCounted.allowed().is_ok());
        // Only a use this call counted is given back.
        assert!(MeterDecision::Included.counted());
        assert!(MeterDecision::Charged { tokens: 50 }.counted());
        assert!(!MeterDecision::NotCounted.counted());
    }

    #[test]
    fn use_keys_are_fixed_length_and_per_workspace_and_meter() {
        let a = use_key("ws_1", Meter::Emails, "emails:msg_1");
        assert_eq!(a.len(), "meters:use:".len() + 40);
        assert_ne!(a, use_key("ws_2", Meter::Emails, "emails:msg_1"));
        assert_ne!(a, use_key("ws_1", Meter::FormResponses, "emails:msg_1"));
    }
}
