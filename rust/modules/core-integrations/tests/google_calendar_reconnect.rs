//! Reconnecting Google Calendar (Settings → Integrations): a disconnect,
//! then a connect of the same Google account, carries the earlier
//! connection's "Google Calendar" calendar and event mappings over to the
//! new connection, so its first sync doesn't import every event a second
//! time into a second calendar, and an edit of an older event updates the
//! Google event instead of creating another one. An Outlook connection goes
//! the same way.
//!
//! Runs on the real tenant schema (built from the journaled migrations by
//! `scripts/rust-test-db.ts`) when `WELDSUITE_TEST_TENANT_URL` is set, on
//! copies of the tables in a throwaway schema, and returns early otherwise.

#![allow(
    clippy::disallowed_methods,
    reason = "test fixtures are written in SQL"
)]

use std::collections::HashMap;
use std::str::FromStr;
use std::sync::{Arc, Mutex};

use axum::Router;
use axum::body::{Body, to_bytes};
use http::{Request, StatusCode};
use serde_json::{Value, json};
use sqlx::postgres::{PgConnectOptions, PgPoolOptions};
use tower::ServiceExt;
use weldsuite_auth::AuthContext;
use weldsuite_core_integrations::IntegrationsState;
use weldsuite_db::{PgPool, Tenant, WorkspaceRestrictions};
use weldsuite_events::{EntityEventPublisher, TaskTracker};
use weldsuite_permissions::{
    MemberRow, PermissionGate, PermissionQueries, Permissions, ResolvedPermissions,
};
use weldsuite_ports::{
    BoxFuture, DynCache, DynOutboundHttp, HttpRequest, HttpResponse, MemoryCache, OutboundHttp,
    PortError,
};

const WORKSPACE: &str = "ws_gcal_reconnect_test";
const ORG: &str = "org_gcal_reconnect";
const USER: &str = "user_ada";
const TABLES: [&str; 5] = [
    "calendars",
    "calendar_events",
    "integration_connections",
    "integration_entity_mappings",
    "integration_field_mappings",
];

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

/// Google: the token exchange, the watch channel, the account (`userinfo`)
/// and stopping the channel.
struct Google {
    account: String,
    calls: Mutex<Vec<String>>,
    /// The bodies of Graph's subscriptions.
    subscriptions: Mutex<Vec<Value>>,
}

impl DynOutboundHttp for Google {
    fn send(&self, request: HttpRequest) -> BoxFuture<'_, Result<HttpResponse, PortError>> {
        Box::pin(async move {
            self.calls
                .lock()
                .expect("calls")
                .push(format!("{} {}", request.method, request.url));
            let answer = match (request.method.as_str(), request.url.as_str()) {
                (
                    "POST",
                    "https://oauth2.googleapis.com/token"
                    | "https://login.microsoftonline.com/common/oauth2/v2.0/token",
                ) => json!({
                    "access_token": "access",
                    "refresh_token": "refresh",
                    "expires_in": 3600,
                    "token_type": "Bearer",
                }),
                (
                    "POST",
                    "https://www.googleapis.com/calendar/v3/calendars/primary/events/watch",
                ) => {
                    json!({ "id": "channel", "resourceId": "resource", "expiration": "1893456000000" })
                }
                ("GET", "https://www.googleapis.com/oauth2/v2/userinfo") => {
                    json!({ "id": self.account, "email": "ada@example.test" })
                }
                ("POST", "https://www.googleapis.com/calendar/v3/channels/stop")
                | ("DELETE", "https://graph.microsoft.com/v1.0/subscriptions/sub_1") => {
                    return Ok(HttpResponse::new(204, Vec::new()));
                }
                ("GET", "https://graph.microsoft.com/v1.0/me?$select=id") => {
                    json!({ "id": self.account })
                }
                ("POST", "https://graph.microsoft.com/v1.0/subscriptions") => {
                    let body: Value = serde_json::from_slice(&request.body.unwrap_or_default())
                        .expect("subscription");
                    self.subscriptions.lock().expect("calls").push(body);
                    json!({ "id": "sub_1" })
                }
                _ => return Ok(HttpResponse::new(599, b"{}".to_vec())),
            };
            Ok(HttpResponse::new(200, answer.to_string().into_bytes()))
        })
    }
}

