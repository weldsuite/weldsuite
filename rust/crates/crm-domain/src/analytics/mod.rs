//! WeldCRM's analytics (ADR EVT-023, `weldsuite-documentation/plans/app-analytics.md`,
//! phase 3): the metrics of its Analytics overview, on the shared
//! `weldsuite-analytics` crate, read live from the tenant database.
//!
//! | Metric | What it counts |
//! |---|---|
//! | `crm.won_value`, `crm.deals_won` | Deals won, closed in the range |
//! | `crm.win_rate` | Won out of won and lost, closed in the range |
//! | `crm.average_deal_size` | The mean value of the deals won, per currency |
//! | `crm.sales_cycle` | From a won deal's creation to its close |
//! | `crm.open_pipeline_value` | The open deals right now, whatever the range |
//! | `crm.new_leads` | Leads created in the range |
//! | `crm.lead_conversion_rate` | Of the leads created in the range, the share converted by now |
//! | `crm.activities_completed` | Completed activities, placed on their date |
//!
//! A deal **closes** on its actual close date; one that has none (created
//! as won or lost, or imported) on its expected close date, else on the day
//! it was created. An activity's **date** is its start time, else its due
//! date, else the day it was created. A deal or lead without a currency is
//! in euros, as a new deal is.
//!
//! **Numbers follow access** ([`access`]): a number counts only the deals,
//! leads and activities the caller's CRM lists show them: live ones, and
//! without `opportunities:scope:all` (`leads:scope:all`,
//! `activities:scope:all`) only their own. The list endpoints build their
//! condition with the same functions.
//!
//! Rows are read with the columns a metric needs and grouped here, in the
//! workspace's time zone: the buckets and ranges are the shared crate's, so
//! a day ends at local midnight.

pub mod access;
mod activities;
pub mod charts;
mod deals;
mod labels;
mod leads;

use std::collections::{BTreeMap, HashMap};
use std::sync::LazyLock;

use jiff::Timestamp;
use jiff::civil::Date;
use jiff::tz::TimeZone;
use sea_orm::sea_query::{Expr, Func};
use sea_orm::{ColumnTrait, Condition, DbErr, EntityTrait, QueryFilter, QuerySelect};
use time::{OffsetDateTime, PrimitiveDateTime};
use weldsuite_analytics::metric::{Grouping, MetricAnswer, MetricQuery, OverviewLayout, Row};
use weldsuite_analytics::{
    AccessScope, AnalyticsApp, Catalogue, MetricKind, MetricSpec, MetricValue, RowAccess, Via,
};
use weldsuite_db::{PgPool, orm};
use weldsuite_schema::tenant::{crm_activities, crm_leads, crm_opportunities};

/// WeldCRM as an analytics app: `weldcrm:analytics:read`, metrics `crm.*`.
pub const APP: AnalyticsApp = AnalyticsApp::new("weldcrm", "crm");

/// The overview page at `/weldcrm/analytics`.
pub const LAYOUT: OverviewLayout = OverviewLayout {
    kpis: &[
        deals::WON_VALUE.id,
        deals::DEALS_WON.id,
        deals::WIN_RATE.id,
        deals::AVERAGE_DEAL_SIZE.id,
        deals::OPEN_PIPELINE_VALUE.id,
        deals::SALES_CYCLE.id,
        leads::NEW_LEADS.id,
        leads::LEAD_CONVERSION_RATE.id,
    ],
    series: &[deals::WON_VALUE.id, leads::NEW_LEADS.id],
    breakdowns: &[
        (deals::OPEN_PIPELINE_VALUE.id, "stage"),
        (deals::OPEN_PIPELINE_VALUE.id, "owner"),
        (deals::WON_VALUE.id, "owner"),
        (activities::ACTIVITIES_COMPLETED.id, "owner"),
    ],
    breakdown_limit: 10,
};

/// The record types a CRM number counts, each with its own `scope:all`.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Records {
    /// `crm_opportunities`, owned by `owner_id` (`opportunities:scope:all`).
    Deals,
    /// `crm_leads`, owned by `owner_id` (`leads:scope:all`).
    Leads,
    /// `crm_activities`, assigned by `assigned_to_id` (`activities:scope:all`).
    Activities,
}

/// Which record types the caller sees all of (their `scope:all`
/// permissions); of the others, only their own.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq)]
pub struct SeeAll {
    pub deals: bool,
    pub leads: bool,
    pub activities: bool,
}

