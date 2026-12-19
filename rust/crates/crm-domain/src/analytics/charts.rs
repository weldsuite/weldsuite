//! The data behind the CRM's saved report charts
//! (`POST /api/crm-analytics/chart-data`), from the live tenant tables:
//! deals (`crm_opportunities`), leads (`crm_leads`) and activities
//! (`crm_activities`).
//!
//! On Global the points came from Cloudflare's analytics store (R2 SQL over
//! per-event rows); the Kubernetes editions have no such store, so they are
//! counted from the tables, as WeldFlow's charts are (FLOW-025). The old
//! chart definitions carry over: an entity, a metric (`count`, `amount`,
//! `avg_amount`, `weighted_amount`, `avg_probability`, `qualified`,
//! `converted`, `score`), a time range on the record's creation, a grouping
//! (a date bucket, or `status`, `stage`, `source`, `channel`, `category`,
//! `type`, `priority`, `assignee`), the chart's calculation for a measure
//! (sum, average, max, min, count), an order and a limit. A date series
//! keeps its whole range; a breakdown keeps its first `limit` groups.
//!
//! Unlike the old store, days and ranges are the workspace's (its time
//! zone), a date bucket is named by its first day, and a chart counts only
//! the records the caller's lists show ([`super::access`]). Amounts of
//! different currencies add up, as the old charts did: the Analytics
//! overview's money metrics keep them apart. An entity, metric or grouping
//! this doesn't know answers an empty series, not an error.

use std::collections::HashMap;

use jiff::Timestamp;
use jiff::tz::TimeZone;
use sea_orm::prelude::BigDecimal;
use sea_orm::sea_query::prelude::bigdecimal::ToPrimitive;
use sea_orm::{Condition, DbErr, EntityTrait, FromQueryResult, QueryFilter, QuerySelect};
use serde_json::{Value, json};
use time::PrimitiveDateTime;
use weldsuite_analytics::{AccessScope, Bucket, RangeKey, Window};
use weldsuite_db::{PgPool, orm};
use weldsuite_schema::tenant::{crm_activities, crm_leads, crm_opportunities};

use super::{CrmAnalytics, Records, access, moment, naive, within};

/// One chart's query (`chartDataQuerySchema`), the defaults applied.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ChartQuery {
    pub entity: String,
    pub metric: String,
    pub time_range: String,
    pub group_by: String,
    pub aggregation: String,
    pub sort_order: String,
    pub limit: Option<usize>,
}

impl ChartQuery {
    /// A chart config as the platform sends it; a missing field takes the
    /// chart's default (`last_30_days`, `day`, `sum`, `asc`).
    pub fn from_json(config: &Value) -> Self {
        let text = |key: &str, default: &str| {
            config
                .get(key)
                .and_then(Value::as_str)
                .filter(|value| !value.is_empty())
                .unwrap_or(default)
                .to_owned()
        };
        Self {
            entity: text("entity", ""),
            metric: text("metric", "count"),
            time_range: text("timeRange", "last_30_days"),
            group_by: text("groupBy", "day"),
            aggregation: text("aggregation", "sum"),
            sort_order: text("sortOrder", "asc"),
            limit: config
                .get("limit")
                .and_then(Value::as_f64)
                .filter(|limit| limit.is_finite() && *limit >= 1.0)
                .map(|limit| {
                    #[allow(clippy::cast_possible_truncation, clippy::cast_sign_loss)]
                    let limit = limit.min(1000.0) as usize;
                    limit
                }),
        }
    }
}

/// One point of a chart.
#[derive(Debug, Clone, PartialEq)]
pub struct ChartPoint {
    pub label: String,
    pub value: f64,
}

