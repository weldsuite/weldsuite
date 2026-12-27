//! Configuration of `weldsuite consume`, from environment variables only. It
//! shares the database, NATS and Valkey variables with `serve` and needs no
//! sign-in settings.
//!
//! | Variable | |
//! |---|---|
//! | `DATABASE_URL_MASTER` (required), `DATABASE_ENCRYPTION_KEY`, `DATABASE_ENCRYPTION_KEY_V2` | as for `serve` |
//! | `DATABASE_MASTER_MAX_CONNECTIONS`, `TENANT_POOL_MAX_CONNECTIONS`, `TENANT_POOLS_MAX`, `WORKSPACE_CACHE_TTL_SECONDS` | pools, as for `serve` |
//! | `NATS_URL` (required), `NATS_USER`/`NATS_PASSWORD` or `NATS_TOKEN`, `NATS_ENTITY_EVENTS_STREAM`, `NATS_ENTITY_EVENTS_SUBJECT` | the hub |
//! | `NATS_ENSURE_STREAMS`, `NATS_STREAM_REPLICAS` | create or update the hub and the dead-letter stream at start, with this many replicas |
//! | `NATS_STREAM_MAX_BYTES`, `NATS_DEAD_LETTER_MAX_BYTES` | with `NATS_ENSURE_STREAMS`: the most each stream keeps on disk, oldest messages dropped first (default 0, no cap) |
//! | `NATS_DEAD_LETTER_STREAM` | the dead-letter stream (default `ENTITY_EVENTS_DLQ`, subjects `<subject>-dlq.<subscriber>.…`) |
//! | `CONSUME_SUBSCRIBERS` | the subscribers to run, comma separated (default: every ported one) |
//! | `VALKEY_URL`, `VALKEY_REALTIME_PREFIX` | realtime publishes; without them the realtime subscriber does not run |
//! | `EMBEDDINGS_URL`, `EMBEDDINGS_MODEL`, `EMBEDDINGS_API_KEY` | an OpenAI-compatible embeddings endpoint for the search index, for an install without AI (or whose AI has no embedding model); unmetered. With neither, the search-index subscriber does not run |
//! | `AI_*`, `MISTRAL_API_KEY`, … (`weldsuite_ai::config`), `VALKEY_CACHE_PREFIX` | the install's AI, as for `serve`, for the subscribers that call a model (the search index's embeddings first, charged per workspace and batch); its workspace settings cached in Valkey under the cache prefix |
//! | `RESTATE_INGRESS_URL` | where the `weldconnect` subscriber starts workflow runs (the jobs `serve` runs); without it that subscriber does not run |
//! | `WEBHOOK_ALLOW_PRIVATE_NETWORKS` | `true` lets webhooks and audit log streams reach private addresses (refused by default) |
//! | `WEBHOOK_RETRY_SWEEP` | `false` stops this role from retrying failed webhook deliveries every ten minutes |
//! | `CONSUME_DRAIN_SECONDS` | how long batches in hand, and the audit log stream flushes behind them (about 6 s), may take to finish after SIGTERM (default 25) |
//! | `S3_BUCKET_MAIL` (+ `S3_ENDPOINT`, `S3_REGION`, `S3_ACCESS_KEY_ID`, `S3_SECRET_ACCESS_KEY`, `S3_FORCE_PATH_STYLE`) | the mail bucket Haraka spools inbound mail to; set, the `mail-inbound` subscriber runs (MAIL-010) |
//! | `S3_BUCKET_PUBLIC`, `R2_PUBLIC_URL` (else `S3_PUBLIC_URL`) | where contact avatars go, the public URL, and the older inbound attachments; new attachments go to `S3_BUCKET_PRIVATE` (optional; without them a message keeps no attachments, as the worker without `STORAGE`) |
//! | `NATS_MAIL_INBOUND_STREAM`, `NATS_MAIL_INBOUND_SUBJECT`, `NATS_MAIL_INBOUND_DLQ_STREAM` | the inbound mail stream (default `MAIL_INBOUND` on `mail.inbound`) and its dead letters (`MAIL_INBOUND_DLQ`, `mail-inbound-dlq.>`) |
//! | `NATS_MAIL_SENDING_EVENTS_STREAM`, `NATS_MAIL_SENDING_EVENTS_SUBJECT`, `NATS_MAIL_SENDING_EVENTS_DLQ_STREAM` | the delivery events the MTA publishes (default `MAIL_SENDING_EVENTS` on `mail.sending-events`) and their dead letters (`MAIL_SENDING_EVENTS_DLQ`, `mail-sending-events-dlq`); the `mail-sending-events` subscriber runs by default when WeldMail is served by Rust (MAIL-011) |
//! | `VALKEY_LEDGER_PREFIX` | with `VALKEY_URL`: the outbound ledgers' keys (default `weldsuite:outbound:`, as for `serve`), where delivery events count bounces and complaints; without Valkey they only reach the tenant databases |
//! | `MAIL_DMARC_REPORTS_ADDRESS`, `MAIL_DMARC_OPERATOR_DOMAINS` | DMARC aggregate reports at the report address go to `weldsuite_mail_inbound::dmarc` instead of a mailbox (ADR MAIL-015); WeldSuite's own domains are counted for the operator. With `MTA_API_URL`/`MTA_API_SECRET`, rows from the MTA's addresses are tagged with their pool |
//! | `REACH_SEND_QUEUE` | `nats`: the WeldReach send sweep publishes to NATS, and the `reach-send` subscriber runs by default (stream `REACH_SEND` on `reach.send`) |
//! | `BOUND_SEND_QUEUE` | `nats`: the `bound-send` subscriber runs by default (stream `BOUND_SEND` on `bound.send`; the sweep is `weldsuite cron bound-send-sweep`); it also needs `BOUND_LINK_DOMAIN`, `BOUND_LINK_KEY` and `MAIL_MARKETING_SMTP_URL` to send |
//! | `REACH_WARMUP_QUEUE` | `nats`: the WeldReach warmup dispatch publishes to NATS, and the `reach-warmup-send` and `reach-warmup-engage` subscribers run by default (stream `REACH_WARMUP` on `reach.warmup.send` / `reach.warmup.engage`; they need `WELDREACH_WARMUP_KEY`) |
//! | `FEATURE_FLAGS`, `FEATURE_FLAGS_REFRESH_SECONDS` | as for `serve`: where `reach-send` reads the `weldreach-sending` kill switch, and the warmup subscribers `weldreach-warmup` |
//! | `PORT`, `HOST`, `ENVIRONMENT`, `LOG_FORMAT`, `RUST_LOG` | probes (`/livez`, `/readyz`, `/health`) and logs |
//! | `METRICS_ADDR` | as for `serve`: `GET /metrics` on a listener of its own (default `0.0.0.0:9464`; `off` or empty turns it off) |
//! | `S3_BUCKET_PANEL` (+ the `S3_*` settings) | the lakehouse (`crate::panel_store`); set, the `panel-writer`, `panel-state` and `analytics` subscribers run by default (they need `VALKEY_URL` for their leases; `panel-state` keeps the collector's lists there, under `VALKEY_CACHE_PREFIX`) |
//! | `NATS_PANEL_EVENTS_STREAM`, `NATS_PANEL_EVENTS_SUBJECT`, `NATS_PANEL_STATE_STREAM`, `NATS_PANEL_EVENTS_MAX_AGE_DAYS` | the streams `panel-writer` reads; with `NATS_ENSURE_STREAMS` it creates or updates them (an existing `PANEL_EVENTS` gets the max age), with `PANEL_DLQ` for bad rows |
//! | `PANEL_WRITER_FLUSH_BYTES`, `PANEL_WRITER_FLUSH_SECONDS`, `PANEL_WRITER_MAX_PENDING` | when `panel-writer` and `analytics` commit: at this many bytes of messages (default 64 MiB) or when the oldest is this old (default 300), holding at most this many unacknowledged (default 200000) |
//! | `HOSTNAME` | the pod, named as the leases' holder |

