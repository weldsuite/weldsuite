//! `/api/panel/metric-tree-values`: each node's series over a period and
//! the one before, the change, and how an `influence` node follows its
//! parent; for the editor's unsaved nodes (`POST /`) and a saved tree
//! (`POST /:id`).

use http::StatusCode;
use serde_json::{Value, json};

use crate::common::{
    ALL, FakeEngine, TestApp, assert_error, assert_invalid, databases, fresh, keys, lazy_pool,
    panel,
};
use crate::{assert_scoped, trends};

fn without(missing: &str) -> Vec<&'static str> {
    ALL.iter().copied().filter(|p| *p != missing).collect()
}

/// `n` days before today (UTC), as `YYYY-MM-DD`.
fn days_ago(n: i64) -> String {
    (time::OffsetDateTime::now_utc().date() - time::Duration::days(n)).to_string()
}

/// A root node (`Signups`) and an `influence` child (`Visits`).
fn nodes(project_id: &str) -> Value {
    json!([
        { "id": "root", "label": "Signups", "parentId": null, "relation": null,
          "metric": { "spec": trends(project_id, "Signed up") } },
        { "id": "visits", "label": "Visits", "parentId": "root", "relation": "influence",
          "metric": { "spec": trends(project_id, "$pageview") } },
    ])
}

/// Three days of points, rising, for every series; a total of 6 now and 4
/// in the period before.
fn answer_series(engine: &FakeEngine) {
    let buckets = [days_ago(3), days_ago(2), days_ago(1)];
    engine.answer_with(move |query| {
        Ok(match query.name.as_str() {
            "trends.series" => buckets
                .iter()
                .zip(1..)
                .map(|(bucket, n)| json!({ "bucket": bucket, "s0_v": n, "s0_u": n }))
                .collect(),
            "trends.totals" => vec![json!({ "s0_v": 6, "s0_u": 6 })],
            "trends.totals.previous" => vec![json!({ "s0_v": 4, "s0_u": 4 })],
            _ => Vec::new(),
        })
    });
}

fn period() -> Value {
    json!({ "from": days_ago(3), "to": days_ago(1) })
}

fn node<'a>(data: &'a Value, id: &str) -> &'a Value {
    data["nodes"]
        .as_array()
        .and_then(|nodes| nodes.iter().find(|n| n["id"] == id))
        .unwrap_or_else(|| panic!("no node {id}: {data}"))
}

/// A tree saved through `/api/panel/metric-trees`; its id.
async fn saved_tree(app: &TestApp, project_id: &str, visibility: &str) -> String {
    let (status, body) = app
        .post(
            "/panel/metric-trees",
            &json!({
                "projectId": project_id,
                "name": fresh("Tree "),
                "visibility": visibility,
                "nodes": nodes(project_id),
            }),
        )
        .await;
    assert_eq!(status, StatusCode::CREATED, "{body}");
    body["data"]["id"].as_str().expect("id").to_owned()
}

#[tokio::test]
async fn values_need_reports_read() {
    let app = panel(lazy_pool())
        .permissions(&without(keys::PANEL_REPORTS_READ))
        .build();
    let (status, body) = app
        .post(
            "/panel/metric-tree-values",
            &json!({ "projectId": "pnp_1", "nodes": nodes("pnp_1") }),
        )
        .await;
    assert_error(status, &body, StatusCode::FORBIDDEN, "FORBIDDEN");
    let (status, body) = app
        .post("/panel/metric-tree-values/pnmt_1", &json!({}))
        .await;
    assert_error(status, &body, StatusCode::FORBIDDEN, "FORBIDDEN");
    assert_eq!(app.engine.query_count(), 0);
}

#[tokio::test]
async fn the_nodes_and_the_period_are_validated() {
    let app = panel(lazy_pool()).build();
    let (status, body) = app
        .post(
            "/panel/metric-tree-values",
            &json!({ "nodes": nodes("pnp_1") }),
        )
        .await;
    assert_invalid(status, &body, &["projectId"]);
    let (status, body) = app
        .post(
            "/panel/metric-tree-values",
            &json!({ "projectId": "pnp_1", "nodes": [] }),
        )
        .await;
    assert_invalid(status, &body, &["nodes"]);

    // Two roots.
    let mut two_roots = nodes("pnp_1");
    two_roots[1]["parentId"] = Value::Null;
    two_roots[1]["relation"] = Value::Null;
    let (status, body) = app
        .post(
            "/panel/metric-tree-values",
            &json!({ "projectId": "pnp_1", "nodes": two_roots }),
        )
        .await;
    assert_invalid(status, &body, &["nodes"]);
    assert!(
        body.to_string().contains("A tree has exactly one root"),
        "{body}"
    );

    let mut bad_id = nodes("pnp_1");
    bad_id[0]["id"] = json!("not ok!");
    let (status, body) = app
        .post(
            "/panel/metric-tree-values",
            &json!({ "projectId": "pnp_1", "nodes": bad_id }),
        )
        .await;
    assert_invalid(status, &body, &["nodes", "0", "id"]);

    let (status, body) = app
        .post(
            "/panel/metric-tree-values",
            &json!({ "projectId": "pnp_1", "nodes": nodes("pnp_1"), "dateRange": { "preset": "1y" } }),
        )
        .await;
    assert_invalid(status, &body, &["dateRange"]);
    let (status, body) = app
        .post(
            "/panel/metric-tree-values/pnmt_1",
            &json!({ "timezone": "" }),
        )
        .await;
    assert_invalid(status, &body, &["timezone"]);
    assert_eq!(app.engine.query_count(), 0);
}

