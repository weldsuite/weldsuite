//! Picking rounds: the orders that can ship now, grouped so one walk fills
//! several boxes. A round keeps one pick list per order (packing, labels and
//! shipping work per pick list); a started round is those lists, made in one
//! transaction (which also allocates the stock) and marked in their
//! `metadata`.

use std::collections::{BTreeMap, HashMap, HashSet};
use std::sync::Arc;

use axum::Router;
use axum::body::Bytes;
use axum::extract::{Path, RawQuery, State};
use axum::response::Response;
use axum::routing::{get, post};
use sea_orm::sea_query::Expr;
use sea_orm::sea_query::extension::postgres::PgExpr;
use sea_orm::{
    ColumnTrait, Condition, ConnectionTrait, DbErr, EntityTrait, QueryFilter, QueryOrder,
    QuerySelect,
};
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use weldsuite_catalogs::entity_events::{PICKLIST_COMPLETED, PICKLIST_CREATED, PICKLIST_UPDATED};
use weldsuite_catalogs::permission_keys::{PICKLISTS_CREATE, PICKLISTS_READ, PICKLISTS_UPDATE};
use weldsuite_db::{OrmConn, orm};
use weldsuite_kit::generate_id;
use weldsuite_permissions::{PermissionGate, PermissionQueries};
use weldsuite_schema::tenant::{
    inventory, order_items, orders, pick_list_items, pick_lists, purchase_order_items as po_items,
    purchase_orders, warehouse_locations as locations,
};

use super::data::{self, Catalogue, Clock, Facts, ItemKey, item_key};
use super::packing::{self, Boxes};
use super::{Ctx, answer, body};
use crate::js::query_set;
use crate::pick_lists::pick_refusal;
use crate::picking::{
    ExpiryRule, Generate, RoundBox, cancel_on, choose, complete_on, generate_on,
    record_oldest_first,
};
use crate::{Refusal, StashState};

/// The orders looked at, oldest first.
const CANDIDATES: u64 = 200;
/// Boxes on one trolley.
const PER_ROUND: usize = 8;
/// The time estimate: fetching the trolley and the boxes, then per bin to
/// stop at and per unit to take, scan and put in a box.
const SETUP_SECONDS: i64 = 180;
const SECONDS_PER_STOP: i64 = 45;
const SECONDS_PER_UNIT: i64 = 10;
/// An order this heavy, in kilograms, goes with the heavy round.
const HEAVY_KG: f64 = 10.0;
/// An order of at most this many units is small.
const SMALL_UNITS: i64 = 5;
/// Orders that may be picked: paid, or allowed to be paid later.
const PAID: [&str; 3] = ["paid", "partially_refunded", "on_invoice"];
/// Orders with nothing to send.
const NOT_TO_SEND: [&str; 6] = [
    "cancelled",
    "canceled",
    "failed",
    "completed",
    "refunded",
    "draft",
];
const PICKING: [&str; 3] = ["pending", "assigned", "in_progress"];
const DONE_LINE: [&str; 4] = ["picked", "partial", "short", "skipped"];

pub(crate) fn routes<Q>(gate: &Arc<PermissionGate<Q>>) -> Router<StashState>
where
    Q: PermissionQueries + 'static,
{
    let read = || gate.require([PICKLISTS_READ]);
    let update = || gate.require([PICKLISTS_UPDATE]);
    Router::new()
        .route("/rounds", get(list).route_layer(read()))
        .route(
            "/rounds",
            post(start).route_layer(gate.require([PICKLISTS_CREATE])),
        )
        .route("/rounds/{id}", get(show).route_layer(read()))
        .route("/rounds/{id}/cancel", post(cancel).route_layer(update()))
        .route("/rounds/{id}/finish", post(finish).route_layer(update()))
}

/// The minutes a round takes, rounded up.
fn minutes(stops: usize, units: i64) -> i64 {
    let stops = i64::try_from(stops).unwrap_or(i64::MAX / SECONDS_PER_STOP);
    (SETUP_SECONDS + stops * SECONDS_PER_STOP + units * SECONDS_PER_UNIT + 59) / 60
}

/// One line still to send.
#[derive(Debug, Clone)]
struct Line {
    key: ItemKey,
    name: String,
    quantity: i64,
}

/// An order that can be picked, with where its lines come from.
#[derive(Debug, Clone)]
struct Order {
    id: String,
    number: String,
    customer: Option<String>,
    city: Option<String>,
    carrier: Option<String>,
    lines: Vec<Line>,
    /// The picking sequence and bin of each line.
    bins: Vec<(i32, String)>,
}

impl Order {
    fn units(&self) -> i64 {
        self.lines.iter().map(|l| l.quantity).sum()
    }

    /// Where its walk starts, to put neighbours together.
    fn first_bin(&self) -> Option<&(i32, String)> {
        self.bins.iter().min()
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord)]
enum Kind {
    Small,
    Fragile,
    Heavy,
    Mixed,
}

fn kind(fragile: bool, weight: Option<f64>, units: i64) -> Kind {
    if fragile {
        Kind::Fragile
    } else if weight.is_some_and(|w| w > HEAVY_KG) {
        Kind::Heavy
    } else if units <= SMALL_UNITS {
        Kind::Small
    } else {
        Kind::Mixed
    }
}

