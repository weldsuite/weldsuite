//! WeldMeet AI billing (`@weldsuite/meet-domain/billing`): the price list
//! per meeting minute (master `system_settings` `weldmeet.ai_pricing`,
//! cached 60 s in the workspace cache), the wallet the work is gated on and
//! its balance, and the charge for a finished transcript or summary
//! ([`charge`], from the meeting-AI job in `crate::meeting_ai`).
//!
//! The worker also keeps the price list for 60 s per isolate; Rust reads the
//! cache instead, which holds it for the same 60 s.

use std::sync::Arc;

use sea_orm::sea_query::OnConflict;
use sea_orm::{
    ActiveValue::Set, ColumnTrait, Condition, DbErr, EntityTrait, QueryFilter, QuerySelect,
};
use serde_json::{Value, json};
use time::{Month, OffsetDateTime};
use weldsuite_core_domain::meters::{
    Covered, Meter, MeterContext, MeterUse, cover_done, give_back, left_to_cover, record_done,
};
use weldsuite_core_domain::service_rates::Service;
use weldsuite_db::{PgPool, orm};
use weldsuite_kit::generate_id;
use weldsuite_ports::DynCache;
use weldsuite_schema::master::{system_settings, workspace_credits, workspaces};

/// `WELDMEET_AI_PRICING_KEY`.
const PRICING_KEY: &str = "weldmeet.ai_pricing";
/// `WELDMEET_AI_PRICING_KV_KEY`.
const PRICING_CACHE_KEY: &str = "weldmeet-ai-pricing";
/// `PRICING_CACHE_TTL_SECONDS`.
const PRICING_CACHE_TTL_SECONDS: u64 = 60;
/// `SERVICE_CREDIT_RATES.meetingTranscriptionPerMinute` / `meetingSummaryPerMinute`.
const DEFAULT_TRANSCRIPTION: f64 = default_of(Service::TranscriptionMinute);
const DEFAULT_SUMMARY: f64 = default_of(Service::SummaryMinute);

/// The service's price without a setting, in credits.
#[allow(clippy::cast_precision_loss, reason = "a price of a few credits")]
const fn default_of(service: Service) -> f64 {
    match service.default_rate() {
        Some(hundredths) => hundredths as f64 / 100.0,
        None => 0.0,
    }
}

/// `MeetingAiPricing`.
#[derive(Debug, Clone, Copy, PartialEq)]
pub(crate) struct Pricing {
    pub(crate) transcription: f64,
    pub(crate) summary: f64,
}

impl Pricing {
    pub(crate) fn json(self) -> serde_json::Map<String, Value> {
        let mut map = serde_json::Map::new();
        map.insert(
            "transcriptionCreditsPerMinute".into(),
            js_number(self.transcription),
        );
        map.insert("summaryCreditsPerMinute".into(), js_number(self.summary));
        map
    }
}

/// A number as `JSON.stringify` writes it (`2`, not `2.0`).
pub(crate) fn js_number(value: f64) -> Value {
    #[allow(clippy::cast_possible_truncation)]
    if value.fract() == 0.0 && value.abs() < 9_007_199_254_740_992.0 {
        return json!(value as i64);
    }
    json!(value)
}

fn defaults() -> Pricing {
    Pricing {
        transcription: DEFAULT_TRANSCRIPTION,
        summary: DEFAULT_SUMMARY,
    }
}

/// `validRate`: positive, at most 1000, at most two decimals.
fn valid_rate(value: &Value) -> Option<f64> {
    let rate = value.as_f64()?;
    if !rate.is_finite() || rate <= 0.0 || rate > 1000.0 {
        return None;
    }
    ((rate * 100.0 - (rate * 100.0).round()).abs() < 1e-6).then_some(rate)
}

/// `parseMeetingAiPricing`: each invalid or missing field falls back.
fn parse(value: &Value) -> Pricing {
    let defaults = defaults();
    if !value.is_object() {
        return defaults;
    }
    Pricing {
        transcription: valid_rate(&value["transcriptionCreditsPerMinute"])
            .unwrap_or(defaults.transcription),
        summary: valid_rate(&value["summaryCreditsPerMinute"]).unwrap_or(defaults.summary),
    }
}

