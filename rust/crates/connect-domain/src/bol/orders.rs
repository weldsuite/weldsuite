//! A bol order as a WeldCommerce order: paid at bol, prices including VAT,
//! only the lines the seller ships.

use serde_json::{Map, Value, json};
use time::OffsetDateTime;
use time::format_description::well_known::Rfc3339;
use weldsuite_commerce_domain::money::{self, Cents};

use super::{PROVIDER, TAG_CANCELLATION};
use crate::clients::as_text;
use crate::ingest::record_checksum;
use crate::mappers::{Mapped, OrderLine, slice_units};

/// Where the record keeps the checksum of the order as bol listed it: ingest
/// stores that one with the mapping instead of one of the record.
pub const CHECKSUM_KEY: &str = "__checksum";

/// A text that has something in it.
fn text(row: &Value, key: &str) -> Option<String> {
    let value = row.get(key).filter(|value| !value.is_null())?;
    let text = as_text(value).trim().to_owned();
    (!text.is_empty()).then_some(text)
}

fn short(row: &Value, key: &str, max: usize) -> Option<String> {
    text(row, key).map(|text| slice_units(&text, max))
}

fn count(item: &Value, key: &str) -> i64 {
    item[key].as_i64().unwrap_or(0).max(0)
}

/// bol's time (`2026-12-22T21:16:51+01:00`) in UTC.
pub(crate) fn utc(text: &str) -> Option<OffsetDateTime> {
    OffsetDateTime::parse(text.trim(), &Rfc3339)
        .ok()
        .map(|at| at.to_offset(time::UtcOffset::UTC))
}

fn items(order: &Value) -> impl Iterator<Item = &Value> {
    order["orderItems"].as_array().into_iter().flatten()
}

/// The checksum of an order as the list shows it: every change bol reports
/// (a cancellation, a shipment, a request to cancel) is in it.
pub fn listed_checksum(listed: &Value) -> String {
    record_checksum(listed)
}

/// What ingest gets: bol's order under its own key, so the field mappings of
/// a store order (`total`, `status`, …) find nothing to overwrite.
pub fn record(order: &Value, checksum: &str) -> Value {
    json!({
        "id": order["orderId"],
        "bol": order,
        CHECKSUM_KEY: checksum,
    })
}

/// How far an order is, from the items the seller ships.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum Progress {
    Open,
    Shipped,
    Cancelled,
}

fn progress(items: &[&Value]) -> Progress {
    let live: i64 = items
        .iter()
        .map(|i| count(i, "quantity") - count(i, "quantityCancelled"))
        .sum();
    let shipped: i64 = items.iter().map(|i| count(i, "quantityShipped")).sum();
    if live <= 0 {
        Progress::Cancelled
    } else if shipped >= live {
        Progress::Shipped
    } else {
        Progress::Open
    }
}

/// A price as bol writes it (a JSON number), in cents.
fn cents(value: &Value) -> Option<Cents> {
    #[allow(clippy::cast_possible_truncation)]
    value
        .as_f64()
        .filter(|price| price.is_finite() && *price >= 0.0 && *price < 1e12)
        .map(|price| (price * 100.0).round() as Cents)
}

fn address(details: &Value) -> Value {
    if !details.is_object() {
        return Value::Null;
    }
    let joined = |keys: &[&str]| -> Option<String> {
        let parts: Vec<String> = keys.iter().filter_map(|key| text(details, key)).collect();
        (!parts.is_empty()).then(|| parts.join(" "))
    };
    let person = joined(&["firstName", "surname"]);
    // A pickup point's own name goes with its address.
    let extra: Vec<String> = ["pickupPointName", "extraAddressInformation"]
        .iter()
        .filter_map(|key| text(details, key))
        .collect();
    let pairs = [
        (
            "line1",
            joined(&["streetName", "houseNumber", "houseNumberExtension"]),
        ),
        ("line2", (!extra.is_empty()).then(|| extra.join(", "))),
        ("city", text(details, "city")),
        ("postalCode", text(details, "zipCode")),
        ("country", text(details, "countryCode")),
        ("name", person),
        ("company", text(details, "company")),
        ("phone", text(details, "deliveryPhoneNumber")),
    ];
    let out: Map<String, Value> = pairs
        .into_iter()
        .filter_map(|(key, value)| value.map(|value| (key.to_owned(), json!(value))))
        .collect();
    if out.is_empty() {
        Value::Null
    } else {
        Value::Object(out)
    }
}

