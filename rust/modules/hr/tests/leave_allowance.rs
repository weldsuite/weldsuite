//! An employee's own leave allowance: set for one year, and taken away again
//! with `days: null`, which brings back the leave type's default or unlimited.
//!
//! Runs when `WELDSUITE_TEST_TENANT_URL` is set; otherwise returns early. The
//! test's rows have ids starting `hr_la_`, replaced at its start.

use std::sync::Arc;

use axum::Router;
use axum::body::Body;
use http::{Request, StatusCode};
use serde_json::{Value, json};
use tower::ServiceExt as _;
use weldsuite_auth::AuthContext;
use weldsuite_catalogs::permission_keys::{LEAVE_READ, LEAVE_UPDATE};
use weldsuite_db::{PgPool, Tenant, WorkspaceRestrictions, master_pool};
use weldsuite_events::{EntityEventPublisher, TaskTracker};
use weldsuite_hr::HrState;
use weldsuite_permissions::{
    MemberRow, PermissionGate, PermissionQueries, Permissions, ResolvedPermissions,
};

const USER: &str = "user_hr_leave_allowance";
const WORKSPACE: &str = "ws_hr_leave_allowance";

const CLEANUP: &str = r"
delete from hr_leave_allowances where employee_id like 'hr\_la\_%';
delete from hr_leave_types where id like 'hr\_la\_%';
delete from hr_employees where id like 'hr\_la\_%';
";

const FIXTURES: &str = r"
insert into hr_employees (id, first_name, last_name, email, employment_type, status) values
    ('hr_la_emp', 'Lea', 'Allowance', 'lea.hr-la@example.test', 'full_time', 'active');
insert into hr_leave_types (id, name, is_paid, requires_approval, default_allowance_days, over_allowance, is_active) values
    ('hr_la_holiday', 'Holiday (allowance test)', true, true, 25, 'allow', true),
    ('hr_la_parental', 'Parental (allowance test)', true, true, null, 'allow', true);
";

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

/// `/api/weldhr` for the owner, for whom every legal entity is in reach
/// whatever other tests left in the shared tenant database.
fn app(db: &PgPool) -> Router {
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
        permissions: [LEAVE_READ, LEAVE_UPDATE]
            .map(str::to_owned)
            .into_iter()
            .collect(),
        role: "OWNER".to_owned(),
        is_owner: true,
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
                    session_id: "sess_hr_leave_allowance".to_owned(),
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

async fn send(app: &Router, request: Request<Body>) -> (StatusCode, Value) {
    let response = app.clone().oneshot(request).await.expect("response");
    let status = response.status();
    let body = axum::body::to_bytes(response.into_body(), usize::MAX)
        .await
        .expect("body");
    (status, serde_json::from_slice(&body).expect("JSON"))
}

async fn set(app: &Router, leave_type: &str, year: i32, days: Value) -> StatusCode {
    let body =
        json!({ "employeeId": "hr_la_emp", "leaveTypeId": leave_type, "year": year, "days": days });
    let request = Request::put("/api/weldhr/leave-allowances")
        .header("content-type", "application/json")
        .body(Body::from(body.to_string()))
        .expect("request");
    send(app, request).await.0
}

/// The allowance of `leave_type` in the year's balances.
async fn allowance(app: &Router, leave_type: &str, year: i32) -> Value {
    let path = format!("/api/weldhr/leave-allowances/balances/hr_la_emp?year={year}");
    let request = Request::get(path).body(Body::empty()).expect("request");
    let (status, body) = send(app, request).await;
    assert_eq!(status, StatusCode::OK, "{body}");
    let balances = body["data"].as_array().expect("a list");
    let balance = balances.iter().find(|b| b["leaveTypeId"] == leave_type);
    balance.expect("the leave type")["allowance"].clone()
}

#[tokio::test]
async fn an_own_allowance_can_be_taken_away_again() {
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
    let hr = app(&db);

    assert!(allowance(&hr, "hr_la_parental", 2026).await.is_null());
    assert_eq!(allowance(&hr, "hr_la_holiday", 2026).await, 25);

    for year in [2026, 2027] {
        for leave_type in ["hr_la_parental", "hr_la_holiday"] {
            let status = set(&hr, leave_type, year, json!(10)).await;
            assert_eq!(status, StatusCode::OK);
            assert_eq!(allowance(&hr, leave_type, year).await, 10);
        }
    }

    // Back to unlimited and to the type's default, for that year only.
    for leave_type in ["hr_la_parental", "hr_la_holiday"] {
        let status = set(&hr, leave_type, 2026, Value::Null).await;
        assert_eq!(status, StatusCode::OK);
        assert_eq!(allowance(&hr, leave_type, 2027).await, 10);
    }
    assert!(allowance(&hr, "hr_la_parental", 2026).await.is_null());
    assert_eq!(allowance(&hr, "hr_la_holiday", 2026).await, 25);

    let status = set(&hr, "hr_la_holiday", 2026, json!(-1)).await;
    assert_eq!(status, StatusCode::BAD_REQUEST);

    sqlx::raw_sql(CLEANUP).execute(&db).await.expect("cleanup");
}