/// `getMeetingAiPricing(env)`: cache → master database → defaults. A lookup
/// failure serves the defaults.
pub(crate) async fn pricing(cache: Option<&Arc<dyn DynCache>>, master: Option<&PgPool>) -> Pricing {
    if let Some(cache) = cache
        && let Ok(Some(raw)) = cache.get_boxed(PRICING_CACHE_KEY).await
        && let Ok(cached) = serde_json::from_str::<Value>(&raw)
        && !cached.is_null()
    {
        return parse(&cached);
    }
    let Some(master) = master else {
        tracing::warn!("[meet-billing] pricing lookup failed, using defaults: no master database");
        return defaults();
    };
    let row: Result<Option<Option<Value>>, DbErr> = system_settings::Entity::find()
        .select_only()
        .column(system_settings::Column::Value)
        .filter(system_settings::Column::Key.eq(PRICING_KEY))
        .into_tuple()
        .one(&orm(master))
        .await;
    match row {
        Ok(row) => {
            let pricing = parse(&row.flatten().unwrap_or(Value::Null));
            if let Some(cache) = cache {
                let text = Value::Object(pricing.json()).to_string();
                let _ = cache
                    .put_boxed(
                        PRICING_CACHE_KEY,
                        &text,
                        Some(std::time::Duration::from_secs(PRICING_CACHE_TTL_SECONDS)),
                    )
                    .await;
            }
            pricing
        }
        Err(error) => {
            tracing::warn!(%error, "[meet-billing] pricing lookup failed, using defaults");
            defaults()
        }
    }
}

/// Why the wallet could not be used.
#[derive(Debug)]
pub(crate) enum BillingError {
    /// `MeetingBillingUnavailableError`: no billing workspace (503).
    Unavailable,
    /// `InsufficientMeetingCreditsError` (402).
    Insufficient {
        current: i64,
        required: i64,
        shortfall: i64,
    },
    /// Anything else (no master database, a failed statement): the route's 500.
    Failed(String),
}

impl From<DbErr> for BillingError {
    fn from(error: DbErr) -> Self {
        Self::Failed(error.to_string())
    }
}

/// `resolveMeetingMetering(env, orgId, userId)`: the wallet's workspace id.
pub(crate) async fn metering(
    master: Option<&PgPool>,
    org_id: &str,
) -> Result<String, BillingError> {
    let Some(master) = master else {
        return Err(BillingError::Failed("no master database".into()));
    };
    let id: Option<String> = workspaces::Entity::find()
        .select_only()
        .column(workspaces::Column::Id)
        .filter(
            Condition::any()
                .add(workspaces::Column::Id.eq(org_id))
                .add(workspaces::Column::ClerkOrgId.eq(org_id)),
        )
        .into_tuple()
        .one(&orm(master))
        .await?;
    id.ok_or(BillingError::Unavailable)
}

/// The first day of this month and of the next, at midnight UTC.
fn period(now: OffsetDateTime) -> (OffsetDateTime, OffsetDateTime) {
    let start = time::Date::from_calendar_date(now.year(), now.month(), 1)
        .unwrap_or(now.date())
        .midnight()
        .assume_utc();
    let (year, month) = if now.month() == Month::December {
        (now.year() + 1, Month::January)
    } else {
        (now.year(), now.month().next())
    };
    let end = time::Date::from_calendar_date(year, month, 1)
        .unwrap_or(now.date())
        .midnight()
        .assume_utc();
    (start, end)
}

/// The wallet's `current_balance`, when it has a row.
async fn current_balance(master: &PgPool, workspace_id: &str) -> Result<Option<i32>, DbErr> {
    workspace_credits::Entity::find()
        .select_only()
        .column(workspace_credits::Column::CurrentBalance)
        .filter(workspace_credits::Column::WorkspaceId.eq(workspace_id))
        .into_tuple()
        .one(&orm(master))
        .await
}

/// `getOrCreateWorkspaceCredits(db, workspaceId).currentBalance`: an empty
/// wallet for this month on the first read (a concurrent creator wins on the
/// unique `workspace_id`; the balance is read again after).
pub(crate) async fn balance(master: &PgPool, workspace_id: &str) -> Result<i64, DbErr> {
    if let Some(balance) = current_balance(master, workspace_id).await? {
        return Ok(i64::from(balance));
    }
    let (start, end) = period(OffsetDateTime::now_utc());
    let wallet = workspace_credits::ActiveModel {
        id: Set(generate_id("wcr")),
        workspace_id: Set(workspace_id.to_owned()),
        current_balance: Set(0),
        plan_credits: Set(0),
        subscribed_credits: Set(0),
        monthly_allocation: Set(0),
        rolled_over_credits: Set(0),
        rollover_cap: Set(None),
        period_start: Set(start),
        period_end: Set(end),
        last_reset_at: Set(None),
        ..Default::default()
    };
    workspace_credits::Entity::insert(wallet)
        .on_conflict(OnConflict::new().do_nothing().to_owned())
        .exec_without_returning(&orm(master))
        .await?;
    let balance = current_balance(master, workspace_id).await?;
    Ok(i64::from(balance.unwrap_or(0)))
}

