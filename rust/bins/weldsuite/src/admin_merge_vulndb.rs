//! `weldsuite admin merge-vulndb …`: staff work on WeldMerge security
//! scanning's vulnerability mirror (ADR MERGE-008). Run in a server pod, which
//! reaches the cluster's `merge-vulndb` Service:
//!
//! ```text
//! kubectl -n weldsuite exec deploy/weldsuite -- weldsuite admin merge-vulndb status
//! kubectl -n weldsuite exec -i deploy/weldsuite -- weldsuite admin merge-vulndb import /tmp/vulndb.bundle
//! ```
//!
//! - `status` prints `GET <MERGE_VULNDB_URL>/v1/status`: the live snapshot,
//!   its age and each source's last fetch.
//! - `import <file>` streams an air-gapped bundle (`weldsuite-scanner vulndb
//!   export` on a connected machine) to `POST <MERGE_VULNDB_URL>/v1/import`
//!   with `MERGE_VULNDB_TOKEN`, never holding the bundle in memory.
//!
//! The mirror carries no customer data and has no audit trail of its own, so
//! these commands don't need the master database or `--as`.

use std::fmt::Write as _;
use std::process::ExitCode;
use std::time::Duration;

use time::OffsetDateTime;
use time::format_description::well_known::Rfc3339;
use weldsuite_merge_scan::vulndb::{Status, routes};
use weldsuite_ports::{BoxFuture, DynOutboundHttp, HttpBodyStream, HttpRequest, PortError};

pub(crate) const USAGE: &str = "\
usage: weldsuite admin merge-vulndb status [--json]
       weldsuite admin merge-vulndb import <file>

WeldMerge security scanning's vulnerability mirror (merge-vulndb), reached
at MERGE_VULNDB_URL (with MERGE_VULNDB_TOKEN as the bearer, when set).

  status         the live snapshot, how old it is and each source's last fetch
  import <file>  loads an air-gapped bundle (weldsuite-scanner vulndb export,
                 on a connected machine), streamed to /v1/import

Exit status: 0 done, 1 failed, 2 bad arguments, 78 when MERGE_VULNDB_URL is
missing.";

/// How long a bundle may take to stream in (a few hundred MB).
const IMPORT_TIMEOUT: Duration = Duration::from_hours(1);
const STATUS_TIMEOUT: Duration = Duration::from_secs(30);

fn env(name: &str) -> Option<String> {
    std::env::var(name)
        .ok()
        .map(|value| value.trim().to_owned())
        .filter(|value| !value.is_empty())
}

#[derive(Debug, PartialEq, Eq)]
enum Command {
    Status { json: bool },
    Import { file: String },
    Help,
}

fn parse(args: &[String]) -> Result<Command, String> {
    let mut json = false;
    let mut words = Vec::new();
    for arg in args {
        match arg.as_str() {
            "--json" => json = true,
            "-h" | "--help" | "help" => return Ok(Command::Help),
            flag if flag.starts_with('-') => return Err(format!("{flag} doesn't apply here")),
            word => words.push(word.to_owned()),
        }
    }
    match words.as_slice() {
        [action] if action == "status" => Ok(Command::Status { json }),
        [action, file] if action == "import" && !json => Ok(Command::Import { file: file.clone() }),
        [action] if action == "import" => Err("import needs the bundle's file".to_owned()),
        [action, ..] if action == "status" || action == "import" => {
            Err("too many arguments".to_owned())
        }
        [action, ..] => Err(format!("unknown action {action}")),
        [] => Err("name an action: status or import".to_owned()),
    }
}

