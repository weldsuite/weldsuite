//! Counting on a phone, the one way a count reaches the stock: a blind count
//! compared with the books at the moment of counting, and the difference (not
//! the number) posted through the ledger, so picks made meanwhile stay.
//!
//! A line is `pending`, then `right` (as the books say), `booked` (the
//! difference is posted) or `counted` (a person decides: a question).

use std::collections::{HashMap, HashSet};
use std::sync::Arc;

use axum::Router;
use axum::body::Bytes;
use axum::extract::{Path, RawQuery, State};
use axum::response::Response;
use axum::routing::{get, post};
use sea_orm::ActiveValue::Set;
use sea_orm::sea_query::Expr;
use sea_orm::{
    ColumnTrait, ConnectionTrait, DbErr, EntityTrait, QueryFilter, QueryOrder, QuerySelect,
};
use serde::Deserialize;
use serde_json::{Value, json};
use time::PrimitiveDateTime;
use weldsuite_catalogs::entity_events::{
    INVENTORY_UPDATED, WMS_ADJUSTMENT_CREATED, WMS_CYCLE_COUNT_COMPLETED, WMS_CYCLE_COUNT_CREATED,
    WMS_CYCLE_COUNT_UPDATED,
};
use weldsuite_catalogs::permission_keys::{INVENTORY_READ, INVENTORY_UPDATE};
use weldsuite_core_domain::app_assistant::{self, Did, Settings};
use weldsuite_db::{OrmConn, orm};
use weldsuite_kit::generate_id;
use weldsuite_permissions::{PermissionGate, PermissionQueries};
use weldsuite_schema::tenant::{
    cycle_count_items as lines, cycle_counts as counts, inventory, pick_list_items,
    warehouse_locations as locations,
};

use super::data::{self, Catalogue, Clock, item_key};
use super::done::After;
use super::{APP, Ctx, SHAPE, answer, body};
use crate::js::query_set;
use crate::ledger::{StockChange, StockResult, apply_stock_change_in, managed_warehouse};
use crate::{Refusal, StashState};

/// The most lines one count has.
const MAX_LINES: usize = 200;
/// Bins offered, and how many a count without a choice takes.
const IDEAS: usize = 8;
const DEFAULT_BINS: usize = 5;
/// A bin counted this recently is not offered again.
const FRESH_DAYS: i64 = 14;
/// Picks over this many days say how busy a bin is.
pub(super) const PICK_DAYS: i64 = 30;

pub(crate) fn routes<Q>(gate: &Arc<PermissionGate<Q>>) -> Router<StashState>
where
    Q: PermissionQueries + 'static,
{
    let read = || gate.require([INVENTORY_READ]);
    let update = || gate.require([INVENTORY_UPDATE]);
    Router::new()
        .route("/counts", get(ideas).route_layer(read()))
        .route("/counts", post(start).route_layer(update()))
        .route("/counts/{id}", get(show).route_layer(read()))
        .route(
            "/counts/{id}/lines/{line_id}",
            post(count_line).route_layer(update()),
        )
}

// ── Which bins are worth counting ───────────────────────────────────────────

/// Picks per location over the last [`PICK_DAYS`] days.
pub(super) async fn picks_by_location<C: ConnectionTrait>(
    db: &C,
    since: PrimitiveDateTime,
) -> Result<HashMap<String, i64>, DbErr> {
    use pick_list_items::Column;
    let rows: Vec<(Option<String>, i64)> = pick_list_items::Entity::find()
        .select_only()
        .column(Column::LocationId)
        .expr(Column::Id.count())
        .filter(Column::PickedAt.gte(since))
        .filter(Column::QuantityPicked.gt(0))
        .group_by(Column::LocationId)
        .into_tuple()
        .all(db)
        .await?;
    Ok(rows
        .into_iter()
        .filter_map(|(location, picks)| Some((location?, picks)))
        .collect())
}

