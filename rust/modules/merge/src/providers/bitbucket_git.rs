//! Bitbucket Cloud's snapshot: a depth-1 git fetch over HTTPS with gitoxide
//! (`gix`, memory-safe, no `git` binary, no checkout), packed as a tar while
//! it streams.
//!
//! Bitbucket has no REST archive, and since 4 May 2026 OAuth tokens go only
//! to `api.bitbucket.org` as a bearer, so `bitbucket.org/{ws}/{repo}/get/…`
//! is out. The git endpoint takes the token as `x-token-auth` basic auth,
//! which goes in an `Authorization` header set through gix's in-memory
//! configuration (`http.extraHeader`), never in the URL.
//!
//! The fetch asks for the exact commit; when the server won't serve a bare
//! sha it fetches the branch the commit is the head of and checks the head
//! is that commit. The pack lands in a temporary bare repository under the
//! system temp directory, removed when the stream ends or is dropped. The
//! tree is read from the object database and each blob is written to a
//! channel as a tar entry ([`weldsuite_merge_scan::tar`]), so no file is
//! held beyond the one being written. Everything git runs inside
//! `spawn_blocking`.

use std::num::NonZeroU32;
use std::path::{Path, PathBuf};
use std::sync::Arc;
use std::sync::atomic::{AtomicBool, Ordering};
use std::time::Duration;

use base64::Engine as _;
use weldsuite_merge_scan::ArchiveFormat;
use weldsuite_merge_scan::tar;
use weldsuite_ports::{BoxFuture, HttpBodyStream, PortError};

use crate::MergeError;
use crate::security::source::Snapshot;

/// How long the fetch may take before it is interrupted.
const FETCH_TIMEOUT: Duration = Duration::from_secs(600);
/// Chunks written to the channel at most this large.
const CHUNK: usize = 256 * 1024;
/// Chunks the channel holds before the writer waits for the reader.
const CHANNEL_DEPTH: usize = 8;
/// Files a snapshot may hold (`MERGE_SCAN_MAX_FILES`'s default).
const MAX_FILES: usize = 300_000;
/// How often the fetch's folder is measured.
const SIZE_POLL: Duration = Duration::from_millis(250);

/// The HTTPS clone URL of `workspace/slug`.
pub(crate) fn clone_url(full_name: &str) -> String {
    format!("https://bitbucket.org/{full_name}.git")
}

/// A directory that is removed when it goes out of scope.
struct TempDir(PathBuf);

impl TempDir {
    fn new() -> std::io::Result<Self> {
        let name = format!(
            "weldmerge-git-{}",
            weldsuite_kit::random_string(16, weldsuite_kit::id::ALPHANUMERIC)
        );
        let path = std::env::temp_dir().join(name);
        std::fs::create_dir_all(&path)?;
        Ok(Self(path))
    }

    fn path(&self) -> &Path {
        &self.0
    }
}

impl Drop for TempDir {
    fn drop(&mut self) {
        let _ = std::fs::remove_dir_all(&self.0);
    }
}

/// The tar, chunk by chunk, from the writer thread.
struct ChannelBody(tokio::sync::mpsc::Receiver<Result<Vec<u8>, PortError>>);

impl HttpBodyStream for ChannelBody {
    fn next_chunk(&mut self) -> BoxFuture<'_, Result<Option<Vec<u8>>, PortError>> {
        Box::pin(async move {
            match self.0.recv().await {
                Some(Ok(chunk)) => Ok(Some(chunk)),
                Some(Err(error)) => Err(error),
                None => Ok(None),
            }
        })
    }
}

/// What the writer thread works from.
struct Job {
    url: String,
    authorization: String,
    sha: String,
    branch: Option<String>,
    max_bytes: u64,
}

/// The `Authorization` value for `x-token-auth:{token}`.
fn basic_authorization(token: &str) -> String {
    format!(
        "Basic {}",
        base64::engine::general_purpose::STANDARD.encode(format!("x-token-auth:{token}"))
    )
}

/// Takes the secret out of a message before it leaves this module.
fn redact(message: &str, authorization: &str) -> String {
    let secret = authorization
        .strip_prefix("Basic ")
        .unwrap_or(authorization);
    message
        .replace(authorization, "[redacted]")
        .replace(secret, "[redacted]")
}

