//! The questions, computed from the data every time they are asked: a count
//! that differs, newer stock picked while older expires, a parcel without a
//! scan, a delivery that is late. An answer that changes no data is
//! remembered in the activity log so it isn't asked again.

use std::collections::{HashMap, HashSet};
use std::sync::Arc;

use axum::Router;
use axum::body::Bytes;
use axum::extract::{Path, State};
use axum::response::Response;
use axum::routing::{get, post};
use sea_orm::sea_query::Expr;
use sea_orm::{
    ColumnTrait, ConnectionTrait, DbErr, EntityTrait, QueryFilter, QueryOrder, QuerySelect,
};
use serde::Deserialize;
use serde_json::{Map, Value, json};
use time::{Duration, OffsetDateTime, PrimitiveDateTime};
use weldsuite_catalogs::entity_events::{
    INVENTORY_UPDATED, PARCEL_UPDATED, PURCHASE_ORDER_UPDATED, WMS_CYCLE_COUNT_UPDATED,
};
use weldsuite_catalogs::permission_keys::{
    INVENTORY_MANAGE, INVENTORY_READ, INVENTORY_UPDATE, PARCELS_READ, PARCELS_UPDATE,
    PURCHASE_ORDERS_READ, PURCHASE_ORDERS_UPDATE,
};
use weldsuite_core_domain::app_assistant::{self, Answer, Did, Settings};
use weldsuite_db::{OrmConn, orm};
use weldsuite_permissions::{PermissionGate, PermissionQueries};
use weldsuite_schema::tenant::{
    cycle_count_items as lines, cycle_counts as counts, inventory, parcels, pick_list_items,
    purchase_order_items as po_items, purchase_orders as orders, stash_item_plans as plans,
    stock_adjustments, suppliers, warehouse_locations as locations,
};

use super::counts::{post_difference, roll_up, set_status, stock_events};
use super::data::{self, Catalogue, Clock, ItemKey, item_key};
use super::done::After;
use super::{APP, Ctx, SHAPE, answer, body, settings};
use crate::picking::{ExpiryRule, OLDEST_FIRST_ANSWER, choose};
use crate::{Refusal, StashState};

/// Stock that expires within this many days is looked at.
const EXPIRY_LOOK_AHEAD: i64 = 60;
/// A parcel without a scan for this many days stands still.
const PARCEL_STILL_DAYS: i64 = 3;
/// Older than this it is not asked about anymore.
const PARCEL_FORGOTTEN_DAYS: i64 = 60;
/// A product of a late order that runs out within this many days is named.
const RUNS_OUT_WITHIN: i64 = 14;
/// The most questions of one kind.
const PER_KIND: u64 = 100;
/// The statuses of a parcel that should still be moving.
const MOVING: [&str; 4] = ["shipped", "in_transit", "out_for_delivery", "exception"];

pub(crate) fn routes<Q>(gate: &Arc<PermissionGate<Q>>) -> Router<StashState>
where
    Q: PermissionQueries + 'static,
{
    Router::new()
        .route(
            "/questions",
            get(list).route_layer(gate.require([INVENTORY_READ])),
        )
        // Each kind asks for its own permission to answer.
        .route(
            "/questions/{id}/answer",
            post(answer_one).route_layer(gate.require([INVENTORY_READ])),
        )
}

/// A question as it stands: what the answering needs and the body.
pub(super) struct Open {
    pub(super) id: String,
    pub(super) kind: Kind,
    pub(super) since: PrimitiveDateTime,
    pub(super) body: Value,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(super) enum Kind {
    Count,
    Expiry,
    Parcel,
    Late,
}

impl Kind {
    pub(super) fn of(id: &str) -> Option<Self> {
        match id.split_once(':')?.0 {
            "count" => Some(Self::Count),
            "expiry" => Some(Self::Expiry),
            "parcel" => Some(Self::Parcel),
            "late" => Some(Self::Late),
            _ => None,
        }
    }

    fn area(self) -> &'static str {
        match self {
            Self::Count | Self::Expiry => "stock",
            Self::Parcel => "shipping",
            Self::Late => "buying",
        }
    }

    fn read(self) -> &'static str {
        match self {
            Self::Count | Self::Expiry => INVENTORY_READ,
            Self::Parcel => PARCELS_READ,
            Self::Late => PURCHASE_ORDERS_READ,
        }
    }

    fn update(self) -> &'static str {
        match self {
            Self::Count | Self::Expiry => INVENTORY_UPDATE,
            Self::Parcel => PARCELS_UPDATE,
            Self::Late => PURCHASE_ORDERS_UPDATE,
        }
    }

    /// The answers that fit.
    pub(super) fn answers(self) -> &'static [&'static str] {
        match self {
            Self::Count => &["write_off", "count_again"],
            Self::Expiry => &["oldest_first", "leave"],
            Self::Parcel => &["wait", "handled"],
            Self::Late => &["new_date", "wait", "handled"],
        }
    }
}

