//! `POST /api/panel/insights/explain`: which dimension values explain the
//! change of one trends series between two windows, cached for two minutes,
//! with an AI narrative only when asked and possible.

use http::StatusCode;
use serde_json::{Value, json};

use crate::common::{
    ALL, FakeEngine, assert_error, assert_invalid, databases, fresh, keys, lazy_pool, panel,
};
use crate::{assert_scoped, trends};

fn without(missing: &str) -> Vec<&'static str> {
    ALL.iter().copied().filter(|p| *p != missing).collect()
}

fn explain(project_id: &str) -> Value {
    json!({ "projectId": project_id, "spec": trends(project_id, "Purchase") })
}

/// Totals 100 → 150, the first dimension's top value carrying most of it.
fn answer_explain(engine: &FakeEngine) {
    engine.answer_with(|query| {
        Ok(match query.name.as_str() {
            "explain.totals" => vec![json!({ "cur": 150, "base": 100 })],
            "explain.d0" => vec![
                json!({ "value": "Safari", "cur": 55, "base": 10 }),
                json!({ "value": "Chrome", "cur": 95, "base": 90 }),
            ],
            _ => Vec::new(),
        })
    });
}

#[tokio::test]
async fn explaining_needs_reports_read() {
    let app = panel(lazy_pool())
        .permissions(&without(keys::PANEL_REPORTS_READ))
        .build();
    let (status, body) = app.post("/panel/insights/explain", &explain("pnp_1")).await;
    assert_error(status, &body, StatusCode::FORBIDDEN, "FORBIDDEN");
    assert_eq!(app.engine.query_count(), 0);
}

#[tokio::test]
async fn the_input_is_validated_before_anything_runs() {
    let app = panel(lazy_pool()).build();
    let (status, body) = app.post("/panel/insights/explain", &json!({})).await;
    assert_invalid(status, &body, &["projectId"]);

    // The spec must name the same project and hold one series of a count or sum.
    let mut other_project = explain("pnp_1");
    other_project["spec"]["projectId"] = json!("pnp_2");
    let (status, body) = app.post("/panel/insights/explain", &other_project).await;
    assert_invalid(status, &body, &["spec", "projectId"]);

    let mut two_series = explain("pnp_1");
    two_series["spec"]["series"] = json!([{ "event": "A" }, { "event": "B" }]);
    let (status, body) = app.post("/panel/insights/explain", &two_series).await;
    assert_invalid(status, &body, &["spec", "series"]);

    let mut average = explain("pnp_1");
    average["spec"]["series"] = json!([{ "event": "A", "math": "avg_per_user" }]);
    let (status, body) = app.post("/panel/insights/explain", &average).await;
    assert_invalid(status, &body, &["spec", "series", "0", "math"]);

    for (key, value) in [
        ("bucket", json!("yesterday")),
        (
            "period",
            json!({ "from": "2026/11/01", "to": "2026-11-07" }),
        ),
        ("limit", json!(11)),
        ("narrate", json!("yes")),
    ] {
        let mut body = explain("pnp_1");
        body[key] = value;
        let (status, answer) = app.post("/panel/insights/explain", &body).await;
        assert_invalid(status, &answer, &[key]);
    }
    assert_eq!(app.engine.query_count(), 0);
}

#[tokio::test]
async fn explaining_an_unknown_project_is_404() {
    let Some((db, master)) = databases() else {
        return;
    };
    let app = panel(db).master(master).build();
    let (status, body) = app
        .post("/panel/insights/explain", &explain("pnp_does_not_exist"))
        .await;
    assert_error(status, &body, StatusCode::NOT_FOUND, "NOT_FOUND");
}

