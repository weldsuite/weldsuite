//! What the shop has for bol: the stock and delivery promise of each offer,
//! and the shipments of WeldStash with their track and trace.
//!
//! A pass reads what there is to do from the database, so it does not matter
//! what started it: an event ([`super`]'s consumer), the scheduled catch-up
//! or someone pressing Sync now. What bol was told last is kept with the
//! mapping, and only a difference is sent.
//!
//! **Stock** is what is on hand less what other channels still have to ship.
//! bol takes its own open orders off itself (`managedByRetailer: false`), so
//! those are left out here.
//!
//! **Shipments**: one per shipped pick list and order. Telling bol twice
//! would be a second shipment, so a pass first claims the shipment, then
//! asks bol what is still open of the order and never sends more than that.
//! bol answers with a process to look at later; a pass waits a few seconds
//! for it and the next one looks again.

use std::collections::{BTreeMap, HashMap};
use std::time::Duration as Wait;

use sea_orm::sea_query::{Expr, ExprTrait, Func, OnConflict, Query};
use sea_orm::{
    ActiveValue::Set, ColumnTrait, Condition, DbErr, EntityTrait, JoinType, QueryFilter,
    QueryOrder, QuerySelect,
};
use serde_json::{Value, json};
use time::{Duration, OffsetDateTime};
use weldsuite_db::{PgPool, orm, utc_now, utc_timestamp};
use weldsuite_events::{EntityEvent, EventContext, EventSource, EventType};
use weldsuite_kit::generate_id;
use weldsuite_schema::tenant::{
    integration_entity_mappings as mappings, order_items, orders, parcels, pick_list_items,
    pick_lists, product_sales_channels as listings, products,
};

use super::client::Bol;
use super::orders::tagged;
use super::{Delivery, PROVIDER, TAG_SHIPMENT_FAILED, mapping_types};
use crate::clients::{ConnectorError, Kind};
use crate::ingest::IngestResult;
use crate::sync::{
    RunEnd, SyncEnv, SyncError, finish_sync_run, mark_connection_error, start_sync_run,
};

/// The sync run a pass with something to do is recorded as.
pub const SYNC_NAME: &str = "bol-push";
const MODEL: &str = "BolPush";
/// Stock bol is told of a product WeldSuite does not count, and the most it
/// is ever told.
const PLENTY: i64 = 999;
/// An order nobody closed stops holding stock back after this long.
const RESERVED_DAYS: i64 = 30;
/// How long ago a pick list may have shipped and still be reported.
const SHIPPED_DAYS: i64 = 30;
/// A claim this old belongs to a pass that died, or that never heard
/// whether bol took the shipment.
const CLAIM_MINUTES: i64 = 10;
/// How often, and how long apart, a pass asks whether bol is done.
const LOOKS: usize = 5;
const LOOK_AFTER: Wait = if cfg!(test) {
    Wait::from_millis(1)
} else {
    Wait::from_secs(1)
};

/// Why a pass runs.
#[derive(Debug, Clone, Copy)]
pub struct Pass<'a> {
    /// `connector_sync_runs.trigger`.
    pub trigger: &'a str,
    /// What events are stamped with.
    pub workspace_id: &'a str,
    pub user_id: &'a str,
    /// Send again what bol refused before.
    pub retry_refused: bool,
}

/// What a pass did.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct Pushed {
    pub sent: u64,
    pub refused: u64,
}

// ── offers ──────────────────────────────────────────────────────────────────

/// What bol knows of an offer besides its price: the mapping's checksum
/// (`12|1-2`, or `!12|1-2` when bol refused it).
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct OfferState {
    pub stock: i64,
    delivery: String,
}

impl OfferState {
    pub(crate) fn new(stock: i64, delivery: &Delivery) -> Self {
        Self {
            stock,
            delivery: delivery.key(),
        }
    }

    pub(crate) fn text(&self) -> String {
        format!("{}|{}", self.stock, self.delivery)
    }

    /// The state in a checksum, and whether bol refused it.
    pub(crate) fn read(text: &str) -> Option<(Self, bool)> {
        let (text, refused) = match text.strip_prefix('!') {
            Some(text) => (text, true),
            None => (text, false),
        };
        let (stock, delivery) = text.split_once('|')?;
        Some((
            Self {
                stock: stock.parse().ok()?,
                delivery: delivery.to_owned(),
            },
            refused,
        ))
    }
}

/// The offer's `stock` as bol takes it.
pub(crate) fn stock_json(amount: i64) -> Value {
    json!({ "amount": amount, "managedByRetailer": false })
}

