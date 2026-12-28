//! WeldHR's analytics (ADR EVT-023): the metrics of its Analytics overview,
//! on the shared `weldsuite-analytics` crate, read live from the tenant
//! database.
//!
//! | Metric | What it counts |
//! |---|---|
//! | `hr.headcount` | Employees who work here right now |
//! | `hr.new_hires` | Employees who started in the range |
//! | `hr.leavers` | Employees whose last day fell in the range |
//! | `hr.absence_rate` | Sick days out of the days people were employed |
//! | `hr.sick_reports` | Sick reports that started in the range |
//! | `hr.leave_days` | Days of approved leave that started in the range |
//!
//! - **Numbers follow access**: only the employees of the legal entities the
//!   caller's own employee list shows ([`HrAnalytics::entities`]), and a
//!   metric over records the caller may not read is refused
//!   ([`HrAnalytics`]'s flags).
//! - **Deleted employees count nowhere**, nor do their absences and leave.
//! - **Employed** runs from the start date (the day the employee was added,
//!   without one) to the end date, both included. Someone terminated without
//!   an end date can't be placed in time and stays out of the absence rate
//!   and the leavers.
//! - **The absence rate counts calendar days**, whole ones, as an open sick
//!   report has no hours; days after today are in neither side of it.
//!
//! These columns are dates, not moments: they need no time zone. A
//! workspace's employees are few enough to tally here.

use std::collections::HashMap;
use std::sync::{Arc, LazyLock};

use async_trait::async_trait;
use jiff::SignedDuration;
use jiff::civil::Date;
use jiff::tz::TimeZone;
use sea_orm::sea_query::{Expr, Func};
use sea_orm::{ColumnTrait, Condition, DbErr, EntityTrait, QueryFilter, QuerySelect};
use time::PrimitiveDateTime;
use weldsuite_analytics::catalogue::Polarity;
use weldsuite_analytics::labels::{name_rows, name_unset};
use weldsuite_analytics::metric::{Metric, MetricAnswer, MetricQuery, OverviewLayout};
use weldsuite_analytics::range::Days;
use weldsuite_analytics::tally::{Placed, Tally, assemble, moment};
use weldsuite_analytics::{
    AccessScope, AnalyticsApp, AnalyticsError, AppContext, Catalogue, CountTally, MetricKind,
    MetricSpec, MetricValue, RatioTally, RowAccess, Via,
};
use weldsuite_db::{PgPool, orm};
use weldsuite_legal_entities::{
    EntityScopeCondition, LegalEntityApp, RequestEntity, default_entity_id_for,
    entity_scope_condition, load_entity_access, request_entity_scope,
};
use weldsuite_permissions::ResolvedPermissions;
use weldsuite_schema::tenant::{
    hr_absences as absences, hr_departments as departments, hr_employees as employees,
    hr_leave_requests as leave, hr_leave_types as leave_types,
};

/// WeldHR as an analytics app: `weldhr:analytics:read`, metrics `hr.*`.
pub const APP: AnalyticsApp = AnalyticsApp::new("weldhr", "hr");

/// The overview page at `/weldhr/analytics`.
pub const LAYOUT: OverviewLayout = OverviewLayout {
    kpis: &[
        HEADCOUNT.id,
        NEW_HIRES.id,
        LEAVERS.id,
        ABSENCE_RATE.id,
        SICK_REPORTS.id,
        LEAVE_DAYS.id,
    ],
    series: &[NEW_HIRES.id, LEAVERS.id, ABSENCE_RATE.id, LEAVE_DAYS.id],
    breakdowns: &[
        (HEADCOUNT.id, "department"),
        (HEADCOUNT.id, "employment_type"),
        (ABSENCE_RATE.id, "department"),
        (LEAVE_DAYS.id, "leave_type"),
        (LEAVERS.id, "department"),
    ],
    breakdown_limit: 10,
};

const DIMENSIONS: &[&str] = &["department", "employment_type"];
const FILTERS: &[&str] = &["departmentId"];

