//! WeldSuite's public API, external-api (`apps/workers/external-api`,
//! `api.weldsuite.org` on Global): `/v1/<object>` for third-party
//! integrations, the `weld` CLI and installed WeldApps.
//!
//! On Kubernetes the API is served by `weldsuite serve` on the edition's own
//! host, at `/v1` beside `/api` (one host serves every path, OPS-013); the
//! frontends learn the origin from `/config.json` (`publicApiUrl`).
//!
//! The layers, outermost first, as `src/index.ts` runs them on `/v1/*`:
//! [`authenticate`] (a `wsk_` key or a `wsat_` app token → [`ApiSession`] and
//! the tenant database), [`licence_gate`] (a partner-managed workspace's
//! licence, a read-only workspace's writes) and [`rate_limit`] (per
//! workspace, from its plan, on the cache's counters; see
//! `weldsuite_core_domain::api_rate_limit`). Routes then check their scope
//! (`requireScope`).
//!
//! The object groups are mounted only where their module is served
//! (`mounts`): a group of a module not ported to Rust is not on Kubernetes.
//! Paths, bodies, status codes, messages and entity events are the
//! TypeScript worker's; its tests run against this crate in the
//! `external-api` conformance suite (`rust/conformance/suites.json`).

// Handlers answer a ready `Response` as their error (a validation failure).
#![allow(clippy::result_large_err)]

/// `requireScope(scope)` as a route layer.
macro_rules! scope {
    ($scope:literal) => {
        axum::middleware::from_fn_with_state($scope, crate::session::require_scope)
    };
}

mod agent_bridge;
mod analytics;
mod app_storage;
mod audit_logs;
mod auth;
mod books;
mod bound;
mod calendar;
mod chat;
mod chat_access;
mod connect;
mod crm;
mod crud;
mod custom_fields;
mod desk;
mod drive;
mod flow;
mod gates;
mod git_deploy;
mod hooks;
mod host;
mod inbox;
mod index;
mod know;
mod legal_entities;
mod list;
mod mail;
mod merge;
mod oauth;
mod odata;
mod owner;
mod panel;
mod person_access;
#[cfg(test)]
mod plan_counts_db;
mod project_sheets;
mod record_chats;
mod schemas;
#[rustfmt::skip]
mod schemas_gen;
mod session;
mod settings;
mod simple;
mod social;
mod social_posts;
mod square;
mod table;
#[rustfmt::skip]
mod tables_gen;
mod user_apps;
pub mod zod;

use std::collections::HashMap;
use std::sync::Arc;

use axum::Router;
use axum::extract::DefaultBodyLimit;
use axum::http::StatusCode;
use axum::routing::{get, post, put};
use weldsuite_core_domain::plan_counts::{Count, check_count_as, counts_enforce};
use weldsuite_core_domain::plan_history::PlanHistory;
use weldsuite_db::{PgPool, Workspaces};
use weldsuite_events::EntityEventPublisher;
use weldsuite_kit::ApiError;
use weldsuite_ports::DynCache;

pub use auth::{authenticate, insert_session, tier_from_plan};
pub use gates::{licence_gate, module_for_external_path, rate_limit};
pub use owner::{route_permission, scope_object};
pub use session::{ApiSession, KeyType, MemberScopeRule, MemberScopes, has_scope};

/// What the handlers share, cloned from the app state.
#[derive(Clone)]
pub struct ExternalApiState {
    pub events: EntityEventPublisher,
    /// The master database (the key registry, app tokens, WeldApps).
    pub master: PgPool,
    /// Every workspace's tenant database.
    pub workspaces: Arc<Workspaces>,
    /// The registry, app-token and plan caches, and the rate limit counters
    /// (`API_CACHE` and the rate limit bindings on Global).
    pub cache: Option<Arc<dyn DynCache>>,
    /// The settings the worker reads from `env`.
    pub env: Arc<HashMap<String, String>>,
    /// The public bucket (`STORAGE`): WeldApps bundles.
    pub public_files: Option<Arc<dyn weldsuite_ports::DynFileStore>>,
    /// The private bucket (`PRIVATE_STORAGE`): drive files and attachments.
    pub files: Option<Arc<dyn weldsuite_ports::DynFileStore>>,
    /// Realtime (`REALTIME`): the inbox's notifications.
    pub realtime: Option<Arc<dyn weldsuite_ports::DynRealtimePublisher>>,
    /// WeldDesk's `AssignmentRouter` (`HELPDESK_WORKFLOW`); `None` picks in
    /// the request, as the worker does without the binding.
    pub assignment: Option<Arc<weldsuite_desk_domain::assignment_router::AssignmentRouter>>,
    /// WeldMail's sending: customer mail and the outbound guard's ledgers,
    /// and the MX lookups' DNS-over-HTTPS client.
    pub mail: MailBindings,
    /// WeldPanel's read API for `/v1/panel` (ADR PANEL-013): the router of
    /// `/internal/panel/v1` (`weldsuite_panel::internal_v1_router`), which
    /// the server hands over where WeldPanel is served, as panel-api's
    /// service binding (`PANEL_INTERNAL`) was on Global. `None` answers 503.
    pub panel: Option<Router>,
    /// WeldChat's record-chat routes for `/v1/record-chats`
    /// (`weldsuite_chat::record_chats_v1_router`), which the server hands
    /// over where WeldChat is served. `None` answers 503.
    pub record_chats: Option<Router>,
    /// What a connected agent's bridge calls, for `/v1/agent-bridge`
    /// (`weldsuite_agent::bridge_router`), which the server hands over where
    /// WeldAgent is served. `None` answers 503.
    pub agent_bridge: Option<Router>,
    /// The collab-rooms service: a WeldKnow page's live room is reset when
    /// `/v1` replaces the page's content (ADR KNOW-005). `None` without it.
    pub collab: Option<Arc<dyn weldsuite_ports::CollabRooms>>,
    /// Outbound HTTP: WeldHost's DNS host (Hetzner), which `/v1`'s DNS record
    /// writes go to. `None` fails them like an unreachable host.
    pub http: Option<weldsuite_ports::OutboundHttp>,
}