/// The integration routes as the server serves them, for an admin of `tenant`.
fn app(tenant: PgPool, cache: Arc<dyn DynCache>, google: Arc<Google>) -> Router {
    let env: HashMap<String, String> = [
        ("GOOGLE_CALENDAR_CLIENT_ID", "client"),
        ("GOOGLE_CALENDAR_CLIENT_SECRET", "secret"),
        ("MICROSOFT_CLIENT_ID", "client"),
        ("MICROSOFT_CLIENT_SECRET", "secret"),
        ("APP_API_PUBLIC_URL", "https://api.weldsuite.test"),
    ]
    .iter()
    .map(|(k, v)| ((*k).to_owned(), (*v).to_owned()))
    .collect();
    let state = IntegrationsState {
        events: EntityEventPublisher::new(None, TaskTracker::new()),
        cache: Some(cache),
        master: None,
        http: Some(OutboundHttp(google as Arc<dyn DynOutboundHttp>)),
        tenants: None,
        env: Arc::new(env),
        webhooks: None,
        storage: None,
    };
    let gate = Arc::new(PermissionGate::new(|_| Ok(NoQueries)));
    let resolved = ResolvedPermissions {
        permissions: [
            "integrations:create",
            "integrations:read",
            "integrations:update",
            "integrations:delete",
        ]
        .iter()
        .map(|p| (*p).to_owned())
        .collect(),
        ..ResolvedPermissions::default()
    };
    weldsuite_core_integrations::router(state, &gate).layer(axum::middleware::from_fn(
        move |mut request: axum::extract::Request, next: axum::middleware::Next| {
            let auth = AuthContext {
                user_id: USER.to_owned(),
                org_id: Some(ORG.to_owned()),
                session_id: "sess_1".to_owned(),
                factor_verification_age: None,
            };
            let tenant = Tenant {
                workspace_id: WORKSPACE.to_owned(),
                clerk_org_id: Some(ORG.to_owned()),
                db: tenant.clone(),
                suspended: false,
                restrictions: WorkspaceRestrictions::default(),
            };
            let permissions = Permissions::new(resolved.clone(), None, false, USER.to_owned());
            request.extensions_mut().insert(auth);
            request.extensions_mut().insert(tenant);
            request.extensions_mut().insert(permissions);
            next.run(request)
        },
    ))
}

async fn call(app: &Router, method: &str, uri: &str, body: Option<Value>) -> (StatusCode, Value) {
    let mut request = Request::builder().method(method).uri(uri);
    if body.is_some() {
        request = request.header("content-type", "application/json");
    }
    let request = request
        .body(body.map_or_else(Body::empty, |b| Body::from(b.to_string())))
        .expect("request");
    let response = app.clone().oneshot(request).await.expect("response");
    let status = response.status();
    let bytes = to_bytes(response.into_body(), usize::MAX)
        .await
        .expect("body");
    (
        status,
        serde_json::from_slice(&bytes).unwrap_or(Value::Null),
    )
}

/// The authorize step's state, then Google's redirect back with a code:
/// the new connection's id.
async fn connect(app: &Router, cache: &Arc<dyn DynCache>, state: &str) -> String {
    connect_to(app, cache, state, "google_calendar").await
}

async fn connect_to(
    app: &Router,
    cache: &Arc<dyn DynCache>,
    state: &str,
    provider: &str,
) -> String {
    let stored = json!({ "orgId": ORG, "provider": provider, "userId": USER });
    cache
        .put_boxed(&format!("oauth_state:{state}"), &stored.to_string(), None)
        .await
        .expect("oauth state");
    let (status, body) = call(
        app,
        "POST",
        &format!("/integrations/connections/{provider}/callback"),
        Some(json!({
            "code": format!("code-{state}"),
            "state": state,
            "redirectUri": "https://app.weldsuite.test/settings/integrations/google_calendar/callback",
        })),
    )
    .await;
    assert_eq!(status, StatusCode::CREATED, "connect: {body}");
    body["data"]["id"]
        .as_str()
        .expect("connection id")
        .to_owned()
}

