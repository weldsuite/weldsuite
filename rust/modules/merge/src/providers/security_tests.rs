//! The security adapters against a stubbed provider: every call is answered
//! by URL and method, and what was sent is checked. No network.

use std::collections::{HashMap, VecDeque};
use std::sync::{Arc, Mutex, OnceLock, PoisonError};

use base64::Engine as _;
use serde_json::{Map, Value, json};
use weldsuite_ports::{
    BoxFuture, DynOutboundHttp, HttpRequest, HttpResponse, OutboundHttp, PortError,
};

use super::{
    AdapterContext, RepositoryRef, azure_security, bitbucket_security, github_security,
    gitlab_security, parse_webhook,
};
use crate::security::report::{Annotation, CheckState, PullRequestTarget};
use crate::security::source::Snapshot;
use crate::{MergeState, Overrides};

type Reply = (u16, Vec<(String, String)>, Vec<u8>);

struct Route {
    method: &'static str,
    needle: String,
    replies: Mutex<VecDeque<Reply>>,
}

/// Answers by method and a substring of the URL, first match wins; the last
/// reply of a route repeats. Anything else is a 404. Every request is kept.
pub(super) struct Stub {
    routes: Vec<Route>,
    log: Mutex<Vec<HttpRequest>>,
}

impl Stub {
    pub(super) fn new() -> Self {
        Self {
            routes: Vec::new(),
            log: Mutex::new(Vec::new()),
        }
    }

    pub(super) fn on(self, method: &'static str, needle: &str, status: u16, body: &str) -> Self {
        self.on_headers(method, needle, status, &[], body)
    }

    fn on_headers(
        mut self,
        method: &'static str,
        needle: &str,
        status: u16,
        headers: &[(&str, &str)],
        body: &str,
    ) -> Self {
        self.routes.push(Route {
            method,
            needle: needle.to_owned(),
            replies: Mutex::new(VecDeque::from([(
                status,
                headers
                    .iter()
                    .map(|(n, v)| ((*n).to_owned(), (*v).to_owned()))
                    .collect(),
                body.as_bytes().to_vec(),
            )])),
        });
        self
    }

    /// Another reply for the route added last (after the first).
    fn then(self, status: u16, headers: &[(&str, &str)], body: &str) -> Self {
        if let Some(route) = self.routes.last() {
            route
                .replies
                .lock()
                .unwrap_or_else(PoisonError::into_inner)
                .push_back((
                    status,
                    headers
                        .iter()
                        .map(|(n, v)| ((*n).to_owned(), (*v).to_owned()))
                        .collect(),
                    body.as_bytes().to_vec(),
                ));
        }
        self
    }

    fn requests(&self) -> Vec<HttpRequest> {
        self.log
            .lock()
            .unwrap_or_else(PoisonError::into_inner)
            .clone()
    }

    /// The requests of a method whose URL has `needle`.
    pub(super) fn calls(&self, method: &str, needle: &str) -> Vec<HttpRequest> {
        self.requests()
            .into_iter()
            .filter(|request| request.method == method && request.url.contains(needle))
            .collect()
    }
}

impl DynOutboundHttp for Stub {
    fn send(&self, request: HttpRequest) -> BoxFuture<'_, Result<HttpResponse, PortError>> {
        let reply = self
            .routes
            .iter()
            .find(|route| route.method == request.method && request.url.contains(&route.needle))
            .map_or_else(
                || (404, Vec::new(), b"{\"message\":\"Not Found\"}".to_vec()),
                |route| {
                    let mut replies = route.replies.lock().unwrap_or_else(PoisonError::into_inner);
                    if replies.len() > 1 {
                        replies.pop_front()
                    } else {
                        replies.front().cloned()
                    }
                    .unwrap_or((500, Vec::new(), Vec::new()))
                },
            );
        self.log
            .lock()
            .unwrap_or_else(PoisonError::into_inner)
            .push(request);
        let (status, headers, body) = reply;
        let mut response = HttpResponse::new(status, body);
        response.headers = headers;
        Box::pin(std::future::ready(Ok(response)))
    }
}

