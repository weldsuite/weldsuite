//! The `weldpanel_*` tools (ADR PANEL-013), in process end to end: listed for
//! a member who reads WeldPanel reports, their arguments checked, and each
//! call run on the public API's `/v1/panel` as the member, which hands it to
//! WeldPanel's read API (faked here; `weldsuite-panel` tests what it does).

use std::collections::BTreeSet;
use std::sync::{Arc, Mutex};

use axum::Router;
use axum::body::to_bytes;
use axum::extract::{Request, State};
use axum::response::{IntoResponse, Response};
use http::StatusCode;
use http::request::Parts;
use serde_json::{Value, json};
use weldsuite_db::{Keyring, Tenant, WorkspaceConfig, WorkspaceRestrictions, Workspaces};
use weldsuite_events::{EntityEventPublisher, TaskTracker};
use weldsuite_external_api::{ExternalApiState, MailBindings};

use crate::{McpSession, McpState, rpc};

/// One call WeldPanel's read API took: method, path, query pairs, the
/// person it acted for, and the body.
#[derive(Debug, Clone)]
struct Call {
    method: String,
    path: String,
    query: BTreeSet<(String, String)>,
    person: Option<String>,
    body: String,
}

#[derive(Clone, Default)]
struct FakePanel {
    calls: Arc<Mutex<Vec<Call>>>,
}

impl FakePanel {
    fn calls(&self) -> Vec<Call> {
        self.calls.lock().expect("calls").clone()
    }
}

async fn answer(State(panel): State<FakePanel>, request: Request) -> Response {
    let (parts, body) = request.into_parts();
    let body = to_bytes(body, usize::MAX).await.expect("body");
    panel.calls.lock().expect("calls").push(Call {
        method: parts.method.to_string(),
        path: parts.uri.path().to_owned(),
        query: form_urlencoded::parse(parts.uri.query().unwrap_or_default().as_bytes())
            .map(|(key, value)| (key.into_owned(), value.into_owned()))
            .collect(),
        person: parts
            .headers
            .get("x-weld-user")
            .and_then(|value| value.to_str().ok())
            .map(str::to_owned),
        body: String::from_utf8_lossy(&body).into_owned(),
    });
    let body = json!({ "data": { "id": "pnr_1", "name": "Signups" } });
    (StatusCode::OK, body.to_string()).into_response()
}

fn lazy_pool() -> weldsuite_db::PgPool {
    sqlx::postgres::PgPoolOptions::new()
        .connect_lazy("postgres://mcp:unused@127.0.0.1:1/unused")
        .expect("a lazy pool")
}

/// The MCP server over the public API with only WeldPanel mounted, its read
/// API faked.
fn server(panel: &FakePanel) -> McpState {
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
        panel: Some(Router::new().fallback(answer).with_state(panel.clone())),
        record_chats: None,
        agent_bridge: None,
        collab: None,
        http: None,
    };
    let v1 = weldsuite_external_api::router::<()>(external, &|module| module == "panel");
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

const ALL_READS: &[&str] = &[
    "panel_projects:read",
    "panel_reports:read",
    "panel_people:read",
];

const TOOLS: [&str; 13] = [
    "weldpanel_list_projects",
    "weldpanel_query",
    "weldpanel_list_reports",
    "weldpanel_get_report",
    "weldpanel_get_report_results",
    "weldpanel_list_dashboards",
    "weldpanel_get_dashboard",
    "weldpanel_list_cohorts",
    "weldpanel_list_events",
    "weldpanel_search_people",
    "weldpanel_get_person",
    "weldpanel_list_groups",
    "weldpanel_get_group",
];

