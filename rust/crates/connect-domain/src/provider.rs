//! Every connector's client behind one type (`createConnectorProviderClient`
//! / `createConnectorClient`, the `ConnectorProviderClient` interface):
//! WooCommerce, Shopify and Picqer ([`StoreClient`]), Moneybird,
//! Exact Online, Odoo and bol.

use serde_json::{Map, Value};
use weldsuite_ports::OutboundHttp;

use crate::bol::Bol;
use crate::clients::{ConnectorError, Kind, StoreClient, product_write_client};
use crate::exact::Exact;
use crate::moneybird::Moneybird;
use crate::odoo::Odoo;

/// A connector list page (`ConnectorListPage`).
#[derive(Debug, Clone, Default)]
pub struct ListPage {
    pub items: Vec<Value>,
    pub done: bool,
    pub next_cursor: Option<String>,
}

impl ListPage {
    pub fn empty() -> Self {
        Self {
            items: Vec::new(),
            done: true,
            next_cursor: None,
        }
    }
}

/// A webhook a provider created (`ConnectorWebhookCreated`).
#[derive(Debug, Clone)]
pub struct WebhookCreated {
    pub id: String,
    pub topic: String,
    pub delivery_url: String,
    pub secret: Option<String>,
}

/// What `client.test()` answered.
#[derive(Debug, Clone)]
pub struct Tested {
    pub store_url: String,
    pub account_name: Option<String>,
}

/// `ConnectorProviderClient`.
pub enum ProviderClient {
    Store(StoreClient),
    Moneybird(Moneybird),
    Exact(Exact),
    /// Odoo syncs through its own runner ([`crate::odoo`]); this client
    /// connects, tests and probes.
    Odoo(Odoo),
    /// bol syncs through its own runner too ([`crate::bol`]).
    Bol(Bol),
}

impl ProviderClient {
    /// `createConnectorProviderClient(provider, credentials, fallbackAccountId)`.
    pub fn new(
        provider: &str,
        credentials: &Map<String, Value>,
        fallback: Option<&str>,
    ) -> Result<Self, ConnectorError> {
        match provider {
            "moneybird" => Ok(Self::Moneybird(Moneybird::from_credentials(
                credentials,
                fallback,
            ))),
            crate::exact::PROVIDER => {
                Ok(Self::Exact(Exact::from_credentials(credentials, fallback)))
            }
            "odoo" => Odoo::from_credentials(credentials).map(Self::Odoo),
            crate::bol::PROVIDER => Bol::from_credentials(credentials).map(Self::Bol),
            "woocommerce" | "shopify" | "picqer" => {
                product_write_client(provider, credentials, fallback).map(Self::Store)
            }
            _ => Err(ConnectorError::new(
                format!("No sync client for provider '{provider}'"),
                400,
                Kind::Permanent,
            )),
        }
    }

    /// `client.storeUrl`.
    pub fn store_url(&self) -> String {
        match self {
            Self::Store(store) => store.store_url(),
            Self::Moneybird(client) => client.store_url(),
            Self::Exact(client) => client.store_url(),
            Self::Odoo(client) => client.store_url(),
            Self::Bol(client) => client.account(),
        }
    }

    /// `client.test()`.
    pub async fn test(&self, http: Option<&OutboundHttp>) -> Result<Tested, String> {
        match self {
            Self::Store(store) => store.test(http).await.map(|store_url| Tested {
                store_url,
                account_name: None,
            }),
            Self::Moneybird(client) => client.test(http).await,
            Self::Exact(client) => client.test(http).await,
            Self::Odoo(client) => client.test(http).await,
            Self::Bol(client) => client.test(http).await,
        }
    }
}

impl ProviderClient {
    /// `client.listSync(sync, { page, cursor, limit, modifiedAfter })`.
    pub async fn list_sync(
        &self,
        http: Option<&OutboundHttp>,
        sync: &Value,
        page: u32,
        cursor: Option<&str>,
        limit: u32,
        modified_after: Option<&str>,
    ) -> Result<ListPage, ConnectorError> {
        let setting_key = sync["settingKey"].as_str().unwrap_or_default();
        let sync_name = sync["syncName"].as_str().unwrap_or_default();
        match self {
            Self::Store(StoreClient::Woo(woo)) => {
                woo.list_sync(http, setting_key, page, limit, modified_after)
                    .await
            }
            Self::Store(StoreClient::Shopify(shopify)) => {
                shopify
                    .list_sync(http, setting_key, cursor, limit, modified_after)
                    .await
            }
            Self::Store(StoreClient::Picqer(picqer)) => {
                picqer
                    .list_sync(http, setting_key, page, cursor, limit, modified_after)
                    .await
            }
            Self::Moneybird(client) => {
                client
                    .list_sync(http, sync_name, page, cursor, limit, modified_after)
                    .await
            }
            Self::Exact(client) => {
                client
                    .list_sync(http, sync_name, cursor, modified_after)
                    .await
            }
            // Never paged by the generic runner (`crate::odoo` and
            // `crate::bol` run their syncs).
            Self::Odoo(_) | Self::Bol(_) => Ok(ListPage::empty()),
        }
    }

