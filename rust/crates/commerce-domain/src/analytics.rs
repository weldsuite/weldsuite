//! WeldCommerce's analytics (ADR EVT-023): the metrics of its Analytics
//! overview, on the shared `weldsuite-analytics` crate, read live from the
//! tenant database and grouped in SQL.
//!
//! | Metric | What it counts |
//! |---|---|
//! | `commerce.revenue` | What the orders placed in the range come to |
//! | `commerce.orders` | How many orders were placed in the range |
//! | `commerce.average_order_value` | What one of those orders comes to |
//! | `commerce.product_revenue` | What their lines come to, per product |
//! | `commerce.units_sold` | How many units those lines hold |
//! | `commerce.refunds` | What was paid back in the range |
//! | `commerce.cancellation_rate` | The share of the placed orders that was cancelled |
//! | `commerce.awaiting_fulfilment` | Orders to pick, pack or ship right now |
//!
//! - **An order counts as the overview page counts it**
//!   (`GET /api/commerce/overview`): every live row of `orders`, whatever
//!   its source, on the day it was created; a cancelled or failed one is no
//!   sale ([`NOT_A_SALE`]).
//! - **Amounts stay in the order's own currency** (none is EUR), tax and
//!   shipping included in revenue as in the order's total; nothing is
//!   converted.
//! - **Whoever may read orders sees all of them**: no order list filters
//!   rows per person. A caller without `orders:read` gets none of these
//!   numbers ([`CommerceAnalytics::orders`]).

use std::sync::LazyLock;

use async_trait::async_trait;
use jiff::civil::Date;
use jiff::tz::TimeZone;
use sea_orm::sea_query::{Alias, Expr, ExprTrait, Func, IntoIden};
use sea_orm::{
    ColumnTrait, Condition, DbErr, EntityTrait, JoinType, QueryFilter, QuerySelect, RelationDef,
    Select,
};
use time::PrimitiveDateTime;
use weldsuite_analytics::catalogue::Polarity;
use weldsuite_analytics::grouped::{At, FromSums, Measure, count_all, placed};
use weldsuite_analytics::labels::{name_rows, name_unset};
use weldsuite_analytics::metric::{Metric, MetricAnswer, MetricQuery, OverviewLayout};
use weldsuite_analytics::tally::{Tally, assemble, moment, naive, within};
use weldsuite_analytics::{
    AccessScope, AnalyticsApp, AnalyticsError, AppContext, Catalogue, CountTally, MeanTally,
    MetricKind, MetricSpec, MoneyTally, RatioTally, RowAccess, Via,
};
use weldsuite_db::{PgPool, orm};
use weldsuite_schema::tenant::{
    commerce_channels, commerce_refunds as refunds, order_items as items, orders, products,
};

/// WeldCommerce as an analytics app: `weldcommerce:analytics:read`, metrics
/// `commerce.*`.
pub const APP: AnalyticsApp = AnalyticsApp::new("weldcommerce", "commerce");

/// Order statuses that are not a sale (connectors write both spellings of
/// cancelled). Replenishment reads demand with the same rule.
pub const NOT_A_SALE: [&str; 3] = ["cancelled", "canceled", "failed"];

/// The order statuses with nothing left to send.
const SETTLED: [&str; 2] = ["completed", "refunded"];

/// The fulfilment statuses with something left to send.
const TO_FULFIL: [&str; 3] = ["unfulfilled", "picking", "partial"];

/// The overview page at `/weldcommerce/analytics`.
pub const LAYOUT: OverviewLayout = OverviewLayout {
    kpis: &[
        REVENUE.id,
        ORDERS.id,
        AVERAGE_ORDER_VALUE.id,
        UNITS_SOLD.id,
        REFUNDS.id,
        CANCELLATION_RATE.id,
        AWAITING_FULFILMENT.id,
    ],
    series: &[REVENUE.id, ORDERS.id, REFUNDS.id],
    breakdowns: &[
        (PRODUCT_REVENUE.id, "product"),
        (UNITS_SOLD.id, "product"),
        (REVENUE.id, "channel"),
        (REVENUE.id, "source"),
        (REVENUE.id, "country"),
    ],
    breakdown_limit: 10,
};

/// An order metric's dimensions: where it was sold, how it came in, where
/// it goes.
const ORDER_DIMENSIONS: &[&str] = &["channel", "source", "country"];
/// A line metric's: the order's, and the product.
const LINE_DIMENSIONS: &[&str] = &["product", "channel", "source", "country"];
const FILTERS: &[&str] = &["channelId"];

