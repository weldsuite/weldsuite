//! `list_checks` against a stubbed provider: what each adapter reads and how
//! it comes back. No network.

use std::sync::Arc;

use super::list_checks;
use super::security_tests::{INSTALLATION_TOKEN, Stub, context, repository};

#[tokio::test]
async fn github_lists_check_runs_and_reads_statuses_as_empty_without_the_permission() {
    let stub = Arc::new(
        Stub::new()
            .on("POST", "/access_tokens", 201, INSTALLATION_TOKEN)
            .on(
                "GET",
                "/repos/acme/app/commits/abc/check-runs",
                200,
                r#"{"total_count":2,"check_runs":[
                    {"id":1,"name":"build","status":"completed","conclusion":"success",
                     "html_url":"https://github.com/acme/app/runs/1","app":{"name":"GitHub Actions"}},
                    {"id":2,"name":"test","status":"in_progress","conclusion":null,
                     "html_url":"https://github.com/acme/app/runs/2"}
                ]}"#,
            )
            .on(
                "GET",
                "/repos/acme/app/commits/abc/status",
                403,
                r#"{"message":"Resource not accessible by integration"}"#,
            ),
    );
    let ctx = context("github", None, &stub);
    let checks = list_checks(&ctx, &repository("42", "acme/app", None), "abc", Some(7))
        .await
        .expect("checks");
    let names: Vec<(&str, &str)> = checks.iter().map(|c| (c.name.as_str(), c.status)).collect();
    assert_eq!(names, [("build", "success"), ("test", "pending")]);
    assert_eq!(checks[0].source.as_deref(), Some("GitHub Actions"));
    assert!(
        stub.calls("GET", "/check-runs")[0]
            .url
            .contains("per_page=100&page=1")
    );
}

#[tokio::test]
async fn github_adds_commit_statuses_to_the_check_runs() {
    let stub = Arc::new(
        Stub::new()
            .on("POST", "/access_tokens", 201, INSTALLATION_TOKEN)
            .on(
                "GET",
                "/commits/abc/check-runs",
                200,
                r#"{"total_count":0,"check_runs":[]}"#,
            )
            .on(
                "GET",
                "/commits/abc/status",
                200,
                r#"{"state":"failure","statuses":[
                    {"id":9,"context":"ci/jenkins","state":"failure","target_url":"https://ci.example.com/9"}
                ]}"#,
            ),
    );
    let ctx = context("github", None, &stub);
    let checks = list_checks(&ctx, &repository("42", "acme/app", None), "abc", Some(7))
        .await
        .expect("checks");
    assert_eq!(checks.len(), 1);
    assert_eq!(checks[0].id, "status:9");
    assert_eq!(checks[0].status, "failure");
    assert_eq!(checks[0].url.as_deref(), Some("https://ci.example.com/9"));
}

#[tokio::test]
async fn github_fails_on_any_other_provider_error() {
    let stub = Arc::new(
        Stub::new()
            .on("POST", "/access_tokens", 201, INSTALLATION_TOKEN)
            .on("GET", "/check-runs", 500, r#"{"message":"boom"}"#),
    );
    let ctx = context("github", None, &stub);
    assert!(
        list_checks(&ctx, &repository("42", "acme/app", None), "abc", Some(7))
            .await
            .is_err()
    );
}

#[tokio::test]
async fn azure_lists_the_latest_status_per_context_and_the_blocking_policies() {
    let stub = Arc::new(
        Stub::new()
            .on(
                "GET",
                "/pullrequests/7?",
                200,
                r#"{"pullRequestId":7,"codeReviewId":7,"repository":{"project":{"id":"p-1"}}}"#,
            )
            .on(
                "GET",
                "/pullRequests/7/statuses",
                200,
                r#"{"value":[
                    {"id":1,"state":"failed","context":{"name":"build","genre":"ci"}},
                    {"id":2,"state":"succeeded","context":{"name":"build","genre":"ci"}},
                    {"id":3,"state":"notSet","context":{"name":"draft","genre":"ci"}}
                ]}"#,
            )
            .on(
                "GET",
                "/_apis/policy/evaluations",
                200,
                r#"{"value":[
                    {"evaluationId":"e-1","status":"rejected",
                     "configuration":{"isBlocking":true,"type":{"displayName":"Build"},
                                      "settings":{"displayName":"PR build"}},
                     "context":{"buildId":55}},
                    {"evaluationId":"e-2","status":"rejected",
                     "configuration":{"isBlocking":false,"type":{"displayName":"Comment requirements"}}}
                ]}"#,
            ),
    );
    let ctx = context("azure_devops", Some("https://dev.azure.com/org"), &stub);
    let checks = list_checks(
        &ctx,
        &repository("repo-1", "web/app", Some("web")),
        "abc",
        Some(7),
    )
    .await
    .expect("checks");
    let names: Vec<(&str, &str)> = checks.iter().map(|c| (c.name.as_str(), c.status)).collect();
    assert_eq!(names, [("build", "success"), ("PR build", "failure")]);
    assert_eq!(
        checks[1].url.as_deref(),
        Some("https://dev.azure.com/org/web/_build/results?buildId=55")
    );
}
