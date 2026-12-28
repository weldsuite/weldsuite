//! The public API is held to a plan's counts as the platform is, against the
//! real schema: DNS zones, active workflows and social profiles.
//!
//! Runs when `WELDSUITE_TEST_MASTER_URL` and `WELDSUITE_TEST_TENANT_URL` are
//! set; otherwise returns early. The plan is one for private people, whose
//! counts hold without `COUNTS_ENFORCE`; its limits are 0, so what other
//! tests left doesn't matter. Its rows are named `xcount`.

#![allow(
    clippy::disallowed_methods,
    reason = "test fixtures are written in SQL"
)]

use axum::Router;
use axum::body::{Body, to_bytes};
use axum::extract::Request;
use axum::middleware::Next;
use http::StatusCode;
use serde_json::{Value, json};
use tower::ServiceExt;
use weldsuite_db::{PgPool, Tenant, WorkspaceRestrictions, master_pool};

use crate::ExternalApiState;
use crate::record_chats::tests::{personal_session, state_with};

async fn run_sql(db: &PgPool, sql: &'static str) {
    sqlx::raw_sql(sql).execute(db).await.expect("sql");
}

async fn clean(master: &PgPool, tenant: &PgPool) {
    run_sql(
        master,
        "delete from workspaces where id = 'ws_xcount';
         delete from plans where id = 'plan_xcount';",
    )
    .await;
    run_sql(
        tenant,
        "delete from dns_zones where name = 'xcount.example';
         delete from domains where id = 'dom_xcount';
         delete from workflows where name = 'xcount';
         delete from social_accounts where platform_account_id = 'xcount';",
    )
    .await;
}

/// `/v1` for a workspace key of `ws_xcount`.
fn app(master: &PgPool, tenant: &PgPool) -> Router {
    let state = ExternalApiState {
        master: master.clone(),
        ..state_with(None)
    };
    let mut session = personal_session(None);
    session.workspace_id = "ws_xcount".to_owned();
    let tenant = tenant.clone();
    Router::new()
        .nest("/v1", crate::router::<()>(state, &|_| true))
        .layer(axum::middleware::from_fn(
            move |mut request: Request, next: Next| {
                request.extensions_mut().insert(session.clone());
                request.extensions_mut().insert(Tenant {
                    workspace_id: session.workspace_id.clone(),
                    clerk_org_id: None,
                    db: tenant.clone(),
                    suspended: false,
                    restrictions: WorkspaceRestrictions::default(),
                });
                next.run(request)
            },
        ))
}

async fn call(app: &Router, method: &str, path: &str, body: &Value) -> (StatusCode, Value) {
    let request = Request::builder()
        .method(method)
        .uri(format!("/v1{path}"))
        .header("content-type", "application/json")
        .body(Body::from(body.to_string()))
        .expect("request");
    let response = app.clone().oneshot(request).await.expect("infallible");
    let status = response.status();
    let bytes = to_bytes(response.into_body(), usize::MAX)
        .await
        .expect("body");
    (
        status,
        serde_json::from_slice(&bytes).unwrap_or(Value::Null),
    )
}

#[tokio::test]
async fn a_key_adds_nothing_past_the_plans_counts() {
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
        r#"insert into plans (id, name, slug, price_monthly, price_yearly, currency, features)
             values ('plan_xcount', 'Counts', 'xcount', 5, 50, 'EUR', '{"audience": "personal"}');
           insert into workspaces (id, name, slug, plan_id)
             values ('ws_xcount', 'Acme', 'acme-xcount', 'plan_xcount');"#,
    )
    .await;
    run_sql(
        &tenant,
        "insert into domains (id, name, tld, full_domain)
           values ('dom_xcount', 'xcount', 'example', 'xcount.example');",
    )
    .await;
    let app = app(&master, &tenant);
    let workflow = |status: &str| json!({ "name": "xcount", "status": status });
    let zone = json!({ "domainId": "dom_xcount", "name": "xcount.example" });
    let profile = json!({
        "platform": "linkedin", "platformAccountId": "xcount", "name": "Acme",
        "connectedByUserId": "user_xcount",
    });

    // A plan that states no counts limits none of them.
    let (status, draft) = call(&app, "POST", "/workflows", &workflow("draft")).await;
    assert_eq!(status, StatusCode::CREATED, "{draft}");
    let draft = format!("/workflows/{}", draft["data"]["id"].as_str().expect("id"));
    let adds = [
        ("POST", "/domains/dom_xcount/zones", &zone),
        ("POST", "/social-accounts", &profile),
        ("POST", "/workflows", &workflow("active")),
    ];
    for (method, path, body) in adds {
        let (status, answer) = call(&app, method, path, body).await;
        assert_eq!(status, StatusCode::CREATED, "{path}: {answer}");
    }

    run_sql(
        &master,
        r#"update plans set features = '{"audience": "personal", "limits": {"counts":
             {"dns_zones": 0, "social_profiles": 0, "active_workflows": 0}}}'
           where id = 'plan_xcount'"#,
    )
    .await;
    let switch_on = json!({ "status": "active" });
    for (method, path, body) in adds
        .into_iter()
        .chain([("PATCH", draft.as_str(), &switch_on)])
    {
        let (status, answer) = call(&app, method, path, body).await;
        assert_eq!(status, StatusCode::FORBIDDEN, "{path}: {answer}");
        assert_eq!(answer["error"]["code"], "PLAN_LIMIT_REACHED", "{path}");
    }
    // A draft is no active workflow, and changing one switches nothing on.
    let (status, answer) = call(&app, "POST", "/workflows", &workflow("draft")).await;
    assert_eq!(status, StatusCode::CREATED, "{answer}");
    let (status, answer) = call(&app, "PATCH", &draft, &json!({ "name": "xcount" })).await;
    assert_eq!(status, StatusCode::OK, "{answer}");

    clean(&master, &tenant).await;
}
