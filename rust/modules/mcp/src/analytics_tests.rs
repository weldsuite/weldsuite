//! The analytics tools (ADR EVT-023, phase 8 of
//! `weldsuite-documentation/plans/app-analytics.md`): offered to a member who
//! reads some app's analytics, run on the public API's `/v1/analytics` as
//! the member, and refused for an app whose analytics the member can't read.
//! The numbers themselves are each app's catalogue's to test; these calls
//! read no database.

use std::collections::BTreeSet;
use std::sync::Arc;

use http::request::Parts;
use serde_json::{Value, json};
use weldsuite_db::{Keyring, Tenant, WorkspaceConfig, WorkspaceRestrictions, Workspaces};
use weldsuite_events::{EntityEventPublisher, TaskTracker};
use weldsuite_external_api::{ExternalApiState, MailBindings};
use weldsuite_insights_domain::App;

use crate::{McpSession, McpState, rpc};

const TOOLS: [&str; 2] = ["list_analytics_metrics", "get_analytics_metric"];

fn lazy_pool() -> weldsuite_db::PgPool {
    sqlx::postgres::PgPoolOptions::new()
        .connect_lazy("postgres://mcp:unused@127.0.0.1:1/unused")
        .expect("a lazy pool")
}

/// The MCP server over the public API with only the core routes mounted,
/// `/v1/analytics` among them.
fn server() -> McpState {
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
    let v1 = weldsuite_external_api::router::<()>(external, &|module| module == "core");
    McpState::new(v1, lazy_pool(), workspaces, None, None, Arc::default())
}

fn member(permissions: &[&str]) -> McpSession {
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

/// The request the tool calls come with: the member's tenant database.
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

async fn listed(state: &McpState, session: &McpSession) -> Vec<String> {
    let message = json!({ "jsonrpc": "2.0", "id": 1, "method": "tools/list" });
    let answer = rpc::handle(state, session, &parts(), &message).await;
    answer["result"]["tools"]
        .as_array()
        .expect("tools")
        .iter()
        .filter_map(|tool| tool["name"].as_str())
        .filter(|name| TOOLS.contains(name))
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
async fn the_tools_are_offered_to_a_member_who_reads_some_apps_analytics() {
    let state = server();
    for permissions in [
        &["weldcrm:analytics:read"][..],
        &["weldstash:analytics:read"],
        &["*"],
    ] {
        assert_eq!(
            listed(&state, &member(permissions)).await,
            TOOLS,
            "{permissions:?}"
        );
    }
    assert_eq!(
        listed(&state, &member(&["leads:read"])).await,
        Vec::<String>::new()
    );
    for name in TOOLS {
        let tool = crate::catalog::catalog().tool(name).expect("listed");
        assert_eq!(tool.scope, "analytics:read", "{name}");
        assert_eq!(tool.method, http::Method::GET, "{name}");
        assert_eq!(
            tool.definition["annotations"]["readOnlyHint"], true,
            "{name}"
        );
    }
}

#[tokio::test]
async fn the_catalogue_lists_only_the_apps_the_member_reads() {
    let state = server();
    let session = member(&["weldcrm:analytics:read", "weldsign:analytics:read"]);
    let result = call(&state, &session, "list_analytics_metrics", &json!({})).await;
    assert_eq!(result.get("isError"), None, "{result}");
    let answer = text(&result);
    assert!(answer.contains("crm.won_value"), "{answer}");
    assert!(answer.contains("sign."), "{answer}");
    assert!(!answer.contains("mail.received"), "{answer}");
    assert!(!answer.contains("stash."), "{answer}");

    let one = call(
        &state,
        &session,
        "list_analytics_metrics",
        &json!({ "app": "weldsign" }),
    )
    .await;
    assert_eq!(one.get("isError"), None, "{one}");
    assert!(!text(&one).contains("crm.won_value"), "{one}");

    let refused = call(
        &state,
        &session,
        "list_analytics_metrics",
        &json!({ "app": "weldmail" }),
    )
    .await;
    assert_eq!(refused["isError"], true, "{refused}");
    assert!(
        text(&refused).contains("Missing required permission for: weldmail:analytics:read"),
        "{refused}"
    );
}

#[tokio::test]
async fn a_metric_needs_its_apps_analytics_permission() {
    let state = server();
    let session = member(&["weldcrm:analytics:read"]);
    let refused = call(
        &state,
        &session,
        "get_analytics_metric",
        &json!({ "metric": "stash.units_in", "range": "last_7_days" }),
    )
    .await;
    assert_eq!(refused["isError"], true, "{refused}");
    assert!(
        text(&refused).contains("Missing required permission for: weldstash:analytics:read"),
        "{refused}"
    );

    let unknown = call(
        &state,
        &session,
        "get_analytics_metric",
        &json!({ "metric": "panel.visits" }),
    )
    .await;
    assert_eq!(unknown["isError"], true, "{unknown}");
    assert!(text(&unknown).contains("panel.visits"), "{unknown}");

    let missing = call(&state, &session, "get_analytics_metric", &json!({})).await;
    assert!(
        text(&missing).starts_with(
            "MCP error -32602: Input validation error: Invalid arguments for tool get_analytics_metric"
        ),
        "{missing}"
    );
}

/// `get_analytics_metric` passes a metric's filters as arguments of their
/// own (an object can't go into a query string), so every filter a
/// catalogue takes is one of its arguments.
#[test]
fn every_catalogue_filter_is_an_argument_of_get_analytics_metric() {
    let tool = crate::catalog::catalog()
        .tool("get_analytics_metric")
        .expect("listed");
    let arguments: BTreeSet<&str> = tool.definition["inputSchema"]["properties"]
        .as_object()
        .expect("properties")
        .keys()
        .map(String::as_str)
        .collect();
    for app in App::ALL {
        for metric in app.catalogue().as_array().expect("metrics") {
            for filter in metric["filters"].as_array().expect("filters") {
                let filter = filter.as_str().expect("a name");
                assert!(
                    arguments.contains(filter),
                    "{} takes {filter}, which get_analytics_metric does not",
                    metric["id"]
                );
                assert!(
                    !["metric", "range", "compare", "groupBy", "limit"].contains(&filter),
                    "{} names a filter like a parameter",
                    metric["id"]
                );
            }
        }
    }
}
