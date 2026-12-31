//! The `weldsuite` binary. One image runs every role through a subcommand:
//! `serve`, `consume`, `cron <job>`, `migrate`, `mta` (ADR MAIL-011) and `admin` (staff work, ADR
//! SEC-014); the other operator commands as they are ported.
//!
//! Configuration is environment variables only (`config.rs`); the Helm chart
//! in `rust/deploy/helm/weldsuite` sets them.

mod admin;
mod admin_analytics;
mod admin_billing;
mod admin_bound;
mod admin_databases;
mod admin_import_global;
mod admin_merge_vulndb;
mod admin_outside_eu;
mod admin_partners;
mod admin_phone_numbers;
mod admin_platform;
mod admin_storage;
mod admin_storage_used;
mod admin_weldpass;
mod ai;
mod billing;
mod billing_api;
mod bound;
mod collab;
mod config;
mod consume;
mod cron;
mod desk_http;
mod doctor;
mod domain_forwards;
mod dump_cli;
mod edition;
mod forms_domains;
mod infra;
mod install_state;
mod licence_api;
mod licence_cli;
mod mail_cli;
mod merge_security;
mod migrate;
mod monitoring;
mod mta;
mod panel_compact;
mod panel_maintenance;
mod panel_monitor;
mod panel_project;
mod panel_saved;
mod panel_sql;
mod panel_store;
#[cfg(test)]
mod panel_test_support;
mod public_auth;
mod reach;
mod realtime;
mod release;
mod routes;
mod sandbox;
mod server;
mod spa;
mod spa_archive;
mod storefront;
mod telemetry;

use std::process::ExitCode;
use std::sync::Arc;
use std::sync::atomic::AtomicBool;

use weldsuite_auth::SessionVerifier;
use weldsuite_db::{Workspaces, master_pool};

use crate::config::{AuthConfig, Config};
use crate::server::{AppState, router, shutdown_signal};

const USAGE: &str = "\
usage: weldsuite <command>

commands:
  serve      run the HTTP API (configured by environment variables)
  consume    run the entity-event subscribers on NATS JetStream
  cron <job> run one scheduled job and exit (weldsuite cron lists the jobs)
  migrate    apply the database migrations to the master and every tenant
             database (weldsuite migrate --help)
  mta        WeldSuite's own MTA on the mail nodes, and its domain and queue
             tools (weldsuite mta --help)
  mail       WeldMail's DMARC reports: the sending addresses as receivers saw
             them, and the domain registry backfill (weldsuite mail --help)
  admin      staff work: access to apps on request only (WeldReach) and the
             staff list (weldsuite admin --help)
  licence    the install's licence: show it, apply one, remove it
             (weldsuite licence --help)
  backup     the master and every tenant database into a dump (ADR
             DATA-020; weldsuite backup --help)
  restore    a backup into an empty install of the same release
             (weldsuite restore --help)
  workspace  export one workspace to a dump, or import one into this
             install (weldsuite workspace --help)
  doctor     check the configuration and what it points at: the master
             database, the AI providers' keys and models (weldsuite doctor --help)
  version   print the version and exit
  help       print this message and exit";

/// `weldsuite 1.2.0 (commit 0123456789ab, build sha-0123456789ab)`, or
/// `weldsuite 0.0.0` for a build outside the chart (`release::describe`).
fn version() -> String {
    release::describe()
}

fn main() -> ExitCode {
    let args: Vec<String> = std::env::args().skip(1).collect();
    // Before any subcommand can reach Odoo (serve, cron, consume).
    routes::install_odoo_http();
    // Every push names this install in its data (`server`, its platform
    // origin), which the mobile apps check before acting on a tap.
    if let Some(origin) = weldsuite_notifications::platform_origin(|name| std::env::var(name).ok())
    {
        weldsuite_notifications::set_push_server(&origin);
    }
    // The native apps' pushes go straight to APNs and FCM with the server's
    // keys (`APNS_*`, `FCM_SERVICE_ACCOUNT`).
    let native = weldsuite_notifications::NativePush::from_env(|name| std::env::var(name).ok());
    let http = native
        .is_configured()
        .then(routes::shared_outbound)
        .flatten();
    weldsuite_notifications::set_native_push(native.with_http(http));
    // ADR OPS-026: on the EU edition a service outside the EU is called for
    // a workspace only once its admin switched it on (serve, consume and
    // cron alike).
    weldsuite_outside_eu::Enforcement::for_edition(std::env::var("EDITION").ok().as_deref())
        .install();
    match args.first().map(String::as_str) {
        Some("serve") => serve(),
        Some("consume") => consume::run(),
        Some("cron") => cron::main(args.get(1).map(String::as_str)),
        Some("migrate") => migrate::run(&args[1..]),
        Some("admin") => admin::run(&args[1..]),
        Some("mta") => mta::run(&args[1..]),
        Some("mail") => mail_cli::run(&args[1..]),
        Some("doctor") => doctor::run(&args[1..]),
        Some("licence") => licence_cli::run(&args[1..]),
        Some("backup") => dump_cli::backup_command(&args[1..]),
        Some("restore") => dump_cli::restore_command(&args[1..]),
        Some("workspace") => dump_cli::workspace_command(&args[1..]),
        Some("version" | "--version" | "-V") => {
            println!("{}", version());
            ExitCode::SUCCESS
        }
        Some("help" | "--help" | "-h") => {
            println!("{USAGE}");
            ExitCode::SUCCESS
        }
        _ => {
            eprintln!("{USAGE}");
            ExitCode::from(2)
        }
    }
}

