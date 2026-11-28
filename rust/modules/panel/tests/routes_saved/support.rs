//! What the saved-object tests share besides the harness: the permission
//! matrix check, report fixtures and a second member's permissions.

use http::StatusCode;
use serde_json::{Value, json};

use crate::common::{ALL, TestApp, assert_error, keys, lazy_pool, panel};

/// Each `(method, path, permission)`: refused (403, nothing published)
/// without the permission, and past the gate with only it.
pub(crate) async fn assert_gates(routes: &[(&str, &str, &str)]) {
    for &(method, path, permission) in routes {
        let without: Vec<&str> = ALL.iter().copied().filter(|p| *p != permission).collect();
        let app = panel(lazy_pool()).permissions(&without).build();
        let (status, body) = app.call(method, path, None).await;
        assert_error(status, &body, StatusCode::FORBIDDEN, "FORBIDDEN");
        assert!(
            app.events().await.is_empty(),
            "{method} {path} published an event"
        );

        let only = panel(lazy_pool()).permissions(&[permission]).build();
        let (status, body) = only.call(method, path, None).await;
        assert_ne!(
            status,
            StatusCode::FORBIDDEN,
            "{method} {path} wants more than {permission}: {body}"
        );
    }
}

/// Every permission but `panel_projects:manage`: a member who may change
/// only what they own.
pub(crate) fn member() -> Vec<&'static str> {
    ALL.iter()
        .copied()
        .filter(|p| *p != keys::PANEL_PROJECTS_MANAGE)
        .collect()
}

/// A trends spec on `$pageview` for `project_id`.
pub(crate) fn trends(project_id: &str) -> Value {
    json!({ "kind": "trends", "projectId": project_id, "series": [{ "event": "$pageview" }] })
}

/// A two-step funnel spec for `project_id`.
pub(crate) fn funnel(project_id: &str) -> Value {
    json!({ "kind": "funnel", "projectId": project_id, "steps": [{ "event": "$pageview" }, { "event": "$pageleave" }] })
}

/// A saved report through the API; its id.
pub(crate) async fn report(
    app: &TestApp,
    project_id: &str,
    visibility: &str,
    spec: &Value,
) -> String {
    let (status, body) = app
        .post(
            "/panel/reports",
            &json!({ "projectId": project_id, "name": "Visitors", "visibility": visibility, "spec": spec }),
        )
        .await;
    assert_eq!(status, StatusCode::CREATED, "{body}");
    body["data"]["id"].as_str().expect("report id").to_owned()
}

/// The id of a `{ data }` answer.
pub(crate) fn id_of(body: &Value) -> String {
    body["data"]["id"].as_str().expect("id").to_owned()
}
