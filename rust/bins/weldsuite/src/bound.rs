//! WeldBound's background engine as the binary runs it (ADR BOUND-003,
//! BOUND-007):
//!
//! - `weldsuite cron bound-send-sweep` (every minute) reads only the master
//!   due index (kind `bound_send`, which the schedule route and the worker
//!   write) and publishes one [`BoundSendMessage`] per due workspace on NATS
//!   `JetStream` (`bound.send` in `BOUND_SEND`). It never opens a tenant
//!   database.
//! - The `bound-send` subscriber of `weldsuite consume` runs
//!   [`process_send_message`] per message: the workspace and its billing
//!   state from the master database, the `weldbound-sending` kill switch,
//!   then the workspace's send tick (`weldsuite_bound_domain::send`), and
//!   settles the due row.
//! - [`BoundEvents`] applies the MTA's delivery events of tag
//!   `bound.<workspace>.<send>` (the `mail-sending-events` subscriber hands
//!   them over) and announces what changed.
//!
//! An unexpected error retries the message; the claim on each send makes a
//! retry safe (nothing is submitted twice).

use std::collections::HashMap;
use std::sync::Arc;
use std::time::Duration;

use async_nats::jetstream::stream;
use serde::{Deserialize, Serialize};
use time::OffsetDateTime;
use weldsuite_adapters_oss::ConsumerSpec;
use weldsuite_bound::weldsuite_bound_domain::config::BoundConfig;
use weldsuite_bound::weldsuite_bound_domain::delivery::{self, DeliveryEvent};
use weldsuite_bound::weldsuite_bound_domain::send::{
    self, DUE_KIND, SEND_CONSUMER, SEND_STREAM, SEND_SUBJECT, TickDeps,
};
use weldsuite_catalogs::entity_events::{
    BOUND_CAMPAIGN_PAUSED, BOUND_SUBSCRIPTION_CLEANED, BOUND_SUBSCRIPTION_COMPLAINED,
};
use weldsuite_db::due_index::{self, DueRow, SweepResult};
use weldsuite_db::{PgPool, Tenant, Workspaces};
use weldsuite_events::{
    EntityEventPublisher, EventContext, EventSource, iso_timestamp, publish_entity_event,
};
use weldsuite_mail_domain::outbound::delivery_events::{ParsedSendingEvent, TaggedDeliveryEvents};
use weldsuite_ports::{
    BatchHandler, BoxFuture, BusMessage, Delivery, Disposition, DynEventBus, DynFlagSource,
    FlagContext, FlagSourceExt,
};

/// The app code of WeldBound in `workspace_app_access`.
const APP_CODE: &str = "weldbound";
/// Stored when a workspace is published, until its consumer reports.
const PROVISIONAL_NEXT_DUE_MS: i64 = 10 * 60_000;
/// Back-off for a workspace the sweep could not publish.
const ENQUEUE_RETRY: time::Duration = time::Duration::minutes(2);
const SWEEP_LIMIT: i64 = 200;
/// Look again this long after a workspace was found not allowed to send.
const NOT_ALLOWED_RECHECK_MS: i64 = 60 * 60_000;
const KILL_SWITCH_RECHECK_MS: i64 = 5 * 60_000;
/// How long one tick submits before it yields (the acknowledgement window is
/// ten minutes).
const TICK_BUDGET: Duration = Duration::from_secs(240);

/// The `BOUND_SEND` stream: a work queue on disk for a day, deduplicated for
/// two minutes on the workspace and minute.
pub(crate) fn send_stream_config(replicas: usize) -> stream::Config {
    stream::Config {
        name: SEND_STREAM.to_owned(),
        description: Some("WeldBound send sweep: workspaces with campaigns due".to_owned()),
        subjects: vec![SEND_SUBJECT.to_owned()],
        retention: stream::RetentionPolicy::WorkQueue,
        storage: stream::StorageType::File,
        max_age: Duration::from_hours(24),
        duplicate_window: Duration::from_secs(120),
        num_replicas: replicas.max(1),
        ..stream::Config::default()
    }
}

/// Where `bound-send` dead letters go (`bound-send-dlq`).
pub(crate) const SEND_DLQ_STREAM: &str = "BOUND_SEND_DLQ";
pub(crate) const SEND_DLQ_SUBJECT: &str = "bound-send-dlq";

