//! `POST /api/panel/query`: a typed spec, compiled and run on the analytics
//! engine, cached for two minutes per workspace, project and spec.

use http::StatusCode;
use serde_json::{Value, json};

use crate::common::{ALL, assert_error, assert_invalid, databases, fresh, keys, lazy_pool, panel};
use crate::{answer_trends, assert_scoped, trends};

fn without(missing: &str) -> Vec<&'static str> {
    ALL.iter().copied().filter(|p| *p != missing).collect()
}

#[tokio::test]
async fn a_query_needs_reports_read_and_the_recordings_list_recordings_read() {
    let app = panel(lazy_pool())
        .permissions(&without(keys::PANEL_REPORTS_READ))
        .build();
    let (status, body) = app
        .post("/panel/query", &trends("pnp_1", "$pageview"))
        .await;
    assert_error(status, &body, StatusCode::FORBIDDEN, "FORBIDDEN");

    // The recordings list is a query too, and also needs `panel_recordings:read`.
    let app = panel(lazy_pool())
        .permissions(&without(keys::PANEL_RECORDINGS_READ))
        .build();
    let (status, body) = app
        .post(
            "/panel/query",
            &json!({ "kind": "sessions", "projectId": "pnp_1" }),
        )
        .await;
    assert_error(status, &body, StatusCode::FORBIDDEN, "FORBIDDEN");
    assert_eq!(
        body["error"]["message"],
        "Missing permission: panel_recordings:read"
    );
    assert_eq!(app.engine.query_count(), 0);

    // Raw events and bots' visits name visitors: `panel_people:read` too.
    for kind in ["events", "bots"] {
        let app = panel(lazy_pool())
            .permissions(&without(keys::PANEL_PEOPLE_READ))
            .build();
        let (status, body) = app
            .post(
                "/panel/query",
                &json!({ "kind": kind, "projectId": "pnp_1" }),
            )
            .await;
        assert_error(status, &body, StatusCode::FORBIDDEN, "FORBIDDEN");
        assert_eq!(
            body["error"]["message"],
            "Missing permission: panel_people:read"
        );
        assert_eq!(app.engine.query_count(), 0);
    }
}

#[tokio::test]
async fn a_query_spec_is_validated_before_anything_runs() {
    let app = panel(lazy_pool()).build();
    for spec in [
        json!({}),
        json!({ "kind": "trends" }),
        json!({ "kind": "trends", "projectId": "pnp_1", "series": [] }),
        json!({ "kind": "trends", "projectId": "pnp_1", "series": [{ "event": "A" }], "interval": "decade" }),
        json!({ "kind": "unknown", "projectId": "pnp_1" }),
        json!({ "kind": "trends", "projectId": "x".repeat(31), "series": [{ "event": "A" }] }),
    ] {
        let (status, body) = app.post("/panel/query", &spec).await;
        assert_invalid(status, &body, &[]);
    }
    assert_eq!(app.engine.query_count(), 0);
}

#[tokio::test]
async fn a_query_of_an_unknown_project_is_404() {
    let Some((db, master)) = databases() else {
        return;
    };
    let app = panel(db).master(master).build();
    let (status, body) = app
        .post("/panel/query", &trends("pnp_does_not_exist", "$pageview"))
        .await;
    assert_error(status, &body, StatusCode::NOT_FOUND, "NOT_FOUND");
    assert_eq!(app.engine.query_count(), 0);
}

#[tokio::test]
async fn a_trends_query_answers_from_the_engine_then_from_the_cache() {
    let Some((db, master)) = databases() else {
        return;
    };
    let app = panel(db).master(master).build();
    let (project_id, _) = app.website(&fresh("Site ")).await;
    answer_trends(&app.engine, 42);

    let spec = trends(&project_id, "Signed up");
    let (status, body) = app.post("/panel/query", &spec).await;
    assert_eq!(status, StatusCode::OK, "{body}");
    let data = &body["data"];
    assert_eq!(data["kind"], "trends");
    assert_eq!(data["cached"], false);
    assert!(data["dataAsOf"].is_string(), "{body}");
    let series = data["result"]["series"].as_array().expect("series");
    assert_eq!(series.len(), 1, "{body}");
    assert_eq!(series[0]["total"], 42);
    assert_eq!(series[0]["label"], "Signed up");
    assert_scoped(&app, &project_id);
    let statements = app.engine.query_count();
    assert!(statements > 0);

    // The same spec within two minutes: the cache, no new statement.
    let (status, again) = app.post("/panel/query", &spec).await;
    assert_eq!(status, StatusCode::OK, "{again}");
    assert_eq!(again["data"]["cached"], true);
    assert_eq!(again["data"]["result"], data["result"]);
    assert_eq!(again["data"]["dataAsOf"], data["dataAsOf"]);
    assert_eq!(app.engine.query_count(), statements);
    let cache_prefix = format!("panel:q:{}:{project_id}:", app.workspace_id);
    assert!(
        app.cache
            .snapshot()
            .iter()
            .any(|(key, _)| key.starts_with(&cache_prefix)),
        "no {cache_prefix}… entry"
    );

    // Another spec is another run.
    let (status, other) = app
        .post("/panel/query", &trends(&project_id, "Purchase"))
        .await;
    assert_eq!(status, StatusCode::OK, "{other}");
    assert_eq!(other["data"]["cached"], false);
    assert!(app.engine.query_count() > statements);
}