/// When each location was last counted.
pub(super) async fn last_counted<C: ConnectionTrait>(
    db: &C,
) -> Result<HashMap<String, PrimitiveDateTime>, DbErr> {
    let rows: Vec<(String, Option<PrimitiveDateTime>)> = lines::Entity::find()
        .select_only()
        .column(lines::Column::LocationId)
        .expr(lines::Column::CountedAt.max())
        .filter(lines::Column::CountedAt.is_not_null())
        .group_by(lines::Column::LocationId)
        .into_tuple()
        .all(db)
        .await?;
    Ok(rows
        .into_iter()
        .filter_map(|(location, at)| Some((location, at?)))
        .collect())
}

/// A bin with stock, as a count idea ranks it.
#[derive(Debug, Clone, PartialEq)]
struct Bin {
    id: String,
    code: String,
    products: usize,
    picks: i64,
    counted: Option<PrimitiveDateTime>,
}

/// Often picked first, then the longest not counted (never counted before all);
/// bins counted lately are left out.
fn rank(mut bins: Vec<Bin>, fresh_since: PrimitiveDateTime) -> Vec<Bin> {
    bins.retain(|bin| bin.counted.is_none_or(|at| at < fresh_since));
    bins.sort_by(|a, b| {
        b.picks
            .cmp(&a.picks)
            .then(a.counted.cmp(&b.counted))
            .then(a.code.cmp(&b.code))
    });
    bins
}

async fn bins_of<C: ConnectionTrait>(
    db: &C,
    warehouse: &str,
    clock: &Clock,
) -> Result<Vec<Bin>, DbErr> {
    let buckets = data::stocked(db, Some(warehouse), None).await?;
    let mut products: HashMap<&str, HashSet<&str>> = HashMap::new();
    for bucket in &buckets {
        if let Some(location) = bucket.location_id.as_deref() {
            products
                .entry(location)
                .or_default()
                .insert(bucket.product_id.as_str());
        }
    }
    if products.is_empty() {
        return Ok(Vec::new());
    }
    let codes: Vec<(String, String)> = locations::Entity::find()
        .select_only()
        .columns([locations::Column::Id, locations::Column::Code])
        .filter(locations::Column::Id.is_in(products.keys().copied()))
        .filter(locations::Column::DeletedAt.is_null())
        .into_tuple()
        .all(db)
        .await?;
    let picks = picks_by_location(db, clock.days_ago(PICK_DAYS)).await?;
    let counted = last_counted(db).await?;
    Ok(rank(
        codes
            .into_iter()
            .map(|(id, code)| Bin {
                products: products.get(id.as_str()).map_or(0, HashSet::len),
                picks: picks.get(&id).copied().unwrap_or(0),
                counted: counted.get(&id).copied(),
                id,
                code,
            })
            .collect(),
        clock.days_ago(FRESH_DAYS),
    ))
}

async fn ideas(ctx: Ctx, RawQuery(query): RawQuery) -> Response {
    let asked = query_set(query.as_deref(), "warehouseId");
    let result = async {
        let db = orm(ctx.db());
        let clock = Clock::load(ctx.db()).await?;
        let warehouses = data::warehouses_of(&db).await?;
        let Some(warehouse) = data::chosen(&warehouses, asked.as_deref()) else {
            return Ok(json!({ "open": [], "bins": [] }));
        };
        let open: Vec<(String, String, Option<i32>, Option<i32>)> = counts::Entity::find()
            .select_only()
            .columns([
                counts::Column::Id,
                counts::Column::CountNumber,
                counts::Column::TotalProducts,
                counts::Column::CountedProducts,
            ])
            .filter(counts::Column::DeletedAt.is_null())
            .filter(counts::Column::Status.eq("in_progress"))
            .filter(counts::Column::WarehouseId.eq(warehouse.id.as_str()))
            .order_by_desc(counts::Column::CreatedAt)
            .limit(20)
            .into_tuple()
            .all(&db)
            .await?;
        let bins = bins_of(&db, &warehouse.id, &clock).await?;
        Ok(json!({
            "open": open
                .into_iter()
                .map(|(id, number, lines, counted)| json!({
                    "id": id,
                    "countNumber": number,
                    "lines": data::units(lines),
                    "counted": data::units(counted),
                }))
                .collect::<Vec<_>>(),
            "bins": bins
                .into_iter()
                .take(IDEAS)
                .map(|bin| json!({
                    "locationId": bin.id,
                    "code": bin.code,
                    "products": bin.products,
                    "lastCountedOn": bin.counted.map(|at| data::day(clock.date(at))),
                }))
                .collect::<Vec<_>>(),
        }))
    }
    .await;
    answer(result, "Failed to fetch what to count")
}

