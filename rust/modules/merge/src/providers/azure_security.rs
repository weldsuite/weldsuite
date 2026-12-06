//! Security scanning on Azure DevOps: the snapshot (the commit's tree as a
//! zip), the diff (built here: Azure has no unified diff), the tree, files,
//! branch heads, the pull request status and the one comment thread, with the
//! connection's token.

use std::fmt::Write as _;

use serde_json::{Value, json};
use weldsuite_merge_scan::ArchiveFormat;

use super::azure_devops::{API_VERSION, client, repo_path};
use super::http::{
    bearer, check_declared_size, content_length, ensure_ok, read_limited, send_streaming_raw,
};
use super::{AdapterContext, RepositoryRef};
use crate::MergeError;
use crate::github_client::encode_uri_component as encode;
use crate::security::report::{CheckState, PullRequestTarget};
use crate::security::source::{Snapshot, TreeEntry};

const PROVIDER: &str = "azure_devops";
/// The status's context: `weldmerge/security` in branch policies.
const STATUS_NAME: &str = "security";
const STATUS_GENRE: &str = "weldmerge";
/// Files a diff is built for, and the size of one side of one file.
const MAX_DIFF_FILES: usize = 300;
const MAX_BLOB_BYTES: u64 = 1024 * 1024;
/// Context lines around a hunk.
const CONTEXT: usize = 3;
/// Above this many cells the line diff is not computed exactly.
const MAX_LCS_CELLS: usize = 4_000_000;

fn not_found(what: &str) -> MergeError {
    MergeError::provider_api(PROVIDER, 404, format!("{what} was not found"))
}

/// The root tree id of a commit.
async fn tree_id(
    ctx: &AdapterContext,
    repository: &RepositoryRef,
    sha: &str,
) -> Result<String, MergeError> {
    let commit = client(ctx)?
        .get(&format!(
            "{}/commits/{}?{API_VERSION}",
            repo_path(repository),
            encode(sha)
        ))
        .await?
        .ok_or_else(|| not_found("The commit"))?;
    commit
        .get("treeId")
        .and_then(Value::as_str)
        .map(str::to_owned)
        .ok_or_else(|| not_found("The commit's tree"))
}

/// A streamed raw read of `path` (relative to the organisation).
async fn read_raw(
    ctx: &AdapterContext,
    path: &str,
    accept: &str,
    max_bytes: u64,
) -> Result<Vec<u8>, MergeError> {
    let mut headers = bearer(&ctx.access_token(PROVIDER)?);
    headers.push(("Accept".to_owned(), accept.to_owned()));
    let url = format!("{}{path}", super::azure_devops::organization_base_of(ctx)?);
    let response = send_streaming_raw(&ctx.http()?, PROVIDER, "GET", &url, &headers).await?;
    let mut response = ensure_ok(PROVIDER, response).await?;
    check_declared_size(PROVIDER, content_length(&response), max_bytes)?;
    read_limited(PROVIDER, &mut *response.body, max_bytes).await
}

pub(crate) async fn snapshot(
    ctx: &AdapterContext,
    repository: &RepositoryRef,
    sha: &str,
    max_bytes: u64,
) -> Result<Snapshot, MergeError> {
    let tree = tree_id(ctx, repository, sha).await?;
    let mut headers = bearer(&ctx.access_token(PROVIDER)?);
    headers.push(("Accept".to_owned(), "application/zip".to_owned()));
    let url = format!(
        "{}{}/trees/{}?$format=zip&{API_VERSION}",
        super::azure_devops::organization_base_of(ctx)?,
        repo_path(repository),
        encode(&tree)
    );
    let response = send_streaming_raw(&ctx.http()?, PROVIDER, "GET", &url, &headers).await?;
    let response = ensure_ok(PROVIDER, response).await?;
    let length = content_length(&response);
    check_declared_size(PROVIDER, length, max_bytes)?;
    Ok(Snapshot {
        format: ArchiveFormat::Zip,
        body: response.body,
        length,
    })
}

// ── The diff ───────────────────────────────────────────────────────────────

/// The lines of `text` (without their newline).
fn lines_of(text: &str) -> Vec<&str> {
    text.lines().collect()
}

