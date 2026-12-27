//! The WeldHost domains the native WeldMail apps read (`/api/domains`: the
//! active domains a new mailbox can go on, next to the mail domains), held
//! against the file they generate their client from
//! (`apps/mobile-shared/openapi/weldmail.yaml`). The file's mail operations
//! are checked in `rust/modules/mail/tests/openapi_contract.rs`; this one
//! here, through the WeldHost router as the server mounts it, on the real
//! tenant schema (`weldsuite_kit::openapi_contract`). Change the file with
//! the route, as `apps/mobile-shared/README.md` ("Changing the contract")
//! says.
//!
//! Runs when `WELDSUITE_TEST_TENANT_URL` is set; otherwise returns early. The
//! test's domains are on their own suffix, cleaned at its start and end.

#![allow(
    clippy::disallowed_methods,
    reason = "test fixtures are written in SQL"
)]

use std::sync::Arc;

use axum::Router;
use serde_json::Value;
use weldsuite_auth::AuthContext;
use weldsuite_db::{PgPool, Tenant, WorkspaceRestrictions, master_pool};
use weldsuite_events::{EntityEventPublisher, TaskTracker};
use weldsuite_host::HostState;
use weldsuite_kit::openapi_contract::Contract;
use weldsuite_notifications::Notifier;
use weldsuite_permissions::{
    MemberRow, PermissionGate, PermissionQueries, Permissions, ResolvedPermissions,
};

const ORG: &str = "org_mail_native_host";
const USER: &str = "user_mail_native_host";

/// The operations of weldmail.yaml checked here.
const HOST_OPERATIONS: &[&str] = &["listHostDomains"];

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

/// `/api/domains` behind the session, tenant and permission layers, for a
/// member who may read the workspace's domains.
fn app(db: PgPool) -> Router {
    let state = HostState {
        events: EntityEventPublisher::new(None, TaskTracker::new()),
        cache: None,
        master: None,
        http: None,
        tenants: None,
        billing: None,
        notifier: Notifier::default(),
        forwarding: None,
        certificates: None,
    };
    let gate = Arc::new(PermissionGate::new(|_| Ok(NoQueries)));
    let resolved = ResolvedPermissions {
        permissions: vec!["domains:read".to_owned()],
        ..ResolvedPermissions::default()
    };
    let api: Router = weldsuite_host::router(state, &gate);
    Router::new()
        .nest("/api", api)
        .layer(axum::middleware::from_fn(
            move |mut request: axum::extract::Request, next: axum::middleware::Next| {
                request.extensions_mut().insert(AuthContext {
                    user_id: USER.to_owned(),
                    org_id: Some(ORG.to_owned()),
                    session_id: "sess_mail_native_host".to_owned(),
                    factor_verification_age: None,
                });
                request.extensions_mut().insert(Tenant {
                    workspace_id: "ws_mail_native_host".to_owned(),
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

async fn clean(db: &PgPool) {
    sqlx::query("delete from domains where full_domain like '%.host.native-contract.test'")
        .execute(db)
        .await
        .expect("clean");
}

fn names(body: &Value) -> Vec<&str> {
    body["domains"]
        .as_array()
        .expect("domains")
        .iter()
        .filter_map(|domain| domain["fullDomain"].as_str())
        .collect()
}

/// The new mailbox's picker asks for the active domains: an active one is
/// listed with its name and status, a pending one is not.
#[tokio::test]
async fn host_domains_answer_what_the_native_mail_apps_read() {
    let Some(db) = tenant() else {
        return;
    };
    clean(&db).await;
    sqlx::raw_sql(
        "insert into domains (id, name, tld, full_domain, status) values
           ('dom_mail_native_active', 'acme', 'test', 'acme.host.native-contract.test', 'active'),
           ('dom_mail_native_pending', 'later', 'test', 'later.host.native-contract.test', 'pending');",
    )
    .execute(&db)
    .await
    .expect("seed domains");
    let app = app(db.clone());
    let contract = Contract::load("weldmail");

    let active = contract
        .success(
            &app,
            "listHostDomains",
            &[],
            &[("status", "active"), ("pageSize", "100")],
            None,
        )
        .await;
    let listed = names(&active);
    assert!(
        listed.contains(&"acme.host.native-contract.test"),
        "{active}"
    );
    assert!(
        !listed.contains(&"later.host.native-contract.test"),
        "{active}"
    );
    assert!(
        active["domains"]
            .as_array()
            .is_some_and(|domains| domains.iter().all(|d| d["status"] == "active")),
        "{active}"
    );

    clean(&db).await;
    contract.finish_only(HOST_OPERATIONS);
}
