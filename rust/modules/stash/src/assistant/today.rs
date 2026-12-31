//! Today: what goes out, what to buy, what needs an answer, what comes in and
//! what was done. A section the caller may not read, or without data, is
//! `null` or empty.

use std::collections::HashMap;
use std::sync::Arc;

use axum::Router;
use axum::response::Response;
use axum::routing::get;
use sea_orm::{
    ColumnTrait, ConnectionTrait, DbErr, EntityTrait, QueryFilter, QueryOrder, QuerySelect,
};
use serde_json::{Value, json};
use time::Duration;
use weldsuite_catalogs::permission_keys::{INVENTORY_READ, PICKLISTS_READ, PURCHASE_ORDERS_READ};
use weldsuite_db::orm;
use weldsuite_permissions::{PermissionGate, PermissionQueries};
use weldsuite_schema::tenant::{
    inventory, products, purchase_order_items as po_items, purchase_orders as orders, warehouses,
};

use super::data::{self, Clock};
use super::questions::{Looking, standing};
use super::{Ctx, answer, buying, done, rounds};
use crate::{Refusal, StashState};

const SOONEST: usize = 5;
const DELIVERIES: u64 = 10;
const LATEST_DONE: u64 = 3;

pub(crate) fn routes<Q>(gate: &Arc<PermissionGate<Q>>) -> Router<StashState>
where
    Q: PermissionQueries + 'static,
{
    Router::new().route(
        "/today",
        get(today).route_layer(gate.require([INVENTORY_READ, PICKLISTS_READ])),
    )
}

/// What runs out before a new delivery could be here, `None` before the
/// planner ran.
async fn to_buy(ctx: &Ctx, clock: &Clock) -> Result<Option<Value>, DbErr> {
    let buying = buying::compute(ctx, clock).await?;
    if buying.planned_at.is_none() {
        return Ok(None);
    }
    let currency = data::currency(&orm(ctx.db())).await?;
    let lines: Vec<(&buying::Line, bool)> = buying
        .suppliers
        .iter()
        .flat_map(|s| s.lines.iter().map(|l| (l, s.currency == currency)))
        .chain(buying.without_supplier.iter().map(|l| (l, true)))
        .collect();
    // Only what is priced in the workspace's own currency can be added up.
    #[allow(clippy::cast_precision_loss, reason = "stock counts")]
    let total: f64 = lines
        .iter()
        .filter(|(_, own)| *own)
        .filter_map(|(l, _)| Some(l.unit_cost? * l.quantity as f64))
        .sum();
    let mut soonest: Vec<(i64, &buying::Line)> = lines
        .iter()
        .filter_map(|(line, _)| {
            #[allow(clippy::cast_precision_loss, clippy::cast_possible_truncation)]
            let days = (line.per_day > 0.0)
                .then(|| (line.on_hand as f64 / line.per_day).floor() as i64)?;
            Some((days.max(0), *line))
        })
        .collect();
    soonest.sort_by_key(|(days, _)| *days);
    let soonest: Vec<Value> = soonest
        .into_iter()
        .take(SOONEST)
        .map(|(days, line)| {
            let mut item = json!(line.item);
            item["daysLeft"] = json!(days);
            item
        })
        .collect();
    Ok(Some(json!({
        "products": lines.len(),
        "suppliers": buying.suppliers.len(),
        "total": data::money(total),
        "currency": currency,
        "soonest": soonest,
    })))
}

