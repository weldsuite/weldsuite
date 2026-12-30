//! `/v1/commerce/*`: WeldCommerce for the assistants ([`super::app_tools`]),
//! run on the commerce module's own routes.
//!
//! They read, answer a question with what the person said, and make draft
//! products. Approving, refusing or cancelling an order, money, prices
//! shoppers see, offers and the online store wait for a person on the screen
//! that shows them.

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

const ASK: &str = "/commerce-assistant/ask";
const ANSWER: &str = "/commerce-assistant/questions/{id}/answer";
const PRODUCTS: &str = "/products";

const ROUTES: [(Method, &str, &str); 11] = [
    (Method::GET, "/commerce/to-do", "/commerce-assistant/today"),
    (
        Method::GET,
        "/commerce/orders",
        "/commerce-assistant/orders",
    ),
    (Method::GET, "/commerce/orders/{id}", "/orders/{id}"),
    (
        Method::GET,
        "/commerce/questions",
        "/commerce-assistant/questions",
    ),
    (Method::POST, "/commerce/questions/{id}/answer", ANSWER),
    (
        Method::GET,
        "/commerce/done-for-you",
        "/commerce-assistant/done",
    ),
    (
        Method::GET,
        "/commerce/products",
        "/commerce-assistant/products",
    ),
    (Method::GET, "/commerce/products/{id}", "/products/{id}"),
    (Method::POST, "/commerce/products", PRODUCTS),
    (
        Method::GET,
        "/commerce/offer-ideas",
        "/commerce-assistant/offers",
    ),
    (Method::POST, "/commerce/analysis", ASK),
];

const SHAPES: [RowShape; 2] = [
    RowShape {
        target: "/commerce-assistant/orders",
        id: "id",
        name: &["customerName"],
        number: &["orderNumber"],
        keep: &[
            "total",
            "currency",
            "createdAt",
            "waits",
            "now",
            "channelName",
        ],
    },
    RowShape {
        target: "/commerce-assistant/products",
        id: "item.productId",
        name: &["item.name"],
        number: &["item.sku"],
        keep: &[
            "status",
            "price",
            "currency",
            "margin",
            "free",
            "sold30",
            "help",
            "categoryName",
        ],
    },
];

/// The routes, to merge into the MCP server's `/v1` router.
pub(super) fn routes(state: &AppState) -> Router {
    let commerce = super::commerce(Router::new(), state).with_state(state.clone());
    super::app_tools::routes(&TOOLS, commerce)
}

/// The answers a tool may pass on. The others move money or end an order.
const ANSWERS: [&str; 4] = ["correct", "is_product", "wait", "handled"];

fn prepare(target: &str, fields: &mut Map<String, Value>) -> Result<(), ApiError> {
    match target {
        ASK => super::app_tools::only_figures(fields)?,
        ANSWER => {
            let how = fields.get("how").and_then(Value::as_str);
            if !how.is_some_and(|how| ANSWERS.contains(&how)) {
                return Err(ApiError::bad_request(
                    "A person gives this answer in WeldCommerce",
                ));
            }
        }
        // Shoppers see it once a person publishes it.
        PRODUCTS => {
            fields.insert("status".to_owned(), "draft".into());
        }
        _ => {}
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn fields(value: &Value) -> Map<String, Value> {
        value.as_object().cloned().unwrap_or_default()
    }

    #[test]
    fn a_new_product_is_a_draft() {
        let mut product = fields(&serde_json::json!({ "name": "Bowl", "status": "active" }));
        prepare(PRODUCTS, &mut product).expect("allowed");
        assert_eq!(product["status"], "draft");
    }

    #[test]
    fn money_and_ending_an_order_wait_for_a_person() {
        for how in [
            "approve",
            "reject",
            "raise_limit",
            "send_link",
            "cancel_order",
        ] {
            let mut answer = fields(&serde_json::json!({ "how": how }));
            assert!(prepare(ANSWER, &mut answer).is_err(), "{how}");
        }
        let mut answer = fields(&serde_json::json!({ "how": "wait" }));
        assert!(prepare(ANSWER, &mut answer).is_ok());
    }

    #[test]
    fn no_route_starts_an_offer_or_publishes() {
        for (method, path, target) in &ROUTES {
            for word in ["start", "publish", "refund", "approve", "pay", "discount"] {
                assert!(
                    *method == Method::GET || !target.contains(word),
                    "{path} runs {target}"
                );
            }
        }
    }
}