fn test_key() -> &'static str {
    static KEY: OnceLock<String> = OnceLock::new();
    KEY.get_or_init(|| {
        use aws_lc_rs::encoding::{AsDer, Pkcs8V1Der};
        let key = aws_lc_rs::rsa::KeyPair::generate(aws_lc_rs::rsa::KeySize::Rsa2048)
            .expect("an RSA key");
        let der: Pkcs8V1Der<'static> = key.as_der().expect("pkcs8");
        let body = base64::engine::general_purpose::STANDARD.encode(der.as_ref());
        format!("-----BEGIN PRIVATE KEY-----\n{body}\n-----END PRIVATE KEY-----\n")
    })
}

fn state() -> MergeState {
    MergeState {
        events: weldsuite_events::EntityEventPublisher::new(
            None,
            tokio_util::task::TaskTracker::new(),
        ),
        env: Arc::new(HashMap::from([
            ("GITHUB_APP_ID".to_owned(), "12345".to_owned()),
            ("GITHUB_APP_PRIVATE_KEY".to_owned(), test_key().to_owned()),
        ])),
        http: None,
        tenants: None,
        master: None,
        cache: None,
        realtime: None,
        push_http: None,
        mail: weldsuite_mail_domain::outbound::OutboundBindings::default(),
        ai: None,
        security: None,
    }
}

pub(super) fn context(provider: &str, host: Option<&str>, stub: &Arc<Stub>) -> AdapterContext {
    AdapterContext {
        state: state(),
        overrides: Overrides {
            http: Some(OutboundHttp(stub.clone())),
            ..Overrides::default()
        },
        connection: json!({
            "provider": provider,
            "externalAccountId": "4242",
            "host": host,
        }),
        member_token: Some("member-token".to_owned()),
    }
}

pub(super) fn repository(
    external_id: &str,
    full_name: &str,
    project: Option<&str>,
) -> RepositoryRef {
    RepositoryRef {
        external_id: external_id.to_owned(),
        full_name: full_name.to_owned(),
        external_project: project.map(str::to_owned),
        default_branch: Some("main".to_owned()),
        security_scan: true,
    }
}

fn target() -> PullRequestTarget {
    PullRequestTarget {
        number: 7,
        head_sha: "headsha".to_owned(),
        details_url: "https://app.example.com/weldmerge/pr/7".to_owned(),
    }
}

fn completed(conclusion: &'static str, annotations: Vec<Annotation>) -> CheckState {
    CheckState::Completed {
        conclusion,
        title: "2 findings".to_owned(),
        summary: "Summary".to_owned(),
        annotations,
    }
}

fn annotation(line: u32) -> Annotation {
    Annotation {
        path: "src/a.rs".to_owned(),
        start_line: line,
        end_line: line,
        level: "warning",
        title: "Finding".to_owned(),
        message: "Message".to_owned(),
    }
}

async fn collect(snapshot: Snapshot) -> Vec<u8> {
    let mut body = snapshot.body;
    let mut out = Vec::new();
    while let Some(chunk) = body.next_chunk().await.expect("a chunk") {
        out.extend_from_slice(&chunk);
    }
    out
}

fn header<'a>(request: &'a HttpRequest, name: &str) -> Option<&'a str> {
    request
        .headers
        .iter()
        .find(|(n, _)| n.eq_ignore_ascii_case(name))
        .map(|(_, v)| v.as_str())
}

fn body_json(request: &HttpRequest) -> Value {
    serde_json::from_slice(request.body.as_deref().unwrap_or(b"null")).unwrap_or(Value::Null)
}

pub(super) const INSTALLATION_TOKEN: &str =
    r#"{"token":"installation-token","expires_at":"2099-01-01T00:00:00Z"}"#;
const SCOPED_TOKEN: &str = r#"{"token":"scoped-token","expires_at":"2099-01-01T00:00:00Z"}"#;

// ── GitHub ─────────────────────────────────────────────────────────────────

