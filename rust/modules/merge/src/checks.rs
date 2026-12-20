//! A pull request's checks, one by one: what `GET /pull-requests/:id/checks`
//! answers ([`crate::review::checks`]). Each provider reports them its own
//! way: GitHub as check runs and commit statuses, GitLab as commit statuses
//! (its pipeline jobs among them), Bitbucket as commit statuses, Azure DevOps
//! as pull request statuses and branch policy evaluations. The adapters read
//! them live ([`crate::providers::list_checks`]) and the mappers here turn
//! them into one shape. Nothing is stored: the mirror keeps only the combined
//! `checks_status`, written by sync.

use std::cmp::Ordering;

use serde_json::{Value, json};

use crate::providers::shared::id_string;

/// The most checks a pull request lists.
pub(crate) const MAX_CHECKS: usize = 300;

/// One check of a pull request's head commit (`MergePullRequestCheck`).
#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) struct Check {
    /// Unique within the list: the provider's id, prefixed by its kind.
    pub(crate) id: String,
    pub(crate) name: String,
    /// `MERGE_CHECK_STATUSES`: pending, success, failure, cancelled,
    /// skipped or neutral.
    pub(crate) status: &'static str,
    /// What reported it: a GitHub App, an Azure DevOps genre or policy type.
    pub(crate) source: Option<String>,
    /// The provider's own one-line summary.
    pub(crate) description: Option<String>,
    /// The run on the provider.
    pub(crate) url: Option<String>,
    pub(crate) started_at: Option<String>,
    pub(crate) completed_at: Option<String>,
}

impl Check {
    pub(crate) fn to_json(&self) -> Value {
        json!({
            "id": self.id,
            "name": self.name,
            "status": self.status,
            "source": self.source,
            "description": self.description,
            "url": self.url,
            "startedAt": self.started_at,
            "completedAt": self.completed_at,
        })
    }
}

/// A non-empty string member.
fn text_of(value: &Value, key: &str) -> Option<String> {
    value
        .get(key)
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|text| !text.is_empty())
        .map(str::to_owned)
}

/// A non-empty string at a JSON pointer.
fn text_at(value: &Value, pointer: &str) -> Option<String> {
    value
        .pointer(pointer)
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|text| !text.is_empty())
        .map(str::to_owned)
}

/// A link member, kept only when it is an http(s) URL: whoever posts a
/// commit status chooses its link, and it is shown as one.
fn link_of(value: &Value, key: &str) -> Option<String> {
    text_of(value, key).filter(|link| {
        let start = link.get(..8).unwrap_or(link).to_ascii_lowercase();
        start.starts_with("https://") || start.starts_with("http://")
    })
}

fn id_of(kind: &str, value: &Value, key: &str) -> String {
    format!(
        "{kind}:{}",
        id_string(value.get(key)).unwrap_or_else(|| "unknown".to_owned())
    )
}

/// The time a check finished: only once it is no longer running.
fn finished(status: &'static str, at: Option<String>) -> Option<String> {
    (status != "pending").then_some(at).flatten()
}

// ── GitHub ──────────────────────────────────────────────────────────────────

/// A GitHub check run's result: its conclusion once completed.
fn github_run_status(run: &Value) -> &'static str {
    if run.get("status").and_then(Value::as_str) != Some("completed") {
        return "pending";
    }
    match run.get("conclusion").and_then(Value::as_str) {
        Some("success") => "success",
        Some("failure" | "timed_out" | "action_required" | "startup_failure") => "failure",
        Some("cancelled") => "cancelled",
        Some("skipped") => "skipped",
        // neutral, stale, or none yet
        _ => "neutral",
    }
}

/// A GitHub check run (`GET /repos/:repo/commits/:sha/check-runs`).
pub(crate) fn github_run(run: &Value) -> Check {
    let status = github_run_status(run);
    Check {
        id: id_of("run", run, "id"),
        name: text_of(run, "name").unwrap_or_else(|| "Check".to_owned()),
        status,
        source: text_at(run, "/app/name"),
        description: text_at(run, "/output/title"),
        url: link_of(run, "html_url").or_else(|| link_of(run, "details_url")),
        started_at: text_of(run, "started_at"),
        completed_at: finished(status, text_of(run, "completed_at")),
    }
}

/// A GitHub commit status (`GET /repos/:repo/commits/:sha/status`), what
/// older integrations report instead of a check run.
pub(crate) fn github_status(row: &Value) -> Check {
    let status = match row.get("state").and_then(Value::as_str) {
        Some("success") => "success",
        Some("failure" | "error") => "failure",
        Some("pending") => "pending",
        _ => "neutral",
    };
    Check {
        id: id_of("status", row, "id"),
        name: text_of(row, "context").unwrap_or_else(|| "Status".to_owned()),
        status,
        source: None,
        description: text_of(row, "description"),
        url: link_of(row, "target_url"),
        started_at: text_of(row, "created_at"),
        completed_at: finished(status, text_of(row, "updated_at")),
    }
}