const HEADCOUNT: MetricSpec = MetricSpec {
    polarity: Polarity::Neutral,
    buckets: &[],
    dimensions: DIMENSIONS,
    filters: FILTERS,
    compare: false,
    ..MetricSpec::count(
        "hr.headcount",
        "hr.headcount",
        "How many employees there are right now, whatever the range, those being onboarded, on leave or on their way out included; terminated employees are left out.",
    )
};

const NEW_HIRES: MetricSpec = MetricSpec {
    polarity: Polarity::Neutral,
    dimensions: DIMENSIONS,
    filters: FILTERS,
    headline: true,
    ..MetricSpec::count(
        "hr.new_hires",
        "hr.newHires",
        "How many employees started in the range, by their start date; employees without one are left out.",
    )
};

const LEAVERS: MetricSpec = MetricSpec {
    polarity: Polarity::LowerIsBetter,
    dimensions: DIMENSIONS,
    filters: FILTERS,
    headline: true,
    ..MetricSpec::count(
        "hr.leavers",
        "hr.leavers",
        "How many employees left in the range, by their end date, up to today; employees without one are left out.",
    )
};

const ABSENCE_RATE: MetricSpec = MetricSpec {
    kind: MetricKind::Ratio,
    polarity: Polarity::LowerIsBetter,
    dimensions: DIMENSIONS,
    filters: FILTERS,
    headline: true,
    ..MetricSpec::count(
        "hr.absence_rate",
        "hr.absenceRate",
        "The share of the calendar days people were employed in the range, up to today, that they were reported sick.",
    )
};

const SICK_REPORTS: MetricSpec = MetricSpec {
    polarity: Polarity::LowerIsBetter,
    dimensions: DIMENSIONS,
    filters: FILTERS,
    ..MetricSpec::count(
        "hr.sick_reports",
        "hr.sickReports",
        "How many sick reports started in the range, by their first day.",
    )
};

const LEAVE_DAYS: MetricSpec = MetricSpec {
    polarity: Polarity::Neutral,
    dimensions: &["leave_type", "department", "employment_type"],
    filters: FILTERS,
    ..MetricSpec::count(
        "hr.leave_days",
        "hr.leaveDays",
        "How many days the approved leave that starts in the range takes, all of them on its first day, rounded to whole days.",
    )
};

/// What the HR metrics read with.
#[derive(Debug, Clone)]
pub struct HrAnalytics {
    pub db: PgPool,
    /// The legal entities whose employees the caller's lists show.
    pub entities: EntityScopeCondition,
    /// Whether the caller may read employees (`employees:read`).
    pub employees: bool,
    /// Whether they may read sick reports (`absences:read`).
    pub absences: bool,
    /// Whether they may read leave (`leave:read`).
    pub leave: bool,
}

impl HrAnalytics {
    /// The caller of these metrics.
    pub fn scope(
        &self,
        workspace_id: impl Into<String>,
        user_id: Option<String>,
        via: Via,
    ) -> AccessScope {
        let rows = match &self.entities {
            EntityScopeCondition::All => RowAccess::All,
            EntityScopeCondition::Nothing => RowAccess::Nothing,
            EntityScopeCondition::In { ids, .. } => {
                RowAccess::Within(ids.iter().cloned().collect())
            }
        };
        AccessScope::new(workspace_id, user_id, via, rows)
    }

    fn may_read(&self, metric: HrMetric) -> bool {
        self.employees
            && match metric {
                HrMetric::Headcount | HrMetric::NewHires | HrMetric::Leavers => true,
                HrMetric::AbsenceRate | HrMetric::SickReports => self.absences,
                HrMetric::LeaveDays => self.leave,
            }
    }

