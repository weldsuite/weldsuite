//! The metric catalogue: what each metric is, and the list of them an app
//! serves. One catalogue per app answers the overview page, WeldInsights,
//! the public API, MCP and WeldAgent (ADR EVT-023, decision 4).

use std::collections::BTreeSet;
use std::fmt;

use serde::Serialize;
use serde_json::{Value, json};

use crate::bucket::Bucket;
use crate::metric::Metric;

/// What a metric's value is.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum MetricKind {
    /// How many: deals won, tickets opened.
    Count,
    /// A sum of money, per currency in minor units.
    Money,
    /// A share from 0 to 1: win rate, SLA met.
    Ratio,
    /// How long, in seconds: median first reply, cycle time.
    Duration,
}

impl MetricKind {
    pub fn as_str(self) -> &'static str {
        match self {
            Self::Count => "count",
            Self::Money => "money",
            Self::Ratio => "ratio",
            Self::Duration => "duration",
        }
    }
}

/// Which way of moving is good, for the colour of a change.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum Polarity {
    HigherIsBetter,
    LowerIsBetter,
    Neutral,
}

/// Where a metric reads.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum Source {
    /// The tenant database, when the metric is asked for. Every overview
    /// metric of phase 1 is live.
    Live,
    /// The lakehouse (entity-event history, ADR EVT-020): numbers about the
    /// past the tenant database no longer holds. Cut to the plan's history
    /// window.
    History,
}

/// An app that serves analytics.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash)]
pub struct AnalyticsApp {
    /// The permission app code (`weldcrm`), as in `PERMISSION_APPS`.
    pub code: &'static str,
    /// The first part of its metric ids: `crm` in `crm.won_value`.
    pub prefix: &'static str,
}

impl AnalyticsApp {
    pub const fn new(code: &'static str, prefix: &'static str) -> Self {
        Self { code, prefix }
    }

    /// The permission its analytics routes require: `weldcrm:analytics:read`.
    pub fn permission(self) -> String {
        format!("{}:analytics:read", self.code)
    }
}

/// One entry of the catalogue (`analyticsMetricSchema`). Written once, as a
/// `static`, next to the metric's code.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct MetricSpec {
    /// `<prefix>.<name>` in snake case: `crm.won_value`.
    pub id: &'static str,
    /// The key of its label under `t.analytics.metrics`: `crm.wonValue`.
    pub label_key: &'static str,
    /// One English line saying what it counts, read by WeldAgent too.
    pub description: &'static str,
    pub kind: MetricKind,
    pub polarity: Polarity,
    /// The buckets a series of it can use; empty: no series.
    pub buckets: &'static [Bucket],
    /// The dimensions a breakdown of it can use (`owner`, `stage`).
    pub dimensions: &'static [&'static str],
    /// The filters it reads (`pipelineId`); any other is refused.
    pub filters: &'static [&'static str],
    /// Compared with the previous period of the same length.
    pub compare: bool,
    pub source: Source,
    /// One of the three or four numbers that stand for the app on
    /// WeldInsights.
    pub headline: bool,
}

/// The series buckets most metrics take.
pub const DAY_WEEK_MONTH: &[Bucket] = &[Bucket::Day, Bucket::Week, Bucket::Month];
/// Every bucket.
pub const ALL_BUCKETS: &[Bucket] = &crate::bucket::BUCKETS;

impl MetricSpec {
    /// A live count of `id`, compared, with day, week and month series, no
    /// dimensions or filters, not a headline; change what differs with
    /// struct update syntax.
    pub const fn count(
        id: &'static str,
        label_key: &'static str,
        description: &'static str,
    ) -> Self {
        Self {
            id,
            label_key,
            description,
            kind: MetricKind::Count,
            polarity: Polarity::HigherIsBetter,
            buckets: DAY_WEEK_MONTH,
            dimensions: &[],
            filters: &[],
            compare: true,
            source: Source::Live,
            headline: false,
        }
    }

