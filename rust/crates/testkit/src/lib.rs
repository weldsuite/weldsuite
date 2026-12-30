//! What the modules' integration tests share (a dev-dependency, never part of
//! the binary): a module's routes behind the session, tenant and permission
//! layers the server puts there, called as a person with chosen permissions
//! ([`Api`]), and the entity events those calls publish ([`Events`]).
//!
//! The tests run against the migrated tenant database CI provides
//! ([`tenant_db`]) and return early without it. That database is shared by
//! every test and every run, so a test makes its own rows and only looks at
//! those.

#![allow(
    clippy::missing_panics_doc,
    reason = "a panic here is a failed test, which is what the caller wants"
)]

pub mod phones;

use std::sync::Arc;

use axum::Router;
use axum::body::{Body, to_bytes};
use axum::extract::Request;
use axum::middleware::{Next, from_fn};
use http::{StatusCode, header};
use serde_json::Value;
use tower::ServiceExt;
use weldsuite_auth::AuthContext;
use weldsuite_db::{PgPool, Tenant, WorkspaceRestrictions, master_pool};
use weldsuite_events::{EntityEventPublisher, TaskTracker};
use weldsuite_permissions::{
    MemberRow, PermissionGate, PermissionQueries, Permissions, ResolvedPermissions,
    role_row_permissions,
};
use weldsuite_ports::{DynEventBus, RecordingEventBus};

/// The tenant database of `WELDSUITE_TEST_TENANT_URL`, or `None` (the test
/// returns early) when it is not set.
#[must_use]
pub fn tenant_db() -> Option<PgPool> {
    let Ok(url) = std::env::var("WELDSUITE_TEST_TENANT_URL") else {
        eprintln!("WELDSUITE_TEST_TENANT_URL is not set; skipping");
        return None;
    };
    Some(master_pool(&url, 4).expect("the tenant pool"))
}

/// A gate that never has to look anyone up: [`Api`] puts the caller's
/// permissions on the request.
#[must_use]
pub fn gate() -> Arc<PermissionGate<NoQueries>> {
    Arc::new(PermissionGate::new(|_| Ok(NoQueries)))
}

/// [`PermissionQueries`] that find nobody.
#[derive(Debug)]
pub struct NoQueries;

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

/// The entity events a module's state publishes, kept in order.
#[derive(Debug)]
pub struct Events {
    bus: Arc<RecordingEventBus>,
    tracker: TaskTracker,
}

impl Default for Events {
    fn default() -> Self {
        Self::new()
    }
}

impl Events {
    #[must_use]
    pub fn new() -> Self {
        Self {
            bus: Arc::new(RecordingEventBus::new()),
            tracker: TaskTracker::new(),
        }
    }

    /// The publisher for the module's state.
    #[must_use]
    pub fn publisher(&self) -> EntityEventPublisher {
        EntityEventPublisher::new(
            Some(Arc::clone(&self.bus) as Arc<dyn DynEventBus>),
            self.tracker.clone(),
        )
    }

    /// The events published since the last call, in order.
    pub async fn take(&self) -> Vec<Value> {
        // A publish is a task of its own, after the response.
        self.tracker.close();
        self.tracker.wait().await;
        self.tracker.reopen();
        let events = self.bus.payloads();
        self.bus.clear();
        events
    }

    /// The events published since the last call as `entityType.action`, sorted:
    /// two events of one request may arrive in either order.
    pub async fn names(&self) -> Vec<String> {
        let mut names: Vec<String> = self.take().await.iter().map(event_name).collect();
        names.sort();
        names
    }
}

/// `entityType.action` of an event.
#[must_use]
pub fn event_name(event: &Value) -> String {
    let part = |key: &str| event[key].as_str().unwrap_or_default();
    format!("{}.{}", part("entityType"), part("action"))
}

/// Who calls a module's routes, and in which workspace.
#[derive(Debug, Clone)]
pub struct Person {
    db: PgPool,
    user_id: String,
    workspace: String,
    permissions: ResolvedPermissions,
}

impl Person {
    /// Someone new without any permission, in a new workspace on `db`.
    #[must_use]
    pub fn new(db: &PgPool) -> Self {
        Self {
            db: db.clone(),
            user_id: weldsuite_kit::generate_id("user"),
            workspace: weldsuite_kit::generate_id("ws"),
            permissions: ResolvedPermissions::default(),
        }
    }

    /// Someone else in the same workspace, without any permission.
    #[must_use]
    pub fn colleague(&self) -> Self {
        Self {
            user_id: weldsuite_kit::generate_id("user"),
            permissions: ResolvedPermissions::default(),
            ..self.clone()
        }
    }

    /// The same person holding exactly `keys`.
    #[must_use]
    pub fn holding(&self, keys: &[&str]) -> Self {
        Self {
            permissions: ResolvedPermissions {
                permissions: keys.iter().map(|key| (*key).to_owned()).collect(),
                ..ResolvedPermissions::default()
            },
            ..self.clone()
        }
    }

    /// The same person with what the role catalogue gives the system role
    /// `role` (`ADMIN`, `MEMBER`, …).
    #[must_use]
    pub fn with_role(&self, role: &str) -> Self {
        Self {
            permissions: ResolvedPermissions {
                permissions: role_row_permissions(true, role, None),
                role: role.to_owned(),
                ..ResolvedPermissions::default()
            },
            ..self.clone()
        }
    }

