//! The stock as a person reads it: per product what is free, how many days
//! that lasts and what happens next, and for one product the next 30 days.

use std::collections::{HashMap, HashSet};
use std::sync::Arc;

use axum::Router;
use axum::extract::{Path, RawQuery};
use axum::response::{IntoResponse, Response};
use axum::routing::get;
use sea_orm::{
    ColumnTrait, ConnectionTrait, DbErr, EntityTrait, QueryFilter, QueryOrder, QuerySelect,
};
use serde_json::{Value, json};
use time::{Date, Duration, PrimitiveDateTime};
use weldsuite_catalogs::permission_keys::INVENTORY_READ;
use weldsuite_db::orm;
use weldsuite_permissions::{PermissionGate, PermissionQueries};
use weldsuite_schema::tenant::{
    pick_list_items, purchase_order_items as po_items, purchase_orders as orders,
    stash_item_plans as plans, stock_adjustments, warehouse_locations as locations,
};

use super::data::{self, Catalogue, Clock, ItemKey, item_key};
use super::{Ctx, answer};
use crate::js::{query_param, query_set};
use crate::{Refusal, StashState, internal};

/// Stock expiring within this many days is named.
const EXPIRES_WITHIN: i64 = 30;
/// Fewer days left than this is worth watching.
const WATCH_DAYS: i64 = 30;
/// No pick for this long, and in stock this long: it stands still.
pub(super) const STILL_DAYS: i64 = 90;
/// How far ahead the day by day goes, and how far running out is looked for.
const AHEAD_DAYS: i64 = 30;
const HORIZON_DAYS: i64 = 365;
/// Without a plan, demand is what was picked over this many days.
const DEMAND_DAYS: i64 = 90;
const HISTORY: u64 = 40;
const DEFAULT_LIMIT: usize = 50;
const MAX_LIMIT: usize = 100;

pub(crate) fn routes<Q>(gate: &Arc<PermissionGate<Q>>) -> Router<StashState>
where
    Q: PermissionQueries + 'static,
{
    let read = || gate.require([INVENTORY_READ]);
    Router::new()
        .route("/stock", get(list).route_layer(read()))
        .route("/stock/{product_id}", get(ahead).route_layer(read()))
}

/// Something on its way.
#[derive(Debug, Clone)]
struct Arrival {
    date: Option<Date>,
    quantity: i64,
    purchase_order_id: String,
    supplier_name: Option<String>,
}

/// What is known about one product or variant.
#[derive(Debug, Default, Clone)]
struct Known {
    on_shelf: i64,
    allocated: i64,
    locations: Vec<String>,
    /// Expiry dates with what expires then.
    expiring: Vec<(Date, i64)>,
    /// The oldest stock still on the shelf.
    since: Option<PrimitiveDateTime>,
    planned: bool,
    per_day: f64,
    /// Days a new delivery takes, by the planner.
    lead_days: Option<i64>,
    suggested: i64,
    arrivals: Vec<Arrival>,
    last_picked: Option<PrimitiveDateTime>,
}

impl Known {
    fn free(&self) -> i64 {
        (self.on_shelf - self.allocated).max(0)
    }

    fn incoming(&self) -> i64 {
        self.arrivals.iter().map(|a| a.quantity).sum()
    }

    fn days_left(&self) -> Option<i64> {
        #[allow(clippy::cast_precision_loss, clippy::cast_possible_truncation)]
        (self.per_day > 0.0).then(|| (self.free() as f64 / self.per_day).floor() as i64)
    }
}

/// What [`state_of`] says: the state, and the number and date it is about.
#[derive(Debug, PartialEq)]
struct State {
    name: &'static str,
    quantity: Option<i64>,
    date: Option<Date>,
}

