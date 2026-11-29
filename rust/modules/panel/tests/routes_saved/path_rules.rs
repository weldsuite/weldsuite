//! `/api/panel/path-rules`: a project's URL path rewrites, replaced as a
//! list, and tried on sample paths.

use http::StatusCode;
use serde_json::{Value, json};

use crate::common::{
    assert_error, assert_invalid, databases, fresh, ids, issues, keys, lazy_pool, panel, read,
};
use crate::support::assert_gates;

fn users() -> Value {
    json!({ "pattern": "^/users/\\d+", "replacement": "/users/:id" })
}

fn orders() -> Value {
    json!({ "pattern": "^/orders/[0-9]+", "replacement": "/orders/:id", "description": "Order pages" })
}

#[tokio::test]
async fn each_route_checks_its_permission() {
    assert_gates(&[
        ("GET", "/panel/path-rules", keys::PANEL_REPORTS_READ),
        ("PUT", "/panel/path-rules", keys::PANEL_REPORTS_UPDATE),
        ("POST", "/panel/path-rules/test", keys::PANEL_REPORTS_READ),
    ])
    .await;
}

#[tokio::test]
async fn bodies_and_queries_are_validated_first() {
    let app = panel(lazy_pool()).build();
    let (status, body) = app.get("/panel/path-rules").await;
    assert_invalid(status, &body, &["projectId"]);
    let (status, body) = app
        .put("/panel/path-rules", &json!({ "rules": [users()] }))
        .await;
    assert_invalid(status, &body, &["projectId"]);

    let set = "/panel/path-rules?projectId=pnp_1";
    for (rule, field, message) in [
        (
            json!({ "pattern": "(", "replacement": "/x" }),
            "pattern",
            "Not a valid regular expression",
        ),
        (
            json!({ "pattern": "^/a(?=b)", "replacement": "/x" }),
            "pattern",
            "Lookarounds and backreferences are not supported",
        ),
        (
            json!({ "pattern": ".*", "replacement": "/x" }),
            "pattern",
            "The pattern must not match an empty path",
        ),
        (
            json!({ "pattern": "^/a", "replacement": "$&" }),
            "replacement",
            "Use $1 or ${name} in the replacement, not $& or $` or $'",
        ),
    ] {
        let (status, body) = app.put(set, &json!({ "rules": [rule] })).await;
        assert_invalid(status, &body, &["rules", "0", field]);
        assert_eq!(issues(&body)[0]["message"], message, "{body}");
    }
    let too_many: Vec<Value> = (0..31).map(|_| users()).collect();
    let (status, body) = app.put(set, &json!({ "rules": too_many })).await;
    assert_invalid(status, &body, &["rules"]);

    let (status, body) = app.post("/panel/path-rules/test", &json!({})).await;
    assert_invalid(status, &body, &["paths"]);
    let (status, body) = app
        .post("/panel/path-rules/test", &json!({ "paths": ["/a"] }))
        .await;
    assert_invalid(status, &body, &["rules"]);
    assert_eq!(issues(&body)[0]["message"], "Send rules or a project");
    let (status, body) = app
        .post(
            "/panel/path-rules/test",
            &json!({ "rules": [], "paths": [] }),
        )
        .await;
    assert_invalid(status, &body, &["paths"]);
    assert!(app.events().await.is_empty());
}

#[tokio::test]
async fn rules_sent_along_are_tried_on_sample_paths() {
    let app = panel(lazy_pool()).build();
    let body = read_post(
        &app,
        "/panel/path-rules/test",
        &json!({ "rules": [users(), orders()], "paths": ["/users/42/settings", "/orders/7", "/about"] }),
    )
    .await;
    assert_eq!(
        body,
        json!({ "results": [
            { "path": "/users/42/settings", "cleaned": "/users/:id/settings", "matched": [0] },
            { "path": "/orders/7", "cleaned": "/orders/:id", "matched": [1] },
            { "path": "/about", "cleaned": "/about", "matched": [] },
        ] })
    );
}

async fn read_post(app: &crate::common::TestApp, path: &str, body: &Value) -> Value {
    let (status, answer) = app.post(path, body).await;
    assert_eq!(status, StatusCode::OK, "{path}: {answer}");
    answer["data"].clone()
}

