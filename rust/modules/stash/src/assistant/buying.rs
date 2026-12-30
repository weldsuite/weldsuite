//! What to buy, from the replenishment plans, the suppliers' terms and what
//! their last deliveries really took. Ordering stays
//! `POST /replenishment/purchase-orders`; here a person only says at which
//! supplier a product is bought from now on.

use std::collections::{BTreeMap, HashMap, HashSet};
use std::sync::Arc;

use axum::Router;
use axum::body::Bytes;
use axum::extract::State;
use axum::response::Response;
use axum::routing::{get, post};
use sea_orm::sea_query::Expr;
use sea_orm::{
    ColumnTrait, ConnectionTrait, DbErr, EntityTrait, QueryFilter, QueryOrder, QuerySelect,
};
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use time::{Date, Duration};
use weldsuite_catalogs::entity_events::PRODUCT_SUPPLIER_UPDATED;
use weldsuite_catalogs::permission_keys::{INVENTORY_READ, INVENTORY_UPDATE};
use weldsuite_core_domain::app_assistant::{self, Answer, Did};
use weldsuite_db::{OrmConn, orm};
use weldsuite_permissions::{PermissionGate, PermissionQueries};
use weldsuite_schema::tenant::{
    product_suppliers as links, purchase_orders as orders, stash_item_plans as plans, suppliers,
};

use super::data::{self, Catalogue, Clock, Item, ItemKey, item_key};
use super::done::After;
use super::{APP, Ctx, answer, body};
use crate::replenishment::load_settings;
use crate::{Refusal, StashState};

/// Deliveries looked at per request, newest first, and per supplier.
const RECEIVED: u64 = 500;
const PER_SUPPLIER: usize = 10;
/// Fewer deliveries than this say nothing about how long one takes.
const ENOUGH_DELIVERIES: usize = 2;
/// Another supplier is "sooner" when it saves this many sold-out days.
const SOONER_BY: i64 = 2;
/// And "cheaper" when its price is at most this share of the current one.
const CHEAPER: f64 = 0.95;
const PLANS: u64 = 500;
const CAN_WAIT: usize = 5;

