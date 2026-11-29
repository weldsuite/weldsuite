//! `POST /v1/track` and `POST /v1/import`: a customer's server sends with
//! a secret key (`Authorization: Bearer wps_…`), looked up by its hash. The
//! answer comes after the stream took the rows (`{ accepted, dropped }`), a
//! failing stream is a 503 the server can retry.

use axum::body::Body;
use http::{Request, StatusCode};
use serde_json::{Value, json};
use sha2::{Digest, Sha256};
use weldsuite_ports::Cache;

use crate::common::Answered;
use crate::harness::{
    Collector, EVENTS_SUBJECT, Options, Project, collector, collector_with, iso_now, secret_key,
};

const DAY_MS: i64 = 24 * 60 * 60 * 1000;

fn key_cache_key(secret: &str) -> String {
    format!(
        "panel:key:{}",
        hex::encode(Sha256::digest(secret.as_bytes()))
    )
}

/// A key of `project` in the cache, as panel-api writes it; the secret.
async fn put_key(collector: &Collector, project: &Project, status: &str) -> String {
    let secret = secret_key();
    let record = json!({
        "v": 1, "keyId": crate::common::fresh("pnk_"), "workspaceId": project.workspace_id,
        "projectId": project.id, "status": status,
    });
    collector
        .cache
        .put(&key_cache_key(&secret), &record.to_string(), None)
        .await
        .expect("cache write");
    secret
}

fn server_event(id: &str, ts: &str, extra: &Value) -> Value {
    let mut event = json!({
        "event_id": format!("srv-{id:0>8}"),
        "name": "Order placed",
        "ts": ts,
        "distinct_id": "u-ann",
        "props": { "amount": 42 },
    });
    if let (Some(event), Some(extra)) = (event.as_object_mut(), extra.as_object()) {
        for (key, value) in extra {
            event.insert(key.clone(), value.clone());
        }
    }
    event
}

fn server_batch(events: &[Value]) -> Value {
    json!({ "lib": "server", "lib_version": "2.0.0", "events": events })
}

async fn post(collector: &Collector, path: &str, secret: Option<&str>, body: &Value) -> Answered {
    let mut request = Request::builder()
        .method("POST")
        .uri(path)
        .header("content-type", "application/json");
    if let Some(secret) = secret {
        request = request.header("authorization", format!("Bearer {secret}"));
    }
    collector
        .send(request.body(Body::from(body.to_string())).expect("request"))
        .await
}

#[tokio::test]
async fn a_server_event_is_written_and_counted() {
    let collector = collector();
    let project = Project::new();
    let secret = put_key(&collector, &project, "active").await;

    let answered = post(
        &collector,
        "/public/panel/v1/track",
        Some(&secret),
        &server_batch(&[server_event("1", &iso_now(-60_000), &json!({}))]),
    )
    .await;
    assert_eq!(answered.status, StatusCode::OK, "{}", answered.body);
    assert_eq!(answered.body, json!({ "accepted": 1, "dropped": 0 }));

    let messages = collector.messages(EVENTS_SUBJECT).await;
    assert_eq!(messages.len(), 1);
    assert_eq!(
        messages[0].subject,
        format!("panel.events.v1.{}", project.workspace_id)
    );
    assert_eq!(messages[0].id, format!("{}:srv-00000001", project.id));
    let row = messages[0].payload_json().expect("row");
    assert_eq!(row["project_id"], project.id.as_str());
    assert_eq!(row["name"], "Order placed");
    assert_eq!(row["distinct_id"], "u-ann");
    assert_eq!(row["lib"], "server");
    assert_eq!(collector.usage.events.lock().expect("usage").len(), 1);
    // Server events never reach the live view.
    assert!(collector.project_state.calls_of("touch_live").is_empty());
}

#[tokio::test]
async fn only_a_valid_live_key_is_let_in() {
    let collector = collector();
    let project = Project::new();
    let body = server_batch(&[server_event("1", &iso_now(0), &json!({}))]);
    let unknown = secret_key();
    // No secret in the messages: case numbers name the attempt.
    let attempts = [
        None,
        Some("wps_short"),
        Some("wpk_0123456789abcdef0123456789abcdef"),
        Some(unknown.as_str()),
    ];
    for (case, secret) in attempts.into_iter().enumerate() {
        let answered = post(&collector, "/public/panel/v1/track", secret, &body).await;
        assert_eq!(answered.status, StatusCode::UNAUTHORIZED, "case {case}");
        assert_eq!(answered.body["error"]["code"], "unauthorized");
    }
    // A key of a paused project answers like a blocked quota: nothing accepted.
    let paused = put_key(&collector, &project, "paused").await;
    let answered = post(&collector, "/public/panel/v1/track", Some(&paused), &body).await;
    assert_eq!(answered.status, StatusCode::OK);
    assert_eq!(answered.body, json!({ "accepted": 0, "dropped": 1 }));
    assert!(collector.rows().await.is_empty());
}