use std::fmt;
use std::net::{IpAddr, Ipv4Addr, SocketAddr};
use std::sync::Arc;
use std::time::Duration;

use weldsuite_db::{Keyring, WorkspaceConfig};
use weldsuite_ports::DynFileStore;

use crate::config::LogFormat;

/// The subscribers `weldsuite consume` can run.
pub(crate) const PORTED: [&str; 6] = [
    "audit",
    "search-index",
    "webhooks",
    "weldconnect",
    "weldagent",
    "realtime",
];

/// The Moneybird two-way sync (ADR INT-013): a consumer of its own on the
/// hub, Rust only (not in the TypeScript registry), when WeldConnect is
/// served.
pub(crate) const MONEYBIRD_SYNC: &str = "moneybird-sync";

/// Stock and shipments on to bol: a consumer of its own on the entity-event
/// hub.
pub(crate) const BOL_SYNC: &str = "bol-sync";

/// What happened around a customer, on to the WeldCRM Inbox (ADR CRM-010): a
/// consumer of its own on the entity-event hub.
pub(crate) const CRM_SIGNALS: &str = "crm-signals";

/// The subscriber that completes a WeldHR checklist task along with its
/// WeldFlow task.
pub(crate) const HR_TASKS: &str = weldsuite_hr::HR_TASKS_CONSUMER;

/// OCR on arrival (WeldBooks, Rust only): a consumer of its own on the hub
/// for `accounting_document:created`, when the Rust backend serves WeldBooks.
pub(crate) const BOOKS_OCR: &str = "books-ocr";

/// The durable that drafts the installments of a completed milestone
/// (WeldBooks, Rust only, ADR BOOKS-018).
pub(crate) const BOOKS_INSTALLMENTS: &str = "books-installments";

/// The inbound mail subscriber (MAIL-010): not on the hub but on its own
/// stream, which Haraka publishes to.
pub(crate) const MAIL_INBOUND: &str = "mail-inbound";

/// The delivery events subscriber (MAIL-011): not on the hub but on the
/// `MAIL_SENDING_EVENTS` stream, which the MTA publishes to.
pub(crate) const MAIL_SENDING_EVENTS: &str = "mail-sending-events";

/// The WeldReach send queue's subscriber: not on the hub but on the
/// `REACH_SEND` stream, which `weldsuite cron reach-send-sweep` publishes to.
pub(crate) const REACH_SEND: &str = "reach-send";

/// WeldBound's send queue subscriber: on the `BOUND_SEND` stream, which
/// `weldsuite cron bound-send-sweep` publishes to.
pub(crate) const BOUND_SEND: &str = "bound-send";

/// The WeldReach warmup network's two queues (`REACH_WARMUP`), which
/// `weldsuite cron reach-warmup-dispatch` publishes to.
pub(crate) const REACH_WARMUP_SEND: &str = "reach-warmup-send";
pub(crate) const REACH_WARMUP_ENGAGE: &str = "reach-warmup-engage";

/// WeldPanel's rows into its Iceberg tables (ADR EVT-019): on the
/// `PANEL_EVENTS` and `PANEL_STATE` streams the collector publishes to.
pub(crate) const PANEL_WRITER: &str = "panel-writer";

/// The collector's `PanelProject` calls (`panel.ops.v1.<ws>` on
/// `PANEL_STATE`) into the tenant tables (ADR PANEL-004 on Kubernetes).
pub(crate) const PANEL_STATE: &str = "panel-state";

/// Every app's entity events from the hub into the app analytics history
/// in the lakehouse (ADR EVT-023): the registry's `analytics` subscriber.
/// The lakehouse writer runs it (`super::analytics_writer`), not
/// `run_consumer`, so it is not in [`PORTED`]; it needs the lakehouse
/// (`S3_BUCKET_PANEL`) and `VALKEY_URL` for its lease.
pub(crate) const ANALYTICS: &str = "analytics";

/// The lakehouse writers' settings (`S3_BUCKET_PANEL` set): `panel-writer`'s
/// and `analytics`'.
#[derive(Clone, Debug)]
pub(crate) struct PanelWriterConfig {
    pub(crate) store: crate::panel_store::PanelStoreConfig,
    pub(crate) streams: crate::panel_store::PanelStreams,
    pub(crate) settings: super::lake_writer::WriterSettings,
    /// The pod (`HOSTNAME`), named in the leases.
    pub(crate) holder: String,
}

impl PanelWriterConfig {
    fn from_lookup(
        lookup: &impl Fn(&str) -> Option<String>,
        problems: &mut Vec<String>,
    ) -> Option<Self> {
        let streams = crate::panel_store::PanelStreams::from_lookup(lookup, problems);
        let store = crate::panel_store::PanelStoreConfig::from_lookup(lookup, problems)?;
        let defaults = super::lake_writer::WriterSettings::default();
        let mut number = |name: &str, default: u64| -> u64 {
            match lookup(name) {
                None => default,
                Some(raw) => match raw.parse::<u64>() {
                    Ok(value) if value > 0 => value,
                    _ => {
                        problems.push(format!("{name} must be a positive whole number"));
                        default
                    }
                },
            }
        };
        let flush_bytes = number(
            "PANEL_WRITER_FLUSH_BYTES",
            u64::try_from(defaults.flush_bytes).unwrap_or(u64::MAX),
        );
        let flush_seconds = number("PANEL_WRITER_FLUSH_SECONDS", defaults.flush_after.as_secs());
        let max_pending = number(
            "PANEL_WRITER_MAX_PENDING",
            u64::try_from(defaults.max_pending).unwrap_or(u64::MAX),
        );
        Some(Self {
            store,
            streams,
            settings: super::lake_writer::WriterSettings {
                flush_bytes: usize::try_from(flush_bytes).unwrap_or(usize::MAX),
                flush_after: Duration::from_secs(flush_seconds),
                max_pending: usize::try_from(max_pending)
                    .unwrap_or(usize::MAX)
                    .max(defaults.fetch_batch + 1),
                ..defaults
            },
            holder: lookup("HOSTNAME")
                .filter(|name| !name.is_empty())
                .unwrap_or_else(|| "consume".to_owned()),
        })
    }
}

