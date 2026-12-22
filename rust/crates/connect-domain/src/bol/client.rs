//! The bol Retailer API: orders and shipments on version 10, offers on
//! version 11 (version 10 of the offers goes away on 1 February 2027).
//!
//! A token lives about five minutes and must be used again until then: bol
//! blocks an address that keeps asking for new ones. So it is kept for the
//! whole process, by account, and one caller at a time fetches it.

use std::collections::HashMap;
use std::sync::{Arc, LazyLock, Mutex, PoisonError};
use std::time::{Duration, Instant};

use base64::Engine;
use serde_json::{Map, Value, json};
use sha2::{Digest, Sha256};
use weldsuite_commerce_domain::money::Cents;
use weldsuite_ports::{HttpRequest, HttpResponse, OutboundHttp};

use crate::clients::{
    Attempt, ConnectorError, Kind, classify, parse_retry_after, send, slice500, with_retries,
};
use crate::provider::Tested;

const LOGIN: &str = "https://login.bol.com/token";
const API: &str = "https://api.bol.com";
const V10: &str = "application/vnd.retailer.v10+json";
const V11: &str = "application/vnd.retailer.v11+json";
const USER_AGENT: &str = "WeldSuite-bol/1.0 (+https://weldsuite.eu)";
const UNREACHABLE: &str = "bol cannot be reached right now";
/// Orders on a page of the list.
pub const ORDERS_PER_PAGE: usize = 50;

struct Token {
    value: String,
    until: Instant,
}

type Slot = Arc<tokio::sync::Mutex<Option<Token>>>;

/// The tokens by account (a hash of its credentials).
static TOKENS: LazyLock<Mutex<HashMap<String, Slot>>> = LazyLock::new(Mutex::default);

/// Which orders a list asks for.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Listed {
    /// Still to be shipped.
    Open,
    /// Any status, changed in the last hour.
    LastHour,
    /// Any status, last changed on this day (`2026-12-22`).
    Day(String),
}

/// A seller account.
#[derive(Clone)]
pub struct Bol {
    client_id: String,
    client_secret: String,
}

impl std::fmt::Debug for Bol {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("Bol").finish_non_exhaustive()
    }
}

/// A request of [`Bol::call`].
struct Call<'a> {
    method: &'a str,
    path: String,
    media: &'static str,
    body: Option<&'a Value>,
}

/// What bol says is wrong: each violation's reason, else the detail.
fn problem(body: &[u8]) -> Option<String> {
    let body: Value = serde_json::from_slice(body).ok()?;
    let reasons: Vec<&str> = body["violations"]
        .as_array()
        .into_iter()
        .flatten()
        .filter_map(|violation| violation["reason"].as_str())
        .filter(|reason| !reason.trim().is_empty())
        .collect();
    if !reasons.is_empty() {
        return Some(reasons.join("; "));
    }
    ["detail", "title", "error_description"]
        .into_iter()
        .filter_map(|key| body[key].as_str())
        .map(str::trim)
        .find(|text| !text.is_empty())
        .map(str::to_owned)
}

fn refused(response: &HttpResponse) -> ConnectorError {
    let status = response.status;
    let said = problem(&response.body);
    let message = match (status, said) {
        (401, _) => "bol no longer accepts the client ID and secret".to_owned(),
        (_, Some(said)) => format!("bol: {said}"),
        (403, None) => "bol does not let these credentials do this".to_owned(),
        (_, None) => format!("bol request failed ({status})"),
    };
    ConnectorError {
        message: slice500(&message),
        status,
        kind: classify(status),
        body: Some(slice500(&String::from_utf8_lossy(&response.body))),
        retry_after: parse_retry_after(response.header("retry-after")),
    }
}

fn json_of(response: &HttpResponse) -> Result<Value, ConnectorError> {
    serde_json::from_slice(&response.body).map_err(|_| {
        ConnectorError::new(
            "bol sent an answer WeldSuite cannot read",
            502,
            Kind::Transient,
        )
    })
}

fn list(value: &Value, key: &str) -> Vec<Value> {
    value[key].as_array().cloned().unwrap_or_default()
}

/// A path segment or query value: bol's ids are digits, letters and dashes.
fn encoded(text: &str) -> String {
    url::form_urlencoded::byte_serialize(text.as_bytes()).collect()
}

