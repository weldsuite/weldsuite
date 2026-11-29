//! The data behind the WeldFlow analytics charts
//! (`POST /api/project-analytics/reports/:id/charts-data`), computed from the
//! live tenant tables (`projects`, `tasks`, `time_entries`, `milestones`).
//!
//! On Global the points came from Cloudflare's analytics store (R2 SQL over
//! per-event rows); the Kubernetes editions have no such store, so every
//! metric is derived from the tables themselves. The old worker's definitions
//! carry over: the metric ids, the percent metrics (a ratio of two sums, times
//! 100, rounded to 2 decimals), a time range that bounds the metric's date,
//! date buckets (day, week, month, quarter, year), a breakdown limited to its
//! largest groups, and the chart's calculation (sum, average, max, min, count)
//! for the measures (hours, cost, amounts). A date series is not limited: it
//! keeps the whole time range.
//!
//! Which date a row falls on in the time range: a project, a task and a time
//! entry's own date (`created_at`, `created_at`, `date`); a milestone's due
//! date; a completed task or milestone's completion date; an overdue task's
//! due date. Soft-deleted rows, and rows of deleted projects, stay out. A
//! metric or grouping that is unknown answers an empty series, not an error.
//!
//! The pure parts (time range, buckets, ordering, aggregation, scope) are
//! functions of their arguments and unit-tested below.

use std::collections::HashMap;

use sea_orm::prelude::BigDecimal;
use sea_orm::{ColumnTrait, DbErr, EntityTrait, FromQueryResult, QueryFilter, QuerySelect};
use serde_json::{Value, json};
use time::{Date, Duration, Month, OffsetDateTime, PrimitiveDateTime, Time};
use weldsuite_db::{PgPool, orm, utc_timestamp};
use weldsuite_flow_domain::js::number_value;
use weldsuite_schema::tenant::{milestones, projects, tasks, time_entries};

use crate::project_analytics::project_scope;
use crate::projects::normalize_project_status;

/// One chart's query (`chartDataQuerySchema`), the defaults applied.
#[derive(Debug, Clone)]
pub(crate) struct ChartQuery {
    pub entity: String,
    pub metric: String,
    pub time_range: String,
    pub group_by: String,
    pub aggregation: String,
    pub sort_order: String,
    pub limit: Option<usize>,
}

/// One point of a series.
#[derive(Debug, Clone, PartialEq)]
pub(crate) struct Point {
    pub label: String,
    pub value: f64,
}

impl Point {
    pub(crate) fn to_json(&self) -> Value {
        json!({ "label": self.label, "value": number_value(self.value) })
    }
}

/// The projects a chart reads.
#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) enum Scope {
    /// Every live project (`projects:scope:all`).
    All,
    /// These projects only.
    Ids(Vec<String>),
    /// Nothing the caller may read.
    Nothing,
}

/// The accessible projects (`None`: all), narrowed to `project` when the chart
/// asks for one.
pub(crate) fn resolve_scope(accessible: Option<Vec<String>>, project: Option<&str>) -> Scope {
    match (accessible, project) {
        (None, None) => Scope::All,
        (None, Some(project)) => Scope::Ids(vec![project.to_owned()]),
        (Some(ids), None) if ids.is_empty() => Scope::Nothing,
        (Some(ids), None) => Scope::Ids(ids),
        (Some(ids), Some(project)) if ids.iter().any(|id| id == project) => {
            Scope::Ids(vec![project.to_owned()])
        }
        (Some(_), Some(_)) => Scope::Nothing,
    }
}

// ── time ranges and buckets ─────────────────────────────────────────────────

/// `getDateRange`: the first and last day (UTC, inclusive) of a time range.
/// An unknown range reads as the last 30 days.
pub(crate) fn time_range_bounds(range: &str, today: Date) -> (Date, Date) {
    let days_back = |days: i64| today - Duration::days(days);
    let first_of =
        |year: i32, month: Month| Date::from_calendar_date(year, month, 1).unwrap_or(today);
    match range {
        "today" => (today, today),
        "yesterday" => (days_back(1), days_back(1)),
        "last_7_days" => (days_back(7), today),
        "last_14_days" => (days_back(14), today),
        "last_90_days" => (days_back(90), today),
        "last_180_days" => (days_back(180), today),
        "last_365_days" => (days_back(365), today),
        "this_month" => (first_of(today.year(), today.month()), today),
        "this_quarter" => {
            let first = Month::try_from((u8::from(today.month()) - 1) / 3 * 3 + 1)
                .unwrap_or(Month::January);
            (first_of(today.year(), first), today)
        }
        "this_year" => (first_of(today.year(), Month::January), today),
        "last_year" => {
            let year = today.year() - 1;
            (
                first_of(year, Month::January),
                Date::from_calendar_date(year, Month::December, 31).unwrap_or(today),
            )
        }
        "all_time" => (
            Date::from_calendar_date(1970, Month::January, 1).unwrap_or(today),
            today,
        ),
        // `last_30_days` and anything unknown.
        _ => (days_back(30), today),
    }
}