const ORDERS: MetricSpec = MetricSpec {
    dimensions: ORDER_DIMENSIONS,
    filters: FILTERS,
    headline: true,
    ..MetricSpec::count(
        "commerce.orders",
        "commerce.orders",
        "How many orders were placed in the range, whatever they came in through; cancelled and failed orders are left out.",
    )
};

const REVENUE: MetricSpec = MetricSpec {
    id: "commerce.revenue",
    label_key: "commerce.revenue",
    description: "What the orders placed in the range come to, tax and shipping included, in each order's own currency; cancelled and failed orders are left out and refunds are not taken off.",
    kind: MetricKind::Money,
    ..ORDERS
};

const AVERAGE_ORDER_VALUE: MetricSpec = MetricSpec {
    id: "commerce.average_order_value",
    label_key: "commerce.averageOrderValue",
    description: "What an order placed in the range comes to on average, per currency; cancelled and failed orders are left out.",
    ..REVENUE
};

const UNITS_SOLD: MetricSpec = MetricSpec {
    dimensions: LINE_DIMENSIONS,
    filters: FILTERS,
    ..MetricSpec::count(
        "commerce.units_sold",
        "commerce.unitsSold",
        "How many units the orders placed in the range hold; cancelled and failed orders are left out.",
    )
};

const PRODUCT_REVENUE: MetricSpec = MetricSpec {
    id: "commerce.product_revenue",
    label_key: "commerce.productRevenue",
    description: "What the order lines of the orders placed in the range come to after each line's discount, without shipping, in each order's own currency; cancelled and failed orders are left out.",
    kind: MetricKind::Money,
    ..UNITS_SOLD
};

const REFUNDS: MetricSpec = MetricSpec {
    kind: MetricKind::Money,
    polarity: Polarity::LowerIsBetter,
    dimensions: ORDER_DIMENSIONS,
    filters: FILTERS,
    ..MetricSpec::count(
        "commerce.refunds",
        "commerce.refunds",
        "What was paid back to customers in the range through WeldCommerce's own payments, on the day of the refund, whenever the order was placed.",
    )
};

const CANCELLATION_RATE: MetricSpec = MetricSpec {
    kind: MetricKind::Ratio,
    polarity: Polarity::LowerIsBetter,
    dimensions: ORDER_DIMENSIONS,
    filters: FILTERS,
    ..MetricSpec::count(
        "commerce.cancellation_rate",
        "commerce.cancellationRate",
        "The share of the orders placed in the range that has been cancelled since; failed orders are left out of both.",
    )
};

const AWAITING_FULFILMENT: MetricSpec = MetricSpec {
    polarity: Polarity::Neutral,
    buckets: &[],
    dimensions: ORDER_DIMENSIONS,
    filters: FILTERS,
    compare: false,
    ..MetricSpec::count(
        "commerce.awaiting_fulfilment",
        "commerce.awaitingFulfilment",
        "How many orders still have something to pick, pack or ship right now, whatever the range; completed, refunded, cancelled and failed orders are left out.",
    )
};

/// What the commerce metrics read with.
#[derive(Debug, Clone)]
pub struct CommerceAnalytics {
    pub db: PgPool,
    /// Whether the caller may read orders (`orders:read`); without it every
    /// metric is refused.
    pub orders: bool,
}

/// The caller of a commerce metric: every order list shows every order.
pub fn scope(workspace_id: impl Into<String>, user_id: Option<String>, via: Via) -> AccessScope {
    AccessScope::new(workspace_id, user_id, via, RowAccess::All)
}

static CATALOGUE: LazyLock<Catalogue<CommerceAnalytics>> = LazyLock::new(|| {
    Catalogue::new(
        APP,
        vec![
            Box::new(CommerceMetric::Revenue),
            Box::new(CommerceMetric::Orders),
            Box::new(CommerceMetric::AverageOrderValue),
            Box::new(CommerceMetric::ProductRevenue),
            Box::new(CommerceMetric::UnitsSold),
            Box::new(CommerceMetric::Refunds),
            Box::new(CommerceMetric::CancellationRate),
            Box::new(CommerceMetric::AwaitingFulfilment),
        ],
    )
    .expect("WeldCommerce's analytics catalogue is valid")
});

#[async_trait]
impl AppContext for CommerceAnalytics {
    fn catalogue() -> &'static Catalogue<Self> {
        &CATALOGUE
    }

    fn layout() -> &'static OverviewLayout {
        &LAYOUT
    }

    fn db(&self) -> &PgPool {
        &self.db
    }

    async fn earliest_day(&self, zone: &TimeZone) -> Result<Option<Date>, DbErr> {
        let first: Option<Option<PrimitiveDateTime>> = orders::Entity::find()
            .select_only()
            .expr(Func::min(Expr::col(orders::Column::CreatedAt)))
            .filter(orders::Column::DeletedAt.is_null())
            .into_tuple()
            .one(&orm(&self.db))
            .await?;
        Ok(first
            .flatten()
            .map(|at| moment(at).to_zoned(zone.clone()).date()))
    }
}