/// How many bol may sell: on hand less reserved elsewhere, never below zero.
/// A product WeldSuite does not count has plenty, an archived one nothing.
pub(crate) fn sellable(status: &str, tracked: bool, on_hand: i64, reserved: i64) -> i64 {
    if status == "archived" {
        0
    } else if tracked {
        (on_hand - reserved).clamp(0, PLENTY)
    } else {
        PLENTY
    }
}

/// Per product, what orders that did not come from this bol account still
/// have to ship. Orders hold no stock in WeldSuite, so bol would sell it
/// twice. Not counted: closed orders, ones older than a month, and carts
/// that were not paid within a day.
pub(crate) async fn reserved(
    db: &PgPool,
    connection_id: &str,
    product_ids: &[String],
) -> Result<HashMap<String, i64>, DbErr> {
    if product_ids.is_empty() {
        return Ok(HashMap::new());
    }
    let ago = |time: Duration| Expr::value(utc_timestamp(OffsetDateTime::now_utc() - time));
    let from_here = Query::select()
        .column(mappings::Column::InternalEntityId)
        .from(mappings::Entity)
        .and_where(mappings::Column::ConnectionId.eq(connection_id))
        .and_where(mappings::Column::ExternalEntityType.eq(mapping_types::ORDER))
        .to_owned();
    let open = Expr::from(Func::greatest([
        Expr::col((order_items::Entity, order_items::Column::Quantity)).sub(Func::coalesce([
            Expr::col((order_items::Entity, order_items::Column::FulfilledQuantity)),
            Expr::val(0),
        ])),
        Expr::val(0),
    ]));
    let rows: Vec<(String, Option<i64>)> = order_items::Entity::find()
        .select_only()
        .column(order_items::Column::ProductId)
        .column_as(Expr::from(Func::sum(open)), "open")
        .join(
            JoinType::InnerJoin,
            order_items::Entity::belongs_to(orders::Entity)
                .from(order_items::Column::OrderId)
                .to(orders::Column::Id)
                .into(),
        )
        .filter(order_items::Column::ProductId.is_in(product_ids.iter().map(String::as_str)))
        .filter(orders::Column::DeletedAt.is_null())
        .filter(orders::Column::Status.is_not_in(["cancelled", "completed"]))
        .filter(
            Expr::col((orders::Entity, orders::Column::CreatedAt))
                .gt(ago(Duration::days(RESERVED_DAYS))),
        )
        .filter(
            Condition::any()
                .add(orders::Column::Status.ne("pending"))
                .add(orders::Column::PaymentStatus.eq("paid"))
                .add(
                    Expr::col((orders::Entity, orders::Column::CreatedAt))
                        .gt(ago(Duration::days(1))),
                ),
        )
        .filter(orders::Column::Id.not_in_subquery(from_here))
        .group_by(order_items::Column::ProductId)
        .into_tuple()
        .all(&orm(db))
        .await?;
    Ok(rows
        .into_iter()
        .map(|(id, open)| (id, open.unwrap_or(0)))
        .collect())
}

/// An offer whose stock or promise bol does not have yet.
struct OfferChange {
    listing_id: String,
    offer_id: String,
    state: OfferState,
    /// The promise differs too, not only the stock.
    delivery: bool,
    /// The product is gone from WeldSuite: so goes the offer.
    gone: bool,
}

async fn offer_changes(
    db: &PgPool,
    connection_id: &str,
    delivery: &Delivery,
    pass: &Pass<'_>,
) -> Result<Vec<OfferChange>, DbErr> {
    type Row = (
        String,
        String,
        String,
        String,
        Option<bool>,
        Option<i32>,
        Option<time::PrimitiveDateTime>,
    );
    let rows: Vec<Row> = listings::Entity::find()
        .select_only()
        .column(listings::Column::Id)
        .column(listings::Column::ExternalId)
        .column(listings::Column::ProductId)
        .column(products::Column::Status)
        .column(products::Column::TrackInventory)
        .column(products::Column::InventoryQuantity)
        .column(products::Column::DeletedAt)
        .join(
            JoinType::InnerJoin,
            listings::Entity::belongs_to(products::Entity)
                .from(listings::Column::ProductId)
                .to(products::Column::Id)
                .into(),
        )
        .filter(listings::Column::ConnectionId.eq(connection_id))
        .filter(listings::Column::Provider.eq(PROVIDER))
        .filter(listings::Column::Status.eq("active"))
        .order_by_asc(listings::Column::Id)
        .into_tuple()
        .all(&orm(db))
        .await?;
    if rows.is_empty() {
        return Ok(Vec::new());
    }
    let sent: HashMap<String, String> = checksums(db, connection_id, mapping_types::PRODUCT)
        .await?
        .into_iter()
        .filter_map(|(offer, sum)| sum.map(|sum| (offer, sum)))
        .collect();
    let ids: Vec<String> = rows.iter().map(|row| row.2.clone()).collect();
    let mut held: HashMap<String, i64> = HashMap::new();
    for chunk in ids.chunks(500) {
        held.extend(reserved(db, connection_id, chunk).await?);
    }
    Ok(rows
        .into_iter()
        .filter_map(
            |(listing_id, offer_id, product, status, tracked, on_hand, deleted)| {
                let stock = sellable(
                    &status,
                    tracked.unwrap_or(false),
                    i64::from(on_hand.unwrap_or(0)),
                    held.get(&product).copied().unwrap_or(0),
                );
                let state = OfferState::new(stock, delivery);
                let known = sent.get(&offer_id).and_then(|sum| OfferState::read(sum));
                let gone = deleted.is_some();
                let same = known.as_ref().is_some_and(|(sent, refused)| {
                    *sent == state && !(*refused && pass.retry_refused)
                });
                (gone || !same).then(|| OfferChange {
                    delivery: known
                        .is_none_or(|(sent, refused)| refused || sent.delivery != state.delivery),
                    listing_id,
                    offer_id,
                    state,
                    gone,
                })
            },
        )
        .collect())
}