/// A pool on fresh copies of [`TABLES`], and the schema to drop afterwards.
async fn scoped_db(url: &str) -> (PgPool, PgPool, String) {
    let admin = PgPoolOptions::new()
        .max_connections(1)
        .connect(url)
        .await
        .expect("tenant database");
    let schema = format!(
        "gcal_reconnect_{}",
        weldsuite_kit::random_string(10, "abcdefghijklmnopqrstuvwxyz")
    );
    sqlx::query(sqlx::AssertSqlSafe(format!("create schema {schema}")))
        .execute(&admin)
        .await
        .expect("schema");
    for table in TABLES {
        sqlx::query(sqlx::AssertSqlSafe(format!(
            "create table {schema}.{table} (like public.{table} including all)"
        )))
        .execute(&admin)
        .await
        .expect("table");
    }
    let options = PgConnectOptions::from_str(url)
        .expect("url")
        .options([("search_path", format!("{schema},public"))]);
    let db = PgPoolOptions::new()
        .max_connections(2)
        .connect_with(options)
        .await
        .expect("scoped pool");
    (admin, db, schema)
}

async fn drop_schema(admin: &PgPool, schema: &str) {
    sqlx::query(sqlx::AssertSqlSafe(format!("drop schema {schema} cascade")))
        .execute(admin)
        .await
        .expect("drop schema");
}

async fn seed(db: &PgPool, statements: &[&str]) {
    for statement in statements {
        sqlx::query(sqlx::AssertSqlSafe((*statement).to_owned()))
            .execute(db)
            .await
            .unwrap_or_else(|error| panic!("seed failed: {error}\n{statement}"));
    }
}

/// `(settings.googleCalendarId, external_account_id)` of a connection.
async fn connection(db: &PgPool, id: &str) -> (Option<String>, Option<String>) {
    sqlx::query_as(
        "select settings->>'googleCalendarId', external_account_id \
         from integration_connections where id = $1",
    )
    .bind(id)
    .fetch_one(db)
    .await
    .expect("connection")
}

/// `(external_entity_id, internal_entity_id, sync_checksum)` of a
/// connection's mappings.
async fn mappings(db: &PgPool, connection_id: &str) -> Vec<(String, String, Option<String>)> {
    sqlx::query_as(
        "select external_entity_id, internal_entity_id, sync_checksum \
         from integration_entity_mappings where connection_id = $1 \
         order by external_entity_id",
    )
    .bind(connection_id)
    .fetch_all(db)
    .await
    .expect("mappings")
}

async fn calendar_count(db: &PgPool) -> i64 {
    sqlx::query_scalar("select count(*) from calendars where deleted_at is null")
        .fetch_one(db)
        .await
        .expect("calendars")
}

