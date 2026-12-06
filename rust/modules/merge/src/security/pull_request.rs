//! A pull request's security scan: what it introduces (the head against the
//! default branch's last full scan), the check's conclusion, and the check
//! and comment reported on the provider; and `GET /pull-requests/:id/security`.
//!
//! Owner: agent C (merge backend core). The `merge.scan` job runs these
//! pieces ([`super::job`]); everything that decides something is a pure
//! function here.
//!
//! Baseline: the findings of the latest succeeded full scan of the default
//! branch (those not `fixed`, dismissed ones included, so a dismissal also
//! silences the pull request). A pull request whose base is another branch
//! is compared with the default branch too (`baseline:
//! default_branch_fallback` in the scan's notes): scanning each base commit first would cost a scan per
//! pull request for a small gain. Without any full scan yet (`baseline:
//! none`) only secrets on added lines and code or configuration findings in
//! the changed files count as introduced; dependencies and licences cannot
//! be compared.

use std::collections::HashSet;
use std::fmt::Write as _;
use std::sync::Arc;

use axum::Router;
use axum::extract::Path;
use axum::response::IntoResponse;
use axum::routing::get;
use sea_orm::{ColumnTrait, DbErr, EntityTrait, QueryFilter, QueryOrder, QuerySelect};
use serde_json::{Value, json};
use weldsuite_catalogs::permission_keys::MERGE_SECURITY_READ;
use weldsuite_db::{PgPool, orm};
use weldsuite_kit::Data;
use weldsuite_merge_scan::kind::gating_severity;
use weldsuite_merge_scan::{Kind, Severity};
use weldsuite_permissions::{PermissionGate, PermissionQueries};
use weldsuite_schema::tenant::{merge_findings, merge_pull_requests, merge_scans};

use super::candidate::Candidate;
use super::dto::{repository_ref, scan_dto};
use super::model::{
    IntroducedFinding, MAX_INTRODUCED, ScanTrigger, conclusion, finding_status, scan_mode,
    scan_status,
};
use super::policy::Policy;
use super::report::{Annotation, CheckState};
use crate::db::{Row, json_row, text};
use crate::repositories::find_repository;
use crate::{Answer, Caller, MergeState, Refusal};

/// Changed files a pull request scan narrows code and configuration findings
/// to; more than this and it looks at every file.
pub(crate) const MAX_TARGETS: usize = 5000;
/// Annotations on one check (GitHub takes 50 per call).
pub(crate) const MAX_ANNOTATIONS: usize = 50;

/// This part's routes, relative to `/api/merge`.
pub(crate) fn routes<Q>(gate: &Arc<PermissionGate<Q>>) -> Router<MergeState>
where
    Q: PermissionQueries + 'static,
{
    Router::new().route(
        "/pull-requests/{id}/security",
        get(security).route_layer(gate.require([MERGE_SECURITY_READ])),
    )
}

// ── The diff ────────────────────────────────────────────────────────────────

/// The files a unified diff adds or changes (`+++ b/<path>`), without
/// deleted files, in order, at most [`MAX_TARGETS`] + 1 (so a caller can tell
/// it was cut).
pub(crate) fn changed_files(diff: &[u8]) -> Vec<String> {
    let mut seen: HashSet<String> = HashSet::new();
    let mut out = Vec::new();
    for line in diff.split(|byte| *byte == b'\n') {
        let Some(rest) = line.strip_prefix(b"+++ ") else {
            continue;
        };
        let Ok(rest) = std::str::from_utf8(rest) else {
            continue;
        };
        let rest = rest.trim_end_matches('\r');
        // `+++ b/path` (git), `+++ path\ttimestamp` (plain diff).
        let rest = rest.split('\t').next().unwrap_or(rest);
        let path = rest.strip_prefix("b/").unwrap_or(rest);
        if path == "/dev/null" || path.is_empty() || path.starts_with('"') {
            continue;
        }
        if seen.insert(path.to_owned()) {
            out.push(path.to_owned());
            if out.len() > MAX_TARGETS {
                break;
            }
        }
    }
    out
}

// ── What a pull request introduces ──────────────────────────────────────────

