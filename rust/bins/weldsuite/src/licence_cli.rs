//! `weldsuite licence`: the install's licence (ADR OPS-028), in the
//! `weldsuite admin` pattern (ADR SEC-014): run in a server pod, a change
//! names the person acting (`--as`, an active non-viewer row of master
//! `admin_users`) and a reason, and is recorded in `admin_audit_events`. The
//! rules and the writes are `weldsuite_staff_domain::licence`, which the
//! admin console's page reaches through `/internal/licence`; this file only
//! parses arguments and prints.

use std::fmt::Write as _;
use std::io::Read as _;
use std::process::ExitCode;

use time::OffsetDateTime;
use weldsuite_db::install_licence::{ENV, InstallLicence};
use weldsuite_db::{LicenceSource, master_pool};
use weldsuite_licence::{Keyring, Modules, State, format_time};
use weldsuite_staff_domain::licence::{self, LicenceChange, LicenceView};

pub(crate) const USAGE: &str = "\
usage: weldsuite licence <show|apply|remove> [options]

The install's licence (ADR OPS-028). Without one WeldSuite runs as the
community edition: every module, any number of users. A licence, an
offline Ed25519-signed wsl1 token, adds the contract's seats, modules,
support tier and LTS entitlement, enforced for this install. It keeps
working for 30 days after it expires; then the install is read-only.

Run it in a server pod, which has the database settings:

  kubectl -n weldsuite exec deploy/weldsuite -- weldsuite licence show

  show [--json]
        the licence in force, where it comes from, its state and the seats
        in use
  apply <token> | --file <path> --reason <text> [--dry-run]
        checks the token and stores it (master system_settings,
        install.licence); running servers pick it up within a minute.
        --file - reads the token from standard input
  remove --reason <text> [--dry-run]
        removes the stored licence: the install runs as the community
        edition

With WELDSUITE_LICENCE set (from a Secret, chart value
licence.existingSecret) that token is the licence in force, a stored one is
ignored, and apply and remove are refused: change the Secret instead.

options:
  --as <email>      who is acting (or WELDSUITE_ACTOR): an active, non-viewer
                    row of admin_users
  --reason <text>   why, at least 3 characters
  --file <path>     read the token from a file; - is standard input
  --dry-run         check the change and show it; write nothing
  --json            print JSON
  -h, --help        print this message

environment: DATABASE_URL_MASTER, WELDSUITE_LICENCE.

Exit status: 0 done, 1 refused or failed, 2 bad arguments, 78 when
DATABASE_URL_MASTER is missing.";

#[derive(Debug, Clone, PartialEq, Eq)]
enum Command {
    Show,
    Apply { token: TokenSource },
    Remove,
}

/// Where `apply` reads the token.
#[derive(Debug, Clone, PartialEq, Eq)]
enum TokenSource {
    Argument(String),
    File(String),
    Stdin,
}

#[derive(Debug, Clone, PartialEq, Eq)]
struct Options {
    command: Command,
    actor: Option<String>,
    reason: String,
    dry_run: bool,
    json: bool,
}

#[derive(Debug, PartialEq, Eq)]
enum Parsed {
    Run(Options),
    Help,
}

const VALUE_FLAGS: [&str; 3] = ["--as", "--reason", "--file"];

