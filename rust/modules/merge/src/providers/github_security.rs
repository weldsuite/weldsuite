//! Security scanning on GitHub: the snapshot (a tarball fetched with a
//! one-repository, `contents: read` installation token), diffs, trees and
//! files, the *WeldMerge Security* check run, the one PR comment, and the
//! installation's *Checks* permission. Every call acts as the App.

use serde_json::{Value, json};
use weldsuite_connect_domain::github_app::fetch_installation_permissions;
use weldsuite_merge_scan::ArchiveFormat;
use weldsuite_ports::HttpResponse;

use super::http::{
    check_declared_size, content_length, ensure_ok, failure_message, read_limited, read_prefix,
};
use super::shared::encode_path;
use super::{AdapterContext, RepositoryRef};
use crate::MergeError;
use crate::github_client::{GithubClient, encode_uri_component as encode};
use crate::security::report::{Annotation, CheckState, PullRequestTarget};
use crate::security::source::{Snapshot, TreeEntry};

/// The name the check run goes by.
pub(crate) const CHECK_NAME: &str = "WeldMerge Security";
/// Annotations per request.
const ANNOTATIONS_PER_CALL: usize = 50;
const MEDIA_JSON: &str = "application/vnd.github+json";
const MEDIA_DIFF: &str = "application/vnd.github.diff";
const MEDIA_RAW: &str = "application/vnd.github.raw+json";
/// Subtree reads a truncated recursive tree may take.
const MAX_SUBTREE_READS: usize = 2000;

fn failure(response: &HttpResponse) -> MergeError {
    MergeError::provider_api(
        "github",
        response.status,
        failure_message(response.status, &response.text()),
    )
}

/// One call as the App; the answer whatever its status.
async fn call(
    client: &GithubClient,
    method: &str,
    path: &str,
    body: Option<&Value>,
    accept: &str,
) -> Result<HttpResponse, MergeError> {
    client.send_accepting(method, path, body, accept).await
}

/// A JSON read: `None` on a 404, an error on any other refusal.
async fn read_json(client: &GithubClient, path: &str) -> Result<Option<Value>, MergeError> {
    let response = call(client, "GET", path, None, MEDIA_JSON).await?;
    if response.status == 404 {
        return Ok(None);
    }
    if !response.ok() {
        return Err(failure(&response));
    }
    serde_json::from_slice(&response.body)
        .map(Some)
        .map_err(|error| MergeError::Unexpected(error.to_string()))
}

pub(crate) async fn snapshot(
    ctx: &AdapterContext,
    repository: &RepositoryRef,
    sha: &str,
    max_bytes: u64,
) -> Result<Snapshot, MergeError> {
    let id: i64 = repository.external_id.trim().parse().map_err(|_| {
        MergeError::Unexpected(format!(
            "Invalid GitHub repository id: {}",
            repository.external_id
        ))
    })?;
    let client = ctx.github();
    // One repository, `contents: read`, an hour; minted for this call and
    // never in the shared installation-token cache.
    let token = client
        .scoped_token(id, &json!({ "contents": "read" }))
        .await?;
    let response = client
        .stream(
            &format!("/repos/{}/tarball/{}", repository.full_name, encode(sha)),
            MEDIA_JSON,
            Some(&token),
        )
        .await?;
    let response = ensure_ok("github", response).await?;
    let length = content_length(&response);
    check_declared_size("github", length, max_bytes)?;
    Ok(Snapshot {
        format: ArchiveFormat::TarGz,
        body: response.body,
        length,
    })
}

pub(crate) async fn diff(
    ctx: &AdapterContext,
    repository: &RepositoryRef,
    base: &str,
    head: &str,
    max_bytes: u64,
) -> Result<Vec<u8>, MergeError> {
    let response = ctx
        .github()
        .stream(
            &format!(
                "/repos/{}/compare/{}...{}",
                repository.full_name,
                encode(base),
                encode(head)
            ),
            MEDIA_DIFF,
            None,
        )
        .await?;
    let mut response = ensure_ok("github", response).await?;
    read_prefix("github", &mut *response.body, max_bytes).await
}

