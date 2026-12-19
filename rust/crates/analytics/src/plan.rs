//! What the workspace's plan allows of analytics (`limits.analytics` in
//! `plans.features`, read by the plan catalogue in `weldsuite-core-domain`).
//!
//! The overviews are on every plan. History beyond the plan's window, the
//! report builder, schedules and exports are on Business and up.

use jiff::ToSpan;
use jiff::civil::Date;
use sea_orm::DbErr;
use weldsuite_db::PgPool;

pub use weldsuite_core_domain::plan_catalogue::AnalyticsAllowances;
use weldsuite_core_domain::plan_catalogue::load_plan_allowances;

use crate::error::AnalyticsError;

/// A feature beyond the overviews.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash)]
pub enum PlanFeature {
    /// Building reports in WeldInsights.
    ReportBuilder,
    /// Reports sent on a schedule.
    ScheduledReports,
    /// CSV and spreadsheet exports.
    Exports,
}

impl PlanFeature {
    /// The key in `limits.analytics` and in a `PLAN_REQUIRED` error's
    /// details (`ANALYTICS_PLAN_FEATURES`).
    pub fn key(self) -> &'static str {
        match self {
            Self::ReportBuilder => "reportBuilder",
            Self::ScheduledReports => "scheduledReports",
            Self::Exports => "exports",
        }
    }
}

/// Whether the plan includes `feature`.
pub fn allows(plan: &AnalyticsAllowances, feature: PlanFeature) -> bool {
    match feature {
        PlanFeature::ReportBuilder => plan.report_builder,
        PlanFeature::ScheduledReports => plan.scheduled_reports,
        PlanFeature::Exports => plan.exports,
    }
}

/// `Ok` when the plan includes `feature`; else the 403 `PLAN_REQUIRED`
/// error that names it.
pub fn require(plan: &AnalyticsAllowances, feature: PlanFeature) -> Result<(), AnalyticsError> {
    if allows(plan, feature) {
        Ok(())
    } else {
        Err(AnalyticsError::PlanRequired {
            feature: feature.key(),
        })
    }
}

/// The first day of history the plan reads, counted back from `today` (in
/// the workspace's zone): twelve months reads from the same day a year ago.
/// `None` reads it all.
pub fn history_start(plan: &AnalyticsAllowances, today: Date) -> Option<Date> {
    let months = plan.history_months?;
    let months = i32::try_from(months.max(0)).unwrap_or(i32::MAX);
    Some(today.checked_sub(months.months()).unwrap_or(Date::MIN))
}

/// The workspace's (`workspaces.id`) analytics allowances, from the master
/// database.
pub async fn load_analytics_plan(
    master: &PgPool,
    workspace_id: &str,
) -> Result<AnalyticsAllowances, DbErr> {
    let (_, allowances) = load_plan_allowances(master, workspace_id).await?;
    Ok(allowances.analytics)
}

#[cfg(test)]
mod tests {
    use jiff::civil::date;

    use super::*;

    fn plan(history_months: Option<i64>, everything: bool) -> AnalyticsAllowances {
        AnalyticsAllowances {
            history_months,
            report_builder: everything,
            scheduled_reports: everything,
            exports: everything,
        }
    }

    #[test]
    fn features_follow_the_plan() {
        let free = plan(Some(12), false);
        let business = plan(None, true);
        for feature in [
            PlanFeature::ReportBuilder,
            PlanFeature::ScheduledReports,
            PlanFeature::Exports,
        ] {
            assert!(allows(&business, feature));
            assert!(require(&business, feature).is_ok());
            let error = require(&free, feature).expect_err("refused");
            assert_eq!(error.code(), "PLAN_REQUIRED");
            let api = error.into_api_error();
            assert_eq!(api.status(), http::StatusCode::FORBIDDEN);
            assert_eq!(
                api.details(),
                Some(&serde_json::json!({ "feature": feature.key() }))
            );
        }
    }

    #[test]
    fn history_counts_back_whole_months() {
        let today = date(2026, 3, 31);
        assert_eq!(
            history_start(&plan(Some(12), false), today),
            Some(date(2025, 3, 31))
        );
        // A month without the day ends on its last day.
        assert_eq!(
            history_start(&plan(Some(1), false), today),
            Some(date(2026, 2, 28))
        );
        assert_eq!(history_start(&plan(Some(0), false), today), Some(today));
        assert_eq!(history_start(&plan(None, true), today), None);
    }
}
