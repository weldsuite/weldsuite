//! Blocked words in guest names, from the setting to the guest's join, on the
//! real schema: `/api/meeting-settings` stores the words beside other apps'
//! settings, and `POST /public/meet/meetings/{workspace}/{joinCode}/join`
//! refuses a name with one of them before anything of the guest is stored.
//!
//! Runs when `WELDSUITE_TEST_MASTER_URL` and `WELDSUITE_TEST_TENANT_URL` are
//! set; otherwise returns early. Its rows are its own and go at its end.

#![allow(
    clippy::disallowed_methods,
    reason = "test fixtures are written in SQL"
)]

use std::collections::HashMap;
use std::sync::Arc;

use axum::Router;
use axum::body::{Body, to_bytes};
use http::{Request, StatusCode};
use serde_json::{Value, json};
use tower::ServiceExt as _;
use weldsuite_auth::AuthContext;
use weldsuite_db::{MasterDb, PgPool, Tenant, WorkspaceRestrictions, master_pool};
use weldsuite_events::{EntityEventPublisher, TaskTracker};
use weldsuite_kit::{RequestEnv, generate_id};
use weldsuite_mail_domain::outbound::OutboundBindings;
use weldsuite_meet::{MeetState, MeetWorkflows};
use weldsuite_permissions::{
    MemberRow, PermissionGate, PermissionQueries, Permissions, ResolvedPermissions,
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

fn state() -> MeetState {
    MeetState {
        events: EntityEventPublisher::new(None, TaskTracker::new()),
        cache: None,
        master: None,
        realtime: None,
        video: None,
        http: None,
        outbound: OutboundBindings::default(),
        files: None,
        recordings: None,
        workflows: MeetWorkflows::default(),
        tenants: None,
        livekit: None,
        ai: None,
        trusted_proxies: 1,
    }
}

/// The signed-in and the public routes, for a member holding `permissions`.
fn app(master: &PgPool, db: &PgPool, workspace: &str, permissions: &[&str]) -> Router {
    let gate = Arc::new(PermissionGate::new(|_| Ok(NoQueries)));
    let resolved = ResolvedPermissions {
        permissions: permissions.iter().map(|key| (*key).to_owned()).collect(),
        role: "MEMBER".to_owned(),
        ..ResolvedPermissions::default()
    };
    let api: Router = weldsuite_meet::router(state(), &gate);
    let public: Router = weldsuite_meet::public_router(state());
    let env = RequestEnv(Arc::new(HashMap::from([(
        "INTERNAL_API_SECRET".to_owned(),
        "a-server-secret-of-some-length".to_owned(),
    )])));
    let (master, db, workspace) = (master.clone(), db.clone(), workspace.to_owned());
    Router::new()
        .nest("/api", api)
        .merge(public)
        .layer(axum::middleware::from_fn(
            move |mut request: axum::extract::Request, next: axum::middleware::Next| {
                let extensions = request.extensions_mut();
                extensions.insert(env.clone());
                extensions.insert(MasterDb(master.clone()));
                extensions.insert(AuthContext {
                    user_id: "user_meet_guest_names".to_owned(),
                    org_id: Some(workspace.clone()),
                    session_id: "sess_meet_guest_names".to_owned(),
                    factor_verification_age: None,
                });
                extensions.insert(Tenant {
                    workspace_id: workspace.clone(),
                    clerk_org_id: None,
                    db: db.clone(),
                    suspended: false,
                    restrictions: WorkspaceRestrictions::default(),
                });
                extensions.insert(Permissions::new(
                    resolved.clone(),
                    None,
                    false,
                    "user_meet_guest_names".to_owned(),
                ));
                next.run(request)
            },
        ))
}

async fn call(app: &Router, method: &str, path: &str, body: Option<&Value>) -> (StatusCode, Value) {
    let request = Request::builder()
        .method(method)
        .uri(path)
        .header("content-type", "application/json")
        .body(body.map_or_else(Body::empty, |body| Body::from(body.to_string())))
        .expect("a request");
    let response = app.clone().oneshot(request).await.expect("an answer");
    let status = response.status();
    let bytes = to_bytes(response.into_body(), usize::MAX)
        .await
        .expect("a body");
    (
        status,
        serde_json::from_slice(&bytes).unwrap_or(Value::Null),
    )
}

async fn attendees(db: &PgPool, meeting: &str) -> Value {
    sqlx::query_scalar("select coalesce(attendees, '[]') from meetings where id = $1")
        .bind(meeting)
        .fetch_one(db)
        .await
        .expect("attendees")
}

#[allow(clippy::too_many_lines)] // one flow, from the setting to the join
#[tokio::test]
async fn a_guest_with_a_blocked_word_in_their_name_is_asked_for_another() {
    let (Ok(master), Ok(tenant)) = (
        std::env::var("WELDSUITE_TEST_MASTER_URL"),
        std::env::var("WELDSUITE_TEST_TENANT_URL"),
    ) else {
        eprintln!("WELDSUITE_TEST_MASTER_URL or _TENANT_URL not set; skipping");
        return;
    };
    let master = master_pool(&master, 2).expect("master pool");
    let db = master_pool(&tenant, 2).expect("tenant pool");
    let workspace = generate_id("ws");
    let meeting = generate_id("meet");
    let waiting = generate_id("meet");
    sqlx::query("insert into workspaces (id, name, slug) values ($1, $1, $1)")
        .bind(&workspace)
        .execute(&master)
        .await
        .expect("workspace");
    for (id, host_first) in [(&meeting, false), (&waiting, true)] {
        sqlx::query(
            "insert into meetings (id, title, organizer_id, attendees, status, access_type, \
             host_must_join_first, join_code) \
             values ($1, 'Planning', 'user_host', '[]', 'scheduled', 'anyone_with_link', $2, $1)",
        )
        .bind(id)
        .bind(host_first)
        .execute(&db)
        .await
        .expect("meeting");
    }
    // Another app's setting, which WeldMeet's must leave alone.
    let row = generate_id("ws");
    sqlx::query(
        "insert into workspace_settings (id, custom_settings, created_at) \
         values ($1, '{\"weldmeet\": {\"other\": 1}, \"sso\": {\"on\": true}}', '2000-01-01')",
    )
    .bind(&row)
    .execute(&db)
    .await
    .expect("settings");

    let admin = app(
        &master,
        &db,
        &workspace,
        &["meetings:read", "settings:manage"],
    );
    let member = app(&master, &db, &workspace, &["meetings:read"]);
    let settings = "/api/meeting-settings";
    let (status, body) = call(&member, "GET", settings, None).await;
    assert_eq!(status, StatusCode::OK, "{body}");
    assert_eq!(body["data"], json!({ "blockedNameWords": [] }));
    let words = json!({ "blockedNameWords": ["Admin", "ADMIN", "weldsuite support"] });
    let (status, _) = call(&member, "PUT", settings, Some(&words)).await;
    assert_eq!(status, StatusCode::FORBIDDEN);
    let (status, body) = call(&admin, "PUT", settings, Some(&words)).await;
    assert_eq!(status, StatusCode::OK, "{body}");
    let stored = json!({ "blockedNameWords": ["Admin", "weldsuite support"] });
    assert_eq!(body["data"], stored);
    let (_, body) = call(&member, "GET", settings, None).await;
    assert_eq!(body["data"], stored);
    let custom: Value =
        sqlx::query_scalar("select custom_settings from workspace_settings where id = $1")
            .bind(&row)
            .fetch_one(&db)
            .await
            .expect("custom settings");
    assert_eq!(
        custom,
        json!({
            "sso": { "on": true },
            "weldmeet": { "other": 1, "blockedNameWords": ["Admin", "weldsuite support"] },
        })
    );

    let join = |id: &str| format!("/public/meet/meetings/{workspace}/{id}/join");
    let guest = |name: &str| json!({ "name": name, "email": "ann@example.test" });
    // Also while the guest would only wait for the host.
    for (id, name) in [
        (&meeting, "Site-ádmin"),
        (&meeting, "WeldSuite Support"),
        (&waiting, "admin"),
    ] {
        let (status, body) = call(&admin, "POST", &join(id), Some(&guest(name))).await;
        assert_eq!(status, StatusCode::BAD_REQUEST, "{name}: {body}");
        assert_eq!(body["error"]["code"], "NAME_NOT_ALLOWED", "{name}");
    }
    assert_eq!(attendees(&db, &meeting).await, json!([]));

    let (status, body) = call(
        &admin,
        "POST",
        &join(&meeting),
        Some(&guest("Ann Administer")),
    )
    .await;
    assert_eq!(status, StatusCode::OK, "{body}");
    assert_eq!(
        body["data"],
        json!({ "status": "waiting", "reason": "not_started" })
    );
    assert_eq!(
        attendees(&db, &meeting).await[0]["name"],
        json!("Ann Administer")
    );

    // An emptied list lets every name through again.
    let none = json!({ "blockedNameWords": [] });
    let (status, _) = call(&admin, "PUT", settings, Some(&none)).await;
    assert_eq!(status, StatusCode::OK);
    let (status, _) = call(&admin, "POST", &join(&meeting), Some(&guest("Admin"))).await;
    assert_eq!(status, StatusCode::OK);

    sqlx::query("delete from workspace_settings where id = $1")
        .bind(&row)
        .execute(&db)
        .await
        .expect("clean settings");
    sqlx::query("delete from meetings where id = $1 or id = $2")
        .bind(&meeting)
        .bind(&waiting)
        .execute(&db)
        .await
        .expect("clean meetings");
    sqlx::query("delete from workspaces where id = $1")
        .bind(&workspace)
        .execute(&master)
        .await
        .expect("clean workspace");
}