/// How a date series is bucketed.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum Bucket {
    Day,
    Week,
    Month,
    Quarter,
    Year,
}

impl Bucket {
    /// The bucket of a `groupBy` that names one; the rows carry a calendar
    /// date only, so `hour` falls back to days.
    fn parse(group_by: &str) -> Option<Self> {
        match group_by {
            "day" | "date" | "hour" => Some(Self::Day),
            "week" => Some(Self::Week),
            "month" => Some(Self::Month),
            "quarter" => Some(Self::Quarter),
            "year" => Some(Self::Year),
            _ => None,
        }
    }
}

/// The label of the bucket a day belongs to; labels sort chronologically:
/// `YYYY-MM-DD`, the Monday of the week, `YYYY-MM`, `YYYY-Qn`, `YYYY`.
pub(crate) fn bucket_label(day: Date, bucket: Bucket) -> String {
    let (year, month) = (day.year(), u8::from(day.month()));
    match bucket {
        Bucket::Day => format!("{year:04}-{month:02}-{:02}", day.day()),
        Bucket::Week => {
            let monday = day - Duration::days(i64::from(day.weekday().number_days_from_monday()));
            format!(
                "{:04}-{:02}-{:02}",
                monday.year(),
                u8::from(monday.month()),
                monday.day()
            )
        }
        Bucket::Month => format!("{year:04}-{month:02}"),
        Bucket::Quarter => format!("{year:04}-Q{}", (month - 1) / 3 + 1),
        Bucket::Year => format!("{year:04}"),
    }
}

// ── grouping, aggregation, ordering ─────────────────────────────────────────

/// What a series is grouped by.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum Group {
    Date(Bucket),
    Status,
    Priority,
    Category,
    Health,
    Assignee,
    Project,
}

impl Group {
    fn parse(group_by: &str) -> Option<Self> {
        if let Some(bucket) = Bucket::parse(group_by) {
            return Some(Self::Date(bucket));
        }
        match group_by {
            "status" => Some(Self::Status),
            "priority" => Some(Self::Priority),
            "category" | "type" => Some(Self::Category),
            "health" => Some(Self::Health),
            "assignee" => Some(Self::Assignee),
            "project" => Some(Self::Project),
            _ => None,
        }
    }
}

/// How the values of a group combine into its point.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum Combine {
    Sum,
    Avg,
    Max,
    Min,
    /// The number of rows.
    Count,
    /// `sum(num) / sum(den) * 100`.
    Ratio,
}

/// The calculation a measure (hours, cost, amount) takes from the chart's
/// `aggregation`: sum (also for anything unknown), average, max, min, count.
fn measure_combine(aggregation: &str) -> Combine {
    match aggregation {
        "average" | "avg" => Combine::Avg,
        "max" => Combine::Max,
        "min" => Combine::Min,
        "count" => Combine::Count,
        _ => Combine::Sum,
    }
}

/// A row ready to be grouped: where it falls, and its values.
#[derive(Debug, Clone, Default)]
struct Row {
    day: Option<Date>,
    status: Option<String>,
    priority: Option<String>,
    category: Option<String>,
    health: Option<String>,
    assignee: Option<String>,
    project: Option<String>,
    /// The value, or a ratio's numerator.
    num: f64,
    /// A ratio's denominator.
    den: f64,
}

