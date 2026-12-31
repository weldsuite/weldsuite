//! `weldsuite serve`: the HTTP API.
//!
//! Global middleware, outermost first: request id, request tracing (a span
//! with the method, route template and path, never the query string:
//! [`RequestSpan`]), CORS and the `X-Weld-App` app context, as in
//! worker-kit's `createModuleApi`. Under `/api` every request is
//! authenticated (session token → tenant database), as `apiAuth()` does.
//!
//! Probes for Kubernetes: `/livez` (the process answers), `/readyz` (the
//! master database has answered since the process started, and the pod is
//! not draining). `/health` keeps the workers' JSON shape and pings the
//! master database on every call: monitoring watches it. The request
//! metrics are layered on top of all of it (`crate::monitoring::track_http`);
//! `/metrics` is not served here but on its own listener (`METRICS_ADDR`),
//! out of the ingress's reach.

use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, LazyLock};
use std::time::{Duration, Instant};

use axum::extract::{MatchedPath, OriginalUri, State};
use axum::http::{StatusCode, header};
use axum::response::{IntoResponse, Response};
use axum::routing::get;
use axum::{Json, Router};
use serde_json::{Value, json};
use tower_http::trace::TraceLayer;
use weldsuite_auth::SessionVerifier;
use weldsuite_db::{TenantPermissionQueries, Workspaces};
use weldsuite_kit::{ApiError, api_cors_with, request_id};
use weldsuite_permissions::{PermissionGate, app_context};
use weldsuite_pipeline::FlagGate;

use crate::infra::Infra;

/// What the handlers share.
#[derive(Clone)]
pub(crate) struct AppState {
    pub(crate) service: &'static str,
    pub(crate) environment: String,
    /// The edition and public settings `/config.json` reports.
    pub(crate) edition: Arc<crate::edition::EditionConfig>,
    pub(crate) workspaces: Arc<Workspaces>,
    /// Membership mode (`OIDC_WORKSPACE_SOURCE=header`): the workspace each
    /// request names in `X-Weld-Workspace`, between the session and the
    /// tenant database. `None` in claim mode.
    pub(crate) workspace_header: Option<weldsuite_db::WorkspaceSelector>,
    /// Session tokens: the `/api` layer and the private-object read's bearer
    /// check.
    pub(crate) verifier: Arc<SessionVerifier>,
    /// `PERMISSIONS_APP_ENFORCE`, reported to clients by `/api/me/permissions`.
    pub(crate) permissions_app_enforce: bool,
    /// Set on SIGTERM: `/readyz` fails so the pod leaves the Service first.
    pub(crate) draining: Arc<AtomicBool>,
    /// Set once the master database has answered `/readyz`; from then on
    /// `/readyz` no longer asks it.
    pub(crate) master_reached: Arc<AtomicBool>,
    /// Events, realtime, cache and flag source.
    pub(crate) infra: Infra,
    /// `requirePermission(...)` for the routes.
    pub(crate) permissions: Arc<PermissionGate<TenantPermissionQueries>>,
    pub(crate) flags: Arc<FlagGate>,
    /// `SIGN_SESSION_SECRET`, for WeldSign.
    pub(crate) sign_session_secret: Option<Arc<str>>,
    /// `SIGN_PORTAL_URL`, for WeldSign's signing links.
    pub(crate) sign_portal_url: Option<Arc<str>>,
    /// `PUBLIC_APP_URL`, for WeldSign's links back into the platform.
    pub(crate) public_app_url: Option<Arc<str>>,
    /// The origins `/api` answers CORS for besides the first-party list
    /// (`Config::cors_extra_origins`).
    pub(crate) cors_extra_origins: Arc<[String]>,
    /// `PROJECT_PORTAL_URL`, for WeldFlow's portal invitation and report emails.
    pub(crate) project_portal_url: Option<Arc<str>>,
    /// `SIGN_PORTAL_SECRET`, the signer portal's key.
    pub(crate) sign_portal_secret: Option<Arc<str>>,
    /// WeldSign's trust service (AES, QES, the seal) and prices (`SIGN_TRUST_MODE`).
    pub(crate) sign_eidas: weldsuite_sign::Eidas,
    /// WeldDocs and WeldSheets' rooms (`COLLAB_ROOMS_URLS`).
    pub(crate) collab: Option<Arc<weldsuite_adapters_oss::collab::HttpCollabRooms>>,
    /// `COLLAB_ROOMS_SECRET`, which the collab-rooms pods send to `/internal/collab`.
    pub(crate) collab_secret: Option<Arc<str>>,
    /// `MAIL_INBOUND_SECRET`, Haraka's key for the `RCPT TO` check.
    pub(crate) mail_inbound_secret: Option<Arc<str>>,
    /// `S3_PUBLIC_URL`, for Drive rows in the public bucket.
    pub(crate) files_public_url: Option<Arc<str>>,
    /// `S3_PUBLIC_VIA_SERVER`: serve the public bucket's objects here.
    pub(crate) files_public_via_server: bool,
    /// `WIDGET_TOKEN_SECRET`: the helpdesk widget API signs its visitors'
    /// realtime tokens with it, and the gateway verifies them.
    pub(crate) widget_token_secret: Option<Arc<str>>,
    /// `TRUSTED_PROXIES`: where the client's address sits in
    /// `X-Forwarded-For`, counted from the right.
    pub(crate) trusted_proxies: usize,
    /// `STORAGE_SIGNING_KEY`, for private-object cookies and signed URLs.
    pub(crate) storage_signing_key: Option<Arc<str>>,
    /// Sign-in settings for `/config.json`: the OIDC issuer and the
    /// platform's client id.
    pub(crate) public_auth: Option<Arc<serde_json::Value>>,
    /// The sign-in screens' backend (`/api/sign-in`), with
    /// `OIDC_SIGN_IN=platform`.
    pub(crate) sign_in: Option<weldsuite_core_signin::SignInState>,
    /// What WeldID asks about new addresses (`/api/weldid/new-addresses`),
    /// with `WELDMAIL_PERSONAL_DOMAIN` on an install that signs in with it.
    pub(crate) address_book: Option<weldsuite_core_signin::AddressBook>,
    /// Where `/config.json` sends the frontends for realtime.
    pub(crate) realtime: crate::realtime::PublicRealtime,
    /// The host this server serves WeldDesk's helpdesk widget on (the first
    /// of `HELPDESK_WIDGET_HOSTS`, with `HELPDESK_WIDGET_DIR`), named in
    /// `/config.json` as `helpdeskWidgetUrl` so the widget's install code
    /// points sites at it rather than at Global's.
    pub(crate) helpdesk_widget_host: Option<Arc<str>>,
    /// The install's AI (`crate::ai`), `None` without `AI_DEFAULT_PROVIDER`.
    #[allow(dead_code, reason = "the AI routes read it as they are ported")]
    pub(crate) ai: Option<weldsuite_ai::Ai>,
    /// WeldAgent's sandbox (`crate::sandbox`), `None` without
    /// `SANDBOX_ENABLED`: where the agent tools of `computer:use` and
    /// `browser:use` run.
    pub(crate) sandboxes: Option<weldsuite_sandbox::Sandboxes>,
    /// WeldMerge's security scanning (`crate::merge_security`): the scanner
    /// pods, `merge-vulndb`, the SBOM store and the caps. `None` when neither
    /// a scanner nor `merge-vulndb` is configured: scanning answers 503.
    pub(crate) merge_security: Option<weldsuite_merge::security::SecurityServices>,
    /// WeldPanel's analytics engine (`crate::panel_sql`): DataFusion over the
    /// panel store, `None` without `S3_BUCKET_PANEL`.
    pub(crate) panel_sql: Option<Arc<dyn weldsuite_panel::AnalyticsSql>>,
    /// What Global keeps in the `PanelProject` Durable Object, for the panel
    /// routes (`crate::panel_project::TenantProjectState`): the tenant tables
    /// and the live view.
    pub(crate) panel_project_state: Option<Arc<dyn weldsuite_panel::PanelProjectState>>,
    /// The collector's side (`crate::panel_project::CollectorProjectState`):
    /// calls on NATS, the live view and the lists it reads in Valkey; `None`
    /// without Valkey or NATS.
    pub(crate) panel_collector_state: Option<Arc<dyn weldsuite_panel::PanelProjectState>>,
}