fn line(item: &Value, progress: Progress) -> Option<(OrderLine, Cents)> {
    let ordered = count(item, "quantity");
    let cancelled = count(item, "quantityCancelled");
    // A cancelled order keeps its lines as they were ordered.
    let quantity = if progress == Progress::Cancelled {
        ordered
    } else {
        ordered - cancelled
    };
    if quantity <= 0 {
        return None;
    }
    let unit = cents(&item["unitPrice"]).unwrap_or(0);
    // bol's line total has the discounts in it, for everything ordered.
    let total = cents(&item["totalPrice"])
        .filter(|_| quantity == ordered)
        .unwrap_or(unit * Cents::from(quantity));
    let ean = text(&item["product"], "ean");
    #[allow(clippy::cast_precision_loss)]
    let quantity = quantity as f64;
    Some((
        OrderLine {
            external_line_id: text(item, "orderItemId"),
            external_product_id: text(&item["offer"], "offerId"),
            sku: short(&item["offer"], "reference", 100),
            name: short(&item["product"], "title", 255)
                .or_else(|| ean.clone())
                .unwrap_or_else(|| "bol".to_owned()),
            quantity,
            unit_price: money::format(unit),
            total: money::format(total),
            image_url: None,
            barcode: ean,
        },
        total,
    ))
}

/// The order of a record made by [`record`]. `None` when none of it is the
/// seller's to ship.
pub fn map(record: &Value, external_id: &str) -> Option<Mapped> {
    let order = &record["bol"];
    let own: Vec<&Value> = items(order)
        .filter(|item| item["fulfilment"]["method"].as_str() != Some("FBB"))
        .collect();
    if own.is_empty() {
        return None;
    }
    let progress = progress(&own);
    let (lines, totals): (Vec<OrderLine>, Vec<Cents>) =
        own.iter().filter_map(|item| line(item, progress)).unzip();
    let total: Cents = totals.iter().sum();
    let shipping = &order["shipmentDetails"];
    let billing = Some(&order["billingDetails"])
        .filter(|details| details.is_object())
        .unwrap_or(shipping);
    let placed = order["orderPlacedDateTime"].as_str().and_then(utc);
    let changed = own
        .iter()
        .filter_map(|item| item["latestChangedDateTime"].as_str().and_then(utc))
        .max();
    let stamp = |at: Option<OffsetDateTime>| {
        at.map_or(Value::Null, |at| json!(weldsuite_events::iso_timestamp(at)))
    };
    let name = ["firstName", "surname"]
        .iter()
        .filter_map(|key| text(billing, key))
        .collect::<Vec<_>>()
        .join(" ");
    let name = if name.is_empty() {
        text(billing, "company")
    } else {
        Some(name)
    };
    let quantity: f64 = lines.iter().map(|line| line.quantity).sum();
    let commission: Cents = own
        .iter()
        .filter_map(|item| cents(&item["commission"]))
        .sum();
    let (status, payment) = match progress {
        Progress::Open => ("processing", "paid"),
        Progress::Shipped => ("completed", "paid"),
        // bol pays the customer back.
        Progress::Cancelled => ("cancelled", "refunded"),
    };
    let asked_to_cancel = progress == Progress::Open
        && own
            .iter()
            .any(|item| item["cancellationRequest"].as_bool() == Some(true));
    let latest_delivery = own
        .iter()
        .filter_map(|item| {
            text(&item["fulfilment"], "exactDeliveryDate")
                .or_else(|| text(&item["fulfilment"], "latestDeliveryDate"))
        })
        .min();
    let values = [
        ("orderNumber", json!(slice_units(external_id, 50))),
        ("externalOrderId", json!(external_id)),
        ("sourceOrderId", json!(external_id)),
        ("source", json!(PROVIDER)),
        ("customerEmail", json!(short(billing, "email", 255))),
        (
            "customerName",
            json!(name.map(|name| slice_units(&name, 255))),
        ),
        (
            "customerPhone",
            json!(short(shipping, "deliveryPhoneNumber", 50)),
        ),
        ("status", json!(status)),
        ("paymentStatus", json!(payment)),
        (
            "fulfillmentStatus",
            if progress == Progress::Shipped {
                json!("fulfilled")
            } else {
                Value::Null
            },
        ),
        ("currency", json!("EUR")),
        ("subtotal", json!(money::format(total))),
        ("discountTotal", json!("0.00")),
        ("shippingTotal", json!("0.00")),
        ("total", json!(money::format(total))),
        ("pricesIncludeTax", json!(true)),
        ("shippingAddress", address(shipping)),
        ("billingAddress", address(billing)),
        ("buyerVatNumber", json!(short(billing, "vatNumber", 50))),
        (
            "customerReference",
            json!(short(billing, "orderReference", 100)),
        ),
        ("paymentMethod", json!(PROVIDER)),
        ("paidAt", stamp(placed)),
        ("createdAt", stamp(placed)),
        (
            "completedAt",
            if progress == Progress::Shipped {
                stamp(changed)
            } else {
                Value::Null
            },
        ),
        (
            "cancelledAt",
            if progress == Progress::Cancelled {
                stamp(changed)
            } else {
                Value::Null
            },
        ),
        ("itemCount", json!(lines.len())),
        ("totalQuantity", crate::js::number_value(quantity)),
        (
            "tags",
            if asked_to_cancel {
                json!([TAG_CANCELLATION])
            } else {
                json!([])
            },
        ),
        (
            "metadata",
            json!({
                "bol": {
                    "commission": money::format(commission),
                    "deliverBy": latest_delivery,
                    "pickupPoint": order["pickupPoint"].as_bool().unwrap_or(false),
                }
            }),
        ),
    ]
    .into_iter()
    .filter(|(_, value)| !value.is_null())
    .map(|(key, value)| (key.to_owned(), value))
    .collect();
    Some(Mapped::Order {
        external_id: external_id.to_owned(),
        values,
        line_items: lines,
        customer_external_id: None,
    })
}