fn serve() -> ExitCode {
    let config = match Config::from_env() {
        Ok(config) => config,
        Err(error) => {
            eprintln!("{error}");
            return ExitCode::from(78); // EX_CONFIG
        }
    };
    let telemetry = telemetry::init(config.log_format, "info");
    // An EU or self-hosted install should have none of these.
    for line in &config.global_defaults {
        tracing::warn!("Global default: {line}");
    }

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
    // First: a metric handle taken before the recorder exists records
    // nowhere. Its listener keeps running on the runtime's workers.
    runtime.block_on(monitoring::start(config.metrics_addr));
    let code = match runtime.block_on(run(config)) {
        Ok(()) => ExitCode::SUCCESS,
        Err(error) => {
            tracing::error!(%error, "server stopped");
            ExitCode::FAILURE
        }
    };
    telemetry.shutdown();
    code
}

#[allow(
    clippy::too_many_lines,
    reason = "the start-up sequence, one service after the other"
)]
async fn run(config: Config) -> Result<(), Box<dyn std::error::Error>> {
    let (verifier, public_auth) = session_verifier(&config.auth, config.infra.weldid.is_some())?;
    tracing::info!(provider = "oidc", "sign-in");

    // Lazy: the pod starts and reports not-ready until the database answers,
    // instead of crash-looping while it comes up.
    let master = master_pool(&config.master_database_url, config.master_max_connections)?;
    let install = install_licence(&master).await?;
    let workspaces = Arc::new(
        Workspaces::new(master, config.keyring.clone(), config.workspaces.clone())
            .with_install_licence(Arc::new(install)),
    );
    // Membership mode: the workspace a request names, checked against
    // WeldSuite's own memberships.
    let workspace_header = config.auth.workspace_from_header().then(|| {
        weldsuite_db::WorkspaceSelector::new(
            Arc::clone(&workspaces) as Arc<dyn weldsuite_db::MembershipLookup>
        )
    });

    let tracker = weldsuite_events::TaskTracker::new();
    let infra = infra::connect(
        &config.infra,
        workspaces.master(),
        &config.keyring,
        tracker.clone(),
    )
    .await?;
    let flags = Arc::new(weldsuite_pipeline::FlagGate::new(
        Arc::clone(&infra.flags),
        config.environment.clone(),
        config.infra.test_fixtures_token.clone(),
    ));

    // With a bucket, the platform's files outlive their release there, for
    // the tabs still open on it.
    let spa_archive = infra
        .files
        .clone()
        .map(|store| Arc::new(spa_archive::SpaArchive::new(store)));
    let spa = config
        .spa_dir
        .as_deref()
        .map(spa::Spa::load)
        .transpose()?
        .map(|spa| match &spa_archive {
            Some(archive) => spa.with_archive(Arc::clone(archive)),
            None => spa,
        })
        .map(Arc::new);
    if let Some(spa) = &spa {
        tracing::info!(dir = %spa.root().display(), "serving the SPA");
    }
    // The helpdesk widget's build, on its own hosts only.
    let mut sites = spa::Sites::new(spa);
    if let (Some(dir), false) = (
        config.helpdesk_widget_dir.as_deref(),
        config.helpdesk_widget_hosts.is_empty(),
    ) {
        let widget = Arc::new(spa::Spa::load_from("HELPDESK_WIDGET_DIR", dir)?);
        tracing::info!(
            dir = %widget.root().display(),
            hosts = %config.helpdesk_widget_hosts.join(","),
            "serving the helpdesk widget"
        );
        sites = sites.with_host_build(&config.helpdesk_widget_hosts, &widget);
    }

    let sign_in = sign_in_screens(
        &config,
        infra.cache.clone(),
        infra.mail.clone(),
        workspaces.master(),
    )?;
    let address_book = address_book(&config, workspaces.master())?;
    let ai = ai::for_app(&config.ai, infra.cache.clone())?;
    let sandboxes = sandbox::build(config.sandbox.as_ref())?;
    let merge_security = merge_security::build(
        &config.merge_security,
        Arc::clone(&infra.jobs),
        infra.files.clone(),
        Arc::clone(&infra.flags),
    )?;
    let panel_sql = panel_sql::engine(config.infra.panel.as_ref(), workspaces.master())?;
    let panel_project =
        panel_project::serve_ports(&config.infra, &workspaces, infra.events.bus().cloned()).await?;

    let draining = Arc::new(AtomicBool::new(false));
    let state = AppState {
        service: "weldsuite",
        environment: config.environment.clone(),
        edition: Arc::new(config.edition.clone()),
        workspaces,
        workspace_header,
        verifier: Arc::new(verifier),
        permissions_app_enforce: config.permissions_app_enforce,
        draining: Arc::clone(&draining),
        master_reached: Arc::new(AtomicBool::new(false)),
        infra,
        permissions: AppState::permission_gate(config.permissions_app_enforce),
        flags,
        sign_session_secret: config.sign_session_secret.as_deref().map(Arc::from),
        sign_portal_url: config.sign_portal_url.as_deref().map(Arc::from),
        public_app_url: config.public_app_url.as_deref().map(Arc::from),
        cors_extra_origins: Arc::from(config.cors_extra_origins.clone()),
        project_portal_url: config.project_portal_url.as_deref().map(Arc::from),
        sign_portal_secret: config.sign_portal_secret.as_deref().map(Arc::from),
        sign_eidas: sign_eidas(&config.environment)?,
        collab: (!config.collab_rooms_urls.is_empty()).then(|| {
            Arc::new(weldsuite_adapters_oss::collab::HttpCollabRooms::new(
                config.collab_rooms_urls.clone(),
                config.collab_rooms_secret.clone(),
            ))
        }),
        collab_secret: config.collab_rooms_secret.as_deref().map(Arc::from),
        mail_inbound_secret: config.mail_inbound_secret.as_deref().map(Arc::from),
        files_public_url: config.files_public_url.as_deref().map(Arc::from),
        files_public_via_server: config.files_public_via_server,
        widget_token_secret: config
            .realtime
            .widget_token_secret
            .as_deref()
            .map(Arc::from),
        trusted_proxies: config.trusted_proxies,
        storage_signing_key: config.storage_signing_key.as_deref().map(Arc::from),
        public_auth: Some(public_auth),
        sign_in,
        address_book,
        realtime: realtime::PublicRealtime::from_config(&config),
        helpdesk_widget_host: config
            .helpdesk_widget_dir
            .as_ref()
            .and(config.helpdesk_widget_hosts.first())
            .map(|host| Arc::from(host.as_str())),
        ai,
        sandboxes,
        merge_security,
        panel_sql,
        panel_project_state: panel_project.state,
        panel_collector_state: panel_project.collector,
    };

    monitoring::sample_pools(&state.workspaces);
    let provisioner = state.infra.provisioner.clone();
    let (stopping, stop) = tokio::sync::watch::channel(false);
    if let (Some(archive), Some(dir)) = (spa_archive, config.spa_dir.clone()) {
        tokio::spawn(archive.keep(dir, stopping.subscribe()));
    }
    let jobs = serve_jobs(&config, &state, stop);
    let gateway = realtime::start(&config, &state).await?;
    // The listeners of customers' own host names: the storefront edge (every
    // shop host's traffic) and WeldHost's redirect service.
    let edges = [
        ("the storefront edge", storefront::edge(&state)),
        ("the redirect service", domain_forwards::edge(&state)),
    ];
    let app = realtime::mount(router(state), gateway.as_ref());

    let listener = tokio::net::TcpListener::bind(config.listen).await?;
    for (name, edge) in edges {
        let Some((address, router)) = edge else {
            continue;
        };
        let edge_listener = tokio::net::TcpListener::bind(address).await?;
        let mut edge_stop = stopping.subscribe();
        tracing::info!(listen = %address, "serving {name}");
        tokio::spawn(async move {
            // A make-service, not the bare router: see the main listener's.
            let edge = monitoring::track_http(router).into_make_service();
            let served = axum::serve(edge_listener, edge)
                .with_graceful_shutdown(async move {
                    let _ = edge_stop.changed().await;
                })
                .await;
            if let Err(error) = served {
                tracing::error!(%error, "{name} stopped");
            }
        });
    }
    if let Some(provisioner) = provisioner {
        tokio::spawn(prepare_databases(provisioner, stopping.subscribe()));
    }
    tracing::info!(listen = %config.listen, version = env!("CARGO_PKG_VERSION"), "serving");
    // Served as `into_make_service()`, never as the bare router. Handed a
    // `Router`, axum runs `router.clone().with_state(())` for every
    // connection it accepts, which copies every route with its layers: with
    // this router's 3,500 routes that is 6 to 10 MiB and 16 ms of CPU per
    // connection, held while the connection lives. The ingress opens a
    // connection per request in flight, so one page load (about 40 requests
    // at once) cost 400 MiB, and the allocator kept the peak: the pods
    // climbed in steps to their 1 GiB limit. `into_make_service` runs
    // `with_state` once; a connection then clones an `Arc`.
    let app = monitoring::track_http(spa::mount(app, sites)).into_make_service();
    axum::serve(listener, app)
        .with_graceful_shutdown(async move {
            shutdown_signal(draining, config.shutdown_delay).await;
            realtime::stop(gateway.as_ref()).await;
            let _ = stopping.send(true);
        })
        .await?;
    if let Some(jobs) = jobs {
        let _ = jobs.await;
    }
    // Let fire-and-forget publishes finish before the process exits.
    tracker.close();
    if tokio::time::timeout(std::time::Duration::from_secs(10), tracker.wait())
        .await
        .is_err()
    {
        tracing::warn!("stopped with publishes still in flight");
    }
    tracing::info!("stopped");
    Ok(())
}

