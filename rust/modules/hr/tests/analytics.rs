//! WeldHR's Analytics overview and metrics (`/api/weldhr/analytics/overview`,
//! `/api/weldhr/analytics/metrics`; ADR EVT-023) through the hr router, with the
//! session, tenant and permission layers a request carries.
//!
//! These run on
//! the real tenant schema when `WELDSUITE_TEST_TENANT_URL` is set and
//! returns early otherwise. The database is shared: the test's rows have ids
//! starting `wha_`, replaced at its start and removed at its end, and the
//! numbers are asked for them with a filter.

#![allow(
    clippy::disallowed_methods,
    reason = "test fixtures are written in SQL"
)]

use std::sync::Arc;

use axum::Router;
use axum::body::{Body, to_bytes};
use http::{Request, StatusCode};
use serde_json::{Value, json};
use tower::ServiceExt as _;
use weldsuite_auth::AuthContext;
use weldsuite_db::{PgPool, Tenant, WorkspaceRestrictions, master_pool};
use weldsuite_events::{EntityEventPublisher, TaskTracker};
use weldsuite_hr::HrState;
use weldsuite_permissions::{
    MemberRow, PermissionGate, PermissionQueries, Permissions, ResolvedPermissions,
};

const ANALYTICS_READ: &str = "weldhr:analytics:read";
const RANGE: &str = "2026-03-01..2026-03-31";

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

/// `/api/weldhr` for the owner, who sees every legal entity, or a member.
fn app(db: PgPool, is_owner: bool, permissions: &[&str]) -> Router {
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
        permissions: permissions.iter().map(|p| (*p).to_owned()).collect(),
        role: if is_owner { "OWNER" } else { "MEMBER" }.to_owned(),
        is_owner,
        ..ResolvedPermissions::default()
    };
    Router::new()
        .nest("/api/weldhr", weldsuite_hr::router(state, &gate))
        .layer(axum::middleware::from_fn(
            move |mut request: axum::extract::Request, next: axum::middleware::Next| {
                let extensions = request.extensions_mut();
                extensions.insert(AuthContext {
                    user_id: "user_hr_analytics".to_owned(),
                    org_id: None,
                    session_id: "sess_hr_analytics".to_owned(),
                    factor_verification_age: None,
                });
                extensions.insert(Tenant {
                    workspace_id: "ws_hr_analytics".to_owned(),
                    clerk_org_id: None,
                    db: db.clone(),
                    suspended: false,
                    restrictions: WorkspaceRestrictions::default(),
                });
                extensions.insert(Permissions::new(
                    resolved.clone(),
                    None,
                    false,
                    "user_hr_analytics".to_owned(),
                ));
                next.run(request)
            },
        ))
}

async fn send(app: &Router, request: Request<Body>) -> (StatusCode, Value) {
    let response = app.clone().oneshot(request).await.expect("response");
    let status = response.status();
    let bytes = to_bytes(response.into_body(), usize::MAX)
        .await
        .expect("body");
    let json = serde_json::from_slice(&bytes)
        .unwrap_or_else(|_| Value::String(String::from_utf8_lossy(&bytes).into_owned()));
    (status, json)
}

async fn overview(app: &Router, query: &str) -> (StatusCode, Value) {
    let uri = format!("/api/weldhr/analytics/overview{query}");
    send(app, Request::get(uri).body(Body::empty()).expect("request")).await
}

async fn metrics(app: &Router, body: &Value) -> (StatusCode, Value) {
    let request = Request::post("/api/weldhr/analytics/metrics")
        .header("content-type", "application/json")
        .body(Body::from(body.to_string()))
        .expect("request");
    send(app, request).await
}

/// The results of `asks` over `range`, in order.
async fn results(app: &Router, range: &str, asks: &Value) -> Vec<Value> {
    let (status, body) = metrics(app, &json!({ "range": range, "metrics": asks })).await;
    assert_eq!(status, StatusCode::OK, "{body}");
    body["data"]["results"].as_array().expect("results").clone()
}

/// Each row of a breakdown: its label and its value.
fn rows(result: &Value) -> Vec<(String, Value)> {
    let mut rows: Vec<(String, Value)> = result["breakdown"]["rows"]
        .as_array()
        .unwrap_or_else(|| panic!("no breakdown: {result}"))
        .iter()
        .map(|row| {
            let label = row["label"].as_str().expect("a label").to_owned();
            (label, row["value"].clone())
        })
        .collect();
    rows.sort_by(|a, b| a.0.cmp(&b.0));
    rows
}

fn count(value: i64) -> Value {
    json!({ "kind": "count", "value": value })
}

fn tenant() -> Option<PgPool> {
    let Ok(url) = std::env::var("WELDSUITE_TEST_TENANT_URL") else {
        eprintln!("WELDSUITE_TEST_TENANT_URL not set; skipping");
        return None;
    };
    Some(master_pool(&url, 1).expect("tenant pool"))
}