impl Row {
    /// A row's group label, `None` for a date group of a row without a date.
    fn label(&self, group: Group) -> Option<String> {
        let text = |value: &Option<String>| {
            Some(
                value
                    .as_deref()
                    .filter(|v| !v.is_empty())
                    .unwrap_or("unknown")
                    .to_owned(),
            )
        };
        match group {
            Group::Date(bucket) => self.day.map(|day| bucket_label(day, bucket)),
            Group::Status => text(&self.status),
            Group::Priority => text(&self.priority),
            Group::Category => text(&self.category),
            Group::Health => text(&self.health),
            Group::Assignee => text(&self.assignee),
            Group::Project => text(&self.project),
        }
    }
}

/// `round(value * 100) / 100`.
fn round2(value: f64) -> f64 {
    (value * 100.0).round() / 100.0
}

/// One group's value.
#[allow(clippy::cast_precision_loss)] // a row count
fn combine_rows(rows: &[&Row], combine: Combine) -> f64 {
    let values = || rows.iter().map(|row| row.num);
    match combine {
        Combine::Sum => values().sum(),
        Combine::Count => rows.len() as f64,
        Combine::Avg if rows.is_empty() => 0.0,
        Combine::Avg => values().sum::<f64>() / rows.len() as f64,
        Combine::Max => values().fold(f64::NEG_INFINITY, f64::max),
        Combine::Min => values().fold(f64::INFINITY, f64::min),
        Combine::Ratio => {
            let den: f64 = rows.iter().map(|row| row.den).sum();
            if den > 0.0 {
                round2(values().sum::<f64>() / den * 100.0)
            } else {
                0.0
            }
        }
    }
}

/// Groups the rows and combines each group.
fn group_rows(rows: &[Row], group: Group, combine: Combine) -> Vec<Point> {
    let mut groups: HashMap<String, Vec<&Row>> = HashMap::new();
    for row in rows {
        if let Some(label) = row.label(group) {
            groups.entry(label).or_default().push(row);
        }
    }
    groups
        .into_iter()
        .map(|(label, rows)| Point {
            label,
            value: round2(combine_rows(&rows, combine)),
        })
        .collect()
}