/// An order with its kind and where its walk starts.
type Placed<T> = (Kind, Option<(i32, String)>, T);

/// Orders of one kind, neighbours in the walk together, at most
/// [`PER_ROUND`] each.
fn group<T>(mut orders: Vec<Placed<T>>) -> Vec<(Kind, Vec<T>)> {
    orders.sort_by(|a, b| (a.0, &a.1).cmp(&(b.0, &b.1)));
    let mut rounds: Vec<(Kind, Vec<T>)> = Vec::new();
    for (kind, _, one) in orders {
        match rounds.last_mut() {
            Some((previous, members)) if *previous == kind && members.len() < PER_ROUND => {
                members.push(one);
            }
            _ => rounds.push((kind, vec![one])),
        }
    }
    rounds
}

/// What keeps an order from being picked, before looking at its lines.
fn held_back(approval: &str, payment: Option<&str>) -> Option<&'static str> {
    match approval {
        "pending" => return Some("approval"),
        "rejected" => return Some("rejected"),
        _ => {}
    }
    (!payment.is_some_and(|p| PAID.contains(&p))).then_some("unpaid")
}

fn address_text(order: &orders::Model, key: &str) -> Option<String> {
    order
        .shipping_address
        .as_ref()?
        .get(key)?
        .as_str()
        .map(str::trim)
        .filter(|v| !v.is_empty())
        .map(str::to_owned)
}

fn has_address(order: &orders::Model) -> bool {
    ["line1", "city", "postalCode", "country"]
        .into_iter()
        .all(|key| address_text(order, key).is_some())
        && (address_text(order, "name").is_some() || order.customer_name.is_some())
}

/// Orders waiting to be picked, oldest first.
fn waiting() -> sea_orm::Select<orders::Entity> {
    use orders::Column;
    orders::Entity::find()
        .filter(Column::DeletedAt.is_null())
        .filter(Column::Status.is_not_in(NOT_TO_SEND))
        .filter(
            Condition::any()
                .add(Column::FulfillmentStatus.is_null())
                .add(Column::FulfillmentStatus.is_in(["unfulfilled", "partial"])),
        )
        .order_by_asc(Column::CreatedAt)
}

/// The lines of the orders that still go in a parcel; `Err` for an order with
/// one that names no product.
async fn lines_of<C: ConnectionTrait>(
    db: &C,
    order_ids: &[&str],
) -> Result<HashMap<String, Result<Vec<Line>, ()>>, DbErr> {
    let rows = order_items::Entity::find()
        .filter(order_items::Column::OrderId.is_in(order_ids.iter().copied()))
        .order_by_asc(order_items::Column::Id)
        .all(db)
        .await?;
    let mut lines: HashMap<String, Result<Vec<Line>, ()>> = HashMap::new();
    for row in rows {
        let quantity = i64::from(row.quantity) - data::units(row.fulfilled_quantity);
        if row.requires_shipping == Some(0) || quantity <= 0 {
            continue;
        }
        let entry = lines.entry(row.order_id).or_insert_with(|| Ok(Vec::new()));
        match row.product_id.filter(|p| !p.is_empty()) {
            Some(product) => {
                if let Ok(list) = entry {
                    list.push(Line {
                        key: item_key(&product, row.variant_id.as_deref()),
                        name: row.name,
                        quantity,
                    });
                }
            }
            None => *entry = Err(()),
        }
    }
    Ok(lines)
}

/// Stock of one bucket while the orders are handed their units.
struct Bucket {
    key: ItemKey,
    free: i64,
    expiry: Option<time::PrimitiveDateTime>,
    primary: bool,
    sequence: i32,
    bin: String,
}

async fn buckets<C: ConnectionTrait>(
    db: &C,
    warehouse: &str,
    products: &[String],
) -> Result<Vec<Bucket>, DbErr> {
    let rows: Vec<inventory::Model> = data::stocked(db, Some(warehouse), Some(products)).await?;
    let places: HashMap<String, (String, Option<bool>, Option<i32>)> = locations::Entity::find()
        .select_only()
        .columns([
            locations::Column::Id,
            locations::Column::Code,
            locations::Column::IsPrimaryPick,
            locations::Column::PickingSequence,
        ])
        .filter(locations::Column::Id.is_in(rows.iter().filter_map(|b| b.location_id.as_deref())))
        .into_tuple::<(String, String, Option<bool>, Option<i32>)>()
        .all(db)
        .await?
        .into_iter()
        .map(|(id, code, primary, sequence)| (id, (code, primary, sequence)))
        .collect();
    let mut buckets: Vec<Bucket> = rows
        .into_iter()
        .map(|row| {
            let place = row.location_id.as_ref().and_then(|id| places.get(id));
            Bucket {
                key: item_key(&row.product_id, row.variant_id.as_deref()),
                free: i64::from(row.quantity_on_hand) - data::units(row.quantity_allocated),
                expiry: row.expiry_date,
                primary: place.and_then(|p| p.1) == Some(true),
                sequence: place.and_then(|p| p.2).unwrap_or(i32::MAX),
                bin: place.map(|p| p.0.clone()).unwrap_or_default(),
            }
        })
        .collect();
    // The order pickers are sent in ([`crate::picking`]).
    buckets.sort_by_key(|b| (!b.primary, b.sequence));
    Ok(buckets)
}

