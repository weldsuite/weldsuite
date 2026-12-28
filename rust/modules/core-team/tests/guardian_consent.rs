//! Inviting someone to a private workspace: their age is said, and a child
//! comes only with their parent or guardian agreeing. Both databases are
//! real (`WELDSUITE_TEST_MASTER_URL`, `WELDSUITE_TEST_TENANT_URL`).

#![allow(clippy::disallowed_methods, reason = "test fixtures")]

use std::sync::Arc;

use axum::Router;
use axum::body::Body;
use http::{Request, StatusCode};
use serde_json::{Value, json};
use sqlx::PgPool;
use tower::ServiceExt as _;
use weldsuite_auth::AuthContext;
use weldsuite_core_team::CoreTeamState;
use weldsuite_db::{
    Keyring, Tenant, TenantPermissionQueries, WorkspaceConfig, WorkspaceRestrictions, Workspaces,
    master_pool,
};
use weldsuite_events::{EntityEventPublisher, TaskTracker};
use weldsuite_kit::ApiError;
use weldsuite_permissions::{PermissionGate, Permissions, ResolvedPermissions};
use weldsuite_ports::{MemoryIdentity, Organization, RecordingSystemMail};

const PARENT: &str = "user_guardian_parent";

const MASTER: &str = "
delete from workspaces where id in ('ws_guardian_home', 'ws_guardian_work');
insert into workspaces (id, clerk_org_id, name, slug, audience) values
    ('ws_guardian_home', 'org_guardian_home', 'Familie de Vries', 'guardian-home', 'personal'),
    ('ws_guardian_work', 'org_guardian_work', 'De Vries BV', 'guardian-work', null);
";

const TENANT: &str = "
delete from audit_logs where performed_by = 'user_guardian_parent';
delete from workspace_members where user_id = 'user_guardian_parent' or email like '%@guardian.test';
delete from user_preferences where user_id = 'user_guardian_parent';
insert into workspace_members (id, user_id, email, name, role, status, member_type) values
    ('wm_guardian_parent', 'user_guardian_parent', 'parent@guardian.test', 'Sanne', 'OWNER', 'ACTIVE', 'INTERNAL');
insert into user_preferences (id, user_id, language) values ('up_guardian', 'user_guardian_parent', 'nl');
";

/// `/api/team-members` of the workspace with `org`, for its owner.
fn app(
    master: &PgPool,
    tenant: &PgPool,
    org: &'static str,
    mail: &Arc<RecordingSystemMail>,
) -> Router {
    let gate = Arc::new(PermissionGate::new(|_| {
        Err::<TenantPermissionQueries, _>(ApiError::internal())
    }));
    let identity = MemoryIdentity::new().with_organization(Organization {
        id: org.to_owned(),
        ..Organization::default()
    });
    let state = CoreTeamState {
        events: EntityEventPublisher::new(None, TaskTracker::new()),
        realtime: None,
        cache: None,
        files: None,
        master: master.clone(),
        workspaces: Arc::new(Workspaces::new(
            master.clone(),
            Keyring::default(),
            WorkspaceConfig::default(),
        )),
        identity: Some(Arc::new(identity)),
        mail: Some(Arc::clone(mail) as _),
        plan_seat_limits: false,
        vpn: None,
    };
    let resolved = ResolvedPermissions {
        permissions: vec!["*".to_owned()],
        role: "OWNER".to_owned(),
        is_owner: true,
        ..ResolvedPermissions::default()
    };
    let db = tenant.clone();
    Router::new()
        .nest(
            "/api/team-members",
            weldsuite_core_team::team_members(state.clone(), &gate),
        )
        .nest(
            "/api/member-limits",
            weldsuite_core_team::member_limits(state, &gate),
        )
        .layer(axum::middleware::from_fn(
            move |mut request: axum::extract::Request, next: axum::middleware::Next| {
                let extensions = request.extensions_mut();
                extensions.insert(AuthContext {
                    user_id: PARENT.to_owned(),
                    org_id: Some(org.to_owned()),
                    session_id: "sess_guardian".to_owned(),
                    factor_verification_age: None,
                });
                extensions.insert(Tenant {
                    workspace_id: org.replacen("org", "ws", 1),
                    clerk_org_id: Some(org.to_owned()),
                    db: db.clone(),
                    suspended: false,
                    restrictions: WorkspaceRestrictions::default(),
                });
                extensions.insert(Permissions::new(
                    resolved.clone(),
                    None,
                    false,
                    PARENT.to_owned(),
                ));
                next.run(request)
            },
        ))
}