async fn run(db: &PgPool, sql: &'static str) {
    sqlx::raw_sql(sql).execute(db).await.expect("the fixtures");
}

#[tokio::test]
async fn the_overview_and_metrics_need_analytics_read() {
    let Some(db) = tenant() else { return };
    let reader = app(db, true, &["employees:read"]);
    let (status, _) = overview(&reader, "").await;
    assert_eq!(status, StatusCode::FORBIDDEN);
    let (status, _) = metrics(&reader, &json!({ "metrics": [{ "id": "hr.headcount" }] })).await;
    assert_eq!(status, StatusCode::FORBIDDEN);
}

#[tokio::test]
async fn a_bad_range_or_body_is_refused() {
    let Some(db) = tenant() else { return };
    let analyst = app(db, true, &[ANALYTICS_READ]);
    let (status, body) = overview(&analyst, "?range=last_decade").await;
    assert_eq!(status, StatusCode::BAD_REQUEST, "{body}");
    let (status, body) = metrics(&analyst, &json!({})).await;
    assert_eq!(status, StatusCode::BAD_REQUEST, "{body}");
}

const CLEANUP: &str = r"
delete from hr_leave_requests where id like 'wha\_%';
delete from hr_leave_types where id like 'wha\_%';
delete from hr_absences where id like 'wha\_%';
delete from hr_employees where id like 'wha\_%';
delete from hr_departments where id like 'wha\_%';
delete from entities where id like 'wha\_%';
";

/// One department in March: Ann all month, Bob from the 11th, Cas until the
/// 10th; Dee left on a day nobody noted and Eve is deleted. A second
/// department works for a legal entity its members must be let into.
const FIXTURES: &str = r#"
insert into entities (id, name, jurisdiction_code, base_currency, access_restricted) values
    ('wha_entity', 'Restricted BV', 'NL', 'EUR', true);
insert into hr_departments (id, name) values ('wha_dept', 'Workshop'), ('wha_dept_r', 'Board');
insert into hr_employees (id, first_name, last_name, email, department_id, legal_entity_id, employment_type, status, start_date, end_date, deleted_at) values
    ('wha_ann', 'Ann', 'A', 'ann@wha.example', 'wha_dept', null, 'full_time', 'active', '2020-01-01', null, null),
    ('wha_bob', 'Bob', 'B', 'bob@wha.example', 'wha_dept', null, 'part_time', 'active', '2026-03-11', null, null),
    ('wha_cas', 'Cas', 'C', 'cas@wha.example', 'wha_dept', null, 'full_time', 'terminated', '2020-01-01', '2026-03-10', null),
    ('wha_dee', 'Dee', 'D', 'dee@wha.example', 'wha_dept', null, 'full_time', 'terminated', '2020-01-01', null, null),
    ('wha_eve', 'Eve', 'E', 'eve@wha.example', 'wha_dept', null, 'full_time', 'active', '2026-03-01', null, now()),
    ('wha_ray', 'Ray', 'R', 'ray@wha.example', 'wha_dept_r', 'wha_entity', 'full_time', 'active', '2026-03-01', null, null);
insert into hr_absences (id, employee_id, start_date, end_date, first_day) values
    ('wha_a1', 'wha_ann', '2026-02-27', '2026-03-02', 'full'),
    ('wha_a2', 'wha_bob', '2026-03-20', null, 'full'),
    ('wha_a3', 'wha_cas', '2026-03-09', '2026-03-20', 'full'),
    ('wha_a4', 'wha_eve', '2026-03-09', '2026-03-20', 'full');
insert into hr_leave_types (id, name) values ('wha_vac', 'Vacation'), ('wha_care', 'Care');
insert into hr_leave_requests (id, employee_id, leave_type_id, start_date, end_date, days, status) values
    ('wha_l1', 'wha_ann', 'wha_vac', '2026-03-05', '2026-03-07', 2.5, 'approved'),
    ('wha_l2', 'wha_bob', 'wha_care', '2026-03-30', '2026-03-30', 1, 'approved'),
    ('wha_l3', 'wha_ann', 'wha_vac', '2026-03-23', '2026-03-31', 7, 'pending');
"#;

const EVERYTHING: [&str; 4] = [
    ANALYTICS_READ,
    "employees:read",
    "absences:read",
    "leave:read",
];

fn ratio(numerator: i64, denominator: i64) -> Value {
    #[allow(clippy::cast_precision_loss)] // a few days
    let value = (numerator as f64 / denominator as f64 * 10_000.0).round() / 10_000.0;
    json!({ "kind": "ratio", "numerator": numerator, "denominator": denominator, "value": value })
}

fn ask(id: &str, department: &str, group_by: Option<&str>) -> Value {
    let mut ask = json!({ "id": id, "filters": { "departmentId": department } });
    if let Some(group_by) = group_by {
        ask["groupBy"] = json!(group_by);
    }
    ask
}

