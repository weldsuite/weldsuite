//! `/api/panel/sessions`: one recording's detail, its chunk bytes from the
//! replays bucket, favourites (with their `keep/` copies) and the AI
//! summary.

use axum::body::Body;
use http::{Request, StatusCode};
use serde_json::{Value, json};
use weldsuite_db::PgPool;
use weldsuite_ports::{FileStore, PutOptions};

use crate::canned::{Canned, chunk_key, chunk_row, event_row, session_row, visitor_events};
use crate::common::{
    ALL, TestApp, assert_error, assert_invalid, databases, fresh, keys, lazy_pool, panel, person,
    read,
};

#[tokio::test]
async fn every_route_needs_recordings_read() {
    let without: Vec<&str> = ALL
        .iter()
        .copied()
        .filter(|p| *p != keys::PANEL_RECORDINGS_READ)
        .collect();
    let body = json!({ "projectId": "pnp_1" });
    let cases: [(&str, &str, Option<&Value>); 6] = [
        ("GET", "/panel/sessions/s-1?projectId=pnp_1", None),
        ("GET", "/panel/sessions/s-1/chunks/0?projectId=pnp_1", None),
        ("PUT", "/panel/sessions/s-1/favorite", Some(&body)),
        (
            "DELETE",
            "/panel/sessions/s-1/favorite?projectId=pnp_1",
            None,
        ),
        ("GET", "/panel/sessions/s-1/summary?projectId=pnp_1", None),
        ("POST", "/panel/sessions/s-1/summary", Some(&body)),
    ];
    for (method, path, body) in cases {
        let app = panel(lazy_pool()).permissions(&without).build();
        let (status, answer) = app.call(method, path, body).await;
        assert_error(status, &answer, StatusCode::FORBIDDEN, "FORBIDDEN");
        assert!(app.events().await.is_empty(), "{method} {path}");
    }
}

#[tokio::test]
async fn requests_are_validated_before_anything_is_read() {
    let app = panel(lazy_pool()).build();
    for path in [
        "/panel/sessions/s-1",
        "/panel/sessions/s-1/chunks/0",
        "/panel/sessions/s-1/summary",
    ] {
        let (status, body) = app.get(path).await;
        assert_invalid(status, &body, &["projectId"]);
    }
    let (status, body) = app.delete("/panel/sessions/s-1/favorite").await;
    assert_invalid(status, &body, &["projectId"]);
    let (status, body) = app.put("/panel/sessions/s-1/favorite", &json!({})).await;
    assert_invalid(status, &body, &["projectId"]);
    let (status, body) = app
        .put(
            "/panel/sessions/s-1/favorite",
            &json!({ "projectId": "pnp_1", "note": "n".repeat(2001) }),
        )
        .await;
    assert_invalid(status, &body, &["note"]);
    let (status, body) = app.post("/panel/sessions/s-1/summary", &json!({})).await;
    assert_invalid(status, &body, &["projectId"]);
    let (status, body) = app
        .post(
            "/panel/sessions/s-1/summary",
            &json!({ "projectId": "pnp_1", "regenerate": "yes" }),
        )
        .await;
    assert_invalid(status, &body, &["regenerate"]);

    // A session id is `[A-Za-z0-9_-]{1,64}`.
    for (method, path, body) in [
        ("GET", "/panel/sessions/a%27b?projectId=pnp_1", None),
        ("GET", "/panel/sessions/a%27b/summary?projectId=pnp_1", None),
        (
            "PUT",
            "/panel/sessions/a%27b/favorite",
            Some(json!({ "projectId": "pnp_1" })),
        ),
        (
            "POST",
            "/panel/sessions/a%27b/summary",
            Some(json!({ "projectId": "pnp_1" })),
        ),
    ] {
        let (status, answer) = app.call(method, path, body.as_ref()).await;
        assert_error(status, &answer, StatusCode::BAD_REQUEST, "BAD_REQUEST");
        assert_eq!(answer["error"]["message"], "Invalid session id", "{path}");
    }
    // A chunk number is a whole number from 0 to 100000.
    for seq in ["x", "-1", "1.5", "100001"] {
        let (status, body) = app
            .get(&format!("/panel/sessions/s-1/chunks/{seq}?projectId=pnp_1"))
            .await;
        assert_error(status, &body, StatusCode::BAD_REQUEST, "BAD_REQUEST");
        assert_eq!(body["error"]["message"], "Invalid chunk number");
    }
    let published = app.events().await;
    assert!(published.is_empty(), "{published:?}");
}