/// Remember what bol has of an offer (or refused), with the product's
/// mapping.
async fn remember_offer(
    db: &PgPool,
    connection_id: &str,
    offer_id: &str,
    checksum: Option<String>,
) -> Result<(), DbErr> {
    let now = utc_now();
    mappings::Entity::update_many()
        .set(mappings::ActiveModel {
            sync_checksum: Set(checksum),
            last_synced_at: Set(Some(now)),
            updated_at: Set(now),
            ..Default::default()
        })
        .filter(mappings::Column::ConnectionId.eq(connection_id))
        .filter(mappings::Column::ExternalEntityType.eq(mapping_types::PRODUCT))
        .filter(mappings::Column::ExternalEntityId.eq(offer_id))
        .exec(&orm(db))
        .await
        .map(|_| ())
}

async fn send_offer(
    db: &PgPool,
    env: &SyncEnv,
    connection_id: &str,
    bol: &Bol,
    delivery: &Delivery,
    change: &OfferChange,
) -> Result<Result<(), ConnectorError>, DbErr> {
    let http = env.http.as_ref();
    if change.gone {
        if let Err(error) = bol.delete_offer(http, &change.offer_id).await {
            return Ok(Err(error));
        }
        listings::Entity::delete_by_id(&change.listing_id)
            .exec(&orm(db))
            .await?;
        return Ok(Ok(()));
    }
    let mut body = json!({ "stock": stock_json(change.state.stock) });
    if change.delivery {
        body["fulfilment"] = delivery.fulfilment();
    }
    match bol.update_offer(http, &change.offer_id, &body).await {
        Ok(()) => {
            remember_offer(
                db,
                connection_id,
                &change.offer_id,
                Some(change.state.text()),
            )
            .await?;
            let now = utc_now();
            listings::Entity::update_many()
                .col_expr(listings::Column::LastSyncedAt, Expr::value(now))
                .col_expr(listings::Column::UpdatedAt, Expr::value(now))
                .filter(listings::Column::Id.eq(change.listing_id.as_str()))
                .exec(&orm(db))
                .await?;
            Ok(Ok(()))
        }
        // Taken off in bol's own dashboard: no longer published.
        Err(error) if error.status == 404 => {
            listings::Entity::delete_by_id(&change.listing_id)
                .exec(&orm(db))
                .await?;
            Ok(Ok(()))
        }
        Err(error) => {
            if error.kind == Kind::Permanent {
                let refused = format!("!{}", change.state.text());
                remember_offer(db, connection_id, &change.offer_id, Some(refused)).await?;
            }
            Ok(Err(error))
        }
    }
}

// ── shipments ───────────────────────────────────────────────────────────────

/// How far telling bol about a shipment got: the mapping's checksum.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum ShipmentState {
    /// A pass is on it since this moment (Unix seconds).
    Claimed(i64),
    /// bol has it and is checking: the process to look at.
    Checking(String),
    Done,
    /// bol said no; only Sync now tries again.
    Refused,
    /// To be sent (again).
    Waiting,
}

impl ShipmentState {
    fn text(&self) -> String {
        match self {
            Self::Claimed(at) => format!("claimed:{at}"),
            Self::Checking(process) => format!("checking:{process}"),
            Self::Done => "done".to_owned(),
            Self::Refused => "refused".to_owned(),
            Self::Waiting => "waiting".to_owned(),
        }
    }

    fn read(text: Option<&str>) -> Self {
        let text = text.unwrap_or_default();
        if let Some(at) = text.strip_prefix("claimed:") {
            return Self::Claimed(at.parse().unwrap_or(0));
        }
        if let Some(process) = text.strip_prefix("checking:") {
            return Self::Checking(process.to_owned());
        }
        match text {
            "done" => Self::Done,
            "refused" => Self::Refused,
            _ => Self::Waiting,
        }
    }
}

