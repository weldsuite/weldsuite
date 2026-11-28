//! `GET /c/:token`: the token lookup (the cache record, else the master
//! registry, put back for ten minutes) and the client config the SDK reads
//! before it collects anything; and `GET /health`.

use axum::body::Body;
use http::{Request, StatusCode};
use serde_json::{Value, json};

use crate::common::{databases, fresh};
use crate::harness::{Options, Project, collector, collector_with, token};

fn get(path: &str) -> Request<Body> {
    Request::builder()
        .uri(path)
        .body(Body::empty())
        .expect("request")
}

#[tokio::test]
async fn health_names_the_service() {
    let collector = collector();
    let answered = collector.send(get("/public/panel/health")).await;
    assert_eq!(answered.status, StatusCode::OK);
    assert_eq!(
        answered.body,
        json!({ "ok": true, "service": "panel-ingest", "environment": "test" })
    );
}

#[tokio::test]
async fn an_unknown_or_malformed_token_is_not_cached() {
    let collector = collector();
    for token in [token(), "wpk_short".to_owned(), "not-a-token".to_owned()] {
        for prefix in ["/public/panel", ""] {
            let answered = collector.send(get(&format!("{prefix}/c/{token}"))).await;
            assert_eq!(answered.status, StatusCode::NOT_FOUND, "{token}");
            assert_eq!(answered.body["error"]["code"], "unknown_project");
            // A project created a moment ago must not stay unknown for minutes.
            assert_eq!(answered.headers["cache-control"], "no-store");
        }
    }
}

#[tokio::test]
async fn the_config_carries_the_project_settings() {
    let collector = collector();
    let mut project = Project::new();
    project.settings = json!({
        "autocapture": false,
        "consentMode": "none",
        "maskingLevel": "strict",
        "excludedUrls": ["/admin"],
        "recordingSampleRate": 0.5,
    });
    collector.put_project(&project).await;

    for prefix in ["/public/panel", ""] {
        let answered = collector
            .send(get(&format!("{prefix}/c/{}", project.token)))
            .await;
        assert_eq!(answered.status, StatusCode::OK, "{}", answered.body);
        assert_eq!(answered.headers["cache-control"], "public, max-age=300");
        assert_eq!(
            answered.body,
            json!({
                "autocapture": false,
                "consentMode": "none",
                "maskingLevel": "strict",
                "excludedUrls": ["/admin"],
                "recordingSampleRate": 0.5,
                "recordingBlocked": false,
                "snapshot": null,
            })
        );
    }
}

#[tokio::test]
async fn defaults_fill_what_the_record_leaves_out() {
    let collector = collector();
    let project = Project::new();
    collector.put_project(&project).await;
    let answered = collector
        .send(get(&format!("/public/panel/c/{}", project.token)))
        .await;
    assert_eq!(answered.status, StatusCode::OK);
    assert_eq!(answered.body["autocapture"], true);
    assert_eq!(answered.body["consentMode"], "required");
    assert_eq!(answered.body["maskingLevel"], "balanced");
    assert_eq!(answered.body["recordingSampleRate"], 1);
    assert_eq!(answered.body["recordingBlocked"], false);
}

#[tokio::test]
async fn recordings_are_blocked_by_setting_or_by_quota() {
    let collector = collector();
    let mut off = Project::new();
    off.settings = json!({ "recordingSampleRate": 0 });
    collector.put_project(&off).await;
    let answered = collector
        .send(get(&format!("/public/panel/c/{}", off.token)))
        .await;
    assert_eq!(answered.body["recordingBlocked"], true);

    // Any blocked quota state blocks recordings; `ok` and unknown values don't.
    for (quota, blocked) in [
        ("replay_blocked", true),
        ("events_blocked", true),
        ("ok", false),
        ("something-else", false),
    ] {
        let project = Project::new();
        collector.put_project(&project).await;
        collector.set_quota(&project.workspace_id, quota).await;
        let answered = collector
            .send(get(&format!("/public/panel/c/{}", project.token)))
            .await;
        assert_eq!(answered.status, StatusCode::OK);
        assert_eq!(answered.body["recordingBlocked"], blocked, "{quota}");
    }
}

#[tokio::test]
async fn the_config_asks_for_the_snapshot_a_heatmap_waits_for() {
    let collector = collector();
    let project = Project::new();
    collector.put_project(&project).await;
    let request =
        json!({ "pageGroupId": "pricing", "urlPattern": "/pricing", "deviceClass": "desktop" });
    weldsuite_ports::Cache::put(
        &*collector.cache,
        &format!("panel:snapshot-request:{}", project.id),
        &request.to_string(),
        None,
    )
    .await
    .expect("cache write");
    let answered = collector
        .send(get(&format!("/public/panel/c/{}", project.token)))
        .await;
    assert_eq!(answered.body["snapshot"], request);
}

/// A registry row as the project routes write it.
async fn register(master: &weldsuite_db::PgPool, project: &Project, deleted: bool) {
    sqlx::query(
        "insert into panel_project_registry \
         (project_id, token, workspace_id, status, allowed_domains, settings, deleted_at) \
         values ($1, $2, $3, $4, $5, $6, case when $7 then now() end)",
    )
    .bind(&project.id)
    .bind(&project.token)
    .bind(&project.workspace_id)
    .bind(&project.status)
    .bind(json!(project.allowed_domains))
    .bind(&project.settings)
    .bind(deleted)
    .execute(master)
    .await
    .expect("registry row");
}

#[tokio::test]
async fn a_token_missing_from_the_cache_is_read_from_the_registry() {
    let Some((_, master)) = databases() else {
        return;
    };
    let collector = collector_with(Options {
        master: Some(master.clone()),
        ..Options::default()
    });
    let mut project = Project::new();
    project.settings = json!({ "maskingLevel": "relaxed" });
    register(&master, &project, false).await;

    let answered = collector
        .send(get(&format!("/public/panel/c/{}", project.token)))
        .await;
    assert_eq!(answered.status, StatusCode::OK, "{}", answered.body);
    assert_eq!(answered.body["maskingLevel"], "relaxed");

    // Put back, with the replay tier of the workspace's plan.
    let cached: Value = serde_json::from_str(
        &weldsuite_ports::Cache::get(
            &*collector.cache,
            &format!("panel:project:{}", project.token),
        )
        .await
        .expect("cache read")
        .expect("the record is cached again"),
    )
    .expect("JSON");
    assert_eq!(cached["projectId"], project.id.as_str());
    assert_eq!(cached["workspaceId"], project.workspace_id.as_str());
    // No plan: the default tier (30d), which the record leaves out.
    assert!(cached.get("replayTier").is_none(), "{cached}");

    // A deleted project's token stays unknown.
    let gone = Project {
        id: fresh("pnp_"),
        token: token(),
        ..project
    };
    register(&master, &gone, true).await;
    let answered = collector
        .send(get(&format!("/public/panel/c/{}", gone.token)))
        .await;
    assert_eq!(answered.status, StatusCode::NOT_FOUND);
}