// ── GitLab ──────────────────────────────────────────────────────────────────

/// A GitLab commit status (`GET /projects/:id/repository/commits/:sha/statuses`):
/// a pipeline job or an external status. A job allowed to fail that failed
/// reads as neutral, the way GitLab shows it as a warning.
pub(crate) fn gitlab_status(row: &Value) -> Check {
    let allowed_to_fail = row.get("allow_failure") == Some(&Value::Bool(true));
    let status = match row.get("status").and_then(Value::as_str) {
        Some("success") => "success",
        Some("failed") if allowed_to_fail => "neutral",
        Some("failed") => "failure",
        Some("canceled" | "canceling") => "cancelled",
        Some("skipped") => "skipped",
        Some(
            "created"
            | "pending"
            | "running"
            | "preparing"
            | "waiting_for_resource"
            | "scheduled"
            | "waiting_for_callback",
        ) => "pending",
        // manual: waiting for someone to start it
        _ => "neutral",
    };
    Check {
        id: id_of("status", row, "id"),
        name: text_of(row, "name").unwrap_or_else(|| "Job".to_owned()),
        status,
        source: None,
        description: text_of(row, "description"),
        url: link_of(row, "target_url"),
        started_at: text_of(row, "started_at").or_else(|| text_of(row, "created_at")),
        completed_at: finished(status, text_of(row, "finished_at")),
    }
}

// ── Bitbucket ───────────────────────────────────────────────────────────────

/// A Bitbucket commit status (`GET /repositories/:repo/commit/:sha/statuses`).
pub(crate) fn bitbucket_status(row: &Value) -> Check {
    let status = match row.get("state").and_then(Value::as_str) {
        Some("SUCCESSFUL") => "success",
        Some("FAILED") => "failure",
        Some("INPROGRESS") => "pending",
        Some("STOPPED") => "cancelled",
        _ => "neutral",
    };
    let key = text_of(row, "key");
    Check {
        id: format!(
            "status:{}",
            key.clone().unwrap_or_else(|| "unknown".to_owned())
        ),
        name: text_of(row, "name")
            .or(key)
            .unwrap_or_else(|| "Status".to_owned()),
        status,
        source: None,
        description: text_of(row, "description"),
        url: link_of(row, "url"),
        started_at: text_of(row, "created_on"),
        completed_at: finished(status, text_of(row, "updated_on")),
    }
}

// ── Azure DevOps ────────────────────────────────────────────────────────────

/// An Azure DevOps pull request status (`GET …/pullRequests/:n/statuses`).
pub(crate) fn azure_status(row: &Value) -> Check {
    let status = match row.get("state").and_then(Value::as_str) {
        Some("succeeded") => "success",
        Some("failed" | "error") => "failure",
        Some("pending") => "pending",
        Some("notApplicable") => "skipped",
        _ => "neutral",
    };
    Check {
        id: id_of("status", row, "id"),
        name: text_at(row, "/context/name").unwrap_or_else(|| "Status".to_owned()),
        status,
        source: text_at(row, "/context/genre"),
        description: text_of(row, "description"),
        url: link_of(row, "targetUrl"),
        started_at: text_of(row, "creationDate"),
        completed_at: finished(status, text_of(row, "updatedDate")),
    }
}

/// The latest status of each context: a pull request keeps every status
/// posted across its iterations.
pub(crate) fn latest_azure_statuses(rows: &[Value]) -> Vec<&Value> {
    let mut latest: Vec<&Value> = Vec::new();
    let context = |row: &Value| {
        (
            text_at(row, "/context/genre"),
            text_at(row, "/context/name"),
        )
    };
    let id = |row: &Value| row.get("id").and_then(Value::as_f64).unwrap_or(0.0);
    for row in rows {
        match latest.iter_mut().find(|kept| context(kept) == context(row)) {
            Some(kept) if id(row) > id(kept) => *kept = row,
            Some(_) => {}
            None => latest.push(row),
        }
    }
    latest
}