/// A shallow fetch of `sha`, then its tree as a tar stream. Answers once the
/// fetch is done and the head is checked; the tar follows on the stream.
/// A fetch Bitbucket refuses is a [`MergeError::ProviderApi`] (401 and 403
/// when the answer says so, else 502).
pub(crate) async fn snapshot(
    token: &str,
    url: &str,
    sha: &str,
    branch: Option<&str>,
    max_bytes: u64,
) -> Result<Snapshot, MergeError> {
    let job = Job {
        url: url.to_owned(),
        authorization: basic_authorization(token),
        sha: sha.to_owned(),
        branch: branch.map(str::to_owned),
        max_bytes,
    };
    let (ready_tx, ready_rx) = tokio::sync::oneshot::channel::<Result<(), (u16, String)>>();
    let (tx, rx) = tokio::sync::mpsc::channel::<Result<Vec<u8>, PortError>>(CHANNEL_DEPTH);
    let interrupt = Arc::new(AtomicBool::new(false));
    let watchdog = {
        let interrupt = Arc::clone(&interrupt);
        tokio::spawn(async move {
            tokio::time::sleep(FETCH_TIMEOUT).await;
            interrupt.store(true, Ordering::Relaxed);
        })
    };
    let worker = tokio::task::spawn_blocking(move || run(&job, ready_tx, &tx, &interrupt));
    let ready = ready_rx.await;
    watchdog.abort();
    match ready {
        Ok(Ok(())) => {
            // The writer carries on; its end is the stream's end.
            drop(worker);
            Ok(Snapshot {
                format: ArchiveFormat::Tar,
                body: Box::new(ChannelBody(rx)),
                length: None,
            })
        }
        Ok(Err((status, message))) => Err(MergeError::provider_api("bitbucket", status, message)),
        Err(_) => Err(MergeError::provider_api(
            "bitbucket",
            502,
            "The git fetch ended without an answer",
        )),
    }
}

/// The writer thread: fetch, say so, then write the tar.
fn run(
    job: &Job,
    ready: tokio::sync::oneshot::Sender<Result<(), (u16, String)>>,
    out: &tokio::sync::mpsc::Sender<Result<Vec<u8>, PortError>>,
    interrupt: &AtomicBool,
) {
    let dir = match TempDir::new() {
        Ok(dir) => dir,
        Err(error) => {
            let _ = ready.send(Err((502, format!("no temporary directory: {error}"))));
            return;
        }
    };
    match fetch_capped(job, dir.path(), interrupt) {
        Err(error) => {
            let _ = ready.send(Err(error));
        }
        Ok((repository, commit)) => {
            // The caller gave up: nothing to write for.
            if ready.send(Ok(())).is_err() {
                return;
            }
            if let Err(message) = write_tar(&repository, commit, job.max_bytes, out) {
                let _ = out.blocking_send(Err(PortError::backend(message)));
            }
        }
    }
}

/// [`fetch`] with the folder it writes to measured as it goes: a pack
/// over twice the snapshot limit (packs are compressed, so its tree is over
/// the limit too) interrupts the fetch before it fills the disk.
fn fetch_capped(
    job: &Job,
    base: &Path,
    interrupt: &AtomicBool,
) -> Result<(gix::Repository, gix::ObjectId), (u16, String)> {
    let limit = job.max_bytes.saturating_mul(2);
    let done = AtomicBool::new(false);
    let too_big = AtomicBool::new(false);
    std::thread::scope(|scope| {
        scope.spawn(|| {
            while !done.load(Ordering::Relaxed) && !interrupt.load(Ordering::Relaxed) {
                if folder_size(base) > limit {
                    too_big.store(true, Ordering::Relaxed);
                    interrupt.store(true, Ordering::Relaxed);
                    return;
                }
                std::thread::sleep(SIZE_POLL);
            }
        });
        let fetched = fetch(job, base, interrupt);
        done.store(true, Ordering::Relaxed);
        if too_big.load(Ordering::Relaxed) {
            return Err((
                413,
                format!("The snapshot is over the {} byte limit", job.max_bytes),
            ));
        }
        fetched
    })
}