/// `creditsForMinutes(minutes, rate)`.
#[allow(clippy::neg_cmp_op_on_partial_ord)] // NaN is not positive, as in `!(minutes > 0)`
fn credits_for_minutes(minutes: f64, rate: f64) -> f64 {
    if !(minutes > 0.0) || !(rate > 0.0) {
        return 0.0;
    }
    (minutes * rate - 1e-9).ceil()
}

/// `minimumBalanceFor(pricing, selected)`: one minute of the selected items.
fn minimum_balance(pricing: Pricing, transcription: bool, summary: bool) -> i64 {
    let per_minute = (if transcription {
        pricing.transcription
    } else {
        0.0
    }) + (if summary { pricing.summary } else { 0.0 });
    #[allow(clippy::cast_possible_truncation)]
    let credits = credits_for_minutes(1.0, per_minute) as i64;
    credits.max(1)
}

/// `gateCredits(c, selected)`'s wallet part: the price list, the wallet,
/// and `assertMeetingAiCredits`. A transcript the plan still has minutes for
/// this month asks nothing of the wallet.
pub(crate) async fn gate(
    cache: Option<&Arc<dyn DynCache>>,
    master: Option<&PgPool>,
    org_id: &str,
    transcription: bool,
    summary: bool,
) -> Result<(), BillingError> {
    let pricing = pricing(cache, master).await;
    let workspace = metering(master, org_id).await?;
    let master = master.ok_or_else(|| BillingError::Failed("no master database".into()))?;
    let included = transcription
        && left_to_cover(
            MeterContext::new(master, cache),
            &workspace,
            Meter::TranscriptionMinutes,
        )
        .await
            > 0;
    if included && !summary {
        return Ok(());
    }
    let required = minimum_balance(pricing, transcription && !included, summary);
    let current = balance(master, &workspace).await?;
    if current >= required {
        return Ok(());
    }
    Err(BillingError::Insufficient {
        current,
        required,
        shortfall: required - current,
    })
}

/// `billableMinutes(durationSeconds)`: whole meeting minutes, rounded up
/// (61 s is 2).
pub(crate) fn billable_minutes(seconds: f64) -> f64 {
    if seconds.is_nan() || seconds <= 0.0 {
        return 0.0;
    }
    (seconds / 60.0).ceil()
}

/// `MeetingAiKind`.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum AiKind {
    Transcription,
    Summary,
}

impl AiKind {
    pub(crate) fn as_str(self) -> &'static str {
        match self {
            Self::Transcription => "transcription",
            Self::Summary => "summary",
        }
    }

    /// The price of a minute of this kind.
    pub(crate) fn rate(self, pricing: Pricing) -> f64 {
        match self {
            Self::Transcription => pricing.transcription,
            Self::Summary => pricing.summary,
        }
    }

    /// `SERVICE_TYPE[kind]`.
    fn service_type(self) -> &'static str {
        match self {
            Self::Transcription => "meeting_transcription",
            Self::Summary => "meeting_summary",
        }
    }
}

/// `ChargeMeetingAiParams`.
#[derive(Debug, Clone)]
pub(crate) struct Charge<'a> {
    pub(crate) kind: AiKind,
    pub(crate) session_id: &'a str,
    pub(crate) minutes: f64,
    pub(crate) rate_per_minute: f64,
    /// Where the result came from, for the ledger (`rtk`, `whisper`,
    /// `workers_ai`: the worker's names for the recorder's transcript, the
    /// "transcribe afterwards" pass and the summary pass).
    pub(crate) source: &'a str,
    /// Tells a legitimate re-run apart (a second pass after a delete).
    pub(crate) run_id: Option<&'a str>,
}

