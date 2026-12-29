//! Adding and removing a WeldAds ad account by hand, and campaigns on it, through
//! the ads router (TASK-390).
//! Runs on the real tenant schema when `WELDSUITE_TEST_TENANT_URL` is set and
//! returns early otherwise. The database is shared: every row has a fresh id.

use std::sync::Arc;

use axum::Router;
use axum::body::{Body, to_bytes};
use http::{Request, StatusCode};
use serde_json::{Value, json};
use tower::ServiceExt;
use weldsuite_ads::AdsState;
use weldsuite_auth::AuthContext;
use weldsuite_db::{Tenant, WorkspaceRestrictions, master_pool};
use weldsuite_events::{EntityEventPublisher, TaskTracker};
use weldsuite_permissions::{
    MemberRow, PermissionGate, PermissionQueries, Permissions, ResolvedPermissions,
};

const USER: &str = "user_ads_test";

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
    let state = AdsState {
        events: EntityEventPublisher::new(None, TaskTracker::new()),
        master: None,
    };
    let gate = Arc::new(PermissionGate::new(|_| Ok(NoQueries)));
    let resolved = ResolvedPermissions {
        permissions: [
            "ad_accounts:read",
            "ad_accounts:update",
            "ad_campaigns:read",
            "ad_campaigns:create",
            "ad_campaigns:update",
        ]
        .iter()
        .map(|p| (*p).to_owned())
        .collect(),
        ..ResolvedPermissions::default()
    };
    let tenant_db = db;
    let app = weldsuite_ads::router(state, &gate).layer(axum::middleware::from_fn(
        move |mut request: axum::extract::Request, next: axum::middleware::Next| {
            request.extensions_mut().insert(AuthContext {
                user_id: USER.to_owned(),
                org_id: Some(org.clone()),
                session_id: "sess_ads".to_owned(),
                factor_verification_age: None,
            });
            request.extensions_mut().insert(Tenant {
                workspace_id: "ws_ads_test".to_owned(),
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
async fn a_campaign_is_planned_on_an_account_added_by_hand() {
    let Some(h) = harness() else { return };
    let new = |name: &str| json!({ "platform": "google", "name": name, "currency": "EUR" });
    let shop = h.ok("POST", "/ad-accounts", Some(new(" Shop "))).await;
    let other = h.ok("POST", "/ad-accounts", Some(new("Other"))).await;
    assert_eq!(shop["name"], "Shop");
    assert_eq!(shop["currency"], "EUR");
    assert_eq!(shop["isSelected"], true);
    assert_eq!(shop["platformAccountId"], shop["id"]);
    // Both hang under the platform's one local connection.
    assert_eq!(shop["connectionId"], other["connectionId"]);

    let id = shop["id"].as_str().expect("account id");
    let campaign = h
        .ok(
            "POST",
            "/ad-campaigns",
            Some(json!({
                "adAccountId": id,
                "name": "Spring",
                "objective": "OUTCOME_SALES",
                "dailyBudget": 1000,
            })),
        )
        .await;
    assert_eq!(campaign["currency"], "EUR");

    let campaign = format!(
        "/ad-campaigns/{}",
        campaign["id"].as_str().expect("campaign id")
    );
    h.ok("GET", &campaign, None).await;
    let account = format!("/ad-accounts/{id}");
    let (status, _) = h.call("DELETE", &account, None).await;
    assert_eq!(status, StatusCode::NO_CONTENT);
    let (status, _) = h.call("GET", &campaign, None).await;
    assert_eq!(status, StatusCode::NOT_FOUND);
    let (status, _) = h.call("DELETE", &account, None).await;
    assert_eq!(status, StatusCode::NOT_FOUND);
    // The other account stays.
    let left = h.ok("GET", "/ad-accounts", None).await;
    let ids: Vec<&Value> = left
        .as_array()
        .expect("accounts")
        .iter()
        .map(|a| &a["id"])
        .collect();
    assert!(ids.contains(&&other["id"]) && !ids.contains(&&shop["id"]));
}

#[tokio::test]
async fn an_account_needs_a_platform_a_name_and_a_currency() {
    let Some(h) = harness() else { return };
    for body in [
        json!({ "platform": "linkedin", "name": "Shop", "currency": "EUR" }),
        json!({ "platform": "google", "name": " ", "currency": "EUR" }),
        json!({ "platform": "google", "name": "Shop", "currency": "euro" }),
        json!({ "platform": "google", "name": "Shop" }),
    ] {
        let (status, answer) = h.call("POST", "/ad-accounts", Some(body)).await;
        assert_eq!(status, StatusCode::BAD_REQUEST, "{answer}");
    }
}
