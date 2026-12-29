//! WeldCRM's Analytics overview and metrics (`/api/crm-analytics/overview`,
//! `/api/crm-analytics/metrics`; ADR EVT-023) through the CRM router, with
//! the session, tenant and permission layers a request carries.
//!
//! The permission and range checks run without a database. The rest runs
//! on the real tenant schema when `WELDSUITE_TEST_TENANT_URL` is set and
//! returns early otherwise. Each metric is held against the list it counts
//! (`/api/opportunities`, `/api/leads`, `/api/activities`) for a member who
//! sees only their own records: numbers follow access, so a number can't
//! count a record the list doesn't show. The database is shared: the
//! member is new on every run, rows get fresh ids, nothing is truncated.

#![allow(
    clippy::disallowed_methods,
    reason = "test fixtures are written in SQL"
)]

use std::sync::Arc;
use std::sync::atomic::{AtomicU64, Ordering};

use axum::Router;
use axum::body::{Body, to_bytes};
use http::{Request, StatusCode};
use serde_json::{Value, json};
use tower::ServiceExt;
use weldsuite_auth::AuthContext;
use weldsuite_catalogs::permission_keys::{
    ACTIVITIES_READ, ACTIVITIES_SCOPE_ALL, CONTACTS_READ, LEADS_READ, LEADS_SCOPE_ALL,
    OPPORTUNITIES_READ, OPPORTUNITIES_SCOPE_ALL,
};
use weldsuite_crm::{CrmServices, CrmState};
use weldsuite_db::{PgPool, Tenant, TenantPermissionQueries, WorkspaceRestrictions, master_pool};
use weldsuite_events::{EntityEventPublisher, TaskTracker};
use weldsuite_kit::ApiError;
use weldsuite_permissions::{PermissionGate, Permissions, ResolvedPermissions};

const ANALYTICS_READ: &str = "weldcrm:analytics:read";
/// The month the records are in, and the range the numbers are asked for.
const RANGE: &str = "2026-03-01..2026-03-31";