/// The head's findings that the baseline does not have, worst first, at most
/// [`MAX_INTRODUCED`].
///
/// - Dependencies and licences: not in the baseline (none without one).
/// - Secrets: all of them (the pod scanned the added lines only).
/// - Code and configuration: in a changed file and not in the baseline.
pub(crate) fn introduced(
    head: &[Candidate],
    baseline: Option<&HashSet<String>>,
    changed: Option<&HashSet<String>>,
) -> Vec<Candidate> {
    let mut out: Vec<Candidate> = head
        .iter()
        .filter(|candidate| {
            let known = baseline.is_some_and(|set| set.contains(&candidate.fingerprint));
            match candidate.kind {
                Kind::Secret => true,
                Kind::Dependency | Kind::Licence => baseline.is_some() && !known,
                Kind::Code | Kind::Config => {
                    let in_changes = changed.is_none_or(|files| {
                        candidate
                            .file_path
                            .as_ref()
                            .is_some_and(|path| files.contains(path))
                    });
                    in_changes && !known
                }
            }
        })
        .cloned()
        .collect();
    out.sort_by(|a, b| {
        b.known_exploited
            .cmp(&a.known_exploited)
            .then(b.severity.rank().cmp(&a.severity.rank()))
            .then_with(|| a.fingerprint.cmp(&b.fingerprint))
    });
    out.truncate(MAX_INTRODUCED);
    out
}

/// Whether a finding counts for the check: its gating severity (known
/// exploited raises, a version from a range caps), development dependencies
/// left out when the policy says so, licences only in `fail` mode.
fn gates(finding: &IntroducedFinding, policy: &Policy) -> bool {
    let kind = Kind::parse(&finding.kind);
    if finding.development
        && policy.ignore_dev_dependencies_in_pr
        && matches!(kind, Some(Kind::Dependency | Kind::Licence))
    {
        return false;
    }
    let severity = Severity::parse(&finding.severity).unwrap_or(Severity::Unknown);
    match kind {
        Some(Kind::Licence) => policy.licence_fail && severity >= Severity::High,
        Some(Kind::Dependency) => {
            gating_severity(severity, finding.known_exploited, finding.from_range)
                >= policy.pr_fail_severity
        }
        _ => severity >= policy.pr_fail_severity,
    }
}

/// The check's conclusion for a scan that ran.
pub(crate) fn conclude(introduced: &[IntroducedFinding], policy: &Policy) -> &'static str {
    if introduced.iter().any(|finding| gates(finding, policy)) {
        conclusion::FAILURE
    } else {
        conclusion::SUCCESS
    }
}

/// The check's conclusion for a scan that errored: neutral, or a failure
/// when the workspace asked for one.
pub(crate) fn error_conclusion(policy: &Policy) -> &'static str {
    if policy.fail_on_error {
        conclusion::FAILURE
    } else {
        conclusion::NEUTRAL
    }
}

// ── The report ──────────────────────────────────────────────────────────────

fn plural(count: usize) -> &'static str {
    if count == 1 { "" } else { "s" }
}

/// The check's title.
pub(crate) fn check_title(introduced: &[IntroducedFinding], conclusion: &str) -> String {
    match (introduced.len(), conclusion) {
        (_, "neutral") => "Security scan could not finish".to_owned(),
        (0, _) => "No new security findings".to_owned(),
        (count, _) => format!("{count} new security finding{}", plural(count)),
    }
}

/// The check's Markdown summary: counts per severity, never code.
pub(crate) fn check_summary(
    introduced: &[IntroducedFinding],
    conclusion: &str,
    error: Option<&str>,
) -> String {
    if let Some(error) = error {
        return format!(
            "The security scan did not finish ({error}). It runs again on the next push."
        );
    }
    if introduced.is_empty() {
        return "This pull request introduces no new security findings.".to_owned();
    }
    let mut parts = Vec::new();
    for severity in ["critical", "high", "medium", "low", "unknown"] {
        let count = introduced
            .iter()
            .filter(|finding| finding.severity == severity)
            .count();
        if count > 0 {
            parts.push(format!("{count} {severity}"));
        }
    }
    let verdict = if conclusion == conclusion::FAILURE {
        "The check fails on the workspace's severity threshold."
    } else {
        "None of them reaches the workspace's severity threshold."
    };
    format!(
        "This pull request introduces {} new security finding{} ({}). {verdict}",
        introduced.len(),
        plural(introduced.len()),
        parts.join(", ")
    )
}

