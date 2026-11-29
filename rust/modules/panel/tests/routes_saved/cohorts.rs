//! `/api/panel/cohorts`: saved filters on tracked people, shared by the
//! workspace, changed by their owner or a manager.

use http::StatusCode;
use serde_json::{Value, json};

use crate::common::{
    assert_error, assert_invalid, databases, fresh, ids, issues, keys, lazy_pool, panel, read,
};
use crate::support::{assert_gates, id_of, member};

fn filter(plan: &str) -> Value {
    json!({ "match": "all", "conditions": [{ "type": "person_property", "key": "plan", "operator": "eq", "value": plan }] })
}

#[tokio::test]
async fn each_route_checks_its_permission() {
    assert_gates(&[
        ("GET", "/panel/cohorts", keys::PANEL_REPORTS_READ),
        ("POST", "/panel/cohorts", keys::PANEL_REPORTS_CREATE),
        ("GET", "/panel/cohorts/pnc_1", keys::PANEL_REPORTS_READ),
        ("PATCH", "/panel/cohorts/pnc_1", keys::PANEL_REPORTS_UPDATE),
        ("DELETE", "/panel/cohorts/pnc_1", keys::PANEL_REPORTS_DELETE),
    ])
    .await;
}

#[tokio::test]
async fn bodies_and_queries_are_validated_first() {
    let app = panel(lazy_pool()).build();
    let (status, body) = app.post("/panel/cohorts", &json!({})).await;
    for field in ["projectId", "name", "filter"] {
        assert_invalid(status, &body, &[field]);
    }
    let (status, body) = app
        .post(
            "/panel/cohorts",
            &json!({ "projectId": "pnp_1", "name": "Pro", "filter": { "conditions": [] } }),
        )
        .await;
    assert_invalid(status, &body, &["filter", "conditions"]);
    let (status, body) = app
        .post(
            "/panel/cohorts",
            &json!({ "projectId": "pnp_1", "name": "Pro", "filter": { "conditions": [
                { "type": "performed", "event": "$pageview", "withinDays": 7,
                  "filters": [{ "source": "cohort", "cohortId": "pnc_1" }] }
            ] } }),
        )
        .await;
    assert_invalid(status, &body, &["filter", "conditions", "0", "filters"]);
    assert!(
        issues(&body)
            .iter()
            .any(|issue| issue["message"] == "Cohorts cannot nest"),
        "{body}"
    );
    let (status, body) = app
        .post(
            "/panel/cohorts",
            &json!({ "projectId": "pnp_1", "name": "Pro", "filter": { "conditions": [
                { "type": "person_property", "key": "plan", "operator": "matches" }
            ] } }),
        )
        .await;
    assert_invalid(status, &body, &["filter", "conditions", "0", "operator"]);

    let (status, body) = app.patch("/panel/cohorts/pnc_1", &json!({})).await;
    assert_invalid(status, &body, &[]);
    assert_eq!(issues(&body)[0]["message"], "Nothing to update");
    let (status, body) = app
        .get(&format!("/panel/cohorts?projectId={}", "p".repeat(31)))
        .await;
    assert_invalid(status, &body, &["projectId"]);
    assert!(app.events().await.is_empty());
}