    /// Puts the person on the workspace's member list, which what names a
    /// colleague (an owner, an invitation) checks.
    #[allow(
        clippy::disallowed_methods,
        reason = "one row of a table no module's routes write"
    )]
    pub async fn join(&self) {
        sqlx::query(
            "insert into workspace_members (id, user_id, name, email, status, member_type) \
             values ($1, $2, 'Robin', $2 || '@example.test', 'ACTIVE', 'INTERNAL')",
        )
        .bind(weldsuite_kit::generate_id("wm"))
        .bind(&self.user_id)
        .execute(&self.db)
        .await
        .expect("a member");
    }

    #[must_use]
    pub fn user_id(&self) -> &str {
        &self.user_id
    }

    /// The workspace's id, and its Clerk org id: they are the same here.
    #[must_use]
    pub fn workspace(&self) -> &str {
        &self.workspace
    }

    /// `routes` as this person reaches them.
    pub fn calls(&self, routes: Router) -> Api {
        let person = self.clone();
        Api {
            routes: routes.layer(from_fn(move |mut request: Request, next: Next| {
                person.sign(&mut request);
                next.run(request)
            })),
        }
    }

    fn sign(&self, request: &mut Request) {
        let extensions = request.extensions_mut();
        extensions.insert(AuthContext {
            user_id: self.user_id.clone(),
            org_id: Some(self.workspace.clone()),
            session_id: "sess_testkit".to_owned(),
            factor_verification_age: None,
        });
        extensions.insert(Tenant {
            workspace_id: self.workspace.clone(),
            clerk_org_id: Some(self.workspace.clone()),
            db: self.db.clone(),
            suspended: false,
            restrictions: WorkspaceRestrictions::default(),
        });
        extensions.insert(Permissions::new(
            self.permissions.clone(),
            None,
            false,
            self.user_id.clone(),
        ));
    }
}

/// A module's routes as one person reaches them.
#[derive(Debug, Clone)]
pub struct Api {
    routes: Router,
}

impl Api {
    /// The answer to a request: its status and JSON body (`null` without one).
    /// A `null` body sends none.
    pub async fn call(&self, method: &str, path: &str, body: Value) -> (StatusCode, Value) {
        let request = Request::builder().method(method).uri(path);
        let request = if body.is_null() {
            request.body(Body::empty())
        } else {
            request
                .header(header::CONTENT_TYPE, "application/json")
                .body(Body::from(body.to_string()))
        };
        let response = self
            .routes
            .clone()
            .oneshot(request.expect("a request"))
            .await
            .expect("an answer");
        let status = response.status();
        let bytes = to_bytes(response.into_body(), usize::MAX)
            .await
            .expect("the answer's body");
        let body = if bytes.is_empty() {
            Value::Null
        } else {
            serde_json::from_slice(&bytes)
                .unwrap_or_else(|_| Value::String(String::from_utf8_lossy(&bytes).into_owned()))
        };
        (status, body)
    }

    /// The whole body of an answer that must have `status`. A failure leaves out
    /// the path, which can hold somebody's id.
    pub async fn expect(&self, status: u16, method: &str, path: &str, body: Value) -> Value {
        let (got, answer) = self.call(method, path, body).await;
        assert_eq!(got.as_u16(), status, "{method}: {answer}");
        answer
    }

    /// `data` of a `GET` that must succeed.
    pub async fn get(&self, path: &str) -> Value {
        self.expect(200, "GET", path, Value::Null).await["data"].take()
    }

    /// `data` of a `POST` that must create something.
    pub async fn create(&self, path: &str, body: Value) -> Value {
        self.expect(201, "POST", path, body).await["data"].take()
    }

    /// `data` of a `PATCH` that must succeed.
    pub async fn patch(&self, path: &str, body: Value) -> Value {
        self.expect(200, "PATCH", path, body).await["data"].take()
    }

    /// A `DELETE` that must answer 204.
    pub async fn delete(&self, path: &str) {
        self.expect(204, "DELETE", path, Value::Null).await;
    }

    /// Every one of `requests` (method and path) is refused with a 403.
    pub async fn refuses(&self, requests: &[(&str, &str)]) {
        for (index, (method, path)) in requests.iter().enumerate() {
            let (status, answer) = self.call(method, path, serde_json::json!({})).await;
            assert_eq!(
                status,
                StatusCode::FORBIDDEN,
                "{method}, request {index}: {answer}"
            );
        }
    }
}

/// A new company with its chart of accounts, created by `admin` over the
/// books routes; its id. One at a time: the first company of an empty
/// database becomes the default one, and there can be only one of those.
pub async fn company(admin: &Api, name: &str, body: Value) -> String {
    static CREATING: tokio::sync::Mutex<()> = tokio::sync::Mutex::const_new(());
    let _creating = CREATING.lock().await;
    let mut body = body;
    body["name"] = Value::from(name);
    id_of(&admin.create("/api/accounting-entities", body).await)
}

/// A Dutch [`company`] with what the law wants on its invoices.
pub async fn dutch_company(admin: &Api, name: &str) -> String {
    let body = serde_json::json!({
        "jurisdictionCode": "NL",
        "taxIdentifiers": { "vatNumber": "NL123456789B01", "registrationNumber": "12345678" },
        "bankDetails": { "iban": "NL91ABNA0417164300" },
        "address": { "line1": "Main 1", "city": "Amsterdam", "postalCode": "1011AA", "country": "NL" },
    });
    company(admin, name, body).await
}

/// Routers with their prefixes (a module's `routers()`) under `/api`, as the
/// server mounts them.
pub fn under_api(routers: Vec<(&'static str, Router)>) -> Router {
    routers
        .into_iter()
        .fold(Router::new(), |app, (prefix, routes)| {
            app.nest(&format!("/api{prefix}"), routes)
        })
}

/// The `id` of a created row.
#[must_use]
pub fn id_of(row: &Value) -> String {
    row["id"].as_str().expect("a row with an id").to_owned()
}
