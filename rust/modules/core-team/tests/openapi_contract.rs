//! The core endpoints as the native apps read them
//! (`apps/mobile-shared/openapi/core.yaml`), through the routers as the
//! server mounts them (`weldsuite_kit::openapi_contract`):
//!
//! - `listWorkspaces`: the membership-mode list a WeldID sign-in reads
//!   before it picks a workspace, on the real master schema. Runs when
//!   `WELDSUITE_TEST_MASTER_URL` is set.
//! - `getWorkspaceSettings`: the workspace's time zone, on the real tenant
//!   schema, with and without saved settings. Runs when
//!   `WELDSUITE_TEST_TENANT_URL` is set.
//! - `registerPushToken` and `unregisterPushToken`: a native app's push and
//!   call tokens, on the real tenant schema. Runs when
//!   `WELDSUITE_TEST_TENANT_URL` is set.
//! - `getAccountDeletionStatus` and `deleteAccount`: deleting the account
//!   from a native app's settings, refused while a blocker remains, on the
//!   real master schema with an identity provider in memory. Runs when
//!   `WELDSUITE_TEST_MASTER_URL` is set.
//!
//! Each returns early without its database. `/config.json`, the file's
//! other operation, is checked in `bins/weldsuite/src/server.rs`. The
//! tests' rows have their own ids or user, replaced at their start.

use std::sync::Arc;

use axum::Router;
use sea_orm::{ColumnTrait, EntityTrait, PaginatorTrait, QueryFilter};
use serde_json::{Value, json};
use weldsuite_auth::AuthContext;
use weldsuite_core_team::CoreTeamState;
use weldsuite_db::{
    Keyring, PgPool, Tenant, TenantPermissionQueries, WorkspaceConfig, WorkspaceRestrictions,
    Workspaces, master_pool, orm,
};
use weldsuite_events::{EntityEventPublisher, TaskTracker};
use weldsuite_kit::ApiError;
use weldsuite_kit::openapi_contract::{Contract, Endpoint};
use weldsuite_permissions::{PermissionGate, Permissions, ResolvedPermissions};
use weldsuite_ports::{Identity, IdentityCall, MemoryIdentity, Organization};
use weldsuite_schema::master::user_workspaces;

const USER: &str = "user_openapi_contract";

/// Two memberships: one with an organization id and no picture, one
/// without an organization and with a picture.
const FIXTURES: &str = "
delete from user_workspaces where user_id = 'user_openapi_contract';
delete from workspaces where id in ('ws_openapi_contract_a', 'ws_openapi_contract_b');
delete from users where id = 'user_openapi_contract';
insert into users (id, email) values ('user_openapi_contract', 'openapi-contract@example.test');
insert into workspaces (id, clerk_org_id, name, slug, image_url) values
    ('ws_openapi_contract_a', 'org_openapi_contract_a', 'Contract A', 'openapi-contract-a', null),
    ('ws_openapi_contract_b', null, 'Contract B', 'openapi-contract-b', 'https://example.test/b.png');
insert into user_workspaces (id, user_id, workspace_id, role, status) values
    ('uw_openapi_contract_a', 'user_openapi_contract', 'ws_openapi_contract_a', 'org:admin', 'ACTIVE'),
    ('uw_openapi_contract_b', 'user_openapi_contract', 'ws_openapi_contract_b', 'org:member', 'ACTIVE');
";

fn state(master: &PgPool) -> CoreTeamState {
    CoreTeamState {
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
    }
}

/// `/api/workspaces` behind the session only, as membership mode mounts it.
fn app(master: &PgPool) -> Router {
    let state = state(master);
    Router::new()
        .nest(
            "/api/workspaces",
            weldsuite_core_team::workspace_directory(state),
        )
        .layer(axum::middleware::from_fn(
            |mut request: axum::extract::Request, next: axum::middleware::Next| {
                request.extensions_mut().insert(AuthContext {
                    user_id: USER.to_owned(),
                    org_id: None,
                    session_id: "sess_openapi_contract".to_owned(),
                    factor_verification_age: None,
                });
                next.run(request)
            },
        ))
}

#[tokio::test]
async fn the_workspace_list_is_what_the_native_apps_read() {
    let Ok(url) = std::env::var("WELDSUITE_TEST_MASTER_URL") else {
        eprintln!("WELDSUITE_TEST_MASTER_URL not set; skipping");
        return;
    };
    let master = master_pool(&url, 2).expect("master pool");
    sqlx::raw_sql(FIXTURES)
        .execute(&master)
        .await
        .expect("fixtures");

    let contract = Contract::load("core");
    let list = contract
        .success(&app(&master), "listWorkspaces", &[], &[], None)
        .await;
    assert_eq!(list["data"].as_array().map(Vec::len), Some(2), "{list}");
    contract.finish_only(&["listWorkspaces"]);
}

