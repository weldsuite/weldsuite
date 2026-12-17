//! The default WeldAgent's own lookups, beside the platform tools it shares
//! with workspace agents (ADR AGENT-018):
//!
//! - `find_workspace_tools` and `read_workspace`: every read tool of the
//!   workspace's MCP server, for the person chatting, with their own
//!   permissions ([`crate::tools::workspace`]). Offered when the server
//!   installed them.
//! - `search_help` and `read_help_page`: the help center's guides
//!   ([`super::help`]). Always offered; they read nothing of the workspace.
//!
//! None of them is a platform tool: workspace agents don't get them and the
//! builder doesn't list them.

use std::sync::LazyLock;

use serde_json::{Map, Value, json};

use super::help;
use crate::tools::ToolSpec;
use crate::tools::workspace::{WorkspaceMember, workspace_reads};

pub(super) const FIND_TOOLS: &str = "workspace.find_tools";
pub(super) const READ_WORKSPACE: &str = "workspace.read";
pub(super) const SEARCH_HELP: &str = "help.search";
pub(super) const READ_HELP: &str = "help.read";

/// How many tools `find_workspace_tools` gives when the model doesn't say,
/// and the most.
const DEFAULT_FOUND: usize = 6;
const MAX_FOUND: usize = 10;

static HELP_TOOLS: LazyLock<[ToolSpec; 2]> = LazyLock::new(|| {
    [
        ToolSpec {
            id: SEARCH_HELP,
            name: "search_help",
            description: "Search the WeldSuite help center (help.weldsuite.eu): how WeldSuite and its apps work, \
                where a setting or page is, what an app can do, and how to do something step by step. \
                Gives the best-matching parts of the guides with their text and link. Write the query in English.",
            required_permissions: &[],
            parameters: json!({
                "type": "object",
                "properties": {
                    "query": {
                        "type": "string",
                        "description": "What the user wants to know or do, in a few English words, with the app's name if known (\"invite a teammate\", \"WeldSign send for signature\").",
                    },
                    "limit": {
                        "type": "integer",
                        "minimum": 1,
                        "maximum": help::MAX_RESULTS,
                        "description": "How many parts to give (default 4).",
                    },
                },
                "required": ["query"],
            }),
        },
        ToolSpec {
            id: READ_HELP,
            name: "read_help_page",
            description: "Read one whole guide of the WeldSuite help center, by the path search_help gave (\"/settings/team-and-permissions\").",
            required_permissions: &[],
            parameters: json!({
                "type": "object",
                "properties": {
                    "path": { "type": "string", "description": "The guide's path or link." },
                },
                "required": ["path"],
            }),
        },
    ]
});

static WORKSPACE_TOOLS: LazyLock<[ToolSpec; 2]> = LazyLock::new(|| {
    [
        ToolSpec {
            id: FIND_TOOLS,
            name: "find_workspace_tools",
            description: "Find the tools that read the user's workspace: CRM, helpdesk, mail, calendar, projects and tasks, files, chat, \
                knowledge, accounting, analytics, domains, social, workspace members and settings, and the workspace's own apps. \
                Only tools this user may use, and only ones that read. Gives each tool's name, what it does and its input schema; \
                call one with read_workspace.",
            required_permissions: &[],
            parameters: json!({
                "type": "object",
                "properties": {
                    "query": {
                        "type": "string",
                        "description": "What to look up, in a few English words: the kind of record and what about it (\"workspace members\", \"open deals for a company\", \"unread emails\").",
                    },
                    "limit": {
                        "type": "integer",
                        "minimum": 1,
                        "maximum": MAX_FOUND,
                        "description": "How many tools to give (default 6).",
                    },
                },
                "required": ["query"],
            }),
        },
        ToolSpec {
            id: READ_WORKSPACE,
            name: "read_workspace",
            description: "Call one read tool that find_workspace_tools gave, with arguments as its input schema describes. \
                Answers with the records it found, as text.",
            required_permissions: &[],
            parameters: json!({
                "type": "object",
                "properties": {
                    "name": { "type": "string", "description": "The tool's name, as find_workspace_tools gave it." },
                    "arguments": { "type": "object", "description": "The tool's arguments, as its input schema describes." },
                },
                "required": ["name"],
            }),
        },
    ]
});

/// The help center's tools: every person gets them.
pub(super) fn help_tools() -> impl Iterator<Item = &'static ToolSpec> {
    HELP_TOOLS.iter()
}