fn state_of(known: &Known, today: Date, now: PrimitiveDateTime) -> State {
    let state = |name, quantity, date| State {
        name,
        quantity,
        date,
    };
    let free = known.free();
    let days_left = known.days_left();
    let wanted = known.per_day > 0.0 || known.planned;
    let low = free == 0 && wanted
        || days_left.is_some_and(|days| days <= known.lead_days.unwrap_or(WATCH_DAYS));
    let incoming = known.incoming();
    if low && incoming > 0 {
        let first = known.arrivals.iter().filter_map(|a| a.date).min();
        return state("on_its_way", Some(incoming), first);
    }
    if free == 0 && wanted {
        return state("sold_out", None, None);
    }
    let runs_out = days_left.map(|days| today + Duration::days(days));
    if known.suggested > 0 {
        return state("order_now", Some(known.suggested), runs_out);
    }
    let soon = today + Duration::days(EXPIRES_WITHIN);
    if let Some((date, quantity)) = known
        .expiring
        .iter()
        .filter(|(date, _)| *date <= soon)
        .min_by_key(|(date, _)| *date)
    {
        return state("expires", Some(*quantity), Some(*date));
    }
    if days_left.is_some_and(|days| days <= WATCH_DAYS) {
        return state("watch", None, runs_out);
    }
    let old = now - Duration::days(STILL_DAYS);
    if free > 0
        && known.last_picked.is_none_or(|at| at < old)
        && known.since.is_some_and(|at| at < old)
    {
        return state(
            "standing_still",
            None,
            known.last_picked.map(PrimitiveDateTime::date),
        );
    }
    state("fine", None, None)
}

/// The order the list shows states in.
fn urgency(state: &str) -> usize {
    [
        "sold_out",
        "order_now",
        "expires",
        "on_its_way",
        "watch",
        "standing_still",
        "fine",
    ]
    .iter()
    .position(|s| *s == state)
    .unwrap_or(usize::MAX)
}

/// Everything about the stock, of all products or one.
#[allow(clippy::too_many_lines)] // one query per source
async fn gather<C: ConnectionTrait>(
    db: &C,
    clock: &Clock,
    product: Option<&str>,
) -> Result<HashMap<ItemKey, Known>, DbErr> {
    let mut known: HashMap<ItemKey, Known> = HashMap::new();
    let only = product.map(|p| vec![p.to_owned()]);
    let buckets = data::stocked(db, None, only.as_deref()).await?;
    let codes: HashMap<String, String> = locations::Entity::find()
        .select_only()
        .columns([locations::Column::Id, locations::Column::Code])
        .filter(
            locations::Column::Id.is_in(
                buckets
                    .iter()
                    .filter_map(|b| b.location_id.as_deref())
                    .collect::<HashSet<_>>(),
            ),
        )
        .into_tuple::<(String, String)>()
        .all(db)
        .await?
        .into_iter()
        .collect();
    for bucket in &buckets {
        let entry = known
            .entry(item_key(&bucket.product_id, bucket.variant_id.as_deref()))
            .or_default();
        entry.on_shelf += i64::from(bucket.quantity_on_hand);
        entry.allocated += data::units(bucket.quantity_allocated);
        if let Some(code) = bucket.location_id.as_ref().and_then(|id| codes.get(id))
            && !entry.locations.contains(code)
        {
            entry.locations.push(code.clone());
        }
        if let Some(expiry) = bucket.expiry_date {
            entry
                .expiring
                .push((expiry.date(), i64::from(bucket.quantity_on_hand)));
        }
        let since = bucket.received_date.unwrap_or(bucket.created_at);
        entry.since = Some(entry.since.map_or(since, |old| old.min(since)));
    }

    let mut query = plans::Entity::find();
    if let Some(product) = product {
        query = query.filter(plans::Column::ProductId.eq(product));
    }
    for plan in query.limit(20_000).all(db).await? {
        let entry = known
            .entry(item_key(&plan.product_id, plan.variant_id.as_deref()))
            .or_default();
        entry.planned = true;
        entry.per_day += data::num(plan.avg_daily_demand.as_ref()).unwrap_or(0.0);
        if let Some(days) = plan.lead_time_days {
            entry.lead_days = Some(entry.lead_days.unwrap_or(0).max(i64::from(days)));
        }
        if plan.review_status == "open" {
            entry.suggested += i64::from(plan.suggested_qty);
        }
    }

    for (key, arrival) in arrivals(db, clock, product).await? {
        known.entry(key).or_default().arrivals.push(arrival);
    }

    let mut picked = pick_list_items::Entity::find()
        .select_only()
        .columns([
            pick_list_items::Column::ProductId,
            pick_list_items::Column::VariantId,
        ])
        .expr(pick_list_items::Column::PickedAt.max())
        .filter(pick_list_items::Column::QuantityPicked.gt(0))
        .group_by(pick_list_items::Column::ProductId)
        .group_by(pick_list_items::Column::VariantId);
    if let Some(product) = product {
        picked = picked.filter(pick_list_items::Column::ProductId.eq(product));
    }
    for (product, variant, at) in picked
        .into_tuple::<(String, Option<String>, Option<PrimitiveDateTime>)>()
        .all(db)
        .await?
    {
        if let Some(entry) = known.get_mut(&item_key(&product, variant.as_deref())) {
            entry.last_picked = at;
        }
    }

    // Without a plan, demand is what was picked lately.
    let mut recent = pick_list_items::Entity::find()
        .select_only()
        .columns([
            pick_list_items::Column::ProductId,
            pick_list_items::Column::VariantId,
        ])
        .expr(pick_list_items::Column::QuantityPicked.sum())
        .filter(pick_list_items::Column::PickedAt.gte(clock.days_ago(DEMAND_DAYS)))
        .group_by(pick_list_items::Column::ProductId)
        .group_by(pick_list_items::Column::VariantId);
    if let Some(product) = product {
        recent = recent.filter(pick_list_items::Column::ProductId.eq(product));
    }
    for (product, variant, quantity) in recent
        .into_tuple::<(String, Option<String>, Option<i64>)>()
        .all(db)
        .await?
    {
        if let Some(entry) = known.get_mut(&item_key(&product, variant.as_deref()))
            && !entry.planned
        {
            #[allow(clippy::cast_precision_loss)]
            let per_day = quantity.unwrap_or(0) as f64 / DEMAND_DAYS as f64;
            entry.per_day = per_day;
        }
    }
    Ok(known)
}

