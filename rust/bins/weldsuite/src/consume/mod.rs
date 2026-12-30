//! `weldsuite consume`: the entity-event hub subscribers on NATS `JetStream`
//! (P4 4f; EVT-001 on Kubernetes). The Kubernetes counterpart of
//! entity-events-worker and the queue consumers it fans out to.
//!
//! Stream layout:
//!
//! - **Hub** `ENTITY_EVENTS` (`entity-events.<entityType>.<action>`), which
//!   `serve` publishes to: limits retention, seven days, a two-minute
//!   duplicate window on `Nats-Msg-Id` = the event id. Every subscriber is a
//!   durable pull consumer on it named by its registry id (`audit`,
//!   `search-index`, `webhooks`, `realtime`), so the stream itself is the
//!   fan-out.
//! - **Dead letters** `ENTITY_EVENTS_DLQ` (`entity-events-dlq.<subscriber>.
//!   <entityType>.<action>`), fourteen days: a message a subscriber failed on
//!   `max_retries + 1` times, with headers naming the subscriber, the hub
//!   sequence, the deliveries and the last error.
//!
//! The `analytics` subscriber, when the lakehouse is set up
//! (`S3_BUCKET_PANEL`), is the lakehouse writer on the hub
//! (`analytics_writer`, ADR EVT-023): every app's events into
//! `analytics.entity_events_v1`, the app analytics history, one replica
//! under a Valkey lease. Without the lakehouse it doesn't run, and the
//! events age out of the hub after seven days.
//!
//! - **WeldReach sends** `REACH_SEND` (`reach.send`), with
//!   `REACH_SEND_QUEUE=nats`: `weldsuite cron reach-send-sweep` publishes
//!   one message per workspace with outreach due; the `reach-send`
//!   subscriber runs that workspace's send tick (the reach-send queue).
//!   Dead letters go to `REACH_SEND_DLQ`.
//! - **WeldBound sends** `BOUND_SEND` (`bound.send`), with
//!   `BOUND_SEND_QUEUE=nats`: `weldsuite cron bound-send-sweep` publishes
//!   one message per workspace with campaigns due; the `bound-send`
//!   subscriber runs that workspace's send tick. Dead letters go to
//!   `BOUND_SEND_DLQ`.
//! - **The WeldReach warmup network** `REACH_WARMUP` (`reach.warmup.send`,
//!   `reach.warmup.engage`), with `REACH_WARMUP_QUEUE=nats`:
//!   `weldsuite cron reach-warmup-dispatch` publishes the warmup messages
//!   due to be sent or engaged; the `reach-warmup-send` and
//!   `reach-warmup-engage` subscribers send them over SMTP and engage them
//!   over IMAP (the reach-warmup-send / -engage queues). Dead letters go to
//!   `REACH_WARMUP_DLQ`.
//! - **Delivery events** `MAIL_SENDING_EVENTS` (`mail.sending-events`), when
//!   WeldMail is served: the EU edition's MTA publishes delivered, deferred,
//!   bounced and complained events in Cloudflare Email Sending's shape; the
//!   `mail-sending-events` subscriber applies them to the outbound ledgers
//!   and the tenant databases (mail-api's `mail-sending-events` queue,
//!   MAIL-011). Dead letters go to `MAIL_SENDING_EVENTS_DLQ`.
//!
//! - **WeldPanel's rows** `PANEL_EVENTS` (`panel.events.v1.<ws>`) and
//!   `PANEL_STATE` (`panel.{identities,people,groups,replays,bots}.v1.<ws>`),
//!   which the collector publishes to, when `S3_BUCKET_PANEL` is set: the
//!   `panel-writer` subscriber commits them to WeldPanel's Iceberg tables
//!   (`lake_writer`, ADR EVT-019), one replica per table under a Valkey
//!   lease. Bad rows go to `PANEL_DLQ`.
//! - **WeldPanel's project state** `PANEL_STATE` (`panel.ops.v1.<ws>`): the
//!   calls the collector makes where panel-ingest calls the `PanelProject`
//!   Durable Object. The `panel-state` subscriber applies them to the
//!   producing workspace's tenant tables in stream order and publishes the
//!   rows they write back to `PANEL_STATE` (`panel_state`), one replica
//!   under a Valkey lease. Dead letters go to `PANEL_DLQ`.
//!
//! The process serves `/livez`, `/readyz` (master database and NATS answer,
//! not draining) and `/health` on `PORT`, and `/metrics` on `METRICS_ADDR`
//! (`crate::monitoring`: each consumer's messages by outcome, the webhook
//! retry sweep's runs, the database pools). On SIGTERM it stops fetching,
//! finishes the batches in hand within `CONSUME_DRAIN_SECONDS` and exits.
//! The audit log stream flushes those batches left behind (they run a few
//! seconds after a batch, once its rows have settled) are waited for inside
//! the same deadline.

mod analytics_writer;
mod config;
mod dmarc;
pub(crate) mod lake_writer;
mod panel_crm;
mod panel_state;

use std::process::ExitCode;
use std::sync::Arc;
use std::sync::atomic::{AtomicBool, Ordering};
use std::time::{Duration, Instant};

use axum::Router;
use axum::extract::State;
use axum::http::StatusCode;
use axum::response::{IntoResponse, Response};
use axum::routing::get;
use sea_orm::sea_query::{Alias, Func, Query};
use sea_orm::{ConnectionTrait, DbErr};
use serde_json::json;
use tokio::sync::watch;
use weldsuite_adapters_oss::{
    ConsumerSpec, JetStreamEventBus, NatsOptions, OpenAiEmbeddings, OpenAiEmbeddingsOptions,
    ValkeyRealtime, connect_valkey, dead_letter_stream_config, ensure_consumer,
    entity_events_stream_config, run_consumer,
};
use weldsuite_db::{OrmConn, PgPool, Workspaces, master_pool, orm_error};
use weldsuite_ports::{BatchHandler, DynFileStore, DynJobs, DynRealtimePublisher, Embeddings};
use weldsuite_subscribers::audit::LOCKED_MAX_RETRIES;
use weldsuite_subscribers::{
    AuditStreamSender, AuditSubscriber, PendingStreamFlushes, RealtimeSubscriber, Routed,
    SearchSubscriber, Subscriber, Tenants, WebhookHttp, WebhooksSubscriber, WorkspaceTenants,
    filter_subject, run_webhook_retry_sweep, subscriber,
};

use config::{
    ANALYTICS, BOL_SYNC, BOOKS_INSTALLMENTS, BOOKS_OCR, BOUND_SEND, CRM_SIGNALS, HR_TASKS,
    MAIL_INBOUND, MAIL_SENDING_EVENTS, MONEYBIRD_SYNC, MailSendingEventsConfig, PANEL_STATE,
    PANEL_WRITER, REACH_SEND, REACH_WARMUP_ENGAGE, REACH_WARMUP_SEND,
};
pub(crate) use config::{ConsumeConfig, MailInboundConfig};

type Error = Box<dyn std::error::Error>;

/// Pause before retry 1, 2 and 3 of a failed delivery (the queues retried
/// at once; a short backoff spares a sink that is briefly down).
const RETRY_BACKOFF: [Duration; 3] = [
    Duration::from_secs(5),
    Duration::from_secs(30),
    Duration::from_secs(120),
];

/// Completed event ids each consumer remembers (EVT-002 dedupe).
const DEDUPE_CAPACITY: usize = 10_000;

/// The advisory lock that lets one `consume` pod at a time run the webhook
/// retry sweep ("WELDWRTY").
const WEBHOOK_SWEEP_LOCK: i64 = 0x5745_4c44_5752_5459;

/// Entry point of `weldsuite consume`.
pub(crate) fn run() -> ExitCode {
    let config = match ConsumeConfig::from_env() {
        Ok(config) => config,
        Err(error) => {
            eprintln!("{error}");
            return ExitCode::from(78); // EX_CONFIG
        }
    };
    let telemetry = crate::telemetry::init(config.log_format, "info");
    let runtime = match tokio::runtime::Builder::new_multi_thread()
        .enable_all()
        .build()
    {
        Ok(runtime) => runtime,
        Err(error) => {
            tracing::error!(%error, "cannot start the async runtime");
            return ExitCode::FAILURE;
        }
    };
    let code = match runtime.block_on(consume(config)) {
        Ok(()) => ExitCode::SUCCESS,
        Err(error) => {
            tracing::error!(%error, "consume stopped");
            ExitCode::FAILURE
        }
    };
    telemetry.shutdown();
    code
}