/// The CRM router for `user`, who holds `permissions`.
fn app(db: PgPool, user: &str, permissions: &[&str]) -> Router {
    let state = CrmState {
        services: CrmServices {
            events: EntityEventPublisher::new(None, TaskTracker::new()),
            realtime: None,
            files: None,
            cache: None,
            jobs: None,
            env: Arc::default(),
        },
        chat_api: None,
        master: None,
        lookup: weldsuite_crm::CompanyLookup::default(),
    };
    // The permissions are in the request, so the gate never asks.
    let gate = Arc::new(PermissionGate::new(|_| {
        Err::<TenantPermissionQueries, _>(ApiError::internal())
    }));
    let resolved = ResolvedPermissions {
        permissions: permissions.iter().map(|p| (*p).to_owned()).collect(),
        ..ResolvedPermissions::default()
    };
    let user = user.to_owned();
    let api: Router = weldsuite_crm::router(state, &gate);
    Router::new()
        .nest("/api", api)
        .layer(axum::middleware::from_fn(
            move |mut request: axum::extract::Request, next: axum::middleware::Next| {
                request.extensions_mut().insert(AuthContext {
                    user_id: user.clone(),
                    org_id: Some("org_crm_analytics".to_owned()),
                    session_id: "sess_crm_analytics".to_owned(),
                    factor_verification_age: None,
                });
                request.extensions_mut().insert(Tenant {
                    workspace_id: "ws_crm_analytics".to_owned(),
                    clerk_org_id: Some("org_crm_analytics".to_owned()),
                    db: db.clone(),
                    suspended: false,
                    restrictions: WorkspaceRestrictions::default(),
                });
                request.extensions_mut().insert(Permissions::new(
                    resolved.clone(),
                    None,
                    false,
                    user.clone(),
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

async fn get(app: &Router, uri: &str) -> (StatusCode, Value) {
    let request = Request::get(uri).body(Body::empty()).expect("request");
    send(app, request).await
}

async fn post(app: &Router, uri: &str, body: &Value) -> (StatusCode, Value) {
    let request = Request::post(uri)
        .header("content-type", "application/json")
        .body(Body::from(body.to_string()))
        .expect("request");
    send(app, request).await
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

/// A fresh id: ids are varchar(30), so `prefix` is at most 13 characters
/// (an underscore and up to 16 hex digits follow). Tests run side by side and
/// may read the clock at the same instant, so a counter goes with it.
fn fresh(prefix: &str) -> String {
    static NEXT: AtomicU64 = AtomicU64::new(0);
    let nanos = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .expect("clock")
        .as_nanos()
        + u128::from(NEXT.fetch_add(1, Ordering::Relaxed)) * 1_000_000_000;
    format!("{prefix}_{nanos:x}")
}

#[tokio::test]
async fn the_overview_and_metrics_need_analytics_read() {
    let reader = app(
        lazy_pool(),
        "user_crm_no_analytics",
        &[CONTACTS_READ, OPPORTUNITIES_READ, LEADS_READ],
    );
    let (status, _) = get(&reader, "/api/crm-analytics/overview").await;
    assert_eq!(status, StatusCode::FORBIDDEN);
    let body = json!({ "metrics": [{ "id": "crm.won_value" }] });
    let (status, _) = post(&reader, "/api/crm-analytics/metrics", &body).await;
    assert_eq!(status, StatusCode::FORBIDDEN);
}

#[tokio::test]
async fn a_bad_range_or_body_is_refused() {
    let analyst = app(lazy_pool(), "user_crm_analyst", &[ANALYTICS_READ]);
    let (status, body) = get(&analyst, "/api/crm-analytics/overview?range=last_decade").await;
    assert_eq!(status, StatusCode::BAD_REQUEST, "{body}");
    let (status, body) = get(
        &analyst,
        "/api/crm-analytics/overview?range=2026-03-31..2026-03-01",
    )
    .await;
    assert_eq!(status, StatusCode::BAD_REQUEST, "{body}");
    let (status, body) = post(&analyst, "/api/crm-analytics/metrics", &json!({})).await;
    assert_eq!(status, StatusCode::BAD_REQUEST, "{body}");
}

/// The member's records in March 2026, and someone else's that must not
/// count: two won deals (one in its own pipeline), a lost one, two open
/// ones, a deleted won one; three leads, one converted; two completed
/// activities and a planned one.
#[allow(clippy::too_many_lines)] // the fixture's rows, one per line
async fn seed(db: &PgPool, owner: &str, other: &str, pipeline: &str) {
    let deals = [
        // (owner, status, stage, pipeline, amount, created, closed, deleted)
        (
            owner,
            "won",
            "closed_won",
            "default",
            "1000.00",
            "03-02",
            Some("03-10"),
            false,
        ),
        (
            owner,
            "won",
            "closed_won",
            pipeline,
            "500.00",
            "03-03",
            Some("03-12"),
            false,
        ),
        (
            owner,
            "lost",
            "closed_lost",
            "default",
            "700.00",
            "03-04",
            Some("03-15"),
            false,
        ),
        (
            owner,
            "open",
            "qualification",
            "default",
            "300.00",
            "03-05",
            None,
            false,
        ),
        (
            owner, "open", "proposal", "default", "200.00", "03-06", None, false,
        ),
        (
            owner,
            "won",
            "closed_won",
            "default",
            "9999.00",
            "03-07",
            Some("03-16"),
            true,
        ),
        (
            other,
            "won",
            "closed_won",
            "default",
            "4444.00",
            "03-08",
            Some("03-17"),
            false,
        ),
    ];
    for (deal_owner, status, stage, pipe, amount, created, closed, deleted) in deals {
        sqlx::query(
            "insert into crm_opportunities (id, name, customer_id, owner_id, status, stage, \
                 pipeline, amount, currency, created_at, actual_close_date, deleted_at) \
             values ($1, 'CRM analytics test', 'co_crm_analytics', $2, $3, $4, $5, \
                 $6::numeric, 'EUR', ('2026-' || $7 || ' 12:00')::timestamp, \
                 ('2026-' || $8 || ' 12:00')::timestamp, \
                 case when $9 then now() at time zone 'utc' end)",
        )
        .bind(fresh("opp_ca"))
        .bind(deal_owner)
        .bind(status)
        .bind(stage)
        .bind(pipe)
        .bind(amount)
        .bind(created)
        .bind(closed)
        .bind(deleted)
        .execute(db)
        .await
        .expect("a deal");
    }
    let leads = [
        (owner, "new", None),
        (owner, "qualified", None),
        (owner, "converted", Some("03-20")),
        (other, "converted", Some("03-21")),
    ];
    for (lead_owner, status, converted) in leads {
        let id = fresh("lead_ca");
        sqlx::query(
            "insert into crm_leads (id, email, source, status, owner_id, created_at, converted_at) \
             values ($1, $1 || '@crm-analytics.test', 'website', $2, $3, \
                 '2026-03-09 12:00'::timestamp, ('2026-' || $4 || ' 12:00')::timestamp)",
        )
        .bind(&id)
        .bind(status)
        .bind(lead_owner)
        .bind(converted)
        .execute(db)
        .await
        .expect("a lead");
    }
    let activities = [
        (owner, "call", "completed"),
        (owner, "meeting", "completed"),
        (owner, "call", "planned"),
        (other, "call", "completed"),
    ];
    for (assignee, kind, status) in activities {
        sqlx::query(
            "insert into crm_activities (id, type, subject, assigned_to_id, status, created_at, \
                 start_time) \
             values ($1, $2, 'CRM analytics test', $3, $4, '2026-03-01 09:00'::timestamp, \
                 '2026-03-18 10:00'::timestamp)",
        )
        .bind(fresh("act_ca"))
        .bind(kind)
        .bind(assignee)
        .bind(status)
        .execute(db)
        .await
        .expect("an activity");
    }
}

/// A list's `pagination.totalCount`.
fn total(body: &Value) -> i64 {
    body["pagination"]["totalCount"]
        .as_i64()
        .unwrap_or_else(|| panic!("a total count: {body}"))
}

/// The sum of a deal list's amounts, in cents.
fn cents(body: &Value) -> i64 {
    body["data"]
        .as_array()
        .expect("rows")
        .iter()
        .map(|row| {
            let amount = match &row["amount"] {
                Value::String(text) => text.parse::<f64>().expect("an amount"),
                other => other.as_f64().expect("an amount"),
            };
            #[allow(clippy::cast_possible_truncation)] // test amounts
            let cents = (amount * 100.0).round() as i64;
            cents
        })
        .sum()
}

/// The EUR total of a money value, in cents.
fn eur(value: &Value) -> i64 {
    assert_eq!(value["kind"], "money", "{value}");
    value["totals"]
        .as_array()
        .expect("totals")
        .iter()
        .filter(|total| total["currency"] == "EUR")
        .map(|total| total["minor"].as_i64().expect("minor units"))
        .sum()
}

fn kpi<'a>(overview: &'a Value, metric: &str) -> &'a Value {
    overview["data"]["kpis"]
        .as_array()
        .expect("kpis")
        .iter()
        .find(|kpi| kpi["metric"] == metric)
        .map_or_else(|| panic!("no {metric} in {overview}"), |kpi| &kpi["value"])
}

#[tokio::test]
#[allow(clippy::too_many_lines)] // one metric after the other
async fn every_number_matches_the_list_it_counts() {
    let Some(db) = tenant() else { return };
    let owner = fresh("user_ca");
    let other = fresh("user_ca_other");
    let pipeline = fresh("pl_ca");
    seed(&db, &owner, &other, &pipeline).await;
    let member = app(
        db.clone(),
        &owner,
        &[
            ANALYTICS_READ,
            OPPORTUNITIES_READ,
            LEADS_READ,
            ACTIVITIES_READ,
            CONTACTS_READ,
        ],
    );

    let (status, overview) = get(
        &member,
        &format!("/api/crm-analytics/overview?range={RANGE}&compare=false"),
    )
    .await;
    assert_eq!(status, StatusCode::OK, "{overview}");
    assert_eq!(overview["data"]["app"], "weldcrm");

    let (_, won) = get(&member, "/api/opportunities?status=won&limit=100").await;
    let (_, lost) = get(&member, "/api/opportunities?status=lost&limit=100").await;
    let (_, open) = get(&member, "/api/opportunities?status=open&limit=100").await;
    assert_eq!(total(&won), 2, "{won}");

    assert_eq!(eur(kpi(&overview, "crm.won_value")), cents(&won));
    assert_eq!(cents(&won), 150_000);
    assert_eq!(kpi(&overview, "crm.deals_won")["value"], total(&won));
    let win_rate = kpi(&overview, "crm.win_rate");
    assert_eq!(win_rate["numerator"], total(&won));
    assert_eq!(win_rate["denominator"], total(&won) + total(&lost));
    assert_eq!(
        eur(kpi(&overview, "crm.average_deal_size")),
        cents(&won) / total(&won)
    );
    assert_eq!(eur(kpi(&overview, "crm.open_pipeline_value")), cents(&open));
    assert_eq!(cents(&open), 50_000);
    // Created on the 2nd and 3rd, closed on the 10th and 12th: 8 and 9 days.
    let cycle = kpi(&overview, "crm.sales_cycle");
    assert_eq!(cycle["count"], total(&won), "{cycle}");
    assert_eq!(cycle["averageSeconds"], 8 * 86_400 + 43_200);

    let (_, leads) = get(&member, "/api/leads?limit=100").await;
    let (_, converted) = get(&member, "/api/leads?status=converted&limit=100").await;
    assert_eq!(kpi(&overview, "crm.new_leads")["value"], total(&leads));
    assert_eq!(total(&leads), 3);
    let conversion = kpi(&overview, "crm.lead_conversion_rate");
    assert_eq!(conversion["numerator"], total(&converted));
    assert_eq!(conversion["denominator"], total(&leads));

    // The open pipeline by stage: one row per stage the member's open deals
    // are in, adding up to the list.
    let by_stage = overview["data"]["breakdowns"]
        .as_array()
        .expect("breakdowns")
        .iter()
        .find(|b| b["metric"] == "crm.open_pipeline_value" && b["dimension"] == "stage")
        .expect("open pipeline by stage");
    let rows = by_stage["rows"].as_array().expect("rows");
    assert_eq!(rows.len(), 2, "{by_stage}");
    assert_eq!(
        rows.iter().map(|row| eur(&row["value"])).sum::<i64>(),
        cents(&open)
    );

    // Activities, by `POST /metrics`.
    let (_, completed) = get(&member, "/api/activities?status=completed&limit=100").await;
    let (status, metrics) = post(
        &member,
        "/api/crm-analytics/metrics",
        &json!({
            "range": RANGE,
            "compare": false,
            "metrics": [
                { "id": "crm.activities_completed" },
                { "id": "crm.activities_completed", "groupBy": "type" },
                { "id": "crm.won_value", "filters": { "pipelineId": pipeline } },
                { "id": "crm.no_such_metric" },
            ],
        }),
    )
    .await;
    assert_eq!(status, StatusCode::OK, "{metrics}");
    let results = metrics["data"]["results"].as_array().expect("results");
    assert_eq!(results[0]["value"]["value"], total(&completed));
    assert_eq!(total(&completed), 2);
    let by_type = results[1]["breakdown"]["rows"].as_array().expect("rows");
    assert_eq!(by_type.len(), 2, "{metrics}");
    let (_, in_pipeline) = get(
        &member,
        &format!("/api/opportunities?status=won&pipeline={pipeline}&limit=100"),
    )
    .await;
    assert_eq!(eur(&results[2]["value"]), cents(&in_pipeline));
    assert_eq!(cents(&in_pipeline), 50_000);
    assert!(results[3]["error"].is_object(), "{metrics}");
}

/// A series' points added up.
fn series_sum(overview: &Value, metric: &str) -> i64 {
    overview["data"]["series"]
        .as_array()
        .expect("series")
        .iter()
        .find(|series| series["metric"] == metric)
        .unwrap_or_else(|| panic!("no {metric} series in {overview}"))["points"]
        .as_array()
        .expect("points")
        .iter()
        .map(|point| point["value"]["value"].as_i64().expect("a count"))
        .sum()
}

#[tokio::test]
async fn the_overview_counts_one_owner_when_asked() {
    let Some(db) = tenant() else { return };
    let owner = fresh("user_co");
    let other = fresh("user_co_other");
    seed(&db, &owner, &other, &fresh("pl_co")).await;
    let read = [
        ANALYTICS_READ,
        OPPORTUNITIES_READ,
        LEADS_READ,
        ACTIVITIES_READ,
        CONTACTS_READ,
    ];
    let path = |who: &str| {
        format!("/api/crm-analytics/overview?range={RANGE}&compare=false&ownerId={who}")
    };

    // A manager sees everyone, narrowed to the owner asked.
    let mut all = read.to_vec();
    all.extend([
        OPPORTUNITIES_SCOPE_ALL,
        LEADS_SCOPE_ALL,
        ACTIVITIES_SCOPE_ALL,
    ]);
    let manager = app(db.clone(), &fresh("user_co_mgr"), &all);
    let (status, own) = get(&manager, &path(&owner)).await;
    assert_eq!(status, StatusCode::OK, "{own}");
    assert_eq!(kpi(&own, "crm.deals_won")["value"], 2);
    assert_eq!(kpi(&own, "crm.new_leads")["value"], 3);
    assert_eq!(series_sum(&own, "crm.deals_won"), 2);
    assert_eq!(series_sum(&own, "crm.deals_lost"), 1);
    let (_, others) = get(&manager, &path(&other)).await;
    assert_eq!(eur(kpi(&others, "crm.won_value")), 444_400);
    assert_eq!(series_sum(&others, "crm.deals_lost"), 0);

    // A member with only their own records gets nothing of someone else's.
    let member = app(db.clone(), &owner, &read);
    let (status, refused) = get(&member, &path(&other)).await;
    assert_eq!(status, StatusCode::OK, "{refused}");
    assert_eq!(kpi(&refused, "crm.deals_won")["value"], 0);
    assert_eq!(kpi(&refused, "crm.new_leads")["value"], 0);
}

/// A deal's owner and status, and the stages it went through with the day of
/// each.
type Journey<'a> = (&'a str, &'a str, &'a [(usize, &'a str)]);

#[tokio::test]
#[allow(clippy::too_many_lines)] // the pipeline, its deals and their log
async fn stage_conversion_follows_the_audit_log() {
    let Some(db) = tenant() else { return };
    let owner = fresh("user_sc");
    let other = fresh("user_sc_other");
    let pipeline = fresh("pl_sc");
    let stages: Vec<String> = (0..4).map(|n| fresh(&format!("stg_sc{n}"))).collect();
    // Written last to first, so the order can only come from the position.
    for (position, name) in ["Lead", "Offer", "Won", "Lost"].iter().enumerate().rev() {
        sqlx::query(
            "insert into crm_pipeline_stages (id, name, pipeline, position, is_won, is_lost) \
             values ($1, $2, $3, $4, $2 = 'Won', $2 = 'Lost')",
        )
        .bind(&stages[position])
        .bind(name)
        .bind(&pipeline)
        .bind(i32::try_from(position).expect("a position"))
        .execute(&db)
        .await
        .expect("a stage");
    }
    let deals: [Journey<'_>; 5] = [
        (&owner, "won", &[(0, "03-02"), (1, "03-05"), (2, "04-02")]),
        (&owner, "lost", &[(0, "03-02"), (3, "03-06")]),
        (&owner, "open", &[(0, "03-04")]),
        // Created before the range: only its move to Offer counts.
        (&owner, "open", &[(0, "02-10"), (1, "03-09")]),
        (&other, "open", &[(0, "03-02"), (1, "03-03")]),
    ];
    for (deal_owner, status, path) in deals {
        let id = fresh("opp_sc");
        let (last, _) = path.last().expect("a stage");
        sqlx::query(
            "insert into crm_opportunities (id, name, customer_id, owner_id, status, stage, \
                 stage_id, pipeline, amount, currency, created_at) \
             values ($1, 'Stage conversion test', 'co_crm_analytics', $2, $3, $4, $4, $5, 100, \
                 'EUR', ('2026-' || $6 || ' 12:00')::timestamp)",
        )
        .bind(&id)
        .bind(deal_owner)
        .bind(status)
        .bind(&stages[*last])
        .bind(&pipeline)
        .bind(path[0].1)
        .execute(&db)
        .await
        .expect("a deal");
        for (index, (stage, day)) in path.iter().enumerate() {
            sqlx::query(
                "insert into audit_logs (id, entity_type, entity_id, action, description, data, \
                     created_at) \
                 values ($1, 'opportunity', $2, $3, 'test', jsonb_build_object('stageId', $4::text), \
                     ('2026-' || $5 || ' 12:00')::timestamp)",
            )
            .bind(fresh("aud_sc"))
            .bind(&id)
            .bind(if index == 0 { "created" } else { "stage_changed" })
            .bind(&stages[*stage])
            .bind(day)
            .execute(&db)
            .await
            .expect("a log row");
        }
    }
    let member = app(db.clone(), &owner, &[ANALYTICS_READ, OPPORTUNITIES_READ]);
    let (status, overview) = get(
        &member,
        &format!("/api/crm-analytics/overview?range={RANGE}&compare=false"),
    )
    .await;
    assert_eq!(status, StatusCode::OK, "{overview}");
    let by_stage = overview["data"]["breakdowns"]
        .as_array()
        .expect("breakdowns")
        .iter()
        .find(|b| b["metric"] == "crm.stage_conversion")
        .expect("stage conversion");
    let rows: Vec<(&str, i64, i64)> = by_stage["rows"]
        .as_array()
        .expect("rows")
        .iter()
        .map(|row| {
            let part = |key: &str| row["value"][key].as_i64().expect("a count");
            (
                row["label"].as_str().expect("a label"),
                part("numerator"),
                part("denominator"),
            )
        })
        .collect();
    // In pipeline order; the won and lost stages are where deals end.
    assert_eq!(rows, [("Lead", 1, 3), ("Offer", 1, 2)], "{by_stage}");

    // One row asked: the first stage, the rest together.
    let (_, metrics) = post(
        &member,
        "/api/crm-analytics/metrics",
        &json!({
            "range": RANGE,
            "compare": false,
            "metrics": [{ "id": "crm.stage_conversion", "groupBy": "stage", "limit": 1 }],
        }),
    )
    .await;
    let result = &metrics["data"]["results"][0];
    assert_eq!(result["value"]["denominator"], 5, "{metrics}");
    assert_eq!(result["breakdown"]["rows"][0]["label"], "Lead");
    assert_eq!(result["breakdown"]["other"]["denominator"], 2);
}

#[tokio::test]
async fn chart_data_counts_the_tenant_tables() {
    let Some(db) = tenant() else { return };
    let owner = fresh("user_cc");
    let other = fresh("user_cc_other");
    seed(&db, &owner, &other, &fresh("pl_cc")).await;
    let member = app(
        db.clone(),
        &owner,
        &[
            CONTACTS_READ,
            OPPORTUNITIES_READ,
            LEADS_READ,
            ACTIVITIES_READ,
        ],
    );
    let (status, body) = post(
        &member,
        "/api/crm-analytics/chart-data",
        &json!({
            "charts": [
                {
                    "chartId": "by-status",
                    "entity": "deal",
                    "metric": "amount",
                    "timeRange": "all_time",
                    "groupBy": "status",
                    "aggregation": "sum",
                    "sortOrder": "desc",
                },
                {
                    "chartId": 7,
                    "entity": "lead",
                    "metric": "converted",
                    "timeRange": "all_time",
                    "groupBy": "status",
                    "aggregation": "sum",
                },
            ],
        }),
    )
    .await;
    assert_eq!(status, StatusCode::OK, "{body}");
    // Only the member's live deals: 1500 won, 700 lost, 500 open.
    assert_eq!(
        body["data"]["by-status"],
        json!([
            { "label": "won", "value": 1500 },
            { "label": "lost", "value": 700 },
            { "label": "open", "value": 500 },
        ])
    );
    let leads = body["data"]["7"].as_array().expect("lead points");
    let converted = leads
        .iter()
        .find(|point| point["label"] == "converted")
        .expect("converted");
    assert_eq!(converted["value"], 1);

    let (status, body) = post(
        &member,
        "/api/crm-analytics/chart-data",
        &json!({ "charts": "nope" }),
    )
    .await;
    assert_eq!(status, StatusCode::INTERNAL_SERVER_ERROR, "{body}");
}