/// Open purchase-order lines.
async fn arrivals<C: ConnectionTrait>(
    db: &C,
    clock: &Clock,
    product: Option<&str>,
) -> Result<Vec<(ItemKey, Arrival)>, DbErr> {
    let open: HashMap<String, (Option<PrimitiveDateTime>, Option<String>)> = orders::Entity::find()
        .select_only()
        .columns([
            orders::Column::Id,
            orders::Column::ExpectedDate,
            orders::Column::SupplierName,
        ])
        .filter(orders::Column::DeletedAt.is_null())
        .filter(orders::Column::Status.is_in(["ordered", "partial"]))
        .limit(1000)
        .into_tuple::<(String, Option<PrimitiveDateTime>, Option<String>)>()
        .all(db)
        .await?
        .into_iter()
        .map(|(id, expected, supplier)| (id, (expected, supplier)))
        .collect();
    if open.is_empty() {
        return Ok(Vec::new());
    }
    let mut query = po_items::Entity::find()
        .filter(po_items::Column::PurchaseOrderId.is_in(open.keys().map(String::as_str)));
    if let Some(product) = product {
        query = query.filter(po_items::Column::ProductId.eq(product));
    }
    Ok(query
        .all(db)
        .await?
        .into_iter()
        .filter_map(|line| {
            let product = line.product_id?;
            let quantity = i64::from(line.quantity_ordered) - data::units(line.quantity_received);
            let (expected, supplier) = open.get(&line.purchase_order_id)?;
            (quantity > 0).then(|| {
                (
                    item_key(&product, line.variant_id.as_deref()),
                    Arrival {
                        // An expected date is a day, not a moment.
                        date: expected.map(|at| {
                            if at.time() == time::Time::MIDNIGHT {
                                at.date()
                            } else {
                                clock.date(at)
                            }
                        }),
                        quantity,
                        purchase_order_id: line.purchase_order_id.clone(),
                        supplier_name: supplier.clone(),
                    },
                )
            })
        })
        .collect())
}

fn row(catalogue: &Catalogue, key: &ItemKey, known: &Known, state: &State) -> Value {
    json!({
        "item": catalogue.item(key),
        "locationCodes": known.locations,
        "free": known.free(),
        "daysLeft": known.days_left(),
        "state": state.name,
        "quantity": state.quantity,
        "date": state.date.map(data::day),
    })
}

fn matches_search(catalogue: &Catalogue, key: &ItemKey, needle: &str) -> bool {
    let facts = catalogue.facts(key);
    [
        Some(&facts.name),
        facts.sku.as_ref(),
        facts.barcode.as_ref(),
    ]
    .into_iter()
    .flatten()
    .any(|text| text.to_lowercase().contains(needle))
}

