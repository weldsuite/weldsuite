//! `run_code` (ADR API-020): JavaScript that calls read tools and returns a
//! small result, run in the sandbox of `weldsuite-codemode`.
//!
//! The sandbox only counts and replays; this module decides what a call
//! may do. `weld.call` reaches the same tools `tools/call` does, as the same
//! member, but only those that read: a change goes through
//! `call_write_tool`, where the client can ask the user first. Each call
//! counts against the workspace's rate limit, as a call of its own would.
//! `weld.search` is `search_tools`.

use http::request::Parts;
use serde_json::{Map, Value};
use weldsuite_codemode::{Host, Limits};
use weldsuite_core_domain::api_rate_limit::count_workspace_request;

use crate::auth::RequestsPerMinute;
use crate::call::{Shape, call_named, tool_error, tool_result};
use crate::compact::{CALL_READ_TOOL, CALL_WRITE_TOOL, RUN_CODE, SEARCH_TOOLS};
use crate::discovery;
use crate::{McpSession, McpState};

/// The most of an answer the assistant gets, in characters (about 6,000
/// tokens).
const MAX_ANSWER_CHARS: usize = 24_000;

/// `run_code`'s description.
pub(crate) const DESCRIPTION: &str = "Run JavaScript that calls WeldSuite read tools and returns only what you need, so many calls and large answers stay out of the conversation. Use it to combine or filter reads: counts, totals, records missing something, matches across apps.\n\nIn the code:\n- `await weld.call(name, args)` calls a read tool (search_tools marks it \"read\") and returns the API's JSON answer, usually `{ data, pagination }`; an error or refusal throws.\n- `await weld.search(query, limit)` finds tools as search_tools does, with their input schemas.\n- `console.log(...)` lines come back with the result.\n\nRun independent calls together with `Promise.all`. Only reads: make changes with call_write_tool. No network, files, timers or modules; up to 50 calls and 30 seconds. Look up a tool's input schema with search_tools before you call it.";

/// Answers the code's calls as the member.
struct Member<'a> {
    state: &'a McpState,
    session: &'a McpSession,
    parts: &'a Parts,
}

impl Host for Member<'_> {
    async fn answer(&self, request: &Value) -> Result<Value, String> {
        match request.get("op").and_then(Value::as_str) {
            Some("search") => Ok(self.search(request).await),
            Some("call") => self.call(request).await,
            _ => Err("Unknown request.".to_owned()),
        }
    }
}

impl Member<'_> {
    async fn search(&self, request: &Value) -> Value {
        let mut args = Map::new();
        args.insert(
            "query".to_owned(),
            request.get("query").cloned().unwrap_or(Value::Null),
        );
        args.insert(
            "limit".to_owned(),
            request.get("limit").cloned().unwrap_or(Value::Null),
        );
        let entries = discovery::available(self.state, self.session, self.parts).await;
        let (found, _) = discovery::Request::from_arguments(&args).answer(&entries);
        Value::Array(found.iter().map(|entry| entry.summary()).collect())
    }

    async fn call(&self, request: &Value) -> Result<Value, String> {
        let name = request
            .get("name")
            .and_then(Value::as_str)
            .unwrap_or_default();
        if [SEARCH_TOOLS, CALL_READ_TOOL, CALL_WRITE_TOOL, RUN_CODE].contains(&name) {
            return Err(format!(
                "{name} isn't callable from run_code: call tools by their own names."
            ));
        }
        let Some(entry) = discovery::find(self.state, self.session, self.parts, name).await else {
            return Err(format!(
                "No tool is named {name}, or this user may not use it. Find tools with weld.search."
            ));
        };
        if !entry.read_only() {
            return Err(format!(
                "{name} changes data, and run_code only reads. Call it with call_write_tool instead."
            ));
        }
        self.count().await?;
        let empty = Value::Object(Map::new());
        let arguments = request.get("arguments").unwrap_or(&empty);
        let result = call_named(
            self.state,
            self.session,
            self.parts,
            name,
            arguments,
            Shape::Data,
            true,
        )
        .await;
        if result.get("isError").and_then(Value::as_bool) == Some(true) {
            let message = result
                .pointer("/content/0/text")
                .and_then(Value::as_str)
                .unwrap_or("The call failed.");
            return Err(message.to_owned());
        }
        Ok(result
            .get("structuredContent")
            .cloned()
            .unwrap_or(Value::Null))
    }

    /// One request on the workspace's rate limit, as the call would be on
    /// its own.
    async fn count(&self) -> Result<(), String> {
        let limit = self
            .parts
            .extensions
            .get::<RequestsPerMinute>()
            .and_then(|limit| limit.0);
        match count_workspace_request(self.state.cache.as_ref(), &self.session.workspace_id, limit)
            .await
        {
            Some(verdict) if !verdict.allowed => Err(format!(
                "Rate limit exceeded: the workspace's plan allows {} requests a minute. Retry after {} seconds, with fewer calls.",
                verdict.limit, verdict.retry_after
            )),
            _ => Ok(()),
        }
    }
}

/// `tools/call` `run_code`.
pub(crate) async fn run(
    state: &McpState,
    session: &McpSession,
    parts: &Parts,
    args: &Map<String, Value>,
) -> Value {
    let Some(code) = args
        .get("code")
        .and_then(Value::as_str)
        .filter(|code| !code.trim().is_empty())
    else {
        return tool_error("Give the JavaScript to run in code.");
    };
    let member = Member {
        state,
        session,
        parts,
    };
    let run = weldsuite_codemode::run(code, &member, &Limits::default()).await;
    tracing::info!(
        workspace = %session.workspace_id,
        calls = run.calls,
        ok = run.outcome.is_ok(),
        "mcp: run_code"
    );
    let logs = if run.logs.is_empty() {
        String::new()
    } else {
        format!("\n\nConsole:\n{}", run.logs.join("\n"))
    };
    match run.outcome {
        Ok(value) => {
            let text = match &value {
                Value::String(text) => text.clone(),
                other => other.to_string(),
            };
            tool_result(&truncate(&format!("{text}{logs}")))
        }
        Err(message) => tool_error(&truncate(&format!("The code failed: {message}{logs}"))),
    }
}

/// `text`, cut to [`MAX_ANSWER_CHARS`] with a note that says so.
fn truncate(text: &str) -> String {
    let total = text.chars().count();
    if total <= MAX_ANSWER_CHARS {
        return text.to_owned();
    }
    let kept: String = text.chars().take(MAX_ANSWER_CHARS).collect();
    format!(
        "{kept}\n--- TRUNCATED: the answer has {total} characters and only the first {MAX_ANSWER_CHARS} are shown. Return less from the code: fewer records, fewer fields, or a summary. ---"
    )
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn long_answers_are_cut_with_a_note() {
        let short = "x".repeat(10);
        assert_eq!(truncate(&short), short);
        let long = "é".repeat(MAX_ANSWER_CHARS + 5);
        let cut = truncate(&long);
        assert!(cut.starts_with(&"é".repeat(MAX_ANSWER_CHARS)));
        assert!(cut.contains("--- TRUNCATED"), "{cut}");
    }
}
