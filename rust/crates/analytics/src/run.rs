//! Answering a catalogue's routes: the overview page and a list of metrics.
//!
//! Metrics run one after another, each for the range and then for the
//! previous period. A tenant pool holds one connection
//! (`TENANT_POOL_MAX_CONNECTIONS`), so running them at once would only queue
//! them behind each other and risk the pool's acquire timeout.

use std::collections::BTreeMap;
use std::future::Future;
use std::time::{Duration, Instant};

use crate::bucket::{Bucket, Buckets};
use crate::catalogue::{Catalogue, CatalogueError, MetricSpec, Source};
use crate::error::AnalyticsError;
use crate::metric::{
    DEFAULT_LIMIT, Grouping, MAX_LIMIT, Metric, MetricAnswer, MetricQuery, OverviewLayout, Row,
};
use crate::plan::{AnalyticsAllowances, history_start};
use crate::range::Window;
use crate::response::{
    Breakdown, BreakdownRow, Kpi, MetricAsk, MetricResult, MetricsRequest, MetricsResponse,
    OverviewResponse, Point, RangeInfo, Series,
};
use crate::scope::AccessScope;
use crate::value::{Change, MetricValue};

/// The histogram of each metric's time, by metric and surface.
pub const METRIC_SECONDS: &str = "weldsuite_analytics_metric_seconds";
/// A metric slower than this is logged.
pub const SLOW_METRIC: Duration = Duration::from_secs(2);

/// One request to a catalogue: what its metrics read with, who asks, over
/// which window, on which plan.
#[derive(Debug, Clone, Copy)]
pub struct Run<'a, Ctx: ?Sized> {
    pub ctx: &'a Ctx,
    pub scope: &'a AccessScope,
    /// The range resolved in the workspace's zone
    /// ([`Window::resolve`]).
    pub window: &'a Window,
    pub plan: &'a AnalyticsAllowances,
}

/// A metric computed for one request.
struct Computed {
    spec: &'static MetricSpec,
    current: MetricAnswer,
    previous: Option<MetricAnswer>,
    buckets: Option<(Buckets, Option<Buckets>)>,
}

/// The bucket a series of `spec` uses when `wanted` is asked: it, else the
/// next coarser one it takes, else its coarsest.
fn series_bucket(spec: &MetricSpec, wanted: Bucket) -> Option<Bucket> {
    let mut taken: Vec<Bucket> = spec.buckets.to_vec();
    taken.sort_unstable();
    taken
        .iter()
        .copied()
        .find(|bucket| *bucket >= wanted)
        .or_else(|| taken.last().copied())
}

/// The answer of a caller who sees none of the app's records.
fn nothing(spec: &MetricSpec, grouping: &Grouping, buckets: Option<&Buckets>) -> MetricAnswer {
    let empty = MetricValue::empty(spec.kind);
    match grouping {
        Grouping::Total => MetricAnswer::total(empty),
        Grouping::Bucket(_) => {
            let points = vec![empty.clone(); buckets.map_or(0, Buckets::len)];
            MetricAnswer::series(empty, points)
        }
        Grouping::Dimension(_) => MetricAnswer::breakdown(empty, Vec::new(), 0),
    }
}

/// A computed metric, or `None` for one the caller may not see.
fn visible(computed: Result<Computed, AnalyticsError>) -> Result<Option<Computed>, AnalyticsError> {
    match computed {
        Ok(computed) => Ok(Some(computed)),
        Err(AnalyticsError::Forbidden) => Ok(None),
        Err(error) => Err(error),
    }
}

/// Times a metric, records it and logs it when slow or failed.
async fn timed(
    spec: &'static MetricSpec,
    scope: &AccessScope,
    previous: bool,
    work: impl Future<Output = Result<MetricAnswer, AnalyticsError>>,
) -> Result<MetricAnswer, AnalyticsError> {
    let started = Instant::now();
    let result = work.await;
    let elapsed = started.elapsed();
    metrics::histogram!(METRIC_SECONDS, "metric" => spec.id, "via" => scope.via.as_str())
        .record(elapsed.as_secs_f64());
    if elapsed >= SLOW_METRIC {
        tracing::warn!(
            metric = spec.id,
            via = scope.via.as_str(),
            previous,
            seconds = elapsed.as_secs_f64(),
            "analytics: slow metric"
        );
    }
    if let Err(AnalyticsError::Database(error)) = &result {
        tracing::error!(metric = spec.id, previous, %error, "analytics: metric failed");
    }
    result
}