#[tokio::test]
async fn the_cache_is_per_workspace() {
    let Some((db, master)) = databases() else {
        return;
    };
    let first = panel(db.clone()).master(master.clone()).build();
    let (project_id, _) = first.website(&fresh("Site ")).await;
    answer_trends(&first.engine, 3);
    let spec = trends(&project_id, "Signed up");
    let (status, _) = first.post("/panel/query", &spec).await;
    assert_eq!(status, StatusCode::OK);

    // Another workspace sharing the cache never reads the first one's entry.
    let second = panel(db)
        .master(master)
        .cache(std::sync::Arc::clone(&first.cache))
        .build();
    answer_trends(&second.engine, 7);
    let (status, body) = second.post("/panel/query", &spec).await;
    assert_eq!(status, StatusCode::OK, "{body}");
    assert_eq!(body["data"]["cached"], false);
    assert_eq!(body["data"]["result"]["series"][0]["total"], 7);
    assert_scoped(&second, &project_id);
}

#[tokio::test]
async fn without_the_engine_or_the_project_state_a_query_is_503() {
    let Some((db, master)) = databases() else {
        return;
    };
    let app = panel(db.clone())
        .master(master.clone())
        .without_engine()
        .build();
    let (project_id, _) = app.website(&fresh("Site ")).await;
    let (status, body) = app
        .post("/panel/query", &trends(&project_id, "$pageview"))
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
        .post("/panel/query", &trends(&project_id, "$pageview"))
        .await;
    assert_error(
        status,
        &body,
        StatusCode::SERVICE_UNAVAILABLE,
        "SERVICE_UNAVAILABLE",
    );
    assert_eq!(app.engine.query_count(), 0);
}

#[tokio::test]
async fn an_engine_failure_is_502_and_is_not_cached() {
    let Some((db, master)) = databases() else {
        return;
    };
    let app = panel(db).master(master).build();
    let (project_id, _) = app.website(&fresh("Site ")).await;
    app.engine.push_failure("the store is down");
    let spec = trends(&project_id, "$pageview");
    let (status, body) = app.post("/panel/query", &spec).await;
    assert_error(status, &body, StatusCode::BAD_GATEWAY, "UPSTREAM_ERROR");
    assert_eq!(
        body["error"]["message"],
        "The analytics store did not answer"
    );

    // The next try runs again.
    answer_trends(&app.engine, 5);
    let (status, body) = app.post("/panel/query", &spec).await;
    assert_eq!(status, StatusCode::OK, "{body}");
    assert_eq!(body["data"]["cached"], false);
    assert_eq!(body["data"]["result"]["series"][0]["total"], 5);
}

#[tokio::test]
#[allow(
    clippy::disallowed_methods,
    reason = "the favourite is put in place in SQL"
)]
async fn the_recordings_list_marks_the_favourites() {
    let Some((db, master)) = databases() else {
        return;
    };
    let app = panel(db.clone()).master(master).build();
    let (project_id, _) = app.website(&fresh("Site ")).await;
    let favourite = fresh("s-");
    let other = fresh("s-");
    sqlx::query(
        "insert into panel_session_favorites (id, project_id, session_id, favorited_by_user_id)          values ($1, $2, $3, $4)",
    )
    .bind(fresh("pnsf_"))
    .bind(&project_id)
    .bind(&favourite)
    .bind(&app.user)
    .execute(&db)
    .await
    .expect("a favourite");
    let rows: Vec<Value> = [&favourite, &other]
        .iter()
        .map(|id| {
            json!({
                "session_id": id,
                "started": "2026-11-27T10:00:00.000Z",
                "ended": "2026-11-27T10:05:00.000Z",
                "duration_seconds": 300,
                "pageviews": 3,
                "person": "a-1",
            })
        })
        .collect();
    app.engine.answer_with(move |query| {
        Ok(if query.name == "sessions.list" {
            rows.clone()
        } else {
            Vec::new()
        })
    });
    let (status, body) = app
        .post(
            "/panel/query",
            &json!({ "kind": "sessions", "projectId": project_id }),
        )
        .await;
    assert_eq!(status, StatusCode::OK, "{body}");
    assert_eq!(body["data"]["kind"], "sessions");
    let sessions = body["data"]["result"]["sessions"]
        .as_array()
        .expect("sessions");
    let marks: Vec<(String, Value)> = sessions
        .iter()
        .map(|s| {
            (
                s["sessionId"].as_str().unwrap_or_default().to_owned(),
                s["favorite"].clone(),
            )
        })
        .collect();
    assert_eq!(
        marks,
        vec![(favourite, json!(true)), (other, json!(false))],
        "{body}"
    );
}