#[tokio::test]
async fn values_of_an_unknown_project_or_tree_are_404() {
    let Some((db, master)) = databases() else {
        return;
    };
    let app = panel(db).master(master).build();
    let (status, body) = app
        .post(
            "/panel/metric-tree-values",
            &json!({ "projectId": "pnp_does_not_exist", "nodes": nodes("pnp_does_not_exist") }),
        )
        .await;
    assert_error(status, &body, StatusCode::NOT_FOUND, "NOT_FOUND");
    let (status, body) = app
        .post("/panel/metric-tree-values/pnmt_does_not_exist", &json!({}))
        .await;
    assert_error(status, &body, StatusCode::NOT_FOUND, "NOT_FOUND");
    assert_eq!(app.engine.query_count(), 0);
}

#[tokio::test]
async fn each_node_gets_its_value_change_and_correlation() {
    let Some((db, master)) = databases() else {
        return;
    };
    let app = panel(db).master(master).build();
    let (project_id, _) = app.website(&fresh("Site ")).await;
    answer_series(&app.engine);

    let (status, body) = app
        .post(
            "/panel/metric-tree-values",
            &json!({ "projectId": project_id, "nodes": nodes(&project_id), "dateRange": period() }),
        )
        .await;
    assert_eq!(status, StatusCode::OK, "{body}");
    let data = &body["data"];
    assert!(data["range"].is_object(), "{body}");
    assert!(data["dataAsOf"].is_string(), "{body}");

    let root = node(data, "root");
    assert_eq!(root["label"], "Signups");
    assert_eq!(root["parentId"], Value::Null);
    assert_eq!(root["value"], 6);
    assert_eq!(root["previous"], 4);
    assert_eq!(root["changePercent"], 0.5);
    assert_eq!(root["correlationWithParent"], Value::Null);
    assert_eq!(root["error"], Value::Null);
    assert_eq!(
        root["points"],
        json!([
            { "bucket": days_ago(3), "value": 1 },
            { "bucket": days_ago(2), "value": 2 },
            { "bucket": days_ago(1), "value": 3 },
        ])
    );
    // The child follows its parent's daily values exactly.
    let visits = node(data, "visits");
    assert_eq!(visits["relation"], "influence");
    assert_eq!(visits["parentId"], "root");
    assert_eq!(visits["correlationWithParent"], 1);
    assert_scoped(&app, &project_id);

    // Every node runs through the query cache: asking again runs nothing.
    let statements = app.engine.query_count();
    let (status, again) = app
        .post(
            "/panel/metric-tree-values",
            &json!({ "projectId": project_id, "nodes": nodes(&project_id), "dateRange": period() }),
        )
        .await;
    assert_eq!(status, StatusCode::OK, "{again}");
    assert_eq!(again["data"]["nodes"], data["nodes"]);
    assert_eq!(app.engine.query_count(), statements);
}

#[tokio::test]
async fn a_node_naming_another_project_is_measured_in_the_asked_one() {
    let Some((db, master)) = databases() else {
        return;
    };
    let app = panel(db).master(master).build();
    let (project_id, _) = app.website(&fresh("Site ")).await;
    answer_series(&app.engine);
    let (status, body) = app
        .post(
            "/panel/metric-tree-values",
            &json!({ "projectId": project_id, "nodes": nodes("pnp_someone_elses") }),
        )
        .await;
    assert_eq!(status, StatusCode::OK, "{body}");
    assert!(
        app.engine
            .queries()
            .iter()
            .all(|q| !q.sql.contains("pnp_someone_elses")),
        "a statement reads the other project"
    );
    assert_scoped(&app, &project_id);
}

