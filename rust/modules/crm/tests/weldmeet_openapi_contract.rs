//! The contacts the native WeldMeet apps read (`/api/people`: the People
//! tab, where a call starts), held against the file they generate their
//! client from (`apps/mobile-shared/openapi/weldmeet.yaml`). The file's
//! meeting operations are checked in
//! `rust/modules/meet/tests/openapi_contract.rs`; the one here, through the
//! CRM router as the server mounts it, on the real tenant schema
//! (`weldsuite_kit::openapi_contract`). Change the file with the routes, as
//! `apps/mobile-shared/README.md` ("Changing the contract") says.
//!
//! Runs when `WELDSUITE_TEST_TENANT_URL` is set; otherwise returns early. The
//! test's contacts are on their own domain, cleaned at its start.

#![allow(
    clippy::disallowed_methods,
    reason = "test fixtures are written in SQL"
)]

use std::sync::Arc;

use axum::Router;
use weldsuite_auth::AuthContext;
use weldsuite_catalogs::permission_keys::{PEOPLE_READ, PEOPLE_SCOPE_ALL};
use weldsuite_crm::{CrmServices, CrmState};
use weldsuite_db::{PgPool, Tenant, WorkspaceRestrictions, master_pool};
use weldsuite_events::{EntityEventPublisher, TaskTracker};
use weldsuite_kit::openapi_contract::Contract;
use weldsuite_permissions::{
    MemberRow, PermissionGate, PermissionQueries, Permissions, ResolvedPermissions,
};

const ORG: &str = "org_meet_native_people";
const USER: &str = "user_meet_native_people";

/// The operations of weldmeet.yaml checked here.
const PEOPLE_OPERATIONS: &[&str] = &["listPeople"];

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

/// `/api/people` behind the session, tenant and permission layers, for a
/// member who may read every contact.
fn app(db: PgPool) -> Router {
    let state = CrmState {
        services: CrmServices {
            events: EntityEventPublisher::new(None, TaskTracker::new()),
            realtime: None,
            files: None,
            cache: None,
            jobs: None,
            env: Arc::default(),
        },
        chat_api: None,
        master: None,
    };
    let gate = Arc::new(PermissionGate::new(|_| Ok(NoQueries)));
    let resolved = ResolvedPermissions {
        permissions: [PEOPLE_READ, PEOPLE_SCOPE_ALL].map(str::to_owned).to_vec(),
        ..ResolvedPermissions::default()
    };
    let api: Router = weldsuite_crm::router(state, &gate);
    Router::new()
        .nest("/api", api)
        .layer(axum::middleware::from_fn(
            move |mut request: axum::extract::Request, next: axum::middleware::Next| {
                request.extensions_mut().insert(AuthContext {
                    user_id: USER.to_owned(),
                    org_id: Some(ORG.to_owned()),
                    session_id: "sess_meet_native_people".to_owned(),
                    factor_verification_age: None,
                });
                request.extensions_mut().insert(Tenant {
                    workspace_id: "ws_meet_native_people".to_owned(),
                    clerk_org_id: Some(ORG.to_owned()),
                    db: db.clone(),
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
        ))
}

fn tenant() -> Option<PgPool> {
    let Ok(url) = std::env::var("WELDSUITE_TEST_TENANT_URL") else {
        eprintln!("WELDSUITE_TEST_TENANT_URL not set; skipping");
        return None;
    };
    Some(master_pool(&url, 2).expect("tenant pool"))
}

/// Drop the contacts an earlier run left.
async fn clean(db: &PgPool) {
    sqlx::query("delete from people where email like '%@people.meet-contract.test'")
        .execute(db)
        .await
        .expect("clean");
}

/// `listPeople` of weldmeet.yaml: contacts with and without a name, a job
/// title, a picture and phone numbers, listed whole and found by searching.
#[tokio::test]
async fn people_answer_what_the_native_meet_apps_read() {
    let Some(db) = tenant() else {
        return;
    };
    clean(&db).await;
    sqlx::query(
        "insert into people (id, first_name, last_name, full_name, display_name, title, email, direct_phone, mobile_phone, avatar_url, status) values \
         ('per_meet_oc_grace', 'Grace', 'Hopper', 'Grace Hopper', 'Grace Hopper', 'Rear admiral', 'grace@people.meet-contract.test', '+31 20 123 4567', '+31 6 1234 5678', 'https://example.test/grace.png', 'active'), \
         ('per_meet_oc_bare', null, null, null, 'bare@people.meet-contract.test', null, 'bare@people.meet-contract.test', null, null, null, 'active')",
    )
    .execute(&db)
    .await
    .expect("contacts");
    let app = app(db.clone());
    let contract = Contract::load("weldmeet");

    contract
        .success(&app, "listPeople", &[], &[("limit", "10")], None)
        .await;
    let found = contract
        .success(
            &app,
            "listPeople",
            &[],
            &[("search", "people.meet-contract"), ("limit", "10")],
            None,
        )
        .await;
    let people = found["data"].as_array().expect("a list");
    for id in ["per_meet_oc_grace", "per_meet_oc_bare"] {
        assert!(
            people.iter().any(|p| p["id"] == id),
            "{id} is not in {found}"
        );
    }
    let first = contract
        .success(
            &app,
            "listPeople",
            &[],
            &[("search", "people.meet-contract"), ("limit", "1")],
            None,
        )
        .await;
    assert_eq!(first["pagination"]["hasMore"], true, "{first}");
    let cursor = first["pagination"]["cursor"]
        .as_str()
        .expect("a cursor")
        .to_owned();
    contract
        .success(
            &app,
            "listPeople",
            &[],
            &[
                ("search", "people.meet-contract"),
                ("limit", "1"),
                ("cursor", cursor.as_str()),
            ],
            None,
        )
        .await;

    clean(&db).await;
    contract.finish_only(PEOPLE_OPERATIONS);
}
