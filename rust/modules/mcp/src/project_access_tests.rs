//! An MCP member reaches the projects they are in, against a real
//! tenant database. Runs when `WELDSUITE_TEST_TENANT_URL` is set.

use serde_json::{Value, json};
use weldsuite_db::{Tenant, WorkspaceRestrictions, master_pool};

use crate::dns_tests::member;
use crate::rpc;
use crate::task_number_tests::server;

#[tokio::test]
#[allow(clippy::disallowed_methods, reason = "fixtures are SQL")]
async fn a_member_finds_their_projects_only() {
    let Ok(url) = std::env::var("WELDSUITE_TEST_TENANT_URL") else {
        eprintln!("WELDSUITE_TEST_TENANT_URL not set; skipping");
        return;
    };
    let db = master_pool(&url, 4).expect("tenant pool");
    let cleanup = "
        delete from tasks where id like 'task\\_mcpprj\\_%';
        delete from project_members where project_id like 'prj\\_mcpprj\\_%';
        delete from projects where id like 'prj\\_mcpprj\\_%';";
    sqlx::raw_sql(cleanup).execute(&db).await.expect("cleanup");
    sqlx::raw_sql(
        r"
insert into projects (id, name, project_manager_id, created_at, updated_at)
values ('prj_mcpprj_own', 'Mcpprj open', 'user_other', now(), now()),
       ('prj_mcpprj_not', 'Mcpprj closed', 'user_other', now(), now());
insert into project_members (id, project_id, user_id, role, is_active)
values ('pmem_mcpprj', 'prj_mcpprj_own', 'user_member', 'member', true);
insert into tasks (id, title, project_id)
values ('task_mcpprj_own', 'Mcpprj open task', 'prj_mcpprj_own'),
       ('task_mcpprj_not', 'Mcpprj closed task', 'prj_mcpprj_not');
",
    )
    .execute(&db)
    .await
    .expect("fixtures");

    let (mut parts, ()) = http::Request::builder()
        .body(())
        .expect("request")
        .into_parts();
    parts.extensions.insert(Tenant {
        workspace_id: "ws_test".to_owned(),
        clerk_org_id: Some("org_test".to_owned()),
        db: db.clone(),
        suspended: false,
        restrictions: WorkspaceRestrictions::default(),
    });
    let server = server();
    let one = member(&["projects:read", "tasks:read"]);
    let every = member(&["projects:read", "tasks:read", "projects:scope:all"]);
    for (tool, arguments, own) in [
        ("search_projects", json!({ "search": "Mcpprj" }), true),
        ("search_tasks", json!({ "search": "Mcpprj" }), true),
        (
            "get_project",
            json!({ "projectId": "prj_mcpprj_not" }),
            false,
        ),
        ("get_task", json!({ "taskId": "task_mcpprj_not" }), false),
    ] {
        let message = json!({
            "jsonrpc": "2.0", "id": 1, "method": "tools/call",
            "params": { "name": tool, "arguments": arguments },
        });
        let text = |answer: &Value| {
            answer["result"]["content"][0]["text"]
                .as_str()
                .unwrap_or_default()
                .to_owned()
        };
        let theirs = text(&rpc::handle(&server, &one, &parts, &message).await);
        assert!(!theirs.contains("Mcpprj closed"), "{tool}: {theirs}");
        assert_eq!(theirs.contains("Mcpprj open"), own, "{tool}: {theirs}");
        let all = text(&rpc::handle(&server, &every, &parts, &message).await);
        assert!(all.contains("Mcpprj closed"), "{tool}: {all}");
    }
    sqlx::raw_sql(cleanup).execute(&db).await.expect("cleanup");
}
