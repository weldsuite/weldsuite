//! WeldStash's analytics (ADR EVT-023, `weldsuite-documentation/plans/app-analytics.md`,
//! phase 5): the metrics of its Analytics overview, on the shared
//! `weldsuite-analytics` crate, read live from the tenant database.
//!
//! | Metric | What it counts |
//! |---|---|
//! | `stash.units_in` | Units added to stock in the range |
//! | `stash.units_out` | Units taken out of stock in the range |
//! | `stash.stock_adjustments` | Corrections made by hand or by a cycle count in the range |
//! | `stash.pick_lists_completed` | Pick lists completed in the range |
//! | `stash.pick_time` | How long those pick lists took, from start to completion |
//! | `stash.stock_value` | What the stock on hand is worth right now |
//! | `stash.low_stock_items` | Stock lines at or below their low-stock level right now |
//! | `stash.out_of_stock_items` | Stock lines with nothing on hand right now |
//!
//! Decided with the app's owner on 2026-12-21:
//!
//! - **Units in and out come from the stock ledger** (`stock_adjustments`,
//!   the one write path of every on-hand change): approved rows only, a
//!   positive quantity is in, a negative one is out. **Moving stock between
//!   the workspace's own warehouses** (`transfer_in`, `transfer_out`)
//!   **counts as neither.**
//! - **Everyone with the permission sees every record**: no WeldStash list
//!   filters rows per person, so the access scope is [`RowAccess::All`].
//! - **Stock value** is priced in the workspace's currency
//!   (`workspace_settings.currency`, else EUR), never `inventory.currency`
//!   (the ledger leaves it at its default).
//! - **Low stock** is the rule of `GET /api/inventory?lowStockOnly=true`:
//!   on hand at or below the product's `low_stock_threshold`, so out-of-stock
//!   lines are included; a product without a level is never low.
//!
//! Every stash timestamp is a `timestamp` holding UTC. The ledger is grouped
//! in SQL (it holds a row per movement); buckets are cut in the workspace's
//! time zone (`Bucket::sql_trunc`). Pick lists and stock lines are small
//! enough to tally in Rust where a median is needed.

mod labels;
mod ledger;
mod picking;
mod stock;

use std::collections::HashMap;
use std::sync::LazyLock;

use jiff::civil::Date;
use jiff::tz::TimeZone;
use sea_orm::sea_query::{Asterisk, Expr, Func};
use sea_orm::{DbErr, EntityTrait, QuerySelect, Select};
use time::PrimitiveDateTime;
use weldsuite_analytics::bucket::Bucket;
use weldsuite_analytics::metric::{Grouping, MetricAnswer, MetricQuery, OverviewLayout, Row};
use weldsuite_analytics::tally::{NONE, empty, moment};
use weldsuite_analytics::{
    AccessScope, AnalyticsApp, Catalogue, MetricKind, MetricSpec, MetricValue, RowAccess, Via,
};
use weldsuite_db::{PgPool, orm};
use weldsuite_schema::tenant::{pick_lists, stock_adjustments};

/// WeldStash as an analytics app: `weldstash:analytics:read`, metrics `stash.*`.
pub const APP: AnalyticsApp = AnalyticsApp::new("weldstash", "stash");

/// The overview page at `/weldstash/analytics`.
pub const LAYOUT: OverviewLayout = OverviewLayout {
    kpis: &[
        stock::STOCK_VALUE.id,
        stock::LOW_STOCK_ITEMS.id,
        stock::OUT_OF_STOCK_ITEMS.id,
        ledger::UNITS_IN.id,
        ledger::UNITS_OUT.id,
        picking::PICK_LISTS_COMPLETED.id,
        picking::PICK_TIME.id,
        ledger::STOCK_ADJUSTMENTS.id,
    ],
    series: &[
        ledger::UNITS_IN.id,
        ledger::UNITS_OUT.id,
        picking::PICK_LISTS_COMPLETED.id,
    ],
    breakdowns: &[
        (stock::STOCK_VALUE.id, "warehouse"),
        (stock::LOW_STOCK_ITEMS.id, "warehouse"),
        (ledger::UNITS_OUT.id, "warehouse"),
        (picking::PICK_LISTS_COMPLETED.id, "picker"),
        (picking::PICK_TIME.id, "picker"),
        (ledger::STOCK_ADJUSTMENTS.id, "type"),
    ],
    breakdown_limit: 10,
};

/// What the stash metrics read with: the tenant database.
#[derive(Debug, Clone)]
pub struct StashAnalytics {
    pub db: PgPool,
}