/// Takes each line from one bucket, as generating a pick list will; the first
/// line that has none is returned and nothing is taken.
fn reserve(
    buckets: &mut [Bucket],
    lines: &[Line],
    rule: &ExpiryRule,
) -> Result<Vec<(i32, String)>, usize> {
    let mut taken: Vec<(usize, i64)> = Vec::new();
    let mut bins = Vec::new();
    for (at, line) in lines.iter().enumerate() {
        let fitting: Vec<usize> = buckets
            .iter()
            .enumerate()
            .filter(|(_, b)| b.key == line.key && b.free >= line.quantity)
            .map(|(i, _)| i)
            .collect();
        let dates: Vec<_> = fitting.iter().map(|i| buckets[*i].expiry).collect();
        let Some(chosen) = choose(&dates, rule.applies(&line.key.0)).map(|c| fitting[c]) else {
            for (bucket, quantity) in taken {
                buckets[bucket].free += quantity;
            }
            return Err(at);
        };
        buckets[chosen].free -= line.quantity;
        taken.push((chosen, line.quantity));
        bins.push((buckets[chosen].sequence, buckets[chosen].bin.clone()));
    }
    Ok(bins)
}

/// The soonest date an open purchase order brings each product.
async fn expected<C: ConnectionTrait>(
    db: &C,
    products: &[String],
) -> Result<HashMap<String, time::Date>, DbErr> {
    if products.is_empty() {
        return Ok(HashMap::new());
    }
    let open: HashMap<String, time::PrimitiveDateTime> = purchase_orders::Entity::find()
        .select_only()
        .columns([
            purchase_orders::Column::Id,
            purchase_orders::Column::ExpectedDate,
        ])
        .filter(purchase_orders::Column::DeletedAt.is_null())
        .filter(purchase_orders::Column::Status.is_in(["ordered", "partial"]))
        .filter(purchase_orders::Column::ExpectedDate.is_not_null())
        .into_tuple::<(String, Option<time::PrimitiveDateTime>)>()
        .all(db)
        .await?
        .into_iter()
        .filter_map(|(id, at)| Some((id, at?)))
        .collect();
    let lines: Vec<(String, Option<String>)> = po_items::Entity::find()
        .select_only()
        .columns([
            po_items::Column::PurchaseOrderId,
            po_items::Column::ProductId,
        ])
        .filter(po_items::Column::PurchaseOrderId.is_in(open.keys().map(String::as_str)))
        .filter(po_items::Column::ProductId.is_in(products.iter().map(String::as_str)))
        .into_tuple()
        .all(db)
        .await?;
    let mut soonest: HashMap<String, time::Date> = HashMap::new();
    for (order, product) in lines {
        let (Some(product), Some(at)) = (product, open.get(&order)) else {
            continue;
        };
        let date = at.date();
        soonest
            .entry(product)
            .and_modify(|d| *d = (*d).min(date))
            .or_insert(date);
    }
    Ok(soonest)
}

/// What can be picked and what is left out.
struct Sorted {
    ready: Vec<Order>,
    left_out: Vec<Value>,
}

async fn sort_orders<C: ConnectionTrait>(db: &C, warehouse: &str) -> Result<Sorted, DbErr> {
    let rows = waiting().limit(CANDIDATES).all(db).await?;
    let ids: Vec<&str> = rows.iter().map(|o| o.id.as_str()).collect();
    let mut lines = lines_of(db, &ids).await?;
    let products: Vec<String> = lines
        .values()
        .filter_map(|l| l.as_ref().ok())
        .flatten()
        .map(|l| l.key.0.clone())
        .collect::<HashSet<_>>()
        .into_iter()
        .collect();
    let mut stock = buckets(db, warehouse, &products).await?;
    let rule = ExpiryRule::load(db).await?;
    let coming = expected(db, &products).await?;
    let mut sorted = Sorted {
        ready: Vec::new(),
        left_out: Vec::new(),
    };
    for row in &rows {
        // Nothing in a parcel: not an order for the warehouse.
        let Some(lines) = lines.remove(&row.id) else {
            continue;
        };
        let mut leave = |reason: &str, line: Option<&Line>| {
            sorted.left_out.push(json!({
                "orderId": row.id,
                "orderNumber": row.order_number,
                "customerName": row.customer_name,
                "reason": reason,
                "itemName": line.map(|l| &l.name),
                "expectedOn": line.and_then(|l| coming.get(&l.key.0)).map(|d| data::day(*d)),
            }));
        };
        if let Some(reason) = held_back(&row.approval_status, row.payment_status.as_deref()) {
            leave(reason, None);
            continue;
        }
        let Ok(lines) = lines else {
            leave("no_product", None);
            continue;
        };
        if !has_address(row) {
            leave("address", None);
            continue;
        }
        match reserve(&mut stock, &lines, &rule) {
            Err(at) => leave("no_stock", Some(&lines[at])),
            Ok(bins) => sorted.ready.push(Order {
                id: row.id.clone(),
                number: row.order_number.clone(),
                customer: row.customer_name.clone(),
                city: address_text(row, "city"),
                carrier: row.shipping_carrier.clone(),
                lines,
                bins,
            }),
        }
    }
    Ok(sorted)
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
struct Round {
    id: String,
    number: i64,
    status: &'static str,
    kind: Kind,
    orders: Vec<Value>,
    stops: usize,
    minutes: i64,
    assigned_to_name: Option<String>,
}

impl Serialize for Kind {
    fn serialize<S: serde::Serializer>(&self, serializer: S) -> Result<S::Ok, S::Error> {
        serializer.serialize_str(match self {
            Self::Small => "small",
            Self::Fragile => "fragile",
            Self::Heavy => "heavy",
            Self::Mixed => "mixed",
        })
    }
}

fn contents<'a>(facts: &'a HashMap<ItemKey, Facts>, order: &Order) -> Vec<(&'a Facts, i64)> {
    order
        .lines
        .iter()
        .filter_map(|l| Some((facts.get(&l.key)?, l.quantity)))
        .collect()
}

