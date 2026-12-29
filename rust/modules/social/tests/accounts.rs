//! Adding a WeldSocial account by hand through the social router (TASK-387).
//! Runs on the real tenant schema when `WELDSUITE_TEST_TENANT_URL` is set and
//! returns early otherwise. The database is shared: every row has a fresh id.

use std::sync::Arc;

use axum::Router;
use axum::body::{Body, to_bytes};
use http::{Request, StatusCode};
use serde_json::{Value, json};
use tower::ServiceExt;
use weldsuite_auth::AuthContext;
use weldsuite_db::{Tenant, WorkspaceRestrictions, master_pool};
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
}

/// The router for a workspace.
fn harness() -> Option<Harness> {
    let Ok(url) = std::env::var("WELDSUITE_TEST_TENANT_URL") else {
        eprintln!("WELDSUITE_TEST_TENANT_URL not set; skipping");
        return None;
    };
    let db = master_pool(&url, 4).expect("tenant pool");
    let org = weldsuite_kit::generate_id("org");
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
    let tenant_db = db;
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
    Some(Harness { app })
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
}

#[tokio::test]
async fn an_account_added_by_hand_is_kept_for_planning() {
    let Some(h) = harness() else { return };
    // Two on one network: neither has an id there, and they don't collide.
    for name in ["Shop", "Studio"] {
        let added = h
            .ok(
                "POST",
                "/social-accounts",
                Some(json!({
                    "platform": "linkedin",
                    "name": format!(" {name} "),
                    "username": name.to_lowercase(),
                    "profileUrl": "https://www.linkedin.com/company/shop",
                })),
            )
            .await;
        let id = added["id"].as_str().expect("account id");
        let account = h.ok("GET", &format!("/social-accounts/{id}"), None).await;
        assert_eq!(account["name"], name);
        assert_eq!(account["platformAccountId"], id);
        assert_eq!(account["status"], "active");
        assert_eq!(account["connectedByUserId"], USER);
    }
}

#[tokio::test]
async fn an_account_is_named_by_its_username_without_a_name() {
    let Some(h) = harness() else { return };
    let body = json!({ "platform": "twitter", "username": "acme" });
    let added = h.ok("POST", "/social-accounts", Some(body)).await;
    let id = added["id"].as_str().expect("account id");
    let account = h.ok("GET", &format!("/social-accounts/{id}"), None).await;
    assert_eq!(account["name"], "acme");
}

#[tokio::test]
async fn an_account_that_cannot_be_kept_is_refused() {
    let Some(h) = harness() else { return };
    for body in [
        json!({ "platform": "myspace", "name": "Shop" }),
        json!({ "platform": "facebook" }),
        json!({ "platform": "facebook", "name": "  " }),
        json!({ "platform": "facebook", "name": "Shop", "profileUrl": "javascript:alert(1)" }),
    ] {
        let (status, answer) = h.call("POST", "/social-accounts", Some(body)).await;
        assert_eq!(status, StatusCode::BAD_REQUEST, "{answer}");
    }
}
