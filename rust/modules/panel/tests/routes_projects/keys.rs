//! A project's secret keys (`/api/panel/projects/:id/keys`): the cache
//! record `panel:key:<sha256>` the collector's `/v1/*` reads, the master
//! registry row, and the key shown once.

use http::StatusCode;
use serde_json::{Value, json};
use sha2::{Digest, Sha256};

use crate::common::{assert_error, assert_invalid, databases, fresh, ids, lazy_pool, panel, read};

fn key_record_key(key: &str) -> String {
    format!("panel:key:{}", hex::encode(Sha256::digest(key.as_bytes())))
}

#[tokio::test]
async fn a_key_needs_a_name() {
    let app = panel(lazy_pool()).build();
    let (status, body) = app.post("/panel/projects/pnp_1/keys", &json!({})).await;
    assert_invalid(status, &body, &["name"]);
    let (status, body) = app
        .post("/panel/projects/pnp_1/keys", &json!({ "name": "" }))
        .await;
    assert_invalid(status, &body, &["name"]);
    assert!(app.events().await.is_empty());
}

#[tokio::test]
async fn a_key_is_shown_once_registered_and_revoked() {
    let Some((db, master)) = databases() else {
        return;
    };
    let app = panel(db).master(master).build();
    let (project_id, _) = app.website(&fresh("Site ")).await;

    let (status, created) = app
        .post(
            &format!("/panel/projects/{project_id}/keys"),
            &json!({ "name": "Backend" }),
        )
        .await;
    assert_eq!(status, StatusCode::CREATED, "{created}");
    let created = &created["data"];
    let key_id = created["id"].as_str().expect("id").to_owned();
    let secret = created["key"].as_str().expect("the key, once").to_owned();
    assert!(key_id.starts_with("pnk_"), "{key_id}");
    assert!(
        secret.len() == 36 && secret.starts_with("wps_"),
        "a wps_ key of 36 characters"
    );
    assert_eq!(created["prefix"], format!("{}…", &secret[..8]));
    assert_eq!(created["projectId"], project_id.as_str());
    assert_eq!(created["name"], "Backend");
    assert_eq!(created["revokedAt"], Value::Null);

    // The collector reads the key by its hash, never the key.
    let record: Value = serde_json::from_str(
        &app.cached(&key_record_key(&secret))
            .await
            .expect("the key's cache record"),
    )
    .expect("JSON");
    assert_eq!(
        record,
        json!({ "v": 1, "keyId": key_id, "workspaceId": app.workspace_id, "projectId": project_id, "status": "active" })
    );
    let events = app.events_of("panel_key:created", &key_id).await;
    assert_eq!(events.len(), 1, "{events:?}");
    assert_eq!(
        events[0]["data"],
        json!({ "id": key_id, "projectId": project_id, "name": "Backend", "prefix": format!("{}…", &secret[..8]) })
    );

    // The list never carries the key.
    let list = read(&app, &format!("/panel/projects/{project_id}/keys")).await;
    assert_eq!(ids(&list), vec![key_id.clone()]);
    assert!(list[0].get("key").is_none(), "{list}");
    assert!(!list.to_string().contains(&secret));

    let (status, body) = app
        .delete(&format!("/panel/projects/{project_id}/keys/{key_id}"))
        .await;
    assert_eq!(status, StatusCode::NO_CONTENT, "{body}");
    assert_eq!(app.cached(&key_record_key(&secret)).await, None);
    assert_eq!(app.events_of("panel_key:deleted", &key_id).await.len(), 1);
    let list = read(&app, &format!("/panel/projects/{project_id}/keys")).await;
    assert!(list[0]["revokedAt"].is_string(), "{list}");

    // Revoking again is harmless; another project's or an unknown key is 404.
    let (status, _) = app
        .delete(&format!("/panel/projects/{project_id}/keys/{key_id}"))
        .await;
    assert_eq!(status, StatusCode::NO_CONTENT);
    let (status, body) = app
        .delete(&format!("/panel/projects/{project_id}/keys/pnk_unknown"))
        .await;
    assert_error(status, &body, StatusCode::NOT_FOUND, "NOT_FOUND");
    let (other, _) = app.website(&fresh("Other ")).await;
    let (status, body) = app
        .delete(&format!("/panel/projects/{other}/keys/{key_id}"))
        .await;
    assert_error(status, &body, StatusCode::NOT_FOUND, "NOT_FOUND");

    let (status, body) = app
        .post(
            "/panel/projects/pnp_does_not_exist/keys",
            &json!({ "name": "x" }),
        )
        .await;
    assert_error(status, &body, StatusCode::NOT_FOUND, "NOT_FOUND");
}

#[tokio::test]
async fn keys_follow_their_project_status() {
    let Some((db, master)) = databases() else {
        return;
    };
    let app = panel(db).master(master).build();
    let (project_id, _) = app.website(&fresh("Site ")).await;
    let (_, created) = app
        .post(
            &format!("/panel/projects/{project_id}/keys"),
            &json!({ "name": "Backend" }),
        )
        .await;
    let secret = created["data"]["key"].as_str().expect("key").to_owned();
    let status_of = |raw: Option<String>| -> Value {
        serde_json::from_str::<Value>(&raw.expect("record")).expect("JSON")["status"].clone()
    };

    let (status, _) = app
        .patch(
            &format!("/panel/projects/{project_id}/settings"),
            &json!({ "status": "paused" }),
        )
        .await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(
        status_of(app.cached(&key_record_key(&secret)).await),
        "paused"
    );

    let (status, _) = app
        .patch(
            &format!("/panel/projects/{project_id}/settings"),
            &json!({ "status": "active" }),
        )
        .await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(
        status_of(app.cached(&key_record_key(&secret)).await),
        "active"
    );

    // Deleting the project takes its keys out of the collector's reach.
    let (status, _) = app.delete(&format!("/panel/projects/{project_id}")).await;
    assert_eq!(status, StatusCode::NO_CONTENT);
    assert_eq!(app.cached(&key_record_key(&secret)).await, None);
}

#[tokio::test]
async fn a_project_holds_at_most_twenty_active_keys() {
    let Some((db, master)) = databases() else {
        return;
    };
    let app = panel(db).master(master).build();
    let (project_id, _) = app.website(&fresh("Site ")).await;
    let mut first = String::new();
    for n in 0..20 {
        let (status, body) = app
            .post(
                &format!("/panel/projects/{project_id}/keys"),
                &json!({ "name": format!("Key {n}") }),
            )
            .await;
        assert_eq!(status, StatusCode::CREATED, "{body}");
        if n == 0 {
            body["data"]["id"]
                .as_str()
                .expect("id")
                .clone_into(&mut first);
        }
    }
    let (status, body) = app
        .post(
            &format!("/panel/projects/{project_id}/keys"),
            &json!({ "name": "One too many" }),
        )
        .await;
    assert_error(status, &body, StatusCode::CONFLICT, "CONFLICT");

    // A revoked key frees its place.
    let (status, _) = app
        .delete(&format!("/panel/projects/{project_id}/keys/{first}"))
        .await;
    assert_eq!(status, StatusCode::NO_CONTENT);
    let (status, body) = app
        .post(
            &format!("/panel/projects/{project_id}/keys"),
            &json!({ "name": "Replacement" }),
        )
        .await;
    assert_eq!(status, StatusCode::CREATED, "{body}");
}