/// Where the `mail-inbound` subscriber reads and writes.
#[derive(Clone)]
pub(crate) struct MailInboundConfig {
    /// The mail bucket: Haraka's spool and the stored raw MIME.
    pub(crate) mail: weldsuite_adapters_oss::S3Options,
    /// `STORAGE`: attachments and avatars.
    pub(crate) public: Option<weldsuite_adapters_oss::S3Options>,
    /// `S3_BUCKET_PRIVATE`: where attachments go (private keys, `SplitStore`).
    pub(crate) private: Option<weldsuite_adapters_oss::S3Options>,
    /// `R2_PUBLIC_URL`.
    pub(crate) public_url: Option<String>,
    pub(crate) stream: String,
    pub(crate) subject: String,
    pub(crate) dead_letter_stream: String,
    /// `REACH_INBOUND_DOMAIN`: WeldReach's reply domain, whose
    /// `reply+<token>@` recipients go to WeldReach (when it is served).
    pub(crate) reach_domain: Option<String>,
    /// `CLAMD_ADDRESS` (`host:port`, the chart's `clamav` Service): the
    /// virus scanner for attachments (`weldsuite_mail_inbound::threats`).
    /// Unset: nothing is scanned.
    pub(crate) clamd: Option<ClamdConfig>,
    /// The DMARC report receiver (ADR MAIL-015), when
    /// `MAIL_DMARC_REPORTS_ADDRESS` is set.
    pub(crate) dmarc: Option<DmarcConfig>,
}

/// DMARC aggregate reports at the install's report address (ADR MAIL-015).
#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) struct DmarcConfig {
    /// `MAIL_DMARC_REPORTS_ADDRESS`, lower-cased.
    pub(crate) address: String,
    /// `MAIL_DMARC_OPERATOR_DOMAINS`: WeldSuite's own sending domains
    /// (comma-separated, subdomains included), counted for the operator.
    pub(crate) operator_domains: Vec<String>,
    /// `MTA_API_URL` and `MTA_API_SECRET`: the MTA's sending addresses
    /// (`GET /v1/ips`), so WeldSuite's own mail is recognised.
    pub(crate) mta_api: Option<(String, String)>,
}

impl DmarcConfig {
    fn from_lookup(lookup: &impl Fn(&str) -> Option<String>) -> Option<Self> {
        let address = crate::routes::mail_domains::dmarc_reports_address(lookup)?;
        let operator_domains = lookup("MAIL_DMARC_OPERATOR_DOMAINS")
            .unwrap_or_default()
            .split(',')
            .map(|d| d.trim().trim_end_matches('.').to_ascii_lowercase())
            .filter(|d| d.contains('.'))
            .collect();
        let set = |name: &str| lookup(name).filter(|v| !v.trim().is_empty());
        Some(Self {
            address,
            operator_domains,
            mta_api: set("MTA_API_URL").zip(set("MTA_API_SECRET")),
        })
    }
}

/// Where clamd listens and how long one scan may take.
#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) struct ClamdConfig {
    pub(crate) address: String,
    /// `CLAMD_TIMEOUT_SECONDS`, default 120.
    pub(crate) timeout: Duration,
}

impl ClamdConfig {
    pub(crate) fn scanner(&self) -> std::sync::Arc<dyn weldsuite_ports::VirusScanner> {
        std::sync::Arc::new(weldsuite_adapters_oss::ClamdScanner::new(
            self.address.clone(),
            self.timeout,
        ))
    }

    fn from_lookup(
        lookup: &impl Fn(&str) -> Option<String>,
        problems: &mut Vec<String>,
    ) -> Option<Self> {
        let address = lookup("CLAMD_ADDRESS").filter(|a| !a.trim().is_empty())?;
        if !address.contains(':') {
            problems.push("CLAMD_ADDRESS must be host:port".to_owned());
        }
        let timeout = match lookup("CLAMD_TIMEOUT_SECONDS") {
            None => 120,
            Some(raw) => match raw.parse::<u64>() {
                Ok(value) if value > 0 => value,
                _ => {
                    problems
                        .push("CLAMD_TIMEOUT_SECONDS must be a positive whole number".to_owned());
                    120
                }
            },
        };
        Some(Self {
            address: address.trim().to_owned(),
            timeout: Duration::from_secs(timeout),
        })
    }
}

impl MailInboundConfig {
    /// The store attachments and contact avatars go to: the public bucket,
    /// with private keys in the private one. `None` without a public bucket.
    pub(crate) fn file_store(
        &self,
        client: &reqwest::Client,
    ) -> Result<Option<Arc<dyn DynFileStore>>, weldsuite_ports::PortError> {
        let open = |options: &Option<weldsuite_adapters_oss::S3Options>| {
            options
                .as_ref()
                .map(|options| {
                    weldsuite_adapters_oss::S3FileStore::new(options, client.clone())
                        .map(|store| Arc::new(store) as Arc<dyn DynFileStore>)
                })
                .transpose()
        };
        let (private, public) = (open(&self.private)?, open(&self.public)?);
        Ok(crate::infra::split_public(
            private.as_ref(),
            public.as_ref(),
        ))
    }

