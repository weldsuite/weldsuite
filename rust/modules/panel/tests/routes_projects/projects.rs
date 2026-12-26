//! `/api/panel/projects`: list, create, read, rename, settings, delete,
//! token rotation and the install check.

use http::StatusCode;
use serde_json::{Value, json};
use weldsuite_db::PgPool;

use crate::common::{
    ALL, assert_error, assert_invalid, databases, fresh, ids, keys, lazy_pool, panel, read,
};

/// The registry row the collector falls back to: `(token, workspace,
/// status, deleted)`.
async fn registry_row(master: &PgPool, project_id: &str) -> Option<(String, String, String, bool)> {
    sqlx::query_as(
        "select token, workspace_id, status, deleted_at is not null \
         from panel_project_registry where project_id = $1",
    )
    .bind(project_id)
    .fetch_optional(master)
    .await
    .expect("registry row")
}

fn record(raw: Option<String>) -> Value {
    serde_json::from_str(&raw.expect("a cache record")).expect("JSON record")
}

#[tokio::test]
async fn each_route_checks_its_permission() {
    let everything_but = |missing: &str| -> Vec<&'static str> {
        ALL.iter().copied().filter(|p| *p != missing).collect()
    };
    let cases: [(&str, &str, Option<Value>, &str); 12] = [
        ("GET", "/panel/projects", None, keys::PANEL_PROJECTS_READ),
        (
            "POST",
            "/panel/projects",
            Some(json!({ "name": "Site" })),
            keys::PANEL_PROJECTS_CREATE,
        ),
        (
            "GET",
            "/panel/projects/pnp_1",
            None,
            keys::PANEL_PROJECTS_READ,
        ),
        (
            "PATCH",
            "/panel/projects/pnp_1",
            Some(json!({ "name": "Site" })),
            keys::PANEL_PROJECTS_UPDATE,
        ),
        (
            "DELETE",
            "/panel/projects/pnp_1",
            None,
            keys::PANEL_PROJECTS_DELETE,
        ),
        (
            "PATCH",
            "/panel/projects/pnp_1/settings",
            Some(json!({ "status": "paused" })),
            keys::PANEL_PROJECTS_MANAGE,
        ),
        (
            "POST",
            "/panel/projects/pnp_1/rotate-token",
            None,
            keys::PANEL_PROJECTS_MANAGE,
        ),
        (
            "GET",
            "/panel/projects/pnp_1/bot-marks",
            None,
            keys::PANEL_PROJECTS_MANAGE,
        ),
        (
            "PUT",
            "/panel/projects/pnp_1/bot-marks",
            Some(json!({ "visitorId": "a-1", "mark": "bot" })),
            keys::PANEL_PROJECTS_MANAGE,
        ),
        (
            "GET",
            "/panel/projects/pnp_1/install",
            None,
            keys::PANEL_PROJECTS_READ,
        ),
        (
            "GET",
            "/panel/projects/pnp_1/keys",
            None,
            keys::PANEL_PROJECTS_MANAGE,
        ),
        (
            "DELETE",
            "/panel/projects/pnp_1/keys/pnk_1",
            None,
            keys::PANEL_PROJECTS_MANAGE,
        ),
    ];
    for (method, path, body, permission) in cases {
        let app = panel(lazy_pool())
            .permissions(&everything_but(permission))
            .build();
        let (status, answer) = app.call(method, path, body.as_ref()).await;
        assert_error(status, &answer, StatusCode::FORBIDDEN, "FORBIDDEN");
        assert!(
            app.events().await.is_empty(),
            "{method} {path} published an event"
        );
    }
}

#[tokio::test]
async fn create_validates_the_body_before_anything_is_written() {
    let app = panel(lazy_pool()).build();
    let (status, body) = app.post("/panel/projects", &json!({})).await;
    assert_invalid(status, &body, &["name"]);
    let (status, body) = app.post("/panel/projects", &json!({ "name": "  " })).await;
    assert_invalid(status, &body, &["name"]);
    let (status, body) = app
        .post("/panel/projects", &json!({ "name": "x".repeat(256) }))
        .await;
    assert_invalid(status, &body, &["name"]);
    let (status, body) = app
        .post(
            "/panel/projects",
            &json!({ "name": "Site", "kind": "kiosk" }),
        )
        .await;
    assert_invalid(status, &body, &["kind"]);
    let (status, body) = app
        .post(
            "/panel/projects",
            &json!({ "name": "Site", "allowedDomains": ["example.com", "not a host"] }),
        )
        .await;
    assert_invalid(status, &body, &["allowedDomains", "1"]);
    assert_eq!(
        crate::common::issues(&body)[0]["message"],
        "Enter a host like example.com"
    );
    let too_many: Vec<String> = (0..21).map(|n| format!("site{n}.example.com")).collect();
    let (status, body) = app
        .post(
            "/panel/projects",
            &json!({ "name": "Site", "allowedDomains": too_many }),
        )
        .await;
    assert_invalid(status, &body, &["allowedDomains"]);
    // Not JSON at all.
    let answered = app
        .send(
            http::Request::builder()
                .method("POST")
                .uri("/panel/projects")
                .header("content-type", "application/json")
                .body(axum::body::Body::from("{"))
                .expect("request"),
        )
        .await;
    assert_eq!(answered.status, StatusCode::BAD_REQUEST);
    assert!(app.events().await.is_empty());
}

