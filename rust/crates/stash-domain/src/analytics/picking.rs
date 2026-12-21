//! The pick list metrics (`pick_lists`): how many were completed in the
//! range and how long they took.

use async_trait::async_trait;
use sea_orm::sea_query::Expr;
use sea_orm::{ColumnTrait, EntityTrait, QueryFilter, QuerySelect, Select};
use time::PrimitiveDateTime;
use weldsuite_analytics::catalogue::Polarity;
use weldsuite_analytics::metric::{Metric, MetricAnswer, MetricQuery};
use weldsuite_analytics::tally::{DurationTally, Item, empty, group, moment, naive, within};
use weldsuite_analytics::{AnalyticsError, MetricKind, MetricSpec};
use weldsuite_db::orm;
use weldsuite_schema::tenant::pick_lists::{Column, Entity};

use super::{StashAnalytics, aggregated, count_all, filter, labels, sees_all};

/// A pick list metric's dimensions: its warehouse and who picked it.
const DIMENSIONS: &[&str] = &["warehouse", "picker"];

/// A pick list metric's filter: one warehouse.
const FILTERS: &[&str] = &["warehouseId"];

/// When a pick list falls: when it was completed, as trusted SQL.
const AT_SQL: &str = r#""pick_lists"."completed_at""#;

pub(crate) const PICK_LISTS_COMPLETED: MetricSpec = MetricSpec {
    dimensions: DIMENSIONS,
    filters: FILTERS,
    headline: true,
    ..MetricSpec::count(
        "stash.pick_lists_completed",
        "stash.pickListsCompleted",
        "How many pick lists were completed in the range, by the day each was completed; a list packed or shipped afterwards still counts on the day it was completed.",
    )
};

pub(crate) const PICK_TIME: MetricSpec = MetricSpec {
    kind: MetricKind::Duration,
    polarity: Polarity::LowerIsBetter,
    dimensions: DIMENSIONS,
    filters: FILTERS,
    headline: true,
    ..MetricSpec::count(
        "stash.pick_time",
        "stash.pickTime",
        "How long the pick lists completed in the range took, from the picker starting to completing them (median and average), on the day each was completed; lists without a start time are left out.",
    )
};

/// The live pick lists completed in the query's period, with the metric's
/// filter.
fn completed(query: &MetricQuery<'_>) -> Select<Entity> {
    let mut find = Entity::find()
        .filter(Column::DeletedAt.is_null())
        .filter(within(
            Column::CompletedAt,
            naive(query.period.start),
            naive(query.period.end),
        ));
    if let Some(warehouse) = filter(query, "warehouseId") {
        find = find.filter(Column::WarehouseId.eq(warehouse));
    }
    find
}

/// The SQL of a dimension's key; `None` for one pick lists don't take.
fn dimension_key(dimension: &str) -> Option<Expr> {
    match dimension {
        "warehouse" => Some(Expr::col((Entity, Column::WarehouseId))),
        "picker" => Some(Expr::col((Entity, Column::AssignedTo))),
        _ => None,
    }
}

pub(crate) struct PickListsCompleted;

#[async_trait]
impl Metric<StashAnalytics> for PickListsCompleted {
    fn spec(&self) -> &'static MetricSpec {
        &PICK_LISTS_COMPLETED
    }

    async fn compute(
        &self,
        ctx: &StashAnalytics,
        query: &MetricQuery<'_>,
    ) -> Result<MetricAnswer, AnalyticsError> {
        if !sees_all(query) {
            return Ok(empty(&PICK_LISTS_COMPLETED, query));
        }
        Ok(aggregated(
            &ctx.db,
            query,
            &PICK_LISTS_COMPLETED,
            completed(query),
            count_all(),
            AT_SQL,
            dimension_key,
        )
        .await?)
    }
}

pub(crate) struct PickTime;

#[async_trait]
impl Metric<StashAnalytics> for PickTime {
    fn spec(&self) -> &'static MetricSpec {
        &PICK_TIME
    }

    /// Medians don't add up, so the durations are read and grouped here:
    /// one row per completed list.
    async fn compute(
        &self,
        ctx: &StashAnalytics,
        query: &MetricQuery<'_>,
    ) -> Result<MetricAnswer, AnalyticsError> {
        if !sees_all(query) {
            return Ok(empty(&PICK_TIME, query));
        }
        let lists: Vec<(PrimitiveDateTime, PrimitiveDateTime, String, Option<String>)> =
            completed(query)
                .filter(Column::StartedAt.is_not_null())
                .select_only()
                .columns([Column::CompletedAt, Column::StartedAt])
                .columns([Column::WarehouseId, Column::AssignedTo])
                .into_tuple::<(
                    Option<PrimitiveDateTime>,
                    Option<PrimitiveDateTime>,
                    String,
                    Option<String>,
                )>()
                .all(&orm(&ctx.db))
                .await?
                .into_iter()
                .filter_map(|(done, started, warehouse, picker)| {
                    Some((done?, started?, warehouse, picker))
                })
                .collect();
        let dimension = query.dimension();
        let items = lists
            .into_iter()
            .filter_map(|(done, started, warehouse, picker)| {
                let seconds = moment(done).as_second() - moment(started).as_second();
                (seconds >= 0).then(|| Item {
                    at: moment(done),
                    key: match dimension {
                        Some("warehouse") => Some(warehouse),
                        Some("picker") => picker.filter(|picker| !picker.trim().is_empty()),
                        _ => None,
                    },
                    tally: DurationTally(vec![seconds]),
                })
            })
            .collect();
        let mut answer = group(query, items);
        if let Some(dimension) = dimension {
            labels::relabel(&ctx.db, dimension, &mut answer).await?;
        }
        Ok(answer)
    }
}

#[cfg(test)]
mod tests {
    use sea_orm::sea_query::{PostgresQueryBuilder, Query};
    use weldsuite_analytics::bucket::Bucket;

    use super::*;

    #[test]
    fn the_metrics_read_pick_lists_by_warehouse_and_picker() {
        let sql = |expr: Expr| Query::select().expr(expr).to_string(PostgresQueryBuilder);
        assert!(sql(dimension_key("picker").expect("a key")).contains("\"assigned_to\""));
        assert!(sql(dimension_key("warehouse").expect("a key")).contains("\"warehouse_id\""));
        assert!(dimension_key("type").is_none());
        assert_eq!(PICK_LISTS_COMPLETED.kind, MetricKind::Count);
        assert_eq!(PICK_TIME.kind, MetricKind::Duration);
        assert_eq!(PICK_TIME.polarity, Polarity::LowerIsBetter);
        for spec in [&PICK_LISTS_COMPLETED, &PICK_TIME] {
            assert!(spec.takes_bucket(Bucket::Day) && spec.takes_dimension("picker"));
        }
    }
}
