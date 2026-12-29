//! The phone calls the native WeldMeet apps show on a contact's page
//! (`listCalls` in `apps/mobile-shared/openapi/weldmeet.yaml`; a row opens
//! the call, `getCall`), through
//! call-api's routes as the server mounts them, on the real tenant schema
//! (`weldsuite_kit::openapi_contract`). The same operation for WeldCRM is
//! checked in `weldcrm_openapi_contract.rs`.
//!
//! Runs when `WELDSUITE_TEST_TENANT_URL` is set; otherwise returns early.
//! The test's calls have ids of their own, replaced at its start and
//! removed at its end.

use std::sync::Arc;

use axum::Router;
use serde_json::Value;
use weldsuite_auth::AuthContext;
use weldsuite_call::CallState;
use weldsuite_catalogs::permission_keys::ACTIVITIES_READ;
use weldsuite_db::{PgPool, Tenant, TenantPermissionQueries, WorkspaceRestrictions, master_pool};
use weldsuite_events::{EntityEventPublisher, TaskTracker};
use weldsuite_kit::ApiError;
use weldsuite_kit::openapi_contract::Contract;
use weldsuite_permissions::{PermissionGate, Permissions, ResolvedPermissions};

const USER: &str = "user_openapi_contract_meet_calls";
const PERSON: &str = "pers_contract_meet_calls";

const CLEAN: &str = "delete from voip_calls where id like 'call_contract_meet_%';";

/// The salesperson's calls with the company's contact: an outbound one,
/// answered, with formatted numbers and a duration, and a missed inbound
/// one without either; and a teammate's call on the same company, which a
/// salesperson without `activities:scope:all` doesn't see.
const FIXTURES: &str = "
insert into voip_calls (id, user_id, direction, status, from_number, to_number, from_number_formatted,
    to_number_formatted, customer_id, contact_id, duration, initiated_at) values
    ('call_contract_meet_a', 'user_openapi_contract_meet_calls', 'outbound', 'completed', '+31201234567', '+31612345678',
     '+31 20 123 4567', '+31 6 12345678', 'comp_contract_meet_calls', 'pers_contract_meet_calls', 312,
     now() - interval '1 hour'),
    ('call_contract_meet_b', 'user_openapi_contract_meet_calls', 'inbound', 'missed', '+31612345678', '+31201234567',
     null, null, 'comp_contract_meet_calls', 'pers_contract_meet_calls', null, now() - interval '1 day'),
    ('call_contract_meet_c', 'user_openapi_contract_meet_calls_b', 'outbound', 'completed', '+31201234568', '+31612345678',
     null, null, 'comp_contract_meet_calls', null, 60, now() - interval '2 hours');
";

/// `/api` with call-api's routes behind the session, tenant and permission
/// layers, for a salesperson who reads their own activities.
fn app(tenant: &PgPool) -> Router {
    // The permissions are in the request, so the gate never asks.
    let gate = Arc::new(PermissionGate::new(|_| {
        Err::<TenantPermissionQueries, _>(ApiError::internal())
    }));
    let state = CallState {
        events: EntityEventPublisher::new(None, TaskTracker::new()),
        master: None,
        http: None,
        storage: None,
        realtime: None,
        tenants: None,
        cache: None,
        assignment: None,
        media: None,
        livekit_keys: None,
        didww: None,
        number_billing: None,
        recordings: None,
        ai: None,
        voice_agent: false,
        jobs: None,
        worker: None,
        worker_secret: None,
        server_url: None,
    };
    let resolved = ResolvedPermissions {
        permissions: vec![ACTIVITIES_READ.to_owned(), "companies:read".to_owned()],
        ..ResolvedPermissions::default()
    };
    let db = tenant.clone();
    let api: Router = weldsuite_call::router(state, &gate);
    Router::new()
        .nest("/api", api)
        .layer(axum::middleware::from_fn(
            move |mut request: axum::extract::Request, next: axum::middleware::Next| {
                request.extensions_mut().insert(AuthContext {
                    user_id: USER.to_owned(),
                    org_id: Some("org_openapi_contract_meet_calls".to_owned()),
                    session_id: "sess_openapi_contract_meet_calls".to_owned(),
                    factor_verification_age: None,
                });
                request.extensions_mut().insert(Tenant {
                    workspace_id: "ws_openapi_contract_meet_calls".to_owned(),
                    clerk_org_id: Some("org_openapi_contract_meet_calls".to_owned()),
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

fn ids(list: &Value) -> Vec<&str> {
    list["data"]
        .as_array()
        .into_iter()
        .flatten()
        .filter_map(|row| row["id"].as_str())
        .collect()
}

/// A contact's calls, newest first (the caller's own), and the next page.
#[tokio::test(flavor = "multi_thread")]
async fn person_calls_are_what_the_weldmeet_apps_read() {
    let Ok(url) = std::env::var("WELDSUITE_TEST_TENANT_URL") else {
        eprintln!("WELDSUITE_TEST_TENANT_URL not set; skipping");
        return;
    };
    let tenant = master_pool(&url, 2).expect("tenant pool");
    sqlx::raw_sql(CLEAN).execute(&tenant).await.expect("clean");
    sqlx::raw_sql(FIXTURES)
        .execute(&tenant)
        .await
        .expect("fixtures");
    let app = app(&tenant);
    let contract = Contract::load("weldmeet");

    let person = contract
        .success(
            &app,
            "listCalls",
            &[],
            &[("contactId", PERSON), ("limit", "50")],
            None,
        )
        .await;
    assert_eq!(
        ids(&person),
        ["call_contract_meet_a", "call_contract_meet_b"],
        "{person}"
    );
    let first = contract
        .success(
            &app,
            "listCalls",
            &[],
            &[("contactId", PERSON), ("limit", "1")],
            None,
        )
        .await;
    let cursor = first["pagination"]["cursor"]
        .as_str()
        .unwrap_or_else(|| panic!("no cursor: {first}"));
    let next = contract
        .success(
            &app,
            "listCalls",
            &[],
            &[("contactId", PERSON), ("cursor", cursor), ("limit", "1")],
            None,
        )
        .await;
    assert_eq!(ids(&next), ["call_contract_meet_b"], "{next}");

    // A row opens the call: the answered one with its numbers and duration,
    // the missed one without.
    for id in ["call_contract_meet_a", "call_contract_meet_b"] {
        let call = contract
            .success(&app, "getCall", &[("callId", id)], &[], None)
            .await;
        assert_eq!(call["data"]["id"], id, "{call}");
    }

    sqlx::raw_sql(CLEAN).execute(&tenant).await.expect("clean");
    contract.finish_only(&["listCalls", "getCall"]);
}