/// How a subscriber consumes the hub, from its registry row.
pub(crate) fn consumer_spec(sub: &Subscriber, config: &ConsumeConfig) -> ConsumerSpec {
    let ack_wait = match sub.id {
        "search-index" | "webhooks" => Duration::from_secs(120),
        _ => Duration::from_secs(60),
    };
    ConsumerSpec {
        stream: config.stream.clone(),
        durable: sub.id.to_owned(),
        description: format!(
            "WeldSuite {} subscriber (the {} queue in Global)",
            sub.id, sub.queue
        ),
        filter_subject: filter_subject(sub.topics, &config.subject_prefix),
        deliver_new_only: sub.id == "realtime",
        max_retries: sub.max_retries,
        max_deferrals: if sub.id == "audit" {
            LOCKED_MAX_RETRIES
        } else {
            0
        },
        retry_backoff: RETRY_BACKOFF.to_vec(),
        ack_wait,
        batch_size: sub.batch_size,
        batch_wait: Duration::from_secs(sub.batch_timeout_seconds),
        workers: sub.concurrency,
        dead_letter_subject: format!("{}-dlq.{}", config.subject_prefix, sub.id),
        dedupe_capacity: DEDUPE_CAPACITY,
    }
}

/// How the `moneybird-sync` subscriber consumes the hub (ADR INT-013): new
/// events only (a first start replays nothing), one worker so a
/// workspace's passes don't race, and a long acknowledgement window (a pass
/// talks to Moneybird, up to its request budget per connection).
pub(crate) fn moneybird_sync_spec(config: &ConsumeConfig) -> ConsumerSpec {
    ConsumerSpec {
        stream: config.stream.clone(),
        durable: MONEYBIRD_SYNC.to_owned(),
        description: "WeldSuite Moneybird two-way sync (INT-013, Rust only)".to_owned(),
        filter_subject: filter_subject(
            weldsuite_core_integrations::MONEYBIRD_SYNC_TOPICS,
            &config.subject_prefix,
        ),
        deliver_new_only: true,
        max_retries: 3,
        max_deferrals: 0,
        retry_backoff: RETRY_BACKOFF.to_vec(),
        ack_wait: Duration::from_secs(600),
        batch_size: 10,
        batch_wait: Duration::from_secs(2),
        workers: 1,
        dead_letter_subject: format!("{}-dlq.{MONEYBIRD_SYNC}", config.subject_prefix),
        dedupe_capacity: DEDUPE_CAPACITY,
    }
}

/// How the `bol-sync` subscriber consumes the hub: new events only, one
/// worker so a workspace's passes don't race, and a long acknowledgement
/// window (a pass talks to bol).
pub(crate) fn bol_sync_spec(config: &ConsumeConfig) -> ConsumerSpec {
    ConsumerSpec {
        durable: BOL_SYNC.to_owned(),
        description: "WeldSuite stock and shipments to bol (Rust only)".to_owned(),
        filter_subject: filter_subject(
            weldsuite_core_integrations::BOL_SYNC_TOPICS,
            &config.subject_prefix,
        ),
        dead_letter_subject: format!("{}-dlq.{BOL_SYNC}", config.subject_prefix),
        ..moneybird_sync_spec(config)
    }
}

/// How the `crm-signals` subscriber consumes the hub (ADR CRM-010): new
/// events only, and one worker so two events about one customer don't race.
pub(crate) fn crm_signals_spec(config: &ConsumeConfig) -> ConsumerSpec {
    ConsumerSpec {
        durable: CRM_SIGNALS.to_owned(),
        description: "WeldSuite signals for the WeldCRM Inbox (CRM-010, Rust only)".to_owned(),
        filter_subject: filter_subject(weldsuite_crm::CRM_SIGNALS_TOPICS, &config.subject_prefix),
        ack_wait: Duration::from_secs(120),
        batch_size: 50,
        dead_letter_subject: format!("{}-dlq.{CRM_SIGNALS}", config.subject_prefix),
        ..moneybird_sync_spec(config)
    }
}

/// How the `hr-tasks` subscriber consumes the hub: new events only, and one
/// worker, so quick toggles of one task land in order.
pub(crate) fn hr_tasks_spec(config: &ConsumeConfig) -> ConsumerSpec {
    ConsumerSpec {
        durable: HR_TASKS.to_owned(),
        description: "WeldSuite WeldFlow tasks to WeldHR checklists (Rust only)".to_owned(),
        filter_subject: filter_subject(weldsuite_hr::HR_TASKS_TOPICS, &config.subject_prefix),
        dead_letter_subject: format!("{}-dlq.{HR_TASKS}", config.subject_prefix),
        batch_wait: Duration::from_secs(1),
        ..moneybird_sync_spec(config)
    }
}

/// The `crm-signals` subscriber, narrowed to its topics.
fn crm_signals_handler(
    config: &ConsumeConfig,
    tenants: &Arc<dyn Tenants>,
    master: &PgPool,
    services: &Services,
) -> Arc<dyn BatchHandler> {
    let (events, _) = connector_ports(config, services);
    Arc::new(Routed::new(
        weldsuite_crm::CRM_SIGNALS_TOPICS,
        Arc::new(weldsuite_crm::CrmSignalsSubscriber::new(
            Arc::clone(tenants),
            master.clone(),
            events,
        )),
    ))
}

/// The publisher and HTTP client of a subscriber that talks to a connector.
fn connector_ports(
    config: &ConsumeConfig,
    services: &Services,
) -> (
    weldsuite_events::EntityEventPublisher,
    Option<weldsuite_ports::OutboundHttp>,
) {
    let bus: Arc<dyn weldsuite_ports::DynEventBus> = Arc::new(services.bus.clone());
    let events = weldsuite_events::EntityEventPublisher::new(
        Some(bus),
        weldsuite_events::TaskTracker::new(),
    )
    .with_subject_prefix(&config.subject_prefix);
    let http = weldsuite_adapters_oss::ReqwestOutbound::new(Duration::from_secs(30))
        .ok()
        .map(|client| weldsuite_ports::OutboundHttp(Arc::new(client)));
    (events, http)
}

/// The `bol-sync` subscriber, narrowed to its topics.
fn bol_sync_handler(
    config: &ConsumeConfig,
    tenants: &Arc<dyn Tenants>,
    services: &Services,
) -> Arc<dyn BatchHandler> {
    let (events, http) = connector_ports(config, services);
    Arc::new(Routed::new(
        weldsuite_core_integrations::BOL_SYNC_TOPICS,
        Arc::new(weldsuite_core_integrations::BolSyncSubscriber::new(
            Arc::clone(tenants),
            config.keyring.clone(),
            http,
            events,
        )),
    ))
}

/// The `hr-tasks` subscriber, narrowed to its topics.
fn hr_tasks_handler(
    config: &ConsumeConfig,
    tenants: &Arc<dyn Tenants>,
    services: &Services,
) -> Arc<dyn BatchHandler> {
    let (events, _) = connector_ports(config, services);
    Arc::new(Routed::new(
        weldsuite_hr::HR_TASKS_TOPICS,
        Arc::new(weldsuite_hr::HrTasksSubscriber::new(
            Arc::clone(tenants),
            events,
        )),
    ))
}

/// The `moneybird-sync` subscriber, narrowed to its topics.
fn moneybird_sync_handler(
    config: &ConsumeConfig,
    tenants: &Arc<dyn Tenants>,
    master: &PgPool,
    services: &Services,
) -> Arc<dyn BatchHandler> {
    let (events, http) = connector_ports(config, services);
    let subscriber = weldsuite_core_integrations::MoneybirdSyncSubscriber::new(
        Arc::clone(tenants),
        config.keyring.clone(),
        http,
        events,
        Some(master.clone()),
    );
    Arc::new(Routed::new(
        weldsuite_core_integrations::MONEYBIRD_SYNC_TOPICS,
        Arc::new(subscriber),
    ))
}

/// How the `books-ocr` consumer reads the hub (WeldBooks, Rust only): new
/// `accounting_document:created` events only (a first start scans no old
/// document), two workers (a read takes a model call), and a long
/// acknowledgement window.
pub(crate) fn books_ocr_spec(config: &ConsumeConfig) -> ConsumerSpec {
    ConsumerSpec {
        stream: config.stream.clone(),
        durable: BOOKS_OCR.to_owned(),
        description: "WeldBooks OCR on arrival (Rust only)".to_owned(),
        filter_subject: filter_subject(
            weldsuite_books_purchases::BOOKS_OCR_TOPICS,
            &config.subject_prefix,
        ),
        deliver_new_only: true,
        max_retries: 3,
        max_deferrals: 0,
        retry_backoff: RETRY_BACKOFF.to_vec(),
        ack_wait: Duration::from_secs(600),
        batch_size: 2,
        batch_wait: Duration::from_secs(2),
        workers: 2,
        dead_letter_subject: format!("{}-dlq.{BOOKS_OCR}", config.subject_prefix),
        dedupe_capacity: DEDUPE_CAPACITY,
    }
}

