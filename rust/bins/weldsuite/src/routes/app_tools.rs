//! An app's own routes as tools for the assistants, `WeldAgent` and the MCP
//! server (`rust/docs/mcp-server.md`): `/v1/<app>/…` beside the public API's
//! routes, each one a route of the platform's `/api`, run in process for the
//! member behind the call.
//!
//! An app's module owns its rules, and `external-api` cannot depend on it. So
//! the server composes these routes: WeldBooks' ([`super::books_tools`]),
//! WeldStash's ([`super::stash_tools`]) and WeldCommerce's
//! ([`super::commerce_tools`]). The app's own checks apply unchanged: the
//! member's permissions, the validation, the events and the audit log.
//!
//! Only the MCP server's in-process router has them; an API key uses the
//! public API's own routes.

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

/// Which company a call is about, as every books tool names it.
const COMPANY: &str = "companyId";
/// The largest body a tool call sends.
const MAX_BODY_BYTES: usize = 1024 * 1024;

/// An app's tool routes.
pub(super) struct AppTools {
    /// Method, path here, path under `/api`. A `{…}` segment is copied over.
    pub(super) routes: &'static [(Method, &'static str, &'static str)],
    pub(super) shapes: &'static [RowShape],
    /// `companyId` names the legal entity the call is about: it goes along as
    /// the header the books read, not as a field.
    pub(super) by_company: bool,
    /// The body of a write to `target` as the app wants it, or why a tool may
    /// not send it.
    pub(super) prepare: fn(target: &str, body: &mut Map<String, Value>) -> Result<(), ApiError>,
}

/// The routes, to merge into the MCP server's `/v1` router. `api` is the
/// app's own router.
pub(super) fn routes(tools: &'static AppTools, api: Router) -> Router {
    tools
        .routes
        .iter()
        .fold(Router::new(), |router, (method, path, target)| {
            let filter = MethodFilter::try_from(method.clone()).unwrap_or(MethodFilter::GET);
            router.route(
                path,
                on(filter, move |State(api): State<Router>, request| {
                    run(tools, api, path, target, request)
                }),
            )
        })
        .with_state(api)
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

/// An analysis by its name, and nothing else: the figures come back without a
/// second model writing about them, which the assistant does itself.
pub(super) fn only_figures(fields: &mut Map<String, Value>) -> Result<(), ApiError> {
    fields.retain(|key, _| key == "analysis" || key == "productId");
    if fields.contains_key("analysis") {
        Ok(())
    } else {
        Err(ApiError::bad_request("Name an analysis"))
    }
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

async fn run(
    tools: &AppTools,
    api: Router,
    pattern: &str,
    target: &str,
    request: Request,
) -> Response {
    // No session: the probe that asks which tools this server serves.
    let Some(session) = request.extensions().get::<ApiSession>() else {
        return ApiError::unauthorized().into_response();
    };
    if session.user_id.as_deref().is_none_or(str::is_empty) {
        return ApiError::forbidden().into_response();
    }
    match forward(tools, pattern, target, request).await {
        Ok(request) => match api.oneshot(request).await {
            Ok(response) => readable(tools.shapes, target, response).await,
            Err(never) => match never {},
        },
        Err(error) => error.into_response(),
    }
}

/// What a list says of each row: the fields that name it, and those shown.
/// The apps' own rows carry dozens of columns, and an assistant reads the
/// first few. A name with dots reaches into the row (`item.name`).
pub(super) struct RowShape {
    pub(super) target: &'static str,
    /// Where the row's id is.
    pub(super) id: &'static str,
    /// The row's `name`: the first that has a value.
    pub(super) name: &'static [&'static str],
    /// The number people know it by.
    pub(super) number: &'static [&'static str],
    pub(super) keep: &'static [&'static str],
}

/// The value at a dotted `path` of `row`.
fn at<'a>(row: &'a Value, path: &str) -> Option<&'a Value> {
    path.split('.').try_fold(row, |value, key| value.get(key))
}

fn shaped(shape: &RowShape, row: &Value) -> Value {
    let first = |keys: &[&str]| {
        keys.iter()
            .filter_map(|key| at(row, key))
            .find(|value| value.as_str().is_some_and(|text| !text.is_empty()))
            .cloned()
    };
    let mut out = Map::new();
    let named = [
        ("id", at(row, shape.id).cloned()),
        ("name", first(shape.name)),
        ("number", first(shape.number)),
    ];
    for (key, value) in named {
        if let Some(value) = value {
            out.insert(key.to_owned(), value);
        }
    }
    for key in shape.keep {
        if let Some(value) = at(row, key).filter(|value| !value.is_null()) {
            let shown = key.rsplit('.').next().unwrap_or(key);
            out.insert(shown.to_owned(), value.clone());
        }
    }
    Value::Object(out)
}

