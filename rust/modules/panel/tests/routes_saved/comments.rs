//! `/api/panel/comments`: comments on a report or a dashboard, read and
//! written only by who may see the target.

use http::StatusCode;
use serde_json::json;

use crate::common::{
    assert_error, assert_invalid, databases, fresh, ids, keys, lazy_pool, panel, read,
};
use crate::support::{assert_gates, id_of, member, report, trends};

#[tokio::test]
async fn each_route_checks_its_permission() {
    assert_gates(&[
        ("GET", "/panel/comments", keys::PANEL_REPORTS_READ),
        ("POST", "/panel/comments", keys::PANEL_REPORTS_CREATE),
        (
            "PATCH",
            "/panel/comments/pncm_1",
            keys::PANEL_REPORTS_UPDATE,
        ),
        (
            "DELETE",
            "/panel/comments/pncm_1",
            keys::PANEL_REPORTS_DELETE,
        ),
    ])
    .await;
}

#[tokio::test]
async fn bodies_and_queries_are_validated_first() {
    let app = panel(lazy_pool()).build();
    let (status, body) = app.post("/panel/comments", &json!({})).await;
    for field in ["targetType", "targetId", "body"] {
        assert_invalid(status, &body, &[field]);
    }
    let (status, body) = app
        .post(
            "/panel/comments",
            &json!({ "targetType": "project", "targetId": "pnp_1", "body": "Hi" }),
        )
        .await;
    assert_invalid(status, &body, &["targetType"]);
    let (status, body) = app
        .post(
            "/panel/comments",
            &json!({ "targetType": "report", "targetId": "pnr_1", "body": "x".repeat(5001) }),
        )
        .await;
    assert_invalid(status, &body, &["body"]);
    let (status, body) = app
        .patch("/panel/comments/pncm_1", &json!({ "body": "  " }))
        .await;
    assert_invalid(status, &body, &["body"]);
    let (status, body) = app.get("/panel/comments?targetId=pnr_1").await;
    assert_invalid(status, &body, &["targetType"]);
    assert!(app.events().await.is_empty());
}

#[tokio::test]
async fn comments_are_posted_listed_edited_and_deleted() {
    let Some((db, master)) = databases() else {
        return;
    };
    let app = panel(db.clone()).master(master).build();
    let (project, _) = app.website(&fresh("Site ")).await;
    let report_id = report(&app, &project, "workspace", &trends(&project)).await;
    let secret = fresh("Body ");

    let (status, created) = app
        .post(
            "/panel/comments",
            &json!({ "targetType": "report", "targetId": report_id, "body": format!(" {secret} ") }),
        )
        .await;
    assert_eq!(status, StatusCode::CREATED, "{created}");
    let id = id_of(&created);
    let comment = &created["data"];
    assert!(id.starts_with("pncm_"), "{id}");
    assert_eq!(comment["projectId"], project.as_str());
    assert_eq!(comment["targetType"], "report");
    assert_eq!(comment["targetId"], report_id.as_str());
    assert_eq!(comment["body"], secret.as_str());
    assert_eq!(comment["authorUserId"], app.user.as_str());
    assert_eq!(comment["edited"], false);
    // The body never goes on the bus.
    let events = app.events_of("panel_comment:created", &id).await;
    assert_eq!(events.len(), 1, "{events:?}");
    assert_eq!(
        events[0]["data"],
        json!({ "id": id, "projectId": project, "targetType": "report", "targetId": report_id, "authorUserId": app.user })
    );

    let target = format!("/panel/comments?targetType=report&targetId={report_id}");
    let (status, list) = app.get(&target).await;
    assert_eq!(status, StatusCode::OK, "{list}");
    assert_eq!(ids(&list["data"]), vec![id.clone()]);
    assert_eq!(list["pagination"]["totalCount"], 1);

    // Another member comments too (the owner is told, which never fails the comment).
    let other = panel(db.clone())
        .like(&app)
        .user("user_panel_other")
        .permissions(&member())
        .build();
    let (status, theirs) = other
        .post(
            "/panel/comments",
            &json!({ "targetType": "report", "targetId": report_id, "body": "Agreed" }),
        )
        .await;
    assert_eq!(status, StatusCode::CREATED, "{theirs}");
    let theirs = id_of(&theirs);
    assert_eq!(
        ids(&read(&app, &target).await),
        vec![id.clone(), theirs.clone()]
    );

    // The author edits; nobody else does.
    let (status, body) = other
        .patch(
            &format!("/panel/comments/{id}"),
            &json!({ "body": "Hijacked" }),
        )
        .await;
    assert_error(status, &body, StatusCode::FORBIDDEN, "FORBIDDEN");
    assert_eq!(
        body["error"]["message"],
        "Only the author can change this comment"
    );
    let (status, body) = app
        .patch(
            &format!("/panel/comments/{id}"),
            &json!({ "body": "Edited" }),
        )
        .await;
    assert_eq!(status, StatusCode::OK, "{body}");
    assert_eq!(body["data"]["body"], "Edited");
    let updates = app.events_of("panel_comment:updated", &id).await;
    assert_eq!(updates.len(), 1);
    assert!(!updates[0].to_string().contains("Edited"));

    // The author deletes, or a manager.
    let (status, body) = other.delete(&format!("/panel/comments/{id}")).await;
    assert_error(status, &body, StatusCode::FORBIDDEN, "FORBIDDEN");
    assert_eq!(
        body["error"]["message"],
        "Only the author can delete this comment"
    );
    let (status, body) = app.delete(&format!("/panel/comments/{theirs}")).await;
    assert_eq!(status, StatusCode::NO_CONTENT, "{body}");
    assert_eq!(
        app.events_of("panel_comment:deleted", &theirs).await.len(),
        1
    );
    let (status, body) = other.delete(&format!("/panel/comments/{theirs}")).await;
    assert_error(status, &body, StatusCode::NOT_FOUND, "NOT_FOUND");
    let (status, body) = other.delete(&format!("/panel/comments/{id}")).await;
    assert_error(status, &body, StatusCode::FORBIDDEN, "FORBIDDEN");
    let (status, body) = app.delete(&format!("/panel/comments/{id}")).await;
    assert_eq!(status, StatusCode::NO_CONTENT, "{body}");
    assert!(ids(&read(&app, &target).await).is_empty());
    let (status, body) = app
        .patch(&format!("/panel/comments/{id}"), &json!({ "body": "Back" }))
        .await;
    assert_error(status, &body, StatusCode::NOT_FOUND, "NOT_FOUND");
}

