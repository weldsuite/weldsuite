//! The plan catalogue (ADR BILL-017): what a plan includes and allows, read
//! from the `limits` object in `plans.features` on the master database.
//! Pricing scripts in `scripts/pricing/` write it, so an allowance or a price
//! changes with SQL and no deploy.
//!
//! The meter, count and mode keys come from `rust/catalogs/plan-limits.json`,
//! which `pnpm rust:catalogs` exports from
//! `@weldsuite/app-api-client/schemas/plan-limits`; that Zod schema is the
//! same contract for the platform.
//!
//! A row is read leniently: a part it states wrongly is logged and read as
//! unstated, so one typo in a pricing script never takes a workspace's other
//! limits away. In a limit `null` is unlimited and `0` is "not on this plan".
//! A limit a row leaves out is unlimited on a paid plan and takes the Free
//! row's value on an unpaid one, the rule of [`crate::plan_limits::plan_limit`].
//!
//! `limits.apps` lists the apps a plan includes; a row without it includes
//! every app. `weldsuite_db::plan_apps` enforces it on every request.
//!
//! `limits.historyDays` is how many days of a history lists show
//! ([`crate::plan_history`]).
//!
//! `limits.analytics` is what a plan allows of app analytics (ADR EVT-023,
//! `weldsuite-documentation/plans/app-analytics.md`): how many months of
//! history a query reads, and the report builder, scheduled reports and
//! exports. Every app's overview is on every plan, so nothing here gates it.

use std::collections::BTreeMap;
use std::sync::LazyLock;

use sea_orm::{ColumnTrait, DbErr, EntityTrait, QueryFilter, QuerySelect};
use serde::Deserialize;
use serde_json::{Map, Value, json};
use weldsuite_db::{PgPool, orm};
use weldsuite_schema::master::plans;

use crate::plan_limits::{WorkspacePlan, load_workspace_plan};

const CATALOGUE_JSON: &str = include_str!("../../../catalogs/plan-limits.json");

/// `rust/catalogs/plan-limits.json`.
#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct Catalogue {
    meters: Vec<String>,
    counts: Vec<String>,
    histories: Vec<String>,
    past_allowance: Vec<String>,
}

static CATALOGUE: LazyLock<Catalogue> = LazyLock::new(|| {
    serde_json::from_str(CATALOGUE_JSON).unwrap_or_else(|error| {
        panic!("rust/catalogs/plan-limits.json is invalid ({error}); run pnpm rust:catalogs")
    })
});

/// The meters a plan row may limit (`PLAN_METERS`).
pub fn meter_keys() -> &'static [String] {
    &CATALOGUE.meters
}

/// The counts a plan row may limit (`PLAN_COUNTS`).
pub fn count_keys() -> &'static [String] {
    &CATALOGUE.counts
}

/// The histories a plan row may shorten (`PLAN_HISTORIES`).
pub fn history_keys() -> &'static [String] {
    &CATALOGUE.histories
}

/// A limit as a plan row states it.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq)]
pub enum Stated<T> {
    /// The row doesn't say (or says it wrongly).
    #[default]
    Unstated,
    /// `null`: no limit.
    Unlimited,
    Limited(T),
}

/// What happens past an allowance (`pastAllowance`).
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum PastAllowance {
    /// Prepay the next block from the wallet (paid plans).
    Spend,
    /// Refuse until the next month (Free).
    Stop,
}

impl PastAllowance {
    pub fn as_str(self) -> &'static str {
        match self {
            Self::Spend => "spend",
            Self::Stop => "stop",
        }
    }

    fn parse(text: &str) -> Option<Self> {
        if !CATALOGUE.past_allowance.iter().any(|mode| mode == text) {
            return None;
        }
        match text {
            "spend" => Some(Self::Spend),
            "stop" => Some(Self::Stop),
            _ => None,
        }
    }
}

/// A meter's allowance: per seat, pooled across the workspace, or per
/// workspace.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum MeterAllowance {
    PerSeat(i64),
    PerWorkspace(i64),
}

/// One meter on a plan: its allowance and the block charged past it.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct MeterLimit {
    pub allowance: MeterAllowance,
    /// Uses per block past the allowance; at least 1.
    pub block: i64,
    pub tokens_per_block: i64,
}

