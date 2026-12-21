//! `/v1/square`: the workspace's Square account, through the Square
//! connector (ADR INT-015). A member who may manage integrations connects
//! Square under Settings → Integrations with an access token; these routes
//! call Square with it, so an installed app (a coaching app marking clients
//! paid) or an API key reads the seller's payments and customers without ever
//! holding the token.
//!
//! - `GET /v1/square/connection`: whether Square is connected, and to which
//!   seller (read live from Square).
//! - `GET /v1/square/locations`: the seller's locations.
//! - `GET /v1/square/payments`: one page of payments by creation time
//!   (`beginTime`, `endTime`, `locationId`, `sortOrder`, `cursor`, `limit`).
//! - `GET /v1/square/customers`: customers by exact `email`, by `phone`
//!   digits or by exact `referenceId`.
//! - `POST /v1/square/customers`: creates a customer (entity event
//!   `connector_customer.created`).
//!
//! Scopes `square:read` and `square:write`; a member's key or an app acting
//! for a member also needs the member's `integrations` permission. Square
//! is outside the EU, so on the EU edition every route but `connection`
//! answers 403 `OUTSIDE_EU_SERVICE_OFF` until the workspace switches Square
//! on. A token Square refuses marks the connection `auth_error`.

use axum::Router;
use axum::body::Bytes;
use axum::extract::{RawQuery, State};
use axum::response::IntoResponse;
use axum::routing::get;
use http::{HeaderMap, StatusCode};
use sea_orm::sea_query::Expr;
use sea_orm::sea_query::NullOrdering;
use sea_orm::{ColumnTrait, EntityTrait, Order, QueryFilter, QueryOrder};
use serde_json::{Map, Value, json};
use weldsuite_catalogs::entity_events::{
    CONNECTOR_CONNECTION_AUTH_ERROR, CONNECTOR_CUSTOMER_CREATED,
};
use weldsuite_db::{Keyring, orm};
use weldsuite_kit::ApiError;
use weldsuite_kit::Pagination;
use weldsuite_kit::validation::{Format, Issues, Presence, Text, json_body, query_values};
use weldsuite_outside_eu::ServiceId;
use weldsuite_ports::OutboundHttp;
use weldsuite_schema::tenant::connector_connections as connections;
use weldsuite_square::{
    CustomerSearch, Environment, MAX_PAGE_SIZE, NewCustomer, PaymentQuery, Square, SquareError,
};

use crate::ExternalApiState;
use crate::crud::{Answer, Caller, Fail, created, now, ok};
use crate::simple::scoped;

type S = State<ExternalApiState>;

/// The connector's provider code (`weldsuite_connect_domain::square`).
const PROVIDER: &str = "square";

/// Square's routes.
pub(crate) fn routes(router: Router<ExternalApiState>) -> Router<ExternalApiState> {
    router
        .route("/square/connection", scoped(get(connection), "square:read"))
        .route("/square/locations", scoped(get(locations), "square:read"))
        .route("/square/payments", scoped(get(payments), "square:read"))
        .route(
            "/square/customers",
            scoped(get(search_customers), "square:read")
                .merge(scoped(axum::routing::post(create_customer), "square:write")),
        )
}

// ── the connection ──────────────────────────────────────────────────────────

/// The workspace's Square connection: its row id, the seller and a client.
struct Connected {
    id: String,
    status: String,
    environment: Environment,
    merchant_id: Option<String>,
    square: Square,
}

/// A stored credential opened with the keyring (as it is when it was stored
/// without a key, or the keyring can't open it).
fn open(value: &str, keyring: &Keyring) -> String {
    weldsuite_db::decrypt_field(value, keyring).unwrap_or_else(|_| value.to_owned())
}

fn not_connected() -> ApiError {
    ApiError::new(
        StatusCode::CONFLICT,
        "SQUARE_NOT_CONNECTED",
        "Square is not connected. A workspace admin can connect it under Settings → Integrations → Square",
    )
}

