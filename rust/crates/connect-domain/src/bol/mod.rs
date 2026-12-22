//! bol, the Dutch and Belgian marketplace (Retailer API): a workspace
//! connects its seller account and sells its WeldCommerce products there.
//!
//! - [`client`]: the API client, with one token per account shared by the
//!   whole process (bol blocks an address that asks for tokens too often);
//! - [`orders`]: a bol order as a WeldCommerce order;
//! - [`sync`]: the order import, a runner of its own because bol lists orders
//!   by when they changed in the last hour or on a day, not "since";
//! - [`listings`]: publishing a product by its EAN with a price of its own,
//!   and what bol says about an offer;
//! - [`push`]: what goes back: stock, the delivery promise, and the
//!   shipments of WeldStash with their track and trace.
//!
//! Orders bol ships itself (Logistiek via bol, FBB), returns and fees are not
//! read. A product with variants cannot be published: `product_sales_channels`
//! holds one listing per product and connection.

pub mod client;
#[cfg(test)]
mod db_tests;
#[cfg(any(test, feature = "testing"))]
pub mod fake;
pub mod listings;
pub mod orders;
pub mod push;
pub mod sync;

pub use client::Bol;

use serde_json::{Value, json};

/// The connector's provider code.
pub const PROVIDER: &str = "bol";

/// `integration_entity_mappings.external_entity_type` of what the connection
/// keeps track of.
pub mod mapping_types {
    /// A bol order and the order it became. `sync_checksum` is that of the
    /// order as bol lists it, so an unchanged order is not read again.
    pub const ORDER: &str = "bol_order";
    /// An offer and its product. `sync_checksum` is the stock and delivery
    /// promise bol has ([`super::push::OfferState`]).
    pub const PRODUCT: &str = "bol_product";
    /// A shipped pick list of an order and how far telling bol got
    /// ([`super::push::ShipmentState`]).
    pub const SHIPMENT: &str = "bol_shipment";
}

/// The tag of an order whose customer asked bol to cancel it.
pub const TAG_CANCELLATION: &str = "bol: cancellation requested";
/// The tag of an order whose shipment bol did not accept.
pub const TAG_SHIPMENT_FAILED: &str = "bol: shipment not confirmed";

/// How soon a customer has the parcel, as bol shows it with the offer.
/// `settings.bol` of the connection; the same for every offer.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Delivery {
    /// Days to the customer: one of [`DELIVERY_DAYS`].
    days: &'static str,
    /// For next day delivery: ordered before this hour (`12:00` to `23:00`).
    cutoff: Option<String>,
}

/// The delivery promises bol accepts (minimum and maximum days).
pub const DELIVERY_DAYS: [&str; 6] = ["0-1", "1-2", "2-3", "3-5", "4-8", "1-8"];
const DEFAULT_DAYS: &str = "1-2";
const DEFAULT_CUTOFF: &str = "17:00";

/// Whether `text` is a whole hour bol takes as the last order time.
pub fn is_cutoff(text: &str) -> bool {
    text.strip_suffix(":00")
        .filter(|hour| hour.len() == 2)
        .and_then(|hour| hour.parse::<u8>().ok())
        .is_some_and(|hour| (12..=23).contains(&hour))
}

impl Delivery {
    /// What the connection's settings say, else 1 to 2 days.
    pub fn of(connection: &Value) -> Self {
        let settings = &connection["settings"]["bol"];
        let days = settings["delivery"]
            .as_str()
            .and_then(|days| DELIVERY_DAYS.into_iter().find(|known| *known == days))
            .unwrap_or(DEFAULT_DAYS);
        let cutoff = (days == "0-1").then(|| {
            settings["cutoff"]
                .as_str()
                .filter(|cutoff| is_cutoff(cutoff))
                .unwrap_or(DEFAULT_CUTOFF)
                .to_owned()
        });
        Self { days, cutoff }
    }

    /// `0-1@17:00`, `1-2`: how it is remembered with the offer.
    pub(crate) fn key(&self) -> String {
        match &self.cutoff {
            Some(cutoff) => format!("{}@{cutoff}", self.days),
            None => self.days.to_owned(),
        }
    }

