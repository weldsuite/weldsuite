//! Security scanning on GitLab (gitlab.com and self-managed): the archive
//! snapshot, the compare diff, the tree, files and branch heads, the
//! `weldmerge/security` commit status and the one merge request note, all
//! with the connection's token.

use std::time::Duration;

use serde_json::{Value, json};
use weldsuite_merge_scan::ArchiveFormat;

use super::gitlab::{client, project_path};
use super::http::{
    Body, bearer, check_declared_size, content_length, ensure_ok, read_limited, send_request,
    send_streaming_raw,
};
use super::shared::{link_next, str_of};
use super::{AdapterContext, RepositoryRef};
use crate::MergeError;
use crate::github_client::encode_uri_component as encode;
use crate::security::report::{CheckState, PullRequestTarget};
use crate::security::source::{Snapshot, TreeEntry};

/// The status's name: what branch protection lists it as.
pub(crate) const STATUS_NAME: &str = "weldmerge/security";
/// Attempts at the archive when GitLab answers 429 (gitlab.com allows five a
/// minute).
const ARCHIVE_ATTEMPTS: u32 = 4;
/// The longest a 429's `Retry-After` is waited out, in seconds.
const MAX_BACKOFF_SECONDS: u64 = 65;
/// Pages of a keyset-paginated tree (100 entries each).
const MAX_TREE_PAGES: usize = 1000;

fn api_base(ctx: &AdapterContext) -> String {
    format!("{}/api/v4", super::gitlab::base(ctx.host().as_deref()))
}

/// How long to wait before the next try after a 429: the header's seconds,
/// else a growing step; never more than a minute.
fn backoff(retry_after: Option<&str>, attempt: u32) -> Duration {
    let seconds = retry_after
        .and_then(|value| value.trim().parse::<u64>().ok())
        .unwrap_or(u64::from(attempt) * 15);
    Duration::from_secs(seconds.min(MAX_BACKOFF_SECONDS))
}

pub(crate) async fn snapshot(
    ctx: &AdapterContext,
    repository: &RepositoryRef,
    sha: &str,
    max_bytes: u64,
) -> Result<Snapshot, MergeError> {
    let url = format!(
        "{}{}/repository/archive.tar.gz?sha={}",
        api_base(ctx),
        project_path(repository),
        encode(sha)
    );
    let mut headers = bearer(&ctx.access_token("gitlab")?);
    headers.push(("Accept".to_owned(), "application/gzip".to_owned()));
    let http = ctx.http()?;
    let mut attempt = 1;
    let response = loop {
        let response = send_streaming_raw(&http, "gitlab", "GET", &url, &headers).await?;
        if response.status == 429 && attempt < ARCHIVE_ATTEMPTS {
            let wait = backoff(response.header("retry-after"), attempt);
            attempt += 1;
            tokio::time::sleep(wait).await;
            continue;
        }
        break ensure_ok("gitlab", response).await?;
    };
    let length = content_length(&response);
    check_declared_size("gitlab", length, max_bytes)?;
    Ok(Snapshot {
        format: ArchiveFormat::TarGz,
        body: response.body,
        length,
    })
}

/// A file's diff with the headers a unified diff needs: GitLab before 16.5
/// sends hunks only.
fn file_diff(change: &Value) -> Option<String> {
    let diff = change.get("diff").and_then(Value::as_str)?;
    if diff.is_empty() {
        return None;
    }
    if diff.starts_with("diff --git") || diff.starts_with("--- ") {
        return Some(if diff.ends_with('\n') {
            diff.to_owned()
        } else {
            format!("{diff}\n")
        });
    }
    let new_path = str_of(change.get("new_path"))?;
    let old_path = str_of(change.get("old_path")).unwrap_or_else(|| new_path.clone());
    let added = change.get("new_file") == Some(&Value::Bool(true));
    let deleted = change.get("deleted_file") == Some(&Value::Bool(true));
    let from = if added {
        "/dev/null".to_owned()
    } else {
        format!("a/{old_path}")
    };
    let to = if deleted {
        "/dev/null".to_owned()
    } else {
        format!("b/{new_path}")
    };
    let body = if diff.ends_with('\n') {
        diff.to_owned()
    } else {
        format!("{diff}\n")
    };
    Some(format!(
        "diff --git a/{old_path} b/{new_path}\n--- {from}\n+++ {to}\n{body}"
    ))
}

pub(crate) async fn diff(
    ctx: &AdapterContext,
    repository: &RepositoryRef,
    base: &str,
    head: &str,
    max_bytes: u64,
) -> Result<Vec<u8>, MergeError> {
    let body = client(ctx)
        .get(&format!(
            "{}/repository/compare?from={}&to={}&straight=true&unidiff=true",
            project_path(repository),
            encode(base),
            encode(head)
        ))
        .await?
        .ok_or_else(|| MergeError::provider_api("gitlab", 404, "The commits were not found"))?;
    let cap = usize::try_from(max_bytes).unwrap_or(usize::MAX);
    let mut out: Vec<u8> = Vec::new();
    for change in body
        .get("diffs")
        .and_then(Value::as_array)
        .into_iter()
        .flatten()
    {
        let Some(text) = file_diff(change) else {
            continue;
        };
        if out.len() + text.len() > cap {
            break;
        }
        out.extend_from_slice(text.as_bytes());
    }
    Ok(out)
}