impl MeterLimit {
    /// The allowance this month for a workspace with `seats` seats.
    pub fn pooled(&self, seats: i64) -> i64 {
        match self.allowance {
            MeterAllowance::PerSeat(per_seat) => per_seat.saturating_mul(seats),
            MeterAllowance::PerWorkspace(allowance) => allowance,
        }
    }
}

/// What one plan row states (`plans.features.limits`).
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct PlanLimits {
    /// Tokens granted per billed seat each period.
    pub included_tokens_per_seat: Option<i64>,
    pub past_allowance: Option<PastAllowance>,
    /// The meters the row states, unlimited or limited.
    pub meters: BTreeMap<String, Stated<MeterLimit>>,
    /// The counts the row states, unlimited or limited.
    pub counts: BTreeMap<String, Stated<i64>>,
    /// The days of each history the row states, unlimited or limited.
    pub history_days: BTreeMap<String, Stated<i64>>,
    /// Requests a minute on the public API and MCP together (ADR API-019).
    pub api_requests_per_minute: Stated<i64>,
    /// The most recipients a workspace may email in 24 hours, whatever the
    /// outbound guard's mode (`weldsuite_mail_domain::outbound`). Unstated,
    /// only the guard's own limits apply.
    pub emails_per_day: Option<i64>,
    /// The storefront transaction fee in hundredths of a percent (ADR COM-015).
    pub storefront_fee_basis_points: Option<i64>,
    pub file_storage_gb_per_seat: Stated<i64>,
    /// The most storage a workspace gets until the plan's first payment, in
    /// GB for the whole workspace. Unstated, a trial has the plan's full
    /// storage.
    pub trial_file_storage_gb: Option<i64>,
    /// `analytics`: history and the Business-only analytics features.
    pub analytics: AnalyticsLimits,
    /// The apps the plan includes, in canonical codes; `None` is every app.
    /// `weldsuite_db` enforces it (`plan_apps`).
    pub apps: Option<Vec<String>>,
}

/// What a plan row states of analytics (`limits.analytics`).
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq)]
pub struct AnalyticsLimits {
    /// Months of history a query reads, counted back from today; `null` reads
    /// all of it.
    pub history_months: Stated<i64>,
    /// Saved reports and custom dashboards.
    pub report_builder: Option<bool>,
    pub scheduled_reports: Option<bool>,
    /// CSV and PDF exports of reports.
    pub exports: Option<bool>,
}

/// History an unpaid plan reads when neither its row nor Free's says
/// (plans/app-analytics.md, decision 13).
pub const UNPAID_ANALYTICS_HISTORY_MONTHS: i64 = 12;

impl AnalyticsLimits {
    fn from_value(value: &Value, issues: &mut Vec<String>) -> Self {
        let mut limits = Self::default();
        let Some(object) = value.as_object() else {
            issues.push("analytics is not an object".to_owned());
            return limits;
        };
        for (key, value) in object {
            let flag = |issues: &mut Vec<String>| {
                let flag = value.as_bool();
                if flag.is_none() {
                    issues.push(format!("analytics.{key} is not true or false"));
                }
                flag
            };
            match key.as_str() {
                "historyMonths" => match limit(value) {
                    Some(stated) => limits.history_months = stated,
                    None => issues.push(format!("analytics.{key} is not a limit")),
                },
                "reportBuilder" => limits.report_builder = flag(issues),
                "scheduledReports" => limits.scheduled_reports = flag(issues),
                "exports" => limits.exports = flag(issues),
                _ => issues.push(format!("unknown key analytics.{key}")),
            }
        }
        limits
    }

    /// The rule for what a row leaves out: a paid plan has it all, an unpaid
    /// one takes Free's value, else 12 months of history and none of the
    /// features.
    fn resolve(self, paid: bool, free: Option<Self>) -> AnalyticsAllowances {
        let history_months = match (self.history_months, free.map(|free| free.history_months)) {
            (Stated::Limited(months), _) | (Stated::Unstated, Some(Stated::Limited(months))) => {
                Some(months)
            }
            (Stated::Unlimited, _) | (Stated::Unstated, Some(Stated::Unlimited)) => None,
            (Stated::Unstated, _) => (!paid).then_some(UNPAID_ANALYTICS_HISTORY_MONTHS),
        };
        let flag = |own: Option<bool>, inherited: Option<bool>| own.or(inherited).unwrap_or(paid);
        AnalyticsAllowances {
            history_months,
            report_builder: flag(self.report_builder, free.and_then(|f| f.report_builder)),
            scheduled_reports: flag(
                self.scheduled_reports,
                free.and_then(|f| f.scheduled_reports),
            ),
            exports: flag(self.exports, free.and_then(|f| f.exports)),
        }
    }
}