#[tokio::test]
async fn github_snapshot_streams_the_tarball_with_a_one_repository_token() {
    let stub = Arc::new(
        Stub::new()
            .on("POST", "/access_tokens", 201, SCOPED_TOKEN)
            .on_headers(
                "GET",
                "/repos/acme/app/tarball/abc",
                200,
                &[("content-length", "8")],
                "TARBYTES",
            ),
    );
    let ctx = context("github", None, &stub);
    let snapshot =
        github_security::snapshot(&ctx, &repository("42", "acme/app", None), "abc", 1000)
            .await
            .expect("snapshot");
    assert_eq!(snapshot.length, Some(8));
    assert_eq!(collect(snapshot).await, b"TARBYTES");

    let mints = stub.calls("POST", "/access_tokens");
    assert_eq!(
        mints.len(),
        1,
        "one mint: the scoped token, no installation token"
    );
    assert!(
        mints[0]
            .url
            .ends_with("/app/installations/4242/access_tokens")
    );
    let asked = body_json(&mints[0]);
    assert_eq!(asked["repository_ids"], json!([42]));
    assert_eq!(asked["permissions"], json!({ "contents": "read" }));
    let download = &stub.calls("GET", "/tarball/abc")[0];
    assert_eq!(
        header(download, "authorization"),
        Some("Bearer scoped-token")
    );
}

#[tokio::test]
async fn github_snapshot_over_the_limit_is_refused_before_it_is_read() {
    let stub = Arc::new(
        Stub::new()
            .on("POST", "/access_tokens", 201, SCOPED_TOKEN)
            .on_headers("GET", "/tarball/", 200, &[("content-length", "5000")], "x"),
    );
    let ctx = context("github", None, &stub);
    let Err(error) =
        github_security::snapshot(&ctx, &repository("42", "acme/app", None), "abc", 1000).await
    else {
        panic!("a snapshot over the limit");
    };
    assert!(error.is_status(&[413]));
}

