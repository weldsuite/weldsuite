//! The client against recorded answers: the headers every call sends, the
//! query and bodies of the typed calls, reading Square's objects and its
//! errors.

use std::sync::{Arc, Mutex};

use serde_json::{Value, json};
use weldsuite_ports::{
    BoxFuture, DynOutboundHttp, HttpRequest, HttpResponse, OutboundHttp, PortError,
};

use super::*;

/// Records the requests and answers each with the next canned response.
struct Recorded {
    requests: Mutex<Vec<HttpRequest>>,
    answers: Mutex<Vec<Result<HttpResponse, PortError>>>,
}

impl DynOutboundHttp for Recorded {
    fn send(&self, request: HttpRequest) -> BoxFuture<'_, Result<HttpResponse, PortError>> {
        self.requests.lock().expect("lock").push(request);
        let answer = self.answers.lock().expect("lock").remove(0);
        Box::pin(std::future::ready(answer))
    }
}

fn client(answers: Vec<Result<HttpResponse, PortError>>) -> (Arc<Recorded>, Square) {
    let recorded = Arc::new(Recorded {
        requests: Mutex::default(),
        answers: Mutex::new(answers),
    });
    let http = OutboundHttp(Arc::clone(&recorded) as Arc<dyn DynOutboundHttp>);
    (
        recorded,
        Square::with_base_url(http, "https://square.test/", " token-1 "),
    )
}

#[allow(clippy::unnecessary_wraps, reason = "the fake's answers are Results")]
fn answer(status: u16, body: &Value) -> Result<HttpResponse, PortError> {
    Ok(HttpResponse::new(status, body.to_string().into_bytes()))
}

fn header<'a>(request: &'a HttpRequest, name: &str) -> Option<&'a str> {
    request
        .headers
        .iter()
        .find(|(n, _)| n.eq_ignore_ascii_case(name))
        .map(|(_, v)| v.as_str())
}

fn body(request: &HttpRequest) -> Value {
    serde_json::from_slice(request.body.as_deref().unwrap_or_default()).expect("a JSON body")
}

#[test]
fn environments() {
    assert_eq!(Environment::parse(None), Some(Environment::Production));
    assert_eq!(Environment::parse(Some(" ")), Some(Environment::Production));
    assert_eq!(
        Environment::parse(Some("Sandbox")),
        Some(Environment::Sandbox)
    );
    assert_eq!(Environment::parse(Some("staging")), None);
    assert_eq!(Environment::Sandbox.base_url(), SANDBOX_URL);
    assert_eq!(Environment::Production.as_str(), "production");
}

#[tokio::test]
async fn reads_the_merchant_with_the_token_and_version() {
    let (recorded, square) = client(vec![answer(
        200,
        &json!({ "merchant": {
            "id": "ML1", "business_name": "Fit with Sam", "country": "US",
            "currency": "USD", "status": "ACTIVE", "main_location_id": "L1"
        } }),
    )]);
    let merchant = square.merchant().await.expect("the merchant");
    assert_eq!(merchant.id, "ML1");
    assert_eq!(merchant.business_name.as_deref(), Some("Fit with Sam"));
    assert_eq!(merchant.main_location_id.as_deref(), Some("L1"));
    let requests = recorded.requests.lock().expect("lock");
    let request = &requests[0];
    assert_eq!(request.method, "GET");
    assert_eq!(request.url, "https://square.test/v2/merchants/me");
    assert_eq!(header(request, "authorization"), Some("Bearer token-1"));
    assert_eq!(header(request, "square-version"), Some(API_VERSION));
}

#[tokio::test]
async fn lists_payments_with_the_query() {
    let (recorded, square) = client(vec![answer(
        200,
        &json!({
            "payments": [{
                "id": "P1", "status": "COMPLETED", "created_at": "2026-12-01T10:00:00Z",
                "amount_money": { "amount": 5000, "currency": "USD" },
                "total_money": { "amount": 5500, "currency": "USD" },
                "refunded_money": { "amount": 500, "currency": "USD" },
                "source_type": "CARD", "customer_id": "C1",
                "buyer_email_address": "sam@example.com", "location_id": "L1",
                "receipt_url": "https://squareup.com/receipt/preview/P1"
            }, { "status": "COMPLETED" }],
            "cursor": "next-1"
        }),
    )]);
    let page = square
        .payments(&PaymentQuery {
            begin_time: Some("2026-12-01T00:00:00Z".to_owned()),
            location_id: Some("L1".to_owned()),
            limit: Some(500),
            oldest_first: true,
            ..PaymentQuery::default()
        })
        .await
        .expect("a page");
    // The payment without an id is left out.
    assert_eq!(page.items.len(), 1);
    assert_eq!(page.cursor.as_deref(), Some("next-1"));
    let payment = &page.items[0];
    assert_eq!(payment.total.as_ref().map(|m| m.amount), Some(5500));
    assert_eq!(
        payment.to_json(),
        json!({
            "id": "P1", "status": "COMPLETED", "createdAt": "2026-12-01T10:00:00Z",
            "updatedAt": null,
            "amount": { "amount": 5000, "currency": "USD" },
            "total": { "amount": 5500, "currency": "USD" },
            "refunded": { "amount": 500, "currency": "USD" },
            "sourceType": "CARD", "customerId": "C1",
            "buyerEmailAddress": "sam@example.com", "locationId": "L1",
            "orderId": null, "note": null, "receiptNumber": null,
            "receiptUrl": "https://squareup.com/receipt/preview/P1"
        })
    );
    let requests = recorded.requests.lock().expect("lock");
    assert_eq!(
        requests[0].url,
        "https://square.test/v2/payments?begin_time=2026-12-01T00%3A00%3A00Z&location_id=L1&limit=100&sort_order=ASC"
    );
}

