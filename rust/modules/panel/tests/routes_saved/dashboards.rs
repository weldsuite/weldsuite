//! `/api/panel/dashboards`: dashboards, their tiles and layout, and the
//! built-in templates.

use http::{Request, StatusCode};
use serde_json::{Value, json};

use crate::common::{
    assert_error, assert_invalid, databases, fresh, ids, issues, keys, lazy_pool, panel, read,
};
use crate::support::{assert_gates, id_of, member, report, trends};

fn layout(x: u32, y: u32) -> Value {
    json!({ "x": x, "y": y, "w": 6, "h": 4 })
}

#[tokio::test]
async fn each_route_checks_its_permission() {
    assert_gates(&[
        ("GET", "/panel/dashboards", keys::PANEL_REPORTS_READ),
        ("POST", "/panel/dashboards", keys::PANEL_REPORTS_CREATE),
        (
            "GET",
            "/panel/dashboards/templates",
            keys::PANEL_REPORTS_READ,
        ),
        (
            "POST",
            "/panel/dashboards/from-template",
            keys::PANEL_REPORTS_CREATE,
        ),
        ("GET", "/panel/dashboards/pnd_1", keys::PANEL_REPORTS_READ),
        (
            "PATCH",
            "/panel/dashboards/pnd_1",
            keys::PANEL_REPORTS_UPDATE,
        ),
        (
            "DELETE",
            "/panel/dashboards/pnd_1",
            keys::PANEL_REPORTS_DELETE,
        ),
        (
            "POST",
            "/panel/dashboards/pnd_1/tiles",
            keys::PANEL_REPORTS_UPDATE,
        ),
        (
            "PATCH",
            "/panel/dashboards/pnd_1/tiles/pnt_1",
            keys::PANEL_REPORTS_UPDATE,
        ),
        (
            "DELETE",
            "/panel/dashboards/pnd_1/tiles/pnt_1",
            keys::PANEL_REPORTS_UPDATE,
        ),
        (
            "PUT",
            "/panel/dashboards/pnd_1/layout",
            keys::PANEL_REPORTS_UPDATE,
        ),
    ])
    .await;
}

#[tokio::test]
async fn bodies_and_queries_are_validated_first() {
    let app = panel(lazy_pool()).build();
    let (status, body) = app.post("/panel/dashboards", &json!({})).await;
    assert_invalid(status, &body, &["projectId"]);
    assert_invalid(status, &body, &["name"]);
    let (status, body) = app
        .post(
            "/panel/dashboards",
            &json!({ "projectId": "pnp_1", "name": "Growth", "visibility": "public" }),
        )
        .await;
    assert_invalid(status, &body, &["visibility"]);
    let (status, body) = app
        .post(
            "/panel/dashboards",
            &json!({ "projectId": "pnp_1", "name": "Growth", "filters": { "dateRange": { "preset": "2y" } } }),
        )
        .await;
    assert_invalid(status, &body, &["filters", "dateRange"]);

    let (status, body) = app.patch("/panel/dashboards/pnd_1", &json!({})).await;
    assert_invalid(status, &body, &[]);
    assert_eq!(issues(&body)[0]["message"], "Nothing to update");

    // A tile is a report tile or a text tile, inside the 24-column grid.
    let (status, body) = app
        .post(
            "/panel/dashboards/pnd_1/tiles",
            &json!({ "kind": "text", "text": "Hi", "layout": { "x": 24, "y": 0, "w": 6, "h": 4 } }),
        )
        .await;
    assert_invalid(status, &body, &[]);
    let (status, body) = app
        .post(
            "/panel/dashboards/pnd_1/tiles",
            &json!({ "layout": layout(0, 0) }),
        )
        .await;
    assert_invalid(status, &body, &[]);
    let (status, body) = app
        .patch("/panel/dashboards/pnd_1/tiles/pnt_1", &json!({}))
        .await;
    assert_invalid(status, &body, &[]);
    assert_eq!(issues(&body)[0]["message"], "Nothing to update");
    let (status, body) = app.put("/panel/dashboards/pnd_1/layout", &json!({})).await;
    assert_invalid(status, &body, &["tiles"]);

    let (status, body) = app
        .post(
            "/panel/dashboards/from-template",
            &json!({ "projectId": "pnp_1", "template": "nope" }),
        )
        .await;
    assert_invalid(status, &body, &["template"]);

    let (status, body) = app.get("/panel/dashboards?scope=everyone").await;
    assert_invalid(status, &body, &["scope"]);
    let (status, body) = app.get("/panel/dashboards/templates?locale=de").await;
    assert_invalid(status, &body, &["locale"]);
    assert!(app.events().await.is_empty());
}