fn no_http() -> ApiError {
    ApiError::new(
        StatusCode::SERVICE_UNAVAILABLE,
        "SQUARE_UNAVAILABLE",
        "Square cannot be reached from this server",
    )
}

/// The live Square connection the calls use: the one connected last, unless
/// paused. `None` when there is none.
async fn find_connection(
    state: &ExternalApiState,
    caller: &Caller,
) -> Result<Option<Connected>, Fail> {
    let row = connections::Entity::find()
        .filter(connections::Column::Provider.eq(PROVIDER))
        .filter(connections::Column::DeletedAt.is_null())
        .filter(connections::Column::Status.is_not_in(["paused", "pending"]))
        .order_by_with_nulls(
            connections::Column::ConnectedAt,
            Order::Desc,
            NullOrdering::Last,
        )
        .order_by_desc(connections::Column::CreatedAt)
        .one(&orm(&caller.db))
        .await?;
    let Some(row) = row else {
        return Ok(None);
    };
    let keyring = state.workspaces.keyring();
    let credential = |key: &str| {
        row.credentials
            .as_ref()
            .and_then(|c| c.get(key))
            .and_then(Value::as_str)
            .map(|value| open(value, keyring))
    };
    let Some(token) = credential("accessToken").filter(|t| !t.trim().is_empty()) else {
        return Ok(None);
    };
    let environment =
        Environment::parse(credential("environment").as_deref()).unwrap_or(Environment::Production);
    let http: &OutboundHttp = state.http.as_ref().ok_or_else(no_http)?;
    Ok(Some(Connected {
        id: row.id.clone(),
        status: row.status.clone(),
        environment,
        merchant_id: row.external_account_id.clone(),
        square: Square::new(http.clone(), environment, &token),
    }))
}

/// The connection, after the outside-EU switch: 409 without one.
async fn require_connection(state: &ExternalApiState, caller: &Caller) -> Result<Connected, Fail> {
    weldsuite_outside_eu::require(&caller.db, ServiceId::Square)
        .await
        .map_err(|error| error.to_api_error())?;
    find_connection(state, caller)
        .await?
        .ok_or_else(|| not_connected().into())
}

/// Marks the connection `auth_error` the first time Square refuses its
/// token, so Settings shows it, and publishes the event once.
async fn mark_auth_error(state: &ExternalApiState, caller: &Caller, connected: &Connected) {
    if connected.status == "auth_error" {
        return;
    }
    let stamp = weldsuite_db::utc_now();
    let updated = connections::Entity::update_many()
        .col_expr(connections::Column::Status, Expr::value("auth_error"))
        .col_expr(
            connections::Column::LastError,
            Expr::value("Square did not accept the access token"),
        )
        .col_expr(connections::Column::LastErrorAt, Expr::value(stamp))
        .col_expr(connections::Column::UpdatedAt, Expr::value(stamp))
        .filter(connections::Column::Id.eq(connected.id.as_str()))
        .filter(connections::Column::Status.ne("auth_error"))
        .exec(&orm(&caller.db))
        .await;
    match updated {
        Ok(result) if result.rows_affected > 0 => caller.publish(
            &state.events,
            CONNECTOR_CONNECTION_AUTH_ERROR,
            &connected.id,
            json!({ "id": connected.id, "provider": PROVIDER, "status": "auth_error" }),
        ),
        Ok(_) => {}
        Err(error) => {
            tracing::warn!(%error, "external-api/square: could not mark the connection auth_error");
        }
    }
}

