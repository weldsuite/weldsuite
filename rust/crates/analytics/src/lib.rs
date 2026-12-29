//! App analytics (ADR EVT-023, `weldsuite-documentation/plans/app-analytics.md`):
//! the shared ground every app's Analytics overview stands on.
//!
//! A **metric** is one number or series an app can answer
//! (`crm.pipeline_value`, `mail.median_first_reply`). Each app implements its
//! metrics in its domain crate (`rust/crates/<app>-domain/src/analytics/`)
//! on the [`Metric`] trait and lists them in a [`Catalogue`]; its module
//! serves them under its analytics prefix:
//!
//! - `GET /api/<app>-analytics/overview?range=&compare=`: the overview page in
//!   one answer ([`Catalogue::overview`], [`OverviewResponse`]);
//! - `POST /api/<app>-analytics/metrics`: values for a list of metric ids
//!   ([`Catalogue::metrics`], [`MetricsRequest`], [`MetricsResponse`]).
//!
//! The same catalogue serves WeldInsights, the public API (`/v1/analytics`),
//! MCP and WeldAgent, so every surface gives the same answer.
//!
//! The rules every metric follows, which this crate holds once:
//!
//! - **Numbers follow access.** A metric counts only records the caller can
//!   already see in that app: it filters with the same rule as the app's list
//!   endpoints, from the caller's [`AccessScope`].
//! - **Days follow the workspace's time zone** (`workspace_settings.timezone`):
//!   ranges ([`Window`]) and buckets ([`Buckets`]) are cut at local midnight.
//! - **Comparison** is with the previous period of the same length.
//! - **Money** is integer minor units per currency ([`MoneyTotals`]), never a
//!   float.
//! - **History** (metrics with source [`Source::History`]) is cut to the plan's
//!   window ([`plan`]); live metrics read the tenant database when asked.
//! - Metrics run one after another: a tenant pool holds one connection.
//! - Each metric's time is recorded (`weldsuite_analytics_metric_seconds`), so
//!   one that gets slow shows up before people notice.
//!
//! [`tally`] adds up the rows a metric reads: per bucket or per dimension
//! key, with the moments of the tenant tables' UTC `timestamp` columns.
//!
//! [`snapshot`] is what the history's starting snapshot reads: which tenant
//! table holds each entity type's records, and a page of them.
//!
//! [`grouped`] reads a metric grouped in SQL, for tables too large to add up
//! here, and [`labels`] names a breakdown's rows. [`serve`] is what an app's
//! routes and the cross-app surfaces answer with, and [`routes`] is those routes.
//!
//! This crate depends on no module; only shared crates.

pub mod bucket;
pub mod catalogue;
pub mod error;
pub mod grouped;
pub mod labels;
pub mod metric;
pub mod money;
pub mod plan;
pub mod range;
pub mod response;
pub mod routes;
pub mod run;
pub mod scope;
pub mod serve;
pub mod snapshot;
pub mod tally;
pub mod value;
pub mod zone;

pub use bucket::{Bucket, BucketSpan, Buckets};
pub use catalogue::{AnalyticsApp, Catalogue, MetricKind, MetricSpec, Polarity, Source};
pub use error::AnalyticsError;
pub use metric::{Grouping, Metric, MetricAnswer, MetricQuery, OverviewLayout, Row};
pub use money::MoneyTotals;
pub use plan::{AnalyticsAllowances, PlanFeature, load_analytics_plan};
pub use range::{Days, Period, Preset, RangeKey, Window};
pub use response::{
    MetricAsk, MetricResult, MetricsRequest, MetricsResponse, OverviewParams, OverviewResponse,
    RangeInfo, read_body,
};
pub use run::Run;
pub use scope::{AccessScope, RowAccess, Via};
pub use serve::{AppContext, Served};
pub use tally::{
    CountTally, DurationTally, Item, MeanTally, MinutesTally, MoneyTally, Placed, RatioTally, Tally,
};
pub use value::{Change, Direction, MetricValue};
pub use zone::{workspace_time_zone, zone_name};