/// The edit script between two line lists: `' '` equal, `'-'` removed, `'+'`
/// added. Common head and tail are trimmed; the middle is a longest common
/// subsequence, or one replaced block when it is too large for that.
fn diff_ops<'a>(old: &[&'a str], new: &[&'a str]) -> Vec<(char, &'a str)> {
    let mut head = 0;
    while head < old.len() && head < new.len() && old[head] == new[head] {
        head += 1;
    }
    let mut tail = 0;
    while tail < old.len() - head
        && tail < new.len() - head
        && old[old.len() - 1 - tail] == new[new.len() - 1 - tail]
    {
        tail += 1;
    }
    let old_mid = &old[head..old.len() - tail];
    let new_mid = &new[head..new.len() - tail];
    let mut ops: Vec<(char, &str)> = old[..head].iter().map(|l| (' ', *l)).collect();
    let (n, m) = (old_mid.len(), new_mid.len());
    if n.saturating_mul(m) > MAX_LCS_CELLS {
        ops.extend(old_mid.iter().map(|l| ('-', *l)));
        ops.extend(new_mid.iter().map(|l| ('+', *l)));
    } else {
        // lcs[i][j]: the common length of old_mid[i..] and new_mid[j..].
        let width = m + 1;
        let mut lcs = vec![0u32; (n + 1) * width];
        for i in (0..n).rev() {
            for j in (0..m).rev() {
                lcs[i * width + j] = if old_mid[i] == new_mid[j] {
                    lcs[(i + 1) * width + j + 1] + 1
                } else {
                    lcs[(i + 1) * width + j].max(lcs[i * width + j + 1])
                };
            }
        }
        let (mut i, mut j) = (0, 0);
        while i < n && j < m {
            if old_mid[i] == new_mid[j] {
                ops.push((' ', old_mid[i]));
                i += 1;
                j += 1;
            } else if lcs[(i + 1) * width + j] >= lcs[i * width + j + 1] {
                ops.push(('-', old_mid[i]));
                i += 1;
            } else {
                ops.push(('+', new_mid[j]));
                j += 1;
            }
        }
        ops.extend(old_mid[i..].iter().map(|l| ('-', *l)));
        ops.extend(new_mid[j..].iter().map(|l| ('+', *l)));
    }
    ops.extend(old[old.len() - tail..].iter().map(|l| (' ', *l)));
    ops
}

/// A file's unified diff; `None` when nothing differs. `old` and `new` are
/// `None` for an added or a deleted file.
fn unified_diff(path: &str, old: Option<&str>, new: Option<&str>) -> Option<String> {
    let old_lines = lines_of(old.unwrap_or_default());
    let new_lines = lines_of(new.unwrap_or_default());
    let ops = diff_ops(&old_lines, &new_lines);
    let changes: Vec<usize> = ops
        .iter()
        .enumerate()
        .filter(|(_, (op, _))| *op != ' ')
        .map(|(index, _)| index)
        .collect();
    let first = *changes.first()?;
    // Old and new lines consumed before each op.
    let mut before: Vec<(usize, usize)> = Vec::with_capacity(ops.len() + 1);
    let (mut o, mut n) = (0, 0);
    for (op, _) in &ops {
        before.push((o, n));
        if *op != '+' {
            o += 1;
        }
        if *op != '-' {
            n += 1;
        }
    }
    before.push((o, n));
    let mut groups: Vec<(usize, usize)> = Vec::new();
    let (mut start, mut end) = (
        first.saturating_sub(CONTEXT),
        (first + CONTEXT + 1).min(ops.len()),
    );
    for &change in &changes[1..] {
        if change.saturating_sub(CONTEXT) <= end {
            end = (change + CONTEXT + 1).min(ops.len());
        } else {
            groups.push((start, end));
            start = change.saturating_sub(CONTEXT);
            end = (change + CONTEXT + 1).min(ops.len());
        }
    }
    groups.push((start, end));
    let from = if old.is_some() {
        format!("a/{path}")
    } else {
        "/dev/null".to_owned()
    };
    let to = if new.is_some() {
        format!("b/{path}")
    } else {
        "/dev/null".to_owned()
    };
    let mut out = format!("diff --git a/{path} b/{path}\n--- {from}\n+++ {to}\n");
    for (start, end) in groups {
        let slice = &ops[start..end];
        let old_len = slice.iter().filter(|(op, _)| *op != '+').count();
        let new_len = slice.iter().filter(|(op, _)| *op != '-').count();
        let (old_before, new_before) = before[start];
        let old_start = if old_len == 0 {
            old_before
        } else {
            old_before + 1
        };
        let new_start = if new_len == 0 {
            new_before
        } else {
            new_before + 1
        };
        let _ = writeln!(out, "@@ -{old_start},{old_len} +{new_start},{new_len} @@");
        for (op, line) in slice {
            out.push(*op);
            out.push_str(line);
            out.push('\n');
        }
    }
    Some(out)
}

/// A blob's text; `None` for binary or oversized content.
async fn blob_text(
    ctx: &AdapterContext,
    repository: &RepositoryRef,
    object_id: &str,
) -> Result<Option<String>, MergeError> {
    let path = format!(
        "{}/blobs/{}?$format=octetstream&{API_VERSION}",
        repo_path(repository),
        encode(object_id)
    );
    match read_raw(ctx, &path, "application/octet-stream", MAX_BLOB_BYTES).await {
        Ok(bytes) if bytes.contains(&0) => Ok(None),
        Ok(bytes) => Ok(Some(String::from_utf8_lossy(&bytes).into_owned())),
        Err(error) if error.is_status(&[413, 404]) => Ok(None),
        Err(error) => Err(error),
    }
}