/// A shipped pick list's part of one bol order.
struct Shipment {
    /// `<pick list>:<order>`, the mapping's external id.
    key: String,
    pick_list_id: String,
    order_id: String,
    bol_order_id: String,
    /// Shipped units per bol order item.
    lines: BTreeMap<String, i64>,
    stored: Stored,
}

/// Pick list, order, bol order, bol order item, units.
type ShippedRow = (String, String, String, Option<String>, Option<i32>);

/// A shipment's mapping as read.
enum Stored {
    None,
    Checksum(Option<String>),
}

impl Shipment {
    fn state(&self) -> Option<ShipmentState> {
        match &self.stored {
            Stored::None => None,
            Stored::Checksum(text) => Some(ShipmentState::read(text.as_deref())),
        }
    }
}

async fn checksums(
    db: &PgPool,
    connection_id: &str,
    kind: &str,
) -> Result<Vec<(String, Option<String>)>, DbErr> {
    mappings::Entity::find()
        .select_only()
        .columns([
            mappings::Column::ExternalEntityId,
            mappings::Column::SyncChecksum,
        ])
        .filter(mappings::Column::ConnectionId.eq(connection_id))
        .filter(mappings::Column::ExternalEntityType.eq(kind))
        .into_tuple()
        .all(&orm(db))
        .await
}

/// The shipments bol still has to hear of, or is still checking.
async fn shipments(
    db: &PgPool,
    connection_id: &str,
    pass: &Pass<'_>,
) -> Result<Vec<Shipment>, DbErr> {
    let since = utc_timestamp(OffsetDateTime::now_utc() - Duration::days(SHIPPED_DAYS));
    let rows: Vec<ShippedRow> = pick_list_items::Entity::find()
        .select_only()
        .column(pick_list_items::Column::PickListId)
        .column(order_items::Column::OrderId)
        .column(mappings::Column::ExternalEntityId)
        .column(order_items::Column::ExternalLineId)
        .column(pick_list_items::Column::QuantityPicked)
        .join(
            JoinType::InnerJoin,
            pick_list_items::Entity::belongs_to(pick_lists::Entity)
                .from(pick_list_items::Column::PickListId)
                .to(pick_lists::Column::Id)
                .into(),
        )
        .join(
            JoinType::InnerJoin,
            pick_list_items::Entity::belongs_to(order_items::Entity)
                .from(pick_list_items::Column::OrderItemId)
                .to(order_items::Column::Id)
                .into(),
        )
        .join(
            JoinType::InnerJoin,
            order_items::Entity::belongs_to(mappings::Entity)
                .from(order_items::Column::OrderId)
                .to(mappings::Column::InternalEntityId)
                .into(),
        )
        .filter(pick_lists::Column::Status.eq("shipped"))
        .filter(pick_lists::Column::DeletedAt.is_null())
        .filter(pick_lists::Column::ShippedAt.gt(since))
        .filter(mappings::Column::ConnectionId.eq(connection_id))
        .filter(mappings::Column::ExternalEntityType.eq(mapping_types::ORDER))
        .filter(pick_list_items::Column::QuantityPicked.gt(0))
        .order_by_asc(pick_lists::Column::ShippedAt)
        .order_by_asc(pick_list_items::Column::Id)
        .into_tuple()
        .all(&orm(db))
        .await?;
    if rows.is_empty() {
        return Ok(Vec::new());
    }
    let mut stored: HashMap<String, Option<String>> =
        checksums(db, connection_id, mapping_types::SHIPMENT)
            .await?
            .into_iter()
            .collect();
    let mut out: Vec<Shipment> = Vec::new();
    for (pick_list_id, order_id, bol_order_id, line, picked) in rows {
        let Some(line) = line.filter(|line| !line.is_empty()) else {
            continue;
        };
        let key = format!("{pick_list_id}:{order_id}");
        let at = out.iter().position(|s| s.key == key).unwrap_or_else(|| {
            out.push(Shipment {
                stored: stored.remove(&key).map_or(Stored::None, Stored::Checksum),
                key,
                pick_list_id,
                order_id,
                bol_order_id,
                lines: BTreeMap::new(),
            });
            out.len() - 1
        });
        *out[at].lines.entry(line).or_default() += i64::from(picked.unwrap_or(0));
    }
    let stale = OffsetDateTime::now_utc().unix_timestamp() - CLAIM_MINUTES * 60;
    out.retain(|shipment| match shipment.state() {
        None | Some(ShipmentState::Waiting | ShipmentState::Checking(_)) => true,
        Some(ShipmentState::Claimed(at)) => at < stale,
        Some(ShipmentState::Refused) => pass.retry_refused,
        Some(ShipmentState::Done) => false,
    });
    Ok(out)
}

