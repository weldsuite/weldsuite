//! A plan for private people has addresses on the WeldMail domain only: every
//! way to one on a domain of their own is refused, and a workspace for work
//! keeps them all. Through the mail router and the real schema.
//!
//! Runs when `WELDSUITE_TEST_MASTER_URL` and `WELDSUITE_TEST_TENANT_URL` are
//! set; otherwise returns early. The databases are shared, so the test's rows
//! are named `mpriv`.

#![allow(
    clippy::disallowed_methods,
    reason = "test fixtures are written in SQL"
)]

use std::collections::HashMap;
use std::sync::Arc;

use axum::Router;
use axum::body::Body;
use http::{Request, StatusCode};
use serde_json::{Value, json};
use tower::ServiceExt;
use weldsuite_auth::AuthContext;
use weldsuite_db::{PgPool, Tenant, TenantPermissionQueries, WorkspaceRestrictions, master_pool};
use weldsuite_events::{EntityEventPublisher, TaskTracker};
use weldsuite_kit::ApiError;
use weldsuite_mail_domain::outbound::OutboundBindings;
use weldsuite_permissions::{PermissionGate, Permissions, ResolvedPermissions};

use crate::MailState;

const OWNER: &str = "user_mpriv";
const REFUSED: &str = "OWN_MAIL_DOMAIN_NOT_IN_PLAN";

async fn run_sql(db: &PgPool, sql: &'static str) {
    sqlx::raw_sql(sql).execute(db).await.expect("sql");
}

async fn clean(master: &PgPool, tenant: &PgPool) {
    run_sql(
        master,
        "delete from mail_account_registry where email like '%mpriv.test' or email like '%acme-mpriv.weldmail.eu';
         delete from personal_addresses where user_id = 'user_mpriv';
         delete from workspaces where id = 'ws_mpriv';
         delete from plans where id = 'plan_mpriv';",
    )
    .await;
    run_sql(
        tenant,
        "delete from mail_labels where account_id in
             (select id from mail_accounts where email like '%mpriv.test' or email like '%acme-mpriv.weldmail.eu');
         delete from mail_groups where email like '%mpriv.test' or email like '%acme-mpriv.weldmail.eu';
         delete from mail_accounts where email like '%mpriv.test' or email like '%acme-mpriv.weldmail.eu';
         delete from mail_domains where domain_name like '%mpriv.test';
         delete from domains where full_domain = 'mpriv.test';
         delete from workspace_members where id = 'mbr_mpriv';",
    )
    .await;
}

fn app(master: &PgPool, tenant: &PgPool) -> Router {
    let state = MailState {
        events: EntityEventPublisher::new(None, TaskTracker::new()),
        master: Some(master.clone()),
        cache: None,
        outbound: OutboundBindings::default(),
        files: None,
        jobs: None,
        system_mail: None,
        http: None,
        doh: None,
        domains: None,
        workspace_tenants: None,
        ai: None,
        outlook: None,
        env: Arc::new(HashMap::from([(
            "WELDMAIL_DOMAIN".to_owned(),
            "weldmail.eu".to_owned(),
        )])),
    };
    // The permissions are in the request, so the gate never asks.
    let gate = Arc::new(PermissionGate::new(|_| {
        Err::<TenantPermissionQueries, _>(ApiError::internal())
    }));
    let resolved = ResolvedPermissions {
        permissions: ["read", "create", "update", "delete"]
            .map(|action| format!("accounts:{action}"))
            .to_vec(),
        ..ResolvedPermissions::default()
    };
    let api: Router = crate::router(state, &gate);
    let tenant = tenant.clone();
    Router::new()
        .nest("/api", api)
        .layer(axum::middleware::from_fn(
            move |mut request: axum::extract::Request, next: axum::middleware::Next| {
                let extensions = request.extensions_mut();
                extensions.insert(AuthContext {
                    user_id: OWNER.to_owned(),
                    org_id: Some("org_mpriv".to_owned()),
                    session_id: "sess_mpriv".to_owned(),
                    factor_verification_age: None,
                });
                extensions.insert(Tenant {
                    workspace_id: "ws_mpriv".to_owned(),
                    clerk_org_id: Some("org_mpriv".to_owned()),
                    db: tenant.clone(),
                    suspended: false,
                    restrictions: WorkspaceRestrictions::default(),
                });
                extensions.insert(Permissions::new(
                    resolved.clone(),
                    None,
                    false,
                    OWNER.to_owned(),
                ));
                next.run(request)
            },
        ))
}

async fn call(app: &Router, method: &str, path: &str, body: &Value) -> (StatusCode, Value) {
    let request = Request::builder()
        .method(method)
        .uri(format!("/api{path}"))
        .header("content-type", "application/json")
        .body(Body::from(body.to_string()))
        .expect("request");
    let response = app.clone().oneshot(request).await.expect("infallible");
    let status = response.status();
    let bytes = axum::body::to_bytes(response.into_body(), usize::MAX)
        .await
        .expect("body");
    (
        status,
        serde_json::from_slice(&bytes).unwrap_or(Value::Null),
    )
}

