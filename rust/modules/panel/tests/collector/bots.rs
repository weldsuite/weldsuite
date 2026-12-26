//! The bot filter of `POST /e` and `POST /r`: a bot's events go to the bots
//! subject (`panel.bots.v1.<workspace>`) and nowhere else, and count as
//! nothing.

use http::{HeaderValue, StatusCode};
use serde_json::{Value, json};

use crate::harness::{
    BOTS_SUBJECT, Collector, Project, REPLAYS_SUBJECT, batch, browser, collector, event, gzip,
    post_events,
};

const GOOGLEBOT: &str = "Mozilla/5.0 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)";

/// Sends `body` as `POST /e` with the user agent, or the harness's Safari.
async fn send(collector: &Collector, body: &Value, user_agent: Option<&'static str>) {
    let mut request = post_events("/public/panel/e", body);
    if let Some(user_agent) = user_agent {
        request
            .headers_mut()
            .insert("user-agent", HeaderValue::from_static(user_agent));
    }
    assert_eq!(collector.send(request).await.status, StatusCode::NO_CONTENT);
}

async fn bots(collector: &Collector) -> Vec<Value> {
    collector
        .messages(BOTS_SUBJECT)
        .await
        .iter()
        .map(|message| message.payload_json().expect("a JSON row"))
        .collect()
}

fn counted(collector: &Collector) -> usize {
    collector.usage.events.lock().expect("the counts").len()
}

#[tokio::test]
async fn a_known_crawler_is_only_among_the_bots() {
    let collector = collector();
    let project = Project::new();
    collector.put_project(&project).await;
    let identified = event(
        "1",
        &json!({ "user_id": "usr_1", "props": { "secret": "x" } }),
    );
    send(
        &collector,
        &batch(&project.token, true, &[identified, event("2", &json!({}))]),
        Some(GOOGLEBOT),
    )
    .await;

    let rows = bots(&collector).await;
    assert_eq!(rows.len(), 2);
    assert_eq!(rows[0]["project_id"], project.id.as_str());
    assert_eq!(rows[0]["reason"], "crawler");
    assert_eq!(rows[0]["bot_name"], "Googlebot");
    assert_eq!(rows[0]["path"], "/pricing");
    assert_eq!(rows[0]["session_id"], "s-session-1");
    // What the page was called and what the event carried stay behind.
    for column in ["url", "title", "properties"] {
        assert!(rows[0].get(column).is_none(), "{column}");
    }
    // No report, no usage, no live view.
    assert!(collector.rows().await.is_empty());
    assert_eq!(counted(&collector), 0);
    assert_eq!(collector.project_state.call_count(), 0);
}

#[tokio::test]
async fn a_browser_that_says_it_is_automated_is_a_bot() {
    let collector = collector();
    let project = Project::new();
    collector.put_project(&project).await;
    let mut body = batch(&project.token, true, &[event("1", &json!({}))]);
    body["automated"] = json!(true);
    send(&collector, &body, None).await;
    let rows = bots(&collector).await;
    assert_eq!(rows.len(), 1);
    assert_eq!(rows[0]["reason"], "headless");
    assert_eq!(rows[0]["bot_name"], Value::Null);
    assert!(collector.rows().await.is_empty());
}

#[tokio::test]
async fn turned_off_everything_counts() {
    let collector = collector();
    let mut project = Project::new();
    project.settings = json!({ "botFilter": false });
    collector.put_project(&project).await;
    send(
        &collector,
        &batch(&project.token, true, &[event("1", &json!({}))]),
        Some(GOOGLEBOT),
    )
    .await;
    assert_eq!(collector.rows().await.len(), 1);
    assert!(bots(&collector).await.is_empty());
    assert_eq!(counted(&collector), 1);
}