/// Take the shipment on: `false` when another pass did.
async fn claim(db: &PgPool, connection_id: &str, shipment: &Shipment) -> Result<bool, DbErr> {
    let state = ShipmentState::Claimed(OffsetDateTime::now_utc().unix_timestamp()).text();
    let db = &orm(db);
    let now = utc_now();
    let Stored::Checksum(stored) = &shipment.stored else {
        let made = mappings::Entity::insert(mappings::ActiveModel {
            id: Set(generate_id("iem")),
            connection_id: Set(connection_id.to_owned()),
            external_entity_type: Set(mapping_types::SHIPMENT.to_owned()),
            external_entity_id: Set(shipment.key.clone()),
            internal_entity_type: Set("picklist".to_owned()),
            internal_entity_id: Set(shipment.pick_list_id.clone()),
            last_synced_at: Set(Some(now)),
            sync_checksum: Set(Some(state)),
            ..Default::default()
        })
        .on_conflict(
            OnConflict::columns([
                mappings::Column::ConnectionId,
                mappings::Column::ExternalEntityType,
                mappings::Column::ExternalEntityId,
            ])
            .do_nothing()
            .to_owned(),
        )
        .exec_without_returning(db)
        .await?;
        return Ok(made > 0);
    };
    let unchanged = match stored {
        Some(stored) => mappings::Column::SyncChecksum.eq(stored.as_str()),
        None => mappings::Column::SyncChecksum.is_null(),
    };
    let taken = mappings::Entity::update_many()
        .col_expr(mappings::Column::SyncChecksum, Expr::value(state))
        .col_expr(mappings::Column::UpdatedAt, Expr::value(now))
        .filter(mappings::Column::ConnectionId.eq(connection_id))
        .filter(mappings::Column::ExternalEntityType.eq(mapping_types::SHIPMENT))
        .filter(mappings::Column::ExternalEntityId.eq(shipment.key.as_str()))
        .filter(unchanged)
        .exec(db)
        .await?;
    Ok(taken.rows_affected > 0)
}

async fn settle(
    db: &PgPool,
    connection_id: &str,
    shipment: &Shipment,
    state: &ShipmentState,
) -> Result<(), DbErr> {
    let now = utc_now();
    mappings::Entity::update_many()
        .col_expr(mappings::Column::SyncChecksum, Expr::value(state.text()))
        .col_expr(mappings::Column::LastSyncedAt, Expr::value(now))
        .col_expr(mappings::Column::UpdatedAt, Expr::value(now))
        .filter(mappings::Column::ConnectionId.eq(connection_id))
        .filter(mappings::Column::ExternalEntityType.eq(mapping_types::SHIPMENT))
        .filter(mappings::Column::ExternalEntityId.eq(shipment.key.as_str()))
        .exec(&orm(db))
        .await
        .map(|_| ())
}

/// bol's code for a carrier. PostNL still is `TNT` there; bpost and the
/// Belgian DPD have codes of their own.
fn transporter(carrier: &str, country: &str) -> &'static str {
    let carrier = carrier.to_ascii_lowercase();
    let belgium = country.eq_ignore_ascii_case("BE");
    let known = [
        ("postnl", "TNT"),
        ("dhl", "DHL"),
        ("dpd", if belgium { "DPD-BE" } else { "DPD-NL" }),
        ("gls", "GLS"),
        ("ups", "UPS"),
        ("bpost", "BPOST_BE"),
        ("fedex", if belgium { "FEDEX_BE" } else { "FEDEX_NL" }),
        ("trunkrs", "TRUNKRS"),
    ];
    known
        .into_iter()
        .find(|(name, _)| carrier.contains(name))
        .map_or("OTHER", |(_, code)| code)
}