impl SeeAll {
    pub fn of(self, records: Records) -> bool {
        match records {
            Records::Deals => self.deals,
            Records::Leads => self.leads,
            Records::Activities => self.activities,
        }
    }

    /// Every record type.
    pub fn everything(self) -> bool {
        self.deals && self.leads && self.activities
    }

    /// Which `records` the caller in `scope` sees: all of a type they have
    /// `scope:all` for, else the scope's own rows.
    pub fn rows(self, records: Records, scope: &AccessScope) -> RowAccess {
        if scope.sees_nothing() {
            return RowAccess::Nothing;
        }
        if self.of(records) {
            return RowAccess::All;
        }
        scope.rows.clone()
    }
}

/// What the CRM metrics read with: the tenant database and which record
/// types the caller sees all of.
#[derive(Debug, Clone)]
pub struct CrmAnalytics {
    pub db: PgPool,
    pub see_all: SeeAll,
}

impl CrmAnalytics {
    pub fn new(db: PgPool, see_all: SeeAll) -> Self {
        Self { db, see_all }
    }

    /// The caller of a CRM metric: everything when they see all of every
    /// record type, else their own (each metric widens it to all of a type
    /// they have `scope:all` for, [`CrmAnalytics::rows`]).
    pub fn scope(
        workspace_id: impl Into<String>,
        user_id: Option<String>,
        via: Via,
        see_all: SeeAll,
    ) -> AccessScope {
        AccessScope::owner_scoped(workspace_id, user_id, via, see_all.everything())
    }

    /// Which `records` a metric of `scope` counts.
    pub fn rows(&self, records: Records, scope: &AccessScope) -> RowAccess {
        self.see_all.rows(records, scope)
    }
}

static CATALOGUE: LazyLock<Catalogue<CrmAnalytics>> = LazyLock::new(|| {
    Catalogue::new(
        APP,
        vec![
            Box::new(deals::WonValue),
            Box::new(deals::DealsWon),
            Box::new(deals::WinRate),
            Box::new(deals::AverageDealSize),
            Box::new(deals::OpenPipelineValue),
            Box::new(deals::SalesCycle),
            Box::new(leads::NewLeads),
            Box::new(leads::LeadConversionRate),
            Box::new(activities::ActivitiesCompleted),
        ],
    )
    .expect("WeldCRM's analytics catalogue is valid")
});

/// WeldCRM's metric catalogue. Its test checks it, so a mistake fails CI
/// rather than the first request.
pub fn catalogue() -> &'static Catalogue<CrmAnalytics> {
    &CATALOGUE
}

/// The first day of the CRM's oldest live deal, lead or activity in `zone`,
/// where `all_time` starts; `None` when there are none.
pub async fn earliest_day(db: &PgPool, zone: &TimeZone) -> Result<Option<Date>, DbErr> {
    let db = orm(db);
    let mut first: Option<PrimitiveDateTime> = None;
    let mut keep = |at: Option<PrimitiveDateTime>| {
        if let Some(at) = at {
            first = Some(first.map_or(at, |first| first.min(at)));
        }
    };
    keep(
        crm_opportunities::Entity::find()
            .select_only()
            .expr(Func::min(Expr::col(crm_opportunities::Column::CreatedAt)))
            .filter(crm_opportunities::Column::DeletedAt.is_null())
            .into_tuple::<Option<PrimitiveDateTime>>()
            .one(&db)
            .await?
            .flatten(),
    );
    keep(
        crm_leads::Entity::find()
            .select_only()
            .expr(Func::min(Expr::col(crm_leads::Column::CreatedAt)))
            .filter(crm_leads::Column::DeletedAt.is_null())
            .into_tuple::<Option<PrimitiveDateTime>>()
            .one(&db)
            .await?
            .flatten(),
    );
    keep(
        crm_activities::Entity::find()
            .select_only()
            .expr(Func::min(Expr::col(crm_activities::Column::CreatedAt)))
            .filter(crm_activities::Column::DeletedAt.is_null())
            .into_tuple::<Option<PrimitiveDateTime>>()
            .one(&db)
            .await?
            .flatten(),
    );
    Ok(first.map(|at| moment(at).to_zoned(zone.clone()).date()))
}

// ── time ────────────────────────────────────────────────────────────────────

