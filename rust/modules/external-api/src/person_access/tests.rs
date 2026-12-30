//! A person reaches over `/v1` the calendars, events, time entries and task
//! comments the app shows them, against the real tenant schema (built from
//! the journaled migrations by `scripts/rust-test-db.ts`).
//!
//! Runs when `WELDSUITE_TEST_TENANT_URL` is set; otherwise it returns early.
//! The database is shared with other tests, so every row here is a `_pa_` one
//! and is removed before and after.

#![allow(
    clippy::disallowed_methods,
    reason = "test fixtures are written in SQL"
)]

use std::collections::HashMap;
use std::sync::Arc;

use axum::Router;
use axum::body::Body;
use axum::extract::Request;
use axum::middleware::Next;
use http::StatusCode;
use http_body_util::BodyExt;
use serde_json::{Value, json};
use tower::ServiceExt;
use weldsuite_db::{
    Keyring, PgPool, Tenant, WorkspaceConfig, WorkspaceRestrictions, Workspaces, master_pool,
};
use weldsuite_events::{EntityEventPublisher, TaskTracker};
use weldsuite_permissions::Grants;

use crate::owner::OwnerRule;
use crate::{ExternalApiState, MailBindings};

mod projects;

const CLEANUP: &str = "
    delete from task_comments where author_id like 'u\\_pa\\_%';
    delete from time_entries where user_id like 'u\\_pa\\_%';
    delete from tasks where id like '%\\_pa\\_%';
    delete from project_members where project_id like '%\\_pa\\_%';
    delete from projects where id like '%\\_pa\\_%';
    delete from calendar_events where calendar_id like '%\\_pa\\_%';
    delete from calendar_shares where calendar_id like '%\\_pa\\_%';
    delete from calendars where owner_id like 'u\\_pa\\_%';
";

/// Ann owns every calendar and manages the project Bob is a member of. She
/// shares one calendar with Bob to view and one to edit. Cas is in nothing.
const SEED: &str = "
    insert into calendars (id, name, owner_id, is_default, created_at, updated_at) values
        ('cal_pa_own', 'Own', 'u_pa_ann', true, now(), now()),
        ('cal_pa_view', 'View', 'u_pa_ann', false, now(), now()),
        ('cal_pa_edit', 'Edit', 'u_pa_ann', false, now(), now());
    insert into calendar_shares (id, calendar_id, shared_with_id, permission, shared_by_id, created_at, updated_at) values
        ('csh_pa_view', 'cal_pa_view', 'u_pa_bob', 'view', 'u_pa_ann', now(), now()),
        ('csh_pa_edit', 'cal_pa_edit', 'u_pa_bob', 'edit', 'u_pa_ann', now(), now());
    insert into calendar_events (id, calendar_id, title, start_time, end_time, organizer_id, type, status, created_at, updated_at) values
        ('evt_pa_own', 'cal_pa_own', 'Doctor', now(), now(), 'u_pa_ann', 'event', 'confirmed', now(), now()),
        ('evt_pa_view', 'cal_pa_view', 'Team', now(), now(), 'u_pa_ann', 'event', 'confirmed', now(), now()),
        ('evt_pa_edit', 'cal_pa_edit', 'Shop', now(), now(), 'u_pa_ann', 'event', 'confirmed', now(), now());
    insert into projects (id, name, project_manager_id, created_at, updated_at) values
        ('prj_pa_a', 'A', 'u_pa_ann', now(), now());
    insert into project_members (id, project_id, user_id, role, is_active, created_at, updated_at) values
        ('pmb_pa_bob', 'prj_pa_a', 'u_pa_bob', 'member', true, now(), now());
    insert into tasks (id, title, project_id, created_at, updated_at) values
        ('tsk_pa_a', 'In A', 'prj_pa_a', now(), now()),
        ('tsk_pa_free', 'Free', null, now(), now());
    insert into time_entries (id, project_id, user_id, date, duration, status, created_at, updated_at) values
        ('te_pa_ann', 'prj_pa_a', 'u_pa_ann', '2026-12-01', 60, 'draft', now(), now()),
        ('te_pa_bob', 'prj_pa_a', 'u_pa_bob', '2026-12-01', 60, 'draft', now(), now()),
        ('te_pa_done', 'prj_pa_a', 'u_pa_bob', '2026-12-02', 60, 'approved', now(), now()),
        ('te_pa_free', null, 'u_pa_bob', '2026-12-03', 60, 'draft', now(), now());
    insert into task_comments (id, task_id, task_type, author_id, content, created_at, updated_at) values
        ('tcm_pa_ann', 'tsk_pa_a', 'project', 'u_pa_ann', 'hi', now(), now()),
        ('tcm_pa_bob', 'tsk_pa_a', 'project', 'u_pa_bob', 'hello', now(), now()),
        ('tcm_pa_free', 'tsk_pa_free', 'project', 'u_pa_ann', 'free', now(), now());
