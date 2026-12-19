//! The message counts (`mail_messages`): received and sent in the range,
//! counted in SQL per bucket, per mailbox or per hour of the day.

use async_trait::async_trait;
use sea_orm::sea_query::{Asterisk, Expr, Func};
use sea_orm::{Condition, DbErr, EntityTrait, PaginatorTrait, QueryFilter, QuerySelect};
use weldsuite_analytics::bucket::Bucket;
use weldsuite_analytics::catalogue::Polarity;
use weldsuite_analytics::metric::{Grouping, Metric, MetricAnswer, MetricQuery, Row};
use weldsuite_analytics::tally::{NONE, empty, first_set_within, naive, within};
use weldsuite_analytics::{AnalyticsError, MetricKind, MetricSpec, MetricValue};
use weldsuite_db::{PgPool, orm};
use weldsuite_schema::tenant::mail_messages::{Column, Entity};

use super::{MailAnalytics, RECEIVED_AT_SQL, SENT_AT_SQL, labels, received, sent, visible};

/// A message count's series: by the hour for a day, else days to months.
const BUCKETS: &[Bucket] = &[Bucket::Hour, Bucket::Day, Bucket::Week, Bucket::Month];

/// A message count's dimensions: its mailbox, the hour of the day.
const DIMENSIONS: &[&str] = &["mailbox", "hour_of_day"];

/// A mail metric's filter: one mailbox.
pub(crate) const FILTERS: &[&str] = &["mailboxId"];

pub(crate) const RECEIVED: MetricSpec = MetricSpec {
    polarity: Polarity::Neutral,
    buckets: BUCKETS,
    dimensions: DIMENSIONS,
    filters: FILTERS,
    headline: true,
    ..MetricSpec::count(
        "mail.received",
        "mail.received",
        "How many messages the mailboxes received in the range, by when each arrived; spam is left out, while promotions, archived and trashed mail count.",
    )
};

pub(crate) const SENT: MetricSpec = MetricSpec {
    polarity: Polarity::Neutral,
    buckets: BUCKETS,
    dimensions: DIMENSIONS,
    filters: FILTERS,
    headline: true,
    ..MetricSpec::count(
        "mail.sent",
        "mail.sent",
        "How many messages were sent from the mailboxes in the range, by when each was sent; a scheduled message counts once it goes out.",
    )
};

pub(crate) struct Received;

#[async_trait]
impl Metric<MailAnalytics> for Received {
    fn spec(&self) -> &'static MetricSpec {
        &RECEIVED
    }

    async fn compute(
        &self,
        ctx: &MailAnalytics,
        query: &MetricQuery<'_>,
    ) -> Result<MetricAnswer, AnalyticsError> {
        let Some(visible) = visible(query) else {
            return Ok(empty(&RECEIVED, query));
        };
        let messages = visible.add(received()).add(first_set_within(
            &[Column::ReceivedDate, Column::SentDate],
            naive(query.period.start),
            naive(query.period.end),
        ));
        Ok(counted(&ctx.db, query, &RECEIVED, messages, RECEIVED_AT_SQL).await?)
    }
}

pub(crate) struct Sent;

#[async_trait]
impl Metric<MailAnalytics> for Sent {
    fn spec(&self) -> &'static MetricSpec {
        &SENT
    }

    async fn compute(
        &self,
        ctx: &MailAnalytics,
        query: &MetricQuery<'_>,
    ) -> Result<MetricAnswer, AnalyticsError> {
        let Some(visible) = visible(query) else {
            return Ok(empty(&SENT, query));
        };
        let messages = visible.add(sent()).add(within(
            Column::SentDate,
            naive(query.period.start),
            naive(query.period.end),
        ));
        Ok(counted(&ctx.db, query, &SENT, messages, SENT_AT_SQL).await?)
    }
}

/// The SQL of a dimension's key for messages falling on `at_sql`; `None`
/// for a dimension the counts don't take.
fn dimension_key(dimension: &str, at_sql: &str, query: &MetricQuery<'_>) -> Option<Expr> {
    match dimension {
        "mailbox" => Some(Expr::col((Entity, Column::AccountId))),
        "hour_of_day" => Some(Expr::cust(format!(
            "to_char({}, 'HH24')",
            Bucket::Hour.sql_trunc(at_sql, true, query.zone)
        ))),
        _ => None,
    }
}

