//! WeldPanel's read API (`internal_v1_router`, ADR PANEL-013), which the
//! public API's `/v1/panel` and the MCP server's `weldpanel_*` tools run in
//! process, on the real tenant schema: who a call acts for decides what it
//! reads. A person (a personal key's owner, an MCP member) reads with their
//! own WeldPanel permissions and sees their private reports and dashboards;
//! a workspace key sees shared ones only; only the allow-listed reads are
//! served.
//!
//! Runs where `WELDSUITE_TEST_TENANT_URL` is set (built by
//! `scripts/rust-test-db.ts`); otherwise every test returns early. Rows are
//! the test's own (ids with a fresh prefix) and are removed afterwards.

use std::future::Future;
use std::sync::Arc;
use std::sync::atomic::{AtomicU32, Ordering};

use axum::Router;
use axum::body::{Body, to_bytes};
use http::{Request, StatusCode};
use sea_orm::{ActiveModelTrait, ColumnTrait, EntityTrait, QueryFilter, Set};
use serde_json::{Value, json};
use time::OffsetDateTime;
use tower::ServiceExt;
use weldsuite_db::{PgPool, master_pool, orm};
use weldsuite_events::{EntityEventPublisher, TaskTracker};
use weldsuite_panel::{FoundWorkspace, OpenedWorkspace, PanelState, WorkspaceTenants};
use weldsuite_permissions::{MemberRow, PermissionGate, PermissionQueries};
use weldsuite_ports::{BoxFuture, PortError};
use weldsuite_schema::tenant::{panel_dashboards, panel_projects, panel_reports};

const WORKSPACE: &str = "ws_panel_read_api";

/// The workspace's members and their roles' permissions.
const MEMBERS: &[(&str, &[&str])] = &[
    ("user_ann", &["panel_projects:read", "panel_reports:read"]),
    (
        "user_bob",
        &[
            "panel_projects:read",
            "panel_reports:read",
            "panel_people:read",
        ],
    ),
];

/// The members as the permission gate reads them.
struct Members;

impl PermissionQueries for Members {
    type Error = String;

    fn get_member(
        &self,
        user_id: &str,
    ) -> impl Future<Output = Result<Option<MemberRow>, Self::Error>> + Send {
        let row = MEMBERS
            .iter()
            .find(|(user, _)| *user == user_id)
            .map(|(user, _)| MemberRow {
                id: format!("mem_{user}"),
                role: "MEMBER".to_owned(),
                role_id: Some(format!("role_{user}")),
                permissions: None,
                permission_denies: None,
                member_type: None,
            });
        std::future::ready(Ok(row))
    }

    fn get_role_permissions(
        &self,
        role_id: &str,
    ) -> impl Future<Output = Result<Option<Vec<String>>, Self::Error>> + Send {
        let permissions = MEMBERS
            .iter()
            .find(|(user, _)| role_id.strip_prefix("role_") == Some(*user))
            .map(|(_, permissions)| permissions.iter().map(|p| (*p).to_owned()).collect());
        std::future::ready(Ok(permissions))
    }

    fn get_team_permissions(
        &self,
        _member_id: &str,
    ) -> impl Future<Output = Result<Vec<Vec<String>>, Self::Error>> + Send {
        std::future::ready(Ok(Vec::new()))
    }
}

/// The one workspace there is, on the test's tenant database.
struct Tenants(PgPool);

impl WorkspaceTenants for Tenants {
    fn open<'a>(
        &'a self,
        workspace_id: &'a str,
    ) -> BoxFuture<'a, Result<Option<OpenedWorkspace>, PortError>> {
        let db = self.0.clone();
        Box::pin(async move {
            Ok((workspace_id == WORKSPACE).then_some(OpenedWorkspace {
                db,
                suspended: false,
            }))
        })
    }

    fn find<'a>(
        &'a self,
        reference: &'a str,
    ) -> BoxFuture<'a, Result<Option<FoundWorkspace>, PortError>> {
        let db = self.0.clone();
        Box::pin(async move {
            Ok((reference == WORKSPACE).then(|| FoundWorkspace {
                id: WORKSPACE.to_owned(),
                clerk_org_id: Some("org_panel_read_api".to_owned()),
                db,
                suspended: false,
            }))
        })
    }
}

/// The read API over the tenant database, and the ids of the test's rows.
struct Fixture {
    api: Router,
    db: PgPool,
    prefix: String,
}

async fn fixture() -> Option<Fixture> {
    static NEXT: AtomicU32 = AtomicU32::new(0);
    let url = std::env::var("WELDSUITE_TEST_TENANT_URL").ok()?;
    let db = master_pool(&url, 2).expect("tenant pool");
    let state = PanelState {
        events: EntityEventPublisher::new(None, TaskTracker::new()),
        cache: None,
        master: None,
        collector_url: None,
        sql: None,
        project_state: None,
        replays: None,
        realtime: None,
        tenants: Some(Arc::new(Tenants(db.clone()))),
        trusted_proxies: 0,
        ai: None,
        bill_overage: false,
        mail: None,
    };
    let gate = Arc::new(PermissionGate::new(|_| Ok(Members)));
    let api = weldsuite_panel::internal_v1_router::<(), _>(state, &gate);
    // Tests run side by side and may read the clock at the same instant, so a
    // counter goes with it.
    let nanos = OffsetDateTime::now_utc().unix_timestamp_nanos()
        + i128::from(NEXT.fetch_add(1, Ordering::Relaxed)) * 1_000_000_000;
    let prefix = format!("t{}", nanos % 1_000_000_000_000);
    let fixture = Fixture { api, db, prefix };
    fixture.seed().await;
    Some(fixture)
}

