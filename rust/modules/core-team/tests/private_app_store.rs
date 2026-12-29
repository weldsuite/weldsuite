//! `GET /api/app-catalog` in a workspace for private people: the business
//! apps are marked as not listed, so the App Store leaves them out. Both
//! databases are real (`WELDSUITE_TEST_MASTER_URL`,
//! `WELDSUITE_TEST_TENANT_URL`).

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

const CLEAN: &str = "
delete from workspaces where id in ('ws_pstore_home', 'ws_pstore_new', 'ws_pstore_work');
delete from plans where id in ('plan_pstore_free', 'plan_pstore_personal', 'plan_pstore_work');
";

const PLANS: &str = r#"
insert into plans (id, name, slug, is_active, sort_order, features) values
    ('plan_pstore_free', 'Free', 'pstore-free', false, 1,
     '{"audience": "personal", "limits": {"apps": ["weldmail"]}}'),
    ('plan_pstore_personal', 'Personal', 'pstore-personal', true, 2,
     '{"audience": "personal", "limits": {"apps": ["weldmail", "weldagent"]}}'),
    ('plan_pstore_work', 'Starter', 'pstore-work', true, 3,
     '{"limits": {"apps": ["weldmail"]}}');
insert into workspaces (id, clerk_org_id, name, slug, audience, plan_id) values
    ('ws_pstore_home', 'org_pstore_home', 'Familie', 'pstore-home', 'personal', 'plan_pstore_free'),
    ('ws_pstore_new', 'org_pstore_new', 'Nieuw', 'pstore-new', 'personal', null),
    ('ws_pstore_work', 'org_pstore_work', 'Zaak', 'pstore-work', null, 'plan_pstore_work');
"#;

/// `/api/app-catalog` of the workspace with `org`.
fn app(master: &PgPool, tenant: &PgPool, org: &'static str) -> Router {
    let gate = Arc::new(PermissionGate::new(|_| {
        Err::<TenantPermissionQueries, _>(ApiError::internal())
    }));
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
        identity: None,
        mail: None,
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
            "/api/app-catalog",
            weldsuite_core_team::app_catalog(state, &gate),
        )
        .layer(axum::middleware::from_fn(
            move |mut request: axum::extract::Request, next: axum::middleware::Next| {
                let extensions = request.extensions_mut();
                extensions.insert(AuthContext {
                    user_id: "user_pstore".to_owned(),
                    org_id: Some(org.to_owned()),
                    session_id: "sess_pstore".to_owned(),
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
                    "user_pstore".to_owned(),
                ));
                next.run(request)
            },
        ))
}

/// The catalog as the platform reads it.
async fn catalog(app: Router) -> Vec<Value> {
    let request = Request::get("/api/app-catalog?codes=canonical")
        .body(Body::empty())
        .expect("request");
    let response = app.oneshot(request).await.expect("answer");
    assert_eq!(response.status(), StatusCode::OK);
    let bytes = axum::body::to_bytes(response.into_body(), 1 << 20)
        .await
        .expect("body");
    let mut answer: Value = serde_json::from_slice(&bytes).expect("json");
    match answer["data"].take() {
        Value::Array(apps) => apps,
        other => panic!("not a list: {other}"),
    }
}

fn listed(apps: &[Value], code: &str) -> Value {
    apps.iter()
        .find(|app| app["code"] == code)
        .map_or(Value::Null, |app| app["isListed"].clone())
}

#[tokio::test]
async fn the_app_store_of_private_people_leaves_out_the_business_apps() {
    let (Ok(master), Ok(tenant)) = (
        std::env::var("WELDSUITE_TEST_MASTER_URL"),
        std::env::var("WELDSUITE_TEST_TENANT_URL"),
    ) else {
        eprintln!("WELDSUITE_TEST_MASTER_URL / WELDSUITE_TEST_TENANT_URL not set; skipping");
        return;
    };
    let master = master_pool(&master, 2).expect("master pool");
    let tenant = master_pool(&tenant, 2).expect("tenant pool");
    sqlx::raw_sql(CLEAN).execute(&master).await.expect("clean");
    // The database is shared with other crates' tests, which leave plans.
    let others: Vec<String> =
        sqlx::query_scalar("update plans set is_active = false where is_active returning id::text")
            .fetch_all(&master)
            .await
            .expect("other plans");
    sqlx::raw_sql(PLANS).execute(&master).await.expect("plans");

    let home = catalog(app(&master, &tenant, "org_pstore_home")).await;
    let new = catalog(app(&master, &tenant, "org_pstore_new")).await;
    let work = catalog(app(&master, &tenant, "org_pstore_work")).await;

    sqlx::raw_sql(CLEAN).execute(&master).await.expect("clean");
    sqlx::query("update plans set is_active = true where id = any($1)")
        .bind(&others)
        .execute(&master)
        .await
        .expect("restore the plans");

    for (name, apps) in [("on Free", &home), ("on no plan", &new)] {
        assert_eq!(listed(apps, "weldmail"), json!(true), "{name}");
        assert_eq!(
            listed(apps, "weldagent"),
            json!(true),
            "{name}: in Personal"
        );
        for code in ["weldcrm", "weldhr", "weldsign", "weldreach"] {
            assert_eq!(listed(apps, code), json!(false), "{name}: {code}");
        }
    }
    assert!(work.iter().all(|app| app["isListed"] == json!(true)));
}