    /// The catalogue entry as JSON (`analyticsMetricSchema`), for `app`.
    pub fn json(&self, app: AnalyticsApp) -> Value {
        json!({
            "id": self.id,
            "app": app.code,
            "labelKey": self.label_key,
            "description": self.description,
            "kind": self.kind,
            "polarity": self.polarity,
            "buckets": self.buckets,
            "dimensions": self.dimensions,
            "filters": self.filters,
            "compare": self.compare,
            "source": self.source,
            "headline": self.headline,
        })
    }

    pub fn takes_bucket(&self, bucket: Bucket) -> bool {
        self.buckets.contains(&bucket)
    }

    pub fn takes_dimension(&self, dimension: &str) -> bool {
        self.dimensions.contains(&dimension)
    }

    pub fn takes_filter(&self, filter: &str) -> bool {
        self.filters.contains(&filter)
    }
}

/// The most headline metrics an app has: WeldInsights shows three or four.
pub const MAX_HEADLINES: usize = 4;

/// What is wrong with a catalogue; [`Catalogue::new`] refuses it. A test of
/// each app's catalogue calls it, so a mistake fails CI, not a request.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct CatalogueError(pub Vec<String>);

impl fmt::Display for CatalogueError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        write!(f, "invalid analytics catalogue: {}", self.0.join("; "))
    }
}

impl std::error::Error for CatalogueError {}

/// Whether `text` is lower snake case: `won_value`, `median_first_reply`.
fn is_snake(text: &str) -> bool {
    !text.is_empty()
        && text.starts_with(|c: char| c.is_ascii_lowercase())
        && !text.ends_with('_')
        && !text.contains("__")
        && text
            .chars()
            .all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || c == '_')
}

/// What is wrong with one entry.
fn spec_issues(app: AnalyticsApp, spec: &MetricSpec) -> Vec<String> {
    let mut issues = Vec::new();
    let id = spec.id;
    match id.split_once('.') {
        Some((prefix, name)) if prefix == app.prefix && is_snake(name) => {}
        _ => issues.push(format!(
            "{id}: the id must be {}.<snake_case_name>",
            app.prefix
        )),
    }
    if spec.label_key.is_empty() {
        issues.push(format!("{id}: no label key"));
    }
    if spec.description.trim().is_empty() {
        issues.push(format!("{id}: no description"));
    }
    if spec.headline && !spec.compare {
        issues.push(format!("{id}: a headline metric is compared"));
    }
    let mut seen = BTreeSet::new();
    for dimension in spec.dimensions {
        if !is_snake(dimension) || !seen.insert(*dimension) {
            issues.push(format!(
                "{id}: dimension {dimension} is not a unique snake_case name"
            ));
        }
        if crate::bucket::Bucket::parse(dimension).is_some() {
            issues.push(format!("{id}: dimension {dimension} is a bucket's name"));
        }
    }
    let mut seen = BTreeSet::new();
    for filter in spec.filters {
        if filter.is_empty() || !seen.insert(*filter) {
            issues.push(format!("{id}: filter {filter} is not a unique name"));
        }
    }
    issues
}

/// The metrics an app serves. `Ctx` is what its metrics read with: the
/// app's tenant database handle and whatever else its rules need.
pub struct Catalogue<Ctx: ?Sized> {
    app: AnalyticsApp,
    metrics: Vec<Box<dyn Metric<Ctx>>>,
}

impl<Ctx: ?Sized + Sync> Catalogue<Ctx> {
    /// The catalogue of `app`, checked: unique ids under the app's prefix in
    /// snake case, a label and a description each, at most
    /// [`MAX_HEADLINES`] headlines, unique dimensions and filters.
    pub fn new(
        app: AnalyticsApp,
        metrics: Vec<Box<dyn Metric<Ctx>>>,
    ) -> Result<Self, CatalogueError> {
        let mut issues = Vec::new();
        let mut ids = BTreeSet::new();
        for metric in &metrics {
            let spec = metric.spec();
            if !ids.insert(spec.id) {
                issues.push(format!("{}: listed twice", spec.id));
            }
            issues.extend(spec_issues(app, spec));
        }
        let headlines = metrics.iter().filter(|m| m.spec().headline).count();
        if headlines > MAX_HEADLINES {
            issues.push(format!(
                "{headlines} headline metrics; at most {MAX_HEADLINES}"
            ));
        }
        if issues.is_empty() {
            Ok(Self { app, metrics })
        } else {
            Err(CatalogueError(issues))
        }
    }

