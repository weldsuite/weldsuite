//! Square's API (version [`API_VERSION`]) over the [`OutboundHttp`] port:
//! what the Square connector reads and writes in a workspace's own Square
//! account (ADR INT-015). The workspace connects with an access token from
//! Square's Developer Dashboard, for production or the Sandbox; the token
//! lives encrypted in `connector_connections` and reaches this client only as
//! [`Square::new`]'s argument.
//!
//! - **Calls.** The seller ([`Square::merchant`]), its locations, payments
//!   (newest or oldest first, by creation time) and customers (search by
//!   email, phone or reference, and create). Each returns the few fields
//!   WeldSuite reads, and [`to_json`](Payment::to_json) writes them as the
//!   public API shows them (camelCase, money in minor units).
//! - **Errors.** Square answers `{ errors: [{ category, code, detail, field }] }`
//!   with a 4xx or 5xx; [`SquareError`] keeps the first error. A 401 is a
//!   token Square doesn't take (wrong, revoked, or the other environment's).
//! - **Browsers.** Square's REST API is for servers: it needs the secret
//!   token, so an app built on WeldApps reaches it only through `/v1/square`.

#[cfg(test)]
mod tests;

use serde_json::{Map, Value, json};
use url::form_urlencoded::Serializer;
use weldsuite_ports::{HttpRequest, OutboundHttp};

/// The API version every call asks for, pinned so Square's next version
/// can't change an answer under us.
pub const API_VERSION: &str = "2026-12-16";

/// Square's production API.
pub const PRODUCTION_URL: &str = "https://connect.squareup.com";

/// Square's Sandbox, for test accounts and test cards.
pub const SANDBOX_URL: &str = "https://connect.squareupsandbox.com";

/// The most results Square returns on one page (payments and customers).
pub const MAX_PAGE_SIZE: u32 = 100;

/// Which of Square's two environments a token belongs to.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Environment {
    Production,
    Sandbox,
}

impl Environment {
    /// The environment a connection stores: `production` (also when blank)
    /// or `sandbox`, case and surrounding space ignored. `None` for anything
    /// else.
    pub fn parse(raw: Option<&str>) -> Option<Self> {
        match raw
            .map(str::trim)
            .unwrap_or_default()
            .to_ascii_lowercase()
            .as_str()
        {
            "" | "production" => Some(Self::Production),
            "sandbox" => Some(Self::Sandbox),
            _ => None,
        }
    }

    pub fn as_str(self) -> &'static str {
        match self {
            Self::Production => "production",
            Self::Sandbox => "sandbox",
        }
    }

    pub fn base_url(self) -> &'static str {
        match self {
            Self::Production => PRODUCTION_URL,
            Self::Sandbox => SANDBOX_URL,
        }
    }
}

/// Why a call failed.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum SquareError {
    /// 401: Square doesn't take the token. It is wrong, expired or revoked,
    /// or it belongs to the other environment.
    Unauthorized,
    /// 403: the token lacks a permission the call needs (Square's detail).
    Forbidden(String),
    /// 429: too many requests for the seller's account.
    RateLimited,
    /// Square refused the request: its status and first error.
    Refused {
        status: u16,
        code: String,
        detail: String,
        field: Option<String>,
    },
    /// Square couldn't be reached, failed (5xx) or answered something that
    /// isn't its JSON.
    Unavailable(String),
}

impl std::fmt::Display for SquareError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            Self::Unauthorized => f.write_str("Square did not accept the access token"),
            Self::Forbidden(detail) => write!(f, "Square refused access: {detail}"),
            Self::RateLimited => f.write_str("Square is limiting requests"),
            Self::Refused {
                status,
                code,
                detail,
                ..
            } => {
                write!(f, "Square refused the request ({status} {code}): {detail}")
            }
            Self::Unavailable(why) => write!(f, "Square is unavailable: {why}"),
        }
    }
}

impl std::error::Error for SquareError {}

/// The first of Square's `errors`: its code, detail and field.
fn first_error(body: &Value) -> (String, String, Option<String>) {
    let error = &body["errors"][0];
    let text = |key: &str| error[key].as_str().unwrap_or_default().to_owned();
    let field = error["field"].as_str().map(str::to_owned);
    (text("code"), text("detail"), field)
}

/// A Money object: an amount in the currency's smallest unit.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Money {
    pub amount: i64,
    pub currency: String,
}

impl Money {
    fn from_json(value: &Value) -> Option<Self> {
        Some(Self {
            amount: value["amount"].as_i64()?,
            currency: value["currency"].as_str()?.to_owned(),
        })
    }