impl StashAnalytics {
    pub fn new(db: PgPool) -> Self {
        Self { db }
    }
}

/// The caller of a stash metric. Every WeldStash list shows every record to
/// whoever holds the permission, so the numbers cover all of them.
pub fn scope(workspace_id: impl Into<String>, user_id: Option<String>, via: Via) -> AccessScope {
    AccessScope::new(workspace_id, user_id, via, RowAccess::All)
}

static CATALOGUE: LazyLock<Catalogue<StashAnalytics>> = LazyLock::new(|| {
    Catalogue::new(
        APP,
        vec![
            Box::new(ledger::UnitsIn),
            Box::new(ledger::UnitsOut),
            Box::new(ledger::StockAdjustments),
            Box::new(picking::PickListsCompleted),
            Box::new(picking::PickTime),
            Box::new(stock::StockValue),
            Box::new(stock::LowStockItems),
            Box::new(stock::OutOfStockItems),
        ],
    )
    .expect("WeldStash's analytics catalogue is valid")
});

/// WeldStash's metric catalogue. Its test checks it, so a mistake fails CI
/// rather than the first request.
pub fn catalogue() -> &'static Catalogue<StashAnalytics> {
    &CATALOGUE
}

/// The first day in `zone` of the oldest stock movement or pick list, where
/// `all_time` starts; `None` when there are none.
pub async fn earliest_day(db: &PgPool, zone: &TimeZone) -> Result<Option<Date>, DbErr> {
    let conn = orm(db);
    let moved: Option<Option<PrimitiveDateTime>> = stock_adjustments::Entity::find()
        .select_only()
        .expr(Func::min(Expr::col(stock_adjustments::Column::CreatedAt)))
        .into_tuple()
        .one(&conn)
        .await?;
    let picked: Option<Option<PrimitiveDateTime>> = pick_lists::Entity::find()
        .select_only()
        .expr(Func::min(Expr::col(pick_lists::Column::CreatedAt)))
        .into_tuple()
        .one(&conn)
        .await?;
    let first = match (moved.flatten(), picked.flatten()) {
        (Some(a), Some(b)) => Some(a.min(b)),
        (a, b) => a.or(b),
    };
    Ok(first.map(|at| moment(at).to_zoned(zone.clone()).date()))
}

// ── answers ─────────────────────────────────────────────────────────────────

/// A filter's value as given, trimmed; `None` when empty.
pub(crate) fn filter<'a>(query: &'a MetricQuery<'_>, key: &str) -> Option<&'a str> {
    query
        .filter(key)
        .map(str::trim)
        .filter(|value| !value.is_empty())
}

/// Whether the caller may read the workspace's stash records: only a scope
/// that sees all of them does (the others have no meaning here, so they
/// read nothing).
pub(crate) fn sees_all(query: &MetricQuery<'_>) -> bool {
    matches!(query.scope.rows, RowAccess::All)
}

/// The SQL of a bucket's key (`2026-03-09`), as `Buckets::index_of_key`
/// reads it.
pub(crate) fn bucket_key(bucket: Bucket, at_sql: &str, query: &MetricQuery<'_>) -> Expr {
    Expr::cust(format!(
        "to_char({}, '{}')",
        bucket.sql_trunc(at_sql, true, query.zone),
        bucket.sql_key_format()
    ))
}

/// `count(*)`.
pub(crate) fn count_all() -> Expr {
    Expr::from(Func::count(Expr::col(Asterisk)))
}

