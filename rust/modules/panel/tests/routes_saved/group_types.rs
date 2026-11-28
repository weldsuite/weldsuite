//! `/api/panel/group-types`: the kinds of group a project collects, each
//! holding one of its five slots in the project state.

use http::StatusCode;
use serde_json::{Value, json};

use crate::common::{
    assert_error, assert_invalid, databases, fresh, issues, keys, lazy_pool, panel, read,
};
use crate::support::{assert_gates, id_of};

#[tokio::test]
async fn each_route_checks_its_permission() {
    assert_gates(&[
        ("GET", "/panel/group-types", keys::PANEL_REPORTS_READ),
        ("POST", "/panel/group-types", keys::PANEL_REPORTS_CREATE),
        (
            "PATCH",
            "/panel/group-types/pngt_1",
            keys::PANEL_REPORTS_UPDATE,
        ),
        (
            "DELETE",
            "/panel/group-types/pngt_1",
            keys::PANEL_REPORTS_DELETE,
        ),
    ])
    .await;
}

#[tokio::test]
async fn bodies_and_queries_are_validated_first() {
    let app = panel(lazy_pool()).build();
    let (status, body) = app.post("/panel/group-types", &json!({})).await;
    for field in ["projectId", "groupType", "nameSingular", "namePlural"] {
        assert_invalid(status, &body, &[field]);
    }
    let valid = |extra: Value| {
        let mut body = json!({ "projectId": "pnp_1", "groupType": "company", "nameSingular": "Company", "namePlural": "Companies" });
        if let (Some(body), Some(extra)) = (body.as_object_mut(), extra.as_object()) {
            body.extend(extra.clone());
        }
        body
    };
    let (status, body) = app
        .post(
            "/panel/group-types",
            &valid(json!({ "groupType": "Company" })),
        )
        .await;
    assert_invalid(status, &body, &["groupType"]);
    assert_eq!(
        issues(&body)[0]["message"],
        "Use lower-case letters, digits and _"
    );
    let (status, body) = app
        .post(
            "/panel/group-types",
            &valid(json!({ "crmMatchProperty": "not a key!" })),
        )
        .await;
    assert_invalid(status, &body, &["crmMatchProperty"]);

    let (status, body) = app.patch("/panel/group-types/pngt_1", &json!({})).await;
    assert_invalid(status, &body, &[]);
    assert_eq!(issues(&body)[0]["message"], "Nothing to change");
    let (status, body) = app.get("/panel/group-types").await;
    assert_invalid(status, &body, &["projectId"]);
    assert!(app.events().await.is_empty());
}

#[tokio::test]
async fn a_group_type_takes_a_slot_and_gives_it_back() {
    let Some((db, master)) = databases() else {
        return;
    };
    let app = panel(db).master(master).build();
    let (project, _) = app.website(&fresh("Site ")).await;
    let list = format!("/panel/group-types?projectId={project}");

    let (status, body) = app.get(&list).await;
    assert_eq!(status, StatusCode::OK, "{body}");
    assert_eq!(body["data"], json!([]));
    assert_eq!(body["pagination"]["totalCount"], 0);

    // A type the project collects without a row shows with default names.
    app.project_state
        .with(|data| data.group_types = vec!["billing_account".to_owned()]);
    let types = read(&app, &list).await;
    assert_eq!(
        types,
        json!([{
            "id": null, "projectId": project, "groupType": "billing_account",
            "nameSingular": "Billing account", "namePlural": "Billing accounts",
            "crmMatchProperty": null, "configured": false, "collecting": true,
            "createdAt": null, "updatedAt": null
        }])
    );

    let (status, created) = app
        .post(
            "/panel/group-types",
            &json!({ "projectId": project, "groupType": "company", "nameSingular": " Company ", "namePlural": "Companies", "crmMatchProperty": "domain" }),
        )
        .await;
    assert_eq!(status, StatusCode::CREATED, "{created}");
    let id = id_of(&created);
    let row = &created["data"];
    assert!(id.starts_with("pngt_"), "{id}");
    assert_eq!(row["groupType"], "company");
    assert_eq!(row["nameSingular"], "Company");
    assert_eq!(row["crmMatchProperty"], "domain");
    assert_eq!(row["configured"], true);
    assert_eq!(row["collecting"], true);
    let asked = app.project_state.calls_of("ensure_group_types");
    assert_eq!(asked, vec![(project.clone(), json!(["company"]))]);
    let events = app.events_of("panel_group_type:created", &id).await;
    assert_eq!(events.len(), 1, "{events:?}");
    assert_eq!(
        events[0]["data"],
        json!({ "id": id, "projectId": project, "groupType": "company", "nameSingular": "Company", "namePlural": "Companies" })
    );

    // The configured rows first, then what is collected without one.
    let types = read(&app, &list).await;
    let listed: Vec<(Value, Value)> = types
        .as_array()
        .expect("list")
        .iter()
        .map(|t| (t["groupType"].clone(), t["configured"].clone()))
        .collect();
    assert_eq!(
        listed,
        vec![
            (json!("company"), json!(true)),
            (json!("billing_account"), json!(false))
        ]
    );

    let (status, body) = app
        .post(
            "/panel/group-types",
            &json!({ "projectId": project, "groupType": "company", "nameSingular": "Again", "namePlural": "Agains" }),
        )
        .await;
    assert_error(status, &body, StatusCode::CONFLICT, "CONFLICT");

    let (status, body) = app
        .patch(
            &format!("/panel/group-types/{id}"),
            &json!({ "namePlural": "Firms", "crmMatchProperty": null }),
        )
        .await;
    assert_eq!(status, StatusCode::OK, "{body}");
    assert_eq!(body["data"]["namePlural"], "Firms");
    assert_eq!(body["data"]["crmMatchProperty"], Value::Null);
    assert_eq!(body["data"]["collecting"], true);
    assert_eq!(
        app.events_of("panel_group_type:updated", &id).await.len(),
        1
    );

    let (status, body) = app.delete(&format!("/panel/group-types/{id}")).await;
    assert_eq!(status, StatusCode::NO_CONTENT, "{body}");
    assert_eq!(
        app.project_state.calls_of("release_group_type"),
        vec![(project.clone(), json!("company"))]
    );
    assert_eq!(
        app.events_of("panel_group_type:deleted", &id).await.len(),
        1
    );
    for method in ["PATCH", "DELETE"] {
        let (status, body) = app
            .call(
                method,
                &format!("/panel/group-types/{id}"),
                Some(&json!({ "namePlural": "Gone" })),
            )
            .await;
        assert_error(status, &body, StatusCode::NOT_FOUND, "NOT_FOUND");
    }

    let (status, body) = app
        .get("/panel/group-types?projectId=pnp_does_not_exist")
        .await;
    assert_error(status, &body, StatusCode::NOT_FOUND, "NOT_FOUND");
    let (status, body) = app
        .post(
            "/panel/group-types",
            &json!({ "projectId": "pnp_does_not_exist", "groupType": "team", "nameSingular": "Team", "namePlural": "Teams" }),
        )
        .await;
    assert_error(status, &body, StatusCode::NOT_FOUND, "NOT_FOUND");
}