    pub fn to_json(&self) -> Value {
        json!({ "amount": self.amount, "currency": self.currency })
    }
}

fn text(value: &Value, key: &str) -> Option<String> {
    value[key]
        .as_str()
        .filter(|text| !text.is_empty())
        .map(str::to_owned)
}

fn money_json(money: Option<&Money>) -> Value {
    money.map_or(Value::Null, Money::to_json)
}

/// The seller the token belongs to (`GET /v2/merchants/me`).
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Merchant {
    pub id: String,
    pub business_name: Option<String>,
    /// ISO 3166-1 alpha-2.
    pub country: Option<String>,
    /// ISO 4217: the currency its payments are in.
    pub currency: Option<String>,
    pub main_location_id: Option<String>,
    /// `ACTIVE` or `INACTIVE`.
    pub status: Option<String>,
}

impl Merchant {
    fn from_json(value: &Value) -> Option<Self> {
        Some(Self {
            id: text(value, "id")?,
            business_name: text(value, "business_name"),
            country: text(value, "country"),
            currency: text(value, "currency"),
            main_location_id: text(value, "main_location_id"),
            status: text(value, "status"),
        })
    }
}

/// One of the seller's locations (`GET /v2/locations`).
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Location {
    pub id: String,
    pub name: Option<String>,
    /// `ACTIVE` or `INACTIVE`.
    pub status: Option<String>,
    pub currency: Option<String>,
    pub country: Option<String>,
}

impl Location {
    fn from_json(value: &Value) -> Option<Self> {
        Some(Self {
            id: text(value, "id")?,
            name: text(value, "name"),
            status: text(value, "status"),
            currency: text(value, "currency"),
            country: text(value, "country"),
        })
    }

    pub fn to_json(&self) -> Value {
        json!({
            "id": self.id,
            "name": self.name,
            "status": self.status,
            "currency": self.currency,
            "country": self.country,
        })
    }
}

/// A payment (`GET /v2/payments`).
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Payment {
    pub id: String,
    /// `APPROVED`, `PENDING`, `COMPLETED`, `CANCELED` or `FAILED`.
    pub status: String,
    pub created_at: Option<String>,
    pub updated_at: Option<String>,
    /// What was charged, before tips.
    pub amount: Option<Money>,
    /// What was charged, tips included.
    pub total: Option<Money>,
    /// What has been refunded of it so far.
    pub refunded: Option<Money>,
    /// `CARD`, `CASH`, `EXTERNAL`, `WALLET`, `BANK_ACCOUNT`, …
    pub source_type: Option<String>,
    pub customer_id: Option<String>,
    pub buyer_email_address: Option<String>,
    pub location_id: Option<String>,
    pub order_id: Option<String>,
    pub note: Option<String>,
    pub receipt_number: Option<String>,
    pub receipt_url: Option<String>,
}

impl Payment {
    fn from_json(value: &Value) -> Option<Self> {
        Some(Self {
            id: text(value, "id")?,
            status: text(value, "status").unwrap_or_default(),
            created_at: text(value, "created_at"),
            updated_at: text(value, "updated_at"),
            amount: Money::from_json(&value["amount_money"]),
            total: Money::from_json(&value["total_money"]),
            refunded: Money::from_json(&value["refunded_money"]),
            source_type: text(value, "source_type"),
            customer_id: text(value, "customer_id"),
            buyer_email_address: text(value, "buyer_email_address"),
            location_id: text(value, "location_id"),
            order_id: text(value, "order_id"),
            note: text(value, "note"),
            receipt_number: text(value, "receipt_number"),
            receipt_url: text(value, "receipt_url"),
        })
    }

    pub fn to_json(&self) -> Value {
        json!({
            "id": self.id,
            "status": self.status,
            "createdAt": self.created_at,
            "updatedAt": self.updated_at,
            "amount": money_json(self.amount.as_ref()),
            "total": money_json(self.total.as_ref()),
            "refunded": money_json(self.refunded.as_ref()),
            "sourceType": self.source_type,
            "customerId": self.customer_id,
            "buyerEmailAddress": self.buyer_email_address,
            "locationId": self.location_id,
            "orderId": self.order_id,
            "note": self.note,
            "receiptNumber": self.receipt_number,
            "receiptUrl": self.receipt_url,
        })
    }
}

/// A customer in the seller's customer directory.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Customer {
    pub id: String,
    pub given_name: Option<String>,
    pub family_name: Option<String>,
    pub company_name: Option<String>,
    pub email_address: Option<String>,
    pub phone_number: Option<String>,
    /// The seller's own reference: WeldSuite writes the person's id.
    pub reference_id: Option<String>,
    pub created_at: Option<String>,
}