/// What `/v1/mail-*` sends through (`SEND_EMAIL`, `OUTBOUND_LEDGER`, …):
/// the deployment's, shared with WeldMail's own routes. Conformance builds
/// keep none here and take the test's per request.
#[derive(Clone, Default)]
pub struct MailBindings {
    pub outbound: weldsuite_mail_domain::outbound::OutboundBindings,
    pub doh: Option<Arc<dyn weldsuite_mail_domain::recipients::DnsOverHttps>>,
}

impl std::fmt::Debug for ExternalApiState {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("ExternalApiState")
            .field("events", &self.events)
            .field("cache", &self.cache.is_some())
            .field("panel", &self.panel.is_some())
            .field("record_chats", &self.record_chats.is_some())
            .field("agent_bridge", &self.agent_bridge.is_some())
            .field("collab", &self.collab.is_some())
            .field("http", &self.http.is_some())
            .finish_non_exhaustive()
    }
}

/// The cache for the public API's own entries (`API_CACHE` on Global) for
/// this request, in place of the state's: conformance builds give the test's
/// namespace, or none (`None`).
#[derive(Clone)]
pub struct RequestApiCache(pub Option<Arc<dyn DynCache>>);

/// The master database: the request's (conformance builds give the test's),
/// else the state's.
pub(crate) fn master_db(state: &ExternalApiState, extensions: &http::Extensions) -> PgPool {
    extensions
        .get::<weldsuite_db::MasterDb>()
        .map_or_else(|| state.master.clone(), |master| master.0.clone())
}

/// The caller's master database: the request's, else the state's.
pub(crate) fn master_db_of(state: &ExternalApiState, caller: &crud::Caller) -> PgPool {
    caller
        .master
        .clone()
        .unwrap_or_else(|| state.master.clone())
}

/// Refuses one more `count` past the caller's plan's limit, as the
/// platform's own routes do (403 `PLAN_LIMIT_REACHED`).
pub(crate) async fn room_for_one_more(
    state: &ExternalApiState,
    caller: &crud::Caller,
    count: Count,
) -> Result<(), ApiError> {
    check_count_as(
        &master_db_of(state, caller),
        &caller.db,
        &caller.session.workspace_id,
        count,
        counts_enforce(),
    )
    .await
}

/// How far back the caller's plan shows its histories.
pub(crate) async fn plan_history(state: &ExternalApiState, caller: &crud::Caller) -> PlanHistory {
    PlanHistory::load(&master_db_of(state, caller), &caller.session.workspace_id).await
}

/// The settings [`ExternalApiState::env`] holds (`R2_PUBLIC_URL`: contact
/// avatars, for the recipients a send records; `TRUSTED_PROXIES`: where the
/// caller's address sits in `X-Forwarded-For`, for `/v1/oauth/token`'s
/// limit; `HETZNER_DNS_API_TOKEN` and `WELDHOST_NAMESERVERS`: WeldHost's DNS
/// host, as WeldHost's own routes read them).
pub const ENV_KEYS: [&str; 8] = [
    "ENVIRONMENT",
    // This server's API origin: what a GitHub Actions run asks its token for.
    "PUBLIC_API_URL",
    "APP_API_PUBLIC_URL",
    "WELDSUITE_APP_PUBLISHER_WORKSPACE_IDS",
    "R2_PUBLIC_URL",
    "TRUSTED_PROXIES",
    "HETZNER_DNS_API_TOKEN",
    "WELDHOST_NAMESERVERS",
];

impl ExternalApiState {
    /// The env settings this crate reads, from the process environment.
    pub fn env_from_process() -> HashMap<String, String> {
        ENV_KEYS
            .iter()
            .filter_map(|key| {
                std::env::var(key)
                    .ok()
                    .filter(|value| !value.is_empty())
                    .map(|value| ((*key).to_owned(), value))
            })
            .collect()
    }
}

