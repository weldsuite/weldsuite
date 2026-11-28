//! `/api/panel/annotations`: labels pinned to a moment, project-wide or on
//! one report; one on a report the caller may not see does not exist for
//! them.

use http::StatusCode;
use serde_json::{Value, json};

use crate::common::{
    assert_error, assert_invalid, databases, fresh, ids, issues, keys, lazy_pool, panel, read,
};
use crate::support::{assert_gates, id_of, member, report, trends};

#[tokio::test]
async fn each_route_checks_its_permission() {
    assert_gates(&[
        ("GET", "/panel/annotations", keys::PANEL_REPORTS_READ),
        ("POST", "/panel/annotations", keys::PANEL_REPORTS_CREATE),
        ("GET", "/panel/annotations/pnan_1", keys::PANEL_REPORTS_READ),
        (
            "PATCH",
            "/panel/annotations/pnan_1",
            keys::PANEL_REPORTS_UPDATE,
        ),
        (
            "DELETE",
            "/panel/annotations/pnan_1",
            keys::PANEL_REPORTS_DELETE,
        ),
    ])
    .await;
}

#[tokio::test]
async fn bodies_and_queries_are_validated_first() {
    let app = panel(lazy_pool()).build();
    let (status, body) = app.post("/panel/annotations", &json!({})).await;
    for field in ["projectId", "occurredAt", "label"] {
        assert_invalid(status, &body, &[field]);
    }
    let (status, body) = app
        .post(
            "/panel/annotations",
            &json!({ "projectId": "pnp_1", "occurredAt": "yesterday", "label": "Launch" }),
        )
        .await;
    assert_invalid(status, &body, &["occurredAt"]);
    let (status, body) = app
        .post(
            "/panel/annotations",
            &json!({ "projectId": "pnp_1", "occurredAt": "2026-11-15T10:00:00Z", "label": "   " }),
        )
        .await;
    assert_invalid(status, &body, &["label"]);

    let (status, body) = app.patch("/panel/annotations/pnan_1", &json!({})).await;
    assert_invalid(status, &body, &[]);
    assert_eq!(issues(&body)[0]["message"], "Nothing to update");

    let (status, body) = app.get("/panel/annotations").await;
    assert_invalid(status, &body, &["projectId"]);
    let (status, body) = app
        .get("/panel/annotations?projectId=pnp_1&from=2026/11/01")
        .await;
    assert_invalid(status, &body, &["from"]);
    assert!(app.events().await.is_empty());
}

#[tokio::test]
async fn an_annotation_is_created_listed_by_date_changed_and_deleted() {
    let Some((db, master)) = databases() else {
        return;
    };
    let app = panel(db).master(master).build();
    let (project, _) = app.website(&fresh("Site ")).await;
    let label = fresh("Launch ");

    let (status, created) = app
        .post(
            "/panel/annotations",
            &json!({ "projectId": project, "occurredAt": "2026-11-15T11:00:00+01:00", "label": format!(" {label} "), "description": "Big day" }),
        )
        .await;
    assert_eq!(status, StatusCode::CREATED, "{created}");
    let id = id_of(&created);
    let annotation = &created["data"];
    assert!(id.starts_with("pnan_"), "{id}");
    assert_eq!(annotation["projectId"], project.as_str());
    assert_eq!(annotation["reportId"], Value::Null);
    assert_eq!(annotation["label"], label.as_str());
    assert_eq!(annotation["description"], "Big day");
    assert_eq!(annotation["createdByUserId"], app.user.as_str());
    let occurred = annotation["occurredAt"].as_str().expect("occurredAt");
    assert!(occurred.starts_with("2026-11-15T10:00:00"), "{occurred}");
    // The event never carries the description.
    let events = app.events_of("panel_annotation:created", &id).await;
    assert_eq!(events.len(), 1, "{events:?}");
    let data = &events[0]["data"];
    assert_eq!(data["id"], id.as_str());
    assert_eq!(data["label"], label.as_str());
    assert!(data.get("description").is_none());

    let (status, list) = app
        .get(&format!("/panel/annotations?projectId={project}"))
        .await;
    assert_eq!(status, StatusCode::OK, "{list}");
    assert_eq!(ids(&list["data"]), vec![id.clone()]);
    assert_eq!(list["pagination"]["totalCount"], 1);
    // A day runs from its start to its end.
    for (window, listed) in [
        ("from=2026-11-15&to=2026-11-15", true),
        ("from=2026-11-16", false),
        ("to=2026-11-14", false),
        ("from=2026-11-15T09:59:59Z&to=2026-11-15T10:00:00Z", true),
    ] {
        let found = read(
            &app,
            &format!("/panel/annotations?projectId={project}&{window}"),
        )
        .await;
        assert_eq!(ids(&found).contains(&id), listed, "{window}");
    }
    assert_eq!(
        &read(&app, &format!("/panel/annotations/{id}")).await,
        annotation
    );

    let (status, body) = app
        .patch(
            &format!("/panel/annotations/{id}"),
            &json!({ "label": "Relaunch", "description": null, "occurredAt": "2026-11-20T08:00:00Z" }),
        )
        .await;
    assert_eq!(status, StatusCode::OK, "{body}");
    assert_eq!(body["data"]["label"], "Relaunch");
    assert_eq!(body["data"]["description"], Value::Null);
    assert!(
        body["data"]["occurredAt"]
            .as_str()
            .is_some_and(|at| at.starts_with("2026-11-20T08:00:00")),
        "{body}"
    );
    assert_eq!(
        app.events_of("panel_annotation:updated", &id).await.len(),
        1
    );

    let (status, body) = app.delete(&format!("/panel/annotations/{id}")).await;
    assert_eq!(status, StatusCode::NO_CONTENT, "{body}");
    assert_eq!(
        app.events_of("panel_annotation:deleted", &id).await.len(),
        1
    );
    let (status, body) = app.get(&format!("/panel/annotations/{id}")).await;
    assert_error(status, &body, StatusCode::NOT_FOUND, "NOT_FOUND");
    let (status, body) = app.delete(&format!("/panel/annotations/{id}")).await;
    assert_error(status, &body, StatusCode::NOT_FOUND, "NOT_FOUND");

    let (status, body) = app
        .post(
            "/panel/annotations",
            &json!({ "projectId": "pnp_does_not_exist", "occurredAt": "2026-11-15T10:00:00Z", "label": "x" }),
        )
        .await;
    assert_error(status, &body, StatusCode::NOT_FOUND, "NOT_FOUND");
}