// ── Starting and reading a count ────────────────────────────────────────────

#[derive(Debug, Default, Deserialize)]
#[serde(rename_all = "camelCase", default)]
struct Start {
    warehouse_id: Option<String>,
    location_ids: Vec<String>,
    product_ids: Vec<String>,
}

async fn start(State(state): State<StashState>, ctx: Ctx, bytes: Bytes) -> Response {
    let result = async {
        let asked: Start = body(&bytes)?;
        if asked.location_ids.len() > 50 || asked.product_ids.len() > 50 {
            return Err(super::invalid("Count at most 50 places at once"));
        }
        let db = orm(ctx.db());
        let clock = Clock::load(ctx.db()).await?;
        let warehouses = data::warehouses_of(&db).await?;
        let Some(warehouse) = data::chosen(&warehouses, asked.warehouse_id.as_deref()) else {
            return Err(super::invalid("There is no warehouse to count in"));
        };
        if warehouse.managed {
            return Err(crate::inventory::ledger_refusal(managed_warehouse()));
        }
        let mut places: HashSet<String> = asked.location_ids.into_iter().collect();
        if places.is_empty() && asked.product_ids.is_empty() {
            places = bins_of(&db, &warehouse.id, &clock)
                .await?
                .into_iter()
                .take(DEFAULT_BINS)
                .map(|bin| bin.id)
                .collect();
        }
        let products = (!asked.product_ids.is_empty()).then_some(asked.product_ids.as_slice());
        let mut buckets = data::stocked(&db, Some(&warehouse.id), products).await?;
        if !places.is_empty() {
            buckets.retain(|b| {
                b.location_id
                    .as_ref()
                    .is_some_and(|location| places.contains(location))
            });
        }
        if buckets.is_empty() {
            return Err(super::invalid("There is nothing to count there"));
        }
        let id = create(&ctx, &warehouse.id, buckets).await?;
        ctx.caller.publish(
            &state,
            WMS_CYCLE_COUNT_CREATED,
            &id,
            &json!({ "id": id, "warehouseId": warehouse.id, "status": "in_progress" }),
        );
        round_of(&db, &id).await
    }
    .await;
    answer(result, "Failed to start the count")
}

