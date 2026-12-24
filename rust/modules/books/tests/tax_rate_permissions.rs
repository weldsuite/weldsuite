//! Who may write tax rates (`/api/tax-rates`), as the settings screen offers
//! it: an admin adds, changes and deletes a rate, a member only reads them.
//! Each caller holds what the role catalogue gives the role.
//!
//! Runs when `WELDSUITE_TEST_TENANT_URL` is set; otherwise returns early. The
//! tenant database is shared between runs, so the company is new each time.

#![allow(clippy::unwrap_used, reason = "one scenario, read top to bottom")]

use std::sync::Arc;

use axum::Router;
use axum::body::{Body, to_bytes};
use axum::extract::Request;
use axum::middleware::Next;
use http::{Method, StatusCode, header};
use serde_json::{Value, json};
use tower::ServiceExt;
use weldsuite_auth::AuthContext;
use weldsuite_books::BooksState;
use weldsuite_db::{PgPool, Tenant, WorkspaceRestrictions, master_pool};
use weldsuite_events::{EntityEventPublisher, TaskTracker};
use weldsuite_permissions::{
    MemberRow, PermissionGate, PermissionQueries, Permissions, ResolvedPermissions,
    role_row_permissions,
};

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

/// The ledger routers under `/api` for a caller with the system role `role`.
fn app(db: &PgPool, role: &str) -> Router {
    let gate = Arc::new(PermissionGate::new(|_| Ok(NoQueries)));
    let books = BooksState::new(EntityEventPublisher::new(None, TaskTracker::new()));
    let resolved = ResolvedPermissions {
        permissions: role_row_permissions(true, role, None),
        role: role.to_owned(),
        ..ResolvedPermissions::default()
    };
    let db = db.clone();
    weldsuite_books::routers(&books, &gate)
        .into_iter()
        .fold(Router::new(), |router, (prefix, routes)| {
            router.nest(&format!("/api{prefix}"), routes)
        })
        .layer(axum::middleware::from_fn(
            move |mut request: Request, next: Next| {
                request.extensions_mut().insert(AuthContext {
                    user_id: "user_tax_rates".to_owned(),
                    org_id: Some("org_tax_rates".to_owned()),
                    session_id: "sess_tax_rates".to_owned(),
                    factor_verification_age: None,
                });
                request.extensions_mut().insert(Tenant {
                    workspace_id: "ws_tax_rates".to_owned(),
                    clerk_org_id: Some("org_tax_rates".to_owned()),
                    db: db.clone(),
                    suspended: false,
                    restrictions: WorkspaceRestrictions::default(),
                });
                request.extensions_mut().insert(Permissions::new(
                    resolved.clone(),
                    None,
                    false,
                    "user_tax_rates".to_owned(),
                ));
                next.run(request)
            },
        ))
}

async fn call(app: &Router, method: Method, path: &str, body: &Value) -> (StatusCode, Value) {
    let request = Request::builder()
        .method(method)
        .uri(path)
        .header(header::CONTENT_TYPE, "application/json")
        .body(Body::from(body.to_string()))
        .unwrap();
    let response = app.clone().oneshot(request).await.unwrap();
    let status = response.status();
    let bytes = to_bytes(response.into_body(), usize::MAX).await.unwrap();
    (
        status,
        serde_json::from_slice(&bytes).unwrap_or(Value::Null),
    )
}

#[tokio::test]
async fn an_admin_manages_tax_rates_and_a_member_does_not() {
    let Ok(url) = std::env::var("WELDSUITE_TEST_TENANT_URL") else {
        eprintln!("WELDSUITE_TEST_TENANT_URL is not set; skipping");
        return;
    };
    let db = master_pool(&url, 2).unwrap();
    let (admin, member) = (app(&db, "ADMIN"), app(&db, "MEMBER"));

    let company = json!({ "name": "Tax rates", "jurisdictionCode": "NL", "seedDefaults": false });
    let (status, answer) = call(&admin, Method::POST, "/api/accounting-entities", &company).await;
    assert_eq!(status, StatusCode::CREATED, "{answer}");
    let rate = json!({
        "entityId": answer["data"]["id"],
        "jurisdictionCode": "NL",
        "name": "Test 9%",
        "rate": "9",
        "type": "both",
    });

    let (status, _) = call(&member, Method::POST, "/api/tax-rates", &rate).await;
    assert_eq!(status, StatusCode::FORBIDDEN);
    let (status, answer) = call(&admin, Method::POST, "/api/tax-rates", &rate).await;
    assert_eq!(status, StatusCode::CREATED, "{answer}");

    let path = format!("/api/tax-rates/{}", answer["data"]["id"].as_str().unwrap());
    let off = json!({ "isActive": false });
    for (method, body) in [(Method::PATCH, &off), (Method::DELETE, &Value::Null)] {
        let (status, _) = call(&member, method.clone(), &path, body).await;
        assert_eq!(status, StatusCode::FORBIDDEN, "{method}");
        let (status, answer) = call(&admin, method.clone(), &path, body).await;
        assert!(status.is_success(), "{method}: {answer}");
    }
}