/// A moment as the tenant columns hold it: a `timestamp` in UTC.
pub(crate) fn naive(at: Timestamp) -> PrimitiveDateTime {
    let utc = OffsetDateTime::from_unix_timestamp_nanos(at.as_nanosecond())
        .unwrap_or(OffsetDateTime::UNIX_EPOCH);
    PrimitiveDateTime::new(utc.date(), utc.time())
}

/// A tenant `timestamp` (UTC) as a moment.
pub(crate) fn moment(at: PrimitiveDateTime) -> Timestamp {
    Timestamp::from_nanosecond(at.assume_utc().unix_timestamp_nanos())
        .unwrap_or(Timestamp::UNIX_EPOCH)
}

/// `column` from `start` (included) to `end` (excluded).
pub(crate) fn within<C: ColumnTrait>(
    column: C,
    start: PrimitiveDateTime,
    end: PrimitiveDateTime,
) -> Condition {
    Condition::all().add(column.gte(start)).add(column.lt(end))
}

/// The first of `columns` that is set falls from `start` to `end`: the
/// SQL of `coalesce(a, b, c)` in a range, written so each column's index
/// can serve it.
pub(crate) fn first_set_within<C: ColumnTrait>(
    columns: &[C],
    start: PrimitiveDateTime,
    end: PrimitiveDateTime,
) -> Condition {
    let mut any = Condition::any();
    for (index, column) in columns.iter().enumerate() {
        let mut case = Condition::all();
        for earlier in &columns[..index] {
            case = case.add(earlier.is_null());
        }
        any = any.add(case.add(within(*column, start, end)));
    }
    any
}

/// The moment of the first of `values` that is set.
pub(crate) fn first_set(values: &[Option<PrimitiveDateTime>]) -> Option<Timestamp> {
    values.iter().flatten().next().map(|at| moment(*at))
}

// ── answers ─────────────────────────────────────────────────────────────────

/// The answer of a metric that counts nothing for this query.
pub(crate) fn empty(spec: &MetricSpec, query: &MetricQuery<'_>) -> MetricAnswer {
    let empty = MetricValue::empty(spec.kind);
    match query.grouping {
        Grouping::Total => MetricAnswer::total(empty),
        Grouping::Bucket(_) => MetricAnswer::series(
            empty.clone(),
            vec![empty; query.buckets.map_or(0, weldsuite_analytics::Buckets::len)],
        ),
        Grouping::Dimension(_) => MetricAnswer::breakdown(empty, Vec::new(), query.limit),
    }
}

/// What a group of rows adds up to, for each kind of metric.
pub(crate) trait Tally: Default + Clone {
    fn value(&self) -> MetricValue;
    /// This tally and `other` together.
    fn merged(&self, other: &Self) -> Self;
}

/// A number of rows.
#[derive(Debug, Clone, Copy, Default)]
pub(crate) struct CountTally(pub i64);

impl Tally for CountTally {
    fn value(&self) -> MetricValue {
        MetricValue::count(self.0)
    }

    fn merged(&self, other: &Self) -> Self {
        Self(self.0.saturating_add(other.0))
    }
}

/// Money per currency, in minor units.
#[derive(Debug, Clone, Default)]
pub(crate) struct MoneyTally(pub BTreeMap<String, i64>);

impl MoneyTally {
    pub(crate) fn add(&mut self, currency: &str, minor: i64) {
        let total = self.0.entry(currency.to_owned()).or_insert(0);
        *total = total.saturating_add(minor);
    }
}

impl Tally for MoneyTally {
    fn value(&self) -> MetricValue {
        let mut totals = weldsuite_analytics::MoneyTotals::new();
        for (currency, minor) in &self.0 {
            totals.add(currency, *minor);
        }
        MetricValue::money(totals)
    }

    fn merged(&self, other: &Self) -> Self {
        let mut merged = self.clone();
        for (currency, minor) in &other.0 {
            merged.add(currency, *minor);
        }
        merged
    }
}

/// The mean amount per currency: the sum and the count of each.
#[derive(Debug, Clone, Default)]
pub(crate) struct MeanTally(pub BTreeMap<String, (i64, i64)>);

impl MeanTally {
    pub(crate) fn add(&mut self, currency: &str, minor: i64) {
        let (sum, count) = self.0.entry(currency.to_owned()).or_insert((0, 0));
        *sum = sum.saturating_add(minor);
        *count = count.saturating_add(1);
    }
}