#[tokio::test]
async fn updates_validate_the_body() {
    let app = panel(lazy_pool()).build();
    let (status, body) = app.patch("/panel/projects/pnp_1", &json!({})).await;
    assert_invalid(status, &body, &[]);
    assert_eq!(
        crate::common::issues(&body)[0]["message"],
        "Nothing to update"
    );
    let (status, body) = app
        .patch("/panel/projects/pnp_1", &json!({ "allowedDomains": ["-"] }))
        .await;
    assert_invalid(status, &body, &["allowedDomains", "0"]);

    let (status, body) = app
        .patch("/panel/projects/pnp_1/settings", &json!({}))
        .await;
    assert_invalid(status, &body, &[]);
    for (settings, field) in [
        (json!({ "recordingSampleRate": 2 }), "recordingSampleRate"),
        (json!({ "maskingLevel": "none" }), "maskingLevel"),
        (json!({ "consentMode": "maybe" }), "consentMode"),
        (json!({ "excludedUrls": ["admin"] }), "excludedUrls"),
        (json!({ "autocapture": "yes" }), "autocapture"),
    ] {
        let (status, body) = app
            .patch(
                "/panel/projects/pnp_1/settings",
                &json!({ "settings": settings }),
            )
            .await;
        assert_invalid(status, &body, &["settings", field]);
    }
    let (status, body) = app
        .patch(
            "/panel/projects/pnp_1/settings",
            &json!({ "status": "archived" }),
        )
        .await;
    assert_invalid(status, &body, &["status"]);
    assert!(app.events().await.is_empty());
}

#[tokio::test]
async fn a_project_is_created_registered_listed_and_read() {
    let Some((db, master)) = databases() else {
        return;
    };
    let app = panel(db).master(master.clone()).build();
    let name = fresh("Site ");
    let (status, created) = app
        .post(
            "/panel/projects",
            &json!({ "name": format!("  {name}  "), "allowedDomains": ["Example.com ", "example.com", "*.shop.example.com"] }),
        )
        .await;
    assert_eq!(status, StatusCode::CREATED, "{created}");
    let project = &created["data"];
    let id = project["id"].as_str().expect("id");
    let token = project["token"].as_str().expect("token");
    assert!(id.starts_with("pnp_"), "{id}");
    assert!(
        token.len() == 36 && token.starts_with("wpk_"),
        "a wpk_ token: {token}"
    );
    assert_eq!(project["name"], name.as_str());
    assert_eq!(project["kind"], "website");
    assert_eq!(project["status"], "active");
    assert_eq!(project["createdByUserId"], app.user.as_str());
    // Trimmed, lower-cased and de-duplicated, in first-seen order.
    assert_eq!(
        project["allowedDomains"],
        json!(["example.com", "*.shop.example.com"])
    );
    assert_eq!(
        project["settings"],
        json!({
            "autocapture": true, "maskingLevel": "balanced", "consentMode": "required",
            "recordingSampleRate": 1, "excludedUrls": [], "ipFilters": [], "botFilter": true, "aiEnabled": true
        })
    );

    // The collector's view: the registry row and the cache record.
    let (registered_token, workspace, status, deleted) =
        registry_row(&master, id).await.expect("a registry row");
    assert_eq!(registered_token, token);
    assert_eq!(workspace, app.workspace_id);
    assert_eq!((status.as_str(), deleted), ("active", false));
    let cached = record(app.cached(&format!("panel:project:{token}")).await);
    assert_eq!(cached["v"], 1);
    assert_eq!(cached["projectId"], id);
    assert_eq!(cached["workspaceId"], app.workspace_id.as_str());
    assert_eq!(cached["status"], "active");
    assert_eq!(
        cached["allowedDomains"],
        json!(["example.com", "*.shop.example.com"])
    );

    // The event carries no token and no settings.
    let events = app.events_of("panel_project:created", id).await;
    assert_eq!(events.len(), 1, "{events:?}");
    assert_eq!(
        events[0]["data"],
        json!({ "id": id, "name": name, "kind": "website", "status": "active" })
    );

    let (status, list) = app.get("/panel/projects").await;
    assert_eq!(status, StatusCode::OK, "{list}");
    assert!(ids(&list["data"]).contains(&id.to_owned()));
    let count = list["data"].as_array().expect("list").len();
    assert_eq!(list["pagination"]["totalCount"], count);
    assert_eq!(list["pagination"]["hasMore"], false);

    let detail = read(&app, &format!("/panel/projects/{id}")).await;
    assert_eq!(&detail, project);

    let (status, body) = app.get("/panel/projects/pnp_does_not_exist").await;
    assert_error(status, &body, StatusCode::NOT_FOUND, "NOT_FOUND");
}

