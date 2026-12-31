//! The warehouse as a map: what is in each bin, how often it is picked from,
//! when it was last counted, and at most three moves that would shorten the
//! walk. A move is only an idea until a person says they moved it.

use std::collections::{HashMap, HashSet};
use std::sync::Arc;

use axum::Router;
use axum::body::Bytes;
use axum::extract::{Path, RawQuery, State};
use axum::response::Response;
use axum::routing::{get, post};
use sea_orm::sea_query::Expr;
use sea_orm::sea_query::extension::postgres::PgExpr;
use sea_orm::{
    ColumnTrait, ConnectionTrait, DbErr, EntityTrait, QueryFilter, QueryOrder, QuerySelect,
};
use serde::Deserialize;
use serde_json::{Value, json};
use time::{Duration, OffsetDateTime};
use weldsuite_catalogs::entity_events::{INVENTORY_UPDATED, WMS_INVENTORY_MOVEMENT_CREATED};
use weldsuite_catalogs::permission_keys::{INVENTORY_READ, INVENTORY_UPDATE};
use weldsuite_core_domain::app_assistant::{self, Answer, Did};
use weldsuite_db::{OrmConn, orm};
use weldsuite_permissions::{PermissionGate, PermissionQueries};
use weldsuite_schema::tenant::{
    inventory, pick_list_items, pick_lists, warehouse_locations as locations,
};

use super::counts::{PICK_DAYS, last_counted, picks_by_location};
use super::data::{self, Catalogue, Clock, ItemKey, item_key};
use super::done::After;
use super::{APP, Ctx, answer, body};
use crate::js::query_set;
use crate::ledger::{Endpoint, Transfer, managed_warehouse, transfer_stock_in};
use crate::{Refusal, StashState};

/// The bins on one map.
const BINS: u64 = 2000;
/// A product picked this often in 30 days is worth a place near the start.
const BUSY_PICKS: i64 = 8;
const MOVES: usize = 3;

pub(crate) fn routes<Q>(gate: &Arc<PermissionGate<Q>>) -> Router<StashState>
where
    Q: PermissionQueries + 'static,
{
    Router::new()
        .route(
            "/warehouse",
            get(show).route_layer(gate.require([INVENTORY_READ])),
        )
        .route(
            "/warehouse/moves/{id}",
            post(answer_move).route_layer(gate.require([INVENTORY_UPDATE])),
        )
}

/// A bin as a move looks at it.
#[derive(Debug, Clone)]
struct Spot {
    id: String,
    sequence: Option<i32>,
    /// Active, not blocked and without stock.
    free: bool,
}

/// A product picked from a bin.
#[derive(Debug, Clone)]
struct Busy {
    bucket: String,
    bin: String,
    picks: i64,
}

/// At most [`MOVES`] moves: a busy product behind the middle of the walk goes
/// to an empty bin before it, the busiest to the bin closest to the start.
/// Returns (bucket, target bin).
fn ideas(spots: &[Spot], busy: &[Busy], refused: &HashSet<String>) -> Vec<(String, String)> {
    let mut sequences: Vec<i32> = spots.iter().filter_map(|s| s.sequence).collect();
    sequences.sort_unstable();
    let Some(&median) = sequences.get(sequences.len().saturating_sub(1) / 2) else {
        return Vec::new();
    };
    let sequence_of: HashMap<&str, i32> = spots
        .iter()
        .filter_map(|s| Some((s.id.as_str(), s.sequence?)))
        .collect();
    let mut open: Vec<(&i32, &str)> = spots
        .iter()
        .filter(|s| s.free)
        .filter_map(|s| Some((s.sequence.as_ref()?, s.id.as_str())))
        .collect();
    open.sort_unstable();
    let mut busy: Vec<&Busy> = busy
        .iter()
        .filter(|b| b.picks >= BUSY_PICKS)
        .filter(|b| sequence_of.get(b.bin.as_str()).is_some_and(|s| *s > median))
        .collect();
    busy.sort_by(|a, b| b.picks.cmp(&a.picks).then(a.bucket.cmp(&b.bucket)));
    let mut used = HashSet::new();
    let mut moves = Vec::new();
    for one in busy {
        if moves.len() == MOVES {
            break;
        }
        let here = sequence_of[one.bin.as_str()];
        let target = open.iter().find(|(sequence, id)| {
            **sequence < here && !used.contains(id) && !refused.contains(&move_id(&one.bucket, id))
        });
        if let Some((_, id)) = target {
            used.insert(*id);
            moves.push((one.bucket.clone(), (*id).to_owned()));
        }
    }
    moves
}