/// What every computation needs.
pub(super) struct Looking {
    pub(super) clock: Clock,
    pub(super) settings: Settings,
    pub(super) answered: HashMap<String, Answer>,
    pub(super) currency: String,
}

impl Looking {
    pub(super) async fn load(ctx: &Ctx) -> Result<Self, DbErr> {
        let db = orm(ctx.db());
        Ok(Self {
            clock: Clock::load(ctx.db()).await?,
            settings: app_assistant::load(&db, &SHAPE).await?,
            answered: app_assistant::answered(&db, APP, OffsetDateTime::now_utc()).await?,
            currency: data::currency(&db).await?,
        })
    }

    fn silenced(&self, id: &str) -> bool {
        self.answered.contains_key(id)
    }

    fn base(&self, ctx: &Ctx, id: &str, kind: Kind, since: PrimitiveDateTime) -> Value {
        let waiting = self.clock.now - since;
        json!({
            "id": id,
            "area": kind.area(),
            "item": null,
            "since": data::iso(since),
            "mine": self
                .settings
                .asks(kind.area(), &ctx.caller.user_id, waiting),
        })
    }
}

fn extend(base: &mut Value, more: Value) {
    if let (Value::Object(base), Value::Object(more)) = (base, more) {
        base.extend(more);
    }
}

/// The standing questions of the kinds the caller may read, the caller's own
/// first, then the ones waiting longest.
pub(super) async fn standing(ctx: &Ctx, looking: &Looking) -> Result<Vec<Open>, DbErr> {
    let mut open = Vec::new();
    for kind in [Kind::Late, Kind::Count, Kind::Expiry, Kind::Parcel] {
        if ctx.can(kind.read()) {
            open.extend(of_kind(ctx, looking, kind).await?);
        }
    }
    open.sort_by_key(|q| (q.body["mine"] != json!(true), q.since));
    Ok(open)
}

async fn of_kind(ctx: &Ctx, looking: &Looking, kind: Kind) -> Result<Vec<Open>, DbErr> {
    match kind {
        Kind::Count => count_questions(ctx, looking).await,
        Kind::Expiry => expiry_questions(ctx, looking).await,
        Kind::Parcel => parcel_questions(ctx, looking).await,
        Kind::Late => late_questions(ctx, looking).await,
    }
}

// ── A count that differs ────────────────────────────────────────────────────

#[allow(clippy::too_many_lines)] // one query per line of the card
async fn count_questions(ctx: &Ctx, looking: &Looking) -> Result<Vec<Open>, DbErr> {
    let db = orm(ctx.db());
    let open_counts = sea_orm::sea_query::Query::select()
        .column(counts::Column::Id)
        .from(counts::Entity)
        .and_where(counts::Column::DeletedAt.is_null())
        .to_owned();
    let rows: Vec<lines::Model> = lines::Entity::find()
        .filter(lines::Column::Status.eq("counted"))
        .filter(lines::Column::Variance.ne(0))
        .filter(lines::Column::CycleCountId.in_subquery(open_counts))
        .order_by_desc(lines::Column::CountedAt)
        .limit(PER_KIND)
        .all(&db)
        .await?;
    if rows.is_empty() {
        return Ok(Vec::new());
    }
    let keys: Vec<ItemKey> = rows
        .iter()
        .map(|r| item_key(&r.product_id, r.variant_id.as_deref()))
        .collect();
    let catalogue = Catalogue::load(&db, &keys).await?;
    let users: Vec<String> = rows.iter().filter_map(|r| r.counted_by.clone()).collect();
    let names = data::member_names(&db, &users).await?;
    let buckets: Vec<String> = rows.iter().filter_map(|r| r.inventory_id.clone()).collect();
    let costs: HashMap<String, f64> = inventory::Entity::find()
        .filter(inventory::Column::Id.is_in(buckets.iter().map(String::as_str)))
        .all(&db)
        .await?
        .into_iter()
        .filter_map(|b| Some((b.id, data::num(b.unit_cost.as_ref())?)))
        .collect();
    let moved = Moved::load(&db, &rows, &buckets).await?;
    Ok(rows
        .iter()
        .zip(&keys)
        .filter_map(|(row, key)| {
            let id = format!("count:{}", row.id);
            if looking.silenced(&id) {
                return None;
            }
            let since = row.counted_at.unwrap_or(row.updated_at);
            let difference = data::units(row.variance);
            let cost = row
                .inventory_id
                .as_ref()
                .and_then(|id| costs.get(id).copied())
                .or(catalogue.facts(key).cost);
            #[allow(clippy::cast_precision_loss, reason = "stock counts")]
            let value = cost.map(|c| data::money(difference.unsigned_abs() as f64 * c));
            let mut body = looking.base(ctx, &id, Kind::Count, since);
            extend(
                &mut body,
                json!({
                    "kind": "count_difference",
                    "item": catalogue.item(key),
                    "locationCode": row.location_code,
                    "expected": row.expected_quantity,
                    "counted": data::units(row.counted_quantity),
                    "difference": difference,
                    "value": value,
                    "currency": looking.currency,
                    "countedAt": data::iso(since),
                    "countedByName": row.counted_by.as_ref().and_then(|u| names.get(u)),
                    "movedSince": moved.since(row, &looking.clock),
                }),
            );
            Some(Open {
                id,
                kind: Kind::Count,
                since,
                body,
            })
        })
        .collect())
}

