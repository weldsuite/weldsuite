//! `POST /r` (a recording chunk) and `POST /snap` (a heatmap page
//! snapshot): gzip bodies to the replays bucket, the chunk's row to the
//! chunk index (`panel.replays.v1.<workspace>`), a session's first chunk
//! counted as a recording.

use std::sync::Arc;

use http::StatusCode;
use serde_json::json;
use weldsuite_panel::{CacheRateLimiter, Limit, RateLimiter};
use weldsuite_ports::{Cache, DynCache, MemoryCache};

use crate::harness::{
    Collector, Options, Project, REPLAYS_SUBJECT, browser, collector, collector_with, gzip,
};

fn now_ms() -> i64 {
    i64::try_from(time::OffsetDateTime::now_utc().unix_timestamp_nanos() / 1_000_000).expect("now")
}

fn today() -> String {
    let now = time::OffsetDateTime::now_utc();
    format!(
        "{:04}-{:02}-{:02}",
        now.year(),
        u8::from(now.month()),
        now.day()
    )
}

/// `POST <path>` of `body` from `https://example.com`.
async fn post(collector: &Collector, path: &str, body: Vec<u8>) -> crate::common::Answered {
    collector
        .send(browser(
            "POST",
            path,
            Some("application/octet-stream"),
            body,
            Some("https://example.com"),
            "203.0.113.7",
        ))
        .await
}

fn chunk_path(token: &str, session: &str, seq: u64) -> String {
    let start = now_ms() - 5_000;
    format!(
        "/public/panel/r?t={token}&s={session}&q={seq}&a={start}&b={}&f={}",
        start + 4_000,
        u8::from(seq == 0)
    )
}