";

const ANN: &str = "u_pa_ann";
const BOB: &str = "u_pa_bob";
const CAS: &str = "u_pa_cas";
/// Cas's rights with `projects:scope:all`.
const ADMIN: &str = "u_pa_cas+all";
/// A workspace key: nobody behind it.
const KEY: &str = "";

/// One test, in sections: they share the seeded rows.
#[tokio::test]
async fn a_person_reaches_what_the_app_shows_them() {
    let Ok(tenant_url) = std::env::var("WELDSUITE_TEST_TENANT_URL") else {
        eprintln!("WELDSUITE_TEST_TENANT_URL not set; skipping");
        return;
    };
    let db = master_pool(&tenant_url, 2).expect("tenant pool");
    sqlx::raw_sql(CLEANUP).execute(&db).await.expect("cleanup");
    sqlx::raw_sql(SEED).execute(&db).await.expect("seed");
    let app = app(&db);

    calendars(&app).await;
    events(&app).await;
    time(&app).await;
    comments(&app).await;

    sqlx::raw_sql(CLEANUP).execute(&db).await.expect("cleanup");
}

async fn calendars(app: &Router) {
    let list = "/calendars?limit=100";
    let all = ["cal_pa_edit", "cal_pa_own", "cal_pa_view"];
    assert_eq!(ids(app, list, ANN).await, all);
    assert_eq!(ids(app, list, KEY).await, all);
    assert_eq!(ids(app, list, BOB).await, ["cal_pa_edit", "cal_pa_view"]);
    // An admin sees no one's calendar either.
    for caller in [CAS, ADMIN] {
        assert_eq!(ids(app, list, caller).await, Vec::<String>::new());
        expect(app, "GET", "/calendars/cal_pa_own", caller, None, 404).await;
    }
    let name = json!({ "name": "Mine now", "ownerId": BOB });
    expect(app, "PATCH", "/calendars/cal_pa_own", BOB, Some(&name), 404).await;
    expect(
        app,
        "PATCH",
        "/calendars/cal_pa_edit",
        BOB,
        Some(&name),
        403,
    )
    .await;
    expect(app, "DELETE", "/calendars/cal_pa_edit", BOB, None, 403).await;
    expect(app, "DELETE", "/calendars/cal_pa_own", ANN, None, 400).await;
    let row = expect(app, "PATCH", "/calendars/cal_pa_own", ANN, Some(&name), 200).await;
    assert_eq!(row["ownerId"], ANN);
    let theirs = json!({ "name": "New", "ownerId": ANN });
    let row = expect(app, "POST", "/calendars", BOB, Some(&theirs), 201).await;
    assert_eq!(row["ownerId"], BOB);
}

async fn events(app: &Router) {
    let list = "/calendar-events?limit=100";
    let all = ["evt_pa_edit", "evt_pa_own", "evt_pa_view"];
    assert_eq!(ids(app, list, ANN).await, all);
    assert_eq!(ids(app, list, KEY).await, all);
    assert_eq!(ids(app, list, BOB).await, ["evt_pa_edit", "evt_pa_view"]);
    let other = "/calendar-events?calendarId=cal_pa_own";
    for caller in [BOB, CAS, ADMIN] {
        assert_eq!(ids(app, other, caller).await, Vec::<String>::new());
        for method in ["GET", "DELETE"] {
            expect(
                app,
                method,
                "/calendar-events/evt_pa_own",
                caller,
                None,
                404,
            )
            .await;
        }
    }
    expect(app, "GET", "/calendar-events/evt_pa_view", BOB, None, 200).await;
    expect(
        app,
        "DELETE",
        "/calendar-events/evt_pa_view",
        BOB,
        None,
        403,
    )
    .await;
    let event = |calendar: &str| {
        json!({
            "calendarId": calendar,
            "title": "New",
            "startsAt": "2027-01-04T10:00:00Z",
            "endsAt": "2027-01-04T11:00:00Z",
        })
    };
    for (calendar, want) in [
        ("cal_pa_own", 404),
        ("cal_pa_view", 403),
        ("cal_pa_edit", 201),
    ] {
        expect(
            app,
            "POST",
            "/calendar-events",
            BOB,
            Some(&event(calendar)),
            want,
        )
        .await;
    }
    // Moving an event needs a calendar the person may write on too.
    let away = json!({ "calendarId": "cal_pa_view" });
    expect(
        app,
        "PATCH",
        "/calendar-events/evt_pa_edit",
        BOB,
        Some(&away),
        403,
    )
    .await;
    let title = json!({ "title": "Shopping" });
    expect(
        app,
        "PATCH",
        "/calendar-events/evt_pa_edit",
        BOB,
        Some(&title),
        200,
    )
    .await;
}

