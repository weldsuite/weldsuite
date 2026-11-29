//! `/api/panel/metric-trees`: an output metric and the inputs that drive
//! it, each a saved trends report or an inline single-series spec. Same
//! visibility rule as reports.

use http::StatusCode;
use serde_json::{Value, json};

use crate::common::{
    assert_error, assert_invalid, databases, fresh, ids, issues, keys, lazy_pool, panel, read,
};
use crate::support::{assert_gates, funnel, id_of, member, report, trends};

/// A root measured inline and one input under it.
fn nodes(project_id: &str) -> Value {
    json!([
        { "id": "root", "label": "Visitors", "parentId": null, "relation": null, "metric": { "spec": trends(project_id) } },
        { "id": "visits", "label": "Visits", "parentId": "root", "relation": "influence", "metric": { "spec": trends(project_id) } },
    ])
}

fn tree(project_id: &str, name: &str) -> Value {
    json!({ "projectId": project_id, "name": name, "nodes": nodes(project_id) })
}

#[tokio::test]
async fn each_route_checks_its_permission() {
    assert_gates(&[
        ("GET", "/panel/metric-trees", keys::PANEL_REPORTS_READ),
        ("POST", "/panel/metric-trees", keys::PANEL_REPORTS_CREATE),
        (
            "GET",
            "/panel/metric-trees/pnmt_1",
            keys::PANEL_REPORTS_READ,
        ),
        (
            "PATCH",
            "/panel/metric-trees/pnmt_1",
            keys::PANEL_REPORTS_UPDATE,
        ),
        (
            "DELETE",
            "/panel/metric-trees/pnmt_1",
            keys::PANEL_REPORTS_DELETE,
        ),
    ])
    .await;
}

#[tokio::test]
async fn bodies_and_queries_are_validated_first() {
    let app = panel(lazy_pool()).build();
    let (status, body) = app.post("/panel/metric-trees", &json!({})).await;
    for field in ["projectId", "name", "nodes"] {
        assert_invalid(status, &body, &[field]);
    }
    let node = |id: &str, parent: Value, relation: Value| json!({ "id": id, "label": id, "parentId": parent, "relation": relation, "metric": { "reportId": "pnr_1" } });
    for (nodes, message) in [
        (
            json!([
                node("a", Value::Null, Value::Null),
                node("b", Value::Null, Value::Null)
            ]),
            "A tree has exactly one root",
        ),
        (
            json!([
                node("a", Value::Null, Value::Null),
                node("a", json!("a"), json!("sum"))
            ]),
            "Two nodes have the id \"a\"",
        ),
        (
            json!([node("a", Value::Null, json!("sum"))]),
            "The root has no relation",
        ),
        (
            json!([
                node("a", Value::Null, Value::Null),
                node("b", json!("nobody"), json!("sum"))
            ]),
            "Node \"b\" has an unknown parent",
        ),
    ] {
        let (status, body) = app
            .post(
                "/panel/metric-trees",
                &json!({ "projectId": "pnp_1", "name": "Tree", "nodes": nodes }),
            )
            .await;
        assert_invalid(status, &body, &["nodes"]);
        assert!(
            issues(&body)
                .iter()
                .any(|issue| issue["message"] == message),
            "{message}: {body}"
        );
    }
    // A metric is one series.
    let two_series = json!([{ "id": "a", "label": "A", "parentId": null, "relation": null, "metric": { "spec": {
        "kind": "trends", "projectId": "pnp_1", "series": [{ "event": "$pageview" }, { "event": "$pageleave" }]
    } } }]);
    let (status, body) = app
        .post(
            "/panel/metric-trees",
            &json!({ "projectId": "pnp_1", "name": "Tree", "nodes": two_series }),
        )
        .await;
    assert_invalid(status, &body, &["nodes", "0", "metric"]);

    let (status, body) = app.patch("/panel/metric-trees/pnmt_1", &json!({})).await;
    assert_invalid(status, &body, &[]);
    assert_eq!(issues(&body)[0]["message"], "Nothing to update");
    let (status, body) = app.get("/panel/metric-trees?scope=public").await;
    assert_invalid(status, &body, &["scope"]);
    assert!(app.events().await.is_empty());
}

