//! `get_task` by number against a real tenant database (TASK-275). Runs when
//! `WELDSUITE_TEST_TENANT_URL` is set.

use std::sync::Arc;

use serde_json::json;
use weldsuite_db::{
    Keyring, Tenant, WorkspaceConfig, WorkspaceRestrictions, Workspaces, master_pool,
};
use weldsuite_events::{EntityEventPublisher, TaskTracker};
use weldsuite_external_api::{ExternalApiState, MailBindings};

use crate::dns_tests::{lazy_pool, member};
use crate::{McpState, rpc};

/// The MCP server over the public API with only WeldFlow mounted.
pub(crate) fn server() -> McpState {
    serving("flow")
}

/// The MCP server over the public API with only that module mounted.
pub(crate) fn serving(only: &'static str) -> McpState {
    let workspaces = Arc::new(Workspaces::new(
        lazy_pool(),
        Keyring::default(),
        WorkspaceConfig::default(),
    ));
    let external = ExternalApiState {
        events: EntityEventPublisher::new(None, TaskTracker::new()),
        master: lazy_pool(),
        workspaces: Arc::clone(&workspaces),
        cache: None,
        env: Arc::default(),
        public_files: None,
        files: None,
        realtime: None,
        assignment: None,
        mail: MailBindings::default(),
        panel: None,
        record_chats: None,
        agent_bridge: None,
        collab: None,
        http: None,
    };
    let v1 = weldsuite_external_api::router::<()>(external, &|module| module == only);
    McpState::new(v1, lazy_pool(), workspaces, None, None, Arc::default())
}

/// Newer tasks that only mention the number fill the text search's first page,
/// so the task itself is found by its number.
#[tokio::test]
#[allow(clippy::disallowed_methods, reason = "fixtures are SQL")]
async fn a_task_number_names_that_task() {
    let Ok(url) = std::env::var("WELDSUITE_TEST_TENANT_URL") else {
        eprintln!("WELDSUITE_TEST_TENANT_URL not set; skipping");
        return;
    };
    let db = master_pool(&url, 4).expect("tenant pool");
    let cleanup = "delete from tasks where id like 'task_mcpnum%'";
    sqlx::raw_sql(cleanup).execute(&db).await.expect("cleanup");
    sqlx::raw_sql(
        r"
insert into tasks (id, title, number, created_at)
values ('task_mcpnum', 'The numbered one', 987654, '2026-01-01 00:00:00');
insert into tasks (id, title, number, created_at)
select 'task_mcpnum_' || n, 'Mentions 987654, ' || n, 987654 + n, '2026-02-01 00:00:00'
from generate_series(1, 6) as n;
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
    let session = member(&["tasks:read"]);
    for reference in ["987654", "#987654", "TASK-987654"] {
        let message = json!({
            "jsonrpc": "2.0", "id": 1, "method": "tools/call",
            "params": { "name": "get_task", "arguments": { "taskId": reference } },
        });
        let answer = rpc::handle(&server, &session, &parts, &message).await;
        let result = &answer["result"];
        assert_ne!(result["isError"], json!(true), "{reference}: {result}");
        let text = result["content"][0]["text"].as_str().unwrap_or_default();
        assert!(text.contains("The numbered one"), "{reference}: {text}");
    }
    sqlx::raw_sql(cleanup).execute(&db).await.expect("cleanup");
}
