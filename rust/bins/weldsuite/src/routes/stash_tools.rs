//! `/v1/stash/*`: WeldStash for the assistants ([`super::app_tools`]), run on
//! the stash module's own routes.
//!
//! They read, answer a question with what the person said, and make draft
//! purchase orders. Sending an order to a supplier, buying a label, shipping
//! and changing stock by hand are not on the list: a person does those on the
//! screen that shows them.

use axum::Router;
use http::Method;
use serde_json::{Map, Value};
use weldsuite_kit::ApiError;

use super::app_tools::{AppTools, RowShape};
use crate::server::AppState;

static TOOLS: AppTools = AppTools {
    routes: &ROUTES,
    shapes: &SHAPES,
    by_company: false,
    prepare,
};

const ASK: &str = "/stash-assistant/ask";

const ROUTES: [(Method, &str, &str); 13] = [
    (Method::GET, "/stash/to-do", "/stash-assistant/today"),
    (
        Method::GET,
        "/stash/questions",
        "/stash-assistant/questions",
    ),
    (
        Method::POST,
        "/stash/questions/{id}/answer",
        "/stash-assistant/questions/{id}/answer",
    ),
    (Method::GET, "/stash/done-for-you", "/stash-assistant/done"),
    (Method::GET, "/stash/buying", "/stash-assistant/buying"),
    (
        Method::POST,
        "/stash/buying/orders",
        "/replenishment/purchase-orders",
    ),
    (Method::GET, "/stash/stock", "/stash-assistant/stock"),
    (
        Method::GET,
        "/stash/stock/{id}",
        "/stash-assistant/stock/{id}",
    ),
    (Method::GET, "/stash/rounds", "/stash-assistant/rounds"),
    (Method::GET, "/stash/purchase-orders", "/purchase-orders"),
    (
        Method::GET,
        "/stash/purchase-orders/{id}",
        "/purchase-orders/{id}",
    ),
    (Method::GET, "/stash/suppliers", "/wms-suppliers"),
    (Method::POST, "/stash/analysis", ASK),
];

const SHAPES: [RowShape; 3] = [
    RowShape {
        target: "/stash-assistant/stock",
        id: "item.productId",
        name: &["item.name"],
        number: &["item.sku"],
        keep: &[
            "item.variantId",
            "free",
            "daysLeft",
            "state",
            "quantity",
            "date",
            "locationCodes",
        ],
    },
    RowShape {
        target: "/purchase-orders",
        id: "id",
        name: &["supplierName"],
        number: &["poNumber"],
        keep: &[
            "status",
            "total",
            "currency",
            "orderDate",
            "expectedDate",
            "supplierId",
            "warehouseId",
        ],
    },
    RowShape {
        target: "/wms-suppliers",
        id: "id",
        name: &["name"],
        number: &["code"],
        keep: &["email", "phone", "leadTimeDays", "currency", "isActive"],
    },
];

/// The routes, to merge into the MCP server's `/v1` router.
pub(super) fn routes(state: &AppState) -> Router {
    let stash = super::stash(Router::new(), state).with_state(state.clone());
    super::app_tools::routes(&TOOLS, stash)
}

fn prepare(target: &str, fields: &mut Map<String, Value>) -> Result<(), ApiError> {
    if target == ASK {
        super::app_tools::only_figures(fields)?;
    }
    // What happens from now on is the person's to set, on the screen.
    fields.remove("remember");
    fields.remove("countValue");
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn no_route_sends_ships_or_changes_stock() {
        for (method, path, target) in &ROUTES {
            for word in [
                "send", "ship", "label", "receive", "adjust", "transfer", "cancel",
            ] {
                assert!(
                    *method == Method::GET || !target.contains(word),
                    "{path} runs {target}"
                );
            }
        }
    }

    #[test]
    fn an_answer_changes_no_rule() {
        let mut fields = Map::new();
        fields.insert("how".to_owned(), "write_off".into());
        fields.insert("remember".to_owned(), true.into());
        fields.insert("countValue".to_owned(), 900.into());
        prepare("/stash-assistant/questions/{id}/answer", &mut fields).expect("allowed");
        assert_eq!(fields.keys().collect::<Vec<_>>(), ["how"]);
    }
}
