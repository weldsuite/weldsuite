//! `weldsuite-scanner`: WeldMerge security scanning's image (ADRs MERGE-007
//! to MERGE-009; plan `weldsuite-documentation/plans/weldmerge-security-scanning.md`).
//!
//! - `weldsuite-scanner agent`: a scanner pod's agent (the pod's entrypoint),
//!   speaking [`weldsuite_merge_scan::routes`]: a streamed snapshot in, the
//!   diff stubs, one scan, the results out. No egress, no credentials.
//! - `weldsuite-scanner scan <dir> <request.json>`: `weldsuite-scan`, the
//!   runner the agent starts (SCALIBR, Betterleaks, Opengrep, Trivy config),
//!   writing one [`weldsuite_merge_scan::PodResults`] to stdout.
//! - `weldsuite-scanner vulndb serve|refresh|export|import`: `merge-vulndb`,
//!   the mirrored OSV, EPSS, KEV and EUVD data and OSV-Scanner's offline
//!   match ([`weldsuite_merge_scan::vulndb`]).
//! - `weldsuite-scanner validate <results.json> <request.json>`: checks a
//!   results document the way the server does.
//! - `weldsuite-scanner version`: the image's tool and rule-pack versions.

mod agent;
mod scan;
mod vulndb;

use std::process::ExitCode;

fn usage() -> ExitCode {
    eprintln!(
        "usage: weldsuite-scanner agent | scan <dir> <request.json> | vulndb serve|refresh|export <file>|import <file> | validate <results.json> <request.json> | version"
    );
    ExitCode::from(2)
}

fn main() -> ExitCode {
    let args: Vec<String> = std::env::args().skip(1).collect();
    let Some(command) = args.first() else {
        return usage();
    };
    let rest = &args[1..];
    let runtime = match tokio::runtime::Builder::new_multi_thread()
        .enable_all()
        .build()
    {
        Ok(runtime) => runtime,
        Err(error) => {
            eprintln!("weldsuite-scanner: {error}");
            return ExitCode::FAILURE;
        }
    };
    match command.as_str() {
        "agent" => runtime.block_on(agent::run(rest)),
        "scan" => runtime.block_on(scan::run(rest)),
        "vulndb" => runtime.block_on(vulndb::run(rest)),
        "validate" => scan::validate(rest),
        "version" => {
            println!("{}", scan::versions());
            ExitCode::SUCCESS
        }
        _ => usage(),
    }
}
