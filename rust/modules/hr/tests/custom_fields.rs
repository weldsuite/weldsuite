//! Employee custom fields: made and removed by HR, and seen only by the
//! audiences HR picked, on the list, its filter, the record and in My HR.
//!
//! Runs when `WELDSUITE_TEST_TENANT_URL` is set; otherwise returns early. The
//! test's rows have ids starting `hr_cf_` and slugs starting `cf_test_`,
//! replaced at its start.

use std::sync::Arc;

use axum::Router;
use axum::body::Body;
use http::{Request, StatusCode};
use serde_json::{Value, json};
use tower::ServiceExt as _;
use weldsuite_auth::AuthContext;
use weldsuite_catalogs::permission_keys::{
    EMPLOYEES_CREATE, EMPLOYEES_MANAGE, EMPLOYEES_READ, EMPLOYEES_SELF, EMPLOYEES_UPDATE,
};
use weldsuite_db::{PgPool, Tenant, WorkspaceRestrictions, master_pool};
use weldsuite_events::{EntityEventPublisher, TaskTracker};
use weldsuite_hr::HrState;
use weldsuite_permissions::{
    MemberRow, PermissionGate, PermissionQueries, Permissions, ResolvedPermissions,
};

const WORKSPACE: &str = "ws_hr_custom_fields";
const HR: &str = "user_hr_cf_hr";
const LEAD: &str = "user_hr_cf_lead";
const ANN: &str = "user_hr_cf_ann";

const NOBODY: [&str; 0] = [];

const CLEANUP: &str = r"
delete from custom_field_values where entity_id like 'hr\_cf\_%';
delete from custom_field_definitions where entity_type = 'employee' and slug like 'cf\_test\_%';
delete from hr_employees where id like 'hr\_cf\_%';
delete from workspace_members where user_id = 'user_hr_cf_ann';
delete from entities where id = 'hr_cf_entity';
";

/// Lee leads Ann; Bob has no manager. They work for an entity that is open to
/// every member, whatever other tests left in the shared tenant database.
const FIXTURES: &str = r"
insert into entities (id, name, jurisdiction_code, base_currency, access_restricted) values
    ('hr_cf_entity', 'Custom Fields BV', 'NL', 'EUR', false);
insert into workspace_members (id, user_id, email, name, role, status, member_type) values
    ('hr_cf_wm_ann', 'user_hr_cf_ann', 'ann.hr-cf@example.test', 'Ann Hrcftest', 'MEMBER', 'ACTIVE', 'INTERNAL');
insert into hr_employees (id, first_name, last_name, email, user_id, manager_id, legal_entity_id, employment_type, status) values
    ('hr_cf_lead', 'Lee', 'Lead', 'lee.hr-cf@example.test', 'user_hr_cf_lead', null, 'hr_cf_entity', 'full_time', 'active'),
    ('hr_cf_ann', 'Ann', 'Hrcftest', 'ann.hr-cf@example.test', 'user_hr_cf_ann', 'hr_cf_lead', 'hr_cf_entity', 'full_time', 'active'),
    ('hr_cf_bob', 'Bob', 'Hrcftest', 'bob.hr-cf@example.test', 'user_hr_cf_bob', null, 'hr_cf_entity', 'full_time', 'active');
";

struct NoQueries;

impl PermissionQueries for NoQueries {
    type Error = String;

    fn get_member(
        &self,
        _user_id: &str,
    ) -> impl Future<Output = Result<Option<MemberRow>, Self::Error>> + Send {
        std::future::ready(Ok(None))
    }

    fn get_role_permissions(
        &self,
        _role_id: &str,
    ) -> impl Future<Output = Result<Option<Vec<String>>, Self::Error>> + Send {
        std::future::ready(Ok(None))
    }

    fn get_team_permissions(
        &self,
        _member_id: &str,
    ) -> impl Future<Output = Result<Vec<Vec<String>>, Self::Error>> + Send {
        std::future::ready(Ok(Vec::new()))
    }
}

