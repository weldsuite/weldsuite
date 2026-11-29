//! `/api/panel/lexicon`: the event and property names seen in the last 30
//! days (a scan cached for an hour) merged with the team's definitions.

use http::StatusCode;
use serde_json::{Value, json};

use crate::assert_scoped;
use crate::common::{
    ALL, FakeEngine, assert_error, assert_invalid, databases, fresh, keys, lazy_pool, panel, read,
};

fn without(missing: &str) -> Vec<&'static str> {
    ALL.iter().copied().filter(|p| *p != missing).collect()
}

/// The scan's three statements: two events seen, a property on events and
/// one on people.
fn answer_scan(engine: &FakeEngine) {
    engine.answer_with(|query| {
        Ok(match query.name.as_str() {
            "lexicon.events" => vec![
                json!({ "name": "Signed up", "n": 12 }),
                json!({ "name": "$pageview", "n": 30 }),
            ],
            "lexicon.eventProperties" => {
                vec![json!({ "properties": "{\"plan\":\"pro\"}", "n": 3 })]
            }
            "lexicon.personProperties" => {
                vec![json!({ "user_id": "u-1", "properties": "{\"company\":\"Acme\"}" })]
            }
            _ => Vec::new(),
        })
    });
}

fn named<'a>(list: &'a Value, name: &str) -> Option<&'a Value> {
    list.as_array()?.iter().find(|entry| entry["name"] == name)
}

#[tokio::test]
async fn reading_needs_reports_read_and_changing_reports_update() {
    let app = panel(lazy_pool())
        .permissions(&without(keys::PANEL_REPORTS_READ))
        .build();
    let (status, body) = app.get("/panel/lexicon?projectId=pnp_1").await;
    assert_error(status, &body, StatusCode::FORBIDDEN, "FORBIDDEN");

    let app = panel(lazy_pool())
        .permissions(&without(keys::PANEL_REPORTS_UPDATE))
        .build();
    let (status, body) = app
        .patch(
            "/panel/lexicon",
            &json!({ "projectId": "pnp_1", "kind": "event", "name": "Signed up", "hidden": true }),
        )
        .await;
    assert_error(status, &body, StatusCode::FORBIDDEN, "FORBIDDEN");
    assert_eq!(app.events().await, Vec::<Value>::new());
}

#[tokio::test]
async fn the_lexicon_validates_its_query_and_body() {
    let app = panel(lazy_pool()).build();
    let (status, body) = app.get("/panel/lexicon").await;
    assert_invalid(status, &body, &["projectId"]);
    let (status, body) = app
        .get(&format!("/panel/lexicon?projectId={}", "x".repeat(31)))
        .await;
    assert_invalid(status, &body, &["projectId"]);

    let base = json!({ "projectId": "pnp_1", "kind": "event", "name": "Signed up" });
    // Nothing to change.
    let (status, body) = app.patch("/panel/lexicon", &base).await;
    assert_invalid(status, &body, &[]);
    assert_eq!(
        crate::common::issues(&body)[0]["message"],
        "Nothing to update"
    );
    for (patch, field) in [
        (json!({ "kind": "cohort", "hidden": true }), "kind"),
        (json!({ "name": "", "hidden": true }), "name"),
        (json!({ "description": "x".repeat(2001) }), "description"),
        (json!({ "verified": "yes" }), "verified"),
    ] {
        let mut body = base.clone();
        for (key, value) in patch.as_object().expect("an object") {
            body[key] = value.clone();
        }
        let (status, answer) = app.patch("/panel/lexicon", &body).await;
        assert_invalid(status, &answer, &[field]);
    }
    assert_eq!(app.events().await, Vec::<Value>::new());
}