impl Fixture {
    fn id(&self, name: &str) -> String {
        format!("{name}_{}", self.prefix)
    }

    /// A project, and a private and a shared report and dashboard of Ann's,
    /// and a private one of Bob's.
    async fn seed(&self) {
        let db = orm(&self.db);
        let now = OffsetDateTime::now_utc();
        panel_projects::ActiveModel {
            id: Set(self.id("pnp")),
            name: Set("Read API site".to_owned()),
            kind: Set("web".to_owned()),
            status: Set("active".to_owned()),
            token: Set(self.id("tok")),
            allowed_domains: Set(json!([])),
            settings: Set(json!({})),
            created_by_user_id: Set("user_ann".to_owned()),
            created_at: Set(now),
            updated_at: Set(now),
            deleted_at: Set(None),
        }
        .insert(&db)
        .await
        .expect("project");
        for (name, owner, visibility) in [
            ("ann_private", "user_ann", "private"),
            ("ann_shared", "user_ann", "workspace"),
            ("bob_private", "user_bob", "private"),
        ] {
            panel_reports::ActiveModel {
                id: Set(self.id(&format!("pnr_{name}"))),
                project_id: Set(self.id("pnp")),
                kind: Set("trends".to_owned()),
                name: Set(name.to_owned()),
                description: Set(None),
                spec: Set(json!({ "kind": "trends", "projectId": self.id("pnp"), "series": [{ "event": "$pageview" }] })),
                owner_user_id: Set(owner.to_owned()),
                visibility: Set(visibility.to_owned()),
                created_at: Set(now),
                updated_at: Set(now),
                deleted_at: Set(None),
            }
            .insert(&db)
            .await
            .expect("report");
            panel_dashboards::ActiveModel {
                id: Set(self.id(&format!("pnd_{name}"))),
                project_id: Set(self.id("pnp")),
                name: Set(name.to_owned()),
                description: Set(None),
                owner_user_id: Set(owner.to_owned()),
                visibility: Set(visibility.to_owned()),
                filters: Set(None),
                template: Set(None),
                created_at: Set(now),
                updated_at: Set(now),
                deleted_at: Set(None),
            }
            .insert(&db)
            .await
            .expect("dashboard");
        }
    }

    async fn clean(self) {
        let db = orm(&self.db);
        let project = self.id("pnp");
        panel_dashboards::Entity::delete_many()
            .filter(panel_dashboards::Column::ProjectId.eq(&project))
            .exec(&db)
            .await
            .expect("dashboards");
        panel_reports::Entity::delete_many()
            .filter(panel_reports::Column::ProjectId.eq(&project))
            .exec(&db)
            .await
            .expect("reports");
        panel_projects::Entity::delete_by_id(project)
            .exec(&db)
            .await
            .expect("project");
    }

    /// `method path` in the workspace, acting for `actor` (a person's
    /// `x-weld-user`, or a key's `x-weld-workspace-key`).
    async fn call(
        &self,
        method: &str,
        path: &str,
        actor: Option<(&str, &str)>,
    ) -> (StatusCode, Value) {
        let mut request = Request::builder()
            .method(method)
            .uri(format!("/{WORKSPACE}{path}"))
            .header("content-type", "application/json");
        if let Some((header, value)) = actor {
            request = request.header(header, value);
        }
        let body = if method == "POST" {
            Body::from("{}")
        } else {
            Body::empty()
        };
        let response = self
            .api
            .clone()
            .oneshot(request.body(body).expect("request"))
            .await
            .expect("response");
        let status = response.status();
        let bytes = to_bytes(response.into_body(), usize::MAX)
            .await
            .expect("body");
        (
            status,
            serde_json::from_slice(&bytes).unwrap_or(Value::Null),
        )
    }

    /// The names of the listed rows that are the test's own.
    async fn names(&self, path: &str, actor: (&str, &str)) -> Vec<String> {
        let (status, body) = self.call("GET", path, Some(actor)).await;
        assert_eq!(status, StatusCode::OK, "{path}: {body}");
        let mut names: Vec<String> = body["data"]
            .as_array()
            .expect("a list")
            .iter()
            .filter(|row| row["projectId"] == self.id("pnp").as_str())
            .filter_map(|row| row["name"].as_str().map(str::to_owned))
            .collect();
        names.sort();
        names
    }
}

const ANN: (&str, &str) = ("x-weld-user", "user_ann");
const BOB: (&str, &str) = ("x-weld-user", "user_bob");
const KEY: (&str, &str) = ("x-weld-workspace-key", "key_panel_read_api");