fn facts_map(catalogue: &Catalogue, orders: &[Order]) -> HashMap<ItemKey, Facts> {
    orders
        .iter()
        .flat_map(|o| &o.lines)
        .map(|l| (l.key.clone(), catalogue.facts(&l.key)))
        .collect()
}

fn order_body(order: &Order, facts: &HashMap<ItemKey, Facts>, boxes: &Boxes) -> Value {
    let (best, _) = boxes.advise(&contents(facts, order));
    json!({
        "orderId": order.id,
        "orderNumber": order.number,
        "customerName": order.customer,
        "city": order.city,
        "items": order
            .lines
            .iter()
            .map(|l| json!({ "name": l.name, "quantity": l.quantity }))
            .collect::<Vec<_>>(),
        "carrier": order.carrier,
        "boxName": best.map(|b| &b.name),
    })
}

fn stop_count(orders: &[&Order]) -> usize {
    orders
        .iter()
        .flat_map(|o| o.bins.iter().zip(&o.lines))
        .map(|((_, bin), line)| (bin, &line.key))
        .collect::<HashSet<_>>()
        .len()
}

/// The proposed rounds, numbered after `taken` rounds of today.
async fn propose<C: ConnectionTrait>(
    db: &C,
    orders: &[Order],
    taken: i64,
) -> Result<Vec<Round>, DbErr> {
    let keys: Vec<ItemKey> = orders
        .iter()
        .flat_map(|o| o.lines.iter().map(|l| l.key.clone()))
        .collect();
    let catalogue = Catalogue::load(db, &keys).await?;
    let facts = facts_map(&catalogue, orders);
    let boxes = Boxes::load(db).await?;
    let grouped = group(
        orders
            .iter()
            .map(|order| {
                let inside = contents(&facts, order);
                (
                    kind(
                        inside.iter().any(|(f, _)| f.fragile),
                        packing::weight(&inside),
                        order.units(),
                    ),
                    order.first_bin().cloned(),
                    order,
                )
            })
            .collect(),
    );
    Ok(grouped
        .into_iter()
        .zip(1_i64..)
        .map(|((kind, list), at)| {
            let stops = stop_count(&list);
            Round {
                id: format!("proposed:{at}"),
                number: taken + at,
                status: "proposed",
                kind,
                stops,
                minutes: minutes(stops, list.iter().map(|o| o.units()).sum()),
                orders: list.iter().map(|o| order_body(o, &facts, &boxes)).collect(),
                assigned_to_name: None,
            }
        })
        .collect())
}

// ── Started rounds ──────────────────────────────────────────────────────────

fn meta(list: &pick_lists::Model, key: &str) -> Option<i64> {
    list.metadata.as_ref()?.get(key)?.as_i64()
}

fn round_id(list: &pick_lists::Model) -> Option<&str> {
    list.metadata.as_ref()?.get("roundId")?.as_str()
}

/// The highest round number given out today.
async fn taken_today<C: ConnectionTrait>(db: &C, clock: &Clock) -> Result<i64, DbErr> {
    let rows: Vec<Option<Value>> = pick_lists::Entity::find()
        .select_only()
        .column(pick_lists::Column::Metadata)
        .filter(pick_lists::Column::PickType.eq("round"))
        .filter(pick_lists::Column::CreatedAt.gte(clock.start_of(clock.today)))
        .into_tuple()
        .all(db)
        .await?;
    Ok(rows
        .iter()
        .filter_map(|m| m.as_ref()?.get("roundNumber")?.as_i64())
        .max()
        .unwrap_or(0))
}

/// The pick lists of one round, in box order.
async fn lists_of<C: ConnectionTrait>(db: &C, id: &str) -> Result<Vec<pick_lists::Model>, DbErr> {
    let mut lists = pick_lists::Entity::find()
        .filter(pick_lists::Column::DeletedAt.is_null())
        .filter(pick_lists::Column::PickType.eq("round"))
        .filter(pick_lists::Column::Status.ne("cancelled"))
        .filter(PgExpr::contains(
            Expr::col((pick_lists::Entity, pick_lists::Column::Metadata)),
            Expr::val(json!({ "roundId": id })),
        ))
        .all(db)
        .await?;
    lists.sort_by_key(|list| meta(list, "box"));
    Ok(lists)
}

/// The bin, product and lot a stop is.
type StopKey = (i64, String, ItemKey, Option<String>);

fn stop_key(line: &pick_list_items::Model) -> StopKey {
    (
        line.pick_sequence.map_or(i64::MAX, i64::from),
        line.location_code.clone().unwrap_or_default(),
        item_key(&line.product_id, line.variant_id.as_deref()),
        line.lot_number.clone(),
    )
}