    /// `client.hasUpdatesSince(resource, since)`.
    pub async fn has_updates_since(
        &self,
        http: Option<&OutboundHttp>,
        resource: &str,
        since: Option<&str>,
    ) -> Result<bool, ConnectorError> {
        match self {
            Self::Store(StoreClient::Woo(c)) => c.has_updates_since(http, resource, since).await,
            Self::Store(StoreClient::Shopify(c)) => {
                c.has_updates_since(http, resource, since).await
            }
            Self::Store(StoreClient::Picqer(c)) => c.has_updates_since(http, resource, since).await,
            Self::Moneybird(c) => c.has_updates_since(http, resource, since).await,
            Self::Odoo(c) => crate::odoo::sync::has_updates_since(c, http, resource, since).await,
            // A due catch-up always runs: it also sends what the shop has
            // for bol, and a run without news leaves no trace.
            // Exact is asked per sync instead, each with its own watermark
            // (`crate::catchup::probe_updates`).
            Self::Bol(_) | Self::Exact(_) => Ok(true),
        }
    }

    /// `client.countResource(resource)`.
    pub async fn count_resource(
        &self,
        http: Option<&OutboundHttp>,
        resource: &str,
    ) -> Result<f64, ConnectorError> {
        match self {
            Self::Store(StoreClient::Woo(c)) => c.count_resource(http, resource).await,
            Self::Store(StoreClient::Shopify(c)) => c.count_resource(http, resource).await,
            Self::Store(StoreClient::Picqer(c)) => c.count_resource(http, resource).await,
            #[allow(clippy::cast_precision_loss)]
            Self::Moneybird(c) => c.count_resource(http, resource).await.map(|n| n as f64),
            Self::Odoo(c) => crate::odoo::sync::count_resource(c, http, resource).await,
            // bol does not say how many orders there are, and Exact's calls
            // are too few to spend on counting.
            Self::Bol(_) | Self::Exact(_) => Ok(0.0),
        }
    }

    /// `client.registerWebhooks({ deliveryUrl, secret, topics })`.
    pub async fn register_webhooks(
        &self,
        http: Option<&OutboundHttp>,
        delivery_url: &str,
        secret: &str,
        topics: &[String],
    ) -> Result<Vec<WebhookCreated>, ConnectorError> {
        match self {
            Self::Store(StoreClient::Woo(c)) => {
                c.register_webhooks(http, delivery_url, secret, topics)
                    .await
            }
            Self::Store(StoreClient::Shopify(c)) => {
                c.register_webhooks(http, delivery_url, topics).await
            }
            Self::Store(StoreClient::Picqer(c)) => {
                c.register_webhooks(http, delivery_url, secret, topics)
                    .await
            }
            Self::Moneybird(c) => c.register_webhooks(http, delivery_url, topics).await,
            // Poll connectors: no webhooks to register.
            Self::Odoo(_) | Self::Bol(_) | Self::Exact(_) => Ok(Vec::new()),
        }
    }

    /// `client.deleteWebhook(id)`.
    pub async fn delete_webhook(
        &self,
        http: Option<&OutboundHttp>,
        id: &str,
    ) -> Result<(), ConnectorError> {
        match self {
            Self::Store(StoreClient::Woo(c)) => c.delete_webhook(http, id).await,
            Self::Store(StoreClient::Shopify(c)) => c.delete_webhook(http, id).await,
            Self::Store(StoreClient::Picqer(c)) => c.delete_webhook(http, id).await,
            Self::Moneybird(c) => c.delete_webhook(http, id).await,
            Self::Odoo(_) | Self::Bol(_) | Self::Exact(_) => Ok(()),
        }
    }
}

/// `testConnectorCredentials(provider, credentials)`: a client that cannot
/// be built is a failed test with its message (`Unknown connector …`
/// otherwise). Square has no sync client: its test reads the seller
/// ([`crate::square::test`]).
pub async fn test_connector_credentials(
    provider: &str,
    credentials: &Map<String, Value>,
    http: Option<&OutboundHttp>,
) -> Result<Tested, String> {
    if provider == crate::square::PROVIDER {
        return crate::square::test(credentials, http).await;
    }
    match ProviderClient::new(provider, credentials, None) {
        Ok(client) => client.test(http).await,
        Err(error) => Err(error.message),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn assert_send<T: Send>(_: T) {}

    #[test]
    fn futures_are_send() {
        let creds = Map::new();
        assert_send(test_connector_credentials("moneybird", &creds, None));
    }
}