/// The SQL of a bucket's key (`2026-03-09`, `2026-03-09T14:00`), as
/// `Buckets::index_of_key` reads it.
fn bucket_key(bucket: Bucket, at_sql: &str, query: &MetricQuery<'_>) -> Expr {
    Expr::cust(format!(
        "to_char({}, '{}')",
        bucket.sql_trunc(at_sql, true, query.zone),
        bucket.sql_key_format()
    ))
}

/// How many `messages` there are per `key`.
async fn per_key(
    db: &PgPool,
    messages: Condition,
    key: Expr,
) -> Result<Vec<(Option<String>, i64)>, DbErr> {
    Entity::find()
        .select_only()
        .column_as(key.clone(), "key")
        .column_as(Expr::from(Func::count(Expr::col(Asterisk))), "count")
        .filter(messages)
        .group_by(key)
        .into_tuple()
        .all(&orm(db))
        .await
}

/// `messages` counted as `query` asks: in all, per bucket, or per mailbox
/// or hour of the day (named).
async fn counted(
    db: &PgPool,
    query: &MetricQuery<'_>,
    spec: &MetricSpec,
    messages: Condition,
    at_sql: &str,
) -> Result<MetricAnswer, DbErr> {
    match query.grouping {
        Grouping::Total => {
            let count = Entity::find().filter(messages).count(&orm(db)).await?;
            Ok(MetricAnswer::total(MetricValue::count(
                i64::try_from(count).unwrap_or(i64::MAX),
            )))
        }
        Grouping::Bucket(_) => {
            let Some(buckets) = query.buckets else {
                return Ok(empty(spec, query));
            };
            let counts = per_key(db, messages, bucket_key(buckets.bucket(), at_sql, query)).await?;
            let mut points = vec![0_i64; buckets.len()];
            for (key, count) in counts {
                if let Some(index) = key.as_deref().and_then(|key| buckets.index_of_key(key)) {
                    points[index] = points[index].saturating_add(count);
                }
            }
            Ok(MetricAnswer::summed_series(
                MetricKind::Count,
                points.into_iter().map(MetricValue::count).collect(),
            ))
        }
        Grouping::Dimension(dimension) => {
            let Some(key) = dimension_key(dimension, at_sql, query) else {
                return Ok(empty(spec, query));
            };
            let counts = per_key(db, messages, key).await?;
            let total = counts
                .iter()
                .fold(0_i64, |total, (_, count)| total.saturating_add(*count));
            let rows = counts
                .into_iter()
                .map(|(key, count)| {
                    let key = key.unwrap_or_else(|| NONE.to_owned());
                    Row::new(key.clone(), key, MetricValue::count(count))
                })
                .collect();
            let mut answer = MetricAnswer::breakdown(MetricValue::count(total), rows, query.limit);
            labels::relabel(db, dimension, &mut answer).await?;
            Ok(answer)
        }
    }
}

#[cfg(test)]
mod tests {
    use std::collections::BTreeMap;

    use jiff::tz::TimeZone;
    use weldsuite_analytics::range::{Days, Period};
    use weldsuite_analytics::{AccessScope, RowAccess, Via};

    use super::*;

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
        let sql = |expr: Expr| {
            use sea_orm::sea_query::{PostgresQueryBuilder, Query};
            Query::select().expr(expr).to_string(PostgresQueryBuilder)
        };
        let hour = sql(dimension_key("hour_of_day", SENT_AT_SQL, &query).expect("a key"));
        assert!(
            hour.contains("to_char(date_trunc('hour', ((\"mail_messages\".\"sent_date\") at time zone 'UTC') at time zone 'Europe/Amsterdam'), 'HH24')"),
            "{hour}"
        );
        let day_key = sql(bucket_key(Bucket::Day, RECEIVED_AT_SQL, &query));
        assert!(
            day_key.contains("'YYYY-MM-DD'") && day_key.contains("coalesce("),
            "{day_key}"
        );
        assert!(dimension_key("owner", SENT_AT_SQL, &query).is_none());
        for spec in [&RECEIVED, &SENT] {
            assert_eq!(spec.kind, MetricKind::Count);
            assert!(spec.takes_bucket(Bucket::Hour) && spec.takes_dimension("hour_of_day"));
        }
    }
}