/// The `books-ocr` consumer, narrowed to its topic. `None` (and why, in the
/// log) without AI or without the file buckets: it could read nothing.
fn books_ocr_handler(
    config: &ConsumeConfig,
    tenants: &Arc<dyn Tenants>,
    master: &PgPool,
    services: &Services,
) -> Option<Arc<dyn BatchHandler>> {
    let Some(ai) = services.ai.clone() else {
        tracing::info!("books-ocr: AI is off; documents are not read on arrival");
        return None;
    };
    let Some(files) = &config.files else {
        tracing::info!(
            "books-ocr: S3_ENDPOINT and the file buckets are not set; documents are not read on arrival"
        );
        return None;
    };
    let stores = reqwest::Client::builder()
        .connect_timeout(Duration::from_secs(10))
        .timeout(Duration::from_secs(120))
        .build()
        .ok()
        .and_then(|client| {
            let open = |options: &weldsuite_adapters_oss::S3Options| {
                weldsuite_adapters_oss::S3FileStore::new(options, client.clone())
                    .ok()
                    .map(|store| store.with_read_limit(crate::infra::WHOLE_READ_LIMIT))
            };
            let private = open(&files.private)?;
            let public = files.public().and_then(|options| open(&options));
            Some(weldsuite_ports::FileStores {
                private: Arc::new(private) as Arc<dyn DynFileStore>,
                public: public.map(|store| Arc::new(store) as Arc<dyn DynFileStore>),
            })
        });
    let Some(stores) = stores else {
        tracing::warn!(
            "books-ocr: the file store could not be built; documents are not read on arrival"
        );
        return None;
    };
    let bus: Arc<dyn weldsuite_ports::DynEventBus> = Arc::new(services.bus.clone());
    let events = weldsuite_events::EntityEventPublisher::new(
        Some(bus),
        weldsuite_events::TaskTracker::new(),
    )
    .with_subject_prefix(&config.subject_prefix);
    let mut books = weldsuite_books_domain::http::BooksState::new(events);
    books.files = Some(stores);
    books.master = Some(master.clone());
    books.ai = Some(ai);
    books.keyring = config.keyring.clone();
    let subscriber =
        weldsuite_books_purchases::OcrOnArrivalSubscriber::new(Arc::clone(tenants), books);
    Some(Arc::new(Routed::new(
        weldsuite_books_purchases::BOOKS_OCR_TOPICS,
        Arc::new(subscriber),
    )))
}

/// How the `books-installments` consumer reads the hub (WeldBooks, Rust only):
/// new `project_milestone:completed` events, one worker so a milestone's
/// installments are drafted one after another.
pub(crate) fn books_installments_spec(config: &ConsumeConfig) -> ConsumerSpec {
    ConsumerSpec {
        durable: BOOKS_INSTALLMENTS.to_owned(),
        description: "WeldBooks installments of a completed milestone (Rust only)".to_owned(),
        filter_subject: filter_subject(
            weldsuite_books_sales::INSTALLMENT_TOPICS,
            &config.subject_prefix,
        ),
        ack_wait: Duration::from_secs(120),
        batch_size: 5,
        workers: 1,
        dead_letter_subject: format!("{}-dlq.{BOOKS_INSTALLMENTS}", config.subject_prefix),
        ..books_ocr_spec(config)
    }
}

/// The `books-installments` consumer, narrowed to its topic.
fn books_installments_handler(
    config: &ConsumeConfig,
    tenants: &Arc<dyn Tenants>,
    master: &PgPool,
    services: &Services,
) -> Arc<dyn BatchHandler> {
    let (events, http) = connector_ports(config, services);
    let mut books = weldsuite_books_domain::http::BooksState::new(events);
    books.master = Some(master.clone());
    books.keyring = config.keyring.clone();
    books.http = http;
    books.realtime.clone_from(&services.realtime);
    books.env = crate::routes::books::books_env();
    Arc::new(Routed::new(
        weldsuite_books_sales::INSTALLMENT_TOPICS,
        Arc::new(weldsuite_books_sales::InstallmentsSubscriber::new(
            Arc::clone(tenants),
            books,
        )),
    ))
}

/// How the `mail-inbound` subscriber consumes its stream: one message at a
/// time per worker (a message can be large and fan out to many
/// mailboxes), a long acknowledgement window, retries with backoff for a
/// storage failure, then the dead-letter stream.
pub(crate) fn mail_inbound_spec(inbound: &MailInboundConfig) -> ConsumerSpec {
    ConsumerSpec {
        stream: inbound.stream.clone(),
        durable: MAIL_INBOUND.to_owned(),
        description: "WeldSuite inbound mail (mail-inbound-worker in Global, MAIL-010)".to_owned(),
        filter_subject: inbound.subject.clone(),
        deliver_new_only: false,
        max_retries: 10,
        max_deferrals: 0,
        retry_backoff: RETRY_BACKOFF.to_vec(),
        ack_wait: Duration::from_secs(300),
        batch_size: 1,
        batch_wait: Duration::from_secs(5),
        workers: 4,
        dead_letter_subject: "mail-inbound-dlq".to_owned(),
        dedupe_capacity: DEDUPE_CAPACITY,
    }
}

/// The `mail-inbound` subscriber's ports, built from the shared services.
fn mail_inbound_handler(
    inbound: &MailInboundConfig,
    workspaces: &Arc<Workspaces>,
    services: &Services,
    subject_prefix: &str,
) -> Result<Arc<dyn BatchHandler>, Error> {
    let client = reqwest::Client::builder()
        .connect_timeout(Duration::from_secs(10))
        .timeout(Duration::from_secs(120))
        .build()?;
    let spool: Arc<dyn DynFileStore> = Arc::new(weldsuite_adapters_oss::S3FileStore::new(
        &inbound.mail,
        client.clone(),
    )?);
    let storage = inbound.file_store(&client)?;
    let bus: Arc<dyn weldsuite_ports::DynEventBus> = Arc::new(services.bus.clone());
    let http = weldsuite_adapters_oss::ReqwestOutbound::new(Duration::from_secs(15))
        .ok()
        .map(|client| weldsuite_ports::OutboundHttp(Arc::new(client)));
    let ctx = weldsuite_mail_inbound::InboundContext {
        master: workspaces.master().clone(),
        tenants: Arc::new(weldsuite_mail_inbound::WorkspaceDbs(Arc::clone(workspaces))),
        storage,
        public_url: inbound.public_url.clone(),
        mail_storage: Some(Arc::clone(&spool)),
        realtime: services.realtime.clone(),
        events: weldsuite_events::EntityEventPublisher::new(
            Some(bus),
            weldsuite_events::TaskTracker::new(),
        )
        .with_subject_prefix(subject_prefix),
        http,
        fan_out: weldsuite_mail_inbound::FanOut::from_catalog(),
        assignment_router: Some(crate::routes::desk_assignment_router()),
        // The auto-labels (feature `mail`); without AI they label nothing.
        ai: services.ai.clone(),
        // Attachments through clamd (`CLAMD_ADDRESS`); without it, none.
        scanner: inbound.clamd.as_ref().map(config::ClamdConfig::scanner),
    };
    if ctx.scanner.is_none() {
        tracing::info!("mail-inbound: CLAMD_ADDRESS is not set; attachments are not scanned");
    }
    if !ctx.fan_out.books {
        tracing::info!(
            "mail-inbound: WeldBooks is not served here; accounting inboxes are skipped"
        );
    }
    let outlook_ctx = ctx.clone();
    let reach = reach_inbound(inbound, workspaces, &ctx, services.ai.clone());
    let dmarc = dmarc_reports(inbound, workspaces, &ctx);
    let mail: Arc<dyn BatchHandler> = Arc::new(weldsuite_mail_inbound::MailInboundSubscriber::new(
        ctx,
        Arc::clone(&spool),
    ));
    let mail: Arc<dyn BatchHandler> = match reach {
        Some(reach) => Arc::new(weldsuite_reach::inbound::ReachInboundRouter {
            reach,
            mail,
            spool: Arc::clone(&spool),
        }),
        None => mail,
    };
    let mail: Arc<dyn BatchHandler> = match dmarc {
        Some(dmarc) => Arc::new(weldsuite_mail_inbound::dmarc::DmarcReportRouter {
            dmarc: Arc::new(dmarc),
            mail,
            spool,
        }),
        None => mail,
    };
    // The reads of mailboxes connected at Outlook (ADR MAIL-022).
    Ok(Arc::new(weldsuite_mail_outlook::OutlookMailRouter {
        outlook: crate::routes::outlook_mail(),
        ctx: outlook_ctx,
        bus: Arc::new(services.bus.clone()),
        cache: services
            .cache
            .clone()
            .unwrap_or_else(|| Arc::new(weldsuite_ports::MemoryCache::new())),
        subject: inbound.subject.clone(),
        mail,
    }))
}