/// `transport` of the shipment: the carrier and track and trace of its
/// parcel, the first piece that has one.
async fn transport(db: &PgPool, shipment: &Shipment) -> Result<Value, DbErr> {
    let db = &orm(db);
    let parcel_id: Option<Option<String>> = pick_lists::Entity::find_by_id(&shipment.pick_list_id)
        .select_only()
        .column(pick_lists::Column::ParcelId)
        .into_tuple()
        .one(db)
        .await?;
    let pieces = parcels::Entity::find()
        .filter(
            Condition::any()
                .add(parcels::Column::PickListId.eq(shipment.pick_list_id.as_str()))
                .add(parcels::Column::Id.eq(parcel_id.flatten().unwrap_or_default())),
        )
        .filter(parcels::Column::DeletedAt.is_null())
        .filter(
            Condition::any()
                .add(parcels::Column::OrderId.is_null())
                .add(parcels::Column::OrderId.eq(shipment.order_id.as_str())),
        )
        .filter(
            Condition::any()
                .add(parcels::Column::IsReturn.is_null())
                .add(parcels::Column::IsReturn.eq(false)),
        )
        .order_by_asc(parcels::Column::ColloNumber)
        .order_by_asc(parcels::Column::Id)
        .all(db)
        .await?;
    let filled = |text: &Option<String>| {
        text.as_deref()
            .map(str::trim)
            .filter(|text| !text.is_empty())
            .map(str::to_owned)
    };
    let tracked = pieces.iter().find(|p| filled(&p.tracking_number).is_some());
    let piece = tracked.or_else(|| pieces.first());
    let carrier = piece
        .and_then(|p| filled(&p.carrier_code).or_else(|| filled(&p.carrier_name)))
        .unwrap_or_default();
    let country = piece
        .and_then(|p| p.recipient_address.as_ref())
        .and_then(|address| address["country"].as_str())
        .unwrap_or_default();
    let mut transport = json!({ "transporterCode": transporter(&carrier, country) });
    if let Some(code) = tracked.and_then(|p| filled(&p.tracking_number)) {
        transport["trackAndTrace"] = json!(code);
    }
    Ok(transport)
}

/// What of the shipment bol still has open: never more than that is sent.
fn open_lines(order: &Value, lines: &BTreeMap<String, i64>) -> Vec<Value> {
    let items = order["orderItems"].as_array().cloned().unwrap_or_default();
    lines
        .iter()
        .filter_map(|(id, shipped)| {
            let item = items
                .iter()
                .find(|item| item["orderItemId"].as_str() == Some(id.as_str()))?;
            let n = |key: &str| item[key].as_i64().unwrap_or(0);
            let open = n("quantity") - n("quantityShipped") - n("quantityCancelled");
            let quantity = std::cmp::min(open, *shipped);
            (quantity > 0).then(|| json!({ "orderItemId": id, "quantity": quantity }))
        })
        .collect()
}

/// Ask bol how the check went, a few times; the state after it and bol's
/// reason when it refused.
async fn look(
    bol: &Bol,
    env: &SyncEnv,
    process: &str,
) -> Result<(ShipmentState, Option<String>), ConnectorError> {
    for round in 0..LOOKS {
        if round > 0 {
            tokio::time::sleep(LOOK_AFTER).await;
        }
        let answer = match bol.process(env.http.as_ref(), process).await {
            Ok(answer) => answer,
            // bol forgot the process: find out from the order what is open.
            Err(error) if error.status == 404 => return Ok((ShipmentState::Waiting, None)),
            Err(error) => return Err(error),
        };
        match answer["status"].as_str() {
            Some("SUCCESS") => return Ok((ShipmentState::Done, None)),
            Some("FAILURE") => {
                let reason = answer["errorMessage"]
                    .as_str()
                    .filter(|reason| !reason.trim().is_empty())
                    .unwrap_or("no reason given");
                return Ok((ShipmentState::Refused, Some(format!("bol: {reason}"))));
            }
            Some("TIMEOUT") => return Ok((ShipmentState::Waiting, None)),
            _ => {}
        }
    }
    Ok((ShipmentState::Checking(process.to_owned()), None))
}

/// Tell bol about one shipment, or look how the last telling went.
async fn send_shipment(
    db: &PgPool,
    env: &SyncEnv,
    connection_id: &str,
    bol: &Bol,
    shipment: &Shipment,
) -> Result<Result<(ShipmentState, Option<String>), ConnectorError>, DbErr> {
    let checking = match shipment.state() {
        Some(ShipmentState::Checking(process)) => Some(process),
        _ => None,
    };
    if let Some(process) = checking {
        return match look(bol, env, &process).await {
            Ok(outcome) => {
                settle(db, connection_id, shipment, &outcome.0).await?;
                Ok(Ok(outcome))
            }
            Err(error) => {
                settle(
                    db,
                    connection_id,
                    shipment,
                    &ShipmentState::Checking(process),
                )
                .await?;
                Ok(Err(error))
            }
        };
    }
    let order = match bol.order(env.http.as_ref(), &shipment.bol_order_id).await {
        Ok(order) => order,
        Err(error) => {
            // Nothing was sent: the next pass starts over.
            settle(db, connection_id, shipment, &ShipmentState::Waiting).await?;
            return Ok(Err(error));
        }
    };
    let lines = open_lines(&order, &shipment.lines);
    if lines.is_empty() {
        // Shipped or cancelled at bol already.
        settle(db, connection_id, shipment, &ShipmentState::Done).await?;
        return Ok(Ok((ShipmentState::Done, None)));
    }
    let body = json!({
        "orderItems": lines,
        "shipmentReference": shipment.pick_list_id,
        "transport": transport(db, shipment).await?,
    });
    let process = match bol.ship(env.http.as_ref(), &body).await {
        Ok(process) => process,
        Err(error) if error.kind == Kind::Permanent => {
            settle(db, connection_id, shipment, &ShipmentState::Refused).await?;
            return Ok(Ok((ShipmentState::Refused, Some(error.message))));
        }
        Err(error) => {
            // Refused at the door: bol does not have it. Any other failure
            // may have come after bol took it, and it works through shipments
            // at its own pace: the claim stays, so the next try waits until
            // the order shows what is still open.
            if matches!(error.kind, Kind::Auth | Kind::RateLimit) {
                settle(db, connection_id, shipment, &ShipmentState::Waiting).await?;
            }
            return Ok(Err(error));
        }
    };
    let id = crate::clients::as_text(&process["processStatusId"]);
    // Kept before looking, so a pass that dies here does not send it again.
    settle(
        db,
        connection_id,
        shipment,
        &ShipmentState::Checking(id.clone()),
    )
    .await?;
    match look(bol, env, &id).await {
        Ok(outcome) => {
            settle(db, connection_id, shipment, &outcome.0).await?;
            Ok(Ok(outcome))
        }
        Err(error) => Ok(Err(error)),
    }
}

