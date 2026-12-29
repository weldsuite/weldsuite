//! The sheets router with a stand-in engine, for a member with given permissions.

use std::sync::{Arc, Mutex};

use axum::Router;
use axum::body::{Body, to_bytes};
use http::{Request, StatusCode};
use serde_json::Value;
use tower::ServiceExt;
use weldsuite_auth::AuthContext;
use weldsuite_db::{PgPool, Tenant, TenantPermissionQueries, WorkspaceRestrictions, master_pool};
use weldsuite_events::{EntityEventPublisher, TaskTracker};
use weldsuite_kit::ApiError;
use weldsuite_permissions::{PermissionGate, Permissions, ResolvedPermissions};
use weldsuite_ports::BoxFuture;
use weldsuite_ports::collab::{CollabError, CollabRooms};
use weldsuite_sheets::SheetsState;

/// Who owns the sheets the tests make.
pub(crate) const OWNER: &str = "user_live_owner";
pub(crate) const READER: &str = "user_live_reader";

/// Answers every call with `answer` and keeps what was asked.
pub(crate) struct Engine {
    answer: Value,
    pub calls: Mutex<Vec<(String, Value)>>,
}

impl Engine {
    pub(crate) fn new(answer: Value) -> Arc<Self> {
        Arc::new(Self {
            answer,
            calls: Mutex::default(),
        })
    }
}

impl CollabRooms for Engine {
    fn call<'a>(
        &'a self,
        _binding: &'a str,
        _name: &'a str,
        method: &'a str,
        args: Value,
    ) -> BoxFuture<'a, Result<Value, CollabError>> {
        self.calls
            .lock()
            .expect("calls")
            .push((method.to_owned(), args));
        Box::pin(std::future::ready(Ok(self.answer.clone())))
    }
}

pub(crate) fn app(
    db: &PgPool,
    engine: &Arc<Engine>,
    user: &'static str,
    permissions: &[&str],
) -> Router {
    let state = SheetsState {
        events: EntityEventPublisher::new(None, TaskTracker::new()),
        files: None,
        collab: Some(Arc::clone(engine) as Arc<dyn CollabRooms>),
    };
    // The permissions are in the request, so the gate never asks.
    let gate = Arc::new(PermissionGate::new(|_| {
        Err::<TenantPermissionQueries, _>(ApiError::internal())
    }));
    let resolved = ResolvedPermissions {
        permissions: permissions.iter().map(|p| (*p).to_owned()).collect(),
        ..ResolvedPermissions::default()
    };
    let db = db.clone();
    let api: Router = weldsuite_sheets::router(state, &gate);
    Router::new()
        .nest("/api/sheets", api)
        .layer(axum::middleware::from_fn(
            move |mut request: axum::extract::Request, next: axum::middleware::Next| {
                request.extensions_mut().insert(AuthContext {
                    user_id: user.to_owned(),
                    org_id: Some("org_live_records".to_owned()),
                    session_id: "sess_live_records".to_owned(),
                    factor_verification_age: None,
                });
                request.extensions_mut().insert(Tenant {
                    workspace_id: "ws_live_records".to_owned(),
                    clerk_org_id: Some("org_live_records".to_owned()),
                    db: db.clone(),
                    suspended: false,
                    restrictions: WorkspaceRestrictions::default(),
                });
                request.extensions_mut().insert(Permissions::new(
                    resolved.clone(),
                    None,
                    false,
                    user.to_owned(),
                ));
                next.run(request)
            },
        ))
}

pub(crate) async fn get(app: &Router, uri: &str) -> (StatusCode, Value) {
    let request = Request::get(uri).body(Body::empty()).expect("request");
    let response = app.clone().oneshot(request).await.expect("response");
    let status = response.status();
    let bytes = to_bytes(response.into_body(), usize::MAX)
        .await
        .expect("body");
    (status, serde_json::from_slice(&bytes).unwrap_or_default())
}

pub(crate) fn tenant() -> Option<PgPool> {
    let Ok(url) = std::env::var("WELDSUITE_TEST_TENANT_URL") else {
        eprintln!("WELDSUITE_TEST_TENANT_URL not set; skipping");
        return None;
    };
    Some(master_pool(&url, 1).expect("tenant pool"))
}