pub(crate) async fn diff(
    ctx: &AdapterContext,
    repository: &RepositoryRef,
    base: &str,
    head: &str,
    max_bytes: u64,
) -> Result<Vec<u8>, MergeError> {
    let body = client(ctx)?
        .get(&format!(
            "{}/diffs/commits?baseVersion={}&baseVersionType=commit&targetVersion={}&targetVersionType=commit&$top=2000&{API_VERSION}",
            repo_path(repository),
            encode(base),
            encode(head)
        ))
        .await?
        .ok_or_else(|| not_found("The commits"))?;
    let cap = usize::try_from(max_bytes).unwrap_or(usize::MAX);
    let mut out = String::new();
    let mut files = 0;
    for change in body
        .get("changes")
        .and_then(Value::as_array)
        .into_iter()
        .flatten()
    {
        let item = change.get("item");
        if item
            .and_then(|i| i.get("isFolder"))
            .and_then(Value::as_bool)
            .unwrap_or(false)
        {
            continue;
        }
        let Some(path) = item
            .and_then(|i| i.get("path"))
            .and_then(Value::as_str)
            .map(|p| p.trim_start_matches('/').to_owned())
            .filter(|p| !p.is_empty())
        else {
            continue;
        };
        let kind = change
            .get("changeType")
            .and_then(Value::as_str)
            .unwrap_or_default()
            .to_lowercase();
        let object = item.and_then(|i| i.get("objectId")).and_then(Value::as_str);
        let original = item
            .and_then(|i| i.get("originalObjectId"))
            .and_then(Value::as_str);
        let (old_id, new_id) = if kind.contains("delete") {
            (original.or(object), None)
        } else if kind.contains("add") {
            (None, object)
        } else {
            (original, object)
        };
        if old_id.is_none() && new_id.is_none() {
            continue;
        }
        files += 1;
        if files > MAX_DIFF_FILES {
            break;
        }
        let old = match old_id {
            Some(id) => match blob_text(ctx, repository, id).await? {
                Some(text) => Some(text),
                None => continue,
            },
            None => None,
        };
        let new = match new_id {
            Some(id) => match blob_text(ctx, repository, id).await? {
                Some(text) => Some(text),
                None => continue,
            },
            None => None,
        };
        let Some(text) = unified_diff(&path, old.as_deref(), new.as_deref()) else {
            continue;
        };
        if out.len() + text.len() > cap {
            break;
        }
        out.push_str(&text);
    }
    Ok(out.into_bytes())
}

pub(crate) async fn tree(
    ctx: &AdapterContext,
    repository: &RepositoryRef,
    sha: &str,
) -> Result<Vec<TreeEntry>, MergeError> {
    let tree = tree_id(ctx, repository, sha).await?;
    let body = client(ctx)?
        .get(&format!(
            "{}/trees/{}?recursive=true&{API_VERSION}",
            repo_path(repository),
            encode(&tree)
        ))
        .await?
        .ok_or_else(|| not_found("The tree"))?;
    Ok(body
        .get("treeEntries")
        .and_then(Value::as_array)
        .into_iter()
        .flatten()
        .filter(|row| row.get("gitObjectType").and_then(Value::as_str) == Some("blob"))
        .filter_map(|row| {
            Some(TreeEntry {
                path: row.get("relativePath")?.as_str()?.to_owned(),
                size: row.get("size").and_then(Value::as_u64),
            })
        })
        .collect())
}

pub(crate) async fn file(
    ctx: &AdapterContext,
    repository: &RepositoryRef,
    sha: &str,
    path: &str,
    max_bytes: u64,
) -> Result<Vec<u8>, MergeError> {
    let request = format!(
        "{}/items?path={}&versionDescriptor.version={}&versionDescriptor.versionType=commit&$format=octetstream&download=true&{API_VERSION}",
        repo_path(repository),
        encode(&format!("/{}", path.trim_start_matches('/'))),
        encode(sha)
    );
    read_raw(ctx, &request, "application/octet-stream", max_bytes).await
}

pub(crate) async fn branch_head(
    ctx: &AdapterContext,
    repository: &RepositoryRef,
    branch: &str,
) -> Result<Option<String>, MergeError> {
    let body = client(ctx)?
        .get(&format!(
            "{}/refs?filter={}&{API_VERSION}",
            repo_path(repository),
            encode(&format!("heads/{branch}"))
        ))
        .await?;
    let wanted = format!("refs/heads/{branch}");
    Ok(body
        .as_ref()
        .and_then(|b| b.get("value"))
        .and_then(Value::as_array)
        .into_iter()
        .flatten()
        .find(|row| row.get("name").and_then(Value::as_str) == Some(wanted.as_str()))
        .and_then(|row| row.get("objectId"))
        .and_then(Value::as_str)
        .map(str::to_owned))
}

