//! `/v1/books/*`: WeldBooks for the assistants ([`super::app_tools`]), run on
//! the platform's own books API ([`super::books::api`]).
//!
//! [`ROUTES`] is the whole list, and it is short on purpose. Paying a bill,
//! approving one and filing a VAT return are not on it: those wait for a
//! person on the screen that shows what they approve (ADR BOOKS-019).

use axum::Router;
use http::Method;
use serde_json::{Map, Value};
use weldsuite_kit::ApiError;

use super::app_tools::{AppTools, RowShape};
use crate::server::AppState;

static TOOLS: AppTools = AppTools {
    routes: &ROUTES,
    shapes: &SHAPES,
    by_company: true,
    prepare,
};

const ROUTES: [(Method, &str, &str); 26] = [
    (Method::GET, "/books/companies", "/accounting-entities"),
    (Method::GET, "/books/to-do", "/accounting-todo/summary"),
    (Method::GET, "/books/to-do/items", "/accounting-todo"),
    (
        Method::GET,
        "/books/questions",
        "/accounting-assistant/questions",
    ),
    (
        Method::POST,
        "/books/questions/{id}/answer",
        "/accounting-assistant/questions/{id}/answer",
    ),
    (
        Method::GET,
        "/books/done-for-you",
        "/accounting-assistant/done",
    ),
    (
        Method::GET,
        "/books/reports/profit-loss",
        "/accounting-reports/profit-loss",
    ),
    (
        Method::GET,
        "/books/reports/balance-sheet",
        "/accounting-reports/balance-sheet",
    ),
    (
        Method::GET,
        "/books/reports/cash-flow",
        "/accounting-reports/cash-flow",
    ),
    (
        Method::GET,
        "/books/reports/aged-receivables",
        "/accounting-reports/aged-receivables",
    ),
    (
        Method::GET,
        "/books/reports/aged-payables",
        "/accounting-reports/aged-payables",
    ),
    (
        Method::GET,
        "/books/reports/revenue-by-customer",
        "/accounting-reports/revenue-by-customer",
    ),
    (
        Method::GET,
        "/books/reports/expense-by-category",
        "/accounting-reports/expense-by-category",
    ),
    (Method::GET, "/books/invoices", "/invoices"),
    (Method::POST, "/books/invoices", "/invoices"),
    (Method::GET, "/books/invoices/{id}", "/invoices/{id}"),
    (
        Method::POST,
        "/books/invoices/{id}/email",
        "/invoices/{id}/email",
    ),
    (Method::GET, "/books/bills", "/bills"),
    (Method::GET, "/books/bills/{id}", "/bills/{id}"),
    (Method::GET, "/books/bank-lines", "/bank-transactions"),
    (
        Method::POST,
        "/books/bank-lines/{id}/undo",
        "/bank-transactions/{id}/undo",
    ),
    (Method::GET, "/books/accounts", "/gl-accounts"),
    (Method::GET, "/books/vat-rates", "/tax-rates"),
    (Method::GET, "/books/contacts", "/accounting-contacts"),
    (Method::POST, "/books/contacts", "/accounting-contacts"),
    (Method::GET, "/books/vat-returns", "/vat-returns"),
];

/// The routes, to merge into the MCP server's `/v1` router.
pub(super) fn routes(state: &AppState) -> Router {
    let books = super::books::api(Router::new(), state).with_state(state.clone());
    super::app_tools::routes(&TOOLS, books)
}

/// A contact's own name is always asked for; a company's is its name.
#[allow(clippy::unnecessary_wraps, reason = "the shape of `AppTools::prepare`")]
fn prepare(target: &str, fields: &mut Map<String, Value>) -> Result<(), ApiError> {
    if target == "/accounting-contacts"
        && !fields.contains_key("fullName")
        && let Some(name) = fields.get("companyName").cloned()
    {
        fields.insert("fullName".to_owned(), name);
    }
    Ok(())
}

const SHAPES: [RowShape; 6] = [
    RowShape {
        target: "/accounting-entities",
        id: "id",
        name: &["name"],
        number: &[],
        keep: &["legalName", "jurisdictionCode", "baseCurrency", "isDefault"],
    },
    RowShape {
        target: "/invoices",
        id: "id",
        name: &["contactName"],
        number: &["invoiceNumber"],
        keep: &[
            "status",
            "total",
            "dueDate",
            "balanceDue",
            "currency",
            "issueDate",
            "contactId",
        ],
    },
    RowShape {
        target: "/bills",
        id: "id",
        name: &["contactName"],
        number: &["externalReference", "billNumber"],
        keep: &[
            "status",
            "total",
            "dueDate",
            "balanceDue",
            "currency",
            "issueDate",
            "contactId",
        ],
    },
    RowShape {
        target: "/bank-transactions",
        id: "id",
        name: &["counterpartyName", "merchantName", "reference"],
        number: &[],
        keep: &[
            "status",
            "amount",
            "date",
            "description",
            "currency",
            "bankAccountId",
        ],
    },
    RowShape {
        target: "/gl-accounts",
        id: "id",
        name: &["name"],
        number: &["code"],
        keep: &["type", "currentBalance", "isActive"],
    },
    RowShape {
        target: "/tax-rates",
        id: "id",
        name: &["name"],
        number: &[],
        keep: &["type", "rate", "isDefault"],
    },
];

#[cfg(test)]
mod tests {
    use super::*;

    /// Money leaves and returns are filed only from a screen (ADR BOOKS-019).
    #[test]
    fn no_route_pays_approves_or_files() {
        for (method, path, target) in &ROUTES {
            for word in ["pay", "approve", "file", "batch", "record"] {
                assert!(
                    *method == Method::GET || !target.contains(word),
                    "{path} runs {target}"
                );
            }
        }
    }
}
