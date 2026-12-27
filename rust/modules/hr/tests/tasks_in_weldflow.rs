//! Checklist tasks as `WeldFlow` tasks: made for whoever has to do them,
//! completed in either place, moved, taken away and cancelled along with the
//! checklist, and never overwriting what someone changed in `WeldFlow`.
//!
//! Runs when `WELDSUITE_TEST_TENANT_URL` is set; otherwise returns early. The
//! test's rows have ids starting `hr_wf_`, replaced at its start.

#![allow(
    clippy::disallowed_methods,
    reason = "test fixtures are written in SQL"
)]

use std::sync::Arc;

use axum::Router;
use axum::body::Body;
use http::{Request, StatusCode};
use serde_json::{Value, json};
use sqlx::Row as _;
use tower::ServiceExt as _;
use weldsuite_auth::AuthContext;
use weldsuite_catalogs::permission_keys::{EMPLOYEES_READ, EMPLOYEES_SELF, EMPLOYEES_UPDATE};
use weldsuite_db::{PgPool, Tenant, WorkspaceRestrictions, master_pool};
use weldsuite_events::{EntityEventPublisher, TaskTracker};
use weldsuite_flow_domain::hr_tasks::{hr_task_id, may_open_hr_task};
use weldsuite_hr::{HrState, HrTasksSubscriber};
use weldsuite_permissions::{
    MemberRow, PermissionGate, PermissionQueries, Permissions, ResolvedPermissions,
};
use weldsuite_ports::{
    BatchHandler, BoxFuture, Delivery, Disposition, DynEventBus, RecordingEventBus,
};
use weldsuite_subscribers::{ResolvedTenant, TenantError, Tenants};

const HR: &str = "user_hr_wf_hr";
const HIRE: &str = "user_hr_wf_hire";
const COLLEAGUE: &str = "user_hr_wf_colleague";
const WORKSPACE: &str = "ws_hr_wf";

const CLEANUP: &str = r"
delete from tasks where source_type = 'hr_checklist_task' and source_id in
    (select id from hr_checklist_tasks where employee_id like 'hr\_wf\_%');
delete from hr_checklist_tasks where employee_id like 'hr\_wf\_%';
delete from hr_checklists where employee_id like 'hr\_wf\_%';
delete from hr_checklist_templates where id like 'hr\_wf\_%';
delete from hr_employees where id like 'hr\_wf\_%';
delete from workspace_members where id like 'hr\_wf\_%';
";

const FIXTURES: &str = r#"
insert into workspace_members (id, user_id, email, name, role, status, member_type) values
    ('hr_wf_wm_1', 'user_hr_wf_hire', 'zach.hr-wf@example.test', 'Zach Zwart', 'MEMBER', 'ACTIVE', 'INTERNAL'),
    ('hr_wf_wm_2', 'user_hr_wf_colleague', 'zz.hr-wf@example.test', 'Zach Zwart', 'MEMBER', 'ACTIVE', 'INTERNAL');
insert into hr_employees (id, first_name, last_name, email, user_id, employment_type, status) values
    ('hr_wf_emp', 'Zach', 'Zwart', 'zach.hr-wf@example.test', 'user_hr_wf_hire', 'full_time', 'active');
insert into hr_checklist_templates (id, name, kind, items) values
    ('hr_wf_template', 'New colleague', 'onboarding', '[
        {"id": "a", "title": "Fill in your profile", "assigneeRole": "employee", "dueOffsetDays": 2, "visibleToEmployee": true},
        {"id": "b", "title": "Order a laptop", "assigneeRole": "it", "dueOffsetDays": 0, "visibleToEmployee": false},
        {"id": "c", "title": "Plan a surprise", "assigneeRole": "employee", "dueOffsetDays": 0, "visibleToEmployee": false}
    ]');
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