#[tokio::test]
async fn github_diff_tree_and_branch_head() {
    let stub = Arc::new(
        Stub::new()
            .on("POST", "/access_tokens", 201, INSTALLATION_TOKEN)
            .on(
                "GET",
                "/compare/base...head",
                200,
                "diff --git a/x b/x\n+added\n",
            )
            .on(
                "GET",
                "/git/trees/abc?recursive=1",
                200,
                r#"{"truncated":false,"tree":[{"path":"a.rs","type":"blob","size":3},{"path":"d","type":"tree","sha":"s1"}]}"#,
            )
            .on(
                "GET",
                "/git/trees/big?recursive=1",
                200,
                r#"{"truncated":true,"tree":[]}"#,
            )
            .on(
                "GET",
                "/git/trees/big",
                200,
                r#"{"tree":[{"path":"d","type":"tree","sha":"s1"}]}"#,
            )
            .on(
                "GET",
                "/git/trees/s1",
                200,
                r#"{"tree":[{"path":"f.rs","type":"blob","size":9}]}"#,
            )
            .on("GET", "/branches/main", 200, r#"{"commit":{"sha":"tip"}}"#),
    );
    let ctx = context("github", None, &stub);
    let repo = repository("42", "acme/app", None);
    let diff = github_security::diff(&ctx, &repo, "base", "head", 1000)
        .await
        .expect("diff");
    assert_eq!(diff, b"diff --git a/x b/x\n+added\n");
    let compare = &stub.calls("GET", "/compare/")[0];
    assert_eq!(
        header(compare, "accept"),
        Some("application/vnd.github.diff")
    );
    assert_eq!(
        header(compare, "authorization"),
        Some("Bearer installation-token")
    );
    // A diff over the limit is cut at its last whole line.
    let cut = github_security::diff(&ctx, &repo, "base", "head", 22)
        .await
        .expect("cut diff");
    assert_eq!(cut, b"diff --git a/x b/x\n");

    let tree = github_security::tree(&ctx, &repo, "abc")
        .await
        .expect("tree");
    assert_eq!(
        tree.iter()
            .map(|e| (e.path.as_str(), e.size))
            .collect::<Vec<_>>(),
        vec![("a.rs", Some(3))]
    );
    // A truncated listing is read again, directory by directory.
    let big = github_security::tree(&ctx, &repo, "big")
        .await
        .expect("big");
    assert_eq!(
        big.iter().map(|e| e.path.as_str()).collect::<Vec<_>>(),
        vec!["d/f.rs"]
    );
    assert_eq!(
        github_security::branch_head(&ctx, &repo, "main")
            .await
            .expect("head"),
        Some("tip".to_owned())
    );
}

#[tokio::test]
async fn github_check_run_with_more_than_fifty_annotations() {
    let stub = Arc::new(
        Stub::new()
            .on("POST", "/access_tokens", 201, INSTALLATION_TOKEN)
            .on("POST", "/check-runs", 201, r#"{"id":777}"#)
            .on("PATCH", "/check-runs/777", 200, "{}"),
    );
    let ctx = context("github", None, &stub);
    let repo = repository("42", "acme/app", None);
    let annotations: Vec<Annotation> = (1..=120).map(annotation).collect();
    let id = github_security::report_check(
        &ctx,
        &repo,
        &target(),
        None,
        &completed("failure", annotations),
    )
    .await
    .expect("check");
    assert_eq!(id, Some("777".to_owned()));
    let created = &stub.calls("POST", "/check-runs")[0];
    let sent = body_json(created);
    assert_eq!(sent["head_sha"], "headsha");
    assert_eq!(sent["conclusion"], "failure");
    assert_eq!(
        sent["output"]["annotations"].as_array().map(Vec::len),
        Some(50)
    );
    let patches = stub.calls("PATCH", "/check-runs/777");
    assert_eq!(patches.len(), 2, "70 more annotations, 50 and 20");
    assert_eq!(
        body_json(&patches[1])["output"]["annotations"]
            .as_array()
            .map(Vec::len),
        Some(20)
    );
}

#[tokio::test]
async fn github_without_checks_write_the_check_is_skipped() {
    let stub = Arc::new(
        Stub::new()
            .on("POST", "/access_tokens", 201, INSTALLATION_TOKEN)
            .on(
                "POST",
                "/check-runs",
                403,
                r#"{"message":"Resource not accessible"}"#,
            )
            .on(
                "GET",
                "/app/installations/4242",
                200,
                r#"{"permissions":{"checks":"read","contents":"read"}}"#,
            ),
    );
    let ctx = context("github", None, &stub);
    let repo = repository("42", "acme/app", None);
    let id = github_security::report_check(&ctx, &repo, &target(), None, &CheckState::InProgress)
        .await
        .expect("a 403 is not an error");
    assert_eq!(id, None);
    assert_eq!(
        github_security::checks_permission(&ctx)
            .await
            .expect("permission"),
        Some("missing")
    );
}

#[tokio::test]
async fn github_comment_is_edited_and_recreated_when_it_was_deleted() {
    let stub = Arc::new(
        Stub::new()
            .on("POST", "/access_tokens", 201, INSTALLATION_TOKEN)
            .on("PATCH", "/issues/comments/5", 404, "{}")
            .on("POST", "/issues/7/comments", 201, r#"{"id":9}"#),
    );
    let ctx = context("github", None, &stub);
    let repo = repository("42", "acme/app", None);
    let id = github_security::upsert_comment(&ctx, &repo, &target(), Some("5"), "hello")
        .await
        .expect("comment");
    assert_eq!(id, "9");
    assert_eq!(
        body_json(&stub.calls("POST", "/issues/7/comments")[0])["body"],
        "hello"
    );
}

// ── GitLab ─────────────────────────────────────────────────────────────────

#[tokio::test]
async fn gitlab_archive_backs_off_on_429_and_then_streams() {
    let stub = Arc::new(
        Stub::new()
            .on_headers(
                "GET",
                "/repository/archive.tar.gz",
                429,
                &[("retry-after", "0")],
                "slow down",
            )
            .then(200, &[("content-length", "3")], "TGZ"),
    );
    let ctx = context("gitlab", None, &stub);
    let snapshot = gitlab_security::snapshot(&ctx, &repository("7", "g/p", None), "abc", 1000)
        .await
        .expect("snapshot after the backoff");
    assert_eq!(collect(snapshot).await, b"TGZ");
    let attempts = stub.calls("GET", "/repository/archive.tar.gz");
    assert_eq!(attempts.len(), 2);
    assert!(
        attempts[0]
            .url
            .starts_with("https://gitlab.com/api/v4/projects/7/")
    );
    assert!(attempts[0].url.ends_with("sha=abc"));
    assert_eq!(
        header(&attempts[0], "authorization"),
        Some("Bearer member-token")
    );
}

#[tokio::test]
async fn gitlab_archive_gives_up_after_four_429s() {
    let stub = Arc::new(Stub::new().on_headers(
        "GET",
        "/repository/archive.tar.gz",
        429,
        &[("retry-after", "0")],
        "slow down",
    ));
    let ctx = context("gitlab", None, &stub);
    let Err(error) =
        gitlab_security::snapshot(&ctx, &repository("7", "g/p", None), "abc", 1000).await
    else {
        panic!("rate limited");
    };
    assert!(error.is_status(&[429]));
    assert_eq!(stub.calls("GET", "/archive.tar.gz").len(), 4);
}

#[tokio::test]
async fn gitlab_tree_follows_keyset_links_and_the_diff_gets_headers() {
    let stub = Arc::new(
        Stub::new()
            .on_headers(
                "GET",
                "page_token=next1",
                200,
                &[],
                r#"[{"type":"blob","path":"b.rs"}]"#,
            )
            .on_headers(
                "GET",
                "/repository/tree",
                200,
                &[(
                    "link",
                    "<https://gitlab.com/api/v4/projects/7/repository/tree?recursive=true&pagination=keyset&per_page=100&ref=abc&page_token=next1>; rel=\"next\"",
                )],
                r#"[{"type":"blob","path":"a.rs"},{"type":"tree","path":"d"}]"#,
            )
            .on(
                "GET",
                "/repository/compare",
                200,
                r#"{"diffs":[{"old_path":"a.rs","new_path":"a.rs","new_file":false,"deleted_file":false,"diff":"@@ -1 +1 @@\n-x\n+y\n"},{"old_path":"n.rs","new_path":"n.rs","new_file":true,"deleted_file":false,"diff":"@@ -0,0 +1 @@\n+z\n"}]}"#,
            ),
    );
    let ctx = context("gitlab", Some("https://git.example.com/"), &stub);
    let repo = repository("7", "g/p", None);
    let tree = gitlab_security::tree(&ctx, &repo, "abc")
        .await
        .expect("tree");
    assert_eq!(
        tree.iter().map(|e| e.path.as_str()).collect::<Vec<_>>(),
        vec!["a.rs", "b.rs"]
    );
    assert!(
        stub.requests()[0]
            .url
            .starts_with("https://git.example.com/api/v4/")
    );
    let diff = String::from_utf8(
        gitlab_security::diff(&ctx, &repo, "base", "head", 10_000)
            .await
            .expect("diff"),
    )
    .expect("utf8");
    assert!(
        diff.contains("diff --git a/a.rs b/a.rs\n--- a/a.rs\n+++ b/a.rs\n@@ -1 +1 @@\n-x\n+y\n")
    );
    assert!(diff.contains("--- /dev/null\n+++ b/n.rs\n"));
}

#[tokio::test]
async fn gitlab_status_note_and_hook() {
    let stub = Arc::new(
        Stub::new()
            .on("POST", "/statuses/headsha", 201, "{}")
            .on("PUT", "/merge_requests/7/notes/5", 404, "{}")
            .on("POST", "/merge_requests/7/notes", 201, r#"{"id":31}"#)
            .on("PUT", "/hooks/99", 200, "{}"),
    );
    let ctx = context("gitlab", None, &stub);
    let repo = repository("7", "g/p", None);
    gitlab_security::report_check(&ctx, &repo, &target(), &completed("failure", Vec::new()))
        .await
        .expect("status");
    let status = body_json(&stub.calls("POST", "/statuses/headsha")[0]);
    assert_eq!(status["state"], "failed");
    assert_eq!(status["name"], "weldmerge/security");
    let id = gitlab_security::upsert_comment(&ctx, &repo, &target(), Some("5"), "hi")
        .await
        .expect("note");
    assert_eq!(id, "31");
    gitlab_security::ensure_push_hook(&ctx, &repo, "99", "https://x/hook", "secret")
        .await
        .expect("hook");
    let hook = body_json(&stub.calls("PUT", "/hooks/99")[0]);
    assert_eq!(hook["push_events"], true);
    assert_eq!(hook["url"], "https://x/hook");
}

// ── Bitbucket ──────────────────────────────────────────────────────────────

#[tokio::test]
async fn bitbucket_diff_tree_status_comment_and_hook() {
    let stub = Arc::new(
        Stub::new()
            .on(
                "GET",
                "/diff/head..base?topic=false",
                200,
                "diff --git a/x b/x\n+added\n",
            )
            .on(
                "GET",
                "page=2",
                200,
                r#"{"values":[{"type":"commit_file","path":"b.rs","size":2}]}"#,
            )
            .on("GET", "/src/abc/a%20b.rs", 200, "raw file")
            .on(
                "GET",
                "/src/abc/",
                200,
                r#"{"values":[{"type":"commit_file","path":"a.rs","size":1},{"type":"commit_directory","path":"d"}],"next":"https://api.bitbucket.org/2.0/repositories/ws/repo/src/abc/?page=2"}"#,
            )
            .on("GET", "/refs/branches/main", 200, r#"{"target":{"hash":"tip"}}"#)
            .on("POST", "/commit/headsha/statuses/build", 201, "{}")
            .on("PUT", "/pullrequests/7/comments/5", 200, "{}")
            .on("PUT", "/hooks/%7Buuid%7D", 200, "{}"),
    );
    let ctx = context("bitbucket", None, &stub);
    let repo = repository("{r}", "ws/repo", Some("ws"));
    let diff = bitbucket_security::diff(&ctx, &repo, "base", "head", 1000)
        .await
        .expect("diff");
    assert_eq!(diff, b"diff --git a/x b/x\n+added\n");
    let tree = bitbucket_security::tree(&ctx, &repo, "abc")
        .await
        .expect("tree");
    assert_eq!(
        tree.iter().map(|e| e.path.as_str()).collect::<Vec<_>>(),
        vec!["a.rs", "b.rs"]
    );
    assert_eq!(
        bitbucket_security::file(&ctx, &repo, "abc", "a b.rs", 100)
            .await
            .expect("file"),
        b"raw file"
    );
    assert_eq!(
        bitbucket_security::branch_head(&ctx, &repo, "main")
            .await
            .expect("head"),
        Some("tip".to_owned())
    );
    bitbucket_security::report_check(&ctx, &repo, &target(), &completed("neutral", Vec::new()))
        .await
        .expect("status");
    let status = body_json(&stub.calls("POST", "/statuses/build")[0]);
    assert_eq!(status["state"], "STOPPED");
    assert_eq!(status["key"], "weldmerge-security");
    assert_eq!(
        bitbucket_security::upsert_comment(&ctx, &repo, &target(), Some("5"), "hi")
            .await
            .expect("comment"),
        "5"
    );
    bitbucket_security::ensure_push_hook(&ctx, &repo, "{uuid}", "https://x/hook")
        .await
        .expect("hook");
    let hook = body_json(&stub.calls("PUT", "/hooks/")[0]);
    assert!(
        hook["events"]
            .as_array()
            .is_some_and(|events| events.iter().any(|event| event == "repo:push"))
    );
    assert!(hook.get("secret").is_none(), "the stored secret is kept");
}

// ── Azure DevOps ───────────────────────────────────────────────────────────

#[tokio::test]
async fn azure_snapshot_reads_the_commit_tree_as_a_zip() {
    let stub = Arc::new(
        Stub::new()
            .on("GET", "/commits/abc", 200, r#"{"treeId":"tree123"}"#)
            .on_headers(
                "GET",
                "/trees/tree123?$format=zip",
                200,
                &[("content-length", "3")],
                "ZIP",
            ),
    );
    let ctx = context("azure_devops", Some("https://dev.azure.com/org"), &stub);
    let repo = repository("rid", "proj/repo", Some("proj"));
    let snapshot = azure_security::snapshot(&ctx, &repo, "abc", 1000)
        .await
        .expect("snapshot");
    assert_eq!(snapshot.format, weldsuite_merge_scan::ArchiveFormat::Zip);
    assert_eq!(collect(snapshot).await, b"ZIP");
    let read = &stub.calls("GET", "/trees/tree123")[0];
    assert!(
        read.url
            .starts_with("https://dev.azure.com/org/proj/_apis/git/repositories/rid/trees/")
    );
}

#[tokio::test]
async fn azure_diff_is_built_from_the_two_blobs() {
    let stub = Arc::new(
        Stub::new()
            .on(
                "GET",
                "/diffs/commits",
                200,
                r#"{"changes":[
                    {"changeType":"edit","item":{"path":"/src/a.rs","objectId":"new1","originalObjectId":"old1"}},
                    {"changeType":"add","item":{"path":"/n.rs","objectId":"new2"}},
                    {"changeType":"edit","item":{"path":"/src","isFolder":true,"objectId":"t"}}
                ]}"#,
            )
            .on("GET", "/blobs/old1", 200, "one\ntwo\nthree\n")
            .on("GET", "/blobs/new1", 200, "one\nTWO\nthree\n")
            .on("GET", "/blobs/new2", 200, "fresh\n"),
    );
    let ctx = context("azure_devops", Some("https://dev.azure.com/org"), &stub);
    let repo = repository("rid", "proj/repo", Some("proj"));
    let diff = String::from_utf8(
        azure_security::diff(&ctx, &repo, "base", "head", 10_000)
            .await
            .expect("diff"),
    )
    .expect("utf8");
    assert!(diff.contains(
        "diff --git a/src/a.rs b/src/a.rs\n--- a/src/a.rs\n+++ b/src/a.rs\n@@ -1,3 +1,3 @@\n one\n-two\n+TWO\n three\n"
    ));
    assert!(diff.contains("--- /dev/null\n+++ b/n.rs\n@@ -0,0 +1,1 @@\n+fresh\n"));
}

#[tokio::test]
async fn azure_tree_branch_head_status_and_comment_thread() {
    let stub = Arc::new(
        Stub::new()
            .on("GET", "/commits/abc", 200, r#"{"treeId":"tree123"}"#)
            .on(
                "GET",
                "/trees/tree123?recursive=true",
                200,
                r#"{"treeEntries":[{"relativePath":"a.rs","gitObjectType":"blob","size":4},{"relativePath":"d","gitObjectType":"tree"}]}"#,
            )
            .on(
                "GET",
                "/refs?filter=",
                200,
                r#"{"value":[{"name":"refs/heads/main-2","objectId":"no"},{"name":"refs/heads/main","objectId":"tip"}]}"#,
            )
            .on("POST", "/pullRequests/7/statuses", 201, "{}")
            .on("PATCH", "/threads/3/comments/4", 404, "{}")
            .on(
                "POST",
                "/pullRequests/7/threads",
                200,
                r#"{"id":12,"comments":[{"id":1}]}"#,
            ),
    );
    let ctx = context("azure_devops", Some("https://dev.azure.com/org/"), &stub);
    let repo = repository("rid", "proj/repo", Some("proj"));
    let tree = azure_security::tree(&ctx, &repo, "abc")
        .await
        .expect("tree");
    assert_eq!(
        tree.iter()
            .map(|e| (e.path.as_str(), e.size))
            .collect::<Vec<_>>(),
        vec![("a.rs", Some(4))]
    );
    assert_eq!(
        azure_security::branch_head(&ctx, &repo, "main")
            .await
            .expect("head"),
        Some("tip".to_owned())
    );
    azure_security::report_check(&ctx, &repo, &target(), &completed("success", Vec::new()))
        .await
        .expect("status");
    let status = body_json(&stub.calls("POST", "/statuses")[0]);
    assert_eq!(status["state"], "succeeded");
    assert_eq!(
        status["context"],
        json!({ "name": "security", "genre": "weldmerge" })
    );
    let id = azure_security::upsert_comment(&ctx, &repo, &target(), Some("3:4"), "hi")
        .await
        .expect("thread");
    assert_eq!(id, "12:1");
}

// ── The push deliveries each provider sends ───────────────────────────────

fn map(value: &Value) -> Map<String, Value> {
    value.as_object().cloned().unwrap_or_default()
}

fn pushes(
    provider: &str,
    headers: &Value,
    body: &Value,
) -> Vec<(String, String, Option<String>, String)> {
    parse_webhook(provider, &map(headers), body)
        .into_iter()
        .filter_map(|event| match event {
            super::WebhookEvent::Push {
                repository,
                git_ref,
                before,
                after,
            } => Some((repository, git_ref, before, after)),
            _ => None,
        })
        .collect()
}

const ZERO: &str = "0000000000000000000000000000000000000000";

#[test]
fn gitlab_push_hook_is_a_push() {
    let body = json!({
        "object_kind": "push", "ref": "refs/heads/main", "before": "aaa", "after": "bbb",
        "project": { "id": 7 }
    });
    assert_eq!(
        pushes("gitlab", &json!({}), &body),
        vec![(
            "7".to_owned(),
            "refs/heads/main".to_owned(),
            Some("aaa".to_owned()),
            "bbb".to_owned()
        )]
    );
    // A new branch has no before; a deleted branch and a tag are no push.
    let created = json!({ "object_kind": "push", "ref": "refs/heads/n", "before": ZERO, "after": "bbb", "project": { "id": 7 } });
    assert_eq!(pushes("gitlab", &json!({}), &created)[0].2, None);
    let deleted = json!({ "object_kind": "push", "ref": "refs/heads/n", "before": "aaa", "after": ZERO, "project": { "id": 7 } });
    assert!(pushes("gitlab", &json!({}), &deleted).is_empty());
    let tag = json!({ "object_kind": "tag_push", "ref": "refs/tags/v1", "before": ZERO, "after": "bbb", "project": { "id": 7 } });
    assert!(pushes("gitlab", &json!({}), &tag).is_empty());
}

#[test]
fn bitbucket_repo_push_is_a_push_per_branch() {
    let body = json!({
        "repository": { "uuid": "{r1}" },
        "push": { "changes": [
            { "old": { "target": { "hash": "aaa" } }, "new": { "type": "branch", "name": "main", "target": { "hash": "bbb" } } },
            { "old": null, "new": { "type": "branch", "name": "feat", "target": { "hash": "ccc" } } },
            { "old": null, "new": { "type": "tag", "name": "v1", "target": { "hash": "ddd" } } },
            { "old": { "target": { "hash": "eee" } }, "new": null }
        ] }
    });
    assert_eq!(
        pushes("bitbucket", &json!({ "x-event-key": "repo:push" }), &body),
        vec![
            (
                "{r1}".to_owned(),
                "refs/heads/main".to_owned(),
                Some("aaa".to_owned()),
                "bbb".to_owned()
            ),
            (
                "{r1}".to_owned(),
                "refs/heads/feat".to_owned(),
                None,
                "ccc".to_owned()
            ),
        ]
    );
}

#[test]
fn azure_git_push_is_a_push_per_updated_branch() {
    let body = json!({
        "eventType": "git.push",
        "resource": {
            "repository": { "id": "rid" },
            "refUpdates": [
                { "name": "refs/heads/main", "oldObjectId": "aaa", "newObjectId": "bbb" },
                { "name": "refs/tags/v1", "oldObjectId": ZERO, "newObjectId": "ccc" },
                { "name": "refs/heads/gone", "oldObjectId": "ddd", "newObjectId": ZERO }
            ]
        }
    });
    assert_eq!(
        pushes("azure_devops", &json!({}), &body),
        vec![(
            "rid".to_owned(),
            "refs/heads/main".to_owned(),
            Some("aaa".to_owned()),
            "bbb".to_owned()
        )]
    );
}
