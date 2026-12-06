//! Getting the code in (plan, "Getting the code in"): a commit's snapshot,
//! streamed; the unified diff of new commits; the tree and single files for a
//! manifests-only scan; a branch's head. Provider-neutral: each call
//! dispatches into `crate::providers::<provider>_security`.
//!
//! Owner: agent D (providers). The signatures are shared with agent C's
//! `merge.scan` job: keep them.

use weldsuite_merge_scan::ArchiveFormat;
use weldsuite_ports::{BoxFuture, HttpBodyStream, PortError};

use crate::MergeError;
use crate::providers::{
    AdapterContext, RepositoryRef, azure_security, bitbucket_security, github_security,
    gitlab_security,
};

/// A commit's snapshot as the provider serves it, still streaming.
pub(crate) struct Snapshot {
    pub(crate) format: ArchiveFormat,
    pub(crate) body: Box<dyn HttpBodyStream>,
    /// `content-length`, when the provider sends one.
    pub(crate) length: Option<u64>,
}

impl std::fmt::Debug for Snapshot {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("Snapshot")
            .field("format", &self.format)
            .field("length", &self.length)
            .finish_non_exhaustive()
    }
}

/// A blob in a commit's tree.
#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) struct TreeEntry {
    /// Relative, `/`-separated.
    pub(crate) path: String,
    pub(crate) size: Option<u64>,
}

/// A body that fails once more than `limit` bytes went through it: the
/// provider didn't declare a size (a chunked answer), or declared a wrong
/// one, and the cap is checked while streaming.
struct CappedBody {
    inner: Box<dyn HttpBodyStream>,
    seen: u64,
    limit: u64,
}

impl HttpBodyStream for CappedBody {
    fn next_chunk(&mut self) -> BoxFuture<'_, Result<Option<Vec<u8>>, PortError>> {
        Box::pin(async move {
            let chunk = self.inner.next_chunk().await?;
            if let Some(bytes) = &chunk {
                self.seen = self.seen.saturating_add(bytes.len() as u64);
                if self.seen > self.limit {
                    return Err(PortError::backend(format!(
                        "the archive is over the {} byte limit",
                        self.limit
                    )));
                }
            }
            Ok(chunk)
        })
    }
}

/// The snapshot of `sha`. GitHub fetches it with a one-repository,
/// `contents: read` installation token (never the shared token cache);
/// Bitbucket makes a depth-1 git fetch and streams the tree as a tar,
/// falling back to `branch` (the default branch when `None`) when its
/// server won't serve a fetch of the bare sha.
/// [`MergeError::ProviderApi`] with status 413 when the provider says the
/// archive is larger than `max_bytes`; a body that turns out larger fails
/// while streaming.
pub(crate) async fn snapshot_on_branch(
    ctx: &AdapterContext,
    repository: &RepositoryRef,
    sha: &str,
    branch: Option<&str>,
    max_bytes: u64,
) -> Result<Snapshot, MergeError> {
    let branch = branch.or(repository.default_branch.as_deref());
    let snapshot = match ctx.provider() {
        "github" => github_security::snapshot(ctx, repository, sha, max_bytes).await?,
        "gitlab" => gitlab_security::snapshot(ctx, repository, sha, max_bytes).await?,
        "bitbucket" => {
            bitbucket_security::snapshot(ctx, repository, sha, branch, max_bytes).await?
        }
        "azure_devops" => azure_security::snapshot(ctx, repository, sha, max_bytes).await?,
        other => return Err(MergeError::unsupported(other, "security snapshots")),
    };
    Ok(Snapshot {
        body: Box::new(CappedBody {
            inner: snapshot.body,
            seen: 0,
            limit: max_bytes,
        }),
        ..snapshot
    })
}

/// The unified diff of `base..head` (what the new commits add), at most
/// `max_bytes` (cut at a whole line).
pub(crate) async fn diff(
    ctx: &AdapterContext,
    repository: &RepositoryRef,
    base: &str,
    head: &str,
    max_bytes: u64,
) -> Result<Vec<u8>, MergeError> {
    match ctx.provider() {
        "github" => github_security::diff(ctx, repository, base, head, max_bytes).await,
        "gitlab" => gitlab_security::diff(ctx, repository, base, head, max_bytes).await,
        "bitbucket" => bitbucket_security::diff(ctx, repository, base, head, max_bytes).await,
        "azure_devops" => azure_security::diff(ctx, repository, base, head, max_bytes).await,
        other => Err(MergeError::unsupported(other, "security diffs")),
    }
}

/// The blobs of `sha`'s tree (for a manifests-only scan).
pub(crate) async fn tree(
    ctx: &AdapterContext,
    repository: &RepositoryRef,
    sha: &str,
) -> Result<Vec<TreeEntry>, MergeError> {
    match ctx.provider() {
        "github" => github_security::tree(ctx, repository, sha).await,
        "gitlab" => gitlab_security::tree(ctx, repository, sha).await,
        "bitbucket" => bitbucket_security::tree(ctx, repository, sha).await,
        "azure_devops" => azure_security::tree(ctx, repository, sha).await,
        other => Err(MergeError::unsupported(other, "security trees")),
    }
}

/// One file of `sha`, at most `max_bytes`.
pub(crate) async fn file(
    ctx: &AdapterContext,
    repository: &RepositoryRef,
    sha: &str,
    path: &str,
    max_bytes: u64,
) -> Result<Vec<u8>, MergeError> {
    match ctx.provider() {
        "github" => github_security::file(ctx, repository, sha, path, max_bytes).await,
        "gitlab" => gitlab_security::file(ctx, repository, sha, path, max_bytes).await,
        "bitbucket" => bitbucket_security::file(ctx, repository, sha, path, max_bytes).await,
        "azure_devops" => azure_security::file(ctx, repository, sha, path, max_bytes).await,
        other => Err(MergeError::unsupported(other, "security files")),
    }
}

/// The head commit of `branch`; `None` when the branch doesn't exist.
pub(crate) async fn branch_head(
    ctx: &AdapterContext,
    repository: &RepositoryRef,
    branch: &str,
) -> Result<Option<String>, MergeError> {
    match ctx.provider() {
        "github" => github_security::branch_head(ctx, repository, branch).await,
        "gitlab" => gitlab_security::branch_head(ctx, repository, branch).await,
        "bitbucket" => bitbucket_security::branch_head(ctx, repository, branch).await,
        "azure_devops" => azure_security::branch_head(ctx, repository, branch).await,
        other => Err(MergeError::unsupported(other, "security branch heads")),
    }
}
