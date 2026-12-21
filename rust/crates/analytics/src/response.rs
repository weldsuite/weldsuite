//! The JSON of every app's analytics routes. The TypeScript side is
//! `@weldsuite/app-api-client/schemas/analytics`; both describe the same
//! answers, and the tests here pin the field names.

use std::collections::BTreeMap;

use serde::de::DeserializeOwned;
use serde::{Deserialize, Serialize};
use serde_json::Value;

use crate::bucket::Bucket;
use crate::error::AnalyticsError;
use crate::metric::{DEFAULT_LIMIT, MAX_LIMIT};
use crate::range::Window;
use crate::value::{Change, MetricValue};
use crate::zone::zone_name;

/// The most metrics one `POST …/metrics` asks for.
pub const MAX_METRICS: usize = 25;

/// Two days, `YYYY-MM-DD`, both included.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct DaysInfo {
    pub from: String,
    pub to: String,
}

/// The days an answer covers (`analyticsRangeSchema`).
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RangeInfo {
    /// The preset, or `custom`.
    pub key: &'static str,
    pub from: String,
    pub to: String,
    pub time_zone: String,
    pub bucket: Bucket,
    pub previous: Option<DaysInfo>,
    pub limited: bool,
}

impl RangeInfo {
    pub fn of(window: &Window) -> Self {
        let (from, to) = window.current.days.iso();
        Self {
            key: window.range.key(),
            from,
            to,
            time_zone: zone_name(&window.zone).to_owned(),
            bucket: window.bucket,
            previous: window.previous.map(|previous| {
                let (from, to) = previous.days.iso();
                DaysInfo { from, to }
            }),
            limited: window.limited,
        }
    }
}

/// A number with its comparison (`analyticsKpiSchema`).
#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct Kpi {
    pub metric: &'static str,
    pub value: MetricValue,
    pub previous: Option<MetricValue>,
    pub change: Option<Change>,
}

/// One bucket of a series (`analyticsPointSchema`).
#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct Point {
    pub start: String,
    pub value: MetricValue,
}

/// A metric over time (`analyticsSeriesSchema`).
#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct Series {
    pub metric: &'static str,
    pub bucket: Bucket,
    pub points: Vec<Point>,
    /// The compared period's points, bucket by bucket.
    pub previous: Option<Vec<Point>>,
}

/// One group of a breakdown (`analyticsRowSchema`).
#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct BreakdownRow {
    pub key: String,
    pub label: String,
    pub value: MetricValue,
    pub previous: Option<MetricValue>,
}

/// A metric per value of a dimension (`analyticsBreakdownSchema`).
#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct Breakdown {
    pub metric: &'static str,
    pub dimension: String,
    pub rows: Vec<BreakdownRow>,
    pub other: Option<MetricValue>,
}

/// `GET /api/<app>-analytics/overview` (`analyticsOverviewSchema`).
#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct OverviewResponse {
    /// The permission app code (`weldcrm`).
    pub app: &'static str,
    /// When the numbers were read, RFC 3339.
    pub as_of: String,
    pub range: RangeInfo,
    /// The catalogue entries the answer uses.
    pub metrics: Value,
    pub kpis: Vec<Kpi>,
    pub series: Vec<Series>,
    pub breakdowns: Vec<Breakdown>,
}

/// The query of `GET …/overview`: `?range=last_30_days&compare=false`.
#[derive(Debug, Clone, Default, PartialEq, Eq, Deserialize)]
pub struct OverviewParams {
    pub range: Option<String>,
    pub compare: Option<String>,
}

impl OverviewParams {
    /// Compare unless `compare` is `false` or `0`.
    pub fn compare(&self) -> bool {
        !matches!(self.compare.as_deref().map(str::trim), Some("false" | "0"))
    }
}

/// One metric asked of `POST …/metrics` (`analyticsMetricQuerySchema`).
#[derive(Debug, Clone, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MetricAsk {
    pub id: String,
    /// A bucket for a series, a dimension for a breakdown.
    #[serde(default)]
    pub group_by: Option<String>,
    #[serde(default)]
    pub limit: Option<i64>,
    #[serde(default)]
    pub filters: BTreeMap<String, String>,
}

impl MetricAsk {
    /// The total of `id`, ungrouped and unfiltered.
    pub fn total(id: impl Into<String>) -> Self {
        Self {
            id: id.into(),
            group_by: None,
            limit: None,
            filters: BTreeMap::new(),
        }
    }

    /// The breakdown limit, checked: 10 when left out.
    pub fn limit(&self) -> Result<usize, AnalyticsError> {
        match self.limit {
            None => Ok(DEFAULT_LIMIT),
            Some(limit) => usize::try_from(limit)
                .ok()
                .filter(|limit| (1..=MAX_LIMIT).contains(limit))
                .ok_or(AnalyticsError::BadLimit),
        }
    }
}

