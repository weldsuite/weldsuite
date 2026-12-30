//! The packing table: what waits to be packed, which box it goes in (the
//! smallest active box everything fits in, by volume and longest sides) and
//! what the parcel weighs. When a size is missing it says so instead of
//! guessing.

use std::collections::HashMap;
use std::sync::Arc;

use axum::Router;
use axum::extract::Path;
use axum::response::Response;
use axum::routing::get;
use sea_orm::{
    ColumnTrait, ConnectionTrait, DbErr, EntityTrait, QueryFilter, QueryOrder, QuerySelect,
};
use serde_json::{Value, json};
use weldsuite_catalogs::permission_keys::PICKLISTS_READ;
use weldsuite_db::orm;
use weldsuite_permissions::{PermissionGate, PermissionQueries};
use weldsuite_schema::tenant::{boxes, orders, pick_list_items, pick_lists};

use super::data::{self, Catalogue, Facts, ItemKey, item_key};
use super::{Ctx, answer};
use crate::{Refusal, StashState};

/// How much of a box's volume products can fill: they don't pack perfectly.
const FILL: f64 = 0.85;
const QUEUE: u64 = 100;

pub(crate) fn routes<Q>(gate: &Arc<PermissionGate<Q>>) -> Router<StashState>
where
    Q: PermissionQueries + 'static,
{
    let read = || gate.require([PICKLISTS_READ]);
    Router::new()
        .route("/packing", get(queue).route_layer(read()))
        .route("/packing/{pick_list_id}", get(advice).route_layer(read()))
}

fn centimetres(value: f64, unit: Option<&str>) -> Option<f64> {
    let factor = match unit.map(str::to_ascii_lowercase).as_deref() {
        Some("mm") => 0.1,
        Some("cm") => 1.0,
        Some("m") => 100.0,
        Some("in" | "inch") => 2.54,
        _ => return None,
    };
    Some(value * factor)
}

pub(super) fn kilograms(value: f64, unit: Option<&str>) -> Option<f64> {
    let factor = match unit.map(str::to_ascii_lowercase).as_deref() {
        Some("g") => 0.001,
        Some("kg") => 1.0,
        Some("lb" | "lbs") => 0.453_592_37,
        Some("oz") => 0.028_349_523,
        _ => return None,
    };
    Some(value * factor)
}

/// Sides in centimetres, longest first.
fn sorted(mut sides: [f64; 3]) -> [f64; 3] {
    sides.sort_by(|a, b| b.total_cmp(a));
    sides
}

fn item_sides(facts: &Facts) -> Option<[f64; 3]> {
    let unit = facts.size_unit.as_deref();
    let side = |at: usize| {
        facts.sides[at]
            .filter(|v| *v > 0.0)
            .and_then(|v| centimetres(v, unit))
    };
    Some(sorted([side(0)?, side(1)?, side(2)?]))
}

/// Why a box was or wasn't chosen.
#[derive(Debug, PartialEq, Eq, Clone, Copy)]
pub(super) enum Why {
    Fits,
    NoSizes,
    TooBig,
    NoBoxes,
}

impl Why {
    fn name(self) -> &'static str {
        match self {
            Self::Fits => "fits",
            Self::NoSizes => "no_sizes",
            Self::TooBig => "too_big",
            Self::NoBoxes => "no_boxes",
        }
    }
}

/// The smallest box everything fits in: the sides of each product go in the
/// box's sides, and together they take at most [`FILL`] of its volume.
/// `items` are sides (longest first, centimetres) with a quantity, `boxes`
/// sides in centimetres.
pub(super) fn smallest(
    items: &[(Option<[f64; 3]>, i64)],
    boxes: &[[f64; 3]],
) -> (Option<usize>, Why) {
    if boxes.is_empty() {
        return (None, Why::NoBoxes);
    }
    let mut volume = 0.0;
    let mut longest = [0.0_f64; 3];
    for (sides, quantity) in items {
        let Some(sides) = sides else {
            return (None, Why::NoSizes);
        };
        #[allow(clippy::cast_precision_loss, reason = "stock counts")]
        let quantity = *quantity as f64;
        volume += sides[0] * sides[1] * sides[2] * quantity;
        for (most, side) in longest.iter_mut().zip(sides) {
            *most = most.max(*side);
        }
    }
    let size = |b: [f64; 3]| b[0] * b[1] * b[2];
    let best = boxes
        .iter()
        .enumerate()
        .filter(|(_, b)| {
            let b = sorted(**b);
            volume <= size(b) * FILL && longest.iter().zip(b).all(|(item, side)| *item <= side)
        })
        .min_by(|(_, a), (_, b)| size(**a).total_cmp(&size(**b)));
    match best {
        Some((at, _)) => (Some(at), Why::Fits),
        None => (None, Why::TooBig),
    }
}

/// The boxes to choose from.
pub(super) struct Boxes {
    rows: Vec<boxes::Model>,
    sides: Vec<[f64; 3]>,
}