impl AppState {
    /// The permission gate on the request's tenant database.
    pub(crate) fn permission_gate(
        app_enforced: bool,
    ) -> Arc<PermissionGate<TenantPermissionQueries>> {
        Arc::new(
            PermissionGate::new(|extensions| {
                extensions
                    .get::<weldsuite_db::Tenant>()
                    .map(|tenant| TenantPermissionQueries::new(tenant.db.clone()))
                    .ok_or_else(|| {
                        tracing::error!("permissions: no tenant database on the request");
                        ApiError::internal()
                    })
            })
            .app_enforced(app_enforced),
        )
    }
}

#[derive(Debug, Clone, Copy)]
pub(crate) struct AppEnforcedOverride(pub(crate) bool);

pub(crate) fn router(state: AppState) -> Router {
    // Layers run outside in, in `apiAuth()`'s order: session → tenant
    // database → licence and read-only → feature flags.
    // Hono answers a known path with the wrong method like an unknown path.
    let api = crate::routes::api(&state)
        .fallback(not_found)
        .method_not_allowed_fallback(not_found)
        .layer(axum::middleware::from_fn_with_state(
            Arc::clone(&state.flags),
            weldsuite_pipeline::feature_flags,
        ))
        .layer(axum::middleware::from_fn(weldsuite_pipeline::licence_gate));
    let api = authenticated(api, &state);
    // Session only, no workspace: app-api mounts these above its guard.
    let api = api.merge(signed_in(crate::routes::account(&state), &state));
    // Before any authentication, at their full `/api/...` paths: the routes
    // that check their own credential (an upload token, a files cookie, a
    // signed URL), as app-api mounts them ahead of the session layer.
    let public = before_authentication(crate::routes::public(&state), &state);

    let root = Router::new().merge(public);
    // The helpdesk widget answers CORS for any origin itself (a widget is
    // embedded on customers' sites), so it goes in outside `api_cors()`.
    let widget =
        crate::routes::desk_widget(&state).layer(axum::middleware::from_fn(bundle_host_guard));
    // So does the WeldCommerce storefront API (`/storefront/v1`): a shop's
    // browsers call it with a channel key, from the channel's own origins.
    let storefront = crate::routes::commerce_storefront(&state)
        .layer(axum::middleware::from_fn(bundle_host_guard));
    // The public API (`/v1`) has its own authentication and answers CORS for
    // any origin, as external-api does.
    let public_api =
        crate::routes::external_api(&state).layer(axum::middleware::from_fn(bundle_host_guard));
    let integrations_internal = crate::routes::core_integrations_internal(&state)
        .map(|internal| internal.with_state(state.clone()));
    // So does WeldPanel's collector: tracked sites send from anywhere.
    let collector =
        crate::routes::panel_collector(&state).layer(axum::middleware::from_fn(bundle_host_guard));
    // So does the MCP server (`/mcp`, OAuth bearer tokens).
    let mcp = crate::routes::mcp(&state).layer(axum::middleware::from_fn(bundle_host_guard));
    // The first-party origins and this install's own (`CORS_ALLOWED_ORIGINS`).
    let cors = api_cors_with(state.cors_extra_origins.to_vec());
    // When this process started, for `/version`: taken as the router is built.
    LazyLock::force(&BUILD);
    root.route("/livez", get(livez))
        .route("/readyz", get(readyz))
        .route("/health", get(health))
        .route("/version", get(version))
        .route("/robots.txt", get(robots))
        .route("/config.json", get(config_json))
        .nest("/api", api)
        .nest("/public/sign-portal", crate::routes::sign_portal(&state))
        .nest("/public/forms", crate::routes::forms_public(&state))
        // The admin console's licence page (ADR OPS-028), server to server.
        .nest(
            "/internal/licence",
            crate::licence_api::routes(crate::licence_api::LicenceApi {
                workspaces: Arc::clone(&state.workspaces),
                secret: crate::config::env_value("OUTBOUND_ADMIN_SECRET").map(Arc::from),
            }),
        )
        // The admin console's Change plan dialog (ADR BILL-021), server to server.
        .nest(
            "/internal/billing",
            crate::billing_api::routes(crate::billing_api::BillingApi {
                master: state.workspaces.master().clone(),
                billing: crate::billing::billing_state(&state),
                secret: crate::config::env_value("OUTBOUND_ADMIN_SECRET").map(Arc::from),
            }),
        )
        .fallback(not_found)
        .with_state(state)
        .layer(axum::middleware::from_fn_with_state(
            integrations_internal,
            internal_integration_calls,
        ))
        .layer(axum::middleware::from_fn(bundle_host_guard))
        .layer(axum::middleware::from_fn(app_context))
        // `error.message` in the language `Accept-Language` asks for, on
        // `/api` and `/public` (FE-024). The routers merged after this
        // (widget, storefront, public API, collector, MCP) keep English.
        .layer(axum::middleware::from_fn(
            weldsuite_i18n::errors::localize_errors,
        ))
        .layer(cors)
        .merge(widget)
        .merge(storefront)
        .merge(public_api)
        .merge(collector)
        .merge(mcp)
        .layer(axum::middleware::from_fn(bound_request_body))
        // One INFO span per request, so the default `info` filter keeps it
        // for the trace exporter.
        .layer(TraceLayer::new_for_http().make_span_with(RequestSpan))
        .layer(axum::middleware::from_fn(request_id))
}

/// No request body is longer than this: above the largest upload a handler
/// takes into memory (a `WeldCommerce` deployment, 200 MB and its form).
const MAX_REQUEST_BODY: usize = 256 * 1024 * 1024;

/// Storage uploads stream to the bucket, up to a `WeldDrive` file's 10 GB, and
/// bound their own length.
const STREAMED_UPLOADS: &str = "/api/storage/upload/";

/// Caps every other body, also for the handlers that read it themselves.
async fn bound_request_body(
    request: axum::extract::Request,
    next: axum::middleware::Next,
) -> Response {
    if request.uri().path().starts_with(STREAMED_UPLOADS) {
        return next.run(request).await;
    }
    match weldsuite_kit::body::cap_body(request, MAX_REQUEST_BODY) {
        Ok(request) => next.run(request).await,
        Err(refused) => refused.into_response(),
    }
}

/// The span of one request: `method`, `route` (the route's template, when a
/// route took the request), `path` and `request_id`. Never the query
/// string: sign and invite links and OAuth callbacks carry tokens there,
/// and every JSON log line inside the request carries this span's fields
/// (`DefaultMakeSpan` records the whole URI).
#[derive(Debug, Clone, Copy, Default)]
pub(crate) struct RequestSpan;

impl<B> tower_http::trace::MakeSpan<B> for RequestSpan {
    fn make_span(&mut self, request: &http::Request<B>) -> tracing::Span {
        let extensions = request.extensions();
        tracing::info_span!(
            "request",
            method = %request.method(),
            route = extensions.get::<MatchedPath>().map(MatchedPath::as_str),
            path = request.uri().path(),
            request_id = extensions
                .get::<weldsuite_kit::RequestId>()
                .map(|id| id.0.as_str()),
        )
    }
}

/// connect-api's internal integration calls (`X-Internal-Secret`) go to
/// their own router (`weldsuite-core-integrations`) ahead of the session, as
/// the worker mounts it ahead of the session layer; every other request goes
/// on.
async fn internal_integration_calls(
    State(internal): State<Option<Router>>,
    request: axum::extract::Request,
    next: axum::middleware::Next,
) -> Response {
    match internal {
        Some(internal)
            if weldsuite_core_integrations::is_internal_integrations_call(
                request.method(),
                request.uri().path(),
                request.headers(),
            ) =>
        {
            use tower::ServiceExt;
            // Routed once already, to the member route on the same path.
            let mut request = request;
            request
                .extensions_mut()
                .remove::<axum::extract::MatchedPath>();
            match internal.oneshot(request).await {
                Ok(response) => response,
                Err(never) => match never {},
            }
        }
        _ => next.run(request).await,
    }
}

