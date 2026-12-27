//! WeldHost's domain forwarding on this server (`config.host.forwarding` in
//! the chart): the cert-manager profile of the forwarded host names, the
//! redirect service's listener, and `weldsuite cron domain-forwards`.
//!
//! | Variable | |
//! |---|---|
//! | `FORWARD_DOMAINS=cert-manager` | domain forwarding, with `FORWARD_ADDRESSES` (the ingress's public addresses, which WeldHost writes into the zones), `FORWARD_DOMAINS_NAMESPACE`, `FORWARD_DOMAINS_SERVICE`, `FORWARD_DOMAINS_SERVICE_PORT`, `FORWARD_DOMAINS_INGRESS_CLASS`, `FORWARD_DOMAINS_ISSUER`, `FORWARD_DOMAINS_ISSUER_KIND`, `FORWARD_DNS_RESOLVER` |
//! | `FORWARD_LISTEN` | the redirect service's address (`0.0.0.0:8792`); unset: no redirect service |

use std::net::SocketAddr;
use std::sync::{Arc, OnceLock};
use std::time::{Duration, Instant};

use axum::Router;
use weldsuite_custom_domains::{
    CertManagerHosts, ClusterSettings, DEFAULT_DNS_RESOLVER, KubeToken, Profile, Routes,
    TOKEN_FILE, Target, normalize_host,
};

use crate::config::Config;
use crate::server::AppState;

fn env(name: &str) -> Option<String> {
    std::env::var(name)
        .ok()
        .map(|v| v.trim().to_owned())
        .filter(|v| !v.is_empty())
}

/// The parent domain of a host name with at least three labels
/// (`app.weldsuite.eu` → `weldsuite.eu`).
fn parent(host: &str) -> Option<String> {
    host.split_once('.')
        .map(|(_, parent)| parent.to_owned())
        .filter(|parent| parent.contains('.'))
}

/// The forwards' profile: objects `weldforward-*`, component `domain-forward`
/// (keep in step with `weldsuite.customDomains.profiles` in the chart), every
/// path to the redirect service's port, never the platform's.
fn profile() -> Profile {
    Profile {
        owner: "WeldHost",
        component: "domain-forward",
        annotation: "weldsuite.org/forward-hostname",
        name_prefix: "weldforward",
        chart_switch: "config.host.forwarding.enabled",
        routes: Routes::Everything { service_port: None },
    }
}

/// Domain forwarding through cert-manager, made once per process; `None`
/// without `FORWARD_DOMAINS=cert-manager` or outside a cluster.
pub(crate) fn forwarding() -> Option<Arc<CertManagerHosts>> {
    static HOSTS: OnceLock<Option<Arc<CertManagerHosts>>> = OnceLock::new();
    HOSTS.get_or_init(connect).clone()
}