#[tokio::test]
async fn a_reconnect_keeps_the_calendar_and_the_event_mappings() {
    let Ok(url) = std::env::var("WELDSUITE_TEST_TENANT_URL") else {
        eprintln!("WELDSUITE_TEST_TENANT_URL not set; skipping");
        return;
    };
    let (admin, db, schema) = scoped_db(&url).await;
    let cache: Arc<dyn DynCache> = Arc::new(MemoryCache::new());
    let google = Arc::new(Google {
        account: "google-ada".to_owned(),
        calls: Mutex::default(),
        subscriptions: Mutex::default(),
    });
    let app = app(db.clone(), Arc::clone(&cache), google);

    let first = connect(&app, &cache, "state-1").await;
    let (calendar, account) = connection(&db, &first).await;
    let calendar = calendar.expect("the connection has a calendar");
    // What the first sync left: an imported event and its mapping.
    seed(
        &db,
        &[
            &format!(
                "insert into calendar_events (id, title, type, start_time, status, calendar_id, organizer_id) \
                 values ('evt_planning', 'Planning', 'event', '2030-03-01 10:00:00', 'confirmed', '{calendar}', '{USER}')"
            ),
            &format!(
                "insert into integration_entity_mappings (id, connection_id, external_entity_type, \
                   external_entity_id, internal_entity_type, internal_entity_id, sync_checksum) \
                 values ('iem_planning', '{first}', 'calendar_event', 'gev_planning', 'calendar_event', \
                   'evt_planning', 'checksum-planning')"
            ),
        ],
    )
    .await;

    let (status, body) = call(
        &app,
        "DELETE",
        &format!("/integrations/connections/{first}"),
        None,
    )
    .await;
    let second = connect(&app, &cache, "state-2").await;

    let reconnected = connection(&db, &second).await;
    let carried = mappings(&db, &second).await;
    let calendars = calendar_count(&db).await;
    drop_schema(&admin, &schema).await;

    assert_eq!(status, StatusCode::NO_CONTENT, "disconnect: {body}");
    assert_ne!(first, second);
    assert_eq!(calendars, 1, "no second \"Google Calendar\" calendar");
    assert_eq!(
        carried,
        vec![(
            "gev_planning".to_owned(),
            "evt_planning".to_owned(),
            Some("checksum-planning".to_owned()),
        )],
        "the new connection knows the event it already has"
    );
    assert_eq!(
        reconnected,
        (Some(calendar), Some("google-ada".to_owned())),
        "the reconnect syncs into the calendar it had"
    );
    assert_eq!(account.as_deref(), Some("google-ada"));
}

#[tokio::test]
async fn only_an_earlier_connection_of_the_same_user_and_account_is_carried_over() {
    let Ok(url) = std::env::var("WELDSUITE_TEST_TENANT_URL") else {
        eprintln!("WELDSUITE_TEST_TENANT_URL not set; skipping");
        return;
    };
    let (admin, db, schema) = scoped_db(&url).await;
    seed(
        &db,
        &[
            // Ada's connection from before the account was recorded.
            "insert into calendars (id, name, owner_id) values ('cal_old', 'Google Calendar', 'user_ada')",
            "insert into integration_connections (id, provider, name, status, direction, settings, \
               connected_by, created_at, deleted_at) \
             values ('intc_old', 'google_calendar', 'Google Calendar', 'inactive', 'bidirectional', \
               '{\"googleCalendarId\":\"cal_old\"}'::jsonb, 'user_ada', '2026-01-01 09:00:00', \
               '2026-02-01 09:00:00')",
            "insert into integration_entity_mappings (id, connection_id, external_entity_type, \
               external_entity_id, internal_entity_type, internal_entity_id, sync_checksum) \
             values ('iem_old', 'intc_old', 'calendar_event', 'gev_old', 'calendar_event', \
               'evt_old', 'checksum-old')",
            // A newer one of Ada's, for another Google account.
            "insert into calendars (id, name, owner_id) values ('cal_work', 'Google Calendar', 'user_ada')",
            "insert into integration_connections (id, provider, name, status, direction, settings, \
               external_account_id, connected_by, created_at, deleted_at) \
             values ('intc_work', 'google_calendar', 'Google Calendar', 'inactive', 'bidirectional', \
               '{\"googleCalendarId\":\"cal_work\"}'::jsonb, 'google-ada-work', 'user_ada', \
               '2026-03-01 09:00:00', '2026-04-01 09:00:00')",
            "insert into integration_entity_mappings (id, connection_id, external_entity_type, \
               external_entity_id, internal_entity_type, internal_entity_id) \
             values ('iem_work', 'intc_work', 'calendar_event', 'gev_work', 'calendar_event', 'evt_work')",
            // Bob's live connection of the same Google account.
            "insert into calendars (id, name, owner_id) values ('cal_bob', 'Google Calendar', 'user_bob')",
            "insert into integration_connections (id, provider, name, status, direction, settings, \
               external_account_id, connected_by, created_at) \
             values ('intc_bob', 'google_calendar', 'Google Calendar', 'active', 'bidirectional', \
               '{\"googleCalendarId\":\"cal_bob\"}'::jsonb, 'google-ada', 'user_bob', \
               '2026-05-01 09:00:00')",
            "insert into integration_entity_mappings (id, connection_id, external_entity_type, \
               external_entity_id, internal_entity_type, internal_entity_id) \
             values ('iem_bob', 'intc_bob', 'calendar_event', 'gev_bob', 'calendar_event', 'evt_bob')",
        ],
    )
    .await;
    let cache: Arc<dyn DynCache> = Arc::new(MemoryCache::new());
    let google = Arc::new(Google {
        account: "google-ada".to_owned(),
        calls: Mutex::default(),
        subscriptions: Mutex::default(),
    });
    let app = app(db.clone(), Arc::clone(&cache), google);

    let id = connect(&app, &cache, "state-1").await;
    let reconnected = connection(&db, &id).await;
    let carried = mappings(&db, &id).await;
    let calendars = calendar_count(&db).await;
    drop_schema(&admin, &schema).await;

    assert_eq!(
        reconnected,
        (Some("cal_old".to_owned()), Some("google-ada".to_owned()))
    );
    assert_eq!(
        carried,
        vec![(
            "gev_old".to_owned(),
            "evt_old".to_owned(),
            Some("checksum-old".to_owned()),
        )]
    );
    assert_eq!(calendars, 3);
}

