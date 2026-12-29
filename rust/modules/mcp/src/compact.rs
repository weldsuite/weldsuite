//! Compact mode (ADR API-020): `/mcp` lists four tools instead of every
//! tool the member may use, which runs to hundreds and fills an assistant's
//! context before the conversation starts.
//!
//! - `search_tools` finds tools for a task, with their input schemas
//!   ([`crate::discovery`]).
//! - `call_read_tool` calls a tool that only reads; `call_write_tool` one
//!   that changes data. Two tools, not one, so a client can let reads
//!   through and ask before writes, from their annotations, as it would for
//!   the tools themselves.
//! - `run_code` runs JavaScript that calls read tools and returns a small
//!   result ([`crate::code`]).
//!
//! `/mcp/full` (and `/mcp/w/<workspace>/full`) lists every tool, for clients
//! that search tools themselves. `tools/call` takes any tool's own name on
//! either endpoint, and these four on both.

use http::request::Parts;
use serde_json::{Map, Value, json};

use crate::call::{Shape, call_named, tool_error, tool_result};
use crate::discovery::{self, DEFAULT_LIMIT, MAX_LIMIT};
use crate::{McpSession, McpState, code};

pub(crate) const SEARCH_TOOLS: &str = "search_tools";
pub(crate) const CALL_READ_TOOL: &str = "call_read_tool";
pub(crate) const CALL_WRITE_TOOL: &str = "call_write_tool";
pub(crate) const RUN_CODE: &str = "run_code";

/// What compact mode adds to the server's instructions.
pub(crate) const INSTRUCTIONS: &str = "\n\nFinding and calling tools:\n\n\
- This connection lists a few tools rather than hundreds. Find the tool for a\n  \
task with search_tools, which gives each tool's input schema, then call it with\n  \
call_read_tool when it only reads and call_write_tool when it changes data.\n\
- To combine several reads, or to read a lot and report a little (counts,\n  \
totals, matches across records), use run_code: one call instead of many, and\n  \
only its result comes back.";

/// `call_write_tool` calls any write tool, so it carries the strongest hints
/// among them: it can delete, and it can send or publish outside the
/// workspace (a reply to a customer, a campaign launch, a public file).
fn annotations(title: &str, read_only: bool) -> Value {
    json!({
        "title": title,
        "readOnlyHint": read_only,
        "destructiveHint": !read_only,
        "idempotentHint": read_only,
        "openWorldHint": !read_only,
    })
}

/// The four tools, as `tools/list` gives them in compact mode.
pub(crate) fn definitions() -> Vec<Value> {
    vec![
        search_tools(),
        call_read_tool(),
        call_write_tool(),
        run_code(),
    ]
}

fn search_tools() -> Value {
    let title = "Find WeldSuite tools";
    json!({
        "name": SEARCH_TOOLS,
        "title": title,
        "description": "Find the WeldSuite tools for a task, with each tool's input schema and whether it reads or writes. WeldSuite has hundreds of tools (CRM, helpdesk, mail, projects, chat, calendar, files, domains, social, analytics and the workspace's own apps); only those the user's role may use are searched. Describe the task in a few words (\"open deals for a company\", \"tickets waiting on us\"), or give exact tool names. Then call a read tool with call_read_tool, a tool that changes data with call_write_tool, or combine reads in run_code.",
        "inputSchema": {
            "type": "object",
            "properties": {
                "query": {
                    "type": "string",
                    "description": "What you want to do, in a few words.",
                },
                "names": {
                    "type": "array",
                    "items": { "type": "string" },
                    "description": "Exact tool names, for their schemas.",
                },
                "limit": {
                    "type": "integer",
                    "minimum": 1,
                    "maximum": MAX_LIMIT,
                    "default": DEFAULT_LIMIT,
                    "description": "How many tools to give for the query.",
                },
            },
        },
        "annotations": annotations(title, true),
    })
}

fn call_schema(what: &str) -> Value {
    json!({
        "type": "object",
        "properties": {
            "name": {
                "type": "string",
                "description": format!("The tool's name, as search_tools gives it ({what})."),
            },
            "arguments": {
                "type": "object",
                "description": "The tool's arguments, as its input schema describes.",
            },
        },
        "required": ["name"],
    })
}