/// `/v1`, relative to its prefix, without the layers (the server adds
/// [`authenticate`], [`licence_gate`] and [`rate_limit`], or the conformance
/// session). `mounts(module)` says whether a module is served here.
pub fn router<S>(state: ExternalApiState, mounts: &dyn Fn(&str) -> bool) -> Router<S>
where
    S: Clone + Send + Sync + 'static,
{
    let router = Router::new()
        .route("/", get(index::describe))
        .route("/health/db", get(index::health_db))
        // Before authentication: the client credentials are the auth.
        .route("/oauth/token", post(oauth::token));
    let router = if mounts("core") {
        // Square is an integration, so core's (ADR INT-014, INT-015).
        square::routes(core(weldapps(router)))
    } else {
        router
    };
    let router = if mounts("crm") {
        crm::routes(router)
    } else {
        router
    };
    let router = if mounts("flow") {
        flow::routes(router)
    } else {
        router
    };
    let router = if mounts("desk") {
        // With WeldDesk's BI feed (`/v1/odata`), which desk owns too.
        odata::routes(inbox::routes(desk::routes(router)))
    } else {
        router
    };
    let router = if mounts("chat") {
        record_chats::routes(chat::routes(router))
    } else {
        router
    };
    let router = if mounts("agent") {
        agent_bridge::routes(router)
    } else {
        router
    };
    let router = if mounts("calendar") {
        calendar::routes(router)
    } else {
        router
    };
    let router = if mounts("social") {
        social_posts::routes(social::routes(router))
    } else {
        router
    };
    let router = if mounts("books") {
        books::routes(router)
    } else {
        router
    };
    let router = if mounts("host") {
        host::routes(router)
    } else {
        router
    };
    let router = if mounts("connect") {
        connect::routes(router)
    } else {
        router
    };
    let router = if mounts("know") {
        know::routes(router)
    } else {
        router
    };
    let router = if mounts("sheets") {
        project_sheets::routes(router)
    } else {
        router
    };
    let router = if mounts("mail") {
        mail::routes(router)
    } else {
        router
    };
    let router = if mounts("merge") {
        merge::routes(router)
    } else {
        router
    };
    let router = if mounts("panel") {
        panel::routes(router)
    } else {
        router
    };
    let router = if mounts("bound") {
        bound::routes(router)
    } else {
        router
    };
    router
        .fallback(not_found)
        .method_not_allowed_fallback(not_found)
        .with_state(state)
}

/// WeldApps: the CLI's developer API (`/v1/user-apps`) and the data plane
/// (`/v1/app-storage`).
fn weldapps(router: Router<ExternalApiState>) -> Router<ExternalApiState> {
    router
        .route("/user-apps/agent-tools", get(user_apps::agent_tools))
        .route("/user-apps", get(user_apps::list).post(user_apps::create))
        .route(
            "/user-apps/{id}",
            get(user_apps::detail)
                .patch(user_apps::update)
                .delete(user_apps::remove),
        )
        .route(
            "/user-apps/{id}/versions",
            get(user_apps::versions)
                .post(user_apps::upload_version)
                // Bundles go up to 50 MB, in one multipart body.
                .layer(DefaultBodyLimit::max(64 * 1024 * 1024)),
        )
        .route("/user-apps/{id}/submit", post(user_apps::submit))
        // Before authentication: a GitHub Actions run's OIDC token is the
        // credential.
        .route("/user-apps/git-deploys", get(git_deploy::describe))
        .route(
            "/user-apps/git-deploys/{code}",
            post(git_deploy::deploy).layer(DefaultBodyLimit::max(64 * 1024 * 1024)),
        )
        .route(
            "/user-apps/{id}/dev-session",
            put(user_apps::put_dev_session).delete(user_apps::delete_dev_session),
        )
        .route(
            "/user-apps/{id}/oauth-client",
            get(user_apps::oauth_client).post(user_apps::rotate_oauth_client),
        )
        .route(
            "/app-storage/collections/{collection}/records",
            get(app_storage::list_records).post(app_storage::create_record),
        )
        .route(
            "/app-storage/collections/{collection}/records/{id}",
            get(app_storage::get_record)
                .patch(app_storage::update_record)
                .delete(app_storage::delete_record),
        )
        .route(
            "/app-storage/kv/{key}",
            get(app_storage::get_kv)
                .put(app_storage::put_kv)
                .delete(app_storage::delete_kv),
        )
}

/// The core platform's own objects: `/v1/settings`, the legal entities, the
/// audit log, and the drive (files, folders).
fn core(router: Router<ExternalApiState>) -> Router<ExternalApiState> {
    // Every app's analytics (ADR EVT-023): the route checks the app's own
    // `<app>:analytics:read` and licence.
    analytics::routes(audit_logs::routes(legal_entities::routes(drive::routes(
        router,
    ))))
    .route(
        "/settings/workspace",
        get(settings::workspace).route_layer(scope!("settings:read")),
    )
    .route(
        "/settings/members",
        get(settings::members).route_layer(scope!("members:read")),
    )
    .route(
        "/settings/members/{id}",
        get(settings::member).route_layer(scope!("members:read")),
    )
}

/// The worker's `notFound`, also for a known path with another method.
async fn not_found() -> ApiError {
    ApiError::new(
        StatusCode::NOT_FOUND,
        "NOT_FOUND",
        "The requested endpoint does not exist",
    )
}