/// A list with only what `shapes` says of its rows; anything else as it is.
async fn readable(shapes: &[RowShape], target: &str, response: Response) -> Response {
    let Some(shape) = shapes.iter().find(|shape| shape.target == target) else {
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

/// The request as the platform would send it to `/api`.
async fn forward(
    tools: &AppTools,
    pattern: &str,
    target: &str,
    request: Request,
) -> Result<Request, ApiError> {
    let (mut parts, body) = request.into_parts();
    let query = parts.uri.query().unwrap_or_default();
    let (query, mut company) = if tools.by_company {
        split_query(query)
    } else {
        (query.to_owned(), None)
    };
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
        if tools.by_company
            && let Some(Value::String(id)) = fields.remove(COMPANY)
        {
            company = Some(id);
        }
        (tools.prepare)(target, &mut fields)?;
        parts.headers.remove(header::CONTENT_LENGTH);
        Body::from(Value::Object(fields).to_string())
    };
    if let Some(company) = company.filter(|id| !id.is_empty()) {
        let value =
            HeaderValue::from_str(&company).map_err(|_| ApiError::bad_request("Invalid query"))?;
        parts.headers.insert("x-accounting-entity-id", value);
    }
    // Only who is asking goes along. The rest belongs to the path the request
    // came in on: its `{id}` would count as a second one of the app's own.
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

    const TOOLS: AppTools = AppTools {
        routes: &[],
        shapes: &[RowShape {
            target: "/invoices",
            id: "id",
            name: &["contactName"],
            number: &["invoiceNumber"],
            keep: &["status", "total", "dueDate"],
        }],
        by_company: true,
        prepare: |_, _| Ok(()),
    };

    #[test]
    fn a_row_is_named_and_loses_what_nobody_reads() {
        let row = serde_json::json!({
            "id": "inv_1", "invoiceNumber": "2026-004", "contactName": "Studio Noord",
            "status": "finalized", "total": "242.00", "paidAt": null, "createdBy": "user_1",
        });
        assert_eq!(
            shaped(&TOOLS.shapes[0], &row),
            serde_json::json!({
                "id": "inv_1", "name": "Studio Noord", "number": "2026-004",
                "status": "finalized", "total": "242.00",
            })
        );
    }

    #[test]
    fn a_name_with_dots_reaches_into_the_row() {
        let shape = RowShape {
            target: "/stash-assistant/stock",
            id: "item.productId",
            name: &["item.name"],
            number: &["item.sku"],
            keep: &["free", "item.variantId"],
        };
        let row = serde_json::json!({
            "item": { "productId": "prod_1", "variantId": "var_2", "name": "Bowl", "sku": "B-1" },
            "free": 4,
        });
        assert_eq!(
            shaped(&shape, &row),
            serde_json::json!({
                "id": "prod_1", "name": "Bowl", "number": "B-1", "free": 4, "variantId": "var_2",
            })
        );
    }

    #[test]
    fn ids_are_copied_to_the_apps_path() {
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

    fn created() -> Request {
        Request::post("/books/invoices")
            .body(Body::from(r#"{"companyId":"ent_1","contactId":"c"}"#))
            .expect("request")
    }

    #[tokio::test]
    async fn the_company_becomes_the_header_and_leaves_the_body() {
        let sent = forward(&TOOLS, "/books/invoices", "/invoices", created())
            .await
            .expect("forwarded");
        assert_eq!(sent.uri(), "/invoices");
        assert_eq!(sent.headers()["x-accounting-entity-id"], "ent_1");
        let body = to_bytes(sent.into_body(), 1024).await.expect("body");
        assert_eq!(&body[..], br#"{"contactId":"c"}"#);
    }

    /// To an app without legal entities it is a field like any other.
    #[tokio::test]
    async fn elsewhere_the_company_stays_a_field() {
        let tools = AppTools {
            by_company: false,
            ..TOOLS
        };
        let sent = forward(&tools, "/books/invoices", "/invoices", created())
            .await
            .expect("forwarded");
        assert!(!sent.headers().contains_key("x-accounting-entity-id"));
        let body = to_bytes(sent.into_body(), 1024).await.expect("body");
        assert_eq!(&body[..], br#"{"companyId":"ent_1","contactId":"c"}"#);
    }

    #[tokio::test]
    async fn without_a_session_nothing_runs() {
        let request = Request::get("/books/bills")
            .body(Body::empty())
            .expect("request");
        let answer = run(&TOOLS, Router::new(), "/books/bills", "/bills", request).await;
        assert_eq!(answer.status(), StatusCode::UNAUTHORIZED);
    }
}