/// `/api/weldhr` for `user` with exactly these permissions.
fn app(db: &PgPool, user: &'static str, permissions: &[&str]) -> Router {
    let state = HrState {
        events: EntityEventPublisher::new(None, TaskTracker::new()),
        realtime: None,
        files: None,
        mail: None,
        http: None,
        master: None,
        books: None,
    };
    let gate = Arc::new(PermissionGate::new(|_| Ok(NoQueries)));
    let is_owner = user == HR;
    let resolved = ResolvedPermissions {
        permissions: permissions.iter().map(|key| (*key).to_owned()).collect(),
        role: if is_owner { "OWNER" } else { "MEMBER" }.to_owned(),
        is_owner,
        ..ResolvedPermissions::default()
    };
    let db = db.clone();
    Router::new()
        .nest("/api/weldhr", weldsuite_hr::router(state, &gate))
        .layer(axum::middleware::from_fn(
            move |mut request: axum::extract::Request, next: axum::middleware::Next| {
                let extensions = request.extensions_mut();
                extensions.insert(AuthContext {
                    user_id: user.to_owned(),
                    org_id: None,
                    session_id: "sess_hr_wf".to_owned(),
                    factor_verification_age: None,
                });
                extensions.insert(Tenant {
                    workspace_id: WORKSPACE.to_owned(),
                    clerk_org_id: None,
                    db: db.clone(),
                    suspended: false,
                    restrictions: WorkspaceRestrictions::default(),
                });
                extensions.insert(Permissions::new(
                    resolved.clone(),
                    None,
                    false,
                    user.to_owned(),
                ));
                next.run(request)
            },
        ))
}

async fn call(app: &Router, method: &str, path: &str, body: Value) -> Value {
    let request = Request::builder()
        .method(method)
        .uri(format!("/api/weldhr{path}"))
        .header("content-type", "application/json")
        .body(Body::from(body.to_string()))
        .expect("request");
    let response = app.clone().oneshot(request).await.expect("response");
    let status = response.status();
    let body = axum::body::to_bytes(response.into_body(), usize::MAX)
        .await
        .expect("body");
    assert!(
        status.is_success(),
        "{method} {path}: {status} {}",
        String::from_utf8_lossy(&body)
    );
    if status == StatusCode::NO_CONTENT {
        return Value::Null;
    }
    serde_json::from_slice(&body).expect("JSON")
}

/// The `WeldFlow` task of a checklist task: title, assignee, status and
/// whether it is deleted.
#[derive(Debug, PartialEq)]
struct Task {
    title: String,
    assignee: Option<String>,
    status: String,
    due: Option<String>,
    deleted: bool,
}

async fn task(db: &PgPool, hr_task: &str) -> Option<Task> {
    sqlx::query(
        "select title, assignee_id, status, to_char(due_date, 'YYYY-MM-DD HH24:MI') as due, \
         deleted_at is not null as deleted from tasks where id = $1",
    )
    .bind(hr_task_id(hr_task))
    .fetch_optional(db)
    .await
    .expect("task")
    .map(|row| Task {
        title: row.get("title"),
        assignee: row.get("assignee_id"),
        status: row.get("status"),
        due: row.get("due"),
        deleted: row.get("deleted"),
    })
}

async fn hr_task(db: &PgPool, checklist: &str, title: &str) -> String {
    sqlx::query_scalar("select id from hr_checklist_tasks where checklist_id = $1 and title = $2")
        .bind(checklist)
        .bind(title)
        .fetch_one(db)
        .await
        .expect("checklist task")
}

async fn completed_by(db: &PgPool, hr_task: &str) -> Option<String> {
    sqlx::query_scalar(
        "select completed_by from hr_checklist_tasks where id = $1 and completed_at is not null",
    )
    .bind(hr_task)
    .fetch_optional(db)
    .await
    .expect("checklist task")
    .flatten()
}

struct OneTenant(PgPool);

impl Tenants for OneTenant {
    fn tenant<'a>(
        &'a self,
        reference: &'a str,
    ) -> BoxFuture<'a, Result<ResolvedTenant, TenantError>> {
        Box::pin(async move {
            Ok(ResolvedTenant {
                workspace_id: reference.to_owned(),
                clerk_org_id: None,
                db: self.0.clone(),
            })
        })
    }

    fn hub_key<'a>(&'a self, reference: &'a str) -> BoxFuture<'a, Result<String, TenantError>> {
        Box::pin(async move { Ok(reference.to_owned()) })
    }
}