    /// `S3_BUCKET_MAIL` set, the subscriber's settings (the S3 ones then
    /// required). The `mail-attachment-scan` cron reads the same.
    pub(crate) fn from_lookup(
        lookup: &impl Fn(&str) -> Option<String>,
        problems: &mut Vec<String>,
    ) -> Option<Self> {
        let bucket = lookup("S3_BUCKET_MAIL")?;
        let mut required = |name: &str| {
            lookup(name).unwrap_or_else(|| {
                problems.push(format!("{name} is required with S3_BUCKET_MAIL"));
                String::new()
            })
        };
        let endpoint = required("S3_ENDPOINT");
        let access_key_id = required("S3_ACCESS_KEY_ID");
        let secret_access_key = required("S3_SECRET_ACCESS_KEY");
        let path_style = flag(lookup, "S3_FORCE_PATH_STYLE", false, problems);
        let mail = weldsuite_adapters_oss::S3Options {
            endpoint,
            region: lookup("S3_REGION").unwrap_or_else(|| "us-east-1".to_owned()),
            bucket,
            access_key_id,
            secret_access_key,
            path_style,
        };
        let private = lookup("S3_BUCKET_PRIVATE").map(|bucket| weldsuite_adapters_oss::S3Options {
            bucket,
            ..mail.clone()
        });
        let public = lookup("S3_BUCKET_PUBLIC").map(|bucket| weldsuite_adapters_oss::S3Options {
            bucket,
            ..mail.clone()
        });
        Some(Self {
            public,
            private,
            public_url: lookup("R2_PUBLIC_URL").or_else(|| lookup("S3_PUBLIC_URL")),
            stream: lookup("NATS_MAIL_INBOUND_STREAM")
                .unwrap_or_else(|| weldsuite_mail_inbound::consumer::DEFAULT_STREAM.to_owned()),
            subject: lookup("NATS_MAIL_INBOUND_SUBJECT")
                .unwrap_or_else(|| weldsuite_mail_inbound::consumer::DEFAULT_SUBJECT.to_owned()),
            dead_letter_stream: lookup("NATS_MAIL_INBOUND_DLQ_STREAM")
                .unwrap_or_else(|| "MAIL_INBOUND_DLQ".to_owned()),
            reach_domain: lookup("REACH_INBOUND_DOMAIN").filter(|d| !d.trim().is_empty()),
            clamd: ClamdConfig::from_lookup(lookup, problems),
            dmarc: DmarcConfig::from_lookup(lookup),
            mail,
        })
    }
}

/// Where the `mail-sending-events` subscriber reads (the stream is created
/// by `consume`, so the MTA's publishes find it).
#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) struct MailSendingEventsConfig {
    pub(crate) stream: String,
    pub(crate) subject: String,
    pub(crate) dead_letter_stream: String,
}

impl MailSendingEventsConfig {
    fn from_lookup(lookup: &impl Fn(&str) -> Option<String>) -> Self {
        Self {
            stream: lookup("NATS_MAIL_SENDING_EVENTS_STREAM")
                .unwrap_or_else(|| "MAIL_SENDING_EVENTS".to_owned()),
            subject: lookup("NATS_MAIL_SENDING_EVENTS_SUBJECT")
                .unwrap_or_else(|| "mail.sending-events".to_owned()),
            dead_letter_stream: lookup("NATS_MAIL_SENDING_EVENTS_DLQ_STREAM")
                .unwrap_or_else(|| "MAIL_SENDING_EVENTS_DLQ".to_owned()),
        }
    }
}

/// Whether the Rust backend serves WeldMail (`api-modules.json`), so its
/// queue consumers run here.
fn mail_served() -> bool {
    weldsuite_catalogs::api_modules()
        .iter()
        .any(|m| m.id == "mail" && m.rust)
}

/// Whether the Rust backend serves the core platform (`api-modules.json`),
/// whose integrations run the Moneybird two-way sync's and bol's consumers
/// here.
fn core_served() -> bool {
    weldsuite_catalogs::api_modules()
        .iter()
        .any(|m| m.id == "core" && m.rust)
}

/// Whether the Rust backend serves `WeldCRM` (`api-modules.json`), whose Inbox
/// the `crm-signals` consumer fills here.
fn crm_served() -> bool {
    weldsuite_catalogs::api_modules()
        .iter()
        .any(|m| m.id == "crm" && m.rust)
}

/// Whether the Rust backend serves WeldHR (`api-modules.json`), whose
/// checklist tasks are completed from WeldFlow by the `hr-tasks` consumer
/// here.
fn hr_served() -> bool {
    weldsuite_catalogs::api_modules()
        .iter()
        .any(|m| m.id == "hr" && m.rust)
}

/// Whether the Rust backend serves WeldBooks (`api-modules.json`), whose
/// documents are read on arrival by the `books-ocr` consumer here.
fn books_served() -> bool {
    weldsuite_catalogs::api_modules()
        .iter()
        .any(|m| m.id == "books" && m.rust)
}

#[derive(Clone)]
pub(crate) struct EmbeddingsConfig {
    pub(crate) url: String,
    pub(crate) model: String,
    pub(crate) api_key: Option<String>,
}

#[derive(Clone)]
pub(crate) struct ConsumeConfig {
    pub(crate) listen: SocketAddr,
    /// `METRICS_ADDR`, as for `serve`: `GET /metrics` apart from the probes.
    pub(crate) metrics_addr: Option<SocketAddr>,
    pub(crate) environment: String,
    pub(crate) log_format: LogFormat,
    pub(crate) master_database_url: String,
    pub(crate) master_max_connections: u32,
    pub(crate) keyring: Keyring,
    pub(crate) workspaces: WorkspaceConfig,
    pub(crate) nats_url: String,
    pub(crate) nats_user: Option<(String, String)>,
    pub(crate) nats_token: Option<String>,
    pub(crate) stream: String,
    pub(crate) subject_prefix: String,
    pub(crate) dead_letter_stream: String,
    pub(crate) ensure_streams: bool,
    pub(crate) stream_replicas: usize,
    /// The hub's size cap in bytes; `None` keeps it unbounded (age only).
    pub(crate) stream_max_bytes: Option<i64>,
    /// The dead-letter stream's size cap in bytes; `None` keeps it unbounded.
    pub(crate) dead_letter_max_bytes: Option<i64>,
    pub(crate) subscribers: Vec<String>,
    pub(crate) valkey_url: Option<String>,
    pub(crate) valkey_realtime_prefix: String,
    /// `VALKEY_CACHE_PREFIX`, as for `serve`: the AI settings cache.
    pub(crate) valkey_cache_prefix: String,
    /// `VALKEY_LEDGER_PREFIX`: the outbound ledgers `serve` keeps.
    pub(crate) valkey_ledger_prefix: String,
    pub(crate) embeddings: Option<EmbeddingsConfig>,
    pub(crate) webhook_allow_private: bool,
    pub(crate) webhook_retry_sweep: bool,
    /// Restate's ingress, for the `weldconnect` subscriber's runs.
    pub(crate) restate_ingress_url: Option<String>,
    pub(crate) drain: Duration,
    /// The file buckets (`S3_ENDPOINT`, `S3_BUCKET_PRIVATE`, `S3_BUCKET_PUBLIC`)
    /// the `books-ocr` consumer reads documents from; `None` without them
    /// (the consumer then reads nothing).
    pub(crate) files: Option<crate::config::FilesConfig>,
    /// The `mail-inbound` subscriber's settings (`S3_BUCKET_MAIL` set).
    pub(crate) mail_inbound: Option<MailInboundConfig>,
    /// The `mail-sending-events` subscriber's stream.
    pub(crate) mail_sending_events: MailSendingEventsConfig,
    /// `FEATURE_FLAGS=master-db`: flags from the master database, refreshed
    /// this often; `None` keeps every flag at its default.
    pub(crate) master_db_flags: Option<Duration>,
    /// The install's AI settings, as for `serve`.
    pub(crate) ai: weldsuite_ai::AiConfig,
    /// `SANDBOX_*`, as for `serve`: the sandbox of the agents the weldagent
    /// subscriber runs.
    pub(crate) sandbox: Option<weldsuite_sandbox::SandboxConfig>,
    /// The `panel-writer` subscriber's settings (`S3_BUCKET_PANEL` set).
    pub(crate) panel: Option<PanelWriterConfig>,
}