/// `coalesce("orders".column, fallback)`.
fn or_default<C: IntoIden>(column: C, fallback: &str) -> Expr {
    Func::coalesce([Expr::col((orders::Entity, column)), Expr::val(fallback)]).into()
}

fn sum(column: impl ColumnTrait) -> Expr {
    Func::sum(Expr::col(column.as_column_ref())).into()
}

/// The key of a dimension of an order.
fn order_key(dimension: &str) -> Option<Expr> {
    match dimension {
        "channel" => Some(Expr::col((orders::Entity, orders::Column::ChannelId))),
        "source" => Some(or_default(orders::Column::Source, "web")),
        "country" => Some(
            Func::upper(Expr::col((
                orders::Entity,
                orders::Column::DestinationCountry,
            )))
            .into(),
        ),
        _ => None,
    }
}

/// The key of a dimension of an order line. A line without a product of the
/// catalog (typed by hand, imported) goes by its name.
fn line_key(dimension: &str) -> Option<Expr> {
    match dimension {
        "product" => Some(
            Func::coalesce([
                Func::cust(Alias::new("nullif"))
                    .arg(Expr::col((items::Entity, items::Column::ProductId)))
                    .arg("")
                    .into(),
                Expr::col((items::Entity, items::Column::Name)),
            ])
            .into(),
        ),
        other => order_key(other),
    }
}

/// The live orders of the query's channel, if it names one.
fn live(query: &MetricQuery<'_>) -> Condition {
    Condition::all()
        .add(orders::Column::DeletedAt.is_null())
        .add_option(in_channel(query))
}

fn in_channel(query: &MetricQuery<'_>) -> Option<Expr> {
    query
        .filter("channelId")
        .map(str::trim)
        .filter(|channel| !channel.is_empty())
        .map(|channel| orders::Column::ChannelId.eq(channel))
}

/// The orders created in the query's period.
fn created(query: &MetricQuery<'_>) -> Condition {
    live(query).add(within(
        orders::Column::CreatedAt,
        naive(query.period.start),
        naive(query.period.end),
    ))
}

/// Those that are a sale.
fn sold(query: &MetricQuery<'_>) -> Condition {
    created(query).add(orders::Column::Status.is_not_in(NOT_A_SALE))
}