/// A stop's place in the walk and its lines.
type Stop<'a> = (i64, Vec<&'a pick_list_items::Model>);

/// The lines of the lists as stops: a product in a bin once, in walking
/// order.
fn stops(lines: &[pick_list_items::Model]) -> Vec<Vec<&pick_list_items::Model>> {
    let mut grouped: BTreeMap<(String, ItemKey, Option<String>), Stop<'_>> = BTreeMap::new();
    for line in lines {
        let (sequence, bin, key, lot) = stop_key(line);
        let entry = grouped
            .entry((bin, key, lot))
            .or_insert((sequence, Vec::new()));
        entry.0 = entry.0.min(sequence);
        entry.1.push(line);
    }
    let mut stops: Vec<_> = grouped.into_iter().collect();
    // By sequence; lists number their own lines, so the bin code settles it.
    stops.sort_by(|a, b| (&a.0.0, a.1.0).cmp(&(&b.0.0, b.1.0)));
    stops.into_iter().map(|(_, (_, lines))| lines).collect()
}

async fn lines_of_lists<C: ConnectionTrait>(
    db: &C,
    lists: &[pick_lists::Model],
) -> Result<Vec<pick_list_items::Model>, DbErr> {
    pick_list_items::Entity::find()
        .filter(pick_list_items::Column::PickListId.is_in(lists.iter().map(|l| l.id.as_str())))
        .order_by_asc(pick_list_items::Column::PickSequence)
        .order_by_asc(pick_list_items::Column::Id)
        .all(db)
        .await
}

fn order_id_of(list: &pick_lists::Model) -> Option<&str> {
    list.order_ids.as_ref()?.get(0)?.as_str()
}

/// The orders of the pick lists, by id.
async fn orders_of<C: ConnectionTrait>(
    db: &C,
    lists: &[pick_lists::Model],
) -> Result<HashMap<String, orders::Model>, DbErr> {
    Ok(orders::Entity::find()
        .filter(orders::Column::Id.is_in(lists.iter().filter_map(order_id_of)))
        .all(db)
        .await?
        .into_iter()
        .map(|o| (o.id.clone(), o))
        .collect())
}

/// The started rounds that are still being picked or packed.
#[allow(clippy::too_many_lines)] // one pass per round
async fn started<C: ConnectionTrait>(db: &C, warehouse: &str) -> Result<Vec<Round>, DbErr> {
    let lists = pick_lists::Entity::find()
        .filter(pick_lists::Column::DeletedAt.is_null())
        .filter(pick_lists::Column::WarehouseId.eq(warehouse))
        .filter(pick_lists::Column::PickType.eq("round"))
        .filter(
            pick_lists::Column::Status
                .is_in(PICKING.into_iter().chain(std::iter::once("completed"))),
        )
        .order_by_asc(pick_lists::Column::CreatedAt)
        .limit(200)
        .all(db)
        .await?;
    let lines = lines_of_lists(db, &lists).await?;
    let orders = orders_of(db, &lists).await?;
    let keys: Vec<ItemKey> = lines
        .iter()
        .map(|l| item_key(&l.product_id, l.variant_id.as_deref()))
        .collect();
    let catalogue = Catalogue::load(db, &keys).await?;
    let boxes = Boxes::load(db).await?;
    let mut rounds: Vec<(String, Vec<&pick_lists::Model>)> = Vec::new();
    for list in &lists {
        let Some(id) = round_id(list) else { continue };
        match rounds.iter_mut().find(|(round, _)| round == id) {
            Some((_, members)) => members.push(list),
            None => rounds.push((id.to_owned(), vec![list])),
        }
    }
    Ok(rounds
        .into_iter()
        .map(|(id, mut members)| {
            members.sort_by_key(|list| meta(list, "box"));
            let mine: Vec<pick_list_items::Model> = lines
                .iter()
                .filter(|l| members.iter().any(|m| m.id == l.pick_list_id))
                .cloned()
                .collect();
            let mut fragile = false;
            let mut heavy = false;
            let bodies: Vec<Value> = members
                .iter()
                .map(|list| {
                    let order = order_id_of(list).and_then(|id| orders.get(id));
                    let inside: Vec<(Facts, i64, &str)> = mine
                        .iter()
                        .filter(|l| l.pick_list_id == list.id)
                        .map(|l| {
                            let key = item_key(&l.product_id, l.variant_id.as_deref());
                            (
                                catalogue.facts(&key),
                                i64::from(l.quantity_required),
                                l.name.as_str(),
                            )
                        })
                        .collect();
                    let contents: Vec<(&Facts, i64)> =
                        inside.iter().map(|(f, q, _)| (f, *q)).collect();
                    fragile |= contents.iter().any(|(f, _)| f.fragile);
                    heavy |= packing::weight(&contents).is_some_and(|w| w > HEAVY_KG);
                    json!({
                        "orderId": order_id_of(list),
                        "orderNumber": order.map(|o| &o.order_number),
                        "customerName": order.and_then(|o| o.customer_name.as_ref()),
                        "city": order.and_then(|o| address_text(o, "city")),
                        "items": inside
                            .iter()
                            .map(|(_, quantity, name)| json!({ "name": name, "quantity": quantity }))
                            .collect::<Vec<_>>(),
                        "carrier": order.and_then(|o| o.shipping_carrier.as_ref()),
                        "boxName": boxes.advise(&contents).0.map(|b| &b.name),
                    })
                })
                .collect();
            let units: i64 = mine.iter().map(|l| i64::from(l.quantity_required)).sum();
            let count = stops(&mine).len();
            let picking = members.iter().any(|l| PICKING.contains(&l.status.as_str()));
            let small = members.iter().all(|list| {
                mine.iter()
                    .filter(|l| l.pick_list_id == list.id)
                    .map(|l| i64::from(l.quantity_required))
                    .sum::<i64>()
                    <= SMALL_UNITS
            });
            Round {
                number: members
                    .first()
                    .and_then(|l| meta(l, "roundNumber"))
                    .unwrap_or(0),
                status: if picking { "picking" } else { "picked" },
                kind: match (fragile, heavy, small) {
                    (true, ..) => Kind::Fragile,
                    (_, true, _) => Kind::Heavy,
                    (_, _, true) => Kind::Small,
                    _ => Kind::Mixed,
                },
                orders: bodies,
                stops: count,
                minutes: minutes(count, units),
                assigned_to_name: members.first().and_then(|l| l.assigned_to_name.clone()),
                id,
            }
        })
        .collect())
}