/// How often [`prepare_databases`] looks again: a shard that couldn't be
/// reached, or a template an older server's rollout dropped.
const PREPARE_EVERY: std::time::Duration = std::time::Duration::from_secs(600);

/// Keep the prepared tenant database that new workspaces are copied from at
/// this binary's schema version, from start until `stop`. A failure only
/// makes signups slower, so it is logged and tried again.
async fn prepare_databases(
    provisioner: Arc<dyn weldsuite_ports::DatabaseProvisioner>,
    mut stop: tokio::sync::watch::Receiver<bool>,
) {
    loop {
        match provisioner.prepare().await {
            Ok(0) => {}
            Ok(built) => tracing::info!(
                built,
                "prepared the tenant database signups are copied from"
            ),
            Err(error) => tracing::warn!(%error, "could not prepare a tenant database"),
        }
        tokio::select! {
            () = tokio::time::sleep(PREPARE_EVERY) => {}
            _ = stop.changed() => return,
        }
    }
}

/// The install's licence (ADR OPS-028): `WELDSUITE_LICENCE` if set, else
/// the one `weldsuite licence apply` stored. A token this build doesn't
/// accept stops the server: it never runs as the community edition by
/// mistake.
async fn install_licence(
    master: &sqlx::PgPool,
) -> Result<weldsuite_db::InstallLicence, Box<dyn std::error::Error>> {
    let now = time::OffsetDateTime::now_utc();
    let install = weldsuite_db::InstallLicence::new(
        std::env::var(weldsuite_db::install_licence::ENV)
            .ok()
            .as_deref(),
        weldsuite_licence::Keyring::release(),
        now,
    )?;
    install.check_stored(master, now).await?;
    let snapshot = install.current(master).await;
    if let Some(licence) = &snapshot.licence {
        tracing::info!(
            state = %snapshot.state(now),
            source = snapshot.source.as_str(),
            licence = %licence.id,
            customer = %licence.customer,
            expires = %weldsuite_licence::format_time(licence.expires),
            "licence"
        );
    } else {
        tracing::info!(state = "community", "licence");
    }
    Ok(install)
}