/// The words after `licence`. `actor_env` is `WELDSUITE_ACTOR`.
fn parse(args: &[String], actor_env: Option<String>) -> Result<Parsed, String> {
    let mut words = Vec::new();
    let mut flags: Vec<(String, String)> = Vec::new();
    let mut dry_run = false;
    let mut json = false;
    let mut args = args.iter();
    while let Some(arg) = args.next() {
        let (name, inline) = match arg.split_once('=') {
            Some((name, value)) if name.starts_with("--") => (name, Some(value.to_owned())),
            _ => (arg.as_str(), None),
        };
        match name {
            "-h" | "--help" => return Ok(Parsed::Help),
            "--dry-run" => dry_run = true,
            "--json" => json = true,
            flag if VALUE_FLAGS.contains(&flag) => {
                let value = match inline {
                    Some(value) => value,
                    None => args
                        .next()
                        .filter(|v| *v == "-" || !v.starts_with('-'))
                        .cloned()
                        .ok_or_else(|| format!("{flag} needs a value"))?,
                };
                if flags.iter().any(|(f, _)| f == flag) {
                    return Err(format!("{flag} is given twice"));
                }
                flags.push((flag.to_owned(), value));
            }
            other if other.starts_with('-') => return Err(format!("unknown option {other}")),
            word => words.push(word.to_owned()),
        }
    }
    let mut take = |flag: &str| {
        flags
            .iter()
            .position(|(f, _)| f == flag)
            .map(|index| flags.remove(index).1)
    };
    let actor = take("--as").or(actor_env).filter(|a| !a.trim().is_empty());
    let reason = take("--reason").unwrap_or_default();
    let command = match words.first().map(String::as_str) {
        Some("show") => Command::Show,
        Some("apply") => {
            let token = match (words.get(1), take("--file")) {
                (Some(_), Some(_)) => {
                    return Err("give the token or --file, not both".to_owned());
                }
                (Some(token), None) => TokenSource::Argument(token.clone()),
                (None, Some(path)) if path == "-" => TokenSource::Stdin,
                (None, Some(path)) => TokenSource::File(path),
                (None, None) => {
                    return Err(
                        "apply needs the token: weldsuite licence apply <token> or --file <path>"
                            .to_owned(),
                    );
                }
            };
            Command::Apply { token }
        }
        Some("remove") => Command::Remove,
        Some(other) => return Err(format!("unknown action {other}")),
        None => return Err("name an action: show, apply or remove".to_owned()),
    };
    if let Some((flag, _)) = flags.first() {
        return Err(format!("{flag} doesn't apply here"));
    }
    let positionals = if matches!(
        command,
        Command::Apply {
            token: TokenSource::Argument(_)
        }
    ) {
        2
    } else {
        1
    };
    if let Some(extra) = words.get(positionals) {
        return Err(format!("unexpected argument {extra}"));
    }
    Ok(Parsed::Run(Options {
        command,
        actor,
        reason,
        dry_run,
        json,
    }))
}

fn env(name: &str) -> Option<String> {
    std::env::var(name)
        .ok()
        .map(|value| value.trim().to_owned())
        .filter(|value| !value.is_empty())
}

/// The token `apply` was given.
fn read_token(source: &TokenSource) -> Result<String, String> {
    let token = match source {
        TokenSource::Argument(token) => token.clone(),
        TokenSource::File(path) => {
            std::fs::read_to_string(path).map_err(|error| format!("cannot read {path}: {error}"))?
        }
        TokenSource::Stdin => {
            let mut token = String::new();
            std::io::stdin()
                .read_to_string(&mut token)
                .map_err(|error| format!("cannot read standard input: {error}"))?;
            token
        }
    };
    Ok(token.trim().to_owned())
}

