//! The `crm-signals` consumer (ADR CRM-010): an overdue invoice, a stalled
//! signature request, an interested reply or an unhappy customer becomes a
//! signal in the WeldCRM Inbox within seconds, and leaves it when it is
//! settled. A durable consumer of its own on the entity-event hub.
//!
//! The event only says where to look; [`sources::apply`] reads the record
//! and decides, so a repeated event changes nothing.

use std::collections::HashMap;
use std::sync::Arc;

use time::OffsetDateTime;
use weldsuite_crm_domain::signals::{sources, store};
use weldsuite_db::PgPool;
use weldsuite_db::due_index::mark_due;
use weldsuite_events::{EntityEvent, EntityEventPublisher, EventContext, EventSource};
use weldsuite_ports::{BatchHandler, BoxFuture, Delivery, Disposition};
use weldsuite_subscribers::{HubEvent, Tenants};

/// The events the consumer takes.
pub const CRM_SIGNALS_TOPICS: &[&str] = sources::TOPICS;

/// The subscriber.
pub struct CrmSignalsSubscriber {
    tenants: Arc<dyn Tenants>,
    master: PgPool,
    events: EntityEventPublisher,
}

impl std::fmt::Debug for CrmSignalsSubscriber {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("CrmSignalsSubscriber")
            .finish_non_exhaustive()
    }
}

impl CrmSignalsSubscriber {
    pub fn new(tenants: Arc<dyn Tenants>, master: PgPool, events: EntityEventPublisher) -> Self {
        Self {
            tenants,
            master,
            events,
        }
    }

    async fn take(&self, event: &HubEvent) -> Result<(), String> {
        let reference = event.metadata.workspace_id.as_str();
        let tenant = self
            .tenants
            .tenant(reference)
            .await
            .map_err(|error| format!("cannot resolve the workspace: {error}"))?;
        let now = OffsetDateTime::now_utc();
        let changes = sources::apply(&tenant.db, &event.event_type, &event.entity_id, now)
            .await
            .map_err(|error| format!("{error:?}"))?;
        let context = EventContext::new(reference, "system", EventSource::System);
        for change in changes {
            if change.created {
                let at = change.row.expires_at;
                mark_due(&self.master, store::DUE_KIND, &tenant.workspace_id, at).await;
            }
            let said = EntityEvent::new(change.event(), &change.row.id, change.event_data());
            self.events.publish_and_wait(&context, said).await;
        }
        Ok(())
    }
}

impl BatchHandler for CrmSignalsSubscriber {
    fn handle<'a>(&'a self, batch: &'a [Delivery]) -> BoxFuture<'a, Vec<Disposition>> {
        Box::pin(async move {
            // One change often publishes the same event twice in a row.
            let mut taken: HashMap<(String, String, String), Disposition> = HashMap::new();
            let mut out = Vec::with_capacity(batch.len());
            for delivery in batch {
                let event = match HubEvent::parse(&delivery.payload) {
                    Ok(event) => event,
                    Err(error) => {
                        tracing::error!(%error, "[CrmSignals] not an entity event; dropped");
                        out.push(Disposition::Ack);
                        continue;
                    }
                };
                if event.metadata.workspace_id.is_empty() {
                    out.push(Disposition::Ack);
                    continue;
                }
                let key = (
                    event.metadata.workspace_id.clone(),
                    event.event_type.clone(),
                    event.entity_id.clone(),
                );
                if let Some(done) = taken.get(&key) {
                    out.push(done.clone());
                    continue;
                }
                let done = match self.take(&event).await {
                    Ok(()) => Disposition::Ack,
                    Err(error) => {
                        tracing::warn!(event = event.event_type, %error, "[CrmSignals] failed; retried");
                        Disposition::retry(error)
                    }
                };
                taken.insert(key, done.clone());
                out.push(done);
            }
            out
        })
    }
}