/// `sortAndLimit`: a date series keeps its whole range, in date order
/// (`desc`, else ascending); any other series is ordered by value (ties by
/// label) and cut to the first `limit`.
pub(crate) fn sort_and_limit(
    mut points: Vec<Point>,
    is_date: bool,
    sort_order: &str,
    limit: Option<usize>,
) -> Vec<Point> {
    let descending = sort_order == "desc";
    // A time series shows its whole range: "Maximum items" caps categories only
    // (as WeldDesk custom reports do), else "Last 30 days, by day" would show 10 days.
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

// ── metrics ─────────────────────────────────────────────────────────────────

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum Entity {
    Project,
    Task,
    TimeEntry,
    Milestone,
}

impl Entity {
    fn parse(entity: &str) -> Option<Self> {
        match entity {
            "project" | "projects" => Some(Self::Project),
            "task" | "tasks" => Some(Self::Task),
            "time_entry" | "time_entries" => Some(Self::TimeEntry),
            "milestone" | "milestones" => Some(Self::Milestone),
            _ => None,
        }
    }
}

/// What a metric computes: how its rows combine, and the grouping it fixes
/// (`projects_by_status` is always by status).
struct Plan {
    /// `None`: a measure that follows the chart's calculation.
    combine: Option<Combine>,
    group: Option<Group>,
}

/// The metric ids the builder offers, per entity; `None` for any other.
fn plan(entity: Entity, metric: &str) -> Option<Plan> {
    let fixed = |combine, group| {
        Some(Plan {
            combine: Some(combine),
            group,
        })
    };
    match (entity, metric) {
        (Entity::Project, "total_projects" | "active_projects")
        | (Entity::Task, "total_tasks" | "completed_tasks" | "overdue_tasks")
        | (Entity::Milestone, "total_milestones" | "completed_milestones" | "overdue_milestones") => {
            fixed(Combine::Sum, None)
        }
        (Entity::Project, "projects_by_status") | (Entity::Milestone, "milestones_by_status") => {
            fixed(Combine::Sum, Some(Group::Status))
        }
        (Entity::Project, "projects_by_health") => fixed(Combine::Sum, Some(Group::Health)),
        (Entity::Project, "projects_by_day") | (Entity::Task, "tasks_by_day" | "throughput") => {
            fixed(Combine::Sum, Some(Group::Date(Bucket::Day)))
        }
        (Entity::Project, "completion_rate" | "hours_utilization")
        | (Entity::Task, "estimation_accuracy")
        | (Entity::TimeEntry, "utilization_rate")
        | (Entity::Milestone, "on_time_milestones") => fixed(Combine::Ratio, None),
        (Entity::Project, "avg_progress") | (Entity::Milestone, "avg_milestone_progress") => {
            fixed(Combine::Avg, None)
        }
        (Entity::Project, "budget_utilization")
        | (
            Entity::TimeEntry,
            "total_hours" | "billable_hours" | "non_billable_hours" | "total_cost",
        ) => Some(Plan {
            combine: None,
            group: None,
        }),
        (Entity::Task, "tasks_by_status") => fixed(Combine::Sum, Some(Group::Status)),
        (Entity::Task, "tasks_by_priority") => fixed(Combine::Sum, Some(Group::Priority)),
        (Entity::Task, "tasks_by_type") => fixed(Combine::Sum, Some(Group::Category)),
        (Entity::TimeEntry, "hours_by_day") => Some(Plan {
            combine: None,
            group: Some(Group::Date(Bucket::Day)),
        }),
        _ => None,
    }
}

/// What a chart's series is grouped by. A metric that fixes its grouping keeps
/// it, except that a metric over time (`tasks_by_day`, `throughput`, ...)
/// follows the chosen period: by day unless the chart asks for a week, month,
/// quarter or year. Any other metric uses the chart's `groupBy`.
fn series_group(fixed: Option<Group>, group_by: &str) -> Option<Group> {
    match fixed {
        Some(Group::Date(day)) => match Group::parse(group_by) {
            Some(period @ Group::Date(_)) => Some(period),
            _ => Some(Group::Date(day)),
        },
        Some(group) => Some(group),
        None => Group::parse(group_by),
    }
}

/// The series of one chart; empty for an unknown entity, metric or grouping.
pub(crate) async fn chart_points(
    db: &PgPool,
    query: &ChartQuery,
    scope: &Scope,
    now: OffsetDateTime,
) -> Result<Vec<Point>, DbErr> {
    let Some(entity) = Entity::parse(&query.entity) else {
        return Ok(Vec::new());
    };
    let Some(plan) = plan(entity, &query.metric) else {
        return Ok(Vec::new());
    };
    let (all, ids) = match scope {
        Scope::Nothing => return Ok(Vec::new()),
        Scope::All => (true, Vec::new()),
        Scope::Ids(ids) => (false, ids.clone()),
    };
    let Some(group) = series_group(plan.group, &query.group_by) else {
        return Ok(Vec::new());
    };
    let combine = plan
        .combine
        .unwrap_or_else(|| measure_combine(&query.aggregation));
    let (first, last) = time_range_bounds(&query.time_range, now.date());
    let window = Window::of(first, last, now);
    let db = &orm(db);
    let rows = match entity {
        Entity::Project => project_rows(db, (all, &ids), &query.metric, &window).await?,
        Entity::Task => task_rows(db, (all, &ids), &query.metric, &window).await?,
        Entity::TimeEntry => time_entry_rows(db, (all, &ids), &query.metric, &window).await?,
        Entity::Milestone => milestone_rows(db, (all, &ids), &query.metric, &window).await?,
    };
    // `count` of a measure counts rows, whatever their value.
    let points = group_rows(&rows, group, combine);
    Ok(sort_and_limit(
        points,
        matches!(group, Group::Date(_)),
        &query.sort_order,
        query.limit,
    ))
}

/// The time range as the timestamps and days the tables are filtered by.
struct Window {
    first: Date,
    last: Date,
    /// `first` 00:00 and the day after `last` 00:00, for timestamp columns.
    from: PrimitiveDateTime,
    until: PrimitiveDateTime,
    now: PrimitiveDateTime,
}

impl Window {
    fn of(first: Date, last: Date, now: OffsetDateTime) -> Self {
        let midnight =
            |day: Date| utc_timestamp(PrimitiveDateTime::new(day, Time::MIDNIGHT).assume_utc());
        Self {
            first,
            last,
            from: midnight(first),
            until: midnight(last + Duration::days(1)),
            now: utc_timestamp(now),
        }
    }
}

fn decimal(value: &BigDecimal) -> f64 {
    value.to_string().parse().unwrap_or(0.0)
}

fn decimal_or_zero(value: Option<&BigDecimal>) -> f64 {
    value.map_or(0.0, decimal)
}

#[derive(FromQueryResult)]
struct ProjectRow {
    created_at: PrimitiveDateTime,
    id: String,
    status: String,
    health: Option<String>,
    manager: Option<String>,
    is_active: bool,
    progress: BigDecimal,
    actual_amount: Option<BigDecimal>,
    budgeted_hours: Option<BigDecimal>,
    actual_hours: Option<BigDecimal>,
}

async fn project_rows(
    db: &sea_orm::DatabaseConnection,
    (all, ids): (bool, &[String]),
    metric: &str,
    window: &Window,
) -> Result<Vec<Row>, DbErr> {
    use projects::Column;
    let found: Vec<ProjectRow> = projects::Entity::find()
        .select_only()
        .column(Column::CreatedAt)
        .column(Column::Id)
        .column(Column::Status)
        .column(Column::Health)
        .column_as(Column::ProjectManagerId, "manager")
        .column(Column::IsActive)
        .column(Column::Progress)
        .column(Column::ActualAmount)
        .column(Column::BudgetedHours)
        .column(Column::ActualHours)
        .filter(Column::DeletedAt.is_null())
        .filter(project_scope(Column::Id, all, ids))
        .filter(Column::CreatedAt.gte(window.from))
        .filter(Column::CreatedAt.lt(window.until))
        .into_model()
        .all(db)
        .await?;
    Ok(found
        .into_iter()
        .filter_map(|project| {
            let status = normalize_project_status(&project.status);
            let closed = matches!(status.as_str(), "Completed" | "Cancelled" | "Closed");
            let (num, den) = match metric {
                "active_projects" if !project.is_active || closed => return None,
                "completion_rate" => (f64::from(u8::from(status == "Completed")), 1.0),
                "hours_utilization" => {
                    let budget = decimal_or_zero(project.budgeted_hours.as_ref());
                    if budget <= 0.0 {
                        return None;
                    }
                    (decimal_or_zero(project.actual_hours.as_ref()), budget)
                }
                "avg_progress" => (decimal(&project.progress), 0.0),
                "budget_utilization" => (decimal_or_zero(project.actual_amount.as_ref()), 0.0),
                _ => (1.0, 0.0),
            };
            Some(Row {
                day: Some(project.created_at.date()),
                status: Some(status),
                health: project.health,
                assignee: project.manager,
                project: Some(project.id),
                num,
                den,
                ..Row::default()
            })
        })
        .collect())
}

#[derive(FromQueryResult)]
struct TaskRow {
    created_at: PrimitiveDateTime,
    completed_date: Option<PrimitiveDateTime>,
    due_date: Option<PrimitiveDateTime>,
    project_id: Option<String>,
    status: String,
    priority: String,
    kind: Option<String>,
    category: Option<String>,
    assignee_id: Option<String>,
    estimated_hours: Option<BigDecimal>,
    actual_hours: Option<BigDecimal>,
}

async fn task_rows(
    db: &sea_orm::DatabaseConnection,
    (all, ids): (bool, &[String]),
    metric: &str,
    window: &Window,
) -> Result<Vec<Row>, DbErr> {
    use tasks::Column;
    // The date a metric is placed on: when a task was completed, when an open
    // one fell due, else when it was created.
    let basis = match metric {
        "completed_tasks" | "throughput" => Column::CompletedDate,
        "overdue_tasks" => Column::DueDate,
        _ => Column::CreatedAt,
    };
    let mut select = tasks::Entity::find()
        .select_only()
        .column(Column::CreatedAt)
        .column(Column::CompletedDate)
        .column(Column::DueDate)
        .column(Column::ProjectId)
        .column(Column::Status)
        .column(Column::Priority)
        .column_as(Column::Type, "kind")
        .column(Column::Category)
        .column(Column::AssigneeId)
        .column(Column::EstimatedHours)
        .column(Column::ActualHours)
        .filter(Column::DeletedAt.is_null())
        .filter(project_scope(Column::ProjectId, all, ids))
        .filter(basis.gte(window.from))
        .filter(basis.lt(window.until));
    select = match metric {
        "completed_tasks" | "throughput" => select.filter(Column::Status.eq("done")),
        "overdue_tasks" => select
            .filter(Column::Status.is_not_in(["done", "cancelled"]))
            .filter(Column::DueDate.lt(window.now)),
        _ => select,
    };
    let found: Vec<TaskRow> = select.into_model().all(db).await?;
    Ok(found
        .into_iter()
        .filter_map(|task| {
            let at = match metric {
                "completed_tasks" | "throughput" => task.completed_date?,
                "overdue_tasks" => task.due_date?,
                _ => task.created_at,
            };
            let (num, den) = if metric == "estimation_accuracy" {
                let estimate = decimal_or_zero(task.estimated_hours.as_ref());
                if estimate <= 0.0 {
                    return None;
                }
                (decimal_or_zero(task.actual_hours.as_ref()), estimate)
            } else {
                (1.0, 0.0)
            };
            Some(Row {
                day: Some(at.date()),
                status: Some(task.status),
                priority: Some(task.priority),
                category: task.kind.filter(|k| !k.is_empty()).or(task.category),
                assignee: task.assignee_id,
                project: task.project_id,
                num,
                den,
                ..Row::default()
            })
        })
        .collect())
}

#[derive(FromQueryResult)]
struct TimeEntryRow {
    date: Date,
    project_id: Option<String>,
    user_id: String,
    status: String,
    activity: Option<String>,
    billable: bool,
    duration: BigDecimal,
    cost: Option<BigDecimal>,
}

async fn time_entry_rows(
    db: &sea_orm::DatabaseConnection,
    (all, ids): (bool, &[String]),
    metric: &str,
    window: &Window,
) -> Result<Vec<Row>, DbErr> {
    use time_entries::Column;
    let found: Vec<TimeEntryRow> = time_entries::Entity::find()
        .select_only()
        .column(Column::Date)
        .column(Column::ProjectId)
        .column(Column::UserId)
        .column(Column::Status)
        .column(Column::Activity)
        .column(Column::Billable)
        .column(Column::Duration)
        .column(Column::Cost)
        .filter(Column::DeletedAt.is_null())
        .filter(project_scope(Column::ProjectId, all, ids))
        .filter(Column::Date.gte(window.first))
        .filter(Column::Date.lte(window.last))
        .into_model()
        .all(db)
        .await?;
    Ok(found
        .into_iter()
        .filter_map(|entry| {
            // `duration` is in minutes.
            let hours = decimal(&entry.duration) / 60.0;
            let (num, den) = match metric {
                "billable_hours" if !entry.billable => return None,
                "non_billable_hours" if entry.billable => return None,
                "total_cost" => (decimal_or_zero(entry.cost.as_ref()), 0.0),
                "utilization_rate" => (if entry.billable { hours } else { 0.0 }, hours),
                _ => (hours, 0.0),
            };
            Some(Row {
                day: Some(entry.date),
                status: Some(entry.status),
                category: entry.activity,
                assignee: Some(entry.user_id),
                project: entry.project_id,
                num,
                den,
                ..Row::default()
            })
        })
        .collect())
}

#[derive(FromQueryResult)]
struct MilestoneRow {
    project_id: String,
    due_date: PrimitiveDateTime,
    completed_at: Option<PrimitiveDateTime>,
    status: String,
    progress: BigDecimal,
    owner_id: Option<String>,
}

async fn milestone_rows(
    db: &sea_orm::DatabaseConnection,
    (all, ids): (bool, &[String]),
    metric: &str,
    window: &Window,
) -> Result<Vec<Row>, DbErr> {
    use milestones::Column;
    let basis = if metric == "completed_milestones" {
        Column::CompletedAt
    } else {
        Column::DueDate
    };
    let mut select = milestones::Entity::find()
        .select_only()
        .column(Column::ProjectId)
        .column(Column::DueDate)
        .column(Column::CompletedAt)
        .column(Column::Status)
        .column(Column::Progress)
        .column(Column::OwnerId)
        .filter(Column::DeletedAt.is_null())
        .filter(project_scope(Column::ProjectId, all, ids))
        .filter(basis.gte(window.from))
        .filter(basis.lt(window.until));
    select = match metric {
        "completed_milestones" | "on_time_milestones" => {
            select.filter(Column::Status.eq("completed"))
        }
        "overdue_milestones" => select
            .filter(Column::Status.ne("completed"))
            .filter(Column::DueDate.lt(window.now)),
        _ => select,
    };
    let found: Vec<MilestoneRow> = select.into_model().all(db).await?;
    Ok(found
        .into_iter()
        .filter_map(|milestone| {
            let at = if metric == "completed_milestones" {
                milestone.completed_at?
            } else {
                milestone.due_date
            };
            let (num, den) = match metric {
                // Completed on or before the due date, of the completed ones.
                "on_time_milestones" => (
                    f64::from(u8::from(
                        milestone
                            .completed_at
                            .is_none_or(|done| done <= milestone.due_date),
                    )),
                    1.0,
                ),
                "avg_milestone_progress" => (decimal(&milestone.progress), 0.0),
                _ => (1.0, 0.0),
            };
            Some(Row {
                day: Some(at.date()),
                status: Some(milestone.status),
                assignee: milestone.owner_id,
                project: Some(milestone.project_id),
                num,
                den,
                ..Row::default()
            })
        })
        .collect())
}

#[cfg(test)]
mod tests {

    use super::*;

    fn d(year: i32, month: u8, day: u8) -> Date {
        Date::from_calendar_date(year, Month::try_from(month).expect("test month"), day)
            .expect("test date")
    }

    fn point(label: &str, value: f64) -> Point {
        Point {
            label: label.to_owned(),
            value,
        }
    }

    #[test]
    fn time_ranges_bound_the_days() {
        let today = d(2026, 11, 29);
        assert_eq!(time_range_bounds("today", today), (today, today));
        assert_eq!(
            time_range_bounds("yesterday", today),
            (d(2026, 11, 28), d(2026, 11, 28))
        );
        assert_eq!(time_range_bounds("last_7_days", today).0, d(2026, 11, 22));
        assert_eq!(time_range_bounds("last_30_days", today).0, d(2026, 10, 30));
        assert_eq!(time_range_bounds("nonsense", today).0, d(2026, 10, 30));
        assert_eq!(time_range_bounds("this_month", today).0, d(2026, 11, 1));
        assert_eq!(time_range_bounds("this_quarter", today).0, d(2026, 10, 1));
        assert_eq!(time_range_bounds("this_year", today).0, d(2026, 1, 1));
        assert_eq!(
            time_range_bounds("last_year", today),
            (d(2025, 1, 1), d(2025, 12, 31))
        );
        assert_eq!(time_range_bounds("all_time", today).0, d(1970, 1, 1));
    }

    #[test]
    fn buckets_label_their_period() {
        let day = d(2026, 11, 29); // a Sunday
        assert_eq!(bucket_label(day, Bucket::Day), "2026-11-29");
        assert_eq!(bucket_label(day, Bucket::Week), "2026-11-23");
        assert_eq!(bucket_label(day, Bucket::Month), "2026-11");
        assert_eq!(bucket_label(day, Bucket::Quarter), "2026-Q4");
        assert_eq!(bucket_label(day, Bucket::Year), "2026");
        assert_eq!(bucket_label(d(2026, 1, 1), Bucket::Week), "2025-12-29");
    }

    #[test]
    fn a_metric_over_time_follows_the_chosen_period() {
        let daily = Some(Group::Date(Bucket::Day));
        assert_eq!(
            series_group(daily, "month"),
            Some(Group::Date(Bucket::Month))
        );
        assert_eq!(series_group(daily, "status"), daily);
        assert_eq!(series_group(daily, ""), daily);
        assert_eq!(
            series_group(Some(Group::Status), "week"),
            Some(Group::Status)
        );
        assert_eq!(series_group(None, "priority"), Some(Group::Priority));
        assert_eq!(series_group(None, "nonsense"), None);
    }

    #[test]
    fn a_date_series_keeps_its_whole_range_whatever_the_limit() {
        let points = vec![
            point("2026-11-02", 2.0),
            point("2026-11-01", 1.0),
            point("2026-11-03", 3.0),
        ];
        let asc = sort_and_limit(points.clone(), true, "asc", Some(2));
        assert_eq!(
            asc,
            vec![
                point("2026-11-01", 1.0),
                point("2026-11-02", 2.0),
                point("2026-11-03", 3.0)
            ]
        );
        let desc = sort_and_limit(points, true, "desc", Some(2));
        assert_eq!(
            desc,
            vec![
                point("2026-11-03", 3.0),
                point("2026-11-02", 2.0),
                point("2026-11-01", 1.0)
            ]
        );
    }

    #[test]
    fn other_series_sort_by_value_then_limit() {
        let points = vec![
            point("b", 2.0),
            point("a", 2.0),
            point("c", 5.0),
            point("d", 1.0),
        ];
        let desc = sort_and_limit(points.clone(), false, "desc", Some(2));
        assert_eq!(desc, vec![point("c", 5.0), point("a", 2.0)]);
        let asc = sort_and_limit(points, false, "asc", None);
        let labels: Vec<_> = asc.iter().map(|p| p.label.as_str()).collect();
        assert_eq!(labels, ["d", "a", "b", "c"]);
    }

    fn row(day: Date, status: &str, num: f64, den: f64) -> Row {
        Row {
            day: Some(day),
            status: Some(status.to_owned()),
            num,
            den,
            ..Row::default()
        }
    }

    #[test]
    fn groups_combine_by_calculation() {
        let rows = vec![
            row(d(2026, 11, 2), "open", 2.0, 4.0),
            row(d(2026, 11, 2), "open", 4.0, 4.0),
            row(d(2026, 11, 9), "done", 6.0, 0.0),
        ];
        let by_status = |combine| {
            let mut points = group_rows(&rows, Group::Status, combine);
            points.sort_by(|a, b| a.label.cmp(&b.label));
            points
        };
        assert_eq!(
            by_status(Combine::Sum),
            vec![point("done", 6.0), point("open", 6.0)]
        );
        assert_eq!(
            by_status(Combine::Avg),
            vec![point("done", 6.0), point("open", 3.0)]
        );
        assert_eq!(
            by_status(Combine::Max),
            vec![point("done", 6.0), point("open", 4.0)]
        );
        assert_eq!(
            by_status(Combine::Min),
            vec![point("done", 6.0), point("open", 2.0)]
        );
        assert_eq!(
            by_status(Combine::Count),
            vec![point("done", 1.0), point("open", 2.0)]
        );
        // 6 of 8 is 75 percent; a group without a denominator is 0.
        assert_eq!(
            by_status(Combine::Ratio),
            vec![point("done", 0.0), point("open", 75.0)]
        );
        let weeks = group_rows(&rows, Group::Date(Bucket::Week), Combine::Count);
        assert_eq!(weeks.len(), 2);
    }

    #[test]
    fn a_row_without_a_value_is_unknown() {
        let mut blank = row(d(2026, 11, 2), "", 1.0, 0.0);
        blank.priority = None;
        assert_eq!(blank.label(Group::Status).as_deref(), Some("unknown"));
        assert_eq!(blank.label(Group::Priority).as_deref(), Some("unknown"));
    }

    #[test]
    fn the_scope_is_the_accessible_projects_narrowed() {
        let mine = vec!["p1".to_owned(), "p2".to_owned()];
        assert_eq!(resolve_scope(None, None), Scope::All);
        assert_eq!(
            resolve_scope(None, Some("p9")),
            Scope::Ids(vec!["p9".to_owned()])
        );
        assert_eq!(resolve_scope(Some(vec![]), None), Scope::Nothing);
        assert_eq!(
            resolve_scope(Some(mine.clone()), None),
            Scope::Ids(mine.clone())
        );
        assert_eq!(
            resolve_scope(Some(mine.clone()), Some("p2")),
            Scope::Ids(vec!["p2".to_owned()])
        );
        assert_eq!(resolve_scope(Some(mine), Some("p9")), Scope::Nothing);
    }

    #[test]
    fn every_builder_metric_has_a_plan() {
        let offered = [
            (
                Entity::Project,
                "total_projects active_projects projects_by_status projects_by_health completion_rate budget_utilization hours_utilization avg_progress projects_by_day",
            ),
            (
                Entity::Task,
                "total_tasks completed_tasks overdue_tasks tasks_by_status tasks_by_priority tasks_by_type throughput estimation_accuracy tasks_by_day",
            ),
            (
                Entity::TimeEntry,
                "total_hours billable_hours non_billable_hours utilization_rate total_cost hours_by_day",
            ),
            (
                Entity::Milestone,
                "total_milestones milestones_by_status completed_milestones overdue_milestones on_time_milestones avg_milestone_progress",
            ),
        ];
        for (entity, metrics) in offered {
            for metric in metrics.split(' ') {
                assert!(plan(entity, metric).is_some(), "{metric}");
            }
        }
        assert!(plan(Entity::Task, "total_hours").is_none());
        assert_eq!(measure_combine("average"), Combine::Avg);
        assert_eq!(measure_combine("whatever"), Combine::Sum);
    }
}