/// How `bound-send` consumes: one workspace at a time per worker, a long
/// acknowledgement window, retries after a minute, then dead letters.
pub(crate) fn send_spec() -> ConsumerSpec {
    ConsumerSpec {
        stream: SEND_STREAM.to_owned(),
        durable: SEND_CONSUMER.to_owned(),
        description: "WeldSuite WeldBound campaign sends".to_owned(),
        filter_subject: SEND_SUBJECT.to_owned(),
        deliver_new_only: false,
        max_retries: 3,
        max_deferrals: 0,
        retry_backoff: vec![Duration::from_secs(60)],
        ack_wait: Duration::from_secs(600),
        batch_size: 1,
        batch_wait: Duration::from_secs(5),
        workers: 4,
        dead_letter_subject: SEND_DLQ_SUBJECT.to_owned(),
        dedupe_capacity: 1_000,
    }
}

/// One `bound-send` message: send whatever is due in this workspace.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct BoundSendMessage {
    /// `workspaces.id` (the due-index key).
    pub workspace_id: String,
    /// Epoch ms the sweep published it.
    pub enqueued_at: i64,
}

fn epoch_ms(at: OffsetDateTime) -> i64 {
    i64::try_from(at.unix_timestamp_nanos() / 1_000_000).unwrap_or(i64::MAX)
}

fn from_epoch_ms(ms: i64) -> OffsetDateTime {
    OffsetDateTime::from_unix_timestamp_nanos(i128::from(ms) * 1_000_000)
        .unwrap_or_else(|_| OffsetDateTime::now_utc())
}

/// Publishes every due workspace to the queue.
pub(crate) async fn run_bound_send_sweep(
    master: &PgPool,
    bus: &dyn DynEventBus,
    now: OffsetDateTime,
) -> SweepResult {
    let result = due_index::run_sweep(
        master,
        DUE_KIND,
        now,
        SWEEP_LIMIT,
        Some(ENQUEUE_RETRY),
        |workspace_id, now| async move {
            let enqueued_at = epoch_ms(now);
            let message = BoundSendMessage {
                workspace_id: workspace_id.clone(),
                enqueued_at,
            };
            let payload = serde_json::to_vec(&message).map_err(|e| e.to_string())?;
            bus.publish_boxed(BusMessage {
                subject: SEND_SUBJECT.to_owned(),
                id: format!("bound-send:{workspace_id}:{}", enqueued_at / 60_000),
                payload,
            })
            .await
            .map_err(|e| e.to_string())?;
            Ok::<_, String>(Some(from_epoch_ms(enqueued_at + PROVISIONAL_NEXT_DUE_MS)))
        },
    )
    .await;
    if result.due > 0 || result.failed > 0 {
        tracing::info!(
            due = result.due,
            enqueued = result.processed,
            failed = result.failed,
            "[BoundSendSweep]"
        );
    }
    result
}

/// Runs every due workspace's send tick in this process: the sweep of an
/// install without the queue (`BOUND_SEND_QUEUE` unset). When the due index
/// can't be read the tick is skipped, never replaced by a fan-out.
pub(crate) async fn run_bound_send_inline(engine: &SendEngine, now: OffsetDateTime) -> SweepResult {
    let mut result = SweepResult::default();
    let rows = match due_index::list_due(&engine.master, DUE_KIND, now, SWEEP_LIMIT).await {
        Ok(rows) => rows,
        Err(error) => {
            tracing::error!(%error, "[BoundSendSweep] due index unavailable; skipping tick");
            return result;
        }
    };
    result.due = rows.len();
    for row in rows {
        let message = BoundSendMessage {
            workspace_id: row.workspace_id.clone(),
            enqueued_at: epoch_ms(now),
        };
        match process_send_message(engine, &message).await {
            Ok(_) => result.processed += 1,
            Err(error) => {
                result.failed += 1;
                tracing::error!(%error, workspace_id = row.workspace_id, "[bound-send] failed, will retry");
                let retry = from_epoch_ms(epoch_ms(OffsetDateTime::now_utc()) + 60_000);
                settle(&engine.master, &row.workspace_id, Some(&row), Some(retry)).await;
            }
        }
    }
    result
}