/// Mark the order whose shipment bol refused (or unmark it), so the shop
/// sees it where it works. `true` when the order changed.
async fn mark_order(db: &PgPool, order_id: &str, failed: bool) -> Result<bool, DbErr> {
    let db = &orm(db);
    let tags: Option<Option<Value>> = orders::Entity::find_by_id(order_id)
        .select_only()
        .column(orders::Column::Tags)
        .into_tuple()
        .one(db)
        .await?;
    let Some(tags) = tags else {
        return Ok(false);
    };
    let tags = tags.unwrap_or_else(|| json!([]));
    let has = tags
        .as_array()
        .is_some_and(|tags| tags.iter().any(|tag| tag == TAG_SHIPMENT_FAILED));
    if has == failed {
        return Ok(false);
    }
    orders::Entity::update_many()
        .col_expr(
            orders::Column::Tags,
            Expr::value(tagged(&tags, TAG_SHIPMENT_FAILED, failed)),
        )
        .col_expr(orders::Column::UpdatedAt, Expr::value(utc_now()))
        .filter(orders::Column::Id.eq(order_id))
        .exec(db)
        .await?;
    Ok(true)
}

async fn publish_order(env: &SyncEnv, pass: &Pass<'_>, order_id: &str) {
    match EventType::catalog("order", "updated") {
        Ok(event) => {
            let context = EventContext::new(pass.workspace_id, pass.user_id, EventSource::System);
            env.events
                .publish_and_wait(
                    &context,
                    EntityEvent::new(event, order_id, json!({ "id": order_id })),
                )
                .await;
        }
        Err(error) => tracing::warn!(%error, "[connectors/bol] event not in the catalog"),
    }
}

// ── the pass ────────────────────────────────────────────────────────────────

struct Work {
    offers: Vec<OfferChange>,
    shipments: Vec<Shipment>,
}

/// Note an error of one item; `Err` when going on makes no sense (bol is
/// down, busy, or no longer lets us in).
fn note(applied: &mut IngestResult, id: &str, error: ConnectorError) -> Result<(), ConnectorError> {
    refused(applied, id, error.message.clone());
    if error.kind == Kind::Permanent {
        Ok(())
    } else {
        Err(error)
    }
}

fn refused(applied: &mut IngestResult, id: &str, message: String) {
    applied.failed += 1;
    if applied.error_samples.len() < 5 {
        applied.error_samples.push((id.to_owned(), message));
    }
}

async fn send(
    db: &PgPool,
    env: &SyncEnv,
    connection_id: &str,
    bol: &Bol,
    delivery: &Delivery,
    pass: &Pass<'_>,
    work: &Work,
    applied: &mut IngestResult,
) -> Result<(), SyncError> {
    // Shipments first: a customer waits for them, and bol measures how late
    // they are.
    for shipment in &work.shipments {
        if !claim(db, connection_id, shipment).await? {
            continue;
        }
        match send_shipment(db, env, connection_id, bol, shipment).await? {
            Ok((state, reason)) => {
                let failed = state == ShipmentState::Refused;
                if failed {
                    refused(
                        applied,
                        &shipment.bol_order_id,
                        reason.unwrap_or_else(|| "bol refused the shipment".to_owned()),
                    );
                } else if state == ShipmentState::Done {
                    applied.modified += 1;
                }
                if (failed || state == ShipmentState::Done)
                    && mark_order(db, &shipment.order_id, failed).await?
                {
                    publish_order(env, pass, &shipment.order_id).await;
                }
            }
            Err(error) => note(applied, &shipment.bol_order_id, error)?,
        }
    }
    for change in &work.offers {
        match send_offer(db, env, connection_id, bol, delivery, change).await? {
            Ok(()) => applied.modified += 1,
            Err(error) => note(applied, &change.offer_id, error)?,
        }
    }
    Ok(())
}