/// What went out of and came into the counted buckets since the count before.
#[derive(Default)]
struct Moved {
    counts: Vec<(String, PrimitiveDateTime)>,
    picked: Vec<(String, PrimitiveDateTime, i64)>,
    received: Vec<(String, PrimitiveDateTime, i64)>,
}

impl Moved {
    async fn load<C: ConnectionTrait>(
        db: &C,
        rows: &[lines::Model],
        buckets: &[String],
    ) -> Result<Self, DbErr> {
        if buckets.is_empty() {
            return Ok(Self::default());
        }
        let ids = || buckets.iter().map(String::as_str);
        let counted: Vec<(Option<String>, Option<PrimitiveDateTime>)> = lines::Entity::find()
            .select_only()
            .columns([lines::Column::InventoryId, lines::Column::CountedAt])
            .filter(lines::Column::InventoryId.is_in(ids()))
            .filter(lines::Column::CountedAt.is_not_null())
            .into_tuple()
            .all(db)
            .await?;
        let counts: Vec<_> = counted
            .into_iter()
            .filter_map(|(bucket, at)| Some((bucket?, at?)))
            .collect();
        let oldest = rows
            .iter()
            .filter_map(|row| previous(&counts, row))
            .min()
            .unwrap_or_else(weldsuite_db::utc_now);
        let picked: Vec<(Option<String>, Option<PrimitiveDateTime>, Option<i32>)> =
            pick_list_items::Entity::find()
                .select_only()
                .columns([
                    pick_list_items::Column::InventoryId,
                    pick_list_items::Column::PickedAt,
                    pick_list_items::Column::QuantityPicked,
                ])
                .filter(pick_list_items::Column::InventoryId.is_in(ids()))
                .filter(pick_list_items::Column::PickedAt.gt(oldest))
                .into_tuple()
                .all(db)
                .await?;
        let received: Vec<(Option<String>, PrimitiveDateTime, i32)> =
            stock_adjustments::Entity::find()
                .select_only()
                .columns([
                    stock_adjustments::Column::InventoryId,
                    stock_adjustments::Column::CreatedAt,
                    stock_adjustments::Column::AdjustmentQuantity,
                ])
                .filter(stock_adjustments::Column::InventoryId.is_in(ids()))
                .filter(stock_adjustments::Column::SourceType.eq("purchase_order"))
                .filter(stock_adjustments::Column::CreatedAt.gt(oldest))
                .into_tuple()
                .all(db)
                .await?;
        Ok(Self {
            counts,
            picked: picked
                .into_iter()
                .filter_map(|(b, at, n)| Some((b?, at?, data::units(n))))
                .collect(),
            received: received
                .into_iter()
                .filter_map(|(b, at, n)| Some((b?, at, i64::from(n))))
                .collect(),
        })
    }

    fn since(&self, row: &lines::Model, clock: &Clock) -> Value {
        let (Some(bucket), Some(since)) = (&row.inventory_id, previous(&self.counts, row)) else {
            return Value::Null;
        };
        let sum = |list: &[(String, PrimitiveDateTime, i64)]| -> i64 {
            list.iter()
                .filter(|(b, at, _)| b == bucket && *at > since)
                .map(|(_, _, n)| n)
                .sum()
        };
        json!({
            "date": data::day(clock.date(since)),
            "picked": sum(&self.picked),
            "received": sum(&self.received),
        })
    }
}