/// An Azure DevOps branch policy evaluation (`GET _apis/policy/evaluations`):
/// a build validation, required reviewers and the like. `build_url` makes the
/// link of a build validation from its build id.
pub(crate) fn azure_policy(row: &Value, build_url: impl Fn(&str) -> String) -> Check {
    let status = match row.get("status").and_then(Value::as_str) {
        Some("approved") => "success",
        Some("rejected" | "broken") => "failure",
        Some("queued" | "running") => "pending",
        Some("notApplicable") => "skipped",
        _ => "neutral",
    };
    let kind = text_at(row, "/configuration/type/displayName");
    let build = row
        .pointer("/context/buildId")
        .and_then(|id| id_string(Some(id)));
    Check {
        id: id_of("policy", row, "evaluationId"),
        name: text_at(row, "/configuration/settings/displayName")
            .or_else(|| text_at(row, "/context/buildDefinitionName"))
            .or_else(|| kind.clone())
            .unwrap_or_else(|| "Policy".to_owned()),
        status,
        source: kind,
        description: None,
        url: build.as_deref().map(build_url),
        started_at: text_of(row, "startedDate"),
        completed_at: finished(status, text_of(row, "completedDate")),
    }
}

// ── The list ────────────────────────────────────────────────────────────────

/// `MergeChecksStatus` of the whole list: any failure wins, then anything
/// still running, then a success; `None` without checks. The rule the mirror's
/// `checks_status` follows ([`crate::github::combine_check_suites`]).
pub(crate) fn summary(checks: &[Check]) -> Option<&'static str> {
    if checks.is_empty() {
        return None;
    }
    let has = |status: &str| checks.iter().any(|check| check.status == status);
    Some(if has("failure") {
        "failure"
    } else if has("pending") {
        "pending"
    } else if has("success") {
        "success"
    } else {
        "neutral"
    })
}

/// Where a result sorts: what needs attention first.
fn rank(status: &str) -> usize {
    [
        "failure",
        "pending",
        "success",
        "neutral",
        "cancelled",
        "skipped",
    ]
    .iter()
    .position(|s| *s == status)
    .unwrap_or(usize::MAX)
}