/// What a workspace's plan allows of analytics.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct AnalyticsAllowances {
    /// Months of history a query reads; `None` reads all of it.
    pub history_months: Option<i64>,
    pub report_builder: bool,
    pub scheduled_reports: bool,
    pub exports: bool,
}

impl AnalyticsAllowances {
    /// `analyticsAllowancesSchema` of `@weldsuite/app-api-client/schemas/plan-limits`.
    pub fn json(&self) -> Value {
        json!({
            "historyMonths": self.history_months,
            "reportBuilder": self.report_builder,
            "scheduledReports": self.scheduled_reports,
            "exports": self.exports,
        })
    }
}

/// A whole number from 0 up.
fn whole(value: &Value) -> Option<i64> {
    value.as_i64().filter(|n| *n >= 0)
}

/// A limit: `null` unlimited, a whole number, else an issue.
fn limit(value: &Value) -> Option<Stated<i64>> {
    match value {
        Value::Null => Some(Stated::Unlimited),
        other => whole(other).map(Stated::Limited),
    }
}

fn meter_limit(value: &Value) -> Option<MeterLimit> {
    let object = value.as_object()?;
    let allowance = match (
        object.get("perSeat").map(whole),
        object.get("perWorkspace").map(whole),
    ) {
        (Some(Some(per_seat)), None) => MeterAllowance::PerSeat(per_seat),
        (None, Some(Some(allowance))) => MeterAllowance::PerWorkspace(allowance),
        _ => return None,
    };
    Some(MeterLimit {
        allowance,
        block: object.get("block").and_then(whole).filter(|n| *n >= 1)?,
        tokens_per_block: object.get("tokensPerBlock").and_then(whole)?,
    })
}

impl PlanLimits {
    /// `features.limits` of a plan row, with what it states wrongly logged
    /// and read as unstated.
    pub fn from_features(features: &Value) -> Self {
        let (limits, issues) = Self::parse(features);
        for issue in issues {
            tracing::warn!("[plan-catalogue] plans.features.limits: {issue}; read as unstated");
        }
        limits
    }

    /// `features.limits` and what it states wrongly. A missing object states
    /// nothing.
    pub fn parse(features: &Value) -> (Self, Vec<String>) {
        let mut issues = Vec::new();
        let limits = match features.get("limits") {
            None | Some(Value::Null) => Self::default(),
            Some(Value::Object(object)) => Self::from_object(object, &mut issues),
            Some(_) => {
                issues.push("not an object".to_owned());
                Self::default()
            }
        };
        (limits, issues)
    }

    fn from_object(object: &Map<String, Value>, issues: &mut Vec<String>) -> Self {
        let mut limits = Self::default();
        for (key, value) in object {
            match key.as_str() {
                "includedTokensPerSeat" => match whole(value) {
                    Some(tokens) => limits.included_tokens_per_seat = Some(tokens),
                    None => issues.push(format!("{key} is not a whole number")),
                },
                "pastAllowance" => match value.as_str().and_then(PastAllowance::parse) {
                    Some(mode) => limits.past_allowance = Some(mode),
                    None => issues.push(format!("{key} is not one of spend, stop")),
                },
                "apiRequestsPerMinute" => match limit(value) {
                    Some(stated) => limits.api_requests_per_minute = stated,
                    None => issues.push(format!("{key} is not a limit")),
                },
                "emailsPerDay" => match whole(value) {
                    Some(emails) => limits.emails_per_day = Some(emails),
                    None => issues.push(format!("{key} is not a whole number")),
                },
                "storefrontFeeBasisPoints" => match whole(value).filter(|n| *n <= 10_000) {
                    Some(fee) => limits.storefront_fee_basis_points = Some(fee),
                    None => issues.push(format!("{key} is not a whole number up to 10000")),
                },
                "fileStorageGbPerSeat" => match limit(value) {
                    Some(stated) => limits.file_storage_gb_per_seat = stated,
                    None => issues.push(format!("{key} is not a limit")),
                },
                "trialFileStorageGb" => match whole(value) {
                    Some(gb) => limits.trial_file_storage_gb = Some(gb),
                    None => issues.push(format!("{key} is not a whole number")),
                },
                "meters" => {
                    limits.meters = Self::keyed(key, value, meter_keys(), issues, |v| match v {
                        Value::Null => Some(Stated::Unlimited),
                        other => meter_limit(other).map(Stated::Limited),
                    });
                }
                "counts" => limits.counts = Self::keyed(key, value, count_keys(), issues, limit),
                "historyDays" => {
                    limits.history_days = Self::keyed(key, value, history_keys(), issues, limit);
                }
                "apps" => {
                    match weldsuite_db::plan_stated_apps(&json!({ "limits": { "apps": value } })) {
                        Some(apps) => {
                            for app in &apps {
                                if !weldsuite_db::is_first_party(app) {
                                    issues.push(format!("apps names {app}, which is not an app"));
                                }
                            }
                            limits.apps = Some(apps);
                        }
                        None => issues.push(format!("{key} is not a list of app codes")),
                    }
                }
                "analytics" => limits.analytics = AnalyticsLimits::from_value(value, issues),
                _ => issues.push(format!("unknown key {key}")),
            }
        }
        limits
    }