/// `chargeMeetingAi(metering, params)`: the credits charged. Consumes from
/// the wallet of `workspace_id` (`workspaces.id`); when the balance is short
/// the cost is booked as debt instead (the work is done). Both writes are
/// idempotent on the key, so a retried step never charges twice. The plan's
/// transcription minutes come first (ADR BILL-017).
pub(crate) async fn charge(
    ctx: MeterContext<'_>,
    workspace_id: &str,
    user_id: &str,
    params: &Charge<'_>,
) -> Result<i64, BillingError> {
    use weldsuite_core_domain::credits::{
        CreditsError, LedgerEntry, charge_up_to, charged_for_key,
    };
    let failed = |error: CreditsError| BillingError::Failed(error.to_string());
    let key = format!(
        "meet-{}:{}{}",
        params.kind.as_str(),
        params.session_id,
        params
            .run_id
            .map(|run| format!(":{run}"))
            .unwrap_or_default()
    );
    #[allow(clippy::cast_possible_truncation)]
    let minutes_used = MeterUse {
        workspace_id,
        meter: Meter::TranscriptionMinutes,
        quantity: params.minutes.ceil() as i64,
        idempotency_key: &key,
    };
    let covered = match params.kind {
        AiKind::Transcription => cover_done(ctx, minutes_used).await,
        AiKind::Summary => Covered::Uses(0),
    };
    let included = match covered {
        Covered::Uses(included) => included,
        Covered::Repeat => {
            let charged = charged_for_key(ctx.master, &key).await?;
            return Ok(charged.map_or(0, |charged| charged.taken));
        }
    };
    #[allow(clippy::cast_possible_truncation, clippy::cast_precision_loss)]
    let credits =
        credits_for_minutes(params.minutes - included as f64, params.rate_per_minute) as i64;
    if credits <= 0 {
        return Ok(0);
    }
    let description = format!(
        "WeldMeet {}: {} min",
        params.kind.as_str(),
        js_number(params.minutes)
    );
    let mut meta = json!({
        "minutes": js_number(params.minutes),
        "ratePerMinute": js_number(params.rate_per_minute),
        "source": params.source,
    });
    if included > 0 {
        meta["includedMinutes"] = json!(included);
    }
    let entry = LedgerEntry {
        workspace_id,
        amount: credits,
        service_type: Some(params.kind.service_type()),
        idempotency_key: Some(key.clone()),
        reference_id: Some(params.session_id),
        reference_type: Some("meeting_session"),
        description: Some(description),
        metadata: Some(meta),
    };
    // The work is done: take what the wallet holds and write the rest off
    // (ADR BILL-019).
    match charge_up_to(ctx.master, &entry, Some(user_id)).await {
        Ok(charged) => Ok(charged.taken),
        Err(error) => {
            // A retry finds the allowance as it was.
            if params.kind == AiKind::Transcription {
                give_back(ctx, minutes_used).await;
            }
            Err(failed(error))
        }
    }
}

/// Counts the minutes of a finished cloud recording for the plan's allowance
/// (`recording_minutes`), once per recording. Best effort: the recording is
/// made.
pub(crate) async fn count_recording(
    cache: Option<&Arc<dyn DynCache>>,
    master: Option<&PgPool>,
    org_id: &str,
    recording_id: &str,
    seconds: f64,
) {
    let workspace = match metering(master, org_id).await {
        Ok(workspace) => workspace,
        Err(error) => {
            tracing::warn!(
                ?error,
                recording = recording_id,
                "[meet-billing] recording minutes not counted"
            );
            return;
        }
    };
    let Some(master) = master else { return };
    #[allow(clippy::cast_possible_truncation)]
    let quantity = billable_minutes(seconds) as i64;
    record_done(
        MeterContext::new(master, cache),
        MeterUse {
            workspace_id: &workspace,
            meter: Meter::RecordingMinutes,
            quantity,
            idempotency_key: &format!("recording_minutes:{recording_id}"),
        },
    )
    .await;
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn minutes_round_up() {
        assert!((billable_minutes(61.0) - 2.0).abs() < f64::EPSILON);
        assert!((billable_minutes(310.0) - 6.0).abs() < f64::EPSILON);
        assert!(billable_minutes(0.0).abs() < f64::EPSILON);
        assert!(billable_minutes(f64::NAN).abs() < f64::EPSILON);
        assert!((credits_for_minutes(6.0, 2.0) - 12.0).abs() < f64::EPSILON);
        assert!((AiKind::Summary.rate(defaults()) - DEFAULT_SUMMARY).abs() < f64::EPSILON);
    }

    #[test]
    fn prices_parse_like_the_worker() {
        assert_eq!(parse(&Value::Null), defaults());
        assert_eq!(
            parse(&json!({ "transcriptionCreditsPerMinute": 3.5, "summaryCreditsPerMinute": 0 })),
            Pricing {
                transcription: 3.5,
                summary: 1.0
            }
        );
        assert_eq!(
            parse(&json!({ "transcriptionCreditsPerMinute": 1.234 })).transcription,
            1.0
        );
        assert_eq!(minimum_balance(defaults(), true, true), 2);
        assert_eq!(minimum_balance(defaults(), false, false), 1);
        assert_eq!(
            minimum_balance(
                Pricing {
                    transcription: 0.25,
                    summary: 1.0
                },
                true,
                false
            ),
            1
        );
        assert_eq!(js_number(2.0), json!(2));
        assert_eq!(js_number(2.5), json!(2.5));
    }
}
