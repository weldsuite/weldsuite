//! The response metrics (`form_responses`): counted, shared and timed in SQL
//! per bucket, per form or per source, following each form's Insights tab.

use std::collections::HashMap;

use async_trait::async_trait;
use jiff::Timestamp;
use sea_orm::sea_query::{Asterisk, Expr, Func};
use sea_orm::{ColumnTrait, Condition, DbErr, EntityTrait, QueryFilter, QuerySelect};
use time::OffsetDateTime;
use weldsuite_analytics::bucket::Bucket;
use weldsuite_analytics::catalogue::{DAY_WEEK_MONTH, Polarity};
use weldsuite_analytics::metric::{Grouping, Metric, MetricAnswer, MetricQuery};
use weldsuite_analytics::tally::{
    CountTally, DurationTally, Item, NONE, RatioTally, Tally, empty, group,
};
use weldsuite_analytics::{AnalyticsError, MetricKind, MetricSpec, RowAccess};
use weldsuite_db::{PgPool, orm};
use weldsuite_schema::tenant::{form_responses::Column, form_responses::Entity, forms};

use super::FormsAnalytics;

/// A forms metric's dimensions: the form, and (for responses) where the
/// respondent came from.
const FORM: &[&str] = &["form"];
const FORM_AND_SOURCE: &[&str] = &["form", "source"];

/// A forms metric's filter: one form.
const FILTERS: &[&str] = &["formId"];

/// When a completed response falls, as trusted SQL.
const SUBMITTED_AT_SQL: &str = r#""form_responses"."submitted_at""#;
/// When a response was started, as trusted SQL.
const STARTED_AT_SQL: &str = r#""form_responses"."started_at""#;

pub(crate) const RESPONSES: MetricSpec = MetricSpec {
    buckets: DAY_WEEK_MONTH,
    dimensions: FORM_AND_SOURCE,
    filters: FILTERS,
    headline: true,
    ..MetricSpec::count(
        "forms.responses",
        "forms.responses",
        "How many completed responses the forms received in the range, by the day each was submitted.",
    )
};

pub(crate) const STARTED: MetricSpec = MetricSpec {
    polarity: Polarity::Neutral,
    buckets: DAY_WEEK_MONTH,
    dimensions: FORM,
    filters: FILTERS,
    ..MetricSpec::count(
        "forms.started",
        "forms.started",
        "How many responses were started in the range, by the day each was started: everyone who saved progress or submitted, finished or not.",
    )
};

pub(crate) const COMPLETION_RATE: MetricSpec = MetricSpec {
    kind: MetricKind::Ratio,
    buckets: DAY_WEEK_MONTH,
    dimensions: FORM,
    filters: FILTERS,
    headline: true,
    ..MetricSpec::count(
        "forms.completion_rate",
        "forms.completionRate",
        "The share of the responses started in the range that were completed (a cohort of the starts, as each form's Insights tab shows it, so a response started in the range and finished later counts).",
    )
};

pub(crate) const TIME_TO_COMPLETE: MetricSpec = MetricSpec {
    kind: MetricKind::Duration,
    polarity: Polarity::LowerIsBetter,
    buckets: DAY_WEEK_MONTH,
    dimensions: FORM,
    filters: FILTERS,
    headline: true,
    ..MetricSpec::count(
        "forms.time_to_complete",
        "forms.timeToComplete",
        "How long a respondent took to complete a form, for the completed responses started in the range, as the median and the average in seconds (as each form's Insights tab shows it).",
    )
};

// ── which responses ─────────────────────────────────────────────────────────

/// The moment as a `timestamptz` value.
fn offset(at: Timestamp) -> OffsetDateTime {
    OffsetDateTime::from_unix_timestamp_nanos(at.as_nanosecond())
        .unwrap_or(OffsetDateTime::UNIX_EPOCH)
}

/// `column` from the start of the query's range (included) to its end
/// (excluded).
fn in_range(column: Column, query: &MetricQuery<'_>) -> Condition {
    Condition::all()
        .add(column.gte(offset(query.period.start)))
        .add(column.lt(offset(query.period.end)))
}

/// The responses a metric of `query` may count: those of the forms the
/// caller reads, narrowed to one form by the `formId` filter. `None` when the
/// caller reads none.
fn visible(query: &MetricQuery<'_>) -> Option<Condition> {
    let mut visible = Condition::all();
    match &query.scope.rows {
        RowAccess::Nothing | RowAccess::OwnedBy(_) => return None,
        RowAccess::Within(forms) if forms.is_empty() => return None,
        RowAccess::Within(forms) => {
            visible = visible.add(Column::FormId.is_in(forms.iter().cloned()));
        }
        RowAccess::All => {}
    }
    if let Some(form) = filter(query, "formId") {
        visible = visible.add(Column::FormId.eq(form));
    }
    Some(visible)
}