async fn time(app: &Router) {
    let list = "/time-entries?limit=100";
    let project = ["te_pa_ann", "te_pa_bob", "te_pa_done"];
    let bobs = ["te_pa_bob", "te_pa_done", "te_pa_free"];
    // Ann manages the project; Bob reads his own.
    assert_eq!(ids(app, list, ANN).await, project);
    assert_eq!(ids(app, list, ADMIN).await, project);
    assert_eq!(ids(app, list, BOB).await, bobs);
    assert_eq!(ids(app, list, CAS).await, Vec::<String>::new());
    assert_eq!(ids(app, list, KEY).await.len(), 4);
    expect(app, "GET", "/time-entries/te_pa_ann", BOB, None, 404).await;
    expect(app, "GET", "/time-entries/te_pa_bob", ANN, None, 200).await;
    let longer = json!({ "duration": 90 });
    expect(
        app,
        "PATCH",
        "/time-entries/te_pa_bob",
        ANN,
        Some(&longer),
        404,
    )
    .await;
    expect(
        app,
        "PATCH",
        "/time-entries/te_pa_bob",
        BOB,
        Some(&longer),
        200,
    )
    .await;
    expect(
        app,
        "PATCH",
        "/time-entries/te_pa_done",
        BOB,
        Some(&longer),
        409,
    )
    .await;
    expect(app, "DELETE", "/time-entries/te_pa_done", BOB, None, 409).await;
    let hours =
        json!({ "projectId": "prj_pa_a", "userId": ANN, "date": "2026-12-04", "duration": 120 });
    let row = expect(app, "POST", "/time-entries", BOB, Some(&hours), 201).await;
    assert_eq!(row["userId"], BOB);
    expect(app, "POST", "/time-entries", CAS, Some(&hours), 403).await;
    let task = json!({ "taskId": "tsk_pa_a", "date": "2026-12-04", "duration": 5 });
    expect(app, "POST", "/time-entries", CAS, Some(&task), 403).await;
}

async fn comments(app: &Router) {
    let list = "/task-comments?limit=100";
    let all = ["tcm_pa_ann", "tcm_pa_bob", "tcm_pa_free"];
    for caller in [ANN, BOB, ADMIN, KEY] {
        assert_eq!(ids(app, list, caller).await, all, "{caller:?}");
    }
    assert_eq!(ids(app, list, CAS).await, ["tcm_pa_free"]);
    expect(app, "GET", "/task-comments/tcm_pa_ann", CAS, None, 404).await;
    let text = json!({ "body": "changed" });
    expect(
        app,
        "PATCH",
        "/task-comments/tcm_pa_ann",
        BOB,
        Some(&text),
        403,
    )
    .await;
    expect(
        app,
        "PATCH",
        "/task-comments/tcm_pa_bob",
        BOB,
        Some(&text),
        200,
    )
    .await;
    expect(app, "DELETE", "/task-comments/tcm_pa_ann", BOB, None, 403).await;
    // The project's manager may remove anyone's.
    expect(app, "DELETE", "/task-comments/tcm_pa_bob", ANN, None, 204).await;
    let new = json!({ "taskId": "tsk_pa_a", "body": "new", "authorId": ANN });
    let row = expect(app, "POST", "/task-comments", BOB, Some(&new), 201).await;
    assert_eq!(row["authorId"], BOB);
    expect(app, "POST", "/task-comments", CAS, Some(&new), 403).await;
}