#[tokio::test]
async fn the_templates_are_listed_in_the_asked_language() {
    let app = panel(lazy_pool()).build();
    let (status, english) = app.get("/panel/dashboards/templates?locale=en").await;
    assert_eq!(status, StatusCode::OK, "{english}");
    assert_eq!(
        ids(&english["data"]),
        [
            "website-overview",
            "acquisition",
            "product-health",
            "performance",
            "engagement"
        ]
    );
    assert_eq!(english["pagination"]["totalCount"], 5);
    assert_eq!(english["pagination"]["hasMore"], false);
    let first = &english["data"][0];
    assert!(first["name"].is_string() && first["description"].is_string());
    let tiles = first["tiles"].as_array().expect("tiles");
    assert!(!tiles.is_empty());
    assert!(tiles.iter().all(|tile| tile["layout"]["w"].is_number()));
    assert!(tiles.iter().any(|tile| tile["kind"] == "report"
        && tile["reportName"].is_string()
        && tile["reportKind"].is_string()));

    let dutch = read(&app, "/panel/dashboards/templates?locale=nl").await;
    let names = |list: &Value| -> Vec<Value> {
        list.as_array()
            .expect("list")
            .iter()
            .map(|t| t["name"].clone())
            .collect()
    };
    assert_ne!(names(&english["data"]), names(&dutch));

    // Without `?locale`, `Accept-Language` decides.
    let answered = app
        .send(
            Request::builder()
                .uri("/panel/dashboards/templates")
                .header("accept-language", "nl-NL,nl;q=0.9,en;q=0.5")
                .body(axum::body::Body::empty())
                .expect("request"),
        )
        .await;
    assert_eq!(answered.status, StatusCode::OK);
    assert_eq!(names(&answered.body["data"]), names(&dutch));
}