/// What a grouped metric answers with: the aggregate `value` of `find`'s
/// rows (`count(*)`, `sum(..)`) in all, per bucket of the instant `at_sql`,
/// or per `dimension_key` (named by [`labels::relabel`]). The rows are
/// grouped in SQL.
pub(crate) async fn aggregated<E: EntityTrait>(
    db: &PgPool,
    query: &MetricQuery<'_>,
    spec: &MetricSpec,
    find: Select<E>,
    value: Expr,
    at_sql: &str,
    dimension_key: impl Fn(&str) -> Option<Expr>,
) -> Result<MetricAnswer, DbErr> {
    let conn = orm(db);
    match query.grouping {
        Grouping::Total => {
            let total: Option<Option<i64>> = find
                .select_only()
                .column_as(value, "value")
                .into_tuple()
                .one(&conn)
                .await?;
            Ok(MetricAnswer::total(MetricValue::count(
                total.flatten().unwrap_or(0),
            )))
        }
        Grouping::Bucket(_) => {
            let Some(buckets) = query.buckets else {
                return Ok(empty(spec, query));
            };
            let key = bucket_key(buckets.bucket(), at_sql, query);
            let rows = per_key(db, find, key, value).await?;
            let mut points = vec![0_i64; buckets.len()];
            for (key, amount) in rows {
                if let Some(index) = key.as_deref().and_then(|key| buckets.index_of_key(key)) {
                    points[index] = points[index].saturating_add(amount);
                }
            }
            Ok(MetricAnswer::summed_series(
                MetricKind::Count,
                points.into_iter().map(MetricValue::count).collect(),
            ))
        }
        Grouping::Dimension(dimension) => {
            let Some(key) = dimension_key(dimension) else {
                return Ok(empty(spec, query));
            };
            let rows = keyed(per_key(db, find, key, value).await?);
            let total = rows
                .iter()
                .fold(0_i64, |total, (_, amount)| total.saturating_add(*amount));
            let rows = rows
                .into_iter()
                .map(|(key, amount)| Row::new(key.clone(), key, MetricValue::count(amount)))
                .collect();
            let mut answer = MetricAnswer::breakdown(MetricValue::count(total), rows, query.limit);
            labels::relabel(db, dimension, &mut answer).await?;
            Ok(answer)
        }
    }
}

/// Each row under its breakdown key, summed per key: no key and a blank one
/// (`pick_lists.assigned_to` may be `''`) are both [`NONE`], which SQL
/// groups apart.
fn keyed(rows: Vec<(Option<String>, i64)>) -> Vec<(String, i64)> {
    let mut index: HashMap<String, usize> = HashMap::with_capacity(rows.len());
    let mut merged: Vec<(String, i64)> = Vec::with_capacity(rows.len());
    for (key, amount) in rows {
        let key = key
            .filter(|key| !key.trim().is_empty())
            .unwrap_or_else(|| NONE.to_owned());
        if let Some(&at) = index.get(&key) {
            merged[at].1 = merged[at].1.saturating_add(amount);
        } else {
            index.insert(key.clone(), merged.len());
            merged.push((key, amount));
        }
    }
    merged
}

/// The aggregate `value` of `find`'s rows per `key`.
async fn per_key<E: EntityTrait>(
    db: &PgPool,
    find: Select<E>,
    key: Expr,
    value: Expr,
) -> Result<Vec<(Option<String>, i64)>, DbErr> {
    find.select_only()
        .column_as(key.clone(), "key")
        .column_as(value, "value")
        .group_by(key)
        .into_tuple()
        .all(&orm(db))
        .await
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn no_key_and_a_blank_one_are_one_row() {
        let rows = keyed(vec![
            (Some("usr_1".into()), 3),
            (None, 2),
            (Some(String::new()), 4),
            (Some("  ".into()), 1),
            (Some("usr_2".into()), 5),
        ]);
        assert_eq!(
            rows,
            [
                ("usr_1".to_owned(), 3),
                (NONE.to_owned(), 7),
                ("usr_2".to_owned(), 5)
            ]
        );
    }

    #[test]
    fn the_catalogue_and_its_layout_are_valid() {
        let catalogue = catalogue();
        assert_eq!(catalogue.len(), 8);
        catalogue.check_layout(&LAYOUT).expect("a valid layout");
        let headlines: Vec<&str> = catalogue.headlines().map(|spec| spec.id).collect();
        assert_eq!(
            headlines,
            [
                "stash.units_in",
                "stash.units_out",
                "stash.pick_lists_completed",
                "stash.pick_time"
            ]
        );
        for spec in catalogue.specs() {
            assert!(spec.description.ends_with('.'), "{}", spec.id);
            assert!(spec.takes_dimension("warehouse"), "{}", spec.id);
            assert!(spec.takes_filter("warehouseId"), "{}", spec.id);
        }
        // The state metrics are now, whatever the range: never compared.
        for id in [
            "stash.stock_value",
            "stash.low_stock_items",
            "stash.out_of_stock_items",
        ] {
            let spec = catalogue.get(id).expect("a metric").spec();
            assert!(!spec.compare && spec.buckets.is_empty(), "{id}");
        }
        assert_eq!(APP.permission(), "weldstash:analytics:read");
    }

    #[test]
    fn everyone_with_the_permission_sees_everything() {
        let scope = scope("ws_1", Some("usr_1".to_owned()), Via::Platform);
        assert_eq!(scope.rows, RowAccess::All);
    }
}