#[tokio::test]
async fn an_app_project_takes_its_kind() {
    let Some((db, master)) = databases() else {
        return;
    };
    let app = panel(db).master(master).build();
    let project = app
        .project(&json!({ "name": fresh("App "), "kind": "app" }))
        .await;
    assert_eq!(project["kind"], "app");
    assert_eq!(project["allowedDomains"], json!([]));
}

#[tokio::test]
async fn a_project_is_renamed_and_its_settings_merged() {
    let Some((db, master)) = databases() else {
        return;
    };
    let app = panel(db).master(master.clone()).build();
    let (id, token) = app.website(&fresh("Site ")).await;

    let renamed = fresh("Renamed ");
    let (status, body) = app
        .patch(
            &format!("/panel/projects/{id}"),
            &json!({ "name": renamed, "allowedDomains": ["shop.example.com"] }),
        )
        .await;
    assert_eq!(status, StatusCode::OK, "{body}");
    assert_eq!(body["data"]["name"], renamed.as_str());
    assert_eq!(body["data"]["allowedDomains"], json!(["shop.example.com"]));
    let cached = record(app.cached(&format!("panel:project:{token}")).await);
    assert_eq!(cached["allowedDomains"], json!(["shop.example.com"]));

    // Settings are merged: what isn't sent stays.
    let (status, body) = app
        .patch(
            &format!("/panel/projects/{id}/settings"),
            &json!({ "settings": { "maskingLevel": "strict", "recordingSampleRate": 0.25 } }),
        )
        .await;
    assert_eq!(status, StatusCode::OK, "{body}");
    let (status, body) = app
        .patch(
            &format!("/panel/projects/{id}/settings"),
            &json!({ "settings": { "excludedUrls": [" /admin "], "ipFilters": ["10.0.0.0/8"] } }),
        )
        .await;
    assert_eq!(status, StatusCode::OK, "{body}");
    let settings = &body["data"]["settings"];
    assert_eq!(settings["maskingLevel"], "strict");
    assert_eq!(settings["recordingSampleRate"], 0.25);
    assert_eq!(settings["excludedUrls"], json!(["/admin"]));
    assert_eq!(settings["ipFilters"], json!(["10.0.0.0/8"]));
    assert_eq!(settings["autocapture"], true);
    let cached = record(app.cached(&format!("panel:project:{token}")).await);
    assert_eq!(cached["settings"]["maskingLevel"], "strict");
    assert_eq!(cached["settings"]["excludedUrls"], json!(["/admin"]));

    // Pausing reaches the collector.
    let (status, body) = app
        .patch(
            &format!("/panel/projects/{id}/settings"),
            &json!({ "status": "paused" }),
        )
        .await;
    assert_eq!(status, StatusCode::OK, "{body}");
    assert_eq!(body["data"]["status"], "paused");
    let cached = record(app.cached(&format!("panel:project:{token}")).await);
    assert_eq!(cached["status"], "paused");
    let (_, _, status, _) = registry_row(&master, &id).await.expect("registry row");
    assert_eq!(status, "paused");

    let updates = app.events_of("panel_project:updated", &id).await;
    assert_eq!(updates.len(), 4, "{updates:?}");
    assert_eq!(updates[3]["data"]["status"], "paused");
    assert!(updates.iter().all(|e| e["data"].get("token").is_none()));

    let (status, body) = app
        .patch(
            "/panel/projects/pnp_does_not_exist",
            &json!({ "name": "x" }),
        )
        .await;
    assert_error(status, &body, StatusCode::NOT_FOUND, "NOT_FOUND");
    let (status, body) = app
        .patch(
            "/panel/projects/pnp_does_not_exist/settings",
            &json!({ "status": "active" }),
        )
        .await;
    assert_error(status, &body, StatusCode::NOT_FOUND, "NOT_FOUND");
}