impl Bol {
    /// The client of a connection's credentials.
    pub fn from_credentials(credentials: &Map<String, Value>) -> Result<Self, ConnectorError> {
        let text = |key: &str, label: &str| {
            credentials
                .get(key)
                .and_then(Value::as_str)
                .map(str::trim)
                .filter(|text| !text.is_empty())
                .map(str::to_owned)
                .ok_or_else(|| ConnectorError::new(format!("{label} is required"), 400, Kind::Auth))
        };
        Ok(Self {
            client_id: text("clientId", "Client ID")?,
            client_secret: text("clientSecret", "Client secret")?,
        })
    }

    /// What the connection is keyed by: the client ID, which is not a secret.
    pub fn account(&self) -> String {
        self.client_id.clone()
    }

    fn slot(&self) -> Slot {
        let key = hex::encode(Sha256::digest(
            format!("{}\n{}", self.client_id, self.client_secret).as_bytes(),
        ));
        let mut tokens = TOKENS.lock().unwrap_or_else(PoisonError::into_inner);
        Arc::clone(tokens.entry(key).or_default())
    }

    /// The account's token: the one it has while that is good, else a new
    /// one. `stale` is a token bol just refused.
    async fn token(
        &self,
        http: Option<&OutboundHttp>,
        stale: Option<&str>,
    ) -> Result<String, Attempt> {
        let slot = self.slot();
        let mut held = slot.lock().await;
        if let Some(token) = held.as_ref()
            && token.until > Instant::now()
            && stale != Some(token.value.as_str())
        {
            return Ok(token.value.clone());
        }
        *held = None;
        let basic = base64::engine::general_purpose::STANDARD
            .encode(format!("{}:{}", self.client_id, self.client_secret));
        let mut request = HttpRequest::empty("POST", LOGIN)
            .header("Authorization", format!("Basic {basic}"))
            .header("Accept", "application/json")
            .header("Content-Type", "application/x-www-form-urlencoded")
            .header("User-Agent", USER_AGENT);
        request.body = Some(b"grant_type=client_credentials".to_vec());
        let response = send(http, request).await?;
        if !response.ok() {
            // OAuth answers a wrong client with 400 or 401.
            return Err(Attempt::Api(
                if matches!(response.status, 400 | 401 | 403) {
                    ConnectorError::new(
                        "bol does not accept this client ID and secret. Check both in the bol seller dashboard",
                        401,
                        Kind::Auth,
                    )
                } else {
                    refused(&response)
                },
            ));
        }
        let body = json_of(&response).map_err(Attempt::Api)?;
        let Some(value) = body["access_token"].as_str().filter(|t| !t.is_empty()) else {
            return Err(Attempt::Api(ConnectorError::new(
                "bol sent no access token",
                502,
                Kind::Transient,
            )));
        };
        // Half a minute early, so a token does not run out on its way.
        let seconds = body["expires_in"].as_u64().unwrap_or(60);
        *held = Some(Token {
            value: value.to_owned(),
            until: Instant::now() + Duration::from_secs(seconds.saturating_sub(30)),
        });
        Ok(value.to_owned())
    }

    /// One try, with a new token when bol refuses the one it was sent.
    async fn once(
        &self,
        http: Option<&OutboundHttp>,
        call: &Call<'_>,
    ) -> Result<HttpResponse, Attempt> {
        let mut stale: Option<String> = None;
        loop {
            let token = self.token(http, stale.as_deref()).await?;
            let mut request = HttpRequest::empty(call.method, format!("{API}{}", call.path))
                .header("Authorization", format!("Bearer {token}"))
                .header("Accept", call.media)
                .header("User-Agent", USER_AGENT);
            if let Some(body) = call.body {
                request = request.header("Content-Type", call.media);
                request.body = Some(body.to_string().into_bytes());
            }
            let response = send(http, request).await?;
            if response.status == 401 && stale.is_none() {
                stale = Some(token);
                continue;
            }
            return if response.ok() {
                Ok(response)
            } else {
                Err(Attempt::Api(refused(&response)))
            };
        }
    }

    /// A call that may be repeated: reads, and writes that say what the end
    /// result is.
    async fn call(
        &self,
        http: Option<&OutboundHttp>,
        call: Call<'_>,
    ) -> Result<HttpResponse, ConnectorError> {
        with_retries(UNREACHABLE, || self.once(http, &call)).await
    }