/// `/api/push-tokens` behind the session and tenant layers, as the server
/// mounts it (no permission: every signed-in member's device plumbing).
fn push_tokens_app(tenant: &PgPool) -> Router {
    // The routes check no permission, so the gate never asks.
    let gate = Arc::new(PermissionGate::new(|_| {
        Err::<TenantPermissionQueries, _>(ApiError::internal())
    }));
    let db = tenant.clone();
    Router::new()
        .nest(
            "/api/push-tokens",
            weldsuite_core_team::push_tokens(state(tenant), &gate),
        )
        .layer(axum::middleware::from_fn(
            move |mut request: axum::extract::Request, next: axum::middleware::Next| {
                request.extensions_mut().insert(AuthContext {
                    user_id: USER.to_owned(),
                    org_id: Some("org_openapi_contract".to_owned()),
                    session_id: "sess_openapi_contract".to_owned(),
                    factor_verification_age: None,
                });
                request.extensions_mut().insert(Tenant {
                    workspace_id: "ws_openapi_contract".to_owned(),
                    clerk_org_id: Some("org_openapi_contract".to_owned()),
                    db: db.clone(),
                    suspended: false,
                    restrictions: WorkspaceRestrictions::default(),
                });
                next.run(request)
            },
        ))
}

async fn shown_notifications_answer_which_are_read(
    contract: &Contract,
    app: &Router,
    tenant: &sqlx::PgPool,
) {
    // The app opens with three notifications on the phone: one was read on the
    // web, one waits, and one is another person's.
    sqlx::raw_sql(
        "delete from notifications where id like 'n_openapi_shown_%';
         insert into notifications (id, user_id, title, category, notification_type, is_read) values
           ('n_openapi_shown_read', 'user_openapi_contract', 'Read', 'weldchat', 'chat_dm', true),
           ('n_openapi_shown_waits', 'user_openapi_contract', 'Waits', 'weldchat', 'chat_dm', false),
           ('n_openapi_shown_other', 'user_openapi_other', 'Other', 'weldchat', 'chat_dm', true);",
    )
    .execute(tenant)
    .await
    .expect("seed");
    let shown = contract
        .success(
            app,
            "checkShownNotifications",
            &[],
            &[],
            Some(&json!({ "notificationIds": [
                "n_openapi_shown_read", "n_openapi_shown_waits", "n_openapi_shown_other",
            ] })),
        )
        .await;
    assert_eq!(shown["data"]["readIds"], json!(["n_openapi_shown_read"]));
}

#[tokio::test]
async fn push_tokens_register_and_unregister_as_the_native_apps_call_them() {
    let Ok(url) = std::env::var("WELDSUITE_TEST_TENANT_URL") else {
        eprintln!("WELDSUITE_TEST_TENANT_URL not set; skipping");
        return;
    };
    let tenant = master_pool(&url, 2).expect("tenant pool");
    sqlx::raw_sql("delete from device_tokens where user_id = 'user_openapi_contract';")
        .execute(&tenant)
        .await
        .expect("clean");
    let app = push_tokens_app(&tenant);
    let contract = Contract::load("core");

    // An iPhone's APNs token (hex) with its details, and an Android phone's
    // call token: the types only the native apps register.
    let apns = "a1".repeat(32);
    let registered = contract
        .success(
            &app,
            "registerPushToken",
            &[],
            &[],
            Some(&json!({
                "token": apns,
                "platform": "ios",
                "deviceId": "openapi-contract-iphone",
                "tokenType": "apns",
                "appCode": "weldchat",
                "deviceModel": "iPhone17,1",
                "osVersion": "26.1",
                "appVersion": "3.0.0",
            })),
        )
        .await;
    assert_eq!(registered["data"]["deviceId"], "openapi-contract-iphone");
    assert_eq!(registered["data"]["registered"], true);
    for (token, device, kind) in [
        ("fcm-openapi-contract", "openapi-contract-pixel", "fcm"),
        (
            "fcm-call-openapi-contract",
            "openapi-contract-pixel:call",
            "fcm_call",
        ),
    ] {
        contract
            .success(
                &app,
                "registerPushToken",
                &[],
                &[],
                Some(&json!({
                    "token": token,
                    "platform": "android",
                    "deviceId": device,
                    "tokenType": kind,
                    "appCode": "weldchat",
                })),
            )
            .await;
    }

    // Signing out of the Android phone stops its pushes and its ring.
    let unregistered = contract
        .success(
            &app,
            "unregisterPushToken",
            &[],
            &[("deviceId", "openapi-contract-pixel")],
            None,
        )
        .await;
    assert_eq!(unregistered["data"]["deviceId"], "openapi-contract-pixel");
    assert_eq!(unregistered["data"]["unregistered"], true);
    let listed = contract
        .send(
            &app,
            &Endpoint {
                method: "GET".to_owned(),
                uri: "/api/push-tokens".to_owned(),
            },
            None,
        )
        .await;
    assert_eq!(listed.status, 200);
    let devices: Vec<&str> = listed
        .body
        .as_ref()
        .and_then(|body| body["data"].as_array())
        .into_iter()
        .flatten()
        .filter_map(|token| token["deviceId"].as_str())
        .collect();
    assert_eq!(devices, ["openapi-contract-iphone"], "{listed:?}");

    shown_notifications_answer_which_are_read(&contract, &app, &tenant).await;

    contract.finish_only(&[
        "registerPushToken",
        "unregisterPushToken",
        "checkShownNotifications",
    ]);
}