#[tokio::test]
async fn rotating_the_token_retires_the_old_one() {
    let Some((db, master)) = databases() else {
        return;
    };
    let app = panel(db).master(master.clone()).build();
    let (id, old_token) = app.website(&fresh("Site ")).await;

    let (status, body) = app
        .post(&format!("/panel/projects/{id}/rotate-token"), &json!({}))
        .await;
    assert_eq!(status, StatusCode::OK, "{body}");
    let new_token = body["data"]["token"].as_str().expect("token");
    assert_ne!(new_token, old_token);
    assert!(new_token.starts_with("wpk_"));
    assert_eq!(
        app.cached(&format!("panel:project:{old_token}")).await,
        None
    );
    let cached = record(app.cached(&format!("panel:project:{new_token}")).await);
    assert_eq!(cached["projectId"], id.as_str());
    let (registered, _, _, _) = registry_row(&master, &id).await.expect("registry row");
    assert_eq!(registered, new_token);
    assert_eq!(app.events_of("panel_project:updated", &id).await.len(), 1);

    let (status, body) = app
        .post(
            "/panel/projects/pnp_does_not_exist/rotate-token",
            &json!({}),
        )
        .await;
    assert_error(status, &body, StatusCode::NOT_FOUND, "NOT_FOUND");
}

#[tokio::test]
async fn the_install_check_says_whether_events_arrive() {
    let Some((db, master)) = databases() else {
        return;
    };
    let app = panel(db).master(master).build();
    let (id, token) = app.website(&fresh("Site ")).await;

    let install = read(&app, &format!("/panel/projects/{id}/install")).await;
    assert_eq!(install["projectId"], id.as_str());
    assert_eq!(install["token"], token.as_str());
    assert_eq!(install["collectorUrl"], "https://collect.example.test");
    assert_eq!(install["status"], "waiting");
    assert_eq!(install["lastEventAt"], Value::Null);
    let script = install["scriptSnippet"].as_str().expect("script snippet");
    assert!(script.contains(&token), "{script}");
    assert!(script.contains("https://collect.example.test"), "{script}");
    assert_eq!(
        install["npmSnippet"],
        format!(
            "import {{ init }} from '@weldsuite/panel-sdk';\n\ninit({{ token: '{token}', host: 'https://collect.example.test' }});"
        )
    );

    // The collector stamps `panel:seen:<id>` when it accepts an event.
    let now = time::OffsetDateTime::now_utc()
        .format(&time::format_description::well_known::Rfc3339)
        .expect("now");
    weldsuite_ports::Cache::put(&*app.cache, &format!("panel:seen:{id}"), &now, None)
        .await
        .expect("stamp");
    let install = read(&app, &format!("/panel/projects/{id}/install")).await;
    assert_eq!(install["status"], "receiving");
    assert!(install["lastEventAt"].is_string());

    // A stamp older than a day is waiting again.
    weldsuite_ports::Cache::put(
        &*app.cache,
        &format!("panel:seen:{id}"),
        "2026-01-01T00:00:00.000Z",
        None,
    )
    .await
    .expect("stamp");
    let install = read(&app, &format!("/panel/projects/{id}/install")).await;
    assert_eq!(install["status"], "waiting");
    assert_eq!(install["lastEventAt"], "2026-01-01T00:00:00.000Z");

    let (status, body) = app.get("/panel/projects/pnp_does_not_exist/install").await;
    assert_error(status, &body, StatusCode::NOT_FOUND, "NOT_FOUND");
}