#[tokio::test]
async fn an_empty_listing_has_no_array() {
    let (_, square) = client(vec![answer(200, &json!({}))]);
    let page = square
        .payments(&PaymentQuery::default())
        .await
        .expect("a page");
    assert_eq!(page.items, Vec::<Payment>::new());
    assert_eq!(page.cursor, None);
}

#[tokio::test]
async fn searches_customers_by_email_and_phone() {
    let (recorded, square) = client(vec![answer(
        200,
        &json!({ "customers": [{ "id": "C1", "given_name": "Sam", "email_address": "sam@example.com" }] }),
    )]);
    let page = square
        .search_customers(&CustomerSearch {
            email: Some("sam@example.com".to_owned()),
            phone: Some("5550100".to_owned()),
            limit: Some(0),
            ..CustomerSearch::default()
        })
        .await
        .expect("a page");
    assert_eq!(page.items[0].given_name.as_deref(), Some("Sam"));
    let requests = recorded.requests.lock().expect("lock");
    assert_eq!(requests[0].url, "https://square.test/v2/customers/search");
    assert_eq!(
        body(&requests[0]),
        json!({
            "query": { "filter": {
                "email_address": { "exact": "sam@example.com" },
                "phone_number": { "fuzzy": "5550100" }
            } },
            "limit": 1
        })
    );
}

#[tokio::test]
async fn creates_a_customer_once() {
    let (recorded, square) = client(vec![answer(
        200,
        &json!({ "customer": { "id": "C2", "given_name": "Sam", "reference_id": "per_1" } }),
    )]);
    let customer = square
        .create_customer(&NewCustomer {
            given_name: Some("Sam".to_owned()),
            reference_id: Some("per_1".to_owned()),
            idempotency_key: "key-1".to_owned(),
            ..NewCustomer::default()
        })
        .await
        .expect("a customer");
    assert_eq!(customer.id, "C2");
    assert_eq!(customer.to_json()["referenceId"], "per_1");
    let requests = recorded.requests.lock().expect("lock");
    assert_eq!(requests[0].method, "POST");
    assert_eq!(
        body(&requests[0]),
        json!({ "idempotency_key": "key-1", "given_name": "Sam", "reference_id": "per_1" })
    );
}

#[tokio::test]
async fn reads_square_errors() {
    let error = |code: &str, detail: &str| json!({ "errors": [{ "category": "X", "code": code, "detail": detail, "field": "email_address" }] });
    let (_, square) = client(vec![
        answer(
            401,
            &error("UNAUTHORIZED", "This request could not be authorized."),
        ),
        answer(403, &error("INSUFFICIENT_SCOPES", "Needs CUSTOMERS_WRITE")),
        answer(429, &error("RATE_LIMITED", "Slow down")),
        answer(400, &error("INVALID_EMAIL_ADDRESS", "Bad email")),
        answer(503, &error("SERVICE_UNAVAILABLE", "Down")),
        Ok(HttpResponse::new(200, b"<html>".to_vec())),
        Err(PortError::backend("connection refused")),
    ]);
    assert_eq!(square.merchant().await, Err(SquareError::Unauthorized));
    assert_eq!(
        square.merchant().await,
        Err(SquareError::Forbidden("Needs CUSTOMERS_WRITE".to_owned()))
    );
    assert_eq!(square.merchant().await, Err(SquareError::RateLimited));
    assert_eq!(
        square.merchant().await,
        Err(SquareError::Refused {
            status: 400,
            code: "INVALID_EMAIL_ADDRESS".to_owned(),
            detail: "Bad email".to_owned(),
            field: Some("email_address".to_owned()),
        })
    );
    assert!(
        matches!(square.merchant().await, Err(SquareError::Unavailable(why)) if why.contains("503"))
    );
    assert!(matches!(
        square.merchant().await,
        Err(SquareError::Unavailable(_))
    ));
    assert!(matches!(
        square.merchant().await,
        Err(SquareError::Unavailable(_))
    ));
}

#[test]
fn debug_never_shows_the_token() {
    let (_, square) = client(Vec::new());
    assert!(!format!("{square:?}").contains("token-1"));
}