fn connect() -> Option<Arc<CertManagerHosts>> {
    match env("FORWARD_DOMAINS").as_deref() {
        None => return None,
        Some("cert-manager") => {}
        Some(other) => {
            tracing::error!(
                value = other,
                "FORWARD_DOMAINS must be cert-manager; domain forwarding is off"
            );
            return None;
        }
    }
    let required = |name: &str| {
        let value = env(name);
        if value.is_none() {
            tracing::error!(
                variable = name,
                "domain forwarding is off: the variable is missing"
            );
        }
        value
    };
    let addresses: Vec<String> = required("FORWARD_ADDRESSES")?
        .split(',')
        .map(|address| address.trim().to_owned())
        .filter(|address| !address.is_empty())
        .collect();
    // The install's own names are never a customer's.
    let app = required("PUBLIC_APP_URL")
        .and_then(|url| url::Url::parse(&url).ok())
        .and_then(|url| url.host_str().map(normalize_host))?;
    let api_url = ClusterSettings::api_url_from_env(&|name| env(name)).or_else(|| {
        tracing::error!("domain forwarding is off: not in a cluster (KUBERNETES_SERVICE_HOST)");
        None
    })?;
    let settings = ClusterSettings {
        api_url,
        namespace: required("FORWARD_DOMAINS_NAMESPACE")?,
        token: KubeToken::File(TOKEN_FILE.to_owned()),
        service: required("FORWARD_DOMAINS_SERVICE")?,
        service_port: env("FORWARD_DOMAINS_SERVICE_PORT").unwrap_or_else(|| "forward".to_owned()),
        ingress_class: env("FORWARD_DOMAINS_INGRESS_CLASS"),
        issuer: env("FORWARD_DOMAINS_ISSUER").unwrap_or_else(|| "letsencrypt".to_owned()),
        issuer_kind: env("FORWARD_DOMAINS_ISSUER_KIND")
            .unwrap_or_else(|| "ClusterIssuer".to_owned()),
        dns_resolver: env("FORWARD_DNS_RESOLVER")
            .unwrap_or_else(|| DEFAULT_DNS_RESOLVER.to_owned()),
    };
    let kube = match weldsuite_sandbox::kube::http_client(
        weldsuite_sandbox::config::CA_FILE,
        Duration::from_secs(30),
    ) {
        Ok(kube) => kube,
        Err(error) => {
            tracing::error!(%error, "domain forwarding is off: no Kubernetes API client");
            return None;
        }
    };
    let dns = crate::panel_monitor::public_http()?;
    tracing::info!(namespace = %settings.namespace, ?addresses, "domain forwarding through cert-manager");
    Some(Arc::new(CertManagerHosts::new(
        settings,
        profile(),
        Target {
            refused: vec![parent(&app).unwrap_or_else(|| app.clone())],
            host: app,
            apex_addresses: addresses,
        },
        kube,
        dns,
    )))
}

/// The redirect service and its address, with `FORWARD_LISTEN`.
pub(crate) fn edge(state: &AppState) -> Option<(SocketAddr, Router)> {
    let listen = env("FORWARD_LISTEN")?;
    let address: SocketAddr = match listen.parse() {
        Ok(address) => address,
        Err(error) => {
            tracing::error!(%error, listen, "FORWARD_LISTEN is not an address; no redirect service");
            return None;
        }
    };
    let router = weldsuite_host::forward_edge_router(weldsuite_host::ForwardEdge {
        master: state.workspaces.master().clone(),
        workspaces: Arc::clone(&state.workspaces),
        cache: state.infra.cache.clone(),
    })
    .layer(axum::middleware::from_fn(weldsuite_kit::request_id));
    Some((address, router))
}

/// `weldsuite cron domain-forwards`: the forwarded host names still pending,
/// checked from the master database alone.
pub(crate) async fn sweep(config: Config) -> Result<(), Box<dyn std::error::Error>> {
    let started = Instant::now();
    let Some(hosts) = forwarding() else {
        println!(
            "{}",
            serde_json::json!({ "job": "domain-forwards", "result": { "skipped": "domain forwarding is off" } })
        );
        return Ok(());
    };
    let master =
        weldsuite_db::master_pool(&config.master_database_url, config.master_max_connections)?;
    let tracker = weldsuite_events::TaskTracker::new();
    let infra =
        crate::infra::connect(&config.infra, &master, &config.keyring, tracker.clone()).await?;
    let checked = weldsuite_host::sweep_forwards(&master, &hosts, Some(&infra.events)).await;
    weldsuite_ports::record_job_run("host.domain_forwards", checked.is_ok(), started.elapsed());
    tracker.close();
    if tokio::time::timeout(Duration::from_secs(10), tracker.wait())
        .await
        .is_err()
    {
        tracing::warn!("stopped with publishes still in flight");
    }
    let checked = checked?;
    println!(
        "{}",
        serde_json::json!({ "job": "domain-forwards", "result": { "checked": checked } })
    );
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::{parent, profile};

    #[test]
    fn parents() {
        assert_eq!(parent("app.weldsuite.eu").as_deref(), Some("weldsuite.eu"));
        assert_eq!(parent("weldsuite.eu"), None);
    }

    #[test]
    fn the_profile_matches_the_chart() {
        // templates/_helpers.tpl, weldsuite.customDomains.profiles.
        assert_eq!(profile().component, "domain-forward");
        assert_eq!(profile().name_prefix, "weldforward");
    }
}