/// Square's failure as the API's error.
fn square_error(error: &SquareError) -> ApiError {
    match error {
        SquareError::Unauthorized => ApiError::new(
            StatusCode::BAD_GATEWAY,
            "SQUARE_UNAUTHORIZED",
            "Square did not accept the workspace's access token. Connect Square again under Settings → Integrations → Square",
        ),
        SquareError::Forbidden(detail) => ApiError::new(
            StatusCode::BAD_GATEWAY,
            "SQUARE_FORBIDDEN",
            "The Square access token does not allow this request",
        )
        .with_details(json!({ "detail": detail })),
        SquareError::RateLimited => ApiError::new(
            StatusCode::TOO_MANY_REQUESTS,
            "SQUARE_RATE_LIMITED",
            "Square is limiting requests. Try again in a minute",
        ),
        SquareError::Refused {
            status,
            code,
            detail,
            field,
        } => ApiError::new(
            StatusCode::BAD_REQUEST,
            "SQUARE_REFUSED",
            "Square refused the request",
        )
        .with_details(json!({
            "status": status,
            "code": code,
            "detail": detail,
            "field": field,
        })),
        SquareError::Unavailable(why) => {
            tracing::warn!(why, "external-api/square: Square is unavailable");
            ApiError::new(
                StatusCode::BAD_GATEWAY,
                "SQUARE_UNAVAILABLE",
                "Square could not be reached. Try again later",
            )
        }
    }
}

/// A Square call's result: a refused token also marks the connection.
async fn answer_of<T>(
    state: &ExternalApiState,
    caller: &Caller,
    connected: &Connected,
    result: Result<T, SquareError>,
) -> Result<T, Fail> {
    match result {
        Ok(value) => Ok(value),
        Err(error) => {
            if matches!(error, SquareError::Unauthorized) {
                mark_auth_error(state, caller, connected).await;
            }
            Err(square_error(&error).into())
        }
    }
}

/// The validation failure as an answer.
fn invalid(issues: Issues) -> Result<(), Fail> {
    issues.finish().map_err(|bad| Fail(bad.into_response()))
}

fn optional_text(
    issues: &mut Issues,
    fields: &Map<String, Value>,
    key: &str,
    max: usize,
) -> Option<String> {
    issues
        .text_with(
            fields,
            key,
            Presence::Optional,
            Text::trimmed(Some(1), Some(max)),
        )
        .into_option()
}

/// A time with its offset (RFC 3339), as Square filters on it.
fn time(issues: &mut Issues, fields: &Map<String, Value>, key: &str) -> Option<String> {
    issues
        .text_with(
            fields,
            key,
            Presence::Optional,
            Text {
                format: Some(Format::DatetimeOffset),
                ..Text::length(None, None)
            },
        )
        .into_option()
}

/// `limit`: 1 to 100 (Square's page size).
fn limit(issues: &mut Issues, fields: &Map<String, Value>) -> Option<u32> {
    let raw = fields.get("limit").and_then(Value::as_str)?;
    match raw.trim().parse::<u32>() {
        Ok(limit) if (1..=MAX_PAGE_SIZE).contains(&limit) => Some(limit),
        _ => {
            issues.custom("limit", "Expected a whole number from 1 to 100");
            None
        }
    }
}

/// A page's `pagination`: Square doesn't count, so `totalCount` is what this
/// page holds.
fn pagination(count: usize, cursor: Option<String>) -> Value {
    json!(Pagination::new(count as u64, cursor.is_some(), cursor))
}

// ── routes ──────────────────────────────────────────────────────────────────

/// `GET /v1/square/connection`.
async fn connection(State(state): S, caller: Caller) -> Answer {
    let Some(connected) = find_connection(&state, &caller).await? else {
        return ok(json!({ "connected": false }));
    };
    // Whether the workspace may call Square at all decides what is read.
    if let Err(error) = weldsuite_outside_eu::require(&caller.db, ServiceId::Square).await {
        let error = error.to_api_error();
        return ok(json!({
            "connected": true,
            "connectionId": connected.id,
            "environment": connected.environment.as_str(),
            "merchantId": connected.merchant_id,
            "status": "outside_eu_off",
            "error": { "code": error.code(), "message": error.message() },
        }));
    }
    let merchant = answer_of(
        &state,
        &caller,
        &connected,
        connected.square.merchant().await,
    )
    .await?;
    ok(json!({
        "connected": true,
        "connectionId": connected.id,
        "environment": connected.environment.as_str(),
        "merchantId": merchant.id,
        "businessName": merchant.business_name,
        "country": merchant.country,
        "currency": merchant.currency,
        "mainLocationId": merchant.main_location_id,
        "status": "active",
    }))
}