#[tokio::test]
async fn the_lexicon_of_an_unknown_project_is_404() {
    let Some((db, master)) = databases() else {
        return;
    };
    let app = panel(db).master(master).build();
    let (status, body) = app.get("/panel/lexicon?projectId=pnp_does_not_exist").await;
    assert_error(status, &body, StatusCode::NOT_FOUND, "NOT_FOUND");
    let (status, body) = app
        .patch(
            "/panel/lexicon",
            &json!({ "projectId": "pnp_does_not_exist", "kind": "event", "name": "A", "hidden": true }),
        )
        .await;
    assert_error(status, &body, StatusCode::NOT_FOUND, "NOT_FOUND");
    assert_eq!(app.events().await, Vec::<Value>::new());
}

#[tokio::test]
async fn names_seen_are_merged_with_definitions_and_the_scan_is_cached() {
    let Some((db, master)) = databases() else {
        return;
    };
    let app = panel(db).master(master).build();
    let (project_id, _) = app.website(&fresh("Site ")).await;
    answer_scan(&app.engine);

    // A definition of a name that was not seen in the last 30 days.
    let quiet = fresh("Quiet ");
    let (status, created) = app
        .patch(
            "/panel/lexicon",
            &json!({ "projectId": project_id, "kind": "event", "name": quiet, "verified": true, "description": "Rare" }),
        )
        .await;
    assert_eq!(status, StatusCode::OK, "{created}");
    assert_eq!(
        created["data"],
        json!({
            "name": quiet, "seen": false, "count30d": null, "description": "Rare",
            "hidden": false, "verified": true, "definitionId": created["data"]["definitionId"]
        })
    );
    let definition_id = created["data"]["definitionId"]
        .as_str()
        .expect("definition id")
        .to_owned();
    assert!(definition_id.starts_with("pne_"), "{definition_id}");
    // Nothing was scanned to answer a change.
    assert_eq!(app.engine.query_count(), 0);

    let lexicon = read(&app, &format!("/panel/lexicon?projectId={project_id}")).await;
    assert_eq!(
        named(&lexicon["events"], "Signed up"),
        Some(&json!({
            "name": "Signed up", "seen": true, "count30d": 12, "description": null,
            "hidden": false, "verified": false, "definitionId": null
        }))
    );
    assert_eq!(
        named(&lexicon["events"], "$pageview").map(|e| e["count30d"].clone()),
        Some(json!(30))
    );
    let quiet_entry = named(&lexicon["events"], &quiet).expect("the definition");
    assert_eq!(quiet_entry["seen"], false);
    assert_eq!(quiet_entry["verified"], true);
    assert_eq!(quiet_entry["definitionId"], definition_id.as_str());
    assert!(named(&lexicon["properties"], "plan").is_some(), "{lexicon}");
    assert!(
        named(&lexicon["properties"], "company").is_some(),
        "{lexicon}"
    );
    assert!(lexicon["scannedAt"].is_string(), "{lexicon}");
    assert_scoped(&app, &project_id);
    let statements = app.engine.query_count();
    assert!(
        app.cached(&format!("panel:lexicon:{}:{project_id}", app.workspace_id))
            .await
            .is_some()
    );

    // The scan is cached: the next read runs nothing, and a change says
    // whether the name was seen.
    let again = read(&app, &format!("/panel/lexicon?projectId={project_id}")).await;
    assert_eq!(again["events"], lexicon["events"]);
    assert_eq!(app.engine.query_count(), statements);
    let (status, hidden) = app
        .patch(
            "/panel/lexicon",
            &json!({ "projectId": project_id, "kind": "event", "name": "Signed up", "hidden": true }),
        )
        .await;
    assert_eq!(status, StatusCode::OK, "{hidden}");
    assert_eq!(hidden["data"]["seen"], true);
    assert_eq!(hidden["data"]["count30d"], 12);
    assert_eq!(hidden["data"]["hidden"], true);
}