/// One pass for a connection. Nothing to do leaves no trace.
///
/// # Errors
/// What stopped the pass: bol refused the credentials, is busy or down, or
/// the database failed. What was sent before it stays sent.
pub async fn push(
    db: &PgPool,
    env: &SyncEnv,
    connection: &Value,
    bol: &Bol,
    pass: &Pass<'_>,
) -> Result<Pushed, SyncError> {
    let connection_id = connection["id"].as_str().unwrap_or_default();
    let delivery = Delivery::of(connection);
    let work = Work {
        shipments: shipments(db, connection_id, pass).await?,
        offers: offer_changes(db, connection_id, &delivery, pass).await?,
    };
    if work.shipments.is_empty() && work.offers.is_empty() {
        return Ok(Pushed::default());
    }
    let run_id = start_sync_run(
        db,
        connection_id,
        SYNC_NAME,
        MODEL,
        pass.trigger,
        "INCREMENTAL",
    )
    .await?;
    let mut applied = IngestResult::default();
    let result = send(
        db,
        env,
        connection_id,
        bol,
        &delivery,
        pass,
        &work,
        &mut applied,
    )
    .await;
    let error = match &result {
        Err(error) => {
            let message = error.to_string();
            if matches!(error, SyncError::Connector(e) if e.kind == Kind::Auth) {
                mark_connection_error(db, connection_id, "auth_error", &message).await?;
            }
            Some(message)
        }
        Ok(()) => applied
            .error_samples
            .first()
            .map(|(_, message)| message.clone()),
    };
    finish_sync_run(
        db,
        &run_id,
        connection_id,
        &RunEnd {
            status: if result.is_err() {
                "error"
            } else if applied.failed > 0 {
                "partial"
            } else {
                "success"
            },
            applied: &applied,
            error,
            watermarks: Vec::new(),
        },
    )
    .await?;
    result.map(|()| Pushed {
        sent: applied.modified,
        refused: applied.failed,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn stock_leaves_out_what_other_channels_sold() {
        assert_eq!(sellable("active", true, 12, 5), 7);
        assert_eq!(sellable("active", true, 3, 5), 0);
        assert_eq!(sellable("active", true, 5000, 0), 999);
        assert_eq!(sellable("active", false, 0, 5), 999);
        assert_eq!(sellable("archived", false, 10, 0), 0);
    }

    #[test]
    fn states_survive_the_checksum_column() {
        let delivery = Delivery::of(&json!({
            "settings": { "bol": { "delivery": "0-1", "cutoff": "21:00" } }
        }));
        let offer = OfferState::new(12, &delivery);
        assert_eq!(offer.text(), "12|0-1@21:00");
        assert_eq!(
            OfferState::read(&offer.text()),
            Some((offer.clone(), false))
        );
        assert_eq!(
            OfferState::read(&format!("!{}", offer.text())),
            Some((offer, true))
        );
        let process = "f7d1f0c6-6d5e-4c5e-9d1a-0c1f8a2b3c4d".to_owned();
        for state in [
            ShipmentState::Claimed(1_798_000_000),
            ShipmentState::Checking(process),
            ShipmentState::Done,
            ShipmentState::Refused,
            ShipmentState::Waiting,
        ] {
            let text = state.text();
            assert!(text.len() <= 64, "{text}");
            assert_eq!(ShipmentState::read(Some(&text)), state);
        }
        assert_eq!(ShipmentState::read(None), ShipmentState::Waiting);
    }

    #[test]
    fn carriers_have_bols_own_codes() {
        assert_eq!(transporter("postnl", "NL"), "TNT");
        assert_eq!(transporter("dhl_parcel_nl", "NL"), "DHL");
        assert_eq!(transporter("DPD", "BE"), "DPD-BE");
        assert_eq!(transporter("own van", "NL"), "OTHER");
        assert_eq!(transporter("", ""), "OTHER");
    }

    #[test]
    fn no_more_is_sent_than_bol_has_open() {
        let order = json!({ "orderItems": [
            { "orderItemId": "1", "quantity": 3, "quantityShipped": 1, "quantityCancelled": 1 },
            { "orderItemId": "2", "quantity": 1, "quantityShipped": 1, "quantityCancelled": 0 },
        ] });
        let lines = BTreeMap::from([
            ("1".to_owned(), 3),
            ("2".to_owned(), 1),
            ("gone".to_owned(), 1),
        ]);
        assert_eq!(
            open_lines(&order, &lines),
            [json!({ "orderItemId": "1", "quantity": 1 })]
        );
    }
}
