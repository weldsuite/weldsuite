//! `/internal/host`: WeldHost's staff API for the admin console, server to
//! server. Not behind a session: the console sends the server's
//! `OUTBOUND_ADMIN_SECRET` as `x-admin-secret` and the acting admin as
//! `x-admin-email` ([`weldsuite_kit::staff_api`]).
//!
//! - `GET /registrar-prices`: Realtime Register's price list for WeldSuite's
//!   account, in euros, for the console's Domain Pricing page, which writes
//!   the master `domain_pricing` catalogue from it. `{ data: { currency,
//!   ote, prices: [{ tld, currency, registration, renewal, transfer }] } }`,
//!   prices in cents (`renewal` and `transfer` `null` when the list has
//!   none). 503 `SERVICE_UNAVAILABLE` without the registrar's settings, 502
//!   `REGISTRAR_UNAVAILABLE` when it doesn't answer. Only the server holds the
//!   registrar's key, so the console reads the list through here.

use axum::Router;
use axum::extract::State;
use axum::response::{IntoResponse, Response};
use axum::routing::get;
use http::{HeaderMap, StatusCode};
use serde_json::{Value, json};
use weldsuite_kit::Data;
use weldsuite_kit::staff_api::acting_admin;

use crate::registrar::{RealtimeRegistrar, WholesalePrice};
use crate::{HostState, Providers, env_value, error_response};

/// The currency WeldHost sells domains in (plan billing's), so the one the
/// price list is asked for.
const PRICE_LIST_CURRENCY: &str = "EUR";

pub(crate) fn routes<S>(state: HostState) -> Router<S>
where
    S: Clone + Send + Sync + 'static,
{
    Router::new()
        .route("/registrar-prices", get(registrar_prices))
        .with_state(state)
}

async fn registrar_prices(State(state): State<HostState>, headers: HeaderMap) -> Response {
    let secret = env_value(None, "OUTBOUND_ADMIN_SECRET");
    let registrar = Providers::new(None, state.http.clone()).rtr;
    price_list_answer(secret.as_deref(), &headers, registrar.as_ref()).await
}

async fn price_list_answer(
    secret: Option<&str>,
    headers: &HeaderMap,
    registrar: Option<&RealtimeRegistrar>,
) -> Response {
    let admin = match acting_admin(secret, headers) {
        Ok(admin) => admin,
        Err(refusal) => return *refusal,
    };
    let Some(registrar) = registrar else {
        return error_response(
            StatusCode::SERVICE_UNAVAILABLE,
            "SERVICE_UNAVAILABLE",
            "Realtime Register is not configured",
        );
    };
    match registrar.price_list(PRICE_LIST_CURRENCY).await {
        Ok(prices) => {
            tracing::info!(
                admin,
                tlds = prices.len(),
                "[host] registrar price list read for the admin console"
            );
            Data(json!({
                "currency": PRICE_LIST_CURRENCY,
                "ote": registrar.is_ote(),
                "prices": prices.iter().map(price_json).collect::<Vec<_>>(),
            }))
            .into_response()
        }
        Err(error) => {
            tracing::warn!(%error, admin, "[host] registrar price list not read");
            error_response(
                StatusCode::BAD_GATEWAY,
                "REGISTRAR_UNAVAILABLE",
                &error.message,
            )
        }
    }
}

fn price_json(price: &WholesalePrice) -> Value {
    json!({
        "tld": price.tld,
        "currency": price.currency,
        "registration": price.create,
        "renewal": price.renew,
        "transfer": price.transfer,
    })
}

#[cfg(test)]
mod tests {
    use std::sync::{Arc, Mutex};

    use weldsuite_ports::{
        BoxFuture, DynOutboundHttp, HttpRequest, HttpResponse, OutboundHttp, PortError,
    };

    use super::*;

    const SECRET: &str = "0123456789abcdef0123456789abcdef";

    /// Answers every request with `status` and `body`, and keeps the URLs.
    struct Registrar {
        status: u16,
        body: Value,
        urls: Mutex<Vec<String>>,
    }