impl fmt::Debug for ConsumeConfig {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.debug_struct("ConsumeConfig")
            .field("listen", &self.listen)
            .field("metrics_addr", &self.metrics_addr)
            .field("environment", &self.environment)
            .field("stream", &self.stream)
            .field("subject_prefix", &self.subject_prefix)
            .field("dead_letter_stream", &self.dead_letter_stream)
            .field("ensure_streams", &self.ensure_streams)
            .field("stream_replicas", &self.stream_replicas)
            .field("stream_max_bytes", &self.stream_max_bytes)
            .field("dead_letter_max_bytes", &self.dead_letter_max_bytes)
            .field("subscribers", &self.subscribers)
            .field("valkey", &self.valkey_url.as_ref().map(|_| "<set>"))
            .field(
                "embeddings",
                &self.embeddings.as_ref().map(|e| e.model.as_str()),
            )
            .field("webhook_allow_private", &self.webhook_allow_private)
            .field("webhook_retry_sweep", &self.webhook_retry_sweep)
            .field(
                "restate",
                &self.restate_ingress_url.as_ref().map(|_| "<set>"),
            )
            .field(
                "mail_inbound",
                &self.mail_inbound.as_ref().map(|m| m.mail.bucket.as_str()),
            )
            .field("drain", &self.drain)
            .field("panel", &self.panel)
            .field("ai", &self.ai)
            .finish_non_exhaustive()
    }
}

/// Every problem found, so one failed start lists them all.
#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) struct ConsumeConfigError(pub(crate) Vec<String>);

impl fmt::Display for ConsumeConfigError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        write!(f, "invalid configuration: {}", self.0.join("; "))
    }
}

impl std::error::Error for ConsumeConfigError {}

fn flag(
    lookup: &impl Fn(&str) -> Option<String>,
    name: &str,
    default: bool,
    problems: &mut Vec<String>,
) -> bool {
    match lookup(name).as_deref() {
        None => default,
        Some("true") => true,
        Some("false") => false,
        Some(_) => {
            problems.push(format!("{name} must be true or false"));
            default
        }
    }
}

impl ConsumeConfig {
    pub(crate) fn from_env() -> Result<Self, ConsumeConfigError> {
        Self::from_lookup(crate::config::env_value)
    }