struct Page {
    rows: Vec<Value>,
    total: usize,
    cursor: Option<String>,
}

async fn page(
    ctx: &Ctx,
    needs: bool,
    search: Option<&str>,
    offset: usize,
    limit: usize,
) -> Result<Page, DbErr> {
    let db = orm(ctx.db());
    let clock = Clock::load(ctx.db()).await?;
    let known = gather(&db, &clock, None).await?;
    let keys: Vec<ItemKey> = known.keys().cloned().collect();
    let catalogue = Catalogue::load(&db, &keys).await?;
    let needle = search
        .map(|s| s.trim().to_lowercase())
        .filter(|s| !s.is_empty());
    let mut found: Vec<(ItemKey, State)> = keys
        .into_iter()
        .map(|key| {
            let state = state_of(&known[&key], clock.today, clock.now);
            (key, state)
        })
        .filter(|(_, state)| !needs || !matches!(state.name, "fine" | "standing_still"))
        .filter(|(key, _)| {
            needle
                .as_deref()
                .is_none_or(|needle| matches_search(&catalogue, key, needle))
        })
        .collect();
    found.sort_by_cached_key(|(key, state)| {
        (
            urgency(state.name),
            known[key].days_left().unwrap_or(i64::MAX),
            catalogue.item(key).name,
        )
    });
    let total = found.len();
    let next = offset.saturating_add(limit);
    Ok(Page {
        rows: found
            .iter()
            .skip(offset)
            .take(limit)
            .map(|(key, state)| row(&catalogue, key, &known[key], state))
            .collect(),
        total,
        cursor: (next < total).then(|| next.to_string()),
    })
}

async fn list(ctx: Ctx, RawQuery(query): RawQuery) -> Response {
    let query = query.as_deref();
    let needs = query_param(query, "view").as_deref() != Some("all");
    let search = query_set(query, "search");
    let offset = query_set(query, "cursor")
        .and_then(|c| c.parse::<usize>().ok())
        .unwrap_or(0);
    let limit = query_param(query, "limit")
        .and_then(|l| l.parse::<usize>().ok())
        .unwrap_or(DEFAULT_LIMIT)
        .clamp(1, MAX_LIMIT);
    match page(&ctx, needs, search.as_deref(), offset, limit).await {
        Ok(page) => axum::Json(json!({
            "data": page.rows,
            "pagination": {
                "totalCount": page.total,
                "hasMore": page.cursor.is_some(),
                "cursor": page.cursor,
            },
        }))
        .into_response(),
        Err(error) => internal(&error, "Failed to fetch the stock"),
    }
}

/// The day it is gone: `free` less `per_day`, with what arrives.
fn runs_out(free: i64, per_day: f64, arrivals: &[(Date, i64)], today: Date) -> Option<Date> {
    if per_day <= 0.0 {
        return None;
    }
    (0..=HORIZON_DAYS).find_map(|offset| {
        let day = today + Duration::days(offset);
        (left(free, per_day, arrivals, today, day) <= 0.0).then_some(day)
    })
}

/// What is left at the start of `day`.
fn left(free: i64, per_day: f64, arrivals: &[(Date, i64)], today: Date, day: Date) -> f64 {
    let arrived: i64 = arrivals
        .iter()
        .filter(|(at, _)| *at >= today && *at <= day)
        .map(|(_, quantity)| quantity)
        .sum();
    #[allow(clippy::cast_precision_loss, reason = "stock counts")]
    let left = (free + arrived) as f64 - per_day * (day - today).whole_days() as f64;
    left
}

/// Day by day for the next 30 days.
fn look_ahead(free: i64, per_day: f64, arrivals: &[(Date, i64)], today: Date) -> Vec<Value> {
    #[allow(clippy::cast_possible_truncation)]
    let whole = |n: f64| n.max(0.0).floor() as i64;
    (1..=AHEAD_DAYS)
        .map(|offset| {
            let day = today + Duration::days(offset);
            json!({
                "date": data::day(day),
                "expected": whole(left(free, per_day, arrivals, today, day)),
                "without": whole(left(free, per_day, &[], today, day)),
            })
        })
        .collect()
}