    impl DynOutboundHttp for Registrar {
        fn send(&self, request: HttpRequest) -> BoxFuture<'_, Result<HttpResponse, PortError>> {
            self.urls.lock().expect("lock").push(request.url);
            let response = HttpResponse::new(self.status, self.body.to_string().into_bytes());
            Box::pin(std::future::ready(Ok(response)))
        }
    }

    fn registrar(status: u16, body: Value) -> (RealtimeRegistrar, Arc<Registrar>) {
        let http = Arc::new(Registrar {
            status,
            body,
            urls: Mutex::new(Vec::new()),
        });
        let env = |name: &str| match name {
            "REALTIME_REGISTER_API_KEY" => Some("key".to_owned()),
            "REALTIME_REGISTER_CUSTOMER" => Some("weldsuite".to_owned()),
            "REALTIME_REGISTER_OTE" => Some("true".to_owned()),
            _ => None,
        };
        let client = RealtimeRegistrar::from_env(&env, OutboundHttp(Arc::clone(&http) as _))
            .expect("configured");
        (client, http)
    }

    fn admin_headers() -> HeaderMap {
        let mut headers = HeaderMap::new();
        headers.insert("x-admin-secret", SECRET.parse().expect("header"));
        headers.insert("x-admin-email", "ops@weldsuite.eu".parse().expect("header"));
        headers
    }

    async fn body(response: Response) -> (StatusCode, Value) {
        let status = response.status();
        let bytes = axum::body::to_bytes(response.into_body(), usize::MAX)
            .await
            .expect("body");
        (status, serde_json::from_slice(&bytes).expect("json"))
    }

    #[tokio::test]
    async fn the_price_list_is_read_in_euros() {
        let (client, http) = registrar(
            200,
            json!({ "prices": [
                { "product": "domain_com", "action": "CREATE", "currency": "EUR", "price": 899 },
                { "product": "domain_com", "action": "RENEW", "currency": "EUR", "price": 949 },
            ]}),
        );
        let (status, answer) =
            body(price_list_answer(Some(SECRET), &admin_headers(), Some(&client)).await).await;
        assert_eq!(status, StatusCode::OK);
        assert_eq!(
            answer,
            json!({ "data": {
                "currency": "EUR",
                "ote": true,
                "prices": [{ "tld": "com", "currency": "EUR", "registration": 899, "renewal": 949, "transfer": null }],
            }})
        );
        assert_eq!(
            http.urls.lock().expect("lock").as_slice(),
            ["https://api.yoursrs-ote.com/v2/customers/weldsuite/pricelist?currency=EUR"]
        );
    }

    #[tokio::test]
    async fn only_the_admin_console_reads_it() {
        let (client, http) = registrar(200, json!({ "prices": [] }));
        let mut wrong = admin_headers();
        wrong.insert("x-admin-secret", "x".repeat(32).parse().expect("header"));
        let (status, _) = body(price_list_answer(Some(SECRET), &wrong, Some(&client)).await).await;
        assert_eq!(status, StatusCode::UNAUTHORIZED);
        let (status, _) =
            body(price_list_answer(None, &admin_headers(), Some(&client)).await).await;
        assert_eq!(status, StatusCode::SERVICE_UNAVAILABLE);
        assert_eq!(http.urls.lock().expect("lock").len(), 0);
    }

    #[tokio::test]
    async fn without_the_registrar_or_its_answer() {
        let (status, answer) =
            body(price_list_answer(Some(SECRET), &admin_headers(), None).await).await;
        assert_eq!(status, StatusCode::SERVICE_UNAVAILABLE);
        assert_eq!(answer["error"]["code"], "SERVICE_UNAVAILABLE");

        let (client, _) = registrar(
            401,
            json!({ "type": "AuthenticationError", "message": "Invalid API key" }),
        );
        let (status, answer) =
            body(price_list_answer(Some(SECRET), &admin_headers(), Some(&client)).await).await;
        assert_eq!(status, StatusCode::BAD_GATEWAY);
        assert_eq!(answer["error"]["code"], "REGISTRAR_UNAVAILABLE");
        assert_eq!(answer["error"]["message"], "Invalid API key");
    }
}