/// With a dedicated WeldApps bundle origin (`USER_APP_BUNDLE_ORIGIN`), that
/// host serves bundles and nothing else (`bundleHostRejection`).
async fn bundle_host_guard(
    request: axum::extract::Request,
    next: axum::middleware::Next,
) -> Response {
    let env = crate::routes::apps_env();
    match weldsuite_core_apps::bundle_host_rejection(&env, request.headers(), request.uri().path())
    {
        Some(rejection) => rejection,
        None => next.run(request).await,
    }
}

/// Session token → tenant database, as `apiAuth()` does. In membership mode
/// the request's `X-Weld-Workspace` picks the workspace in between, and a
/// workspace the user isn't a member of is refused.
fn authenticated(api: Router<AppState>, state: &AppState) -> Router<AppState> {
    let api = api.layer(axum::middleware::from_fn_with_state(
        Arc::clone(&state.workspaces),
        weldsuite_db::workspace_db,
    ));
    let api = match &state.workspace_header {
        Some(selector) => api.layer(axum::middleware::from_fn_with_state(
            selector.clone(),
            weldsuite_db::workspace_from_header,
        )),
        None => api,
    };
    with_session(api, state)
}

/// The session layer, and with a customer's own provider
/// (`IDENTITY_PROVIDER=oidc`) the caller's identity right behind it.
fn with_session(api: Router<AppState>, state: &AppState) -> Router<AppState> {
    let api = match &state.infra.oidc_identity {
        Some(oidc) => api.layer(axum::middleware::from_fn_with_state(
            Arc::clone(oidc),
            oidc_caller,
        )),
        None => api,
    };
    api.layer(axum::middleware::from_fn_with_state(
        Arc::clone(&state.verifier),
        weldsuite_auth::session_auth,
    ))
}

/// `IDENTITY_PROVIDER=oidc`: a customer's own provider says who someone is
/// only in their token. The request's identity port is the one that knows
/// the caller's token (accepting an invitation binds their verified
/// address), and their name and address are kept in the master `users` row
/// (once per server and change).
async fn oidc_caller(
    State(oidc): State<Arc<weldsuite_adapters_oss::OidcIdentity>>,
    mut request: axum::extract::Request,
    next: axum::middleware::Next,
) -> Response {
    let person = match (
        request.extensions().get::<weldsuite_auth::AuthContext>(),
        request.extensions().get::<weldsuite_auth::SessionClaims>(),
    ) {
        (Some(context), Some(claims)) => Some(oidc.person(&context.user_id, &claims.0)),
        _ => None,
    };
    if let Some(person) = person {
        if let Err(error) = oidc.record_sign_in(&person).await {
            // The request goes on: the row is written on a later one.
            tracing::warn!(%error, "the signed-in person's users row was not written");
        }
        request
            .extensions_mut()
            .insert(weldsuite_ports::IdentityProvider(Arc::new(
                oidc.for_caller(person),
            )));
    }
    next.run(request).await
}

/// The session alone, for the routes that need no workspace
/// (the session without the workspace database). In membership
/// mode a workspace the request names is used when the user is a member of
/// it, and ignored otherwise.
fn signed_in(api: Router<AppState>, state: &AppState) -> Router<AppState> {
    let api = match &state.workspace_header {
        Some(selector) => api.layer(axum::middleware::from_fn_with_state(
            selector.lenient(),
            weldsuite_db::workspace_from_header,
        )),
        None => api,
    };
    with_session(api, state)
}

/// The public routes as they are.
fn before_authentication(public: Router<AppState>, _state: &AppState) -> Router<AppState> {
    public
}

async fn livez() -> &'static str {
    "ok"
}

/// `GET /readyz`: fails while the pod drains, and until the master database
/// has answered once, so a release that can't reach it never takes traffic.
/// After that a database outage doesn't fail it: a failover of the master
/// (seconds) used to take every pod out of the Service at once, and the
/// load balancer then answered 503 for all of app. and api., the SPA
/// included, for longer than the database was gone. Requests that need the
/// database fail or wait on their own meanwhile; `/health` reports it.
async fn readyz(State(state): State<AppState>) -> Response {
    if state.draining.load(Ordering::Relaxed) {
        return (StatusCode::SERVICE_UNAVAILABLE, "draining").into_response();
    }
    if state.master_reached.load(Ordering::Relaxed) {
        return "ok".into_response();
    }
    match tokio::time::timeout(Duration::from_secs(2), state.workspaces.ping_master()).await {
        Ok(Ok(())) => {
            state.master_reached.store(true, Ordering::Relaxed);
            "ok".into_response()
        }
        _ => (
            StatusCode::SERVICE_UNAVAILABLE,
            "master database unavailable",
        )
            .into_response(),
    }
}

/// What `/version` answers: the server's own version, the chart release and
/// image tag the Helm chart installed it with (`WELDSUITE_RELEASE`,
/// `WELDSUITE_BUILD`; `null` outside the chart), the commit it was built
/// from (`crate::release`), and when this process started. EU production
/// follows the test cluster's build once test has served it for a while
/// (ADR OPS-020), and reads the release and build from here.
static BUILD: LazyLock<Value> = LazyLock::new(|| {
    json!({
        "version": env!("CARGO_PKG_VERSION"),
        "release": crate::release::release(),
        "build": crate::release::build(),
        "commit": crate::release::commit(),
        "startedAt": iso_timestamp(),
    })
});

/// `GET /version`.
async fn version() -> Response {
    (
        [(header::CACHE_CONTROL, "no-cache, no-store")],
        Json(BUILD.clone()),
    )
        .into_response()
}

/// The workers' `/health`: a master-DB ping with its time.
async fn health(State(state): State<AppState>) -> Response {
    let start = Instant::now();
    let ping = tokio::time::timeout(Duration::from_secs(3), state.workspaces.ping_master()).await;
    let elapsed = u64::try_from(start.elapsed().as_millis()).unwrap_or(u64::MAX);
    let (status, db_status, error) = match ping {
        Ok(Ok(())) if elapsed > 1000 => (StatusCode::OK, "warn", None),
        Ok(Ok(())) => (StatusCode::OK, "pass", None),
        Ok(Err(error)) => {
            tracing::warn!(%error, "health: master database ping failed");
            (
                StatusCode::SERVICE_UNAVAILABLE,
                "fail",
                Some("database error"),
            )
        }
        Err(_) => (StatusCode::SERVICE_UNAVAILABLE, "fail", Some("timeout")),
    };
    let mut master_db = json!({
        "status": db_status,
        "componentType": "datastore",
        "observedValue": if status == StatusCode::OK { elapsed } else { 0 },
        "observedUnit": "ms",
    });
    if let Some(error) = error {
        master_db["error"] = json!(error);
    }
    let body = json!({
        "status": if status == StatusCode::OK { db_status } else { "fail" },
        "service": state.service,
        // The release, or the crate's version outside the chart.
        "version": crate::release::version(),
        "environment": state.environment,
        "timestamp": iso_timestamp(),
        "checks": { "master_db": master_db },
    });
    (
        status,
        [(header::CACHE_CONTROL, "no-cache, no-store")],
        Json(body),
    )
        .into_response()
}

