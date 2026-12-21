//! The stock ledger's metrics (`stock_adjustments`): units in and out, and
//! the corrections made by hand, counted in SQL per bucket, warehouse or
//! type.

use async_trait::async_trait;
use sea_orm::sea_query::Expr;
use sea_orm::{ColumnTrait, Condition, EntityTrait, QueryFilter, Select};
use weldsuite_analytics::catalogue::Polarity;
use weldsuite_analytics::metric::{Metric, MetricAnswer, MetricQuery};
use weldsuite_analytics::tally::{empty, naive, within};
use weldsuite_analytics::{AnalyticsError, MetricSpec};
use weldsuite_schema::tenant::stock_adjustments::{Column, Entity};

use super::{StashAnalytics, aggregated, count_all, filter, sees_all};

/// A ledger metric's dimensions: its warehouse and the kind of change.
const DIMENSIONS: &[&str] = &["warehouse", "type"];

/// A ledger metric's filter: one warehouse.
const FILTERS: &[&str] = &["warehouseId"];

/// When a ledger row falls, as trusted SQL.
const AT_SQL: &str = r#""stock_adjustments"."created_at""#;

/// The kinds of change that move stock between the workspace's own
/// warehouses: neither in nor out.
const TRANSFERS: [&str; 2] = ["transfer_in", "transfer_out"];

pub(crate) const UNITS_IN: MetricSpec = MetricSpec {
    polarity: Polarity::Neutral,
    dimensions: DIMENSIONS,
    filters: FILTERS,
    headline: true,
    ..MetricSpec::count(
        "stash.units_in",
        "stash.unitsIn",
        "How many units were added to stock in the range (receipts, putaway, returns and increases from the stock ledger), by when each was booked; moving stock between your own warehouses is not counted.",
    )
};

pub(crate) const UNITS_OUT: MetricSpec = MetricSpec {
    polarity: Polarity::Neutral,
    dimensions: DIMENSIONS,
    filters: FILTERS,
    headline: true,
    ..MetricSpec::count(
        "stash.units_out",
        "stash.unitsOut",
        "How many units were taken out of stock in the range (shipped pick lists, damage and decreases from the stock ledger), by when each was booked; moving stock between your own warehouses is not counted.",
    )
};

pub(crate) const STOCK_ADJUSTMENTS: MetricSpec = MetricSpec {
    polarity: Polarity::Neutral,
    dimensions: DIMENSIONS,
    filters: FILTERS,
    ..MetricSpec::count(
        "stash.stock_adjustments",
        "stash.stockAdjustments",
        "How many stock corrections were made by hand or by a cycle count in the range; stock changes written by putaway, receipts, shipping, returns or transfers are not corrections.",
    )
};

/// Whether a ledger row counts as stock that moved in or out: approved
/// (a row without a status is, as the ledger writes it), and no part of a
/// transfer between the workspace's own warehouses: not a leg, and not the
/// compensating `correction` a failed transfer writes back (its source is
/// `transfer`), which would count as units in for a debit left out.
pub(crate) fn moved() -> Condition {
    Condition::all()
        .add(
            Condition::any()
                .add(Column::ApprovalStatus.is_null())
                .add(Column::ApprovalStatus.eq("approved")),
        )
        .add(Column::Type.is_not_in(TRANSFERS))
        .add(
            Condition::any()
                .add(Column::SourceType.is_null())
                .add(Column::SourceType.ne("transfer")),
        )
}

/// A correction made by hand or by a cycle count: a manual adjustment of
/// stock (an increase, decrease, correction or damage typed in by a person,
/// `source_type = 'manual'`), or a cycle count's. Putaway (`source_type =
/// 'putaway'`), a purchase receipt (`received`), shipping (`shipped`, from
/// a pick list), a transfer (`transfer_in`, `transfer_out`, also the
/// compensating `correction` of a failed one, whose source is `transfer`)
/// and a `return` are written by their own flows, not corrected by hand.
pub(crate) fn corrections() -> Condition {
    Condition::any()
        .add(
            Condition::all()
                .add(Column::SourceType.eq("manual"))
                .add(Column::Type.is_in(["increase", "decrease", "correction", "damage"])),
        )
        .add(Column::Type.eq("cycle_count"))
}

/// The ledger rows of the query's period, with the metric's filter.
fn rows(query: &MetricQuery<'_>, condition: Condition) -> Select<Entity> {
    let mut find = Entity::find()
        .filter(within(
            Column::CreatedAt,
            naive(query.period.start),
            naive(query.period.end),
        ))
        .filter(condition);
    if let Some(warehouse) = filter(query, "warehouseId") {
        find = find.filter(Column::WarehouseId.eq(warehouse));
    }
    find
}

/// The SQL of a dimension's key; `None` for one the ledger metrics don't
/// take.
fn dimension_key(dimension: &str) -> Option<Expr> {
    match dimension {
        "warehouse" => Some(Expr::col((Entity, Column::WarehouseId))),
        "type" => Some(Expr::col((Entity, Column::Type))),
        _ => None,
    }
}

/// `sum(adjustment_quantity)` of the rows that added stock.
const SUM_IN: &str = r#"sum("stock_adjustments"."adjustment_quantity")"#;
/// `sum(-adjustment_quantity)` of the rows that took stock out.
const SUM_OUT: &str = r#"sum(-"stock_adjustments"."adjustment_quantity")"#;

