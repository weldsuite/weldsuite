//! What the native WeldFlow apps read, held against the file they generate
//! their client from (`apps/mobile-shared/openapi/weldflow.yaml`): projects,
//! tasks, labels, members and time tracking, sent as the file describes them
//! through the flow routers as the server mounts them, on the real tenant
//! schema (`weldsuite_kit::openapi_contract`). A change to these routes that
//! would break the apps fails here; change the file with it, as
//! `apps/mobile-shared/README.md` ("Changing the contract") says.
//!
//! The file's whiteboard operations (`listProjectBoards`, `renderBoard`,
//! `convertBoard`) are checked in
//! `modules/board/tests/weldflow_openapi_contract.rs`.
//!
//! Runs when `WELDSUITE_TEST_TENANT_URL` is set; otherwise returns early. The
//! test has its own projects, tasks, label and time entries, replaced at its
//! start.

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

const WORKSPACE: &str = "org_openapi_contract_flow";
const USER: &str = "user_openapi_contract_flow";

/// The project the apps open: active, with a code, a colour and dates.
const PROJECT: &str = "proj_contract_flow";
/// A task in progress, overdue, assigned, labelled, with a subtask.
const PARENT: &str = "task_contract_flow_a";
const LABEL: &str = "plbl_contract_flow";

/// What the test leaves in the shared test tenant, removed before and after
/// it: other suites clear `projects` and `tasks` and would trip over the
/// time entries' foreign keys (connect's `engine_parity`).
const CLEAN: &str = "
delete from time_entries where user_id = 'user_openapi_contract_flow';
delete from active_timers where user_id = 'user_openapi_contract_flow';
delete from tasks where project_id in ('proj_contract_flow', 'proj_contract_flow_old');
delete from project_members where project_id in ('proj_contract_flow', 'proj_contract_flow_old');
delete from sprints where project_id = 'proj_contract_flow';
delete from project_pipeline_stages where project_id = 'proj_contract_flow';
delete from project_labels where name like 'Contract flow %';
delete from workspace_members where id = 'wm_contract_flow';
delete from projects where id in ('proj_contract_flow', 'proj_contract_flow_old');
";

/// Two projects the caller is a member of (so the list has a second page),
/// three tasks (one done, one a subtask), a label, a workspace profile for
/// the caller and two time entries, one without a project or task.
const FIXTURES: &str = r#"
insert into projects
    (id, name, code, description, status, color, start_date, end_date, is_active, created_at, updated_at)
values
    ('proj_contract_flow', 'Contract flow website', 'CFW', 'The new website', 'Active', '#3b82f6',
     '2026-11-01', '2026-12-31', true, now(), now()),
    ('proj_contract_flow_old', 'Contract flow archive', null, null, 'On Hold', null,
     null, null, true, now() - interval '1 day', now() - interval '1 day');
update projects set settings = '{"delivery": {"approach": "scrum", "sprintLengthDays": 14,
    "itemTypes": {"naming": "pbi", "featureLevel": false, "enabled": ["epic", "story", "bug", "task"]},
    "wipLimits": {}, "definitionOfDone": []}}'::jsonb where id = 'proj_contract_flow';
insert into sprints (id, project_id, name, goal, status, start_date, end_date) values
    ('spr_contract_flow', 'proj_contract_flow', 'Sprint 1', 'Ship the homepage', 'active',
     '2026-11-30', '2026-12-13'),
    ('spr_contract_flow_next', 'proj_contract_flow', 'Sprint 2', null, 'planned', null, null);
insert into workspace_members (id, user_id, email, name, role, status, member_type) values
    ('wm_contract_flow', 'user_openapi_contract_flow', 'flo@example.test', 'Flo Contract',
     'MEMBER', 'ACTIVE', 'INTERNAL');
insert into project_members (id, project_id, user_id, role) values
    ('pmem_contract_flow', 'proj_contract_flow', 'user_openapi_contract_flow', 'member'),
    ('pmem_contract_flow_old', 'proj_contract_flow_old', 'user_openapi_contract_flow', 'member');
