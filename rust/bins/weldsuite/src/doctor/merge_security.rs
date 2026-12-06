//! WeldMerge security scanning (ADRs MERGE-007 and MERGE-008): the scanner
//! pods' settings and, with a probe, their isolation, and `merge-vulndb`'s
//! reachability and snapshot age. Nothing is reported while neither is
//! configured but one line saying so.

use std::sync::Arc;
use std::time::Duration;

use time::OffsetDateTime;
use weldsuite_ports::OutboundHttp;

use super::{Check, Status};
use crate::config::Config;
use crate::merge_security::MergeSecurityConfig;

/// A snapshot older than this means the hourly refresh is failing. Only
/// this check says so: there is no snapshot-age metric or alert yet.
const STALE_AFTER: time::Duration = time::Duration::hours(24);

pub(super) async fn checks(config: &Config, probe: bool) -> Vec<Check> {
    let security = &config.merge_security;
    if security.scanner.is_none() && security.vulndb_url.is_none() {
        return vec![Check::new(
            Status::Skip,
            "merge security",
            "off: MERGE_SCANNER_IMAGE and MERGE_VULNDB_URL are not set, so WeldMerge has no \
             security scanning (the chart's scanner.enabled)",
        )];
    }
    let mut out = Vec::new();
    out.extend(scanner_checks(security, probe).await);
    out.push(vulndb_check(security).await);
    if security.secret_key.is_none() {
        out.push(Check::new(
            Status::Warn,
            "merge secrets",
            "MERGE_SECRET_FINGERPRINT_KEY is not set: secret scanning is off",
        ));
    }
    out
}

/// The scanner profile: the Kubernetes API answers with the service
/// account's rights, the isolation settings, and with `probe` a new pod
/// reaches nothing (it is started and deleted again).
async fn scanner_checks(security: &MergeSecurityConfig, probe: bool) -> Vec<Check> {
    let Some(scanner) = security.scanner.as_ref() else {
        return vec![Check::new(
            Status::Warn,
            "merge scanner",
            "MERGE_SCANNER_IMAGE is not set: scans fail with scanner_unavailable (rematches \
             still run)",
        )];
    };
    let mut out = Vec::new();
    let mut settings = Vec::new();
    if !scanner.require_isolation {
        settings.push(
            "MERGE_SCANNER_REQUIRE_ISOLATION=false: pods are handed out without the isolation \
             check (development clusters only)"
                .to_owned(),
        );
    }
    match scanner.runtime_class.as_deref() {
        Some(class) if class == weldsuite_sandbox::config::DEFAULT_RUNTIME_CLASS => {}
        Some(class) => settings.push(format!("the runtime class is {class}, not gvisor")),
        None => settings.push("no runtime class: the pods do not run under gVisor".to_owned()),
    }
    if !scanner.image.contains("@sha256:") {
        settings.push(
            "the image is not pinned by digest: the namespace's admission policy admits only a \
             digest"
                .to_owned(),
        );
    }
    out.push(if settings.is_empty() {
        Check::new(
            Status::Pass,
            "merge scanner settings",
            format!(
                "gVisor, isolation required, the image pinned by digest; at most {} pods per \
                 workspace and {} in all",
                scanner.max_per_workspace, scanner.max_total
            ),
        )
    } else {
        Check::new(Status::Warn, "merge scanner settings", settings.join("; "))
    });

    let pods = match crate::merge_security::scanner_pods(scanner) {
        Ok(pods) => pods,
        Err(error) => {
            out.push(Check::new(Status::Fail, "merge scanner", error.to_string()));
            return out;
        }
    };
    out.push(match pods.pods().await {
        Ok(list) => Check::new(
            Status::Pass,
            "merge scanner",
            format!(
                "the Kubernetes API answers; {} scanner pods in {}",
                list.len(),
                scanner.namespace
            ),
        ),
        Err(error) => Check::new(
            Status::Fail,
            "merge scanner",
            format!(
                "{error} (the service account needs pods get/list/create/delete in {}: the \
                 chart's scanner Role)",
                scanner.namespace
            ),
        ),
    });
    if !probe {
        out.push(Check::new(
            Status::Skip,
            "merge scanner isolation",
            "--no-sandbox-probe: no scanner pod was started",
        ));
        return out;
    }
    out.push(match pods.check_isolation().await {
        Ok(reached) if reached.is_empty() => Check::new(
            Status::Pass,
            "merge scanner isolation",
            format!(
                "a new scanner pod can't reach {}",
                scanner.egress_probes.join(", ")
            ),
        ),
        Ok(reached) => Check::new(
            Status::Fail,
            "merge scanner isolation",
            format!(
                "a new scanner pod reached {}: the scanner namespace's NetworkPolicy is not \
                 enforced (no egress, not even DNS), so no pod is handed out",
                reached.join(", ")
            ),
        ),
        Err(error) => Check::new(Status::Fail, "merge scanner isolation", error.to_string()),
    });
    out
}

/// `merge-vulndb` answers and its snapshot is fresh.
async fn vulndb_check(security: &MergeSecurityConfig) -> Check {
    let name = "merge-vulndb";
    let Some(url) = security.vulndb_url.as_deref() else {
        return Check::new(
            Status::Warn,
            name,
            "MERGE_VULNDB_URL is not set: scans keep the inventory and match no advisories",
        );
    };
    let http =
        match weldsuite_adapters_oss::ReqwestOutbound::without_redirects(Duration::from_secs(15)) {
            Ok(client) => OutboundHttp(Arc::new(client)),
            Err(error) => {
                return Check::new(Status::Fail, name, format!("no HTTP client: {error}"));
            }
        };
    let status =
        match crate::admin_merge_vulndb::fetch_status(&http, url, security.vulndb_token.as_deref())
            .await
        {
            Ok(status) => status,
            Err(problem) => return Check::new(Status::Fail, name, problem),
        };
    let failed: Vec<&str> = status
        .sources
        .iter()
        .filter(|source| !source.ok)
        .map(|source| source.name.as_str())
        .collect();
    let Some(version) = &status.version else {
        return Check::new(
            Status::Warn,
            name,
            "answers, but no snapshot yet: no refresh or import has finished \
             (weldsuite admin merge-vulndb status)",
        );
    };
    let age = status
        .refreshed_at
        .as_deref()
        .and_then(|at| crate::admin_merge_vulndb::age(at, OffsetDateTime::now_utc()));
    match age {
        Some(age) if age > STALE_AFTER => Check::new(
            Status::Warn,
            name,
            format!(
                "snapshot {version} is {} old: the hourly refresh is failing{}",
                crate::admin_merge_vulndb::describe_age(age),
                failing(&failed)
            ),
        ),
        Some(age) => Check::new(
            Status::Pass,
            name,
            format!(
                "snapshot {version}, refreshed {} ago{}",
                crate::admin_merge_vulndb::describe_age(age),
                failing(&failed)
            ),
        ),
        None => Check::new(
            Status::Warn,
            name,
            format!("snapshot {version} has no readable refresh time"),
        ),
    }
}

fn failing(sources: &[&str]) -> String {
    if sources.is_empty() {
        String::new()
    } else {
        format!(" (sources failing: {})", sources.join(", "))
    }
}