/// A recording: its project, session id and chunk keys, with the chunks in
/// the bucket and the engine answering its rows.
struct Recording {
    project_id: String,
    session_id: String,
    keys: Vec<String>,
}

async fn recording(app: &TestApp) -> Recording {
    let (project_id, _) = app.website(&fresh("Recordings ")).await;
    let session_id = fresh("s-");
    let keys: Vec<String> = (0..2)
        .map(|seq| chunk_key(&app.workspace_id, &project_id, &session_id, seq))
        .collect();
    for (seq, key) in keys.iter().enumerate() {
        app.replays
            .put(
                key,
                format!("\u{1f}\u{8b}chunk {seq}").into_bytes(),
                &PutOptions::content_type("application/gzip"),
            )
            .await
            .expect("a chunk");
    }
    app.project_state.with(|data| {
        data.people = vec![person("u-ada", Some("ada@example.com"), &["a-1"])];
    });
    Canned {
        sessions: vec![session_row(&session_id, "a-1", Some("u-ada"))],
        session_chunks: vec![json!({ "session_id": session_id, "chunks": 2 })],
        manifest: vec![
            chunk_row(&keys[1], 1),
            chunk_row(&keys[0], 0),
            // Another workspace's key is never served.
            chunk_row(&chunk_key("ws_other", &project_id, &session_id, 2), 2),
        ],
        events: vec![
            event_row("evt-3", "Signed up", "2026-11-27 10:04:00", &session_id),
            event_row("evt-2", "$pageleave", "2026-11-27 10:03:00", &session_id),
            event_row("evt-1", "$pageview", "2026-11-27 10:00:00", &session_id),
        ],
        ..Canned::default()
    }
    .install(app);
    Recording {
        project_id,
        session_id,
        keys,
    }
}

async fn insert_summary(db: &PgPool, project_id: &str, session_id: &str) -> String {
    let id = fresh("pna_");
    sqlx::query(
        "insert into panel_ai_summaries \
         (id, project_id, scope, session_id, summary, model_id, credits_charged, created_by_user_id) \
         values ($1, $2, 'session', $3, $4::jsonb, 'mistral-small', 3, 'user_panel_test')",
    )
    .bind(&id)
    .bind(project_id)
    .bind(session_id)
    .bind(json!({ "headline": "Compared plans, then signed up" }).to_string())
    .execute(db)
    .await
    .expect("a summary");
    id
}