    /// `lookup` reads a variable; injectable for tests.
    #[allow(
        clippy::too_many_lines,
        reason = "one variable after the other, as Config::from_lookup"
    )]
    pub(crate) fn from_lookup(
        lookup: impl Fn(&str) -> Option<String>,
    ) -> Result<Self, ConsumeConfigError> {
        let mut problems = Vec::new();
        let number = |problems: &mut Vec<String>, name: &str, default: u64| -> u64 {
            match lookup(name) {
                None => default,
                Some(raw) => raw.parse().unwrap_or_else(|_| {
                    problems.push(format!("{name} must be a whole number"));
                    default
                }),
            }
        };
        let port = number(&mut problems, "PORT", 8080);
        let port = u16::try_from(port).unwrap_or_else(|_| {
            problems.push("PORT must be at most 65535".to_owned());
            8080
        });
        let host: IpAddr = match lookup("HOST") {
            None => IpAddr::V4(Ipv4Addr::UNSPECIFIED),
            Some(raw) => raw.parse().unwrap_or_else(|_| {
                problems.push("HOST must be an IP address".to_owned());
                IpAddr::V4(Ipv4Addr::UNSPECIFIED)
            }),
        };
        let master_max_connections = number(&mut problems, "DATABASE_MASTER_MAX_CONNECTIONS", 10);
        let tenant_max_connections = number(&mut problems, "TENANT_POOL_MAX_CONNECTIONS", 1);
        let max_tenant_pools = number(&mut problems, "TENANT_POOLS_MAX", 2000);
        let cache_ttl = number(&mut problems, "WORKSPACE_CACHE_TTL_SECONDS", 300);
        let replicas = number(&mut problems, "NATS_STREAM_REPLICAS", 1);
        let stream_max_bytes = number(&mut problems, "NATS_STREAM_MAX_BYTES", 0);
        let dead_letter_max_bytes = number(&mut problems, "NATS_DEAD_LETTER_MAX_BYTES", 0);
        let drain = number(&mut problems, "CONSUME_DRAIN_SECONDS", 25);
        let metrics_addr = crate::monitoring::listen_addr(
            lookup(crate::monitoring::METRICS_ADDR).as_deref(),
            &mut problems,
        );

        let master_database_url = lookup("DATABASE_URL_MASTER").unwrap_or_else(|| {
            problems.push("DATABASE_URL_MASTER is required".to_owned());
            String::new()
        });
        let nats_url = lookup("NATS_URL").unwrap_or_else(|| {
            problems.push("NATS_URL is required: consume reads the entity-event hub".to_owned());
            String::new()
        });
        let nats_user = match (lookup("NATS_USER"), lookup("NATS_PASSWORD")) {
            (Some(user), Some(password)) => Some((user, password)),
            (None, None) => None,
            _ => {
                problems.push("NATS_USER and NATS_PASSWORD go together".to_owned());
                None
            }
        };
        let log_format = match lookup("LOG_FORMAT").as_deref() {
            None | Some("json") => LogFormat::Json,
            Some("text") => LogFormat::Text,
            Some(_) => {
                problems.push("LOG_FORMAT must be json or text".to_owned());
                LogFormat::Json
            }
        };
        let subject_prefix = lookup("NATS_ENTITY_EVENTS_SUBJECT")
            .unwrap_or_else(|| weldsuite_events::DEFAULT_SUBJECT_PREFIX.to_owned());
        let mail_inbound = MailInboundConfig::from_lookup(&lookup, &mut problems);
        // The file buckets, only when they are all there: a consume pod with
        // just the mail settings simply has no documents to read.
        let files = {
            let mut missing = Vec::new();
            let files = crate::config::FilesConfig::from_lookup(&lookup, &mut missing);
            files.filter(|_| missing.is_empty())
        };
        let panel = PanelWriterConfig::from_lookup(&lookup, &mut problems);
        let reach_send = match lookup("REACH_SEND_QUEUE").as_deref() {
            None | Some("inline") => false,
            Some("nats") => true,
            Some(_) => {
                problems.push("REACH_SEND_QUEUE must be nats or inline".to_owned());
                false
            }
        };
        let bound_send = match lookup("BOUND_SEND_QUEUE").as_deref() {
            None | Some("") => false,
            Some("nats") => true,
            Some(_) => {
                problems.push("BOUND_SEND_QUEUE must be nats".to_owned());
                false
            }
        };
        let reach_warmup = match lookup("REACH_WARMUP_QUEUE").as_deref() {
            None | Some("inline") => false,
            Some("nats") => true,
            Some(_) => {
                problems.push("REACH_WARMUP_QUEUE must be nats or inline".to_owned());
                false
            }
        };
        let subscribers: Vec<String> = match lookup("CONSUME_SUBSCRIBERS") {
            None => PORTED
                .iter()
                .copied()
                .chain(mail_inbound.is_some().then_some(MAIL_INBOUND))
                .chain(mail_served().then_some(MAIL_SENDING_EVENTS))
                .chain(core_served().then_some(MONEYBIRD_SYNC))
                .chain(core_served().then_some(BOL_SYNC))
                .chain(crm_served().then_some(CRM_SIGNALS))
                .chain(hr_served().then_some(HR_TASKS))
                .chain(books_served().then_some(BOOKS_OCR))
                .chain(books_served().then_some(BOOKS_INSTALLMENTS))
                .chain(reach_send.then_some(REACH_SEND))
                .chain(bound_send.then_some(BOUND_SEND))
                .chain(reach_warmup.then_some(REACH_WARMUP_SEND))
                .chain(reach_warmup.then_some(REACH_WARMUP_ENGAGE))
                .chain(panel.is_some().then_some(PANEL_WRITER))
                .chain(panel.is_some().then_some(PANEL_STATE))
                .chain(panel.is_some().then_some(ANALYTICS))
                .map(str::to_owned)
                .collect(),
            Some(list) => list
                .split(',')
                .map(str::trim)
                .filter(|id| !id.is_empty())
                .map(str::to_owned)
                .collect(),
        };
        for id in &subscribers {
            if id == MAIL_INBOUND {
                if mail_inbound.is_none() {
                    problems
                        .push("CONSUME_SUBSCRIBERS: mail-inbound needs S3_BUCKET_MAIL".to_owned());
                }
                continue;
            }
            if id == PANEL_WRITER || id == PANEL_STATE || id == ANALYTICS {
                if panel.is_none() {
                    problems.push(format!("CONSUME_SUBSCRIBERS: {id} needs S3_BUCKET_PANEL"));
                }
                if lookup("VALKEY_URL").is_none() {
                    problems.push(format!(
                        "{id} needs VALKEY_URL: one replica works at a time, under a lease there"
                    ));
                }
                continue;
            }
            if id == MAIL_SENDING_EVENTS
                || id == MONEYBIRD_SYNC
                || id == BOL_SYNC
                || id == CRM_SIGNALS
                || id == HR_TASKS
                || id == BOOKS_OCR
                || id == BOOKS_INSTALLMENTS
                || id == REACH_SEND
                || id == BOUND_SEND
                || id == REACH_WARMUP_SEND
                || id == REACH_WARMUP_ENGAGE
            {
                continue;
            }
            if !PORTED.contains(&id.as_str()) {
                problems.push(format!(
                    "CONSUME_SUBSCRIBERS: {id} is not a ported subscriber ({})",
                    PORTED.join(", ")
                ));
            }
        }
        let embeddings = match (lookup("EMBEDDINGS_URL"), lookup("EMBEDDINGS_MODEL")) {
            (Some(url), Some(model)) => Some(EmbeddingsConfig {
                url,
                model,
                api_key: lookup("EMBEDDINGS_API_KEY"),
            }),
            (None, None) => None,
            _ => {
                problems.push("EMBEDDINGS_URL and EMBEDDINGS_MODEL go together".to_owned());
                None
            }
        };
        let ensure_streams = flag(&lookup, "NATS_ENSURE_STREAMS", false, &mut problems);
        let webhook_allow_private = flag(
            &lookup,
            "WEBHOOK_ALLOW_PRIVATE_NETWORKS",
            false,
            &mut problems,
        );
        let webhook_retry_sweep = flag(&lookup, "WEBHOOK_RETRY_SWEEP", true, &mut problems);
        let flags_master_db = match lookup("FEATURE_FLAGS").as_deref() {
            None | Some("defaults") => false,
            Some("master-db") => true,
            Some(_) => {
                problems.push("FEATURE_FLAGS must be defaults or master-db".to_owned());
                false
            }
        };
        let ai = weldsuite_ai::AiConfig::from_lookup(&lookup, &mut problems);
        let sandbox = weldsuite_sandbox::SandboxConfig::from_lookup(&lookup, &mut problems);
        let flags_refresh = match lookup("FEATURE_FLAGS_REFRESH_SECONDS") {
            None => 30,
            Some(value) => value.parse::<u64>().unwrap_or_else(|_| {
                problems.push("FEATURE_FLAGS_REFRESH_SECONDS must be a whole number".to_owned());
                30
            }),
        };

        if !problems.is_empty() {
            return Err(ConsumeConfigError(problems));
        }
        Ok(Self {
            listen: SocketAddr::new(host, port),
            metrics_addr,
            environment: lookup("ENVIRONMENT").unwrap_or_else(|| "development".to_owned()),
            log_format,
            master_database_url,
            master_max_connections: u32::try_from(master_max_connections).unwrap_or(u32::MAX),
            keyring: Keyring {
                v1: lookup("DATABASE_ENCRYPTION_KEY"),
                v2: lookup("DATABASE_ENCRYPTION_KEY_V2"),
            },
            workspaces: WorkspaceConfig {
                cache_ttl: Duration::from_secs(cache_ttl),
                tenant_max_connections: u32::try_from(tenant_max_connections).unwrap_or(u32::MAX),
                max_tenant_pools: usize::try_from(max_tenant_pools).unwrap_or(usize::MAX),
                ..WorkspaceConfig::default()
            },
            nats_url,
            nats_user,
            nats_token: lookup("NATS_TOKEN"),
            stream: lookup("NATS_ENTITY_EVENTS_STREAM")
                .unwrap_or_else(|| weldsuite_adapters_oss::DEFAULT_ENTITY_EVENTS_STREAM.to_owned()),
            dead_letter_stream: lookup("NATS_DEAD_LETTER_STREAM")
                .unwrap_or_else(|| "ENTITY_EVENTS_DLQ".to_owned()),
            subject_prefix,
            ensure_streams,
            stream_replicas: usize::try_from(replicas).unwrap_or(1).max(1),
            stream_max_bytes: byte_cap(stream_max_bytes),
            dead_letter_max_bytes: byte_cap(dead_letter_max_bytes),
            subscribers,
            valkey_url: lookup("VALKEY_URL"),
            valkey_realtime_prefix: lookup("VALKEY_REALTIME_PREFIX")
                .unwrap_or_else(|| "realtime:".to_owned()),
            valkey_cache_prefix: lookup("VALKEY_CACHE_PREFIX")
                .unwrap_or_else(|| "cache:".to_owned()),
            valkey_ledger_prefix: lookup("VALKEY_LEDGER_PREFIX")
                .unwrap_or_else(|| "weldsuite:outbound:".to_owned()),
            embeddings,
            webhook_allow_private,
            webhook_retry_sweep,
            restate_ingress_url: lookup("RESTATE_INGRESS_URL").filter(|url| !url.is_empty()),
            drain: Duration::from_secs(drain),
            files,
            mail_inbound,
            mail_sending_events: MailSendingEventsConfig::from_lookup(&lookup),
            master_db_flags: flags_master_db.then(|| Duration::from_secs(flags_refresh)),
            ai,
            sandbox,
            panel,
        })
    }
}