/// A filter's value as given, trimmed; `None` when empty.
fn filter<'a>(query: &'a MetricQuery<'_>, key: &str) -> Option<&'a str> {
    query
        .filter(key)
        .map(str::trim)
        .filter(|value| !value.is_empty())
}

/// The SQL of a dimension's key; `None` for a dimension the metric doesn't
/// take. The source is read as the Insights tab does: `metadata.source`,
/// `link` when missing or empty.
fn dimension_key(dimension: &str) -> Option<Expr> {
    match dimension {
        "form" => Some(Expr::col((Entity, Column::FormId))),
        "source" => Some(Expr::cust(
            r#"coalesce(nullif("form_responses"."metadata"->>'source', ''), 'link')"#,
        )),
        _ => None,
    }
}

/// The SQL of a bucket's key (`2026-03-09`), as `Buckets::index_of_key` reads
/// it, for the `timestamptz` column `at_sql`.
fn bucket_key(bucket: Bucket, at_sql: &str, query: &MetricQuery<'_>) -> Expr {
    Expr::cust(format!(
        "to_char({}, '{}')",
        bucket.sql_trunc(at_sql, false, query.zone),
        bucket.sql_key_format()
    ))
}

/// The SQL of the key `query`'s grouping cuts by: a bucket, a dimension, or
/// `None` for the total. `Err(())`: a dimension this metric doesn't take.
fn grouping_key(query: &MetricQuery<'_>, at_sql: &str) -> Result<Option<Expr>, ()> {
    match query.grouping {
        Grouping::Total => Ok(None),
        Grouping::Bucket(_) => query
            .buckets
            .map(|buckets| Some(bucket_key(buckets.bucket(), at_sql, query)))
            .ok_or(()),
        Grouping::Dimension(dimension) => dimension_key(dimension).map(Some).ok_or(()),
    }
}

// ── reading and answering ───────────────────────────────────────────────────

/// How many `rows` there are per `key`, and how many of them are completed.
async fn counts(
    db: &PgPool,
    rows: Condition,
    key: Option<Expr>,
) -> Result<Vec<(Option<String>, i64, i64)>, DbErr> {
    let select = Entity::find()
        .select_only()
        .column_as(
            key.clone().unwrap_or_else(|| Expr::cust("NULL::text")),
            "key",
        )
        .column_as(Expr::from(Func::count(Expr::col(Asterisk))), "total")
        .column_as(
            Expr::cust(r#"count(*) filter (where "form_responses"."status" = 'completed')"#),
            "completed",
        )
        .filter(rows);
    match key {
        Some(key) => select.group_by(key),
        None => select,
    }
    .into_tuple()
    .all(&orm(db))
    .await
}

/// The seconds of a duration in milliseconds, rounded.
fn seconds(milliseconds: i32) -> i64 {
    (i64::from(milliseconds).max(0) + 500) / 1000
}

/// Answers `query` from tallies already added up per key (a bucket's, a
/// dimension's, or `None` for the total).
fn answered<T: Tally>(
    query: &MetricQuery<'_>,
    spec: &MetricSpec,
    tallies: Vec<(Option<String>, T)>,
) -> MetricAnswer {
    let Grouping::Bucket(_) = query.grouping else {
        let items = tallies
            .into_iter()
            .map(|(key, tally)| Item {
                at: query.period.start,
                key,
                tally,
            })
            .collect();
        return group(query, items);
    };
    let Some(buckets) = query.buckets else {
        return empty(spec, query);
    };
    let mut points = vec![T::default(); buckets.len()];
    let mut total = T::default();
    for (key, tally) in &tallies {
        total = total.merged(tally);
        if let Some(index) = key.as_deref().and_then(|key| buckets.index_of_key(key)) {
            points[index] = points[index].merged(tally);
        }
    }
    MetricAnswer::series(total.value(), points.iter().map(Tally::value).collect())
}

/// Names a breakdown's rows: a form's title.
async fn relabel(
    db: &PgPool,
    query: &MetricQuery<'_>,
    mut answer: MetricAnswer,
) -> Result<MetricAnswer, DbErr> {
    let keys = answer.row_keys();
    let mut names = HashMap::new();
    if query.dimension() == Some("form") {
        let ids: Vec<&str> = keys
            .iter()
            .map(String::as_str)
            .filter(|key| *key != NONE)
            .collect();
        if !ids.is_empty() {
            let rows: Vec<(String, String)> = forms::Entity::find()
                .select_only()
                .columns([forms::Column::Id, forms::Column::Title])
                .filter(forms::Column::Id.is_in(ids))
                .into_tuple()
                .all(&orm(db))
                .await?;
            names.extend(
                rows.into_iter()
                    .filter(|(_, title)| !title.trim().is_empty())
                    .map(|(id, title)| (id, title.trim().to_owned())),
            );
        }
    }
    if keys.iter().any(|key| key == NONE) {
        names.insert(NONE.to_owned(), "Not set".to_owned());
    }
    answer.relabel(&names);
    Ok(answer)
}

/// Counts or shares: the responses of `rows` per key, as `tally` makes of a
/// key's (all, completed).
async fn tallied<T: Tally>(
    db: &PgPool,
    query: &MetricQuery<'_>,
    spec: &MetricSpec,
    rows: Condition,
    at_sql: &str,
    tally: fn(i64, i64) -> T,
) -> Result<MetricAnswer, DbErr> {
    let Ok(key) = grouping_key(query, at_sql) else {
        return Ok(empty(spec, query));
    };
    let counted = counts(db, rows, key)
        .await?
        .into_iter()
        .map(|(key, all, completed)| (key, tally(all, completed)))
        .collect();
    relabel(db, query, answered(query, spec, counted)).await
}

pub(crate) struct Responses;

#[async_trait]
impl Metric<FormsAnalytics> for Responses {
    fn spec(&self) -> &'static MetricSpec {
        &RESPONSES
    }

    async fn compute(
        &self,
        ctx: &FormsAnalytics,
        query: &MetricQuery<'_>,
    ) -> Result<MetricAnswer, AnalyticsError> {
        let Some(visible) = visible(query) else {
            return Ok(empty(&RESPONSES, query));
        };
        let rows = visible
            .add(Column::Status.eq("completed"))
            .add(in_range(Column::SubmittedAt, query));
        Ok(tallied(
            &ctx.db,
            query,
            &RESPONSES,
            rows,
            SUBMITTED_AT_SQL,
            |all, _| CountTally(all),
        )
        .await?)
    }
}