/// The count with a line per bucket, walked in picking order.
async fn create(
    ctx: &Ctx,
    warehouse: &str,
    mut buckets: Vec<inventory::Model>,
) -> Result<String, Refusal> {
    let db = orm(ctx.db());
    let places: HashMap<String, (String, Option<i32>)> = locations::Entity::find()
        .select_only()
        .columns([
            locations::Column::Id,
            locations::Column::Code,
            locations::Column::PickingSequence,
        ])
        .filter(
            locations::Column::Id.is_in(buckets.iter().filter_map(|b| b.location_id.as_deref())),
        )
        .into_tuple::<(String, String, Option<i32>)>()
        .all(&db)
        .await?
        .into_iter()
        .map(|(id, code, sequence)| (id, (code, sequence)))
        .collect();
    buckets.sort_by_key(|bucket| {
        let place = bucket.location_id.as_ref().and_then(|id| places.get(id));
        (
            place
                .and_then(|(_, sequence)| *sequence)
                .unwrap_or(i32::MAX),
            place.map(|(code, _)| code.clone()),
        )
    });
    buckets.truncate(MAX_LINES);
    let keys: Vec<_> = buckets
        .iter()
        .map(|b| item_key(&b.product_id, b.variant_id.as_deref()))
        .collect();
    let catalogue = Catalogue::load(&db, &keys).await?;
    let id = generate_id("cc");
    let now = weldsuite_db::utc_now();
    let rows: Vec<lines::ActiveModel> = buckets
        .iter()
        .zip(&keys)
        .zip(0_i64..)
        .map(|((bucket, key), at)| {
            let item = catalogue.item(key);
            let location = bucket.location_id.clone().unwrap_or_default();
            lines::ActiveModel {
                id: Set(generate_id("cci")),
                cycle_count_id: Set(id.clone()),
                // A millisecond apart: the order they are walked in.
                created_at: Set(now + time::Duration::milliseconds(at)),
                updated_at: Set(now),
                location_code: Set(places.get(&location).map(|(code, _)| code.clone())),
                location_id: Set(location),
                product_id: Set(bucket.product_id.clone()),
                variant_id: Set(bucket.variant_id.clone()),
                sku: Set(item.sku),
                name: Set(Some(item.name)),
                inventory_id: Set(Some(bucket.id.clone())),
                lot_number: Set(bucket.lot_number.clone()),
                batch_number: Set(bucket.batch_number.clone()),
                expected_quantity: Set(bucket.quantity_on_hand),
                status: Set(Some("pending".to_owned())),
                ..Default::default()
            }
        })
        .collect();
    let total = i32::try_from(rows.len()).unwrap_or(i32::MAX);
    let number = format!("CC-{}", id[id.len().saturating_sub(8)..].to_uppercase());
    let header = counts::ActiveModel {
        id: Set(id.clone()),
        created_at: Set(now),
        updated_at: Set(now),
        count_number: Set(number),
        warehouse_id: Set(warehouse.to_owned()),
        count_type: Set(Some("spot".to_owned())),
        status: Set("in_progress".to_owned()),
        started_at: Set(Some(now)),
        total_products: Set(Some(total)),
        counted_products: Set(Some(0)),
        variance_count: Set(Some(0)),
        total_variance_quantity: Set(Some(0)),
        created_by: Set(Some(ctx.caller.user_id.clone())),
        ..Default::default()
    };
    weldsuite_db::atomically_with(ctx.db(), move |conn| {
        Box::pin(async move {
            let db = OrmConn::new(conn);
            counts::Entity::insert(header)
                .exec_without_returning(&db)
                .await?;
            lines::Entity::insert_many(rows)
                .exec_without_returning(&db)
                .await?;
            Ok::<_, Refusal>(())
        })
    })
    .await?;
    Ok(id)
}

async fn count_of<C: ConnectionTrait>(db: &C, id: &str) -> Result<counts::Model, Refusal> {
    counts::Entity::find_by_id(id)
        .filter(counts::Column::DeletedAt.is_null())
        .one(db)
        .await?
        .ok_or_else(|| Refusal::not_found("Cycle count", id))
}

/// A blind count: nothing about what the books expect.
async fn round_of<C: ConnectionTrait>(db: &C, id: &str) -> Result<Value, Refusal> {
    let count = count_of(db, id).await?;
    let warehouses = data::warehouses_of(db).await?;
    let rows = lines::Entity::find()
        .filter(lines::Column::CycleCountId.eq(id))
        .order_by_asc(lines::Column::CreatedAt)
        .order_by_asc(lines::Column::Id)
        .limit(1000)
        .all(db)
        .await?;
    let keys: Vec<_> = rows
        .iter()
        .map(|row| item_key(&row.product_id, row.variant_id.as_deref()))
        .collect();
    let catalogue = Catalogue::load(db, &keys).await?;
    Ok(json!({
        "id": count.id,
        "countNumber": count.count_number,
        "warehouseName": warehouses
            .iter()
            .find(|w| w.id == count.warehouse_id)
            .map(|w| w.name.clone()),
        "lines": rows
            .iter()
            .zip(&keys)
            .map(|(row, key)| json!({
                "id": row.id,
                "locationCode": row.location_code,
                "item": catalogue.scannable(key),
                "lotNumber": row.lot_number,
                "counted": row.counted_quantity,
            }))
            .collect::<Vec<_>>(),
    }))
}

async fn show(ctx: Ctx, Path(id): Path<String>) -> Response {
    answer(
        round_of(&orm(ctx.db()), &id).await,
        "Failed to fetch the count",
    )
}

// ── Counting a line ─────────────────────────────────────────────────────────

/// Whether a difference is small enough to book without asking: it has a cost
/// price and is worth no more than the limit.
pub(super) fn small(difference: i64, cost: Option<f64>, limit: f64) -> bool {
    #[allow(clippy::cast_precision_loss, reason = "stock counts")]
    let units = difference.unsigned_abs() as f64;
    cost.is_some_and(|cost| cost > 0.0 && units * cost <= limit + 1e-9)
}