fn move_id(bucket: &str, to: &str) -> String {
    format!("move:{bucket}:{to}")
}

/// Everything the map is drawn from.
struct Floor {
    bins: Vec<locations::Model>,
    buckets: Vec<inventory::Model>,
    picks: HashMap<String, i64>,
    moves: Vec<Move>,
}

#[derive(Debug, Clone)]
struct Move {
    id: String,
    bucket: inventory::Model,
    from: (String, String),
    to: (String, String),
    picks: i64,
}

#[allow(clippy::too_many_lines)] // one query per source
async fn floor<C: ConnectionTrait>(
    db: &C,
    clock: &Clock,
    warehouse: &str,
    managed: bool,
) -> Result<Floor, DbErr> {
    let bins = locations::Entity::find()
        .filter(locations::Column::DeletedAt.is_null())
        .filter(locations::Column::WarehouseId.eq(warehouse))
        .order_by_asc(locations::Column::PickingSequence)
        .order_by_asc(locations::Column::Code)
        .limit(BINS)
        .all(db)
        .await?;
    let buckets = data::stocked(db, Some(warehouse), None).await?;
    let since = clock.days_ago(PICK_DAYS);
    let picks = picks_by_location(db, since).await?;
    let mut floor = Floor {
        bins,
        buckets,
        picks,
        moves: Vec::new(),
    };
    // Another system decides where things are in a managed warehouse.
    if managed {
        return Ok(floor);
    }
    let by_product: Vec<(Option<String>, String, Option<String>, i64)> =
        pick_list_items::Entity::find()
            .select_only()
            .columns([
                pick_list_items::Column::LocationId,
                pick_list_items::Column::ProductId,
                pick_list_items::Column::VariantId,
            ])
            .expr(pick_list_items::Column::Id.count())
            .filter(pick_list_items::Column::PickedAt.gte(since))
            .filter(pick_list_items::Column::QuantityPicked.gt(0))
            .group_by(pick_list_items::Column::LocationId)
            .group_by(pick_list_items::Column::ProductId)
            .group_by(pick_list_items::Column::VariantId)
            .into_tuple()
            .all(db)
            .await?;
    let by_product: HashMap<(String, ItemKey), i64> = by_product
        .into_iter()
        .filter_map(|(bin, product, variant, picks)| {
            Some(((bin?, item_key(&product, variant.as_deref())), picks))
        })
        .collect();
    let stocked: HashSet<&str> = floor
        .buckets
        .iter()
        .filter_map(|b| b.location_id.as_deref())
        .collect();
    let spots: Vec<Spot> = floor
        .bins
        .iter()
        .map(|bin| Spot {
            id: bin.id.clone(),
            sequence: bin.picking_sequence,
            free: bin.is_active != Some(false)
                && bin.is_blocked != Some(true)
                && !stocked.contains(bin.id.as_str()),
        })
        .collect();
    // Only stock no order is waiting for moves.
    let busy: Vec<Busy> = floor
        .buckets
        .iter()
        .filter(|b| data::units(b.quantity_allocated) == 0)
        .filter_map(|b| {
            let bin = b.location_id.clone()?;
            let key = item_key(&b.product_id, b.variant_id.as_deref());
            let picks = *by_product.get(&(bin.clone(), key))?;
            Some(Busy {
                bucket: b.id.clone(),
                bin,
                picks,
            })
        })
        .collect();
    let refused: HashSet<String> = app_assistant::answered(db, APP, OffsetDateTime::now_utc())
        .await?
        .into_keys()
        .filter(|id| id.starts_with("move:"))
        .collect();
    let codes: HashMap<&str, &str> = floor
        .bins
        .iter()
        .map(|b| (b.id.as_str(), b.code.as_str()))
        .collect();
    let code = |id: &str| {
        (
            id.to_owned(),
            codes.get(id).copied().unwrap_or("").to_owned(),
        )
    };
    floor.moves = ideas(&spots, &busy, &refused)
        .into_iter()
        .filter_map(|(bucket, to)| {
            let from = busy.iter().find(|b| b.bucket == bucket)?;
            let row = floor.buckets.iter().find(|b| b.id == bucket)?;
            Some(Move {
                id: move_id(&bucket, &to),
                bucket: row.clone(),
                from: code(&from.bin),
                to: code(&to),
                picks: from.picks,
            })
        })
        .collect();
    Ok(floor)
}