/// `GET /config.json`: what this backend offers, for the EU and self-hosted
/// frontends. `modules` is the core platform plus every module ported to Rust
/// (`RUST_PORTED_MODULES` in `@weldsuite/api-modules`), WeldMeet only with a
/// video service configured; a client hides the apps of any other module. Global never asks: it runs every module in
/// TypeScript. With an OIDC provider, `auth` tells the frontends where to
/// sign in (issuer, the platform's PKCE client id, the organization claim).
/// `realtimeUrl` is the WebSocket gateway on the same origin
/// (`crate::realtime`). The install's licence (ADR OPS-028) narrows
/// `modules` to the ones it covers, and `licence` carries its state for the
/// platform's banner (`LicenceSnapshot::public_json`).
async fn config_json(State(state): State<AppState>, headers: axum::http::HeaderMap) -> Response {
    let install = state
        .workspaces
        .install_licence()
        .current(state.workspaces.master())
        .await;
    let modules: Vec<&str> = std::iter::once("core")
        .chain(
            weldsuite_catalogs::api_modules()
                .iter()
                .filter(|module| module.rust && module.id != "core")
                .filter(|module| state.edition.offers(&module.id))
                .filter(|module| install.covers_module(module.apps.as_deref()))
                .map(|module| module.id.as_str()),
        )
        .collect();
    let mut body = json!({
        "backend": "rust",
        // The release, or the crate's version outside the chart.
        "version": crate::release::version(),
        "modules": modules,
        "licence": install.public_json(time::OffsetDateTime::now_utc()),
    });
    // Edition flags (4.F3): the edition, the features this backend lacks,
    // the public settings and the native apps' minimum versions
    // (`crate::edition`).
    state.edition.describe(&mut body);
    if let Some(auth) = &state.public_auth {
        body["auth"] = auth.as_ref().clone();
    }
    if let Some(url) = state.realtime.url(&headers) {
        body["realtimeUrl"] = json!(url);
    }
    if let Some(host) = &state.helpdesk_widget_host {
        body["helpdeskWidgetUrl"] = json!(helpdesk_widget_url(host, &headers));
    }
    ([(header::CACHE_CONTROL, "no-cache")], Json(body)).into_response()
}

/// The widget's origin for `/config.json`: its host, over the scheme the
/// request for `/config.json` came over (as the ingress forwarded it), the
/// same rule as the realtime URL's.
fn helpdesk_widget_url(host: &str, headers: &axum::http::HeaderMap) -> String {
    let https = headers
        .get("x-forwarded-proto")
        .and_then(|value| value.to_str().ok())
        .and_then(|value| value.split(',').next())
        .is_some_and(|proto| proto.trim().eq_ignore_ascii_case("https"));
    format!("{}://{host}", if https { "https" } else { "http" })
}

async fn robots() -> &'static str {
    "User-agent: *\nDisallow: /\n"
}

/// `{ error: { code: 'NOT_FOUND', message: '<path> not found' } }`, with the
/// full path even inside `/api`.
async fn not_found(OriginalUri(uri): OriginalUri) -> ApiError {
    ApiError::new(
        StatusCode::NOT_FOUND,
        "NOT_FOUND",
        format!("{} not found", uri.path()),
    )
}

/// `Date#toISOString()`: UTC, milliseconds, `Z`.
pub(crate) fn iso_timestamp() -> String {
    let now = time::OffsetDateTime::now_utc();
    format!(
        "{:04}-{:02}-{:02}T{:02}:{:02}:{:02}.{:03}Z",
        now.year(),
        u8::from(now.month()),
        now.day(),
        now.hour(),
        now.minute(),
        now.second(),
        now.millisecond()
    )
}

/// Resolves on SIGTERM or Ctrl-C: marks the pod as draining, waits
/// `delay` for the endpoints to update, then lets the server stop accepting
/// connections and finish the requests in flight.
pub(crate) async fn shutdown_signal(draining: Arc<AtomicBool>, delay: Duration) {
    let ctrl_c = async {
        if let Err(error) = tokio::signal::ctrl_c().await {
            tracing::error!(%error, "cannot listen for Ctrl-C");
            std::future::pending::<()>().await;
        }
    };
    #[cfg(unix)]
    let terminate = async {
        match tokio::signal::unix::signal(tokio::signal::unix::SignalKind::terminate()) {
            Ok(mut signal) => {
                signal.recv().await;
            }
            Err(error) => {
                tracing::error!(%error, "cannot listen for SIGTERM");
                std::future::pending::<()>().await;
            }
        }
    };
    #[cfg(not(unix))]
    let terminate = std::future::pending::<()>();

    tokio::select! {
        () = ctrl_c => {},
        () = terminate => {},
    }
    tracing::info!(delay_seconds = delay.as_secs(), "shutting down: draining");
    draining.store(true, Ordering::Relaxed);
    tokio::time::sleep(delay).await;
}

#[cfg(test)]
mod tests {
    use axum::body::Body;
    use http::Request;
    use http_body_util::BodyExt;
    use serde_json::Value;
    use tower::ServiceExt;
    use weldsuite_db::{Keyring, WorkspaceConfig};

    use super::*;

    /// A customer's own provider end to end, against Keycloak.
    mod keycloak;

    /// A master database nobody listens on, failing fast.
    fn unreachable_master() -> weldsuite_db::PgPool {
        sqlx::postgres::PgPoolOptions::new()
            .acquire_timeout(Duration::from_millis(300))
            .connect_lazy("postgres://weldsuite:x@127.0.0.1:1/master")
            .expect("valid url")
    }

    fn state() -> AppState {
        let fixture: Value = serde_json::from_str(include_str!(
            "../../../crates/auth/tests/fixtures/oidc-tokens.json"
        ))
        .expect("fixture");
        let settings = weldsuite_auth::OidcSettings::new(
            fixture["issuer"].as_str().expect("issuer"),
            vec![fixture["project"].as_str().expect("project").to_owned()],
        );
        let verifier =
            SessionVerifier::oidc_with_jwks(settings, &fixture["jwks"].to_string()).expect("jwks");
        AppState {
            service: "weldsuite",
            environment: "test".to_owned(),
            edition: Arc::default(),
            workspaces: Arc::new(Workspaces::new(
                unreachable_master(),
                Keyring::default(),
                WorkspaceConfig::default(),
            )),
            workspace_header: None,
            verifier: Arc::new(verifier),
            permissions_app_enforce: false,
            draining: Arc::new(AtomicBool::new(false)),
            master_reached: Arc::new(AtomicBool::new(false)),
            infra: crate::infra::Infra::disconnected(weldsuite_events::TaskTracker::new()),
            permissions: AppState::permission_gate(false),
            flags: Arc::new(weldsuite_pipeline::FlagGate::new(
                Arc::new(weldsuite_ports::DefaultFlags),
                "test",
                None,
            )),
            sign_session_secret: None,
            sign_portal_url: None,
            public_app_url: None,
            cors_extra_origins: Arc::from([]),
            project_portal_url: None,
            sign_portal_secret: None,
            sign_eidas: weldsuite_sign::Eidas::default(),
            collab: None,
            collab_secret: None,
            mail_inbound_secret: None,
            files_public_url: None,
            files_public_via_server: false,
            widget_token_secret: None,
            trusted_proxies: 1,
            storage_signing_key: None,
            public_auth: None,
            sign_in: None,
            address_book: None,
            realtime: crate::realtime::PublicRealtime::default(),
            helpdesk_widget_host: None,
            ai: None,
            sandboxes: None,
            merge_security: None,
            panel_sql: None,
            panel_project_state: None,
            panel_collector_state: None,
        }
    }

    async fn call(
        state: AppState,
        request: Request<Body>,
    ) -> (StatusCode, http::HeaderMap, String) {
        let response = router(state).oneshot(request).await.expect("response");
        let status = response.status();
        let headers = response.headers().clone();
        let body = response
            .into_body()
            .collect()
            .await
            .expect("body")
            .to_bytes();
        (
            status,
            headers,
            String::from_utf8(body.to_vec()).expect("utf-8"),
        )
    }

    fn get(path: &str) -> Request<Body> {
        Request::builder()
            .uri(path)
            .body(Body::empty())
            .expect("request")
    }

    #[tokio::test]
    async fn only_storage_uploads_take_a_body_above_the_bound() {
        let declared = |path: &str| {
            Request::builder()
                .method("PUT")
                .uri(path)
                .header("content-length", (MAX_REQUEST_BODY + 1).to_string())
                .body(Body::empty())
                .expect("request")
        };
        let (status, _, _) = call(state(), declared("/api/customers")).await;
        assert_eq!(status, StatusCode::PAYLOAD_TOO_LARGE);
        let (status, _, _) = call(state(), declared("/api/storage/upload/token")).await;
        assert_ne!(status, StatusCode::PAYLOAD_TOO_LARGE);
    }