/// The bytes of the files under `path`, links not followed.
fn folder_size(path: &Path) -> u64 {
    let mut total = 0u64;
    let mut pending = vec![path.to_path_buf()];
    while let Some(dir) = pending.pop() {
        let Ok(entries) = std::fs::read_dir(&dir) else {
            continue;
        };
        for entry in entries.flatten() {
            let Ok(meta) = entry.metadata() else {
                continue;
            };
            if meta.is_dir() {
                pending.push(entry.path());
            } else {
                total = total.saturating_add(meta.len());
            }
        }
    }
    total
}

/// The status a failed fetch is reported as: what Bitbucket's answer says.
fn status_of(message: &str) -> u16 {
    let lower = message.to_lowercase();
    if lower.contains("401") || lower.contains("unauthorized") || lower.contains("authentication") {
        401
    } else if lower.contains("403") || lower.contains("forbidden") {
        403
    } else if lower.contains("404") || lower.contains("not found") {
        404
    } else {
        502
    }
}

/// One shallow fetch into a fresh bare repository: of the exact commit when
/// `branch` is `None`, else of that branch's head.
fn try_fetch(
    job: &Job,
    path: &Path,
    branch: Option<&str>,
    interrupt: &AtomicBool,
) -> Result<gix::Repository, String> {
    let fail = |error: &dyn std::fmt::Display| redact(&error.to_string(), &job.authorization);
    let prepare = gix::clone::PrepareFetch::new(
        job.url.as_str(),
        path,
        gix::create::Kind::Bare,
        gix::create::Options::default(),
        gix::open::Options::isolated(),
    )
    .map_err(|error| fail(&error))?
    .with_shallow(gix::remote::fetch::Shallow::DepthAtRemote(NonZeroU32::MIN))
    .with_in_memory_config_overrides([format!(
        "http.extraHeader=Authorization: {}",
        job.authorization
    )]);
    let mut prepare = match branch {
        None => prepare
            .with_revision(Some(job.sha.as_str()))
            .map_err(|error| fail(&error))?,
        Some(name) => prepare
            .with_ref_name(Some(name))
            .map_err(|error| fail(&error))?,
    };
    let (repository, _outcome) = prepare
        .fetch_only(gix::progress::Discard, interrupt)
        .map_err(|error| fail(&error))?;
    Ok(repository)
}

/// The repository holding exactly `job.sha`, and its id. Tries the exact
/// commit first, then the branch (when there is one) and checks its head.
fn fetch(
    job: &Job,
    base: &Path,
    interrupt: &AtomicBool,
) -> Result<(gix::Repository, gix::ObjectId), (u16, String)> {
    let want = gix::ObjectId::from_hex(job.sha.as_bytes())
        .map_err(|_| (400, format!("Not a commit id: {}", job.sha)))?;
    let by_sha = try_fetch(job, &base.join("by-sha.git"), None, interrupt);
    let first_error = match by_sha {
        Ok(repository) if repository.has_object(want) => return Ok((repository, want)),
        Ok(_) => "the server did not send the commit".to_owned(),
        Err(message) => message,
    };
    let Some(branch) = job.branch.as_deref() else {
        return Err((status_of(&first_error), first_error));
    };
    let repository = try_fetch(job, &base.join("by-branch.git"), Some(branch), interrupt)
        .map_err(|message| (status_of(&message), message))?;
    let head = repository.head_id().ok().map(gix::Id::detach);
    if head == Some(want) {
        Ok((repository, want))
    } else {
        Err((
            409,
            format!(
                "The head of {branch} is not {}: the branch moved on",
                job.sha
            ),
        ))
    }
}

/// Writes `chunk` to the reader; an error when the reader is gone.
fn send(
    out: &tokio::sync::mpsc::Sender<Result<Vec<u8>, PortError>>,
    chunk: Vec<u8>,
) -> Result<(), String> {
    out.blocking_send(Ok(chunk))
        .map_err(|_| "the reader went away".to_owned())
}

