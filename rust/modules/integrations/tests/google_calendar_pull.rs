//! The Google Calendar pull (`integrations.crm-sync` for a `google_calendar`
//! connection) on events the connection already has: an event pushed to
//! Google from another WeldSuite calendar comes back on the next pull, and
//! must stay in its own calendar with its own organizer, while an event new
//! to WeldSuite lands in the connection's "Google Calendar" calendar.
//!
//! Runs when `WELDSUITE_TEST_TENANT_URL` is set (`scripts/rust-test-db.ts`),
//! on copies of the tables in a throwaway schema.

#![allow(
    clippy::disallowed_methods,
    reason = "test fixtures are written in SQL"
)]

use std::collections::HashMap;
use std::str::FromStr;
use std::sync::{Arc, Mutex};

use serde_json::{Value, json};
use sqlx::postgres::{PgConnectOptions, PgPoolOptions};
use weldsuite_db::{PgPool, Tenant, WorkspaceRestrictions};
use weldsuite_integrations::crm::CrmDeps;
use weldsuite_integrations::crm::job::CrmSyncJob;
use weldsuite_ports::{
    BoxFuture, DynOutboundHttp, HttpRequest, HttpResponse, Job, JobContext, JobError, OutboundHttp,
    PortError, StepFn, StepRetry,
};

const TABLES: [&str; 6] = [
    "calendar_events",
    "integration_connections",
    "integration_entity_mappings",
    "integration_field_mappings",
    "integration_sync_conflicts",
    "sync_logs",
];

/// Google's primary calendar, answering one page of events.
struct Google {
    events: Value,
    calls: Mutex<Vec<String>>,
}

impl DynOutboundHttp for Google {
    fn send(&self, request: HttpRequest) -> BoxFuture<'_, Result<HttpResponse, PortError>> {
        Box::pin(async move {
            self.calls
                .lock()
                .expect("calls")
                .push(format!("{} {}", request.method, request.url));
            let events = "https://www.googleapis.com/calendar/v3/calendars/primary/events?";
            if request.method == "GET" && request.url.starts_with(events) {
                let body = json!({ "items": self.events }).to_string();
                return Ok(HttpResponse::new(200, body.into_bytes()));
            }
            Ok(HttpResponse::new(599, b"{}".to_vec()))
        })
    }
}

/// Runs each step once.
struct OnceSteps;

impl JobContext for OnceSteps {
    fn key(&self) -> &'static str {
        "google-calendar-pull"
    }

    fn run_step<'s>(
        &'s self,
        _name: &'s str,
        _retry: StepRetry,
        step: &'s StepFn<'s>,
    ) -> BoxFuture<'s, Result<Value, JobError>> {
        step()
    }
}

