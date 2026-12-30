//! `/v1/books/*`: WeldBooks for the assistants, `WeldAgent` and the MCP server
//! (`find_workspace_tools`, `tools/call`; `rust/docs/mcp-server.md`).
//!
//! The books modules own the bookkeeping rules, and `external-api` cannot
//! depend on them. So the server composes these routes beside the others, as
//! [`super::slides_v1`] does for WeldSlides: each one is a route of the
//! platform's own books API ([`super::books::api`]), run in process for the
//! member behind the call. The books' own checks apply unchanged: the
//! member's permissions, their role in the company, the validation, the
//! events and the audit log.
//!
//! [`ROUTES`] is the whole list, and it is short on purpose. Paying a bill,
//! approving one and filing a VAT return are not on it: those wait for a
//! person on the screen that shows what they approve (ADR BOOKS-019).
//!
//! Only the MCP server's in-process router has them. An API key reads the
//! books through the public API's own routes.

use axum::Router;
use axum::body::{Body, to_bytes};
use axum::extract::{Request, State};
use axum::response::{IntoResponse, Response};
use axum::routing::{MethodFilter, on};
use http::uri::{PathAndQuery, Uri};
use http::{HeaderValue, Method, header};
use serde_json::{Map, Value};
use tower::ServiceExt;
use url::form_urlencoded;
use weldsuite_db::Tenant;
use weldsuite_external_api::{ApiSession, insert_session};
use weldsuite_kit::ApiError;

use crate::server::AppState;

/// Which company a call is about, as every books tool names it.
const COMPANY: &str = "companyId";
/// The largest body a tool call sends.
const MAX_BODY_BYTES: usize = 1024 * 1024;

/// Method, path here, path under `/api`. A `{…}` segment is copied over.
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
    ROUTES
        .iter()
        .fold(Router::new(), |router, (method, path, target)| {
            let filter = MethodFilter::try_from(method.clone()).unwrap_or(MethodFilter::GET);
            router.route(
                path,
                on(filter, move |State(books): State<Router>, request| {
                    run(books, path, target, request)
                }),
            )
        })
        .with_state(books)
}

/// `target` with the `{…}` segments of `pattern` as `path` (the end of the
/// request's path) has them, still encoded.
fn target_path(pattern: &str, target: &str, path: &str) -> String {
    let offset = path
        .split('/')
        .count()
        .saturating_sub(pattern.split('/').count());
    let given: Vec<&str> = path.split('/').skip(offset).collect();
    let value = |name: &str| {
        pattern
            .split('/')
            .position(|segment| segment == name)
            .and_then(|index| given.get(index).copied())
            .unwrap_or_default()
    };
    target
        .split('/')
        .map(|segment| {
            if segment.starts_with('{') {
                value(segment)
            } else {
                segment
            }
        })
        .collect::<Vec<_>>()
        .join("/")
}

/// The query without the company, and the company.
fn split_query(query: &str) -> (String, Option<String>) {
    let mut rest = form_urlencoded::Serializer::new(String::new());
    let mut company = None;
    for (key, value) in form_urlencoded::parse(query.as_bytes()) {
        if key == COMPANY {
            company = Some(value.into_owned());
        } else {
            rest.append_pair(&key, &value);
        }
    }
    (rest.finish(), company)
}

async fn run(books: Router, pattern: &str, target: &str, request: Request) -> Response {
    // No session: the probe that asks which tools this server serves.
    let Some(session) = request.extensions().get::<ApiSession>() else {
        return ApiError::unauthorized().into_response();
    };
    if session.user_id.as_deref().is_none_or(str::is_empty) {
        return ApiError::forbidden().into_response();
    }
    match forward(pattern, target, request).await {
        Ok(request) => match books.oneshot(request).await {
            Ok(response) => readable(target, response).await,
            Err(never) => match never {},
        },
        Err(error) => error.into_response(),
    }
}

/// What a list says of each row: the fields that name it, and those shown.
/// The books' own rows carry dozens of columns, and an assistant reads the
/// first few.
struct RowShape {
    target: &'static str,
    /// The row's `name`: the first that has a value.
    name: &'static [&'static str],
    /// The number people know it by.
    number: &'static [&'static str],
    keep: &'static [&'static str],
}

const SHAPES: [RowShape; 6] = [
    RowShape {
        target: "/accounting-entities",
        name: &["name"],
        number: &[],
        keep: &["legalName", "jurisdictionCode", "baseCurrency", "isDefault"],
    },
    RowShape {
        target: "/invoices",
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
        name: &["name"],
        number: &["code"],
        keep: &["type", "currentBalance", "isActive"],
    },
    RowShape {
        target: "/tax-rates",
        name: &["name"],
        number: &[],
        keep: &["type", "rate", "isDefault"],
    },
];

fn shaped(shape: &RowShape, row: &Value) -> Value {
    let first = |keys: &[&str]| {
        keys.iter()
            .filter_map(|key| row.get(*key))
            .find(|value| value.as_str().is_some_and(|text| !text.is_empty()))
            .cloned()
    };
    let mut out = Map::new();
    let named = [
        ("id", row.get("id").cloned()),
        ("name", first(shape.name)),
        ("number", first(shape.number)),
    ];
    for (key, value) in named {
        if let Some(value) = value {
            out.insert(key.to_owned(), value);
        }
    }
    for key in shape.keep {
        if let Some(value) = row.get(*key).filter(|value| !value.is_null()) {
            out.insert((*key).to_owned(), value.clone());
        }
    }
    Value::Object(out)
}

