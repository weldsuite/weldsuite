//! What the lists say about people when a workspace has more of them than one
//! page of the directory holds: a department names its head, an announcement's
//! read list carries department and photo, the sick reports filter on a
//! period, and one member can be looked up among the available ones.
//!
//! Runs when `WELDSUITE_TEST_TENANT_URL` is set; otherwise returns early. The
//! test's rows have ids starting `hr_pl_`, replaced at its start.

use std::sync::Arc;

use axum::Router;
use axum::body::Body;
use http::{Request, StatusCode};
use serde_json::Value;
use tower::ServiceExt as _;
use weldsuite_auth::AuthContext;
use weldsuite_catalogs::permission_keys::{
    ABSENCES_READ, ANNOUNCEMENTS_READ, EMPLOYEES_READ, EMPLOYEES_UPDATE,
};
use weldsuite_db::{PgPool, Tenant, WorkspaceRestrictions, master_pool};
use weldsuite_events::{EntityEventPublisher, TaskTracker};
use weldsuite_hr::HrState;
use weldsuite_permissions::{
    MemberRow, PermissionGate, PermissionQueries, Permissions, ResolvedPermissions,
};

const USER: &str = "user_hr_people_on_lists";
const WORKSPACE: &str = "ws_hr_people_on_lists";

const CLEANUP: &str = r"
delete from hr_announcement_reads where announcement_id like 'hr\_pl\_%';
delete from hr_announcements where id like 'hr\_pl\_%';
delete from hr_absences where id like 'hr\_pl\_%';
delete from hr_employees where id like 'hr\_pl\_%';
delete from hr_departments where id like 'hr\_pl\_%';
delete from workspace_members where id like 'hr\_pl\_%';
delete from entities where id like 'hr\_pl\_%';
";

const FIXTURES: &str = r#"
insert into entities (id, name, jurisdiction_code, base_currency, access_restricted) values
    ('hr_pl_entity', 'Restricted BV', 'NL', 'EUR', true);
insert into workspace_members (id, user_id, email, name, role, status, member_type) values
    ('hr_pl_wm_1', 'user_hr_pl_free', 'free.hr-pl@example.test', 'Zoe Free', 'MEMBER', 'ACTIVE', 'INTERNAL'),
    ('hr_pl_wm_2', 'user_hr_pl_other', 'other.hr-pl@example.test', 'Abe Other', 'MEMBER', 'ACTIVE', 'INTERNAL');
insert into hr_departments (id, name, head_employee_id) values
    ('hr_pl_dept', 'People on lists', 'hr_pl_emp_head'),
    ('hr_pl_dept_restricted', 'People on lists, restricted', 'hr_pl_emp_restricted'),
    ('hr_pl_dept_none', 'People on lists, no head', null);
insert into hr_employees (id, first_name, last_name, preferred_name, email, avatar_url, department_id, user_id, legal_entity_id, employment_type, status) values
    ('hr_pl_emp_head', 'Zacharias', 'Zwart', 'Zach', 'zach.hr-pl@example.test', 'https://example.test/zach.png', 'hr_pl_dept', 'user_hr_pl_head', null, 'full_time', 'active'),
    ('hr_pl_emp_restricted', 'Rae', 'Restricted', null, 'rae.hr-pl@example.test', null, 'hr_pl_dept_restricted', 'user_hr_pl_rae', 'hr_pl_entity', 'full_time', 'active');
insert into hr_announcements (id, title, body, department_ids, published_at) values
    ('hr_pl_ann', 'Hello', 'Hello all', '["hr_pl_dept"]', now()),
    ('hr_pl_ann_restricted', 'Hello', 'Hello all', '["hr_pl_dept_restricted"]', now());
insert into hr_absences (id, employee_id, start_date, end_date, first_day) values
    ('hr_pl_abs_before', 'hr_pl_emp_head', '2025-01-06', '2025-01-10', 'full'),
    ('hr_pl_abs_touches', 'hr_pl_emp_head', '2025-02-24', '2025-03-03', 'full'),
    ('hr_pl_abs_after', 'hr_pl_emp_head', '2025-03-20', '2025-03-21', 'full'),
    ('hr_pl_abs_open', 'hr_pl_emp_head', '2025-04-01', null, 'full');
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