/// Line annotations for the findings that sit in a file, worst first, at
/// most [`MAX_ANNOTATIONS`]. Never a secret's value.
pub(crate) fn annotations(introduced: &[IntroducedFinding]) -> Vec<Annotation> {
    introduced
        .iter()
        .filter_map(|finding| {
            let path = finding.file_path.clone()?;
            let start = u32::try_from(finding.start_line.unwrap_or(1).max(1)).unwrap_or(1);
            let end = u32::try_from(finding.end_line.unwrap_or(1).max(1))
                .unwrap_or(start)
                .max(start);
            let level = match Severity::parse(&finding.severity) {
                Some(Severity::Critical | Severity::High) => "failure",
                Some(Severity::Medium) => "warning",
                _ => "notice",
            };
            let kind = match finding.kind.as_str() {
                "dependency" => "Vulnerable dependency",
                "secret" => "Secret",
                "code" => "Code issue",
                "config" => "Configuration issue",
                "licence" => "Licence",
                _ => "Finding",
            };
            let mut message = finding.title.clone();
            if !finding.fixed_versions.is_empty() {
                let _ = write!(
                    message,
                    " Fixed in {}.",
                    finding
                        .fixed_versions
                        .iter()
                        .take(3)
                        .cloned()
                        .collect::<Vec<_>>()
                        .join(" or ")
                );
            }
            Some(Annotation {
                path,
                start_line: start,
                end_line: end,
                level,
                title: format!("{kind}: {}", finding.rule_id)
                    .chars()
                    .take(255)
                    .collect(),
                message: message.chars().take(1000).collect(),
            })
        })
        .take(MAX_ANNOTATIONS)
        .collect()
}

/// The completed check for a scan that ran.
pub(crate) fn completed_check(
    introduced: &[IntroducedFinding],
    conclusion: &'static str,
    public_repository: bool,
) -> CheckState {
    CheckState::Completed {
        conclusion,
        title: check_title(introduced, conclusion),
        summary: check_summary(introduced, conclusion, None),
        // A public repository's checks are world-readable, like its
        // comment: counts only, never where a secret or a flaw sits.
        annotations: if public_repository {
            Vec::new()
        } else {
            annotations(introduced)
        },
    }
}

/// The completed check for a scan that errored.
pub(crate) fn errored_check(conclusion: &'static str, reason: &str) -> CheckState {
    CheckState::Completed {
        conclusion,
        title: check_title(&[], conclusion::NEUTRAL),
        summary: check_summary(&[], conclusion, Some(reason)),
        annotations: Vec::new(),
    }
}

/// The pull request's page in WeldMerge: the check's details link.
pub(crate) fn details_url(
    app_url: &str,
    clerk_org_id: Option<&str>,
    pull_request_id: &str,
) -> String {
    let base = app_url.trim().trim_end_matches('/');
    match clerk_org_id.filter(|org| !org.is_empty()) {
        Some(org) => format!("{base}/w/{org}/weldmerge/pull-requests/{pull_request_id}"),
        None => format!("{base}/weldmerge/pull-requests/{pull_request_id}"),
    }
}

// ── Baseline ────────────────────────────────────────────────────────────────

/// Where the baseline came from (`notes.baseline`).
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum BaselineSource {
    /// The pull request's base is the default branch.
    DefaultBranch,
    /// The base is another branch: compared with the default branch.
    Fallback,
    /// No full scan yet.
    None,
}

impl BaselineSource {
    pub(crate) fn as_str(self) -> &'static str {
        match self {
            Self::DefaultBranch => "default_branch",
            Self::Fallback => "default_branch_fallback",
            Self::None => "none",
        }
    }
}

/// The fingerprints of the default branch's findings from its latest
/// succeeded full scan (not `fixed`), or none when it was never scanned.
pub(crate) async fn baseline(
    db: &PgPool,
    repository: &Row,
    base_ref: Option<&str>,
) -> Result<(Option<HashSet<String>>, BaselineSource), DbErr> {
    let conn = orm(db);
    let repository_id = text(repository, "id");
    let scanned = merge_scans::Entity::find()
        .select_only()
        .column(merge_scans::Column::Id)
        .filter(merge_scans::Column::RepositoryId.eq(repository_id))
        .filter(merge_scans::Column::PullRequestId.is_null())
        .filter(merge_scans::Column::Mode.eq(scan_mode::FULL))
        .filter(merge_scans::Column::Status.is_in([scan_status::SUCCEEDED, scan_status::PARTIAL]))
        .filter(
            merge_scans::Column::Trigger.is_in(
                ScanTrigger::ALL
                    .into_iter()
                    .filter(|trigger| trigger.is_full_default_branch())
                    .map(ScanTrigger::as_str),
            ),
        )
        .filter(merge_scans::Column::DeletedAt.is_null())
        .order_by_desc(merge_scans::Column::CreatedAt)
        .into_tuple::<String>()
        .one(&conn)
        .await?;
    if scanned.is_none() {
        return Ok((None, BaselineSource::None));
    }
    let fingerprints: Vec<String> = merge_findings::Entity::find()
        .select_only()
        .column(merge_findings::Column::Fingerprint)
        .filter(merge_findings::Column::RepositoryId.eq(repository_id))
        .filter(merge_findings::Column::Status.ne(finding_status::FIXED))
        .filter(merge_findings::Column::DeletedAt.is_null())
        .into_tuple()
        .all(&conn)
        .await?;
    let default_branch = repository.get("defaultBranch").and_then(Value::as_str);
    let source = match (base_ref, default_branch) {
        (Some(base), Some(default)) if base != default => BaselineSource::Fallback,
        _ => BaselineSource::DefaultBranch,
    };
    Ok((Some(fingerprints.into_iter().collect()), source))
}

