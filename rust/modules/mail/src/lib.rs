//! WeldMail: mail-api's routes (`apps/workers/mail-api/src/index.ts`), its
//! jobs and its queue consumers, on the Kubernetes editions (ADR MAIL-010).
//!
//! One module per mail-api route group under [`routes`], each with a
//! `routes()` at its paths relative to `/api`, assembled by [`router`];
//! `/internal/outbound` (the outbound guard's staff API, a shared secret,
//! not a session) by [`internal_outbound_router`]. The README lists which
//! groups are ported; the shared mail logic is `weldsuite-mail-domain`.
//! Mail AI (`/api/mail-ai`, `services/mail/ai.ts`) and the outbound abuse
//! review ([`review`]) run on `weldsuite-ai` (ADR AI-012).

#![allow(clippy::result_large_err)] // the handlers return the response a check ends with

mod ai;
mod caller;
pub mod consumers;
mod crm;
pub mod cron;
pub mod review;
mod routes;
pub mod scheduled;
pub mod send;
mod util;

/// Whether a `WELDMAIL_DOMAIN` may carry free addresses on Kubernetes: a
/// domain name that is not one of Global's (`/config.json`'s
/// `mail-free-addresses` follows it).
pub use routes::mail_weldmail::is_free_apex;

use std::collections::HashMap;
use std::sync::Arc;

use axum::Router;
use weldsuite_db::PgPool;
use weldsuite_events::EntityEventPublisher;
use weldsuite_mail_domain::domains::MailDomains;
use weldsuite_mail_domain::outbound::OutboundBindings;
use weldsuite_mail_domain::recipients::DnsOverHttps;
use weldsuite_permissions::{PermissionGate, PermissionQueries};
use weldsuite_ports::{DynCache, DynJobs, DynSystemMail, FileStores, OutboundHttp};

pub(crate) use caller::Caller;

/// What the mail handlers share: the app's side of every binding a request
/// may override (conformance builds insert the test's).
#[derive(Clone)]
pub struct MailState {
    pub events: EntityEventPublisher,
    /// The master database (sender ownership, the outbound policies and
    /// cases, the workspace lookup).
    pub master: Option<PgPool>,
    /// `WORKSPACE_CACHE`: the sender-ownership and MX caches.
    pub cache: Option<Arc<dyn DynCache>>,
    /// Customer mail (`SEND_EMAIL`) and the outbound ledgers.
    pub outbound: OutboundBindings,
    /// `PRIVATE_STORAGE` and `STORAGE`: attachments.
    pub files: Option<FileStores>,
    /// Scheduled sends (`SEND_SCHEDULED_EMAIL`).
    pub jobs: Option<Arc<dyn DynJobs>>,
    /// System mail (`@weldsuite/emails`): the staff alerts.
    pub system_mail: Option<Arc<dyn DynSystemMail>>,
    /// Third-party HTTP (one-click unsubscribe requests, WeldHost's DNS host).
    pub http: Option<OutboundHttp>,
    /// DNS-over-HTTPS for the recipients' MX lookup.
    pub doh: Option<Arc<dyn DnsOverHttps>>,
    /// Custom domains (`MailDomains`, MAIL-010): the MTA's domain API on the
    /// EU edition, the manual records otherwise; `None` when the edition
    /// offers none (`MAIL_MX_HOST` unset). The `/api/mail-domains` routes and
    /// a new mailbox on a WeldHost domain register domains through it.
    pub domains: Option<Arc<dyn MailDomains>>,
    /// Another workspace's tenant database and whether it is suspended,
    /// by reference (`/api/mailboxes`).
    pub workspace_tenants: Option<WorkspaceTenants>,
    /// The install's AI (`/api/mail-ai`, feature `mail`, ADR AI-012); `None`
    /// with AI off, and the AI routes answer 503 `ai_unavailable` as mail-api
    /// does without its gateway. A conformance request carries its own.
    pub ai: Option<weldsuite_ai::Ai>,
    /// The install's Microsoft app, for mailboxes connected at Outlook
    /// (MAIL-022); `None` offers none.
    pub outlook: Option<Arc<weldsuite_mail_outlook::Outlook>>,
    /// The worker's env values the routes read (`OUTBOUND_ADMIN_SECRET`,
    /// `ABUSE_NOTIFY_EMAIL`, …), from the process.
    pub env: Arc<HashMap<String, String>>,
}

impl std::fmt::Debug for MailState {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("MailState")
            .field("master", &self.master.is_some())
            .field("outbound", &self.outbound)
            .field("domains", &self.domains.as_ref().map(|d| d.provider()))
            .field("ai", &self.ai.is_some())
            .field("outlook", &self.outlook.is_some())
            .finish_non_exhaustive()
    }
}