#[tokio::test]
async fn a_person_sees_their_own_and_shared_reports_and_a_workspace_key_shared_ones_only() {
    let Some(fixture) = fixture().await else {
        return;
    };
    let project = fixture.id("pnp");
    for list in ["reports", "dashboards"] {
        let path = format!("/{list}?projectId={project}");
        assert_eq!(
            fixture.names(&path, ANN).await,
            ["ann_private", "ann_shared"],
            "{list}"
        );
        assert_eq!(
            fixture.names(&path, BOB).await,
            ["ann_shared", "bob_private"],
            "{list}"
        );
        assert_eq!(fixture.names(&path, KEY).await, ["ann_shared"], "{list}");
    }
    for (kind, prefix) in [("reports", "pnr"), ("dashboards", "pnd")] {
        let private = fixture.id(&format!("{prefix}_ann_private"));
        let shared = fixture.id(&format!("{prefix}_ann_shared"));
        let (status, body) = fixture
            .call("GET", &format!("/{kind}/{private}"), Some(ANN))
            .await;
        assert_eq!(status, StatusCode::OK, "{kind}: {body}");
        for actor in [BOB, KEY] {
            let (status, _) = fixture
                .call("GET", &format!("/{kind}/{private}"), Some(actor))
                .await;
            assert_eq!(status, StatusCode::NOT_FOUND, "{kind} {actor:?}");
            let (status, _) = fixture
                .call("GET", &format!("/{kind}/{shared}"), Some(actor))
                .await;
            assert_eq!(status, StatusCode::OK, "{kind} {actor:?}");
        }
    }
    // A private report's results are its owner's too (refused before anything runs).
    let private = fixture.id("pnr_ann_private");
    let (status, _) = fixture
        .call("GET", &format!("/reports/{private}/results"), Some(KEY))
        .await;
    assert_eq!(status, StatusCode::NOT_FOUND);
    fixture.clean().await;
}

#[tokio::test]
async fn a_person_reads_with_their_own_weldpanel_permissions() {
    let Some(fixture) = fixture().await else {
        return;
    };
    let project = fixture.id("pnp");
    let people = format!("/people?projectId={project}");
    // Ann may not read people; Bob and a workspace key may.
    let (status, _) = fixture.call("GET", &people, Some(ANN)).await;
    assert_eq!(status, StatusCode::FORBIDDEN);
    for actor in [BOB, KEY] {
        let (status, body) = fixture.call("GET", &people, Some(actor)).await;
        assert_ne!(status, StatusCode::FORBIDDEN, "{actor:?}: {body}");
    }
    // Someone who is not a member reads nothing.
    let stranger = ("x-weld-user", "user_left");
    let (status, _) = fixture.call("GET", "/projects", Some(stranger)).await;
    assert_eq!(status, StatusCode::FORBIDDEN);
    let (status, body) = fixture.call("GET", "/projects", Some(ANN)).await;
    assert_eq!(status, StatusCode::OK);
    let listed = body["data"].as_array().expect("projects");
    assert!(
        listed.iter().any(|row| row["id"] == project.as_str()),
        "{body}"
    );
    fixture.clean().await;
}

#[tokio::test]
async fn only_reads_are_served_and_only_for_someone() {
    let Some(fixture) = fixture().await else {
        return;
    };
    let report = fixture.id("pnr_ann_private");
    for (method, path) in [
        ("POST", "/reports".to_owned()),
        ("PATCH", format!("/reports/{report}")),
        ("DELETE", format!("/reports/{report}")),
        (
            "POST",
            format!("/projects/{}/rotate-token", fixture.id("pnp")),
        ),
        ("GET", format!("/projects/{}", fixture.id("pnp"))),
    ] {
        let (status, _) = fixture.call(method, &path, Some(ANN)).await;
        assert_eq!(status, StatusCode::NOT_FOUND, "{method} {path}");
    }
    let (status, _) = fixture
        .call("GET", &format!("/reports/{report}"), Some(ANN))
        .await;
    assert_eq!(status, StatusCode::OK, "the report is still there");
    // No one to act for, or another workspace.
    let (status, _) = fixture.call("GET", "/reports", None).await;
    assert_eq!(status, StatusCode::UNAUTHORIZED);
    let request = Request::builder()
        .uri("/ws_other/reports")
        .header(ANN.0, ANN.1)
        .body(Body::empty())
        .expect("request");
    let response = fixture
        .api
        .clone()
        .oneshot(request)
        .await
        .expect("response");
    assert_eq!(response.status(), StatusCode::NOT_FOUND);
    fixture.clean().await;
}

#[tokio::test]
async fn an_escaped_group_key_reaches_the_group_route() {
    let Some(fixture) = fixture().await else {
        return;
    };
    let project = fixture.id("pnp");
    let path = format!("/groups/company/acme%20inc?projectId={project}");
    let (status, body) = fixture.call("GET", &path, Some(BOB)).await;
    // Not the read API's own 404 for a route it doesn't serve.
    assert!(
        !body["error"]["message"]
            .as_str()
            .unwrap_or_default()
            .starts_with("Route"),
        "{status}: {body}"
    );
    fixture.clean().await;
}