    /// `meters`, `counts` or `historyDays`: an object of known keys, each read by `read`.
    fn keyed<T>(
        name: &str,
        value: &Value,
        known: &[String],
        issues: &mut Vec<String>,
        read: impl Fn(&Value) -> Option<Stated<T>>,
    ) -> BTreeMap<String, Stated<T>> {
        let Some(object) = value.as_object() else {
            issues.push(format!("{name} is not an object"));
            return BTreeMap::new();
        };
        let mut out = BTreeMap::new();
        for (key, entry) in object {
            if !known.iter().any(|k| k == key) {
                issues.push(format!(
                    "{name}.{key} is not in rust/catalogs/plan-limits.json"
                ));
                continue;
            }
            match read(entry) {
                Some(stated) => {
                    out.insert(key.clone(), stated);
                }
                None => issues.push(format!("{name}.{key} is malformed")),
            }
        }
        out
    }

    /// The row's limits for a workspace on it, with the rule for what the
    /// row leaves out applied: unlimited (or none) on a paid plan, `free`'s
    /// value on an unpaid one.
    pub fn resolve(&self, paid: bool, free: &Self) -> PlanAllowances {
        let fallback = (!paid).then_some(free);
        let stated = |own: Stated<i64>, free: Option<Stated<i64>>| match own {
            Stated::Limited(n) => Some(n),
            Stated::Unlimited => None,
            Stated::Unstated => match free {
                Some(Stated::Limited(n)) => Some(n),
                _ => None,
            },
        };
        let mut meters = BTreeMap::new();
        for key in meter_keys() {
            let own = self.meters.get(key).copied().unwrap_or_default();
            let inherited = fallback.and_then(|free| free.meters.get(key).copied());
            let limit = match (own, inherited) {
                (Stated::Limited(limit), _) | (Stated::Unstated, Some(Stated::Limited(limit))) => {
                    Some(limit)
                }
                _ => None,
            };
            if let Some(limit) = limit {
                meters.insert(key.clone(), limit);
            }
        }
        let keyed = |keys: &[String], part: fn(&Self) -> &BTreeMap<String, Stated<i64>>| {
            let of = |limits: &Self, key: &String| part(limits).get(key).copied();
            keys.iter()
                .filter_map(|key| {
                    let own = of(self, key).unwrap_or_default();
                    let inherited = fallback.map(|free| of(free, key).unwrap_or_default());
                    stated(own, inherited).map(|limit| (key.clone(), limit))
                })
                .collect::<BTreeMap<_, _>>()
        };
        PlanAllowances {
            included_tokens_per_seat: self
                .included_tokens_per_seat
                .or_else(|| fallback.and_then(|free| free.included_tokens_per_seat))
                .unwrap_or(0),
            past_allowance: self
                .past_allowance
                .or_else(|| fallback.and_then(|free| free.past_allowance))
                .unwrap_or(if paid {
                    PastAllowance::Spend
                } else {
                    PastAllowance::Stop
                }),
            meters,
            counts: keyed(count_keys(), |limits| &limits.counts),
            history_days: keyed(history_keys(), |limits| &limits.history_days),
            api_requests_per_minute: stated(
                self.api_requests_per_minute,
                fallback.map(|free| free.api_requests_per_minute),
            ),
            storefront_fee_basis_points: self
                .storefront_fee_basis_points
                .or_else(|| fallback.and_then(|free| free.storefront_fee_basis_points))
                .unwrap_or(0),
            file_storage_gb_per_seat: stated(
                self.file_storage_gb_per_seat,
                fallback.map(|free| free.file_storage_gb_per_seat),
            ),
            trial_file_storage_gb: self.trial_file_storage_gb,
            analytics: self
                .analytics
                .resolve(paid, fallback.map(|free| free.analytics)),
        }
    }
}