/// Set the status in `WeldFlow`, and deliver the event that says so. Answers
/// the events the subscriber published.
async fn set_in_weldflow(db: &PgPool, hr_task: &str, status: &str, user: &str) -> Vec<String> {
    let id = hr_task_id(hr_task);
    sqlx::query("update tasks set status = $2 where id = $1")
        .bind(&id)
        .bind(status)
        .execute(db)
        .await
        .expect("update");
    let bus = Arc::new(RecordingEventBus::new());
    let subscriber = HrTasksSubscriber::new(
        Arc::new(OneTenant(db.clone())),
        EntityEventPublisher::new(
            Some(Arc::clone(&bus) as Arc<dyn DynEventBus>),
            TaskTracker::new(),
        ),
    );
    let payload = json!({
        "eventId": "evt_hr_wf",
        "entityType": "project_task",
        "action": "updated",
        "entityId": id,
        "changes": { "status": { "old": "todo", "new": status } },
        "data": { "id": id },
        "metadata": { "workspaceId": WORKSPACE, "userId": user },
    });
    let delivery = Delivery {
        subject: "entity-events.project_task.updated".to_owned(),
        payload: payload.to_string().into_bytes(),
        attempt: 1,
        deferrals: 0,
    };
    let done = subscriber.handle(std::slice::from_ref(&delivery)).await;
    assert!(matches!(done.as_slice(), [Disposition::Ack]), "{done:?}");
    bus.payloads()
        .iter()
        .map(|event| format!("{}:{}", text(event, "entityType"), text(event, "action")))
        .collect()
}

fn text<'a>(value: &'a Value, key: &str) -> &'a str {
    value[key].as_str().unwrap_or_default()
}