pub(crate) struct UnitsIn;

#[async_trait]
impl Metric<StashAnalytics> for UnitsIn {
    fn spec(&self) -> &'static MetricSpec {
        &UNITS_IN
    }

    async fn compute(
        &self,
        ctx: &StashAnalytics,
        query: &MetricQuery<'_>,
    ) -> Result<MetricAnswer, AnalyticsError> {
        if !sees_all(query) {
            return Ok(empty(&UNITS_IN, query));
        }
        let find = rows(query, moved()).filter(Column::AdjustmentQuantity.gt(0));
        Ok(aggregated(
            &ctx.db,
            query,
            &UNITS_IN,
            find,
            Expr::cust(SUM_IN),
            AT_SQL,
            dimension_key,
        )
        .await?)
    }
}

pub(crate) struct UnitsOut;

#[async_trait]
impl Metric<StashAnalytics> for UnitsOut {
    fn spec(&self) -> &'static MetricSpec {
        &UNITS_OUT
    }

    async fn compute(
        &self,
        ctx: &StashAnalytics,
        query: &MetricQuery<'_>,
    ) -> Result<MetricAnswer, AnalyticsError> {
        if !sees_all(query) {
            return Ok(empty(&UNITS_OUT, query));
        }
        let find = rows(query, moved()).filter(Column::AdjustmentQuantity.lt(0));
        Ok(aggregated(
            &ctx.db,
            query,
            &UNITS_OUT,
            find,
            Expr::cust(SUM_OUT),
            AT_SQL,
            dimension_key,
        )
        .await?)
    }
}

pub(crate) struct StockAdjustments;

#[async_trait]
impl Metric<StashAnalytics> for StockAdjustments {
    fn spec(&self) -> &'static MetricSpec {
        &STOCK_ADJUSTMENTS
    }

    async fn compute(
        &self,
        ctx: &StashAnalytics,
        query: &MetricQuery<'_>,
    ) -> Result<MetricAnswer, AnalyticsError> {
        if !sees_all(query) {
            return Ok(empty(&STOCK_ADJUSTMENTS, query));
        }
        // Counted whatever the quantity (a recount can leave it unchanged);
        // a transfer leg or an unapproved row is never a correction.
        let find = rows(query, Condition::all().add(corrections()).add(moved()));
        Ok(aggregated(
            &ctx.db,
            query,
            &STOCK_ADJUSTMENTS,
            find,
            count_all(),
            AT_SQL,
            dimension_key,
        )
        .await?)
    }
}

#[cfg(test)]
mod tests {
    use std::collections::BTreeMap;

    use jiff::tz::TimeZone;
    use sea_orm::sea_query::{PostgresQueryBuilder, Query};
    use weldsuite_analytics::bucket::Bucket;
    use weldsuite_analytics::metric::Grouping;
    use weldsuite_analytics::range::{Days, Period};
    use weldsuite_analytics::{AccessScope, MetricKind, RowAccess, Via};

    use super::super::bucket_key;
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
        let day_key = sql(bucket_key(Bucket::Day, AT_SQL, &query));
        assert!(
            day_key.contains(
                "to_char(date_trunc('day', ((\"stock_adjustments\".\"created_at\") at time zone 'UTC') at time zone 'Europe/Amsterdam'), 'YYYY-MM-DD')"
            ),
            "{day_key}"
        );
        assert!(sql(dimension_key("warehouse").expect("a key")).contains("\"warehouse_id\""));
        assert!(sql(dimension_key("type").expect("a key")).contains("\"type\""));
        assert!(dimension_key("picker").is_none());
        for spec in [&UNITS_IN, &UNITS_OUT, &STOCK_ADJUSTMENTS] {
            assert_eq!(spec.kind, MetricKind::Count);
            assert!(spec.takes_bucket(Bucket::Day) && spec.takes_dimension("type"));
        }
    }

    #[test]
    fn transfers_count_as_neither_in_nor_out() {
        let sql = Query::select()
            .column(Column::Id)
            .from(Entity)
            .cond_where(moved())
            .to_string(PostgresQueryBuilder);
        assert!(
            sql.contains("\"type\" NOT IN ('transfer_in', 'transfer_out')"),
            "{sql}"
        );
        assert!(sql.contains("\"approval_status\" IS NULL OR"), "{sql}");
        assert!(sql.contains("\"approval_status\" = 'approved'"), "{sql}");
        assert!(
            sql.contains(
                "\"source_type\" IS NULL OR \"stock_adjustments\".\"source_type\" <> 'transfer'"
            ),
            "{sql}"
        );
    }

    #[test]
    fn corrections_keep_manual_and_cycle_count_changes() {
        let sql = Query::select()
            .column(Column::Id)
            .from(Entity)
            .cond_where(corrections())
            .to_string(PostgresQueryBuilder);
        assert!(sql.contains("\"source_type\" = 'manual'"), "{sql}");
        assert!(
            sql.contains("\"type\" IN ('increase', 'decrease', 'correction', 'damage')"),
            "{sql}"
        );
        assert!(sql.contains("\"type\" = 'cycle_count'"), "{sql}");
        assert!(
            !sql.contains("putaway") && !sql.contains("received"),
            "{sql}"
        );
    }
}
