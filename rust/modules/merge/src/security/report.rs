//! A pull request scan's report (plan, "Pull requests: check and
//! comment"): the check run (GitHub) or commit/PR status (GitLab, Bitbucket,
//! Azure DevOps), and the one comment per PR, edited on every re-scan. Posted
//! as the GitHub App or the connection's account, never as a member.
//!
//! Owner: agent D (providers). The signatures are shared with agent C's
//! `merge.scan` job: keep them.

use std::fmt::Write as _;

use super::model::IntroducedFinding;
use crate::MergeError;
use crate::providers::{
    AdapterContext, RepositoryRef, azure_security, bitbucket_security, github_security,
    gitlab_security,
};

/// A check's state.
#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) enum CheckState {
    /// Reported as soon as the scan is queued.
    InProgress,
    Completed {
        /// `success`, `failure` or `neutral` (`super::model::conclusion`).
        conclusion: &'static str,
        title: String,
        /// Markdown.
        summary: String,
        annotations: Vec<Annotation>,
    },
}

/// A line annotation (GitHub check runs; 50 per call).
#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) struct Annotation {
    pub(crate) path: String,
    pub(crate) start_line: u32,
    pub(crate) end_line: u32,
    /// `failure`, `warning` or `notice`.
    pub(crate) level: &'static str,
    pub(crate) title: String,
    pub(crate) message: String,
}

/// The pull request being reported on.
#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) struct PullRequestTarget {
    pub(crate) number: i64,
    pub(crate) head_sha: String,
    /// The PR's page in WeldMerge (the check's details link).
    pub(crate) details_url: String,
}

/// Creates or updates the PR's check or status. Answers the external id to
/// keep on the scan row (`check_external_id`: GitHub's check run id), when the
/// provider has one. Without GitHub's *Checks: write* (installations that
/// haven't approved it) answers `Ok(None)` and the comment carries the
/// result.
pub(crate) async fn report_check(
    ctx: &AdapterContext,
    repository: &RepositoryRef,
    target: &PullRequestTarget,
    existing: Option<&str>,
    state: &CheckState,
) -> Result<Option<String>, MergeError> {
    match ctx.provider() {
        "github" => github_security::report_check(ctx, repository, target, existing, state).await,
        "gitlab" => gitlab_security::report_check(ctx, repository, target, state).await,
        "bitbucket" => bitbucket_security::report_check(ctx, repository, target, state).await,
        "azure_devops" => azure_security::report_check(ctx, repository, target, state).await,
        other => Err(MergeError::unsupported(other, "security checks")),
    }
}

/// Creates or edits the PR's one security comment (always with the token
/// that created it). Answers the comment's external id.
pub(crate) async fn upsert_comment(
    ctx: &AdapterContext,
    repository: &RepositoryRef,
    target: &PullRequestTarget,
    existing: Option<&str>,
    body: &str,
) -> Result<String, MergeError> {
    match ctx.provider() {
        "github" => github_security::upsert_comment(ctx, repository, target, existing, body).await,
        "gitlab" => gitlab_security::upsert_comment(ctx, repository, target, existing, body).await,
        "bitbucket" => {
            bitbucket_security::upsert_comment(ctx, repository, target, existing, body).await
        }
        "azure_devops" => {
            azure_security::upsert_comment(ctx, repository, target, existing, body).await
        }
        other => Err(MergeError::unsupported(other, "security comments")),
    }
}

/// Whether the connection can report checks: `Some("approved")` or
/// `Some("missing")` for a GitHub App installation (Checks: write, which
/// existing installations must approve), `None` for the other providers.
/// Settings shows the approval notice from it.
pub(crate) async fn checks_permission(
    ctx: &AdapterContext,
) -> Result<Option<&'static str>, MergeError> {
    if ctx.provider() == "github" {
        github_security::checks_permission(ctx).await
    } else {
        Ok(None)
    }
}

/// The marker the comment starts with, so a re-scan can tell it from a
/// member's comment.
pub(crate) const COMMENT_MARKER: &str = "<!-- weldmerge-security -->";

/// Findings listed in a comment; the rest sit behind the link.
pub(crate) const COMMENT_FINDINGS: usize = 20;

/// The kinds in the order a comment lists them, and their headings.
const KINDS: [(&str, &str); 5] = [
    ("dependency", "Vulnerable dependencies"),
    ("secret", "Secrets"),
    ("code", "Code issues"),
    ("config", "Configuration issues"),
    ("licence", "Licences"),
];

/// Most severe first; unknown severities last.
fn severity_rank(severity: &str) -> u8 {
    match severity {
        "critical" => 0,
        "high" => 1,
        "medium" => 2,
        "low" => 3,
        _ => 4,
    }
}