/// The bins of the round being picked, in walking order.
async fn walk<C: ConnectionTrait>(db: &C, warehouse: &str) -> Result<Vec<String>, DbErr> {
    let latest: Option<Option<Value>> = pick_lists::Entity::find()
        .select_only()
        .column(pick_lists::Column::Metadata)
        .filter(pick_lists::Column::DeletedAt.is_null())
        .filter(pick_lists::Column::WarehouseId.eq(warehouse))
        .filter(pick_lists::Column::PickType.eq("round"))
        .filter(pick_lists::Column::Status.is_in(["pending", "assigned", "in_progress"]))
        .order_by_desc(pick_lists::Column::CreatedAt)
        .into_tuple()
        .one(db)
        .await?;
    let Some(round) = latest
        .flatten()
        .and_then(|m| m["roundId"].as_str().map(str::to_owned))
    else {
        return Ok(Vec::new());
    };
    let lists: Vec<String> = pick_lists::Entity::find()
        .select_only()
        .column(pick_lists::Column::Id)
        .filter(PgExpr::contains(
            Expr::col((pick_lists::Entity, pick_lists::Column::Metadata)),
            Expr::val(json!({ "roundId": round })),
        ))
        .into_tuple()
        .all(db)
        .await?;
    let bins: Vec<Option<String>> = pick_list_items::Entity::find()
        .select_only()
        .column(pick_list_items::Column::LocationId)
        .filter(pick_list_items::Column::PickListId.is_in(lists))
        .order_by_asc(pick_list_items::Column::PickSequence)
        .order_by_asc(pick_list_items::Column::LocationCode)
        .into_tuple()
        .all(db)
        .await?;
    let mut seen = HashSet::new();
    Ok(bins
        .into_iter()
        .flatten()
        .filter(|bin| seen.insert(bin.clone()))
        .collect())
}