/// The commit's tree as a tar: regular files only (symlinks and submodules
/// stay out), each streamed in chunks.
fn write_tar(
    repository: &gix::Repository,
    commit: gix::ObjectId,
    max_bytes: u64,
    out: &tokio::sync::mpsc::Sender<Result<Vec<u8>, PortError>>,
) -> Result<(), String> {
    let tree = repository
        .find_commit(commit)
        .map_err(|error| error.to_string())?
        .tree()
        .map_err(|error| error.to_string())?;
    let entries = tree
        .traverse()
        .breadthfirst
        .files()
        .map_err(|error| error.to_string())?;
    let mut total: u64 = 0;
    let mut files = 0usize;
    for entry in entries {
        if !entry.mode.is_blob() {
            continue;
        }
        let path = entry.filepath.to_string();
        if path.is_empty() || path.split('/').any(|part| part == ".." || part.is_empty()) {
            continue;
        }
        files += 1;
        if files > MAX_FILES {
            return Err("the snapshot has too many files".to_owned());
        }
        // The size from the object's header, before its bytes are read.
        let size = repository
            .find_header(entry.oid)
            .map_err(|error| error.to_string())?
            .size();
        total = total.saturating_add(size).saturating_add(1024);
        if total > max_bytes {
            return Err(format!("the snapshot is over the {max_bytes} byte limit"));
        }
        let blob = repository
            .find_object(entry.oid)
            .map_err(|error| error.to_string())?
            .detach()
            .data;
        if blob.len() as u64 != size {
            return Err("an object's size does not match its header".to_owned());
        }
        send(out, tar::file_header(&path, size))?;
        for chunk in blob.chunks(CHUNK) {
            send(out, chunk.to_vec())?;
        }
        let padding = tar::padding(size);
        if padding > 0 {
            send(out, vec![0; padding])?;
        }
    }
    send(out, tar::END.to_vec())
}

#[cfg(test)]
mod tests {
    use std::process::Command;

    use super::*;

    fn git(dir: &Path, args: &[&str]) -> bool {
        Command::new("git")
            .args(["-c", "user.name=t", "-c", "user.email=t@example.com"])
            .args(args)
            .current_dir(dir)
            .output()
            .is_ok_and(|output| output.status.success())
    }

    fn git_out(dir: &Path, args: &[&str]) -> String {
        let output = Command::new("git")
            .args(args)
            .current_dir(dir)
            .output()
            .expect("git runs");
        String::from_utf8_lossy(&output.stdout).trim().to_owned()
    }

    /// A bare repository with two commits; `None` without a `git` binary.
    fn bare_repository(root: &Path) -> Option<(PathBuf, String, String)> {
        if !git(root, &["--version"]) {
            return None;
        }
        let work = root.join("work");
        std::fs::create_dir_all(work.join("dir")).ok()?;
        assert!(git(&work, &["init", "-q", "-b", "main"]));
        std::fs::write(work.join("a.txt"), "first\n").ok()?;
        std::fs::write(work.join("dir/b.txt"), "bee\n").ok()?;
        assert!(git(&work, &["add", "."]));
        assert!(git(&work, &["commit", "-q", "-m", "one"]));
        let first = git_out(&work, &["rev-parse", "HEAD"]);
        std::fs::write(work.join("a.txt"), "second\n").ok()?;
        std::fs::write(work.join("c.txt"), "sea\n").ok()?;
        assert!(git(&work, &["add", "."]));
        assert!(git(&work, &["commit", "-q", "-m", "two"]));
        let second = git_out(&work, &["rev-parse", "HEAD"]);
        let bare = root.join("bare.git");
        assert!(git(
            root,
            &["clone", "-q", "--bare", work.to_str()?, bare.to_str()?]
        ));
        assert!(git(
            &bare,
            &["config", "uploadpack.allowAnySHA1InWant", "true"]
        ));
        Some((bare, first, second))
    }

    /// The files of a tar: path and content.
    fn read_tar(bytes: &[u8]) -> Vec<(String, String)> {
        let mut files = Vec::new();
        let mut at = 0;
        while at + 512 <= bytes.len() {
            let header = &bytes[at..at + 512];
            if header.iter().all(|b| *b == 0) {
                break;
            }
            let name = String::from_utf8_lossy(&header[..100])
                .trim_end_matches('\0')
                .to_owned();
            let size = usize::from_str_radix(
                String::from_utf8_lossy(&header[124..135])
                    .trim_matches(|c: char| c == '\0' || c == ' '),
                8,
            )
            .expect("octal size");
            at += 512;
            let content = String::from_utf8_lossy(&bytes[at..at + size]).into_owned();
            files.push((name, content));
            at += size.div_ceil(512) * 512;
        }
        files.sort();
        files
    }