/// The header of an order that is already here: what bol may still change of
/// it. A status someone moved along stays unless bol closed the order, and
/// tags and metadata others wrote are kept.
pub fn merge(mut values: Map<String, Value>, tags: &Value, metadata: &Value) -> Map<String, Value> {
    if values.get("status").and_then(Value::as_str) == Some("processing") {
        values.remove("status");
    }
    values.remove("createdAt");
    values.remove("createdBy");
    let asked = values
        .get("tags")
        .and_then(Value::as_array)
        .is_some_and(|tags| !tags.is_empty());
    values.insert("tags".to_owned(), tagged(tags, TAG_CANCELLATION, asked));
    let mut kept = metadata.as_object().cloned().unwrap_or_default();
    if let Some(own) = values.get("metadata").and_then(|m| m.get("bol")) {
        kept.insert("bol".to_owned(), own.clone());
    }
    values.insert("metadata".to_owned(), Value::Object(kept));
    values
}

/// `tags` with or without `tag`.
pub(crate) fn tagged(tags: &Value, tag: &str, wanted: bool) -> Value {
    let mut out: Vec<Value> = tags
        .as_array()
        .into_iter()
        .flatten()
        .filter(|known| known.as_str() != Some(tag))
        .cloned()
        .collect();
    if wanted {
        out.push(json!(tag));
    }
    Value::Array(out)
}

#[cfg(test)]
#[allow(clippy::unwrap_used)]
mod tests {
    use super::super::fake;
    use super::*;

    fn mapped(order: &Value) -> (Map<String, Value>, Vec<OrderLine>) {
        let record = record(order, "sum");
        match map(&record, order["orderId"].as_str().unwrap()).unwrap() {
            Mapped::Order {
                values, line_items, ..
            } => (values, line_items),
            other => panic!("not an order: {}", other.entity()),
        }
    }