/// DMARC aggregate reports at `MAIL_DMARC_REPORTS_ADDRESS` (ADR MAIL-015),
/// taken out of `mail.inbound` before any mailbox sees them.
fn dmarc_reports(
    inbound: &MailInboundConfig,
    workspaces: &Arc<Workspaces>,
    ctx: &weldsuite_mail_inbound::InboundContext,
) -> Option<weldsuite_mail_inbound::dmarc::DmarcReports> {
    use weldsuite_mail_inbound::dmarc::{NoAddresses, SendingAddresses};
    let config = inbound.dmarc.as_ref()?;
    let addresses: Arc<dyn SendingAddresses> = match (&config.mta_api, &ctx.http) {
        (Some((url, secret)), Some(http)) => Arc::new(dmarc::MtaAddresses::new(
            weldsuite_mail_domain::mta_domains::MtaDomainApi::new(
                http.clone(),
                url,
                secret.clone(),
            ),
        )),
        _ => Arc::new(NoAddresses),
    };
    tracing::info!(
        address = %config.address,
        operator_domains = ?config.operator_domains,
        "mail-inbound: DMARC reports at the report address are filed, not delivered"
    );
    Some(weldsuite_mail_inbound::dmarc::DmarcReports {
        address: config.address.clone(),
        operator_domains: config.operator_domains.clone(),
        master: workspaces.master().clone(),
        tenants: Arc::new(weldsuite_mail_inbound::WorkspaceDbs(Arc::clone(workspaces))),
        events: ctx.events.clone(),
        notifier: weldsuite_notifications::Notifier {
            realtime: ctx.realtime.clone(),
            presence: None,
            mail: None,
            http: ctx.http.clone(),
            apns: None,
        },
        addresses,
        names: Arc::new(dmarc::ResolverNames::system()),
    })
}

/// How the `mail-sending-events` subscriber consumes its stream: mail-api's
/// queue consumer (batches of 50 within ten seconds, three retries, then
/// the dead letters), with the hub's backoff between retries.
pub(crate) fn mail_sending_events_spec(events: &MailSendingEventsConfig) -> ConsumerSpec {
    ConsumerSpec {
        stream: events.stream.clone(),
        durable: MAIL_SENDING_EVENTS.to_owned(),
        description: "WeldSuite delivery events from the MTA (the mail-sending-events queue in Global, MAIL-011)".to_owned(),
        filter_subject: events.subject.clone(),
        deliver_new_only: false,
        max_retries: 3,
        max_deferrals: 0,
        retry_backoff: RETRY_BACKOFF.to_vec(),
        ack_wait: Duration::from_secs(120),
        batch_size: 50,
        batch_wait: Duration::from_secs(10),
        workers: 2,
        dead_letter_subject: "mail-sending-events-dlq".to_owned(),
        dedupe_capacity: DEDUPE_CAPACITY,
    }
}

/// The MTA's delivery events stream: a file stream, a week, a two-minute
/// duplicate window on `Nats-Msg-Id` (the MTA's outbox row).
fn mail_sending_events_stream_config(
    events: &MailSendingEventsConfig,
    replicas: usize,
) -> async_nats::jetstream::stream::Config {
    async_nats::jetstream::stream::Config {
        name: events.stream.clone(),
        description: Some("Delivery events published by the MTA (MAIL-011)".to_owned()),
        subjects: vec![events.subject.clone()],
        storage: async_nats::jetstream::stream::StorageType::File,
        max_age: Duration::from_hours(7 * 24),
        duplicate_window: Duration::from_secs(120),
        num_replicas: replicas.max(1),
        ..async_nats::jetstream::stream::Config::default()
    }
}

/// The `mail-sending-events` subscriber: the master database, the tenant
/// databases, and the outbound ledgers `serve` keeps on Valkey (without
/// `VALKEY_URL` they live in each `serve` process, out of reach, and the
/// events only reach the tenant databases).
fn mail_sending_events_handler(
    config: &ConsumeConfig,
    master: &PgPool,
    workspaces: &Arc<Workspaces>,
    bus: &JetStreamEventBus,
) -> Result<Arc<dyn BatchHandler>, Error> {
    use weldsuite_mail_domain::outbound::{LedgerDeps, OutboundLedger, StoreLedger, clock};
    let ledger: Option<Arc<dyn OutboundLedger>> = if let Some(url) = &config.valkey_url {
        let store = weldsuite_adapters_oss::ValkeyLedgerStore::from_url(
            url,
            config.valkey_ledger_prefix.clone(),
        )?;
        Some(Arc::new(StoreLedger::new(LedgerDeps {
            store: Arc::new(store),
            master: Some(master.clone()),
            flags: Some(flag_source(config, master)),
            reviews: None,
            daily_quota: None,
            clock: clock::system_clock(),
        })))
    } else {
        tracing::warn!("VALKEY_URL is not set: delivery events do not reach the outbound ledgers");
        None
    };
    let tenants = Arc::clone(workspaces);
    let tenants: weldsuite_mail::scheduled::TenantDatabases = Arc::new(move |reference: String| {
        let tenants = Arc::clone(&tenants);
        Box::pin(async move {
            tenants
                .tenant(&reference)
                .await
                .map(|tenant| tenant.db)
                .map_err(|error| error.to_string())
        })
    });
    // WeldBound's events (tag `bound.<workspace>.<send>`) go to its own
    // handler: the mail module knows nothing of campaigns.
    let events_bus: Arc<dyn weldsuite_ports::DynEventBus> = Arc::new(bus.clone());
    let bound = crate::bound::BoundEvents {
        master: master.clone(),
        workspaces: Arc::clone(workspaces),
        events: weldsuite_events::EntityEventPublisher::new(
            Some(events_bus),
            weldsuite_events::TaskTracker::new(),
        )
        .with_subject_prefix(&config.subject_prefix),
    };
    Ok(Arc::new(
        weldsuite_mail::consumers::SendingEventsSubscriber::new(
            master.clone(),
            ledger,
            Arc::new(weldsuite_mail::consumers::ClosureTenants(tenants)),
        )
        .with_tagged(Arc::new(bound)),
    ))
}

/// Feature flags from the master database (`FEATURE_FLAGS=master-db`), or
/// every flag at its default.
fn flag_source(config: &ConsumeConfig, master: &PgPool) -> Arc<dyn weldsuite_ports::DynFlagSource> {
    match config.master_db_flags {
        Some(refresh) => Arc::new(weldsuite_adapters_oss::MasterDbFlagSource::new(
            master.clone(),
            refresh,
        )),
        None => Arc::new(weldsuite_ports::DefaultFlags),
    }
}

/// WeldReach's reply path on `mail.inbound`: `reply+<token>@REACH_INBOUND_DOMAIN`
/// goes to WeldReach, when the module is served and the domain set.
fn reach_inbound(
    inbound: &MailInboundConfig,
    workspaces: &Arc<Workspaces>,
    ctx: &weldsuite_mail_inbound::InboundContext,
    ai: Option<weldsuite_ai::Ai>,
) -> Option<weldsuite_reach::inbound::ReachInbound> {
    let served = weldsuite_catalogs::api_modules()
        .iter()
        .any(|m| m.id == "reach" && m.rust);
    let domain = inbound.reach_domain.clone().filter(|_| served)?;
    tracing::info!(
        domain,
        "mail-inbound: WeldReach replies are routed to WeldReach"
    );
    let tenants = Arc::clone(workspaces);
    Some(weldsuite_reach::inbound::ReachInbound {
        master: workspaces.master().clone(),
        tenants: Arc::new(move |reference: String| {
            let tenants = Arc::clone(&tenants);
            Box::pin(async move {
                tenants
                    .tenant(&reference)
                    .await
                    .map(|tenant| tenant.db)
                    .map_err(|error| error.to_string())
            })
        }),
        storage: ctx.storage.clone(),
        events: ctx.events.clone(),
        inbound_domain: domain,
        // Replies are labelled by the install's AI, metered on the master
        // database's wallet.
        classifier: ai.map(|ai| weldsuite_reach::inbound::classify::ReplyClassifier {
            ai,
            master: Some(workspaces.master().clone()),
        }),
    })
}

/// The lakehouse writers, `panel-writer` and `analytics`, on the `feeds`
/// of those that run: the store on the master database (its tables made
/// where missing) and a lease per table in Valkey
/// (`weldsuite:lease:<subscriber>:<table>`).
async fn lake_writer(
    panel: &config::PanelWriterConfig,
    config: &ConsumeConfig,
    master: &PgPool,
    services: &Services,
    feeds: Vec<lake_writer::Feed>,
) -> Result<
    (
        Arc<lake_writer::LakeWriter>,
        Vec<(lake_writer::Feed, weldsuite_adapters_oss::ValkeyLease)>,
    ),
    Error,
> {
    let lake = panel.store.lakehouse(master.clone())?;
    lake.ensure_tables().await?;
    let url = config
        .valkey_url
        .as_deref()
        .ok_or("the lakehouse writers need VALKEY_URL")?;
    let valkey = connect_valkey(url).await?;
    let feeds = feeds
        .into_iter()
        .map(|feed| {
            let lease = weldsuite_adapters_oss::ValkeyLease::new(
                valkey.clone(),
                format!(
                    "weldsuite:lease:{}:{}",
                    feed.writer.name(),
                    feed.table_name()
                ),
                &panel.holder,
                panel.settings.lease_ttl,
            );
            (feed, lease)
        })
        .collect();
    let writer = Arc::new(lake_writer::LakeWriter {
        lake,
        jetstream: services.bus.context().clone(),
        settings: panel.settings.clone(),
        tenant_state: Arc::new(lake_writer::NoTenantState),
        master: Some(master.clone()),
    });
    Ok((writer, feeds))
}