impl Boxes {
    pub(super) async fn load<C: ConnectionTrait>(db: &C) -> Result<Self, DbErr> {
        let rows = boxes::Entity::find()
            .filter(boxes::Column::DeletedAt.is_null())
            .order_by_asc(boxes::Column::Name)
            .limit(100)
            .all(db)
            .await?;
        let mut kept = Vec::new();
        let mut sides = Vec::new();
        for row in rows.into_iter().filter(|b| b.is_active != Some(false)) {
            let unit = Some(row.dimension_unit.as_str());
            let side = |v| data::num(Some(v)).and_then(|v| centimetres(v, unit));
            if let (Some(l), Some(w), Some(h)) =
                (side(&row.length), side(&row.width), side(&row.height))
            {
                sides.push([l, w, h]);
                kept.push(row);
            }
        }
        Ok(Self { rows: kept, sides })
    }

    /// The box for the items (with quantities).
    pub(super) fn advise(&self, items: &[(&Facts, i64)]) -> (Option<&boxes::Model>, Why) {
        let sized: Vec<_> = items
            .iter()
            .map(|(facts, quantity)| (item_sides(facts), *quantity))
            .collect();
        let (at, why) = smallest(&sized, &self.sides);
        (at.map(|at| &self.rows[at]), why)
    }
}

/// The weight of the items in kilograms; `None` when one is missing.
pub(super) fn weight(items: &[(&Facts, i64)]) -> Option<f64> {
    items.iter().try_fold(0.0, |sum, (facts, quantity)| {
        let one = kilograms(facts.weight?, facts.weight_unit.as_deref())?;
        #[allow(clippy::cast_precision_loss, reason = "stock counts")]
        let quantity = *quantity as f64;
        Some(sum + one * quantity)
    })
}

fn box_body(row: &boxes::Model) -> Value {
    json!({
        "id": row.id,
        "name": row.name,
        "length": data::num(Some(&row.length)),
        "width": data::num(Some(&row.width)),
        "height": data::num(Some(&row.height)),
        "unit": row.dimension_unit,
    })
}

async fn waiting<C: ConnectionTrait>(db: &C) -> Result<Value, DbErr> {
    let lists = pick_lists::Entity::find()
        .filter(pick_lists::Column::DeletedAt.is_null())
        .filter(pick_lists::Column::Status.eq("completed"))
        .order_by_asc(pick_lists::Column::CompletedAt)
        .limit(QUEUE)
        .all(db)
        .await?;
    let order_of = |list: &pick_lists::Model| {
        list.order_ids
            .as_ref()
            .and_then(|ids| ids.get(0))
            .and_then(Value::as_str)
            .map(str::to_owned)
    };
    let order_ids: Vec<String> = lists.iter().filter_map(order_of).collect();
    let orders: HashMap<String, (String, Option<String>)> = orders::Entity::find()
        .select_only()
        .columns([
            orders::Column::Id,
            orders::Column::OrderNumber,
            orders::Column::CustomerName,
        ])
        .filter(orders::Column::Id.is_in(order_ids))
        .into_tuple::<(String, String, Option<String>)>()
        .all(db)
        .await?
        .into_iter()
        .map(|(id, number, name)| (id, (number, name)))
        .collect();
    Ok(Value::Array(
        lists
            .iter()
            .map(|list| {
                let order_id = order_of(list);
                let order = order_id.as_ref().and_then(|id| orders.get(id));
                let round = |key: &str| {
                    list.metadata
                        .as_ref()
                        .and_then(|m| m.get(key))
                        .and_then(Value::as_i64)
                };
                json!({
                    "pickListId": list.id,
                    "orderId": order_id,
                    "orderNumber": order.map(|o| &o.0),
                    "customerName": order.and_then(|o| o.1.as_ref()),
                    "boxNumber": round("box"),
                    "roundNumber": round("roundNumber"),
                    "items": list.picked_quantity.unwrap_or(0),
                })
            })
            .collect(),
    ))
}

async fn queue(ctx: Ctx) -> Response {
    answer(
        waiting(&orm(ctx.db())).await.map_err(Refusal::from),
        "Failed to fetch what waits to be packed",
    )
}

/// The lines of a shipping address as they are written on the parcel.
fn address(order: &orders::Model) -> Value {
    let Some(address) = &order.shipping_address else {
        return Value::Null;
    };
    let text = |key: &str| {
        address
            .get(key)
            .and_then(Value::as_str)
            .map(str::trim)
            .filter(|v| !v.is_empty())
    };
    let city = [text("postalCode"), text("city")]
        .into_iter()
        .flatten()
        .collect::<Vec<_>>()
        .join(" ");
    let lines: Vec<String> = [text("name"), text("company"), text("line1"), text("line2")]
        .into_iter()
        .flatten()
        .map(str::to_owned)
        .chain((!city.is_empty()).then_some(city))
        .collect();
    if lines.is_empty() {
        return Value::Null;
    }
    json!({ "lines": lines, "country": text("country") })
}

