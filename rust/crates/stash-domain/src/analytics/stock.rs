//! The state of the stock right now (`inventory`): what it is worth, and
//! which lines are low or out. The tenant database holds no past state, so
//! these are the same whatever the range (decided with the app's owner,
//! 2026-12-21); a trend needs history.

use async_trait::async_trait;
use sea_orm::prelude::BigDecimal;
use sea_orm::sea_query::{Expr, Func};
use sea_orm::{
    ColumnTrait, EntityTrait, ExprTrait, JoinType, QueryFilter, QuerySelect, RelationDef, Select,
};
use weldsuite_analytics::catalogue::Polarity;
use weldsuite_analytics::metric::{Metric, MetricAnswer, MetricQuery};
use weldsuite_analytics::money::minor_units;
use weldsuite_analytics::tally::{Item, MoneyTally, empty, group};
use weldsuite_analytics::{AnalyticsError, MetricKind, MetricSpec};
use weldsuite_db::{PgPool, orm};
use weldsuite_schema::tenant::inventory::{Column, Entity};
use weldsuite_schema::tenant::{product_variants, products, workspace_settings};

use super::{StashAnalytics, aggregated, count_all, filter, labels, sees_all};

/// A state metric's dimension: its warehouse.
const DIMENSIONS: &[&str] = &["warehouse"];

/// A state metric's filter: one warehouse.
const FILTERS: &[&str] = &["warehouseId"];

/// The low-stock level of a product that sets none (`bucket_filters` of
/// `GET /api/inventory`).
const DEFAULT_LOW_STOCK: i32 = 5;

/// The currency of a workspace that set none.
const DEFAULT_CURRENCY: &str = "EUR";

pub(crate) const STOCK_VALUE: MetricSpec = MetricSpec {
    kind: MetricKind::Money,
    polarity: Polarity::Neutral,
    buckets: &[],
    dimensions: DIMENSIONS,
    filters: FILTERS,
    compare: false,
    ..MetricSpec::count(
        "stash.stock_value",
        "stash.stockValue",
        "What the stock on hand is worth right now, in the workspace's currency (the quantity of each stock line times its unit cost, else its variant's or product's cost price); stock without a cost adds nothing, and it is the same whatever the range.",
    )
};

pub(crate) const LOW_STOCK_ITEMS: MetricSpec = MetricSpec {
    polarity: Polarity::LowerIsBetter,
    buckets: &[],
    dimensions: DIMENSIONS,
    filters: FILTERS,
    compare: false,
    ..MetricSpec::count(
        "stash.low_stock_items",
        "stash.lowStockItems",
        "How many stock lines are at or below their product's low-stock level right now (5 when the product sets none), out-of-stock lines included, as the inventory list's low stock filter shows them; the same whatever the range.",
    )
};

pub(crate) const OUT_OF_STOCK_ITEMS: MetricSpec = MetricSpec {
    polarity: Polarity::LowerIsBetter,
    buckets: &[],
    dimensions: DIMENSIONS,
    filters: FILTERS,
    compare: false,
    ..MetricSpec::count(
        "stash.out_of_stock_items",
        "stash.outOfStockItems",
        "How many stock lines have nothing on hand right now; the same whatever the range.",
    )
};

/// `inventory` left-joined to what it names.
fn join<F: EntityTrait>(from: Column, to: F::Column) -> RelationDef {
    Entity::belongs_to(F::default()).from(from).to(to).into()
}

/// The live stock lines, with the metric's filter.
fn lines(query: &MetricQuery<'_>) -> Select<Entity> {
    let mut find = Entity::find().filter(Column::DeletedAt.is_null());
    if let Some(warehouse) = filter(query, "warehouseId") {
        find = find.filter(Column::WarehouseId.eq(warehouse));
    }
    find
}

/// The stock lines at or below their low-stock level: exactly the rule of
/// `bucket_filters` in the module's inventory list (`lowStockOnly=true`),
/// a left join on the product, 5 where it sets none.
fn low_lines(query: &MetricQuery<'_>) -> Select<Entity> {
    lines(query)
        .join(
            JoinType::LeftJoin,
            join::<products::Entity>(Column::ProductId, products::Column::Id),
        )
        .filter(Column::QuantityOnHand.into_expr().lte(Func::coalesce([
            products::Column::LowStockThreshold.into_expr(),
            Expr::val(DEFAULT_LOW_STOCK),
        ])))
}

/// The SQL of a dimension's key; `None` for one the state metrics don't
/// take.
fn dimension_key(dimension: &str) -> Option<Expr> {
    match dimension {
        "warehouse" => Some(Expr::col((Entity, Column::WarehouseId))),
        _ => None,
    }
}

/// The workspace's currency: its setting, else EUR.
async fn workspace_currency(db: &PgPool) -> Result<String, sea_orm::DbErr> {
    let currency: Option<Option<String>> = workspace_settings::Entity::find()
        .select_only()
        .column(workspace_settings::Column::Currency)
        .into_tuple()
        .one(&orm(db))
        .await?;
    Ok(currency
        .flatten()
        .map(|code| code.trim().to_ascii_uppercase())
        .filter(|code| !code.is_empty())
        .unwrap_or_else(|| DEFAULT_CURRENCY.to_owned()))
}

