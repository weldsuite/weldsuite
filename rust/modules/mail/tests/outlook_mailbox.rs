//! Connecting a mailbox at Outlook, through the mail router: the sign-in
//! belongs to who started it and is good once, the mailbox opens for that
//! person alone, a second sign-in connects the same mailbox again, and
//! Microsoft's notifications are only taken with the subscription's secret.
//!
//! Needs `WELDSUITE_TEST_TENANT_URL` (`scripts/rust-test-db.ts`); skipped
//! without it.

#![allow(
    clippy::disallowed_methods,
    clippy::too_many_lines,
    reason = "test fixtures are written in SQL; one scenario read top to bottom"
)]

use std::collections::HashMap;
use std::sync::Arc;

use axum::Router;
use axum::body::Body;
use http::{Request, StatusCode};
use serde_json::{Value, json};
use tower::ServiceExt;
use weldsuite_auth::AuthContext;
use weldsuite_db::{
    Keyring, PgPool, Tenant, TenantPermissionQueries, WorkspaceRestrictions, master_pool,
};
use weldsuite_events::{EntityEventPublisher, TaskTracker};
use weldsuite_kit::ApiError;
use weldsuite_mail::MailState;
use weldsuite_mail_domain::outbound::OutboundBindings;
use weldsuite_mail_outlook::Outlook;
use weldsuite_permissions::{PermissionGate, Permissions, ResolvedPermissions};
use weldsuite_ports::{
    BoxFuture, DynEventBus, DynOutboundHttp, HttpRequest, HttpResponse, MemoryCache, OutboundHttp,
    PortError, RecordingEventBus,
};

const ANN: &str = "user_moutlook_ann";
const BOB: &str = "user_moutlook_bob";
const CALLBACK: &str = "https://app.example/settings/integrations/outlook-mail/callback";

/// Microsoft, for Ann's account.
struct Microsoft;

impl DynOutboundHttp for Microsoft {
    fn send(&self, request: HttpRequest) -> BoxFuture<'_, Result<HttpResponse, PortError>> {
        Box::pin(async move {
            let body = if request
                .url
                .starts_with("https://login.microsoftonline.com/")
            {
                json!({ "access_token": "a", "refresh_token": "r", "expires_in": 3600 })
            } else if request.url.contains("/me?") {
                json!({ "id": "ms-ann", "mail": "Ann@Moutlook.example", "displayName": "Ann" })
            } else {
                json!({ "id": "inbox" })
            };
            Ok(HttpResponse::new(200, body.to_string().into_bytes()))
        })
    }
}

fn app(db: &PgPool, bus: &Arc<RecordingEventBus>) -> Router {
    let tenants = db.clone();
    let state = MailState {
        events: EntityEventPublisher::new(
            Some(Arc::clone(bus) as Arc<dyn DynEventBus>),
            TaskTracker::new(),
        ),
        master: None,
        cache: Some(Arc::new(MemoryCache::new())),
        outbound: OutboundBindings::default(),
        files: None,
        jobs: None,
        system_mail: None,
        http: None,
        doh: None,
        domains: None,
        workspace_tenants: Some(Arc::new(move |_| {
            let db = tenants.clone();
            Box::pin(async move { Ok((db, false)) })
        })),
        ai: None,
        outlook: Some(Arc::new(Outlook {
            http: OutboundHttp(Arc::new(Microsoft)),
            client_id: "app".to_owned(),
            client_secret: "secret".to_owned(),
            keyring: Keyring {
                v2: Some("5a".repeat(32)),
                ..Keyring::default()
            },
            public_url: None,
        })),
        env: Arc::new(HashMap::new()),
    };
    // The permissions are in the request, so the gate never asks.
    let gate = Arc::new(PermissionGate::new(|_| {
        Err::<TenantPermissionQueries, _>(ApiError::internal())
    }));
    let public: Router = weldsuite_mail::outlook_webhook_router(state.clone());
    let api: Router = weldsuite_mail::router(state, &gate);
    let db = db.clone();
    let signed_in = move |mut request: axum::extract::Request, next: axum::middleware::Next| {
        let user = request.headers()["x-user"]
            .to_str()
            .expect("a user")
            .to_owned();
        let extensions = request.extensions_mut();
        extensions.insert(AuthContext {
            user_id: user.clone(),
            org_id: Some("org_moutlook".to_owned()),
            session_id: "sess_moutlook".to_owned(),
            factor_verification_age: None,
        });
        extensions.insert(Tenant {
            workspace_id: "ws_moutlook".to_owned(),
            clerk_org_id: Some("org_moutlook".to_owned()),
            db: db.clone(),
            suspended: false,
            restrictions: WorkspaceRestrictions::default(),
        });
        let resolved = ResolvedPermissions {
            permissions: ["read", "create", "update", "delete"]
                .map(|action| format!("accounts:{action}"))
                .to_vec(),
            ..ResolvedPermissions::default()
        };
        extensions.insert(Permissions::new(resolved, None, false, user));
        next.run(request)
    };
    Router::new()
        .nest("/api", api)
        .layer(axum::middleware::from_fn(signed_in))
        .merge(public)
}