/// The `panel-state` subscriber: the tenant databases through the
/// workspaces, the rows back to the bus, the collector's lists and the
/// lease in Valkey.
async fn panel_state(
    panel: &config::PanelWriterConfig,
    config: &ConsumeConfig,
    workspaces: &Arc<Workspaces>,
    services: &Services,
) -> Result<
    (
        Arc<panel_state::StateApplier>,
        weldsuite_adapters_oss::ValkeyLease,
    ),
    Error,
> {
    let url = config
        .valkey_url
        .as_deref()
        .ok_or("panel-state needs VALKEY_URL")?;
    let valkey = connect_valkey(url).await?;
    let settings = panel_state::ApplierSettings::default();
    let lease = weldsuite_adapters_oss::ValkeyLease::new(
        valkey.clone(),
        format!("weldsuite:lease:{}", panel_state::DURABLE),
        &panel.holder,
        settings.lease_ttl,
    );
    let applier = Arc::new(panel_state::StateApplier {
        jetstream: services.bus.context().clone(),
        stream: panel.streams.state.clone(),
        filter: panel_state::all_operations(),
        pools: Arc::new(crate::panel_project::WorkspaceTenantPools(Arc::clone(
            workspaces,
        ))),
        rows: crate::panel_project::rows::RowSink::new(Some(
            Arc::new(services.bus.clone()) as Arc<dyn weldsuite_ports::DynEventBus>
        )),
        valkey: Some(crate::panel_project::PanelValkey::new(
            valkey,
            config.valkey_cache_prefix.clone(),
        )),
        events: connector_ports(config, services).0,
        settings,
    });
    Ok((applier, lease))
}

/// What the probes look at.
#[derive(Clone)]
struct Probe {
    workspaces: Arc<Workspaces>,
    bus: JetStreamEventBus,
    draining: Arc<AtomicBool>,
    environment: String,
    subscribers: Arc<Vec<String>>,
}

fn probes(probe: Probe) -> Router {
    Router::new()
        .route("/livez", get(|| async { "ok" }))
        .route("/readyz", get(readyz))
        .route("/health", get(health))
        .with_state(probe)
}

async fn readyz(State(probe): State<Probe>) -> Response {
    if probe.draining.load(Ordering::Relaxed) {
        return (StatusCode::SERVICE_UNAVAILABLE, "draining").into_response();
    }
    if !probe.bus.is_connected() {
        return (StatusCode::SERVICE_UNAVAILABLE, "nats unavailable").into_response();
    }
    match tokio::time::timeout(Duration::from_secs(2), probe.workspaces.ping_master()).await {
        Ok(Ok(())) => "ok".into_response(),
        _ => (
            StatusCode::SERVICE_UNAVAILABLE,
            "master database unavailable",
        )
            .into_response(),
    }
}

async fn health(State(probe): State<Probe>) -> Response {
    let master = matches!(
        tokio::time::timeout(Duration::from_secs(3), probe.workspaces.ping_master()).await,
        Ok(Ok(()))
    );
    let nats = probe.bus.is_connected();
    let ok = master && nats;
    let body = json!({
        "status": if ok { "pass" } else { "fail" },
        "service": "weldsuite-consume",
        "environment": probe.environment,
        "timestamp": weldsuite_events::iso_timestamp(time::OffsetDateTime::now_utc()),
        "subscribers": *probe.subscribers,
        "checks": {
            "masterDb": if master { "pass" } else { "fail" },
            "nats": if nats { "pass" } else { "fail" },
        },
    });
    let status = if ok {
        StatusCode::OK
    } else {
        StatusCode::SERVICE_UNAVAILABLE
    };
    (status, axum::Json(body)).into_response()
}

/// The handlers to run, by subscriber id; a subscriber whose service is not
/// configured is left out with a warning.
fn handlers(
    config: &ConsumeConfig,
    tenants: &Arc<dyn Tenants>,
    master: &PgPool,
    services: &Services,
    jobs: Option<&Arc<dyn DynJobs>>,
) -> Vec<(&'static Subscriber, Arc<dyn BatchHandler>)> {
    let realtime = services.realtime.as_ref();
    let embeddings = services.embeddings.as_ref();
    let mut out: Vec<(&'static Subscriber, Arc<dyn BatchHandler>)> = Vec::new();
    for id in &config.subscribers {
        let Some(sub) = subscriber(id) else { continue };
        let handler: Arc<dyn BatchHandler> = match id.as_str() {
            // The audit rows, then each workspace's audit log streams (the
            // SIEM push), their tokens opened with the keyring. The push
            // runs behind the batch; the drain waits for it.
            "audit" => Arc::new(
                AuditSubscriber::new(Arc::clone(tenants))
                    .with_streams(services.streams.clone(), config.keyring.clone())
                    .with_pending_stream_flushes(services.stream_flushes.clone()),
            ),
            "webhooks" => Arc::new(WebhooksSubscriber::new(
                Arc::clone(tenants),
                Some(master.clone()),
                services.http.clone(),
            )),
            "weldconnect" => {
                let Some(jobs) = jobs else {
                    tracing::warn!(
                        "RESTATE_INGRESS_URL is not set: the weldconnect subscriber does not run"
                    );
                    continue;
                };
                let runs: Arc<dyn weldsuite_connect::WorkflowRuns> =
                    Arc::new(weldsuite_connect::JobsWorkflowRuns {
                        jobs: Arc::clone(jobs),
                    });
                Arc::new(weldsuite_connect::EntityWorkflowsSubscriber::new(
                    Arc::clone(tenants),
                    Some(runs),
                    master.clone(),
                ))
            }
            // WeldAgent: runs the agents subscribed to an event. Only with AI
            // (ADR AI-011 kept it out until the install has a provider).
            "weldagent" => {
                let Some(ai) = services.ai.clone() else {
                    tracing::warn!("AI is not configured: the weldagent subscriber does not run");
                    continue;
                };
                // With Restate a matched run is a `weldagent.job` that `serve`
                // runs, with the spreadsheet, board and WeldMerge tools.
                // Without it the run is inline here, lacking those three.
                let launcher = match jobs {
                    Some(jobs) => weldsuite_agent::launch::RunLauncher::jobs(Arc::clone(jobs)),
                    None => weldsuite_agent::launch::RunLauncher::inline(
                        Some(ai),
                        weldsuite_agent::run::RunEnv {
                            master: Some(master.clone()),
                            realtime: services.realtime.clone(),
                            sandbox: services.sandboxes.is_some(),
                            sandboxes: services.sandboxes.clone(),
                            // Push for what the tools notify.
                            push_http: crate::routes::shared_outbound(),
                            ..weldsuite_agent::run::RunEnv::default()
                        },
                    ),
                };
                Arc::new(weldsuite_agent::dispatch::WeldAgentSubscriber::new(
                    Arc::clone(tenants),
                    launcher,
                ))
            }
            "realtime" => {
                let Some(realtime) = realtime else {
                    tracing::warn!("VALKEY_URL is not set: the realtime subscriber does not run");
                    continue;
                };
                Arc::new(RealtimeSubscriber::new(
                    Arc::clone(tenants),
                    Arc::clone(realtime),
                ))
            }
            // The install's AI (`search-index`, metered), else the plain
            // endpoint of an install without AI.
            "search-index" => {
                let with_ai = services.ai.clone().and_then(|ai| {
                    SearchSubscriber::with_ai(Arc::clone(tenants), ai, Some(master.clone()))
                });
                if let Some(subscriber) = with_ai {
                    if embeddings.is_some() {
                        tracing::info!(
                            "search-index: embeddings from the install's AI; EMBEDDINGS_URL is not used"
                        );
                    }
                    Arc::new(subscriber)
                } else if let Some(embeddings) = embeddings {
                    Arc::new(SearchSubscriber::new(
                        Arc::clone(tenants),
                        Arc::clone(embeddings),
                    ))
                } else {
                    tracing::warn!(
                        "neither AI with an embedding model nor EMBEDDINGS_URL: the search-index subscriber does not run"
                    );
                    continue;
                }
            }
            _ => continue,
        };
        out.push((sub, Arc::new(Routed::new(sub.topics, handler))));
    }
    out
}

/// What the subscribers talk to besides the databases.
struct Services {
    bus: JetStreamEventBus,
    realtime: Option<Arc<dyn DynRealtimePublisher>>,
    /// The cache in Valkey, as `serve` has it; `None` without `VALKEY_URL`.
    cache: Option<Arc<dyn weldsuite_ports::DynCache>>,
    embeddings: Option<Arc<dyn Embeddings>>,
    /// The install's AI (`crate::ai`), with the settings cache in Valkey;
    /// `None` without `AI_DEFAULT_PROVIDER`.
    #[allow(
        dead_code,
        reason = "the AI subscribers (search index, WeldReach and inbound mail labels) take it as they are ported"
    )]
    ai: Option<weldsuite_ai::Ai>,
    /// WeldAgent's sandbox (`crate::sandbox`), for the weldagent subscriber.
    sandboxes: Option<weldsuite_sandbox::Sandboxes>,
    http: WebhookHttp,
    /// Audit log streams go out under the webhooks' private-network rule.
    streams: AuditStreamSender,
    /// The audit subscriber's stream flushes that are still on their way.
    stream_flushes: PendingStreamFlushes,
}

