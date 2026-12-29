//! Open-source adapters for the ports of `weldsuite-ports`, for the
//! Kubernetes editions (EU and self-hosted), where the Cloudflare bindings the
//! workers use do not exist.
//!
//! | Port | Adapter | Replaces |
//! |---|---|---|
//! | `Cache` | [`ValkeyCache`] | KV `WORKSPACE_CACHE` |
//! | `RealtimePublisher` | [`ValkeyRealtime`] (pub/sub; [`realtime::ValkeyBackplane`] is the WebSocket gateway's side) | realtime-worker `/publish/*` over `REALTIME`, and its Durable Objects' state |
//! | `EventBus` | [`JetStreamEventBus`] | Queue `ENTITY_EVENTS` |
//! | `FlagSource` | [`MasterDbFlagSource`] | Cloudflare Flagship `FLAGSHIP` |
//! | `FileStore` | [`S3FileStore`] (MinIO, Garage, Ceph RGW, Hetzner, AWS) | R2 `PRIVATE_STORAGE`, `STORAGE` |
//! | `Jobs` | [`RestateJobs`], with [`serve_endpoint`] and [`register_deployment`] | Cloudflare Workflows |
//! | `SystemMail` | [`SmtpMail`] (any SMTP relay) | Email Service `SEND_EMAIL` |
//! | `MailTransport` | [`SmtpMailTransport`] (customer mail, its own relay identity, MAIL-010) | `SEND_EMAIL` for user-written mail |
//! | `LedgerStore` | [`ValkeyLedgerStore`] (one Lua script per commit) | the `OutboundLedger` / `OutboundPlatformBudget` Durable Objects |
//! | `Identity` | [`ZitadelIdentity`]; in membership mode, WeldSuite's own memberships with [`WeldIdIdentity`] (WeldID's admin API) or [`OidcIdentity`] (any OIDC provider, people from their tokens) | Clerk's Backend API |
//! | `SsoDirectory` | [`WeldIdSso`] (WeldID's SSO connections, over [`WeldIdIdentity`]'s admin client) | Clerk's SAML connections |
//! | `WorkspaceSelections` | [`WeldIdWorkspaceSelections`] (WeldID's tenant selection for MCP sign-ins, over [`WeldIdIdentity`]'s admin client) | Clerk's organization picker at OAuth consent |
//! | `SignInProvider` | [`ZitadelSignIn`] (Zitadel's session API, as its login client) | Clerk's sign-in, which Global's browser calls itself |
//! | `OutboundHttp` | [`ReqwestOutbound`] | a Worker's `fetch` to third parties |
//! | `DatabaseProvisioner` | [`CnpgProvisioner`] (CloudNativePG shards behind `PgBouncer`) | Neon provisioning |
//! | `BatchHandler` (consuming) | [`run_consumer`] on a durable `JetStream` consumer | Queue consumers of the hub subscribers |
//! | `Embeddings` | [`OpenAiEmbeddings`] (any OpenAI-compatible endpoint) | Workers AI through the AI Gateway |
//! | `VirusScanner` | [`ClamdScanner`] (clamd's `INSTREAM` over TCP) | nothing: Global never scanned attachments |
//! | (leases) | [`ValkeyLease`]: one holder at a time for a named piece of work | a Durable Object's single instance |
//!
//! Adapters take their settings as arguments; the server reads them from the
//! environment.

mod clamd;
mod cnpg;
pub mod collab;
mod embeddings;
mod flags;
mod http;
mod imap;
mod memberships;
mod nats;
mod nats_consume;
mod oidc_identity;
pub mod realtime;
mod restate;
mod s3;
mod smtp;
mod smtp_transport;
mod valkey;
mod valkey_lease;
mod valkey_ledger;
mod weldid;
mod weldid_sso;
mod weldid_workspace_selection;
mod zitadel;
mod zitadel_api;
mod zitadel_sign_in;

pub use clamd::ClamdScanner;
pub use cnpg::{CnpgOptions, CnpgProvisioner, CnpgShard, database_names};
pub use embeddings::{OpenAiEmbeddings, OpenAiEmbeddingsOptions};
pub use flags::{DEFAULT_FLAG_REFRESH, MasterDbFlagSource};
pub use http::ReqwestOutbound;
pub use imap::AsyncImapConnector;
pub use memberships::{
    INVITATION_DAYS, INVITATION_EMAIL_MISMATCH, INVITATION_EMAIL_UNVERIFIED, INVITATION_EXPIRED,
};
pub use nats::{
    DEFAULT_ENTITY_EVENTS_STREAM, DEFAULT_PANEL_EVENTS_STREAM, DEFAULT_PANEL_EVENTS_SUBJECT,
    DEFAULT_PANEL_STATE_STREAM, JetStreamEventBus, NatsOptions, PANEL_BOTS_SUBJECT,
    PANEL_REPLAYS_SUBJECT, PANEL_STATE_SUBJECTS, entity_events_stream_config,
    panel_events_stream_config, panel_state_stream_config,
};
pub use nats_consume::{
    Action, CONSUMER_MESSAGES_METRIC, ConsumerSpec, dead_letter_stream_config, dead_letter_subject,
    decide, ensure_consumer, publish_dead_letter, run_consumer,
};
pub use oidc_identity::{
    DEFAULT_EMAIL_VERIFIED_CLAIM, OidcIdentity, OidcIdentityOptions, TokenPerson,
};
pub use restate::{
    JOBS_SERVICE, JobCall, RestateJobs, SIGNALS_OBJECT, WeldsuiteJobSignals, WeldsuiteJobs,
    register_deployment, serve_endpoint,
};
pub use s3::{S3FileStore, S3Options};
pub use smtp::SmtpMail;
pub use smtp_transport::{SmtpMailTransport, refusal_code};
pub use valkey::{ValkeyCache, ValkeyRealtime, connect_valkey};
pub use valkey_lease::ValkeyLease;
pub use valkey_ledger::ValkeyLedgerStore;
pub use weldid::{WELDID_ADMIN_SCOPES, WeldIdIdentity, WeldIdOptions};
pub use weldid_sso::{WELDID_SSO_TENANTS_PATH, WeldIdSso};
pub use weldid_workspace_selection::{WELDID_TENANT_SELECTIONS_PATH, WeldIdWorkspaceSelections};
pub use zitadel::{ZitadelIdentity, ZitadelOptions};
pub use zitadel_sign_in::{ZitadelSignIn, ZitadelSignInOptions};