#[tokio::test]
async fn outlook_connects_renews_and_reconnects() {
    let Ok(url) = std::env::var("WELDSUITE_TEST_TENANT_URL") else {
        eprintln!("WELDSUITE_TEST_TENANT_URL not set; skipping");
        return;
    };
    let (admin, db, schema) = scoped_db(&url).await;
    let cache: Arc<dyn DynCache> = Arc::new(MemoryCache::new());
    let graph = Arc::new(Google {
        account: "ms-ada".to_owned(),
        calls: Mutex::default(),
        subscriptions: Mutex::default(),
    });
    let app = app(db.clone(), Arc::clone(&cache), Arc::clone(&graph));
    let stored = async |id: &str| -> (Option<String>, Option<String>, String, String) {
        sqlx::query_as(
            "select settings->>'microsoftCalendarId', external_account_id, name, webhook_secret \
             from integration_connections where id = $1",
        )
        .bind(id)
        .fetch_one(&db)
        .await
        .expect("connection")
    };

    let first = connect_to(&app, &cache, "state-1", "microsoft_calendar").await;
    let connected = stored(&first).await;
    let (renewal, body) = call(
        &app,
        "POST",
        &format!("/integrations/connections/{first}/renew-watch"),
        None,
    )
    .await;
    let renewed = stored(&first).await;
    let (disconnect, _) = call(
        &app,
        "DELETE",
        &format!("/integrations/connections/{first}"),
        None,
    )
    .await;
    let second = connect_to(&app, &cache, "state-2", "microsoft_calendar").await;
    let reconnected = stored(&second).await;
    let calendars = calendar_count(&db).await;
    drop_schema(&admin, &schema).await;

    assert_eq!(renewal, StatusCode::OK, "renew: {body}");
    assert_eq!(disconnect, StatusCode::NO_CONTENT);
    assert_eq!(connected.1.as_deref(), Some("ms-ada"));
    assert_eq!(connected.2, "Outlook Calendar");
    assert!(connected.0.is_some());
    assert_eq!(reconnected.0, connected.0, "the calendar it had");
    assert_eq!(calendars, 1);
    let subscriptions = graph.subscriptions.lock().expect("subscriptions").clone();
    assert_eq!(subscriptions.len(), 3);
    assert_eq!(
        subscriptions[0]["notificationUrl"],
        json!(format!(
            "https://api.weldsuite.test/webhook/msgraph/{first}"
        ))
    );
    assert_eq!(
        subscriptions[1]["notificationUrl"],
        subscriptions[0]["notificationUrl"]
    );
    let secret: Value = serde_json::from_str(&renewed.3).expect("secret");
    assert_eq!(secret["token"], subscriptions[1]["clientState"]);
    assert!(secret["expiration"].is_i64());
    let calls = graph.calls.lock().expect("calls").clone();
    let ended = "DELETE https://graph.microsoft.com/v1.0/subscriptions/sub_1";
    assert_eq!(
        calls.iter().filter(|call| *call == ended).count(),
        2,
        "{calls:?}"
    );
}