fn text(value: &str) -> Option<String> {
    (!value.is_empty()).then(|| value.to_owned())
}

/// Posts `delta` for a count line through the ledger, on the caller's
/// transaction.
pub(super) async fn post_difference(
    conn: &mut sqlx::PgConnection,
    line: &lines::Model,
    delta: i64,
    user_id: &str,
    note: Option<String>,
) -> Result<StockResult, Refusal> {
    let (warehouse, number, expiry) = {
        let db = OrmConn::new(conn);
        let count = count_of(&db, &line.cycle_count_id).await?;
        let expiry = match &line.inventory_id {
            Some(id) => inventory::Entity::find_by_id(id.as_str())
                .one(&db)
                .await?
                .and_then(|bucket| bucket.expiry_date),
            None => None,
        };
        (count.warehouse_id, count.count_number, expiry)
    };
    let change = StockChange {
        product_id: line.product_id.clone(),
        warehouse_id: warehouse,
        variant_id: line.variant_id.clone(),
        location_id: text(&line.location_id),
        lot_number: line.lot_number.clone(),
        batch_number: line.batch_number.clone(),
        expiry_date: expiry.map(data::iso),
        delta,
        kind: "cycle_count".to_owned(),
        reason: Some(format!("Counted in {number}")),
        reason_code: Some("RECOUNT".to_owned()),
        notes: note,
        source_type: Some("cycle_count".to_owned()),
        source_id: Some(line.cycle_count_id.clone()),
        source_number: Some(number),
        performed_by: Some(user_id.to_owned()),
        ..StockChange::default()
    };
    apply_stock_change_in(conn, &change)
        .await
        .map_err(crate::inventory::ledger_refusal)
}

pub(super) async fn set_status<C: ConnectionTrait>(
    db: &C,
    line_id: &str,
    status: &str,
) -> Result<(), DbErr> {
    lines::Entity::update_many()
        .col_expr(lines::Column::Status, Expr::value(status))
        .col_expr(
            lines::Column::UpdatedAt,
            Expr::value(weldsuite_db::utc_now()),
        )
        .filter(lines::Column::Id.eq(line_id))
        .exec(db)
        .await
        .map(|_| ())
}

/// Recomputes the header from its lines; returns whether all are counted.
pub(super) async fn roll_up<C: ConnectionTrait>(db: &C, count_id: &str) -> Result<bool, DbErr> {
    let rows: Vec<(Option<i32>, Option<i32>)> = lines::Entity::find()
        .select_only()
        .columns([lines::Column::CountedQuantity, lines::Column::Variance])
        .filter(lines::Column::CycleCountId.eq(count_id))
        .into_tuple()
        .all(db)
        .await?;
    let counted = rows.iter().filter(|(counted, _)| counted.is_some()).count();
    let off = rows
        .iter()
        .filter(|(_, variance)| variance.is_some_and(|v| v != 0))
        .count();
    let total: i32 = rows.iter().filter_map(|(_, variance)| *variance).sum();
    let complete = !rows.is_empty() && counted == rows.len();
    let now = weldsuite_db::utc_now();
    let int = |n: usize| i32::try_from(n).unwrap_or(i32::MAX);
    counts::Entity::update_many()
        .col_expr(counts::Column::CountedProducts, Expr::value(int(counted)))
        .col_expr(counts::Column::VarianceCount, Expr::value(int(off)))
        .col_expr(counts::Column::TotalVarianceQuantity, Expr::value(total))
        .col_expr(
            counts::Column::Status,
            Expr::value(if complete { "completed" } else { "in_progress" }),
        )
        .col_expr(
            counts::Column::CompletedAt,
            Expr::value(complete.then_some(now)),
        )
        .col_expr(counts::Column::UpdatedAt, Expr::value(now))
        .filter(counts::Column::Id.eq(count_id))
        .exec(db)
        .await?;
    Ok(complete)
}

/// What counting a line did.
struct Counted {
    outcome: &'static str,
    count_id: String,
    complete: bool,
    posted: Option<(StockResult, String)>,
}

#[derive(Debug, Deserialize)]
struct Count {
    counted: i64,
}