/// `sum / count` rounded half away from zero.
fn mean(sum: i64, count: i64) -> i64 {
    if count == 0 {
        return 0;
    }
    let (sum, count) = (i128::from(sum), i128::from(count));
    let doubled = sum * 2;
    let rounded = if doubled >= 0 {
        (doubled + count) / (count * 2)
    } else {
        (doubled - count) / (count * 2)
    };
    i64::try_from(rounded).unwrap_or_default()
}

impl Tally for MeanTally {
    fn value(&self) -> MetricValue {
        let mut totals = weldsuite_analytics::MoneyTotals::new();
        for (currency, (sum, count)) in &self.0 {
            totals.add(currency, mean(*sum, *count));
        }
        MetricValue::money(totals)
    }

    fn merged(&self, other: &Self) -> Self {
        let mut merged = self.clone();
        for (currency, (sum, count)) in &other.0 {
            let entry = merged.0.entry(currency.clone()).or_insert((0, 0));
            entry.0 = entry.0.saturating_add(*sum);
            entry.1 = entry.1.saturating_add(*count);
        }
        merged
    }
}

/// A share: how many of how many.
#[derive(Debug, Clone, Copy, Default)]
pub(crate) struct RatioTally {
    pub numerator: i64,
    pub denominator: i64,
}

impl Tally for RatioTally {
    fn value(&self) -> MetricValue {
        MetricValue::ratio(self.numerator, self.denominator)
    }

    fn merged(&self, other: &Self) -> Self {
        Self {
            numerator: self.numerator.saturating_add(other.numerator),
            denominator: self.denominator.saturating_add(other.denominator),
        }
    }
}

/// Durations in seconds, for a median and an average.
#[derive(Debug, Clone, Default)]
pub(crate) struct DurationTally(pub Vec<i64>);

impl Tally for DurationTally {
    fn value(&self) -> MetricValue {
        MetricValue::durations(self.0.clone())
    }

    fn merged(&self, other: &Self) -> Self {
        let mut merged = self.0.clone();
        merged.extend_from_slice(&other.0);
        Self(merged)
    }
}

/// One row read for a metric: when it falls, its key in the dimension
/// asked (if any), and what it adds.
pub(crate) struct Item<T> {
    pub at: Timestamp,
    pub key: Option<String>,
    pub tally: T,
}

/// Groups `items` as `query` asks: the total, one tally per bucket, or one
/// per dimension key (the largest first, at most the limit, the rest as
/// `other`), with each kept key's label looked up.
pub(crate) async fn answer<T: Tally>(
    db: &PgPool,
    query: &MetricQuery<'_>,
    items: Vec<Item<T>>,
) -> Result<MetricAnswer, DbErr> {
    let total = items
        .iter()
        .fold(T::default(), |total, item| total.merged(&item.tally));
    match query.grouping {
        Grouping::Total => Ok(MetricAnswer::total(total.value())),
        Grouping::Bucket(_) => {
            let Some(buckets) = query.buckets else {
                return Ok(MetricAnswer::total(total.value()));
            };
            let mut points = vec![T::default(); buckets.len()];
            for item in &items {
                if let Some(index) = buckets.index_of(item.at) {
                    points[index] = points[index].merged(&item.tally);
                }
            }
            Ok(MetricAnswer::series(
                total.value(),
                points.iter().map(Tally::value).collect(),
            ))
        }
        Grouping::Dimension(dimension) => {
            let mut groups: HashMap<String, T> = HashMap::new();
            for item in items {
                let key = item.key.unwrap_or_else(|| labels::NONE.to_owned());
                let group = groups.entry(key).or_default();
                *group = group.merged(&item.tally);
            }
            let rows: Vec<Row> = groups
                .iter()
                .map(|(key, tally)| Row::new(key.clone(), key.clone(), tally.value()))
                .collect();
            let mut answer = MetricAnswer::breakdown(total.value(), rows, query.limit);
            // What the rows leave out, worked out from its own rows: a mean or
            // a median of the rest isn't the sum of theirs.
            let kept: Vec<String> = answer
                .rows
                .iter()
                .flatten()
                .map(|row| row.key.clone())
                .collect();
            if groups.len() > kept.len() {
                let rest = groups
                    .iter()
                    .filter(|(key, _)| !kept.contains(key))
                    .fold(T::default(), |rest, (_, tally)| rest.merged(tally));
                answer.other = Some(rest.value());
            }
            let names = labels::labels(db, dimension, &kept).await?;
            for row in answer.rows.iter_mut().flatten() {
                if let Some(name) = names.get(&row.key) {
                    row.label.clone_from(name);
                }
            }
            Ok(answer)
        }
    }
}