async fn send(app: &Router, method: &str, path: &str, body: &Value) -> (StatusCode, Value) {
    let request = Request::builder()
        .method(method)
        .uri(path)
        .header("content-type", "application/json")
        .body(Body::from(body.to_string()))
        .expect("request");
    let response = app.clone().oneshot(request).await.expect("answer");
    let status = response.status();
    let bytes = axum::body::to_bytes(response.into_body(), 1 << 20)
        .await
        .expect("body");
    (
        status,
        serde_json::from_slice(&bytes).unwrap_or(Value::Null),
    )
}

async fn invite(app: &Router, email: &str, age: &Value) -> (StatusCode, Value) {
    let mut body = json!({ "email": email, "name": "Noor" });
    for (key, value) in age.as_object().into_iter().flatten() {
        body[key] = value.clone();
    }
    send(app, "POST", "/api/team-members/invite", &body).await
}

#[tokio::test]
async fn a_child_joins_a_private_workspace_only_with_a_parent() {
    let (Ok(master), Ok(tenant)) = (
        std::env::var("WELDSUITE_TEST_MASTER_URL"),
        std::env::var("WELDSUITE_TEST_TENANT_URL"),
    ) else {
        eprintln!("WELDSUITE_TEST_MASTER_URL / WELDSUITE_TEST_TENANT_URL not set; skipping");
        return;
    };
    let master = master_pool(&master, 2).expect("master pool");
    let tenant = master_pool(&tenant, 2).expect("tenant pool");
    sqlx::raw_sql(MASTER)
        .execute(&master)
        .await
        .expect("master");
    sqlx::raw_sql(TENANT)
        .execute(&tenant)
        .await
        .expect("tenant");
    let mail = Arc::new(RecordingSystemMail::new());
    let home = app(&master, &tenant, "org_guardian_home", &mail);

    let (_, limits) = send(&home, "GET", "/api/member-limits", &Value::Null).await;
    assert_eq!(limits["data"]["asksAge"], true, "{limits}");

    let (status, answer) = invite(&home, "noor@guardian.test", &json!({})).await;
    assert_eq!(status, StatusCode::BAD_REQUEST, "{answer}");
    let (status, answer) = invite(&home, "noor@guardian.test", &json!({ "underAge": true })).await;
    assert_eq!(status, StatusCode::BAD_REQUEST, "{answer}");

    // An adult needs no permission.
    let (status, answer) = invite(&home, "tom@guardian.test", &json!({ "underAge": false })).await;
    assert_eq!(status, StatusCode::CREATED, "{answer}");
    assert_eq!(mail.sent().len(), 0);

    let (status, answer) = invite(
        &home,
        "noor@guardian.test",
        &json!({ "underAge": true, "guardianConsent": true }),
    )
    .await;
    assert_eq!(status, StatusCode::CREATED, "{answer}");
    let recorded: Vec<(String, String, Value)> =
        sqlx::query_as("select entity_id, action, data from audit_logs where performed_by = $1")
            .bind(PARENT)
            .fetch_all(&tenant)
            .await
            .expect("audit log");
    assert_eq!(recorded.len(), 1, "only the child's: {recorded:?}");
    assert_eq!(recorded[0].0, answer["data"]["memberId"]);
    assert_eq!(recorded[0].1, "guardian_consent");
    assert_eq!(recorded[0].2["guardianUserId"], PARENT);
    let sent = mail.sent();
    assert_eq!(sent.len(), 1, "the parent's copy");
    let copy = format!("{:?}", sent[0]);
    assert!(copy.contains("parent@guardian.test"), "{copy}");
    assert!(
        copy.contains("Je geeft toestemming dat Noor meedoet in Familie de Vries"),
        "{copy}"
    );
    assert!(copy.contains("/settings/team"), "{copy}");

    // Work asks nothing, and keeps no record.
    let work = app(&master, &tenant, "org_guardian_work", &mail);
    let (_, limits) = send(&work, "GET", "/api/member-limits", &Value::Null).await;
    assert_eq!(limits["data"]["asksAge"], Value::Null, "{limits}");
    let (status, answer) = invite(&work, "bob@guardian.test", &json!({})).await;
    assert_eq!(status, StatusCode::CREATED, "{answer}");
    assert_eq!(mail.sent().len(), 1);
}
