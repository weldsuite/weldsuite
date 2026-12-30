//! The `bol-sync` consumer: a sale, a delivery or a shipped pick list
//! reaches bol within seconds. A durable consumer of its own on the
//! entity-event hub, like [`crate::moneybird_sync`].
//!
//! An event only rings the bell: the producing workspace is opened and every
//! live bol connection gets one push pass, which reads from the database
//! what bol does not know yet. Imports ring too (`source: system`): an order
//! from another shop takes stock bol would sell again. A pass publishes at
//! most an order it marked, and the pass that rings finds nothing to do.
//!
//! When bol is down or busy the event is done all the same: the connector
//! catch-up makes the same pass every fifteen minutes.

use std::collections::BTreeSet;
use std::sync::Arc;

use serde_json::Value;
use weldsuite_connect_domain::bol::{self, push};
use weldsuite_connect_domain::moneybird_push::connections_by_provider;
use weldsuite_connect_domain::provider::ProviderClient;
use weldsuite_connect_domain::sync::{SyncEnv, SyncError, client_for};
use weldsuite_db::Keyring;
use weldsuite_events::EntityEventPublisher;
use weldsuite_ports::{BatchHandler, BoxFuture, Delivery, Disposition, OutboundHttp};
use weldsuite_subscribers::{HubEvent, Tenants};

/// The durable consumer's name.
pub const BOL_SYNC_CONSUMER: &str = "bol-sync";

/// The events that can change what bol should know: the stock, what is still
/// to be shipped elsewhere, and what was shipped.
pub const BOL_SYNC_TOPICS: &[&str] = &[
    "inventory:*",
    "order:*",
    "parcel:*",
    "picklist:*",
    "product:*",
    "shipment:*",
];

/// The subscriber.
pub struct BolSyncSubscriber {
    tenants: Arc<dyn Tenants>,
    env: SyncEnv,
}

impl std::fmt::Debug for BolSyncSubscriber {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("BolSyncSubscriber").finish_non_exhaustive()
    }
}

/// Whether a connection gets a pass: one that works, or whose last run
/// failed for another reason than its credentials.
fn live(connection: &Value) -> bool {
    matches!(connection["status"].as_str(), Some("active" | "sync_error"))
}

impl BolSyncSubscriber {
    pub fn new(
        tenants: Arc<dyn Tenants>,
        keyring: Keyring,
        http: Option<OutboundHttp>,
        events: EntityEventPublisher,
    ) -> Self {
        Self {
            tenants,
            env: SyncEnv {
                keyring,
                storage: None,
                http,
                events,
                due: None,
                exact: None,
            },
        }
    }

    async fn pass(&self, reference: &str) -> Result<(), String> {
        let tenant = self
            .tenants
            .tenant(reference)
            .await
            .map_err(|error| format!("cannot resolve the workspace: {error}"))?;
        let connections = connections_by_provider(&tenant.db, bol::PROVIDER)
            .await
            .map_err(|error| error.to_string())?;
        for connection in connections.iter().filter(|c| live(c)) {
            let Ok((_, ProviderClient::Bol(client))) =
                client_for(&tenant.db, connection, &self.env)
            else {
                continue;
            };
            let pass = push::Pass {
                trigger: "event",
                workspace_id: &tenant.workspace_id,
                user_id: connection["connected_by"].as_str().unwrap_or("system"),
                retry_refused: false,
            };
            match push::push(&tenant.db, &self.env, connection, &client, &pass).await {
                Ok(_) => {}
                // In the pass's sync run; the catch-up tries again.
                Err(SyncError::Connector(error)) => {
                    tracing::warn!(reference, error = %error.message, "[BolSync] bol did not take everything");
                }
                Err(error) => return Err(error.to_string()),
            }
        }
        Ok(())
    }
}

impl BatchHandler for BolSyncSubscriber {
    fn handle<'a>(&'a self, batch: &'a [Delivery]) -> BoxFuture<'a, Vec<Disposition>> {
        Box::pin(async move {
            // The workspace each delivery rings for (`None`: nothing to do).
            let rung: Vec<Option<String>> = batch
                .iter()
                .map(|delivery| match HubEvent::parse(&delivery.payload) {
                    Ok(event) => {
                        Some(event.metadata.workspace_id).filter(|workspace| !workspace.is_empty())
                    }
                    Err(error) => {
                        tracing::error!(%error, "[BolSync] not an entity event; dropped");
                        None
                    }
                })
                .collect();
            let workspaces: BTreeSet<&String> = rung.iter().flatten().collect();
            let mut failed: Vec<(&String, String)> = Vec::new();
            for workspace in workspaces {
                if let Err(error) = self.pass(workspace).await {
                    tracing::warn!(workspace, %error, "[BolSync] pass failed; retried");
                    failed.push((workspace, error));
                }
            }
            rung.iter()
                .map(|workspace| {
                    match workspace
                        .as_ref()
                        .and_then(|w| failed.iter().find(|(f, _)| *f == w))
                    {
                        Some((_, error)) => Disposition::retry(error.clone()),
                        None => Disposition::Ack,
                    }
                })
                .collect()
        })
    }
}

#[cfg(test)]
mod tests {
    use serde_json::json;

    use super::*;

    #[test]
    fn a_connection_bol_refused_waits_for_new_credentials() {
        assert!(live(&json!({ "status": "active" })));
        assert!(live(&json!({ "status": "sync_error" })));
        assert!(!live(&json!({ "status": "auth_error" })));
        assert!(!live(&json!({ "status": "disconnected" })));
    }
}