#[tokio::test]
async fn a_target_nobody_may_see_has_no_comments() {
    let Some((db, master)) = databases() else {
        return;
    };
    let app = panel(db.clone()).master(master).build();
    let (project, _) = app.website(&fresh("Site ")).await;
    let (_, dashboard) = app
        .post(
            "/panel/dashboards",
            &json!({ "projectId": project, "name": fresh("Private ") }),
        )
        .await;
    let dashboard = id_of(&dashboard);
    let (status, body) = app
        .post(
            "/panel/comments",
            &json!({ "targetType": "dashboard", "targetId": dashboard, "body": "Note to self" }),
        )
        .await;
    assert_eq!(status, StatusCode::CREATED, "{body}");
    assert_eq!(body["data"]["targetType"], "dashboard");
    let comment = id_of(&body);

    let other = panel(db.clone())
        .like(&app)
        .user("user_panel_other")
        .permissions(&member())
        .build();
    let target = format!("/panel/comments?targetType=dashboard&targetId={dashboard}");
    let (status, body) = other.get(&target).await;
    assert_error(status, &body, StatusCode::NOT_FOUND, "NOT_FOUND");
    let (status, body) = other
        .post(
            "/panel/comments",
            &json!({ "targetType": "dashboard", "targetId": dashboard, "body": "Peek" }),
        )
        .await;
    assert_error(status, &body, StatusCode::NOT_FOUND, "NOT_FOUND");
    // Not even a manager: the comment is as hidden as its target.
    let manager = panel(db).like(&app).user("user_panel_manager").build();
    let (status, body) = manager.delete(&format!("/panel/comments/{comment}")).await;
    assert_error(status, &body, StatusCode::NOT_FOUND, "NOT_FOUND");
    assert!(other.events().await.is_empty());
    assert!(manager.events().await.is_empty());

    // A report as a dashboard, or nothing at all, is not a target.
    let (status, body) = app
        .get("/panel/comments?targetType=report&targetId=pnr_does_not_exist")
        .await;
    assert_error(status, &body, StatusCode::NOT_FOUND, "NOT_FOUND");
    let (status, body) = app
        .post(
            "/panel/comments",
            &json!({ "targetType": "report", "targetId": dashboard, "body": "Wrong type" }),
        )
        .await;
    assert_error(status, &body, StatusCode::NOT_FOUND, "NOT_FOUND");
}
