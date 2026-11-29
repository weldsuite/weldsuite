//! `GET /api/panel/live`: the realtime view from the project state, with
//! visitors named only for `panel_people:read`.

use http::StatusCode;
use serde_json::json;
use sha2::{Digest, Sha256};
use weldsuite_panel::project_state::{Live, LiveSession, LiveTouch};

use crate::common::{
    ALL, assert_error, assert_invalid, databases, fresh, keys, lazy_pool, panel, read,
};

fn live_view() -> Live {
    let session = |id: &str, visitor: &str, path: &str| LiveSession {
        touch: LiveTouch {
            session_id: id.to_owned(),
            distinct_id: visitor.to_owned(),
            path: path.to_owned(),
            title: Some("Pricing".to_owned()),
            country: Some("NL".to_owned()),
            device_type: Some("mobile".to_owned()),
            ts: "2026-11-28T10:00:00.000Z".to_owned(),
        },
        started_at: "2026-11-28T09:55:00.000Z".to_owned(),
        pageviews: 4,
    };
    Live {
        visitors: 2,
        visitors_30m: 5,
        per_minute: vec![0, 1, 2],
        sessions: vec![
            session("s-1", "ada@example.com", "/pricing"),
            session("s-2", "a-anonymous", "/"),
        ],
    }
}

/// `live.rs`'s pseudonym: the first 12 hex digits of `sha256("<project>:<id>")`.
fn pseudonym(project_id: &str, distinct_id: &str) -> String {
    hex::encode(Sha256::digest(
        format!("{project_id}:{distinct_id}").as_bytes(),
    ))[..12]
        .to_owned()
}

#[tokio::test]
async fn the_live_view_needs_reports_read_and_a_project() {
    let without: Vec<&str> = ALL
        .iter()
        .copied()
        .filter(|p| *p != keys::PANEL_REPORTS_READ)
        .collect();
    let app = panel(lazy_pool()).permissions(&without).build();
    let (status, body) = app.get("/panel/live?projectId=pnp_1").await;
    assert_error(status, &body, StatusCode::FORBIDDEN, "FORBIDDEN");

    let app = panel(lazy_pool()).build();
    let (status, body) = app.get("/panel/live").await;
    assert_invalid(status, &body, &["projectId"]);
    let (status, body) = app
        .get(&format!("/panel/live?projectId={}", "p".repeat(31)))
        .await;
    assert_invalid(status, &body, &["projectId"]);
}

#[tokio::test]
async fn the_live_view_names_visitors_only_for_people_readers() {
    let Some((db, master)) = databases() else {
        return;
    };
    let app = panel(db.clone()).master(master.clone()).build();
    let (project_id, _) = app.website(&fresh("Live ")).await;
    app.project_state.with(|data| data.live = Some(live_view()));

    let live = read(&app, &format!("/panel/live?projectId={project_id}")).await;
    assert_eq!(live["projectId"], project_id.as_str());
    assert_eq!(live["visitors"], 2);
    assert_eq!(live["visitors30m"], 5);
    assert_eq!(live["perMinute"], json!([0, 1, 2]));
    assert_eq!(
        live["sessions"][0],
        json!({
            "sessionId": "s-1", "distinctId": "ada@example.com", "path": "/pricing", "title": "Pricing",
            "country": "NL", "deviceType": "mobile", "ts": "2026-11-28T10:00:00.000Z",
            "startedAt": "2026-11-28T09:55:00.000Z", "pageviews": 4
        })
    );
    let asked = app.project_state.calls_of("live");
    assert_eq!(asked.len(), 1);
    assert_eq!(asked[0].0, project_id);

    // Reports only: the same view, every visitor a stable pseudonym.
    let reader = panel(db)
        .like(&app)
        .permissions(&[keys::PANEL_REPORTS_READ])
        .build();
    let live = read(&reader, &format!("/panel/live?projectId={project_id}")).await;
    let named: Vec<_> = live["sessions"]
        .as_array()
        .expect("sessions")
        .iter()
        .map(|s| s["distinctId"].as_str().unwrap_or_default().to_owned())
        .collect();
    assert_eq!(
        named,
        vec![
            pseudonym(&project_id, "ada@example.com"),
            pseudonym(&project_id, "a-anonymous"),
        ]
    );
    assert!(!live.to_string().contains("ada@example.com"), "{live}");
    assert_eq!(live["sessions"][0]["path"], "/pricing");
    assert_eq!(live["visitors30m"], 5);
}

#[tokio::test]
async fn the_live_view_answers_404_and_503() {
    let Some((db, master)) = databases() else {
        return;
    };
    let app = panel(db.clone()).master(master).build();
    let (status, body) = app.get("/panel/live?projectId=pnp_does_not_exist").await;
    assert_error(status, &body, StatusCode::NOT_FOUND, "NOT_FOUND");

    let (project_id, _) = app.website(&fresh("Live ")).await;
    let stateless = panel(db).like(&app).without_project_state().build();
    let (status, body) = stateless
        .get(&format!("/panel/live?projectId={project_id}"))
        .await;
    assert_error(
        status,
        &body,
        StatusCode::SERVICE_UNAVAILABLE,
        "SERVICE_UNAVAILABLE",
    );

    // A failing project state is the worker's `onError`.
    app.project_state
        .failing
        .store(true, std::sync::atomic::Ordering::Relaxed);
    let (status, body) = app
        .get(&format!("/panel/live?projectId={project_id}"))
        .await;
    assert_error(
        status,
        &body,
        StatusCode::INTERNAL_SERVER_ERROR,
        "INTERNAL_ERROR",
    );
}