const CREATED_AT: At = At::Naive(r#""orders"."created_at""#);

fn order_rows() -> Measure {
    Measure::rows(CREATED_AT, order_key)
}

/// The amount `sum(total)` per currency.
fn order_amounts() -> Measure {
    Measure {
        currency: Some(or_default(orders::Column::Currency, "EUR")),
        amount: Some(sum(orders::Column::Total)),
        ..order_rows()
    }
}

/// The lines of the orders `condition` keeps.
fn lines(condition: Condition) -> Select<items::Entity> {
    let order: RelationDef = items::Entity::belongs_to(orders::Entity)
        .from(items::Column::OrderId)
        .to(orders::Column::Id)
        .into();
    items::Entity::find()
        .join(JoinType::InnerJoin, order)
        .filter(condition)
}

/// The refunds paid in the query's period, with the order each is for.
fn refunded(query: &MetricQuery<'_>) -> Select<refunds::Entity> {
    let order: RelationDef = refunds::Entity::belongs_to(orders::Entity)
        .from(refunds::Column::OrderId)
        .to(orders::Column::Id)
        .into();
    refunds::Entity::find()
        .join(JoinType::InnerJoin, order)
        .filter(live(query))
        .filter(refunds::Column::Status.eq("refunded"))
        .filter(within(
            refunds::Column::RefundedAt,
            naive(query.period.start),
            naive(query.period.end),
        ))
}

#[derive(Debug, Clone, Copy)]
enum CommerceMetric {
    Revenue,
    Orders,
    AverageOrderValue,
    ProductRevenue,
    UnitsSold,
    Refunds,
    CancellationRate,
    AwaitingFulfilment,
}

/// `find` added up as `measure` says, into `T`.
async fn answered<E: EntityTrait, T: Tally + FromSums>(
    db: &PgPool,
    query: &MetricQuery<'_>,
    find: Select<E>,
    measure: Measure,
) -> Result<MetricAnswer, DbErr> {
    Ok(assemble::<T>(
        query,
        placed(db, query, find, measure).await?,
    ))
}

#[async_trait]
impl Metric<CommerceAnalytics> for CommerceMetric {
    fn spec(&self) -> &'static MetricSpec {
        match self {
            Self::Revenue => &REVENUE,
            Self::Orders => &ORDERS,
            Self::AverageOrderValue => &AVERAGE_ORDER_VALUE,
            Self::ProductRevenue => &PRODUCT_REVENUE,
            Self::UnitsSold => &UNITS_SOLD,
            Self::Refunds => &REFUNDS,
            Self::CancellationRate => &CANCELLATION_RATE,
            Self::AwaitingFulfilment => &AWAITING_FULFILMENT,
        }
    }

    async fn compute(
        &self,
        ctx: &CommerceAnalytics,
        query: &MetricQuery<'_>,
    ) -> Result<MetricAnswer, AnalyticsError> {
        if !ctx.orders {
            return Err(AnalyticsError::Forbidden);
        }
        let db = &ctx.db;
        let orders_where = |condition: Condition| orders::Entity::find().filter(condition);
        let mut answer = match self {
            Self::Revenue => {
                answered::<_, MoneyTally>(db, query, orders_where(sold(query)), order_amounts())
                    .await?
            }
            Self::AverageOrderValue => {
                answered::<_, MeanTally>(db, query, orders_where(sold(query)), order_amounts())
                    .await?
            }
            Self::Orders => {
                answered::<_, CountTally>(db, query, orders_where(sold(query)), order_rows())
                    .await?
            }
            Self::UnitsSold => {
                let measure = Measure {
                    count: sum(items::Column::Quantity),
                    ..Measure::rows(CREATED_AT, line_key)
                };
                answered::<_, CountTally>(db, query, lines(sold(query)), measure).await?
            }
            Self::ProductRevenue => {
                let measure = Measure {
                    amount: Some(sum(items::Column::Total)),
                    key: line_key,
                    ..order_amounts()
                };
                answered::<_, MoneyTally>(db, query, lines(sold(query)), measure).await?
            }
            Self::Refunds => {
                let measure = Measure {
                    currency: Some(Expr::col((refunds::Entity, refunds::Column::Currency))),
                    amount: Some(sum(refunds::Column::Amount)),
                    ..Measure::rows(At::Naive(r#""commerce_refunds"."refunded_at""#), order_key)
                };
                answered::<_, MoneyTally>(db, query, refunded(query), measure).await?
            }
            Self::CancellationRate => {
                let cancelled = orders::Column::Status.is_in(["cancelled", "canceled"]);
                let measure = Measure {
                    part: Some(Func::count(Expr::case(cancelled, 1)).into()),
                    count: count_all(),
                    ..order_rows()
                };
                let placed = created(query).add(orders::Column::Status.ne("failed"));
                answered::<_, RatioTally>(db, query, orders_where(placed), measure).await?
            }
            Self::AwaitingFulfilment => {
                let waiting = live(query)
                    .add(orders::Column::Status.is_not_in(NOT_A_SALE))
                    .add(orders::Column::Status.is_not_in(SETTLED))
                    .add(
                        or_default(orders::Column::FulfillmentStatus, "unfulfilled")
                            .is_in(TO_FULFIL),
                    );
                answered::<_, CountTally>(db, query, orders_where(waiting), order_rows()).await?
            }
        };
        match query.dimension() {
            Some("product") => {
                let (id, name) = (products::Column::Id, products::Column::Name);
                name_rows::<products::Entity>(db, id, name, &mut answer).await?;
            }
            Some("channel") => {
                let (id, name) = (
                    commerce_channels::Column::Id,
                    commerce_channels::Column::Name,
                );
                name_rows::<commerce_channels::Entity>(db, id, name, &mut answer).await?;
            }
            _ => name_unset(&mut answer),
        }
        Ok(answer)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_catalogue_and_its_layout_are_valid() {
        let catalogue = CommerceAnalytics::catalogue();
        assert_eq!(catalogue.len(), 8);
        catalogue.check_layout(&LAYOUT).expect("a valid layout");
        let headlines: Vec<&str> = catalogue.headlines().map(|spec| spec.id).collect();
        assert_eq!(
            headlines,
            [
                "commerce.revenue",
                "commerce.orders",
                "commerce.average_order_value"
            ]
        );
        for spec in catalogue.specs() {
            assert!(spec.description.ends_with('.'), "{}", spec.id);
            assert!(spec.takes_filter("channelId"), "{}", spec.id);
            for dimension in spec.dimensions {
                assert!(line_key(dimension).is_some(), "{} {dimension}", spec.id);
            }
        }
    }
}