async fn listed(state: &McpState, session: &McpSession) -> Vec<String> {
    let message = json!({ "jsonrpc": "2.0", "id": 1, "method": "tools/list" });
    let answer = rpc::handle(state, session, &parts(), &message).await;
    answer["result"]["tools"]
        .as_array()
        .expect("tools")
        .iter()
        .filter_map(|tool| tool["name"].as_str())
        .filter(|name| name.starts_with("weldpanel_"))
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

fn pairs(pairs: &[(&str, &str)]) -> BTreeSet<(String, String)> {
    pairs
        .iter()
        .map(|(key, value)| ((*key).to_owned(), (*value).to_owned()))
        .collect()
}

#[tokio::test]
async fn the_tools_are_offered_to_a_member_who_reads_weldpanel_reports() {
    let panel = FakePanel::default();
    let state = server(&panel);
    assert_eq!(
        listed(&state, &member(&["panel_reports:read"])).await,
        TOOLS
    );
    assert_eq!(listed(&state, &member(&["*"])).await, TOOLS);
    for others in [["panel_people:read"], ["leads:read"]] {
        assert_eq!(listed(&state, &member(&others)).await, Vec::<String>::new());
    }
    for tool in crate::catalog::catalog()
        .tools
        .iter()
        .filter(|tool| tool.name.starts_with("weldpanel_"))
    {
        assert_eq!(tool.scope, "panel:read", "{}", tool.name);
        // Every one only reads; the query is a POST, annotated as one.
        assert_eq!(
            tool.definition["annotations"]["readOnlyHint"],
            tool.method == http::Method::GET,
            "{}",
            tool.name
        );
        assert_eq!(
            tool.definition["annotations"]["destructiveHint"], false,
            "{}",
            tool.name
        );
    }
}

/// A tool call, and the call WeldPanel's read API should get from it.
struct Case {
    tool: &'static str,
    arguments: Value,
    method: &'static str,
    path: &'static str,
    query: BTreeSet<(String, String)>,
}

fn case(
    tool: &'static str,
    arguments: Value,
    method: &'static str,
    path: &'static str,
    query: &[(&str, &str)],
) -> Case {
    Case {
        tool,
        arguments,
        method,
        path,
        query: pairs(query),
    }
}

/// Every tool once; the query posts `spec`.
fn cases(spec: &Value) -> Vec<Case> {
    let project = [("projectId", "pnp_a")];
    vec![
        case(
            "weldpanel_list_projects",
            json!({}),
            "GET",
            "/ws_test/projects",
            &[],
        ),
        case(
            "weldpanel_query",
            json!({ "spec": spec }),
            "POST",
            "/ws_test/query",
            &[],
        ),
        case(
            "weldpanel_list_reports",
            json!({ "projectId": "pnp_a", "kind": "trends", "scope": "mine" }),
            "GET",
            "/ws_test/reports",
            &[
                ("projectId", "pnp_a"),
                ("kind", "trends"),
                ("scope", "mine"),
            ],
        ),
        case(
            "weldpanel_get_report",
            json!({ "id": "pnr_1" }),
            "GET",
            "/ws_test/reports/pnr_1",
            &[],
        ),
        case(
            "weldpanel_get_report_results",
            json!({ "id": "pnr_1", "preset": "7d" }),
            "GET",
            "/ws_test/reports/pnr_1/results",
            &[("preset", "7d")],
        ),
        case(
            "weldpanel_list_dashboards",
            json!({ "projectId": "pnp_a" }),
            "GET",
            "/ws_test/dashboards",
            &project,
        ),
        case(
            "weldpanel_get_dashboard",
            json!({ "id": "pnd_1" }),
            "GET",
            "/ws_test/dashboards/pnd_1",
            &[],
        ),
        case(
            "weldpanel_list_cohorts",
            json!({ "projectId": "pnp_a" }),
            "GET",
            "/ws_test/cohorts",
            &project,
        ),
        case(
            "weldpanel_list_events",
            json!({ "projectId": "pnp_a" }),
            "GET",
            "/ws_test/lexicon",
            &project,
        ),
        case(
            "weldpanel_search_people",
            json!({ "projectId": "pnp_a", "search": "ann", "limit": 10 }),
            "GET",
            "/ws_test/people",
            &[("projectId", "pnp_a"), ("search", "ann"), ("limit", "10")],
        ),
        case(
            "weldpanel_get_person",
            json!({ "distinctId": "user/1", "projectId": "pnp_a" }),
            "GET",
            "/ws_test/people/user%2F1",
            &project,
        ),
        case(
            "weldpanel_list_groups",
            json!({ "projectId": "pnp_a", "type": "company" }),
            "GET",
            "/ws_test/groups",
            &[("projectId", "pnp_a"), ("type", "company")],
        ),
        case(
            "weldpanel_get_group",
            json!({ "type": "company", "key": "acme inc", "projectId": "pnp_a" }),
            "GET",
            "/ws_test/groups/company/acme%20inc",
            &project,
        ),
    ]
}

#[tokio::test]
async fn each_tool_runs_its_v1_panel_route_as_the_member() {
    let panel = FakePanel::default();
    let state = server(&panel);
    let session = member(ALL_READS);
    let spec =
        json!({ "kind": "trends", "projectId": "pnp_a", "series": [{ "event": "$pageview" }] });
    let cases = cases(&spec);
    assert_eq!(
        cases.iter().map(|case| case.tool).collect::<Vec<_>>(),
        TOOLS
    );
    for case in &cases {
        let name = case.tool;
        let result = call(&state, &session, name, &case.arguments).await;
        assert_eq!(result.get("isError"), None, "{name}: {result}");
        assert!(text(&result).contains("Signups"), "{name}: {result}");
    }
    let calls = panel.calls();
    assert_eq!(calls.len(), cases.len());
    for (call, case) in calls.iter().zip(&cases) {
        let name = case.tool;
        assert_eq!(call.method, case.method, "{name}");
        assert_eq!(call.path, case.path, "{name}");
        assert_eq!(call.query, case.query, "{name}");
        assert_eq!(call.person.as_deref(), Some("user_member"), "{name}");
    }
    // The query's `{ spec }` arguments reach WeldPanel as the spec itself.
    let posted: Value = serde_json::from_str(&calls[1].body).expect("JSON");
    assert_eq!(posted, spec);
}

#[tokio::test]
async fn a_tool_needs_the_members_own_weldpanel_permission() {
    let panel = FakePanel::default();
    let state = server(&panel);
    let reports_only = member(&["panel_reports:read"]);
    for (name, arguments, permission) in [
        ("weldpanel_list_projects", json!({}), "panel_projects:read"),
        (
            "weldpanel_search_people",
            json!({ "projectId": "pnp_a" }),
            "panel_people:read",
        ),
        (
            "weldpanel_get_group",
            json!({ "type": "company", "key": "acme", "projectId": "pnp_a" }),
            "panel_people:read",
        ),
    ] {
        let result = call(&state, &reports_only, name, &arguments).await;
        assert_eq!(result["isError"], true, "{name}: {result}");
        assert!(
            text(&result).contains(&format!("Missing required permission for: {permission}")),
            "{name}: {result}"
        );
    }
    // A member who can't read reports doesn't get the tools at all.
    let result = call(
        &state,
        &member(&["panel_people:read"]),
        "weldpanel_list_reports",
        &json!({}),
    )
    .await;
    assert_eq!(
        text(&result),
        "MCP error -32602: Tool weldpanel_list_reports not found"
    );
    assert!(panel.calls().is_empty());
}

#[tokio::test]
async fn arguments_are_checked_before_anything_runs() {
    let panel = FakePanel::default();
    let state = server(&panel);
    let session = member(ALL_READS);
    for (name, arguments) in [
        ("weldpanel_query", json!({})),
        ("weldpanel_query", json!({ "spec": "trends" })),
        (
            "weldpanel_get_report_results",
            json!({ "id": "pnr_1", "preset": "1y" }),
        ),
        ("weldpanel_list_cohorts", json!({})),
        (
            "weldpanel_search_people",
            json!({ "projectId": "pnp_a", "limit": 500 }),
        ),
        (
            "weldpanel_get_group",
            json!({ "type": "company", "projectId": "pnp_a" }),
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
    assert!(panel.calls().is_empty());
}

#[test]
fn every_tool_has_an_argument_shape_matching_its_listed_schema() {
    use weldsuite_external_api::zod::Z;
    for tool in &crate::catalog::catalog().tools {
        let Some(Z::Obj(fields, _)) = crate::args_gen::args(&tool.name) else {
            panic!("{}: no argument shape", tool.name);
        };
        let shape: BTreeSet<&str> = fields.iter().map(|(name, _)| *name).collect();
        let listed: BTreeSet<&str> = tool.definition["inputSchema"]["properties"]
            .as_object()
            .map(|properties| properties.keys().map(String::as_str).collect())
            .unwrap_or_default();
        assert_eq!(shape, listed, "{}", tool.name);
        for (placeholder, field) in &tool.path_params {
            assert!(
                tool.path.contains(&format!(":{placeholder}")),
                "{}",
                tool.name
            );
            assert!(shape.contains(field.as_str()), "{}: {field}", tool.name);
        }
    }
}