/// `/api/weldhr` for someone with exactly these permissions: the owner, for
/// whom every legal entity is in reach whatever other tests left in the shared
/// tenant database, or a member.
fn app(db: &PgPool, is_owner: bool, permissions: &[&str]) -> Router {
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
                    user_id: USER.to_owned(),
                    org_id: None,
                    session_id: "sess_hr_people_on_lists".to_owned(),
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
                    USER.to_owned(),
                ));
                next.run(request)
            },
        ))
}

async fn data(app: &Router, path: &str) -> Vec<Value> {
    let request = Request::get(format!("/api/weldhr{path}"))
        .body(Body::empty())
        .expect("request");
    let response = app.clone().oneshot(request).await.expect("response");
    let status = response.status();
    let body = axum::body::to_bytes(response.into_body(), usize::MAX)
        .await
        .expect("body");
    let body: Value = serde_json::from_slice(&body).expect("JSON");
    assert_eq!(status, StatusCode::OK, "{path}: {body}");
    body["data"].as_array().expect("a list").clone()
}

fn ids(rows: &[Value]) -> Vec<&str> {
    rows.iter().filter_map(|row| row["id"].as_str()).collect()
}

/// The head's name in a department of the list.
fn head<'a>(departments: &'a [Value], id: &str) -> &'a Value {
    let row = departments.iter().find(|row| row["id"] == id);
    &row.expect("the department")["headEmployeeName"]
}

#[tokio::test]
async fn lists_name_people_without_the_directory() {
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
    let hr = app(
        &db,
        true,
        &[
            ABSENCES_READ,
            ANNOUNCEMENTS_READ,
            EMPLOYEES_READ,
            EMPLOYEES_UPDATE,
        ],
    );

    let departments = data(&hr, "/departments").await;
    assert_eq!(head(&departments, "hr_pl_dept"), "Zach Zwart");
    assert_eq!(
        head(&departments, "hr_pl_dept_restricted"),
        "Rae Restricted"
    );
    assert!(head(&departments, "hr_pl_dept_none").is_null());

    let reads = data(&hr, "/announcements/hr_pl_ann/reads").await;
    assert_eq!(reads.len(), 1, "{reads:?}");
    assert_eq!(reads[0]["departmentName"], "People on lists");
    assert_eq!(reads[0]["avatarUrl"], "https://example.test/zach.png");
    assert_eq!(reads[0]["userId"], "user_hr_pl_head");

    // Without the directory, the names only.
    let reader = app(&db, true, &[ANNOUNCEMENTS_READ]);
    let reads = data(&reader, "/announcements/hr_pl_ann/reads").await;
    assert_eq!(reads[0]["employeeName"], "Zach Zwart");
    assert!(reads[0]["departmentName"].is_null(), "{reads:?}");
    assert!(reads[0]["userId"].is_null(), "{reads:?}");

    // A member outside a restricted legal entity learns nothing about its people.
    let member = app(&db, false, &[ANNOUNCEMENTS_READ, EMPLOYEES_READ]);
    let departments = data(&member, "/departments").await;
    assert!(head(&departments, "hr_pl_dept_restricted").is_null());
    let path = "/announcements/hr_pl_ann_restricted/reads";
    let reads = data(&member, path).await;
    assert_eq!(reads.len(), 1, "{reads:?}");
    assert!(reads[0]["departmentName"].is_null(), "{reads:?}");
    assert!(reads[0]["userId"].is_null(), "{reads:?}");
    let reads = data(&hr, path).await;
    assert_eq!(reads[0]["userId"], "user_hr_pl_rae");

    let sick = |query: &'static str| {
        let hr = hr.clone();
        async move { data(&hr, &format!("/absences?employeeId=hr_pl_emp_head{query}")).await }
    };
    assert_eq!(sick("").await.len(), 4);
    let march = sick("&from=2025-03-03&to=2025-03-09").await;
    assert_eq!(ids(&march), ["hr_pl_abs_touches"]);
    // A report without an end runs through every later period.
    let later = sick("&from=2026-01-05&to=2026-01-11").await;
    assert_eq!(ids(&later), ["hr_pl_abs_open"]);

    let one = data(
        &hr,
        "/employees/available-members?limit=1&userId=user_hr_pl_free",
    )
    .await;
    assert_eq!(one.len(), 1, "{one:?}");
    assert_eq!(one[0]["name"], "Zoe Free");

    // The restricted entity would change what other tests' members may see.
    sqlx::raw_sql(CLEANUP).execute(&db).await.expect("cleanup");
}