/// When the line's bucket was counted before this count.
fn previous(
    counts: &[(String, PrimitiveDateTime)],
    row: &lines::Model,
) -> Option<PrimitiveDateTime> {
    let bucket = row.inventory_id.as_ref()?;
    let this = row.counted_at?;
    counts
        .iter()
        .filter(|(b, at)| b == bucket && *at < this)
        .map(|(_, at)| *at)
        .max()
}

// ── Older stock that expires ────────────────────────────────────────────────

#[allow(clippy::too_many_lines)] // one pass over the expiring buckets
async fn expiry_questions(ctx: &Ctx, looking: &Looking) -> Result<Vec<Open>, DbErr> {
    let db = orm(ctx.db());
    let rule = ExpiryRule::load(&db).await?;
    let until = looking.clock.now + Duration::days(EXPIRY_LOOK_AHEAD);
    let expiring: Vec<inventory::Model> = inventory::Entity::find()
        .filter(inventory::Column::DeletedAt.is_null())
        .filter(inventory::Column::QuantityOnHand.gt(0))
        .filter(inventory::Column::ExpiryDate.lte(until))
        .order_by_asc(inventory::Column::ExpiryDate)
        .limit(PER_KIND)
        .all(&db)
        .await?;
    let expiring: Vec<_> = expiring
        .into_iter()
        .filter(|b| !rule.applies(&b.product_id))
        .collect();
    if expiring.is_empty() {
        return Ok(Vec::new());
    }
    let products: Vec<String> = expiring.iter().map(|b| b.product_id.clone()).collect();
    let all = data::stocked(&db, None, Some(&products)).await?;
    let places: HashMap<String, (String, Option<bool>, Option<i32>)> = locations::Entity::find()
        .select_only()
        .columns([
            locations::Column::Id,
            locations::Column::Code,
            locations::Column::IsPrimaryPick,
            locations::Column::PickingSequence,
        ])
        .filter(locations::Column::Id.is_in(all.iter().filter_map(|b| b.location_id.as_deref())))
        .into_tuple::<(String, String, Option<bool>, Option<i32>)>()
        .all(&db)
        .await?
        .into_iter()
        .map(|(id, code, primary, sequence)| (id, (code, primary, sequence)))
        .collect();
    let place = |b: &inventory::Model| b.location_id.as_ref().and_then(|id| places.get(id));
    let keys: Vec<ItemKey> = expiring
        .iter()
        .map(|b| item_key(&b.product_id, b.variant_id.as_deref()))
        .collect();
    let catalogue = Catalogue::load(&db, &keys).await?;
    let mut asked = HashSet::new();
    let mut open = Vec::new();
    for (bucket, key) in expiring.iter().zip(&keys) {
        let id = format!("expiry:{}", bucket.id);
        if looking.silenced(&id) || !asked.insert((key.clone(), bucket.warehouse_id.clone())) {
            continue;
        }
        let mut same: Vec<&inventory::Model> = all
            .iter()
            .filter(|b| {
                b.warehouse_id == bucket.warehouse_id
                    && item_key(&b.product_id, b.variant_id.as_deref()) == *key
                    && b.quantity_on_hand > b.quantity_allocated.unwrap_or(0)
            })
            .collect();
        // The order pickers are sent in ([`crate::picking`]).
        same.sort_by_key(|b| {
            let place = place(b);
            (
                place.and_then(|(_, primary, _)| *primary) != Some(true),
                place.and_then(|(_, _, seq)| *seq).unwrap_or(i32::MAX),
            )
        });
        let dates: Vec<_> = same.iter().map(|b| b.expiry_date).collect();
        let Some(usual) = choose(&dates, false).map(|at| same[at]) else {
            continue;
        };
        let later = usual.id != bucket.id
            && usual
                .expiry_date
                .is_none_or(|date| Some(date) > bucket.expiry_date);
        let (true, Some(expires)) = (later, bucket.expiry_date) else {
            continue;
        };
        let in_stock: i64 = all
            .iter()
            .filter(|b| {
                b.warehouse_id == bucket.warehouse_id
                    && item_key(&b.product_id, b.variant_id.as_deref()) == *key
            })
            .map(|b| i64::from(b.quantity_on_hand))
            .sum();
        let since = bucket.created_at;
        // Waiting is counted from when it came into the look-ahead.
        let since = since.max(expires - Duration::days(EXPIRY_LOOK_AHEAD));
        let mut body = looking.base(ctx, &id, Kind::Expiry, since);
        extend(
            &mut body,
            json!({
                "kind": "expires_first",
                "item": catalogue.item(key),
                "inStock": in_stock,
                "expiring": bucket.quantity_on_hand,
                "expiresOn": data::day(expires.date()),
                "expiringLocationCode": place(bucket).map(|(code, _, _)| code),
                "otherLocationCode": place(usual).map(|(code, _, _)| code),
            }),
        );
        open.push(Open {
            id,
            kind: Kind::Expiry,
            since,
            body,
        });
    }
    Ok(open)
}

