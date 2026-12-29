//! Changing a WeldSocial post through the social router: its time and
//! accounts are stored, and with "Require approval" on, changing what was
//! approved asks for approval again (TASK-426). Runs on the real tenant schema
//! when `WELDSUITE_TEST_TENANT_URL` is set and returns early otherwise. The
//! database is shared: every row has a fresh id.

#![allow(
    clippy::disallowed_methods,
    reason = "test fixtures are written in SQL"
)]

use std::sync::Arc;

use axum::Router;
use axum::body::{Body, to_bytes};
use http::{Request, StatusCode};
use serde_json::{Value, json};
use tower::ServiceExt;
use weldsuite_auth::AuthContext;
use weldsuite_db::{PgPool, Tenant, WorkspaceRestrictions, master_pool};
use weldsuite_events::{EntityEventPublisher, TaskTracker};
use weldsuite_permissions::{
    MemberRow, PermissionGate, PermissionQueries, Permissions, ResolvedPermissions,
};
use weldsuite_social::SocialState;

const USER: &str = "user_social_test";

struct NoQueries;

impl PermissionQueries for NoQueries {
    type Error = String;

    fn get_member(
        &self,
        _user_id: &str,
    ) -> impl Future<Output = Result<Option<MemberRow>, Self::Error>> + Send {
        std::future::ready(Ok(None))
    }

    fn get_role_permissions(
        &self,
        _role_id: &str,
    ) -> impl Future<Output = Result<Option<Vec<String>>, Self::Error>> + Send {
        std::future::ready(Ok(None))
    }

    fn get_team_permissions(
        &self,
        _member_id: &str,
    ) -> impl Future<Output = Result<Vec<Vec<String>>, Self::Error>> + Send {
        std::future::ready(Ok(Vec::new()))
    }
}

struct Harness {
    app: Router,
    db: PgPool,
}

/// The router for a fresh workspace, with "Require approval" on or off.
async fn harness(required: bool) -> Option<Harness> {
    let Ok(url) = std::env::var("WELDSUITE_TEST_TENANT_URL") else {
        eprintln!("WELDSUITE_TEST_TENANT_URL not set; skipping");
        return None;
    };
    let db = master_pool(&url, 4).expect("tenant pool");
    let org = weldsuite_kit::generate_id("org");
    sqlx::query("insert into workspace_settings (id, custom_settings) values ($1, $2)")
        .bind(&org)
        .bind(json!({ "social": { "defaultApprovalRequired": required } }))
        .execute(&db)
        .await
        .expect("settings");
    let state = SocialState {
        events: EntityEventPublisher::new(None, TaskTracker::new()),
        publishing: None,
    };
    let gate = Arc::new(PermissionGate::new(|_| Ok(NoQueries)));
    let resolved = ResolvedPermissions {
        permissions: ["posts:read", "posts:create", "posts:update"]
            .iter()
            .map(|p| (*p).to_owned())
            .collect(),
        ..ResolvedPermissions::default()
    };
    let tenant_db = db.clone();
    let app = weldsuite_social::router(state, &gate).layer(axum::middleware::from_fn(
        move |mut request: axum::extract::Request, next: axum::middleware::Next| {
            request.extensions_mut().insert(AuthContext {
                user_id: USER.to_owned(),
                org_id: Some(org.clone()),
                session_id: "sess_social".to_owned(),
                factor_verification_age: None,
            });
            request.extensions_mut().insert(Tenant {
                workspace_id: "ws_social_test".to_owned(),
                clerk_org_id: Some(org.clone()),
                db: tenant_db.clone(),
                suspended: false,
                restrictions: WorkspaceRestrictions::default(),
            });
            request.extensions_mut().insert(Permissions::new(
                resolved.clone(),
                None,
                false,
                USER.to_owned(),
            ));
            next.run(request)
        },
    ));
    Some(Harness { app, db })
}

