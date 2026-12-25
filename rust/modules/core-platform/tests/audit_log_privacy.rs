//! `/api/audit-logs` about `WeldDrive` files, in a Duo or Family and in a
//! business workspace, against the real tenant schema (built from the
//! journaled migrations by `scripts/rust-test-db.ts`): in a family an entry
//! about a file the reader cannot open does not tell its name, to whoever
//! runs the family either.
//!
//! Runs when `WELDSUITE_TEST_TENANT_URL` is set; otherwise it returns early.
//! Every row here has an `al_ap_` id or a `u_ap_` user and is removed before
//! and after.

#![allow(
    clippy::disallowed_methods,
    reason = "test fixtures are written in SQL"
)]

use std::sync::Arc;

use axum::Router;
use axum::body::{Body, to_bytes};
use axum::extract::Request;
use axum::middleware::Next;
use http::{Extensions, StatusCode};
use serde_json::{Value, json};
use sqlx::postgres::{PgConnectOptions, PgPoolOptions};
use tower::ServiceExt;
use weldsuite_auth::AuthContext;
use weldsuite_core_platform::{AuditStreamGateway, AuditStreamTest, CorePlatformState};
use weldsuite_db::{
    PERSONAL_APPLICATION_NAME, PgPool, Tenant, TenantPermissionQueries, WorkspaceRestrictions,
};
use weldsuite_events::{EntityEventPublisher, TaskTracker};
use weldsuite_kit::ApiError;
use weldsuite_permissions::PermissionGate;
use weldsuite_ports::BoxFuture;

const CLEANUP: &str = "
    delete from audit_logs where id like 'al\\_ap\\_%';
    delete from sheets where id like 'sh\\_ap\\_%';
    delete from drive_shares where shared_by like 'u\\_ap\\_%';
    delete from files where uploaded_by_id like 'u\\_ap\\_%';
    delete from folders where created_by_id like 'u\\_ap\\_%';
    delete from workspace_members where id like 'wm\\_ap\\_%';
";