fn severity_label(severity: &str) -> String {
    let mut chars = severity.chars();
    match chars.next() {
        Some(first) => first.to_uppercase().chain(chars).collect(),
        None => "Unknown".to_owned(),
    }
}

/// Text from a scan result for a Markdown comment: no control characters,
/// nothing that renders as markup, a link or a mention. Findings come from
/// scanned code, which may contain anything.
fn plain(text: &str, limit: usize) -> String {
    let mut out = String::new();
    for ch in text.chars().take(limit) {
        match ch {
            c if c.is_control() => out.push(' '),
            '\\' | '`' | '*' | '_' | '[' | ']' | '<' | '>' | '|' | '#' | '~' | '!' | '&' | '('
            | ')' => {
                out.push('\\');
                out.push(ch);
            }
            // `@name` mentions notify people.
            '@' => out.push_str("@\u{200b}"),
            c => out.push(c),
        }
    }
    out
}

/// A value in a code span: backticks and line breaks can't leave it.
fn code(text: &str, limit: usize) -> String {
    let clean: String = text
        .chars()
        .take(limit)
        .map(|c| if c.is_control() || c == '`' { '\'' } else { c })
        .collect();
    format!("`{clean}`")
}

fn counts_line(introduced: &[IntroducedFinding]) -> String {
    let mut parts: Vec<String> = Vec::new();
    for severity in ["critical", "high", "medium", "low"] {
        let count = introduced
            .iter()
            .filter(|finding| finding.severity == severity)
            .count();
        if count > 0 {
            parts.push(format!("{count} {severity}"));
        }
    }
    let other = introduced
        .iter()
        .filter(|finding| severity_rank(&finding.severity) > 3)
        .count();
    if other > 0 {
        parts.push(format!("{other} other"));
    }
    parts.join(", ")
}

/// One finding's line: severity, what, where, and the version that fixes it.
/// Never a secret value.
fn finding_line(finding: &IntroducedFinding) -> String {
    let mut line = format!("- **{}**", severity_label(&finding.severity));
    match (&finding.package_name, &finding.installed_version) {
        (Some(name), Some(version)) => {
            let _ = write!(line, " {}", code(&format!("{name}@{version}"), 120));
        }
        (Some(name), None) => {
            let _ = write!(line, " {}", code(name, 120));
        }
        _ => {}
    }
    let _ = write!(line, " {}", plain(&finding.title, 200));
    if let Some(licence) = &finding.licence {
        let _ = write!(line, " ({})", plain(licence, 80));
    }
    if let Some(path) = &finding.file_path {
        let place = match finding.start_line {
            Some(start) if start > 0 => format!("{path}:{start}"),
            _ => path.clone(),
        };
        let _ = write!(line, " in {}", code(&place, 300));
    }
    if !finding.fixed_versions.is_empty() {
        let versions: Vec<String> = finding
            .fixed_versions
            .iter()
            .take(3)
            .map(|version| code(version, 60))
            .collect();
        let _ = write!(line, ", fixed in {}", versions.join(" or "));
    }
    if finding.known_exploited {
        line.push_str(" (known exploited)");
    }
    line
}