/// Connects NATS (creating the streams when asked) and Valkey, and builds
/// the embeddings, webhook and audit log stream clients. A configured service that can't be
/// reached fails the start, so a broken pod crash-loops visibly.
/// The queue streams others publish to: WeldReach's, which crons publish to
/// (`REACH_SEND`, the send sweep; `REACH_WARMUP`, the warmup dispatch), and
/// the MTA's delivery events (`MAIL_SENDING_EVENTS`), each with its dead
/// letters, when one of their subscribers runs. Created or updated with
/// `ensure_streams`, otherwise only what is missing is created.
async fn ensure_queue_streams(
    bus: &JetStreamEventBus,
    config: &ConsumeConfig,
) -> Result<(), Error> {
    let runs = |ids: &[&str]| config.subscribers.iter().any(|s| ids.contains(&s.as_str()));
    let mut streams = Vec::new();
    if runs(&[MAIL_SENDING_EVENTS]) {
        let events = &config.mail_sending_events;
        streams.push(mail_sending_events_stream_config(
            events,
            config.stream_replicas,
        ));
        streams.push(dead_letter_stream_config(
            &events.dead_letter_stream,
            "mail-sending-events-dlq",
            config.stream_replicas,
        ));
    }
    if runs(&[REACH_SEND]) {
        streams.push(crate::reach::send_stream_config(config.stream_replicas));
        streams.push(dead_letter_stream_config(
            crate::reach::SEND_DLQ_STREAM,
            "reach-send-dlq",
            config.stream_replicas,
        ));
    }
    if runs(&[BOUND_SEND]) {
        streams.push(crate::bound::send_stream_config(config.stream_replicas));
        streams.push(dead_letter_stream_config(
            crate::bound::SEND_DLQ_STREAM,
            crate::bound::SEND_DLQ_SUBJECT,
            config.stream_replicas,
        ));
    }
    if runs(&[REACH_WARMUP_SEND, REACH_WARMUP_ENGAGE]) {
        streams.push(crate::reach::warmup_stream_config(config.stream_replicas));
        streams.push(dead_letter_stream_config(
            crate::reach::WARMUP_DLQ_STREAM,
            crate::reach::WARMUP_DLQ_SUBJECT,
            config.stream_replicas,
        ));
    }
    if let Some(panel) = config
        .panel
        .as_ref()
        .filter(|_| runs(&[PANEL_WRITER, PANEL_STATE]))
    {
        // `serve` creates both streams as they are and never changes them;
        // with NATS_ENSURE_STREAMS this updates an existing one, so the
        // events stream gets its max age (NATS_PANEL_EVENTS_MAX_AGE_DAYS),
        // the state stream the operations' subject (`panel.ops.v1.>`), and
        // both the replicas here.
        streams.extend(panel.streams.configs(config.stream_replicas));
        streams.push(dead_letter_stream_config(
            lake_writer::DLQ_STREAM,
            lake_writer::DLQ_SUBJECT,
            config.stream_replicas,
        ));
    }
    for stream in streams {
        if config.ensure_streams {
            bus.context().create_or_update_stream(stream).await?;
        } else {
            bus.context().get_or_create_stream(stream).await?;
        }
    }
    Ok(())
}

async fn connect(config: &ConsumeConfig) -> Result<Services, Error> {
    let bus = JetStreamEventBus::connect(&NatsOptions {
        url: config.nats_url.clone(),
        user: config.nats_user.clone(),
        token: config.nats_token.clone(),
        name: Some("weldsuite-consume".to_owned()),
    })
    .await?;
    if config.ensure_streams {
        // Create or update: `serve` may have created the hub first with one
        // replica and no cap (its `ensure_stream` leaves an existing stream
        // alone); this brings it to the configured count and size. A full
        // stream drops its oldest messages, as its age limit does.
        let mut hub = entity_events_stream_config(&config.stream, &config.subject_prefix);
        hub.num_replicas = config.stream_replicas;
        hub.max_bytes = config.stream_max_bytes.unwrap_or(-1);
        bus.context().create_or_update_stream(hub).await?;
        let mut dead_letters = dead_letter_stream_config(
            &config.dead_letter_stream,
            &format!("{}-dlq", config.subject_prefix),
            config.stream_replicas,
        );
        dead_letters.max_bytes = config.dead_letter_max_bytes.unwrap_or(-1);
        bus.context().create_or_update_stream(dead_letters).await?;
        if let Some(inbound) = &config.mail_inbound {
            // Haraka's spool notices: a file stream, a week, a two-minute
            // duplicate window on `Nats-Msg-Id` = the object key.
            let stream = async_nats::jetstream::stream::Config {
                name: inbound.stream.clone(),
                description: Some("Inbound mail spooled by Haraka (MAIL-010)".to_owned()),
                subjects: vec![inbound.subject.clone()],
                storage: async_nats::jetstream::stream::StorageType::File,
                max_age: Duration::from_hours(7 * 24),
                duplicate_window: Duration::from_secs(120),
                num_replicas: config.stream_replicas,
                ..async_nats::jetstream::stream::Config::default()
            };
            bus.context().create_or_update_stream(stream).await?;
            bus.context()
                .create_or_update_stream(dead_letter_stream_config(
                    &inbound.dead_letter_stream,
                    "mail-inbound-dlq",
                    config.stream_replicas,
                ))
                .await?;
        }
    }
    ensure_queue_streams(&bus, config).await?;
    let valkey = match &config.valkey_url {
        Some(url) => Some(connect_valkey(url).await?),
        None => None,
    };
    let realtime: Option<Arc<dyn DynRealtimePublisher>> = valkey.clone().map(|connection| {
        Arc::new(ValkeyRealtime::new(
            connection,
            config.valkey_realtime_prefix.clone(),
        )) as Arc<dyn DynRealtimePublisher>
    });
    let cache = valkey.map(|connection| {
        Arc::new(weldsuite_adapters_oss::ValkeyCache::new(
            connection,
            config.valkey_cache_prefix.clone(),
        )) as Arc<dyn weldsuite_ports::DynCache>
    });
    let ai = crate::ai::build(&config.ai, cache.clone())?;
    let embeddings: Option<Arc<dyn Embeddings>> = match &config.embeddings {
        Some(settings) => Some(Arc::new(OpenAiEmbeddings::new(OpenAiEmbeddingsOptions {
            base_url: settings.url.clone(),
            model: settings.model.clone(),
            api_key: settings.api_key.clone(),
        })?)),
        None => None,
    };
    Ok(Services {
        bus,
        realtime,
        cache,
        embeddings,
        ai,
        sandboxes: crate::sandbox::build(config.sandbox.as_ref())?,
        http: WebhookHttp::new(config.webhook_allow_private)?,
        streams: AuditStreamSender::new(config.webhook_allow_private)?,
        stream_flushes: PendingStreamFlushes::default(),
    })
}

