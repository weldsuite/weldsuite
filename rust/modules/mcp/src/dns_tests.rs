//! WeldHost's DNS tools: offered by the permissions WeldHost's own DNS
//! routes check (`dns:*`), their arguments checked before the public API is
//! called. What the calls do (the DNS host first, then the zone's re-sync)
//! is the public API's test (`host/dns_records_db.rs`).

use std::sync::Arc;

use http::request::Parts;
use serde_json::{Value, json};
use weldsuite_db::{Keyring, Tenant, WorkspaceConfig, WorkspaceRestrictions, Workspaces};
use weldsuite_events::{EntityEventPublisher, TaskTracker};
use weldsuite_external_api::{ExternalApiState, MailBindings};

use crate::{McpSession, McpState, rpc};

const READS: [&str; 4] = [
    "search_dns_zones",
    "get_dns_zone",
    "search_dns_records",
    "get_dns_record",
];

const ALL: [&str; 7] = [
    "search_dns_zones",
    "get_dns_zone",
    "search_dns_records",
    "get_dns_record",
    "create_dns_record",
    "update_dns_record",
    "delete_dns_record",
];

pub(crate) fn lazy_pool() -> weldsuite_db::PgPool {
    sqlx::postgres::PgPoolOptions::new()
        .connect_lazy("postgres://mcp:unused@127.0.0.1:1/unused")
        .expect("a lazy pool")
}

/// The MCP server over the public API with only WeldHost mounted.
pub(crate) fn server() -> McpState {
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
    let v1 = weldsuite_external_api::router::<()>(external, &|module| module == "host");
    McpState::new(v1, lazy_pool(), workspaces, None, None, Arc::default())
}

pub(crate) fn member(permissions: &[&str]) -> McpSession {
    McpSession {
        token_id: "oat_test".to_owned(),
        user_id: "user_member".to_owned(),
        clerk_org_id: "org_test".to_owned(),
        workspace_id: "ws_test".to_owned(),
        workspace_name: "Test".to_owned(),
        tier: "enterprise".to_owned(),
        database_url: None,
        permissions: permissions.iter().map(|p| (*p).to_owned()).collect(),
        permission_denies: Vec::new(),
        role: "member".to_owned(),
        client_id: None,
        licensed_apps: None,
        plan_limited: false,
        read_only: false,
        read_only_reason: None,
    }
}

fn parts() -> Parts {
    let (mut parts, ()) = http::Request::builder()
        .body(())
        .expect("request")
        .into_parts();
    parts.extensions.insert(Tenant {
        workspace_id: "ws_test".to_owned(),
        clerk_org_id: Some("org_test".to_owned()),
        db: lazy_pool(),
        suspended: false,
        restrictions: WorkspaceRestrictions::default(),
    });
    parts
}

/// The DNS tools listed to `session`, in catalog order.
async fn listed(state: &McpState, session: &McpSession) -> Vec<String> {
    let message = json!({ "jsonrpc": "2.0", "id": 1, "method": "tools/list" });
    let answer = rpc::handle(state, session, &parts(), &message).await;
    answer["result"]["tools"]
        .as_array()
        .expect("tools")
        .iter()
        .filter_map(|tool| tool["name"].as_str())
        .filter(|name| name.contains("_dns_"))
        .map(str::to_owned)
        .collect()
}

async fn call(state: &McpState, session: &McpSession, name: &str, arguments: &Value) -> Value {
    let message = json!({
        "jsonrpc": "2.0",
        "id": 1,
        "method": "tools/call",
        "params": { "name": name, "arguments": arguments },
    });
    rpc::handle(state, session, &parts(), &message).await["result"].clone()
}

fn text(result: &Value) -> &str {
    result["content"][0]["text"].as_str().unwrap_or_default()
}

#[tokio::test]
async fn the_dns_tools_follow_the_dns_permissions() {
    let state = server();
    assert_eq!(listed(&state, &member(&["dns:read"])).await, READS);
    assert_eq!(
        listed(
            &state,
            &member(&["dns:read", "dns:create", "dns:update", "dns:delete"])
        )
        .await,
        ALL
    );
    assert_eq!(listed(&state, &member(&["*"])).await, ALL);
    let editor = listed(&state, &member(&["dns:read", "dns:update"])).await;
    assert_eq!(editor, [READS.as_slice(), &["update_dns_record"]].concat());
    // The domain's permissions are not the records'.
    let domains = member(&[
        "domains:read",
        "domains:create",
        "domains:update",
        "domains:delete",
    ]);
    assert_eq!(listed(&state, &domains).await, Vec::<String>::new());
    let result = call(
        &state,
        &domains,
        "create_dns_record",
        &json!({ "domainId": "dom_1", "zoneId": "zone_1", "type": "A", "name": "www", "value": "192.0.2.1" }),
    )
    .await;
    assert_eq!(result["isError"], true);
    assert_eq!(
        text(&result),
        "MCP error -32602: Tool create_dns_record not found"
    );
}

#[tokio::test]
async fn the_dns_tools_check_their_arguments() {
    let state = server();
    let session = member(&["*"]);
    for (name, arguments) in [
        (
            "create_dns_record",
            json!({ "domainId": "dom_1", "zoneId": "zone_1", "type": "SPF", "name": "www", "value": "x" }),
        ),
        (
            "create_dns_record",
            json!({ "domainId": "dom_1", "zoneId": "zone_1", "type": "A", "name": "www" }),
        ),
        (
            "create_dns_record",
            json!({ "domainId": "dom_1", "zoneId": "zone_1", "type": "A", "name": "www", "value": "192.0.2.1", "ttl": 0 }),
        ),
        (
            "update_dns_record",
            json!({ "domainId": "dom_1", "zoneId": "zone_1", "type": "A", "name": "www", "value": "192.0.2.1" }),
        ),
        ("search_dns_records", json!({ "domainId": "dom_1" })),
        (
            "search_dns_records",
            json!({ "domainId": "dom_1", "zoneId": "zone_1", "limit": 500 }),
        ),
    ] {
        let result = call(&state, &session, name, &arguments).await;
        assert_eq!(result["isError"], true, "{name} {arguments}");
        assert!(
            text(&result).starts_with(&format!(
                "MCP error -32602: Input validation error: Invalid arguments for tool {name}"
            )),
            "{name}: {result}"
        );
    }
}

#[test]
fn every_dns_tool_calls_a_dns_route() {
    let catalog = crate::catalog::catalog();
    for name in ALL {
        let tool = catalog.tool(name).expect(name);
        assert!(
            tool.path.starts_with("/v1/domains/:domainId/zones"),
            "{name}"
        );
        assert!(
            catalog.api_route(&tool.method, &tool.path.replace(':', "x")),
            "{name}: {} {}",
            tool.method,
            tool.path
        );
        let pinned = weldsuite_external_api::route_permission(&tool.method, Some(&tool.path));
        assert_eq!(pinned, Some(tool.scope.as_str()), "{name}");
    }
}