insert into project_labels (id, name, color) values
    ('plbl_contract_flow', 'Contract flow bug', '#ef4444');
insert into tasks
    (id, project_id, parent_task_id, title, description, number, status, priority,
     assignee_id, assignee_ids, labels, tags, due_date, estimated_hours)
values
    ('task_contract_flow_a', 'proj_contract_flow', null, 'Design the homepage', 'Hero and footer',
     990001, 'in_progress', 'high', 'user_openapi_contract_flow',
     '["user_openapi_contract_flow"]'::jsonb, '["plbl_contract_flow"]'::jsonb, '["design"]'::jsonb,
     now() - interval '2 days', 4.5),
    ('task_contract_flow_b', 'proj_contract_flow', null, 'Write the copy', null,
     990002, 'done', 'low', null, null, null, null, null, null),
    ('task_contract_flow_c', 'proj_contract_flow', 'task_contract_flow_a', 'Pick the photos', null,
     990003, 'todo', 'medium', 'user_openapi_contract_flow', null, null, null, null, null);
insert into tasks (id, project_id, title, number, status, priority, type) values
    ('task_contract_flow_e', 'proj_contract_flow', 'The new website', 990004, 'todo', 'medium', 'epic');
update tasks set type = 'story', story_points = 5, epic_id = 'task_contract_flow_e',
    sprint_id = 'spr_contract_flow' where id = 'task_contract_flow_a';
insert into time_entries (id, project_id, task_id, user_id, date, duration, description) values
    ('time_contract_flow_a', 'proj_contract_flow', 'task_contract_flow_a',
     'user_openapi_contract_flow', '2026-11-30', 90, 'Wireframes'),
    ('time_contract_flow_b', null, null, 'user_openapi_contract_flow', '2026-11-29', 15, null);
"#;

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

/// What the flow routes share, without the outside services: no buckets,
/// master database, jobs, realtime, mail or calendar.
fn state() -> FlowState {
    FlowState {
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
    }
}