pub(crate) struct Started;

#[async_trait]
impl Metric<FormsAnalytics> for Started {
    fn spec(&self) -> &'static MetricSpec {
        &STARTED
    }

    async fn compute(
        &self,
        ctx: &FormsAnalytics,
        query: &MetricQuery<'_>,
    ) -> Result<MetricAnswer, AnalyticsError> {
        let Some(visible) = visible(query) else {
            return Ok(empty(&STARTED, query));
        };
        let rows = visible.add(in_range(Column::StartedAt, query));
        Ok(
            tallied(&ctx.db, query, &STARTED, rows, STARTED_AT_SQL, |all, _| {
                CountTally(all)
            })
            .await?,
        )
    }
}

pub(crate) struct CompletionRate;

#[async_trait]
impl Metric<FormsAnalytics> for CompletionRate {
    fn spec(&self) -> &'static MetricSpec {
        &COMPLETION_RATE
    }

    async fn compute(
        &self,
        ctx: &FormsAnalytics,
        query: &MetricQuery<'_>,
    ) -> Result<MetricAnswer, AnalyticsError> {
        let Some(visible) = visible(query) else {
            return Ok(empty(&COMPLETION_RATE, query));
        };
        let rows = visible.add(in_range(Column::StartedAt, query));
        Ok(tallied(
            &ctx.db,
            query,
            &COMPLETION_RATE,
            rows,
            STARTED_AT_SQL,
            |all, completed| RatioTally {
                numerator: completed,
                denominator: all,
            },
        )
        .await?)
    }
}

pub(crate) struct TimeToComplete;