/// `/api/weldhr` for a member with exactly these permissions.
fn app(db: &PgPool, user: &'static str, permissions: &[&str]) -> Router {
    let state = HrState {
        events: EntityEventPublisher::new(None, TaskTracker::new()),
        realtime: None,
        files: None,
        mail: None,
        http: None,
        master: None,
        books: None,
    };
    let gate = Arc::new(PermissionGate::new(|_| Ok(NoQueries)));
    let resolved = ResolvedPermissions {
        permissions: permissions.iter().map(|key| (*key).to_owned()).collect(),
        role: "MEMBER".to_owned(),
        ..ResolvedPermissions::default()
    };
    let db = db.clone();
    Router::new()
        .nest("/api/weldhr", weldsuite_hr::router(state, &gate))
        .layer(axum::middleware::from_fn(
            move |mut request: axum::extract::Request, next: axum::middleware::Next| {
                let extensions = request.extensions_mut();
                extensions.insert(AuthContext {
                    user_id: user.to_owned(),
                    org_id: None,
                    session_id: "sess_hr_custom_fields".to_owned(),
                    factor_verification_age: None,
                });
                extensions.insert(Tenant {
                    workspace_id: WORKSPACE.to_owned(),
                    clerk_org_id: None,
                    db: db.clone(),
                    suspended: false,
                    restrictions: WorkspaceRestrictions::default(),
                });
                extensions.insert(Permissions::new(
                    resolved.clone(),
                    None,
                    false,
                    user.to_owned(),
                ));
                next.run(request)
            },
        ))
}

async fn send(app: &Router, method: &str, path: &str, body: Option<Value>) -> (StatusCode, Value) {
    let request = Request::builder()
        .method(method)
        .uri(format!("/api/weldhr{path}"))
        .header("content-type", "application/json")
        .body(body.map_or_else(Body::empty, |body| Body::from(body.to_string())))
        .expect("request");
    let response = app.clone().oneshot(request).await.expect("response");
    let status = response.status();
    let bytes = axum::body::to_bytes(response.into_body(), usize::MAX)
        .await
        .expect("body");
    let body: Value = serde_json::from_slice(&bytes).unwrap_or(Value::Null);
    (status, body)
}

async fn ok(app: &Router, method: &str, path: &str, body: Option<Value>) -> Value {
    let (status, answer) = send(app, method, path, body).await;
    assert!(status.is_success(), "{method} {path}: {status} {answer}");
    answer["data"].clone()
}

async fn refused(app: &Router, method: &str, path: &str, body: Option<Value>) -> StatusCode {
    let (status, answer) = send(app, method, path, body).await;
    assert!(
        status.is_client_error(),
        "{method} {path}: {status} {answer}"
    );
    status
}

/// The ids the list answers for `filters`.
async fn found(app: &Router, filters: &str) -> Vec<String> {
    ok(
        app,
        "GET",
        &format!("/employees?search=Hrcftest{filters}"),
        None,
    )
    .await
    .as_array()
    .expect("rows")
    .iter()
    .map(|row| row["id"].as_str().unwrap_or_default().to_owned())
    .collect()
}

fn access(manager: &str, employee: &str, others: &str) -> Value {
    json!({ "manager": manager, "employee": employee, "others": others })
}