#[allow(clippy::too_many_lines)] // one screen
async fn map(ctx: &Ctx, asked: Option<&str>) -> Result<Value, DbErr> {
    let db = orm(ctx.db());
    let clock = Clock::load(ctx.db()).await?;
    let warehouses = data::warehouses_of(&db).await?;
    let Some(warehouse) = data::chosen(&warehouses, asked) else {
        return Ok(json!({
            "warehouse": null,
            "warehouses": [],
            "bins": [],
            "binsInUse": 0,
            "picksYesterday": 0,
            "lastCountedAll": null,
            "walk": [],
            "moves": [],
        }));
    };
    let floor = floor(&db, &clock, &warehouse.id, warehouse.managed).await?;
    let counted = last_counted(&db).await?;
    let keys: Vec<ItemKey> = floor
        .buckets
        .iter()
        .map(|b| item_key(&b.product_id, b.variant_id.as_deref()))
        .collect();
    let catalogue = Catalogue::load(&db, &keys).await?;
    let mut contents: HashMap<&str, (i64, Vec<ItemKey>)> = HashMap::new();
    for (bucket, key) in floor.buckets.iter().zip(&keys) {
        if let Some(bin) = bucket.location_id.as_deref() {
            let entry = contents.entry(bin).or_default();
            entry.0 += i64::from(bucket.quantity_on_hand);
            if !entry.1.contains(key) {
                entry.1.push(key.clone());
            }
        }
    }
    let day = |at| data::day(clock.date(at));
    let bins: Vec<Value> = floor
        .bins
        .iter()
        .map(|bin| {
            let inside = contents.get(bin.id.as_str());
            json!({
                "id": bin.id,
                "code": bin.code,
                "aisle": bin.aisle.clone().unwrap_or_default(),
                "rack": bin.rack,
                "shelf": bin.shelf,
                "bin": bin.bin,
                "sequence": bin.picking_sequence,
                "units": inside.map_or(0, |c| c.0),
                "items": inside
                    .map(|c| c.1.iter().take(10).map(|k| catalogue.item(k)).collect::<Vec<_>>())
                    .unwrap_or_default(),
                "picks": floor.picks.get(&bin.id).copied().unwrap_or(0),
                "lastCountedOn": counted.get(&bin.id).map(|at| day(*at)),
            })
        })
        .collect();
    let in_use: Vec<&str> = floor
        .bins
        .iter()
        .map(|b| b.id.as_str())
        .filter(|id| contents.contains_key(id))
        .collect();
    // The longest ago any bin in use was counted; unknown when one never was.
    let all_since = in_use
        .iter()
        .map(|id| counted.get(*id).copied())
        .collect::<Option<Vec<_>>>()
        .and_then(|dates| dates.into_iter().min());
    let yesterday: Option<i64> = pick_list_items::Entity::find()
        .select_only()
        .expr(pick_list_items::Column::Id.count())
        .filter(
            pick_list_items::Column::PickedAt.gte(clock.start_of(clock.today - Duration::days(1))),
        )
        .filter(pick_list_items::Column::PickedAt.lt(clock.start_of(clock.today)))
        .filter(pick_list_items::Column::LocationId.is_in(floor.bins.iter().map(|b| b.id.as_str())))
        .into_tuple()
        .one(&db)
        .await?;
    let moves: Vec<Value> = floor
        .moves
        .iter()
        .map(|m| {
            let key = item_key(&m.bucket.product_id, m.bucket.variant_id.as_deref());
            json!({
                "id": m.id,
                "item": catalogue.item(&key),
                "from": { "id": m.from.0, "code": m.from.1 },
                "to": { "id": m.to.0, "code": m.to.1 },
                "quantity": m.bucket.quantity_on_hand,
                "picks": m.picks,
            })
        })
        .collect();
    Ok(json!({
        "warehouse": { "id": warehouse.id, "name": warehouse.name },
        "warehouses": warehouses
            .iter()
            .map(|w| json!({ "id": w.id, "name": w.name }))
            .collect::<Vec<_>>(),
        "bins": bins,
        "binsInUse": in_use.len(),
        "picksYesterday": yesterday.unwrap_or(0),
        "lastCountedAll": all_since.map(day),
        "walk": walk(&db, &warehouse.id).await?,
        "moves": moves,
    }))
}

async fn show(ctx: Ctx, RawQuery(query): RawQuery) -> Response {
    let asked = query_set(query.as_deref(), "warehouseId");
    answer(
        map(&ctx, asked.as_deref()).await.map_err(Refusal::from),
        "Failed to fetch the warehouse",
    )
}

#[derive(Debug, Deserialize)]
struct Said {
    how: String,
}

/// The events of a transfer between two bins of `product`.
fn move_events(
    movement: &str,
    product: &str,
    buckets: [&str; 1],
) -> Vec<(weldsuite_catalogs::entity_events::EventName, String, Value)> {
    let mut events = vec![(
        WMS_INVENTORY_MOVEMENT_CREATED,
        movement.to_owned(),
        json!({ "id": movement, "productId": product }),
    )];
    events.extend(buckets.iter().map(|bucket| {
        (
            INVENTORY_UPDATED,
            (*bucket).to_owned(),
            json!({ "id": bucket, "productId": product }),
        )
    }));
    events
}