#[tokio::test]
async fn a_dashboard_is_created_listed_changed_and_deleted() {
    let Some((db, master)) = databases() else {
        return;
    };
    let app = panel(db).master(master).build();
    let (project, _) = app.website(&fresh("Site ")).await;
    let name = fresh("Growth ");

    let (status, created) = app
        .post(
            "/panel/dashboards",
            &json!({ "projectId": project, "name": format!(" {name} "), "description": "Weekly" }),
        )
        .await;
    assert_eq!(status, StatusCode::CREATED, "{created}");
    let dashboard = &created["data"];
    let id = id_of(&created);
    assert!(id.starts_with("pnd_"), "{id}");
    assert_eq!(dashboard["projectId"], project.as_str());
    assert_eq!(dashboard["name"], name.as_str());
    assert_eq!(dashboard["description"], "Weekly");
    assert_eq!(dashboard["visibility"], "private");
    assert_eq!(dashboard["filters"], Value::Null);
    assert_eq!(dashboard["template"], Value::Null);
    assert_eq!(dashboard["ownerUserId"], app.user.as_str());
    let events = app.events_of("panel_dashboard:created", &id).await;
    assert_eq!(events.len(), 1, "{events:?}");
    assert_eq!(
        events[0]["data"],
        json!({ "id": id, "projectId": project, "name": name, "visibility": "private", "template": null })
    );

    let (status, list) = app
        .get(&format!("/panel/dashboards?projectId={project}"))
        .await;
    assert_eq!(status, StatusCode::OK, "{list}");
    assert_eq!(ids(&list["data"]), vec![id.clone()]);
    assert_eq!(list["pagination"]["totalCount"], 1);
    let mine = read(
        &app,
        &format!("/panel/dashboards?projectId={project}&scope=mine"),
    )
    .await;
    assert_eq!(ids(&mine), vec![id.clone()]);
    let shared = read(
        &app,
        &format!("/panel/dashboards?projectId={project}&scope=shared"),
    )
    .await;
    assert!(ids(&shared).is_empty(), "a private dashboard is not shared");

    let detail = read(&app, &format!("/panel/dashboards/{id}")).await;
    assert_eq!(detail["id"], id.as_str());
    assert_eq!(detail["tiles"], json!([]));
    assert_eq!(detail["reports"], json!([]));

    // Shared, with dashboard-wide filters; the event carries neither the filters nor the text.
    let (status, body) = app
        .patch(
            &format!("/panel/dashboards/{id}"),
            &json!({ "visibility": "workspace", "description": null, "filters": { "dateRange": { "preset": "7d" } } }),
        )
        .await;
    assert_eq!(status, StatusCode::OK, "{body}");
    assert_eq!(body["data"]["visibility"], "workspace");
    assert_eq!(body["data"]["description"], Value::Null);
    assert_eq!(
        body["data"]["filters"]["dateRange"],
        json!({ "preset": "7d" })
    );
    let updates = app.events_of("panel_dashboard:updated", &id).await;
    assert_eq!(updates.len(), 1, "{updates:?}");
    assert_eq!(updates[0]["data"]["visibility"], "workspace");
    assert!(updates[0]["data"].get("filters").is_none());
    let shared = read(
        &app,
        &format!("/panel/dashboards?projectId={project}&scope=shared"),
    )
    .await;
    assert_eq!(ids(&shared), vec![id.clone()]);

    let (status, body) = app.delete(&format!("/panel/dashboards/{id}")).await;
    assert_eq!(status, StatusCode::NO_CONTENT, "{body}");
    assert_eq!(app.events_of("panel_dashboard:deleted", &id).await.len(), 1);
    let (status, body) = app.get(&format!("/panel/dashboards/{id}")).await;
    assert_error(status, &body, StatusCode::NOT_FOUND, "NOT_FOUND");
    let (status, body) = app.delete(&format!("/panel/dashboards/{id}")).await;
    assert_error(status, &body, StatusCode::NOT_FOUND, "NOT_FOUND");
    let list = read(&app, &format!("/panel/dashboards?projectId={project}")).await;
    assert!(ids(&list).is_empty());

    let (status, body) = app
        .post(
            "/panel/dashboards",
            &json!({ "projectId": "pnp_does_not_exist", "name": "Orphan" }),
        )
        .await;
    assert_error(status, &body, StatusCode::NOT_FOUND, "NOT_FOUND");
    let (status, body) = app
        .patch(
            "/panel/dashboards/pnd_does_not_exist",
            &json!({ "name": "x" }),
        )
        .await;
    assert_error(status, &body, StatusCode::NOT_FOUND, "NOT_FOUND");
}