#[tokio::test]
async fn a_blocked_quota_accepts_nothing() {
    let collector = collector();
    let project = Project::new();
    let secret = put_key(&collector, &project, "active").await;
    collector
        .set_quota(&project.workspace_id, "events_blocked")
        .await;
    let answered = post(
        &collector,
        "/public/panel/v1/track",
        Some(&secret),
        &server_batch(&[
            server_event("1", &iso_now(0), &json!({})),
            server_event("2", &iso_now(0), &json!({})),
        ]),
    )
    .await;
    assert_eq!(answered.body, json!({ "accepted": 0, "dropped": 2 }));
    assert!(collector.rows().await.is_empty());
}

#[tokio::test]
async fn track_takes_a_week_import_five_years_neither_the_future() {
    let collector = collector();
    let project = Project::new();
    let secret = put_key(&collector, &project, "active").await;
    let events = vec![
        server_event("1", &iso_now(-8 * DAY_MS), &json!({})),
        server_event("2", &iso_now(-DAY_MS), &json!({})),
        // Up to a minute ahead is moved back to now; further is dropped.
        server_event("3", &iso_now(30_000), &json!({})),
        server_event("4", &iso_now(5 * 60_000), &json!({})),
    ];
    let answered = post(
        &collector,
        "/public/panel/v1/track",
        Some(&secret),
        &server_batch(&events),
    )
    .await;
    assert_eq!(answered.body, json!({ "accepted": 2, "dropped": 2 }));
    let answered = post(
        &collector,
        "/public/panel/v1/import",
        Some(&secret),
        &server_batch(&events),
    )
    .await;
    assert_eq!(answered.body, json!({ "accepted": 3, "dropped": 1 }));
}

#[tokio::test]
async fn the_batch_limits_differ_per_endpoint() {
    let collector = collector();
    let project = Project::new();
    let secret = put_key(&collector, &project, "active").await;
    let many = |n: usize| -> Vec<Value> {
        (0..n)
            .map(|i| server_event(&i.to_string(), &iso_now(-60_000), &json!({})))
            .collect()
    };

    let answered = post(
        &collector,
        "/public/panel/v1/track",
        Some(&secret),
        &server_batch(&many(101)),
    )
    .await;
    assert_eq!(answered.status, StatusCode::BAD_REQUEST);
    assert_eq!(answered.body["error"]["code"], "invalid_batch");
    let answered = post(
        &collector,
        "/public/panel/v1/import",
        Some(&secret),
        &server_batch(&many(101)),
    )
    .await;
    assert_eq!(answered.status, StatusCode::OK, "{}", answered.body);
    assert_eq!(answered.body["accepted"], 101);
    let answered = post(
        &collector,
        "/public/panel/v1/import",
        Some(&secret),
        &server_batch(&many(1001)),
    )
    .await;
    assert_eq!(answered.status, StatusCode::BAD_REQUEST);

    // Track's body is at most 1 MiB.
    let mut big = server_batch(&[server_event("1", &iso_now(0), &json!({}))]);
    big["padding"] = json!("x".repeat(1024 * 1024 + 1));
    let answered = post(&collector, "/public/panel/v1/track", Some(&secret), &big).await;
    assert_eq!(answered.status, StatusCode::PAYLOAD_TOO_LARGE);

    for broken in [
        json!({ "lib": "web", "lib_version": "1", "events": [server_event("1", &iso_now(0), &json!({}))] }),
        json!({ "lib": "server", "events": [server_event("1", &iso_now(0), &json!({}))] }),
        json!({ "lib": "server", "lib_version": "1", "events": [] }),
        server_batch(&[server_event(
            "1",
            &iso_now(0),
            &json!({ "distinct_id": "" }),
        )]),
    ] {
        let answered = post(&collector, "/public/panel/v1/track", Some(&secret), &broken).await;
        assert_eq!(answered.status, StatusCode::BAD_REQUEST, "{broken}");
        assert_eq!(answered.body["error"]["code"], "invalid_batch", "{broken}");
    }
    let answered = collector
        .send(
            Request::builder()
                .method("POST")
                .uri("/public/panel/v1/track")
                .header("authorization", format!("Bearer {secret}"))
                .body(Body::from("{"))
                .expect("request"),
        )
        .await;
    assert_eq!(answered.status, StatusCode::BAD_REQUEST);
    assert_eq!(answered.body["error"]["code"], "invalid_body");
}