async fn count_line(
    State(state): State<StashState>,
    ctx: Ctx,
    Path((id, line_id)): Path<(String, String)>,
    bytes: Bytes,
) -> Response {
    let result = async {
        let count: Count = body(&bytes)?;
        if !(0..=1_000_000).contains(&count.counted) {
            return Err(super::invalid("Count a number from 0 to 1,000,000"));
        }
        let settings = app_assistant::load(&orm(ctx.db()), &SHAPE).await?;
        let user = ctx.caller.user_id.clone();
        let (count_id, line) = (id.clone(), line_id.clone());
        let counted = weldsuite_db::atomically_with(ctx.db(), move |conn| {
            Box::pin(async move {
                record_count(conn, &settings, &count_id, &line, count.counted, &user).await
            })
        })
        .await?;
        publish_count(&ctx, &state, &counted);
        Ok(json!({ "id": line_id, "counted": count.counted, "outcome": counted.outcome }))
    }
    .await;
    answer(result, "Failed to record the count")
}

fn publish_count(ctx: &Ctx, state: &StashState, counted: &Counted) {
    let id = counted.count_id.clone();
    let mut events = Vec::new();
    if let Some((result, product)) = &counted.posted {
        events.extend(stock_events(result, product));
    }
    let event = if counted.complete {
        WMS_CYCLE_COUNT_COMPLETED
    } else {
        WMS_CYCLE_COUNT_UPDATED
    };
    events.push((event, id.clone(), json!({ "id": id })));
    ctx.caller.publish_in_order(state, events);
}

/// The events of a posted stock change.
pub(super) fn stock_events(
    result: &StockResult,
    product: &str,
) -> Vec<(weldsuite_catalogs::entity_events::EventName, String, Value)> {
    vec![
        (
            WMS_ADJUSTMENT_CREATED,
            result.adjustment_id.clone(),
            json!({
                "id": result.adjustment_id,
                "productId": product,
                "newQuantity": result.new_quantity,
                "adjustmentQuantity": result.new_quantity - result.previous_quantity,
            }),
        ),
        (
            INVENTORY_UPDATED,
            result.inventory_id.clone(),
            json!({
                "id": result.inventory_id,
                "productId": product,
                "quantityOnHand": result.new_quantity,
            }),
        ),
    ]
}

#[allow(clippy::too_many_lines)] // one statement per step
async fn record_count(
    conn: &mut sqlx::PgConnection,
    settings: &Settings,
    count_id: &str,
    line_id: &str,
    counted: i64,
    user: &str,
) -> Result<Counted, Refusal> {
    let (line, expected, cost, managed) = {
        let db = OrmConn::new(conn);
        let count = count_of(&db, count_id).await?;
        let line = lines::Entity::find_by_id(line_id)
            .filter(lines::Column::CycleCountId.eq(count_id))
            .lock_exclusive()
            .one(&db)
            .await?
            .ok_or_else(|| Refusal::not_found("Count line", line_id))?;
        if line.status.as_deref() == Some("booked") {
            return Err(super::conflict("This count is already booked"));
        }
        // Locked, so a pick can't move the stock between the comparison and
        // the posting.
        let bucket = match &line.inventory_id {
            Some(id) => {
                inventory::Entity::find_by_id(id.as_str())
                    .filter(inventory::Column::DeletedAt.is_null())
                    .lock_exclusive()
                    .one(&db)
                    .await?
            }
            None => None,
        };
        let on_hand = bucket.as_ref().map_or(0, |b| i64::from(b.quantity_on_hand));
        let picked = data::picked_not_shipped(&db, line.inventory_id.as_slice())
            .await?
            .values()
            .sum::<i64>();
        let key = item_key(&line.product_id, line.variant_id.as_deref());
        let catalogue = Catalogue::load(&db, std::slice::from_ref(&key)).await?;
        let cost = bucket
            .as_ref()
            .and_then(|b| data::num(b.unit_cost.as_ref()))
            .or(catalogue.facts(&key).cost);
        let managed = crate::ledger::warehouse_managed_on(&db, &count.warehouse_id).await?;
        (line, on_hand - picked, cost, managed)
    };
    let difference = counted - expected;
    let book = difference != 0
        && !managed
        && settings.does("smallCounts")
        && small(difference, cost, settings.limit("countValue"));
    let outcome = match (difference, book) {
        (0, _) => "right",
        (_, true) => "booked",
        _ => "question",
    };
    let status = match outcome {
        "question" => "counted",
        other => other,
    };
    let int = |n: i64| i32::try_from(n).map_err(|_| super::invalid("That number is too big"));
    let now = weldsuite_db::utc_now();
    lines::Entity::update_many()
        .col_expr(lines::Column::ExpectedQuantity, Expr::value(int(expected)?))
        .col_expr(lines::Column::CountedQuantity, Expr::value(int(counted)?))
        .col_expr(lines::Column::Variance, Expr::value(int(difference)?))
        .col_expr(lines::Column::Status, Expr::value(status))
        .col_expr(lines::Column::CountedAt, Expr::value(now))
        .col_expr(lines::Column::CountedBy, Expr::value(user))
        .col_expr(lines::Column::UpdatedAt, Expr::value(now))
        .filter(lines::Column::Id.eq(line_id))
        .exec(&OrmConn::new(conn))
        .await?;
    let posted = if book {
        let result = post_difference(conn, &line, difference, user, None).await?;
        #[allow(clippy::cast_precision_loss, reason = "stock counts")]
        let value = data::money(difference.unsigned_abs() as f64 * cost.unwrap_or(0.0));
        app_assistant::record(
            &OrmConn::new(conn),
            Did {
                app: APP,
                what: "booked_count",
                why: "small_difference",
                params: json!({
                    "product": line.name,
                    "location": line.location_code,
                    "expected": expected,
                    "counted": counted,
                    "value": value,
                }),
                entity_type: "cycle_count",
                entity_id: count_id,
                undo: Some(json!({ "lineId": line.id, "delta": difference })),
            },
        )
        .await?;
        Some((result, line.product_id.clone()))
    } else {
        None
    };
    let complete = roll_up(&OrmConn::new(conn), count_id).await?;
    Ok(Counted {
        outcome,
        count_id: count_id.to_owned(),
        complete,
        posted,
    })
}