/// `points` keyed by `buckets`; a missing value is empty, an extra one
/// dropped.
fn points(spec: &MetricSpec, buckets: &Buckets, values: Option<Vec<MetricValue>>) -> Vec<Point> {
    let mut values = values.unwrap_or_default().into_iter();
    buckets
        .spans()
        .iter()
        .map(|span| Point {
            start: span.key.clone(),
            value: values
                .next()
                .unwrap_or_else(|| MetricValue::empty(spec.kind)),
        })
        .collect()
}

impl Computed {
    fn kpi(&self) -> Kpi {
        let previous = self.previous.as_ref().map(|answer| answer.total.clone());
        Kpi {
            metric: self.spec.id,
            change: previous.as_ref().and_then(|previous| {
                Change::between(&self.current.total, previous, self.spec.polarity)
            }),
            value: self.current.total.clone(),
            previous,
        }
    }

    fn series(&self) -> Option<Series> {
        let (buckets, previous_buckets) = self.buckets.as_ref()?;
        Some(Series {
            metric: self.spec.id,
            bucket: buckets.bucket(),
            points: points(self.spec, buckets, self.current.series.clone()),
            previous: previous_buckets
                .as_ref()
                .zip(self.previous.as_ref())
                .map(|(buckets, answer)| points(self.spec, buckets, answer.series.clone())),
        })
    }

    fn breakdown(&self, dimension: &str) -> Breakdown {
        let previous_rows: Option<BTreeMap<&str, &Row>> = self.previous.as_ref().map(|answer| {
            answer
                .rows
                .iter()
                .flatten()
                .map(|row| (row.key.as_str(), row))
                .collect()
        });
        // A group missing from a complete previous breakdown had nothing; from
        // a cut one it may have been past the limit, so it is unknown.
        let previous_complete = self
            .previous
            .as_ref()
            .is_some_and(|answer| answer.other.is_none());
        let rows = self
            .current
            .rows
            .iter()
            .flatten()
            .map(|row| BreakdownRow {
                key: row.key.clone(),
                label: row.label.clone(),
                value: row.value.clone(),
                previous: previous_rows.as_ref().and_then(|rows| {
                    match rows.get(row.key.as_str()) {
                        Some(previous) => Some(previous.value.clone()),
                        None => previous_complete.then(|| MetricValue::empty(self.spec.kind)),
                    }
                }),
            })
            .collect();
        Breakdown {
            metric: self.spec.id,
            dimension: dimension.to_owned(),
            rows,
            other: self.current.other.clone(),
        }
    }
}

impl<Ctx: ?Sized + Sync> Catalogue<Ctx> {
    /// What is wrong with an overview layout for this catalogue: unknown
    /// metrics, a chart of a metric without buckets, a breakdown by a
    /// dimension it doesn't take, a limit out of range. A test of each app
    /// calls it.
    pub fn check_layout(&self, layout: &OverviewLayout) -> Result<(), CatalogueError> {
        let mut issues = Vec::new();
        let spec = |id: &str| self.get(id).map(Metric::spec);
        let used = layout
            .kpis
            .iter()
            .chain(layout.series)
            .chain(layout.breakdowns.iter().map(|(id, _)| id));
        for id in used {
            let issue = format!("{id}: not in the catalogue");
            if spec(id).is_none() && !issues.contains(&issue) {
                issues.push(issue);
            }
        }
        for id in layout.series {
            if spec(id).is_some_and(|spec| spec.buckets.is_empty()) {
                issues.push(format!("{id}: charted, but it takes no bucket"));
            }
        }
        for (id, dimension) in layout.breakdowns {
            if spec(id).is_some_and(|spec| !spec.takes_dimension(dimension)) {
                issues.push(format!(
                    "{id}: broken down by {dimension}, which it doesn't take"
                ));
            }
        }
        if !(1..=MAX_LIMIT).contains(&layout.breakdown_limit) {
            issues.push(format!(
                "breakdown limit {} is not from 1 to {MAX_LIMIT}",
                layout.breakdown_limit
            ));
        }
        if issues.is_empty() {
            Ok(())
        } else {
            Err(CatalogueError(issues))
        }
    }