    #[tokio::test]
    async fn liveness_needs_nothing() {
        let (status, headers, body) = call(state(), get("/livez")).await;
        assert_eq!((status, body.as_str()), (StatusCode::OK, "ok"));
        assert!(headers.contains_key("x-request-id"));
    }

    #[tokio::test]
    async fn readiness_waits_for_the_master_database_once() {
        let state = state();
        let (status, _, body) = call(state.clone(), get("/readyz")).await;
        assert_eq!(
            (status, body.as_str()),
            (
                StatusCode::SERVICE_UNAVAILABLE,
                "master database unavailable"
            )
        );

        // Once it has answered, an outage no longer takes the pod out of the
        // Service: the master here is unreachable again.
        state.master_reached.store(true, Ordering::Relaxed);
        let (status, _, body) = call(state.clone(), get("/readyz")).await;
        assert_eq!((status, body.as_str()), (StatusCode::OK, "ok"));

        // Draining still does.
        state.draining.store(true, Ordering::Relaxed);
        let (status, _, body) = call(state, get("/readyz")).await;
        assert_eq!(
            (status, body.as_str()),
            (StatusCode::SERVICE_UNAVAILABLE, "draining")
        );
    }

    #[tokio::test]
    async fn health_follows_the_master_database() {
        let (status, headers, body) = call(state(), get("/health")).await;
        assert_eq!(status, StatusCode::SERVICE_UNAVAILABLE);
        assert_eq!(headers[header::CACHE_CONTROL], "no-cache, no-store");
        let body: Value = serde_json::from_str(&body).expect("json");
        assert_eq!(body["status"], "fail");
        assert_eq!(body["service"], "weldsuite");
        assert_eq!(body["version"], crate::release::version());
        assert_eq!(body["checks"]["master_db"]["status"], "fail");
        assert_eq!(body["timestamp"].as_str().map(str::len), Some(24));
    }

    #[tokio::test]
    async fn version_names_the_build_and_when_it_started() {
        let (status, headers, body) = call(state(), get("/version")).await;
        assert_eq!(status, StatusCode::OK);
        assert_eq!(headers[header::CACHE_CONTROL], "no-cache, no-store");
        let body: Value = serde_json::from_str(&body).expect("json");
        assert_eq!(body["version"], env!("CARGO_PKG_VERSION"));
        assert!(body.get("release").is_some() && body.get("build").is_some());
        assert!(body.get("commit").is_some());
        assert_eq!(body["startedAt"].as_str().map(str::len), Some(24));
    }

    #[tokio::test]
    async fn a_draining_pod_is_not_ready() {
        let state = state();
        state.draining.store(true, Ordering::Relaxed);
        let (status, _, body) = call(state, get("/readyz")).await;
        assert_eq!(
            (status, body.as_str()),
            (StatusCode::SERVICE_UNAVAILABLE, "draining")
        );
    }

    #[tokio::test]
    async fn config_offers_core_and_the_ported_modules() {
        let (status, _, body) = call(state(), get("/config.json")).await;
        assert_eq!(status, StatusCode::OK);
        let body: Value = serde_json::from_str(&body).expect("json");
        assert_eq!(body["backend"], "rust");
        assert_eq!(body["modules"][0], "core");
        // Every ported module but WeldMeet, which needs a video service this
        // state hasn't configured, WeldAgent, which needs an AI provider, and
        // WeldVPN, which needs its control server.
        let ported = weldsuite_catalogs::api_modules()
            .iter()
            .filter(|m| {
                m.rust
                    && m.id != crate::edition::VIDEO_MODULE
                    && m.id != crate::edition::AI_MODULE
                    && m.id != crate::edition::VPN_MODULE
            })
            .count();
        assert_eq!(body["modules"].as_array().map(Vec::len), Some(ported));
        assert!(
            !body["modules"]
                .as_array()
                .is_some_and(|modules| modules.contains(&json!("meet"))),
            "no WeldMeet without video"
        );
        for module in ["core", "know", "sign"] {
            assert!(
                body["modules"]
                    .as_array()
                    .is_some_and(|modules| modules.contains(&json!(module))),
                "{module} is offered"
            );
        }
        assert!(
            body.get("auth").is_none(),
            "no sign-in settings, nothing to add"
        );
        assert!(
            body.get("realtimeUrl").is_none(),
            "no gateway without Valkey"
        );
        // No licence: the community edition, every module above.
        assert_eq!(body["licence"], json!({ "state": "community" }));
    }

    /// ADR OPS-028: a licence for WeldCRM and WeldDesk offers the core
    /// platform and those two, and tells the banner when it runs out.
    #[tokio::test]
    async fn config_follows_the_install_licence() {
        use weldsuite_licence::testing;

        let now = time::OffsetDateTime::now_utc();
        let expires = now + time::Duration::days(10);
        let token = testing::sign(&testing::licence(expires));
        let install = weldsuite_db::InstallLicence::new(Some(&token), testing::keyring(), now)
            .expect("the test key signed it");
        let mut state = state();
        state.workspaces = Arc::new(
            Workspaces::new(
                unreachable_master(),
                Keyring::default(),
                WorkspaceConfig::default(),
            )
            .with_install_licence(Arc::new(install)),
        );
        let (status, _, body) = call(state, get("/config.json")).await;
        assert_eq!(status, StatusCode::OK);
        let body: Value = serde_json::from_str(&body).expect("json");
        // As the `/api` gate: a module opens to any of its apps, so WeldFlow
        // (which WeldCRM's pages use) stays; WeldBooks and WeldStash go.
        let modules = body["modules"].as_array().expect("modules");
        assert_eq!(modules.first(), Some(&json!("core")));
        for offered in ["crm", "desk", "flow"] {
            assert!(modules.contains(&json!(offered)), "{offered}: {body}");
        }
        for withheld in ["books", "stash", "know", "sign"] {
            assert!(!modules.contains(&json!(withheld)), "{withheld}: {body}");
        }
        assert_eq!(body["licence"]["state"], "valid");
        assert_eq!(
            body["licence"]["expiresAt"],
            json!(weldsuite_licence::format_time(expires))
        );
        assert_eq!(body["licence"]["daysLeft"], 10);
        assert!(body["licence"].get("customer").is_none(), "{body}");
    }

    /// The widget's origin, so its install code points sites at this
    /// deployment's widget host; absent while the server serves no widget.
    #[tokio::test]
    async fn config_names_the_helpdesk_widget_it_serves() {
        let (_, _, body) = call(state(), get("/config.json")).await;
        let body: Value = serde_json::from_str(&body).expect("json");
        assert!(body.get("helpdeskWidgetUrl").is_none());

        let mut state = state();
        state.helpdesk_widget_host = Some(Arc::from("widget.example.eu"));
        let behind_tls = Request::builder()
            .uri("/config.json")
            .header("x-forwarded-proto", "https")
            .body(Body::empty())
            .expect("request");
        let (_, _, body) = call(state.clone(), behind_tls).await;
        let body: Value = serde_json::from_str(&body).expect("json");
        assert_eq!(body["helpdeskWidgetUrl"], "https://widget.example.eu");
        let (_, _, body) = call(state, get("/config.json")).await;
        let body: Value = serde_json::from_str(&body).expect("json");
        assert_eq!(body["helpdeskWidgetUrl"], "http://widget.example.eu");
    }

