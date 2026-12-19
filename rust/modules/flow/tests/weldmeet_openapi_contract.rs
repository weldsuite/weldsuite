//! The tasks the native WeldMeet apps show on a contact's page
//! (`listTasks` in `apps/mobile-shared/openapi/weldmeet.yaml`), and the
//! task sheet a row opens (`getTask`; its tick and status picker,
//! `updateTask`; `deleteTask`), through the
//! flow routers as the server mounts them, on the real tenant schema
//! (`weldsuite_kit::openapi_contract`). The same operation for WeldCRM is
//! checked in `weldcrm_openapi_contract.rs`.
//!
//! Runs when `WELDSUITE_TEST_TENANT_URL` is set; otherwise returns early.
//! The test's person, member and tasks have ids or titles of their own,
//! replaced at its start and removed at its end.

use std::collections::HashMap;
use std::sync::Arc;

use axum::Router;
use serde_json::{Value, json};
use time::OffsetDateTime;
use weldsuite_auth::AuthContext;
use weldsuite_db::{PgPool, Tenant, WorkspaceRestrictions, master_pool};
use weldsuite_events::{EntityEventPublisher, TaskTracker};
use weldsuite_flow::FlowState;
use weldsuite_flow::calendar::{CalendarFuture, ScheduledSlot, TaskCalendar, TaskEvent};
use weldsuite_kit::openapi_contract::Contract;
use weldsuite_permissions::{
    MemberRow, PermissionGate, PermissionQueries, Permissions, ResolvedPermissions,
};

const WORKSPACE: &str = "org_openapi_contract_meet_tasks";
const USER: &str = "user_openapi_contract_meet_tasks";
const PERSON: &str = "pers_contract_meet_tasks";

const CLEAN: &str = "
delete from tasks where id like 'task_contract_meet_%';
delete from people where id = 'pers_contract_meet_tasks';
delete from companies where id = 'comp_contract_meet_tasks';
delete from workspace_members where id = 'wm_contract_meet_tasks';
";

/// The member, a company and a person at it, and two tasks on the person.
const FIXTURES: &str = "
insert into workspace_members (id, user_id, email, name, role, status, member_type) values
    ('wm_contract_meet_tasks', 'user_openapi_contract_meet_tasks', 'meet-tasks@example.test', 'Tess Tasks',
     'MEMBER', 'ACTIVE', 'INTERNAL');
insert into companies (id, name, display_name, owner_id) values
    ('comp_contract_meet_tasks', 'Meet Contract Tasks BV', 'Meet Contract Tasks BV', 'user_openapi_contract_meet_tasks');
insert into people (id, display_name, first_name, last_name, email) values
    ('pers_contract_meet_tasks', 'Pia Tasks', 'Pia', 'Tasks', 'pia@meet-tasks.native-contract.test');
insert into tasks (id, title, description, person_id, customer_id) values
    ('task_contract_meet_a', 'Meet Contract task follow up', 'Send the offer', 'pers_contract_meet_tasks', 'comp_contract_meet_tasks'),
    ('task_contract_meet_b', 'Meet Contract task call back', null, 'pers_contract_meet_tasks', null);
";

/// The operations of weldmeet.yaml this file checks.
const TASK_OPERATIONS: &[&str] = &["listTasks", "getTask", "updateTask", "deleteTask"];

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

/// A calendar that places nothing: the tasks here have no blocks.
struct NoCalendar;

impl TaskCalendar for NoCalendar {
    fn create_for_task<'a>(
        &'a self,
        _db: &'a PgPool,
        _event: &'a TaskEvent,
    ) -> CalendarFuture<'a, Option<String>> {
        Box::pin(async { Ok(None) })
    }

    fn reschedule<'a>(
        &'a self,
        _db: &'a PgPool,
        _calendar_event_id: &'a str,
        _event: &'a TaskEvent,
    ) -> CalendarFuture<'a, Option<String>> {
        Box::pin(async { Ok(None) })
    }

    fn cancel<'a>(&'a self, _db: &'a PgPool, _id: &'a str) -> CalendarFuture<'a, ()> {
        Box::pin(async { Ok(()) })
    }

    fn confirm<'a>(&'a self, _db: &'a PgPool, _id: &'a str) -> CalendarFuture<'a, ()> {
        Box::pin(async { Ok(()) })
    }

    fn scheduled_slots<'a>(
        &'a self,
        _db: &'a PgPool,
        _task_ids: &'a [String],
    ) -> CalendarFuture<'a, HashMap<String, ScheduledSlot>> {
        Box::pin(async { Ok(HashMap::new()) })
    }

    fn next_replan_at<'a>(&'a self, _db: &'a PgPool) -> CalendarFuture<'a, Option<OffsetDateTime>> {
        Box::pin(async { Ok(None) })
    }
}