#[tokio::test]
async fn an_annotation_on_a_report_follows_the_report() {
    let Some((db, master)) = databases() else {
        return;
    };
    let app = panel(db.clone()).master(master).build();
    let (project, _) = app.website(&fresh("Site ")).await;
    let (other_project, _) = app.website(&fresh("Other ")).await;
    let private = report(&app, &project, "private", &trends(&project)).await;
    let foreign = report(&app, &other_project, "private", &trends(&other_project)).await;

    let (_, wide) = app
        .post(
            "/panel/annotations",
            &json!({ "projectId": project, "occurredAt": "2026-11-15T10:00:00Z", "label": "Everywhere" }),
        )
        .await;
    let wide = id_of(&wide);
    let (status, on_report) = app
        .post(
            "/panel/annotations",
            &json!({ "projectId": project, "reportId": private, "occurredAt": "2026-11-16T10:00:00Z", "label": "Here" }),
        )
        .await;
    assert_eq!(status, StatusCode::CREATED, "{on_report}");
    assert_eq!(on_report["data"]["reportId"], private.as_str());
    let on_report = id_of(&on_report);

    // Without `reportId` only the project-wide ones; with it, those and the report's.
    let list = read(&app, &format!("/panel/annotations?projectId={project}")).await;
    assert_eq!(ids(&list), vec![wide.clone()]);
    let list = read(
        &app,
        &format!("/panel/annotations?projectId={project}&reportId={private}"),
    )
    .await;
    assert_eq!(ids(&list), vec![wide.clone(), on_report.clone()]);

    // A report of another project, or none, is not one to pin to.
    for wanted in [foreign.as_str(), "pnr_does_not_exist"] {
        let (status, body) = app
            .post(
                "/panel/annotations",
                &json!({ "projectId": project, "reportId": wanted, "occurredAt": "2026-11-15T10:00:00Z", "label": "x" }),
            )
            .await;
        assert_error(status, &body, StatusCode::NOT_FOUND, "NOT_FOUND");
        let (status, body) = app
            .patch(
                &format!("/panel/annotations/{wide}"),
                &json!({ "reportId": wanted }),
            )
            .await;
        assert_error(status, &body, StatusCode::NOT_FOUND, "NOT_FOUND");
    }

    // Someone who may not see the private report does not see what is pinned to it.
    let other = panel(db.clone())
        .like(&app)
        .user("user_panel_other")
        .permissions(&member())
        .build();
    let (status, body) = other.get(&format!("/panel/annotations/{on_report}")).await;
    assert_error(status, &body, StatusCode::NOT_FOUND, "NOT_FOUND");
    let (status, body) = other
        .get(&format!(
            "/panel/annotations?projectId={project}&reportId={private}"
        ))
        .await;
    assert_error(status, &body, StatusCode::NOT_FOUND, "NOT_FOUND");
    read(&other, &format!("/panel/annotations/{wide}")).await;
    // The author changes it, or a manager.
    let (status, body) = other
        .patch(
            &format!("/panel/annotations/{wide}"),
            &json!({ "label": "Mine" }),
        )
        .await;
    assert_error(status, &body, StatusCode::FORBIDDEN, "FORBIDDEN");
    assert_eq!(
        body["error"]["message"],
        "Only the author can change this annotation"
    );
    let (status, body) = other.delete(&format!("/panel/annotations/{wide}")).await;
    assert_error(status, &body, StatusCode::FORBIDDEN, "FORBIDDEN");
    assert!(other.events().await.is_empty());

    let manager = panel(db).like(&app).user("user_panel_manager").build();
    let (status, body) = manager
        .patch(
            &format!("/panel/annotations/{wide}"),
            &json!({ "label": "Edited" }),
        )
        .await;
    assert_eq!(status, StatusCode::OK, "{body}");
    assert_eq!(body["data"]["createdByUserId"], app.user.as_str());
    // Moving it off the report makes it project-wide again.
    let (status, body) = app
        .patch(
            &format!("/panel/annotations/{on_report}"),
            &json!({ "reportId": null }),
        )
        .await;
    assert_eq!(status, StatusCode::OK, "{body}");
    assert_eq!(body["data"]["reportId"], Value::Null);
}