#[tokio::test]
async fn a_recordings_detail_carries_its_chunks_markers_and_person() {
    let Some((db, master)) = databases() else {
        return;
    };
    let app = panel(db.clone()).master(master).build();
    let rec = recording(&app).await;
    let path = format!(
        "/panel/sessions/{}?projectId={}",
        rec.session_id, rec.project_id
    );

    let detail = read(&app, &path).await;
    assert_eq!(detail["projectId"], rec.project_id.as_str());
    let session = &detail["session"];
    assert_eq!(session["sessionId"], rec.session_id.as_str());
    assert_eq!(session["startedAt"], "2026-11-27T10:00:00.000Z");
    assert_eq!(session["durationSeconds"], 330);
    assert_eq!(session["distinctId"], "a-1");
    assert_eq!(session["userId"], "u-ada");
    assert_eq!(session["favorite"], false);
    // The chunks in order, the foreign one left out.
    assert_eq!(
        detail["chunks"],
        json!([
            { "seq": 0, "tsStart": "2026-11-27T10:00:00.000Z", "tsEnd": "2026-11-27T10:00:59.000Z", "bytes": 900, "hasFullSnapshot": true },
            { "seq": 1, "tsStart": "2026-11-27T10:01:00.000Z", "tsEnd": "2026-11-27T10:01:59.000Z", "bytes": 901, "hasFullSnapshot": false },
        ])
    );
    // Timeline markers oldest first, without page leaves.
    let markers: Vec<&str> = detail["events"]
        .as_array()
        .expect("markers")
        .iter()
        .filter_map(|e| e["eventId"].as_str())
        .collect();
    assert_eq!(markers, ["evt-1", "evt-3"]);
    assert_eq!(detail["person"]["userId"], "u-ada");
    assert_eq!(detail["favorite"], Value::Null);
    assert_eq!(detail["summary"], Value::Null);
    assert_eq!(detail["otherSessions"], json!([]));
    // The manifest is cached for the chunk route.
    let manifest = app
        .cached(&format!(
            "panel:replay-manifest:{}:{}",
            rec.project_id, rec.session_id
        ))
        .await
        .expect("a cached manifest");
    assert_eq!(
        serde_json::from_str::<Value>(&manifest).expect("JSON"),
        json!({ "0": rec.keys[0], "1": rec.keys[1] })
    );

    // Without `panel_people:read` the visit shows, not the person.
    let watcher = panel(db)
        .like(&app)
        .permissions(&[keys::PANEL_RECORDINGS_READ])
        .build();
    let detail = read(&watcher, &path).await;
    assert_eq!(detail["person"], Value::Null);
    assert_eq!(detail["session"]["sessionId"], rec.session_id.as_str());
}

#[tokio::test]
async fn a_recordings_detail_answers_404_and_503() {
    let Some((db, master)) = databases() else {
        return;
    };
    let app = panel(db.clone()).master(master).build();
    let rec = recording(&app).await;
    let path = format!(
        "/panel/sessions/{}?projectId={}",
        rec.session_id, rec.project_id
    );
    let (status, body) = app
        .get(&format!(
            "/panel/sessions/{}?projectId=pnp_does_not_exist",
            rec.session_id
        ))
        .await;
    assert_error(status, &body, StatusCode::NOT_FOUND, "NOT_FOUND");

    let stateless = panel(db.clone()).like(&app).without_project_state().build();
    let (status, body) = stateless.get(&path).await;
    assert_error(
        status,
        &body,
        StatusCode::SERVICE_UNAVAILABLE,
        "SERVICE_UNAVAILABLE",
    );
    assert_eq!(
        body["error"]["message"],
        "Recordings are not configured here"
    );
    let engineless = panel(db).like(&app).without_engine().build();
    let (status, body) = engineless.get(&path).await;
    assert_error(
        status,
        &body,
        StatusCode::SERVICE_UNAVAILABLE,
        "SERVICE_UNAVAILABLE",
    );

    // The engine has no such session.
    Canned::default().install(&app);
    let (status, body) = app.get(&path).await;
    assert_error(status, &body, StatusCode::NOT_FOUND, "NOT_FOUND");
}

#[tokio::test]
async fn a_chunk_is_served_from_the_bucket_by_its_manifest() {
    let Some((db, master)) = databases() else {
        return;
    };
    let app = panel(db).master(master).build();
    let rec = recording(&app).await;
    let chunk = |seq: &str| {
        format!(
            "/panel/sessions/{}/chunks/{seq}?projectId={}",
            rec.session_id, rec.project_id
        )
    };

    let answered = app
        .send(
            Request::builder()
                .uri(chunk("1"))
                .body(Body::empty())
                .expect("request"),
        )
        .await;
    assert_eq!(answered.status, StatusCode::OK);
    assert_eq!(answered.body, "\u{1f}\u{8b}chunk 1");
    assert_eq!(answered.headers["content-type"], "application/gzip");
    assert_eq!(answered.headers["cache-control"], "private, max-age=3600");
    assert_eq!(answered.headers["x-content-type-options"], "nosniff");
    assert!(answered.headers.contains_key("etag"));

    // The manifest is cached now: the next chunk needs no statement.
    let before = app.engine.query_count();
    let (status, _) = app.get(&chunk("0")).await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(app.engine.query_count(), before);

    // Not in the manifest, the foreign key, and a chunk gone from the bucket.
    for seq in ["7", "2"] {
        let (status, body) = app.get(&chunk(seq)).await;
        assert_error(status, &body, StatusCode::NOT_FOUND, "NOT_FOUND");
    }
    app.replays
        .delete(&rec.keys[0])
        .await
        .expect("delete a chunk");
    let (status, body) = app.get(&chunk("0")).await;
    assert_error(status, &body, StatusCode::NOT_FOUND, "NOT_FOUND");

    let (status, body) = app
        .get(&format!(
            "/panel/sessions/{}/chunks/0?projectId=pnp_does_not_exist",
            rec.session_id
        ))
        .await;
    assert_error(status, &body, StatusCode::NOT_FOUND, "NOT_FOUND");
}