    async fn collect(snapshot: Snapshot) -> Result<Vec<u8>, PortError> {
        let mut body = snapshot.body;
        let mut out = Vec::new();
        while let Some(chunk) = body.next_chunk().await? {
            out.extend_from_slice(&chunk);
        }
        Ok(out)
    }

    #[tokio::test]
    async fn fetches_an_exact_commit_shallow_and_streams_its_tree_as_a_tar() {
        let root = TempDir::new().expect("temp dir");
        let Some((bare, first, second)) = bare_repository(root.path()) else {
            eprintln!("no git binary; skipping");
            return;
        };
        let url = bare.to_string_lossy().into_owned();
        let tip = snapshot("token", &url, &second, Some("main"), 1 << 20)
            .await
            .expect("tip");
        assert_eq!(tip.format, ArchiveFormat::Tar);
        let files = read_tar(&collect(tip).await.expect("tar"));
        assert_eq!(
            files,
            vec![
                ("a.txt".to_owned(), "second\n".to_owned()),
                ("c.txt".to_owned(), "sea\n".to_owned()),
                ("dir/b.txt".to_owned(), "bee\n".to_owned()),
            ]
        );
        let older = snapshot("token", &url, &first, None, 1 << 20)
            .await
            .expect("an older commit by its sha");
        let files = read_tar(&collect(older).await.expect("tar"));
        assert_eq!(
            files,
            vec![
                ("a.txt".to_owned(), "first\n".to_owned()),
                ("dir/b.txt".to_owned(), "bee\n".to_owned()),
            ]
        );
    }

    #[tokio::test]
    async fn a_commit_the_server_does_not_have_is_refused() {
        let root = TempDir::new().expect("temp dir");
        let Some((bare, _, _)) = bare_repository(root.path()) else {
            eprintln!("no git binary; skipping");
            return;
        };
        let url = bare.to_string_lossy().into_owned();
        let missing = "1".repeat(40);
        let result = snapshot("token", &url, &missing, None, 1 << 20).await;
        assert!(result.is_err());
    }

    #[tokio::test]
    async fn a_snapshot_over_the_limit_fails_while_streaming() {
        let root = TempDir::new().expect("temp dir");
        let Some((bare, _, _)) = bare_repository(root.path()) else {
            eprintln!("no git binary; skipping");
            return;
        };
        // 4 MiB that packs to a few KB: the tree is over the limit, while the
        // fetched folder stays under the cap `fetch_capped` interrupts at.
        let work = root.path().join("work");
        std::fs::write(work.join("big.txt"), vec![b'a'; 4 << 20]).expect("a big file");
        assert!(git(&work, &["add", "."]));
        assert!(git(&work, &["commit", "-q", "-m", "three"]));
        let third = git_out(&work, &["rev-parse", "HEAD"]);
        let url = bare.to_string_lossy().into_owned();
        assert!(git(&work, &["push", "-q", &url, "main"]));
        let snapshot = snapshot("token", &url, &third, None, 1 << 20)
            .await
            .expect("the fetch itself works");
        assert!(collect(snapshot).await.is_err());
    }

    #[test]
    fn the_token_is_redacted_and_the_status_read_from_the_message() {
        let authorization = basic_authorization("s3cret");
        let message = redact(
            &format!("failed with {authorization} and {}", &authorization[6..]),
            &authorization,
        );
        assert!(!message.contains(&authorization[6..]));
        assert_eq!(
            status_of("HTTP status client error (401 Unauthorized)"),
            401
        );
        assert_eq!(status_of("403 Forbidden"), 403);
        assert_eq!(status_of("repository not found"), 404);
        assert_eq!(status_of("connection reset"), 502);
        assert_eq!(
            clone_url("ws/repo"),
            "https://bitbucket.org/ws/repo.git".to_owned()
        );
    }
}
