//! WeldHost: host-api's routes (`apps/workers/host-api`): domains (search,
//! availability, checkout, registration polling, external domains and their
//! ownership check, registrar toggles, sync, auth codes), DNS zones, DNS
//! records (the DNS host is their source of truth), domain transfers and
//! email forwards under `/api`, domain forwards ([`forwards`], with the
//! redirect service [`forward_edge_router`]), Realtime Register's process webhook at
//! `/public/webhooks/realtime-register`, and the admin console's read of
//! Realtime Register's price list at `/internal/host` ([`internal_router`]).
//!
//! Providers, all reached over the outbound HTTP port (the test's fetch stub
//! in conformance):
//!
//! - registration, transfers and registrar state: Realtime Register's REST
//!   API and its ADAC availability checker ([`registrar`]);
//! - DNS hosting, behind `weldsuite_host_domain::dns_host::DnsHost`:
//!   Hetzner's Cloud DNS (ADR HOST-008), where `WELDHOST_NAMESERVERS` names
//!   the branded nameservers customers use; the legacy Cloudflare Registrar
//!   ([`cloudflare`]) only for `registrar = 'cloudflare'` rows;
//! - DNS lookups (ownership TXT records, the record scan): DNS over HTTPS.
//!
//! The DNS hosting itself (the Hetzner client, writing records and re-syncing
//! zones, record locks, WeldReach's records, DNS over HTTPS) is
//! `weldsuite-host-domain`, which the public API's `/v1` DNS routes share.
//!
//! Domains are paid through plan billing's Mollie account (ADR HOST-009,
//! feature `domain-purchase`), behind the [`DomainBilling`] port the binary
//! implements over `weldsuite-core-billing`: a hosted checkout for a
//! registration, registered at Realtime Register once Mollie reports it
//! paid ([`settle_domain_payment`]); a renewal charged on the workspace's
//! mandate by the auto-renew sweep ([`run_domain_auto_renew`]) or by
//! "Renew now", a hosted checkout without one. Each paid charge gets its
//! WeldBooks invoice from plan billing. Without the port (no plan billing)
//! the checkout and renewal routes answer 503.
//!
//! The SSL certificates of the host names other apps connected (forms, shops,
//! WeldPanel collection) are read here too, for the domain page and for the
//! warning that one isn't renewing ([`certificates`]).
//!
//! Paths, bodies, status codes, messages and entity events are the
//! TypeScript worker's; its tests run against this crate in the `host`
//! conformance suite (`rust/conformance/suites.json`).

mod billing;
mod certificates;
mod cloudflare;
mod cron;
mod dns_records;
mod dns_zones;
mod domains;
mod email_forwards;
mod forwards;
mod internal;
mod js;
mod listing;
mod registrar;
mod renew_due;
mod rows;
mod transfers;
mod webhook;
mod weldreach;

use std::sync::Arc;

use axum::Router;
use axum::body::Bytes;
use axum::extract::FromRequestParts;
use axum::response::{IntoResponse, Response};
use http::HeaderMap;
use http::header::CONTENT_TYPE;
use http::request::Parts;
use serde_json::{Map, Value};
use time::OffsetDateTime;
use weldsuite_auth::AuthContext;
use weldsuite_catalogs::entity_events::EventName;
use weldsuite_db::{MasterDb, PgPool, Tenant};
use weldsuite_events::{EntityEventPublisher, EventContext, iso_timestamp, publish_entity_event};
use weldsuite_host_domain::DnsSettings;
use weldsuite_host_domain::dns_host::Dns;
use weldsuite_kit::validation::{Issues, json_body, query_values};
use weldsuite_kit::{ApiError, RequestEnv};
use weldsuite_permissions::{PermissionGate, PermissionQueries};
use weldsuite_ports::{BoxFuture, DynCache, OutboundHttp, RequestCache};

pub use billing::{
    BillingRefusal, CheckoutReturn, DomainBilling, DomainCharge, DomainLine, DomainPayment,
    DomainPaymentKind, DomainPaymentState, RenewalCharge, StartedCheckout,
};
pub use certificates::{
    CertificateApp, CertificateLookup, CertificateWatchResult, run_certificate_watch,
};
pub use cron::{AutoRenewResult, run_domain_auto_renew};
pub use domains::settle_domain_payment;
pub use forwards::{ForwardEdge, forward_edge_router, sweep_forwards};
pub(crate) use weldsuite_host_domain::{
    DNS_ERROR_CODE, DNS_PROVIDER, DNS_PROVIDER_LABEL, FORMER_DNS_PROVIDER, ZoneDns,
};