#[tokio::test]
async fn a_metric_tree_is_created_listed_changed_and_deleted() {
    let Some((db, master)) = databases() else {
        return;
    };
    let app = panel(db).master(master).build();
    let (project, _) = app.website(&fresh("Site ")).await;
    let name = fresh("North star ");

    let (status, created) = app
        .post("/panel/metric-trees", &tree(&project, &format!(" {name} ")))
        .await;
    assert_eq!(status, StatusCode::CREATED, "{created}");
    let id = id_of(&created);
    let saved = &created["data"];
    assert!(id.starts_with("pnmt_"), "{id}");
    assert_eq!(saved["projectId"], project.as_str());
    assert_eq!(saved["name"], name.as_str());
    assert_eq!(saved["visibility"], "private");
    assert_eq!(saved["ownerUserId"], app.user.as_str());
    let saved_nodes = saved["nodes"].as_array().expect("nodes");
    assert_eq!(saved_nodes.len(), 2);
    assert_eq!(saved_nodes[1]["parentId"], "root");
    assert_eq!(saved_nodes[1]["relation"], "influence");
    // Stored as parsed: the spec's defaults filled in.
    assert_eq!(saved_nodes[0]["metric"]["spec"]["interval"], "day");
    let events = app.events_of("panel_metric_tree:created", &id).await;
    assert_eq!(events.len(), 1, "{events:?}");
    assert_eq!(
        events[0]["data"],
        json!({ "id": id, "projectId": project, "name": name, "visibility": "private" })
    );

    let list = format!("/panel/metric-trees?projectId={project}");
    let (status, body) = app.get(&list).await;
    assert_eq!(status, StatusCode::OK, "{body}");
    assert_eq!(ids(&body["data"]), vec![id.clone()]);
    assert_eq!(body["pagination"]["totalCount"], 1);
    assert!(ids(&read(&app, &format!("{list}&scope=shared")).await).is_empty());
    assert_eq!(
        ids(&read(&app, &format!("{list}&scope=mine")).await),
        vec![id.clone()]
    );
    assert_eq!(
        &read(&app, &format!("/panel/metric-trees/{id}")).await,
        saved
    );

    let (status, body) = app
        .patch(
            &format!("/panel/metric-trees/{id}"),
            &json!({ "visibility": "workspace", "nodes": [nodes(&project)[0]] }),
        )
        .await;
    assert_eq!(status, StatusCode::OK, "{body}");
    assert_eq!(body["data"]["visibility"], "workspace");
    assert_eq!(body["data"]["nodes"].as_array().map(Vec::len), Some(1));
    let updates = app.events_of("panel_metric_tree:updated", &id).await;
    assert_eq!(updates.len(), 1);
    assert!(updates[0]["data"].get("nodes").is_none());
    assert_eq!(
        ids(&read(&app, &format!("{list}&scope=shared")).await),
        vec![id.clone()]
    );

    let (status, body) = app.delete(&format!("/panel/metric-trees/{id}")).await;
    assert_eq!(status, StatusCode::NO_CONTENT, "{body}");
    assert_eq!(
        app.events_of("panel_metric_tree:deleted", &id).await.len(),
        1
    );
    let (status, body) = app.get(&format!("/panel/metric-trees/{id}")).await;
    assert_error(status, &body, StatusCode::NOT_FOUND, "NOT_FOUND");
    let (status, body) = app.delete(&format!("/panel/metric-trees/{id}")).await;
    assert_error(status, &body, StatusCode::NOT_FOUND, "NOT_FOUND");
    assert!(ids(&read(&app, &list).await).is_empty());

    let (status, body) = app
        .post("/panel/metric-trees", &tree("pnp_does_not_exist", "Orphan"))
        .await;
    assert_error(status, &body, StatusCode::NOT_FOUND, "NOT_FOUND");
}