pub(crate) async fn tree(
    ctx: &AdapterContext,
    repository: &RepositoryRef,
    sha: &str,
) -> Result<Vec<TreeEntry>, MergeError> {
    let http = ctx.http()?;
    let headers = bearer(&ctx.access_token("gitlab")?);
    let mut url = format!(
        "{}{}/repository/tree?recursive=true&pagination=keyset&per_page=100&ref={}",
        api_base(ctx),
        project_path(repository),
        encode(sha)
    );
    let mut out: Vec<TreeEntry> = Vec::new();
    for _ in 0..MAX_TREE_PAGES {
        let response = send_request(&http, "gitlab", "GET", &url, &headers, Body::None).await?;
        let rows: Value = serde_json::from_slice(&response.body)
            .map_err(|error| MergeError::Unexpected(error.to_string()))?;
        out.extend(
            rows.as_array()
                .into_iter()
                .flatten()
                .filter(|row| row.get("type").and_then(Value::as_str) == Some("blob"))
                .filter_map(|row| {
                    Some(TreeEntry {
                        path: row.get("path")?.as_str()?.to_owned(),
                        size: None,
                    })
                }),
        );
        match response.header("link").and_then(link_next) {
            Some(next) => url = next,
            None => break,
        }
    }
    Ok(out)
}

pub(crate) async fn file(
    ctx: &AdapterContext,
    repository: &RepositoryRef,
    sha: &str,
    path: &str,
    max_bytes: u64,
) -> Result<Vec<u8>, MergeError> {
    let url = format!(
        "{}{}/repository/files/{}/raw?ref={}",
        api_base(ctx),
        project_path(repository),
        encode(path),
        encode(sha)
    );
    let mut headers = bearer(&ctx.access_token("gitlab")?);
    headers.push(("Accept".to_owned(), "*/*".to_owned()));
    let response = send_streaming_raw(&ctx.http()?, "gitlab", "GET", &url, &headers).await?;
    let mut response = ensure_ok("gitlab", response).await?;
    check_declared_size("gitlab", content_length(&response), max_bytes)?;
    read_limited("gitlab", &mut *response.body, max_bytes).await
}

pub(crate) async fn branch_head(
    ctx: &AdapterContext,
    repository: &RepositoryRef,
    branch: &str,
) -> Result<Option<String>, MergeError> {
    let body = client(ctx)
        .get(&format!(
            "{}/repository/branches/{}",
            project_path(repository),
            encode(branch)
        ))
        .await?;
    Ok(body
        .as_ref()
        .and_then(|b| b.get("commit"))
        .and_then(|c| c.get("id"))
        .and_then(Value::as_str)
        .map(str::to_owned))
}

/// The commit status: `weldmerge/security` on the head commit. GitLab has no
/// "neutral": a scan that errored is `canceled`.
pub(crate) async fn report_check(
    ctx: &AdapterContext,
    repository: &RepositoryRef,
    target: &PullRequestTarget,
    state: &CheckState,
) -> Result<Option<String>, MergeError> {
    let (status, description) = match state {
        CheckState::InProgress => ("running", "Scanning".to_owned()),
        CheckState::Completed {
            conclusion, title, ..
        } => (
            match *conclusion {
                "success" => "success",
                "failure" => "failed",
                _ => "canceled",
            },
            title.clone(),
        ),
    };
    client(ctx)
        .send(
            "POST",
            &format!(
                "{}/statuses/{}",
                project_path(repository),
                encode(&target.head_sha)
            ),
            Some(json!({
                "state": status,
                "name": STATUS_NAME,
                "description": super::github_security::clip(&description, 255),
                "target_url": target.details_url,
            })),
        )
        .await?;
    Ok(None)
}

/// The one note on the merge request: edited when it exists, created when it
/// doesn't (or was deleted).
pub(crate) async fn upsert_comment(
    ctx: &AdapterContext,
    repository: &RepositoryRef,
    target: &PullRequestTarget,
    existing: Option<&str>,
    body: &str,
) -> Result<String, MergeError> {
    let api = client(ctx);
    let notes = format!(
        "{}/merge_requests/{}/notes",
        project_path(repository),
        target.number
    );
    if let Some(id) = existing {
        match api
            .send(
                "PUT",
                &format!("{notes}/{}", encode(id)),
                Some(json!({ "body": body })),
            )
            .await
        {
            Ok(_) => return Ok(id.to_owned()),
            Err(error) if error.is_status(&[404]) => {}
            Err(error) => return Err(error),
        }
    }
    let created = api
        .send("POST", &notes, Some(json!({ "body": body })))
        .await?;
    Ok(crate::github::js_string(
        created.as_ref().and_then(|note| note.get("id")),
    ))
}

/// The registered hook, now delivering pushes: `PUT` with `push_events`,
/// resending `url` and `token` (changing the URL resets the secret).
pub(crate) async fn ensure_push_hook(
    ctx: &AdapterContext,
    repository: &RepositoryRef,
    webhook_id: &str,
    url: &str,
    token: &str,
) -> Result<(), MergeError> {
    client(ctx)
        .send(
            "PUT",
            &format!("{}/hooks/{}", project_path(repository), encode(webhook_id)),
            Some(json!({
                "url": url,
                "token": token,
                "push_events": true,
                "enable_ssl_verification": true,
            })),
        )
        .await?;
    Ok(())
}