/// What Today says about shipping: the orders to pick, the boxes to pack, the
/// rounds and the minutes they take.
pub(super) async fn shipping(ctx: &Ctx) -> Result<Value, DbErr> {
    let screen = screen(ctx, None).await?;
    let open: Vec<&Value> = screen["rounds"]
        .as_array()
        .into_iter()
        .flatten()
        .filter(|r| r["status"] != "picked")
        .collect();
    let sum = |values: &mut dyn Iterator<Item = i64>| values.sum::<i64>();
    Ok(json!({
        "toPick": sum(&mut open.iter().map(|r| {
            r["orders"].as_array().map_or(0, |o| i64::try_from(o.len()).unwrap_or(0))
        })),
        "toPack": screen["toPack"],
        "rounds": open.len(),
        "minutes": sum(&mut open.iter().map(|r| r["minutes"].as_i64().unwrap_or(0))),
    }))
}

async fn screen(ctx: &Ctx, asked: Option<&str>) -> Result<Value, DbErr> {
    let db = orm(ctx.db());
    let clock = Clock::load(ctx.db()).await?;
    let warehouses = data::warehouses_of(&db).await?;
    let Some(warehouse) = data::chosen(&warehouses, asked) else {
        return Ok(json!({
            "warehouse": null,
            "rounds": [],
            "leftOut": [],
            "toPack": 0,
            "sentToday": 0,
        }));
    };
    let mut rounds = started(&db, &warehouse.id).await?;
    // Another system picks in a managed warehouse (ADR STASH-010).
    let mut left_out = Vec::new();
    if !warehouse.managed {
        let sorted = sort_orders(&db, &warehouse.id).await?;
        rounds.extend(propose(&db, &sorted.ready, taken_today(&db, &clock).await?).await?);
        left_out = sorted.left_out;
    }
    let count = |query: sea_orm::Select<pick_lists::Entity>| {
        query
            .filter(pick_lists::Column::DeletedAt.is_null())
            .filter(pick_lists::Column::WarehouseId.eq(warehouse.id.as_str()))
            .select_only()
            .expr(pick_lists::Column::Id.count())
            .into_tuple::<i64>()
    };
    let to_pack =
        count(pick_lists::Entity::find().filter(pick_lists::Column::Status.eq("completed")))
            .one(&db)
            .await?;
    let sent = count(
        pick_lists::Entity::find()
            .filter(pick_lists::Column::ShippedAt.gte(clock.start_of(clock.today))),
    )
    .one(&db)
    .await?;
    Ok(json!({
        "warehouse": { "id": warehouse.id, "name": warehouse.name },
        "rounds": rounds,
        "leftOut": left_out,
        "toPack": to_pack.unwrap_or(0),
        "sentToday": sent.unwrap_or(0),
    }))
}

async fn list(ctx: Ctx, RawQuery(query): RawQuery) -> Response {
    let asked = query_set(query.as_deref(), "warehouseId");
    answer(
        screen(&ctx, asked.as_deref()).await.map_err(Refusal::from),
        "Failed to fetch the picking rounds",
    )
}

// ── Starting, walking, ending ───────────────────────────────────────────────