#[tokio::test]
async fn a_favourite_keeps_its_chunks_and_unfavouriting_drops_them() {
    let Some((db, master)) = databases() else {
        return;
    };
    let app = panel(db).master(master).build();
    let rec = recording(&app).await;
    let keep: Vec<String> = rec
        .keys
        .iter()
        .map(|key| format!("keep/{}", key.split_once('/').expect("a tier").1))
        .collect();
    let favourite = format!("/panel/sessions/{}/favorite", rec.session_id);

    let (status, body) = app
        .put(
            &favourite,
            &json!({ "projectId": rec.project_id, "note": "Rage clicks on pricing" }),
        )
        .await;
    assert_eq!(status, StatusCode::OK, "{body}");
    let saved = &body["data"];
    let id = saved["id"].as_str().expect("id").to_owned();
    assert!(id.starts_with("pnf_"), "{id}");
    assert_eq!(saved["projectId"], rec.project_id.as_str());
    assert_eq!(saved["sessionId"], rec.session_id.as_str());
    assert_eq!(saved["note"], "Rage clicks on pricing");
    assert_eq!(saved["favoritedByUserId"], app.user.as_str());
    let stored = app.replays.keys();
    assert!(keep.iter().all(|key| stored.contains(key)), "{stored:?}");

    // Again: the same favourite, the note replaced.
    let (status, body) = app
        .put(&favourite, &json!({ "projectId": rec.project_id }))
        .await;
    assert_eq!(status, StatusCode::OK, "{body}");
    assert_eq!(body["data"]["id"], id.as_str());
    assert_eq!(body["data"]["note"], Value::Null);
    let detail = read(
        &app,
        &format!(
            "/panel/sessions/{}?projectId={}",
            rec.session_id, rec.project_id
        ),
    )
    .await;
    assert_eq!(detail["favorite"]["id"], id.as_str());
    assert_eq!(detail["session"]["favorite"], true);

    // A favourite's chunk outlives the original.
    app.replays.delete(&rec.keys[0]).await.expect("expire");
    let (status, _) = app
        .get(&format!(
            "/panel/sessions/{}/chunks/0?projectId={}",
            rec.session_id, rec.project_id
        ))
        .await;
    assert_eq!(status, StatusCode::OK);

    let (status, body) = app
        .delete(&format!("{favourite}?projectId={}", rec.project_id))
        .await;
    assert_eq!(status, StatusCode::NO_CONTENT, "{body}");
    let stored = app.replays.keys();
    assert!(keep.iter().all(|key| !stored.contains(key)), "{stored:?}");
    let (status, body) = app
        .delete(&format!("{favourite}?projectId={}", rec.project_id))
        .await;
    assert_error(status, &body, StatusCode::NOT_FOUND, "NOT_FOUND");

    // Visitor data never goes on the entity bus.
    let published = visitor_events(&app).await;
    assert!(published.is_empty(), "{published:?}");
}

