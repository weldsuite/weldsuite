//! Outbound HTTP: the app gateway's forward to external-api and the
//! lifecycle webhooks. A port of its own so conformance mode can route the
//! calls into the test's `fetch` stub (`conformance_outbound.rs`).

use std::net::{IpAddr, SocketAddr};
use std::sync::Arc;
use std::time::Duration;

use weldsuite_ports::{BoxFuture, is_public_ip};

const NOT_PUBLIC: &str = "the host resolves to a private or reserved address";

/// One request to send.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct OutboundRequest {
    pub method: String,
    pub url: String,
    pub headers: Vec<(String, String)>,
    pub body: Option<Vec<u8>>,
    /// Give up after this long (an `AbortController` timer in TypeScript).
    pub timeout: Option<Duration>,
}

/// What came back. Redirects are not followed (`redirect: 'manual'`).
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct OutboundResponse {
    pub status: u16,
    pub headers: Vec<(String, String)>,
    pub body: Vec<u8>,
}

/// Sends a request; `Err` is a connection-level failure (`fetch` throwing).
pub trait HttpTransport: Send + Sync {
    fn send(&self, request: OutboundRequest) -> BoxFuture<'_, Result<OutboundResponse, String>>;

    /// [`Self::send`] to a URL a user chose: it connects only to public
    /// addresses. A transport that stands in for the network keeps the
    /// default.
    fn send_public(
        &self,
        request: OutboundRequest,
    ) -> BoxFuture<'_, Result<OutboundResponse, String>> {
        self.send(request)
    }
}

/// The transport a request uses in place of the app's, as a request
/// extension (conformance mode).
#[derive(Clone)]
pub struct AppsHttp(pub Arc<dyn HttpTransport>);

impl std::fmt::Debug for AppsHttp {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str("AppsHttp")
    }
}

/// [`HttpTransport`] over reqwest, never following redirects.
#[derive(Debug, Clone)]
pub struct ReqwestTransport {
    client: reqwest::Client,
    /// For [`HttpTransport::send_public`]: names go through
    /// [`PublicOnlyResolver`].
    public: reqwest::Client,
}

/// Refuses names that resolve only to non-public addresses, and drops the
/// non-public ones from a mixed answer (as `ReqwestOutbound::public_only`,
/// which would follow redirects here).
struct PublicOnlyResolver;

impl reqwest::dns::Resolve for PublicOnlyResolver {
    fn resolve(&self, name: reqwest::dns::Name) -> reqwest::dns::Resolving {
        let host = name.as_str().to_owned();
        Box::pin(async move {
            let addresses: Vec<SocketAddr> = tokio::net::lookup_host((host.as_str(), 0))
                .await?
                .filter(|address| is_public_ip(address.ip()))
                .collect();
            if addresses.is_empty() {
                return Err(NOT_PUBLIC.into());
            }
            Ok(Box::new(addresses.into_iter()) as reqwest::dns::Addrs)
        })
    }
}

/// Is `url`'s host an IP literal that is not public? A literal is connected
/// to without a lookup.
fn literal_is_blocked(url: &str) -> bool {
    let Ok(url) = url::Url::parse(url) else {
        return false;
    };
    let Some(host) = url.host_str() else {
        return false;
    };
    let host = host.trim_start_matches('[').trim_end_matches(']');
    host.parse::<IpAddr>().is_ok_and(|ip| !is_public_ip(ip))
}

impl ReqwestTransport {
    /// A client that keeps redirects to the caller, as `redirect: 'manual'`.
    ///
    /// # Panics
    ///
    /// When the TLS backend cannot be set up (a broken build).
    pub fn new() -> Self {
        let builder = || reqwest::Client::builder().redirect(reqwest::redirect::Policy::none());
        let client = builder().build().expect("the HTTP client builds");
        let public = builder()
            .dns_resolver(Arc::new(PublicOnlyResolver))
            .build()
            .expect("the HTTP client builds");
        Self { client, public }
    }
}

impl Default for ReqwestTransport {
    fn default() -> Self {
        Self::new()
    }
}

impl HttpTransport for ReqwestTransport {
    fn send(&self, request: OutboundRequest) -> BoxFuture<'_, Result<OutboundResponse, String>> {
        Box::pin(deliver(&self.client, request))
    }

    fn send_public(
        &self,
        request: OutboundRequest,
    ) -> BoxFuture<'_, Result<OutboundResponse, String>> {
        Box::pin(async move {
            if literal_is_blocked(&request.url) {
                return Err(NOT_PUBLIC.to_owned());
            }
            deliver(&self.public, request).await
        })
    }
}

async fn deliver(
    client: &reqwest::Client,
    request: OutboundRequest,
) -> Result<OutboundResponse, String> {
    let method = reqwest::Method::from_bytes(request.method.as_bytes())
        .map_err(|error| error.to_string())?;
    let mut outgoing = client.request(method, &request.url);
    for (name, value) in &request.headers {
        outgoing = outgoing.header(name.as_str(), value.as_str());
    }
    if let Some(body) = request.body {
        outgoing = outgoing.body(body);
    }
    if let Some(timeout) = request.timeout {
        outgoing = outgoing.timeout(timeout);
    }
    let response = outgoing.send().await.map_err(|error| error.to_string())?;
    let status = response.status().as_u16();
    let headers = response
        .headers()
        .iter()
        .filter_map(|(name, value)| {
            value
                .to_str()
                .ok()
                .map(|value| (name.as_str().to_owned(), value.to_owned()))
        })
        .collect();
    let body = response
        .bytes()
        .await
        .map_err(|error| error.to_string())?
        .to_vec();
    Ok(OutboundResponse {
        status,
        headers,
        body,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[tokio::test]
    async fn a_user_chosen_url_reaches_public_addresses_only() {
        let transport = ReqwestTransport::new();
        for url in [
            "https://127.0.0.1:1/hook",
            "https://10.0.0.1/hook",
            "https://[::1]:1/hook",
            "https://localhost:1/hook",
        ] {
            let answer = transport
                .send_public(OutboundRequest {
                    method: "POST".to_owned(),
                    url: url.to_owned(),
                    headers: Vec::new(),
                    body: None,
                    timeout: Some(Duration::from_secs(5)),
                })
                .await;
            assert!(answer.is_err(), "{url}");
        }
    }
}
