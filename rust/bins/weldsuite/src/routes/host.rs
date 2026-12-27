//! WeldHost (`weldsuite-host`): host-api's `/api/domains`, `/api/dns-zones`,
//! `/api/dns-records`, `/api/domain-transfers` and `/api/email-forwards`,
//! Realtime Register's webhook at `/public/webhooks/realtime-register`, and
//! the admin console's `/internal/host`. Served once `host` is marked ported.

use std::sync::{Arc, OnceLock};

use axum::Router;

use crate::server::AppState;

/// host-api's `/api` prefixes, under `/api`.
pub(crate) fn api(router: Router<AppState>, state: &AppState) -> Router<AppState> {
    if !super::mounts("host") {
        return router;
    }
    router.merge(weldsuite_host::router(
        host_state(state),
        &state.permissions,
    ))
}

/// The Realtime Register webhook, and the admin console's read of its price
/// list (`/internal/host`, behind `OUTBOUND_ADMIN_SECRET`), ahead of the
/// session.
pub(crate) fn public(state: &AppState) -> Router<AppState> {
    if !super::mounts("host") {
        return Router::new();
    }
    weldsuite_host::public_router(host_state(state)).nest(
        "/internal/host",
        weldsuite_host::internal_router(host_state(state)),
    )
}

/// WeldHost's handle on the app: events, the cache (Realtime Register process
/// mappings), the master database (TLD pricing, the due index), outbound HTTP
/// (Realtime Register, Hetzner, the legacy Cloudflare Registrar, DNS over
/// HTTPS), the workspaces' tenant databases, plan billing (domains are paid
/// through Mollie, ADR HOST-009) and in-app notifications.
pub(crate) fn host_state(state: &AppState) -> weldsuite_host::HostState {
    let workspaces = Arc::clone(&state.workspaces);
    let tenants: weldsuite_host::TenantDatabases = Arc::new(move |reference: String| {
        let workspaces = Arc::clone(&workspaces);
        Box::pin(async move {
            workspaces
                .tenant(&reference)
                .await
                .map(|tenant| (tenant.db, tenant.workspace_id))
                .map_err(|error| error.to_string())
        })
    });
    weldsuite_host::HostState {
        events: state.infra.events.clone(),
        cache: state.infra.cache.clone(),
        master: Some(state.workspaces.master().clone()),
        http: host_http(),
        tenants: Some(tenants),
        billing: crate::billing::billing_state(state).map(crate::billing::domain_billing),
        notifier: weldsuite_notifications::Notifier {
            realtime: state.infra.realtime.clone(),
            ..weldsuite_notifications::Notifier::default()
        },
        forwarding: crate::domain_forwards::forwarding(),
        certificates: certificates(),
    }
}

/// The certificates of the host names WeldForms, WeldCommerce and WeldPanel
/// connected and WeldHost forwards, read through each one's cert-manager
/// adapter. `None` where all of them are off.
pub(crate) fn certificates() -> Option<weldsuite_host::CertificateLookup> {
    use weldsuite_host::CertificateApp;

    let forms = crate::forms_domains::custom_domains();
    let shops = crate::storefront::custom_domains();
    let panel = crate::panel_monitor::cert_manager_domains();
    let forwards = crate::domain_forwards::forwarding();
    if forms.is_none() && shops.is_none() && panel.is_none() && forwards.is_none() {
        return None;
    }
    Some(Arc::new(move |app, hostname: String| {
        let (forms, shops) = (forms.clone(), shops.clone());
        let (panel, forwards) = (panel.clone(), forwards.clone());
        Box::pin(async move {
            let hosts = match app {
                CertificateApp::Panel => {
                    return match panel {
                        Some(panel) => panel.inspect(&hostname).await,
                        None => Ok(None),
                    }
                    .map_err(|error| error.message);
                }
                CertificateApp::Forms => forms,
                CertificateApp::Commerce => shops,
                CertificateApp::Forward => forwards,
            };
            match hosts {
                Some(hosts) => hosts.inspect(&hostname).await,
                None => Ok(None),
            }
            .map_err(|error| error.message)
        })
    }))
}

/// WeldHost's outbound HTTP client, which the public API's DNS record
/// writes share (`weldsuite_host_domain`).
pub(crate) fn host_http() -> Option<weldsuite_ports::OutboundHttp> {
    static HTTP: OnceLock<Option<weldsuite_ports::OutboundHttp>> = OnceLock::new();
    HTTP.get_or_init(|| {
        weldsuite_adapters_oss::ReqwestOutbound::new(std::time::Duration::from_secs(30))
            .ok()
            .map(|client| weldsuite_ports::OutboundHttp(Arc::new(client)))
    })
    .clone()
}