    /// The live employees the caller sees, of the query's department if it
    /// names one.
    async fn people(&self, query: &MetricQuery<'_>) -> Result<HashMap<String, Person>, DbErr> {
        use employees::Column;
        let department = query
            .filter("departmentId")
            .map(str::trim)
            .filter(|id| !id.is_empty());
        let rows: Vec<PersonRow> = employees::Entity::find()
            .select_only()
            .columns([
                Column::Id,
                Column::DepartmentId,
                Column::EmploymentType,
                Column::Status,
                Column::StartDate,
                Column::EndDate,
                Column::CreatedAt,
            ])
            .filter(Column::DeletedAt.is_null())
            .filter(self.entities.condition(Column::LegalEntityId))
            .filter(Condition::all().add_option(department.map(|id| Column::DepartmentId.eq(id))))
            .into_tuple()
            .all(&orm(&self.db))
            .await?;
        Ok(rows
            .into_iter()
            .map(
                |(id, department, employment_type, status, start, end, added)| {
                    let person = Person {
                        department,
                        employment_type,
                        terminated: status == "terminated",
                        start: start.and_then(civil),
                        end: end.and_then(civil),
                        added: moment(added).to_zoned(query.zone.clone()).date(),
                    };
                    (id, person)
                },
            )
            .collect())
    }
}

/// The legal entities whose employees `user` sees when no entity is named:
/// those where they act with their workspace role, as in the employee list
/// without an `X-Legal-Entity-Id`.
pub async fn entities_of(
    db: &PgPool,
    user: &str,
    permissions: ResolvedPermissions,
) -> Result<EntityScopeCondition, DbErr> {
    let access = load_entity_access(db, user, permissions).await?;
    let request = RequestEntity::unresolved(Arc::new(access), None);
    let scope = request_entity_scope(&request);
    let default = match &scope {
        Some(_) => default_entity_id_for(db, Some(LegalEntityApp::Weldhr)).await?,
        None => None,
    };
    Ok(entity_scope_condition(scope.as_deref(), default.as_deref()))
}

static CATALOGUE: LazyLock<Catalogue<HrAnalytics>> = LazyLock::new(|| {
    Catalogue::new(
        APP,
        vec![
            Box::new(HrMetric::Headcount),
            Box::new(HrMetric::NewHires),
            Box::new(HrMetric::Leavers),
            Box::new(HrMetric::AbsenceRate),
            Box::new(HrMetric::SickReports),
            Box::new(HrMetric::LeaveDays),
        ],
    )
    .expect("WeldHR's analytics catalogue is valid")
});

#[async_trait]
impl AppContext for HrAnalytics {
    fn catalogue() -> &'static Catalogue<Self> {
        &CATALOGUE
    }

    fn layout() -> &'static OverviewLayout {
        &LAYOUT
    }

    fn db(&self) -> &PgPool {
        &self.db
    }

    async fn earliest_day(&self, _zone: &TimeZone) -> Result<Option<Date>, DbErr> {
        let first: Option<Option<time::Date>> = employees::Entity::find()
            .select_only()
            .expr(Func::min(Expr::col(employees::Column::StartDate)))
            .filter(employees::Column::DeletedAt.is_null())
            .filter(self.entities.condition(employees::Column::LegalEntityId))
            .into_tuple()
            .one(&orm(&self.db))
            .await?;
        Ok(first.flatten().and_then(civil))
    }
}

// ── dates ───────────────────────────────────────────────────────────────────

/// A `date` column's value as the ranges have it.
fn civil(date: time::Date) -> Option<Date> {
    let year = i16::try_from(date.year()).ok()?;
    let month = i8::try_from(u8::from(date.month())).ok()?;
    Date::new(year, month, i8::try_from(date.day()).ok()?).ok()
}

/// A range's day as a `date` column takes it.
fn column_date(date: Date) -> time::Date {
    let month = u8::try_from(date.month())
        .ok()
        .and_then(|month| time::Month::try_from(month).ok())
        .unwrap_or(time::Month::January);
    let day = u8::try_from(date.day()).unwrap_or(1);
    time::Date::from_calendar_date(i32::from(date.year()), month, day).unwrap_or(time::Date::MIN)
}

/// How many days `from..=to` holds; none when it ends before it starts.
fn days_in(from: Date, to: Date) -> i64 {
    from.until(to)
        .map_or(0, |span| i64::from(span.get_days()) + 1)
        .max(0)
}