#[tokio::test]
async fn the_list_is_replaced_rule_by_rule() {
    let Some((db, master)) = databases() else {
        return;
    };
    let app = panel(db.clone()).master(master).build();
    let (project, _) = app.website(&fresh("Site ")).await;
    let path = format!("/panel/path-rules?projectId={project}");

    assert_eq!(read(&app, &path).await, json!([]));

    let (status, body) = app
        .put(&path, &json!({ "rules": [users(), orders()] }))
        .await;
    assert_eq!(status, StatusCode::OK, "{body}");
    let rules = body["data"].as_array().expect("rules").clone();
    assert_eq!(body["pagination"]["totalCount"], 2);
    assert_eq!(rules[0]["position"], 0);
    assert_eq!(rules[0]["pattern"], "^/users/\\d+");
    assert_eq!(rules[0]["description"], Value::Null);
    assert_eq!(rules[1]["position"], 1);
    assert_eq!(rules[1]["description"], "Order pages");
    assert_eq!(rules[1]["createdByUserId"], app.user.as_str());
    let (first, second) = (
        rules[0]["id"].as_str().expect("id").to_owned(),
        rules[1]["id"].as_str().expect("id").to_owned(),
    );
    assert!(first.starts_with("pnpr_"), "{first}");
    assert_eq!(
        ids(&read(&app, &path).await),
        vec![first.clone(), second.clone()]
    );
    for id in [&first, &second] {
        let created = app.events_of("panel_path_rule:created", id).await;
        assert_eq!(created.len(), 1, "{id}");
        assert_eq!(created[0]["data"]["projectId"], project.as_str());
    }

    // The saved rules are what `/test` uses for the project.
    let tried = read_post(
        &app,
        "/panel/path-rules/test",
        &json!({ "projectId": project, "paths": ["/users/9"] }),
    )
    .await;
    assert_eq!(tried["results"][0]["cleaned"], "/users/:id");

    // Matched by position: an unchanged rule keeps its id and publishes nothing.
    let changed = json!({ "pattern": "^/orders/\\d+", "replacement": "/orders/:order" });
    let (status, body) = app
        .put(&path, &json!({ "rules": [users(), changed] }))
        .await;
    assert_eq!(status, StatusCode::OK, "{body}");
    assert_eq!(ids(&body["data"]), vec![first.clone(), second.clone()]);
    assert_eq!(body["data"][1]["replacement"], "/orders/:order");
    assert_eq!(body["data"][1]["description"], Value::Null);
    assert_eq!(
        app.events_of("panel_path_rule:updated", &second)
            .await
            .len(),
        1
    );
    assert!(
        app.events_of("panel_path_rule:updated", &first)
            .await
            .is_empty()
    );

    // Adding needs `:create`, removing `:delete`.
    let editor = panel(db.clone())
        .like(&app)
        .user("user_panel_editor")
        .permissions(&[keys::PANEL_REPORTS_READ, keys::PANEL_REPORTS_UPDATE])
        .build();
    let (status, body) = editor
        .put(&path, &json!({ "rules": [users(), orders(), orders()] }))
        .await;
    assert_error(status, &body, StatusCode::FORBIDDEN, "FORBIDDEN");
    assert_eq!(
        body["error"]["message"],
        format!("Missing permission: {}", keys::PANEL_REPORTS_CREATE)
    );
    let (status, body) = editor.put(&path, &json!({ "rules": [users()] })).await;
    assert_error(status, &body, StatusCode::FORBIDDEN, "FORBIDDEN");
    assert_eq!(
        body["error"]["message"],
        format!("Missing permission: {}", keys::PANEL_REPORTS_DELETE)
    );
    let (status, body) = editor
        .put(&path, &json!({ "rules": [orders(), users()] }))
        .await;
    assert_eq!(status, StatusCode::OK, "{body}");
    assert_eq!(body["data"][0]["pattern"], "^/orders/[0-9]+");
    // Both positions changed: two `updated` events.
    assert_eq!(editor.events().await.len(), 2);

    let (status, body) = app.put(&path, &json!({ "rules": [] })).await;
    assert_eq!(status, StatusCode::OK, "{body}");
    assert_eq!(body["data"], json!([]));
    for id in [&first, &second] {
        assert_eq!(app.events_of("panel_path_rule:deleted", id).await.len(), 1);
    }
    let tried = read_post(
        &app,
        "/panel/path-rules/test",
        &json!({ "projectId": project, "paths": ["/users/9"] }),
    )
    .await;
    assert_eq!(tried["results"][0]["cleaned"], "/users/9");

    let (status, body) = app
        .put(
            "/panel/path-rules?projectId=pnp_does_not_exist",
            &json!({ "rules": [users()] }),
        )
        .await;
    assert_error(status, &body, StatusCode::NOT_FOUND, "NOT_FOUND");
    let (status, body) = app
        .post(
            "/panel/path-rules/test",
            &json!({ "projectId": "pnp_does_not_exist", "paths": ["/a"] }),
        )
        .await;
    assert_error(status, &body, StatusCode::NOT_FOUND, "NOT_FOUND");
}
