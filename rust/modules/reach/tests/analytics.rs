//! WeldReach's Analytics overview and metrics (`/api/reach/analytics/overview`,
//! `/api/reach/analytics/metrics`; ADR EVT-023) through the reach router, with the
//! session, tenant and permission layers a request carries.
//!
//! The permission and range checks run without a database. The rest runs on
//! the real tenant schema when `WELDSUITE_TEST_TENANT_URL` is set and
//! returns early otherwise. The database is shared: the test's rows have ids
//! starting `wra_`, replaced at its start and removed at its end, and the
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
use weldsuite_permissions::{
    MemberRow, PermissionGate, PermissionQueries, Permissions, ResolvedPermissions,
};
use weldsuite_reach::ReachState;

const ANALYTICS_READ: &str = "weldreach:analytics:read";
const CAMPAIGNS_READ: &str = "reach_campaigns:read";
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

fn app(db: PgPool, permissions: &[&str]) -> Router {
    let state = ReachState {
        events: EntityEventPublisher::new(None, TaskTracker::new()),
        master: None,
        http: None,
        files: None,
        keyring: weldsuite_db::Keyring::default(),
        smtp: None,
        imap: None,
        access_gate: None,
        link_domain: None,
    };
    let gate = Arc::new(PermissionGate::new(|_| Ok(NoQueries)));
    let resolved = ResolvedPermissions {
        permissions: permissions.iter().map(|p| (*p).to_owned()).collect(),
        ..ResolvedPermissions::default()
    };
    Router::new()
        .nest("/api/reach", weldsuite_reach::router(state, &gate))
        .layer(axum::middleware::from_fn(
            move |mut request: axum::extract::Request, next: axum::middleware::Next| {
                let extensions = request.extensions_mut();
                extensions.insert(AuthContext {
                    user_id: "user_reach_analytics".to_owned(),
                    org_id: None,
                    session_id: "sess_reach_analytics".to_owned(),
                    factor_verification_age: None,
                });
                extensions.insert(Tenant {
                    workspace_id: "ws_reach_analytics".to_owned(),
                    clerk_org_id: None,
                    db: db.clone(),
                    suspended: false,
                    restrictions: WorkspaceRestrictions::default(),
                });
                extensions.insert(Permissions::new(
                    resolved.clone(),
                    None,
                    false,
                    "user_reach_analytics".to_owned(),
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
    let uri = format!("/api/reach/analytics/overview{query}");
    send(app, Request::get(uri).body(Body::empty()).expect("request")).await
}

async fn metrics(app: &Router, body: &Value) -> (StatusCode, Value) {
    let request = Request::post("/api/reach/analytics/metrics")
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

fn lazy_pool() -> PgPool {
    sqlx::postgres::PgPoolOptions::new()
        .acquire_timeout(std::time::Duration::from_millis(200))
        .connect_lazy("postgres://nobody@127.0.0.1:1/none")
        .expect("lazy pool")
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
    let reader = app(lazy_pool(), &[CAMPAIGNS_READ]);
    let (status, _) = overview(&reader, "").await;
    assert_eq!(status, StatusCode::FORBIDDEN);
    let (status, _) = metrics(&reader, &json!({ "metrics": [{ "id": "reach.sent" }] })).await;
    assert_eq!(status, StatusCode::FORBIDDEN);
}

#[tokio::test]
async fn the_numbers_need_the_campaigns() {
    let Some(db) = tenant() else { return };
    let analyst = app(db, &[ANALYTICS_READ]);
    let asks = json!([{ "id": "reach.sent", "groupBy": "campaign" }]);
    let found = results(&analyst, RANGE, &asks).await;
    assert_eq!(found[0]["error"]["code"], "FORBIDDEN", "{}", found[0]);
    assert!(found[0]["breakdown"].is_null(), "{}", found[0]);
}

#[tokio::test]
async fn a_bad_range_or_body_is_refused() {
    let analyst = app(lazy_pool(), &[ANALYTICS_READ]);
    let (status, body) = overview(&analyst, "?range=last_decade").await;
    assert_eq!(status, StatusCode::BAD_REQUEST, "{body}");
    let (status, body) = metrics(&analyst, &json!({})).await;
    assert_eq!(status, StatusCode::BAD_REQUEST, "{body}");
}

const CLEANUP: &str = r"
delete from reach_messages where id like 'wra\_%';
delete from reach_enrollments where id like 'wra\_%';
delete from reach_campaigns where id like 'wra\_%';
delete from reach_mailboxes where id like 'wra\_%';
";

/// In March: four e-mails sent and one that failed, two replies (one
/// interested) and an automatic answer, one bounce and one unsubscribe.
/// The second campaign got a reply without having sent anything.
const FIXTURES: &str = r"
insert into reach_campaigns (id, name) values ('wra_c1', 'Spring'), ('wra_c2', 'Winter');
insert into reach_mailboxes (id, domain_id, email, first_name, last_name, type, inbound_token) values
    ('wra_mb', 'wra_dom', 'sales@wra.example', 'Sam', 'Sales', 'smtp', 'wra_token');
insert into reach_messages (id, direction, status, kind, label, campaign_id, mailbox_id, message_id_header, from_email, to_email, sent_at, received_at) values
    ('wra_s1', 'out', 'sent', null, null, 'wra_c1', 'wra_mb', '<wra_s1>', 'a@wra.example', 'b@wra.example', '2026-03-02 12:00Z', null),
    ('wra_s2', 'out', 'sent', null, null, 'wra_c1', 'wra_mb', '<wra_s2>', 'a@wra.example', 'b@wra.example', '2026-03-03 12:00Z', null),
    ('wra_s3', 'out', 'sent', null, null, 'wra_c1', 'wra_mb', '<wra_s3>', 'a@wra.example', 'b@wra.example', '2026-03-03 12:00Z', null),
    ('wra_s4', 'out', 'sent', null, null, null, 'wra_mb', '<wra_s4>', 'a@wra.example', 'b@wra.example', '2026-03-04 12:00Z', null),
    ('wra_s5', 'out', 'failed', null, null, 'wra_c1', 'wra_mb', '<wra_s5>', 'a@wra.example', 'b@wra.example', '2026-03-04 12:00Z', null),
    ('wra_r1', 'in', null, 'reply', 'meeting_request', 'wra_c1', 'wra_mb', '<wra_r1>', 'b@wra.example', 'a@wra.example', null, '2026-03-05 12:00Z'),
    ('wra_r2', 'in', null, 'reply', null, 'wra_c2', 'wra_mb', '<wra_r2>', 'b@wra.example', 'a@wra.example', null, '2026-03-06 12:00Z'),
    ('wra_r3', 'in', null, 'auto_reply', null, 'wra_c1', 'wra_mb', '<wra_r3>', 'b@wra.example', 'a@wra.example', null, '2026-03-06 12:00Z');
insert into reach_enrollments (id, campaign_id, mailbox_id, prospect_id, status, updated_at) values
    ('wra_e1', 'wra_c1', 'wra_mb', 'wra_p1', 'bounced', '2026-03-03 12:00Z'),
    ('wra_e2', 'wra_c1', 'wra_mb', 'wra_p2', 'unsubscribed', '2026-03-07 12:00Z'),
    ('wra_e3', 'wra_c1', 'wra_mb', 'wra_p3', 'bounced', '2026-02-03 12:00Z');
";

fn ratio(numerator: i64, denominator: i64, value: impl Into<Value>) -> Value {
    json!({
        "kind": "ratio",
        "numerator": numerator,
        "denominator": denominator,
        "value": value.into(),
    })
}

#[tokio::test]
async fn outreach_is_counted_as_the_overview_counts_it() {
    let Some(db) = tenant() else { return };
    run(&db, CLEANUP).await;
    run(&db, FIXTURES).await;
    let analyst = app(db.clone(), &[ANALYTICS_READ, CAMPAIGNS_READ]);
    let ask = |id: &str, group_by: Option<&str>| {
        let mut ask = json!({ "id": id, "filters": { "mailboxId": "wra_mb" } });
        if let Some(group_by) = group_by {
            ask["groupBy"] = json!(group_by);
        }
        ask
    };
    let found = results(
        &analyst,
        RANGE,
        &json!([
            ask("reach.sent", None),
            ask("reach.replies", None),
            ask("reach.interested", None),
            ask("reach.reply_rate", None),
            ask("reach.bounce_rate", None),
            ask("reach.unsubscribed", None),
        ]),
    )
    .await;
    let values: Vec<&Value> = found.iter().map(|result| &result["value"]).collect();
    assert_eq!(
        values,
        [
            &count(4),
            &count(2),
            &count(1),
            &ratio(2, 4, 0.5),
            &ratio(1, 4, 0.25),
            &count(1),
        ]
    );

    let found = results(
        &analyst,
        RANGE,
        &json!([
            ask("reach.sent", Some("campaign")),
            ask("reach.reply_rate", Some("campaign")),
            ask("reach.replies", Some("label")),
            ask("reach.sent", Some("mailbox")),
            { "id": "reach.sent", "filters": { "campaignId": "wra_c1" } },
            ask("reach.replies", Some("month")),
        ]),
    )
    .await;
    assert_eq!(
        rows(&found[0]),
        [
            ("Not set".to_owned(), count(1)),
            ("Spring".to_owned(), count(3)),
        ]
    );
    // A reply without anything sent is no share of anything.
    assert_eq!(
        rows(&found[1]),
        [
            ("Not set".to_owned(), ratio(0, 1, 0.0)),
            ("Spring".to_owned(), ratio(1, 3, 0.3333)),
            ("Winter".to_owned(), ratio(0, 0, Value::Null)),
        ]
    );
    assert_eq!(
        rows(&found[2]),
        [
            ("Not set".to_owned(), count(1)),
            ("meeting_request".to_owned(), count(1)),
        ]
    );
    assert_eq!(
        rows(&found[3]),
        [("sales@wra.example".to_owned(), count(4))]
    );
    assert_eq!(found[4]["value"], count(3));
    assert_eq!(found[5]["series"]["points"][0]["value"], count(2));
    run(&db, CLEANUP).await;
}

#[tokio::test]
async fn the_overview_answers_its_whole_layout() {
    let Some(db) = tenant() else { return };
    let analyst = app(db, &[ANALYTICS_READ, CAMPAIGNS_READ]);
    for range in ["last_30_days", "all_time"] {
        let (status, body) = overview(&analyst, &format!("?range={range}")).await;
        assert_eq!(status, StatusCode::OK, "{body}");
        assert_eq!(body["data"]["kpis"].as_array().map(Vec::len), Some(6));
        assert_eq!(body["data"]["series"].as_array().map(Vec::len), Some(3));
        assert_eq!(body["data"]["breakdowns"].as_array().map(Vec::len), Some(5));
    }
}