/// A workspace's tenant database, by its Clerk org id or `workspaces.id`
/// (`getTenantDbForWorkspace`), with the workspace's `workspaces.id`.
pub type TenantDatabases =
    Arc<dyn Fn(String) -> BoxFuture<'static, Result<(PgPool, String), String>> + Send + Sync>;

/// What the WeldHost handlers share.
#[derive(Clone)]
pub struct HostState {
    pub events: EntityEventPublisher,
    /// The workspace cache (`WORKSPACE_CACHE`): Realtime Register process
    /// mappings. A request's `RequestCache` (conformance) wins.
    pub cache: Option<Arc<dyn DynCache>>,
    /// The master database: TLD pricing and the auto-renew due index. A
    /// request's `MasterDb` (conformance) wins.
    pub master: Option<PgPool>,
    /// Realtime Register, Hetzner, the legacy Cloudflare Registrar and DNS over
    /// HTTPS. A request's
    /// `OutboundHttp` (conformance) wins.
    pub http: Option<OutboundHttp>,
    /// A workspace's tenant database, for the webhook. A request's `Tenant`
    /// (conformance) wins.
    pub tenants: Option<TenantDatabases>,
    /// Plan billing's Mollie account, which domains are paid through. `None`
    /// where the install has no plan billing: nothing can be bought.
    pub billing: Option<Arc<dyn DomainBilling>>,
    /// In-app notifications: the warnings that a domain needs renewing by
    /// hand and that a certificate isn't renewing.
    pub notifier: weldsuite_notifications::Notifier,
    /// Domain forwarding: cert-manager and the ingress addresses forwarded
    /// host names point at. `None` where the install has no redirect
    /// service.
    pub forwarding: Option<Arc<weldsuite_custom_domains::CertManagerHosts>>,
    /// Reads the certificates of the host names other apps connected
    /// ([`certificates`]). `None` where the install issues none.
    pub certificates: Option<CertificateLookup>,
}

impl std::fmt::Debug for HostState {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("HostState")
            .field("events", &self.events)
            .field("cache", &self.cache.is_some())
            .field("master", &self.master.is_some())
            .field("http", &self.http.is_some())
            .field("billing", &self.billing.is_some())
            .field("forwarding", &self.forwarding.is_some())
            .finish_non_exhaustive()
    }
}

/// host-api's routes, relative to `/api`, to merge behind the session,
/// tenant database, licence and flag layers. Writes to `/domains` and
/// `/domain-transfers` mark the workspace due for the auto-renew sweep.
pub fn router<S, Q>(state: HostState, gate: &Arc<PermissionGate<Q>>) -> Router<S>
where
    S: Clone + Send + Sync + 'static,
    Q: PermissionQueries + 'static,
{
    let due = axum::middleware::from_fn_with_state(state.clone(), renew_due::mark);
    Router::new()
        .nest("/dns-records", dns_records::routes(gate))
        .nest("/dns-zones", dns_zones::routes(gate))
        .nest(
            "/domain-transfers",
            transfers::routes(gate).layer(due.clone()),
        )
        .nest("/domains", domains::routes(gate).layer(due))
        .nest("/domain-forwards", forwards::routes(gate))
        .nest("/email-forwards", email_forwards::routes(gate))
        .with_state(state)
}

/// Realtime Register's process webhook, at its full path
/// (`/public/webhooks/realtime-register`), served ahead of the session: the
/// shared `?token=` is its credential.
pub fn public_router<S>(state: HostState) -> Router<S>
where
    S: Clone + Send + Sync + 'static,
{
    webhook::router(state)
}

/// WeldHost's staff API for the admin console, to nest at `/internal/host`
/// ahead of the session: the console's `x-admin-secret` is its credential.
/// Realtime Register's price list for the Domain Pricing page.
pub fn internal_router<S>(state: HostState) -> Router<S>
where
    S: Clone + Send + Sync + 'static,
{
    internal::routes(state)
}