async fn answer_move(
    State(state): State<StashState>,
    ctx: Ctx,
    Path(id): Path<String>,
    bytes: Bytes,
) -> Response {
    let result = async {
        let said: Said = body(&bytes)?;
        let missing = || Refusal::not_found("Move", &id);
        let mut parts = id.split(':');
        let (Some("move"), Some(bucket), Some(_)) = (parts.next(), parts.next(), parts.next())
        else {
            return Err(missing());
        };
        let db = orm(ctx.db());
        let user = ctx.caller.user_id.clone();
        if said.how == "leave" {
            let answered = Answer {
                how: "leave".to_owned(),
                until: None,
            };
            app_assistant::answer(&db, APP, &id, &user, &answered).await?;
            ctx.caller
                .publish(&state, INVENTORY_UPDATED, bucket, &json!({ "id": bucket }));
            return Ok(json!({ "id": id, "how": said.how, "doneId": null }));
        }
        if said.how != "moved" {
            return Err(super::invalid("That answer does not fit this question"));
        }
        // The idea must still stand: the stock it was made from may be gone.
        let row = inventory::Entity::find_by_id(bucket)
            .filter(inventory::Column::DeletedAt.is_null())
            .one(&db)
            .await?
            .ok_or_else(missing)?;
        let clock = Clock::load(ctx.db()).await?;
        if crate::ledger::warehouse_managed_on(&db, &row.warehouse_id).await? {
            return Err(crate::inventory::ledger_refusal(managed_warehouse()));
        }
        let idea = floor(&db, &clock, &row.warehouse_id, false)
            .await?
            .moves
            .into_iter()
            .find(|m| m.id == id)
            .ok_or_else(missing)?;
        let question = id.clone();
        let (done, movement) = weldsuite_db::atomically_with(ctx.db(), move |conn| {
            Box::pin(async move { do_move(conn, &question, &idea, &user).await })
        })
        .await?;
        ctx.caller
            .publish_in_order(&state, move_events(&movement, &row.product_id, [bucket]));
        Ok(json!({ "id": id, "how": said.how, "doneId": done }))
    }
    .await;
    answer(result, "Failed to record the move")
}

/// Posts the move; returns the Done row and the movement.
async fn do_move(
    conn: &mut sqlx::PgConnection,
    question: &str,
    idea: &Move,
    user: &str,
) -> Result<(String, String), Refusal> {
    let bucket = inventory::Entity::find_by_id(idea.bucket.id.as_str())
        .lock_exclusive()
        .one(&OrmConn::new(conn))
        .await?
        .filter(|b| {
            b.deleted_at.is_none()
                && b.quantity_on_hand > 0
                && data::units(b.quantity_allocated) == 0
        })
        .ok_or_else(|| super::conflict("That stock has changed meanwhile"))?;
    let end = |location: &str| Endpoint {
        warehouse_id: bucket.warehouse_id.clone(),
        location_id: Some(location.to_owned()),
        lot_number: bucket.lot_number.clone(),
    };
    let transfer = Transfer {
        product_id: bucket.product_id.clone(),
        variant_id: bucket.variant_id.clone(),
        quantity: i64::from(bucket.quantity_on_hand),
        from: end(&idea.from.0),
        to: end(&idea.to.0),
        reason: Some("Moved closer to the start of the walk".to_owned()),
        notes: None,
        performed_by: Some(user.to_owned()),
    };
    let movement = transfer_stock_in(conn, &transfer)
        .await
        .map_err(crate::inventory::ledger_refusal)?;
    let db = OrmConn::new(conn);
    let key = item_key(&bucket.product_id, bucket.variant_id.as_deref());
    let catalogue = Catalogue::load(&db, std::slice::from_ref(&key)).await?;
    app_assistant::answer(
        &db,
        APP,
        question,
        user,
        &Answer {
            how: "moved".to_owned(),
            until: None,
        },
    )
    .await?;
    let done = app_assistant::record(
        &db,
        Did {
            app: APP,
            what: "moved_bin",
            why: "you_said",
            params: json!({
                "product": catalogue.item(&key).name,
                "from": idea.from.1,
                "to": idea.to.1,
                "quantity": transfer.quantity,
            }),
            entity_type: "inventory",
            entity_id: &bucket.id,
            undo: Some(json!({
                "questionId": question,
                "productId": bucket.product_id,
                "variantId": bucket.variant_id,
                "warehouseId": bucket.warehouse_id,
                "lotNumber": bucket.lot_number,
                "from": idea.from.0,
                "to": idea.to.0,
                "quantity": transfer.quantity,
            })),
        },
    )
    .await?;
    Ok((done, movement))
}