    /// Edition flags (4.F3): the edition, the features the platform hides,
    /// and the public settings only when some are set.
    #[tokio::test]
    async fn config_reports_the_edition_and_what_it_lacks() {
        let (_, _, body) = call(state(), get("/config.json")).await;
        let body: Value = serde_json::from_str(&body).expect("json");
        assert_eq!(body["edition"], "self-hosted");
        let lacks = body["unavailableFeatures"].as_array().expect("list");
        for feature in [
            "sso-connections",
            "billing",
            "credit-top-up",
            // No panel bucket in the test state.
            "panel-analytics",
        ] {
            assert!(lacks.contains(&json!(feature)), "{feature}");
        }
        assert!(body.get("env").is_none());
        assert!(body.get("mobile").is_none(), "no app minimum configured");

        let mut state = state();
        state.edition = Arc::new(crate::edition::EditionConfig {
            edition: crate::edition::Edition::Eu,
            public_env: [("VITE_MAPBOX_ACCESS_TOKEN".to_owned(), "pk.eu".to_owned())]
                .into_iter()
                .collect(),
            video: weldsuite_video_rooms::ClientSettings {
                provider: weldsuite_video_rooms::ClientProvider::LiveKit,
                url: Some("wss://lk.example.eu".to_owned()),
            },
            video_configured: true,
            vpn_configured: false,
            live_editing: false,
            mail: crate::edition::MailOffer::default(),
            ai: Some(json!({
                "defaultProvider": "mistral",
                "providers": [{ "id": "mistral", "region": "eu", "keySources": ["weldsuite"] }],
            })),
            credit_top_up: true,
            plan_billing: true,
            sandbox: false,
            panel_analytics: true,
            sso_connections: false,
            digipoort: false,
            software_relation_number: false,
            books_public_link: true,
            books_peppol: true,
            phone_numbers: false,
            google_calendar_sync: false,
            microsoft_calendar_sync: false,
            hubspot_sync: false,
            outlook_mail: false,
            call_recording: false,
            call_inbound: false,
            call_voice_agent: false,
            domain_purchase: false,
            mobile_min_versions: [("weldpass".to_owned(), "2.0.0".to_owned())]
                .into_iter()
                .collect(),
        });
        let (_, _, body) = call(state, get("/config.json")).await;
        let body: Value = serde_json::from_str(&body).expect("json");
        assert_eq!(body["edition"], "eu");
        // The native apps' forced-update gate.
        assert_eq!(
            body["mobile"],
            json!({ "minVersions": { "weldpass": "2.0.0" } })
        );
        // Plans billed through Mollie (ADR BILL-014): billing is offered and
        // the platform takes Mollie's flows; WeldReach mailboxes are never
        // charged for.
        assert_eq!(body["billingProvider"], "mollie");
        let lacks_billing = body["unavailableFeatures"]
            .as_array()
            .is_some_and(|lacks| lacks.contains(&json!("billing")));
        assert!(!lacks_billing, "billing is offered with Mollie configured");
        assert!(
            body["unavailableFeatures"]
                .as_array()
                .is_some_and(|lacks| lacks.contains(&json!("reach-billing")))
        );
        assert_eq!(body["env"]["VITE_MAPBOX_ACCESS_TOKEN"], "pk.eu");
        assert_eq!(body["videoProvider"], "livekit");
        assert_eq!(body["videoUrl"], "wss://lk.example.eu");
        assert!(
            body["unavailableFeatures"]
                .as_array()
                .is_some_and(|lacks| !lacks.contains(&json!("credit-top-up"))),
            "credits can be bought with Mollie configured"
        );
        assert!(
            body["modules"]
                .as_array()
                .is_some_and(|modules| modules.contains(&json!("meet"))),
            "WeldMeet is offered with a video service"
        );
        // AI on Mistral: the providers, and no AI feature listed as missing.
        assert_eq!(body["ai"]["defaultProvider"], "mistral");
        assert_eq!(body["ai"]["providers"][0]["region"], "eu");
        let lacks = body["unavailableFeatures"].as_array().expect("list");
        assert!(!lacks.contains(&json!("mail-ai")));
        assert!(lacks.contains(&json!("agent-sandbox")));
        // WeldPanel's store is there: its analytics are offered.
        assert!(!lacks.contains(&json!("panel-analytics")));
        // The EU edition: services outside the EU are a workspace opt-in
        // (ADR OPS-026), so the settings page is offered.
        assert!(!lacks.contains(&json!("outside-eu-services")));
    }

    /// The app state with an OIDC verifier over the auth crate's fixture keys.
    fn oidc_state() -> (AppState, Value) {
        let fixture: Value = serde_json::from_str(include_str!(
            "../../../crates/auth/tests/fixtures/oidc-tokens.json"
        ))
        .expect("fixture");
        let settings = weldsuite_auth::OidcSettings::new(
            fixture["issuer"].as_str().expect("issuer"),
            vec![fixture["project"].as_str().expect("project").to_owned()],
        );
        let verifier =
            SessionVerifier::oidc_with_jwks(settings, &fixture["jwks"].to_string()).expect("jwks");
        let mut state = state();
        state.verifier = Arc::new(verifier);
        state.public_auth = Some(Arc::new(json!({
            "provider": "oidc",
            "issuer": fixture["issuer"],
            "clientId": "300000000000000300",
            "mobileClientId": "300000000000000400",
            "extensionClientId": "300000000000000600",
        })));
        (state, fixture)
    }

    #[tokio::test]
    async fn an_oidc_session_passes_auth_and_reaches_the_workspace_lookup() {
        let (state, fixture) = oidc_state();
        let with = |name: &str| {
            Request::builder()
                .uri("/api/me/permissions")
                .header(
                    "Authorization",
                    format!(
                        "Bearer {}",
                        fixture["tokens"][name].as_str().expect("token")
                    ),
                )
                .body(Body::empty())
                .expect("request")
        };
        // Signed in: the next layer looks the organization up in the master
        // database, which this test has none of (500, not 401).
        let (status, _, body) = call(state.clone(), with("longLived")).await;
        assert_eq!(status, StatusCode::INTERNAL_SERVER_ERROR, "{body}");
        let (status, _, body) = call(state, with("expired")).await;
        assert_eq!(status, StatusCode::UNAUTHORIZED);
        assert!(body.contains("Token verification failed"), "{body}");
    }

    /// Grants the fixture's user `ws_member` (as `org_member`), nothing else.
    struct OneMembership(String);