// ── A parcel without a scan ─────────────────────────────────────────────────

fn address_field(address: Option<&Value>, key: &str) -> Option<String> {
    address
        .and_then(|a| a.get(key))
        .and_then(Value::as_str)
        .filter(|v| !v.is_empty())
        .map(str::to_owned)
}

async fn parcel_questions(ctx: &Ctx, looking: &Looking) -> Result<Vec<Open>, DbErr> {
    let db = orm(ctx.db());
    let still = looking.clock.days_ago(PARCEL_STILL_DAYS);
    let forgotten = looking.clock.days_ago(PARCEL_FORGOTTEN_DAYS);
    let rows: Vec<parcels::Model> = parcels::Entity::find()
        .filter(parcels::Column::DeletedAt.is_null())
        .filter(parcels::Column::Status.is_in(MOVING))
        .filter(parcels::Column::ShippedAt.lt(still))
        .filter(parcels::Column::ShippedAt.gt(forgotten))
        .order_by_asc(parcels::Column::ShippedAt)
        .limit(PER_KIND)
        .all(&db)
        .await?;
    Ok(rows
        .into_iter()
        .filter(|p| p.is_return != Some(true))
        .filter_map(|p| {
            let id = format!("parcel:{}", p.id);
            let seen = p.last_scan_date.or(p.shipped_at)?;
            if seen >= still || looking.silenced(&id) {
                return None;
            }
            let mut body = looking.base(ctx, &id, Kind::Parcel, seen);
            extend(
                &mut body,
                json!({
                    "kind": "parcel_still",
                    "parcelId": p.id,
                    "orderId": p.order_id,
                    "orderNumber": p.order_number,
                    "customerName": p.recipient_name,
                    "customerEmail": p.recipient_email,
                    "city": address_field(p.recipient_address.as_ref(), "city"),
                    "carrier": p.carrier_name.or(p.carrier_code),
                    "trackingNumber": p.tracking_number,
                    "trackingUrl": p.tracking_url,
                    "lastScanAt": p.last_scan_date.map(data::iso),
                    "expectedOn": p
                        .estimated_delivery_date
                        .map(|at| data::day(looking.clock.date(at))),
                    "daysStill": (looking.clock.now - seen).whole_days(),
                }),
            );
            Some(Open {
                id,
                kind: Kind::Parcel,
                since: seen,
                body,
            })
        })
        .collect())
}

/// An order's line: order, product, variant, ordered, received.
type OrderedLine = (String, Option<String>, Option<String>, i32, Option<i32>);

// ── A late delivery ─────────────────────────────────────────────────────────