    /// A call that must not be repeated when its answer is lost.
    async fn call_once(
        &self,
        http: Option<&OutboundHttp>,
        call: Call<'_>,
    ) -> Result<HttpResponse, ConnectorError> {
        self.once(http, &call).await.map_err(|failed| match failed {
            Attempt::Api(error) => error,
            Attempt::Network { .. } => ConnectorError::new(UNREACHABLE, 503, Kind::Transient),
        })
    }

    async fn get(
        &self,
        http: Option<&OutboundHttp>,
        path: String,
        media: &'static str,
    ) -> Result<Value, ConnectorError> {
        let response = self
            .call(
                http,
                Call {
                    method: "GET",
                    path,
                    media,
                    body: None,
                },
            )
            .await?;
        json_of(&response)
    }

    /// The connect flow's test: the credentials work and may read orders.
    pub async fn test(&self, http: Option<&OutboundHttp>) -> Result<Tested, String> {
        self.orders(http, &Listed::Open, 1)
            .await
            .map_err(|error| error.message)?;
        // bol has no call that names the account; the ID's end tells two apart.
        let tail: String = self
            .client_id
            .chars()
            .skip(self.client_id.chars().count().saturating_sub(4))
            .collect();
        Ok(Tested {
            store_url: self.account(),
            account_name: Some(format!("…{tail}")),
        })
    }

    /// A page of the orders the seller ships itself.
    pub async fn orders(
        &self,
        http: Option<&OutboundHttp>,
        listed: &Listed,
        page: u32,
    ) -> Result<Vec<Value>, ConnectorError> {
        let which = match listed {
            Listed::Open => "status=OPEN".to_owned(),
            Listed::LastHour => "status=ALL&change-interval-minute=60".to_owned(),
            Listed::Day(day) => format!("status=ALL&latest-change-date={}", encoded(day)),
        };
        let body = self
            .get(
                http,
                format!("/retailer/orders?fulfilment-method=FBR&{which}&page={page}"),
                V10,
            )
            .await?;
        Ok(list(&body, "orders"))
    }

    pub async fn order(
        &self,
        http: Option<&OutboundHttp>,
        id: &str,
    ) -> Result<Value, ConnectorError> {
        self.get(http, format!("/retailer/orders/{}", encoded(id)), V10)
            .await
    }

    /// Tell bol order items were shipped; the process bol checks it in. Sent
    /// once: a repeat of a call bol did get is a second shipment.
    pub async fn ship(
        &self,
        http: Option<&OutboundHttp>,
        shipment: &Value,
    ) -> Result<Value, ConnectorError> {
        let response = self
            .call_once(
                http,
                Call {
                    method: "POST",
                    path: "/retailer/shipments".to_owned(),
                    media: V10,
                    body: Some(shipment),
                },
            )
            .await?;
        json_of(&response)
    }

    pub async fn process(
        &self,
        http: Option<&OutboundHttp>,
        id: &str,
    ) -> Result<Value, ConnectorError> {
        self.get(http, format!("/shared/process-status/{}", encoded(id)), V10)
            .await
    }

    /// The account's offers for an EAN.
    pub async fn offers_of(
        &self,
        http: Option<&OutboundHttp>,
        ean: &str,
    ) -> Result<Vec<Value>, ConnectorError> {
        let body = self
            .get(http, format!("/retailer/offers?eans={}", encoded(ean)), V11)
            .await?;
        Ok(list(&body, "offers"))
    }

    pub async fn offer(
        &self,
        http: Option<&OutboundHttp>,
        id: &str,
    ) -> Result<Value, ConnectorError> {
        self.get(http, format!("/retailer/offers/{}", encoded(id)), V11)
            .await
    }

    /// Why an offer is not for sale, per country.
    pub async fn not_for_sale(
        &self,
        http: Option<&OutboundHttp>,
        id: &str,
    ) -> Result<Vec<Value>, ConnectorError> {
        let body = self
            .get(
                http,
                format!("/retailer/offers/{}/not-for-sale-reasons", encoded(id)),
                V11,
            )
            .await?;
        Ok(list(&body, "countries"))
    }