/// The session verifier, and what `/config.json` tells the frontends about
/// sign-in. `weldid`: WeldID is the identity provider
/// (`IDENTITY_PROVIDER=weldid`), whose account pages `/config.json` names
/// and whose tokens let sensitive actions ask for step-up.
fn session_verifier(
    auth: &AuthConfig,
    weldid: bool,
) -> Result<(SessionVerifier, Arc<serde_json::Value>), weldsuite_auth::KeyError> {
    let public = public_auth::oidc_public_auth(&public_auth::OidcClients {
        settings: &auth.settings,
        scopes: &auth.scopes,
        web_client_id: auth.web_client_id.as_deref(),
        mobile_client_id: auth.mobile_client_id.as_deref(),
        desktop_client_id: auth.desktop_client_id.as_deref(),
        extension_client_id: auth.extension_client_id.as_deref(),
        platform_sign_in: auth.platform_sign_in,
        weldid,
    });
    // Step-up for sensitive actions (ADR SEC-022): WeldID's access tokens
    // carry `auth_time` and `amr`, Zitadel's don't.
    Ok((
        SessionVerifier::oidc(auth.settings.clone())?.with_step_up(weldid),
        Arc::new(public),
    ))
}

/// The sign-in screens' backend, with `OIDC_SIGN_IN=platform` (ADR SEC-016):
/// this server as Zitadel's login client. Its token is `ZITADEL_LOGIN_TOKEN`
/// (a service user with only `IAM_LOGIN_CLIENT`), else the service token,
/// whose user then needs that role too: without it Zitadel lets a session
/// be opened but not a sign-in finished.
fn sign_in_screens(
    config: &Config,
    cache: Option<Arc<dyn weldsuite_ports::DynCache>>,
    mail: Option<Arc<dyn weldsuite_ports::DynSystemMail>>,
    master: &sqlx::PgPool,
) -> Result<Option<weldsuite_core_signin::SignInState>, Box<dyn std::error::Error>> {
    if !config.auth.platform_sign_in {
        return Ok(None);
    }
    let settings = &config.auth.settings;
    // The configuration refuses `platform` without the provider's API.
    let Some(identity) = &config.infra.identity else {
        return Ok(None);
    };
    let provider =
        weldsuite_adapters_oss::ZitadelSignIn::new(weldsuite_adapters_oss::ZitadelSignInOptions {
            api_url: identity.api_url.clone(),
            token: identity
                .login_token
                .clone()
                .unwrap_or_else(|| identity.token.clone()),
            host: identity.host.clone(),
            // Its own login pages, for what the platform's screens hand back.
            public_url: Some(settings.issuer.clone()),
        })?;
    let cache = cache.unwrap_or_else(|| {
        tracing::warn!("VALKEY_URL is not set: sign-in attempts are counted in this process only");
        Arc::new(weldsuite_ports::MemoryCache::new())
    });
    if config.platform_url.is_none() {
        tracing::warn!(
            "PLATFORM_URL is not set: the provider sends the sign-in emails, its links opening its own pages"
        );
    } else if mail.is_none() {
        tracing::warn!("SMTP_URL is not set: the provider sends the sign-in emails");
    }
    tracing::info!("sign-in screens: the platform's own, on the provider's login API");
    Ok(Some(
        weldsuite_core_signin::SignInState::new(
            Arc::new(provider),
            cache,
            config.platform_url.as_deref(),
            config.trusted_proxies,
        )
        .with_mail(mail)
        .with_new_addresses(new_addresses(master)?),
    ))
}