    impl weldsuite_db::MembershipLookup for OneMembership {
        fn member_workspace<'a>(
            &'a self,
            user_id: &'a str,
            reference: &'a str,
        ) -> weldsuite_db::MembershipFuture<'a> {
            let found =
                (user_id == self.0 && reference == "ws_member").then(|| "org_member".to_owned());
            Box::pin(std::future::ready(Ok(found)))
        }

        fn member_workspaces<'a>(
            &'a self,
            user_id: &'a str,
            _limit: u8,
        ) -> weldsuite_db::MembershipsFuture<'a> {
            let found = if user_id == self.0 {
                vec!["org_member".to_owned()]
            } else {
                Vec::new()
            };
            Box::pin(std::future::ready(Ok(found)))
        }

        fn member_workspace_list<'a>(
            &'a self,
            user_id: &'a str,
            _limit: u64,
        ) -> weldsuite_db::MemberWorkspacesFuture<'a> {
            let found = if user_id == self.0 {
                vec![weldsuite_db::MemberWorkspace {
                    id: "ws_member".to_owned(),
                    slug: "member".to_owned(),
                    name: "Member".to_owned(),
                }]
            } else {
                Vec::new()
            };
            Box::pin(std::future::ready(Ok(found)))
        }
    }

    /// [`oidc_state`] in membership mode: the header picks the workspace,
    /// and the fixture's user is a member of `ws_member` only.
    fn header_mode_state() -> (AppState, Value) {
        let (mut state, fixture) = oidc_state();
        let settings = weldsuite_auth::OidcSettings {
            workspace_source: weldsuite_auth::WorkspaceSource::Header,
            ..weldsuite_auth::OidcSettings::new(
                fixture["issuer"].as_str().expect("issuer"),
                vec![fixture["project"].as_str().expect("project").to_owned()],
            )
        };
        state.verifier = Arc::new(
            SessionVerifier::oidc_with_jwks(settings, &fixture["jwks"].to_string()).expect("jwks"),
        );
        let user = fixture["user"].as_str().expect("user").to_owned();
        state.workspace_header = Some(weldsuite_db::WorkspaceSelector::new(Arc::new(
            OneMembership(user),
        )));
        (state, fixture)
    }

    #[tokio::test]
    async fn the_workspace_list_needs_no_workspace_in_membership_mode_only() {
        let list = |token: &str| {
            Request::builder()
                .uri("/api/workspaces")
                .header("Authorization", format!("Bearer {token}"))
                .body(Body::empty())
                .expect("request")
        };
        // Membership mode: no workspace named, yet the list is read (from
        // the master database, which this test has none of: 500, not 403).
        let (state, fixture) = header_mode_state();
        let token = fixture["tokens"]["longLived"].as_str().expect("token");
        let (status, _, body) = call(state, list(token)).await;
        assert_eq!(status, StatusCode::INTERNAL_SERVER_ERROR, "{body}");
        assert!(body.contains("Failed to list workspaces"), "{body}");
        // Claim mode keeps it behind the tenant layer: the token's
        // organization is looked up first (no master database: 500 there).
        let (state, fixture) = oidc_state();
        let token = fixture["tokens"]["longLived"].as_str().expect("token");
        let (status, _, body) = call(state, list(token)).await;
        assert_eq!(status, StatusCode::INTERNAL_SERVER_ERROR, "{body}");
        assert!(!body.contains("Failed to list workspaces"), "{body}");
    }

    #[tokio::test]
    async fn membership_mode_takes_the_workspace_from_the_header() {
        let (state, fixture) = header_mode_state();
        let token = fixture["tokens"]["longLived"].as_str().expect("token");
        let with = |workspace: Option<&str>| {
            let request = Request::builder()
                .uri("/api/me/permissions")
                .header("Authorization", format!("Bearer {token}"));
            let request = match workspace {
                Some(workspace) => request.header("X-Weld-Workspace", workspace),
                None => request,
            };
            request.body(Body::empty()).expect("request")
        };
        // A member: on to the tenant database lookup (none here, so 500).
        let (status, _, body) = call(state.clone(), with(Some("ws_member"))).await;
        assert_eq!(status, StatusCode::INTERNAL_SERVER_ERROR, "{body}");
        // Another workspace: refused before any lookup.
        let (status, _, body) = call(state.clone(), with(Some("ws_other"))).await;
        assert_eq!(status, StatusCode::FORBIDDEN, "{body}");
        assert!(body.contains("not a member of this workspace"), "{body}");
        // No header: the token's organization claim doesn't count.
        let (status, _, body) = call(state, with(None)).await;
        assert_eq!(status, StatusCode::FORBIDDEN, "{body}");
        assert!(body.contains("ORG_REQUIRED"), "{body}");
    }

    #[tokio::test]
    async fn config_tells_oidc_frontends_where_to_sign_in() {
        let (state, fixture) = oidc_state();
        let (status, _, body) = call(state, get("/config.json")).await;
        assert_eq!(status, StatusCode::OK);
        let body: Value = serde_json::from_str(&body).expect("json");
        assert_eq!(body["auth"]["provider"], "oidc");
        assert_eq!(body["auth"]["issuer"], fixture["issuer"]);
        assert_eq!(body["auth"]["clientId"], "300000000000000300");
        assert_eq!(body["auth"]["mobileClientId"], "300000000000000400");
        assert_eq!(body["auth"]["extensionClientId"], "300000000000000600");
    }

    /// `/config.json` as the native apps read it
    /// (`apps/mobile-shared/openapi/core.yaml`, `getRuntimeConfig`): with
    /// Zitadel (claim mode, no mobile client) and with WeldID (header mode), as
    /// `main.rs` builds the `auth` block.
    #[tokio::test]
    async fn config_is_what_the_native_apps_read() {
        use crate::public_auth::{OidcClients, oidc_public_auth};
        use weldsuite_auth::{OidcSettings, WorkspaceSource};

        let contract = weldsuite_kit::openapi_contract::Contract::load("core");
        contract
            .success(&router(state()), "getRuntimeConfig", &[], &[], None)
            .await;
        for (source, mobile, weldid) in [
            (WorkspaceSource::Claim, None, false),
            (WorkspaceSource::Header, Some("weldsuite-mobile"), true),
        ] {
            let settings = OidcSettings {
                workspace_source: source,
                ..OidcSettings::new("https://id.example.eu/", vec!["weldsuite-api".to_owned()])
            };
            let mut state = state();
            state.public_auth = Some(Arc::new(oidc_public_auth(&OidcClients {
                settings: &settings,
                scopes: &crate::public_auth::ScopeSettings::default(),
                web_client_id: Some("weldsuite-web"),
                mobile_client_id: mobile,
                desktop_client_id: None,
                extension_client_id: None,
                platform_sign_in: true,
                weldid,
            })));
            let body = contract
                .success(&router(state), "getRuntimeConfig", &[], &[], None)
                .await;
            assert_eq!(body["auth"]["mobileClientId"], json!(mobile));
        }
        contract.finish_only(&["getRuntimeConfig"]);
    }

    #[tokio::test]
    async fn unknown_paths_get_the_json_404() {
        let (status, _, body) = call(state(), get("/nope")).await;
        assert_eq!(status, StatusCode::NOT_FOUND);
        assert_eq!(
            body,
            r#"{"error":{"code":"NOT_FOUND","message":"/nope not found"}}"#
        );
    }

    #[tokio::test]
    async fn the_api_needs_a_session() {
        for path in ["/api/me/permissions", "/api/not-a-route"] {
            let (status, _, body) = call(state(), get(path)).await;
            assert_eq!(status, StatusCode::UNAUTHORIZED, "{path}");
            assert!(
                body.contains("Missing or invalid Authorization header"),
                "{body}"
            );
        }
    }

    #[tokio::test]
    async fn core_routes_are_served() {
        let request = Request::builder()
            .method("POST")
            .uri("/api/cli-auth/device")
            .header("content-type", "application/json")
            .body(Body::from("{}"))
            .expect("request");
        let (status, _, body) = call(state(), request).await;
        assert_ne!(status, StatusCode::UNAUTHORIZED, "{body}");
        assert_ne!(status, StatusCode::NOT_FOUND, "{body}");
    }

    #[tokio::test]
    async fn first_party_origins_pass_cors() {
        let request = Request::builder()
            .method("OPTIONS")
            .uri("/api/me/permissions")
            .header("Origin", "https://app.weldsuite.org")
            .header("Access-Control-Request-Method", "GET")
            .body(Body::empty())
            .expect("request");
        let (status, headers, _) = call(state(), request).await;
        assert!(status.is_success(), "{status}");
        assert_eq!(
            headers["access-control-allow-origin"],
            "https://app.weldsuite.org"
        );
    }

    /// The helpdesk widget is embedded on customers' sites: its API answers
    /// CORS for any origin, while the platform's API still does not.
    #[tokio::test]
    async fn the_helpdesk_widget_answers_any_origin() {
        let preflight = |uri: &str| {
            Request::builder()
                .method("OPTIONS")
                .uri(uri)
                .header("Origin", "https://shop.example.com")
                .header("Access-Control-Request-Method", "POST")
                .header("Access-Control-Request-Headers", "content-type,x-widget-id")
                .body(Body::empty())
                .expect("request")
        };
        let (status, headers, _) = call(
            state(),
            preflight("/public/helpdesk-widget/api/conversations"),
        )
        .await;
        assert!(status.is_success(), "{status}");
        assert_eq!(headers["access-control-allow-origin"], "*");
        let (_, headers, _) = call(state(), preflight("/api/me/permissions")).await;
        assert!(!headers.contains_key("access-control-allow-origin"));
    }

    #[test]
    fn timestamps_look_like_to_iso_string() {
        let stamp = iso_timestamp();
        assert_eq!(stamp.len(), 24, "{stamp}");
        assert!(stamp.ends_with('Z'));
    }

    /// What the JSON log layer writes, kept for the test to read.
    #[derive(Clone, Default)]
    struct CapturedLogs(Arc<std::sync::Mutex<Vec<u8>>>);

    impl CapturedLogs {
        fn text(&self) -> String {
            let bytes = self
                .0
                .lock()
                .unwrap_or_else(std::sync::PoisonError::into_inner);
            String::from_utf8_lossy(&bytes).into_owned()
        }

        fn clear(&self) {
            self.0
                .lock()
                .unwrap_or_else(std::sync::PoisonError::into_inner)
                .clear();
        }
    }

    impl std::io::Write for CapturedLogs {
        fn write(&mut self, buf: &[u8]) -> std::io::Result<usize> {
            self.0
                .lock()
                .unwrap_or_else(std::sync::PoisonError::into_inner)
                .extend_from_slice(buf);
            Ok(buf.len())
        }

        fn flush(&mut self) -> std::io::Result<()> {
            Ok(())
        }
    }

    impl<'w> tracing_subscriber::fmt::MakeWriter<'w> for CapturedLogs {
        type Writer = Self;

        fn make_writer(&'w self) -> Self::Writer {
            self.clone()
        }
    }

    /// Sign links, invite links and OAuth callbacks carry tokens in the query
    /// string: the request span, which every JSON log line inside the
    /// request carries, names the route and the path only.
    #[tokio::test]
    async fn request_logs_never_carry_the_query_string() {
        use tracing_subscriber::layer::SubscriberExt;

        let logs = CapturedLogs::default();
        let subscriber = tracing_subscriber::registry()
            .with(tracing_subscriber::filter::LevelFilter::DEBUG)
            .with(crate::telemetry::json_logs(logs.clone()));
        let _default = tracing::subscriber::set_default(subscriber);
        // Other tests run on other threads, with no subscriber. While this
        // is the only dispatcher, a callsite one of them registers first
        // takes its interest from that thread's (none) and stays off here
        // too; with a second dispatcher alive, interest comes from both.
        let _second = tracing::Dispatch::new(tracing::subscriber::NoSubscriber::default());
        // Register the requests' callsites, then rebuild every interest.
        call(state(), get("/health")).await;
        call(state(), get("/nope")).await;
        tracing::callsite::rebuild_interest_cache();
        logs.clear();

        // `/health` logs a warning inside the request: the master database
        // this state points at answers nothing.
        let (status, _, _) = call(
            state(),
            get("/health?token=secret123&next=%2Finvite%3Ftoken%3Dsecret123"),
        )
        .await;
        assert_eq!(status, StatusCode::SERVICE_UNAVAILABLE);
        call(state(), get("/nope?token=secret123")).await;

        let text = logs.text();
        let warning = text
            .lines()
            .find(|line| line.contains("health: master database ping failed"))
            .unwrap_or_else(|| panic!("no warning inside the request:\n{text}"));
        let line: Value = serde_json::from_str(warning).expect("a JSON log line");
        assert_eq!(line["span"]["name"], "request", "{warning}");
        assert_eq!(line["span"]["method"], "GET", "{warning}");
        assert_eq!(line["span"]["route"], "/health", "{warning}");
        assert_eq!(line["span"]["path"], "/health", "{warning}");
        assert!(line["span"]["request_id"].is_string(), "{warning}");
        assert!(text.contains(r#""path":"/nope""#), "{text}");
        assert!(!text.contains("secret123"), "{text}");
        assert!(!text.contains("token="), "{text}");
    }

    /// `/metrics` lives on its own listener (`METRICS_ADDR`): the API's port,
    /// which the ingress reaches, answers it like any unknown path.
    #[tokio::test]
    async fn metrics_are_not_served_on_the_api_port() {
        let local = crate::monitoring::tests::LocalMetrics::new();
        let _guard = local.guard();
        let app = crate::monitoring::track_http(router(state()));
        let response = app.oneshot(get("/metrics")).await.expect("response");
        assert_eq!(response.status(), StatusCode::NOT_FOUND);
        let body = response
            .into_body()
            .collect()
            .await
            .expect("body")
            .to_bytes();
        let body = String::from_utf8_lossy(&body);
        assert!(!body.contains("weldsuite_"), "{body}");
        assert!(
            local.render().contains(
                r#"weldsuite_http_requests_total{method="GET",route="unmatched",status="404"} 1"#
            ),
            "{}",
            local.render()
        );
    }

    /// The server's routes count by their template, the API's included,
    /// never by the path or query a client sent.
    #[tokio::test]
    async fn api_requests_count_by_route_template() {
        let local = crate::monitoring::tests::LocalMetrics::new();
        let _guard = local.guard();
        let app = crate::monitoring::track_http(router(state()));
        for path in [
            "/livez",
            "/version?token=secret123",
            "/api/me/permissions?token=secret123",
        ] {
            app.clone().oneshot(get(path)).await.expect("response");
        }
        let text = local.render();
        for line in [
            r#"weldsuite_http_requests_total{method="GET",route="/livez",status="200"} 1"#,
            r#"weldsuite_http_requests_total{method="GET",route="/version",status="200"} 1"#,
            r#"route="/api/me/permissions""#,
        ] {
            assert!(text.contains(line), "{line}\n{text}");
        }
        assert!(!text.contains("secret123"), "{text}");
    }

    /// A company's chat reaches WeldChat's record-chat routes in this
    /// process (crm-api's `CHAT_API`, `routes::record_chat_binding`), routed
    /// afresh: the CRM route's `{id}` must not reach the chat route's
    /// `Path<(entity_type, entity_id)>` (axum adds a route's params to those
    /// already on the request). An empty message fails the chat route's own
    /// validation, which it answers only once routing and its extractors
    /// (session, tenant database, permissions) passed.
    #[tokio::test]
    async fn company_chat_reaches_the_record_chat_routes() {
        let state = state();
        let binding = crate::routes::record_chat_binding(&state);
        assert!(binding.is_some(), "chat is served");
        let crm = weldsuite_crm::router(
            weldsuite_crm::CrmState {
                services: weldsuite_crm::CrmServices {
                    events: state.infra.events.clone(),
                    realtime: None,
                    files: None,
                    cache: None,
                    jobs: None,
                    env: Arc::default(),
                },
                chat_api: binding,
                master: None,
                lookup: weldsuite_crm::CompanyLookup::default(),
            },
            &state.permissions,
        );
        let app: Router = Router::new().nest("/api", crm);
        let mut request = Request::post("/api/companies/co_1/chat/messages")
            .header("content-type", "application/json")
            .body(Body::from("{}"))
            .expect("request");
        // What the session and tenant layers put on the request.
        let extensions = request.extensions_mut();
        extensions.insert(weldsuite_auth::AuthContext {
            user_id: "user_1".to_owned(),
            org_id: Some("org_1".to_owned()),
            session_id: String::new(),
            factor_verification_age: None,
        });
        extensions.insert(weldsuite_db::Tenant {
            workspace_id: "ws_1".to_owned(),
            clerk_org_id: Some("org_1".to_owned()),
            db: unreachable_master(),
            suspended: false,
            restrictions: weldsuite_db::WorkspaceRestrictions::default(),
        });
        extensions.insert(weldsuite_permissions::PresetPermissions(
            weldsuite_permissions::Permissions::new(
                weldsuite_permissions::ResolvedPermissions {
                    permissions: vec!["messages:create".to_owned()],
                    denies: Vec::new(),
                    role: "MEMBER".to_owned(),
                    role_id: None,
                    is_owner: false,
                },
                None,
                false,
                "user_1".to_owned(),
            ),
        ));
        let response = app.oneshot(request).await.expect("response");
        let status = response.status();
        let body = response
            .into_body()
            .collect()
            .await
            .expect("body")
            .to_bytes();
        assert_eq!(
            status,
            StatusCode::BAD_REQUEST,
            "{}",
            String::from_utf8_lossy(&body)
        );
        assert!(
            String::from_utf8_lossy(&body).contains("content"),
            "{}",
            String::from_utf8_lossy(&body)
        );
    }
}