#[tokio::test]
async fn a_chunk_is_stored_indexed_and_its_recording_counted_once() {
    let collector = collector();
    let project = Project::new();
    collector.put_project(&project).await;
    let body = gzip(br#"[{"type":2,"data":{}}]"#);

    for seq in [0, 1] {
        let answered = post(
            &collector,
            &chunk_path(&project.token, "s-rec-1", seq),
            body.clone(),
        )
        .await;
        assert_eq!(answered.status, StatusCode::NO_CONTENT, "{}", answered.body);
    }
    let messages = collector.messages(REPLAYS_SUBJECT).await;
    assert_eq!(messages.len(), 2);
    let day = today();
    for (seq, message) in messages.iter().enumerate() {
        let key = format!(
            "30d/{}/{}/{day}/s-rec-1/{seq}.json.gz",
            project.workspace_id, project.id
        );
        assert_eq!(
            message.subject,
            format!("panel.replays.v1.{}", project.workspace_id)
        );
        // One row per chunk: the object key is the message id.
        assert_eq!(message.id, key);
        let row = message.payload_json().expect("row");
        assert_eq!(row["r2_key"], key.as_str());
        assert_eq!(row["session_id"], "s-rec-1");
        assert_eq!(row["seq"], seq);
        assert_eq!(row["bytes"], body.len());
        assert_eq!(row["has_full_snapshot"], seq == 0);
        assert_eq!(row["workspace_id"], project.workspace_id.as_str());
    }
    // Recordings live under `replays/` in the panel bucket.
    let mut keys = collector.bucket.keys();
    keys.sort();
    assert_eq!(
        keys,
        vec![
            format!(
                "replays/30d/{}/{}/{day}/s-rec-1/0.json.gz",
                project.workspace_id, project.id
            ),
            format!(
                "replays/30d/{}/{}/{day}/s-rec-1/1.json.gz",
                project.workspace_id, project.id
            ),
        ]
    );
    assert_eq!(
        *collector.usage.recordings.lock().expect("usage"),
        vec![(project.workspace_id.clone(), day, 1)]
    );
}

#[tokio::test]
async fn a_chunk_names_its_place_in_the_session() {
    let collector = collector();
    let project = Project::new();
    collector.put_project(&project).await;
    let body = gzip(b"[]");
    let t = &project.token;
    for (query, problem) in [
        ("s=s-1&q=0&a=1&b=2&f=1".to_owned(), "t:"),
        (format!("t={t}&s=bad%20id&q=0&a=1&b=2&f=1"), "s:"),
        (format!("t={t}&s=s-1&q=100001&a=1&b=2&f=1"), "q:"),
        (format!("t={t}&s=s-1&q=-1&a=1&b=2&f=1"), "q:"),
        (format!("t={t}&s=s-1&q=0&a=5&b=2&f=1"), "a, b:"),
        (format!("t={t}&s=s-1&q=0&a=1e3&b=2000&f=1"), "a, b:"),
        (format!("t={t}&s=s-1&q=0&a=1&b=2&f=2"), "f:"),
    ] {
        let answered = post(
            &collector,
            &format!("/public/panel/r?{query}"),
            body.clone(),
        )
        .await;
        assert_eq!(answered.status, StatusCode::BAD_REQUEST, "{query}");
        assert_eq!(answered.body["error"]["code"], "invalid_request");
        let message = answered.body["error"]["message"].as_str().expect("message");
        assert!(message.starts_with(problem), "{query}: {message}");
    }

    // The body must be gzip, and at most 1 MiB.
    let answered = post(
        &collector,
        &chunk_path(t, "s-1", 0),
        b"{\"plain\":\"json body\"}".to_vec(),
    )
    .await;
    assert_eq!(answered.status, StatusCode::BAD_REQUEST);
    assert_eq!(answered.body["error"]["code"], "invalid_body");
    let mut too_big = gzip(b"[]");
    too_big.resize(1024 * 1024 + 1, 0);
    let answered = post(&collector, &chunk_path(t, "s-1", 0), too_big).await;
    assert_eq!(answered.status, StatusCode::PAYLOAD_TOO_LARGE);

    let answered = post(
        &collector,
        &chunk_path(&crate::harness::token(), "s-1", 0),
        body,
    )
    .await;
    assert_eq!(answered.status, StatusCode::NOT_FOUND);
    assert_eq!(answered.body["error"]["code"], "unknown_project");
    collector.settle().await;
    assert!(collector.bucket.keys().is_empty());
}

#[tokio::test]
async fn recordings_that_are_off_or_over_quota_are_accepted_and_dropped() {
    let collector = collector();
    let mut off = Project::new();
    off.settings = json!({ "recordingSampleRate": 0 });
    let mut paused = Project::new();
    paused.status = "paused".to_owned();
    let over = Project::new();
    let wrong_origin = Project::new();
    for project in [&off, &paused, &over, &wrong_origin] {
        collector.put_project(project).await;
    }
    collector
        .set_quota(&over.workspace_id, "replay_blocked")
        .await;
    let body = gzip(b"[]");
    for project in [&off, &paused, &over] {
        let answered = post(
            &collector,
            &chunk_path(&project.token, "s-1", 0),
            body.clone(),
        )
        .await;
        assert_eq!(answered.status, StatusCode::NO_CONTENT);
    }
    // Unlike `/e`, a chunk from another site is dropped, not refused.
    let answered = collector
        .send(browser(
            "POST",
            &chunk_path(&wrong_origin.token, "s-1", 0),
            None,
            body,
            Some("https://evil.example.net"),
            "203.0.113.7",
        ))
        .await;
    assert_eq!(answered.status, StatusCode::NO_CONTENT);
    collector.settle().await;
    assert!(collector.bucket.keys().is_empty());
    assert!(collector.bus.messages().is_empty());
    assert!(collector.usage.recordings.lock().expect("usage").is_empty());
}

#[tokio::test]
async fn without_the_bucket_recordings_are_off() {
    let collector = collector_with(Options {
        replays: false,
        ..Options::default()
    });
    let project = Project::new();
    collector.put_project(&project).await;
    let answered = post(
        &collector,
        &chunk_path(&project.token, "s-1", 0),
        gzip(b"[]"),
    )
    .await;
    assert_eq!(answered.status, StatusCode::NO_CONTENT);
    collector.settle().await;
    assert!(collector.bus.messages().is_empty());
}

#[tokio::test]
async fn over_the_replay_limit_is_429() {
    let collector = collector();
    collector.limiter.refuse(Limit::Replays);
    let project = Project::new();
    collector.put_project(&project).await;
    let answered = post(
        &collector,
        &chunk_path(&project.token, "s-1", 0),
        gzip(b"[]"),
    )
    .await;
    assert_eq!(answered.status, StatusCode::TOO_MANY_REQUESTS);
    assert_eq!(answered.headers["retry-after"], "10");
    // `/snap` has its own limit.
    let answered = post(
        &collector,
        &format!("/public/panel/snap?t={}&g=pricing&d=desktop", project.token),
        gzip(b"{}"),
    )
    .await;
    assert_eq!(answered.status, StatusCode::NO_CONTENT);
}

#[tokio::test]
async fn a_snapshot_is_kept_only_when_the_project_asked_for_it() {
    let collector = collector();
    let project = Project::new();
    collector.put_project(&project).await;
    let request_key = format!("panel:snapshot-request:{}", project.id);
    let request =
        json!({ "pageGroupId": "pricing", "urlPattern": "/pricing", "deviceClass": "desktop" });
    collector
        .cache
        .put(&request_key, &request.to_string(), None)
        .await
        .expect("cache write");
    let snap = |group: &str, device: &str| {
        format!(
            "/public/panel/snap?t={}&g={group}&d={device}",
            project.token
        )
    };

    // Not what was asked for: accepted, not kept.
    let answered = post(&collector, &snap("pricing", "mobile"), gzip(b"{}")).await;
    assert_eq!(answered.status, StatusCode::NO_CONTENT);
    collector.settle().await;
    assert!(collector.bucket.keys().is_empty());

    let answered = post(&collector, &snap("pricing", "desktop"), gzip(b"{}")).await;
    assert_eq!(answered.status, StatusCode::NO_CONTENT);
    collector.settle().await;
    assert_eq!(
        collector.bucket.keys(),
        vec![format!(
            "snapshots/{}/{}/pricing/desktop.json.gz",
            project.workspace_id, project.id
        )]
    );
    // Answered: visitors stop being asked.
    assert_eq!(
        collector.cache.get(&request_key).await.expect("cache read"),
        None
    );

    for (path, problem) in [
        ("/public/panel/snap?g=pricing&d=desktop".to_owned(), "t:"),
        (snap("bad%20group", "desktop"), "g:"),
        (snap("pricing", "watch"), "d:"),
    ] {
        let answered = post(&collector, &path, gzip(b"{}")).await;
        assert_eq!(answered.status, StatusCode::BAD_REQUEST, "{path}");
        let message = answered.body["error"]["message"].as_str().expect("message");
        assert!(message.starts_with(problem), "{path}: {message}");
    }
}

#[tokio::test]
async fn snapshots_are_limited_to_sixty_a_minute_per_address() {
    let cache = Arc::new(MemoryCache::default());
    let limiter: Arc<dyn RateLimiter> = Arc::new(CacheRateLimiter::new(
        Arc::clone(&cache) as Arc<dyn DynCache>
    ));
    let collector = collector_with(Options {
        limits: Some(limiter),
        cache: Some(cache),
        ..Options::default()
    });
    let minute = || {
        time::OffsetDateTime::now_utc()
            .unix_timestamp()
            .div_euclid(60)
    };
    // The limit applies before the request is read: a malformed one counts too.
    let started = minute();
    let mut statuses: Vec<StatusCode> = Vec::new();
    for _ in 0..61 {
        statuses.push(
            post(&collector, "/public/panel/snap", Vec::new())
                .await
                .status,
        );
    }
    assert!(
        statuses[..60]
            .iter()
            .all(|status| *status == StatusCode::BAD_REQUEST),
        "{statuses:?}"
    );
    // When the minute turned during the loop the count started over.
    if minute() == started {
        assert_eq!(statuses[60], StatusCode::TOO_MANY_REQUESTS);
    }
    // Another address has its own count.
    let answered = collector
        .send(browser(
            "POST",
            "/public/panel/snap",
            None,
            Vec::new(),
            Some("https://example.com"),
            "198.51.100.9",
        ))
        .await;
    assert_eq!(answered.status, StatusCode::BAD_REQUEST);
}