/// The addresses people without one can choose at sign-up: on
/// `WELDMAIL_PERSONAL_DOMAIN`, none without it. `ALTCHA_HMAC_KEY` signs the
/// proof of work each sign-up does, so the domain needs it.
fn new_addresses(
    master: &sqlx::PgPool,
) -> Result<Option<weldsuite_core_signin::NewAddresses>, Box<dyn std::error::Error>> {
    let Some(domain) = personal_domain()? else {
        return Ok(None);
    };
    let key = setting("ALTCHA_HMAC_KEY")
        .ok_or("WELDMAIL_PERSONAL_DOMAIN needs ALTCHA_HMAC_KEY, which signs the sign-up check")?;
    tracing::info!(%domain, "sign-in screens: people without an email address can choose one");
    Ok(Some(weldsuite_core_signin::NewAddresses::new(
        master.clone(),
        &domain,
        &key,
        personal_per_day()?,
    )))
}

/// The same addresses on an install that signs in with WeldID, whose own
/// pages do the sign-up and ask here (`/api/weldid/new-addresses`).
fn address_book(
    config: &Config,
    master: &sqlx::PgPool,
) -> Result<Option<weldsuite_core_signin::AddressBook>, Box<dyn std::error::Error>> {
    if config.infra.weldid.is_none() {
        return Ok(None);
    }
    let Some(domain) = personal_domain()? else {
        return Ok(None);
    };
    tracing::info!(%domain, "new addresses: WeldID may hand them out");
    Ok(Some(weldsuite_core_signin::AddressBook::new(
        master.clone(),
        &domain,
        personal_per_day()?,
        &config.auth.settings,
    )?))
}