    /// Put an offer on bol; its id.
    pub async fn create_offer(
        &self,
        http: Option<&OutboundHttp>,
        offer: &Value,
    ) -> Result<String, ConnectorError> {
        let response = self
            .call_once(
                http,
                Call {
                    method: "POST",
                    path: "/retailer/offers".to_owned(),
                    media: V11,
                    body: Some(offer),
                },
            )
            .await?;
        json_of(&response)?["offerId"]
            .as_str()
            .filter(|id| !id.is_empty())
            .map(str::to_owned)
            .ok_or_else(|| ConnectorError::new("bol sent no offer ID", 502, Kind::Transient))
    }

    pub async fn update_offer(
        &self,
        http: Option<&OutboundHttp>,
        id: &str,
        change: &Value,
    ) -> Result<(), ConnectorError> {
        self.call(
            http,
            Call {
                method: "PATCH",
                path: format!("/retailer/offers/{}", encoded(id)),
                media: V11,
                body: Some(change),
            },
        )
        .await
        .map(|_| ())
        .map_err(|mut error| {
            // Two changes of one offer at once: the later try works.
            if error.status == 409 {
                error.kind = Kind::Transient;
            }
            error
        })
    }

    /// Take an offer off bol; one that is not there is off already.
    pub async fn delete_offer(
        &self,
        http: Option<&OutboundHttp>,
        id: &str,
    ) -> Result<(), ConnectorError> {
        let done = self
            .call(
                http,
                Call {
                    method: "DELETE",
                    path: format!("/retailer/offers/{}", encoded(id)),
                    media: V11,
                    body: None,
                },
            )
            .await;
        match done {
            Ok(_) => Ok(()),
            Err(error) if error.status == 404 => Ok(()),
            Err(error) => Err(error),
        }
    }
}

/// A price in cents as bol takes one: a number.
pub(crate) fn pricing(cents: Cents) -> Value {
    #[allow(clippy::cast_precision_loss)]
    let price = cents as f64 / 100.0;
    json!({ "bundlePrices": [{ "quantity": 1, "unitPrice": price }] })
}

#[cfg(test)]
#[allow(clippy::unwrap_used)]
mod tests {
    use super::super::fake::FakeBol;
    use super::*;

    fn client(name: &str) -> Bol {
        Bol {
            client_id: format!("client-{name}"),
            client_secret: "secret".to_owned(),
        }
    }

    #[tokio::test]
    async fn one_token_serves_every_call() {
        let fake = Arc::new(FakeBol::default());
        let http = fake.http();
        let bol = client("one-token");
        for _ in 0..3 {
            bol.orders(Some(&http), &Listed::Open, 1).await.unwrap();
        }
        assert_eq!(fake.tokens(), 1);
        let calls = fake.calls();
        assert_eq!(calls.len(), 3);
        assert_eq!(
            calls[0].1,
            "/retailer/orders?fulfilment-method=FBR&status=OPEN&page=1"
        );
    }

    #[tokio::test]
    async fn a_refused_token_is_replaced_once() {
        let fake = Arc::new(FakeBol::default());
        let http = fake.http();
        let bol = client("refused-token");
        bol.orders(Some(&http), &Listed::Open, 1).await.unwrap();
        fake.revoke();
        bol.orders(Some(&http), &Listed::LastHour, 1).await.unwrap();
        assert_eq!(fake.tokens(), 2);
    }

    #[tokio::test]
    async fn wrong_credentials_are_an_auth_error() {
        let mut fake = FakeBol::default();
        fake.reject_client = true;
        let fake = Arc::new(fake);
        let http = fake.http();
        let error = client("wrong").test(Some(&http)).await.unwrap_err();
        assert!(error.contains("does not accept"), "{error}");
        assert_eq!(fake.tokens(), 1);
        assert!(
            Bol::from_credentials(&Map::from_iter([("clientId".to_owned(), json!("x"))])).is_err()
        );
    }

    #[test]
    fn bols_reasons_are_passed_on() {
        let response = HttpResponse::new(
            400,
            json!({
                "title": "Bad request",
                "detail": "Bad request, see violations",
                "violations": [{ "name": "ean", "reason": "Unknown EAN" }],
            })
            .to_string()
            .into_bytes(),
        );
        let error = refused(&response);
        assert_eq!(error.message, "bol: Unknown EAN");
        assert_eq!(error.kind, Kind::Permanent);
    }

    #[test]
    fn a_price_is_a_number() {
        assert_eq!(pricing(1999)["bundlePrices"][0]["unitPrice"], json!(19.99));
    }
}