#[async_trait]
impl Metric<FormsAnalytics> for TimeToComplete {
    fn spec(&self) -> &'static MetricSpec {
        &TIME_TO_COMPLETE
    }

    async fn compute(
        &self,
        ctx: &FormsAnalytics,
        query: &MetricQuery<'_>,
    ) -> Result<MetricAnswer, AnalyticsError> {
        let Some(visible) = visible(query) else {
            return Ok(empty(&TIME_TO_COMPLETE, query));
        };
        let Ok(key) = grouping_key(query, STARTED_AT_SQL) else {
            return Ok(empty(&TIME_TO_COMPLETE, query));
        };
        // The rows Insights averages: completed, started in the range, with a
        // measured duration.
        let rows = visible
            .add(Column::Status.eq("completed"))
            .add(Column::DurationMs.is_not_null())
            .add(in_range(Column::StartedAt, query));
        let measured: Vec<(Option<String>, i32)> = Entity::find()
            .select_only()
            .column_as(key.unwrap_or_else(|| Expr::cust("NULL::text")), "key")
            .column(Column::DurationMs)
            .filter(rows)
            .into_tuple()
            .all(&orm(&ctx.db))
            .await
            .map_err(AnalyticsError::Database)?;
        let tallies = measured
            .into_iter()
            .map(|(key, milliseconds)| (key, DurationTally(vec![seconds(milliseconds)])))
            .collect();
        Ok(relabel(&ctx.db, query, answered(query, &TIME_TO_COMPLETE, tallies)).await?)
    }
}

#[cfg(test)]
mod tests {
    use std::collections::BTreeMap;

    use jiff::tz::TimeZone;
    use sea_orm::sea_query::{PostgresQueryBuilder, Query};
    use weldsuite_analytics::range::{Days, Period};
    use weldsuite_analytics::{AccessScope, Via};

    use super::*;

    fn sql(expr: Expr) -> String {
        Query::select().expr(expr).to_string(PostgresQueryBuilder)
    }

    #[test]
    fn keys_are_cut_in_the_workspace_zone() {
        let zone = TimeZone::get("Europe/Amsterdam").expect("a zone");
        let day = "2026-03-01".parse().expect("a day");
        let period = Period::new(Days::new(day, day), &zone);
        let scope = AccessScope::new("ws_1", None, Via::Platform, RowAccess::All);
        let filters = BTreeMap::new();
        let query = MetricQuery {
            scope: &scope,
            period: &period,
            zone: &zone,
            now: period.end,
            grouping: &Grouping::Total,
            buckets: None,
            limit: 10,
            filters: &filters,
            previous: false,
        };
        let day_key = sql(bucket_key(Bucket::Day, SUBMITTED_AT_SQL, &query));
        // A timestamptz is cut with one `at time zone`, not the two a UTC
        // `timestamp` column needs.
        assert!(
            day_key.contains(
                "to_char(date_trunc('day', (\"form_responses\".\"submitted_at\") at time zone 'Europe/Amsterdam'), 'YYYY-MM-DD')"
            ),
            "{day_key}"
        );
        let source = sql(dimension_key("source").expect("a key"));
        assert!(
            source.contains("'link'") && source.contains("->>'source'"),
            "{source}"
        );
        assert!(dimension_key("owner").is_none());
        for spec in [&RESPONSES, &STARTED, &COMPLETION_RATE, &TIME_TO_COMPLETE] {
            assert!(spec.takes_bucket(Bucket::Day) && spec.takes_dimension("form"));
        }
        assert_eq!(COMPLETION_RATE.kind, MetricKind::Ratio);
        assert_eq!(TIME_TO_COMPLETE.kind, MetricKind::Duration);
    }

    #[test]
    fn numbers_cover_only_the_forms_read() {
        let zone = TimeZone::UTC;
        let day = "2026-03-01".parse().expect("a day");
        let period = Period::new(Days::new(day, day), &zone);
        let ask = |scope: &AccessScope, filters: &BTreeMap<String, String>| {
            let query = MetricQuery {
                scope,
                period: &period,
                zone: &zone,
                now: period.end,
                grouping: &Grouping::Total,
                buckets: None,
                limit: 10,
                filters,
                previous: false,
            };
            visible(&query).is_some()
        };
        let within = |ids: &[&str]| {
            AccessScope::new(
                "ws_1",
                Some("usr_1".to_owned()),
                Via::Platform,
                RowAccess::Within(ids.iter().map(|id| (*id).to_owned()).collect()),
            )
        };
        let none = BTreeMap::new();
        assert!(ask(&within(&["frm_1"]), &none));
        assert!(!ask(&within(&[]), &none));
        let nothing = AccessScope::new("ws_1", None, Via::Mcp, RowAccess::Nothing);
        assert!(!ask(&nothing, &none));
        let all = AccessScope::new("ws_1", None, Via::Mcp, RowAccess::All);
        assert!(ask(&all, &none));
    }

    #[test]
    fn a_duration_is_whole_seconds() {
        assert_eq!(seconds(90_000), 90);
        assert_eq!(seconds(1_499), 1);
        assert_eq!(seconds(1_500), 2);
        assert_eq!(seconds(-5), 0);
    }
}