    pub fn app(&self) -> AnalyticsApp {
        self.app
    }

    /// The metric with this id.
    pub fn get(&self, id: &str) -> Option<&dyn Metric<Ctx>> {
        self.metrics
            .iter()
            .find(|metric| metric.spec().id == id)
            .map(AsRef::as_ref)
    }

    /// Every entry, in catalogue order.
    pub fn specs(&self) -> impl Iterator<Item = &'static MetricSpec> + '_ {
        self.metrics.iter().map(|metric| metric.spec())
    }

    /// The headline entries, for WeldInsights.
    pub fn headlines(&self) -> impl Iterator<Item = &'static MetricSpec> + '_ {
        self.specs().filter(|spec| spec.headline)
    }

    pub fn len(&self) -> usize {
        self.metrics.len()
    }

    pub fn is_empty(&self) -> bool {
        self.metrics.is_empty()
    }

    /// The whole catalogue as JSON, for `GET …/catalogue`, MCP and WeldAgent.
    pub fn json(&self) -> Value {
        Value::Array(self.specs().map(|spec| spec.json(self.app)).collect())
    }

    /// The entries of `ids` as JSON, in catalogue order, each once.
    pub fn json_of<'a>(&self, ids: impl IntoIterator<Item = &'a str>) -> Value {
        let wanted: BTreeSet<&str> = ids.into_iter().collect();
        Value::Array(
            self.specs()
                .filter(|spec| wanted.contains(spec.id))
                .map(|spec| spec.json(self.app))
                .collect(),
        )
    }
}

impl<Ctx: ?Sized + Sync> fmt::Debug for Catalogue<Ctx> {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.debug_struct("Catalogue")
            .field("app", &self.app)
            .field(
                "metrics",
                &self.metrics.iter().map(|m| m.spec().id).collect::<Vec<_>>(),
            )
            .finish()
    }
}

#[cfg(test)]
mod tests {
    use async_trait::async_trait;

    use super::*;
    use crate::error::AnalyticsError;
    use crate::metric::{MetricAnswer, MetricQuery};
    use crate::value::MetricValue;

    const APP: AnalyticsApp = AnalyticsApp::new("weldcrm", "crm");

    struct Fixed(&'static MetricSpec);

    #[async_trait]
    impl Metric<()> for Fixed {
        fn spec(&self) -> &'static MetricSpec {
            self.0
        }

        async fn compute(
            &self,
            (): &(),
            _: &MetricQuery<'_>,
        ) -> Result<MetricAnswer, AnalyticsError> {
            Ok(MetricAnswer::total(MetricValue::count(1)))
        }
    }

    static WON: MetricSpec = MetricSpec {
        headline: true,
        dimensions: &["owner", "pipeline"],
        filters: &["pipelineId"],
        ..MetricSpec::count(
            "crm.deals_won",
            "crm.dealsWon",
            "Deals marked won in the range.",
        )
    };
    static BAD_ID: MetricSpec = MetricSpec::count("desk.tickets", "desk.tickets", "Tickets.");
    static BAD_NAME: MetricSpec = MetricSpec::count("crm.Deals", "crm.deals", "Deals.");
    static NO_TEXT: MetricSpec = MetricSpec::count("crm.empty", "", " ");
    static BAD_DIMENSION: MetricSpec = MetricSpec {
        dimensions: &["week", "owner", "owner"],
        ..MetricSpec::count("crm.dims", "crm.dims", "Dimensions.")
    };
    static UNCOMPARED_HEADLINE: MetricSpec = MetricSpec {
        headline: true,
        compare: false,
        ..MetricSpec::count("crm.open_deals", "crm.openDeals", "Open deals now.")
    };

