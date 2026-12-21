//! The Square connector (ADR INT-015): a workspace connects its own Square
//! account with an access token, for production or the Sandbox, so the apps
//! it installs can read Square payments and customers through `/v1/square`.
//!
//! Square syncs nothing into WeldSuite: its catalog entry has no syncs, so
//! the connect flow tests the token, stores it encrypted with the rest of the
//! connection and starts no import, registers no webhooks, and the catch-up
//! never marks the workspace due for it ([`crate::catchup`]).
//!
//! The credentials are `accessToken` and `environment` (`production`, the
//! default, or `sandbox`).

use serde_json::{Map, Value};
use weldsuite_ports::OutboundHttp;
use weldsuite_square::{Environment, Square, SquareError};

use crate::provider::Tested;

/// The connector's provider code.
pub const PROVIDER: &str = "square";

/// The token and the environment from a connection's credentials.
pub fn credentials(credentials: &Map<String, Value>) -> Result<(Environment, String), String> {
    let token = credentials
        .get("accessToken")
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|token| !token.is_empty())
        .ok_or_else(|| "Access token is required".to_owned())?;
    let environment = Environment::parse(credentials.get("environment").and_then(Value::as_str))
        .ok_or_else(|| "Environment must be production or sandbox".to_owned())?;
    Ok((environment, token.to_owned()))
}

/// What the connect flow shows for a token Square refused.
fn refusal(error: &SquareError, environment: Environment) -> String {
    match error {
        SquareError::Unauthorized => match environment {
            Environment::Production => {
                "Square did not accept the access token. Check that it is the production access token, not the Sandbox one".to_owned()
            }
            Environment::Sandbox => {
                "Square did not accept the access token. Check that it is the Sandbox access token, not the production one".to_owned()
            }
        },
        other => other.to_string(),
    }
}

/// `client.test()`: the seller the token belongs to. The connection is
/// keyed by the seller's merchant id and named after its business.
pub async fn test(
    credentials_map: &Map<String, Value>,
    http: Option<&OutboundHttp>,
) -> Result<Tested, String> {
    let (environment, token) = credentials(credentials_map)?;
    let http = http.ok_or_else(|| "Square cannot be reached from this server".to_owned())?;
    let merchant = Square::new(http.clone(), environment, &token)
        .merchant()
        .await
        .map_err(|error| refusal(&error, environment))?;
    let name = merchant
        .business_name
        .clone()
        .unwrap_or_else(|| merchant.id.clone());
    let account_name = match environment {
        Environment::Production => name,
        Environment::Sandbox => format!("{name}, Sandbox"),
    };
    Ok(Tested {
        store_url: merchant.id,
        account_name: Some(account_name),
    })
}

#[cfg(test)]
mod tests {
    use std::sync::{Arc, Mutex};

    use serde_json::json;
    use weldsuite_ports::{BoxFuture, DynOutboundHttp, HttpRequest, HttpResponse, PortError};

    use super::*;

    struct Canned {
        urls: Mutex<Vec<String>>,
        status: u16,
        body: Value,
    }

    impl DynOutboundHttp for Canned {
        fn send(&self, request: HttpRequest) -> BoxFuture<'_, Result<HttpResponse, PortError>> {
            self.urls.lock().expect("lock").push(request.url);
            let response = HttpResponse::new(self.status, self.body.to_string().into_bytes());
            Box::pin(std::future::ready(Ok(response)))
        }
    }

    fn http(status: u16, body: Value) -> (Arc<Canned>, OutboundHttp) {
        let canned = Arc::new(Canned {
            urls: Mutex::default(),
            status,
            body,
        });
        let http = OutboundHttp(Arc::clone(&canned) as Arc<dyn DynOutboundHttp>);
        (canned, http)
    }

    fn creds(pairs: &[(&str, &str)]) -> Map<String, Value> {
        pairs
            .iter()
            .map(|(k, v)| ((*k).to_owned(), json!(v)))
            .collect()
    }

    #[test]
    fn reads_the_credentials() {
        assert_eq!(
            credentials(&creds(&[("accessToken", " EAAA1 ")])),
            Ok((Environment::Production, "EAAA1".to_owned()))
        );
        assert_eq!(
            credentials(&creds(&[
                ("accessToken", "EAAA1"),
                ("environment", "sandbox")
            ])),
            Ok((Environment::Sandbox, "EAAA1".to_owned()))
        );
        assert!(credentials(&creds(&[("environment", "sandbox")])).is_err());
        assert!(credentials(&creds(&[("accessToken", "x"), ("environment", "live")])).is_err());
    }

    #[tokio::test]
    async fn a_sandbox_token_names_the_seller() {
        let (canned, http) = http(
            200,
            json!({ "merchant": { "id": "ML1", "business_name": "Fit with Sam" } }),
        );
        let tested = test(
            &creds(&[("accessToken", "EAAA1"), ("environment", "sandbox")]),
            Some(&http),
        )
        .await
        .expect("the token works");
        assert_eq!(tested.store_url, "ML1");
        assert_eq!(
            tested.account_name.as_deref(),
            Some("Fit with Sam, Sandbox")
        );
        assert_eq!(
            canned.urls.lock().expect("lock")[0],
            "https://connect.squareupsandbox.com/v2/merchants/me"
        );
    }

    #[tokio::test]
    async fn a_refused_token_says_which_environment() {
        let (_, http) = http(401, json!({ "errors": [{ "code": "UNAUTHORIZED" }] }));
        let error = test(&creds(&[("accessToken", "EAAA1")]), Some(&http))
            .await
            .expect_err("refused");
        assert!(error.contains("production access token"), "{error}");
        assert!(
            test(&creds(&[("accessToken", "EAAA1")]), None)
                .await
                .is_err()
        );
    }
}