/// The workspace's read tools, when the server installed them.
pub(super) fn workspace_tools() -> impl Iterator<Item = &'static ToolSpec> {
    let installed = workspace_reads().is_some();
    WORKSPACE_TOOLS.iter().filter(move |_| installed)
}

/// The workspace's read tools whether or not the server installed them.
#[cfg(test)]
pub(super) fn all_workspace_tools() -> impl Iterator<Item = &'static ToolSpec> {
    WORKSPACE_TOOLS.iter()
}

/// Whether a tool is one of these lookups (not a platform tool).
pub(super) fn is_lookup(id: &str) -> bool {
    [FIND_TOOLS, READ_WORKSPACE, SEARCH_HELP, READ_HELP].contains(&id)
}

fn text_argument<'a>(args: &'a Map<String, Value>, key: &str) -> Result<&'a str, String> {
    args.get(key)
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|text| !text.is_empty())
        .ok_or_else(|| format!("Invalid arguments: {key} is required"))
}

fn limit_argument(args: &Map<String, Value>, default: usize, max: usize) -> usize {
    args.get("limit")
        .and_then(Value::as_u64)
        .and_then(|limit| usize::try_from(limit).ok())
        .unwrap_or(default)
        .clamp(1, max)
}

/// Runs one lookup: what goes back to the model, and whether it is an error.
pub(super) async fn execute(
    member: Option<&WorkspaceMember>,
    id: &str,
    arguments: &Value,
) -> (String, bool) {
    let empty = Map::new();
    let args = arguments.as_object().unwrap_or(&empty);
    let result: Result<String, String> = match id {
        SEARCH_HELP => text_argument(args, "query").map(|query| {
            help::search(
                query,
                limit_argument(args, help::DEFAULT_RESULTS, help::MAX_RESULTS),
            )
            .to_string()
        }),
        READ_HELP => text_argument(args, "path")
            .and_then(help::read)
            .map(|guide| guide.to_string()),
        FIND_TOOLS | READ_WORKSPACE => {
            let (Some(reads), Some(member)) = (workspace_reads(), member) else {
                return (
                    json!({ "error": "The workspace can't be read here right now. Say you could not check it; do not guess." })
                        .to_string(),
                    false,
                );
            };
            if id == FIND_TOOLS {
                match text_argument(args, "query") {
                    Ok(query) => Ok(reads
                        .find(
                            member,
                            query,
                            limit_argument(args, DEFAULT_FOUND, MAX_FOUND),
                        )
                        .await
                        .to_string()),
                    Err(error) => Err(error),
                }
            } else {
                match text_argument(args, "name") {
                    Ok(name) => {
                        let tool_arguments = args.get("arguments").cloned().unwrap_or(Value::Null);
                        reads.read(member, name, &tool_arguments).await
                    }
                    Err(error) => Err(error),
                }
            }
        }
        other => Err(format!("Unknown tool: {other}")),
    };
    match result {
        Ok(content) => (content, false),
        Err(message) => (json!({ "error": message }).to_string(), true),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::tools::platform_tools;

    #[test]
    fn the_lookups_are_named_unlike_any_platform_tool() {
        for tool in HELP_TOOLS.iter().chain(WORKSPACE_TOOLS.iter()) {
            assert!(is_lookup(tool.id));
            assert_eq!(tool.parameters["type"], "object");
            assert!(
                !platform_tools()
                    .iter()
                    .any(|other| other.name == tool.name || other.id == tool.id),
                "{} is also a platform tool",
                tool.name
            );
        }
    }

    #[tokio::test]
    async fn a_help_search_answers_and_a_missing_query_is_an_error() {
        let (found, is_error) =
            execute(None, SEARCH_HELP, &json!({ "query": "invite a teammate" })).await;
        assert!(!is_error);
        assert!(found.contains("\"results\""));
        let (refused, is_error) = execute(None, SEARCH_HELP, &json!({})).await;
        assert!(is_error);
        assert!(refused.contains("query is required"));
        let (guide, is_error) = execute(
            None,
            READ_HELP,
            &json!({ "path": "/settings/activity-log" }),
        )
        .await;
        assert!(!is_error, "{guide}");
        assert!(guide.contains("Activity log"));
    }

    #[tokio::test]
    async fn without_the_workspace_reads_the_lookup_says_so() {
        let (answer, is_error) =
            execute(None, FIND_TOOLS, &json!({ "query": "workspace members" })).await;
        assert!(!is_error);
        assert!(answer.contains("can't be read here"));
    }
}