pub(crate) fn run(args: &[String]) -> ExitCode {
    let options = match parse(args, env("WELDSUITE_ACTOR")) {
        Ok(Parsed::Run(options)) => options,
        Ok(Parsed::Help) => {
            println!("{USAGE}");
            return ExitCode::SUCCESS;
        }
        Err(problem) => {
            eprintln!("{problem}\n\nweldsuite licence --help shows the commands.");
            return ExitCode::from(2);
        }
    };
    if options.command != Command::Show && options.actor.is_none() {
        eprintln!("A change needs the person acting: --as <email> (or WELDSUITE_ACTOR).");
        return ExitCode::from(2);
    }
    let token = match &options.command {
        Command::Apply { token } => match read_token(token) {
            Ok(token) => Some(token),
            Err(problem) => {
                eprintln!("{problem}");
                return ExitCode::from(2);
            }
        },
        Command::Show | Command::Remove => None,
    };
    let Some(master_url) = env("DATABASE_URL_MASTER").or_else(|| env("MASTER_DATABASE_URL")) else {
        eprintln!("DATABASE_URL_MASTER is required");
        return ExitCode::from(78); // EX_CONFIG
    };
    let now = OffsetDateTime::now_utc();
    let install = match InstallLicence::new(env(ENV).as_deref(), Keyring::release(), now) {
        Ok(install) => install,
        Err(error) => {
            eprintln!("{error}");
            if let Some(claims) = env(ENV)
                .as_deref()
                .and_then(|token| weldsuite_licence::decode_unverified(token).ok())
            {
                eprintln!(
                    "It claims to be {} for {}, signed by key {:?}.",
                    claims.id, claims.customer, claims.kid
                );
            }
            return ExitCode::FAILURE;
        }
    };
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
    let master = match master_pool(&master_url, 2) {
        Ok(master) => master,
        Err(error) => {
            eprintln!("DATABASE_URL_MASTER: {error}");
            return ExitCode::from(78);
        }
    };
    let actor = options.actor.as_deref().unwrap_or_default();
    let outcome = runtime.block_on(async {
        match &options.command {
            Command::Show => licence::view(&master, &install, now)
                .await
                .map(|view| show(&view, &install, options.json))
                .map_err(|error| error.to_string()),
            Command::Apply { .. } => licence::apply(
                &master,
                &install,
                actor,
                token.as_deref().unwrap_or_default(),
                &options.reason,
                options.dry_run,
                now,
            )
            .await
            .map(|change| changed(&change, true, options.json, now))
            .map_err(|error| error.to_string()),
            Command::Remove => {
                licence::remove(&master, &install, actor, &options.reason, options.dry_run)
                    .await
                    .map(|change| changed(&change, false, options.json, now))
                    .map_err(|error| error.to_string())
            }
        }
    });
    match outcome {
        Ok(output) => {
            print!("{output}");
            ExitCode::SUCCESS
        }
        Err(message) => {
            eprintln!("{message}");
            ExitCode::FAILURE
        }
    }
}

fn pretty(value: &serde_json::Value) -> String {
    let mut text = serde_json::to_string_pretty(value).unwrap_or_default();
    text.push('\n');
    text
}

/// One line for the state: `valid (expires in 12 days)`.
pub(crate) fn state_line(view: &LicenceView) -> String {
    match (view.state, view.days_left) {
        (State::Community, _) => {
            "community (no licence: every module, any number of users)".to_owned()
        }
        (State::Valid, Some(days)) => format!("valid (expires in {})", days_text(days)),
        (State::Grace, Some(days)) => format!(
            "grace (expired; read-only in {} unless renewed)",
            days_text(days)
        ),
        (State::Expired, _) => "expired (the install is read-only)".to_owned(),
        (state, _) => state.as_str().to_owned(),
    }
}

fn days_text(days: u32) -> String {
    if days == 1 {
        "1 day".to_owned()
    } else {
        format!("{days} days")
    }
}