impl ChartPoint {
    pub fn to_json(&self) -> Value {
        json!({ "label": self.label, "value": crate::js::number_value(self.value) })
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum Entity {
    Deal,
    Lead,
    Activity,
}

impl Entity {
    fn parse(entity: &str) -> Option<Self> {
        match entity {
            "opportunity" | "opportunities" | "deal" | "deals" => Some(Self::Deal),
            "lead" | "leads" => Some(Self::Lead),
            "activity" | "activities" => Some(Self::Activity),
            _ => None,
        }
    }

    fn records(self) -> Records {
        match self {
            Self::Deal => Records::Deals,
            Self::Lead => Records::Leads,
            Self::Activity => Records::Activities,
        }
    }
}

/// What a chart is grouped by.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum Group {
    Date(Bucket),
    Status,
    Stage,
    Source,
    Channel,
    Category,
    Priority,
    Assignee,
}

impl Group {
    /// A date bucket (the rows carry their creation time, so `hour` reads
    /// as days, as before), else a field.
    fn parse(group_by: &str) -> Option<Self> {
        Some(match group_by {
            "day" | "date" | "hour" => Self::Date(Bucket::Day),
            "week" => Self::Date(Bucket::Week),
            "month" => Self::Date(Bucket::Month),
            "quarter" => Self::Date(Bucket::Quarter),
            "year" => Self::Date(Bucket::Year),
            "status" => Self::Status,
            "stage" => Self::Stage,
            "source" => Self::Source,
            "channel" => Self::Channel,
            "category" | "type" => Self::Category,
            "priority" => Self::Priority,
            "assignee" | "owner" => Self::Assignee,
            _ => return None,
        })
    }
}

/// How a group's values make its point.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum Combine {
    Sum,
    Avg,
    Max,
    Min,
    Count,
}

impl Combine {
    /// The chart's calculation, for a measure (an amount): sum, also for
    /// anything unknown, average, max, min or count.
    fn measure(aggregation: &str) -> Self {
        match aggregation {
            "average" | "avg" => Self::Avg,
            "max" => Self::Max,
            "min" => Self::Min,
            "count" => Self::Count,
            _ => Self::Sum,
        }
    }
}

/// A record ready to be grouped.
#[derive(Debug, Clone, Default)]
struct Point {
    at: Option<Timestamp>,
    status: Option<String>,
    stage: Option<String>,
    source: Option<String>,
    channel: Option<String>,
    category: Option<String>,
    priority: Option<String>,
    assignee: Option<String>,
    amount: Option<f64>,
    probability: Option<f64>,
    qualified: bool,
    converted: bool,
    score: Option<f64>,
}

impl Point {
    /// Its group, named; `None` for a date group of a record without a date.
    fn label(&self, group: Group, zone: &TimeZone) -> Option<String> {
        let text = |value: &Option<String>| {
            Some(
                value
                    .as_deref()
                    .filter(|value| !value.is_empty())
                    .unwrap_or("unknown")
                    .to_owned(),
            )
        };
        match group {
            Group::Date(bucket) => self.at.map(|at| {
                bucket
                    .first_day(at.to_zoned(zone.clone()).date())
                    .to_string()
            }),
            Group::Status => text(&self.status),
            Group::Stage => text(&self.stage),
            Group::Source => text(&self.source),
            Group::Channel => text(&self.channel),
            Group::Category => text(&self.category),
            Group::Priority => text(&self.priority),
            Group::Assignee => text(&self.assignee),
        }
    }
}

/// What a metric reads of one record.
type ValueOf = fn(&Point) -> Option<f64>;

#[allow(clippy::unnecessary_wraps, reason = "a ValueOf")]
fn one(_: &Point) -> Option<f64> {
    Some(1.0)
}

fn amount(point: &Point) -> Option<f64> {
    point.amount
}

/// The amount times its probability.
fn weighted(point: &Point) -> Option<f64> {
    Some(point.amount? * point.probability.unwrap_or(0.0) / 100.0)
}

fn probability(point: &Point) -> Option<f64> {
    point.probability
}

#[allow(clippy::unnecessary_wraps, reason = "a ValueOf")]
fn qualified(point: &Point) -> Option<f64> {
    Some(f64::from(u8::from(point.qualified)))
}

#[allow(clippy::unnecessary_wraps, reason = "a ValueOf")]
fn converted(point: &Point) -> Option<f64> {
    Some(f64::from(u8::from(point.converted)))
}

fn score(point: &Point) -> Option<f64> {
    point.score
}

