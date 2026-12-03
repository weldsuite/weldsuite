//! The tasks the native WeldCRM apps show on a company or person (the
//! Tasks tab: `listTasks`, `createTask`, `getTask`, `updateTask` and
//! `deleteTask` in `apps/mobile-shared/openapi/weldcrm.yaml`), through the
//! flow routers as the server mounts them, on the real tenant schema
//! (`weldsuite_kit::openapi_contract`). The file's CRM operations are
//! checked in `modules/crm/tests/openapi_contract.rs`; WeldFlow's own file
//! in `tests/openapi_contract.rs`.
//!
//! Runs when `WELDSUITE_TEST_TENANT_URL` is set; otherwise returns early.
//! The test's company, person, member and tasks have ids or titles of their
//! own, replaced at its start and removed at its end.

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

const WORKSPACE: &str = "org_openapi_contract_crm_tasks";
const USER: &str = "user_openapi_contract_crm_tasks";
const COMPANY: &str = "comp_contract_crm_tasks";
const PERSON: &str = "pers_contract_crm_tasks";

const CLEAN: &str = "
delete from tasks where title like 'Native CRM task %';
delete from people where id = 'pers_contract_crm_tasks';
delete from companies where id = 'comp_contract_crm_tasks';
delete from workspace_members where id = 'wm_contract_crm_tasks';
";

/// The salesperson, their company and a person at it.
const FIXTURES: &str = "
insert into workspace_members (id, user_id, email, name, role, status, member_type) values
    ('wm_contract_crm_tasks', 'user_openapi_contract_crm_tasks', 'tasks@example.test', 'Tess Tasks',
     'MEMBER', 'ACTIVE', 'INTERNAL');
insert into companies (id, name, display_name, owner_id) values
    ('comp_contract_crm_tasks', 'Native CRM Tasks BV', 'Native CRM Tasks BV', 'user_openapi_contract_crm_tasks');
insert into people (id, display_name, first_name, last_name, email) values
    ('pers_contract_crm_tasks', 'Pia Tasks', 'Pia', 'Tasks', 'pia@crm-tasks.native-contract.test');
";

/// The operations of weldcrm.yaml this file checks.
const TASK_OPERATIONS: &[&str] = &[
    "listTasks",
    "createTask",
    "getTask",
    "updateTask",
    "deleteTask",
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
                    session_id: "sess_openapi_contract_crm_tasks".to_owned(),
                    factor_verification_age: None,
                });
                request.extensions_mut().insert(Tenant {
                    workspace_id: "ws_openapi_contract_crm_tasks".to_owned(),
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

/// A company's and a person's tasks as the record screens list them; a
/// repeating, assigned, labelled task added on the company, read, changed
/// and deleted; a plain one on the person.
#[tokio::test]
#[allow(clippy::too_many_lines)] // one flow, operation by operation
async fn record_tasks_are_what_the_weldcrm_apps_use() {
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
    let contract = Contract::load("weldcrm");

    let empty = contract
        .success(
            &app,
            "listTasks",
            &[],
            &[
                ("crmLinked", "true"),
                ("customerId", COMPANY),
                ("limit", "50"),
            ],
            None,
        )
        .await;
    assert_eq!(ids(&empty), Vec::<&str>::new(), "{empty}");

    let created = contract
        .success(
            &app,
            "createTask",
            &[],
            &[],
            Some(&json!({
                "title": "Native CRM task follow up",
                "description": "Send the renewal offer",
                "priority": "high",
                "dueDate": "2026-12-15T09:00:00.000Z",
                "labels": ["renewal"],
                "assigneeIds": [USER],
                "customerId": COMPANY,
                "personId": PERSON,
                "repeat": { "frequency": "weekly" },
            })),
        )
        .await;
    let task = created["data"]["id"]
        .as_str()
        .expect("the new task's id")
        .to_owned();
    let plain = contract
        .success(
            &app,
            "createTask",
            &[],
            &[],
            Some(&json!({
                "title": "Native CRM task call back",
                "personId": PERSON,
            })),
        )
        .await;
    let plain = plain["data"]["id"]
        .as_str()
        .expect("the plain task's id")
        .to_owned();

    let on_company = contract
        .success(
            &app,
            "listTasks",
            &[],
            &[
                ("crmLinked", "true"),
                ("customerId", COMPANY),
                ("sortField", "dueDate"),
                ("sortDirection", "asc"),
                ("limit", "50"),
            ],
            None,
        )
        .await;
    assert_eq!(ids(&on_company), [task.as_str()], "{on_company}");
    let on_person = contract
        .success(
            &app,
            "listTasks",
            &[],
            &[("personId", PERSON), ("search", "Native"), ("limit", "1")],
            None,
        )
        .await;
    assert_eq!(
        on_person["data"].as_array().map(Vec::len),
        Some(1),
        "{on_person}"
    );
    if let Some(cursor) = on_person["pagination"]["cursor"].as_str() {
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
    contract
        .success(
            &app,
            "listTasks",
            &[],
            &[("assigneeId", USER), ("crmLinked", "true"), ("limit", "50")],
            None,
        )
        .await;

    let read = contract
        .success(&app, "getTask", &[("id", task.as_str())], &[], None)
        .await;
    assert_eq!(read["data"]["customerId"], COMPANY, "{read}");

    let changed = contract
        .success(
            &app,
            "updateTask",
            &[("id", task.as_str())],
            &[],
            Some(&json!({
                "title": "Native CRM task follow up again",
                "status": "in_progress",
                "dueDate": null,
                "repeat": null,
            })),
        )
        .await;
    assert_eq!(changed["data"]["id"], task.as_str(), "{changed}");
    let done = contract
        .success(
            &app,
            "updateTask",
            &[("id", plain.as_str())],
            &[],
            Some(&json!({ "status": "done", "personId": null })),
        )
        .await;
    assert_eq!(done["data"]["id"], plain.as_str(), "{done}");
    contract
        .success(&app, "getTask", &[("id", plain.as_str())], &[], None)
        .await;

    contract
        .success(&app, "deleteTask", &[("id", task.as_str())], &[], None)
        .await;
    contract
        .success(&app, "deleteTask", &[("id", plain.as_str())], &[], None)
        .await;
    let gone = contract
        .failure(&app, "getTask", &[("id", task.as_str())], None)
        .await;
    assert_eq!(gone.status, 404);

    sqlx::raw_sql(CLEAN).execute(&db).await.expect("clean");
    contract.finish_only(TASK_OPERATIONS);
}