/// The pull request status `weldmerge/security`. Azure has no "neutral": a
/// scan that errored is `error`.
pub(crate) async fn report_check(
    ctx: &AdapterContext,
    repository: &RepositoryRef,
    target: &PullRequestTarget,
    state: &CheckState,
) -> Result<Option<String>, MergeError> {
    let (status, description) = match state {
        CheckState::InProgress => ("pending", "Scanning".to_owned()),
        CheckState::Completed {
            conclusion, title, ..
        } => (
            match *conclusion {
                "success" => "succeeded",
                "failure" => "failed",
                _ => "error",
            },
            title.clone(),
        ),
    };
    client(ctx)?
        .send(
            "POST",
            &format!(
                "{}/pullRequests/{}/statuses?{API_VERSION}",
                repo_path(repository),
                target.number
            ),
            Some(json!({
                "state": status,
                "description": super::github_security::clip(&description, 255),
                "context": { "name": STATUS_NAME, "genre": STATUS_GENRE },
                "targetUrl": target.details_url,
            })),
        )
        .await?;
    Ok(None)
}

/// The one comment thread on the pull request: the comment edited when it
/// exists, a new thread when it doesn't (or was deleted). The external id is
/// `{thread}:{comment}`.
pub(crate) async fn upsert_comment(
    ctx: &AdapterContext,
    repository: &RepositoryRef,
    target: &PullRequestTarget,
    existing: Option<&str>,
    body: &str,
) -> Result<String, MergeError> {
    let api = client(ctx)?;
    let threads = format!(
        "{}/pullRequests/{}/threads",
        repo_path(repository),
        target.number
    );
    if let Some((thread, comment)) = existing.and_then(|id| id.split_once(':')) {
        match api
            .send(
                "PATCH",
                &format!("{threads}/{thread}/comments/{comment}?{API_VERSION}"),
                Some(json!({ "content": body })),
            )
            .await
        {
            Ok(_) => return Ok(format!("{thread}:{comment}")),
            Err(error) if error.is_status(&[404]) => {}
            Err(error) => return Err(error),
        }
    }
    let created = api
        .send(
            "POST",
            &format!("{threads}?{API_VERSION}"),
            Some(json!({
                "comments": [{ "parentCommentId": 0, "content": body, "commentType": 1 }],
                "status": 1,
            })),
        )
        .await?;
    let thread = crate::github::js_string(created.as_ref().and_then(|t| t.get("id")));
    let comment = crate::github::js_string(
        created
            .as_ref()
            .and_then(|t| t.get("comments"))
            .and_then(Value::as_array)
            .and_then(|c| c.first())
            .and_then(|c| c.get("id")),
    );
    Ok(format!("{thread}:{comment}"))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn an_edit_is_a_hunk_with_context() {
        let diff = unified_diff(
            "src/a.rs",
            Some("one\ntwo\nthree\nfour\nfive\nsix\nseven\n"),
            Some("one\ntwo\nthree\nFOUR\nfive\nsix\nseven\n"),
        )
        .expect("changed");
        assert_eq!(
            diff,
            "diff --git a/src/a.rs b/src/a.rs\n--- a/src/a.rs\n+++ b/src/a.rs\n@@ -1,7 +1,7 @@\n one\n two\n three\n-four\n+FOUR\n five\n six\n seven\n"
        );
    }

    #[test]
    fn an_added_and_a_deleted_file() {
        let added = unified_diff("n.txt", None, Some("a\nb\n")).expect("added");
        assert!(added.contains("--- /dev/null\n+++ b/n.txt\n@@ -0,0 +1,2 @@\n+a\n+b\n"));
        let deleted = unified_diff("n.txt", Some("a\n"), None).expect("deleted");
        assert!(deleted.contains("--- a/n.txt\n+++ /dev/null\n@@ -1,1 +0,0 @@\n-a\n"));
        assert!(unified_diff("n.txt", Some("a\n"), Some("a\n")).is_none());
    }

    #[test]
    fn far_apart_changes_are_two_hunks() {
        let old: String = (1..=30).fold(String::new(), |mut out, n| {
            let _ = writeln!(out, "l{n}");
            out
        });
        let new = old.replace("l2\n", "x2\n").replace("l28\n", "x28\n");
        let diff = unified_diff("f", Some(&old), Some(&new)).expect("changed");
        assert_eq!(diff.matches("\n@@ ").count(), 2);
        assert!(diff.contains("+x2\n") && diff.contains("+x28\n"));
    }
}