/// Moves it back.
pub(super) async fn undo_move(
    conn: &mut sqlx::PgConnection,
    undo: &Value,
    user: &str,
) -> Result<After, Refusal> {
    let text = |key: &str| undo[key].as_str().map(str::to_owned);
    let gone = || super::conflict("This can't be undone anymore");
    let product = text("productId").ok_or_else(gone)?;
    let variant = text("variantId");
    let warehouse = text("warehouseId").ok_or_else(gone)?;
    let lot = text("lotNumber");
    let (from, to) = (text("from").ok_or_else(gone)?, text("to").ok_or_else(gone)?);
    let quantity = undo["quantity"].as_i64().ok_or_else(gone)?;
    // What an order holds now stays where it is.
    let held = inventory::Entity::find()
        .filter(inventory::Column::ProductId.eq(product.as_str()))
        .filter(inventory::Column::WarehouseId.eq(warehouse.as_str()))
        .filter(inventory::Column::LocationId.eq(to.as_str()))
        .filter(inventory::Column::DeletedAt.is_null())
        .lock_exclusive()
        .all(&OrmConn::new(conn))
        .await?;
    let free: i64 = held
        .iter()
        .filter(|b| b.variant_id == variant && b.lot_number == lot)
        .map(|b| i64::from(b.quantity_on_hand) - data::units(b.quantity_allocated))
        .sum();
    if free < quantity {
        return Err(gone());
    }
    let end = |location: String| Endpoint {
        warehouse_id: warehouse.clone(),
        location_id: Some(location),
        lot_number: lot.clone(),
    };
    let transfer = Transfer {
        product_id: product.clone(),
        variant_id: variant,
        quantity,
        from: end(to),
        to: end(from),
        reason: Some("Undone".to_owned()),
        notes: None,
        performed_by: Some(user.to_owned()),
    };
    let movement = transfer_stock_in(conn, &transfer)
        .await
        .map_err(crate::inventory::ledger_refusal)?;
    let question = text("questionId").unwrap_or_default();
    app_assistant::forget(&OrmConn::new(conn), APP, &question).await?;
    let bucket = question.split(':').nth(1).unwrap_or_default().to_owned();
    Ok(After {
        events: move_events(&movement, &product, [&bucket]),
        settings: None,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn busy_products_move_forward_at_most_three_at_a_time() {
        let spot = |id: &str, sequence, free| Spot {
            id: id.to_owned(),
            sequence: Some(sequence),
            free,
        };
        let busy = |bucket: &str, bin: &str, picks| Busy {
            bucket: bucket.to_owned(),
            bin: bin.to_owned(),
            picks,
        };
        let spots = [
            spot("near", 1, true),
            spot("used", 2, false),
            spot("mid", 3, true),
            spot("far1", 8, false),
            spot("far2", 9, false),
        ];
        let stock = [
            busy("slow", "far1", 7),
            busy("busy", "far2", 30),
            busy("some", "far1", 9),
            busy("front", "used", 50),
        ];
        assert_eq!(
            ideas(&spots, &stock, &HashSet::new()),
            [
                ("busy".to_owned(), "near".to_owned()),
                ("some".to_owned(), "mid".to_owned())
            ]
        );
        let refused = HashSet::from([move_id("busy", "near")]);
        assert_eq!(ideas(&spots, &stock, &refused)[0].1, "mid");
    }
}