async fn call(
    app: &Router,
    user: &str,
    method: &str,
    path: &str,
    body: &Value,
) -> (StatusCode, Value) {
    let request = Request::builder()
        .method(method)
        .uri(path)
        .header("content-type", "application/json")
        .header("x-user", user)
        .body(Body::from(body.to_string()))
        .expect("request");
    let response = app.clone().oneshot(request).await.expect("infallible");
    let status = response.status();
    let bytes = axum::body::to_bytes(response.into_body(), usize::MAX)
        .await
        .expect("body");
    let text = String::from_utf8_lossy(&bytes).into_owned();
    (
        status,
        serde_json::from_slice(&bytes).unwrap_or(Value::String(text)),
    )
}

/// Starts a sign-in as `user` and returns its state.
async fn start(app: &Router, user: &str) -> String {
    let (status, body) = call(
        app,
        user,
        "POST",
        "/api/mail-accounts/outlook/authorize",
        &json!({ "redirectUri": CALLBACK }),
    )
    .await;
    assert_eq!(status, StatusCode::OK, "{body}");
    let url = body["data"]["authorizeUrl"].as_str().expect("a URL");
    assert!(
        url.starts_with("https://login.microsoftonline.com/"),
        "{url}"
    );
    url.split('&')
        .find_map(|pair| pair.strip_prefix("state="))
        .expect("a state")
        .to_owned()
}

async fn finish(app: &Router, user: &str, state: &str) -> (StatusCode, Value) {
    call(
        app,
        user,
        "POST",
        "/api/mail-accounts/outlook/callback",
        &json!({ "code": "code", "state": state }),
    )
    .await
}

/// The reads asked for since the last call.
fn reads(bus: &RecordingEventBus) -> Vec<Value> {
    let reads = bus
        .payloads()
        .into_iter()
        .filter_map(|payload| payload.get("outlook").cloned())
        .collect();
    bus.clear();
    reads
}