    #[test]
    fn an_open_order_is_paid_and_waits_to_be_shipped() {
        let (values, lines) = mapped(&fake::order("A1", "8712345678906", 2, 12.99));
        assert_eq!(values["status"], "processing");
        assert_eq!(values["paymentStatus"], "paid");
        assert_eq!(values["total"], "25.98");
        assert_eq!(values["pricesIncludeTax"], true);
        assert_eq!(values["createdAt"], "2026-12-20T09:30:00.000Z");
        assert_eq!(values["shippingAddress"]["line1"], "Dorpsstraat 12 a");
        assert_eq!(values["shippingAddress"]["country"], "NL");
        assert_eq!(values["customerName"], "Jan de Tester");
        assert_eq!(values["tags"], json!([]));
        assert_eq!(values.get("fulfillmentStatus"), None);
        assert_eq!(lines.len(), 1);
        assert_eq!(lines[0].external_line_id.as_deref(), Some("A1-1"));
        assert_eq!(lines[0].barcode.as_deref(), Some("8712345678906"));
        assert_eq!(lines[0].unit_price, "12.99");
        assert!((lines[0].quantity - 2.0).abs() < f64::EPSILON);
    }

    #[test]
    fn a_partly_cancelled_order_costs_what_is_left() {
        let mut order = fake::order("A2", "8712345678906", 3, 10.0);
        order["orderItems"][0]["quantityCancelled"] = json!(1);
        let (values, lines) = mapped(&order);
        assert_eq!(values["status"], "processing");
        assert_eq!(values["total"], "20.00");
        assert_eq!(lines[0].total, "20.00");
    }

    #[test]
    fn a_shipped_and_a_cancelled_order_are_closed() {
        let mut order = fake::order("A3", "8712345678906", 2, 10.0);
        order["orderItems"][0]["quantityShipped"] = json!(2);
        let (values, _) = mapped(&order);
        assert_eq!(values["status"], "completed");
        assert_eq!(values["fulfillmentStatus"], "fulfilled");
        assert_eq!(values["completedAt"], "2026-12-20T09:30:00.000Z");
        order["orderItems"][0]["quantityShipped"] = json!(0);
        order["orderItems"][0]["quantityCancelled"] = json!(2);
        let (values, lines) = mapped(&order);
        assert_eq!(values["status"], "cancelled");
        assert_eq!(values["paymentStatus"], "refunded");
        // What was ordered stays readable.
        assert_eq!(values["total"], "20.00");
        assert_eq!(lines.len(), 1);
    }

    #[test]
    fn items_bol_ships_are_left_out() {
        let mut order = fake::order("A4", "8712345678906", 1, 10.0);
        order["orderItems"][0]["fulfilment"]["method"] = json!("FBB");
        assert!(map(&record(&order, "sum"), "A4").is_none());
    }

    #[test]
    fn a_request_to_cancel_is_tagged() {
        let mut order = fake::order("A5", "8712345678906", 1, 10.0);
        order["orderItems"][0]["cancellationRequest"] = json!(true);
        let (values, _) = mapped(&order);
        assert_eq!(values["tags"], json!([TAG_CANCELLATION]));
        let merged = merge(
            values,
            &json!(["vip", TAG_CANCELLATION]),
            &json!({ "own": 1, "bol": { "commission": "0.00" } }),
        );
        assert_eq!(merged["tags"], json!(["vip", TAG_CANCELLATION]));
        assert_eq!(merged["metadata"]["own"], 1);
        assert_eq!(merged["metadata"]["bol"]["commission"], "1.50");
        // The status someone set is not turned back.
        assert_eq!(merged.get("status"), None);
        assert_eq!(merged.get("createdAt"), None);
    }

    #[test]
    fn any_change_in_the_list_changes_the_checksum() {
        let listed = fake::listed(&fake::order("A6", "8712345678906", 1, 10.0));
        let mut asked = listed.clone();
        asked["orderItems"][0]["cancellationRequest"] = json!(true);
        assert_eq!(listed_checksum(&listed), listed_checksum(&listed.clone()));
        assert_ne!(listed_checksum(&listed), listed_checksum(&asked));
    }
}