impl Customer {
    fn from_json(value: &Value) -> Option<Self> {
        Some(Self {
            id: text(value, "id")?,
            given_name: text(value, "given_name"),
            family_name: text(value, "family_name"),
            company_name: text(value, "company_name"),
            email_address: text(value, "email_address"),
            phone_number: text(value, "phone_number"),
            reference_id: text(value, "reference_id"),
            created_at: text(value, "created_at"),
        })
    }

    pub fn to_json(&self) -> Value {
        json!({
            "id": self.id,
            "givenName": self.given_name,
            "familyName": self.family_name,
            "companyName": self.company_name,
            "emailAddress": self.email_address,
            "phoneNumber": self.phone_number,
            "referenceId": self.reference_id,
            "createdAt": self.created_at,
        })
    }
}

/// One page of a listing: its items and the cursor of the next page, if any.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Page<T> {
    pub items: Vec<T>,
    pub cursor: Option<String>,
}

/// What [`Square::payments`] lists. Unset times are Square's defaults: from
/// a year ago until now.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct PaymentQuery {
    /// RFC 3339, inclusive, on `created_at`.
    pub begin_time: Option<String>,
    /// RFC 3339, on `created_at`.
    pub end_time: Option<String>,
    /// Square's default is the seller's main location.
    pub location_id: Option<String>,
    pub cursor: Option<String>,
    /// 1 to [`MAX_PAGE_SIZE`].
    pub limit: Option<u32>,
    /// Oldest first; newest first otherwise (Square's default).
    pub oldest_first: bool,
}

impl PaymentQuery {
    /// `GET /v2/payments` with this query. Built before any request is sent:
    /// the encoder is not `Send`, so it must not live across an `.await`.
    fn path(&self) -> String {
        let mut params = Serializer::new(String::new());
        if let Some(begin) = &self.begin_time {
            params.append_pair("begin_time", begin);
        }
        if let Some(end) = &self.end_time {
            params.append_pair("end_time", end);
        }
        if let Some(location) = &self.location_id {
            params.append_pair("location_id", location);
        }
        if let Some(cursor) = &self.cursor {
            params.append_pair("cursor", cursor);
        }
        if let Some(limit) = self.limit {
            params.append_pair("limit", &limit.clamp(1, MAX_PAGE_SIZE).to_string());
        }
        params.append_pair("sort_order", if self.oldest_first { "ASC" } else { "DESC" });
        format!("/v2/payments?{}", params.finish())
    }
}

/// What [`Square::search_customers`] matches; the filters that are set must
/// all match.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct CustomerSearch {
    /// Exactly this email address.
    pub email: Option<String>,
    /// A phone number containing these digits (Square's fuzzy match).
    pub phone: Option<String>,
    /// Exactly this reference id.
    pub reference_id: Option<String>,
    pub cursor: Option<String>,
    /// 1 to [`MAX_PAGE_SIZE`].
    pub limit: Option<u32>,
}

impl CustomerSearch {
    fn body(&self) -> Value {
        let mut filter = Map::new();
        if let Some(email) = &self.email {
            filter.insert("email_address".to_owned(), json!({ "exact": email }));
        }
        if let Some(phone) = &self.phone {
            filter.insert("phone_number".to_owned(), json!({ "fuzzy": phone }));
        }
        if let Some(reference) = &self.reference_id {
            filter.insert("reference_id".to_owned(), json!({ "exact": reference }));
        }
        let mut body = Map::new();
        if !filter.is_empty() {
            body.insert("query".to_owned(), json!({ "filter": filter }));
        }
        if let Some(cursor) = &self.cursor {
            body.insert("cursor".to_owned(), json!(cursor));
        }
        if let Some(limit) = self.limit {
            body.insert("limit".to_owned(), json!(limit.clamp(1, MAX_PAGE_SIZE)));
        }
        Value::Object(body)
    }
}

/// A customer to create. Square needs at least one of the names, the email
/// address or the phone number.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct NewCustomer {
    pub given_name: Option<String>,
    pub family_name: Option<String>,
    pub company_name: Option<String>,
    pub email_address: Option<String>,
    pub phone_number: Option<String>,
    pub reference_id: Option<String>,
    pub note: Option<String>,
    /// Makes a retried request create the customer once (Square keeps it for
    /// a while; at most 45 characters).
    pub idempotency_key: String,
}