async fn late_questions(ctx: &Ctx, looking: &Looking) -> Result<Vec<Open>, DbErr> {
    let db = orm(ctx.db());
    let today = looking.clock.start_of(looking.clock.today);
    let rows: Vec<orders::Model> = orders::Entity::find()
        .filter(orders::Column::DeletedAt.is_null())
        .filter(orders::Column::Status.is_in(["ordered", "partial"]))
        .filter(orders::Column::ExpectedDate.lt(today))
        .order_by_asc(orders::Column::ExpectedDate)
        .limit(PER_KIND)
        .all(&db)
        .await?;
    if rows.is_empty() {
        return Ok(Vec::new());
    }
    let supplier_ids: Vec<&str> = rows
        .iter()
        .filter_map(|r| r.supplier_id.as_deref())
        .collect();
    let emails: HashMap<String, Option<String>> = suppliers::Entity::find()
        .select_only()
        .columns([suppliers::Column::Id, suppliers::Column::Email])
        .filter(suppliers::Column::Id.is_in(supplier_ids))
        .into_tuple::<(String, Option<String>)>()
        .all(&db)
        .await?
        .into_iter()
        .collect();
    let lines: Vec<OrderedLine> = po_items::Entity::find()
        .select_only()
        .columns([
            po_items::Column::PurchaseOrderId,
            po_items::Column::ProductId,
            po_items::Column::VariantId,
            po_items::Column::QuantityOrdered,
            po_items::Column::QuantityReceived,
        ])
        .filter(po_items::Column::PurchaseOrderId.is_in(rows.iter().map(|r| r.id.as_str())))
        .into_tuple()
        .all(&db)
        .await?;
    let lines: Vec<(String, ItemKey)> = lines
        .into_iter()
        .filter(|(_, _, _, ordered, received)| *ordered > received.unwrap_or(0))
        .filter_map(|(order, product, variant, ..)| {
            Some((order, item_key(&product?, variant.as_deref())))
        })
        .collect();
    let soon = looking.clock.today + Duration::days(RUNS_OUT_WITHIN);
    let running_out: HashSet<ItemKey> = plans::Entity::find()
        .select_only()
        .columns([plans::Column::ProductId, plans::Column::VariantId])
        .filter(plans::Column::ProductId.is_in(lines.iter().map(|(_, k)| k.0.as_str())))
        .filter(plans::Column::StockoutDate.lte(soon))
        .into_tuple::<(String, Option<String>)>()
        .all(&db)
        .await?
        .into_iter()
        .map(|(product, variant)| item_key(&product, variant.as_deref()))
        .collect();
    let keys: Vec<ItemKey> = running_out.iter().cloned().collect();
    let catalogue = Catalogue::load(&db, &keys).await?;
    Ok(rows
        .into_iter()
        .filter_map(|row| {
            let id = format!("late:{}", row.id);
            let expected = row.expected_date?;
            if looking.silenced(&id) {
                return None;
            }
            let runs_out: Vec<_> = lines
                .iter()
                .filter(|(order, key)| *order == row.id && running_out.contains(key))
                .map(|(_, key)| catalogue.item(key))
                .collect();
            let expected_day = expected.date();
            let mut body = looking.base(ctx, &id, Kind::Late, expected);
            extend(
                &mut body,
                json!({
                    "kind": "late_delivery",
                    "purchaseOrderId": row.id,
                    "poNumber": row.po_number,
                    "supplierName": row.supplier_name,
                    "supplierEmail": row.supplier_id.as_ref().and_then(|s| emails.get(s)).cloned().flatten(),
                    "expectedDate": data::day(expected_day),
                    "daysLate": (looking.clock.today - expected_day).whole_days(),
                    "runsOut": runs_out,
                }),
            );
            Some(Open {
                id,
                kind: Kind::Late,
                since: expected,
                body,
            })
        })
        .collect())
}

async fn list(ctx: Ctx) -> Response {
    let result = async {
        let looking = Looking::load(&ctx).await?;
        let open = standing(&ctx, &looking).await?;
        Ok(Value::Array(open.into_iter().map(|q| q.body).collect()))
    }
    .await;
    answer(result, "Failed to fetch the questions")
}

/// The standing question `id`, or the 404 of one that was solved meanwhile.
pub(super) async fn find(ctx: &Ctx, looking: &Looking, id: &str) -> Result<Open, Refusal> {
    let missing = || Refusal::not_found("Question", id);
    let kind = Kind::of(id).ok_or_else(missing)?;
    ctx.must(kind.read())?;
    of_kind(ctx, looking, kind)
        .await?
        .into_iter()
        .find(|q| q.id == id)
        .ok_or_else(missing)
}

// ── Answering ───────────────────────────────────────────────────────────────

#[derive(Debug, Default, Deserialize)]
#[serde(rename_all = "camelCase")]
struct Said {
    how: String,
    note: Option<String>,
    date: Option<String>,
    #[serde(default)]
    remember: bool,
    count_value: Option<f64>,
}

fn answered_with(how: &str, until: Option<OffsetDateTime>) -> Answer {
    Answer {
        how: how.to_owned(),
        until,
    }
}

/// Asked again from tomorrow on.
fn tomorrow(clock: &Clock) -> OffsetDateTime {
    clock.start_of(clock.today + Duration::days(1)).assume_utc()
}

async fn answer_one(
    State(state): State<StashState>,
    ctx: Ctx,
    Path(id): Path<String>,
    bytes: Bytes,
) -> Response {
    let result = async {
        let said: Said = body(&bytes)?;
        if said.note.as_ref().is_some_and(|n| n.chars().count() > 500) {
            return Err(super::invalid("That note is too long"));
        }
        let looking = Looking::load(&ctx).await?;
        let open = find(&ctx, &looking, &id).await?;
        ctx.must(open.kind.update())?;
        if !open.kind.answers().contains(&said.how.as_str()) {
            return Err(super::invalid("That answer does not fit this question"));
        }
        if said.remember {
            ctx.must(INVENTORY_MANAGE)?;
        }
        let done = match open.kind {
            Kind::Count => answer_count(&ctx, &state, &looking, &open, &said).await?,
            Kind::Expiry => answer_expiry(&ctx, &state, &looking, &open, &said).await?,
            Kind::Parcel | Kind::Late => {
                answer_waiting(&ctx, &state, &looking, &open, &said).await?
            }
        };
        Ok(json!({ "id": id, "how": said.how, "doneId": done }))
    }
    .await;
    answer(result, "Failed to answer the question")
}

