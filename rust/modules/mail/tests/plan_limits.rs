//! The mail addresses and shared mailboxes of a plan for private people stop
//! at the plan's numbers, whichever way they are made; a plan for work keeps
//! its own rules. Through the mail router and the real schema.
//!
//! Runs when `WELDSUITE_TEST_MASTER_URL` and `WELDSUITE_TEST_TENANT_URL` are
//! set; otherwise returns early. The tenant database is shared, so the test
//! sets the plan's limits from the rows other tests left; its own are named
//! `mlimit`. It counts the whole database, so it stays the only test in this
//! file: test files run one after another, the tests in one side by side.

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
use weldsuite_mail::MailState;
use weldsuite_mail_domain::outbound::OutboundBindings;
use weldsuite_permissions::{PermissionGate, Permissions, ResolvedPermissions};

const OWNER: &str = "user_mlimit";
const REFUSED: &str = "PLAN_LIMIT_REACHED";

async fn run_sql(db: &PgPool, sql: &'static str) {
    sqlx::raw_sql(sql).execute(db).await.expect("sql");
}

async fn clean(master: &PgPool, tenant: &PgPool) {
    run_sql(
        master,
        "delete from mail_account_registry where email like '%acme-mlimit.weldmail.eu';
         delete from workspaces where id = 'ws_mlimit';
         delete from plans where id = 'plan_mlimit';",
    )
    .await;
    run_sql(
        tenant,
        "delete from mail_labels where account_id in
             (select id from mail_accounts where email like '%acme-mlimit.weldmail.eu');
         delete from mail_groups where email like '%acme-mlimit.weldmail.eu';
         delete from mail_accounts where email like '%acme-mlimit.weldmail.eu';
         delete from mail_domains where domain_name = 'acme-mlimit.weldmail.eu';
         delete from domains where full_domain = 'acme-mlimit.weldmail.eu';
         delete from workspace_members where id = 'mbr_mlimit';",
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
        permissions: ["read", "create", "update"]
            .map(|action| format!("accounts:{action}"))
            .to_vec(),
        ..ResolvedPermissions::default()
    };
    let api: Router = weldsuite_mail::router(state, &gate);
    let tenant = tenant.clone();
    Router::new()
        .nest("/api", api)
        .layer(axum::middleware::from_fn(
            move |mut request: axum::extract::Request, next: axum::middleware::Next| {
                let extensions = request.extensions_mut();
                extensions.insert(AuthContext {
                    user_id: OWNER.to_owned(),
                    org_id: Some("org_mlimit".to_owned()),
                    session_id: "sess_mlimit".to_owned(),
                    factor_verification_age: None,
                });
                extensions.insert(Tenant {
                    workspace_id: "ws_mlimit".to_owned(),
                    clerk_org_id: Some("org_mlimit".to_owned()),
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

/// The addresses and the shared mailboxes in the tenant database now.
async fn counts(tenant: &PgPool) -> (i64, i64) {
    sqlx::query_as(
        "select (select count(*) from mail_accounts where deleted_at is null)
              + (select count(*) from mail_groups where deleted_at is null),
                (select count(*) from mail_accounts where deleted_at is null
                   and (is_shared or case when jsonb_typeof(assigned_user_ids) = 'array'
                                          then jsonb_array_length(assigned_user_ids) else 0 end > 1))",
    )
    .fetch_one(tenant)
    .await
    .expect("counts")
}

/// The plan's audience and limits.
async fn set_plan(master: &PgPool, audience: &str, addresses: i64, shared: i64) {
    sqlx::query("update plans set features = $1 where id = 'plan_mlimit'")
        .bind(json!({
            "audience": audience,
            "limits": { "counts": { "mail_accounts": addresses, "shared_mailboxes": shared } },
        }))
        .execute(master)
        .await
        .expect("plan");
}

fn refused(answer: &(StatusCode, Value), count: &str) {
    let (status, body) = answer;
    assert_eq!(*status, StatusCode::FORBIDDEN, "{body}");
    assert_eq!(body["error"]["code"], REFUSED);
    assert_eq!(body["error"]["details"]["count"], count);
}

#[tokio::test]
#[allow(clippy::too_many_lines)] // one mailbox after another, to the limit
async fn a_private_plan_stops_at_its_addresses_and_shared_mailboxes() {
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
        "insert into plans (id, name, slug, price_monthly, price_yearly, currency)
           values ('plan_mlimit', 'Private', 'mlimit', 5, 50, 'EUR');
         insert into workspaces (id, name, slug, clerk_org_id, plan_id)
           values ('ws_mlimit', 'Acme', 'acme-mlimit', 'org_mlimit', 'plan_mlimit');",
    )
    .await;
    run_sql(
        &tenant,
        "insert into workspace_members (id, user_id, role) values ('mbr_mlimit', 'user_mlimit', 'OWNER');
         insert into mail_domains (id, domain_name) values ('mdom_mlimit', 'acme-mlimit.weldmail.eu');",
    )
    .await;
    let app = app(&master, &tenant);
    let (addresses, shared) = counts(&tenant).await;
    let reserve = |address: &str| json!({ "address": address });
    let account = |name: &str, extra: Value| {
        let mut body = json!({ "name": name, "email": format!("{name}@acme-mlimit.weldmail.eu") });
        if let (Some(body), Value::Object(extra)) = (body.as_object_mut(), extra) {
            body.extend(extra);
        }
        body
    };

    // Room for three addresses, one of them shared.
    set_plan(&master, "personal", addresses + 3, shared + 1).await;
    let (status, anna) = call(&app, "POST", "/mail-weldmail/reserve", &reserve("anna")).await;
    assert_eq!(status, StatusCode::CREATED, "{anna}");
    let anna = format!(
        "/mail-accounts/{}",
        anna["data"]["id"].as_str().expect("id")
    );
    // Its maker's, not an unassigned one.
    let (_, row) = call(&app, "GET", &anna, &Value::Null).await;
    assert_eq!(row["data"]["assignedUserIds"], json!([OWNER]));
    let home = account("home", json!({ "isShared": true }));
    let (status, answer) = call(&app, "POST", "/mail-accounts", &home).await;
    assert_eq!(status, StatusCode::CREATED, "{answer}");

    // The second shared mailbox, each way to one.
    refused(
        &call(
            &app,
            "POST",
            "/mail-accounts",
            &account("two", json!({ "isShared": true })),
        )
        .await,
        "shared_mailboxes",
    );
    refused(
        &call(&app, "PATCH", &anna, &json!({ "isShared": true })).await,
        "shared_mailboxes",
    );
    refused(
        &call(
            &app,
            "PATCH",
            &anna,
            &json!({ "assignedUserIds": [OWNER, "user_other"] }),
        )
        .await,
        "shared_mailboxes",
    );
    refused(
        &call(
            &app,
            "PATCH",
            &format!("{anna}/assign-users"),
            &json!({ "isShared": true }),
        )
        .await,
        "shared_mailboxes",
    );

    // Not said, a new mailbox is private here. It is the third address.
    let (status, answer) = call(&app, "POST", "/mail-accounts", &account("bob", json!({}))).await;
    assert_eq!(status, StatusCode::CREATED, "{answer}");
    assert_eq!(counts(&tenant).await, (addresses + 3, shared + 1));

    // The fourth, each way to one.
    let member = anna.trim_start_matches("/mail-accounts/");
    let group = json!({
        "name": "All", "email": "all@acme-mlimit.weldmail.eu", "memberAccountIds": [member],
    });
    refused(
        &call(&app, "POST", "/mail-weldmail/reserve", &reserve("carol")).await,
        "mail_accounts",
    );
    refused(
        &call(&app, "POST", "/mail-accounts", &account("carol", json!({}))).await,
        "mail_accounts",
    );
    refused(
        &call(&app, "POST", "/mail-groups", &group).await,
        "mail_accounts",
    );
    let (_, list) = call(&app, "GET", "/mail-weldmail", &Value::Null).await;
    assert_eq!(list["data"]["limit"], addresses + 3);

    // A smaller plan takes nothing away, and what is there can still change.
    set_plan(&master, "personal", 0, 0).await;
    let (status, answer) = call(&app, "PATCH", &anna, &json!({ "displayName": "Anna" })).await;
    assert_eq!(status, StatusCode::OK, "{answer}");
    assert_eq!(counts(&tenant).await, (addresses + 3, shared + 1));

    // The same numbers on a plan for work refuse nothing.
    set_plan(&master, "business", 0, 0).await;
    for (path, body) in [
        ("/mail-weldmail/reserve", reserve("carol")),
        (
            "/mail-accounts",
            account("dave", json!({ "isShared": true })),
        ),
        ("/mail-groups", group),
    ] {
        let (status, answer) = call(&app, "POST", path, &body).await;
        assert_eq!(status, StatusCode::CREATED, "{path}: {answer}");
    }

    clean(&master, &tenant).await;
}