    /// One metric for the request, current and previous period.
    async fn compute(
        &self,
        run: &Run<'_, Ctx>,
        metric: &dyn Metric<Ctx>,
        grouping: &Grouping,
        limit: usize,
        filters: &BTreeMap<String, String>,
    ) -> Result<Computed, AnalyticsError> {
        let spec = metric.spec();
        if let Some(filter) = filters.keys().find(|key| !spec.takes_filter(key)) {
            return Err(AnalyticsError::BadFilter {
                metric: spec.id.to_owned(),
                filter: filter.clone(),
            });
        }
        let window = match spec.source {
            Source::Live => run.window.clone(),
            Source::History => run.window.within_history(
                history_start(run.plan, run.window.today),
                run.plan.history_months,
            )?,
        };
        let previous_period = window.previous.filter(|_| spec.compare);
        let buckets = match grouping {
            Grouping::Bucket(bucket) => {
                let current = Buckets::new(*bucket, &window.current, &window.zone);
                let previous = previous_period
                    .map(|period| Buckets::new(current.bucket(), &period, &window.zone));
                Some((current, previous))
            }
            _ => None,
        };
        let current_buckets = buckets.as_ref().map(|(current, _)| current);
        let previous_buckets = buckets.as_ref().and_then(|(_, previous)| previous.as_ref());
        let current_query = MetricQuery {
            scope: run.scope,
            period: &window.current,
            zone: &window.zone,
            now: window.now,
            grouping,
            buckets: current_buckets,
            limit,
            filters,
            previous: false,
        };
        let previous_query = previous_period.as_ref().map(|period| MetricQuery {
            period,
            buckets: previous_buckets,
            previous: true,
            ..current_query
        });
        let (current, previous) = if run.scope.sees_nothing() {
            (
                nothing(spec, grouping, current_buckets),
                previous_query.map(|_| nothing(spec, grouping, previous_buckets)),
            )
        } else {
            let current = timed(
                spec,
                run.scope,
                false,
                metric.compute(run.ctx, &current_query),
            )
            .await?;
            let previous = match &previous_query {
                Some(query) => {
                    Some(timed(spec, run.scope, true, metric.compute(run.ctx, query)).await?)
                }
                None => None,
            };
            (current, previous)
        };
        Ok(Computed {
            spec,
            current,
            previous,
            buckets,
        })
    }

    fn metric(&self, id: &str) -> Result<&dyn Metric<Ctx>, AnalyticsError> {
        self.get(id)
            .ok_or_else(|| AnalyticsError::UnknownMetric(id.to_owned()))
    }

    /// `GET …/overview`: the app's overview page in one answer. A metric
    /// that fails fails the answer; one the caller may not see
    /// ([`AnalyticsError::Forbidden`]) is left out of it.
    pub async fn overview(
        &self,
        run: &Run<'_, Ctx>,
        layout: &OverviewLayout,
    ) -> Result<OverviewResponse, AnalyticsError> {
        self.filtered_overview(run, layout, &BTreeMap::new()).await
    }

