//! The Outlook pull (`integrations.crm-sync` for a `microsoft_calendar`
//! connection): Graph lists the whole window and never what was deleted, so
//! an event that is missing from the list is looked up before it goes.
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

/// Graph: the default calendar in two pages, and events by id.
struct Graph {
    pages: [Value; 2],
    by_id: HashMap<&'static str, Value>,
    calls: Mutex<Vec<String>>,
}

impl DynOutboundHttp for Graph {
    fn send(&self, request: HttpRequest) -> BoxFuture<'_, Result<HttpResponse, PortError>> {
        Box::pin(async move {
            self.calls
                .lock()
                .expect("calls")
                .push(format!("{} {}", request.method, request.url));
            let prefers = request
                .headers
                .iter()
                .any(|(name, value)| name == "Prefer" && value.contains("ImmutableId"));
            let path = request
                .url
                .strip_prefix("https://graph.microsoft.com/v1.0")
                .filter(|_| request.method == "GET" && prefers);
            let answer = match path {
                Some("/me/calendarView?page=2") => Some(json!({ "value": self.pages[1] })),
                Some(path) if path.starts_with("/me/calendarView?") => Some(json!({
                    "value": self.pages[0],
                    "@odata.nextLink": "https://graph.microsoft.com/v1.0/me/calendarView?page=2",
                })),
                Some(path) => path
                    .strip_prefix("/me/events/")
                    .and_then(|rest| rest.split('?').next())
                    .and_then(|id| self.by_id.get(id).cloned()),
                None => None,
            };
            Ok(answer.map_or_else(
                || HttpResponse::new(404, br#"{"error":{"code":"ErrorItemNotFound"}}"#.to_vec()),
                |body| HttpResponse::new(200, body.to_string().into_bytes()),
            ))
        })
    }
}

/// Runs each step once.
struct OnceSteps;

impl JobContext for OnceSteps {
    fn key(&self) -> &'static str {
        "outlook-calendar-pull"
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
        "outlook_pull_{}",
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

async fn run_sync(db: &PgPool, graph: Arc<Graph>) -> Result<(), JobError> {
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
        http: Some(OutboundHttp(graph as Arc<dyn DynOutboundHttp>)),
        env: Arc::new(HashMap::new()),
        realtime: None,
        events: None,
        cache: None,
    };
    let payload = json!({
        "workspaceId": "org_outlook",
        "connectionId": "intc_outlook",
        "provider": "microsoft_calendar",
        "syncType": "full",
    });
    CrmSyncJob { deps }.run(&OnceSteps, payload).await
}

/// An event as Graph gives it, `day` days from now.
fn event(id: &str, subject: &str, day: i64) -> Value {
    let at = |hour: i64| {
        let at = time::OffsetDateTime::now_utc()
            .date()
            .midnight()
            .assume_utc()
            + time::Duration::days(day)
            + time::Duration::hours(hour);
        format!(
            "{}0000",
            weldsuite_events::iso_timestamp(at).trim_end_matches('Z')
        )
    };
    json!({
        "@odata.etag": "W/\"1\"",
        "id": id,
        "subject": subject,
        "isAllDay": false,
        "isCancelled": false,
        "start": { "dateTime": at(10), "timeZone": "UTC" },
        "end": { "dateTime": at(11), "timeZone": "UTC" },
        "originalStartTimeZone": "W. Europe Standard Time",
        "attendees": [],
    })
}

/// Ada's connection, with events it already has.
async fn seed(db: &PgPool) {
    for statement in [
        "insert into integration_connections (id, provider, name, status, direction, oauth_tokens, \
           sync_settings, settings, connected_by) \
         values ('intc_outlook', 'microsoft_calendar', 'Outlook Calendar', 'active', \
           'bidirectional', '{\"accessToken\":\"token\"}'::jsonb, \
           '{\"syncCalendarEvents\":true}'::jsonb, \
           '{\"microsoftCalendarId\":\"cal_outlook\"}'::jsonb, 'user_ada')",
        // Pushed earlier from another calendar, in all the ways it can be
        // missing: moved out of the window, deleted, cancelled here, a series.
        "insert into calendar_events (id, title, type, start_time, end_time, status, calendar_id, \
           organizer_id, timezone, attendees) \
         select 'evt_' || k, k, 'meeting', now() + interval '1 day', now() + interval '1 day', \
           case k when 'cancelled' then 'cancelled' else 'confirmed' end, 'cal_work', 'user_ada', \
           'Europe/Amsterdam', '[{\"email\":\"bob@x.eu\"}]'::jsonb \
         from unnest(array['kept','moved','deleted','cancelled','series']) k",
        "insert into integration_entity_mappings (id, connection_id, external_entity_type, \
           external_entity_id, internal_entity_type, internal_entity_id, sync_checksum, created_at) \
         select 'iem_' || k, 'intc_outlook', 'calendar_event', 'g_' || k, 'calendar_event', \
           'evt_' || k, 'checksum-of-the-push', now() - interval '1 day' \
         from unnest(array['kept','moved','deleted','cancelled','series']) k",
        // Pushed while the sync runs: not listed, and not looked up.
        "insert into calendar_events (id, title, type, start_time, status, calendar_id, organizer_id) \
         values ('evt_fresh', 'fresh', 'event', now() + interval '1 day', 'confirmed', 'cal_work', \
           'user_ada')",
        "insert into integration_entity_mappings (id, connection_id, external_entity_type, \
           external_entity_id, internal_entity_type, internal_entity_id, created_at) \
         values ('iem_fresh', 'intc_outlook', 'calendar_event', 'g_fresh', 'calendar_event', \
           'evt_fresh', now() + interval '1 hour')",
    ] {
        sqlx::query(statement).execute(db).await.expect("seed");
    }
}