/// What remembering an answer changes, and what undoing it puts back.
struct Remember {
    patch: Map<String, Value>,
    restore: Map<String, Value>,
}

fn object(value: Value) -> Map<String, Value> {
    match value {
        Value::Object(fields) => fields,
        _ => Map::new(),
    }
}

fn mode(settings: &Settings, task: &str) -> &'static str {
    if settings.does(task) { "auto" } else { "ask" }
}

async fn answer_count(
    ctx: &Ctx,
    state: &StashState,
    looking: &Looking,
    open: &Open,
    said: &Said,
) -> Result<Option<String>, Refusal> {
    let line_id = open.id.trim_start_matches("count:").to_owned();
    let value = open.body["value"].as_f64();
    let remember = (said.remember && said.how == "write_off").then(|| {
        let limit = said
            .count_value
            .or(value.map(f64::ceil))
            .unwrap_or_else(|| looking.settings.limit("countValue"));
        Remember {
            patch: object(json!({
                "tasks": { "smallCounts": "auto" },
                "limits": { "countValue": limit },
            })),
            restore: object(json!({
                "tasks": { "smallCounts": mode(&looking.settings, "smallCounts") },
                "limits": { "countValue": looking.settings.limit("countValue") },
            })),
        }
    });
    let user = ctx.caller.user_id.clone();
    let how = said.how.clone();
    let note = said.note.clone();
    let (done, events) = weldsuite_db::atomically_with(ctx.db(), move |conn| {
        Box::pin(async move {
            let line = lines::Entity::find_by_id(line_id.as_str())
                .lock_exclusive()
                .one(&OrmConn::new(conn))
                .await?
                .filter(|line| line.status.as_deref() == Some("counted"))
                .ok_or_else(|| super::conflict("This question was already answered"))?;
            let count_event = (
                WMS_CYCLE_COUNT_UPDATED,
                line.cycle_count_id.clone(),
                json!({ "id": line.cycle_count_id }),
            );
            if how == "count_again" {
                let db = OrmConn::new(conn);
                lines::Entity::update_many()
                    .col_expr(lines::Column::CountedQuantity, Expr::value(None::<i32>))
                    .col_expr(lines::Column::Variance, Expr::value(None::<i32>))
                    .col_expr(lines::Column::Notes, Expr::value(note))
                    .filter(lines::Column::Id.eq(line.id.as_str()))
                    .exec(&db)
                    .await?;
                set_status(&db, &line.id, "pending").await?;
                roll_up(&db, &line.cycle_count_id).await?;
                return Ok::<_, Refusal>((None, vec![count_event]));
            }
            let delta = data::units(line.variance);
            let posted = post_difference(conn, &line, delta, &user, note.clone()).await?;
            let db = OrmConn::new(conn);
            // With the booking or not at all: a limit out of range refuses
            // the answer, and an answer that fails changes no rule.
            let (remembered, restore) = match remember {
                Some(Remember { patch, restore }) => {
                    (Some(settings::store_on(&db, &patch).await?), Some(restore))
                }
                None => (None, None),
            };
            set_status(&db, &line.id, "booked").await?;
            let done = app_assistant::record(
                &db,
                Did {
                    app: APP,
                    what: "answered_count",
                    why: "you_said",
                    params: json!({
                        "product": line.name,
                        "location": line.location_code,
                        "expected": line.expected_quantity,
                        "counted": line.counted_quantity,
                        "value": value,
                    }),
                    entity_type: "cycle_count",
                    entity_id: &line.cycle_count_id,
                    undo: Some(json!({ "lineId": line.id, "delta": delta, "restore": restore })),
                },
            )
            .await?;
            let mut events = stock_events(&posted, &line.product_id);
            events.push(count_event);
            events.extend(remembered);
            Ok((Some(done), events))
        })
    })
    .await?;
    ctx.caller.publish_in_order(state, events);
    Ok(done)
}