pub(crate) fn run(args: &[String]) -> ExitCode {
    let command = match parse(args) {
        Ok(Command::Help) => {
            println!("{USAGE}");
            return ExitCode::SUCCESS;
        }
        Ok(command) => command,
        Err(problem) => {
            eprintln!("{problem}\n\n{USAGE}");
            return ExitCode::from(2);
        }
    };
    let Some(url) = env("MERGE_VULNDB_URL") else {
        eprintln!("MERGE_VULNDB_URL is required (http://merge-vulndb.<namespace>.svc:8080)");
        return ExitCode::from(78); // EX_CONFIG
    };
    let url = url.trim_end_matches('/').to_owned();
    let token = env("MERGE_VULNDB_TOKEN");
    let runtime = match tokio::runtime::Builder::new_current_thread()
        .enable_all()
        .build()
    {
        Ok(runtime) => runtime,
        Err(error) => {
            eprintln!("cannot start the async runtime: {error}");
            return ExitCode::FAILURE;
        }
    };
    let result = runtime.block_on(async {
        match command {
            Command::Status { json } => status(&url, token.as_deref(), json).await,
            Command::Import { file } => import(&url, token.as_deref(), &file).await,
            Command::Help => Ok(String::new()),
        }
    });
    match result {
        Ok(output) => {
            print!("{output}");
            ExitCode::SUCCESS
        }
        Err(problem) => {
            eprintln!("{problem}");
            ExitCode::FAILURE
        }
    }
}

fn request(method: &str, url: &str, path: &str, token: Option<&str>) -> HttpRequest {
    let request =
        HttpRequest::empty(method, format!("{url}{path}")).header("Accept", "application/json");
    match token {
        Some(token) => request.header("Authorization", format!("Bearer {token}")),
        None => request,
    }
}

/// `GET /v1/status`, parsed.
pub(crate) async fn fetch_status(
    http: &weldsuite_ports::OutboundHttp,
    url: &str,
    token: Option<&str>,
) -> Result<Status, String> {
    let answer = http
        .send(request("GET", url, routes::STATUS, token))
        .await
        .map_err(|error| format!("merge-vulndb at {url} is unreachable: {error}"))?;
    if !answer.ok() {
        return Err(format!(
            "merge-vulndb answered {}: {}",
            answer.status,
            answer.text().chars().take(300).collect::<String>()
        ));
    }
    serde_json::from_slice(&answer.body)
        .map_err(|error| format!("merge-vulndb's status is not what this release reads: {error}"))
}

/// How old a snapshot's `refreshedAt` is.
pub(crate) fn age(refreshed_at: &str, now: OffsetDateTime) -> Option<time::Duration> {
    OffsetDateTime::parse(refreshed_at, &Rfc3339)
        .ok()
        .map(|at| now - at)
}

pub(crate) fn describe_age(age: time::Duration) -> String {
    if age.whole_hours() >= 48 {
        format!("{} days", age.whole_days())
    } else if age.whole_minutes() >= 120 {
        format!("{} hours", age.whole_hours())
    } else {
        format!("{} minutes", age.whole_minutes().max(0))
    }
}

async fn status(url: &str, token: Option<&str>, json: bool) -> Result<String, String> {
    let http = weldsuite_adapters_oss::ReqwestOutbound::new(STATUS_TIMEOUT)
        .map_err(|error| error.to_string())?;
    let http = weldsuite_ports::OutboundHttp(std::sync::Arc::new(http));
    let status = fetch_status(&http, url, token).await?;
    if json {
        return serde_json::to_string_pretty(&status)
            .map(|text| format!("{text}\n"))
            .map_err(|error| error.to_string());
    }
    Ok(describe(&status, OffsetDateTime::now_utc()))
}

fn describe(status: &Status, now: OffsetDateTime) -> String {
    let mut out = String::new();
    match &status.version {
        Some(version) => {
            let _ = writeln!(out, "snapshot   {version}");
            let when = status.refreshed_at.as_deref().map_or_else(
                || "unknown".to_owned(),
                |at| {
                    age(at, now).map_or_else(
                        || at.to_owned(),
                        |age| format!("{at} ({} ago)", describe_age(age)),
                    )
                },
            );
            let _ = writeln!(out, "refreshed  {when}");
        }
        None => {
            let _ = writeln!(
                out,
                "snapshot   none yet: no refresh or import has finished"
            );
        }
    }
    if let Some(bundle) = &status.licence_bundle {
        let _ = writeln!(out, "licences   {bundle}");
    }
    for source in &status.sources {
        let state = if source.ok { "ok" } else { "FAILED" };
        let fetched = source.fetched_at.as_deref().unwrap_or("never");
        let _ = write!(
            out,
            "  {state:<6} {:<16} {fetched}  {} bytes",
            source.name, source.bytes
        );
        if let Some(error) = &source.error {
            let _ = write!(out, "  ({error})");
        }
        out.push('\n');
    }
    out
}