#[tokio::test]
async fn a_mailbox_is_connected_at_outlook() {
    let Ok(url) = std::env::var("WELDSUITE_TEST_TENANT_URL") else {
        eprintln!("skipped: WELDSUITE_TEST_TENANT_URL is not set");
        return;
    };
    let db = master_pool(&url, 1).expect("the test database");
    sqlx::raw_sql(
        "delete from mail_labels where account_id in
             (select id from mail_accounts where email = 'ann@moutlook.example');
         delete from mail_accounts where email = 'ann@moutlook.example';",
    )
    .execute(&db)
    .await
    .expect("clean");
    let bus = Arc::new(RecordingEventBus::new());
    let app = app(&db, &bus);

    // Someone else can't finish Ann's sign-in, and hers is good once.
    let state = start(&app, ANN).await;
    let (status, _) = finish(&app, BOB, &state).await;
    assert_eq!(status, StatusCode::BAD_REQUEST);
    let (status, body) = finish(&app, ANN, &state).await;
    assert_eq!(status, StatusCode::CREATED, "{body}");
    assert_eq!(body["data"]["email"], "ann@moutlook.example");
    let id = body["data"]["id"].as_str().expect("an id").to_owned();
    let (status, _) = finish(&app, ANN, &state).await;
    assert_eq!(status, StatusCode::BAD_REQUEST);

    let row: Value = sqlx::query_scalar("select to_jsonb(a) from mail_accounts a where id = $1")
        .bind(&id)
        .fetch_one(&db)
        .await
        .expect("the mailbox");
    assert_eq!(row["provider"], "outlook");
    assert_eq!(row["is_shared"], json!(false));
    assert_eq!(row["assigned_user_ids"], json!([ANN]));
    for token in ["access_token", "refresh_token"] {
        let sealed = row[token].as_str().expect("a token");
        assert!(sealed.len() > 20, "{token} is sealed");
    }
    assert_eq!(
        reads(&bus),
        [json!({ "workspaceId": "ws_moutlook", "accountId": id })]
    );

    // The answer to the app holds no secret of the connection.
    let path = format!("/api/mail-accounts/{id}");
    let (status, body) = call(&app, ANN, "GET", &path, &json!({})).await;
    assert_eq!(status, StatusCode::OK);
    for field in ["accessToken", "refreshToken", "providerConfig"] {
        assert!(
            body["data"].get(field).is_none_or(Value::is_null),
            "the answer has {field}"
        );
    }

    // Its address is the Microsoft account's.
    let (status, _) = call(
        &app,
        ANN,
        "PATCH",
        &path,
        &json!({ "email": "other@moutlook.example" }),
    )
    .await;
    assert_eq!(status, StatusCode::CONFLICT);

    // Ann connects the same mailbox again; Bob, who has no say in it, can't.
    let state = start(&app, ANN).await;
    let (status, body) = finish(&app, ANN, &state).await;
    assert_eq!(status, StatusCode::OK, "{body}");
    assert_eq!(body["data"]["id"], json!(id));
    let state = start(&app, BOB).await;
    let (status, _) = finish(&app, BOB, &state).await;
    assert_eq!(status, StatusCode::CONFLICT);

    // Microsoft checks the address, then reports mail with the secret of the
    // subscription; anything else is refused.
    sqlx::query(
        "update mail_accounts set provider_config = provider_config || '{\"clientState\":\"s3cret\"}' where id = $1",
    )
    .bind(&id)
    .execute(&db)
    .await
    .expect("subscribed");
    bus.clear();
    let hook = format!("/webhook/outlook-mail/ws_moutlook/{id}");
    let check = format!("{hook}?validationToken=abc%20123");
    let (status, body) = call(&app, "", "POST", &check, &json!({})).await;
    assert_eq!((status, body), (StatusCode::OK, json!("abc 123")));
    let told = |secret: &str| json!({ "value": [{ "clientState": secret }] });
    let (status, _) = call(&app, "", "POST", &hook, &told("wrong!")).await;
    assert_eq!(status, StatusCode::UNAUTHORIZED);
    assert_eq!(reads(&bus), [] as [Value; 0]);
    let (status, _) = call(&app, "", "POST", &hook, &told("s3cret")).await;
    assert_eq!(status, StatusCode::ACCEPTED);
    assert_eq!(reads(&bus).len(), 1);

    // Deleted: the tokens go, and Microsoft's reports with them.
    let (status, _) = call(&app, ANN, "DELETE", &path, &json!({})).await;
    assert_eq!(status, StatusCode::NO_CONTENT);
    let kept: Option<String> =
        sqlx::query_scalar("select refresh_token from mail_accounts where id = $1")
            .bind(&id)
            .fetch_one(&db)
            .await
            .expect("the row");
    assert_eq!(kept, None);
    let (status, _) = call(&app, "", "POST", &hook, &told("s3cret")).await;
    assert_eq!(status, StatusCode::NOT_FOUND);
}