/// The value of a stock line: its quantity times its cost, the bucket's
/// own unit cost (a moving average), else the variant's cost price, else
/// the product's. A line with no cost at all is null, which a sum skips.
const LINE_VALUE: &str = r#"sum("inventory"."quantity_on_hand" * coalesce("inventory"."unit_cost", "product_variants"."cost_price", "products"."cost_price"))"#;

pub(crate) struct StockValue;

#[async_trait]
impl Metric<StashAnalytics> for StockValue {
    fn spec(&self) -> &'static MetricSpec {
        &STOCK_VALUE
    }

    async fn compute(
        &self,
        ctx: &StashAnalytics,
        query: &MetricQuery<'_>,
    ) -> Result<MetricAnswer, AnalyticsError> {
        if !sees_all(query) {
            return Ok(empty(&STOCK_VALUE, query));
        }
        let currency = workspace_currency(&ctx.db).await?;
        let rows: Vec<(String, Option<BigDecimal>)> = lines(query)
            .join(
                JoinType::LeftJoin,
                join::<products::Entity>(Column::ProductId, products::Column::Id),
            )
            .join(
                JoinType::LeftJoin,
                join::<product_variants::Entity>(Column::VariantId, product_variants::Column::Id),
            )
            .filter(Column::QuantityOnHand.gt(0))
            .select_only()
            .column(Column::WarehouseId)
            .column_as(Expr::cust(LINE_VALUE), "value")
            .group_by(Column::WarehouseId)
            .into_tuple()
            .all(&orm(&ctx.db))
            .await?;
        let dimension = query.dimension();
        let items = rows
            .into_iter()
            .filter_map(|(warehouse, value)| {
                let mut tally = MoneyTally::default();
                tally.add(&currency, minor_units(&value?, &currency)?);
                Some(Item {
                    at: query.now,
                    key: dimension.map(|_| warehouse),
                    tally,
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

pub(crate) struct LowStockItems;

#[async_trait]
impl Metric<StashAnalytics> for LowStockItems {
    fn spec(&self) -> &'static MetricSpec {
        &LOW_STOCK_ITEMS
    }

    async fn compute(
        &self,
        ctx: &StashAnalytics,
        query: &MetricQuery<'_>,
    ) -> Result<MetricAnswer, AnalyticsError> {
        if !sees_all(query) {
            return Ok(empty(&LOW_STOCK_ITEMS, query));
        }
        Ok(aggregated(
            &ctx.db,
            query,
            &LOW_STOCK_ITEMS,
            low_lines(query),
            count_all(),
            "",
            dimension_key,
        )
        .await?)
    }
}

pub(crate) struct OutOfStockItems;

#[async_trait]
impl Metric<StashAnalytics> for OutOfStockItems {
    fn spec(&self) -> &'static MetricSpec {
        &OUT_OF_STOCK_ITEMS
    }

    async fn compute(
        &self,
        ctx: &StashAnalytics,
        query: &MetricQuery<'_>,
    ) -> Result<MetricAnswer, AnalyticsError> {
        if !sees_all(query) {
            return Ok(empty(&OUT_OF_STOCK_ITEMS, query));
        }
        Ok(aggregated(
            &ctx.db,
            query,
            &OUT_OF_STOCK_ITEMS,
            lines(query).filter(Column::QuantityOnHand.lte(0)),
            count_all(),
            "",
            dimension_key,
        )
        .await?)
    }
}

#[cfg(test)]
mod tests {
    use std::collections::BTreeMap;

    use jiff::tz::TimeZone;
    use sea_orm::QueryTrait;
    use weldsuite_analytics::metric::Grouping;
    use weldsuite_analytics::range::{Days, Period};
    use weldsuite_analytics::{AccessScope, RowAccess, Via};

    use super::*;

    #[test]
    fn low_stock_is_the_inventory_lists_rule() {
        let zone = TimeZone::UTC;
        let day = "2026-03-01".parse().expect("a day");
        let period = Period::new(Days::new(day, day), &zone);
        let scope = AccessScope::new("ws_1", None, Via::Platform, RowAccess::All);
        let filters = BTreeMap::from([("warehouseId".to_owned(), "wh_1".to_owned())]);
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
        let sql = low_lines(&query)
            .build(sea_orm::DatabaseBackend::Postgres)
            .to_string();
        assert!(sql.contains("LEFT JOIN \"products\""), "{sql}");
        assert!(
            sql.contains("\"inventory\".\"deleted_at\" IS NULL"),
            "{sql}"
        );
        assert!(
            sql.contains("\"inventory\".\"warehouse_id\" = 'wh_1'"),
            "{sql}"
        );
        assert!(
            sql.contains(
                "\"quantity_on_hand\" <= COALESCE(\"products\".\"low_stock_threshold\", 5)"
            ),
            "{sql}"
        );
        assert_eq!(STOCK_VALUE.kind, MetricKind::Money);
    }
}