/// A started round as the phone walks it.
async fn walk<C: ConnectionTrait>(db: &C, id: &str) -> Result<Value, Refusal> {
    let lists = lists_of(db, id).await?;
    if lists.is_empty() {
        return Err(Refusal::not_found("Picking round", id));
    }
    let lines = lines_of_lists(db, &lists).await?;
    let orders = orders_of(db, &lists).await?;
    let keys: Vec<ItemKey> = lines
        .iter()
        .map(|l| item_key(&l.product_id, l.variant_id.as_deref()))
        .collect();
    let catalogue = Catalogue::load(db, &keys).await?;
    let boxes: HashMap<&str, i64> = lists
        .iter()
        .zip(1_i64..)
        .map(|(list, at)| (list.id.as_str(), meta(list, "box").unwrap_or(at)))
        .collect();
    let stops: Vec<Value> = stops(&lines)
        .into_iter()
        .filter_map(|group| {
            let first = *group.first()?;
            let key = item_key(&first.product_id, first.variant_id.as_deref());
            Some(json!({
                "id": first.id,
                "locationCode": first.location_code,
                "item": catalogue.scannable(&key),
                "lotNumber": first.lot_number,
                "expiresOn": first.expiry_date.map(|at| data::day(at.date())),
                "quantity": group.iter().map(|l| i64::from(l.quantity_required)).sum::<i64>(),
                "done": group
                    .iter()
                    .all(|l| l.status.as_deref().is_some_and(|s| DONE_LINE.contains(&s))),
                "lines": group
                    .iter()
                    .map(|l| json!({
                        "box": boxes.get(l.pick_list_id.as_str()),
                        "pickListId": l.pick_list_id,
                        "itemId": l.id,
                        "quantity": l.quantity_required,
                        "picked": data::units(l.quantity_picked),
                        "short": data::units(l.quantity_short),
                        "done": l.status.as_deref().is_some_and(|s| DONE_LINE.contains(&s)),
                    }))
                    .collect::<Vec<_>>(),
            }))
        })
        .collect();
    Ok(json!({
        "id": id,
        "number": lists.first().and_then(|l| meta(l, "roundNumber")).unwrap_or(0),
        "boxes": lists
            .iter()
            .map(|list| {
                let order = order_id_of(list).and_then(|o| orders.get(o));
                json!({
                    "number": boxes.get(list.id.as_str()),
                    "pickListId": list.id,
                    "orderId": order_id_of(list),
                    "orderNumber": order.map(|o| &o.order_number),
                    "customerName": order.and_then(|o| o.customer_name.as_ref()),
                })
            })
            .collect::<Vec<_>>(),
        "stops": stops,
    }))
}