/// `/api` with flow-api's routers behind the session, tenant and permission
/// layers, for a salesperson who reads and manages tasks.
fn app(db: PgPool) -> Router {
    let gate = Arc::new(PermissionGate::new(|_| Ok(NoQueries)));
    let state = FlowState {
        events: EntityEventPublisher::new(None, TaskTracker::new()),
        files: None,
        master: None,
        jobs: None,
        public_files_url: None,
        calendar: Arc::new(NoCalendar),
        realtime: None,
        http: None,
        github_outbound: None,
        system_mail: None,
        project_portal_url: None,
    };
    let mut api = Router::new();
    for (prefix, router) in weldsuite_flow::routers(&state, &gate) {
        api = api.nest(prefix, router);
    }
    let resolved = ResolvedPermissions {
        permissions: [
            "tasks:read",
            "tasks:create",
            "tasks:update",
            "tasks:delete",
            "companies:read",
            "people:read",
        ]
        .map(str::to_owned)
        .to_vec(),
        ..ResolvedPermissions::default()
    };
    Router::new()
        .nest("/api", api)
        .layer(axum::middleware::from_fn(
            move |mut request: axum::extract::Request, next: axum::middleware::Next| {
                request.extensions_mut().insert(AuthContext {
                    user_id: USER.to_owned(),
                    org_id: Some(WORKSPACE.to_owned()),
                    session_id: "sess_openapi_contract_meet_tasks".to_owned(),
                    factor_verification_age: None,
                });
                request.extensions_mut().insert(Tenant {
                    workspace_id: "ws_openapi_contract_meet_tasks".to_owned(),
                    clerk_org_id: Some(WORKSPACE.to_owned()),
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

fn ids(list: &Value) -> Vec<&str> {
    list["data"]
        .as_array()
        .into_iter()
        .flatten()
        .filter_map(|row| row["id"].as_str())
        .collect()
}

/// A person's tasks as the contact's page lists them: the CRM-linked ones
/// sorted by due date, then one at a time through the cursor.
#[tokio::test]
async fn person_tasks_are_what_the_weldmeet_apps_use() {
    let Ok(url) = std::env::var("WELDSUITE_TEST_TENANT_URL") else {
        eprintln!("WELDSUITE_TEST_TENANT_URL not set; skipping");
        return;
    };
    let db = master_pool(&url, 2).expect("tenant pool");
    sqlx::raw_sql(CLEAN).execute(&db).await.expect("clean");
    sqlx::raw_sql(FIXTURES)
        .execute(&db)
        .await
        .expect("fixtures");
    let app = app(db.clone());
    let contract = Contract::load("weldmeet");

    let all = contract
        .success(
            &app,
            "listTasks",
            &[],
            &[
                ("personId", PERSON),
                ("crmLinked", "true"),
                ("sortField", "dueDate"),
                ("sortDirection", "asc"),
                ("limit", "50"),
            ],
            None,
        )
        .await;
    assert_eq!(ids(&all).len(), 2, "{all}");
    let first = contract
        .success(
            &app,
            "listTasks",
            &[],
            &[("personId", PERSON), ("limit", "1")],
            None,
        )
        .await;
    assert_eq!(first["data"].as_array().map(Vec::len), Some(1), "{first}");
    if let Some(cursor) = first["pagination"]["cursor"].as_str() {
        contract
            .success(
                &app,
                "listTasks",
                &[],
                &[("personId", PERSON), ("cursor", cursor), ("limit", "1")],
                None,
            )
            .await;
    }

    // A row opens the task's sheet: its status changes there (or by the
    // row's tick), and the task can be deleted.
    let read = contract
        .success(
            &app,
            "getTask",
            &[("taskId", "task_contract_meet_a")],
            &[],
            None,
        )
        .await;
    assert_eq!(read["data"]["id"], "task_contract_meet_a", "{read}");
    let done = contract
        .success(
            &app,
            "updateTask",
            &[("taskId", "task_contract_meet_a")],
            &[],
            Some(&json!({ "status": "done" })),
        )
        .await;
    assert_eq!(done["data"]["id"], "task_contract_meet_a", "{done}");
    let after = contract
        .success(
            &app,
            "getTask",
            &[("taskId", "task_contract_meet_a")],
            &[],
            None,
        )
        .await;
    assert_eq!(after["data"]["status"], "done", "{after}");
    contract
        .success(
            &app,
            "deleteTask",
            &[("taskId", "task_contract_meet_b")],
            &[],
            None,
        )
        .await;
    let gone = contract
        .failure(&app, "getTask", &[("taskId", "task_contract_meet_b")], None)
        .await;
    assert_eq!(gone.status, 404);

    sqlx::raw_sql(CLEAN).execute(&db).await.expect("clean");
    contract.finish_only(TASK_OPERATIONS);
}