#[tokio::test]
async fn a_change_only_touches_the_fields_given_and_publishes_an_event() {
    let Some((db, master)) = databases() else {
        return;
    };
    let app = panel(db).master(master).build();
    let (project_id, _) = app.website(&fresh("Site ")).await;
    let name = fresh("Checkout ");

    let (status, created) = app
        .patch(
            "/panel/lexicon",
            &json!({ "projectId": project_id, "kind": "property", "name": name, "description": "The cart" }),
        )
        .await;
    assert_eq!(status, StatusCode::OK, "{created}");
    let id = created["data"]["definitionId"]
        .as_str()
        .expect("id")
        .to_owned();

    let (status, verified) = app
        .patch(
            "/panel/lexicon",
            &json!({ "projectId": project_id, "kind": "property", "name": name, "verified": true }),
        )
        .await;
    assert_eq!(status, StatusCode::OK, "{verified}");
    // The same definition; the description sent before stays.
    assert_eq!(verified["data"]["definitionId"], id.as_str());
    assert_eq!(verified["data"]["description"], "The cart");
    assert_eq!(verified["data"]["verified"], true);

    // A description sent as null clears it.
    let (status, cleared) = app
        .patch(
            "/panel/lexicon",
            &json!({ "projectId": project_id, "kind": "property", "name": name, "description": null }),
        )
        .await;
    assert_eq!(status, StatusCode::OK, "{cleared}");
    assert_eq!(cleared["data"]["description"], Value::Null);
    assert_eq!(cleared["data"]["verified"], true);

    let created_events = app.events_of("panel_event_definition:created", &id).await;
    assert_eq!(created_events.len(), 1, "{created_events:?}");
    assert_eq!(
        created_events[0]["data"],
        json!({ "id": id, "projectId": project_id, "kind": "property", "name": name, "hidden": false, "verified": false })
    );
    let updated = app.events_of("panel_event_definition:updated", &id).await;
    assert_eq!(updated.len(), 2, "{updated:?}");
    assert_eq!(updated[0]["data"]["verified"], true);
}

#[tokio::test]
async fn without_the_engine_the_lexicon_shows_the_definitions() {
    let Some((db, master)) = databases() else {
        return;
    };
    let app = panel(db.clone())
        .master(master.clone())
        .without_engine()
        .build();
    let (project_id, _) = app.website(&fresh("Site ")).await;
    let name = fresh("Defined ");
    let (status, _) = app
        .patch(
            "/panel/lexicon",
            &json!({ "projectId": project_id, "kind": "event", "name": name, "hidden": true }),
        )
        .await;
    assert_eq!(status, StatusCode::OK);

    let lexicon = read(&app, &format!("/panel/lexicon?projectId={project_id}")).await;
    let events = lexicon["events"].as_array().expect("events");
    assert_eq!(events.len(), 1, "{lexicon}");
    assert_eq!(events[0]["name"], name.as_str());
    assert_eq!(events[0]["seen"], false);
    assert_eq!(events[0]["hidden"], true);
    assert_eq!(lexicon["properties"], json!([]));
    assert!(lexicon["scannedAt"].is_string());

    // Without the project state too.
    let app = panel(db)
        .master(master)
        .like(&app)
        .without_project_state()
        .build();
    let lexicon = read(&app, &format!("/panel/lexicon?projectId={project_id}")).await;
    assert_eq!(lexicon["events"].as_array().map(Vec::len), Some(1));
    assert_eq!(app.engine.query_count(), 0);
}

#[tokio::test]
async fn a_failing_scan_is_502() {
    let Some((db, master)) = databases() else {
        return;
    };
    let app = panel(db).master(master).build();
    let (project_id, _) = app.website(&fresh("Site ")).await;
    app.engine
        .answer_with(|_| Err("the store is down".to_owned()));
    let (status, body) = app
        .get(&format!("/panel/lexicon?projectId={project_id}"))
        .await;
    assert_error(status, &body, StatusCode::BAD_GATEWAY, "UPSTREAM_ERROR");
    assert_eq!(
        app.cached(&format!("panel:lexicon:{}:{project_id}", app.workspace_id))
            .await,
        None
    );
}