/// Purchase orders expected today or overdue.
async fn deliveries<C: ConnectionTrait>(db: &C, clock: &Clock) -> Result<Value, DbErr> {
    let tomorrow = clock.start_of(clock.today + Duration::days(1));
    let due = orders::Entity::find()
        .filter(orders::Column::DeletedAt.is_null())
        .filter(orders::Column::Status.is_in(["ordered", "partial"]))
        .filter(orders::Column::ExpectedDate.lt(tomorrow))
        .order_by_desc(orders::Column::ExpectedDate)
        .limit(DELIVERIES)
        .all(db)
        .await?;
    let lines = po_items::Entity::find()
        .filter(po_items::Column::PurchaseOrderId.is_in(due.iter().map(|o| o.id.as_str())))
        .order_by_asc(po_items::Column::CreatedAt)
        .all(db)
        .await?;
    let mut by_order: HashMap<&str, Vec<(&str, i64)>> = HashMap::new();
    for line in &lines {
        let pending = i64::from(line.quantity_ordered)
            - data::units(line.quantity_received)
            - data::units(line.quantity_rejected);
        if pending > 0 {
            by_order
                .entry(line.purchase_order_id.as_str())
                .or_default()
                .push((line.name.as_str(), pending));
        }
    }
    Ok(Value::Array(
        due.iter()
            .filter_map(|order| {
                let pending = by_order.get(order.id.as_str())?;
                Some(json!({
                    "id": order.id,
                    "poNumber": order.po_number,
                    "supplierName": order.supplier_name,
                    "expectedDate": data::day(order.expected_date?.date()),
                    "units": pending.iter().map(|(_, n)| n).sum::<i64>(),
                    "lines": pending
                        .iter()
                        .take(20)
                        .map(|(name, quantity)| json!({ "name": name, "quantity": quantity }))
                        .collect::<Vec<_>>(),
                }))
            })
            .collect(),
    ))
}

/// No warehouse, product or stock yet.
async fn empty<C: ConnectionTrait>(db: &C) -> Result<bool, DbErr> {
    let warehouse: Option<String> = warehouses::Entity::find()
        .select_only()
        .column(warehouses::Column::Id)
        .filter(warehouses::Column::DeletedAt.is_null())
        .into_tuple()
        .one(db)
        .await?;
    let product: Option<String> = products::Entity::find()
        .select_only()
        .column(products::Column::Id)
        .filter(products::Column::DeletedAt.is_null())
        .into_tuple()
        .one(db)
        .await?;
    let stock: Option<String> = inventory::Entity::find()
        .select_only()
        .column(inventory::Column::Id)
        .filter(inventory::Column::DeletedAt.is_null())
        .into_tuple()
        .one(db)
        .await?;
    Ok(warehouse.is_none() || product.is_none() || stock.is_none())
}

async fn screen(ctx: &Ctx) -> Result<Value, Refusal> {
    let db = orm(ctx.db());
    let clock = Clock::load(ctx.db()).await?;
    let stock = ctx.can(INVENTORY_READ);
    let shipping = if ctx.can(PICKLISTS_READ) {
        rounds::shipping(ctx).await?
    } else {
        Value::Null
    };
    let buying = if stock {
        to_buy(ctx, &clock).await?
    } else {
        None
    };
    let looking = Looking::load(ctx).await?;
    // `None` when no kind of question is the caller's to see.
    let readable = stock
        || ctx.can(PURCHASE_ORDERS_READ)
        || ctx.can(weldsuite_catalogs::permission_keys::PARCELS_READ);
    let questions = if readable {
        let open = standing(ctx, &looking).await?;
        Some(json!({ "count": open.len(), "first": open.first().map(|q| &q.body) }))
    } else {
        None
    };
    let deliveries = if ctx.can(PURCHASE_ORDERS_READ) {
        deliveries(&db, &clock).await?
    } else {
        json!([])
    };
    let done = if stock {
        let page = done::page(ctx, &clock, None, LATEST_DONE).await?;
        json!({ "count": page["sinceYesterday"], "latest": page["items"] })
    } else {
        json!({ "count": 0, "latest": [] })
    };
    Ok(json!({
        "shipping": shipping,
        "buying": buying,
        "questions": questions,
        "deliveries": deliveries,
        "done": done,
        "empty": empty(&db).await?,
    }))
}

async fn today(ctx: Ctx) -> Response {
    answer(screen(&ctx).await, "Failed to fetch today")
}