#[allow(
    clippy::too_many_lines,
    reason = "the start-up sequence, one service after the other"
)]
async fn consume(config: ConsumeConfig) -> Result<(), Error> {
    tracing::info!(
        ?config,
        version = env!("CARGO_PKG_VERSION"),
        "consume: starting"
    );
    // Before any consumer registers its counters.
    crate::monitoring::start(config.metrics_addr).await;
    let master = master_pool(&config.master_database_url, config.master_max_connections)?;
    let workspaces = Arc::new(Workspaces::new(
        master.clone(),
        config.keyring.clone(),
        config.workspaces.clone(),
    ));
    crate::monitoring::sample_pools(&workspaces);
    let tenants: Arc<dyn Tenants> = Arc::new(WorkspaceTenants::new(Arc::clone(&workspaces)));
    let services = connect(&config).await?;
    // Workflow runs the weldconnect subscriber starts go to Restate, where
    // `serve` runs them.
    let jobs: Option<Arc<dyn DynJobs>> = config.restate_ingress_url.as_ref().map(|url| {
        Arc::new(weldsuite_adapters_oss::RestateJobs::new(
            url,
            reqwest::Client::new(),
        )) as Arc<dyn DynJobs>
    });
    let running = handlers(&config, &tenants, &master, &services, jobs.as_ref());
    let mail_inbound = match &config.mail_inbound {
        Some(inbound) if config.subscribers.iter().any(|s| s == MAIL_INBOUND) => Some((
            mail_inbound_spec(inbound),
            mail_inbound_handler(inbound, &workspaces, &services, &config.subject_prefix)?,
        )),
        _ => None,
    };
    let bol_sync = config.subscribers.iter().any(|s| s == BOL_SYNC).then(|| {
        (
            bol_sync_spec(&config),
            bol_sync_handler(&config, &tenants, &services),
        )
    });
    let crm_signals = config
        .subscribers
        .iter()
        .any(|s| s == CRM_SIGNALS)
        .then(|| {
            (
                crm_signals_spec(&config),
                crm_signals_handler(&config, &tenants, &master, &services),
            )
        });
    let hr_tasks = config.subscribers.iter().any(|s| s == HR_TASKS).then(|| {
        (
            hr_tasks_spec(&config),
            hr_tasks_handler(&config, &tenants, &services),
        )
    });
    let moneybird_sync = config
        .subscribers
        .iter()
        .any(|s| s == MONEYBIRD_SYNC)
        .then(|| {
            (
                moneybird_sync_spec(&config),
                moneybird_sync_handler(&config, &tenants, &master, &services),
            )
        });
    let books_ocr = config
        .subscribers
        .iter()
        .any(|s| s == BOOKS_OCR)
        .then(|| books_ocr_handler(&config, &tenants, &master, &services))
        .flatten()
        .map(|handler| (books_ocr_spec(&config), handler));
    let books_installments = config
        .subscribers
        .iter()
        .any(|s| s == BOOKS_INSTALLMENTS)
        .then(|| {
            (
                books_installments_spec(&config),
                books_installments_handler(&config, &tenants, &master, &services),
            )
        });
    let mail_sending_events = if config.subscribers.iter().any(|s| s == MAIL_SENDING_EVENTS) {
        Some((
            mail_sending_events_spec(&config.mail_sending_events),
            mail_sending_events_handler(&config, &master, &workspaces, &services.bus)?,
        ))
    } else {
        None
    };
    let reach_send = if config.subscribers.iter().any(|s| s == REACH_SEND) {
        let flags = flag_source(&config, &master);
        let bus: Arc<dyn weldsuite_ports::DynEventBus> = Arc::new(services.bus.clone());
        let events = weldsuite_events::EntityEventPublisher::new(
            Some(bus),
            weldsuite_events::TaskTracker::new(),
        )
        .with_subject_prefix(&config.subject_prefix);
        let engine = crate::reach::send_engine(
            master.clone(),
            &workspaces,
            config.keyring.clone(),
            events,
            flags,
        );
        let handler: Arc<dyn BatchHandler> =
            Arc::new(weldsuite_reach::send::ReachSendSubscriber::new(engine));
        Some((crate::reach::send_spec(), handler))
    } else {
        None
    };
    let bound_send = if config.subscribers.iter().any(|s| s == BOUND_SEND) {
        let bus: Arc<dyn weldsuite_ports::DynEventBus> = Arc::new(services.bus.clone());
        let events = weldsuite_events::EntityEventPublisher::new(
            Some(bus),
            weldsuite_events::TaskTracker::new(),
        )
        .with_subject_prefix(&config.subject_prefix);
        let engine = crate::bound::SendEngine {
            master: master.clone(),
            workspaces: Arc::clone(&workspaces),
            events,
            flags: flag_source(&config, &master),
            config: weldsuite_bound::BoundConfig::from_env(),
        };
        let handler: Arc<dyn BatchHandler> =
            Arc::new(crate::bound::BoundSendSubscriber::new(engine));
        Some((crate::bound::send_spec(), handler))
    } else {
        None
    };
    let warmup_subscribers: Vec<&str> = config
        .subscribers
        .iter()
        .map(String::as_str)
        .filter(|s| *s == REACH_WARMUP_SEND || *s == REACH_WARMUP_ENGAGE)
        .collect();
    let mut reach_warmup = Vec::new();
    if !warmup_subscribers.is_empty() {
        let flags = flag_source(&config, &master);
        // The sender and the engager only read the corpus.
        let network = crate::reach::warmup_network(master.clone(), flags, None)?;
        for id in &warmup_subscribers {
            let kind = if *id == REACH_WARMUP_SEND {
                weldsuite_reach::warmup_network::dispatch::WarmupQueueKind::Send
            } else {
                weldsuite_reach::warmup_network::dispatch::WarmupQueueKind::Engage
            };
            let handler: Arc<dyn BatchHandler> = Arc::new(
                weldsuite_reach::warmup_network::dispatch::WarmupSubscriber::new(
                    network.clone(),
                    kind,
                ),
            );
            reach_warmup.push(((*id).to_owned(), crate::reach::warmup_spec(kind), handler));
        }
    }
    let runs = |id: &str| config.subscribers.iter().any(|s| s == id);
    let lake_writers: Vec<&str> = [PANEL_WRITER, ANALYTICS]
        .into_iter()
        .filter(|id| runs(id))
        .collect();
    let lake_writer = match config.panel.as_ref() {
        Some(panel) if !lake_writers.is_empty() => {
            let mut feeds = Vec::new();
            if runs(PANEL_WRITER) {
                feeds.extend(lake_writer::feeds(&panel.streams));
            }
            if runs(ANALYTICS) {
                feeds.push(analytics_writer::feed(&config));
            }
            Some(lake_writer(panel, &config, &master, &services, feeds).await?)
        }
        _ => None,
    };
    let panel_state = match config.panel.as_ref() {
        Some(panel) if config.subscribers.iter().any(|s| s == PANEL_STATE) => {
            Some(panel_state(panel, &config, &workspaces, &services).await?)
        }
        _ => None,
    };
    let Services {
        bus,
        http,
        stream_flushes,
        ..
    } = services;
    let (stop, stopping) = watch::channel(false);
    let mut tasks = Vec::new();
    let mut names = Vec::new();
    for (sub, handler) in running {
        let spec = consumer_spec(sub, &config);
        let consumer = ensure_consumer(bus.context(), &spec).await?;
        tracing::info!(
            consumer = spec.durable,
            filter = spec.filter_subject,
            max_deliver = spec.max_deliver(),
            workers = spec.workers,
            "consume: consuming"
        );
        names.push(sub.id.to_owned());
        tasks.push(tokio::spawn(run_consumer(
            bus.context().clone(),
            consumer,
            Arc::new(spec),
            handler,
            stopping.clone(),
        )));
    }
    if let Some((spec, handler)) = mail_inbound {
        let consumer = ensure_consumer(bus.context(), &spec).await?;
        tracing::info!(
            consumer = spec.durable,
            filter = spec.filter_subject,
            max_deliver = spec.max_deliver(),
            workers = spec.workers,
            "consume: consuming"
        );
        names.push(MAIL_INBOUND.to_owned());
        tasks.push(tokio::spawn(run_consumer(
            bus.context().clone(),
            consumer,
            Arc::new(spec),
            handler,
            stopping.clone(),
        )));
    }
    for (spec, handler) in [moneybird_sync, bol_sync, crm_signals, hr_tasks]
        .into_iter()
        .flatten()
    {
        let consumer = ensure_consumer(bus.context(), &spec).await?;
        tracing::info!(
            consumer = spec.durable,
            filter = spec.filter_subject,
            max_deliver = spec.max_deliver(),
            workers = spec.workers,
            "consume: consuming"
        );
        names.push(spec.durable.clone());
        tasks.push(tokio::spawn(run_consumer(
            bus.context().clone(),
            consumer,
            Arc::new(spec),
            handler,
            stopping.clone(),
        )));
    }
    if let Some((spec, handler)) = books_installments {
        let consumer = ensure_consumer(bus.context(), &spec).await?;
        tracing::info!(
            consumer = spec.durable,
            filter = spec.filter_subject,
            max_deliver = spec.max_deliver(),
            workers = spec.workers,
            "consume: consuming"
        );
        names.push(spec.durable.clone());
        tasks.push(tokio::spawn(run_consumer(
            bus.context().clone(),
            consumer,
            Arc::new(spec),
            handler,
            stopping.clone(),
        )));
    }
    if let Some((spec, handler)) = books_ocr {
        let consumer = ensure_consumer(bus.context(), &spec).await?;
        tracing::info!(
            consumer = spec.durable,
            filter = spec.filter_subject,
            max_deliver = spec.max_deliver(),
            workers = spec.workers,
            "consume: consuming"
        );
        names.push(BOOKS_OCR.to_owned());
        tasks.push(tokio::spawn(run_consumer(
            bus.context().clone(),
            consumer,
            Arc::new(spec),
            handler,
            stopping.clone(),
        )));
    }
    if let Some((spec, handler)) = mail_sending_events {
        let consumer = ensure_consumer(bus.context(), &spec).await?;
        tracing::info!(
            consumer = spec.durable,
            filter = spec.filter_subject,
            max_deliver = spec.max_deliver(),
            workers = spec.workers,
            "consume: consuming"
        );
        names.push(MAIL_SENDING_EVENTS.to_owned());
        tasks.push(tokio::spawn(run_consumer(
            bus.context().clone(),
            consumer,
            Arc::new(spec),
            handler,
            stopping.clone(),
        )));
    }
    if let Some((spec, handler)) = bound_send {
        let consumer = ensure_consumer(bus.context(), &spec).await?;
        tracing::info!(
            consumer = spec.durable,
            filter = spec.filter_subject,
            max_deliver = spec.max_deliver(),
            workers = spec.workers,
            "consume: consuming"
        );
        names.push(BOUND_SEND.to_owned());
        tasks.push(tokio::spawn(run_consumer(
            bus.context().clone(),
            consumer,
            Arc::new(spec),
            handler,
            stopping.clone(),
        )));
    }
    if let Some((spec, handler)) = reach_send {
        let consumer = ensure_consumer(bus.context(), &spec).await?;
        tracing::info!(
            consumer = spec.durable,
            filter = spec.filter_subject,
            max_deliver = spec.max_deliver(),
            workers = spec.workers,
            "consume: consuming"
        );
        names.push(REACH_SEND.to_owned());
        tasks.push(tokio::spawn(run_consumer(
            bus.context().clone(),
            consumer,
            Arc::new(spec),
            handler,
            stopping.clone(),
        )));
    }
    for (name, spec, handler) in reach_warmup {
        let consumer = ensure_consumer(bus.context(), &spec).await?;
        tracing::info!(
            consumer = spec.durable,
            filter = spec.filter_subject,
            max_deliver = spec.max_deliver(),
            workers = spec.workers,
            "consume: consuming"
        );
        names.push(name);
        tasks.push(tokio::spawn(run_consumer(
            bus.context().clone(),
            consumer,
            Arc::new(spec),
            handler,
            stopping.clone(),
        )));
    }
    if let Some((writer, feeds)) = lake_writer {
        tracing::info!(
            subscribers = lake_writers.join(","),
            tables = feeds.len(),
            flush_bytes = writer.settings.flush_bytes,
            flush_seconds = writer.settings.flush_after.as_secs(),
            "consume: writing the lakehouse tables"
        );
        names.extend(lake_writers.iter().map(|id| (*id).to_owned()));
        tasks.extend(writer.spawn(feeds, &stopping));
    }
    if let Some((applier, lease)) = panel_state {
        tracing::info!(
            stream = applier.stream,
            "consume: applying WeldPanel's project state"
        );
        names.push(PANEL_STATE.to_owned());
        tasks.push(applier.spawn(lease, &stopping));
    }
    if names.iter().any(|name| name == "webhooks") && config.webhook_retry_sweep {
        tasks.push(tokio::spawn(webhook_retry_sweeps(
            master.clone(),
            Arc::clone(&tenants),
            http.clone(),
            stopping.clone(),
        )));
    }

    let draining = Arc::new(AtomicBool::new(false));
    let probe = Probe {
        workspaces,
        bus: bus.clone(),
        draining: Arc::clone(&draining),
        environment: config.environment.clone(),
        subscribers: Arc::new(names),
    };
    let listener = tokio::net::TcpListener::bind(config.listen).await?;
    tracing::info!(listen = %config.listen, "consume: serving probes");
    let mut probe_stop = stopping.clone();
    let probes = tokio::spawn(async move {
        let _ = axum::serve(listener, probes(probe))
            .with_graceful_shutdown(async move {
                let _ = probe_stop.wait_for(|stopping| *stopping).await;
            })
            .await;
    });

    crate::server::shutdown_signal(Arc::clone(&draining), Duration::ZERO).await;
    let _ = stop.send(true);
    let deadline = tokio::time::Instant::now() + config.drain;
    let started = Instant::now();
    for task in tasks {
        if tokio::time::timeout_at(deadline, task).await.is_err() {
            tracing::warn!(
                "consume: batches still in hand at the drain deadline; the server redelivers them"
            );
            break;
        }
    }
    // The batches are answered; their audit log stream flushes may still be
    // waiting for the settle window.
    if tokio::time::timeout_at(deadline, stream_flushes.settled())
        .await
        .is_err()
    {
        tracing::warn!(
            waiting = stream_flushes.running(),
            "consume: audit log stream flushes still waiting at the drain deadline; the streams catch up with each workspace's next audit event"
        );
    }
    let _ = probes.await;
    tracing::info!(
        drained_ms = u64::try_from(started.elapsed().as_millis()).unwrap_or(u64::MAX),
        "consume: stopped"
    );
    Ok(())
}