/// What the consumer needs.
pub(crate) struct SendEngine {
    pub master: PgPool,
    pub workspaces: Arc<Workspaces>,
    pub events: EntityEventPublisher,
    pub flags: Arc<dyn DynFlagSource>,
    pub config: BoundConfig,
}

/// What a message did, for the log.
#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) enum SendOutcome {
    Ticked(send::Tick),
    Skipped(String),
}

/// Replaces the due row unless a write path touched it since it was read;
/// otherwise only pulls it forward.
async fn settle(
    master: &PgPool,
    workspace_id: &str,
    row: Option<&DueRow>,
    next: Option<OffsetDateTime>,
) {
    if let Some(row) = row {
        match due_index::settle(master, DUE_KIND, row, next).await {
            Ok(true) => return,
            Ok(false) => {}
            Err(error) => {
                tracing::warn!(%error, workspace_id, "[BoundSendSweep] could not settle");
            }
        }
    }
    if let Some(next) = next {
        due_index::mark_due(master, DUE_KIND, workspace_id, next).await;
    }
}

/// One message: the workspace's send tick.
pub(crate) async fn process_send_message(
    engine: &SendEngine,
    message: &BoundSendMessage,
) -> Result<SendOutcome, String> {
    let now = OffsetDateTime::now_utc();
    let master = &engine.master;
    let workspace_id = message.workspace_id.as_str();
    let due_row = match due_index::read_due(master, DUE_KIND, workspace_id).await {
        Ok(row) => row,
        Err(error) => {
            tracing::warn!(%error, workspace_id, "[BoundSendSweep] could not read the due row");
            None
        }
    };
    let access = weldsuite_pipeline::read_app_access(master, workspace_id, APP_CODE)
        .await
        .map_err(|e| e.to_string())?;
    let Some(id) = access.workspace_id.clone() else {
        // No such workspace any more: nothing will ever be due here again.
        settle(master, workspace_id, due_row.as_ref(), None).await;
        return Ok(SendOutcome::Skipped("unknown_workspace".to_owned()));
    };
    if access.billing_status == "canceled" {
        let later = from_epoch_ms(epoch_ms(now) + NOT_ALLOWED_RECHECK_MS);
        settle(master, workspace_id, due_row.as_ref(), Some(later)).await;
        return Ok(SendOutcome::Skipped("billing_canceled".to_owned()));
    }
    let tenant: Tenant = engine
        .workspaces
        .tenant(&id)
        .await
        .map_err(|e| e.to_string())?;
    let flags = FlagContext {
        workspace_id: id.clone(),
        clerk_org_id: tenant.clerk_org_id.clone(),
        user_id: "system".to_owned(),
    };
    let sending_enabled = engine
        .flags
        .is_on(weldsuite_catalogs::flags::WELDBOUND_SENDING, &flags)
        .await;
    if !sending_enabled {
        let later = from_epoch_ms(epoch_ms(now) + KILL_SWITCH_RECHECK_MS);
        settle(master, workspace_id, due_row.as_ref(), Some(later)).await;
        return Ok(SendOutcome::Skipped("kill_switch".to_owned()));
    }
    let event_ctx = EventContext::new(
        tenant.clerk_org_id.clone().unwrap_or_else(|| id.clone()),
        "system",
        EventSource::System,
    );
    let tick = send::run_workspace(&TickDeps {
        tenant: &tenant.db,
        master,
        workspace_id: &id,
        config: &engine.config,
        sending_enabled,
        events: &engine.events,
        event_ctx: &event_ctx,
        now,
        budget: TICK_BUDGET,
    })
    .await
    .map_err(|e| e.to_string())?;
    settle(master, workspace_id, due_row.as_ref(), tick.next_due).await;
    if tick.submitted > 0 || tick.finished > 0 {
        tracing::info!(
            workspace_id,
            submitted = tick.submitted,
            finished = tick.finished,
            next_due = tick.next_due.map(iso_timestamp),
            "[bound-send]"
        );
    }
    Ok(SendOutcome::Ticked(tick))
}