/// `licence show`.
fn show(view: &LicenceView, install: &InstallLicence, json: bool) -> String {
    if json {
        let mut body = view.to_json();
        body["trustedKeys"] = serde_json::json!(install.keyring().ids().collect::<Vec<_>>());
        return pretty(&body);
    }
    let mut out = String::new();
    let _ = writeln!(out, "State:         {}", state_line(view));
    let source = match view.source {
        LicenceSource::None => "none".to_owned(),
        LicenceSource::Environment => format!("{ENV} (a Secret)"),
        LicenceSource::Database => match (&view.updated_at, &view.updated_by) {
            (Some(at), Some(by)) => format!("stored, applied {} by {by}", format_time(*at)),
            (Some(at), None) => format!("stored, applied {}", format_time(*at)),
            _ => "stored".to_owned(),
        },
    };
    let _ = writeln!(out, "Source:        {source}");
    match &view.licence {
        None => {
            let _ = writeln!(out, "Seats in use:  {}", view.seats_used);
        }
        Some(licence) => {
            let _ = writeln!(
                out,
                "Licence:       {} for {} ({} edition, key {})",
                licence.id, licence.customer, licence.edition, licence.kid
            );
            let seats = licence
                .seats
                .map_or_else(|| "unlimited".to_owned(), |seats| seats.to_string());
            let _ = writeln!(out, "Seats in use:  {} of {seats}", view.seats_used);
            let modules = match &licence.modules {
                Modules::All => "every module".to_owned(),
                Modules::Only(apps) => apps.join(", "),
            };
            let _ = writeln!(out, "Modules:       {modules}");
            let _ = writeln!(
                out,
                "Support:       {}; LTS: {}",
                licence.support,
                if licence.lts { "yes" } else { "no" }
            );
            let _ = writeln!(
                out,
                "Valid:         {} to {}",
                format_time(licence.not_before),
                format_time(licence.expires)
            );
            let _ = writeln!(
                out,
                "Read-only:     from {}",
                format_time(licence.read_only_at())
            );
        }
    }
    let keys: Vec<&str> = install.keyring().ids().collect();
    let _ = writeln!(
        out,
        "Trusted keys:  {}",
        if keys.is_empty() {
            "none (this build accepts no licence yet)".to_owned()
        } else {
            keys.join(", ")
        }
    );
    out
}

/// What `apply` or `remove` did.
fn changed(change: &LicenceChange, applying: bool, json: bool, now: OffsetDateTime) -> String {
    if json {
        return pretty(&serde_json::json!({
            "applied": change.applied,
            "licence": change.licence.as_ref().map(licence::licence_json),
            "state": State::of(change.licence.as_ref(), now).as_str(),
            "previousLicenceId": change.previous,
        }));
    }
    match (&change.licence, applying, change.applied) {
        (Some(licence), true, applied) => {
            let verb = if applied { "Applied" } else { "Would apply" };
            let mut out = format!(
                "{verb} {} for {} ({}, until {})",
                licence.id,
                licence.customer,
                State::of(Some(licence), now),
                format_time(licence.expires)
            );
            if let Some(previous) = &change.previous {
                let _ = write!(out, ", replacing {previous}");
            }
            out.push_str(".\n");
            if applied {
                out.push_str("Running servers pick it up within a minute.\n");
            }
            out
        }
        (_, _, false) if change.previous.is_none() => {
            "No licence is stored: the install already runs as the community edition.\n".to_owned()
        }
        (_, _, false) => format!(
            "Would remove {}: the install would run as the community edition.\n",
            change.previous.as_deref().unwrap_or("the stored licence")
        ),
        (_, _, true) => format!(
            "Removed {}: the install runs as the community edition within a minute.\n",
            change.previous.as_deref().unwrap_or("the stored licence")
        ),
    }
}

#[cfg(test)]
mod tests {
    use time::macros::datetime;
    use weldsuite_db::LicenceSnapshot;
    use weldsuite_licence::testing;

    use super::*;

    fn args(words: &[&str]) -> Vec<String> {
        words.iter().map(|w| (*w).to_owned()).collect()
    }

    fn run(words: &[&str]) -> Result<Options, String> {
        match parse(&args(words), None)? {
            Parsed::Run(options) => Ok(options),
            Parsed::Help => Err("help".to_owned()),
        }
    }

