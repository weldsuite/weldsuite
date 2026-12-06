//! Provider events into scans: a push to the default branch of a scanned
//! repository (all four providers), and a pull request opened, reopened,
//! made ready for review or given a new head sha. Also the hook updates when
//! scanning is turned on (GitLab `push_events`, Bitbucket `repo:push`, Azure
//! DevOps' `git.push` subscription).
//!
//! Owner: agent D (providers). [`ensure_push_hook`]'s signature is shared
//! with agent C's repository toggle: keep it.
//!
//! The decisions are pure functions ([`push_branch`],
//! [`should_scan_pull_request`], [`fork_allowed`]); the `on_*` functions read
//! what they need and hand a [`ScanOrder`] to [`super::scans::enqueue`], which
//! owns the rest of the policy (scanning on, pull request scans on, rate
//! limits, duplicates, "latest wins"). A scan that can't be started never
//! fails the delivery it came with: the mirror sync is the delivery's job.

use sea_orm::sea_query::Expr;
use sea_orm::{ColumnTrait, EntityTrait, QueryFilter};
use serde_json::Value;
use weldsuite_db::{PgPool, orm, utc_now};
use weldsuite_schema::tenant::merge_repositories;

use super::model::{Enqueued, ScanOrder, ScanTrigger};
use super::policy::Policy;
use crate::connections::find_connection;
use crate::credentials::adapter_context;
use crate::db::{Row, opt_text, text};
use crate::hooks::HookContext;
use crate::providers::shared::trim_trailing_slashes;
use crate::providers::{
    self, AdapterContext, RepositoryRef, WebhookTarget, azure_devops, bitbucket_security,
    gitlab_security,
};
use crate::webhooks::webhook_secret_of;
use crate::{MergeError, MergeState, Overrides};

// ── Pure rules ──────────────────────────────────────────────────────────────

/// A git object id that means "no commit" (a branch created or deleted).
fn is_zero_id(id: &str) -> bool {
    !id.is_empty() && id.bytes().all(|b| b == b'0')
}

/// The branch of a pushed ref when the push is one a scan follows: a branch
/// (never a tag) that still exists, and that is the repository's default
/// branch.
pub(crate) fn push_branch<'a>(
    git_ref: &'a str,
    after: &str,
    default_branch: Option<&str>,
) -> Option<&'a str> {
    let branch = git_ref.strip_prefix("refs/heads/")?;
    if after.is_empty() || is_zero_id(after) {
        return None;
    }
    (default_branch? == branch).then_some(branch)
}

/// The part of a mirrored pull request a scan decision reads.
#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) struct PullRequestState {
    pub(crate) open: bool,
    pub(crate) draft: bool,
    pub(crate) head_sha: Option<String>,
}

impl PullRequestState {
    /// From a mirror row.
    pub(crate) fn of(row: &Row) -> Self {
        Self {
            open: row.get("state").and_then(Value::as_str) == Some("open"),
            draft: row.get("draft").and_then(Value::as_bool).unwrap_or(false),
            head_sha: opt_text(row, "headSha").filter(|sha| !sha.is_empty()),
        }
    }
}

/// Whether the change from `before` (none: a pull request seen for the first
/// time) to `after` is one that starts a scan: opened, reopened, made ready
/// for review, or a new head sha. A draft is not scanned until it is ready.
pub(crate) fn should_scan_pull_request(
    before: Option<&PullRequestState>,
    after: &PullRequestState,
) -> bool {
    if !after.open || after.draft || after.head_sha.is_none() {
        return false;
    }
    match before {
        None => true,
        Some(before) => !before.open || before.draft || before.head_sha != after.head_sha,
    }
}

/// Whether a pull request from a fork may be scanned (the workspace policy's
/// `scan_fork_pull_requests`); one from the repository itself always may.
pub(crate) fn fork_allowed(fork: bool, scan_forks: bool) -> bool {
    !fork || scan_forks
}

/// Scanning is on for the repository row.
fn scanning_on(repository: &Row) -> bool {
    repository.get("securityScan").and_then(Value::as_bool) == Some(true)
}

// ── Events ──────────────────────────────────────────────────────────────────

/// A push: a scan of the new head, with the pushed range's diff, when it was
/// to the default branch of a repository that is scanned. `None` when the
/// push is not one a scan follows.
pub(crate) async fn on_push(
    hooks: &HookContext,
    repository: &Row,
    git_ref: &str,
    before: Option<&str>,
    after: &str,
) -> Result<Option<Enqueued>, MergeError> {
    if !scanning_on(repository) || hooks.state.security.is_none() {
        return Ok(None);
    }
    let default = opt_text(repository, "defaultBranch");
    let Some(branch) = push_branch(git_ref, after, default.as_deref()) else {
        return Ok(None);
    };
    let before = before.filter(|sha| !sha.is_empty() && !is_zero_id(sha));
    let order = ScanOrder {
        repository_id: text(repository, "id").to_owned(),
        trigger: ScanTrigger::Push,
        pull_request_id: None,
        git_ref: Some(branch.to_owned()),
        commit_sha: Some(after.to_owned()),
        base_sha: before.map(str::to_owned),
        requested_by_user_id: None,
    };
    let enqueued = super::scans::enqueue(
        &hooks.state,
        &hooks.db,
        &hooks.workspace_id,
        &hooks.events,
        order,
    )
    .await?;
    Ok(Some(enqueued))
}