    fn catalogue(specs: &[&'static MetricSpec]) -> Result<Catalogue<()>, CatalogueError> {
        Catalogue::new(
            APP,
            specs
                .iter()
                .map(|spec| Box::new(Fixed(spec)) as Box<dyn Metric<()>>)
                .collect(),
        )
    }

    #[test]
    fn a_good_catalogue_describes_its_metrics() {
        let catalogue = catalogue(&[&WON]).expect("a catalogue");
        assert_eq!(catalogue.len(), 1);
        assert!(catalogue.get("crm.deals_won").is_some());
        assert!(catalogue.get("crm.nothing").is_none());
        assert_eq!(catalogue.headlines().count(), 1);
        assert_eq!(APP.permission(), "weldcrm:analytics:read");
        assert_eq!(
            catalogue.json(),
            json!([{
                "id": "crm.deals_won",
                "app": "weldcrm",
                "labelKey": "crm.dealsWon",
                "description": "Deals marked won in the range.",
                "kind": "count",
                "polarity": "higher_is_better",
                "buckets": ["day", "week", "month"],
                "dimensions": ["owner", "pipeline"],
                "filters": ["pipelineId"],
                "compare": true,
                "source": "live",
                "headline": true,
            }])
        );
        assert_eq!(catalogue.json_of(["crm.nothing"]), json!([]));
        assert!(WON.takes_dimension("owner") && !WON.takes_dimension("stage"));
        assert!(WON.takes_bucket(Bucket::Week) && !WON.takes_bucket(Bucket::Hour));
        assert!(WON.takes_filter("pipelineId"));
    }

    #[test]
    fn a_wrong_catalogue_is_refused_with_every_issue() {
        let error = catalogue(&[
            &WON,
            &WON,
            &BAD_ID,
            &BAD_NAME,
            &NO_TEXT,
            &BAD_DIMENSION,
            &UNCOMPARED_HEADLINE,
        ])
        .expect_err("refused");
        let issues = error.0.join("\n");
        for expected in [
            "crm.deals_won: listed twice",
            "desk.tickets: the id must be crm.<snake_case_name>",
            "crm.Deals: the id must be crm.<snake_case_name>",
            "crm.empty: no label key",
            "crm.empty: no description",
            "crm.dims: dimension week is a bucket's name",
            "crm.dims: dimension owner is not a unique snake_case name",
            "crm.open_deals: a headline metric is compared",
        ] {
            assert!(
                issues.contains(expected),
                "missing {expected:?} in\n{issues}"
            );
        }
    }

    #[test]
    fn at_most_four_headlines() {
        static A: MetricSpec = MetricSpec {
            headline: true,
            ..MetricSpec::count("crm.a", "crm.a", "A.")
        };
        static B: MetricSpec = MetricSpec {
            headline: true,
            ..MetricSpec::count("crm.b", "crm.b", "B.")
        };
        static C: MetricSpec = MetricSpec {
            headline: true,
            ..MetricSpec::count("crm.c", "crm.c", "C.")
        };
        static D: MetricSpec = MetricSpec {
            headline: true,
            ..MetricSpec::count("crm.d", "crm.d", "D.")
        };
        static E: MetricSpec = MetricSpec {
            headline: true,
            ..MetricSpec::count("crm.e", "crm.e", "E.")
        };
        assert!(catalogue(&[&A, &B, &C, &D]).is_ok());
        let error = catalogue(&[&A, &B, &C, &D, &E]).expect_err("refused");
        assert_eq!(error.0, vec!["5 headline metrics; at most 4".to_owned()]);
    }

    #[test]
    fn snake_case_names() {
        assert!(is_snake("won_value") && is_snake("p95_reply"));
        assert!(!is_snake("") && !is_snake("_a") && !is_snake("a_") && !is_snake("a__b"));
        assert!(!is_snake("wonValue") && !is_snake("1st"));
    }
}