async fn answer_expiry(
    ctx: &Ctx,
    state: &StashState,
    looking: &Looking,
    open: &Open,
    said: &Said,
) -> Result<Option<String>, Refusal> {
    let bucket = open.id.trim_start_matches("expiry:").to_owned();
    let product = open.body["item"]["productId"]
        .as_str()
        .unwrap_or_default()
        .to_owned();
    let name = open.body["item"]["name"].clone();
    let question = open.id.clone();
    let user = ctx.caller.user_id.clone();
    let how = said.how.clone();
    // Only when it wasn't on already: undoing the answer switches it off again.
    let remember = said.remember && how == "oldest_first" && !looking.settings.does("oldestFirst");
    let product_id = product.clone();
    let (done, remembered) = weldsuite_db::atomically_with(ctx.db(), move |conn| {
        Box::pin(async move {
            let db = OrmConn::new(conn);
            app_assistant::answer(&db, APP, &question, &user, &answered_with(&how, None)).await?;
            if how != "oldest_first" {
                return Ok::<_, Refusal>((None, None));
            }
            let (remembered, restore) = if remember {
                let patch = object(json!({ "tasks": { "oldestFirst": "auto" } }));
                (
                    Some(settings::store_on(&db, &patch).await?),
                    Some(json!({ "tasks": { "oldestFirst": "ask" } })),
                )
            } else {
                (None, None)
            };
            let rule = format!("{OLDEST_FIRST_ANSWER}{product}");
            app_assistant::answer(&db, APP, &rule, &user, &answered_with(&how, None)).await?;
            let done = app_assistant::record(
                &db,
                Did {
                    app: APP,
                    what: "answered_expiry",
                    why: "you_said",
                    params: json!({ "product": name }),
                    entity_type: "product",
                    entity_id: &product,
                    undo: Some(json!({
                        "questionId": question,
                        "productId": product,
                        "restore": restore,
                    })),
                },
            )
            .await?;
            Ok((Some(done), remembered))
        })
    })
    .await?;
    let changed = json!({ "id": bucket, "productId": product_id });
    let mut events = vec![(INVENTORY_UPDATED, bucket, changed)];
    events.extend(remembered);
    ctx.caller.publish_in_order(state, events);
    Ok(done)
}

/// Forgets the answer to an expiry question, so it is asked again.
pub(super) async fn undo_expiry<C: ConnectionTrait>(
    db: &C,
    undo: &Value,
) -> Result<After, Refusal> {
    let question = undo["questionId"].as_str().unwrap_or_default();
    let product = undo["productId"].as_str().unwrap_or_default();
    app_assistant::forget(db, APP, question).await?;
    app_assistant::forget(db, APP, &format!("{OLDEST_FIRST_ANSWER}{product}")).await?;
    let bucket = question.trim_start_matches("expiry:").to_owned();
    Ok(After {
        events: vec![(
            INVENTORY_UPDATED,
            bucket.clone(),
            json!({ "id": bucket, "productId": product }),
        )],
        settings: undo["restore"].as_object().cloned(),
    })
}

/// A parcel or a late delivery: wait, handled, or a new date.
async fn answer_waiting(
    ctx: &Ctx,
    state: &StashState,
    looking: &Looking,
    open: &Open,
    said: &Said,
) -> Result<Option<String>, Refusal> {
    let record = open.id.split_once(':').map_or("", |(_, id)| id).to_owned();
    let (event, data) = if open.kind == Kind::Parcel {
        (PARCEL_UPDATED, json!({ "id": record }))
    } else {
        (
            PURCHASE_ORDER_UPDATED,
            json!({ "id": record, "poNumber": open.body["poNumber"] }),
        )
    };
    let db = orm(ctx.db());
    if said.how == "new_date" {
        let comes_on = said
            .date
            .as_deref()
            .and_then(data::parse_day)
            .filter(|day| *day >= looking.clock.today)
            .ok_or_else(|| super::invalid("Give the date it comes now"))?;
        orders::Entity::update_many()
            .col_expr(
                orders::Column::ExpectedDate,
                Expr::value(PrimitiveDateTime::new(comes_on, time::Time::MIDNIGHT)),
            )
            .col_expr(orders::Column::UpdatedAt, Expr::value(looking.clock.now))
            .filter(orders::Column::Id.eq(record.as_str()))
            .exec(&db)
            .await?;
    } else {
        let until = (said.how == "wait").then(|| tomorrow(&looking.clock));
        app_assistant::answer(
            &db,
            APP,
            &open.id,
            &ctx.caller.user_id,
            &answered_with(&said.how, until),
        )
        .await?;
    }
    ctx.caller.publish(state, event, &record, &data);
    Ok(None)
}