    /// The offer's `fulfilment`: shipped by the seller, bol's own promise.
    pub(crate) fn fulfilment(&self) -> Value {
        let (minimum, maximum) = self.days.split_once('-').unwrap_or(("1", "2"));
        let mut promise = json!({
            "minimumDaysToCustomer": minimum.parse::<u8>().unwrap_or(1),
            "maximumDaysToCustomer": maximum.parse::<u8>().unwrap_or(2),
        });
        if let Some(cutoff) = &self.cutoff {
            promise["ultimateOrderTime"] = json!(cutoff);
        }
        json!({
            "method": "FBR",
            "schedule": "BOL_DELIVERY_PROMISE",
            "deliveryPromise": promise,
        })
    }
}

/// A product's barcode as the EAN bol knows it by: 8 or 13 digits with a
/// right check digit (a 12 digit UPC is an EAN with a zero in front).
pub fn ean_of(barcode: &str) -> Option<String> {
    let digits: String = barcode
        .chars()
        .filter(|c| !c.is_whitespace() && *c != '-')
        .collect();
    if !digits.bytes().all(|b| b.is_ascii_digit()) {
        return None;
    }
    let ean = match digits.len() {
        8 | 13 => digits,
        12 => format!("0{digits}"),
        _ => return None,
    };
    // The check digit makes the weighted sum (3 and 1 by turns, from the
    // right) a multiple of ten.
    let sum: u32 = ean
        .bytes()
        .rev()
        .enumerate()
        .map(|(at, b)| u32::from(b - b'0') * if at % 2 == 1 { 3 } else { 1 })
        .sum();
    sum.is_multiple_of(10).then_some(ean)
}

/// The barcodes a product may have for `ean`: as it is, and as the shorter
/// code it was padded from.
pub(crate) fn barcodes_of(ean: &str) -> Vec<String> {
    let ean = ean.trim();
    let mut out = vec![ean.to_owned()];
    let mut rest = ean;
    while rest.len() > 8 {
        let Some(shorter) = rest.strip_prefix('0') else {
            break;
        };
        rest = shorter;
        if matches!(rest.len(), 8 | 12) {
            out.push(rest.to_owned());
        }
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn an_ean_needs_a_right_check_digit() {
        assert_eq!(ean_of("8712345678906").as_deref(), Some("8712345678906"));
        assert_eq!(
            ean_of(" 87-12345 678906 ").as_deref(),
            Some("8712345678906")
        );
        assert_eq!(ean_of("8712345678901"), None);
        assert_eq!(ean_of("96385074").as_deref(), Some("96385074"));
        assert_eq!(ean_of("036000291452").as_deref(), Some("0036000291452"));
        assert_eq!(ean_of("SKU-1"), None);
        assert_eq!(ean_of(""), None);
    }

    #[test]
    fn a_padded_ean_matches_the_shorter_barcode() {
        assert_eq!(barcodes_of("8712345678906"), ["8712345678906"]);
        assert_eq!(
            barcodes_of("0036000291452"),
            ["0036000291452", "036000291452"]
        );
        assert_eq!(
            barcodes_of("0000096385074"),
            ["0000096385074", "000096385074", "96385074"]
        );
    }

    #[test]
    fn the_delivery_promise_is_one_bol_accepts() {
        let of = |settings: Value| Delivery::of(&json!({ "settings": { "bol": settings } }));
        assert_eq!(of(Value::Null).key(), "1-2");
        assert_eq!(of(json!({ "delivery": "9-9" })).key(), "1-2");
        assert_eq!(
            of(json!({ "delivery": "0-1", "cutoff": "21:00" })).key(),
            "0-1@21:00"
        );
        assert_eq!(
            of(json!({ "delivery": "0-1", "cutoff": "09:30" })).key(),
            "0-1@17:00"
        );
        // Only next day delivery has a last order time.
        let slow = of(json!({ "delivery": "3-5", "cutoff": "21:00" }));
        assert_eq!(slow.key(), "3-5");
        assert_eq!(
            slow.fulfilment()["deliveryPromise"],
            json!({ "minimumDaysToCustomer": 3, "maximumDaysToCustomer": 5 })
        );
    }
}