/// An environment variable that isn't blank.
fn setting(name: &str) -> Option<String> {
    std::env::var(name)
        .ok()
        .filter(|value| !value.trim().is_empty())
}

/// `WELDMAIL_PERSONAL_DOMAIN`: the domain private people's addresses are on.
fn personal_domain() -> Result<Option<String>, &'static str> {
    setting("WELDMAIL_PERSONAL_DOMAIN")
        .map(|value| {
            weldsuite_core_domain::personal_addresses::domain(&value)
                .ok_or("WELDMAIL_PERSONAL_DOMAIN: not a domain name")
        })
        .transpose()
}

/// `WELDMAIL_PERSONAL_PER_DAY`: how many of those are handed out in 24 hours.
fn personal_per_day() -> Result<u64, &'static str> {
    weldsuite_core_domain::personal_addresses::per_day(
        setting("WELDMAIL_PERSONAL_PER_DAY").as_deref(),
    )
}

/// With Restate configured: serve the jobs service on `JOBS_PORT` until
/// `stop` turns true, and register it with the admin API in the background.
fn serve_jobs(
    config: &Config,
    state: &AppState,
    mut stop: tokio::sync::watch::Receiver<bool>,
) -> Option<tokio::task::JoinHandle<()>> {
    let jobs = &config.infra.jobs;
    jobs.restate_ingress_url.as_ref()?;
    let registry = state.infra.job_registry.clone();
    let address = std::net::SocketAddr::new(config.listen.ip(), jobs.port);
    if let (Some(admin), Some(uri)) = (
        jobs.restate_admin_url.clone(),
        jobs.restate_deployment_uri.clone(),
    ) {
        tokio::spawn(async move {
            let client = reqwest::Client::new();
            let wait = std::time::Duration::from_secs(300);
            if let Err(error) =
                weldsuite_adapters_oss::register_deployment(&client, &admin, &uri, wait).await
            {
                tracing::error!(%error, "jobs: not registered with restate; jobs will not run");
            }
        });
    }
    Some(tokio::spawn(async move {
        let listener = match tokio::net::TcpListener::bind(address).await {
            Ok(listener) => listener,
            Err(error) => {
                tracing::error!(%error, %address, "jobs: cannot listen for restate");
                return;
            }
        };
        tracing::info!(%address, jobs = ?registry.names(), "jobs: serving the restate endpoint");
        weldsuite_adapters_oss::serve_endpoint(registry, listener, async move {
            let _ = stop.wait_for(|stopping| *stopping).await;
        })
        .await;
    }))
}

/// WeldSign's eIDAS services (plan weldsign-eidas): the trust service
/// `SIGN_TRUST_MODE` names (off by default) and the credits an advanced or
/// qualified signer costs when staff set no price list (`SIGN_AES_CREDITS`,
/// `SIGN_QES_CREDITS`; 0, the default, is free, as on a self-hosted install).
fn sign_eidas(environment: &str) -> Result<weldsuite_sign::Eidas, Box<dyn std::error::Error>> {
    let get = |name: &str| std::env::var(name).ok();
    let http = weldsuite_adapters_oss::ReqwestOutbound::new(std::time::Duration::from_secs(30))?;
    let trust = weldsuite_trust_services::config::from_env(
        get,
        Some(weldsuite_ports::OutboundHttp(Arc::new(http))),
        environment == "production",
    )?;
    if let Some(trust) = &trust {
        tracing::info!(
            provider = trust.provider(),
            seals = trust.seals(),
            "WeldSign trust service on"
        );
    }
    let credits = |name: &str| {
        std::env::var(name)
            .ok()
            .and_then(|v| v.trim().parse::<i64>().ok())
            .filter(|n| *n >= 0)
            .unwrap_or(0)
    };
    Ok(weldsuite_sign::Eidas {
        trust,
        aes_credits: credits("SIGN_AES_CREDITS"),
        qes_credits: credits("SIGN_QES_CREDITS"),
    })
}
#[cfg(test)]
mod tests {
    use super::version;

    #[test]
    fn version_names_the_binary_and_its_version() {
        assert!(version().starts_with(&format!("weldsuite {}", super::release::version())));
    }
}