// ── The route ───────────────────────────────────────────────────────────────

/// `GET /pull-requests/:id/security`.
async fn security(caller: Caller, Path(id): Path<String>) -> Answer {
    let db = &caller.db;
    let conn = orm(db);
    let Some(pull) = merge_pull_requests::Entity::find_by_id(id.clone())
        .one(&conn)
        .await?
    else {
        return Err(Refusal::not_found("Pull request", Some(&id)));
    };
    let scan = merge_scans::Entity::find()
        .filter(merge_scans::Column::PullRequestId.eq(id.as_str()))
        .filter(
            merge_scans::Column::Status.is_not_in([scan_status::SKIPPED, scan_status::CANCELED]),
        )
        .filter(merge_scans::Column::DeletedAt.is_null())
        .order_by_desc(merge_scans::Column::CreatedAt)
        .one(&conn)
        .await?;
    let Some(scan) = scan else {
        return Ok(
            Data(json!({ "scan": null, "introduced": [], "conclusion": null })).into_response(),
        );
    };
    let row = json_row(serde_json::to_value(scan))?;
    let repository = find_repository(db, &pull.repository_id).await?;
    let repository = repository.as_ref().map_or_else(
        || json!({ "id": pull.repository_id, "fullName": "", "provider": pull.provider, "url": null }),
        repository_ref,
    );
    let introduced = row
        .get("introduced")
        .filter(|value| value.is_array())
        .cloned()
        .unwrap_or_else(|| json!([]));
    let conclusion = row.get("conclusion").cloned().unwrap_or(Value::Null);
    Ok(Data(json!({
        "scan": scan_dto(&row, repository),
        "introduced": introduced,
        "conclusion": conclusion,
    }))
    .into_response())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn candidate(kind: Kind, severity: Severity, fingerprint: &str) -> Candidate {
        let mut candidate = Candidate::new(
            kind,
            fingerprint.to_owned(),
            "rule".to_owned(),
            "title".to_owned(),
        );
        candidate.severity = severity;
        candidate
    }

    fn with_file(mut candidate: Candidate, file: &str) -> Candidate {
        candidate.file_path = Some(file.to_owned());
        candidate
    }

    fn stored(kind: Kind, severity: Severity) -> IntroducedFinding {
        candidate(kind, severity, "fp").to_introduced()
    }

    fn set(items: &[&str]) -> HashSet<String> {
        items.iter().map(|item| (*item).to_owned()).collect()
    }

    #[test]
    fn the_diff_names_added_and_changed_files() {
        let diff = b"diff --git a/a.rs b/a.rs\n--- a/a.rs\n+++ b/a.rs\n@@ -1 +1 @@\n+x\n\
diff --git a/gone.rs b/gone.rs\n--- a/gone.rs\n+++ /dev/null\n\
diff --git a/dir/b c.rs b/dir/b c.rs\n+++ b/dir/b c.rs\t2026\n+++ b/a.rs\n";
        assert_eq!(
            changed_files(diff),
            vec!["a.rs".to_owned(), "dir/b c.rs".to_owned()]
        );
        assert_eq!(changed_files(b"").len(), 0);
    }

    #[test]
    fn dependencies_are_introduced_when_the_baseline_lacks_them() {
        let head = [
            candidate(Kind::Dependency, Severity::High, "old"),
            candidate(Kind::Dependency, Severity::Low, "new"),
            candidate(Kind::Licence, Severity::Medium, "lic"),
        ];
        let baseline = set(&["old"]);
        let found = introduced(&head, Some(&baseline), None);
        let prints: Vec<&str> = found.iter().map(|c| c.fingerprint.as_str()).collect();
        assert_eq!(prints, ["lic", "new"]);
        // No baseline: nothing to compare dependencies with.
        assert_eq!(introduced(&head, None, None).len(), 0);
    }

    #[test]
    fn secrets_always_count_and_code_needs_a_changed_file() {
        let head = [
            candidate(Kind::Secret, Severity::High, "s"),
            with_file(candidate(Kind::Code, Severity::High, "c1"), "src/a.rs"),
            with_file(candidate(Kind::Code, Severity::High, "c2"), "src/other.rs"),
            with_file(candidate(Kind::Config, Severity::Medium, "k1"), "src/a.rs"),
        ];
        let changed = set(&["src/a.rs"]);
        let baseline = set(&["k1"]);
        let found = introduced(&head, Some(&baseline), Some(&changed));
        let prints: Vec<&str> = found.iter().map(|c| c.fingerprint.as_str()).collect();
        assert_eq!(prints, ["c1", "s"]);
        // Without a baseline the changed files still decide for code.
        let found = introduced(&head, None, Some(&changed));
        assert_eq!(found.len(), 3);
        // Without a changed-file list every unknown code finding counts.
        assert_eq!(introduced(&head, Some(&baseline), None).len(), 3);
    }

    #[test]
    fn introduced_is_worst_first_and_capped() {
        let mut head = vec![candidate(Kind::Secret, Severity::Low, "low")];
        let mut kev = candidate(Kind::Dependency, Severity::High, "kev");
        kev.known_exploited = true;
        head.push(kev);
        head.push(candidate(Kind::Secret, Severity::Critical, "critical"));
        let baseline = set(&[]);
        let found = introduced(&head, Some(&baseline), None);
        assert_eq!(found[0].fingerprint, "kev");
        assert_eq!(found[1].fingerprint, "critical");
        let many: Vec<Candidate> = (0..MAX_INTRODUCED + 10)
            .map(|n| candidate(Kind::Secret, Severity::High, &format!("s{n:04}")))
            .collect();
        assert_eq!(introduced(&many, None, None).len(), MAX_INTRODUCED);
    }

    #[test]
    fn the_conclusion_follows_the_threshold() {
        let policy = Policy::default();
        assert_eq!(conclude(&[], &policy), conclusion::SUCCESS);
        assert_eq!(
            conclude(&[stored(Kind::Code, Severity::Medium)], &policy),
            conclusion::SUCCESS
        );
        assert_eq!(
            conclude(&[stored(Kind::Code, Severity::High)], &policy),
            conclusion::FAILURE
        );
        let strict = Policy {
            pr_fail_severity: Severity::Medium,
            ..Policy::default()
        };
        assert_eq!(
            conclude(&[stored(Kind::Code, Severity::Medium)], &strict),
            conclusion::FAILURE
        );
    }

    #[test]
    fn known_exploited_raises_and_a_range_caps() {
        let policy = Policy::default();
        let mut kev = stored(Kind::Dependency, Severity::Low);
        kev.known_exploited = true;
        assert_eq!(conclude(&[kev], &policy), conclusion::FAILURE);
        let mut range = stored(Kind::Dependency, Severity::Critical);
        range.from_range = true;
        assert_eq!(conclude(&[range.clone()], &policy), conclusion::SUCCESS);
        range.known_exploited = true;
        // Raised to high, then capped to medium by the range.
        assert_eq!(conclude(&[range], &policy), conclusion::SUCCESS);
        // A secret is not capped by anything.
        assert_eq!(
            conclude(&[stored(Kind::Secret, Severity::High)], &policy),
            conclusion::FAILURE
        );
    }

    #[test]
    fn development_dependencies_can_be_ignored() {
        let mut finding = stored(Kind::Dependency, Severity::Critical);
        finding.development = true;
        let policy = Policy::default();
        assert_eq!(conclude(&[finding.clone()], &policy), conclusion::FAILURE);
        let ignoring = Policy {
            ignore_dev_dependencies_in_pr: true,
            ..Policy::default()
        };
        assert_eq!(conclude(&[finding], &ignoring), conclusion::SUCCESS);
        // A development-looking secret is still a secret.
        let mut secret = stored(Kind::Secret, Severity::High);
        secret.development = true;
        assert_eq!(conclude(&[secret], &ignoring), conclusion::FAILURE);
    }

    #[test]
    fn licences_fail_only_in_fail_mode_and_only_when_denied() {
        let denied = stored(Kind::Licence, Severity::High);
        let review = stored(Kind::Licence, Severity::Medium);
        let report = Policy::default();
        assert_eq!(
            conclude(std::slice::from_ref(&denied), &report),
            conclusion::SUCCESS
        );
        let fail = Policy {
            licence_fail: true,
            ..Policy::default()
        };
        assert_eq!(conclude(&[denied], &fail), conclusion::FAILURE);
        assert_eq!(conclude(&[review], &fail), conclusion::SUCCESS);
    }

    #[test]
    fn an_error_is_neutral_unless_the_workspace_fails_on_it() {
        assert_eq!(error_conclusion(&Policy::default()), conclusion::NEUTRAL);
        let strict = Policy {
            fail_on_error: true,
            ..Policy::default()
        };
        assert_eq!(error_conclusion(&strict), conclusion::FAILURE);
    }

    #[test]
    fn a_public_repository_check_has_counts_and_no_annotations() {
        let mut code = candidate(Kind::Code, Severity::High, "c");
        code.file_path = Some("src/a.rs".to_owned());
        code.start_line = Some(10);
        let items = [code.to_introduced()];
        let CheckState::Completed {
            annotations,
            summary,
            ..
        } = completed_check(&items, conclusion::FAILURE, true)
        else {
            panic!("a completed check");
        };
        assert_eq!(annotations.len(), 0);
        assert!(!summary.contains("src/a.rs"));
        let CheckState::Completed { annotations, .. } =
            completed_check(&items, conclusion::FAILURE, false)
        else {
            panic!("a completed check");
        };
        assert_eq!(annotations.len(), 1);
    }

    #[test]
    fn annotations_sit_on_lines_and_never_carry_a_secret() {
        let mut secret = candidate(Kind::Secret, Severity::High, "s");
        secret.file_path = Some(".env".to_owned());
        secret.start_line = Some(3);
        secret.secret_preview = Some("AKIA…".to_owned());
        let mut code = candidate(Kind::Code, Severity::Medium, "c");
        code.file_path = Some("src/a.rs".to_owned());
        code.start_line = Some(10);
        code.end_line = Some(8);
        let dependency = candidate(Kind::Dependency, Severity::Low, "d");
        let found = annotations(&[
            secret.to_introduced(),
            code.to_introduced(),
            dependency.to_introduced(),
        ]);
        assert_eq!(found.len(), 2);
        assert_eq!(found[0].level, "failure");
        assert_eq!((found[0].start_line, found[0].end_line), (3, 3));
        assert_eq!(found[1].level, "warning");
        assert_eq!((found[1].start_line, found[1].end_line), (10, 10));
        assert!(!found[0].message.contains("AKIA"));
        let many: Vec<IntroducedFinding> = (0..80)
            .map(|n| {
                let mut c = candidate(Kind::Code, Severity::Low, &format!("c{n}"));
                c.file_path = Some("a.rs".to_owned());
                c.to_introduced()
            })
            .collect();
        assert_eq!(annotations(&many).len(), MAX_ANNOTATIONS);
    }

    #[test]
    fn titles_and_summaries_count_without_code() {
        let none: [IntroducedFinding; 0] = [];
        assert_eq!(
            check_title(&none, conclusion::SUCCESS),
            "No new security findings"
        );
        let two = [
            stored(Kind::Code, Severity::High),
            stored(Kind::Code, Severity::Low),
        ];
        assert_eq!(
            check_title(&two, conclusion::FAILURE),
            "2 new security findings"
        );
        let summary = check_summary(&two, conclusion::FAILURE, None);
        assert!(summary.contains("1 high, 1 low"));
        assert!(summary.contains("fails"));
        assert!(
            check_summary(&none, conclusion::NEUTRAL, Some("scanner busy"))
                .contains("scanner busy")
        );
    }

    #[test]
    fn the_details_link_goes_inside_the_workspace() {
        assert_eq!(
            details_url("https://app.example/", Some("org_1"), "mpr_2"),
            "https://app.example/w/org_1/weldmerge/pull-requests/mpr_2"
        );
        assert_eq!(
            details_url("https://app.example", None, "mpr_2"),
            "https://app.example/weldmerge/pull-requests/mpr_2"
        );
    }

    #[test]
    fn the_baseline_sources_are_named() {
        assert_eq!(BaselineSource::DefaultBranch.as_str(), "default_branch");
        assert_eq!(BaselineSource::Fallback.as_str(), "default_branch_fallback");
        assert_eq!(BaselineSource::None.as_str(), "none");
    }
}