#[tokio::test]
async fn tiles_are_added_moved_and_removed() {
    let Some((db, master)) = databases() else {
        return;
    };
    let app = panel(db).master(master).build();
    let (project, _) = app.website(&fresh("Site ")).await;
    let (other_project, _) = app.website(&fresh("Other ")).await;
    let report_id = report(&app, &project, "private", &trends(&project)).await;
    let foreign = report(&app, &other_project, "private", &trends(&other_project)).await;
    let (_, created) = app
        .post(
            "/panel/dashboards",
            &json!({ "projectId": project, "name": fresh("Tiles ") }),
        )
        .await;
    let dashboard = id_of(&created);

    let (status, body) = app
        .post(
            &format!("/panel/dashboards/{dashboard}/tiles"),
            &json!({ "kind": "text", "text": " ## Notes ", "layout": layout(0, 0) }),
        )
        .await;
    assert_eq!(status, StatusCode::CREATED, "{body}");
    let text_tile = id_of(&body);
    assert!(text_tile.starts_with("pnt_"), "{text_tile}");
    assert_eq!(body["data"]["dashboardId"], dashboard.as_str());
    assert_eq!(body["data"]["kind"], "text");
    assert_eq!(body["data"]["text"], "## Notes");
    assert_eq!(body["data"]["reportId"], Value::Null);
    assert_eq!(body["data"]["layout"], layout(0, 0));

    let (status, body) = app
        .post(
            &format!("/panel/dashboards/{dashboard}/tiles"),
            &json!({ "reportId": report_id, "layout": layout(6, 0) }),
        )
        .await;
    assert_eq!(status, StatusCode::CREATED, "{body}");
    let report_tile = id_of(&body);
    assert_eq!(body["data"]["kind"], "report");
    assert_eq!(body["data"]["reportId"], report_id.as_str());

    // A report of another project, or none, does not exist for the dashboard.
    for wanted in [foreign.as_str(), "pnr_does_not_exist"] {
        let (status, body) = app
            .post(
                &format!("/panel/dashboards/{dashboard}/tiles"),
                &json!({ "reportId": wanted, "layout": layout(0, 4) }),
            )
            .await;
        assert_error(status, &body, StatusCode::NOT_FOUND, "NOT_FOUND");
    }

    let detail = read(&app, &format!("/panel/dashboards/{dashboard}")).await;
    assert_eq!(
        ids(&detail["tiles"]),
        vec![text_tile.clone(), report_tile.clone()]
    );
    assert_eq!(detail["tiles"][0]["spec"], Value::Null);
    assert_eq!(detail["tiles"][1]["spec"]["kind"], "trends");
    assert_eq!(detail["tiles"][1]["spec"]["projectId"], project.as_str());
    assert_eq!(ids(&detail["reports"]), vec![report_id.clone()]);

    // Text only on a text tile.
    let (status, body) = app
        .patch(
            &format!("/panel/dashboards/{dashboard}/tiles/{report_tile}"),
            &json!({ "text": "No" }),
        )
        .await;
    assert_error(status, &body, StatusCode::BAD_REQUEST, "BAD_REQUEST");
    let (status, body) = app
        .patch(
            &format!("/panel/dashboards/{dashboard}/tiles/{text_tile}"),
            &json!({ "text": "Changed", "layout": layout(0, 8) }),
        )
        .await;
    assert_eq!(status, StatusCode::OK, "{body}");
    assert_eq!(body["data"]["text"], "Changed");
    assert_eq!(body["data"]["layout"], layout(0, 8));
    let (status, body) = app
        .patch(
            &format!("/panel/dashboards/{dashboard}/tiles/pnt_does_not_exist"),
            &json!({ "layout": layout(0, 0) }),
        )
        .await;
    assert_error(status, &body, StatusCode::NOT_FOUND, "NOT_FOUND");

    // The whole layout at once; a tile that isn't on the dashboard changes nothing.
    let (status, body) = app
        .put(
            &format!("/panel/dashboards/{dashboard}/layout"),
            &json!({ "tiles": [
                { "id": text_tile, "layout": layout(12, 0) },
                { "id": "pnt_elsewhere", "layout": layout(0, 0) },
            ] }),
        )
        .await;
    assert_error(status, &body, StatusCode::BAD_REQUEST, "BAD_REQUEST");
    let (status, body) = app
        .put(
            &format!("/panel/dashboards/{dashboard}/layout"),
            &json!({ "tiles": [
                { "id": text_tile, "layout": layout(12, 0) },
                { "id": report_tile, "layout": layout(0, 0) },
            ] }),
        )
        .await;
    assert_eq!(status, StatusCode::OK, "{body}");
    let tiles = body["data"]["tiles"].as_array().expect("tiles");
    let layout_of = |tile: &str| -> Value {
        tiles
            .iter()
            .find(|t| t["id"] == tile)
            .map(|t| t["layout"].clone())
            .unwrap_or_default()
    };
    assert_eq!(layout_of(&text_tile), layout(12, 0));
    assert_eq!(layout_of(&report_tile), layout(0, 0));

    let (status, body) = app
        .delete(&format!("/panel/dashboards/{dashboard}/tiles/{text_tile}"))
        .await;
    assert_eq!(status, StatusCode::NO_CONTENT, "{body}");
    let (status, body) = app
        .delete(&format!("/panel/dashboards/{dashboard}/tiles/{text_tile}"))
        .await;
    assert_error(status, &body, StatusCode::NOT_FOUND, "NOT_FOUND");
    let detail = read(&app, &format!("/panel/dashboards/{dashboard}")).await;
    assert_eq!(ids(&detail["tiles"]), vec![report_tile.clone()]);

    // Every tile change is an `updated` event on the dashboard, never with the text.
    let updates = app.events_of("panel_dashboard:updated", &dashboard).await;
    assert_eq!(updates.len(), 5, "{updates:?}");
    assert!(!format!("{updates:?}").contains("Changed"));

    let (status, body) = app
        .post(
            "/panel/dashboards/pnd_does_not_exist/tiles",
            &json!({ "kind": "text", "text": "x", "layout": layout(0, 0) }),
        )
        .await;
    assert_error(status, &body, StatusCode::NOT_FOUND, "NOT_FOUND");
}