fn call_read_tool() -> Value {
    let title = "Read from WeldSuite";
    json!({
        "name": CALL_READ_TOOL,
        "title": title,
        "description": "Call a WeldSuite tool that only reads, such as search_leads or get_ticket: one search_tools marks \"read\". Tools that change data are refused here; call those with call_write_tool.",
        "inputSchema": call_schema("access \"read\""),
        "annotations": annotations(title, true),
    })
}

fn call_write_tool() -> Value {
    let title = "Change data in WeldSuite";
    json!({
        "name": CALL_WRITE_TOOL,
        "title": title,
        "description": "Call a WeldSuite tool that creates, updates or deletes something: one search_tools marks \"write\". Confirm with the user first unless they asked for this change.",
        "inputSchema": call_schema("access \"write\""),
        "annotations": annotations(title, false),
    })
}

fn run_code() -> Value {
    let title = "Run code over WeldSuite data";
    json!({
        "name": RUN_CODE,
        "title": title,
        "description": code::DESCRIPTION,
        "inputSchema": {
            "type": "object",
            "properties": {
                "code": {
                    "type": "string",
                    "description": "JavaScript: the body of an async function, or an async arrow function. Return a JSON value.",
                },
            },
            "required": ["code"],
        },
        "annotations": annotations(title, true),
    })
}

/// `tools/call` for one of the four, or `None` for any other name.
pub(crate) async fn call(
    state: &McpState,
    session: &McpSession,
    parts: &Parts,
    name: &str,
    arguments: &Value,
) -> Option<Value> {
    let empty = Map::new();
    let args = arguments.as_object().unwrap_or(&empty);
    let result = match name {
        SEARCH_TOOLS => search(state, session, parts, args).await,
        CALL_READ_TOOL => call_tool(state, session, parts, args, true).await,
        CALL_WRITE_TOOL => call_tool(state, session, parts, args, false).await,
        RUN_CODE => code::run(state, session, parts, args).await,
        _ => return None,
    };
    Some(result)
}

async fn search(
    state: &McpState,
    session: &McpSession,
    parts: &Parts,
    args: &Map<String, Value>,
) -> Value {
    let request = discovery::Request::from_arguments(args);
    if request.query.trim().is_empty() && request.names.is_empty() {
        return tool_error("Say what you want to do in query, or give exact tool names in names.");
    }
    let entries = discovery::available(state, session, parts).await;
    let (found, missing) = request.answer(&entries);
    let mut text = if found.is_empty() {
        format!(
            "No tool fits \"{}\" among the {} this user can use. Try other words: the record's kind (lead, ticket, invoice, task) and what to do with it (search, get, create, update, delete).",
            request.query.trim(),
            entries.len()
        )
    } else {
        format!(
            "{} of the {} tools this user can use. Call \"read\" tools with call_read_tool and \"write\" tools with call_write_tool, with arguments as inputSchema describes.\n",
            found.len(),
            entries.len()
        )
    };
    for entry in &found {
        text.push('\n');
        text.push_str(&entry.summary().to_string());
    }
    if !missing.is_empty() {
        text.push_str("\n\nNo tool is named ");
        text.push_str(&missing.join(", "));
        text.push_str(", or this user may not use it.");
    }
    tool_result(&text)
}

/// `call_read_tool` (`read_only`) and `call_write_tool`.
async fn call_tool(
    state: &McpState,
    session: &McpSession,
    parts: &Parts,
    args: &Map<String, Value>,
    read_only: bool,
) -> Value {
    let Some(name) = args.get("name").and_then(Value::as_str) else {
        return tool_error("Give the tool's name, as search_tools gives it.");
    };
    if [SEARCH_TOOLS, CALL_READ_TOOL, CALL_WRITE_TOOL, RUN_CODE].contains(&name) {
        return tool_error(&format!("Call {name} directly."));
    }
    let Some(entry) = discovery::find(state, session, parts, name).await else {
        return tool_error(&format!(
            "No tool is named {name}, or this user may not use it. Find tools with search_tools."
        ));
    };
    if read_only && !entry.read_only() {
        return tool_error(&format!(
            "{name} changes data, so call it with call_write_tool (after confirming with the user, unless they asked for this change)."
        ));
    }
    let empty = Value::Object(Map::new());
    let arguments = args.get("arguments").unwrap_or(&empty);
    call_named(
        state,
        session,
        parts,
        name,
        arguments,
        Shape::Presented,
        read_only,
    )
    .await
}