/// `GET /v1/square/locations`.
async fn locations(State(state): S, caller: Caller) -> Answer {
    let connected = require_connection(&state, &caller).await?;
    let locations = answer_of(
        &state,
        &caller,
        &connected,
        connected.square.locations().await,
    )
    .await?;
    ok(Value::Array(
        locations
            .iter()
            .map(weldsuite_square::Location::to_json)
            .collect(),
    ))
}

/// `GET /v1/square/payments`.
async fn payments(State(state): S, caller: Caller, RawQuery(raw): RawQuery) -> Answer {
    let fields = query_values(raw.as_deref());
    let mut issues = Issues::default();
    let begin_time = time(&mut issues, &fields, "beginTime");
    let end_time = time(&mut issues, &fields, "endTime");
    let location_id = optional_text(&mut issues, &fields, "locationId", 64);
    let cursor = optional_text(&mut issues, &fields, "cursor", 2048);
    let limit = limit(&mut issues, &fields);
    let oldest_first = match fields.get("sortOrder").and_then(Value::as_str) {
        None | Some("desc") => false,
        Some("asc") => true,
        Some(_) => {
            issues.custom("sortOrder", "Expected asc or desc");
            false
        }
    };
    invalid(issues)?;
    let connected = require_connection(&state, &caller).await?;
    let query = PaymentQuery {
        begin_time,
        end_time,
        location_id,
        cursor,
        limit,
        oldest_first,
    };
    let page = answer_of(
        &state,
        &caller,
        &connected,
        connected.square.payments(&query).await,
    )
    .await?;
    let data: Vec<Value> = page
        .items
        .iter()
        .map(weldsuite_square::Payment::to_json)
        .collect();
    Ok(axum::Json(json!({
        "data": data,
        "pagination": pagination(page.items.len(), page.cursor),
    }))
    .into_response())
}

/// `GET /v1/square/customers`.
async fn search_customers(State(state): S, caller: Caller, RawQuery(raw): RawQuery) -> Answer {
    let fields = query_values(raw.as_deref());
    let mut issues = Issues::default();
    let email = optional_text(&mut issues, &fields, "email", 254);
    let phone = optional_text(&mut issues, &fields, "phone", 32).map(|phone| {
        phone
            .chars()
            .filter(char::is_ascii_digit)
            .collect::<String>()
    });
    let reference_id = optional_text(&mut issues, &fields, "referenceId", 255);
    let cursor = optional_text(&mut issues, &fields, "cursor", 2048);
    let limit = limit(&mut issues, &fields);
    if phone.as_deref() == Some("") {
        issues.custom("phone", "Expected a phone number with digits");
    }
    if email.is_none() && phone.is_none() && reference_id.is_none() {
        issues.custom(
            "email",
            "Give an email, a phone number or a reference id to search by",
        );
    }
    invalid(issues)?;
    let connected = require_connection(&state, &caller).await?;
    let search = CustomerSearch {
        email,
        phone,
        reference_id,
        cursor,
        limit,
    };
    let page = answer_of(
        &state,
        &caller,
        &connected,
        connected.square.search_customers(&search).await,
    )
    .await?;
    let data: Vec<Value> = page
        .items
        .iter()
        .map(weldsuite_square::Customer::to_json)
        .collect();
    Ok(axum::Json(json!({
        "data": data,
        "pagination": pagination(page.items.len(), page.cursor),
    }))
    .into_response())
}