#[tokio::test]
async fn a_failing_stream_is_a_503_the_server_can_retry() {
    let collector = collector_with(Options {
        sink: false,
        ..Options::default()
    });
    let project = Project::new();
    let secret = put_key(&collector, &project, "active").await;
    let answered = post(
        &collector,
        "/public/panel/v1/track",
        Some(&secret),
        &server_batch(&[server_event("1", &iso_now(0), &json!({}))]),
    )
    .await;
    assert_eq!(answered.status, StatusCode::SERVICE_UNAVAILABLE);
    assert_eq!(answered.body["error"]["code"], "write_failed");
    collector.settle().await;
    assert!(collector.usage.events.lock().expect("usage").is_empty());
}

#[tokio::test]
async fn identifies_and_profile_operations_reach_the_project_state() {
    let collector = collector();
    let project = Project::new();
    let secret = put_key(&collector, &project, "active").await;
    let mut body = server_batch(&[server_event(
        "1",
        &iso_now(0),
        &json!({ "name": "$identify", "anon_id": "a-visitor-9", "user_id": "u-ann" }),
    )]);
    body["people"] = json!([{ "op": "set_once", "user_id": "u-ann", "ts": iso_now(0), "props": { "plan": "pro" } }]);
    let answered = post(&collector, "/public/panel/v1/track", Some(&secret), &body).await;
    assert_eq!(answered.status, StatusCode::OK, "{}", answered.body);
    collector.settle().await;
    let identifies = collector.project_state.calls_of("identify");
    assert_eq!(identifies.len(), 1, "{identifies:?}");
    assert_eq!(identifies[0].0, project.id);
    assert_eq!(identifies[0].1["anonId"], "a-visitor-9");
    assert_eq!(identifies[0].1["userId"], "u-ann");
    let ops = collector.project_state.calls_of("apply_people_ops");
    assert_eq!(ops.len(), 1, "{ops:?}");
    assert_eq!(ops[0].1["ops"][0]["op"], "set_once");

    // Profile operations alone are a batch too.
    let answered = post(
        &collector,
        "/public/panel/v1/track",
        Some(&secret),
        &json!({ "lib": "server", "lib_version": "2.0.0", "people": [{ "op": "unset", "user_id": "u-ann", "ts": iso_now(0), "keys": ["plan"] }] }),
    )
    .await;
    assert_eq!(answered.status, StatusCode::OK, "{}", answered.body);
    assert_eq!(answered.body, json!({ "accepted": 0, "dropped": 0 }));
}

#[tokio::test]
async fn a_key_missing_from_the_cache_is_read_from_the_registry() {
    let Some((db, master)) = crate::common::databases() else {
        return;
    };
    let collector = collector_with(Options {
        master: Some(master.clone()),
        ..Options::default()
    });
    // A project and a key through the routes, into another cache: the
    // collector's has neither.
    let routes = crate::common::panel(db).master(master).build();
    let (project_id, _) = routes.website(&crate::common::fresh("Site ")).await;
    let (status, created) = routes
        .post(
            &format!("/panel/projects/{project_id}/keys"),
            &json!({ "name": "Backend" }),
        )
        .await;
    assert_eq!(status, StatusCode::CREATED, "{created}");
    let secret = created["data"]["key"].as_str().expect("key").to_owned();
    let key_id = created["data"]["id"].as_str().expect("id").to_owned();

    let body = server_batch(&[server_event("1", &iso_now(0), &json!({}))]);
    let answered = post(&collector, "/public/panel/v1/track", Some(&secret), &body).await;
    assert_eq!(answered.status, StatusCode::OK, "{}", answered.body);
    assert_eq!(answered.body["accepted"], 1);
    let record: Value = serde_json::from_str(
        &collector
            .cache
            .get(&key_cache_key(&secret))
            .await
            .expect("cache read")
            .expect("the record is cached again"),
    )
    .expect("JSON");
    assert_eq!(record["keyId"], key_id.as_str());
    assert_eq!(record["projectId"], project_id.as_str());
    assert_eq!(record["workspaceId"], routes.workspace_id.as_str());
    assert_eq!(record["status"], "active");

    // Revoked through the routes (which empty their own cache, not this one):
    // once the collector's record is gone the registry says no.
    let (status, _) = routes
        .delete(&format!("/panel/projects/{project_id}/keys/{key_id}"))
        .await;
    assert_eq!(status, StatusCode::NO_CONTENT);
    collector
        .cache
        .delete(&key_cache_key(&secret))
        .await
        .expect("cache delete");
    let answered = post(&collector, "/public/panel/v1/track", Some(&secret), &body).await;
    assert_eq!(answered.status, StatusCode::UNAUTHORIZED);
}