async fn count_the_department(db: &PgPool) {
    let owner = app(db.clone(), true, &EVERYTHING);
    let found = results(
        &owner,
        RANGE,
        &json!([
            ask("hr.headcount", "wha_dept", None),
            ask("hr.new_hires", "wha_dept", None),
            ask("hr.leavers", "wha_dept", None),
            ask("hr.absence_rate", "wha_dept", None),
            ask("hr.sick_reports", "wha_dept", None),
            ask("hr.leave_days", "wha_dept", None),
        ]),
    )
    .await;
    let values: Vec<&Value> = found.iter().map(|result| &result["value"]).collect();
    // Employed: 31 + 21 + 10 days; sick: 2 + 12 + 2 of them.
    assert_eq!(
        values,
        [
            &count(2),
            &count(1),
            &count(1),
            &ratio(16, 62),
            &count(2),
            &count(4),
        ]
    );

    let found = results(
        &owner,
        RANGE,
        &json!([
            ask("hr.absence_rate", "wha_dept", Some("employment_type")),
            ask("hr.headcount", "wha_dept", Some("department")),
            ask("hr.leave_days", "wha_dept", Some("leave_type")),
        ]),
    )
    .await;
    assert_eq!(
        rows(&found[0]),
        [
            ("full_time".to_owned(), ratio(4, 41)),
            ("part_time".to_owned(), ratio(12, 21)),
        ]
    );
    assert_eq!(rows(&found[1]), [("Workshop".to_owned(), count(2))]);
    assert_eq!(
        rows(&found[2]),
        [
            ("Care".to_owned(), count(1)),
            ("Vacation".to_owned(), count(3)),
        ]
    );

    // A sick report over two months counts its days in each.
    let found = results(
        &owner,
        "2026-02-01..2026-03-31",
        &json!([ask("hr.absence_rate", "wha_dept", Some("month"))]),
    )
    .await;
    let points: Vec<&Value> = found[0]["series"]["points"]
        .as_array()
        .expect("points")
        .iter()
        .map(|point| &point["value"])
        .collect();
    assert_eq!(points, [&ratio(2, 56), &ratio(16, 62)]);
}

/// Someone who isn't let into the restricted entity counts nobody of it.
async fn count_the_restricted_entity(db: &PgPool) {
    let asks = json!([
        ask("hr.headcount", "wha_dept_r", None),
        ask("hr.new_hires", "wha_dept_r", None),
    ]);
    let owner = app(db.clone(), true, &EVERYTHING);
    let found = results(&owner, RANGE, &asks).await;
    assert_eq!(found[0]["value"], count(1));
    assert_eq!(found[1]["value"], count(1));
    let member = app(db.clone(), false, &EVERYTHING);
    let found = results(&member, RANGE, &asks).await;
    assert_eq!(found[0]["value"], count(0));
    assert_eq!(found[1]["value"], count(0));
}

/// Sick reports and leave are left out for someone who can't read them.
async fn leave_out_what_is_not_theirs(db: &PgPool) {
    let recruiter = app(db.clone(), true, &[ANALYTICS_READ, "employees:read"]);
    let (status, body) = overview(&recruiter, "").await;
    assert_eq!(status, StatusCode::OK, "{body}");
    let kpis: Vec<&str> = body["data"]["kpis"]
        .as_array()
        .expect("kpis")
        .iter()
        .filter_map(|kpi| kpi["metric"].as_str())
        .collect();
    assert_eq!(kpis, ["hr.headcount", "hr.new_hires", "hr.leavers"]);
    assert_eq!(body["data"]["metrics"].as_array().map(Vec::len), Some(3));
    let refused = results(
        &recruiter,
        RANGE,
        &json!([ask("hr.absence_rate", "wha_dept", None)]),
    )
    .await;
    assert_eq!(refused[0]["error"]["code"], "FORBIDDEN");
}

#[tokio::test]
async fn people_are_counted_by_what_the_caller_may_see() {
    let Some(db) = tenant() else { return };
    run(&db, CLEANUP).await;
    run(&db, FIXTURES).await;
    count_the_department(&db).await;
    count_the_restricted_entity(&db).await;
    leave_out_what_is_not_theirs(&db).await;
    run(&db, CLEANUP).await;
}

#[tokio::test]
async fn the_overview_answers_its_whole_layout() {
    let Some(db) = tenant() else { return };
    let owner = app(db, true, &EVERYTHING);
    for range in ["last_30_days", "all_time"] {
        let (status, body) = overview(&owner, &format!("?range={range}")).await;
        assert_eq!(status, StatusCode::OK, "{body}");
        assert_eq!(body["data"]["kpis"].as_array().map(Vec::len), Some(6));
        assert_eq!(body["data"]["series"].as_array().map(Vec::len), Some(4));
        assert_eq!(body["data"]["breakdowns"].as_array().map(Vec::len), Some(5));
    }
}