/// Takes a booked difference back and asks about the count again.
pub(super) async fn undo(
    conn: &mut sqlx::PgConnection,
    undo: &Value,
    user: &str,
) -> Result<After, Refusal> {
    let line_id = undo["lineId"].as_str().unwrap_or_default();
    let delta = undo["delta"].as_i64().unwrap_or(0);
    let line = lines::Entity::find_by_id(line_id)
        .lock_exclusive()
        .one(&OrmConn::new(conn))
        .await?
        .ok_or_else(|| super::conflict("This can't be undone anymore"))?;
    let result = post_difference(conn, &line, -delta, user, Some("Undone".to_owned())).await?;
    set_status(&OrmConn::new(conn), &line.id, "counted").await?;
    let mut events = stock_events(&result, &line.product_id);
    events.push((
        WMS_CYCLE_COUNT_UPDATED,
        line.cycle_count_id.clone(),
        json!({ "id": line.cycle_count_id }),
    ));
    Ok(After {
        events,
        settings: undo["restore"].as_object().cloned(),
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_small_difference_needs_a_price_under_the_limit() {
        assert!(small(-2, Some(5.0), 10.0));
        assert!(small(4, Some(2.5), 10.0));
        assert!(!small(-3, Some(5.0), 10.0));
        assert!(!small(1, None, 10.0));
        assert!(!small(1, Some(0.0), 10.0));
        assert!(!small(1, Some(5.0), 0.0));
    }

    #[test]
    fn busy_and_long_uncounted_bins_come_first() {
        let at = time::macros::datetime!(2026-12-01 00:00);
        let bin = |code: &str, picks, counted| Bin {
            id: code.to_owned(),
            code: code.to_owned(),
            products: 1,
            picks,
            counted,
        };
        let ranked = rank(
            vec![
                bin("A", 1, None),
                bin("B", 9, Some(at - time::Duration::days(40))),
                bin("C", 1, Some(at - time::Duration::days(90))),
                bin("D", 50, Some(at)),
            ],
            at - time::Duration::days(14),
        );
        let codes: Vec<&str> = ranked.iter().map(|b| b.code.as_str()).collect();
        assert_eq!(codes, ["B", "A", "C"]);
    }
}