    /// [`Catalogue::overview`] with every number narrowed by `filters`
    /// (`ownerId`). Each metric of the layout must take each filter, so no
    /// number of the page stays unfiltered unnoticed.
    pub async fn filtered_overview(
        &self,
        run: &Run<'_, Ctx>,
        layout: &OverviewLayout,
        filters: &BTreeMap<String, String>,
    ) -> Result<OverviewResponse, AnalyticsError> {
        let mut charted: BTreeMap<&str, Computed> = BTreeMap::new();
        let mut series = Vec::with_capacity(layout.series.len());
        for id in layout.series {
            let metric = self.metric(id)?;
            let bucket = series_bucket(metric.spec(), run.window.bucket).ok_or_else(|| {
                AnalyticsError::BadGrouping {
                    metric: (*id).to_owned(),
                    group_by: run.window.bucket.as_str().to_owned(),
                }
            })?;
            let Some(computed) = visible(
                self.compute(
                    run,
                    metric,
                    &Grouping::Bucket(bucket),
                    DEFAULT_LIMIT,
                    filters,
                )
                .await,
            )?
            else {
                continue;
            };
            series.extend(computed.series());
            charted.insert(*id, computed);
        }
        let mut kpis = Vec::with_capacity(layout.kpis.len());
        for id in layout.kpis {
            // A charted metric's total is already known.
            if let Some(computed) = charted.get(id) {
                kpis.push(computed.kpi());
                continue;
            }
            let computed = visible(
                self.compute(
                    run,
                    self.metric(id)?,
                    &Grouping::Total,
                    DEFAULT_LIMIT,
                    filters,
                )
                .await,
            )?;
            kpis.extend(computed.map(|computed| computed.kpi()));
        }
        let mut breakdowns = Vec::with_capacity(layout.breakdowns.len());
        for (id, dimension) in layout.breakdowns {
            let computed = visible(
                self.compute(
                    run,
                    self.metric(id)?,
                    &Grouping::Dimension((*dimension).to_owned()),
                    layout.breakdown_limit.clamp(1, MAX_LIMIT),
                    filters,
                )
                .await,
            )?;
            breakdowns.extend(computed.map(|computed| computed.breakdown(dimension)));
        }
        let used: Vec<&str> = kpis
            .iter()
            .map(|kpi| kpi.metric)
            .chain(series.iter().map(|series: &Series| series.metric))
            .chain(breakdowns.iter().map(|breakdown| breakdown.metric))
            .collect();
        Ok(OverviewResponse {
            app: self.app().code,
            as_of: run.window.now.to_string(),
            range: RangeInfo::of(run.window),
            metrics: self.json_of(used),
            kpis,
            series,
            breakdowns,
        })
    }

    /// One entry of `POST …/metrics`.
    async fn answer(
        &self,
        run: &Run<'_, Ctx>,
        ask: &MetricAsk,
    ) -> Result<MetricResult, AnalyticsError> {
        let metric = self.metric(&ask.id)?;
        let grouping = Grouping::parse(metric.spec(), ask.group_by.as_deref())?;
        let limit = ask.limit()?;
        let computed = self
            .compute(run, metric, &grouping, limit, &ask.filters)
            .await?;
        let kpi = computed.kpi();
        Ok(MetricResult {
            id: ask.id.clone(),
            value: Some(kpi.value),
            previous: kpi.previous,
            change: kpi.change,
            series: computed.series(),
            breakdown: match &grouping {
                Grouping::Dimension(dimension) => Some(computed.breakdown(dimension)),
                _ => None,
            },
            error: None,
        })
    }

    /// `POST …/metrics`: each metric asked, with its own error when it
    /// fails, so one bad entry doesn't lose the others. A headline the
    /// caller may not see is left out: they never named it.
    pub async fn metrics(
        &self,
        run: &Run<'_, Ctx>,
        request: &MetricsRequest,
    ) -> Result<MetricsResponse, AnalyticsError> {
        request.check()?;
        let asks = request.asks(self.headlines().map(|spec| spec.id));
        let named = |id: &str| request.metrics.iter().any(|ask| ask.id == id);
        let mut results = Vec::with_capacity(asks.len());
        for ask in &asks {
            match self.answer(run, ask).await {
                Ok(result) => results.push(result),
                Err(AnalyticsError::Forbidden) if !named(&ask.id) => {}
                Err(error) => results.push(MetricResult::failed(ask.id.clone(), &error)),
            }
        }
        Ok(MetricsResponse {
            app: self.app().code,
            as_of: run.window.now.to_string(),
            range: RangeInfo::of(run.window),
            metrics: self.json_of(results.iter().map(|result| result.id.as_str())),
            results,
        })
    }
}

#[cfg(test)]
mod tests {
    use std::sync::Mutex;

    use async_trait::async_trait;
    use jiff::Timestamp;
    use jiff::tz::TimeZone;
    use serde_json::{Value, json};

    use super::*;
    use crate::catalogue::{AnalyticsApp, Polarity};
    use crate::money::MoneyTotals;
    use crate::range::RangeKey;
    use crate::scope::{RowAccess, Via};