#[tokio::test]
async fn only_a_known_session_can_be_favourited() {
    let Some((db, master)) = databases() else {
        return;
    };
    let app = panel(db.clone()).master(master).build();
    let rec = recording(&app).await;
    Canned::default().install(&app);
    let favourite = format!("/panel/sessions/{}/favorite", rec.session_id);
    let (status, body) = app
        .put(&favourite, &json!({ "projectId": rec.project_id }))
        .await;
    assert_error(status, &body, StatusCode::NOT_FOUND, "NOT_FOUND");
    let (status, body) = app
        .put(&favourite, &json!({ "projectId": "pnp_does_not_exist" }))
        .await;
    assert_error(status, &body, StatusCode::NOT_FOUND, "NOT_FOUND");

    let engineless = panel(db).like(&app).without_engine().build();
    let (status, body) = engineless
        .put(&favourite, &json!({ "projectId": rec.project_id }))
        .await;
    assert_error(
        status,
        &body,
        StatusCode::SERVICE_UNAVAILABLE,
        "SERVICE_UNAVAILABLE",
    );
}

#[tokio::test]
async fn the_summary_is_read_from_the_cache_and_never_generated_without_ai() {
    let Some((db, master)) = databases() else {
        return;
    };
    let app = panel(db.clone()).master(master).build();
    let rec = recording(&app).await;
    let summary = format!(
        "/panel/sessions/{}/summary?projectId={}",
        rec.session_id, rec.project_id
    );
    let generate = format!("/panel/sessions/{}/summary", rec.session_id);

    // Nothing cached: `data: null`, and generating needs the install's AI.
    let (status, body) = app.get(&summary).await;
    assert_eq!(status, StatusCode::OK, "{body}");
    assert_eq!(body, json!({ "data": null }));
    let (status, body) = app
        .post(&generate, &json!({ "projectId": rec.project_id }))
        .await;
    assert_error(
        status,
        &body,
        StatusCode::SERVICE_UNAVAILABLE,
        "AI_NOT_CONFIGURED",
    );

    let id = insert_summary(&db, &rec.project_id, &rec.session_id).await;
    let cached = read(&app, &summary).await;
    assert_eq!(cached["id"], id.as_str());
    assert_eq!(cached["projectId"], rec.project_id.as_str());
    assert_eq!(cached["sessionId"], rec.session_id.as_str());
    assert_eq!(
        cached["summary"],
        json!({ "headline": "Compared plans, then signed up" })
    );
    assert_eq!(cached["modelId"], "mistral-small");
    assert_eq!(cached["creditsCharged"], 3);

    // Generating answers the cached one, free.
    let (status, body) = app
        .post(&generate, &json!({ "projectId": rec.project_id }))
        .await;
    assert_eq!(status, StatusCode::OK, "{body}");
    assert_eq!(body["data"]["id"], id.as_str());
    assert_eq!(body["data"]["cached"], true);
    assert_eq!(body["data"]["creditsCharged"], 0);
    // Regenerating needs the AI again.
    let (status, body) = app
        .post(
            &generate,
            &json!({ "projectId": rec.project_id, "regenerate": true }),
        )
        .await;
    assert_error(
        status,
        &body,
        StatusCode::SERVICE_UNAVAILABLE,
        "AI_NOT_CONFIGURED",
    );

    // A project that switched AI off answers 403, cached or not.
    let (status, body) = app
        .patch(
            &format!("/panel/projects/{}/settings", rec.project_id),
            &json!({ "settings": { "aiEnabled": false } }),
        )
        .await;
    assert_eq!(status, StatusCode::OK, "{body}");
    let (status, body) = app
        .post(&generate, &json!({ "projectId": rec.project_id }))
        .await;
    assert_error(status, &body, StatusCode::FORBIDDEN, "AI_DISABLED");

    let (status, body) = app
        .get(&format!(
            "/panel/sessions/{}/summary?projectId=pnp_does_not_exist",
            rec.session_id
        ))
        .await;
    assert_error(status, &body, StatusCode::NOT_FOUND, "NOT_FOUND");
    let (status, body) = app
        .post(&generate, &json!({ "projectId": "pnp_does_not_exist" }))
        .await;
    assert_error(status, &body, StatusCode::NOT_FOUND, "NOT_FOUND");
}