/// Today in the workspace's time zone.
fn today(query: &MetricQuery<'_>) -> Date {
    query.now.to_zoned(query.zone.clone()).date()
}

/// The stretches of days a query wants a value for: its buckets, or the
/// whole period.
fn stretches(query: &MetricQuery<'_>) -> Vec<(Option<usize>, Days)> {
    let Some(buckets) = query.buckets else {
        return vec![(None, query.period.days)];
    };
    let day = |at: jiff::Timestamp| at.to_zoned(query.zone.clone()).date();
    buckets
        .spans()
        .iter()
        .enumerate()
        .map(|(index, span)| {
            let last = span
                .end
                .checked_sub(SignedDuration::from_nanos(1))
                .unwrap_or(span.start);
            let days = Days {
                from: day(span.start),
                to: day(last),
            };
            (Some(index), days)
        })
        .collect()
}

/// The bucket `date` falls in; `None` outside a series.
fn bucket_of(stretches: &[(Option<usize>, Days)], date: Date) -> Option<usize> {
    stretches
        .iter()
        .find(|(_, days)| days.from <= date && date <= days.to)
        .and_then(|(index, _)| *index)
}

// ── people ──────────────────────────────────────────────────────────────────

type PersonRow = (
    String,
    Option<String>,
    String,
    String,
    Option<time::Date>,
    Option<time::Date>,
    PrimitiveDateTime,
);

/// An employee as the metrics count them.
#[derive(Debug, Clone)]
struct Person {
    department: Option<String>,
    employment_type: String,
    terminated: bool,
    start: Option<Date>,
    end: Option<Date>,
    /// The day the record was made.
    added: Date,
}

impl Person {
    fn key(&self, dimension: Option<&str>) -> Option<String> {
        match dimension {
            Some("department") => self.department.clone().filter(|id| !id.trim().is_empty()),
            Some("employment_type") => Some(self.employment_type.clone()),
            _ => None,
        }
    }

    /// The days of `from..=to` they were employed; `None` when there are
    /// none, or when nobody noted when they left.
    fn employed(&self, from: Date, to: Date) -> Option<(Date, Date)> {
        if self.terminated && self.end.is_none() {
            return None;
        }
        let from = from.max(self.start.unwrap_or(self.added));
        let to = self.end.map_or(to, |end| to.min(end));
        (from <= to).then_some((from, to))
    }
}

/// One placed row that counts for one.
fn one(bucket: Option<usize>, key: Option<String>) -> Placed<CountTally> {
    Placed {
        bucket,
        key,
        tally: CountTally(1),
    }
}

/// Days of leave, half ones included, shown rounded.
#[derive(Debug, Clone, Copy, Default)]
struct LeaveDays(f64);

impl Tally for LeaveDays {
    fn value(&self) -> MetricValue {
        #[allow(clippy::cast_possible_truncation)] // a workspace's days of leave
        let days = self.0.round() as i64;
        MetricValue::count(days)
    }

    fn merged(&self, other: &Self) -> Self {
        Self(self.0 + other.0)
    }
}

// ── metrics ─────────────────────────────────────────────────────────────────

#[derive(Debug, Clone, Copy)]
enum HrMetric {
    Headcount,
    NewHires,
    Leavers,
    AbsenceRate,
    SickReports,
    LeaveDays,
}

/// The people whose `date` falls in the period, up to today.
fn dated(
    query: &MetricQuery<'_>,
    people: &HashMap<String, Person>,
    date: fn(&Person) -> Option<Date>,
) -> MetricAnswer {
    let stretches = stretches(query);
    let days = query.period.days;
    let last = days.to.min(today(query));
    let rows = people
        .values()
        .filter_map(|person| Some((person, date(person)?)))
        .filter(|(_, date)| days.from <= *date && *date <= last)
        .map(|(person, date)| one(bucket_of(&stretches, date), person.key(query.dimension())))
        .collect();
    assemble(query, rows)
}