#[tokio::test]
async fn a_project_collects_at_most_five_group_types() {
    let Some((db, master)) = databases() else {
        return;
    };
    let app = panel(db.clone()).master(master.clone()).build();
    let (project, _) = app.website(&fresh("Site ")).await;
    let create = |group_type: &str| json!({ "projectId": project, "groupType": group_type, "nameSingular": "One", "namePlural": "Many" });
    for group_type in ["a", "b", "c", "d", "e"] {
        let (status, body) = app.post("/panel/group-types", &create(group_type)).await;
        assert_eq!(status, StatusCode::CREATED, "{body}");
    }
    let (status, body) = app.post("/panel/group-types", &create("f")).await;
    assert_error(status, &body, StatusCode::CONFLICT, "GROUP_TYPE_LIMIT");
    assert_eq!(body["error"]["details"]["max"], 5);
    assert_eq!(
        body["error"]["details"]["types"],
        json!(["a", "b", "c", "d", "e"])
    );

    // The project state has no slot left, though no row says so.
    let full = panel(db.clone()).master(master.clone()).build();
    let (project, _) = full.website(&fresh("Site ")).await;
    full.project_state.with(|data| {
        data.group_types = ["v", "w", "x", "y", "z"].map(str::to_owned).to_vec();
    });
    let (status, body) = full
        .post(
            "/panel/group-types",
            &json!({ "projectId": project, "groupType": "company", "nameSingular": "Company", "namePlural": "Companies" }),
        )
        .await;
    assert_error(status, &body, StatusCode::CONFLICT, "GROUP_TYPE_LIMIT");
    assert_eq!(
        body["error"]["details"]["types"],
        json!(["v", "w", "x", "y", "z"])
    );
    assert!(
        full.events()
            .await
            .iter()
            .all(|event| event["eventType"] == "panel_project:created"),
        "no group type event"
    );

    // Without the project state nothing collects: the list answers, creating can't.
    let bare = panel(db).master(master).without_project_state().build();
    let (project, _) = bare.website(&fresh("Site ")).await;
    let (status, body) = bare
        .get(&format!("/panel/group-types?projectId={project}"))
        .await;
    assert_eq!(status, StatusCode::OK, "{body}");
    assert_eq!(body["data"], json!([]));
    let (status, body) = bare
        .post(
            "/panel/group-types",
            &json!({ "projectId": project, "groupType": "company", "nameSingular": "Company", "namePlural": "Companies" }),
        )
        .await;
    assert_error(
        status,
        &body,
        StatusCode::SERVICE_UNAVAILABLE,
        "SERVICE_UNAVAILABLE",
    );
}