pub(crate) fn routes<Q>(gate: &Arc<PermissionGate<Q>>) -> Router<StashState>
where
    Q: PermissionQueries + 'static,
{
    let update = || gate.require([INVENTORY_UPDATE]);
    Router::new()
        .route(
            "/buying",
            get(show).route_layer(gate.require([INVENTORY_READ])),
        )
        .route(
            "/buying/choose-supplier",
            post(choose).route_layer(update()),
        )
        .route("/buying/keep-supplier", post(keep).route_layer(update()))
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub(super) struct Line {
    pub(super) plan_id: String,
    pub(super) item: Item,
    pub(super) on_hand: i64,
    pub(super) per_day: f64,
    pub(super) runs_out_on: Option<String>,
    pub(super) quantity: i64,
    min_order_qty: Option<i32>,
    order_multiple: Option<i32>,
    pub(super) unit_cost: Option<f64>,
    enough_for_days: Option<i64>,
    arrives_on: String,
    gap_days: Option<i64>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub(super) struct Supplier {
    #[allow(clippy::struct_field_names, reason = "the contract's name")]
    pub(super) supplier_id: String,
    name: String,
    pub(super) currency: String,
    promised_days: Option<i64>,
    actual_days: Option<i64>,
    minimum_order_value: Option<f64>,
    pub(super) lines: Vec<Line>,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub(super) struct Offer {
    product_supplier_id: String,
    supplier_id: String,
    supplier_name: String,
    unit_cost: Option<f64>,
    currency: String,
    days: i64,
    min_order_qty: Option<i32>,
    sold_out_days: i64,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub(super) struct Choice {
    plan_id: String,
    item: Item,
    current: Offer,
    other: Offer,
    reason: &'static str,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub(super) struct Buying {
    pub(super) suppliers: Vec<Supplier>,
    pub(super) without_supplier: Vec<Line>,
    choice: Option<Choice>,
    can_wait: Value,
    pub(super) planned_at: Option<String>,
    enabled: bool,
}

/// The average days the deliveries took, `None` with too few.
pub(super) fn average_days(days: &[i64]) -> Option<i64> {
    if days.len() < ENOUGH_DELIVERIES {
        return None;
    }
    let count = i64::try_from(days.len()).ok()?;
    Some((days.iter().sum::<i64>() + count / 2) / count)
}

/// Days from ordering to receiving of each supplier's last deliveries.
pub(super) async fn delivery_days<C: ConnectionTrait>(
    db: &C,
    clock: &Clock,
) -> Result<HashMap<String, Vec<i64>>, DbErr> {
    let rows: Vec<(
        Option<String>,
        Option<time::PrimitiveDateTime>,
        Option<time::PrimitiveDateTime>,
    )> = orders::Entity::find()
        .select_only()
        .columns([
            orders::Column::SupplierId,
            orders::Column::OrderDate,
            orders::Column::ReceivedDate,
        ])
        .filter(orders::Column::DeletedAt.is_null())
        .filter(orders::Column::ReceivedDate.is_not_null())
        .filter(orders::Column::OrderDate.is_not_null())
        .order_by_desc(orders::Column::ReceivedDate)
        .limit(RECEIVED)
        .into_tuple()
        .all(db)
        .await?;
    let mut days: HashMap<String, Vec<i64>> = HashMap::new();
    for (supplier, ordered, received) in rows {
        let (Some(supplier), Some(ordered), Some(received)) = (supplier, ordered, received) else {
            continue;
        };
        let list = days.entry(supplier).or_default();
        if list.len() < PER_SUPPLIER {
            list.push(
                (clock.date(received) - clock.date(ordered))
                    .whole_days()
                    .max(0),
            );
        }
    }
    Ok(days)
}

/// Days sold out when something bought today arrives after `days`.
fn sold_out(today: Date, days: i64, runs_out: Option<Date>) -> i64 {
    runs_out.map_or(0, |out| {
        ((today + Duration::days(days)) - out).whole_days().max(0)
    })
}

/// Which of `others` is worth asking about instead of `current`, and why.
fn better(current: &Offer, others: &[Offer]) -> Option<(usize, &'static str)> {
    let sooner = others
        .iter()
        .enumerate()
        .filter(|(_, o)| current.sold_out_days - o.sold_out_days >= SOONER_BY)
        .min_by_key(|(_, o)| (o.sold_out_days, o.days));
    if let Some((at, _)) = sooner {
        return Some((at, "sooner"));
    }
    let price = current.unit_cost?;
    others
        .iter()
        .enumerate()
        .filter(|(_, o)| {
            o.currency == current.currency
                && o.sold_out_days <= current.sold_out_days
                && o.unit_cost.is_some_and(|c| c > 0.0 && c <= price * CHEAPER)
        })
        .min_by(|(_, a), (_, b)| {
            a.unit_cost
                .unwrap_or(0.0)
                .total_cmp(&b.unit_cost.unwrap_or(0.0))
        })
        .map(|(at, _)| (at, "cheaper"))
}

/// The terms of the live suppliers of the products.
struct Terms {
    links: Vec<links::Model>,
    suppliers: HashMap<String, suppliers::Model>,
    delivered: HashMap<String, Vec<i64>>,
}

impl Terms {
    async fn load<C: ConnectionTrait>(
        db: &C,
        clock: &Clock,
        products: &[String],
    ) -> Result<Self, DbErr> {
        let links = links::Entity::find()
            .filter(links::Column::DeletedAt.is_null())
            .filter(links::Column::ProductId.is_in(products.iter().map(String::as_str)))
            .order_by_desc(links::Column::IsPreferred)
            .order_by_asc(links::Column::CreatedAt)
            .all(db)
            .await?;
        let ids: HashSet<&str> = links.iter().map(|l| l.supplier_id.as_str()).collect();
        let suppliers = suppliers::Entity::find()
            .filter(suppliers::Column::Id.is_in(ids))
            .filter(suppliers::Column::DeletedAt.is_null())
            .all(db)
            .await?
            .into_iter()
            .filter(|s| s.is_active != Some(false))
            .map(|s| (s.id.clone(), s))
            .collect();
        Ok(Self {
            links,
            suppliers,
            delivered: delivery_days(db, clock).await?,
        })
    }

    fn link(&self, id: Option<&str>) -> Option<&links::Model> {
        self.links.iter().find(|l| Some(l.id.as_str()) == id)
    }

    fn promised(&self, link: &links::Model) -> Option<i64> {
        link.lead_time_days
            .or_else(|| {
                self.suppliers
                    .get(&link.supplier_id)?
                    .default_lead_time_days
            })
            .map(i64::from)
    }

    /// What it takes at this supplier: measured, else promised, else `fallback`.
    fn days(&self, link: &links::Model, fallback: i64) -> i64 {
        self.delivered
            .get(&link.supplier_id)
            .and_then(|days| average_days(days))
            .or_else(|| self.promised(link))
            .unwrap_or(fallback)
    }
}

/// The screen.
#[allow(clippy::too_many_lines)] // one screen, one pass over the plans
pub(super) async fn compute(ctx: &Ctx, clock: &Clock) -> Result<Buying, DbErr> {
    let db = orm(ctx.db());
    let settings = load_settings(&db).await?;
    let currency = data::currency(&db).await?;
    let answered = app_assistant::answered(&db, APP, time::OffsetDateTime::now_utc()).await?;
    let planned: Option<Option<time::PrimitiveDateTime>> = plans::Entity::find()
        .select_only()
        .expr(plans::Column::ComputedAt.max())
        .into_tuple()
        .one(&db)
        .await?;
    let mut open = plans::Entity::find()
        .filter(plans::Column::ReviewStatus.eq("open"))
        .filter(plans::Column::SuggestedQty.gt(0))
        .order_by_asc(plans::Column::StockoutDate)
        .limit(PLANS)
        .all(&db)
        .await?;
    // Soonest first; a product that doesn't run out in sight comes last.
    open.sort_by_key(|p| (p.stockout_date.is_none(), p.stockout_date));
    let waiting: Vec<plans::Model> = plans::Entity::find()
        .filter(plans::Column::SuggestedQty.eq(0))
        .filter(plans::Column::StockoutDate.is_not_null())
        .order_by_asc(plans::Column::StockoutDate)
        .limit(CAN_WAIT as u64)
        .all(&db)
        .await?;
    let waiting_count: Option<i64> = plans::Entity::find()
        .select_only()
        .expr(plans::Column::Id.count())
        .filter(plans::Column::SuggestedQty.eq(0))
        .into_tuple()
        .one(&db)
        .await?;
    let keys: Vec<ItemKey> = open
        .iter()
        .chain(&waiting)
        .map(|p| item_key(&p.product_id, p.variant_id.as_deref()))
        .collect();
    let catalogue = Catalogue::load(&db, &keys).await?;
    let products: Vec<String> = keys.iter().map(|k| k.0.clone()).collect();
    let terms = Terms::load(&db, clock, &products).await?;

    let mut by_supplier: BTreeMap<String, Supplier> = BTreeMap::new();
    let mut order: Vec<String> = Vec::new();
    let mut without = Vec::new();
    let mut choice = None;
    for plan in &open {
        let key = item_key(&plan.product_id, plan.variant_id.as_deref());
        let link = terms
            .link(plan.product_supplier_id.as_deref())
            .filter(|l| terms.suppliers.contains_key(&l.supplier_id));
        let planned_days = plan
            .lead_time_days
            .map_or(settings.lead_time_days, i64::from);
        let days = link.map_or(planned_days, |l| terms.days(l, planned_days));
        let per_day = data::num(plan.avg_daily_demand.as_ref()).unwrap_or(0.0);
        let quantity = i64::from(plan.suggested_qty);
        #[allow(clippy::cast_precision_loss, clippy::cast_possible_truncation)]
        let days_of_stock = (per_day > 0.0).then(|| (quantity as f64 / per_day).floor() as i64);
        let arrives = clock.today + Duration::days(days);
        let entry = Line {
            plan_id: plan.id.clone(),
            item: catalogue.item(&key),
            on_hand: i64::from(plan.on_hand),
            per_day: data::money(per_day),
            runs_out_on: plan.stockout_date.map(data::day),
            quantity,
            min_order_qty: link.and_then(|l| l.min_order_qty),
            order_multiple: link.map(|l| l.order_multiple).filter(|m| *m > 1),
            unit_cost: link
                .and_then(|l| data::num(l.unit_cost.as_ref()))
                .or(catalogue.facts(&key).cost),
            enough_for_days: days_of_stock,
            arrives_on: data::day(arrives),
            gap_days: plan.stockout_date.map(|out| (arrives - out).whole_days()),
        };
        let Some(link) = link else {
            without.push(entry);
            continue;
        };
        let supplier = &terms.suppliers[&link.supplier_id];
        if choice.is_none() && !answered.contains_key(&format!("supplier:{}", plan.id)) {
            let offer = |l: &links::Model| {
                let s = terms.suppliers.get(&l.supplier_id)?;
                let days = terms.days(l, planned_days);
                Some(Offer {
                    product_supplier_id: l.id.clone(),
                    supplier_id: s.id.clone(),
                    supplier_name: s.name.clone(),
                    unit_cost: data::num(l.unit_cost.as_ref()),
                    currency: l
                        .currency
                        .clone()
                        .or_else(|| s.currency.clone())
                        .unwrap_or_else(|| currency.clone()),
                    days,
                    min_order_qty: l.min_order_qty,
                    sold_out_days: sold_out(clock.today, days, plan.stockout_date),
                })
            };
            let others: Vec<Offer> = terms
                .links
                .iter()
                .filter(|l| {
                    l.id != link.id
                        && l.supplier_id != link.supplier_id
                        && l.product_id == link.product_id
                        && l.variant_id == link.variant_id
                })
                .filter_map(offer)
                .collect();
            if let Some(current) = offer(link)
                && let Some((at, reason)) = better(&current, &others)
            {
                choice = Some(Choice {
                    plan_id: plan.id.clone(),
                    item: entry.item.clone(),
                    current,
                    other: others[at].clone(),
                    reason,
                });
            }
        }
        if !by_supplier.contains_key(&supplier.id) {
            order.push(supplier.id.clone());
        }
        by_supplier
            .entry(supplier.id.clone())
            .or_insert_with(|| Supplier {
                supplier_id: supplier.id.clone(),
                name: supplier.name.clone(),
                currency: supplier
                    .currency
                    .clone()
                    .unwrap_or_else(|| currency.clone()),
                promised_days: supplier
                    .default_lead_time_days
                    .map(i64::from)
                    .or_else(|| terms.promised(link)),
                actual_days: terms
                    .delivered
                    .get(&supplier.id)
                    .and_then(|days| average_days(days)),
                minimum_order_value: data::num(supplier.minimum_order_value.as_ref()),
                lines: Vec::new(),
            })
            .lines
            .push(entry);
    }
    let soonest: Vec<Value> = waiting
        .iter()
        .map(|plan| {
            let key = item_key(&plan.product_id, plan.variant_id.as_deref());
            let lead = plan
                .lead_time_days
                .map_or(settings.lead_time_days, i64::from);
            json!({
                "item": catalogue.item(&key),
                "onHand": plan.on_hand,
                "perDay": data::money(data::num(plan.avg_daily_demand.as_ref()).unwrap_or(0.0)),
                "runsOutOn": plan.stockout_date.map(data::day),
                "orderAround": plan
                    .stockout_date
                    .map(|out| data::day((out - Duration::days(lead)).max(clock.today))),
            })
        })
        .collect();
    Ok(Buying {
        suppliers: order
            .into_iter()
            .filter_map(|id| by_supplier.remove(&id))
            .collect(),
        without_supplier: without,
        choice,
        can_wait: json!({ "count": waiting_count.unwrap_or(0), "soonest": soonest }),
        planned_at: planned.flatten().map(data::iso),
        enabled: settings.enabled,
    })
}

async fn screen(ctx: &Ctx) -> Result<Value, Refusal> {
    let clock = Clock::load(ctx.db()).await?;
    let buying = compute(ctx, &clock).await?;
    serde_json::to_value(buying).map_err(|e| Refusal::Database(DbErr::Json(e.to_string())))
}

async fn show(ctx: Ctx) -> Response {
    answer(screen(&ctx).await, "Failed to fetch what to buy")
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct Chosen {
    plan_id: String,
    product_supplier_id: String,
}

async fn choose(State(state): State<StashState>, ctx: Ctx, bytes: Bytes) -> Response {
    let result = async {
        let chosen: Chosen = body(&bytes)?;
        let user = ctx.caller.user_id.clone();
        let changed = weldsuite_db::atomically_with(ctx.db(), move |conn| {
            Box::pin(async move { switch(&OrmConn::new(conn), &chosen, &user).await })
        })
        .await?;
        ctx.caller.publish_in_order(
            &state,
            changed
                .into_iter()
                .map(|row| {
                    let id = row["id"].as_str().unwrap_or_default().to_owned();
                    (PRODUCT_SUPPLIER_UPDATED, id, row)
                })
                .collect(),
        );
        screen(&ctx).await
    }
    .await;
    answer(result, "Failed to choose the supplier")
}

async fn set_plan<C: ConnectionTrait>(
    db: &C,
    plan: &str,
    link: Option<&str>,
    supplier: Option<&str>,
) -> Result<(), DbErr> {
    plans::Entity::update_many()
        .col_expr(plans::Column::ProductSupplierId, Expr::value(link))
        .col_expr(plans::Column::SupplierId, Expr::value(supplier))
        .col_expr(
            plans::Column::UpdatedAt,
            Expr::value(weldsuite_db::utc_now()),
        )
        .filter(plans::Column::Id.eq(plan))
        .exec(db)
        .await
        .map(|_| ())
}

/// Buys the plan's product at the chosen supplier from now on; the changed
/// links.
async fn switch<C: ConnectionTrait>(
    db: &C,
    chosen: &Chosen,
    user: &str,
) -> Result<Vec<Value>, Refusal> {
    let plan = plans::Entity::find_by_id(chosen.plan_id.as_str())
        .lock_exclusive()
        .one(db)
        .await?
        .ok_or_else(|| Refusal::not_found("Plan", &chosen.plan_id))?;
    let link = links::Entity::find_by_id(chosen.product_supplier_id.as_str())
        .filter(links::Column::DeletedAt.is_null())
        .one(db)
        .await?
        .filter(|l| {
            l.product_id == plan.product_id
                && (l.variant_id.is_none() || l.variant_id == plan.variant_id)
        })
        .ok_or_else(|| super::invalid("That supplier does not sell this product"))?;
    let supplier = suppliers::Entity::find_by_id(link.supplier_id.as_str())
        .filter(suppliers::Column::DeletedAt.is_null())
        .one(db)
        .await?
        .ok_or_else(|| super::invalid("That supplier does not sell this product"))?;
    let previous: Option<String> = links::Entity::find()
        .select_only()
        .column(links::Column::Id)
        .filter(links::Column::DeletedAt.is_null())
        .filter(links::Column::ProductId.eq(link.product_id.as_str()))
        .filter(links::Column::VariantId.eq(link.variant_id.clone()))
        .filter(links::Column::IsPreferred.eq(true))
        .into_tuple()
        .one(db)
        .await?;
    let (row, mut changed) =
        crate::product_suppliers::prefer(db, &link.id, weldsuite_db::utc_now())
            .await?
            .ok_or_else(|| super::invalid("That supplier does not sell this product"))?;
    changed.push(row);
    set_plan(db, &plan.id, Some(&link.id), Some(&supplier.id)).await?;
    let key = item_key(&plan.product_id, plan.variant_id.as_deref());
    let catalogue = Catalogue::load(db, std::slice::from_ref(&key)).await?;
    app_assistant::record(
        db,
        Did {
            app: APP,
            what: "chose_supplier",
            why: "you_said",
            params: json!({
                "product": catalogue.item(&key).name,
                "supplier": supplier.name,
            }),
            entity_type: "product_supplier",
            entity_id: &link.id,
            undo: Some(json!({
                "planId": plan.id,
                "planLinkId": plan.product_supplier_id,
                "planSupplierId": plan.supplier_id,
                "preferredId": previous,
            })),
        },
    )
    .await?;
    app_assistant::answer(
        db,
        APP,
        &format!("supplier:{}", plan.id),
        user,
        &Answer {
            how: "switched".to_owned(),
            until: None,
        },
    )
    .await?;
    Ok(changed)
}

pub(super) async fn undo_choice<C: ConnectionTrait>(
    db: &C,
    undo: &Value,
) -> Result<After, Refusal> {
    let plan = undo["planId"].as_str().unwrap_or_default();
    set_plan(
        db,
        plan,
        undo["planLinkId"].as_str(),
        undo["planSupplierId"].as_str(),
    )
    .await?;
    let mut events = Vec::new();
    if let Some(preferred) = undo["preferredId"].as_str()
        && let Some((row, mut changed)) =
            crate::product_suppliers::prefer(db, preferred, weldsuite_db::utc_now()).await?
    {
        changed.push(row);
        events = changed
            .into_iter()
            .map(|row| {
                let id = row["id"].as_str().unwrap_or_default().to_owned();
                (PRODUCT_SUPPLIER_UPDATED, id, row)
            })
            .collect();
    }
    app_assistant::forget(db, APP, &format!("supplier:{plan}")).await?;
    Ok(After {
        events,
        settings: None,
    })
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct Kept {
    plan_id: String,
}

async fn keep(State(state): State<StashState>, ctx: Ctx, bytes: Bytes) -> Response {
    let result = async {
        let kept: Kept = body(&bytes)?;
        let db = orm(ctx.db());
        let plan = plans::Entity::find_by_id(kept.plan_id.as_str())
            .one(&db)
            .await?
            .ok_or_else(|| Refusal::not_found("Plan", &kept.plan_id))?;
        app_assistant::answer(
            &db,
            APP,
            &format!("supplier:{}", plan.id),
            &ctx.caller.user_id,
            &Answer {
                how: "kept".to_owned(),
                until: None,
            },
        )
        .await?;
        if let Some(link) = &plan.product_supplier_id {
            ctx.caller.publish(
                &state,
                PRODUCT_SUPPLIER_UPDATED,
                link,
                &json!({ "id": link, "productId": plan.product_id }),
            );
        }
        screen(&ctx).await
    }
    .await;
    answer(result, "Failed to keep the supplier")
}

#[cfg(test)]
mod tests {
    use super::*;

    fn offer(id: &str, cost: f64, sold_out_days: i64) -> Offer {
        Offer {
            product_supplier_id: id.to_owned(),
            supplier_id: id.to_owned(),
            supplier_name: id.to_owned(),
            unit_cost: Some(cost),
            currency: "EUR".to_owned(),
            days: sold_out_days + 3,
            min_order_qty: None,
            sold_out_days,
        }
    }

    #[test]
    fn a_lead_time_needs_two_deliveries() {
        assert_eq!(average_days(&[9]), None);
        assert_eq!(average_days(&[9, 12]), Some(11));
        assert_eq!(average_days(&[]), None);
    }

    #[test]
    fn sooner_comes_before_cheaper() {
        let current = offer("a", 10.0, 5);
        assert_eq!(
            better(&current, &[offer("b", 8.0, 5), offer("c", 12.0, 0)]),
            Some((1, "sooner"))
        );
        assert_eq!(
            better(&current, &[offer("b", 8.0, 5)]),
            Some((0, "cheaper"))
        );
        // Cheaper but longer sold out, or hardly cheaper: not worth asking.
        assert_eq!(better(&current, &[offer("b", 8.0, 6)]), None);
        assert_eq!(better(&current, &[offer("b", 9.8, 4)]), None);
    }
}
