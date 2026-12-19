//! What can go wrong answering a metric, and the API error each becomes.

use std::fmt;

use http::StatusCode;
use sea_orm::DbErr;
use serde_json::json;
use weldsuite_kit::response::ApiError;

/// A metric or a request for one that couldn't be answered.
#[derive(Debug)]
pub enum AnalyticsError {
    /// `range` is not a preset or a `YYYY-MM-DD..YYYY-MM-DD` range.
    BadRange,
    /// A custom range that ends before it starts or spans too many days.
    RangeTooLong,
    /// The catalogue has no metric with this id.
    UnknownMetric(String),
    /// `POST …/metrics` asked for no metric, or for more than
    /// [`crate::response::MAX_METRICS`].
    MetricCount,
    /// A breakdown limit outside 1 to [`crate::metric::MAX_LIMIT`].
    BadLimit,
    /// The metric can't be grouped this way.
    BadGrouping {
        metric: String,
        group_by: String,
    },
    /// A filter the metric doesn't take, or a value it can't read.
    BadFilter {
        metric: String,
        filter: String,
    },
    /// The plan doesn't include this feature (the builder, schedules,
    /// exports).
    PlanRequired {
        feature: &'static str,
    },
    /// The whole range lies before the history the plan reads.
    BeyondHistory {
        history_months: i64,
    },
    /// The caller may not see this metric.
    Forbidden,
    Database(DbErr),
}

impl AnalyticsError {
    /// The error's code, in the API error and in a metric's own entry of
    /// `POST …/metrics`.
    pub fn code(&self) -> &'static str {
        match self {
            Self::BadRange | Self::RangeTooLong => "BAD_RANGE",
            Self::MetricCount | Self::BadLimit => "BAD_REQUEST",
            Self::UnknownMetric(_) => "UNKNOWN_METRIC",
            Self::BadGrouping { .. } => "BAD_GROUPING",
            Self::BadFilter { .. } => "BAD_FILTER",
            Self::PlanRequired { .. } | Self::BeyondHistory { .. } => "PLAN_REQUIRED",
            Self::Forbidden => "FORBIDDEN",
            Self::Database(_) => "INTERNAL_ERROR",
        }
    }

    /// The API error a route answers with.
    pub fn into_api_error(self) -> ApiError {
        match self {
            Self::BadRange => ApiError::new(
                StatusCode::BAD_REQUEST,
                "BAD_RANGE",
                "range must be a preset such as last_30_days, or YYYY-MM-DD..YYYY-MM-DD",
            ),
            Self::RangeTooLong => ApiError::new(
                StatusCode::BAD_REQUEST,
                "BAD_RANGE",
                "A custom range must start on or before its last day and span at most ten years",
            ),
            Self::MetricCount => ApiError::bad_request("metrics must list from 1 to 25 metrics"),
            Self::BadLimit => ApiError::bad_request("limit must be from 1 to 100"),
            Self::UnknownMetric(id) => ApiError::new(
                StatusCode::BAD_REQUEST,
                "UNKNOWN_METRIC",
                format!("Unknown metric {id}"),
            )
            .with_details(json!({ "metric": id })),
            Self::BadGrouping { metric, group_by } => ApiError::new(
                StatusCode::BAD_REQUEST,
                "BAD_GROUPING",
                format!("Metric {metric} can't be grouped by {group_by}"),
            )
            .with_details(json!({ "metric": metric, "groupBy": group_by })),
            Self::BadFilter { metric, filter } => ApiError::new(
                StatusCode::BAD_REQUEST,
                "BAD_FILTER",
                format!("Metric {metric} has no filter {filter}"),
            )
            .with_details(json!({ "metric": metric, "filter": filter })),
            Self::PlanRequired { feature } => ApiError::new(
                StatusCode::FORBIDDEN,
                "PLAN_REQUIRED",
                "Your plan does not include this analytics feature.",
            )
            .with_details(json!({ "feature": feature })),
            Self::BeyondHistory { history_months } => ApiError::new(
                StatusCode::FORBIDDEN,
                "PLAN_REQUIRED",
                "This range is older than the history your plan includes.",
            )
            .with_details(json!({ "feature": "history", "historyMonths": history_months })),
            Self::Forbidden => ApiError::forbidden(),
            Self::Database(error) => {
                tracing::error!(%error, "analytics: database error");
                ApiError::internal()
            }
        }
    }

    /// The message a metric's own entry carries: the API error's.
    pub fn message(&self) -> String {
        match self {
            Self::Database(_) => "Internal server error".to_owned(),
            other => other.clone_shallow().into_api_error().message().to_owned(),
        }
    }

    /// A copy of the variants that hold no database error.
    fn clone_shallow(&self) -> Self {
        match self {
            Self::BadRange => Self::BadRange,
            Self::RangeTooLong => Self::RangeTooLong,
            Self::MetricCount => Self::MetricCount,
            Self::BadLimit => Self::BadLimit,
            Self::UnknownMetric(id) => Self::UnknownMetric(id.clone()),
            Self::BadGrouping { metric, group_by } => Self::BadGrouping {
                metric: metric.clone(),
                group_by: group_by.clone(),
            },
            Self::BadFilter { metric, filter } => Self::BadFilter {
                metric: metric.clone(),
                filter: filter.clone(),
            },
            Self::PlanRequired { feature } => Self::PlanRequired { feature },
            Self::BeyondHistory { history_months } => Self::BeyondHistory {
                history_months: *history_months,
            },
            Self::Forbidden | Self::Database(_) => Self::Forbidden,
        }
    }
}

impl fmt::Display for AnalyticsError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::Database(error) => write!(f, "database error: {error}"),
            other => f.write_str(&other.message()),
        }
    }
}

impl std::error::Error for AnalyticsError {}

impl From<DbErr> for AnalyticsError {
    fn from(error: DbErr) -> Self {
        Self::Database(error)
    }
}

impl From<AnalyticsError> for ApiError {
    fn from(error: AnalyticsError) -> Self {
        error.into_api_error()
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn errors_become_api_errors() {
        let error = AnalyticsError::UnknownMetric("crm.nope".to_owned()).into_api_error();
        assert_eq!(error.status(), StatusCode::BAD_REQUEST);
        assert_eq!(error.message(), "Unknown metric crm.nope");
        assert_eq!(error.code(), "UNKNOWN_METRIC");
        for error in [
            AnalyticsError::BadRange,
            AnalyticsError::RangeTooLong,
            AnalyticsError::MetricCount,
            AnalyticsError::BadLimit,
            AnalyticsError::BadGrouping {
                metric: "a".to_owned(),
                group_by: "b".to_owned(),
            },
            AnalyticsError::BadFilter {
                metric: "a".to_owned(),
                filter: "b".to_owned(),
            },
            AnalyticsError::Forbidden,
        ] {
            let code = error.code();
            assert_eq!(error.into_api_error().code(), code);
        }
        let error = AnalyticsError::PlanRequired { feature: "exports" }.into_api_error();
        assert_eq!(error.status(), StatusCode::FORBIDDEN);
        assert_eq!(error.code(), "PLAN_REQUIRED");
        assert_eq!(error.details(), Some(&json!({ "feature": "exports" })));
        assert_eq!(
            AnalyticsError::BeyondHistory { history_months: 12 }.code(),
            "PLAN_REQUIRED"
        );
        assert_eq!(
            AnalyticsError::Database(DbErr::Custom("boom".to_owned())).message(),
            "Internal server error"
        );
    }
}
