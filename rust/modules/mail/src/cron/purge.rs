//! `weldsuite cron mail-trash-purge` (daily): mail 30 days in Trash or Spam,
//! or deleted 30 days ago, goes for good with its files
//! ([`weldsuite_mail_domain::purge`]). Only the workspaces the `mail_purge`
//! due index lists are opened (ADR DATA-008); what moves or deletes mail
//! marks them due.

use std::collections::HashMap;
use std::sync::{Arc, Mutex};

use serde_json::json;
use time::{Duration, OffsetDateTime};
use weldsuite_catalogs::entity_events::EMAIL_DELETED;
use weldsuite_core_domain::retention::PurgeOptions;
use weldsuite_db::PgPool;
use weldsuite_db::due_index::{SweepResult, run_sweep};
use weldsuite_events::{EntityEvent, EntityEventPublisher, EventContext, EventSource};
use weldsuite_mail_domain::access::load_access_fields;
use weldsuite_mail_domain::purge::{
    ExpiredMessage, MAIL_PURGE_KIND, MailObjects, MailPurged, next_due_at, purge_mail,
};
use weldsuite_ports::BoxFuture;

/// A workspace that failed is retried after six hours.
const RETRY_AFTER: Duration = Duration::hours(6);
/// How many due workspaces one tick opens at most.
const SWEEP_LIMIT: i64 = 500;
/// How many batches of 200 messages one tick takes of a workspace.
const MAX_BATCHES: usize = 25;

/// Opens a workspace's tenant database outside a request: the database and
/// the org id its events go to.
pub type SweepTenants =
    Arc<dyn Fn(String) -> BoxFuture<'static, Result<(PgPool, String), String>> + Send + Sync>;

/// One tick: the due-index sweep and what it purged.
#[derive(Debug, Default, Clone, Copy, PartialEq, Eq)]
pub struct MailPurgeTick {
    pub sweep: SweepResult,
    pub purged: MailPurged,
}

/// `email:deleted` for the messages that left Trash or Spam, as the delete
/// route publishes it: a personal mailbox's subjects stay out of it.
async fn announce(
    db: PgPool,
    events: EntityEventPublisher,
    context: EventContext,
    expired: Vec<ExpiredMessage>,
) {
    let mut shared: HashMap<String, bool> = HashMap::new();
    for message in expired {
        let is_shared = if let Some(known) = shared.get(&message.account_id) {
            *known
        } else {
            let found = match load_access_fields(&db, &message.account_id).await {
                Ok(fields) => fields.is_some_and(|fields| fields.is_shared),
                Err(error) => {
                    tracing::error!(%error, "[MailPurge] could not read the mailbox; its event goes without a subject");
                    false
                }
            };
            shared.insert(message.account_id.clone(), is_shared);
            is_shared
        };
        let data = json!({
            "id": message.id,
            "accountId": message.account_id,
            "subject": message.subject.filter(|_| is_shared),
            "from": null,
            "to": null,
        });
        events
            .publish_and_wait(&context, EntityEvent::new(EMAIL_DELETED, &message.id, data))
            .await;
    }
}

/// Purges one workspace and publishes what left Trash and Spam.
pub async fn purge_workspace(
    db: &PgPool,
    workspace_id: &str,
    org_id: &str,
    objects: &MailObjects,
    events: &EntityEventPublisher,
    options: PurgeOptions,
) -> Result<MailPurged, String> {
    let mut refs = vec![workspace_id.to_owned()];
    if org_id != workspace_id && !org_id.is_empty() {
        refs.push(org_id.to_owned());
    }
    let context = EventContext::new(org_id, "system", EventSource::System);
    let on_expired = |expired: Vec<ExpiredMessage>| -> BoxFuture<'static, ()> {
        Box::pin(announce(
            db.clone(),
            events.clone(),
            context.clone(),
            expired,
        ))
    };
    purge_mail(db, objects, &refs, options, &on_expired).await
}

/// One daily tick: the due workspaces of the master database's index, each
/// purged and re-scheduled.
pub async fn run_mail_purge(
    master: &PgPool,
    tenants: &SweepTenants,
    objects: &MailObjects,
    events: &EntityEventPublisher,
    now: OffsetDateTime,
) -> MailPurgeTick {
    if objects.files.is_empty() {
        tracing::warn!("[MailPurge] no file storage configured; skipping sweep");
        return MailPurgeTick::default();
    }
    let options = PurgeOptions::timed(now, MAX_BATCHES);
    let total = Mutex::new(MailPurged::default());
    let sweep = run_sweep(
        master,
        MAIL_PURGE_KIND,
        now,
        SWEEP_LIMIT,
        Some(RETRY_AFTER),
        |workspace_id, now| {
            let tenants = Arc::clone(tenants);
            let total = &total;
            async move {
                let (db, org_id) = tenants(workspace_id.clone()).await?;
                let done =
                    purge_workspace(&db, &workspace_id, &org_id, objects, events, options).await?;
                if let Ok(mut total) = total.lock() {
                    total.messages += done.messages;
                    total.expired += done.expired;
                    total.objects += done.objects;
                }
                next_due_at(&db, now)
                    .await
                    .map_err(|error| error.to_string())
            }
        },
    )
    .await;
    let purged = total.into_inner().unwrap_or_default();
    MailPurgeTick { sweep, purged }
}