/// A stream size cap: 0 means none (`-1` on the stream), and a value past
/// `i64::MAX` is as good as none too.
fn byte_cap(bytes: u64) -> Option<i64> {
    if bytes == 0 {
        return None;
    }
    i64::try_from(bytes).ok()
}

#[cfg(test)]
mod tests {
    use std::collections::HashMap;

    use super::*;

    fn config(vars: &[(&str, &str)]) -> Result<ConsumeConfig, ConsumeConfigError> {
        let vars: HashMap<String, String> = vars
            .iter()
            .map(|(k, v)| ((*k).to_owned(), (*v).to_owned()))
            .collect();
        ConsumeConfig::from_lookup(|name| vars.get(name).cloned())
    }

    #[test]
    fn the_reach_send_queue_adds_its_subscriber() {
        let base = [
            ("DATABASE_URL_MASTER", "postgres://master"),
            ("NATS_URL", "nats://nats:4222"),
        ];
        let inline = config(&base).expect("valid");
        assert!(!inline.subscribers.iter().any(|s| s == REACH_SEND));
        assert!(inline.master_db_flags.is_none());
        let queued = config(&[
            base[0],
            base[1],
            ("REACH_SEND_QUEUE", "nats"),
            ("FEATURE_FLAGS", "master-db"),
        ])
        .expect("valid");
        assert!(queued.subscribers.iter().any(|s| s == REACH_SEND));
        assert_eq!(queued.master_db_flags, Some(Duration::from_secs(30)));
        assert!(config(&[base[0], base[1], ("REACH_SEND_QUEUE", "kafka")]).is_err());
    }

    #[test]
    fn the_reach_warmup_queue_adds_its_two_subscribers() {
        let base = [
            ("DATABASE_URL_MASTER", "postgres://master"),
            ("NATS_URL", "nats://nats:4222"),
        ];
        let inline = config(&base).expect("valid");
        assert!(
            !inline
                .subscribers
                .iter()
                .any(|s| s.starts_with("reach-warmup"))
        );
        let queued = config(&[base[0], base[1], ("REACH_WARMUP_QUEUE", "nats")]).expect("valid");
        assert!(queued.subscribers.iter().any(|s| s == REACH_WARMUP_SEND));
        assert!(queued.subscribers.iter().any(|s| s == REACH_WARMUP_ENGAGE));
        let listed = config(&[
            base[0],
            base[1],
            (
                "CONSUME_SUBSCRIBERS",
                "audit,reach-warmup-send,reach-warmup-engage",
            ),
        ])
        .expect("valid");
        assert_eq!(listed.subscribers.len(), 3);
        assert!(config(&[base[0], base[1], ("REACH_WARMUP_QUEUE", "sqs")]).is_err());
    }

    #[test]
    fn defaults_run_every_ported_subscriber() {
        let config = config(&[
            ("DATABASE_URL_MASTER", "postgres://master"),
            ("NATS_URL", "nats://nats:4222"),
        ])
        .expect("valid");
        let mut expected: Vec<&str> = PORTED.to_vec();
        if mail_served() {
            expected.push(MAIL_SENDING_EVENTS);
        }
        if core_served() {
            expected.push(MONEYBIRD_SYNC);
            expected.push(BOL_SYNC);
        }
        if crm_served() {
            expected.push(CRM_SIGNALS);
        }
        if hr_served() {
            expected.push(HR_TASKS);
        }
        if books_served() {
            expected.push(BOOKS_OCR);
            expected.push(BOOKS_INSTALLMENTS);
        }
        assert_eq!(config.subscribers, expected);
        assert_eq!(config.stream, "ENTITY_EVENTS");
        assert_eq!(config.subject_prefix, "entity-events");
        assert_eq!(config.dead_letter_stream, "ENTITY_EVENTS_DLQ");
        assert!(!config.webhook_allow_private);
        assert!(config.webhook_retry_sweep);
        assert!(config.embeddings.is_none());
        assert_eq!(config.stream_max_bytes, None);
        assert_eq!(config.dead_letter_max_bytes, None);
        assert_eq!(
            config.metrics_addr.map(|addr| addr.to_string()).as_deref(),
            Some("0.0.0.0:9464")
        );
        assert!(!format!("{config:?}").contains("postgres://master"));
    }

    #[test]
    fn metrics_can_be_turned_off_or_moved() {
        let base = [
            ("DATABASE_URL_MASTER", "postgres://master"),
            ("NATS_URL", "nats://nats:4222"),
        ];
        let off = config(&[base[0], base[1], ("METRICS_ADDR", "off")]).expect("valid");
        assert_eq!(off.metrics_addr, None);
        let moved = config(&[base[0], base[1], ("METRICS_ADDR", "127.0.0.1:9100")]).expect("valid");
        assert_eq!(
            moved.metrics_addr.map(|addr| addr.to_string()).as_deref(),
            Some("127.0.0.1:9100")
        );
        assert!(config(&[base[0], base[1], ("METRICS_ADDR", "9100")]).is_err());
    }