/// `POST /v1/square/customers`.
async fn create_customer(
    State(state): S,
    caller: Caller,
    headers: HeaderMap,
    body: Bytes,
) -> Answer {
    let content_type = headers
        .get(http::header::CONTENT_TYPE)
        .and_then(|value| value.to_str().ok());
    let value = json_body(content_type, &body).map_err(|bad| Fail(bad.into_response()))?;
    let mut issues = Issues::default();
    let Some(fields) = issues.object(&value).cloned() else {
        invalid(issues)?;
        return Err(ApiError::bad_request("Invalid request body").into());
    };
    let given_name = optional_text(&mut issues, &fields, "givenName", 300);
    let family_name = optional_text(&mut issues, &fields, "familyName", 300);
    let company_name = optional_text(&mut issues, &fields, "companyName", 500);
    let email_address = issues
        .text_with(
            &fields,
            "emailAddress",
            Presence::Optional,
            Text {
                trim: true,
                format: Some(Format::Email),
                ..Text::length(None, Some(254))
            },
        )
        .into_option();
    let phone_number = optional_text(&mut issues, &fields, "phoneNumber", 32);
    let reference_id = optional_text(&mut issues, &fields, "referenceId", 255);
    let note = optional_text(&mut issues, &fields, "note", 2000);
    if [
        &given_name,
        &family_name,
        &company_name,
        &email_address,
        &phone_number,
    ]
    .iter()
    .all(|field| field.is_none())
    {
        issues.custom(
            "givenName",
            "Give a name, a company name, an email address or a phone number",
        );
    }
    invalid(issues)?;
    let connected = require_connection(&state, &caller).await?;
    let new = NewCustomer {
        given_name,
        family_name,
        company_name,
        email_address,
        phone_number,
        reference_id,
        note,
        idempotency_key: weldsuite_kit::id::generate_id("sqc"),
    };
    let customer = answer_of(
        &state,
        &caller,
        &connected,
        connected.square.create_customer(&new).await,
    )
    .await?;
    caller.publish(
        &state.events,
        CONNECTOR_CUSTOMER_CREATED,
        &customer.id,
        json!({
            "provider": PROVIDER,
            "connectionId": connected.id,
            "customerId": customer.id,
            "referenceId": customer.reference_id,
            "createdAt": now(),
        }),
    );
    created(customer.to_json())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn square_errors_answer_the_house_shape() {
        let error = square_error(&SquareError::Unauthorized);
        assert_eq!(error.status(), StatusCode::BAD_GATEWAY);
        assert_eq!(error.code(), "SQUARE_UNAUTHORIZED");
        let refused = square_error(&SquareError::Refused {
            status: 400,
            code: "INVALID_EMAIL_ADDRESS".to_owned(),
            detail: "Bad email".to_owned(),
            field: Some("email_address".to_owned()),
        });
        assert_eq!(refused.status(), StatusCode::BAD_REQUEST);
        assert_eq!(refused.code(), "SQUARE_REFUSED");
        assert_eq!(
            square_error(&SquareError::RateLimited).status(),
            StatusCode::TOO_MANY_REQUESTS
        );
        assert_eq!(
            square_error(&SquareError::Unavailable("x".to_owned())).code(),
            "SQUARE_UNAVAILABLE"
        );
    }

    #[test]
    fn limits_and_pages() {
        let mut issues = Issues::default();
        let fields = query_values(Some("limit=25"));
        assert_eq!(limit(&mut issues, &fields), Some(25));
        let fields = query_values(Some("limit=0"));
        assert_eq!(limit(&mut issues, &fields), None);
        assert!(issues.finish().is_err());
        assert_eq!(
            pagination(2, Some("c1".to_owned())),
            json!({ "totalCount": 2, "hasMore": true, "cursor": "c1" })
        );
        assert_eq!(
            pagination(0, None),
            json!({ "totalCount": 0, "hasMore": false, "cursor": null })
        );
    }

    #[test]
    fn an_unsealed_credential_reads_as_stored() {
        let keyring = Keyring { v1: None, v2: None };
        assert_eq!(open("EAAA-plain", &keyring), "EAAA-plain");
    }
}