/// An address somebody signs in with keeps its mailbox.
async fn login_address_keeps_its_mailbox(app: &Router, master: &PgPool) {
    run_sql(
        master,
        "insert into personal_addresses (email, same_as, user_id)
           values ('anna2@acme-mpriv.weldmail.eu', 'anna2@acme-mpriv.weldmail.eu', 'user_mpriv')",
    )
    .await;
    let moved = json!({ "email": "anna3@acme-mpriv.weldmail.eu" });
    for (method, body) in [("PATCH", &moved), ("DELETE", &Value::Null)] {
        let (status, answer) = call(app, method, "/mail-accounts/mail_mpriv", body).await;
        assert_eq!(status, StatusCode::CONFLICT, "{method}: {answer}");
    }
    run_sql(
        master,
        "delete from personal_addresses where user_id = 'user_mpriv'",
    )
    .await;
}

#[tokio::test]
async fn private_people_have_no_addresses_on_a_domain_of_their_own() {
    let (Ok(master), Ok(tenant)) = (
        std::env::var("WELDSUITE_TEST_MASTER_URL"),
        std::env::var("WELDSUITE_TEST_TENANT_URL"),
    ) else {
        eprintln!("test databases not set; skipping");
        return;
    };
    let master = master_pool(&master, 2).expect("master pool");
    let tenant = master_pool(&tenant, 2).expect("tenant pool");
    clean(&master, &tenant).await;
    run_sql(
        &master,
        "insert into plans (id, name, slug, price_monthly, price_yearly, currency, features)
           values ('plan_mpriv', 'Private', 'mpriv', 5, 50, 'EUR', '{\"audience\": \"personal\"}');
         insert into workspaces (id, name, slug, clerk_org_id, plan_id)
           values ('ws_mpriv', 'Acme', 'acme-mpriv', 'org_mpriv', 'plan_mpriv');",
    )
    .await;
    run_sql(
        &tenant,
        "insert into workspace_members (id, user_id, role) values ('mbr_mpriv', 'user_mpriv', 'OWNER');
         insert into mail_accounts (id, name, email, provider, is_shared)
           values ('mail_mpriv', 'Anna', 'anna@acme-mpriv.weldmail.eu', 'imap', true);
         insert into domains (id, name, tld, full_domain, status)
           values ('dom_mpriv', 'mpriv', 'test', 'mpriv.test', 'active');",
    )
    .await;
    let app = app(&master, &tenant);
    let ways = [
        (
            "POST",
            "/mail-domains",
            json!({ "domainName": "new.mpriv.test" }),
        ),
        (
            "POST",
            "/mail-accounts",
            json!({ "name": "Bob", "email": "bob@mpriv.test" }),
        ),
        (
            "POST",
            "/mail-groups",
            json!({ "name": "All", "email": "all@mpriv.test", "memberAccountIds": ["mail_mpriv"] }),
        ),
        (
            "PATCH",
            "/mail-accounts/mail_mpriv",
            json!({ "email": "anna@mpriv.test" }),
        ),
    ];

    for (method, path, body) in &ways {
        let (status, answer) = call(&app, method, path, body).await;
        assert_eq!(status, StatusCode::FORBIDDEN, "{method} {path}: {answer}");
        assert_eq!(answer["error"]["code"], REFUSED, "{method} {path}");
    }
    let written: i64 = sqlx::query_scalar(
        "select (select count(*) from mail_accounts where email like '%@mpriv.test')
              + (select count(*) from mail_groups where email like '%@mpriv.test')
              + (select count(*) from mail_domains where domain_name like '%mpriv.test')",
    )
    .fetch_one(&tenant)
    .await
    .expect("count");
    assert_eq!(written, 0);

    // The screens ask here; the WeldMail address itself stays theirs to change.
    let (_, answer) = call(&app, "GET", "/mail-weldmail/domain", &Value::Null).await;
    assert_eq!(
        answer["data"],
        json!({ "domain": "acme-mpriv.weldmail.eu", "ownDomains": false })
    );
    let renamed = json!({ "displayName": "Anna", "email": "anna2@acme-mpriv.weldmail.eu" });
    let (status, answer) = call(&app, "PATCH", "/mail-accounts/mail_mpriv", &renamed).await;
    assert_eq!(status, StatusCode::OK, "{answer}");

    login_address_keeps_its_mailbox(&app, &master).await;

    // The same workspace on a plan for work: every way is open.
    run_sql(
        &master,
        "update plans set features = '{\"audience\": \"business\"}' where id = 'plan_mpriv'",
    )
    .await;
    for (method, path, body) in &ways {
        let (status, answer) = call(&app, method, path, body).await;
        if *path == "/mail-domains" {
            // Past the plan, on to the mail server, which this test has none
            // of (`mail_domains::db_tests` adds a domain with one).
            assert_eq!(answer["error"]["code"], "MAIL_DOMAINS_NOT_CONFIGURED");
        } else {
            assert!(status.is_success(), "{method} {path}: {status} {answer}");
        }
    }

    clean(&master, &tenant).await;
}