    #[test]
    fn caps_the_streams_when_asked() {
        let config = config(&[
            ("DATABASE_URL_MASTER", "postgres://master"),
            ("NATS_URL", "nats://nats:4222"),
            ("NATS_STREAM_MAX_BYTES", "12884901888"),
            ("NATS_DEAD_LETTER_MAX_BYTES", "0"),
        ])
        .expect("valid");
        assert_eq!(config.stream_max_bytes, Some(12_884_901_888));
        assert_eq!(config.dead_letter_max_bytes, None);
    }

    #[test]
    fn the_mail_bucket_turns_on_the_inbound_subscriber() {
        let config = config(&[
            ("DATABASE_URL_MASTER", "postgres://master"),
            ("NATS_URL", "nats://nats:4222"),
            ("S3_BUCKET_MAIL", "weldsuite-mail"),
            ("S3_ENDPOINT", "http://s3:9000"),
            ("S3_ACCESS_KEY_ID", "k"),
            ("S3_SECRET_ACCESS_KEY", "s"),
        ])
        .expect("valid");
        assert!(config.subscribers.iter().any(|s| s == MAIL_INBOUND));
        let inbound = config.mail_inbound.expect("configured");
        assert_eq!(inbound.stream, "MAIL_INBOUND");
        assert_eq!(inbound.subject, "mail.inbound");
        assert!(inbound.public.is_none());
        let error = super::ConsumeConfig::from_lookup(|name| {
            [
                ("DATABASE_URL_MASTER", "postgres://master"),
                ("NATS_URL", "nats://nats:4222"),
                ("CONSUME_SUBSCRIBERS", "mail-inbound"),
            ]
            .iter()
            .find(|(k, _)| *k == name)
            .map(|(_, v)| (*v).to_owned())
        })
        .expect_err("no mail bucket");
        assert_eq!(error.0.len(), 1, "{error}");
    }

    #[test]
    fn delivery_events_have_their_own_stream() {
        let base = [
            ("DATABASE_URL_MASTER", "postgres://master"),
            ("NATS_URL", "nats://nats:4222"),
        ];
        let defaults = config(&base).expect("valid");
        assert_eq!(
            defaults.mail_sending_events,
            MailSendingEventsConfig {
                stream: "MAIL_SENDING_EVENTS".to_owned(),
                subject: "mail.sending-events".to_owned(),
                dead_letter_stream: "MAIL_SENDING_EVENTS_DLQ".to_owned(),
            }
        );
        assert_eq!(defaults.valkey_ledger_prefix, "weldsuite:outbound:");
        let listed = config(&[
            base[0],
            base[1],
            ("CONSUME_SUBSCRIBERS", "audit,mail-sending-events"),
            ("NATS_MAIL_SENDING_EVENTS_STREAM", "MTA_EVENTS"),
            ("VALKEY_LEDGER_PREFIX", "eu:outbound:"),
        ])
        .expect("valid");
        assert_eq!(listed.subscribers, ["audit", MAIL_SENDING_EVENTS]);
        assert_eq!(listed.mail_sending_events.stream, "MTA_EVENTS");
        assert_eq!(listed.valkey_ledger_prefix, "eu:outbound:");
        let without = config(&[base[0], base[1], ("CONSUME_SUBSCRIBERS", "audit")]).expect("valid");
        assert!(!without.subscribers.iter().any(|s| s == MAIL_SENDING_EVENTS));
    }

    #[test]
    fn the_panel_bucket_turns_on_the_panel_writer() {
        let base = [
            ("DATABASE_URL_MASTER", "postgres://master"),
            ("NATS_URL", "nats://nats:4222"),
        ];
        let without = config(&base).expect("valid");
        assert!(!without.subscribers.iter().any(|s| s == PANEL_WRITER));
        assert!(without.panel.is_none());
        let with = config(&[
            base[0],
            base[1],
            ("VALKEY_URL", "redis://valkey:6379"),
            ("S3_BUCKET_PANEL", "weldsuite-panel"),
            ("S3_ENDPOINT", "http://rustfs:9000"),
            ("S3_ACCESS_KEY_ID", "k"),
            ("S3_SECRET_ACCESS_KEY", "s"),
            ("NATS_PANEL_EVENTS_MAX_AGE_DAYS", "7"),
            ("PANEL_WRITER_FLUSH_SECONDS", "60"),
            ("HOSTNAME", "weldsuite-consume-0"),
        ])
        .expect("valid");
        assert!(with.subscribers.iter().any(|s| s == PANEL_WRITER));
        // The collector's project state is applied beside it, and the apps'
        // history written to the same lakehouse.
        assert!(with.subscribers.iter().any(|s| s == PANEL_STATE));
        assert!(with.subscribers.iter().any(|s| s == ANALYTICS));
        let panel = with.panel.expect("the writer's settings");
        assert_eq!(panel.settings.flush_after, Duration::from_secs(60));
        assert_eq!(panel.settings.flush_bytes, 64 * 1024 * 1024);
        assert_eq!(panel.streams.max_age, Duration::from_hours(7 * 24));
        assert_eq!(panel.holder, "weldsuite-consume-0");
        // Without Valkey there is no lease: refused, not silently off.
        let error = config(&[
            base[0],
            base[1],
            ("S3_BUCKET_PANEL", "weldsuite-panel"),
            ("S3_ENDPOINT", "http://rustfs:9000"),
            ("S3_ACCESS_KEY_ID", "k"),
            ("S3_SECRET_ACCESS_KEY", "s"),
            ("PANEL_WRITER_MAX_PENDING", "lots"),
        ])
        .expect_err("no valkey");
        // The bad number, and each subscriber's lease.
        assert_eq!(error.0.len(), 4, "{error}");
        let error = config(&[base[0], base[1], ("CONSUME_SUBSCRIBERS", "panel-writer")])
            .expect_err("no bucket");
        assert_eq!(error.0.len(), 2, "{error}");
        let error = config(&[base[0], base[1], ("CONSUME_SUBSCRIBERS", "panel-state")])
            .expect_err("no bucket");
        assert_eq!(error.0.len(), 2, "{error}");
        let error = config(&[base[0], base[1], ("CONSUME_SUBSCRIBERS", "analytics")])
            .expect_err("no bucket");
        assert_eq!(error.0.len(), 2, "{error}");
    }

    #[test]
    fn lists_every_problem() {
        let error = config(&[
            ("CONSUME_SUBSCRIBERS", "audit,nonesuch"),
            ("EMBEDDINGS_URL", "http://tei"),
            ("WEBHOOK_ALLOW_PRIVATE_NETWORKS", "yes"),
        ])
        .expect_err("invalid");
        assert_eq!(error.0.len(), 5, "{error}");
    }
}