#[tokio::test]
async fn every_metric_must_measure_the_trees_project() {
    let Some((db, master)) = databases() else {
        return;
    };
    let app = panel(db.clone()).master(master).build();
    let (project, _) = app.website(&fresh("Site ")).await;
    let (other_project, _) = app.website(&fresh("Other ")).await;
    let trends_report = report(&app, &project, "private", &trends(&project)).await;
    let funnel_report = report(&app, &project, "private", &funnel(&project)).await;
    let foreign = report(&app, &other_project, "private", &trends(&other_project)).await;
    let by_report = |report_id: &str| {
        json!({ "projectId": project, "name": "By report", "nodes": [
            { "id": "root", "label": "Root", "parentId": null, "relation": null, "metric": { "reportId": report_id } }
        ] })
    };

    let (status, body) = app
        .post("/panel/metric-trees", &by_report(&trends_report))
        .await;
    assert_eq!(status, StatusCode::CREATED, "{body}");
    let id = id_of(&body);
    assert_eq!(
        body["data"]["nodes"][0]["metric"],
        json!({ "reportId": trends_report })
    );

    for (report_id, message) in [
        (
            funnel_report.clone(),
            format!("Report {funnel_report} is not a trends report"),
        ),
        (foreign.clone(), format!("Report {foreign} was not found")),
        (
            "pnr_does_not_exist".to_owned(),
            "Report pnr_does_not_exist was not found".to_owned(),
        ),
    ] {
        let (status, body) = app
            .post("/panel/metric-trees", &by_report(&report_id))
            .await;
        assert_error(status, &body, StatusCode::BAD_REQUEST, "BAD_REQUEST");
        assert_eq!(body["error"]["message"], message);
        let (status, body) = app
            .patch(
                &format!("/panel/metric-trees/{id}"),
                &json!({ "nodes": by_report(&report_id)["nodes"] }),
            )
            .await;
        assert_error(status, &body, StatusCode::BAD_REQUEST, "BAD_REQUEST");
    }
    let (status, body) = app
        .post(
            "/panel/metric-trees",
            &json!({ "projectId": project, "name": "Elsewhere", "nodes": nodes(&other_project) }),
        )
        .await;
    assert_error(status, &body, StatusCode::BAD_REQUEST, "BAD_REQUEST");
    assert_eq!(
        body["error"]["message"],
        "Node \"root\" measures another project"
    );

    // A private report of someone else is not found for them.
    let other = panel(db)
        .like(&app)
        .user("user_panel_other")
        .permissions(&member())
        .build();
    let (status, body) = other
        .post("/panel/metric-trees", &by_report(&trends_report))
        .await;
    assert_error(status, &body, StatusCode::BAD_REQUEST, "BAD_REQUEST");
    assert_eq!(
        body["error"]["message"],
        format!("Report {trends_report} was not found")
    );
}

#[tokio::test]
async fn only_the_owner_changes_a_tree_and_a_manager_a_shared_one() {
    let Some((db, master)) = databases() else {
        return;
    };
    let app = panel(db.clone()).master(master).build();
    let (project, _) = app.website(&fresh("Site ")).await;
    let (_, private) = app
        .post("/panel/metric-trees", &tree(&project, &fresh("Private ")))
        .await;
    let private = id_of(&private);
    let mut shared = tree(&project, &fresh("Shared "));
    shared["visibility"] = json!("workspace");
    let (_, shared) = app.post("/panel/metric-trees", &shared).await;
    let shared = id_of(&shared);

    let other = panel(db.clone())
        .like(&app)
        .user("user_panel_other")
        .permissions(&member())
        .build();
    let (status, body) = other.get(&format!("/panel/metric-trees/{private}")).await;
    assert_error(status, &body, StatusCode::NOT_FOUND, "NOT_FOUND");
    let listed = read(&other, &format!("/panel/metric-trees?projectId={project}")).await;
    assert_eq!(ids(&listed), vec![shared.clone()]);
    read(&other, &format!("/panel/metric-trees/{shared}")).await;
    let (status, body) = other
        .patch(
            &format!("/panel/metric-trees/{shared}"),
            &json!({ "name": "Mine" }),
        )
        .await;
    assert_error(status, &body, StatusCode::FORBIDDEN, "FORBIDDEN");
    assert_eq!(
        body["error"]["message"],
        "Only the owner can change this metric tree"
    );
    let (status, body) = other.delete(&format!("/panel/metric-trees/{shared}")).await;
    assert_error(status, &body, StatusCode::FORBIDDEN, "FORBIDDEN");
    assert!(other.events().await.is_empty());

    let manager = panel(db).like(&app).user("user_panel_manager").build();
    let (status, body) = manager
        .patch(
            &format!("/panel/metric-trees/{private}"),
            &json!({ "name": "Taken" }),
        )
        .await;
    assert_error(status, &body, StatusCode::NOT_FOUND, "NOT_FOUND");
    let (status, body) = manager
        .patch(
            &format!("/panel/metric-trees/{shared}"),
            &json!({ "name": "Renamed" }),
        )
        .await;
    assert_eq!(status, StatusCode::OK, "{body}");
    assert_eq!(body["data"]["name"], "Renamed");
    let (status, _) = manager
        .delete(&format!("/panel/metric-trees/{shared}"))
        .await;
    assert_eq!(status, StatusCode::NO_CONTENT);
}