    /// What the fake metrics read: deals as (owner, day index from the
    /// range's start, value in cents), and a log of the periods asked.
    struct Deals {
        asked: Mutex<Vec<(String, String, bool)>>,
    }

    struct Won;
    struct WonValue;
    struct Broken;

    static WON: MetricSpec = MetricSpec {
        headline: true,
        dimensions: &["owner"],
        ..MetricSpec::count("crm.deals_won", "crm.dealsWon", "Deals marked won.")
    };
    static VALUE: MetricSpec = MetricSpec {
        kind: crate::catalogue::MetricKind::Money,
        filters: &["pipelineId"],
        compare: false,
        ..MetricSpec::count("crm.won_value", "crm.wonValue", "The value of deals won.")
    };
    static BROKEN: MetricSpec = MetricSpec {
        polarity: Polarity::Neutral,
        source: Source::History,
        ..MetricSpec::count("crm.broken", "crm.broken", "Always fails.")
    };

    impl Deals {
        fn log(&self, query: &MetricQuery<'_>, id: &str) {
            self.asked.lock().expect("a lock").push((
                id.to_owned(),
                query.period.days.from.to_string(),
                query.previous,
            ));
        }
    }

    #[async_trait]
    impl Metric<Deals> for Won {
        fn spec(&self) -> &'static MetricSpec {
            &WON
        }