/// The days people were employed in each stretch, and how many of those
/// they were reported sick.
fn absence_rate(
    query: &MetricQuery<'_>,
    people: &HashMap<String, Person>,
    sick: &[(String, Date, Option<Date>)],
) -> MetricAnswer {
    let today = today(query);
    let mut rows = Vec::new();
    for (bucket, days) in stretches(query) {
        let last = days.to.min(today);
        for person in people.values() {
            if let Some((from, to)) = person.employed(days.from, last) {
                rows.push(Placed {
                    bucket,
                    key: person.key(query.dimension()),
                    tally: RatioTally {
                        numerator: 0,
                        denominator: days_in(from, to),
                    },
                });
            }
        }
        for (employee, start, end) in sick {
            let Some(person) = people.get(employee) else {
                continue;
            };
            let Some((from, to)) = person.employed(days.from, last) else {
                continue;
            };
            let away = days_in(from.max(*start), end.map_or(to, |end| to.min(end)));
            if away > 0 {
                rows.push(Placed {
                    bucket,
                    key: person.key(query.dimension()),
                    tally: RatioTally {
                        numerator: away,
                        denominator: 0,
                    },
                });
            }
        }
    }
    assemble(query, rows)
}

impl HrAnalytics {
    /// The sick reports with a day in the period: who, from, up to and
    /// including (open: none).
    async fn sick(
        &self,
        query: &MetricQuery<'_>,
    ) -> Result<Vec<(String, Date, Option<Date>)>, DbErr> {
        use absences::Column;
        let days = query.period.days;
        let rows: Vec<(String, time::Date, Option<time::Date>)> = absences::Entity::find()
            .select_only()
            .columns([Column::EmployeeId, Column::StartDate, Column::EndDate])
            .filter(Column::StartDate.lte(column_date(days.to)))
            .filter(
                Condition::any()
                    .add(Column::EndDate.is_null())
                    .add(Column::EndDate.gte(column_date(days.from))),
            )
            .into_tuple()
            .all(&orm(&self.db))
            .await?;
        Ok(rows
            .into_iter()
            .filter_map(|(employee, start, end)| {
                Some((employee, civil(start)?, end.and_then(civil)))
            })
            .collect())
    }

    async fn leave_days(
        &self,
        query: &MetricQuery<'_>,
        people: &HashMap<String, Person>,
    ) -> Result<MetricAnswer, DbErr> {
        use leave::Column;
        let days = query.period.days;
        let requests: Vec<(String, String, time::Date, f64)> = leave::Entity::find()
            .select_only()
            .columns([
                Column::EmployeeId,
                Column::LeaveTypeId,
                Column::StartDate,
                Column::Days,
            ])
            .filter(Column::Status.eq("approved"))
            .filter(Column::StartDate.gte(column_date(days.from)))
            .filter(Column::StartDate.lte(column_date(days.to)))
            .into_tuple()
            .all(&orm(&self.db))
            .await?;
        let stretches = stretches(query);
        let rows = requests
            .into_iter()
            .filter_map(|(employee, leave_type, start, taken)| {
                let person = people.get(&employee)?;
                let key = match query.dimension() {
                    Some("leave_type") => Some(leave_type),
                    dimension => person.key(dimension),
                };
                Some(Placed {
                    bucket: bucket_of(&stretches, civil(start)?),
                    key,
                    tally: LeaveDays(taken),
                })
            })
            .collect();
        Ok(assemble(query, rows))
    }
}

