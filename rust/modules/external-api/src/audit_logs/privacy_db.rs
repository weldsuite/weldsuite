//! `/v1/audit-logs` about `WeldDrive` files, in a Duo or Family and in a
//! business workspace, against the real tenant schema (built from the
//! journaled migrations by `scripts/rust-test-db.ts`): in a family a key gets
//! no name of a file its person cannot open.
//!
//! Runs when `WELDSUITE_TEST_TENANT_URL` is set; otherwise it returns early.
//! Every row here has an `_avp_` id and is removed before and after.

#![allow(
    clippy::disallowed_methods,
    reason = "test fixtures are written in SQL"
)]

use axum::extract::Path;
use axum::response::Response;
use http_body_util::BodyExt;
use serde_json::{Value, json};
use sqlx::postgres::{PgConnectOptions, PgPoolOptions};
use weldsuite_core_domain::plan_history::PlanHistory;
use weldsuite_db::{PERSONAL_APPLICATION_NAME, PgPool};
use weldsuite_events::EventContext;

use super::{detail, list_shown};
use crate::crud::{Answer, Caller};

const CLEANUP: &str = "
    delete from audit_logs where id like 'al\\_avp\\_%';
    delete from files where id like 'fil\\_avp\\_%';
";

const SEED: &str = r#"
    insert into files (id, file_name, mime_type, file_size, storage_path, uploaded_by_id, general_access) values
        ('fil_avp_1', 'zebra.txt', 'text/plain', 1, 'x', 'u_avp_kim', 'restricted');
    insert into audit_logs
        (id, entity_type, entity_id, action, description, changes, performed_by, performed_by_name) values
        ('al_avp_1', 'file', 'fil_avp_1', 'moved', '''zebra.txt'' was moved by Kim',
         '{"fileName":{"to":"zebra.txt"}}', 'u_avp_kim', 'Kim');
"#;

/// A personal key of `user`, or a workspace key.
fn caller(db: &PgPool, user: Option<&str>) -> Caller {
    let session = serde_json::from_value(json!({
        "keyId": "key_avp",
        "keyType": if user.is_some() { "personal" } else { "workspace" },
        "workspaceId": "ws_avp",
        "userId": user,
        "scopes": ["audit_logs:read"],
    }))
    .expect("a session");
    Caller {
        session,
        db: db.clone(),
        events: EventContext::from_ids("ws_avp", None, user.unwrap_or_default()),
        master: None,
    }
}

async fn data(answer: Answer) -> Value {
    let response: Response = answer.unwrap_or_else(|_| panic!("refused"));
    let bytes = response.into_body().collect().await.expect("body");
    let body: Value = serde_json::from_slice(&bytes.to_bytes()).expect("JSON");
    body["data"].clone()
}

/// The entry as the list and the detail show it, which must agree.
async fn entry(db: &PgPool, user: Option<&str>) -> Value {
    let query = Some("entityId=fil_avp_1".to_owned());
    let everything = PlanHistory::default();
    let rows = data(list_shown(caller(db, user), &everything, query).await).await;
    let one = data(detail(caller(db, user), Path("al_avp_1".to_owned())).await).await;
    assert_eq!(rows, json!([one]));
    one
}

#[tokio::test]
async fn a_key_gets_no_private_file_names_from_a_family() {
    let Ok(url) = std::env::var("WELDSUITE_TEST_TENANT_URL") else {
        eprintln!("WELDSUITE_TEST_TENANT_URL not set; skipping");
        return;
    };
    let options: PgConnectOptions = url.parse().expect("tenant URL");
    let pool = |options| {
        PgPoolOptions::new()
            .max_connections(2)
            .connect_lazy_with(options)
    };
    let family = pool(options.clone().application_name(PERSONAL_APPLICATION_NAME));
    let business = pool(options);
    sqlx::raw_sql(CLEANUP)
        .execute(&business)
        .await
        .expect("cleanup");
    sqlx::raw_sql(SEED).execute(&business).await.expect("seed");

    for user in [None, Some("u_avp_sam")] {
        let hidden = entry(&family, user).await;
        assert_eq!(hidden["description"], "File was moved by Kim", "{user:?}");
        assert!(!hidden.to_string().contains("zebra"), "{user:?}: {hidden}");
    }
    let mine = entry(&family, Some("u_avp_kim")).await;
    let open = entry(&business, None).await;
    assert_eq!(mine, open);
    assert_eq!(open["description"], "'zebra.txt' was moved by Kim");
    assert_eq!(open["changes"]["fileName"]["to"], "zebra.txt");

    sqlx::raw_sql(CLEANUP)
        .execute(&business)
        .await
        .expect("cleanup");
}