/// `/api/workspace-settings` behind the session, tenant and permission
/// layers, for a member who holds only the baseline `general:read`.
fn workspace_settings_app(tenant: &PgPool) -> Router {
    // The permissions are in the request, so the gate never asks.
    let gate = Arc::new(PermissionGate::new(|_| {
        Err::<TenantPermissionQueries, _>(ApiError::internal())
    }));
    let resolved = ResolvedPermissions {
        permissions: vec!["general:read".to_owned()],
        ..ResolvedPermissions::default()
    };
    let db = tenant.clone();
    Router::new()
        .nest(
            "/api/workspace-settings",
            weldsuite_core_team::workspace_settings(state(tenant), &gate),
        )
        .layer(axum::middleware::from_fn(
            move |mut request: axum::extract::Request, next: axum::middleware::Next| {
                request.extensions_mut().insert(AuthContext {
                    user_id: USER.to_owned(),
                    org_id: Some("org_openapi_contract".to_owned()),
                    session_id: "sess_openapi_contract".to_owned(),
                    factor_verification_age: None,
                });
                request.extensions_mut().insert(Tenant {
                    workspace_id: "ws_openapi_contract".to_owned(),
                    clerk_org_id: Some("org_openapi_contract".to_owned()),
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

#[tokio::test]
async fn the_workspace_settings_give_the_native_apps_its_time_zone() {
    let Ok(url) = std::env::var("WELDSUITE_TEST_TENANT_URL") else {
        eprintln!("WELDSUITE_TEST_TENANT_URL not set; skipping");
        return;
    };
    let tenant = master_pool(&url, 2).expect("tenant pool");
    let app = workspace_settings_app(&tenant);
    let contract = Contract::load("core");

    // The settings are one row per workspace. Never saved: no time zone.
    sqlx::raw_sql("delete from workspace_settings;")
        .execute(&tenant)
        .await
        .expect("clean");
    let unset = contract
        .success(&app, "getWorkspaceSettings", &[], &[], None)
        .await;
    assert!(unset["data"]["timezone"].is_null(), "{unset}");

    sqlx::raw_sql(
        "insert into workspace_settings (id, timezone) values ('wset_openapi_contract', 'America/New_York');",
    )
    .execute(&tenant)
    .await
    .expect("settings");
    let set = contract
        .success(&app, "getWorkspaceSettings", &[], &[], None)
        .await;
    sqlx::raw_sql("delete from workspace_settings where id = 'wset_openapi_contract';")
        .execute(&tenant)
        .await
        .expect("clean up");
    assert_eq!(set["data"]["timezone"], "America/New_York", "{set}");

    contract.finish_only(&["getWorkspaceSettings"]);
}

const DELETING: &str = "user_openapi_contract_delete";

/// The person deleting their account: alone in one workspace (deleted with
/// the account), the only admin of another that has a second member (the
/// blocker), until that member is made an admin too.
const DELETION_FIXTURES: &str = "
delete from user_workspaces where user_id in ('user_openapi_contract_delete', 'user_openapi_contract_peer');
delete from workspaces where id in ('ws_openapi_contract_solo', 'ws_openapi_contract_shared');
delete from users where id in ('user_openapi_contract_delete', 'user_openapi_contract_peer');
insert into users (id, email) values
    ('user_openapi_contract_delete', 'openapi-contract-delete@example.test'),
    ('user_openapi_contract_peer', 'openapi-contract-peer@example.test');
insert into workspaces (id, clerk_org_id, name, slug) values
    ('ws_openapi_contract_solo', 'org_openapi_contract_solo', 'Contract Solo', 'openapi-contract-solo'),
    ('ws_openapi_contract_shared', null, 'Contract Shared', 'openapi-contract-shared');
insert into user_workspaces (id, user_id, workspace_id, role, status) values
    ('uw_openapi_contract_solo', 'user_openapi_contract_delete', 'ws_openapi_contract_solo', 'org:admin', 'ACTIVE'),
    ('uw_openapi_contract_shared', 'user_openapi_contract_delete', 'ws_openapi_contract_shared', 'org:admin', 'ACTIVE'),
    ('uw_openapi_contract_peer', 'user_openapi_contract_peer', 'ws_openapi_contract_shared', 'org:member', 'ACTIVE');
";

/// `/api/account` behind the session only, as the server mounts it, with
/// the identity provider the deletion calls.
fn account_app(master: &PgPool, identity: &Arc<MemoryIdentity>) -> Router {
    let mut state = state(master);
    state.identity = Some(Arc::clone(identity) as Arc<dyn Identity>);
    Router::new()
        .nest("/api/account", weldsuite_core_team::account(state))
        .layer(axum::middleware::from_fn(
            |mut request: axum::extract::Request, next: axum::middleware::Next| {
                request.extensions_mut().insert(AuthContext {
                    user_id: DELETING.to_owned(),
                    org_id: None,
                    session_id: "sess_openapi_contract_delete".to_owned(),
                    factor_verification_age: None,
                });
                next.run(request)
            },
        ))
}

fn names(list: &Value) -> Vec<&str> {
    list.as_array()
        .into_iter()
        .flatten()
        .filter_map(|item| item["name"].as_str())
        .collect()
}

#[tokio::test]
async fn the_account_is_deleted_as_the_native_apps_delete_it() {
    let Ok(url) = std::env::var("WELDSUITE_TEST_MASTER_URL") else {
        eprintln!("WELDSUITE_TEST_MASTER_URL not set; skipping");
        return;
    };
    let master = master_pool(&url, 2).expect("master pool");
    sqlx::raw_sql(DELETION_FIXTURES)
        .execute(&master)
        .await
        .expect("fixtures");
    let identity = Arc::new(MemoryIdentity::new().with_organization(Organization {
        id: "org_openapi_contract_solo".to_owned(),
        name: "Contract Solo".to_owned(),
        ..Organization::default()
    }));
    let app = account_app(&master, &identity);
    let contract = Contract::load("core");
    let confirmation = json!({ "confirmation": "DELETE" });

    // The only admin of a workspace with another member: blocked.
    let status = contract
        .success(&app, "getAccountDeletionStatus", &[], &[], None)
        .await;
    assert_eq!(status["data"]["canDelete"], false, "{status}");
    assert_eq!(
        names(&status["data"]["blockers"]),
        ["Contract Shared"],
        "{status}"
    );
    assert_eq!(status["data"]["blockers"][0]["otherMemberCount"], 1);
    assert_eq!(
        names(&status["data"]["workspacesToDelete"]),
        ["Contract Solo"],
        "{status}"
    );
    let refused = contract
        .failure(&app, "deleteAccount", &[], Some(&confirmation))
        .await;
    assert_eq!(refused.status, 409, "{refused:?}");
    let wrong = contract
        .failure(
            &app,
            "deleteAccount",
            &[],
            Some(&json!({ "confirmation": "delete" })),
        )
        .await;
    assert_eq!(wrong.status, 400, "{wrong:?}");
    assert!(identity.calls().is_empty(), "{:?}", identity.calls());

    // Someone else is an admin there now: the account goes.
    sqlx::raw_sql(
        "update user_workspaces set role = 'org:admin' where id = 'uw_openapi_contract_peer';",
    )
    .execute(&master)
    .await
    .expect("promote");
    let status = contract
        .success(&app, "getAccountDeletionStatus", &[], &[], None)
        .await;
    assert_eq!(status["data"]["canDelete"], true, "{status}");
    let deleted = contract
        .success(&app, "deleteAccount", &[], &[], Some(&confirmation))
        .await;
    assert_eq!(deleted["data"]["deleted"], true, "{deleted}");
    let calls = identity.calls();
    assert!(
        calls.contains(&IdentityCall::DeleteOrganization(
            "org_openapi_contract_solo".to_owned()
        )),
        "{calls:?}"
    );
    assert!(
        calls.contains(&IdentityCall::DeleteUser(DELETING.to_owned())),
        "{calls:?}"
    );
    let memberships = user_workspaces::Entity::find()
        .filter(user_workspaces::Column::UserId.eq(DELETING))
        .count(&orm(&master))
        .await
        .expect("memberships");
    assert_eq!(memberships, 0);

    contract.finish_only(&["getAccountDeletionStatus", "deleteAccount"]);
}