    #[test]
    fn parses_the_actions() {
        assert_eq!(run(&["show"]).map(|o| o.command), Ok(Command::Show));
        let apply = run(&[
            "apply",
            "wsl1.a.b",
            "--as",
            "ops@example.eu",
            "--reason",
            "renewal",
        ])
        .expect("apply");
        assert_eq!(
            apply.command,
            Command::Apply {
                token: TokenSource::Argument("wsl1.a.b".to_owned())
            }
        );
        assert_eq!(apply.actor.as_deref(), Some("ops@example.eu"));
        assert_eq!(apply.reason, "renewal");
        assert_eq!(
            run(&["apply", "--file", "-", "--reason=x y z"]).map(|o| o.command),
            Ok(Command::Apply {
                token: TokenSource::Stdin
            })
        );
        assert_eq!(
            run(&["apply", "--file", "/tmp/licence.txt"]).map(|o| o.command),
            Ok(Command::Apply {
                token: TokenSource::File("/tmp/licence.txt".to_owned())
            })
        );
        let remove = run(&["remove", "--reason", "contract ended", "--dry-run"]).expect("remove");
        assert_eq!(remove.command, Command::Remove);
        assert!(remove.dry_run);
        assert_eq!(parse(&args(&["--help"]), None), Ok(Parsed::Help));
        // WELDSUITE_ACTOR stands in for --as.
        let Ok(Parsed::Run(from_env)) =
            parse(&args(&["remove"]), Some("ops@example.eu".to_owned()))
        else {
            panic!("parsed");
        };
        assert_eq!(from_env.actor.as_deref(), Some("ops@example.eu"));
    }

    #[test]
    fn refuses_bad_arguments() {
        assert!(run(&[]).is_err());
        assert!(run(&["renew"]).is_err());
        assert!(run(&["apply"]).is_err());
        assert!(run(&["apply", "wsl1.a.b", "--file", "x"]).is_err());
        assert!(run(&["show", "extra"]).is_err());
        assert!(run(&["apply", "a", "b"]).is_err());
        assert!(run(&["show", "--file", "x"]).is_err());
        assert!(run(&["show", "--bogus"]).is_err());
        assert!(run(&["remove", "--reason"]).is_err());
    }

    #[test]
    fn show_prints_the_state() {
        let now = datetime!(2026-12-22 00:00 UTC);
        let install = InstallLicence::off();
        let community = show(
            &LicenceView::of(&LicenceSnapshot::community(), 4, now),
            &install,
            false,
        );
        assert!(community.contains("State:         community"));
        assert!(community.contains("Seats in use:  4"));
        assert!(community.contains("Trusted keys:  none"));

        let snapshot = LicenceSnapshot {
            source: LicenceSource::Database,
            licence: Some(testing::licence(datetime!(2027-01-01 00:00 UTC))),
            updated_at: Some(datetime!(2026-12-01 09:30 UTC)),
            updated_by: Some("ops@example.eu".to_owned()),
        };
        let valid = show(&LicenceView::of(&snapshot, 17, now), &install, false);
        assert!(valid.contains("State:         valid (expires in 10 days)"));
        assert!(valid.contains("applied 2026-12-01T09:30:00Z by ops@example.eu"));
        assert!(valid.contains("Seats in use:  17 of 25"));
        assert!(valid.contains("Modules:       weldcrm, welddesk"));
        assert!(valid.contains("Read-only:     from 2027-01-31T00:00:00Z"));

        let grace = LicenceView::of(&snapshot, 17, datetime!(2027-01-30 00:00 UTC));
        assert_eq!(
            state_line(&grace),
            "grace (expired; read-only in 1 day unless renewed)"
        );
        let json = show(&LicenceView::of(&snapshot, 17, now), &install, true);
        assert!(json.contains("\"trustedKeys\": []"));
    }

    #[test]
    fn changes_say_what_happened() {
        let now = datetime!(2026-12-22 00:00 UTC);
        let licence = testing::licence(datetime!(2027-01-01 00:00 UTC));
        let applied = changed(
            &LicenceChange {
                licence: Some(licence),
                previous: Some("lic_old".to_owned()),
                applied: true,
            },
            true,
            false,
            now,
        );
        assert!(applied.starts_with(
            "Applied lic_test for Acme B.V. (valid, until 2027-01-01T00:00:00Z), replacing lic_old."
        ));
        let nothing = changed(
            &LicenceChange {
                licence: None,
                previous: None,
                applied: false,
            },
            false,
            false,
            now,
        );
        assert!(nothing.starts_with("No licence is stored"));
    }
}