/// A file read in chunks.
struct FileBody {
    file: tokio::fs::File,
}

impl HttpBodyStream for FileBody {
    fn next_chunk(&mut self) -> BoxFuture<'_, Result<Option<Vec<u8>>, PortError>> {
        use tokio::io::AsyncReadExt;
        Box::pin(async move {
            let mut buffer = vec![0u8; 1024 * 1024];
            let read = self
                .file
                .read(&mut buffer)
                .await
                .map_err(PortError::backend)?;
            buffer.truncate(read);
            Ok((read > 0).then_some(buffer))
        })
    }
}

async fn import(url: &str, token: Option<&str>, file: &str) -> Result<String, String> {
    let handle = tokio::fs::File::open(file)
        .await
        .map_err(|error| format!("{file}: {error}"))?;
    let length = handle
        .metadata()
        .await
        .map_err(|error| format!("{file}: {error}"))?
        .len();
    let http = weldsuite_adapters_oss::ReqwestOutbound::without_redirects(IMPORT_TIMEOUT)
        .map_err(|error| error.to_string())?;
    let answer = http
        .send_body_stream(
            request("POST", url, routes::IMPORT, token)
                .header("Content-Type", "application/octet-stream"),
            Box::new(FileBody { file: handle }),
            Some(length),
        )
        .await
        .map_err(|error| format!("merge-vulndb at {url} is unreachable: {error}"))?;
    if !answer.ok() {
        return Err(format!(
            "merge-vulndb refused the import ({}): {}",
            answer.status,
            answer.text().chars().take(300).collect::<String>()
        ));
    }
    Ok(format!("imported {file} ({length} bytes)\n"))
}

#[cfg(test)]
mod tests {
    use weldsuite_merge_scan::vulndb::SourceStatus;

    use super::*;

    fn words(args: &[&str]) -> Vec<String> {
        args.iter().map(|arg| (*arg).to_owned()).collect()
    }

    #[test]
    fn parses_the_commands() {
        assert_eq!(
            parse(&words(&["status"])),
            Ok(Command::Status { json: false })
        );
        assert_eq!(
            parse(&words(&["status", "--json"])),
            Ok(Command::Status { json: true })
        );
        assert_eq!(
            parse(&words(&["import", "/tmp/b"])),
            Ok(Command::Import {
                file: "/tmp/b".to_owned()
            })
        );
        assert_eq!(parse(&words(&["--help"])), Ok(Command::Help));
        assert!(parse(&words(&["import"])).is_err());
        assert!(parse(&words(&["import", "a", "b"])).is_err());
        assert!(parse(&words(&["export"])).is_err());
        assert!(parse(&words(&[])).is_err());
        assert!(parse(&words(&["status", "--as", "x"])).is_err());
    }

    #[test]
    fn describes_the_snapshot_and_its_age() {
        let now = OffsetDateTime::from_unix_timestamp(1_800_000_000).expect("time");
        let status = Status {
            version: Some("2026-12-05T08:00:00Z".to_owned()),
            refreshed_at: Some("2027-01-15T06:00:00Z".to_owned()),
            sources: vec![
                SourceStatus {
                    name: "osv:npm".to_owned(),
                    fetched_at: Some("2027-01-15T06:00:00Z".to_owned()),
                    bytes: 123,
                    ok: true,
                    error: None,
                },
                SourceStatus {
                    name: "epss".to_owned(),
                    fetched_at: None,
                    bytes: 0,
                    ok: false,
                    error: Some("timeout".to_owned()),
                },
            ],
            licence_bundle: None,
        };
        let text = describe(&status, now);
        assert!(text.contains("(2 hours ago)"), "{text}");
        assert!(text.contains("FAILED"), "{text}");
        assert!(text.contains("(timeout)"), "{text}");
        let empty = Status {
            version: None,
            refreshed_at: None,
            sources: Vec::new(),
            licence_bundle: None,
        };
        assert!(describe(&empty, now).contains("none yet"));
        assert_eq!(describe_age(time::Duration::minutes(5)), "5 minutes");
        assert_eq!(describe_age(time::Duration::hours(30)), "30 hours");
        assert_eq!(describe_age(time::Duration::hours(72)), "3 days");
    }
}
