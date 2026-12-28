//! The WeldCall call worker (TASK-400): joins `LiveKit` call rooms as a hidden
//! participant and does only media. It plays audio, collects keypresses, hears
//! what the caller says and reports events to the server over HTTP. No database, no AI, no storage
//! credentials.

mod audio;
mod config;
mod engine;
mod gather;
mod http;
mod listen;
mod livekit_impl;
mod manager;
mod media;
mod protocol;
mod reporter;
mod session;

use std::{
    sync::{
        Arc, Mutex,
        atomic::{AtomicBool, Ordering},
    },
    time::Duration,
};

use tracing::{error, info, warn};
use tracing_subscriber::EnvFilter;

use crate::{
    audio::AudioCache,
    config::Config,
    http::AppState,
    manager::Manager,
    protocol::{ResumeRequest, WorkerIdentity},
    reporter::{DEFAULT_BACKOFF, Reporter},
    session::{Deps, HttpFetcher},
};

/// How long the worker keeps answering after it turned unready.
const DRAIN: Duration = Duration::from_secs(3);

/// Decoded recordings kept (a greeting is replayed on every call).
const CACHE_ENTRIES: usize = 32;

#[tokio::main]
async fn main() {
    tracing_subscriber::fmt()
        .json()
        .with_env_filter(
            EnvFilter::try_from_default_env().unwrap_or_else(|_| EnvFilter::new("info")),
        )
        .init();

    install_crypto_provider();

    let config = match Config::from_env() {
        Ok(config) => config,
        Err(message) => {
            error!(%message, "bad configuration");
            std::process::exit(2);
        }
    };

    let client = reqwest::Client::builder()
        .connect_timeout(Duration::from_secs(5))
        .timeout(Duration::from_secs(15))
        .build()
        .unwrap_or_default();
    let identity = WorkerIdentity {
        worker_id: config.worker_id.clone(),
        worker_url: config.advertise_url.clone(),
    };
    let reporter = Reporter::new(
        client.clone(),
        &config.server_url,
        config.secret.clone(),
        identity.clone(),
        DEFAULT_BACKOFF.to_vec(),
    );
    let deps = Deps {
        connector: Arc::new(livekit_impl::LiveKitConnector),
        fetcher: Arc::new(HttpFetcher::new(client, config.secret.clone())),
        cache: Arc::new(Mutex::new(AudioCache::new(CACHE_ENTRIES))),
        sink: Arc::new(reporter.clone()),
    };
    let manager = Manager::new(deps, identity.clone());
    let ready = Arc::new(AtomicBool::new(false));

    // Tell the server we are here, with the rooms we hold (none after a
    // restart), until it answers.
    {
        let (reporter, manager, ready, identity) = (
            reporter.clone(),
            Arc::clone(&manager),
            Arc::clone(&ready),
            identity.clone(),
        );
        tokio::spawn(async move {
            let mut delay = Duration::from_millis(500);
            loop {
                let request = ResumeRequest {
                    worker_id: identity.worker_id.clone(),
                    worker_url: identity.worker_url.clone(),
                    rooms: manager.room_names(),
                };
                if reporter.resume(&request).await {
                    info!(worker_id = %identity.worker_id, "resumed with the server");
                    ready.store(true, Ordering::SeqCst);
                    return;
                }
                tokio::time::sleep(delay).await;
                delay = (delay * 2).min(Duration::from_secs(5));
            }
        });
    }

    let app = http::router(AppState {
        manager: Arc::clone(&manager),
        secret: Arc::from(config.secret.as_str()),
        ready,
    });
    let listener = match tokio::net::TcpListener::bind(config.listen).await {
        Ok(listener) => listener,
        Err(error) => {
            error!(%error, listen = %config.listen, "cannot listen");
            std::process::exit(1);
        }
    };
    if config.advertise_url.starts_with("http://127.0.0.1") {
        warn!(
            "CALL_WORKER_ADVERTISE_URL and POD_IP are unset: advertising a loopback address (local development only)"
        );
    }
    info!(listen = %config.listen, worker_id = %config.worker_id, advertise_url = %config.advertise_url, "call worker up");

    let served = axum::serve(listener, app)
        .with_graceful_shutdown(shutdown_signal(Arc::clone(&manager)))
        .await;
    if let Err(error) = served {
        error!(%error, "server failed");
    }

    info!("shutting down: leaving rooms");
    manager.shutdown(Duration::from_secs(10)).await;
    reporter.flush(Duration::from_secs(10)).await;
    info!("bye");
}

/// reqwest (built without a provider) and livekit (webpki roots) both use
/// rustls; the process picks ring. Safe to call twice.
#[allow(
    deprecated,
    reason = "ring has no post-quantum groups; the worker only talks to LiveKit and the server"
)]
pub(crate) fn install_crypto_provider() {
    let _ = rustls::crypto::ring::default_provider().install_default();
}

/// Waits for SIGTERM or Ctrl-C, flips the manager to "not accepting" (so
/// `/readyz` answers 503 at once), and keeps serving for `DRAIN` so the
/// Service notices before the listener closes.
async fn shutdown_signal(manager: Arc<Manager>) {
    let ctrl_c = async {
        let _ = tokio::signal::ctrl_c().await;
    };
    #[cfg(unix)]
    let terminate = async {
        match tokio::signal::unix::signal(tokio::signal::unix::SignalKind::terminate()) {
            Ok(mut stream) => {
                stream.recv().await;
            }
            Err(_) => std::future::pending::<()>().await,
        }
    };
    #[cfg(not(unix))]
    let terminate = std::future::pending::<()>();
    tokio::select! {
        () = ctrl_c => {},
        () = terminate => {},
    }
    manager.stop_accepting();
    info!("shutdown signal: not ready, draining");
    tokio::time::sleep(DRAIN).await;
}
