//! The tools a streamed reply uses, shown to the person as they run.
//!
//! `/api/ai/chat/stream` answers in plain text. A tool call goes into that
//! text as a marker (`\u{1e}tool:{json}\u{1e}`, the contract in
//! `packages/clients/app-api-client/src/schemas/weldagent-tool-steps.ts`): one
//! when the tool starts and, with the same id, one when it is done. Clients
//! draw them as the reply's steps; one that doesn't know them drops them, as
//! it does any marker.
//!
//! Only the tool's name, how it ended and what a search looked for go out,
//! never its other arguments or its answer. A visual the tool showed and a
//! question it asked are in the reply themselves, so those calls are no step.

use serde_json::{Map, Value, json};
use tokio::sync::mpsc;
use weldsuite_ai::ToolCall;

use crate::tools::is_display_tool;
use crate::tools::workspace::NOT_DONE;

const MARKER: char = '\u{1e}';
const STEP_PREFIX: &str = "tool:";
const ASK_PREFIX: &str = "ask:";

/// The most characters of a name or a search's words a step shows.
const MAX_CHARS: usize = 120;

/// Where a turn's steps go: the streamed reply, or nowhere (a reply answered
/// whole).
pub(crate) type StepSink<'a> = Option<&'a mpsc::Sender<String>>;

/// How far a tool call is.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum StepState {
    Running,
    Done,
    Failed,
    /// Nothing ran: the action waits for the person's approval.
    Waiting,
}

impl StepState {
    /// How a call ended, from what the model is told.
    pub(crate) fn of(answer: &Value, is_error: bool) -> Self {
        let error = answer["error"].as_str();
        let waits = answer["pendingApproval"] == Value::Bool(true)
            || error.is_some_and(|error| error.starts_with(NOT_DONE));
        if waits {
            Self::Waiting
        } else if is_error || error.is_some() {
            Self::Failed
        } else {
            Self::Done
        }
    }

    const fn name(self) -> &'static str {
        match self {
            Self::Running => "running",
            Self::Done => "done",
            Self::Failed => "failed",
            Self::Waiting => "waiting",
        }
    }
}

fn clip(text: &str) -> String {
    text.chars().take(MAX_CHARS).collect()
}

/// One tool call, as the reply shows it.
#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) struct ToolStep {
    id: String,
    name: String,
    detail: Option<String>,
    /// A display tool: the visual itself is in the reply, so only a failure
    /// is a step.
    display: bool,
}

impl ToolStep {
    /// `None` for a question to the person: the reply carries it.
    fn of(call: &ToolCall) -> Option<Self> {
        if call.name == "ask_user" {
            return None;
        }
        let argument = |key: &str| {
            call.arguments
                .get(key)
                .and_then(Value::as_str)
                .map(str::trim)
                .filter(|text| !text.is_empty())
        };
        // The persona calls the workspace's tools through these two: what it
        // called says more than that it did.
        let name = match call.name.as_str() {
            "read_workspace" | "change_workspace" => argument("name").unwrap_or(&call.name),
            name => name,
        };
        let detail = match call.name.as_str() {
            "find_workspace_tools" | "search_help" => argument("query"),
            "read_help_page" => argument("path"),
            _ => None,
        };
        Some(Self {
            id: call.id.clone(),
            name: clip(name),
            detail: detail.map(clip),
            display: is_display_tool(&call.name),
        })
    }

    fn marker(&self, state: StepState) -> String {
        let mut step = Map::new();
        step.insert("id".to_owned(), json!(self.id));
        step.insert("name".to_owned(), json!(self.name));
        step.insert("state".to_owned(), json!(state.name()));
        if let Some(detail) = &self.detail {
            step.insert("detail".to_owned(), json!(detail));
        }
        format!("{MARKER}{STEP_PREFIX}{}{MARKER}", Value::Object(step))
    }

    /// Shows that a call starts. A reader who left misses nothing.
    pub(crate) async fn start(call: &ToolCall, out: StepSink<'_>) -> Option<Self> {
        let out = out?;
        let step = Self::of(call)?;
        if !step.display {
            let _ = out.send(step.marker(StepState::Running)).await;
        }
        Some(step)
    }