/// What a metric reads of a record, and how its records combine; `None`
/// for a metric this entity doesn't have.
fn plan(entity: Entity, metric: &str, aggregation: &str) -> Option<(ValueOf, Combine)> {
    Some(match (entity, metric) {
        (_, "count" | "total") => (one as ValueOf, Combine::Count),
        (Entity::Deal, "amount") => (amount as ValueOf, Combine::measure(aggregation)),
        (Entity::Deal, "avg_amount") => (amount as ValueOf, Combine::Avg),
        (Entity::Deal, "weighted_amount") => (weighted as ValueOf, Combine::measure(aggregation)),
        (Entity::Deal, "avg_probability") => (probability as ValueOf, Combine::Avg),
        (Entity::Lead, "qualified") => (qualified as ValueOf, Combine::Sum),
        (Entity::Lead, "converted") => (converted as ValueOf, Combine::Sum),
        (Entity::Lead, "score") => (score as ValueOf, Combine::Avg),
        _ => return None,
    })
}

/// `round(value * 100) / 100`.
fn round2(value: f64) -> f64 {
    (value * 100.0).round() / 100.0
}

/// One group's value from its records' values.
#[allow(clippy::cast_precision_loss)] // a record count
fn combine(values: &[f64], how: Combine) -> f64 {
    match how {
        Combine::Sum => values.iter().sum(),
        Combine::Count => values.len() as f64,
        Combine::Avg if values.is_empty() => 0.0,
        Combine::Avg => values.iter().sum::<f64>() / values.len() as f64,
        Combine::Max => values.iter().copied().fold(f64::NEG_INFINITY, f64::max),
        Combine::Min => values.iter().copied().fold(f64::INFINITY, f64::min),
    }
}

/// A date series in date order (`desc` reverses it), whole; any other
/// series by value (ties by label), cut to `limit`.
fn sort_and_limit(
    mut points: Vec<ChartPoint>,
    is_date: bool,
    sort_order: &str,
    limit: Option<usize>,
) -> Vec<ChartPoint> {
    let descending = sort_order == "desc";
    if is_date {
        points.sort_by(|a, b| a.label.cmp(&b.label));
        if descending {
            points.reverse();
        }
        return points;
    }
    points.sort_by(|a, b| {
        let by_value = a.value.total_cmp(&b.value);
        let by_value = if descending {
            by_value.reverse()
        } else {
            by_value
        };
        by_value.then_with(|| a.label.cmp(&b.label))
    });
    if let Some(limit) = limit {
        points.truncate(limit);
    }
    points
}

/// Groups the records and combines each group.
fn points(
    records: &[Point],
    group: Group,
    value_of: ValueOf,
    how: Combine,
    zone: &TimeZone,
) -> Vec<ChartPoint> {
    let mut groups: HashMap<String, Vec<f64>> = HashMap::new();
    for record in records {
        if let (Some(label), Some(value)) = (record.label(group, zone), value_of(record)) {
            groups.entry(label).or_default().push(value);
        }
    }
    groups
        .into_iter()
        .map(|(label, values)| ChartPoint {
            label,
            value: round2(combine(&values, how)),
        })
        .collect()
}

/// A decimal as a float, for a chart.
fn float(amount: &BigDecimal) -> f64 {
    amount.to_f64().unwrap_or(0.0)
}

#[derive(Debug, FromQueryResult)]
struct DealRow {
    created_at: PrimitiveDateTime,
    status: String,
    stage: String,
    lead_source: Option<String>,
    category: Option<String>,
    owner_id: String,
    amount: BigDecimal,
    probability: Option<i32>,
}

#[derive(Debug, FromQueryResult)]
struct LeadRow {
    created_at: PrimitiveDateTime,
    status: String,
    source: String,
    channel: Option<String>,
    rating: Option<String>,
    owner_id: Option<String>,
    is_qualified: Option<bool>,
    converted_at: Option<PrimitiveDateTime>,
    score: Option<i32>,
}

#[derive(Debug, FromQueryResult)]
struct ActivityRow {
    created_at: PrimitiveDateTime,
    status: String,
    #[sea_orm(from_alias = "type")]
    type_: String,
    priority: Option<String>,
    assigned_to_id: String,
}