#[tokio::test]
async fn marks_made_by_hand_win() {
    let collector = collector();
    let mut marked = Project::new();
    marked.settings = json!({ "botMarks": [
        { "id": "usr_9", "bot": true, "also": ["a-visitor-1"], "at": "2026-12-26T10:00:00.000Z" },
    ] });
    let mut cleared = Project::new();
    cleared.settings = json!({ "botMarks": [{ "id": "a-visitor-1", "bot": false }] });
    for project in [&marked, &cleared] {
        collector.put_project(project).await;
    }
    // Someone in an ordinary browser, marked a bot by an id linked to them.
    send(
        &collector,
        &batch(&marked.token, true, &[event("1", &json!({}))]),
        None,
    )
    .await;
    // A crawler's user agent, marked as no bot.
    send(
        &collector,
        &batch(&cleared.token, true, &[event("2", &json!({}))]),
        Some(GOOGLEBOT),
    )
    .await;
    let rows = bots(&collector).await;
    assert_eq!(rows.len(), 1);
    assert_eq!(rows[0]["project_id"], marked.id.as_str());
    assert_eq!(rows[0]["reason"], "manual");
    let rows = collector.rows().await;
    assert_eq!(rows.len(), 1);
    assert_eq!(rows[0]["project_id"], cleared.id.as_str());
}

#[tokio::test]
async fn a_bot_s_recording_is_not_kept() {
    let collector = collector();
    let project = Project::new();
    collector.put_project(&project).await;
    let mut body = batch(&project.token, true, &[event("1", &json!({}))]);
    body["automated"] = json!(true);
    send(&collector, &body, None).await;
    session_known(&collector).await;
    for session in ["s-session-1", "s-someone"] {
        send_chunk(&collector, &project, session, None).await;
    }
    assert_eq!(recorded(&collector).await, ["s-someone"]);
}

#[tokio::test]
async fn a_visitor_marked_as_no_bot_is_recorded() {
    let collector = collector();
    let mut project = Project::new();
    project.settings = json!({ "botMarks": [{ "id": "a-visitor-1", "bot": false }] });
    collector.put_project(&project).await;
    let body = batch(&project.token, true, &[event("1", &json!({}))]);
    send(&collector, &body, Some(GOOGLEBOT)).await;
    session_known(&collector).await;
    // The same user agent, of a visitor nobody marked.
    for session in ["s-session-1", "s-crawler"] {
        send_chunk(&collector, &project, session, Some(GOOGLEBOT)).await;
    }
    assert_eq!(recorded(&collector).await, ["s-session-1"]);
}

/// Waits for the events' batch: its session has to be known before a chunk
/// of it comes.
async fn session_known(collector: &Collector) {
    for _ in 0..100 {
        if !collector.bus.messages().is_empty() {
            break;
        }
        tokio::task::yield_now().await;
    }
}

/// Sends the first chunk of the session's recording.
async fn send_chunk(
    collector: &Collector,
    project: &Project,
    session: &str,
    user_agent: Option<&'static str>,
) {
    let now = time::OffsetDateTime::now_utc().unix_timestamp() * 1000;
    let mut request = browser(
        "POST",
        &format!(
            "/public/panel/r?t={}&s={session}&q=0&a={}&b={now}&f=1",
            project.token,
            now - 4_000
        ),
        Some("application/octet-stream"),
        gzip(br#"[{"type":2,"data":{}}]"#),
        Some("https://example.com"),
        "203.0.113.7",
    );
    if let Some(user_agent) = user_agent {
        request
            .headers_mut()
            .insert("user-agent", HeaderValue::from_static(user_agent));
    }
    assert_eq!(collector.send(request).await.status, StatusCode::NO_CONTENT);
}

/// The sessions with a recording.
async fn recorded(collector: &Collector) -> Vec<String> {
    collector
        .messages(REPLAYS_SUBJECT)
        .await
        .iter()
        .map(|message| {
            let row: Value = message.payload_json().expect("a JSON row");
            row["session_id"].as_str().expect("a session").to_owned()
        })
        .collect()
}