/// Failing checks first, then running ones, then the rest; by name within a
/// result. Capped at [`MAX_CHECKS`].
pub(crate) fn ordered(mut checks: Vec<Check>) -> Vec<Check> {
    checks.sort_by(|a, b| {
        rank(a.status).cmp(&rank(b.status)).then_with(|| {
            let by_name = a.name.to_lowercase().cmp(&b.name.to_lowercase());
            if by_name == Ordering::Equal {
                a.id.cmp(&b.id)
            } else {
                by_name
            }
        })
    });
    checks.truncate(MAX_CHECKS);
    checks
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_github_run_reads_its_conclusion_once_completed() {
        let run = json!({
            "id": 101,
            "name": "build",
            "status": "completed",
            "conclusion": "timed_out",
            "html_url": "https://github.com/acme/app/runs/101",
            "details_url": "https://ci.example.com/101",
            "started_at": "2026-12-20T10:00:00Z",
            "completed_at": "2026-12-20T10:05:00Z",
            "app": { "name": "GitHub Actions" },
            "output": { "title": "1 test failed" },
        });
        assert_eq!(
            github_run(&run),
            Check {
                id: "run:101".to_owned(),
                name: "build".to_owned(),
                status: "failure",
                source: Some("GitHub Actions".to_owned()),
                description: Some("1 test failed".to_owned()),
                url: Some("https://github.com/acme/app/runs/101".to_owned()),
                started_at: Some("2026-12-20T10:00:00Z".to_owned()),
                completed_at: Some("2026-12-20T10:05:00Z".to_owned()),
            }
        );
        let running = json!({ "id": 7, "name": "lint", "status": "in_progress", "conclusion": null, "completed_at": null });
        assert_eq!(github_run(&running).status, "pending");
        for (conclusion, status) in [
            ("success", "success"),
            ("cancelled", "cancelled"),
            ("skipped", "skipped"),
            ("neutral", "neutral"),
            ("stale", "neutral"),
            ("action_required", "failure"),
        ] {
            let run =
                json!({ "id": 1, "name": "x", "status": "completed", "conclusion": conclusion });
            assert_eq!(github_run(&run).status, status, "{conclusion}");
        }
    }

    #[test]
    fn a_github_status_is_a_check_too() {
        let row = json!({
            "id": 9,
            "context": "ci/legacy",
            "state": "error",
            "description": "Build errored",
            "target_url": "https://ci.example.com/9",
            "created_at": "2026-12-20T10:00:00Z",
            "updated_at": "2026-12-20T10:01:00Z",
        });
        let check = github_status(&row);
        assert_eq!(check.id, "status:9");
        assert_eq!(check.name, "ci/legacy");
        assert_eq!(check.status, "failure");
        assert_eq!(check.completed_at.as_deref(), Some("2026-12-20T10:01:00Z"));
        let pending = json!({ "id": 10, "context": "deploy", "state": "pending", "updated_at": "2026-12-20T10:01:00Z" });
        assert_eq!(github_status(&pending).completed_at, None);
    }

    #[test]
    fn only_an_http_link_is_kept() {
        let link = |url: &str| github_status(&json!({ "id": 1, "target_url": url })).url;
        assert_eq!(
            link("https://ci.example.com/1").as_deref(),
            Some("https://ci.example.com/1")
        );
        assert_eq!(
            link("HTTP://ci.example.com/1").as_deref(),
            Some("HTTP://ci.example.com/1")
        );
        assert_eq!(link("javascript:alert(1)"), None);
        assert_eq!(link("data:text/html,hi"), None);
        assert_eq!(link("https:no-slashes"), None);
        assert_eq!(link(""), None);
    }

    #[test]
    fn gitlab_bitbucket_and_azure_statuses_map_to_the_same_results() {
        let job = |status: &str, allow_failure: bool| {
            gitlab_status(&json!({ "id": 3, "name": "test", "status": status, "allow_failure": allow_failure }))
                .status
        };
        assert_eq!(job("failed", false), "failure");
        assert_eq!(job("failed", true), "neutral");
        assert_eq!(job("running", false), "pending");
        assert_eq!(job("canceled", false), "cancelled");
        assert_eq!(job("manual", false), "neutral");

        let bitbucket = bitbucket_status(&json!({
            "key": "pipeline-1",
            "name": "Pipeline #1",
            "state": "STOPPED",
            "url": "https://bitbucket.org/acme/app/pipelines/1",
        }));
        assert_eq!(bitbucket.id, "status:pipeline-1");
        assert_eq!(bitbucket.name, "Pipeline #1");
        assert_eq!(bitbucket.status, "cancelled");

        let azure = azure_status(&json!({
            "id": 2,
            "state": "succeeded",
            "context": { "name": "build", "genre": "continuous-integration" },
            "targetUrl": "https://dev.azure.com/acme/_build/2",
        }));
        assert_eq!(azure.name, "build");
        assert_eq!(azure.source.as_deref(), Some("continuous-integration"));
        assert_eq!(azure.status, "success");
    }

    #[test]
    fn azure_keeps_the_latest_status_per_context_and_links_build_policies() {
        let rows = [
            json!({ "id": 1, "state": "failed", "context": { "name": "build", "genre": "ci" } }),
            json!({ "id": 3, "state": "succeeded", "context": { "name": "build", "genre": "ci" } }),
            json!({ "id": 2, "state": "pending", "context": { "name": "lint", "genre": "ci" } }),
        ];
        let latest = latest_azure_statuses(&rows);
        assert_eq!(latest.len(), 2);
        assert_eq!(latest[0]["id"], 3);
        assert_eq!(latest[1]["id"], 2);

        let policy = azure_policy(
            &json!({
                "evaluationId": "e-1",
                "status": "running",
                "configuration": {
                    "type": { "displayName": "Build" },
                    "settings": { "displayName": "PR build" },
                },
                "context": { "buildId": 77 },
            }),
            |id| format!("https://dev.azure.com/acme/web/_build/results?buildId={id}"),
        );
        assert_eq!(policy.id, "policy:e-1");
        assert_eq!(policy.name, "PR build");
        assert_eq!(policy.source.as_deref(), Some("Build"));
        assert_eq!(policy.status, "pending");
        assert_eq!(
            policy.url.as_deref(),
            Some("https://dev.azure.com/acme/web/_build/results?buildId=77")
        );
    }

    fn check(name: &str, status: &'static str) -> Check {
        Check {
            id: format!("run:{name}"),
            name: name.to_owned(),
            status,
            source: None,
            description: None,
            url: None,
            started_at: None,
            completed_at: None,
        }
    }

    #[test]
    fn the_summary_puts_a_failure_before_anything_running() {
        assert_eq!(summary(&[]), None);
        assert_eq!(
            summary(&[check("a", "success"), check("b", "pending")]),
            Some("pending")
        );
        assert_eq!(
            summary(&[check("a", "pending"), check("b", "failure")]),
            Some("failure")
        );
        assert_eq!(
            summary(&[check("a", "skipped"), check("b", "success")]),
            Some("success")
        );
        assert_eq!(
            summary(&[check("a", "skipped"), check("b", "cancelled")]),
            Some("neutral")
        );
    }

    #[test]
    fn failing_checks_come_first_then_running_ones_then_by_name() {
        let names: Vec<String> = ordered(vec![
            check("Lint", "success"),
            check("deploy", "skipped"),
            check("build", "success"),
            check("test", "pending"),
            check("e2e", "failure"),
        ])
        .into_iter()
        .map(|c| c.name)
        .collect();
        assert_eq!(names, ["e2e", "test", "build", "Lint", "deploy"]);
    }
}