/// The webhook retry sweep's `job` label in the job metrics.
const WEBHOOK_SWEEP_JOB: &str = "webhooks.retry-sweep";

/// Every ten minutes (and at start), the webhook retry sweep, by one pod at
/// a time: the integration-webhook-worker's cron, until the cron role exists.
/// Each sweep this pod runs is a run of [`WEBHOOK_SWEEP_JOB`] in the job
/// metrics; one another pod holds the lock for is not.
async fn webhook_retry_sweeps(
    master: PgPool,
    tenants: Arc<dyn Tenants>,
    http: WebhookHttp,
    mut stop: watch::Receiver<bool>,
) {
    let mut ticker = tokio::time::interval(weldsuite_subscribers::webhooks::WEBHOOK_RETRY_INTERVAL);
    loop {
        tokio::select! {
            _ = ticker.tick() => {},
            _ = stop.wait_for(|stopping| *stopping) => return,
        }
        let started = Instant::now();
        match sweep_once(&master, &*tenants, &http).await {
            Ok(true) => weldsuite_ports::record_job_run(WEBHOOK_SWEEP_JOB, true, started.elapsed()),
            Ok(false) => {}
            Err(error) => {
                weldsuite_ports::record_job_run(WEBHOOK_SWEEP_JOB, false, started.elapsed());
                tracing::warn!(%error, "webhooks: retry sweep skipped");
            }
        }
    }
}

/// One sweep, if this pod gets the lock: whether it ran.
async fn sweep_once(
    master: &PgPool,
    tenants: &dyn Tenants,
    http: &WebhookHttp,
) -> Result<bool, DbErr> {
    let mut lock = master.begin().await.map_err(orm_error)?;
    let mine = try_sweep_lock(&OrmConn::new(&mut lock)).await?;
    if mine {
        run_webhook_retry_sweep(master, tenants, http).await;
    }
    lock.commit().await.map_err(orm_error)?;
    Ok(mine)
}

/// `select pg_try_advisory_xact_lock(WEBHOOK_SWEEP_LOCK)`: whether this
/// transaction got the sweep's lock (held until it ends).
async fn try_sweep_lock(db: &OrmConn<'_>) -> Result<bool, DbErr> {
    let mut select = Query::select();
    select.expr_as(
        Func::cust("pg_try_advisory_xact_lock").arg(WEBHOOK_SWEEP_LOCK),
        Alias::new("mine"),
    );
    let row = db
        .query_one(&select)
        .await?
        .ok_or_else(|| DbErr::RecordNotFound("pg_try_advisory_xact_lock".to_owned()))?;
    row.try_get("", "mine")
}

#[cfg(test)]
mod tests {
    use std::collections::HashMap;

    use weldsuite_subscribers::SUBSCRIBERS;

    use super::*;

    fn config() -> ConsumeConfig {
        let vars: HashMap<&str, &str> = HashMap::from([
            ("DATABASE_URL_MASTER", "postgres://master"),
            ("NATS_URL", "nats://nats:4222"),
        ]);
        ConsumeConfig::from_lookup(|name| vars.get(name).map(|v| (*v).to_owned())).expect("valid")
    }

    #[test]
    fn specs_follow_the_queues() {
        let config = config();
        let audit = consumer_spec(subscriber("audit").expect("audit"), &config);
        assert_eq!(audit.filter_subject, "entity-events.>");
        assert_eq!(audit.max_deliver(), 24);
        assert_eq!(audit.dead_letter_subject, "entity-events-dlq.audit");
        assert!(!audit.deliver_new_only);
        let realtime = consumer_spec(subscriber("realtime").expect("realtime"), &config);
        assert_eq!(realtime.max_deliver(), 4);
        assert!(realtime.deliver_new_only);
        let search = consumer_spec(subscriber("search-index").expect("search"), &config);
        assert_eq!((search.batch_size, search.workers), (25, 4));
    }

    #[test]
    fn delivery_events_follow_the_mail_api_queue() {
        let config = config();
        let spec = mail_sending_events_spec(&config.mail_sending_events);
        assert_eq!(spec.stream, "MAIL_SENDING_EVENTS");
        assert_eq!(spec.filter_subject, "mail.sending-events");
        assert_eq!((spec.batch_size, spec.max_deliver()), (50, 4));
        assert_eq!(
            weldsuite_adapters_oss::dead_letter_subject(&spec, "mail.sending-events"),
            "mail-sending-events-dlq.sending-events"
        );
        let stream = mail_sending_events_stream_config(&config.mail_sending_events, 3);
        assert_eq!(stream.subjects, ["mail.sending-events"]);
        assert_eq!(stream.num_replicas, 3);
    }

    #[test]
    fn only_ported_subscribers_have_consumers() {
        let ported: Vec<&str> = SUBSCRIBERS
            .iter()
            .filter(|sub| sub.ported)
            .map(|sub| sub.id)
            .collect();
        // `analytics` is the lakehouse writer's, not `run_consumer`'s.
        let mut expected = config::PORTED.to_vec();
        expected.push(config::ANALYTICS);
        expected.sort_unstable();
        let mut ported_sorted = ported.clone();
        ported_sorted.sort_unstable();
        assert_eq!(ported_sorted, expected);
    }
}