/// Kim's private file, folder and sheet, an open file, one Sam was given, and
/// one that is gone; and an entry about something else.
const SEED: &str = r#"
    insert into workspace_members (id, user_id, role, permissions, member_type, status) values
        ('wm_ap_owner', 'u_ap_owner', 'OWNER', '[]', 'INTERNAL', 'ACTIVE'),
        ('wm_ap_kim', 'u_ap_kim', 'MEMBER', '["general:read"]', 'INTERNAL', 'ACTIVE'),
        ('wm_ap_sam', 'u_ap_sam', 'MEMBER', '["general:read"]', 'INTERNAL', 'ACTIVE');
    insert into folders (id, name, created_by_id, general_access) values
        ('fld_ap_private', 'zebra', 'u_ap_kim', 'restricted');
    insert into files (id, file_name, mime_type, file_size, storage_path, uploaded_by_id, general_access) values
        ('fil_ap_private', 'zebra.txt', 'text/plain', 1, 'x', 'u_ap_kim', 'restricted'),
        ('fil_ap_sheet', 'zebra', 'text/plain', 1, 'x', 'u_ap_kim', 'restricted'),
        ('fil_ap_open', 'zebra.txt', 'text/plain', 1, 'x', 'u_ap_kim', 'workspace_edit'),
        ('fil_ap_shared', 'zebra.txt', 'text/plain', 1, 'x', 'u_ap_kim', 'restricted');
    insert into drive_shares (id, file_id, user_id, role, shared_by) values
        ('shr_ap_1', 'fil_ap_shared', 'u_ap_sam', 'viewer', 'u_ap_kim');
    insert into sheets (id, file_id) values ('sh_ap_1', 'fil_ap_sheet');
    insert into audit_logs
        (id, entity_type, entity_id, action, description, changes, data, performed_by, performed_by_name, metadata)
    select 'al_ap_' || id, type, entity, action, '''zebra'' was ' || action || ' by Kim',
        '{"fileName":{"from":"zebra","to":"zebra.txt"}}', data::jsonb, 'u_ap_kim', 'Kim',
        '{"source":"app","translationParams":{"entityName":"zebra"}}'
    from (values
        ('private', 'file', 'fil_ap_private', 'moved', '{"name":"zebra"}'),
        ('folder', 'folder', 'fld_ap_private', 'created', '{"name":"zebra"}'),
        ('gone', 'file', 'fil_ap_gone', 'purged', '{"name":"zebra"}'),
        ('sheet', 'sheet', 'sh_ap_1', 'created', '{"fileId":"fil_ap_sheet","name":"zebra"}'),
        ('version', 'sheet_version', 'shv_ap_1', 'created', '{"sheetId":"sh_ap_1","name":"zebra"}'),
        ('open', 'file', 'fil_ap_open', 'created', '{"name":"zebra"}'),
        ('shared', 'file', 'fil_ap_shared', 'created', '{"name":"zebra"}'),
        ('company', 'company', 'co_ap_1', 'created', '{"name":"zebra"}')
    ) as entry (id, type, entity, action, data);
"#;

/// The entries about what only Kim may open.
const PRIVATE: [&str; 5] = ["folder", "gone", "private", "sheet", "version"];
const ALL: [&str; 8] = [
    "company", "folder", "gone", "open", "private", "shared", "sheet", "version",
];

struct NoAudit;

impl AuditStreamGateway for NoAudit {
    fn check_url(&self, raw: &str) -> Result<String, String> {
        Ok(raw.to_owned())
    }

    fn send_test<'a>(
        &'a self,
        _test: AuditStreamTest<'a>,
    ) -> BoxFuture<'a, weldsuite_core_platform::AuditStreamTestResult> {
        unreachable!("not used here")
    }
}

/// `/api/audit-logs` behind a session (the `x-user` header) and the tenant
/// database, its permissions resolved from the tenant's roles.
fn app(db: &PgPool) -> Router {
    let gate = Arc::new(PermissionGate::new(|extensions: &Extensions| {
        extensions
            .get::<Tenant>()
            .map(|tenant| TenantPermissionQueries::new(tenant.db.clone()))
            .ok_or_else(ApiError::internal)
    }));
    let state = CorePlatformState {
        events: EntityEventPublisher::new(None, TaskTracker::new()),
        realtime: None,
        cache: None,
        master: db.clone(),
        identity: None,
        audit_streams: Arc::new(NoAudit),
        top_up: None,
        ai: None,
        mail: None,
        sso: None,
    };
    let db = db.clone();
    weldsuite_core_platform::audit_logs(state, &gate).layer(axum::middleware::from_fn(
        move |mut request: Request, next: Next| {
            let db = db.clone();
            async move {
                let user = request
                    .headers()
                    .get("x-user")
                    .and_then(|value| value.to_str().ok())
                    .unwrap_or_default()
                    .to_owned();
                request.extensions_mut().insert(AuthContext {
                    user_id: user,
                    org_id: None,
                    session_id: String::new(),
                    factor_verification_age: None,
                });
                request.extensions_mut().insert(Tenant {
                    workspace_id: "ws_ap".to_owned(),
                    clerk_org_id: Some("org_ap".to_owned()),
                    db,
                    suspended: false,
                    restrictions: WorkspaceRestrictions::default(),
                });
                next.run(request).await
            }
        },
    ))
}

async fn call(
    app: &Router,
    method: &str,
    path: &str,
    user: &str,
    body: &Value,
) -> (StatusCode, Value) {
    let request = Request::builder()
        .method(method)
        .uri(path)
        .header("x-user", user)
        .header("content-type", "application/json")
        .body(Body::from(body.to_string()))
        .expect("request");
    let response = app.clone().oneshot(request).await.expect("infallible");
    let status = response.status();
    let bytes = to_bytes(response.into_body(), usize::MAX)
        .await
        .expect("body");
    (
        status,
        serde_json::from_slice(&bytes).unwrap_or(Value::Null),
    )
}

/// The entries of the list at `path` whose name shows, and those without it.
async fn listed(app: &Router, user: &str, path: &str) -> (Vec<String>, Vec<String>) {
    let (status, body) = call(app, "GET", path, user, &Value::Null).await;
    assert_eq!(status, StatusCode::OK, "{body}");
    let rows = body["data"].as_array().expect("rows");
    assert_eq!(body["pagination"]["totalCount"], rows.len(), "{body}");
    let mut names: (Vec<String>, Vec<String>) = Default::default();
    for row in rows {
        let id = row["id"].as_str().expect("id");
        let id = id.strip_prefix("al_ap_").expect("ours").to_owned();
        // Wherever in the row it stands.
        if row.to_string().contains("zebra") {
            names.0.push(id);
        } else {
            names.1.push(id);
        }
    }
    names.0.sort();
    names.1.sort();
    names
}

#[tokio::test]
async fn private_file_names_stay_out_of_a_familys_log() {
    let Ok(tenant_url) = std::env::var("WELDSUITE_TEST_TENANT_URL") else {
        eprintln!("WELDSUITE_TEST_TENANT_URL not set; skipping");
        return;
    };
    let options: PgConnectOptions = tenant_url.parse().expect("tenant URL");
    let pool = |options| {
        PgPoolOptions::new()
            .max_connections(2)
            .connect_lazy_with(options)
    };
    let family = app(&pool(
        options.clone().application_name(PERSONAL_APPLICATION_NAME),
    ));
    let db = pool(options);
    let business = app(&db);
    sqlx::raw_sql(CLEANUP).execute(&db).await.expect("cleanup");
    sqlx::raw_sql(SEED).execute(&db).await.expect("seed");

    // The list, and a search for the name.
    let everything = "/?performedBy=u_ap_kim";
    let search = "/?performedBy=u_ap_kim&search=ZEBRA";
    let mut owner_hidden = PRIVATE.to_vec();
    owner_hidden.push("shared");
    owner_hidden.sort_unstable();
    for (user, hidden) in [
        ("u_ap_kim", Vec::new()),
        ("u_ap_sam", PRIVATE.to_vec()),
        ("u_ap_owner", owner_hidden),
    ] {
        let shown: Vec<&str> = ALL.into_iter().filter(|id| !hidden.contains(id)).collect();
        let (names, nameless) = listed(&family, user, everything).await;
        assert_eq!((names, nameless), (owned(&shown), owned(&hidden)), "{user}");
        let (names, nameless) = listed(&family, user, search).await;
        assert_eq!((names, nameless), (owned(&shown), Vec::new()), "{user}");
        // A business workspace reads and searches the log as it is.
        for path in [everything, search] {
            let found = listed(&business, user, path).await;
            assert_eq!(found, (owned(&ALL), Vec::new()), "{user} {path}");
        }
    }

    // One entry, and one file's history.
    let (status, body) = call(&family, "GET", "/al_ap_private", "u_ap_owner", &Value::Null).await;
    assert_eq!(status, StatusCode::OK, "{body}");
    assert_eq!(body["data"]["description"], "File was moved by Kim");
    assert_eq!(body["data"]["metadata"], json!({ "source": "app" }));
    let path = "/file/fil_ap_private";
    let (_, body) = call(&family, "GET", path, "u_ap_owner", &Value::Null).await;
    assert_eq!(body["data"][0]["description"], "File was moved by Kim");
    assert_eq!(body["data"][0]["changes"], Value::Null);
    let (_, body) = call(&family, "GET", path, "u_ap_kim", &Value::Null).await;
    assert_eq!(body["data"][0]["description"], "'zebra' was moved by Kim");

    // Nor does making the entry one's own bring the name out.
    let mine = json!({ "performedBy": "u_ap_owner" });
    let (status, body) = call(&family, "PATCH", "/al_ap_private", "u_ap_owner", &mine).await;
    assert_eq!(status, StatusCode::FORBIDDEN, "{body}");
    let (status, body) = call(&business, "PATCH", "/al_ap_private", "u_ap_owner", &mine).await;
    assert_eq!(status, StatusCode::OK, "{body}");

    sqlx::raw_sql(CLEANUP).execute(&db).await.expect("cleanup");
}

fn owned(ids: &[&str]) -> Vec<String> {
    ids.iter().map(|id| (*id).to_owned()).collect()
}