/// The `bound-send` subscriber of `weldsuite consume`.
pub(crate) struct BoundSendSubscriber {
    engine: SendEngine,
}

impl BoundSendSubscriber {
    pub(crate) fn new(engine: SendEngine) -> Self {
        Self { engine }
    }
}

impl BatchHandler for BoundSendSubscriber {
    fn handle<'a>(&'a self, batch: &'a [Delivery]) -> BoxFuture<'a, Vec<Disposition>> {
        Box::pin(async move {
            let mut out = Vec::with_capacity(batch.len());
            for delivery in batch {
                let message: BoundSendMessage = match serde_json::from_slice(&delivery.payload) {
                    Ok(message) => message,
                    Err(error) => {
                        tracing::error!(%error, "[bound-send] a message that is not JSON; dropped");
                        out.push(Disposition::Ack);
                        continue;
                    }
                };
                match process_send_message(&self.engine, &message).await {
                    Ok(_) => out.push(Disposition::Ack),
                    Err(error) => {
                        tracing::error!(%error, workspace_id = message.workspace_id, "[bound-send] failed, will retry");
                        out.push(Disposition::retry(error));
                    }
                }
            }
            out
        })
    }
}

/// Delivery events of WeldBound's mail, applied to the sends and
/// subscriptions of their workspace.
pub(crate) struct BoundEvents {
    pub master: PgPool,
    pub workspaces: Arc<Workspaces>,
    pub events: EntityEventPublisher,
}

impl BoundEvents {
    async fn apply_one(
        &self,
        tenants: &mut HashMap<String, Option<Tenant>>,
        workspace_id: &str,
        send_id: &str,
        event: &DeliveryEvent,
    ) -> Result<(), String> {
        if !tenants.contains_key(workspace_id) {
            let opened = match self.workspaces.tenant(workspace_id).await {
                Ok(tenant) => Some(tenant),
                Err(weldsuite_db::WorkspaceError::NotFound) => None,
                Err(error) => return Err(error.to_string()),
            };
            tenants.insert(workspace_id.to_owned(), opened);
        }
        let Some(Some(tenant)) = tenants.get(workspace_id) else {
            return Ok(());
        };
        let applied = delivery::apply(
            &tenant.db,
            &self.master,
            &tenant.workspace_id,
            send_id,
            event,
        )
        .await
        .map_err(|e| e.to_string())?;
        if !applied.changed {
            return Ok(());
        }
        let ctx = EventContext::new(
            tenant
                .clerk_org_id
                .clone()
                .unwrap_or_else(|| tenant.workspace_id.clone()),
            "system",
            EventSource::System,
        );
        for row in &applied.cleaned {
            publish_entity_event(
                &self.events,
                &ctx,
                BOUND_SUBSCRIPTION_CLEANED,
                &row.id,
                &weldsuite_bound::weldsuite_bound_domain::consent::subscription_event_data(row),
            );
        }
        for row in &applied.complained {
            publish_entity_event(
                &self.events,
                &ctx,
                BOUND_SUBSCRIPTION_COMPLAINED,
                &row.id,
                &weldsuite_bound::weldsuite_bound_domain::consent::subscription_event_data(row),
            );
        }
        if let Some((campaign_id, reason)) = &applied.paused_campaign {
            publish_entity_event(
                &self.events,
                &ctx,
                BOUND_CAMPAIGN_PAUSED,
                campaign_id,
                &serde_json::json!({ "id": campaign_id, "status": "paused", "pauseReason": reason }),
            );
        }
        Ok(())
    }
}

impl TaggedDeliveryEvents for BoundEvents {
    fn handle<'a>(&'a self, events: &'a [ParsedSendingEvent]) -> BoxFuture<'a, Result<(), String>> {
        Box::pin(async move {
            let mut tenants: HashMap<String, Option<Tenant>> = HashMap::new();
            for parsed in events {
                let Some((workspace_id, send_id)) =
                    parsed.tag.as_deref().and_then(delivery::parse_tag)
                else {
                    continue;
                };
                let Some(event) = DeliveryEvent::from_parsed(parsed) else {
                    continue;
                };
                self.apply_one(&mut tenants, workspace_id, send_id, &event)
                    .await?;
            }
            Ok(())
        })
    }
}
