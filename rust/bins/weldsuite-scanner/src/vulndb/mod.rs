//! `merge-vulndb` (`weldsuite-scanner vulndb serve|refresh|export|import`):
//! the mirror of OSV, EPSS, KEV and EUVD in the cluster, and OSV-Scanner's
//! offline match (ADR MERGE-008; protocol in `weldsuite_merge_scan::vulndb`).
//!
//! - `serve`: HTTP on `MERGE_VULNDB_LISTEN` (8080) with `/v1/health`,
//!   `/v1/status`, `/v1/match` and `POST /v1/import`, refreshing in-process
//!   every `MERGE_VULNDB_REFRESH_INTERVAL_SECONDS` unless
//!   `MERGE_VULNDB_REFRESH=false`.
//! - `refresh`: one refresh, then exit (a `CronJob`, or the connected side of
//!   an air-gapped install).
//! - `export <file>`: the live snapshot as a bundle.
//! - `import <file>`: a bundle into the data directory.
//!
//! Settings are in `config.rs`, the snapshot layout in `store.rs`, the
//! bundle format in `bundle.rs`, the licence bundle in `licences.rs`.

mod bundle;
mod config;
mod cvss;
mod cvss4_table;
mod enrich;
mod licences;
mod matcher;
mod osv;
mod refresh;
mod server;
mod state;
mod store;
mod util;

use std::path::PathBuf;
use std::process::ExitCode;
use std::sync::Arc;

use tracing_subscriber::EnvFilter;

use config::Config;
use state::Shared;

fn usage() -> ExitCode {
    eprintln!("usage: weldsuite-scanner vulndb serve | refresh | export <file> | import <file>");
    ExitCode::from(2)
}

fn init_logging() {
    let filter = EnvFilter::try_from_default_env().unwrap_or_else(|_| EnvFilter::new("info"));
    let _ = tracing_subscriber::fmt()
        .with_env_filter(filter)
        .with_writer(std::io::stderr)
        .try_init();
}

pub(crate) async fn run(args: &[String]) -> ExitCode {
    init_logging();
    let Some(command) = args.first() else {
        return usage();
    };
    let shared = match Config::from_env().and_then(Shared::open) {
        Ok(shared) => shared,
        Err(error) => {
            eprintln!("vulndb: {error}");
            return ExitCode::FAILURE;
        }
    };
    let result = match command.as_str() {
        "serve" => serve(shared).await,
        "refresh" => run_refresh(&shared).await,
        "export" => match args.get(1) {
            Some(file) => export(&shared, PathBuf::from(file)).await,
            None => return usage(),
        },
        "import" => match args.get(1) {
            Some(file) => import(&shared, PathBuf::from(file)).await,
            None => return usage(),
        },
        _ => return usage(),
    };
    match result {
        Ok(()) => ExitCode::SUCCESS,
        Err(error) => {
            eprintln!("vulndb {command}: {error}");
            ExitCode::FAILURE
        }
    }
}

async fn shutdown() {
    let ctrl_c = async {
        let _ = tokio::signal::ctrl_c().await;
    };
    #[cfg(unix)]
    {
        let terminate = async {
            if let Ok(mut signal) =
                tokio::signal::unix::signal(tokio::signal::unix::SignalKind::terminate())
            {
                signal.recv().await;
            } else {
                std::future::pending::<()>().await;
            }
        };
        tokio::select! {
            () = ctrl_c => {}
            () = terminate => {}
        }
    }
    #[cfg(not(unix))]
    ctrl_c.await;
}

async fn serve(shared: Arc<Shared>) -> Result<(), String> {
    let listener = tokio::net::TcpListener::bind(shared.cfg.listen)
        .await
        .map_err(|e| format!("listen on {}: {e}", shared.cfg.listen))?;
    tracing::info!(
        listen = %shared.cfg.listen,
        data_dir = %shared.cfg.data_dir.display(),
        version = shared.current().as_ref().map(|s| s.version().to_owned()).unwrap_or_default(),
        refresh = shared.cfg.refresh,
        authenticated = shared.cfg.token.is_some(),
        "merge-vulndb is up"
    );
    if shared.cfg.refresh {
        tokio::spawn(refresh::run_loop(Arc::clone(&shared)));
    } else {
        tracing::info!("refresh is off: the database comes from imports");
    }
    axum::serve(listener, server::router(shared))
        .with_graceful_shutdown(shutdown())
        .await
        .map_err(|e| e.to_string())
}

async fn run_refresh(shared: &Shared) -> Result<(), String> {
    match refresh::refresh(shared).await? {
        refresh::Outcome::Unchanged => println!("nothing changed"),
        refresh::Outcome::Switched(version) => println!("snapshot {version} is live"),
    }
    Ok(())
}

async fn export(shared: &Shared, file: PathBuf) -> Result<(), String> {
    let snapshot = shared
        .current()
        .ok_or("there is no snapshot to export yet: run `vulndb refresh` first")?;
    let version = snapshot.version().to_owned();
    let target = file.clone();
    tokio::task::spawn_blocking(move || bundle::export(&snapshot, &target))
        .await
        .map_err(|e| e.to_string())??;
    println!("wrote snapshot {version} to {}", file.display());
    Ok(())
}

async fn import(shared: &Shared, file: PathBuf) -> Result<(), String> {
    match server::import_file(shared, &file).await {
        Ok(version) => {
            println!("snapshot {version} is live");
            Ok(())
        }
        Err(server::ImportError::Invalid(error) | server::ImportError::Failed(error)) => Err(error),
    }
}