async fn show(ctx: Ctx, Path(id): Path<String>) -> Response {
    answer(
        walk(&orm(ctx.db()), &id).await,
        "Failed to fetch the picking round",
    )
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct Start {
    order_ids: Vec<String>,
    warehouse_id: Option<String>,
}

async fn start(State(state): State<StashState>, ctx: Ctx, bytes: Bytes) -> Response {
    let result = async {
        let asked: Start = body(&bytes)?;
        let mut order_ids = asked.order_ids;
        let mut seen = HashSet::new();
        order_ids.retain(|id| seen.insert(id.clone()));
        if order_ids.is_empty() || order_ids.len() > 20 {
            return Err(super::invalid("A round takes 1 to 20 orders"));
        }
        let db = orm(ctx.db());
        let clock = Clock::load(ctx.db()).await?;
        let warehouses = data::warehouses_of(&db).await?;
        let Some(warehouse) = data::chosen(&warehouses, asked.warehouse_id.as_deref()) else {
            return Err(super::invalid("There is no warehouse to pick in"));
        };
        let names = data::member_names(&db, std::slice::from_ref(&ctx.caller.user_id)).await?;
        let template = Generate {
            order_id: String::new(),
            warehouse_id: Some(warehouse.id.clone()),
            assigned_to: Some(ctx.caller.user_id.clone()),
            assigned_to_name: names.get(&ctx.caller.user_id).cloned(),
            priority: None,
            created_by: ctx.caller.user_id.clone(),
            round: None,
        };
        let id = generate_id("rnd");
        let round = id.clone();
        let created = weldsuite_db::atomically_with(ctx.db(), move |conn| {
            Box::pin(async move {
                let db = OrmConn::new(conn);
                create(&db, &clock, &template, &order_ids, &round).await
            })
        })
        .await?;
        ctx.caller.publish_in_order(
            &state,
            created
                .into_iter()
                .map(|list| {
                    let id = list["id"].as_str().unwrap_or_default().to_owned();
                    (PICKLIST_CREATED, id, list)
                })
                .collect(),
        );
        walk(&db, &id).await
    }
    .await;
    answer(result, "Failed to start the round")
}

/// One pick list per order, on the caller's transaction: one order that can't
/// be picked anymore leaves no round behind.
async fn create<C: ConnectionTrait>(
    db: &C,
    clock: &Clock,
    template: &Generate,
    order_ids: &[String],
    round: &str,
) -> Result<Vec<Value>, Refusal> {
    let rule = ExpiryRule::load(db).await?;
    let number = taken_today(db, clock).await? + 1;
    let mut created = Vec::new();
    let mut by_expiry = 0;
    for (order_id, box_number) in order_ids.iter().zip(1_i64..) {
        let order = orders::Entity::find_by_id(order_id.as_str())
            .filter(orders::Column::DeletedAt.is_null())
            .lock_exclusive()
            .one(db)
            .await?
            .ok_or_else(|| Refusal::not_found("Order", order_id))?;
        if NOT_TO_SEND.contains(&order.status.as_str())
            || held_back(&order.approval_status, order.payment_status.as_deref()).is_some()
            || !has_address(&order)
        {
            return Err(super::conflict("One of these orders can't be picked now"));
        }
        let params = Generate {
            order_id: order_id.clone(),
            round: Some(RoundBox {
                round_id: round.to_owned(),
                round_number: number,
                box_number,
            }),
            ..template.clone()
        };
        let (list, changed) = generate_on(db, &params, &rule)
            .await
            .map_err(pick_refusal)?;
        by_expiry += i64::from(changed);
        created.push(list);
    }
    if by_expiry > 0
        && let Some(first) = created.first().and_then(|l| l["id"].as_str())
    {
        record_oldest_first(db, first, by_expiry).await?;
    }
    Ok(created)
}

fn publish_lists(
    ctx: &Ctx,
    state: &StashState,
    event: weldsuite_catalogs::entity_events::EventName,
    ids: &[String],
    status: &str,
) {
    ctx.caller.publish_in_order(
        state,
        ids.iter()
            .map(|id| (event, id.clone(), json!({ "id": id, "status": status })))
            .collect(),
    );
}

async fn cancel(State(state): State<StashState>, ctx: Ctx, Path(id): Path<String>) -> Response {
    let result = async {
        let round = id.clone();
        let cancelled = weldsuite_db::atomically_with(ctx.db(), move |conn| {
            Box::pin(async move {
                let db = OrmConn::new(conn);
                let lists = lists_of(&db, &round).await?;
                if lists.is_empty() {
                    return Err(Refusal::not_found("Picking round", &round));
                }
                let lines = lines_of_lists(&db, &lists).await?;
                if lines.iter().any(|l| data::units(l.quantity_picked) > 0) {
                    return Err(super::conflict("Something of this round is already picked"));
                }
                for list in &lists {
                    cancel_on(&db, &list.id).await.map_err(pick_refusal)?;
                }
                Ok(lists.into_iter().map(|l| l.id).collect::<Vec<_>>())
            })
        })
        .await?;
        publish_lists(&ctx, &state, PICKLIST_UPDATED, &cancelled, "cancelled");
        Ok(json!({ "id": id, "pickListIds": cancelled }))
    }
    .await;
    answer(result, "Failed to cancel the round")
}

async fn finish(State(state): State<StashState>, ctx: Ctx, Path(id): Path<String>) -> Response {
    let result = async {
        let (round, user) = (id.clone(), ctx.caller.user_id.clone());
        let (all, completed) = weldsuite_db::atomically_with(ctx.db(), move |conn| {
            Box::pin(async move {
                let db = OrmConn::new(conn);
                let lists = lists_of(&db, &round).await?;
                if lists.is_empty() {
                    return Err(Refusal::not_found("Picking round", &round));
                }
                let mut completed = Vec::new();
                for list in lists
                    .iter()
                    .filter(|l| PICKING.contains(&l.status.as_str()))
                {
                    complete_on(&db, &list.id, &user)
                        .await
                        .map_err(pick_refusal)?;
                    completed.push(list.id.clone());
                }
                Ok((
                    lists.into_iter().map(|l| l.id).collect::<Vec<_>>(),
                    completed,
                ))
            })
        })
        .await?;
        publish_lists(&ctx, &state, PICKLIST_COMPLETED, &completed, "completed");
        Ok(json!({ "id": id, "pickListIds": all }))
    }
    .await;
    answer(result, "Failed to finish the round")
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn groups_by_kind_and_walk_eight_at_a_time() {
        let mut orders: Vec<Placed<usize>> = (0..10_i32)
            .zip(0_usize..)
            .map(|(i, at)| (Kind::Small, Some((10 - i, String::new())), at))
            .collect();
        orders.push((Kind::Fragile, None, 99));
        let rounds = group(orders);
        let sizes: Vec<(Kind, usize)> = rounds.iter().map(|(k, o)| (*k, o.len())).collect();
        assert_eq!(
            sizes,
            [(Kind::Small, 8), (Kind::Small, 2), (Kind::Fragile, 1)]
        );
        assert_eq!(rounds[0].1[0], 9, "the start of the walk first");
    }

    #[test]
    fn says_what_kind_and_how_long() {
        assert_eq!(kind(true, Some(20.0), 1), Kind::Fragile);
        assert_eq!(kind(false, Some(12.0), 1), Kind::Heavy);
        assert_eq!(kind(false, None, 5), Kind::Small);
        assert_eq!(kind(false, Some(1.0), 6), Kind::Mixed);
        assert_eq!(minutes(4, 6), 7);
    }

    #[test]
    fn unpaid_and_unapproved_orders_wait() {
        assert_eq!(held_back("none", Some("paid")), None);
        assert_eq!(held_back("approved", Some("on_invoice")), None);
        assert_eq!(held_back("none", Some("pending")), Some("unpaid"));
        assert_eq!(held_back("none", None), Some("unpaid"));
        assert_eq!(held_back("pending", Some("paid")), Some("approval"));
    }

    #[test]
    fn a_line_takes_stock_once_and_a_short_order_takes_none() {
        let bucket = |product: &str, free| Bucket {
            key: (product.to_owned(), None),
            free,
            expiry: None,
            primary: false,
            sequence: 1,
            bin: "A1".to_owned(),
        };
        let line = |product: &str, quantity| Line {
            key: (product.to_owned(), None),
            name: product.to_owned(),
            quantity,
        };
        let mut stock = [bucket("a", 3), bucket("b", 1)];
        let rule = ExpiryRule::default();
        assert_eq!(
            reserve(&mut stock, &[line("a", 2), line("b", 2)], &rule),
            Err(1)
        );
        assert_eq!(stock[0].free, 3);
        assert!(reserve(&mut stock, &[line("a", 3)], &rule).is_ok());
        assert_eq!(reserve(&mut stock, &[line("a", 1)], &rule), Err(0));
    }
}