#[tokio::test]
async fn only_the_owner_changes_a_dashboard_and_a_manager_a_shared_one() {
    let Some((db, master)) = databases() else {
        return;
    };
    let app = panel(db.clone()).master(master).build();
    let (project, _) = app.website(&fresh("Site ")).await;
    let (_, private) = app
        .post(
            "/panel/dashboards",
            &json!({ "projectId": project, "name": fresh("Private ") }),
        )
        .await;
    let private = id_of(&private);
    let (_, shared) = app
        .post(
            "/panel/dashboards",
            &json!({ "projectId": project, "name": fresh("Shared "), "visibility": "workspace" }),
        )
        .await;
    let shared = id_of(&shared);

    let other = panel(db.clone())
        .like(&app)
        .user("user_panel_other")
        .permissions(&member())
        .build();
    let (status, body) = other.get(&format!("/panel/dashboards/{private}")).await;
    assert_error(status, &body, StatusCode::NOT_FOUND, "NOT_FOUND");
    let (status, body) = other
        .patch(
            &format!("/panel/dashboards/{private}"),
            &json!({ "name": "Mine" }),
        )
        .await;
    assert_error(status, &body, StatusCode::NOT_FOUND, "NOT_FOUND");
    read(&other, &format!("/panel/dashboards/{shared}")).await;
    let list = read(&other, &format!("/panel/dashboards?projectId={project}")).await;
    assert_eq!(ids(&list), vec![shared.clone()]);
    let mine = read(
        &other,
        &format!("/panel/dashboards?projectId={project}&scope=mine"),
    )
    .await;
    assert!(ids(&mine).is_empty());
    let (status, body) = other
        .patch(
            &format!("/panel/dashboards/{shared}"),
            &json!({ "name": "Mine" }),
        )
        .await;
    assert_error(status, &body, StatusCode::FORBIDDEN, "FORBIDDEN");
    assert_eq!(
        body["error"]["message"],
        "Only the owner can change this dashboard"
    );
    let (status, body) = other
        .post(
            &format!("/panel/dashboards/{shared}/tiles"),
            &json!({ "kind": "text", "text": "x", "layout": layout(0, 0) }),
        )
        .await;
    assert_error(status, &body, StatusCode::FORBIDDEN, "FORBIDDEN");
    let (status, body) = other.delete(&format!("/panel/dashboards/{shared}")).await;
    assert_error(status, &body, StatusCode::FORBIDDEN, "FORBIDDEN");
    assert!(other.events().await.is_empty());

    // A manager may change a shared dashboard, never see a private one.
    let manager = panel(db).like(&app).user("user_panel_manager").build();
    let (status, body) = manager
        .patch(
            &format!("/panel/dashboards/{private}"),
            &json!({ "name": "Taken" }),
        )
        .await;
    assert_error(status, &body, StatusCode::NOT_FOUND, "NOT_FOUND");
    let (status, body) = manager
        .patch(
            &format!("/panel/dashboards/{shared}"),
            &json!({ "name": "Renamed" }),
        )
        .await;
    assert_eq!(status, StatusCode::OK, "{body}");
    assert_eq!(body["data"]["ownerUserId"], app.user.as_str());
    assert_eq!(
        manager
            .events_of("panel_dashboard:updated", &shared)
            .await
            .len(),
        1
    );
}