impl NewCustomer {
    fn body(&self) -> Value {
        let mut body = Map::new();
        body.insert("idempotency_key".to_owned(), json!(self.idempotency_key));
        for (key, value) in [
            ("given_name", &self.given_name),
            ("family_name", &self.family_name),
            ("company_name", &self.company_name),
            ("email_address", &self.email_address),
            ("phone_number", &self.phone_number),
            ("reference_id", &self.reference_id),
            ("note", &self.note),
        ] {
            if let Some(value) = value {
                body.insert(key.to_owned(), json!(value));
            }
        }
        Value::Object(body)
    }
}

/// A client for one seller's account.
#[derive(Clone)]
pub struct Square {
    http: OutboundHttp,
    base_url: String,
    token: String,
}

impl std::fmt::Debug for Square {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        // Never the token.
        f.debug_struct("Square")
            .field("base_url", &self.base_url)
            .finish_non_exhaustive()
    }
}

impl Square {
    pub fn new(http: OutboundHttp, environment: Environment, token: &str) -> Self {
        Self::with_base_url(http, environment.base_url(), token)
    }

    /// A client against another base URL (tests).
    pub fn with_base_url(http: OutboundHttp, base_url: &str, token: &str) -> Self {
        Self {
            http,
            base_url: base_url.trim_end_matches('/').to_owned(),
            token: token.trim().to_owned(),
        }
    }

    /// Sends one call and reads Square's JSON answer.
    async fn call(
        &self,
        method: &str,
        path: &str,
        body: Option<&Value>,
    ) -> Result<Value, SquareError> {
        let url = format!("{}{path}", self.base_url);
        let request = match body {
            Some(body) => HttpRequest::json(method, url, body),
            None => HttpRequest::empty(method, url),
        }
        .header("authorization", format!("Bearer {}", self.token))
        .header("square-version", API_VERSION)
        .header("accept", "application/json");
        let response = self
            .http
            .send(request)
            .await
            .map_err(|error| SquareError::Unavailable(error.to_string()))?;
        let parsed: Option<Value> = serde_json::from_slice(&response.body).ok();
        if response.ok() {
            return parsed
                .filter(Value::is_object)
                .ok_or_else(|| SquareError::Unavailable("the answer is not JSON".to_owned()));
        }
        let (code, detail, field) = parsed.as_ref().map(first_error).unwrap_or_default();
        Err(match response.status {
            401 => SquareError::Unauthorized,
            403 => SquareError::Forbidden(detail),
            429 => SquareError::RateLimited,
            status if status >= 500 => {
                SquareError::Unavailable(format!("HTTP {status} {code}").trim().to_owned())
            }
            status => SquareError::Refused {
                status,
                code,
                detail,
                field,
            },
        })
    }

    /// The seller the token belongs to: what a connection is named after.
    pub async fn merchant(&self) -> Result<Merchant, SquareError> {
        let body = self.call("GET", "/v2/merchants/me", None).await?;
        Merchant::from_json(&body["merchant"])
            .ok_or_else(|| SquareError::Unavailable("no merchant in the answer".to_owned()))
    }

    /// The seller's locations.
    pub async fn locations(&self) -> Result<Vec<Location>, SquareError> {
        let body = self.call("GET", "/v2/locations", None).await?;
        Ok(list(&body["locations"], Location::from_json))
    }

    /// One page of payments, by creation time.
    pub async fn payments(&self, query: &PaymentQuery) -> Result<Page<Payment>, SquareError> {
        let path = query.path();
        let body = self.call("GET", &path, None).await?;
        Ok(Page {
            items: list(&body["payments"], Payment::from_json),
            cursor: text(&body, "cursor"),
        })
    }

    /// One page of the customers that match `search`.
    pub async fn search_customers(
        &self,
        search: &CustomerSearch,
    ) -> Result<Page<Customer>, SquareError> {
        let body = self
            .call("POST", "/v2/customers/search", Some(&search.body()))
            .await?;
        Ok(Page {
            items: list(&body["customers"], Customer::from_json),
            cursor: text(&body, "cursor"),
        })
    }

    /// Creates a customer in the seller's directory.
    pub async fn create_customer(&self, customer: &NewCustomer) -> Result<Customer, SquareError> {
        let body = self
            .call("POST", "/v2/customers", Some(&customer.body()))
            .await?;
        Customer::from_json(&body["customer"])
            .ok_or_else(|| SquareError::Unavailable("no customer in the answer".to_owned()))
    }
}

/// The readable items of an array (an absent array is an empty list: Square
/// leaves it out when nothing matches).
fn list<T>(value: &Value, read: impl Fn(&Value) -> Option<T>) -> Vec<T> {
    value
        .as_array()
        .map(|items| items.iter().filter_map(read).collect())
        .unwrap_or_default()
}