async fn packing_advice(ctx: &Ctx, id: &str) -> Result<Value, Refusal> {
    let db = orm(ctx.db());
    let list = pick_lists::Entity::find_by_id(id)
        .filter(pick_lists::Column::DeletedAt.is_null())
        .one(&db)
        .await?
        .ok_or_else(|| Refusal::not_found("Pick list", id))?;
    let lines = pick_list_items::Entity::find()
        .filter(pick_list_items::Column::PickListId.eq(id))
        .order_by_asc(pick_list_items::Column::PickSequence)
        .limit(500)
        .all(&db)
        .await?;
    let order = match list
        .order_ids
        .as_ref()
        .and_then(|ids| ids.get(0))
        .and_then(Value::as_str)
    {
        Some(order) => orders::Entity::find_by_id(order).one(&db).await?,
        None => None,
    };
    let keys: Vec<ItemKey> = lines
        .iter()
        .map(|l| item_key(&l.product_id, l.variant_id.as_deref()))
        .collect();
    let catalogue = Catalogue::load(&db, &keys).await?;
    // What goes in the box: what was picked, or everything while picking.
    let picking = ["pending", "assigned", "in_progress"].contains(&list.status.as_str());
    let packed: Vec<(&pick_list_items::Model, &ItemKey, i64)> = lines
        .iter()
        .zip(&keys)
        .map(|(line, key)| {
            let quantity = if picking {
                i64::from(line.quantity_required)
            } else {
                data::units(line.quantity_picked)
            };
            (line, key, quantity)
        })
        .filter(|(.., quantity)| *quantity > 0)
        .collect();
    let facts: Vec<(Facts, i64)> = packed
        .iter()
        .map(|(_, key, quantity)| (catalogue.facts(key), *quantity))
        .collect();
    let contents: Vec<(&Facts, i64)> = facts.iter().map(|(f, q)| (f, *q)).collect();
    let boxes = Boxes::load(&db).await?;
    let (best, why) = boxes.advise(&contents);
    let tare = best.and_then(|b| {
        data::num(b.tare_weight.as_ref()).and_then(|t| kilograms(t, Some(&b.weight_unit)))
    });
    Ok(json!({
        "pickListId": list.id,
        "orderNumber": order.as_ref().map(|o| &o.order_number),
        "customerName": order.as_ref().and_then(|o| o.customer_name.as_ref()),
        "address": order.as_ref().map_or(Value::Null, address),
        "items": packed
            .iter()
            .zip(&facts)
            .map(|((line, key, quantity), (facts, _))| json!({
                "itemId": line.id,
                "item": catalogue.scannable(key),
                "quantity": quantity,
                "fragile": facts.fragile,
            }))
            .collect::<Vec<_>>(),
        "box": best.map(box_body),
        "boxReason": why.name(),
        "otherBoxes": boxes
            .rows
            .iter()
            .filter(|b| best.is_none_or(|best| best.id != b.id))
            .map(box_body)
            .collect::<Vec<_>>(),
        "weight": weight(&contents).map(|w| data::money(w + tare.unwrap_or(0.0))),
        "weightUnit": "kg",
    }))
}

async fn advice(ctx: Ctx, Path(id): Path<String>) -> Response {
    answer(
        packing_advice(&ctx, &id).await,
        "Failed to fetch the packing advice",
    )
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn takes_the_smallest_box_everything_fits_in() {
        let boxes = [[60.0, 40.0, 40.0], [30.0, 20.0, 10.0], [12.0, 12.0, 45.0]];
        let item = |sides: [f64; 3], n| (Some(sorted(sides)), n);
        assert_eq!(
            smallest(&[item([10.0, 8.0, 5.0], 2)], &boxes),
            (Some(1), Why::Fits)
        );
        // Small enough by volume, too long for the small box.
        assert_eq!(
            smallest(&[item([35.0, 5.0, 5.0], 1)], &boxes),
            (Some(2), Why::Fits)
        );
        // Fills the small box completely: more than fits in practice.
        assert_eq!(
            smallest(&[item([30.0, 20.0, 10.0], 1)], &boxes),
            (Some(0), Why::Fits)
        );
        assert_eq!(
            smallest(&[item([70.0, 5.0, 5.0], 1)], &boxes),
            (None, Why::TooBig)
        );
        assert_eq!(smallest(&[(None, 1)], &boxes), (None, Why::NoSizes));
        assert_eq!(smallest(&[], &[]), (None, Why::NoBoxes));
    }

    #[test]
    fn units_are_converted_and_unknown_ones_refused() {
        assert_eq!(centimetres(10.0, Some("mm")), Some(1.0));
        assert_eq!(centimetres(2.0, Some("in")), Some(5.08));
        assert_eq!(centimetres(2.0, Some("yard")), None);
        assert_eq!(kilograms(500.0, Some("g")), Some(0.5));
        assert_eq!(kilograms(1.0, None), None);
    }
}