/// The records of `entity` the caller sees, created in `range` (all of
/// them for `None`).
async fn records(
    db: &PgPool,
    entity: Entity,
    visible: Condition,
    range: Option<(PrimitiveDateTime, PrimitiveDateTime)>,
) -> Result<Vec<Point>, DbErr> {
    match entity {
        Entity::Deal => deals(db, visible, range).await,
        Entity::Lead => leads(db, visible, range).await,
        Entity::Activity => activities(db, visible, range).await,
    }
}

async fn deals(
    db: &PgPool,
    visible: Condition,
    range: Option<(PrimitiveDateTime, PrimitiveDateTime)>,
) -> Result<Vec<Point>, DbErr> {
    use crm_opportunities::Column;
    let mut find = crm_opportunities::Entity::find()
        .select_only()
        .columns([
            Column::CreatedAt,
            Column::Status,
            Column::Stage,
            Column::LeadSource,
            Column::Category,
            Column::OwnerId,
            Column::Amount,
            Column::Probability,
        ])
        .filter(visible);
    if let Some((start, end)) = range {
        find = find.filter(within(Column::CreatedAt, start, end));
    }
    let rows = find.into_model::<DealRow>().all(&orm(db)).await?;
    Ok(rows
        .into_iter()
        .map(|row| Point {
            at: Some(moment(row.created_at)),
            status: Some(row.status),
            stage: Some(row.stage),
            source: row.lead_source,
            category: row.category,
            assignee: Some(row.owner_id),
            amount: Some(float(&row.amount)),
            probability: row.probability.map(f64::from),
            ..Point::default()
        })
        .collect())
}

async fn leads(
    db: &PgPool,
    visible: Condition,
    range: Option<(PrimitiveDateTime, PrimitiveDateTime)>,
) -> Result<Vec<Point>, DbErr> {
    use crm_leads::Column;
    let mut find = crm_leads::Entity::find()
        .select_only()
        .columns([
            Column::CreatedAt,
            Column::Status,
            Column::Source,
            Column::Channel,
            Column::Rating,
            Column::OwnerId,
            Column::IsQualified,
            Column::ConvertedAt,
            Column::Score,
        ])
        .filter(visible);
    if let Some((start, end)) = range {
        find = find.filter(within(Column::CreatedAt, start, end));
    }
    let rows = find.into_model::<LeadRow>().all(&orm(db)).await?;
    Ok(rows
        .into_iter()
        .map(|row| Point {
            at: Some(moment(row.created_at)),
            converted: row.converted_at.is_some() || row.status == "converted",
            status: Some(row.status),
            source: Some(row.source),
            channel: row.channel,
            category: row.rating,
            assignee: row.owner_id,
            qualified: row.is_qualified == Some(true),
            score: row.score.map(f64::from),
            ..Point::default()
        })
        .collect())
}

async fn activities(
    db: &PgPool,
    visible: Condition,
    range: Option<(PrimitiveDateTime, PrimitiveDateTime)>,
) -> Result<Vec<Point>, DbErr> {
    use crm_activities::Column;
    let mut find = crm_activities::Entity::find()
        .select_only()
        .columns([
            Column::CreatedAt,
            Column::Status,
            Column::Type,
            Column::Priority,
            Column::AssignedToId,
        ])
        .filter(visible);
    if let Some((start, end)) = range {
        find = find.filter(within(Column::CreatedAt, start, end));
    }
    let rows = find.into_model::<ActivityRow>().all(&orm(db)).await?;
    Ok(rows
        .into_iter()
        .map(|row| Point {
            at: Some(moment(row.created_at)),
            status: Some(row.status),
            category: Some(row.type_),
            priority: row.priority,
            assignee: Some(row.assigned_to_id),
            ..Point::default()
        })
        .collect())
}

