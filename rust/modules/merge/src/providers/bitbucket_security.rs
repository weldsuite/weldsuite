//! Security scanning on Bitbucket Cloud: the snapshot (a depth-1 git fetch,
//! [`super::bitbucket_git`]; there is no REST archive), the diff, the tree
//! and files, branch heads, the build status and the one PR comment, with
//! the connection's token.

use serde_json::{Value, json};

use super::bitbucket::{client, hook_events, repo_path};
use super::http::{
    bearer, check_declared_size, content_length, ensure_ok, read_limited, read_prefix,
    send_streaming_raw,
};
use super::shared::encode_path;
use super::{AdapterContext, RepositoryRef};
use crate::MergeError;
use crate::github_client::encode_uri_component as encode;
use crate::security::report::{CheckState, PullRequestTarget};
use crate::security::source::{Snapshot, TreeEntry};

/// The build status's key, unique per repository and commit.
pub(crate) const STATUS_KEY: &str = "weldmerge-security";
const STATUS_NAME: &str = "WeldMerge Security";
/// Pages of a recursive listing (the API pages it by `pagelen`).
const MAX_TREE_PAGES: usize = 500;

pub(crate) async fn snapshot(
    ctx: &AdapterContext,
    repository: &RepositoryRef,
    sha: &str,
    branch: Option<&str>,
    max_bytes: u64,
) -> Result<Snapshot, MergeError> {
    let token = ctx.access_token("bitbucket")?;
    super::bitbucket_git::snapshot(
        &token,
        &super::bitbucket_git::clone_url(&repository.full_name),
        sha,
        branch,
        max_bytes,
    )
    .await
}

/// A raw text read: the answer streamed, at most `max_bytes` of it.
async fn read_text(
    ctx: &AdapterContext,
    path: &str,
    max_bytes: u64,
    truncate: bool,
) -> Result<Vec<u8>, MergeError> {
    let mut headers = bearer(&ctx.access_token("bitbucket")?);
    headers.push(("Accept".to_owned(), "*/*".to_owned()));
    let url = format!("{}{path}", super::bitbucket::API);
    let response = send_streaming_raw(&ctx.http()?, "bitbucket", "GET", &url, &headers).await?;
    let mut response = ensure_ok("bitbucket", response).await?;
    if truncate {
        read_prefix("bitbucket", &mut *response.body, max_bytes).await
    } else {
        check_declared_size("bitbucket", content_length(&response), max_bytes)?;
        read_limited("bitbucket", &mut *response.body, max_bytes).await
    }
}

/// `diff/{new}..{old}?topic=false`: the order is the reverse of
/// `git diff`'s, and `topic=false` makes it a plain two-point diff.
pub(crate) async fn diff(
    ctx: &AdapterContext,
    repository: &RepositoryRef,
    base: &str,
    head: &str,
    max_bytes: u64,
) -> Result<Vec<u8>, MergeError> {
    read_text(
        ctx,
        &format!(
            "{}/diff/{}..{}?topic=false",
            repo_path(repository),
            encode(head),
            encode(base)
        ),
        max_bytes,
        true,
    )
    .await
}