/// A workspace's tenant database and whether it is suspended, by reference
/// (`getWorkspaceContextForOrg`).
pub type WorkspaceTenants = Arc<
    dyn Fn(String) -> weldsuite_ports::BoxFuture<'static, Result<(PgPool, bool), String>>
        + Send
        + Sync,
>;

/// Other workspaces' tenant databases a conformance test shares, by
/// reference.
#[derive(Clone, Debug)]
pub struct RequestTenantDatabases(pub Arc<HashMap<String, PgPool>>);

/// The env values mail-api's routes read, from the process environment.
pub fn env_from_process() -> HashMap<String, String> {
    [
        "OUTBOUND_ADMIN_SECRET",
        "ABUSE_NOTIFY_EMAIL",
        "ADMIN_CONSOLE_URL",
        "ENVIRONMENT",
        "R2_PUBLIC_URL",
        "WELDMAIL_DOMAIN",
        "NATS_MAIL_INBOUND_SUBJECT",
        // WeldHost's DNS host: a mail domain's records are written there.
        "HETZNER_DNS_API_TOKEN",
        "WELDHOST_NAMESERVERS",
    ]
    .into_iter()
    .filter_map(|name| {
        std::env::var(name)
            .ok()
            .map(|value| (name.to_owned(), value))
    })
    .collect()
}

/// mail-api's `/api` routes, at their paths relative to `/api`, behind the
/// session, tenant database, licence and flag layers. Each route carries
/// its `requirePermission` from `gate`.
pub fn router<S, Q>(state: MailState, gate: &Arc<PermissionGate<Q>>) -> Router<S>
where
    S: Clone + Send + Sync + 'static,
    Q: PermissionQueries + 'static,
{
    Router::new()
        .merge(routes::mail_sending::routes(state.clone(), gate))
        .merge(routes::mail_accounts::routes(state.clone(), gate))
        .merge(routes::mail_outlook::routes(state.clone(), gate))
        .merge(routes::mail_folders::routes(state.clone(), gate))
        .merge(routes::mail_labels::routes(state.clone(), gate))
        .merge(routes::mail_groups::routes(state.clone(), gate))
        .merge(routes::mail_signatures::routes(state.clone(), gate))
        .merge(routes::mail_attachments::routes(state.clone(), gate))
        .merge(routes::mail_drafts::routes(state.clone(), gate))
        .merge(routes::mail_snooze::routes(state.clone(), gate))
        .merge(routes::mail_follow_ups::routes(state.clone(), gate))
        .merge(routes::mail_threads::routes(state.clone(), gate))
        .merge(routes::mail_templates::routes(state.clone(), gate))
        .merge(routes::mail_rules::routes(state.clone(), gate))
        .merge(routes::mail_domains::routes(state.clone(), gate))
        .merge(routes::mail_dmarc::routes(state.clone(), gate))
        .merge(routes::mail_weldmail::routes(state.clone(), gate))
        .merge(routes::mail_sync::routes(state.clone(), gate))
        .merge(routes::mail_scheduled::routes(state.clone(), gate))
        .merge(routes::mail_subscriptions::routes(state.clone(), gate))
        .merge(routes::mail_ai::routes(state.clone(), gate))
        .merge(routes::mail_analytics::routes(state.clone(), gate))
        .merge(routes::mail_link_check::routes(state.clone(), gate))
        .merge(routes::mail_security::routes(state.clone(), gate))
        .merge(routes::mail_messages::routes(state, gate))
}

/// `/api/mailboxes`: the user's mailboxes across workspaces, behind the
/// session alone (`clerkMiddleware` without a workspace). Relative to `/api`.
pub fn mailboxes_router<S>(state: MailState) -> Router<S>
where
    S: Clone + Send + Sync + 'static,
{
    routes::mailboxes::routes(state)
}

/// `/webhook/outlook-mail`: Microsoft Graph's notifications of new mail in
/// connected mailboxes (MAIL-022), before any authentication.
pub fn outlook_webhook_router<S>(state: MailState) -> Router<S>
where
    S: Clone + Send + Sync + 'static,
{
    routes::mail_outlook::webhook(state)
}

/// `/internal/outbound`: the outbound guard's staff API for the admin
/// console (`OUTBOUND_ADMIN_SECRET`), outside the session layers. Relative
/// to its prefix.
pub fn internal_outbound_router<S>(state: MailState) -> Router<S>
where
    S: Clone + Send + Sync + 'static,
{
    routes::internal_outbound::routes(state)
}