/// Who is asking, in which workspace, with what the request brings.
pub(crate) struct Caller {
    pub(crate) db: PgPool,
    /// `c.get('clerkOrgId')`: the key of the process mapping the webhook reads.
    pub(crate) clerk_org_id: Option<String>,
    /// `workspaces.id`: the owner Hetzner zones are labelled with.
    workspace_id: String,
    pub(crate) events: EventContext,
    env: Option<RequestEnv>,
    cache: Option<Arc<dyn DynCache>>,
    master: Option<PgPool>,
    http: Option<OutboundHttp>,
}

impl Caller {
    /// `publishEntityEvent({ c, entityType, action, entityId, data })`.
    pub(crate) fn publish(
        &self,
        state: &HostState,
        event: EventName,
        entity_id: &str,
        data: &Value,
    ) {
        publish_entity_event(&state.events, &self.events, event, entity_id, data);
    }

    /// The request's providers and settings.
    pub(crate) fn providers(&self, state: &HostState) -> Providers {
        let mut providers = Providers::new(
            self.env.as_ref(),
            self.http.clone().or_else(|| state.http.clone()),
        );
        providers.dns.workspace = Some(self.workspace_id.clone());
        providers
    }

    /// The master database (`getMasterDb(c.env)`): the test's in
    /// conformance, else the app's.
    pub(crate) fn master(&self, state: &HostState) -> Option<PgPool> {
        if self.env.is_some() {
            return self.master.clone();
        }
        state.master.clone()
    }

    /// `c.env.WORKSPACE_CACHE`: the test's in conformance, else the app's.
    pub(crate) fn cache(&self, state: &HostState) -> Option<Arc<dyn DynCache>> {
        if self.env.is_some() {
            return self.cache.clone();
        }
        state.cache.clone()
    }
}

/// `c.env.<name>`: the request's env (conformance), else the process's.
/// An empty value reads as unset.
pub(crate) fn env_value(env: Option<&RequestEnv>, name: &str) -> Option<String> {
    match env {
        Some(env) => env.get(name).map(str::to_owned),
        None => std::env::var(name).ok(),
    }
    .filter(|value| !value.is_empty())
}

/// The third parties a request reaches, configured from its env.
#[derive(Clone)]
pub(crate) struct Providers {
    pub(crate) http: OutboundHttp,
    /// `getRealtimeRegistrar(c.env)`.
    pub(crate) rtr: Option<registrar::RealtimeRegistrar>,
    /// `CLOUDFLARE_API_TOKEN`: the legacy registrar's.
    pub(crate) cf_token: Option<String>,
    /// `CLOUDFLARE_ACCOUNT_ID ?? CF_ACCOUNT_ID`.
    pub(crate) cf_account: Option<String>,
    /// The platform contact handles (`REALTIME_REGISTER_CONTACT_*`).
    pub(crate) contacts: registrar::ContactEnv,
    /// Where customer zones are kept (`HETZNER_DNS_API_TOKEN`,
    /// `WELDHOST_NAMESERVERS`), for the caller's workspace (set by
    /// [`Caller::providers`], and by a paid registration for its order's
    /// workspace; `None` for the registrar's webhook and the sweep, which
    /// touch no zone).
    pub(crate) dns: DnsSettings,
}

impl Providers {
    pub(crate) fn new(env: Option<&RequestEnv>, http: Option<OutboundHttp>) -> Self {
        let http = http.unwrap_or_else(weldsuite_host_domain::unreachable_http);
        let value = |name: &str| env_value(env, name);
        Self {
            rtr: registrar::RealtimeRegistrar::from_env(&value, http.clone()),
            cf_token: value("CLOUDFLARE_API_TOKEN"),
            cf_account: value("CLOUDFLARE_ACCOUNT_ID").or_else(|| value("CF_ACCOUNT_ID")),
            contacts: registrar::ContactEnv {
                admin: value("REALTIME_REGISTER_CONTACT_ADMIN"),
                tech: value("REALTIME_REGISTER_CONTACT_TECH"),
                billing: value("REALTIME_REGISTER_CONTACT_BILLING"),
            },
            dns: DnsSettings::from_env(&value, http.clone()),
            http,
        }
    }

    /// Whether the DNS host has its credentials.
    pub(crate) fn configured(&self) -> bool {
        self.dns.configured()
    }