/// The catalogue resolved for one workspace's plan.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct PlanAllowances {
    pub included_tokens_per_seat: i64,
    pub past_allowance: PastAllowance,
    /// The limited meters; a meter not here is unlimited.
    pub meters: BTreeMap<String, MeterLimit>,
    /// The limited counts; a count not here is unlimited.
    pub counts: BTreeMap<String, i64>,
    /// The days of each history the plan shows; one not here shows all.
    pub history_days: BTreeMap<String, i64>,
    /// `None` is unlimited.
    pub api_requests_per_minute: Option<i64>,
    pub storefront_fee_basis_points: i64,
    /// `None` is unlimited.
    pub file_storage_gb_per_seat: Option<i64>,
    /// The plan row's own value; `None` is no separate limit for a trial.
    pub trial_file_storage_gb: Option<i64>,
    pub analytics: AnalyticsAllowances,
}

impl PlanAllowances {
    /// `planAllowancesSchema` of `@weldsuite/app-api-client/schemas/plan-limits`:
    /// what `GET /api/billing/limits` answers as `allowances`, per-seat values
    /// pooled over `seats`.
    pub fn json(&self, seats: i64) -> Value {
        let meters: Vec<Value> = meter_keys()
            .iter()
            .filter_map(|key| self.meters.get(key).map(|limit| (key, limit)))
            .map(|(key, limit)| {
                let (per_seat, per_workspace) = match limit.allowance {
                    MeterAllowance::PerSeat(n) => (Some(n), None),
                    MeterAllowance::PerWorkspace(n) => (None, Some(n)),
                };
                json!({
                    "meter": key,
                    "perSeat": per_seat,
                    "perWorkspace": per_workspace,
                    "allowance": limit.pooled(seats),
                    "block": limit.block,
                    "tokensPerBlock": limit.tokens_per_block,
                })
            })
            .collect();
        let counts: Vec<Value> = count_keys()
            .iter()
            .filter_map(|key| {
                self.counts
                    .get(key)
                    .map(|limit| json!({ "count": key, "limit": limit }))
            })
            .collect();
        json!({
            "seats": seats,
            "includedTokensPerSeat": self.included_tokens_per_seat,
            "includedTokens": self.included_tokens_per_seat.saturating_mul(seats),
            "pastAllowance": self.past_allowance.as_str(),
            "apiRequestsPerMinute": self.api_requests_per_minute,
            "storefrontFeeBasisPoints": self.storefront_fee_basis_points,
            "fileStorageGbPerSeat": self.file_storage_gb_per_seat,
            "fileStorageGb": self.file_storage_gb_per_seat.map(|gb| gb.saturating_mul(seats)),
            "meters": meters,
            "counts": counts,
            "historyDays": self.history_days,
            "analytics": self.analytics.json(),
        })
    }
}

/// The seats per-seat values are pooled over: the billed seats on a paid
/// plan, the active members on an unpaid one; at least one.
pub fn pooled_seats(paid: bool, purchased_seats: i64, active_members: i64) -> i64 {
    (if paid {
        purchased_seats
    } else {
        active_members
    })
    .max(1)
}

/// The Free row's limits (`slug = 'free'`); none without a Free row.
async fn load_free_limits(master: &PgPool) -> Result<PlanLimits, DbErr> {
    let features: Option<Option<Value>> = plans::Entity::find()
        .select_only()
        .column(plans::Column::Features)
        .filter(plans::Column::Slug.eq("free"))
        .filter(plans::Column::DeletedAt.is_null())
        .into_tuple()
        .one(&orm(master))
        .await?;
    Ok(features
        .flatten()
        .map_or_else(PlanLimits::default, |features| {
            PlanLimits::from_features(&features)
        }))
}