pub(crate) async fn tree(
    ctx: &AdapterContext,
    repository: &RepositoryRef,
    sha: &str,
) -> Result<Vec<TreeEntry>, MergeError> {
    let api = client(ctx);
    let mut next = Some(format!(
        "{}/src/{}/?max_depth=20&pagelen=100",
        repo_path(repository),
        encode(sha)
    ));
    let mut out: Vec<TreeEntry> = Vec::new();
    let mut pages = 0;
    while let Some(path) = next.take() {
        pages += 1;
        if pages > MAX_TREE_PAGES {
            break;
        }
        let Some(body) = api.get(&path).await? else {
            return Err(MergeError::provider_api(
                "bitbucket",
                404,
                "The commit was not found",
            ));
        };
        out.extend(
            body.get("values")
                .and_then(Value::as_array)
                .into_iter()
                .flatten()
                .filter(|row| row.get("type").and_then(Value::as_str) == Some("commit_file"))
                .filter_map(|row| {
                    Some(TreeEntry {
                        path: row.get("path")?.as_str()?.to_owned(),
                        size: row.get("size").and_then(Value::as_u64),
                    })
                }),
        );
        next = body.get("next").and_then(Value::as_str).map(str::to_owned);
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
    read_text(
        ctx,
        &format!(
            "{}/src/{}/{}",
            repo_path(repository),
            encode(sha),
            encode_path(path)
        ),
        max_bytes,
        false,
    )
    .await
}

pub(crate) async fn branch_head(
    ctx: &AdapterContext,
    repository: &RepositoryRef,
    branch: &str,
) -> Result<Option<String>, MergeError> {
    let body = client(ctx)
        .get(&format!(
            "{}/refs/branches/{}",
            repo_path(repository),
            encode_path(branch)
        ))
        .await?;
    Ok(body
        .as_ref()
        .and_then(|b| b.get("target"))
        .and_then(|t| t.get("hash"))
        .and_then(Value::as_str)
        .map(str::to_owned))
}

/// The build status `weldmerge-security` on the head commit. Bitbucket has
/// no "neutral": a scan that errored is `STOPPED`.
pub(crate) async fn report_check(
    ctx: &AdapterContext,
    repository: &RepositoryRef,
    target: &PullRequestTarget,
    state: &CheckState,
) -> Result<Option<String>, MergeError> {
    let (status, description) = match state {
        CheckState::InProgress => ("INPROGRESS", "Scanning".to_owned()),
        CheckState::Completed {
            conclusion, title, ..
        } => (
            match *conclusion {
                "success" => "SUCCESSFUL",
                "failure" => "FAILED",
                _ => "STOPPED",
            },
            title.clone(),
        ),
    };
    client(ctx)
        .send(
            "POST",
            &format!(
                "{}/commit/{}/statuses/build",
                repo_path(repository),
                encode(&target.head_sha)
            ),
            Some(json!({
                "key": STATUS_KEY,
                "state": status,
                "name": STATUS_NAME,
                "description": super::github_security::clip(&description, 255),
                "url": target.details_url,
            })),
        )
        .await?;
    Ok(None)
}

/// The one comment on the pull request: edited when it exists, created when
/// it doesn't (or was deleted).
pub(crate) async fn upsert_comment(
    ctx: &AdapterContext,
    repository: &RepositoryRef,
    target: &PullRequestTarget,
    existing: Option<&str>,
    body: &str,
) -> Result<String, MergeError> {
    let api = client(ctx);
    let comments = format!(
        "{}/pullrequests/{}/comments",
        repo_path(repository),
        target.number
    );
    let payload = json!({ "content": { "raw": body } });
    if let Some(id) = existing {
        match api
            .send(
                "PUT",
                &format!("{comments}/{}", encode(id)),
                Some(payload.clone()),
            )
            .await
        {
            Ok(_) => return Ok(id.to_owned()),
            Err(error) if error.is_status(&[404]) => {}
            Err(error) => return Err(error),
        }
    }
    let created = api.send("POST", &comments, Some(payload)).await?;
    Ok(crate::github::js_string(
        created.as_ref().and_then(|comment| comment.get("id")),
    ))
}

/// The registered hook, now delivering `repo:push` too: `PUT` with the
/// events, leaving `secret` out, which keeps the stored one.
pub(crate) async fn ensure_push_hook(
    ctx: &AdapterContext,
    repository: &RepositoryRef,
    webhook_id: &str,
    url: &str,
) -> Result<(), MergeError> {
    client(ctx)
        .send(
            "PUT",
            &format!("{}/hooks/{}", repo_path(repository), encode(webhook_id)),
            Some(json!({
                "description": "WeldMerge",
                "url": url,
                "active": true,
                "events": hook_events(true),
            })),
        )
        .await?;
    Ok(())
}