/// A filter's value as given, trimmed; `None` when empty.
pub(crate) fn filter<'a>(query: &'a MetricQuery<'_>, key: &str) -> Option<&'a str> {
    query
        .filter(key)
        .map(str::trim)
        .filter(|value| !value.is_empty())
}

/// The currency of an amount: its own, else euros (a deal's default).
pub(crate) fn currency(code: Option<&str>) -> String {
    code.map(str::trim)
        .filter(|code| !code.is_empty())
        .map_or_else(|| "EUR".to_owned(), str::to_ascii_uppercase)
}

/// A metric's spec, for the metric kinds that hold money.
pub(crate) const fn money(spec: MetricSpec) -> MetricSpec {
    MetricSpec {
        kind: MetricKind::Money,
        ..spec
    }
}

#[cfg(test)]
mod tests {
    use std::collections::BTreeSet;

    use super::*;

    #[test]
    fn the_catalogue_and_its_layout_are_valid() {
        let catalogue = catalogue();
        assert_eq!(catalogue.len(), 9);
        catalogue.check_layout(&LAYOUT).expect("a valid layout");
        let headlines: Vec<&str> = catalogue.headlines().map(|spec| spec.id).collect();
        assert_eq!(
            headlines,
            [
                "crm.won_value",
                "crm.deals_won",
                "crm.win_rate",
                "crm.new_leads"
            ]
        );
        // The open pipeline is now, whatever the range: never compared.
        let open = catalogue
            .get("crm.open_pipeline_value")
            .expect("open pipeline")
            .spec();
        assert!(!open.compare && open.buckets.is_empty());
        assert_eq!(APP.permission(), "weldcrm:analytics:read");
    }

    #[test]
    fn rows_widen_per_record_type() {
        let deals_only = SeeAll {
            deals: true,
            leads: false,
            activities: false,
        };
        let scope =
            CrmAnalytics::scope("ws_1", Some("usr_1".to_owned()), Via::Platform, deals_only);
        assert_eq!(deals_only.rows(Records::Deals, &scope), RowAccess::All);
        assert_eq!(
            deals_only.rows(Records::Leads, &scope),
            RowAccess::OwnedBy("usr_1".to_owned())
        );
        let keyless = CrmAnalytics::scope("ws_1", None, Via::ApiKey, deals_only);
        assert_eq!(
            deals_only.rows(Records::Deals, &keyless),
            RowAccess::Nothing
        );
        let everything = SeeAll {
            deals: true,
            leads: true,
            activities: true,
        };
        assert!(CrmAnalytics::scope("ws_1", None, Via::ApiKey, everything).sees_all());
        assert!(access::visible(Records::Leads, &RowAccess::Within(BTreeSet::new())).is_none());
    }

    #[test]
    fn moments_round_trip_through_the_columns() {
        let at: Timestamp = "2026-03-15T10:20:30.123456Z".parse().expect("a moment");
        assert_eq!(moment(naive(at)), at);
        assert_eq!(naive(at).to_string(), "2026-03-15 10:20:30.123456");
    }

    #[test]
    fn tallies_add_up_by_kind() {
        let mut mean_tally = MeanTally::default();
        mean_tally.add("EUR", 100);
        mean_tally.add("EUR", 201);
        mean_tally.add("USD", 50);
        assert_eq!(
            mean_tally.value(),
            MetricValue::money({
                let mut totals = weldsuite_analytics::MoneyTotals::single("EUR", 151);
                totals.add("USD", 50);
                totals
            })
        );
        assert_eq!(mean(-3, 2), -2);
        assert_eq!(mean(5, 0), 0);
        let ratio = RatioTally {
            numerator: 1,
            denominator: 2,
        }
        .merged(&RatioTally {
            numerator: 1,
            denominator: 2,
        });
        assert_eq!(ratio.value(), MetricValue::ratio(2, 4));
        assert_eq!(currency(None), "EUR");
        assert_eq!(currency(Some(" usd ")), "USD");
    }
}