#[tokio::test]
async fn a_node_that_cannot_run_carries_an_error_and_the_others_answer() {
    let Some((db, master)) = databases() else {
        return;
    };
    let app = panel(db).master(master).build();
    let (project_id, _) = app.website(&fresh("Site ")).await;
    answer_series(&app.engine);

    // A funnel report is not a trends report.
    let (status, report) = app
        .post(
            "/panel/reports",
            &json!({
                "projectId": project_id,
                "name": fresh("Funnel "),
                "spec": { "kind": "funnel", "projectId": project_id, "steps": [{ "event": "A" }, { "event": "B" }] },
            }),
        )
        .await;
    assert_eq!(status, StatusCode::CREATED, "{report}");
    let funnel = report["data"]["id"].as_str().expect("id").to_owned();
    let mut tree = nodes(&project_id);
    let tree_nodes = tree.as_array_mut().expect("nodes");
    tree_nodes.push(
        json!({ "id": "gone", "label": "Gone", "parentId": "root", "relation": "sum",
        "metric": { "reportId": "pnr_does_not_exist" } }),
    );
    tree_nodes.push(
        json!({ "id": "funnel", "label": "Funnel", "parentId": "root", "relation": "sum",
        "metric": { "reportId": funnel } }),
    );

    let (status, body) = app
        .post(
            "/panel/metric-tree-values",
            &json!({ "projectId": project_id, "nodes": tree }),
        )
        .await;
    assert_eq!(status, StatusCode::OK, "{body}");
    let data = &body["data"];
    assert_eq!(node(data, "gone")["error"], "report_not_found");
    assert_eq!(node(data, "gone")["value"], Value::Null);
    assert_eq!(node(data, "funnel")["error"], "not_a_trends_report");
    assert_eq!(node(data, "root")["error"], Value::Null);
    assert_eq!(node(data, "root")["value"], 6);
}

#[tokio::test]
async fn an_engine_failure_fails_the_node_not_the_tree() {
    let Some((db, master)) = databases() else {
        return;
    };
    let app = panel(db).master(master).build();
    let (project_id, _) = app.website(&fresh("Site ")).await;
    app.engine
        .answer_with(|_| Err("the store is down".to_owned()));
    let (status, body) = app
        .post(
            "/panel/metric-tree-values",
            &json!({ "projectId": project_id, "nodes": nodes(&project_id) }),
        )
        .await;
    assert_eq!(status, StatusCode::OK, "{body}");
    for id in ["root", "visits"] {
        assert_eq!(node(&body["data"], id)["error"], "query_failed", "{body}");
    }
}

#[tokio::test]
async fn without_the_engine_or_the_project_state_values_are_503() {
    let Some((db, master)) = databases() else {
        return;
    };
    let app = panel(db.clone())
        .master(master.clone())
        .without_engine()
        .build();
    let (project_id, _) = app.website(&fresh("Site ")).await;
    let body = json!({ "projectId": project_id, "nodes": nodes(&project_id) });
    let (status, answer) = app.post("/panel/metric-tree-values", &body).await;
    assert_error(
        status,
        &answer,
        StatusCode::SERVICE_UNAVAILABLE,
        "SERVICE_UNAVAILABLE",
    );
    let app = panel(db)
        .master(master)
        .like(&app)
        .without_project_state()
        .build();
    let (status, answer) = app.post("/panel/metric-tree-values", &body).await;
    assert_error(
        status,
        &answer,
        StatusCode::SERVICE_UNAVAILABLE,
        "SERVICE_UNAVAILABLE",
    );
}

#[tokio::test]
async fn a_saved_tree_is_valued_for_whoever_may_see_it() {
    let Some((db, master)) = databases() else {
        return;
    };
    let owner = panel(db.clone()).master(master.clone()).build();
    let (project_id, _) = owner.website(&fresh("Site ")).await;
    answer_series(&owner.engine);
    let private = saved_tree(&owner, &project_id, "private").await;
    let shared = saved_tree(&owner, &project_id, "workspace").await;

    let (status, body) = owner
        .post(
            &format!("/panel/metric-tree-values/{private}"),
            &json!({ "dateRange": period() }),
        )
        .await;
    assert_eq!(status, StatusCode::OK, "{body}");
    assert_eq!(node(&body["data"], "root")["value"], 6);
    assert_eq!(node(&body["data"], "visits")["correlationWithParent"], 1);
    assert_scoped(&owner, &project_id);

    // Another member sees the shared tree, not the private one.
    let colleague = panel(db)
        .master(master)
        .like(&owner)
        .user(&fresh("user_colleague_"))
        .build();
    let (status, body) = colleague
        .post(&format!("/panel/metric-tree-values/{private}"), &json!({}))
        .await;
    assert_error(status, &body, StatusCode::NOT_FOUND, "NOT_FOUND");
    let (status, body) = colleague
        .post(&format!("/panel/metric-tree-values/{shared}"), &json!({}))
        .await;
    assert_eq!(status, StatusCode::OK, "{body}");
    assert!(node(&body["data"], "root")["value"].is_number(), "{body}");
}
