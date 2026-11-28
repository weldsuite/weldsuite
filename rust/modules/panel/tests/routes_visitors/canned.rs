//! Canned engine rows, answered by statement name (`sessions.list`,
//! `recordings.manifest`, `activity.events`, …), so concurrent statements
//! get the right rows whatever order they arrive in.

use serde_json::{Value, json};

use crate::common::TestApp;

/// What the engine answers, per statement.
#[derive(Clone, Default)]
pub(crate) struct Canned {
    /// `sessions.list`: the `sessions` kind's aggregate rows.
    pub(crate) sessions: Vec<Value>,
    /// `sessions.chunks`: chunk counts per session.
    pub(crate) session_chunks: Vec<Value>,
    /// `recordings.manifest`: a session's chunk rows.
    pub(crate) manifest: Vec<Value>,
    /// `activity.events`: recent events, newest first.
    pub(crate) events: Vec<Value>,
    /// `activity.count`: events in 90 days.
    pub(crate) count: Option<i64>,
    /// `people.cohort`: the people of a cohort.
    pub(crate) cohort: Vec<Value>,
    /// `erasure.sessions`: an erased person's sessions.
    pub(crate) erasure_sessions: Vec<Value>,
    /// `erasure.chunks`: their chunk keys.
    pub(crate) erasure_chunks: Vec<Value>,
}

impl Canned {
    /// Has `app`'s engine answer with these rows (anything else: no rows).
    pub(crate) fn install(self, app: &TestApp) {
        app.engine.answer_with(move |query| {
            Ok(match query.name.as_str() {
                "sessions.list" => self.sessions.clone(),
                "sessions.chunks" => self.session_chunks.clone(),
                "recordings.manifest" => self.manifest.clone(),
                "activity.events" => self.events.clone(),
                "activity.count" => self
                    .count
                    .map(|n| vec![json!({ "n": n })])
                    .unwrap_or_default(),
                "people.cohort" => self.cohort.clone(),
                "erasure.sessions" => self.erasure_sessions.clone(),
                "erasure.chunks" => self.erasure_chunks.clone(),
                _ => Vec::new(),
            })
        });
    }
}

/// One session's aggregate row (`sessions.list`).
pub(crate) fn session_row(session_id: &str, person: &str, user_id: Option<&str>) -> Value {
    json!({
        "session_id": session_id,
        "started": "2026-11-27 10:00:00",
        "ended": "2026-11-27 10:05:30",
        "duration_seconds": 330,
        "pageviews": 3,
        "clicks": 2,
        "events": 9,
        "rage": 1,
        "dead": 0,
        "quickback": 0,
        "excessive": 0,
        "errors": 1,
        "entry_page": "/",
        "exit_page": "/pricing",
        "device": "desktop",
        "browser": "Safari",
        "os": "macOS",
        "country": "NL",
        "person": person,
        "user_id": user_id,
    })
}

/// Where the collector stores chunk `seq` of `session_id`.
pub(crate) fn chunk_key(
    workspace_id: &str,
    project_id: &str,
    session_id: &str,
    seq: u32,
) -> String {
    format!("30d/{workspace_id}/{project_id}/2026-11-27/{session_id}/{seq}.json.gz")
}

/// One chunk row of `replay_chunks_v1` (`recordings.manifest`).
pub(crate) fn chunk_row(key: &str, seq: u32) -> Value {
    json!({
        "seq": seq,
        "ts_start": format!("2026-11-27 10:0{seq}:00"),
        "ts_end": format!("2026-11-27 10:0{seq}:59"),
        "bytes": 900 + seq,
        "has_full_snapshot": seq == 0,
        "r2_key": key,
    })
}

/// One event of `activity.events`.
pub(crate) fn event_row(id: &str, name: &str, ts: &str, session_id: &str) -> Value {
    json!({
        "event_id": id,
        "name": name,
        "ts": ts,
        "path": "/pricing",
        "url": "https://example.com/pricing",
        "title": "Pricing",
        "session_id": session_id,
        "el_text": null,
        "error_message": null,
        "properties": "{\"plan\":\"pro\"}",
    })
}

/// The events published besides the project's own (`panel_project:*`, from
/// the setup): what a visitor route published.
pub(crate) async fn visitor_events(app: &TestApp) -> Vec<Value> {
    app.events()
        .await
        .into_iter()
        .filter(|event| {
            !event["eventType"]
                .as_str()
                .unwrap_or_default()
                .starts_with("panel_project:")
        })
        .collect()
}