/// `git/trees/{sha}?recursive=1`; a truncated answer (100,000 entries or
/// 7 MB) is read again subtree by subtree.
pub(crate) async fn tree(
    ctx: &AdapterContext,
    repository: &RepositoryRef,
    sha: &str,
) -> Result<Vec<TreeEntry>, MergeError> {
    let client = ctx.github();
    let base = format!("/repos/{}/git/trees", repository.full_name);
    let Some(body) = read_json(&client, &format!("{base}/{}?recursive=1", encode(sha))).await?
    else {
        return Err(MergeError::provider_api(
            "github",
            404,
            "The commit was not found",
        ));
    };
    if body.get("truncated") != Some(&Value::Bool(true)) {
        return Ok(blobs(&body, ""));
    }
    let mut out: Vec<TreeEntry> = Vec::new();
    let mut pending: Vec<(String, String)> = vec![(sha.to_owned(), String::new())];
    let mut reads = 0;
    while let Some((tree_sha, prefix)) = pending.pop() {
        reads += 1;
        if reads > MAX_SUBTREE_READS {
            return Err(MergeError::provider_api(
                "github",
                413,
                "The repository has too many directories to list",
            ));
        }
        let Some(listing) = read_json(&client, &format!("{base}/{}", encode(&tree_sha))).await?
        else {
            continue;
        };
        out.extend(blobs(&listing, &prefix));
        for entry in listing
            .get("tree")
            .and_then(Value::as_array)
            .into_iter()
            .flatten()
        {
            if entry.get("type").and_then(Value::as_str) == Some("tree")
                && let (Some(path), Some(sub)) = (
                    entry.get("path").and_then(Value::as_str),
                    entry.get("sha").and_then(Value::as_str),
                )
            {
                pending.push((sub.to_owned(), format!("{prefix}{path}/")));
            }
        }
    }
    Ok(out)
}

/// The blobs of one tree listing, their paths under `prefix`.
fn blobs(listing: &Value, prefix: &str) -> Vec<TreeEntry> {
    listing
        .get("tree")
        .and_then(Value::as_array)
        .into_iter()
        .flatten()
        .filter(|entry| entry.get("type").and_then(Value::as_str) == Some("blob"))
        .filter_map(|entry| {
            Some(TreeEntry {
                path: format!("{prefix}{}", entry.get("path")?.as_str()?),
                size: entry.get("size").and_then(Value::as_u64),
            })
        })
        .collect()
}

pub(crate) async fn file(
    ctx: &AdapterContext,
    repository: &RepositoryRef,
    sha: &str,
    path: &str,
    max_bytes: u64,
) -> Result<Vec<u8>, MergeError> {
    let response = ctx
        .github()
        .stream(
            &format!(
                "/repos/{}/contents/{}?ref={}",
                repository.full_name,
                encode_path(path),
                encode(sha)
            ),
            MEDIA_RAW,
            None,
        )
        .await?;
    let mut response = ensure_ok("github", response).await?;
    check_declared_size("github", content_length(&response), max_bytes)?;
    read_limited("github", &mut *response.body, max_bytes).await
}

pub(crate) async fn branch_head(
    ctx: &AdapterContext,
    repository: &RepositoryRef,
    branch: &str,
) -> Result<Option<String>, MergeError> {
    let body = read_json(
        &ctx.github(),
        &format!(
            "/repos/{}/branches/{}",
            repository.full_name,
            encode_path(branch)
        ),
    )
    .await?;
    Ok(body
        .as_ref()
        .and_then(|b| b.get("commit"))
        .and_then(|c| c.get("sha"))
        .and_then(Value::as_str)
        .map(str::to_owned))
}

// ── The check run ──────────────────────────────────────────────────────────

/// GitHub's limits: a title of 255 characters, 64 KiB for the rest.
pub(crate) fn clip(text: &str, limit: usize) -> String {
    if text.len() <= limit {
        return text.to_owned();
    }
    let mut end = limit;
    while !text.is_char_boundary(end) {
        end -= 1;
    }
    text[..end].to_owned()
}

fn annotation_json(annotation: &Annotation) -> Value {
    json!({
        "path": annotation.path,
        "start_line": annotation.start_line,
        "end_line": annotation.end_line.max(annotation.start_line),
        "annotation_level": annotation.level,
        "title": clip(&annotation.title, 255),
        "message": clip(&annotation.message, 60_000),
    })
}

/// A refusal for the missing *Checks: write* permission.
fn missing_checks_permission(response: &HttpResponse) -> bool {
    response.status == 403
}