/// `/api` with flow-api's routers behind the session, tenant and permission
/// layers, for a project member with what the apps' users have: read
/// projects, read and write tasks, create labels, track their own time.
fn app(db: PgPool) -> Router {
    let gate = Arc::new(PermissionGate::new(|_| Ok(NoQueries)));
    let state = state();
    let mut api = Router::new();
    for (prefix, router) in weldsuite_flow::routers(&state, &gate) {
        api = api.nest(prefix, router);
    }
    let resolved = ResolvedPermissions {
        permissions: [
            "projects:read",
            "projects:create",
            "tasks:read",
            "tasks:create",
            "tasks:update",
            "time:read",
            "time:create",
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
                    session_id: "sess_openapi_contract_flow".to_owned(),
                    factor_verification_age: None,
                });
                request.extensions_mut().insert(Tenant {
                    workspace_id: "ws_openapi_contract_flow".to_owned(),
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

fn tenant() -> Option<PgPool> {
    let Ok(url) = std::env::var("WELDSUITE_TEST_TENANT_URL") else {
        eprintln!("WELDSUITE_TEST_TENANT_URL not set; skipping");
        return None;
    };
    Some(master_pool(&url, 2).expect("tenant pool"))
}

fn ids(list: &Value) -> Vec<&str> {
    list["data"]
        .as_array()
        .into_iter()
        .flatten()
        .filter_map(|row| row["id"].as_str())
        .collect()
}

fn cursor(list: &Value) -> String {
    list["pagination"]["cursor"]
        .as_str()
        .unwrap_or_else(|| panic!("no cursor: {list}"))
        .to_owned()
}

/// Every flow operation of weldflow.yaml, as the apps call them: the home
/// screen's counters, the project and task lists with their filters and next
/// pages, a task with its subtasks, the task form (labels, members, create,
/// edit), a status change, the timer's whole life and logging time by hand.
#[tokio::test]
#[allow(clippy::too_many_lines)] // one flow, operation by operation
async fn weldflow_answers_what_the_native_apps_read() {
    let Some(db) = tenant() else {
        return;
    };
    sqlx::raw_sql(CLEAN).execute(&db).await.expect("clean");
    sqlx::raw_sql(FIXTURES)
        .execute(&db)
        .await
        .expect("fixtures");
    let app = app(db.clone());
    let contract = Contract::load("weldflow");

    // Projects: one per page (so there is a cursor), the next page, a status
    // chip, a search and the active ones the home screen counts.
    let first = contract
        .success(&app, "listProjects", &[], &[("limit", "1")], None)
        .await;
    assert_eq!(ids(&first), [PROJECT], "{first}");
    let next = cursor(&first);
    let second = contract
        .success(
            &app,
            "listProjects",
            &[],
            &[("limit", "1"), ("cursor", next.as_str())],
            None,
        )
        .await;
    assert_eq!(ids(&second), ["proj_contract_flow_old"], "{second}");
    let on_hold = contract
        .success(&app, "listProjects", &[], &[("status", "OnHold")], None)
        .await;
    assert_eq!(ids(&on_hold), ["proj_contract_flow_old"], "{on_hold}");
    contract
        .success(
            &app,
            "listProjects",
            &[],
            &[("search", "website"), ("isActive", "true"), ("limit", "6")],
            None,
        )
        .await;
    let project = contract
        .success(&app, "getProject", &[("id", PROJECT)], &[], None)
        .await;
    assert_eq!(project["data"]["code"], "CFW", "{project}");

    // A project's tasks: the first page by offset, the next by cursor, and a
    // status chip.
    let page = contract
        .success(
            &app,
            "listProjectTasks",
            &[],
            &[("projectId", PROJECT), ("pageSize", "1"), ("limit", "1")],
            None,
        )
        .await;
    assert_eq!(page["data"].as_array().map(Vec::len), Some(1), "{page}");
    let next = cursor(&page);
    contract
        .success(
            &app,
            "listProjectTasks",
            &[],
            &[
                ("projectId", PROJECT),
                ("pageSize", "1"),
                ("limit", "1"),
                ("cursor", next.as_str()),
            ],
            None,
        )
        .await;
    let done = contract
        .success(
            &app,
            "listProjectTasks",
            &[],
            &[("projectId", PROJECT), ("status", "done"), ("page", "1")],
            None,
        )
        .await;
    assert_eq!(ids(&done), ["task_contract_flow_b"], "{done}");

    // The active sprint's board: how the project delivers, its sprint, the
    // columns, the sprint's items with their epic, and an item moved to
    // another column, which gives it that column's status.
    assert_eq!(
        project["data"]["settings"]["delivery"]["approach"], "scrum",
        "{project}"
    );
    let sprints = contract
        .success(
            &app,
            "listSprints",
            &[],
            &[("projectId", PROJECT), ("status", "active"), ("limit", "1")],
            None,
        )
        .await;
    assert_eq!(ids(&sprints), ["spr_contract_flow"], "{sprints}");
    contract
        .success(&app, "listSprints", &[], &[("projectId", PROJECT)], None)
        .await;
    let stages = contract
        .success(
            &app,
            "listProjectStages",
            &[],
            &[("projectId", PROJECT)],
            None,
        )
        .await;
    let review = stages["data"]
        .as_array()
        .into_iter()
        .flatten()
        .find(|stage| stage["systemStatus"] == "review")
        .and_then(|stage| stage["id"].as_str())
        .unwrap_or_else(|| panic!("no review stage: {stages}"))
        .to_owned();
    let epics = contract
        .success(&app, "listEpics", &[], &[("projectId", PROJECT)], None)
        .await;
    assert_eq!(epics["data"][0]["points"], 5, "{epics}");
    contract
        .success(
            &app,
            "updateTask",
            &[("id", PARENT)],
            &[],
            Some(&json!({ "stageId": review })),
        )
        .await;
    let board = contract
        .success(
            &app,
            "listProjectTasks",
            &[],
            &[
                ("projectId", PROJECT),
                ("sprintId", "spr_contract_flow"),
                ("pageSize", "200"),
                ("limit", "200"),
            ],
            None,
        )
        .await;
    assert_eq!(ids(&board), [PARENT], "{board}");
    let item = &board["data"][0];
    assert_eq!(item["status"], "review", "{item}");
    assert_eq!(item["stageId"], review.as_str(), "{item}");
    assert_eq!(item["storyPoints"], 5, "{item}");
    assert_eq!(item["epicId"], "task_contract_flow_e", "{item}");
    contract
        .success(
            &app,
            "updateTaskStatus",
            &[("id", PARENT)],
            &[],
            Some(&json!({ "status": "in_progress" })),
        )
        .await;

    // My tasks: open ones a page at a time, overdue, a search, a status.
    let mine = contract
        .success(
            &app,
            "listMyTasks",
            &[],
            &[("page", "1"), ("pageSize", "1"), ("excludeStatus", "done")],
            None,
        )
        .await;
    assert_eq!(mine["pagination"]["hasMore"], true, "{mine}");
    contract
        .success(
            &app,
            "listMyTasks",
            &[],
            &[("page", "2"), ("pageSize", "1"), ("excludeStatus", "done")],
            None,
        )
        .await;
    let overdue = contract
        .success(
            &app,
            "listMyTasks",
            &[],
            &[("dueDateBucket", "overdue"), ("pageSize", "1")],
            None,
        )
        .await;
    assert_eq!(ids(&overdue), [PARENT], "{overdue}");
    contract
        .success(
            &app,
            "listMyTasks",
            &[],
            &[
                ("search", "homepage"),
                ("status", "in_progress"),
                ("priority", "high"),
                ("projectId", PROJECT),
            ],
            None,
        )
        .await;

    // A task and its subtasks.
    let task = contract
        .success(&app, "getTask", &[("id", PARENT)], &[], None)
        .await;
    assert_eq!(task["data"]["subtaskCount"], 1, "{task}");
    let subtasks = contract
        .success(&app, "listSubtasks", &[("id", PARENT)], &[], None)
        .await;
    assert_eq!(ids(&subtasks), ["task_contract_flow_c"], "{subtasks}");

    // The task form: labels (and a new one, then the same name again),
    // the project's members, a new task and an edit.
    let labels = contract
        .success(&app, "listLabels", &[], &[("limit", "100")], None)
        .await;
    assert!(ids(&labels).contains(&LABEL), "{labels}");
    let label = contract
        .success(
            &app,
            "createLabel",
            &[],
            &[],
            Some(&json!({ "name": "Contract flow feature", "color": "#3b82f6" })),
        )
        .await;
    let label_id = label["data"]["id"].as_str().expect("label id").to_owned();
    let duplicate = contract
        .failure(
            &app,
            "createLabel",
            &[],
            Some(&json!({ "name": "Contract flow feature", "color": "#3b82f6" })),
        )
        .await;
    assert_eq!(duplicate.status, 409);
    let members = contract
        .success(
            &app,
            "listProjectMembers",
            &[],
            &[("projectId", PROJECT)],
            None,
        )
        .await;
    assert_eq!(
        members["data"][0]["user"]["name"], "Flo Contract",
        "{members}"
    );
    let created = contract
        .success(
            &app,
            "createTask",
            &[("projectId", PROJECT)],
            &[],
            Some(&json!({
                "title": "Launch checklist",
                "description": "Everything before go-live",
                "status": "todo",
                "priority": "urgent",
                "type": "task",
                "startDate": "2026-12-01",
                "dueDate": "2026-12-10",
                "estimatedHours": "1.5",
                "labels": [LABEL, label_id],
                "assigneeId": USER,
                "assigneeIds": [USER],
                "isBillable": true,
            })),
        )
        .await;
    let new_task = created["data"]["id"].as_str().expect("task id").to_owned();
    contract
        .success(
            &app,
            "createTask",
            &[("projectId", PROJECT)],
            &[],
            Some(&json!({ "title": "Just a title", "type": "task", "isBillable": true })),
        )
        .await;
    let invalid = contract
        .failure(
            &app,
            "createTask",
            &[("projectId", PROJECT)],
            Some(&json!({ "title": "" })),
        )
        .await;
    assert_eq!(invalid.status, 400);
    contract
        .success(
            &app,
            "updateTask",
            &[("id", new_task.as_str())],
            &[],
            Some(&json!({
                "title": "Launch checklist v2",
                "description": "Everything",
                "status": "in_progress",
                "priority": "high",
                "startDate": "2026-12-02",
                "dueDate": "2026-12-11",
                "estimatedHours": "2",
                "labels": [LABEL],
                "assigneeId": USER,
                "assigneeIds": [USER],
            })),
        )
        .await;
    contract
        .success(
            &app,
            "updateTask",
            &[("id", new_task.as_str())],
            &[],
            Some(&json!({ "title": "Launch checklist v3", "labels": [], "assigneeIds": [] })),
        )
        .await;
    let status = contract
        .success(
            &app,
            "updateTaskStatus",
            &[("id", new_task.as_str())],
            &[],
            Some(&json!({ "status": "done" })),
        )
        .await;
    assert_eq!(status["data"]["status"], "done", "{status}");

    // The timer: none, started, a second start refused, running, stopped;
    // started again and discarded.
    let none = contract
        .success(&app, "getRunningTimer", &[], &[], None)
        .await;
    assert!(none["data"].is_null(), "{none}");
    let timer = json!({ "projectId": PROJECT, "taskId": PARENT });
    contract
        .success(&app, "startTimer", &[], &[], Some(&timer))
        .await;
    let again = contract
        .failure(&app, "startTimer", &[], Some(&timer))
        .await;
    assert_eq!(again.status, 409);
    let running = contract
        .success(&app, "getRunningTimer", &[], &[], None)
        .await;
    assert_eq!(running["data"]["taskId"], PARENT, "{running}");
    contract
        .success(
            &app,
            "stopTimer",
            &[],
            &[],
            Some(&json!({ "timeZone": "Europe/Amsterdam" })),
        )
        .await;
    contract
        .success(
            &app,
            "startTimer",
            &[],
            &[],
            Some(&json!({ "projectId": PROJECT })),
        )
        .await;
    contract.success(&app, "discardTimer", &[], &[], None).await;

    // Time logged by hand, and more than a day refused.
    contract
        .success(
            &app,
            "createTimeEntry",
            &[],
            &[],
            Some(&json!({
                "projectId": PROJECT,
                "taskId": PARENT,
                "date": "2026-11-30",
                "duration": 45,
                "description": "Review",
            })),
        )
        .await;
    let too_long = contract
        .failure(
            &app,
            "createTimeEntry",
            &[],
            Some(&json!({ "projectId": PROJECT, "taskId": PARENT, "date": "2026-11-30", "duration": 1500 })),
        )
        .await;
    assert_eq!(too_long.status, 400);

    // The time logged on a task, and a week of My time.
    let on_task = contract
        .success(
            &app,
            "listTimeEntries",
            &[],
            &[("taskId", PARENT), ("limit", "500")],
            None,
        )
        .await;
    assert!(ids(&on_task).contains(&"time_contract_flow_a"), "{on_task}");
    let week = contract
        .success(
            &app,
            "listTimeEntries",
            &[],
            &[
                ("fromDate", "2026-11-23"),
                ("toDate", "2026-11-30"),
                ("limit", "500"),
            ],
            None,
        )
        .await;
    assert!(ids(&week).contains(&"time_contract_flow_b"), "{week}");
    contract
        .success(
            &app,
            "listTimeEntries",
            &[],
            &[("projectId", PROJECT), ("page", "1"), ("limit", "1")],
            None,
        )
        .await;

    sqlx::raw_sql(CLEAN).execute(&db).await.expect("clean");
    contract.finish_only(&[
        "listProjects",
        "getProject",
        "listProjectTasks",
        "listEpics",
        "listSprints",
        "listProjectStages",
        "listMyTasks",
        "getTask",
        "listSubtasks",
        "listLabels",
        "createLabel",
        "listProjectMembers",
        "createTask",
        "updateTask",
        "updateTaskStatus",
        "getRunningTimer",
        "startTimer",
        "stopTimer",
        "discardTimer",
        "createTimeEntry",
        "listTimeEntries",
    ]);
}