/// A pull request that was just mirrored: `before` is its mirror row as it
/// was (none: new), `after` as it is now. `fork` comes from the delivery; a
/// pull request from a fork is scanned only when the policy allows it.
/// `base_sha` is the delivery's base commit when it names one; otherwise the
/// base branch's head is read from the provider.
pub(crate) async fn on_pull_request(
    hooks: &HookContext,
    repository: &Row,
    connection: Option<&Row>,
    before: Option<&Row>,
    after: &Row,
    fork: bool,
    base_sha: Option<String>,
) -> Result<Option<Enqueued>, MergeError> {
    if !scanning_on(repository) || hooks.state.security.is_none() {
        return Ok(None);
    }
    let after_state = PullRequestState::of(after);
    let before_state = before.map(PullRequestState::of);
    if !should_scan_pull_request(before_state.as_ref(), &after_state) {
        return Ok(None);
    }
    let policy = Policy::load(&hooks.db).await?;
    if !fork_allowed(fork, policy.scan_fork_pull_requests) {
        return Ok(Some(Enqueued::Skipped("fork_off")));
    }
    let base_ref = opt_text(after, "baseRef");
    let base_sha = match base_sha.filter(|sha| !sha.is_empty()) {
        Some(sha) => Some(sha),
        None => match (connection, base_ref.as_deref()) {
            (Some(connection), Some(branch)) => {
                base_head(hooks, repository, connection, branch).await
            }
            _ => None,
        },
    };
    let order = ScanOrder {
        repository_id: text(repository, "id").to_owned(),
        trigger: ScanTrigger::PullRequest,
        pull_request_id: Some(text(after, "id").to_owned()),
        git_ref: opt_text(after, "headRef"),
        commit_sha: after_state.head_sha,
        base_sha,
        requested_by_user_id: None,
    };
    let enqueued = super::scans::enqueue(
        &hooks.state,
        &hooks.db,
        &hooks.workspace_id,
        &hooks.events,
        order,
    )
    .await?;
    Ok(Some(enqueued))
}

/// The base branch's head, read from the provider; `None` when it can't be
/// (the scan then runs without a diff base and reads the pull request's own
/// range from the provider).
async fn base_head(
    hooks: &HookContext,
    repository: &Row,
    connection: &Row,
    branch: &str,
) -> Option<String> {
    let ctx = adapter_context(&hooks.db, &hooks.state, &hooks.overrides, connection, None)
        .await
        .ok()?;
    super::source::branch_head(&ctx, &RepositoryRef::of(repository), branch)
        .await
        .ok()
        .flatten()
}

/// Logs a scan that could not be started; the delivery goes on.
pub(crate) fn log_failure(error: &MergeError, what: &str) {
    tracing::error!(?error, "merge: could not start a scan for {what}");
}

// ── Provider hooks ──────────────────────────────────────────────────────────

/// `{base}/webhooks/merge/{provider}/{key}`: the URL the repository's hook
/// was registered with.
fn hook_url(base: Option<String>, provider: &str, key: &str) -> String {
    format!(
        "{}/webhooks/merge/{provider}/{key}",
        trim_trailing_slashes(&base.unwrap_or_default())
    )
}

/// Makes sure the repository's provider hook delivers pushes (called when
/// scanning is turned on). GitHub's App delivers pushes itself: nothing to
/// do there. A repository without a registered hook is left alone: the
/// nightly rematch and *Scan now* still work, pushes don't start scans.
pub(crate) async fn ensure_push_hook(
    state: &MergeState,
    overrides: &Overrides,
    db: &PgPool,
    repository: &Row,
) -> Result<(), MergeError> {
    let provider = text(repository, "provider");
    if !providers::registers_webhooks(provider) {
        return Ok(());
    }
    let (Some(webhook_id), Some(key)) = (
        opt_text(repository, "webhookId"),
        opt_text(repository, "webhookKey"),
    ) else {
        tracing::warn!(provider, "merge: a scanned repository has no webhook");
        return Ok(());
    };
    let Some(connection) = find_connection(db, text(repository, "connectionId")).await? else {
        return Ok(());
    };
    let ctx: AdapterContext = adapter_context(db, state, overrides, &connection, None).await?;
    let reference = RepositoryRef::of(repository);
    let url = hook_url(ctx.env("WEBHOOK_BASE_URL"), provider, &key);
    let secret = webhook_secret_of(&overrides.keyring(state), repository);
    match provider {
        "gitlab" => {
            let secret = secret.ok_or_else(|| {
                MergeError::Unexpected("the repository's webhook secret cannot be read".to_owned())
            })?;
            gitlab_security::ensure_push_hook(&ctx, &reference, &webhook_id, &url, &secret).await
        }
        "bitbucket" => {
            bitbucket_security::ensure_push_hook(&ctx, &reference, &webhook_id, &url).await
        }
        "azure_devops" => {
            let secret = secret.ok_or_else(|| {
                MergeError::Unexpected("the repository's webhook secret cannot be read".to_owned())
            })?;
            let target = WebhookTarget { url, secret };
            let updated =
                azure_devops::ensure_push_subscription(&ctx, &reference, &target, &webhook_id)
                    .await?;
            if updated != webhook_id {
                merge_repositories::Entity::update_many()
                    .col_expr(merge_repositories::Column::WebhookId, Expr::value(updated))
                    .col_expr(
                        merge_repositories::Column::UpdatedAt,
                        Expr::value(utc_now().assume_utc()),
                    )
                    .filter(merge_repositories::Column::Id.eq(text(repository, "id")))
                    .exec(&orm(db))
                    .await?;
            }
            Ok(())
        }
        _ => Ok(()),
    }
}