/// One chart's points for `scope`, read at `now` in `zone`.
pub async fn chart_points(
    ctx: &CrmAnalytics,
    scope: &AccessScope,
    zone: &TimeZone,
    now: Timestamp,
    query: &ChartQuery,
) -> Result<Vec<ChartPoint>, DbErr> {
    let (Some(entity), Some(group)) = (Entity::parse(&query.entity), Group::parse(&query.group_by))
    else {
        return Ok(Vec::new());
    };
    let Some((value_of, how)) = plan(entity, &query.metric, &query.aggregation) else {
        return Ok(Vec::new());
    };
    let rows = ctx.rows(entity.records(), scope);
    let Some(visible) = access::visible(entity.records(), &rows) else {
        return Ok(Vec::new());
    };
    // An unknown range reads as the last 30 days; `all_time` reads everything.
    let range = RangeKey::parse(Some(&query.time_range)).unwrap_or_default();
    let range = (range.key() != "all_time").then(|| {
        let window = Window::resolve(range, zone.clone(), now, None, false);
        (naive(window.current.start), naive(window.current.end))
    });
    let records = records(&ctx.db, entity, visible, range).await?;
    let points = points(&records, group, value_of, how, zone);
    Ok(sort_and_limit(
        points,
        matches!(group, Group::Date(_)),
        &query.sort_order,
        query.limit,
    ))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn amsterdam() -> TimeZone {
        TimeZone::get("Europe/Amsterdam").expect("a zone")
    }

    fn deal(at: &str, status: &str, amount: f64, probability: f64) -> Point {
        Point {
            at: Some(at.parse().expect("a moment")),
            status: Some(status.to_owned()),
            amount: Some(amount),
            probability: Some(probability),
            ..Point::default()
        }
    }

    #[test]
    fn a_chart_config_takes_the_defaults() {
        let query = ChartQuery::from_json(&json!({ "entity": "opportunity", "limit": 5 }));
        assert_eq!(query.metric, "count");
        assert_eq!(query.time_range, "last_30_days");
        assert_eq!(query.group_by, "day");
        assert_eq!(query.limit, Some(5));
        assert_eq!(ChartQuery::from_json(&json!({ "limit": 0 })).limit, None);
    }

    #[test]
    fn records_group_by_day_in_the_workspace_zone() {
        // 23:30 UTC on the 9th is already the 10th in Amsterdam.
        let records = [
            deal("2026-03-09T23:30:00Z", "open", 100.0, 50.0),
            deal("2026-03-10T08:00:00Z", "won", 300.0, 100.0),
            deal("2026-03-11T08:00:00Z", "lost", 50.0, 0.0),
        ];
        let (value_of, how) = plan(Entity::Deal, "amount", "sum").expect("a plan");
        let series = sort_and_limit(
            points(
                &records,
                Group::Date(Bucket::Day),
                value_of,
                how,
                &amsterdam(),
            ),
            true,
            "asc",
            Some(1),
        );
        assert_eq!(
            series,
            vec![
                ChartPoint {
                    label: "2026-03-10".to_owned(),
                    value: 400.0
                },
                ChartPoint {
                    label: "2026-03-11".to_owned(),
                    value: 50.0
                },
            ]
        );
        let (value_of, how) = plan(Entity::Deal, "weighted_amount", "sum").expect("a plan");
        let by_status = sort_and_limit(
            points(&records, Group::Status, value_of, how, &amsterdam()),
            false,
            "desc",
            Some(2),
        );
        assert_eq!(
            by_status,
            vec![
                ChartPoint {
                    label: "won".to_owned(),
                    value: 300.0
                },
                ChartPoint {
                    label: "open".to_owned(),
                    value: 50.0
                },
            ]
        );
        let week = points(
            &records,
            Group::Date(Bucket::Week),
            |_| Some(1.0),
            Combine::Count,
            &amsterdam(),
        );
        assert_eq!(
            week,
            vec![ChartPoint {
                label: "2026-03-09".to_owned(),
                value: 3.0
            }]
        );
    }

    #[test]
    fn unknown_metrics_and_groupings_are_empty() {
        assert!(plan(Entity::Lead, "amount", "sum").is_none());
        assert!(plan(Entity::Activity, "count", "sum").is_some());
        assert_eq!(Group::parse("hour"), Some(Group::Date(Bucket::Day)));
        assert_eq!(Group::parse("health"), None);
        assert_eq!(Entity::parse("customers"), None);
        assert!((combine(&[1.0, 4.0], Combine::Avg) - 2.5).abs() < f64::EPSILON);
        assert!((combine(&[1.0, 4.0], Combine::Max) - 4.0).abs() < f64::EPSILON);
        assert!(combine(&[], Combine::Avg).abs() < f64::EPSILON);
    }
}