#[tokio::test]
async fn the_window_is_read_and_missing_events_are_looked_up() {
    let Ok(url) = std::env::var("WELDSUITE_TEST_TENANT_URL") else {
        eprintln!("WELDSUITE_TEST_TENANT_URL not set; skipping");
        return;
    };
    let (admin, db, schema) = scoped_db(&url).await;
    seed(&db).await;

    let mut occurrence = event("g_series_1", "Series", 2);
    occurrence["seriesMasterId"] = json!("g_series");
    let mut standup = event("g_standup_1", "Standup", 3);
    standup["seriesMasterId"] = json!("g_standup");
    let graph = Arc::new(Graph {
        pages: [
            json!([event("g_kept", "Kept, renamed", 1), occurrence]),
            json!([event("g_new", "Lunch", 2), standup]),
        ],
        by_id: HashMap::from([
            ("g_moved", event("g_moved", "Moved", 800)),
            ("g_series", event("g_series", "Series", 1)),
        ]),
        calls: Mutex::default(),
    });
    let first = run_sync(&db, Arc::clone(&graph)).await;
    let calls = graph.calls.lock().expect("calls").clone();
    let second = run_sync(&db, Arc::clone(&graph)).await;

    let rows: Vec<(String, String, String, Option<String>, bool, bool)> = sqlx::query_as(
        "select title, calendar_id, coalesce(timezone, ''), recurrence_id, \
           start_time > now() + interval '1 year', attendees is not null \
         from calendar_events where deleted_at is null order by title collate \"C\"",
    )
    .fetch_all(&db)
    .await
    .expect("events");
    let deleted: Vec<String> =
        sqlx::query_scalar("select id from calendar_events where deleted_at is not null")
            .fetch_all(&db)
            .await
            .expect("deleted");
    sqlx::query(sqlx::AssertSqlSafe(format!("drop schema {schema} cascade")))
        .execute(&admin)
        .await
        .expect("drop schema");

    assert!(first.is_ok(), "sync failed: {first:?} after {calls:?}");
    assert!(second.is_ok(), "second sync failed: {second:?}");
    let looked_up: Vec<&str> = calls
        .iter()
        .filter_map(|call| call.strip_prefix("GET https://graph.microsoft.com/v1.0/me/events/"))
        .filter_map(|rest| rest.split('?').next())
        .collect();
    assert_eq!(looked_up, ["g_deleted", "g_moved", "g_series"]);
    assert_eq!(deleted, ["evt_deleted"]);
    let row = |title: &str, calendar: &str, zone: &str, series: Option<&str>, far, guests| {
        (
            title.to_owned(),
            calendar.to_owned(),
            zone.to_owned(),
            series.map(str::to_owned),
            far,
            guests,
        )
    };
    let (own, theirs) = ("Europe/Amsterdam", "Europe/Berlin");
    let mut fresh = rows.clone();
    fresh.retain(|row| row.0 != "fresh");
    assert_eq!(fresh.len() + 1, rows.len(), "{rows:?}");
    assert_eq!(
        fresh,
        vec![
            row("Kept, renamed", "cal_work", own, None, false, true),
            row("Lunch", "cal_outlook", theirs, None, false, false),
            row("Moved", "cal_work", own, None, true, true),
            // The series is one event here: its occurrence isn't another.
            row("Series", "cal_work", own, None, false, true),
            // A series of Outlook's own comes as its occurrences.
            row(
                "Standup",
                "cal_outlook",
                theirs,
                Some("g_standup"),
                false,
                false
            ),
            row("cancelled", "cal_work", own, None, false, true),
        ]
    );
}