#[tokio::test]
async fn a_template_builds_a_dashboard_and_its_reports() {
    let Some((db, master)) = databases() else {
        return;
    };
    let app = panel(db).master(master).build();
    let (project, _) = app.website(&fresh("Site ")).await;
    let templates = read(&app, "/panel/dashboards/templates?locale=en").await;
    let template_name = templates[0]["name"].clone();

    let (status, body) = app
        .post(
            "/panel/dashboards/from-template",
            &json!({ "projectId": project, "template": "website-overview", "visibility": "workspace", "locale": "en" }),
        )
        .await;
    assert_eq!(status, StatusCode::CREATED, "{body}");
    let dashboard = &body["data"];
    let id = id_of(&body);
    assert_eq!(dashboard["template"], "website-overview");
    assert_eq!(dashboard["visibility"], "workspace");
    assert_eq!(dashboard["name"], template_name);
    assert_eq!(dashboard["projectId"], project.as_str());
    let tiles = dashboard["tiles"].as_array().expect("tiles");
    let reports = ids(&dashboard["reports"]);
    assert!(!tiles.is_empty() && !reports.is_empty(), "{dashboard}");
    for tile in tiles.iter().filter(|t| t["kind"] == "report") {
        let report_id = tile["reportId"].as_str().expect("report id").to_owned();
        assert!(reports.contains(&report_id), "{tile}");
        assert_eq!(tile["spec"]["projectId"], project.as_str());
    }
    assert!(
        dashboard["reports"]
            .as_array()
            .expect("reports")
            .iter()
            .all(|r| r["visibility"] == "workspace" && r["projectId"] == project.as_str())
    );

    assert_eq!(app.events_of("panel_dashboard:created", &id).await.len(), 1);
    for report_id in &reports {
        assert_eq!(
            app.events_of("panel_report:created", report_id).await.len(),
            1,
            "{report_id}"
        );
    }

    // A name of its own, trimmed.
    let (status, body) = app
        .post(
            "/panel/dashboards/from-template",
            &json!({ "projectId": project, "template": "engagement", "name": "  Ours  " }),
        )
        .await;
    assert_eq!(status, StatusCode::CREATED, "{body}");
    assert_eq!(body["data"]["name"], "Ours");
    assert_eq!(body["data"]["visibility"], "private");

    let (status, body) = app
        .post(
            "/panel/dashboards/from-template",
            &json!({ "projectId": "pnp_does_not_exist", "template": "engagement" }),
        )
        .await;
    assert_error(status, &body, StatusCode::NOT_FOUND, "NOT_FOUND");
}