fn history_kind(kind: &str, source: Option<&str>) -> Option<&'static str> {
    Some(match (kind, source) {
        ("transfer_out", _) => return None,
        ("transfer_in", _) => "moved",
        (_, Some("cycle_count")) | ("cycle_count", _) => "counted",
        ("shipped", _) | (_, Some("pick_list")) => "picked",
        ("return", _) | (_, Some("return")) => "returned",
        ("received", _) | (_, Some("purchase_order")) => "received",
        _ => "adjusted",
    })
}

async fn history<C: ConnectionTrait>(
    db: &C,
    product: &str,
    variant: Option<&str>,
) -> Result<Vec<Value>, DbErr> {
    let mut adjustments = stock_adjustments::Entity::find()
        .filter(stock_adjustments::Column::ProductId.eq(product))
        .order_by_desc(stock_adjustments::Column::CreatedAt)
        .limit(HISTORY);
    let mut reserved = pick_list_items::Entity::find()
        .filter(pick_list_items::Column::ProductId.eq(product))
        .filter(pick_list_items::Column::Status.eq("pending"))
        .order_by_desc(pick_list_items::Column::CreatedAt)
        .limit(HISTORY);
    if let Some(variant) = variant {
        adjustments = adjustments.filter(stock_adjustments::Column::VariantId.eq(variant));
        reserved = reserved.filter(pick_list_items::Column::VariantId.eq(variant));
    }
    let adjustments = adjustments.all(db).await?;
    let reserved = reserved.all(db).await?;
    let users: Vec<String> = adjustments
        .iter()
        .filter_map(|a| a.performed_by.clone())
        .collect();
    let names = data::member_names(db, &users).await?;
    let mut rows: Vec<(PrimitiveDateTime, Value)> = adjustments
        .into_iter()
        .filter_map(|a| {
            let kind = history_kind(&a.type_, a.source_type.as_deref())?;
            Some((
                a.created_at,
                json!({
                    "id": a.id,
                    "at": data::iso(a.created_at),
                    "kind": kind,
                    "quantity": a.adjustment_quantity,
                    "note": a.reason,
                    "userName": a.performed_by.as_ref().and_then(|u| names.get(u)),
                    "reference": a.source_number,
                }),
            ))
        })
        .chain(reserved.into_iter().map(|line| {
            (
                line.created_at,
                json!({
                    "id": line.id,
                    "at": data::iso(line.created_at),
                    "kind": "reserved",
                    "quantity": line.quantity_required,
                    "note": null,
                    "userName": null,
                    "reference": null,
                }),
            )
        }))
        .collect();
    rows.sort_by_key(|(at, _)| std::cmp::Reverse(*at));
    rows.truncate(usize::try_from(HISTORY).unwrap_or(40));
    Ok(rows.into_iter().map(|(_, row)| row).collect())
}