/// A list with only what [`SHAPES`] says of its rows; anything else as it is.
async fn readable(target: &str, response: Response) -> Response {
    let Some(shape) = SHAPES.iter().find(|shape| shape.target == target) else {
        return response;
    };
    if !response.status().is_success() {
        return response;
    }
    let (mut parts, body) = response.into_parts();
    let Ok(bytes) = to_bytes(body, usize::MAX).await else {
        return ApiError::internal().into_response();
    };
    let body = match serde_json::from_slice::<Value>(&bytes) {
        Ok(mut answer) => {
            // A created invoice is one record, not a list: it stays whole.
            if let Some(rows) = answer.get_mut("data").and_then(Value::as_array_mut) {
                for row in rows {
                    *row = shaped(shape, row);
                }
            }
            Body::from(answer.to_string())
        }
        Err(_) => Body::from(bytes),
    };
    parts.headers.remove(header::CONTENT_LENGTH);
    Response::from_parts(parts, body)
}

/// The request as the platform would send it to the books API.
async fn forward(pattern: &str, target: &str, request: Request) -> Result<Request, ApiError> {
    let (mut parts, body) = request.into_parts();
    let (query, mut company) = split_query(parts.uri.query().unwrap_or_default());
    let mut path = target_path(pattern, target, parts.uri.path());
    if !query.is_empty() {
        path.push('?');
        path.push_str(&query);
    }
    let path =
        PathAndQuery::try_from(path).map_err(|_| ApiError::bad_request("Invalid request"))?;
    parts.uri = Uri::from(path);
    let body = if parts.method == Method::GET {
        Body::empty()
    } else {
        let bytes = to_bytes(body, MAX_BODY_BYTES)
            .await
            .map_err(|_| ApiError::bad_request("The request is too large"))?;
        let mut fields: Map<String, Value> = if bytes.is_empty() {
            Map::new()
        } else {
            serde_json::from_slice(&bytes)
                .map_err(|_| ApiError::bad_request("Send a JSON object"))?
        };
        if let Some(Value::String(id)) = fields.remove(COMPANY) {
            company = Some(id);
        }
        // A contact's own name is always asked for; a company's is its name.
        if target == "/accounting-contacts"
            && !fields.contains_key("fullName")
            && let Some(name) = fields.get("companyName").cloned()
        {
            fields.insert("fullName".to_owned(), name);
        }
        parts.headers.remove(header::CONTENT_LENGTH);
        Body::from(Value::Object(fields).to_string())
    };
    if let Some(company) = company.filter(|id| !id.is_empty()) {
        let value =
            HeaderValue::from_str(&company).map_err(|_| ApiError::bad_request("Invalid query"))?;
        parts.headers.insert("x-accounting-entity-id", value);
    }
    // Only who is asking goes along. The rest belongs to the path the request
    // came in on: its `{id}` would count as a second one of the books' own.
    let session = parts.extensions.remove::<ApiSession>();
    let tenant = parts.extensions.remove::<Tenant>();
    parts.extensions.clear();
    if let (Some(session), Some(tenant)) = (session, tenant) {
        insert_session(&mut parts.extensions, session, tenant);
    }
    Ok(Request::from_parts(parts, body))
}

#[cfg(test)]
mod tests {
    use http::StatusCode;

    use super::*;

    #[test]
    fn a_row_is_named_and_loses_what_nobody_reads() {
        let row = serde_json::json!({
            "id": "inv_1", "invoiceNumber": "2026-004", "contactName": "Studio Noord",
            "status": "finalized", "total": "242.00", "paidAt": null, "createdBy": "user_1",
        });
        let shape = SHAPES.iter().find(|shape| shape.target == "/invoices");
        let shown = shape.map(|shape| shaped(shape, &row));
        assert_eq!(
            shown,
            Some(serde_json::json!({
                "id": "inv_1", "name": "Studio Noord", "number": "2026-004",
                "status": "finalized", "total": "242.00",
            }))
        );
    }

    #[test]
    fn ids_are_copied_to_the_books_path() {
        assert_eq!(
            target_path(
                "/books/questions/{id}/answer",
                "/accounting-assistant/questions/{id}/answer",
                "/v1/books/questions/bt_1%2F2/answer"
            ),
            "/accounting-assistant/questions/bt_1%2F2/answer"
        );
        assert_eq!(
            target_path("/books/bills", "/bills", "/books/bills"),
            "/bills"
        );
    }

    #[test]
    fn the_company_leaves_the_query() {
        assert_eq!(
            split_query("search=a%20b&companyId=ent_1"),
            ("search=a+b".to_owned(), Some("ent_1".to_owned()))
        );
        assert_eq!(split_query(""), (String::new(), None));
    }

    #[tokio::test]
    async fn the_company_becomes_the_header_and_leaves_the_body() {
        let request = Request::post("/books/invoices")
            .body(Body::from(r#"{"companyId":"ent_1","contactId":"c"}"#))
            .expect("request");
        let sent = forward("/books/invoices", "/invoices", request)
            .await
            .expect("forwarded");
        assert_eq!(sent.uri(), "/invoices");
        assert_eq!(sent.headers()["x-accounting-entity-id"], "ent_1");
        let body = to_bytes(sent.into_body(), 1024).await.expect("body");
        assert_eq!(&body[..], br#"{"contactId":"c"}"#);
    }

    #[tokio::test]
    async fn without_a_session_nothing_runs() {
        let request = Request::get("/books/bills")
            .body(Body::empty())
            .expect("request");
        let answer = run(Router::new(), "/books/bills", "/bills", request).await;
        assert_eq!(answer.status(), StatusCode::UNAUTHORIZED);
    }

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