#[tokio::test]
async fn a_cohort_is_created_listed_changed_and_deleted() {
    let Some((db, master)) = databases() else {
        return;
    };
    let app = panel(db).master(master).build();
    let (project, _) = app.website(&fresh("Site ")).await;
    let name = fresh("Pro users ");

    let (status, created) = app
        .post(
            "/panel/cohorts",
            &json!({ "projectId": project, "name": format!(" {name} "), "description": "Paying", "filter": filter("pro") }),
        )
        .await;
    assert_eq!(status, StatusCode::CREATED, "{created}");
    let id = id_of(&created);
    let cohort = &created["data"];
    assert!(id.starts_with("pnc_"), "{id}");
    assert_eq!(cohort["projectId"], project.as_str());
    assert_eq!(cohort["name"], name.as_str());
    assert_eq!(cohort["description"], "Paying");
    assert_eq!(cohort["filter"], filter("pro"));
    assert_eq!(cohort["ownerUserId"], app.user.as_str());
    // The event never carries the filter.
    let events = app.events_of("panel_cohort:created", &id).await;
    assert_eq!(events.len(), 1, "{events:?}");
    assert_eq!(
        events[0]["data"],
        json!({ "id": id, "projectId": project, "name": name })
    );

    let (status, list) = app
        .get(&format!("/panel/cohorts?projectId={project}"))
        .await;
    assert_eq!(status, StatusCode::OK, "{list}");
    assert_eq!(ids(&list["data"]), vec![id.clone()]);
    assert_eq!(list["pagination"]["totalCount"], 1);
    assert_eq!(list["pagination"]["hasMore"], false);
    assert_eq!(&read(&app, &format!("/panel/cohorts/{id}")).await, cohort);

    let (status, body) = app
        .patch(
            &format!("/panel/cohorts/{id}"),
            &json!({ "description": null, "filter": filter("enterprise") }),
        )
        .await;
    assert_eq!(status, StatusCode::OK, "{body}");
    assert_eq!(body["data"]["description"], Value::Null);
    assert_eq!(body["data"]["filter"], filter("enterprise"));
    assert_eq!(body["data"]["name"], name.as_str());
    let updates = app.events_of("panel_cohort:updated", &id).await;
    assert_eq!(updates.len(), 1);
    assert!(updates[0]["data"].get("filter").is_none());

    let (status, body) = app.delete(&format!("/panel/cohorts/{id}")).await;
    assert_eq!(status, StatusCode::NO_CONTENT, "{body}");
    assert_eq!(app.events_of("panel_cohort:deleted", &id).await.len(), 1);
    let (status, body) = app.get(&format!("/panel/cohorts/{id}")).await;
    assert_error(status, &body, StatusCode::NOT_FOUND, "NOT_FOUND");
    let (status, body) = app
        .patch(&format!("/panel/cohorts/{id}"), &json!({ "name": "Back" }))
        .await;
    assert_error(status, &body, StatusCode::NOT_FOUND, "NOT_FOUND");
    let (status, body) = app.delete(&format!("/panel/cohorts/{id}")).await;
    assert_error(status, &body, StatusCode::NOT_FOUND, "NOT_FOUND");
    let list = read(&app, &format!("/panel/cohorts?projectId={project}")).await;
    assert!(ids(&list).is_empty());

    let (status, body) = app
        .post(
            "/panel/cohorts",
            &json!({ "projectId": "pnp_does_not_exist", "name": "Orphan", "filter": filter("pro") }),
        )
        .await;
    assert_error(status, &body, StatusCode::NOT_FOUND, "NOT_FOUND");
}

#[tokio::test]
async fn only_the_owner_or_a_manager_changes_a_cohort() {
    let Some((db, master)) = databases() else {
        return;
    };
    let app = panel(db.clone()).master(master).build();
    let (project, _) = app.website(&fresh("Site ")).await;
    let (_, created) = app
        .post(
            "/panel/cohorts",
            &json!({ "projectId": project, "name": fresh("Pro "), "filter": filter("pro") }),
        )
        .await;
    let id = id_of(&created);

    // Everyone in the workspace sees it.
    let other = panel(db.clone())
        .like(&app)
        .user("user_panel_other")
        .permissions(&member())
        .build();
    read(&other, &format!("/panel/cohorts/{id}")).await;
    let list = read(&other, &format!("/panel/cohorts?projectId={project}")).await;
    assert_eq!(ids(&list), vec![id.clone()]);
    let (status, body) = other
        .patch(&format!("/panel/cohorts/{id}"), &json!({ "name": "Mine" }))
        .await;
    assert_error(status, &body, StatusCode::FORBIDDEN, "FORBIDDEN");
    assert_eq!(
        body["error"]["message"],
        "Only the owner can change this cohort"
    );
    let (status, body) = other.delete(&format!("/panel/cohorts/{id}")).await;
    assert_error(status, &body, StatusCode::FORBIDDEN, "FORBIDDEN");
    assert_eq!(
        body["error"]["message"],
        "Only the owner can delete this cohort"
    );
    assert!(other.events().await.is_empty());

    let manager = panel(db).like(&app).user("user_panel_manager").build();
    let (status, body) = manager
        .patch(
            &format!("/panel/cohorts/{id}"),
            &json!({ "name": "Renamed" }),
        )
        .await;
    assert_eq!(status, StatusCode::OK, "{body}");
    assert_eq!(body["data"]["ownerUserId"], app.user.as_str());
    let (status, _) = manager.delete(&format!("/panel/cohorts/{id}")).await;
    assert_eq!(status, StatusCode::NO_CONTENT);
    assert_eq!(
        manager.events_of("panel_cohort:deleted", &id).await.len(),
        1
    );
}