/// The seeded rows' ids a list answers, sorted.
async fn ids(app: &Router, path: &str, caller: &str) -> Vec<String> {
    let (status, body) = call(app, "GET", path, caller, None).await;
    assert_eq!(status, StatusCode::OK, "{path} as {caller:?}: {body}");
    let mut found: Vec<String> = body["data"]
        .as_array()
        .expect("a list")
        .iter()
        .filter_map(|row| row["id"].as_str())
        .filter(|id| id.contains("_pa_"))
        .map(str::to_owned)
        .collect();
    found.sort();
    found
}

/// The `data` of a call that answers `want`.
async fn expect(
    app: &Router,
    method: &str,
    path: &str,
    caller: &str,
    body: Option<&Value>,
    want: u16,
) -> Value {
    let (status, answer) = call(app, method, path, caller, body).await;
    assert_eq!(status, want, "{method} {path} as {caller:?}: {answer}");
    answer["data"].clone()
}

async fn call(
    app: &Router,
    method: &str,
    path: &str,
    caller: &str,
    body: Option<&Value>,
) -> (StatusCode, Value) {
    let request = Request::builder()
        .method(method)
        .uri(path)
        .header("x-user", caller)
        .header("content-type", "application/json")
        .body(body.map_or_else(Body::empty, |body| Body::from(body.to_string())))
        .expect("request");
    let response = app.clone().oneshot(request).await.expect("infallible");
    let status = response.status();
    let bytes = response
        .into_body()
        .collect()
        .await
        .expect("body")
        .to_bytes();
    (
        status,
        serde_json::from_slice(&bytes).unwrap_or(Value::Null),
    )
}

/// The routes behind a session with every scope: the `x-user` header's person
/// (`+all`: with every project), or a workspace key when it is empty.
fn app(db: &PgPool) -> Router {
    let state = ExternalApiState {
        events: EntityEventPublisher::new(None, TaskTracker::new()),
        master: db.clone(),
        workspaces: Arc::new(Workspaces::new(
            db.clone(),
            Keyring { v1: None, v2: None },
            WorkspaceConfig::default(),
        )),
        cache: None,
        env: Arc::new(HashMap::new()),
        public_files: None,
        files: None,
        realtime: None,
        assignment: None,
        mail: MailBindings::default(),
        panel: None,
        collab: None,
        http: None,
        record_chats: None,
        agent_bridge: None,
    };
    let db = db.clone();
    let routes = crate::calendar::routes(crate::flow::routes(Router::new()));
    crate::project_sheets::routes(routes)
        .with_state(state)
        .layer(axum::middleware::from_fn(
            move |mut request: Request, next: Next| {
                let db = db.clone();
                async move {
                    let caller = request
                        .headers()
                        .get("x-user")
                        .and_then(|value| value.to_str().ok())
                        .unwrap_or_default()
                        .to_owned();
                    let (user, every) = match caller.strip_suffix("+all") {
                        Some(user) => (user, true),
                        None => (caller.as_str(), false),
                    };
                    let mut session = serde_json::from_value::<crate::session::ApiSession>(json!({
                        "keyId": "key_pa",
                        "keyType": if user.is_empty() { "workspace" } else { "personal" },
                        "workspaceId": "ws_pa",
                        "userId": (!user.is_empty()).then_some(user),
                        "scopes": ["*"],
                    }))
                    .expect("a session");
                    if !user.is_empty() {
                        let mut permissions: Vec<String> = [
                            "events",
                            "calendars",
                            "time",
                            "tasks",
                            "projects",
                            "milestones",
                        ]
                        .iter()
                        .flat_map(|object| {
                            ["read", "create", "update", "delete"]
                                .map(|action| format!("{object}:{action}"))
                        })
                        .collect();
                        if every {
                            permissions.push("projects:scope:all".to_owned());
                        }
                        let grants = Grants {
                            permissions,
                            denies: Vec::new(),
                        };
                        session.member = Some(OwnerRule::scopes(vec!["*".to_owned()], grants));
                    }
                    request.extensions_mut().insert(session);
                    request.extensions_mut().insert(Tenant {
                        workspace_id: "ws_pa".to_owned(),
                        clerk_org_id: None,
                        db,
                        suspended: false,
                        restrictions: WorkspaceRestrictions::default(),
                    });
                    next.run(request).await
                }
            },
        ))
}