/// The plan a workspace (`workspaces.id`) is on and its allowances. Reads
/// the Free row too when the plan is unpaid and isn't Free itself.
pub async fn load_plan_allowances(
    master: &PgPool,
    workspace_id: &str,
) -> Result<(WorkspacePlan, PlanAllowances), DbErr> {
    let plan = load_workspace_plan(master, workspace_id).await?;
    let own = PlanLimits::from_features(&plan.features);
    let allowances = if plan.paid || plan.slug.as_deref() == Some("free") {
        own.resolve(plan.paid, &own)
    } else {
        own.resolve(plan.paid, &load_free_limits(master).await?)
    };
    Ok((plan, allowances))
}

/// Like [`load_plan_allowances`], but a plan for private people has only what
/// its own row says: an unpaid one doesn't take the limits of the Free plan
/// for work.
pub async fn load_own_allowances(
    master: &PgPool,
    workspace_id: &str,
) -> Result<(WorkspacePlan, PlanAllowances), DbErr> {
    let (plan, allowances) = load_plan_allowances(master, workspace_id).await?;
    if !plan.is_private() {
        return Ok((plan, allowances));
    }
    let own = PlanLimits::from_features(&plan.features);
    let allowances = own.resolve(true, &own);
    Ok((plan, allowances))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn limits(value: &Value) -> PlanLimits {
        let (limits, issues) = PlanLimits::parse(&json!({ "limits": value }));
        assert_eq!(issues, Vec::<String>::new(), "unexpected issues");
        limits
    }

    fn free() -> PlanLimits {
        limits(&json!({
            "includedTokensPerSeat": 100,
            "pastAllowance": "stop",
            "apiRequestsPerMinute": 60,
            "storefrontFeeBasisPoints": 200,
            "meters": { "workflow_runs": { "perWorkspace": 100, "block": 100, "tokensPerBlock": 20 } },
            "counts": { "dns_zones": 1 },
        }))
    }

    fn starter() -> PlanLimits {
        limits(&json!({
            "includedTokensPerSeat": 200,
            "pastAllowance": "spend",
            "apiRequestsPerMinute": 300,
            "storefrontFeeBasisPoints": 100,
            "meters": {
                "workflow_runs": { "perSeat": 1000, "block": 100, "tokensPerBlock": 20 },
                "sign_requests": null,
            },
            "counts": { "dns_zones": 10, "help_centers": null },
        }))
    }

    #[test]
    fn the_catalogue_lists_keys() {
        assert!(meter_keys().iter().any(|key| key == "workflow_runs"));
        assert!(count_keys().iter().any(|key| key == "dns_zones"));
        assert_eq!(CATALOGUE.past_allowance, ["spend", "stop"]);
    }

    #[test]
    fn a_row_without_limits_states_nothing() {
        let (limits, issues) = PlanLimits::parse(&json!({ "sso": true }));
        assert_eq!(limits, PlanLimits::default());
        assert_eq!(issues, Vec::<String>::new());
    }

    #[test]
    fn a_row_reads_every_field() {
        let starter = starter();
        assert_eq!(starter.included_tokens_per_seat, Some(200));
        assert_eq!(starter.past_allowance, Some(PastAllowance::Spend));
        assert_eq!(starter.api_requests_per_minute, Stated::Limited(300));
        assert_eq!(starter.storefront_fee_basis_points, Some(100));
        assert_eq!(starter.meters["sign_requests"], Stated::Unlimited);
        assert_eq!(
            starter.meters["workflow_runs"],
            Stated::Limited(MeterLimit {
                allowance: MeterAllowance::PerSeat(1000),
                block: 100,
                tokens_per_block: 20,
            })
        );
        assert_eq!(starter.counts["help_centers"], Stated::Unlimited);
    }

    #[test]
    fn a_row_may_limit_the_emails_a_day() {
        assert_eq!(
            limits(&json!({ "emailsPerDay": 40 })).emails_per_day,
            Some(40)
        );
        assert_eq!(limits(&json!({})).emails_per_day, None);
        let (_, issues) = PlanLimits::parse(&json!({ "limits": { "emailsPerDay": null } }));
        assert_eq!(issues, ["emailsPerDay is not a whole number"]);
    }

    #[test]
    fn a_trials_storage_is_the_rows_own() {
        let mut free = free();
        free.trial_file_storage_gb = Some(5);
        let stated = limits(&json!({ "fileStorageGbPerSeat": 250, "trialFileStorageGb": 50 }));
        assert_eq!(stated.resolve(true, &free).trial_file_storage_gb, Some(50));
        let unstated = limits(&json!({ "fileStorageGbPerSeat": 250 }));
        assert_eq!(unstated.resolve(true, &free).trial_file_storage_gb, None);
        assert_eq!(unstated.resolve(false, &free).trial_file_storage_gb, None);
        let (_, issues) = PlanLimits::parse(&json!({ "limits": { "trialFileStorageGb": null } }));
        assert_eq!(issues, ["trialFileStorageGb is not a whole number"]);
    }

    #[test]
    fn what_a_row_states_wrongly_is_unstated_and_the_rest_stays() {
        let (limits, issues) = PlanLimits::parse(&json!({ "limits": {
            "includedTokensPerSeat": -5,
            "pastAllowance": "overdraft",
            "apiRequestsPerMinute": "lots",
            "storefrontFeeBasisPoints": 20_000,
            "meters": {
                "spaceships": { "perSeat": 1, "block": 1, "tokensPerBlock": 1 },
                "emails": { "perSeat": 1, "perWorkspace": 1, "block": 1, "tokensPerBlock": 1 },
                "sign_requests": { "perSeat": 5, "block": 0, "tokensPerBlock": 1 },
                "workflow_runs": { "perSeat": 1000, "block": 100, "tokensPerBlock": 20 },
            },
            "counts": { "dns_zones": 1.5, "help_centers": 3 },
            "colour": "blue",
        }}));
        assert_eq!(issues.len(), 9, "{issues:?}");
        assert_eq!(limits.included_tokens_per_seat, None);
        assert_eq!(limits.past_allowance, None);
        assert_eq!(limits.api_requests_per_minute, Stated::Unstated);
        assert_eq!(limits.storefront_fee_basis_points, None);
        assert_eq!(limits.meters.keys().collect::<Vec<_>>(), ["workflow_runs"]);
        assert_eq!(limits.counts.get("help_centers"), Some(&Stated::Limited(3)));
        assert!(!limits.counts.contains_key("dns_zones"));

        let (_, issues) = PlanLimits::parse(&json!({ "limits": [1, 2] }));
        assert_eq!(issues, ["not an object"]);
    }

    #[test]
    fn a_row_lists_its_apps_or_has_them_all() {
        let row = limits(&json!({ "apps": ["weldmail", "weldcrm"] }));
        assert_eq!(
            row.apps,
            Some(vec!["weldmail".to_owned(), "weldcrm".to_owned()])
        );
        assert_eq!(limits(&json!({})).apps, None);
        // A mistake must not lock a workspace out.
        let (wrong, issues) = PlanLimits::parse(&json!({ "limits": { "apps": "weldmail" } }));
        assert_eq!(wrong.apps, None);
        assert_eq!(issues.len(), 1, "{issues:?}");
    }

    #[test]
    fn a_paid_plan_is_unlimited_where_it_says_nothing() {
        let business = limits(&json!({ "includedTokensPerSeat": 500 }));
        let resolved = business.resolve(true, &free());
        assert_eq!(resolved.included_tokens_per_seat, 500);
        assert_eq!(resolved.past_allowance, PastAllowance::Spend);
        assert_eq!(resolved.api_requests_per_minute, None);
        assert_eq!(resolved.storefront_fee_basis_points, 0);
        assert!(resolved.meters.is_empty());
        assert!(resolved.counts.is_empty());
    }

    #[test]
    fn an_unpaid_plan_takes_free_where_it_says_nothing() {
        let custom =
            limits(&json!({ "apiRequestsPerMinute": null, "counts": { "help_centers": 2 } }));
        let resolved = custom.resolve(false, &free());
        assert_eq!(resolved.included_tokens_per_seat, 100);
        assert_eq!(resolved.past_allowance, PastAllowance::Stop);
        // Its own `null` wins over Free's 60.
        assert_eq!(resolved.api_requests_per_minute, None);
        assert_eq!(resolved.storefront_fee_basis_points, 200);
        assert_eq!(resolved.counts["dns_zones"], 1);
        assert_eq!(resolved.counts["help_centers"], 2);
        assert_eq!(resolved.meters["workflow_runs"].pooled(3), 100);

        let nothing = PlanLimits::default().resolve(false, &PlanLimits::default());
        assert_eq!(nothing.past_allowance, PastAllowance::Stop);
        assert_eq!(nothing.included_tokens_per_seat, 0);
    }

    #[test]
    fn history_follows_the_plan_rule() {
        let free = limits(&json!({ "historyDays": { "audit_log": 7, "chat": 90 } }));
        let row = limits(&json!({ "historyDays": { "audit_log": 90, "versions": null } }));
        let paid = row.resolve(true, &free);
        assert_eq!(
            paid.json(1)["historyDays"],
            json!({ "audit_log": 90 }),
            "what a paid row leaves out shows all"
        );
        let unpaid = row.resolve(false, &free).json(1);
        assert_eq!(
            unpaid["historyDays"],
            json!({ "audit_log": 90, "chat": 90 })
        );
        let (_, issues) = PlanLimits::parse(&json!({ "limits": { "historyDays": { "mail": 7 } } }));
        assert_eq!(issues.len(), 1, "{issues:?}");
    }

    #[test]
    fn per_seat_values_pool_over_the_seats() {
        let json = starter().resolve(true, &free()).json(3);
        assert_eq!(json["seats"], 3);
        assert_eq!(json["includedTokens"], 600);
        assert_eq!(json["pastAllowance"], "spend");
        assert_eq!(json["apiRequestsPerMinute"], 300);
        assert_eq!(json["fileStorageGb"], Value::Null);
        assert_eq!(
            json["meters"],
            json!([{
                "meter": "workflow_runs",
                "perSeat": 1000,
                "perWorkspace": null,
                "allowance": 3000,
                "block": 100,
                "tokensPerBlock": 20,
            }])
        );
        // An unlimited meter or count isn't listed.
        assert_eq!(
            json["counts"],
            json!([{ "count": "dns_zones", "limit": 10 }])
        );
    }

    #[test]
    fn analytics_reads_history_and_the_business_features() {
        let starter = limits(&json!({ "analytics": {
            "historyMonths": 12,
            "reportBuilder": false,
            "scheduledReports": false,
            "exports": false,
        }}));
        let resolved = starter.resolve(true, &free()).analytics;
        assert_eq!(resolved.history_months, Some(12));
        assert!(!resolved.report_builder && !resolved.scheduled_reports && !resolved.exports);
        assert_eq!(
            resolved.json(),
            json!({ "historyMonths": 12, "reportBuilder": false, "scheduledReports": false, "exports": false })
        );

        let business =
            limits(&json!({ "analytics": { "historyMonths": null, "reportBuilder": true } }));
        let resolved = business.resolve(true, &free()).analytics;
        assert_eq!(resolved.history_months, None);
        assert!(resolved.report_builder);
        // A paid row that says nothing has the rest.
        assert!(resolved.scheduled_reports && resolved.exports);
    }

    #[test]
    fn analytics_left_out_follows_the_plan_rule() {
        let paid = PlanLimits::default().resolve(true, &free()).analytics;
        assert_eq!(paid.history_months, None);
        assert!(paid.report_builder && paid.scheduled_reports && paid.exports);

        // Unpaid, and Free says nothing either: 12 months and no features.
        let unpaid = PlanLimits::default()
            .resolve(false, &PlanLimits::default())
            .analytics;
        assert_eq!(unpaid.history_months, Some(UNPAID_ANALYTICS_HISTORY_MONTHS));
        assert!(!unpaid.report_builder && !unpaid.scheduled_reports && !unpaid.exports);

        // Unpaid takes Free's row where its own says nothing.
        let free = limits(&json!({ "analytics": { "historyMonths": 6, "exports": true } }));
        let unpaid = PlanLimits::default().resolve(false, &free).analytics;
        assert_eq!(unpaid.history_months, Some(6));
        assert!(unpaid.exports && !unpaid.report_builder);
    }

    #[test]
    fn analytics_stated_wrongly_is_unstated() {
        let (limits, issues) = PlanLimits::parse(&json!({ "limits": { "analytics": {
            "historyMonths": -1,
            "reportBuilder": "yes",
            "charts": true,
        }}}));
        assert_eq!(issues.len(), 3, "{issues:?}");
        assert_eq!(limits.analytics, AnalyticsLimits::default());
        let (_, issues) = PlanLimits::parse(&json!({ "limits": { "analytics": 12 } }));
        assert_eq!(issues, ["analytics is not an object"]);
    }

    #[test]
    fn seats_pool_over_billed_seats_or_members() {
        assert_eq!(pooled_seats(true, 5, 3), 5);
        assert_eq!(pooled_seats(false, 0, 2), 2);
        assert_eq!(pooled_seats(true, 0, 0), 1);
    }
}