#[async_trait]
impl Metric<HrAnalytics> for HrMetric {
    fn spec(&self) -> &'static MetricSpec {
        match self {
            Self::Headcount => &HEADCOUNT,
            Self::NewHires => &NEW_HIRES,
            Self::Leavers => &LEAVERS,
            Self::AbsenceRate => &ABSENCE_RATE,
            Self::SickReports => &SICK_REPORTS,
            Self::LeaveDays => &LEAVE_DAYS,
        }
    }

    async fn compute(
        &self,
        ctx: &HrAnalytics,
        query: &MetricQuery<'_>,
    ) -> Result<MetricAnswer, AnalyticsError> {
        if !ctx.may_read(*self) {
            return Err(AnalyticsError::Forbidden);
        }
        let people = ctx.people(query).await?;
        let mut answer = match self {
            Self::Headcount => {
                let rows = people
                    .values()
                    .filter(|person| !person.terminated)
                    .map(|person| one(None, person.key(query.dimension())))
                    .collect();
                assemble(query, rows)
            }
            Self::NewHires => dated(query, &people, |person| person.start),
            Self::Leavers => dated(query, &people, |person| person.end),
            Self::AbsenceRate => absence_rate(query, &people, &ctx.sick(query).await?),
            Self::SickReports => {
                let stretches = stretches(query);
                let days = query.period.days;
                let rows = ctx
                    .sick(query)
                    .await?
                    .into_iter()
                    .filter(|(_, start, _)| days.from <= *start && *start <= days.to)
                    .filter_map(|(employee, start, _)| {
                        let person = people.get(&employee)?;
                        Some(one(
                            bucket_of(&stretches, start),
                            person.key(query.dimension()),
                        ))
                    })
                    .collect();
                assemble(query, rows)
            }
            Self::LeaveDays => ctx.leave_days(query, &people).await?,
        };
        match query.dimension() {
            Some("department") => {
                let (id, name) = (departments::Column::Id, departments::Column::Name);
                name_rows::<departments::Entity>(&ctx.db, id, name, &mut answer).await?;
            }
            Some("leave_type") => {
                let (id, name) = (leave_types::Column::Id, leave_types::Column::Name);
                name_rows::<leave_types::Entity>(&ctx.db, id, name, &mut answer).await?;
            }
            _ => name_unset(&mut answer),
        }
        Ok(answer)
    }
}

#[cfg(test)]
mod tests {
    use jiff::civil::date;

    use super::*;

    fn person(start: Option<Date>, end: Option<Date>, terminated: bool) -> Person {
        Person {
            department: None,
            employment_type: "full_time".to_owned(),
            terminated,
            start,
            end,
            added: date(2026, 2, 1),
        }
    }

    #[test]
    fn the_catalogue_and_its_layout_are_valid() {
        let catalogue = HrAnalytics::catalogue();
        assert_eq!(catalogue.len(), 6);
        catalogue.check_layout(&LAYOUT).expect("a valid layout");
        assert_eq!(catalogue.headlines().count(), 3);
        for spec in catalogue.specs() {
            assert!(spec.description.ends_with('.'), "{}", spec.id);
            assert!(spec.takes_filter("departmentId"), "{}", spec.id);
        }
    }

    #[test]
    fn days_are_counted_with_both_ends() {
        assert_eq!(days_in(date(2026, 3, 1), date(2026, 3, 1)), 1);
        assert_eq!(days_in(date(2026, 2, 27), date(2026, 3, 2)), 4);
        assert_eq!(days_in(date(2025, 1, 1), date(2025, 12, 31)), 365);
        assert_eq!(days_in(date(2026, 3, 2), date(2026, 3, 1)), 0);
    }

    #[test]
    fn dates_round_trip_through_the_columns() {
        let day = date(2028, 2, 29);
        assert_eq!(civil(column_date(day)), Some(day));
    }

    #[test]
    fn employment_is_clipped_to_its_own_dates() {
        let (from, to) = (date(2026, 3, 1), date(2026, 3, 31));
        let started = person(Some(date(2026, 3, 10)), None, false);
        assert_eq!(started.employed(from, to), Some((date(2026, 3, 10), to)));
        let left = person(Some(date(2020, 1, 1)), Some(date(2026, 3, 5)), true);
        assert_eq!(left.employed(from, to), Some((from, date(2026, 3, 5))));
        // No start date: from the day they were added.
        let undated = person(None, None, false);
        assert_eq!(
            undated.employed(date(2026, 1, 1), to),
            Some((date(2026, 2, 1), to))
        );
        let gone = person(Some(date(2020, 1, 1)), Some(date(2026, 2, 5)), true);
        assert_eq!(gone.employed(from, to), None);
        // Nobody noted when they left.
        assert_eq!(person(None, None, true).employed(from, to), None);
    }
}