#[tokio::test]
async fn deleting_a_project_stops_the_collector_at_once() {
    let Some((db, master)) = databases() else {
        return;
    };
    let app = panel(db).master(master.clone()).build();
    let (id, token) = app.website(&fresh("Site ")).await;

    let (status, body) = app.delete(&format!("/panel/projects/{id}")).await;
    assert_eq!(status, StatusCode::NO_CONTENT, "{body}");
    assert_eq!(body, Value::Null);
    assert_eq!(app.cached(&format!("panel:project:{token}")).await, None);
    let (_, _, _, deleted) = registry_row(&master, &id).await.expect("registry row");
    assert!(deleted, "the registry row is marked deleted");
    let events = app.events_of("panel_project:deleted", &id).await;
    assert_eq!(events.len(), 1, "{events:?}");
    assert_eq!(events[0]["data"]["id"], id.as_str());

    // Gone from the routes; deleting again answers 404 (and repairs the registry).
    let (status, body) = app.get(&format!("/panel/projects/{id}")).await;
    assert_error(status, &body, StatusCode::NOT_FOUND, "NOT_FOUND");
    let (status, list) = app.get("/panel/projects").await;
    assert_eq!(status, StatusCode::OK);
    assert!(!ids(&list["data"]).contains(&id));
    let (status, body) = app.delete(&format!("/panel/projects/{id}")).await;
    assert_error(status, &body, StatusCode::NOT_FOUND, "NOT_FOUND");
    let (status, body) = app.delete("/panel/projects/pnp_does_not_exist").await;
    assert_error(status, &body, StatusCode::NOT_FOUND, "NOT_FOUND");
}

#[tokio::test]
async fn without_the_registry_nothing_is_written() {
    let Some((db, _)) = databases() else {
        return;
    };
    // No master database: the collector could not be told, so the route fails
    // before a project nobody can collect for is stored.
    let app = panel(db).build();
    let name = fresh("Orphan ");
    let (status, body) = app.post("/panel/projects", &json!({ "name": name })).await;
    assert_error(
        status,
        &body,
        StatusCode::INTERNAL_SERVER_ERROR,
        "INTERNAL_ERROR",
    );
    assert!(app.events().await.is_empty());
}

#[tokio::test]
async fn visitors_are_marked_as_bots_and_back() {
    let Some((db, master)) = databases() else {
        return;
    };
    let app = panel(db).master(master).build();
    let (id, token) = app.website(&fresh("Site ")).await;
    let path = format!("/panel/projects/{id}/bot-marks");
    assert_eq!(read(&app, &path).await, json!([]));

    let mark = |visitor: &str, mark: Value| json!({ "visitorId": visitor, "mark": mark });
    let (status, body) = app.put(&path, &mark("a-1", json!("bot"))).await;
    assert_eq!(status, StatusCode::OK, "{body}");
    let (status, body) = app.put(&path, &mark("a-2", json!("not_bot"))).await;
    assert_eq!(status, StatusCode::OK, "{body}");
    assert_eq!(body["data"][0]["id"], "a-2");
    assert_eq!(body["data"][0]["bot"], false);
    assert_eq!(body["data"][1]["id"], "a-1");

    // The collector knows; who reads the project doesn't see visitors.
    let cached = record(app.cached(&format!("panel:project:{token}")).await);
    assert_eq!(cached["settings"]["botMarks"][0]["id"], "a-1");
    let project = read(&app, &format!("/panel/projects/{id}")).await;
    assert!(project["settings"].get("botMarks").is_none(), "{project}");
    let published = app.events_of("panel_project:updated", &id).await;
    assert_eq!(published.len(), 2);
    assert!(!json!(published).to_string().contains("a-1"));

    // Changing another setting keeps the marks; a change of mind replaces one.
    let (status, body) = app
        .patch(
            &format!("/panel/projects/{id}/settings"),
            &json!({ "settings": { "botFilter": false, "botMarks": [] } }),
        )
        .await;
    assert_eq!(status, StatusCode::OK, "{body}");
    assert_eq!(body["data"]["settings"]["botFilter"], false);
    let (_, body) = app.put(&path, &mark("a-1", json!("not_bot"))).await;
    assert_eq!(body["data"].as_array().map(Vec::len), Some(2), "{body}");
    let (_, body) = app.put(&path, &mark("a-1", Value::Null)).await;
    assert_eq!(body["data"].as_array().map(Vec::len), Some(1), "{body}");
    // Taking back what isn't there changes nothing.
    let (status, _) = app.put(&path, &mark("a-9", Value::Null)).await;
    assert_eq!(status, StatusCode::OK);

    let (status, body) = app.put(&path, &mark("", json!("robot"))).await;
    assert_invalid(status, &body, &["visitorId"]);
    assert_invalid(status, &body, &["mark"]);
    let (status, body) = app
        .put(
            "/panel/projects/pnp_does_not_exist/bot-marks",
            &mark("a-1", json!("bot")),
        )
        .await;
    assert_error(status, &body, StatusCode::NOT_FOUND, "NOT_FOUND");
}