    /// Shows how the call ended.
    pub(crate) async fn finish(self, state: StepState, out: StepSink<'_>) {
        if self.display && state != StepState::Failed {
            return;
        }
        if let Some(out) = out {
            let _ = out.send(self.marker(state)).await;
        }
    }
}

/// The marker of a question the agent asked (`ask_user`), which the chat shows
/// as a card (`encodeQuestionMarker`, `weldagent-questions.ts`).
pub(crate) fn question_marker(question: &Value) -> String {
    format!("{MARKER}{ASK_PREFIX}{question}{MARKER}")
}

#[cfg(test)]
mod tests {
    use super::*;

    fn call(name: &str, arguments: Value) -> ToolCall {
        ToolCall {
            id: "call_1".to_owned(),
            name: name.to_owned(),
            arguments,
        }
    }

    /// What one call sends when it ends in `state`, as the markers' JSON.
    async fn shown(name: &str, arguments: Value, state: StepState) -> Vec<Value> {
        let (out, mut sent) = mpsc::channel(4);
        if let Some(step) = ToolStep::start(&call(name, arguments), Some(&out)).await {
            step.finish(state, Some(&out)).await;
        }
        drop(out);
        let mut steps = Vec::new();
        while let Some(marker) = sent.recv().await {
            let json = marker
                .strip_prefix("\u{1e}tool:")
                .and_then(|rest| rest.strip_suffix('\u{1e}'))
                .expect("a tool marker");
            steps.push(serde_json::from_str(json).expect("json"));
        }
        steps
    }

    #[tokio::test]
    async fn a_call_shows_when_it_starts_and_how_it_ended_without_its_arguments() {
        let steps = shown(
            "update_task",
            json!({ "taskId": "tsk_1", "title": "Secret" }),
            StepState::Done,
        )
        .await;
        assert_eq!(
            steps,
            [
                json!({ "id": "call_1", "name": "update_task", "state": "running" }),
                json!({ "id": "call_1", "name": "update_task", "state": "done" }),
            ]
        );
    }

    #[tokio::test]
    async fn a_workspace_call_shows_the_tool_it_called_and_a_search_its_words() {
        let read = shown(
            "read_workspace",
            json!({ "name": "list_deals", "arguments": { "limit": 5 } }),
            StepState::Done,
        )
        .await;
        assert_eq!(read[1]["name"], "list_deals");
        let long = "é".repeat(500);
        let search = shown("search_help", json!({ "query": long }), StepState::Done).await;
        assert_eq!(search[0]["name"], "search_help");
        assert_eq!(search[0]["detail"], "é".repeat(MAX_CHARS));
    }

    #[tokio::test]
    async fn a_visual_is_a_step_only_when_it_failed_and_a_question_never() {
        let args = json!({ "title": "x" });
        assert!(
            shown("show_chart", args.clone(), StepState::Done)
                .await
                .is_empty()
        );
        let failed = shown("show_chart", args, StepState::Failed).await;
        assert_eq!(failed.len(), 1);
        assert_eq!(failed[0]["state"], "failed");
        assert!(
            shown("ask_user", json!({}), StepState::Done)
                .await
                .is_empty()
        );
    }

    #[tokio::test]
    async fn a_reply_that_is_not_streamed_shows_no_steps() {
        assert!(
            ToolStep::start(&call("list_tasks", json!({})), None)
                .await
                .is_none()
        );
    }

    #[test]
    fn the_outcome_is_read_from_what_the_model_is_told() {
        let of = StepState::of;
        assert_eq!(of(&json!([{ "id": "tsk_1" }]), false), StepState::Done);
        assert_eq!(of(&Value::Null, false), StepState::Done);
        assert_eq!(of(&Value::Null, true), StepState::Failed);
        assert_eq!(
            of(&json!({ "error": "No access" }), false),
            StepState::Failed
        );
        assert_eq!(
            of(&json!({ "pendingApproval": true }), false),
            StepState::Waiting
        );
        assert_eq!(
            of(
                &json!({ "error": "Not done: delete_contact deletes data." }),
                true
            ),
            StepState::Waiting
        );
    }
}