#[cfg(test)]
mod tests {
    use serde_json::json;

    use super::*;

    const SHA_A: &str = "1111111111111111111111111111111111111111";
    const SHA_B: &str = "2222222222222222222222222222222222222222";
    const ZERO: &str = "0000000000000000000000000000000000000000";

    fn state(open: bool, draft: bool, head: Option<&str>) -> PullRequestState {
        PullRequestState {
            open,
            draft,
            head_sha: head.map(str::to_owned),
        }
    }

    #[test]
    fn a_push_follows_only_the_default_branch() {
        assert_eq!(
            push_branch("refs/heads/main", SHA_A, Some("main")),
            Some("main")
        );
        assert_eq!(push_branch("refs/heads/dev", SHA_A, Some("main")), None);
        assert_eq!(push_branch("refs/tags/main", SHA_A, Some("main")), None);
        assert_eq!(push_branch("refs/heads/main", ZERO, Some("main")), None);
        assert_eq!(push_branch("refs/heads/main", "", Some("main")), None);
        assert_eq!(push_branch("refs/heads/main", SHA_A, None), None);
        assert_eq!(
            push_branch("refs/heads/release/1.0", SHA_A, Some("release/1.0")),
            Some("release/1.0")
        );
    }

    #[test]
    fn a_pull_request_scans_when_opened_reopened_ready_or_moved() {
        let open = state(true, false, Some(SHA_A));
        // Opened.
        assert!(should_scan_pull_request(None, &open));
        // Nothing changed (a label, a comment, a review).
        assert!(!should_scan_pull_request(Some(&open), &open));
        // A new head sha.
        assert!(should_scan_pull_request(
            Some(&open),
            &state(true, false, Some(SHA_B))
        ));
        // Reopened.
        assert!(should_scan_pull_request(
            Some(&state(false, false, Some(SHA_A))),
            &open
        ));
        // Made ready for review.
        assert!(should_scan_pull_request(
            Some(&state(true, true, Some(SHA_A))),
            &open
        ));
    }

    #[test]
    fn a_draft_a_closed_or_headless_pull_request_does_not_scan() {
        assert!(!should_scan_pull_request(
            None,
            &state(true, true, Some(SHA_A))
        ));
        assert!(!should_scan_pull_request(
            None,
            &state(false, false, Some(SHA_A))
        ));
        assert!(!should_scan_pull_request(None, &state(true, false, None)));
        // A new head on a draft waits for it to be ready.
        assert!(!should_scan_pull_request(
            Some(&state(true, true, Some(SHA_A))),
            &state(true, true, Some(SHA_B))
        ));
    }

    #[test]
    fn forks_follow_the_policy() {
        assert!(fork_allowed(false, false));
        assert!(fork_allowed(false, true));
        assert!(fork_allowed(true, true));
        assert!(!fork_allowed(true, false));
    }

    #[test]
    fn the_state_is_read_off_a_mirror_row() {
        let row = json!({ "state": "open", "draft": true, "headSha": SHA_A });
        assert_eq!(PullRequestState::of(&row), state(true, true, Some(SHA_A)));
        let closed = json!({ "state": "merged", "draft": false, "headSha": "" });
        assert_eq!(PullRequestState::of(&closed), state(false, false, None));
    }

    #[test]
    fn the_hook_url_is_the_registered_one() {
        assert_eq!(
            hook_url(Some("https://api.example.com/".to_owned()), "gitlab", "k1"),
            "https://api.example.com/webhooks/merge/gitlab/k1"
        );
    }

    #[test]
    fn scanning_must_be_on() {
        assert!(scanning_on(&json!({ "securityScan": true })));
        assert!(!scanning_on(&json!({ "securityScan": false })));
        assert!(!scanning_on(&json!({})));
    }
}