/// The comment's Markdown: up to 20 findings grouped by kind (severity, file
/// and line, fixed version), the rest behind `link`; counts only for a
/// public repository; "all clear" when nothing is introduced. `None` when
/// there is nothing to say and no earlier comment to turn into "all clear".
pub(crate) fn render_comment(
    introduced: &[IntroducedFinding],
    public_repository: bool,
    link: &str,
    had_comment: bool,
) -> Option<String> {
    if introduced.is_empty() {
        if !had_comment {
            return None;
        }
        return Some(format!(
            "{COMMENT_MARKER}\n## WeldMerge Security\n\nAll clear: this pull request introduces no new security findings.\n\n[View in WeldMerge]({link})\n"
        ));
    }
    let total = introduced.len();
    let mut out = format!("{COMMENT_MARKER}\n## WeldMerge Security\n\n");
    let _ = write!(
        out,
        "This pull request introduces {total} new security finding{} ({}).\n\n",
        if total == 1 { "" } else { "s" },
        counts_line(introduced)
    );
    if public_repository {
        // Counts only: the repository is public, and so is its comment.
        for (kind, heading) in KINDS {
            let count = introduced
                .iter()
                .filter(|finding| finding.kind == kind)
                .count();
            if count > 0 {
                let _ = writeln!(out, "- {heading}: {count}");
            }
        }
        let _ = write!(out, "\n[View the findings in WeldMerge]({link})\n");
        return Some(out);
    }
    let mut listed = 0;
    for (kind, heading) in KINDS {
        let mut group: Vec<&IntroducedFinding> = introduced
            .iter()
            .filter(|finding| finding.kind == kind)
            .collect();
        if group.is_empty() || listed >= COMMENT_FINDINGS {
            continue;
        }
        group.sort_by_key(|finding| severity_rank(&finding.severity));
        let room = COMMENT_FINDINGS - listed;
        let _ = write!(out, "### {heading} ({})\n\n", group.len());
        for finding in group.iter().take(room) {
            let _ = writeln!(out, "{}", finding_line(finding));
        }
        listed += group.len().min(room);
        out.push('\n');
    }
    if total > listed {
        let _ = writeln!(
            out,
            "…and {} more in [WeldMerge]({link}).\n",
            total - listed
        );
    } else {
        let _ = writeln!(out, "[View in WeldMerge]({link})");
    }
    Some(out)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn finding(kind: &str, severity: &str, title: &str) -> IntroducedFinding {
        IntroducedFinding {
            kind: kind.to_owned(),
            severity: severity.to_owned(),
            fingerprint: format!("{kind}-{severity}-{title}"),
            rule_id: "r".to_owned(),
            title: title.to_owned(),
            file_path: None,
            start_line: None,
            end_line: None,
            package_name: None,
            installed_version: None,
            fixed_versions: Vec::new(),
            licence: None,
            secret_preview: None,
            known_exploited: false,
            from_range: false,
            development: false,
        }
    }

    #[test]
    fn nothing_introduced_says_nothing_or_all_clear() {
        assert_eq!(render_comment(&[], false, "https://w/x", false), None);
        let clear = render_comment(&[], false, "https://w/x", true).expect("all clear");
        assert!(clear.starts_with(COMMENT_MARKER));
        assert!(clear.contains("All clear"));
        assert!(clear.contains("https://w/x"));
    }

    #[test]
    fn groups_by_kind_with_severity_location_and_fix() {
        let mut dependency = finding("dependency", "high", "Prototype pollution");
        dependency.package_name = Some("lodash".to_owned());
        dependency.installed_version = Some("4.17.20".to_owned());
        dependency.fixed_versions = vec!["4.17.21".to_owned()];
        dependency.file_path = Some("package-lock.json".to_owned());
        let mut secret = finding("secret", "critical", "AWS access key");
        secret.file_path = Some("src/config.ts".to_owned());
        secret.start_line = Some(12);
        secret.secret_preview = Some("AKIA…WXYZ".to_owned());
        let comment =
            render_comment(&[dependency, secret], false, "https://w/x", false).expect("a comment");
        assert!(comment.contains("### Vulnerable dependencies (1)"));
        assert!(comment.contains("### Secrets (1)"));
        assert!(comment.contains("**High** `lodash@4.17.20` Prototype pollution"));
        assert!(comment.contains("fixed in `4.17.21`"));
        assert!(comment.contains("in `src/config.ts:12`"));
        assert!(comment.contains("1 critical, 1 high"));
        // A preview is at most what a comment may carry: it carries none.
        assert!(!comment.contains("AKIA"));
        assert!(
            comment.find("Vulnerable").expect("deps") < comment.find("Secrets").expect("secrets")
        );
    }

    #[test]
    fn lists_twenty_and_links_the_rest() {
        let many: Vec<IntroducedFinding> = (0..25)
            .map(|i| finding("code", "medium", &format!("Issue {i}")))
            .collect();
        let comment = render_comment(&many, false, "https://w/x", false).expect("a comment");
        assert_eq!(comment.matches("\n- **Medium**").count(), 20);
        assert!(comment.contains("…and 5 more in [WeldMerge](https://w/x)"));
    }

    #[test]
    fn a_public_repository_gets_counts_only() {
        let mut dependency = finding("dependency", "high", "Prototype pollution");
        dependency.package_name = Some("lodash".to_owned());
        let secret = finding("secret", "critical", "AWS access key");
        let comment =
            render_comment(&[dependency, secret], true, "https://w/x", false).expect("a comment");
        assert!(comment.contains("- Vulnerable dependencies: 1"));
        assert!(comment.contains("- Secrets: 1"));
        assert!(comment.contains("https://w/x"));
        assert!(!comment.contains("lodash"));
        assert!(!comment.contains("AWS access key"));
    }

    #[test]
    fn scanned_text_cannot_inject_markup_or_mentions() {
        let hostile = finding(
            "code",
            "low",
            "[click](http://evil) @everyone <b>x</b>\nnext",
        );
        let comment = render_comment(&[hostile], false, "https://w/x", false).expect("a comment");
        assert!(!comment.contains("[click]"));
        assert!(!comment.contains("@everyone"));
        assert!(!comment.contains("<b>"));
        assert!(comment.contains("@\u{200b}everyone"));
    }
}