#[tokio::test]
async fn the_change_is_ranked_by_dimension_and_cached() {
    let Some((db, master)) = databases() else {
        return;
    };
    let app = panel(db).master(master).build();
    let (project_id, _) = app.website(&fresh("Site ")).await;
    answer_explain(&app.engine);

    let (status, body) = app
        .post("/panel/insights/explain", &explain(&project_id))
        .await;
    assert_eq!(status, StatusCode::OK, "{body}");
    let data = &body["data"];
    assert_eq!(data["metric"]["label"], "Purchase");
    assert_eq!(data["metric"]["current"], 150);
    assert_eq!(data["metric"]["baseline"], 100);
    assert_eq!(data["metric"]["change"], 50);
    for window in ["current", "baseline"] {
        assert!(data[window]["from"].is_string(), "{body}");
        assert!(data[window]["to"].is_string(), "{body}");
    }
    let dimensions = data["dimensions"].as_array().expect("dimensions");
    assert!(!dimensions.is_empty(), "{body}");
    let top = dimensions
        .iter()
        .flat_map(|d| d["values"].as_array().cloned().unwrap_or_default())
        .find(|v| v["value"] == "Safari")
        .expect("Safari is ranked");
    assert_eq!(top["change"], 45);
    assert_eq!(top["contributionShare"], 0.9);
    // Not asked for a narrative.
    assert_eq!(data["narrative"], Value::Null);
    assert!(data.get("narrativeUnavailable").is_none(), "{body}");
    assert!(data["dataAsOf"].is_string());
    assert_scoped(&app, &project_id);

    // The numbers are cached: the same input runs nothing.
    let statements = app.engine.query_count();
    let (status, again) = app
        .post("/panel/insights/explain", &explain(&project_id))
        .await;
    assert_eq!(status, StatusCode::OK, "{again}");
    assert_eq!(again["data"]["metric"], data["metric"]);
    assert_eq!(again["data"]["dataAsOf"], data["dataAsOf"]);
    assert_eq!(app.engine.query_count(), statements);
}

#[tokio::test]
async fn a_narrative_that_cannot_be_written_leaves_the_numbers_standing() {
    let Some((db, master)) = databases() else {
        return;
    };
    let app = panel(db).master(master).build();
    let (project_id, _) = app.website(&fresh("Site ")).await;
    answer_explain(&app.engine);

    // No AI on this install.
    let mut asked = explain(&project_id);
    asked["narrate"] = json!(true);
    let (status, body) = app.post("/panel/insights/explain", &asked).await;
    assert_eq!(status, StatusCode::OK, "{body}");
    assert_eq!(body["data"]["metric"]["change"], 50);
    assert_eq!(body["data"]["narrative"], Value::Null);
    assert_eq!(body["data"]["narrativeUnavailable"], "ai_unavailable");

    // AI turned off for the project.
    let (status, _) = app
        .patch(
            &format!("/panel/projects/{project_id}/settings"),
            &json!({ "settings": { "aiEnabled": false } }),
        )
        .await;
    assert_eq!(status, StatusCode::OK);
    let (status, body) = app.post("/panel/insights/explain", &asked).await;
    assert_eq!(status, StatusCode::OK, "{body}");
    assert_eq!(body["data"]["narrativeUnavailable"], "ai_disabled");
}

#[tokio::test]
async fn without_the_engine_or_the_project_state_explaining_is_503() {
    let Some((db, master)) = databases() else {
        return;
    };
    let app = panel(db.clone())
        .master(master.clone())
        .without_engine()
        .build();
    let (project_id, _) = app.website(&fresh("Site ")).await;
    let (status, body) = app
        .post("/panel/insights/explain", &explain(&project_id))
        .await;
    assert_error(
        status,
        &body,
        StatusCode::SERVICE_UNAVAILABLE,
        "SERVICE_UNAVAILABLE",
    );

    let app = panel(db)
        .master(master)
        .like(&app)
        .without_project_state()
        .build();
    let (status, body) = app
        .post("/panel/insights/explain", &explain(&project_id))
        .await;
    assert_error(
        status,
        &body,
        StatusCode::SERVICE_UNAVAILABLE,
        "SERVICE_UNAVAILABLE",
    );
}

#[tokio::test]
async fn an_engine_failure_is_502() {
    let Some((db, master)) = databases() else {
        return;
    };
    let app = panel(db).master(master).build();
    let (project_id, _) = app.website(&fresh("Site ")).await;
    app.engine
        .answer_with(|_| Err("the store is down".to_owned()));
    let (status, body) = app
        .post("/panel/insights/explain", &explain(&project_id))
        .await;
    assert_error(status, &body, StatusCode::BAD_GATEWAY, "UPSTREAM_ERROR");
}