#[tokio::test]
#[allow(clippy::too_many_lines)]
async fn a_checklist_task_is_a_weldflow_task() {
    let Ok(url) = std::env::var("WELDSUITE_TEST_TENANT_URL") else {
        eprintln!("WELDSUITE_TEST_TENANT_URL not set; skipping");
        return;
    };
    let db = master_pool(&url, 2).expect("tenant pool");
    sqlx::raw_sql(CLEANUP).execute(&db).await.expect("cleanup");
    sqlx::raw_sql(FIXTURES)
        .execute(&db)
        .await
        .expect("fixtures");
    let hr = app(&db, HR, &[EMPLOYEES_READ, EMPLOYEES_UPDATE]);
    let hire = app(&db, HIRE, &[EMPLOYEES_SELF]);

    let started = call(
        &hr,
        "POST",
        "/checklists",
        json!({ "employeeId": "hr_wf_emp", "templateId": "hr_wf_template", "anchorDate": "2027-01-04" }),
    )
    .await;
    let checklist = text(&started["data"], "id").to_owned();
    let profile = hr_task(&db, &checklist, "Fill in your profile").await;
    let laptop = hr_task(&db, &checklist, "Order a laptop").await;
    let surprise = hr_task(&db, &checklist, "Plan a surprise").await;

    // The employee's own task is there; the one nobody has is not, nor the
    // one they may not know about.
    let own = task(&db, &profile).await.expect("the employee's task");
    assert_eq!(own.title, "Fill in your profile");
    assert_eq!(own.assignee.as_deref(), Some(HIRE));
    assert_eq!(own.status, "todo");
    assert_eq!(own.due.as_deref(), Some("2027-01-06 00:00"));
    assert_eq!(task(&db, &laptop).await, None);
    assert_eq!(task(&db, &surprise).await, None);

    // Only the people on it may open it.
    let id = hr_task_id(&profile);
    for (user, open) in [(HIRE, true), (HR, true), (COLLEAGUE, false)] {
        let may = may_open_hr_task(&db, user, &id).await.expect("query");
        assert_eq!(may, open, "{user}");
    }

    // Assigned: a colleague's task names the employee.
    let laptop_path = format!("/checklists/tasks/{laptop}");
    call(
        &hr,
        "PATCH",
        &laptop_path,
        json!({ "assigneeUserId": COLLEAGUE }),
    )
    .await;
    let assigned = task(&db, &laptop).await.expect("the colleague's task");
    assert_eq!(assigned.title, "Order a laptop · Zach Zwart");
    assert_eq!(assigned.assignee.as_deref(), Some(COLLEAGUE));

    // Completed and reopened in WeldHR, by HR and by the employee.
    call(&hr, "PATCH", &laptop_path, json!({ "completed": true })).await;
    assert_eq!(task(&db, &laptop).await.expect("task").status, "done");
    call(&hr, "PATCH", &laptop_path, json!({ "completed": false })).await;
    assert_eq!(task(&db, &laptop).await.expect("task").status, "todo");
    let complete = format!("/me/tasks/{profile}/complete");
    call(&hire, "POST", &complete, json!({})).await;
    assert_eq!(task(&db, &profile).await.expect("task").status, "done");
    call(&hire, "POST", &format!("{complete}?undo=true"), json!({})).await;
    assert_eq!(task(&db, &profile).await.expect("task").status, "todo");

    // Completed in WeldFlow, as the one who did it; again changes nothing.
    let events = set_in_weldflow(&db, &laptop, "done", COLLEAGUE).await;
    assert_eq!(events, ["hr_checklist:updated"]);
    assert_eq!(completed_by(&db, &laptop).await.as_deref(), Some(COLLEAGUE));
    let again = set_in_weldflow(&db, &laptop, "done", COLLEAGUE).await;
    assert!(again.is_empty(), "{again:?}");
    // Cancelled in WeldFlow says nothing about the checklist; reopened does.
    set_in_weldflow(&db, &laptop, "cancelled", COLLEAGUE).await;
    assert!(completed_by(&db, &laptop).await.is_some());
    set_in_weldflow(&db, &laptop, "in_progress", COLLEAGUE).await;
    assert_eq!(completed_by(&db, &laptop).await, None);

    // What someone changed in WeldFlow stays when HR changes something else.
    sqlx::query("update tasks set title = 'Laptop, 14 inch' where id = $1")
        .bind(hr_task_id(&laptop))
        .execute(&db)
        .await
        .expect("rename");
    call(
        &hr,
        "PATCH",
        &laptop_path,
        json!({ "dueDate": "2027-01-08" }),
    )
    .await;
    let moved = task(&db, &laptop).await.expect("task");
    assert_eq!(moved.title, "Laptop, 14 inch");
    assert_eq!(moved.due.as_deref(), Some("2027-01-08 00:00"));
    assert_eq!(moved.status, "in_progress");

    // Nobody has it any more, then someone again.
    call(
        &hr,
        "PATCH",
        &laptop_path,
        json!({ "assigneeUserId": null }),
    )
    .await;
    assert!(task(&db, &laptop).await.expect("task").deleted);
    call(
        &hr,
        "PATCH",
        &laptop_path,
        json!({ "assigneeUserId": COLLEAGUE }),
    )
    .await;
    let back = task(&db, &laptop).await.expect("task");
    assert!(!back.deleted);
    assert_eq!(back.assignee.as_deref(), Some(COLLEAGUE));
    assert_eq!(back.title, "Order a laptop · Zach Zwart");

    // Deleted by the person themselves: another change does not bring it back.
    sqlx::query("update tasks set deleted_at = now() where id = $1")
        .bind(hr_task_id(&laptop))
        .execute(&db)
        .await
        .expect("delete");
    call(
        &hr,
        "PATCH",
        &laptop_path,
        json!({ "title": "Order a big laptop" }),
    )
    .await;
    assert!(task(&db, &laptop).await.expect("task").deleted);
    call(&hr, "PATCH", &laptop_path, json!({ "assigneeUserId": HR })).await;
    assert!(!task(&db, &laptop).await.expect("task").deleted);

    // The employee turns out to be another member: their own task moves along,
    // also one from before they were a member, which names nobody.
    sqlx::query("update hr_checklist_tasks set assignee_user_id = null where id = $1")
        .bind(&profile)
        .execute(&db)
        .await
        .expect("no member yet");
    for user in [COLLEAGUE, HIRE] {
        let link = json!({ "userId": user });
        call(&hr, "PATCH", "/employees/hr_wf_emp", link).await;
        let own = task(&db, &profile).await.expect("task");
        assert_eq!(own.assignee.as_deref(), Some(user));
        assert_eq!(own.title, "Fill in your profile");
    }

    // Deleted from the checklist, and the checklist cancelled.
    call(&hr, "DELETE", &laptop_path, json!({})).await;
    assert!(task(&db, &laptop).await.expect("task").deleted);
    call(
        &hr,
        "POST",
        &format!("/checklists/{checklist}/cancel"),
        json!({}),
    )
    .await;
    let cancelled = task(&db, &profile).await.expect("task");
    assert_eq!(
        (cancelled.status.as_str(), cancelled.deleted),
        ("cancelled", false)
    );
    let events = set_in_weldflow(&db, &profile, "done", HIRE).await;
    assert!(events.is_empty(), "{events:?}");

    sqlx::raw_sql(CLEANUP).execute(&db).await.expect("cleanup");
}