/// A route's JSON body as `T`, read the way the kit reads every route's body:
/// into an untyped JSON tree first, so the raw bytes (which axum's body limit
/// caps) never go through typed or polymorphic deserialization, then `T` from
/// that tree. A body that isn't JSON is an error, whatever its content type.
pub fn read_body<T: DeserializeOwned>(body: &[u8]) -> Result<T, serde_json::Error> {
    let tree = weldsuite_kit::validation::json_body(Some("application/json"), body)
        .map_err(|_| <serde_json::Error as serde::de::Error>::custom("malformed JSON"))?;
    serde_json::from_value(tree)
}

/// The body of `POST /api/<app>-analytics/metrics`
/// (`analyticsMetricsRequestSchema`).
#[derive(Debug, Clone, PartialEq, Eq, Deserialize)]
pub struct MetricsRequest {
    #[serde(default)]
    pub range: Option<String>,
    #[serde(default)]
    pub compare: Option<bool>,
    /// Also the catalogue's headline metrics, as totals, before `metrics`:
    /// what WeldInsights shows of the app, without naming its metric ids.
    #[serde(default)]
    pub headlines: bool,
    #[serde(default)]
    pub metrics: Vec<MetricAsk>,
}

impl MetricsRequest {
    /// Compare unless told not to.
    pub fn compare(&self) -> bool {
        self.compare.unwrap_or(true)
    }

    /// Up to [`MAX_METRICS`] metrics, and at least one or the headlines. A
    /// metric's own mistakes (an unknown id, a grouping or filter it doesn't
    /// take) are answered in its own entry, so one bad entry doesn't lose the
    /// others.
    pub fn check(&self) -> Result<(), AnalyticsError> {
        if (self.metrics.is_empty() && !self.headlines) || self.metrics.len() > MAX_METRICS {
            return Err(AnalyticsError::MetricCount);
        }
        Ok(())
    }

    /// The metrics to answer, in order: the `headlines` asked for (each as a
    /// total, unless `metrics` lists it too), then `metrics`.
    pub fn asks<'a>(&self, headlines: impl IntoIterator<Item = &'a str>) -> Vec<MetricAsk> {
        let mut asks = Vec::with_capacity(self.metrics.len() + 4);
        if self.headlines {
            for id in headlines {
                if !self.metrics.iter().any(|ask| ask.id == id) {
                    asks.push(MetricAsk::total(id));
                }
            }
        }
        asks.extend(self.metrics.iter().cloned());
        asks
    }
}

/// A metric's own failure in `POST …/metrics`.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct ResultError {
    pub code: &'static str,
    pub message: String,
}

impl From<&AnalyticsError> for ResultError {
    fn from(error: &AnalyticsError) -> Self {
        Self {
            code: error.code(),
            message: error.message(),
        }
    }
}

/// One metric's answer (`analyticsMetricResultSchema`).
#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct MetricResult {
    pub id: String,
    pub value: Option<MetricValue>,
    pub previous: Option<MetricValue>,
    pub change: Option<Change>,
    pub series: Option<Series>,
    pub breakdown: Option<Breakdown>,
    pub error: Option<ResultError>,
}

impl MetricResult {
    /// The entry of a metric that failed.
    pub fn failed(id: impl Into<String>, error: &AnalyticsError) -> Self {
        Self {
            id: id.into(),
            value: None,
            previous: None,
            change: None,
            series: None,
            breakdown: None,
            error: Some(error.into()),
        }
    }
}

/// `POST /api/<app>-analytics/metrics` (`analyticsMetricsResponseSchema`).
#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct MetricsResponse {
    pub app: &'static str,
    pub as_of: String,
    pub range: RangeInfo,
    /// The catalogue entries of the metrics answered.
    pub metrics: Value,
    pub results: Vec<MetricResult>,
}

#[cfg(test)]
mod tests {
    use jiff::Timestamp;
    use jiff::tz::TimeZone;
    use serde_json::json;

    use super::*;
    use crate::range::RangeKey;

    #[test]
    fn the_range_names_its_days_zone_and_comparison() {
        let now: Timestamp = "2026-03-15T10:00:00Z".parse().expect("a moment");
        let zone = TimeZone::get("Europe/Amsterdam").expect("a zone");
        let window = Window::resolve(RangeKey::default(), zone, now, None, true);
        assert_eq!(
            serde_json::to_value(RangeInfo::of(&window)).expect("json"),
            json!({
                "key": "last_30_days",
                "from": "2026-02-14",
                "to": "2026-03-15",
                "timeZone": "Europe/Amsterdam",
                "bucket": "day",
                "previous": { "from": "2026-01-15", "to": "2026-02-13" },
                "limited": false,
            })
        );
        let window = Window::resolve(RangeKey::default(), TimeZone::UTC, now, None, false);
        let range = serde_json::to_value(RangeInfo::of(&window)).expect("json");
        assert_eq!(
            (range["timeZone"].clone(), range["previous"].clone()),
            (json!("UTC"), Value::Null)
        );
    }