/// One product (all its variants without `variant`).
async fn product_ahead(ctx: &Ctx, product: &str, variant: Option<&str>) -> Result<Value, Refusal> {
    let db = orm(ctx.db());
    let clock = Clock::load(ctx.db()).await?;
    let mut all = gather(&db, &clock, Some(product)).await?;
    if let Some(variant) = variant {
        all.retain(|key, _| key.1.as_deref() == Some(variant));
    }
    let mut known = Known::default();
    for one in all.into_values() {
        known.on_shelf += one.on_shelf;
        known.allocated += one.allocated;
        for code in one.locations {
            if !known.locations.contains(&code) {
                known.locations.push(code);
            }
        }
        known.expiring.extend(one.expiring);
        known.since = [known.since, one.since].into_iter().flatten().min();
        known.planned |= one.planned;
        known.per_day += one.per_day;
        known.lead_days = known.lead_days.max(one.lead_days);
        known.suggested += one.suggested;
        known.arrivals.extend(one.arrivals);
        known.last_picked = known.last_picked.max(one.last_picked);
    }
    let key = item_key(product, variant);
    let catalogue = Catalogue::load(&db, std::slice::from_ref(&key)).await?;
    if catalogue.facts(&key).name.is_empty() {
        return Err(Refusal::not_found("Product", product));
    }
    let state = state_of(&known, clock.today, clock.now);
    let ordered: Vec<(Date, i64)> = known
        .arrivals
        .iter()
        .filter_map(|a| Some((a.date?, a.quantity)))
        .collect();
    let mut arriving: Vec<(Date, Value)> = known
        .arrivals
        .iter()
        .filter_map(|a| {
            let date = a.date?;
            Some((
                date,
                json!({
                    "date": data::day(date),
                    "quantity": a.quantity,
                    "kind": "ordered",
                    "purchaseOrderId": a.purchase_order_id,
                    "supplierName": a.supplier_name,
                }),
            ))
        })
        .collect();
    let mut expected = ordered;
    if known.suggested > 0
        && let Some(days) = known.lead_days
    {
        let date = clock.today + Duration::days(days);
        expected.push((date, known.suggested));
        arriving.push((
            date,
            json!({
                "date": data::day(date),
                "quantity": known.suggested,
                "kind": "suggested",
                "purchaseOrderId": null,
                "supplierName": null,
            }),
        ));
    }
    arriving.sort_by_key(|(date, _)| *date);
    let mut result = row(&catalogue, &key, &known, &state);
    let more = json!({
        "onShelf": known.on_shelf,
        "forOrders": known.allocated,
        "onItsWay": known.incoming(),
        "perDay": data::money(known.per_day),
        "ahead": look_ahead(known.free(), known.per_day, &expected, clock.today),
        "arrivals": arriving.into_iter().map(|(_, a)| a).collect::<Vec<_>>(),
        "runsOutOn": runs_out(known.free(), known.per_day, &expected, clock.today).map(data::day),
        "runsOutWithout": runs_out(known.free(), known.per_day, &[], clock.today).map(data::day),
        "history": history(&db, product, variant).await?,
    });
    if let (Value::Object(result), Value::Object(more)) = (&mut result, more) {
        result.extend(more);
    }
    Ok(result)
}

async fn ahead(ctx: Ctx, Path(product): Path<String>, RawQuery(query): RawQuery) -> Response {
    let variant = query_set(query.as_deref(), "variantId");
    answer(
        product_ahead(&ctx, &product, variant.as_deref()).await,
        "Failed to fetch the product's stock",
    )
}

#[cfg(test)]
mod tests {
    use super::*;

    const TODAY: Date = time::macros::date!(2026 - 12 - 01);
    const NOW: PrimitiveDateTime = time::macros::datetime!(2026-12-01 12:00);

    fn known(on_shelf: i64, per_day: f64) -> Known {
        Known {
            on_shelf,
            per_day,
            lead_days: Some(7),
            since: Some(NOW - Duration::days(200)),
            last_picked: Some(NOW - Duration::days(1)),
            ..Known::default()
        }
    }

    #[test]
    fn a_state_says_what_happens_next() {
        let name = |k: &Known| state_of(k, TODAY, NOW).name;
        assert_eq!(name(&known(0, 1.0)), "sold_out");
        let mut coming = known(3, 1.0);
        coming.arrivals.push(Arrival {
            date: Some(TODAY + Duration::days(2)),
            quantity: 20,
            purchase_order_id: "po".to_owned(),
            supplier_name: None,
        });
        assert_eq!(name(&coming), "on_its_way");
        let mut order = known(50, 2.0);
        order.suggested = 40;
        assert_eq!(name(&order), "order_now");
        assert_eq!(name(&known(20, 1.0)), "watch");
        assert_eq!(name(&known(500, 1.0)), "fine");
        let mut still = known(5, 0.0);
        still.last_picked = None;
        assert_eq!(name(&still), "standing_still");
        let mut old = known(500, 1.0);
        old.expiring.push((TODAY + Duration::days(10), 6));
        assert_eq!(name(&old), "expires");
    }

    #[test]
    fn looks_ahead_with_and_without_what_arrives() {
        let arrivals = [(TODAY + Duration::days(3), 10)];
        let days = look_ahead(4, 2.0, &arrivals, TODAY);
        assert_eq!(days.len(), 30);
        assert_eq!(days[0]["expected"], 2);
        assert_eq!(days[2]["expected"], 8);
        assert_eq!(days[2]["without"], 0);
        assert_eq!(
            runs_out(4, 2.0, &[], TODAY),
            Some(TODAY + Duration::days(2))
        );
        assert_eq!(
            runs_out(4, 2.0, &arrivals, TODAY),
            Some(TODAY + Duration::days(2))
        );
        assert_eq!(runs_out(4, 0.0, &arrivals, TODAY), None);
    }
}