    /// The DNS host of a zone row: see [`DnsSettings::zone_dns`].
    pub(crate) fn zone_dns(&self, zone: Option<&Value>) -> ZoneDns {
        self.dns.zone_dns(zone)
    }

    /// Where a new zone is made: the DNS host, `None` without the
    /// credentials.
    pub(crate) fn new_zone_host(&self) -> Option<Dns> {
        self.dns.host()
    }

    /// `getCloudflareRegistrar(c.env)`: the legacy registrar, for
    /// `registrar = 'cloudflare'` rows only.
    pub(crate) fn cf_registrar(&self) -> Option<cloudflare::CloudflareRegistrar> {
        let token = self.cf_token.clone()?;
        let account = self.cf_account.clone()?;
        Some(cloudflare::CloudflareRegistrar::new(
            self.http.clone(),
            &token,
            &account,
        ))
    }
}

/// Behind the session and tenant database layers; without them it is a
/// routing mistake (500).
impl<S: Send + Sync> FromRequestParts<S> for Caller {
    type Rejection = ApiError;

    fn from_request_parts(
        parts: &mut Parts,
        _state: &S,
    ) -> impl Future<Output = Result<Self, Self::Rejection>> + Send {
        let extensions = &parts.extensions;
        let caller = if let (Some(auth), Some(tenant)) =
            (extensions.get::<AuthContext>(), extensions.get::<Tenant>())
        {
            Ok(Self {
                db: tenant.db.clone(),
                clerk_org_id: tenant.clerk_org_id.clone(),
                workspace_id: tenant.workspace_id.clone(),
                events: EventContext::for_request(auth, tenant),
                env: extensions.get::<RequestEnv>().cloned(),
                cache: extensions
                    .get::<RequestCache>()
                    .map(|cache| Arc::clone(&cache.0)),
                master: extensions.get::<MasterDb>().map(|master| master.0.clone()),
                http: extensions.get::<OutboundHttp>().cloned(),
            })
        } else {
            tracing::error!("host: a route without the session or tenant layer");
            Err(ApiError::internal())
        };
        std::future::ready(caller)
    }
}

/// `new Date()` as Drizzle writes it.
pub(crate) fn now() -> String {
    iso_timestamp(OffsetDateTime::now_utc())
}

/// `zValidator('json', schema)`: the body read by `read`, or the 400 (bad
/// JSON, or the schema's issues).
pub(crate) fn validate<T>(
    headers: &HeaderMap,
    body: &Bytes,
    read: impl FnOnce(&mut Issues, &Map<String, Value>) -> T,
) -> Result<T, Box<Response>> {
    let content_type = headers
        .get(CONTENT_TYPE)
        .and_then(|value| value.to_str().ok());
    let body = json_body(content_type, body).map_err(|bad| Box::new(bad.into_response()))?;
    let mut issues = Issues::default();
    let value = issues.object(&body).map(|fields| read(&mut issues, fields));
    issues
        .finish()
        .map_err(|invalid| Box::new(invalid.into_response()))?;
    value.ok_or_else(|| Box::new(ApiError::internal().into_response()))
}

/// `zValidator('query', schema)`: the query read by `read`, or the 400.
pub(crate) fn validate_query<T>(
    raw: Option<&str>,
    read: impl FnOnce(&mut Issues, &Map<String, Value>) -> T,
) -> Result<T, Box<Response>> {
    let query = query_values(raw);
    let mut issues = Issues::default();
    let value = read(&mut issues, &query);
    issues
        .finish()
        .map_err(|invalid| Box::new(invalid.into_response()))?;
    Ok(value)
}

/// A 500 carrying the route's message, after logging what went wrong.
pub(crate) fn internal(error: &dyn std::fmt::Display, message: &str) -> Response {
    tracing::error!(%error, "[host-api] {message}");
    ApiError::internal().with_message(message).into_response()
}

/// An error envelope with any status and code.
pub(crate) fn error_response(status: http::StatusCode, code: &str, message: &str) -> Response {
    ApiError::new(status, code.to_owned(), message).into_response()
}

/// A body answered as it is (`c.json(body, status)`).
pub(crate) fn json_response(status: http::StatusCode, body: Value) -> Response {
    (status, axum::Json(body)).into_response()
}