/// A pool on fresh copies of [`TABLES`], and the schema to drop afterwards.
async fn scoped_db(url: &str) -> (PgPool, PgPool, String) {
    let admin = PgPoolOptions::new()
        .max_connections(1)
        .connect(url)
        .await
        .expect("tenant database");
    let schema = format!(
        "gcal_pull_{}",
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

async fn run_sync(db: &PgPool, google: Arc<Google>) -> Result<(), JobError> {
    let tenant_db = db.clone();
    let deps = CrmDeps {
        tenants: Arc::new(move |reference: String| {
            let db = tenant_db.clone();
            Box::pin(async move {
                Ok(Tenant {
                    workspace_id: reference.clone(),
                    clerk_org_id: Some(reference),
                    db,
                    suspended: false,
                    restrictions: WorkspaceRestrictions::default(),
                })
            })
        }),
        http: Some(OutboundHttp(google as Arc<dyn DynOutboundHttp>)),
        env: Arc::new(HashMap::new()),
        realtime: None,
        events: None,
        cache: None,
    };
    let payload = json!({
        "workspaceId": "org_gcal",
        "connectionId": "intc_gcal",
        "provider": "google_calendar",
        "syncType": "full",
    });
    CrmSyncJob { deps }.run(&OnceSteps, payload).await
}

/// `(calendar_id, organizer_id, type, title)` of every event, by title.
async fn events(db: &PgPool) -> Vec<(String, String, String, String)> {
    sqlx::query_as(
        "select calendar_id, organizer_id, type, title from calendar_events \
         where deleted_at is null order by title",
    )
    .fetch_all(db)
    .await
    .expect("events")
}

#[tokio::test]
async fn a_pushed_event_stays_in_its_own_calendar() {
    let Ok(url) = std::env::var("WELDSUITE_TEST_TENANT_URL") else {
        eprintln!("WELDSUITE_TEST_TENANT_URL not set; skipping");
        return;
    };
    let (admin, db, schema) = scoped_db(&url).await;

    for statement in [
        // The connection and its "Google Calendar" calendar (`cal_google`).
        "insert into integration_connections (id, provider, name, status, direction, oauth_tokens, \
           sync_settings, settings, connected_by) \
         values ('intc_gcal', 'google_calendar', 'Google Calendar', 'active', 'bidirectional', \
           '{\"accessToken\":\"token\"}'::jsonb, '{\"syncCalendarEvents\":true}'::jsonb, \
           '{\"googleCalendarId\":\"cal_google\"}'::jsonb, 'user_ada')",
        // Bob's meeting in his work calendar, pushed to Ada's Google calendar
        // (the push wrote the mapping), then renamed in Google.
        "insert into calendar_events (id, title, type, start_time, end_time, status, calendar_id, \
           organizer_id) \
         values ('evt_pushed', 'Draft', 'meeting', '2030-03-01 10:00:00', '2030-03-01 11:00:00', \
           'confirmed', 'cal_work', 'user_bob')",
        "insert into integration_entity_mappings (id, connection_id, external_entity_type, \
           external_entity_id, internal_entity_type, internal_entity_id, sync_checksum) \
         values ('iem_pushed', 'intc_gcal', 'calendar_event', 'gev_pushed', 'calendar_event', \
           'evt_pushed', 'checksum-of-the-push')",
    ] {
        sqlx::query(statement).execute(&db).await.expect("seed");
    }

    let google = Arc::new(Google {
        events: json!([
            {
                "id": "gev_pushed",
                "summary": "Board meeting",
                "start": { "dateTime": "2030-03-01T10:00:00Z" },
                "end": { "dateTime": "2030-03-01T11:30:00Z" },
                "updated": "2030-02-20T08:00:00.000Z",
            },
            {
                "id": "gev_new",
                "summary": "Lunch",
                "start": { "dateTime": "2030-03-02T12:00:00Z" },
                "end": { "dateTime": "2030-03-02T13:00:00Z" },
                "updated": "2030-02-20T08:00:00.000Z",
            },
        ]),
        calls: Mutex::default(),
    });
    let result = run_sync(&db, Arc::clone(&google)).await;
    let rows = events(&db).await;
    let calls = google.calls.lock().expect("calls").clone();

    sqlx::query(sqlx::AssertSqlSafe(format!("drop schema {schema} cascade")))
        .execute(&admin)
        .await
        .expect("drop schema");

    assert!(result.is_ok(), "sync failed: {result:?} after {calls:?}");
    assert_eq!(
        rows,
        vec![
            // Google's change came in, the event stayed where it was.
            (
                "cal_work".to_owned(),
                "user_bob".to_owned(),
                "meeting".to_owned(),
                "Board meeting".to_owned(),
            ),
            // New to WeldSuite: the connection's calendar and owner.
            (
                "cal_google".to_owned(),
                "user_ada".to_owned(),
                "event".to_owned(),
                "Lunch".to_owned(),
            ),
        ]
    );
}

#[tokio::test]
async fn a_pushed_event_keeps_its_weldmeet_link() {
    const LINK: &str = "https://meet.weldsuite.eu/ws_1/wm-abc-def-ghi";
    let Ok(url) = std::env::var("WELDSUITE_TEST_TENANT_URL") else {
        eprintln!("WELDSUITE_TEST_TENANT_URL not set; skipping");
        return;
    };
    let (admin, db, schema) = scoped_db(&url).await;

    for statement in [
        "insert into integration_connections (id, provider, name, status, direction, oauth_tokens, \
           sync_settings, settings, connected_by) \
         values ('intc_gcal', 'google_calendar', 'Google Calendar', 'active', 'bidirectional', \
           '{\"accessToken\":\"token\"}'::jsonb, '{\"syncCalendarEvents\":true}'::jsonb, \
           '{\"googleCalendarId\":\"cal_google\"}'::jsonb, 'user_ada')",
        // A WeldMeet event, and one whose Meet link was made by Google.
        "insert into calendar_events (id, title, type, start_time, end_time, status, calendar_id, \
           organizer_id, is_virtual, meeting_url) \
         values ('evt_weld', 'Demo', 'event', '2030-03-01 10:00:00', '2030-03-01 11:00:00', \
           'confirmed', 'cal_work', 'user_bob', true, \
           'https://meet.weldsuite.eu/ws_1/wm-abc-def-ghi'), \
           ('evt_meet', 'Sync', 'event', '2030-03-02 10:00:00', '2030-03-02 11:00:00', \
           'confirmed', 'cal_work', 'user_bob', true, 'https://meet.google.com/abc-defg-hij')",
        "insert into integration_entity_mappings (id, connection_id, external_entity_type, \
           external_entity_id, internal_entity_type, internal_entity_id, sync_checksum) \
         values ('iem_weld', 'intc_gcal', 'calendar_event', 'gev_weld', 'calendar_event', \
           'evt_weld', 'checksum-of-the-push'), \
           ('iem_meet', 'intc_gcal', 'calendar_event', 'gev_meet', 'calendar_event', \
           'evt_meet', 'checksum-of-the-push')",
    ] {
        sqlx::query(statement).execute(&db).await.expect("seed");
    }

    // The push coming back: no Meet link, ours as the location. The other
    // event's Meet link was removed in Google.
    let google = Arc::new(Google {
        events: json!([
            {
                "id": "gev_weld",
                "summary": "Demo",
                "location": LINK,
                "start": { "dateTime": "2030-03-01T10:00:00Z" },
                "end": { "dateTime": "2030-03-01T11:00:00Z" },
                "updated": "2030-02-20T08:00:00.000Z",
            },
            {
                "id": "gev_meet",
                "summary": "Sync",
                "start": { "dateTime": "2030-03-02T10:00:00Z" },
                "end": { "dateTime": "2030-03-02T11:00:00Z" },
                "updated": "2030-02-20T08:00:00.000Z",
            },
        ]),
        calls: Mutex::default(),
    });
    let result = run_sync(&db, google).await;
    let rows: Vec<(String, Option<String>, Option<String>)> =
        sqlx::query_as("select id, meeting_url, location from calendar_events order by id")
            .fetch_all(&db)
            .await
            .expect("events");

    sqlx::query(sqlx::AssertSqlSafe(format!("drop schema {schema} cascade")))
        .execute(&admin)
        .await
        .expect("drop schema");

    assert!(result.is_ok(), "sync failed: {result:?}");
    assert_eq!(
        rows,
        vec![
            ("evt_meet".to_owned(), None, None),
            ("evt_weld".to_owned(), Some(LINK.to_owned()), None),
        ]
    );
}