/// Creates or updates the *WeldMerge Security* check run as the App. The
/// first 50 annotations go with the result, the rest in later `PATCH`es,
/// which append. `Ok(None)` when the installation hasn't approved *Checks:
/// write* (a 403): the comment carries the result.
pub(crate) async fn report_check(
    ctx: &AdapterContext,
    repository: &RepositoryRef,
    target: &PullRequestTarget,
    existing: Option<&str>,
    state: &CheckState,
) -> Result<Option<String>, MergeError> {
    let client = ctx.github();
    let base = format!("/repos/{}/check-runs", repository.full_name);
    let (fields, rest): (Value, &[Annotation]) = match state {
        CheckState::InProgress => (
            json!({
                "name": CHECK_NAME,
                "head_sha": target.head_sha,
                "status": "in_progress",
                "details_url": target.details_url,
            }),
            &[],
        ),
        CheckState::Completed {
            conclusion,
            title,
            summary,
            annotations,
        } => {
            let first = annotations.len().min(ANNOTATIONS_PER_CALL);
            (
                json!({
                    "name": CHECK_NAME,
                    "head_sha": target.head_sha,
                    "status": "completed",
                    "conclusion": conclusion,
                    "details_url": target.details_url,
                    "output": {
                        "title": clip(title, 255),
                        "summary": clip(summary, 60_000),
                        "annotations": annotations[..first].iter().map(annotation_json).collect::<Vec<_>>(),
                    },
                }),
                &annotations[first..],
            )
        }
    };
    let id = if let Some(id) = existing {
        let mut patch = fields.clone();
        if let Some(object) = patch.as_object_mut() {
            object.remove("head_sha");
        }
        let response = call(
            &client,
            "PATCH",
            &format!("{base}/{}", encode(id)),
            Some(&patch),
            MEDIA_JSON,
        )
        .await?;
        if missing_checks_permission(&response) {
            return Ok(None);
        }
        if !response.ok() {
            return Err(failure(&response));
        }
        id.to_owned()
    } else {
        let response = call(&client, "POST", &base, Some(&fields), MEDIA_JSON).await?;
        if missing_checks_permission(&response) {
            return Ok(None);
        }
        if !response.ok() {
            return Err(failure(&response));
        }
        let created: Value = serde_json::from_slice(&response.body)
            .map_err(|error| MergeError::Unexpected(error.to_string()))?;
        crate::github::js_string(created.get("id"))
    };
    // The annotations past the first 50, 50 at a time; each `PATCH` appends.
    if let CheckState::Completed { title, summary, .. } = state {
        for chunk in rest.chunks(ANNOTATIONS_PER_CALL) {
            let patch = json!({
                "output": {
                    "title": clip(title, 255),
                    "summary": clip(summary, 60_000),
                    "annotations": chunk.iter().map(annotation_json).collect::<Vec<_>>(),
                },
            });
            let response = call(
                &client,
                "PATCH",
                &format!("{base}/{}", encode(&id)),
                Some(&patch),
                MEDIA_JSON,
            )
            .await?;
            if !response.ok() {
                return Err(failure(&response));
            }
        }
    }
    Ok(Some(id))
}

// ── The comment ────────────────────────────────────────────────────────────

/// The one comment on the PR, as the App: edited when it exists, created
/// when it doesn't (or was deleted).
pub(crate) async fn upsert_comment(
    ctx: &AdapterContext,
    repository: &RepositoryRef,
    target: &PullRequestTarget,
    existing: Option<&str>,
    body: &str,
) -> Result<String, MergeError> {
    let client = ctx.github();
    let payload = json!({ "body": body });
    if let Some(id) = existing {
        let response = call(
            &client,
            "PATCH",
            &format!(
                "/repos/{}/issues/comments/{}",
                repository.full_name,
                encode(id)
            ),
            Some(&payload),
            MEDIA_JSON,
        )
        .await?;
        if response.ok() {
            return Ok(id.to_owned());
        }
        if response.status != 404 {
            return Err(failure(&response));
        }
    }
    let response = call(
        &client,
        "POST",
        &format!(
            "/repos/{}/issues/{}/comments",
            repository.full_name, target.number
        ),
        Some(&payload),
        MEDIA_JSON,
    )
    .await?;
    if !response.ok() {
        return Err(failure(&response));
    }
    let created: Value = serde_json::from_slice(&response.body)
        .map_err(|error| MergeError::Unexpected(error.to_string()))?;
    Ok(crate::github::js_string(created.get("id")))
}

/// `Some("approved")` when the installation holds *Checks: write*,
/// `Some("missing")` when it still has read (or nothing).
pub(crate) async fn checks_permission(
    ctx: &AdapterContext,
) -> Result<Option<&'static str>, MergeError> {
    let client = ctx.github();
    let (credentials, http) = client.app()?;
    let permissions =
        fetch_installation_permissions(http, credentials, client.installation_number()?)
            .await
            .map_err(MergeError::Unexpected)?;
    Ok(Some(
        if permissions.get("checks").and_then(Value::as_str) == Some("write") {
            "approved"
        } else {
            "missing"
        },
    ))
}