    #[test]
    fn requests_read_camel_case_and_check_their_size() {
        let request: MetricsRequest = serde_json::from_value(json!({
            "range": "2026-01-01..2026-01-31",
            "metrics": [
                { "id": "crm.deals_won", "groupBy": "week" },
                { "id": "crm.won_value", "groupBy": "owner", "limit": 5, "filters": { "pipelineId": "pl_1" } },
            ],
        }))
        .expect("a request");
        assert!(request.compare());
        assert!(request.check().is_ok());
        assert_eq!(request.metrics[0].group_by.as_deref(), Some("week"));
        assert_eq!(request.metrics[0].limit().expect("default"), DEFAULT_LIMIT);
        assert_eq!(request.metrics[1].limit().expect("asked"), 5);
        assert_eq!(
            request.metrics[1]
                .filters
                .get("pipelineId")
                .map(String::as_str),
            Some("pl_1")
        );

        let empty: MetricsRequest =
            serde_json::from_value(json!({ "metrics": [] })).expect("a request");
        assert_eq!(empty.check().expect_err("refused").code(), "BAD_REQUEST");
        let nothing: MetricsRequest = serde_json::from_value(json!({})).expect("a request");
        assert!(nothing.check().is_err());

        // WeldInsights asks for the headlines without naming them; one
        // listed too keeps its own grouping and comes once.
        let headlines: MetricsRequest = serde_json::from_value(json!({
            "headlines": true,
            "metrics": [{ "id": "crm.won_value", "groupBy": "owner" }],
        }))
        .expect("a request");
        assert!(headlines.check().is_ok());
        let asks = headlines.asks(["crm.deals_won", "crm.won_value"]);
        let ids: Vec<&str> = asks.iter().map(|ask| ask.id.as_str()).collect();
        assert_eq!(ids, ["crm.deals_won", "crm.won_value"]);
        assert_eq!(asks[0], MetricAsk::total("crm.deals_won"));
        assert_eq!(asks[1].group_by.as_deref(), Some("owner"));
        let only: MetricsRequest =
            serde_json::from_value(json!({ "headlines": true })).expect("a request");
        assert!(only.check().is_ok());
        assert_eq!(only.asks(["crm.deals_won"]).len(), 1);
        // Headlines not asked for: none added.
        assert_eq!(request.asks(["crm.deals_won"]).len(), 2);
        for limit in [0, 101, -1] {
            let ask: MetricAsk =
                serde_json::from_value(json!({ "id": "a", "limit": limit })).expect("an ask");
            assert!(ask.limit().is_err());
        }
        let params = OverviewParams {
            range: None,
            compare: Some("false".to_owned()),
        };
        assert!(!params.compare());
        assert!(OverviewParams::default().compare());
    }

    #[test]
    fn a_failed_metric_carries_its_error() {
        let result = MetricResult::failed(
            "crm.nope",
            &AnalyticsError::UnknownMetric("crm.nope".to_owned()),
        );
        assert_eq!(
            serde_json::to_value(result).expect("json"),
            json!({
                "id": "crm.nope",
                "value": null,
                "previous": null,
                "change": null,
                "series": null,
                "breakdown": null,
                "error": { "code": "UNKNOWN_METRIC", "message": "Unknown metric crm.nope" },
            })
        );
    }

    #[test]
    fn a_body_is_read_as_a_tree_then_as_the_request() {
        let request: MetricsRequest =
            read_body(br#"{"range":"30d","metrics":[{"id":"crm.deals_won","limit":5}]}"#)
                .expect("a request");
        assert_eq!(request.range.as_deref(), Some("30d"));
        assert_eq!(request.metrics.len(), 1);
        // `{}` reads, and so does `[]` (serde reads a struct from a list
        // too); `check` is what refuses them.
        for nothing in [&b"{}"[..], b"[]"] {
            let nothing: MetricsRequest = read_body(nothing).expect("a request");
            assert!(nothing.check().is_err());
        }
        for bad in [
            &b""[..],
            b"{",
            b"not json",
            br#"{"metrics":"crm.deals_won"}"#,
        ] {
            assert!(read_body::<MetricsRequest>(bad).is_err(), "{bad:?}");
        }
        let malformed = read_body::<MetricsRequest>(b"{").expect_err("refused");
        assert_eq!(malformed.to_string(), "malformed JSON");
    }
}