impl Harness {
    async fn call(&self, method: &str, path: &str, body: Option<Value>) -> (StatusCode, Value) {
        let mut request = Request::builder().method(method).uri(path);
        let body = match body {
            Some(body) => {
                request = request.header("content-type", "application/json");
                Body::from(body.to_string())
            }
            None => Body::empty(),
        };
        let response = self
            .app
            .clone()
            .oneshot(request.body(body).expect("request"))
            .await
            .expect("response");
        let status = response.status();
        let bytes = to_bytes(response.into_body(), usize::MAX)
            .await
            .expect("body");
        let json = serde_json::from_slice(&bytes)
            .unwrap_or_else(|_| Value::String(String::from_utf8_lossy(&bytes).into_owned()));
        (status, json)
    }

    async fn ok(&self, method: &str, path: &str, body: Option<Value>) -> Value {
        let (status, answer) = self.call(method, path, body).await;
        assert!(status.is_success(), "{method} {path}: {status} {answer}");
        answer["data"].clone()
    }

    /// A post with a planned time that was submitted and approved.
    async fn approved_post(&self) -> String {
        let post = self
            .ok(
                "POST",
                "/social-posts",
                Some(json!({
                    "content": "Hello",
                    "accountIds": ["a", "b"],
                    "status": "pending_approval",
                    "scheduledAt": "2027-01-04T09:00:00.000Z",
                })),
            )
            .await;
        let id = post["id"].as_str().expect("post id").to_owned();
        let approval = self
            .ok("POST", "/social-approvals", Some(json!({ "postId": id })))
            .await;
        let approval = approval["id"].as_str().expect("approval id");
        self.ok(
            "POST",
            &format!("/social-approvals/{approval}/approve"),
            None,
        )
        .await;
        id
    }

    async fn edit(&self, id: &str, change: Value) -> Value {
        self.ok("PATCH", &format!("/social-posts/{id}"), Some(change))
            .await;
        self.ok("GET", &format!("/social-posts/{id}"), None).await
    }

    async fn pending(&self, id: &str) -> i64 {
        sqlx::query_scalar(
            "select count(*) from social_approvals where post_id = $1 and status = 'pending'",
        )
        .bind(id)
        .fetch_one(&self.db)
        .await
        .expect("count")
    }
}

#[tokio::test]
async fn another_time_keeps_the_approval() {
    let Some(h) = harness(true).await else { return };
    let id = h.approved_post().await;
    let post = h
        .edit(&id, json!({ "scheduledAt": "2027-02-01T09:00:00.000Z" }))
        .await;
    assert_eq!(post["status"], "scheduled");
    assert_eq!(post["scheduledAt"], "2027-02-01T09:00:00.000Z");
    assert!(!post["approvedAt"].is_null());
    assert_eq!(h.pending(&id).await, 0);
}

#[tokio::test]
async fn other_accounts_need_a_new_approval_that_can_be_given() {
    let Some(h) = harness(true).await else { return };
    let id = h.approved_post().await;
    let post = h
        .edit(&id, json!({ "accountIds": ["a"], "status": "scheduled" }))
        .await;
    assert_eq!(post["targetAccountIds"], json!(["a"]));
    assert_eq!(post["status"], "pending_approval");
    assert!(post["approvedAt"].is_null());
    assert_eq!(h.pending(&id).await, 1);

    let approval: String = sqlx::query_scalar(
        "select id from social_approvals where post_id = $1 and status = 'pending'",
    )
    .bind(&id)
    .fetch_one(&h.db)
    .await
    .expect("approval");
    let answer = h
        .ok(
            "POST",
            &format!("/social-approvals/{approval}/approve"),
            None,
        )
        .await;
    assert_eq!(answer["postStatus"], "scheduled");
}

#[tokio::test]
async fn submitting_again_takes_the_earlier_approval_away() {
    let Some(h) = harness(true).await else { return };
    let id = h.approved_post().await;
    h.ok("POST", "/social-approvals", Some(json!({ "postId": id })))
        .await;
    let post = h.ok("GET", &format!("/social-posts/{id}"), None).await;
    assert_eq!(post["status"], "pending_approval");
    assert!(post["approvedAt"].is_null());
}

#[tokio::test]
async fn without_the_setting_an_edit_asks_for_nothing() {
    let Some(h) = harness(false).await else {
        return;
    };
    let id = h.approved_post().await;
    let post = h.edit(&id, json!({ "content": "Hi" })).await;
    assert_eq!(post["content"], "Hi");
    assert_eq!(post["status"], "scheduled");
    assert_eq!(h.pending(&id).await, 0);
}
