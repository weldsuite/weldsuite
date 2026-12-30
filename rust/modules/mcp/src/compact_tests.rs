//! Compact mode end to end, through `rpc::handle`, over the public API with
//! only WeldHost mounted (the DNS tools, [`crate::dns_tests`]). The calls
//! stop at argument checks or the read-only rule, before any database.

use http::request::Parts;
use serde_json::{Value, json};
use weldsuite_db::{Tenant, WorkspaceRestrictions};

use crate::call::{Shape, call_named};
use crate::dns_tests::{lazy_pool, member, server};
use crate::{McpSession, McpState, rpc};

/// A request to `path`, for the workspace the harness serves.
fn parts_at(path: &str) -> Parts {
    let (mut parts, ()) = http::Request::builder()
        .uri(path)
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

async fn send(
    state: &McpState,
    session: &McpSession,
    path: &str,
    method: &str,
    params: Value,
) -> Value {
    let message = json!({ "jsonrpc": "2.0", "id": 1, "method": method, "params": params });
    rpc::handle(state, session, &parts_at(path), &message).await["result"].clone()
}

async fn call(state: &McpState, session: &McpSession, name: &str, arguments: Value) -> Value {
    send(
        state,
        session,
        "/mcp",
        "tools/call",
        json!({ "name": name, "arguments": arguments }),
    )
    .await
}

fn names(list: &Value) -> Vec<String> {
    list["tools"]
        .as_array()
        .expect("tools")
        .iter()
        .filter_map(|tool| tool["name"].as_str())
        .map(str::to_owned)
        .collect()
}

fn text(result: &Value) -> &str {
    result["content"][0]["text"].as_str().unwrap_or_default()
}

#[tokio::test]
async fn mcp_lists_four_tools_and_mcp_full_every_tool() {
    let state = server();
    let session = member(&["*"]);
    for path in ["/mcp", "/mcp/w/acme"] {
        let list = send(&state, &session, path, "tools/list", json!({})).await;
        assert_eq!(
            names(&list),
            [
                "search_tools",
                "call_read_tool",
                "call_write_tool",
                "run_code"
            ],
            "{path}"
        );
    }
    for path in ["/mcp/full", "/mcp/w/acme/full"] {
        let list = send(&state, &session, path, "tools/list", json!({})).await;
        let listed = names(&list);
        assert!(
            listed.contains(&"create_dns_record".to_owned()),
            "{path}: {listed:?}"
        );
        assert!(!listed.contains(&"search_tools".to_owned()), "{path}");
    }
    let compact = send(&state, &session, "/mcp", "initialize", json!({})).await;
    let full = send(&state, &session, "/mcp/full", "initialize", json!({})).await;
    let instructions = compact["instructions"].as_str().unwrap_or_default();
    assert!(instructions.contains("search_tools"), "{instructions}");
    assert!(
        !full["instructions"]
            .as_str()
            .unwrap_or_default()
            .contains("search_tools")
    );
}

/// `ChatGPT`'s plugin review wants every operation listed as its own tool.
#[tokio::test]
async fn openai_gets_every_tool_at_mcp_too() {
    let state = server();
    let session = member(&["*"]);
    let mut parts = parts_at("/mcp");
    parts.headers.insert(
        http::header::USER_AGENT,
        http::HeaderValue::from_static("openai-mcp/1.0.0"),
    );
    let ask = |method: &str| json!({ "jsonrpc": "2.0", "id": 1, "method": method });
    let list = rpc::handle(&state, &session, &parts, &ask("tools/list")).await;
    let full = send(&state, &session, "/mcp/full", "tools/list", json!({})).await;
    assert_eq!(list["result"], full);
    assert!(!names(&full).contains(&"call_write_tool".to_owned()));
    let hello = rpc::handle(&state, &session, &parts, &ask("initialize")).await;
    let instructions = hello["result"]["instructions"].as_str().unwrap_or_default();
    assert!(!instructions.is_empty() && !instructions.contains("search_tools"));
}

#[tokio::test]
async fn search_tools_finds_only_what_the_member_may_use() {
    let state = server();
    let reader = member(&["dns:read"]);
    let result = call(
        &state,
        &reader,
        "search_tools",
        json!({ "query": "dns records" }),
    )
    .await;
    let found = text(&result);
    assert!(found.contains("\"name\":\"search_dns_records\""), "{found}");
    assert!(found.contains("\"access\":\"read\""), "{found}");
    assert!(!found.contains("create_dns_record"), "{found}");

    let named = call(
        &state,
        &reader,
        "search_tools",
        json!({ "names": ["get_dns_record", "create_dns_record"] }),
    )
    .await;
    assert!(text(&named).contains("\"name\":\"get_dns_record\""));
    assert!(
        text(&named).contains("No tool is named create_dns_record"),
        "{named}"
    );

    let empty = call(&state, &reader, "search_tools", json!({})).await;
    assert_eq!(empty["isError"], true);
}

#[tokio::test]
async fn call_read_tool_only_reads_and_call_write_tool_calls_the_tool() {
    let state = server();
    let session = member(&["*"]);
    let record = json!({ "domainId": "dom_1", "zoneId": "zone_1", "type": "A", "name": "www" });

    let refused = call(
        &state,
        &session,
        "call_read_tool",
        json!({ "name": "create_dns_record", "arguments": record }),
    )
    .await;
    assert_eq!(refused["isError"], true);
    assert!(
        text(&refused).contains("changes data, so call it with call_write_tool"),
        "{refused}"
    );

    // Both reach the tool: its own argument check answers.
    let read = call(
        &state,
        &session,
        "call_read_tool",
        json!({ "name": "search_dns_records", "arguments": { "domainId": "dom_1" } }),
    )
    .await;
    let written = call(
        &state,
        &session,
        "call_write_tool",
        json!({ "name": "create_dns_record", "arguments": record }),
    )
    .await;
    for (name, result) in [("search_dns_records", read), ("create_dns_record", written)] {
        assert!(
            text(&result).starts_with(&format!(
                "MCP error -32602: Input validation error: Invalid arguments for tool {name}"
            )),
            "{result}"
        );
    }

    let unknown = call(
        &state,
        &member(&["dns:read"]),
        "call_write_tool",
        json!({ "name": "delete_dns_record", "arguments": {} }),
    )
    .await;
    assert!(
        text(&unknown).contains("No tool is named delete_dns_record"),
        "{unknown}"
    );
}

#[tokio::test]
async fn run_code_calls_read_tools_and_refuses_the_rest() {
    let state = server();
    let session = member(&["*"]);
    let code = r"
        const found = await weld.search('dns zones', 3);
        const outcomes = [];
        for (const [name, args] of [
          ['create_dns_record', { domainId: 'dom_1', zoneId: 'zone_1', type: 'A', name: 'www', value: '192.0.2.1' }],
          ['search_dns_records', { domainId: 'dom_1' }],
          ['run_code', { code: '1' }],
        ]) {
          try { await weld.call(name, args); outcomes.push('called'); }
          catch (error) { outcomes.push(error.message.slice(0, 60)); }
        }
        console.log('done');
        return { found: found.map((tool) => tool.name), outcomes };
    ";
    let result = call(&state, &session, "run_code", json!({ "code": code })).await;
    assert!(result.get("isError").is_none(), "{result}");
    let answer = text(&result);
    let (json_text, logs) = answer.split_once("\n\nConsole:\n").expect("logs");
    assert_eq!(logs, "done");
    let value: Value = serde_json::from_str(json_text).expect("json");
    assert_eq!(value["found"][0], "search_dns_zones", "{value}");
    assert_eq!(
        value["outcomes"],
        json!([
            "create_dns_record changes data, and run_code only reads. Cal",
            "MCP error -32602: Input validation error: Invalid arguments ",
            "run_code isn't callable from run_code: call tools by their o",
        ])
    );

    let failed = call(
        &state,
        &session,
        "run_code",
        json!({ "code": "throw new Error('no')" }),
    )
    .await;
    assert_eq!(failed["isError"], true);
    assert_eq!(text(&failed), "The code failed: Error: no");
}

#[tokio::test]
async fn a_call_that_may_only_read_is_refused_a_write_where_it_is_dispatched() {
    let state = server();
    let session = member(&["*"]);
    let record = json!({ "domainId": "dom_1", "zoneId": "zone_1", "type": "A", "name": "www", "value": "192.0.2.1" });
    let refused = call_named(
        &state,
        &session,
        &parts_at("/mcp"),
        "create_dns_record",
        &record,
        Shape::Data,
        true,
    )
    .await;
    assert_eq!(refused["isError"], true);
    assert_eq!(
        text(&refused),
        "create_dns_record changes data, so it can't be called here: only tools that read can."
    );
}