#[tokio::test]
#[expect(
    clippy::too_many_lines,
    reason = "one story: a field from its making to its deletion"
)]
async fn hr_makes_fields_and_only_their_audience_sees_them() {
    let Ok(url) = std::env::var("WELDSUITE_TEST_TENANT_URL") else {
        return;
    };
    let db = master_pool(&url, 2).expect("pool");
    #[allow(clippy::disallowed_methods, reason = "test fixtures")]
    for sql in [CLEANUP, FIXTURES] {
        sqlx::raw_sql(sql).execute(&db).await.expect("fixtures");
    }

    let hr = app(
        &db,
        HR,
        &[
            EMPLOYEES_READ,
            EMPLOYEES_CREATE,
            EMPLOYEES_UPDATE,
            EMPLOYEES_MANAGE,
        ],
    );
    let lead = app(&db, LEAD, &[EMPLOYEES_READ, EMPLOYEES_UPDATE]);
    let ann = app(&db, ANN, &[EMPLOYEES_SELF]);

    // A team lead can't make fields; a dropdown needs options.
    let shirt = json!({
        "name": "Shirt size", "slug": "cf_test_shirt", "fieldType": "single_select",
        "options": [{ "label": "L", "value": "L" }, { "label": "XL", "value": "XL" }],
        "access": access("view", "edit", "none"),
    });
    refused(&lead, "POST", "/custom-fields", Some(shirt.clone())).await;
    refused(
        &hr,
        "POST",
        "/custom-fields",
        Some(json!({ "name": "X", "slug": "cf_test_x", "fieldType": "single_select" })),
    )
    .await;
    let field = ok(&hr, "POST", "/custom-fields", Some(shirt.clone())).await;
    let shirt_id = field["id"].as_str().expect("id").to_owned();
    assert_eq!(
        refused(&hr, "POST", "/custom-fields", Some(shirt.clone())).await,
        StatusCode::CONFLICT
    );
    // Without `access` a new field is HR's alone.
    let secret = ok(
        &hr,
        "POST",
        "/custom-fields",
        Some(json!({ "name": "Note", "slug": "cf_test_note", "fieldType": "text" })),
    )
    .await;
    assert_eq!(secret["access"], access("none", "none", "none"));

    ok(
        &hr,
        "PATCH",
        "/employees/hr_cf_ann",
        Some(json!({ "customFields": { "cf_test_shirt": "XL", "cf_test_note": "private" } })),
    )
    .await;
    let bob = ok(
        &hr,
        "PATCH",
        "/employees/hr_cf_bob",
        Some(json!({ "customFields": { "cf_test_shirt": "L" } })),
    )
    .await;
    assert_eq!(bob["customFields"], json!({ "cf_test_shirt": "L" }));
    refused(
        &hr,
        "PATCH",
        "/employees/hr_cf_bob",
        Some(json!({ "customFields": { "cf_test_shirt": "XXL" } })),
    )
    .await;

    // The filter picks whole options.
    assert_eq!(
        found(&hr, "&customFilter=cf_test_shirt:L").await,
        ["hr_cf_bob"]
    );
    assert_eq!(
        found(
            &hr,
            "&customFilter=cf_test_shirt:XL&customFilter=cf_test_note:priv"
        )
        .await,
        ["hr_cf_ann"]
    );

    // Ann's manager sees her size, not HR's note, and nothing of Bob's.
    let row = ok(&lead, "GET", "/employees/hr_cf_ann", None).await;
    assert_eq!(row["customFields"], json!({ "cf_test_shirt": "XL" }));
    assert_eq!(row["customFieldAccess"], json!({ "cf_test_shirt": "view" }));
    let row = ok(&lead, "GET", "/employees/hr_cf_bob", None).await;
    assert_eq!(row["customFields"], json!({}));
    let rows = ok(&lead, "GET", "/employees?search=Hrcftest", None).await;
    assert_eq!(rows[0]["customFields"], json!({ "cf_test_shirt": "XL" }));
    assert_eq!(rows[1]["customFields"], json!({}));
    // Filtering tells them nothing about Bob, nor that there is a note.
    assert_eq!(found(&lead, "&customFilter=cf_test_shirt:L").await, NOBODY);
    assert_eq!(
        found(&lead, "&customFilter=cf_test_shirt:XL").await,
        ["hr_cf_ann"]
    );
    refused(
        &lead,
        "GET",
        "/employees?customFilter=cf_test_note:private",
        None,
    )
    .await;
    let slugs: Vec<Value> = ok(&lead, "GET", "/custom-fields", None)
        .await
        .as_array()
        .expect("fields")
        .iter()
        .map(|field| field["slug"].clone())
        .filter(|slug| {
            slug.as_str()
                .is_some_and(|slug| slug.starts_with("cf_test_"))
        })
        .collect();
    assert_eq!(slugs, ["cf_test_shirt"]);
    // View is not edit; sending a value back unchanged is fine, and another
    // edit of theirs doesn't touch what they can't see.
    assert_eq!(
        refused(
            &lead,
            "PATCH",
            "/employees/hr_cf_ann",
            Some(json!({ "customFields": { "cf_test_shirt": "L" } })),
        )
        .await,
        StatusCode::FORBIDDEN
    );
    refused(
        &lead,
        "PATCH",
        "/employees/hr_cf_ann",
        Some(json!({ "customFields": { "cf_test_note": "x" } })),
    )
    .await;
    let row = ok(
        &lead,
        "PATCH",
        "/employees/hr_cf_ann",
        Some(json!({ "jobTitle": "Agent", "customFields": { "cf_test_shirt": "XL" } })),
    )
    .await;
    assert_eq!(row["customFields"], json!({ "cf_test_shirt": "XL" }));

    // A person field names the member, for a reader without the directory.
    let buddy = ok(
        &hr,
        "POST",
        "/custom-fields",
        Some(json!({ "name": "Buddy", "slug": "cf_test_buddy", "fieldType": "user_ref" })),
    )
    .await;
    let set_buddy = |user: &str| Some(json!({ "customFields": { "cf_test_buddy": user } }));
    refused(
        &hr,
        "PATCH",
        "/employees/hr_cf_bob",
        set_buddy("user_hr_cf_nobody"),
    )
    .await;
    let row = ok(&hr, "PATCH", "/employees/hr_cf_bob", set_buddy(ANN)).await;
    assert_eq!(row["customFieldPeople"], json!({ ANN: "Ann Hrcftest" }));
    assert_eq!(
        found(&hr, &format!("&customFilter=cf_test_buddy:{ANN}")).await,
        ["hr_cf_bob"]
    );
    let buddy_id = buddy["id"].as_str().expect("id");
    let status = send(&hr, "DELETE", &format!("/custom-fields/{buddy_id}"), None)
        .await
        .0;
    assert_eq!(status, StatusCode::NO_CONTENT);

    // Ann changes her own size in My HR, and sees only that.
    let mine = ok(&ann, "GET", "/me/custom-fields", None).await;
    assert_eq!(mine["values"], json!({ "cf_test_shirt": "XL" }));
    assert_eq!(mine["fields"][0]["canEdit"], true);
    assert!(mine["fields"][0].get("access").is_none());
    let mine = ok(
        &ann,
        "PATCH",
        "/me/custom-fields",
        Some(json!({ "customFields": { "cf_test_shirt": "L" } })),
    )
    .await;
    assert_eq!(mine["values"], json!({ "cf_test_shirt": "L" }));
    refused(
        &ann,
        "PATCH",
        "/me/custom-fields",
        Some(json!({ "customFields": { "cf_test_note": "x" } })),
    )
    .await;
    let row = ok(&hr, "GET", "/employees/hr_cf_ann", None).await;
    assert_eq!(
        row["customFields"],
        json!({ "cf_test_shirt": "L", "cf_test_note": "private" })
    );

    // A box nobody ticked is a no.
    ok(
        &hr,
        "POST",
        "/custom-fields",
        Some(json!({ "name": "Key", "slug": "cf_test_key", "fieldType": "boolean" })),
    )
    .await;
    ok(
        &hr,
        "PATCH",
        "/employees/hr_cf_ann",
        Some(json!({ "customFields": { "cf_test_key": true } })),
    )
    .await;
    assert_eq!(
        found(&hr, "&customFilter=cf_test_key:true").await,
        ["hr_cf_ann"]
    );
    assert_eq!(
        found(&hr, "&customFilter=cf_test_key:false").await,
        ["hr_cf_bob"]
    );

    // Archived: gone everywhere, back with its values.
    let path = format!("/custom-fields/{shirt_id}");
    ok(&hr, "PATCH", &path, Some(json!({ "archived": true }))).await;
    let row = ok(&hr, "GET", "/employees/hr_cf_bob", None).await;
    assert_eq!(row["customFields"], json!({}));
    let mine = ok(&ann, "GET", "/me/custom-fields", None).await;
    assert_eq!(mine, json!({ "fields": [], "values": {}, "people": {} }));
    let field = ok(&hr, "PATCH", &path, Some(json!({ "archived": false }))).await;
    assert_eq!(field["access"], access("view", "edit", "none"));
    let row = ok(&hr, "GET", "/employees/hr_cf_bob", None).await;
    assert_eq!(row["customFields"], json!({ "cf_test_shirt": "L" }));

    // The order is HR's.
    let ids: Vec<Value> = ok(&hr, "GET", "/custom-fields", None)
        .await
        .as_array()
        .expect("fields")
        .iter()
        .rev()
        .map(|field| field["id"].clone())
        .collect();
    ok(
        &hr,
        "PUT",
        "/custom-fields/reorder",
        Some(json!({ "ids": ids })),
    )
    .await;
    let after: Vec<Value> = ok(&hr, "GET", "/custom-fields", None)
        .await
        .as_array()
        .expect("fields")
        .iter()
        .map(|field| field["id"].clone())
        .collect();
    assert_eq!(after, ids);

    // Deleted: the values go too, and a new field of the same name is empty.
    let used = ok(&hr, "GET", &format!("{path}/usage"), None).await;
    assert_eq!(used, json!({ "employees": 2 }));
    refused(&lead, "DELETE", &path, None).await;
    ok(&hr, "DELETE", &path, None).await;
    ok(&hr, "POST", "/custom-fields", Some(shirt)).await;
    let row = ok(&hr, "GET", "/employees/hr_cf_bob", None).await;
    assert_eq!(row["customFields"], json!({}));

    #[allow(clippy::disallowed_methods, reason = "test fixtures")]
    sqlx::raw_sql(CLEANUP).execute(&db).await.expect("cleanup");
}