        async fn compute(
            &self,
            ctx: &Deals,
            query: &MetricQuery<'_>,
        ) -> Result<MetricAnswer, AnalyticsError> {
            ctx.log(query, WON.id);
            let total = if query.previous { 4 } else { 6 };
            Ok(match query.grouping {
                Grouping::Total => MetricAnswer::total(MetricValue::count(total)),
                Grouping::Bucket(_) => {
                    let buckets = query.buckets.expect("buckets");
                    let mut points = vec![MetricValue::count(0); buckets.len()];
                    points[0] = MetricValue::count(total);
                    MetricAnswer::summed_series(WON.kind, points)
                }
                Grouping::Dimension(_) => {
                    let rows = if query.previous {
                        vec![Row::new("usr_a", "Ann", MetricValue::count(4))]
                    } else {
                        vec![
                            Row::new("usr_a", "Ann", MetricValue::count(2)),
                            Row::new("usr_b", "Bob", MetricValue::count(3)),
                            Row::new("usr_c", "Cas", MetricValue::count(1)),
                        ]
                    };
                    MetricAnswer::breakdown(MetricValue::count(total), rows, query.limit)
                }
            })
        }
    }

    #[async_trait]
    impl Metric<Deals> for WonValue {
        fn spec(&self) -> &'static MetricSpec {
            &VALUE
        }

        async fn compute(
            &self,
            ctx: &Deals,
            query: &MetricQuery<'_>,
        ) -> Result<MetricAnswer, AnalyticsError> {
            ctx.log(query, VALUE.id);
            let minor = if query.filter("pipelineId") == Some("pl_1") {
                100
            } else {
                250
            };
            Ok(MetricAnswer::total(MetricValue::money(
                MoneyTotals::single("EUR", minor),
            )))
        }
    }

    #[async_trait]
    impl Metric<Deals> for Broken {
        fn spec(&self) -> &'static MetricSpec {
            &BROKEN
        }

        async fn compute(
            &self,
            _: &Deals,
            _: &MetricQuery<'_>,
        ) -> Result<MetricAnswer, AnalyticsError> {
            Err(AnalyticsError::Database(sea_orm::DbErr::Custom(
                "boom".to_owned(),
            )))
        }
    }

    const LAYOUT: OverviewLayout = OverviewLayout {
        kpis: &["crm.deals_won", "crm.won_value"],
        series: &["crm.deals_won"],
        breakdowns: &[("crm.deals_won", "owner")],
        breakdown_limit: 2,
    };

    fn catalogue() -> Catalogue<Deals> {
        Catalogue::new(
            AnalyticsApp::new("weldcrm", "crm"),
            vec![Box::new(Won), Box::new(WonValue), Box::new(Broken)],
        )
        .expect("a catalogue")
    }

    fn window_of(range: &str) -> Window {
        let now: Timestamp = "2026-03-15T10:00:00Z".parse().expect("a moment");
        let zone = TimeZone::get("Europe/Amsterdam").expect("a zone");
        Window::resolve(
            RangeKey::parse(Some(range)).expect("a range"),
            zone,
            now,
            None,
            true,
        )
    }

    fn plan(history_months: Option<i64>) -> AnalyticsAllowances {
        AnalyticsAllowances {
            history_months,
            report_builder: false,
            scheduled_reports: false,
            exports: false,
        }
    }

    fn scope(rows: RowAccess) -> AccessScope {
        AccessScope::new("ws_1", Some("usr_a".to_owned()), Via::Platform, rows)
    }

    fn block_on<F: Future>(future: F) -> F::Output {
        tokio::runtime::Builder::new_current_thread()
            .build()
            .expect("a runtime")
            .block_on(future)
    }

    #[test]
    fn the_overview_answers_its_layout_and_compares() {
        let catalogue = catalogue();
        assert!(catalogue.check_layout(&LAYOUT).is_ok());
        let deals = Deals {
            asked: Mutex::new(Vec::new()),
        };
        let window = window_of("last_7_days");
        let scope = scope(RowAccess::All);
        let plan = plan(None);
        let run = Run {
            ctx: &deals,
            scope: &scope,
            window: &window,
            plan: &plan,
        };
        let overview = block_on(catalogue.overview(&run, &LAYOUT)).expect("an overview");
        let json = serde_json::to_value(&overview).expect("json");

        assert_eq!(json["app"], "weldcrm");
        assert_eq!(json["range"]["from"], "2026-03-09");
        assert_eq!(
            json["range"]["previous"],
            json!({ "from": "2026-03-02", "to": "2026-03-08" })
        );
        assert_eq!(
            json["metrics"]
                .as_array()
                .map(|m| m.iter().map(|m| m["id"].clone()).collect::<Vec<_>>()),
            Some(vec![json!("crm.deals_won"), json!("crm.won_value")])
        );
        assert_eq!(
            json["kpis"][0],
            json!({
                "metric": "crm.deals_won",
                "value": { "kind": "count", "value": 6 },
                "previous": { "kind": "count", "value": 4 },
                "change": { "direction": "up", "percent": 50.0, "good": true },
            })
        );
        // Not compared: no previous, no change.
        assert_eq!(json["kpis"][1]["previous"], Value::Null);
        assert_eq!(json["kpis"][1]["change"], Value::Null);
        assert_eq!(
            json["kpis"][1]["value"]["totals"],
            json!([{ "currency": "EUR", "minor": 250 }])
        );

        let series = &json["series"][0];
        assert_eq!(series["bucket"], "day");
        assert_eq!(series["points"].as_array().map(Vec::len), Some(7));
        assert_eq!(
            series["points"][0],
            json!({ "start": "2026-03-09", "value": { "kind": "count", "value": 6 } })
        );
        assert_eq!(series["previous"][0]["start"], "2026-03-02");

        let breakdown = &json["breakdowns"][0];
        assert_eq!(breakdown["dimension"], "owner");
        assert_eq!(
            breakdown["rows"],
            json!([
                { "key": "usr_b", "label": "Bob", "value": { "kind": "count", "value": 3 }, "previous": { "kind": "count", "value": 0 } },
                { "key": "usr_a", "label": "Ann", "value": { "kind": "count", "value": 2 }, "previous": { "kind": "count", "value": 4 } },
            ])
        );
        assert_eq!(breakdown["other"], json!({ "kind": "count", "value": 1 }));

        // The charted KPI reused the series: deals_won ran for the chart and
        // the breakdown (each with its previous period), won_value once.
        let asked = deals.asked.lock().expect("a lock").clone();
        assert_eq!(
            asked
                .iter()
                .filter(|(id, _, _)| id == "crm.deals_won")
                .count(),
            4
        );
        assert_eq!(
            asked
                .iter()
                .filter(|(id, _, _)| id == "crm.won_value")
                .count(),
            1
        );
    }

    #[test]
    fn a_caller_who_sees_nothing_gets_empty_numbers_without_a_query() {
        let catalogue = catalogue();
        let deals = Deals {
            asked: Mutex::new(Vec::new()),
        };
        let window = window_of("last_7_days");
        let scope = scope(RowAccess::Nothing);
        let plan = plan(None);
        let run = Run {
            ctx: &deals,
            scope: &scope,
            window: &window,
            plan: &plan,
        };
        let overview = block_on(catalogue.overview(&run, &LAYOUT)).expect("an overview");
        assert!(deals.asked.lock().expect("a lock").is_empty());
        assert_eq!(overview.kpis[0].value, MetricValue::count(0));
        assert_eq!(overview.series[0].points.len(), 7);
        assert_eq!(overview.breakdowns[0].rows, Vec::new());
    }

    #[test]
    fn metrics_answer_each_entry_with_its_own_error() {
        let catalogue = catalogue();
        let deals = Deals {
            asked: Mutex::new(Vec::new()),
        };
        let window = window_of("last_30_days");
        let scope = scope(RowAccess::OwnedBy("usr_a".to_owned()));
        let plan = plan(Some(12));
        let run = Run {
            ctx: &deals,
            scope: &scope,
            window: &window,
            plan: &plan,
        };
        let request: MetricsRequest = serde_json::from_value(json!({
            "metrics": [
                { "id": "crm.won_value", "filters": { "pipelineId": "pl_1" } },
                { "id": "crm.won_value", "filters": { "stage": "won" } },
                { "id": "crm.deals_won", "groupBy": "stage" },
                { "id": "crm.deals_won", "groupBy": "owner", "limit": 1 },
                { "id": "crm.nope" },
                { "id": "crm.broken" },
            ],
        }))
        .expect("a request");
        let answer = block_on(catalogue.metrics(&run, &request)).expect("an answer");
        let json = serde_json::to_value(&answer).expect("json");
        let results = &json["results"];
        assert_eq!(results[0]["value"]["totals"][0]["minor"], 100);
        assert_eq!(results[0]["error"], Value::Null);
        assert_eq!(results[1]["error"]["code"], "BAD_FILTER");
        assert_eq!(results[2]["error"]["code"], "BAD_GROUPING");
        assert_eq!(
            results[3]["breakdown"]["rows"].as_array().map(Vec::len),
            Some(1)
        );
        assert_eq!(results[3]["breakdown"]["rows"][0]["key"], "usr_b");
        // The previous breakdown was whole (Ann alone): Bob had none.
        assert_eq!(
            results[3]["breakdown"]["rows"][0]["previous"],
            json!({ "kind": "count", "value": 0 })
        );
        assert_eq!(
            results[3]["breakdown"]["other"],
            json!({ "kind": "count", "value": 3 })
        );
        assert_eq!(results[4]["error"]["code"], "UNKNOWN_METRIC");
        assert_eq!(
            results[5]["error"],
            json!({ "code": "INTERNAL_ERROR", "message": "Internal server error" })
        );
        assert_eq!(
            json["metrics"].as_array().map(Vec::len),
            Some(3),
            "the entries of the metrics asked, each once"
        );
    }

    #[test]
    fn history_metrics_are_cut_to_the_plan() {
        static OLD: MetricSpec = MetricSpec {
            source: Source::History,
            ..MetricSpec::count("crm.old", "crm.old", "Old deals.")
        };
        struct Old;
        #[async_trait]
        impl Metric<Deals> for Old {
            fn spec(&self) -> &'static MetricSpec {
                &OLD
            }

            async fn compute(
                &self,
                ctx: &Deals,
                query: &MetricQuery<'_>,
            ) -> Result<MetricAnswer, AnalyticsError> {
                ctx.log(query, OLD.id);
                Ok(MetricAnswer::total(MetricValue::count(1)))
            }
        }
        let catalogue: Catalogue<Deals> =
            Catalogue::new(AnalyticsApp::new("weldcrm", "crm"), vec![Box::new(Old)])
                .expect("a catalogue");
        let deals = Deals {
            asked: Mutex::new(Vec::new()),
        };
        let window = window_of("2024-01-01..2026-03-15");
        let scope = scope(RowAccess::All);
        let plan = plan(Some(12));
        let run = Run {
            ctx: &deals,
            scope: &scope,
            window: &window,
            plan: &plan,
        };
        let request: MetricsRequest =
            serde_json::from_value(json!({ "metrics": [{ "id": "crm.old" }] })).expect("a request");
        let answer = block_on(catalogue.metrics(&run, &request)).expect("an answer");
        assert_eq!(answer.results[0].error, None);
        // The range was cut to a year back and the previous period, wholly
        // older, was dropped.
        assert_eq!(
            deals.asked.lock().expect("a lock").clone(),
            vec![("crm.old".to_owned(), "2025-03-15".to_owned(), false)]
        );

        let window = window_of("2020-01-01..2020-12-31");
        let run = Run {
            window: &window,
            ..run
        };
        let answer = block_on(catalogue.metrics(&run, &request)).expect("an answer");
        assert_eq!(
            answer.results[0].error.as_ref().map(|e| e.code),
            Some("PLAN_REQUIRED")
        );
    }

    #[test]
    fn a_filtered_overview_narrows_its_numbers_or_is_refused() {
        let catalogue = catalogue();
        let window = window_of("last_7_days");
        let (plan, scope) = (plan(None), scope(RowAccess::All));
        let deals = Deals {
            asked: Mutex::new(Vec::new()),
        };
        let run = Run {
            ctx: &deals,
            scope: &scope,
            window: &window,
            plan: &plan,
        };
        let filters = BTreeMap::from([("pipelineId".to_owned(), "pl_1".to_owned())]);
        let value_only = OverviewLayout {
            kpis: &["crm.won_value"],
            series: &[],
            breakdowns: &[],
            breakdown_limit: 2,
        };
        let overview = block_on(catalogue.filtered_overview(&run, &value_only, &filters))
            .expect("an overview");
        assert_eq!(
            overview.kpis[0].value,
            MetricValue::money(MoneyTotals::single("EUR", 100))
        );
        // `crm.deals_won` doesn't take the filter.
        let refused = block_on(catalogue.filtered_overview(&run, &LAYOUT, &filters))
            .expect_err("a filter one metric doesn't take");
        assert_eq!(refused.code(), "BAD_FILTER");
    }

    #[test]
    fn a_layout_must_fit_the_catalogue() {
        static NO_SERIES: MetricSpec = MetricSpec {
            buckets: &[],
            ..MetricSpec::count("crm.flat", "crm.flat", "No series.")
        };
        struct Flat;
        #[async_trait]
        impl Metric<Deals> for Flat {
            fn spec(&self) -> &'static MetricSpec {
                &NO_SERIES
            }

            async fn compute(
                &self,
                _: &Deals,
                _: &MetricQuery<'_>,
            ) -> Result<MetricAnswer, AnalyticsError> {
                Ok(MetricAnswer::total(MetricValue::count(0)))
            }
        }
        let catalogue: Catalogue<Deals> = Catalogue::new(
            AnalyticsApp::new("weldcrm", "crm"),
            vec![Box::new(Won), Box::new(Flat)],
        )
        .expect("a catalogue");
        let error = catalogue
            .check_layout(&OverviewLayout {
                kpis: &["crm.nope"],
                series: &["crm.flat"],
                breakdowns: &[("crm.deals_won", "stage")],
                breakdown_limit: 0,
            })
            .expect_err("refused");
        assert_eq!(
            error.0,
            vec![
                "crm.nope: not in the catalogue".to_owned(),
                "crm.flat: charted, but it takes no bucket".to_owned(),
                "crm.deals_won: broken down by stage, which it doesn't take".to_owned(),
                "breakdown limit 0 is not from 1 to 100".to_owned(),
            ]
        );
    }

    #[test]
    fn a_series_uses_the_nearest_bucket_the_metric_takes() {
        static NONE: MetricSpec = MetricSpec {
            buckets: &[],
            ..MetricSpec::count("crm.x", "crm.x", "X.")
        };
        assert_eq!(series_bucket(&WON, Bucket::Hour), Some(Bucket::Day));
        assert_eq!(series_bucket(&WON, Bucket::Week), Some(Bucket::Week));
        assert_eq!(series_bucket(&WON, Bucket::Year), Some(Bucket::Month));
        assert_eq!(series_bucket(&NONE, Bucket::Day), None);
    }
}
