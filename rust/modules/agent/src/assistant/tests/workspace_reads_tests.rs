//! The workspace beyond the persona's own tools (AGENT-018): a stand-in for
//! the server's MCP reads, installed for the process, records who asked what;
//! and the help center, which needs no stand-in.

use std::sync::{Arc, Mutex, OnceLock, PoisonError};

use weldsuite_ports::BoxFuture;

use super::*;
use crate::tools::{WorkspaceMember, WorkspaceReads, install_workspace_reads};

/// One call the stand-in got: the user, their permissions, what was asked.
type Asked = (String, Vec<String>, String);

#[derive(Default)]
struct FakeReads {
    asked: Mutex<Vec<Asked>>,
}

impl FakeReads {
    fn record(&self, member: &WorkspaceMember, what: String) {
        self.asked
            .lock()
            .unwrap_or_else(PoisonError::into_inner)
            .push((member.user_id.clone(), member.permissions.clone(), what));
    }
}

impl WorkspaceReads for FakeReads {
    fn find<'a>(
        &'a self,
        member: &'a WorkspaceMember,
        query: &'a str,
        limit: usize,
    ) -> BoxFuture<'a, Value> {
        self.record(member, format!("find {query} {limit}"));
        Box::pin(async {
            json!({ "tools": [{ "name": "get_settings_members", "description": "List the workspace's members.", "inputSchema": { "type": "object" } }] })
        })
    }

    fn read<'a>(
        &'a self,
        member: &'a WorkspaceMember,
        name: &'a str,
        arguments: &'a Value,
    ) -> BoxFuture<'a, Result<String, String>> {
        self.record(member, format!("read {name} {arguments}"));
        Box::pin(async { Ok("3 members: Ann, Bo, Cy".to_owned()) })
    }
}

/// The stand-in, installed once for the test process.
fn installed() -> Arc<FakeReads> {
    static FAKE: OnceLock<Arc<FakeReads>> = OnceLock::new();
    Arc::clone(FAKE.get_or_init(|| {
        let fake = Arc::new(FakeReads::default());
        install_workspace_reads(Arc::clone(&fake) as Arc<dyn WorkspaceReads>);
        fake
    }))
}

fn asked_by(fake: &FakeReads, user: &str) -> Vec<Asked> {
    fake.asked
        .lock()
        .unwrap_or_else(PoisonError::into_inner)
        .iter()
        .filter(|(who, _, _)| who == user)
        .cloned()
        .collect()
}

#[tokio::test]
async fn the_persona_finds_and_reads_a_workspace_tool_as_the_person() {
    let Some(tenant) = tenant() else { return };
    let reads = installed();
    let fake = FakeProvider::new()
        .reply_tool_call(
            "find_workspace_tools",
            &json!({ "query": "workspace members" }),
        )
        .reply_tool_call(
            "read_workspace",
            &json!({ "name": "get_settings_members", "arguments": { "limit": 50 } }),
        )
        .reply_text("Your workspace has 3 members.");
    // Its own caller: the stand-in is shared by tests running in parallel.
    let user = "user_workspace_reader";
    let router = app_as(
        tenant,
        Some(Ai::fake(config(), fake.clone())),
        &["agents:read", "weldagent:use", "settings:read"],
        user,
    );
    let (status, text, _) = post(&router, "/ai/chat", &hello()).await;
    assert_eq!(status, StatusCode::OK, "{text}");
    assert_eq!(
        json_of(&text)["data"]["text"],
        "Your workspace has 3 members."
    );

    let calls = fake.calls();
    assert_eq!(calls.len(), 3);
    let names = tool_names(&calls[0]);
    for name in WORKSPACE_TOOLS.iter().chain(&HELP_TOOLS) {
        assert!(names.iter().any(|n| n == name), "{name}: {names:?}");
    }
    let system = calls[0].body["messages"][0]["content"]
        .as_str()
        .unwrap_or_default()
        .to_owned();
    assert!(system.contains("find_workspace_tools"), "{system}");
    // The reads ran as the person, with their permissions.
    let asked = asked_by(&reads, user);
    assert_eq!(asked.len(), 2, "{asked:?}");
    assert!(asked[0].1.contains(&"settings:read".to_owned()));
    assert_eq!(asked[0].2, "find workspace members 6");
    assert_eq!(asked[1].2, r#"read get_settings_members {"limit":50}"#);
    // What they answered went back to the model.
    let last = calls[2].body["messages"].to_string();
    assert!(last.contains("get_settings_members"), "{last}");
    assert!(last.contains("3 members: Ann, Bo, Cy"), "{last}");
}

#[tokio::test]
async fn the_persona_answers_from_the_help_center() {
    let Some(tenant) = tenant() else { return };
    let fake = FakeProvider::new()
        .reply_tool_call("search_help", &json!({ "query": "invite a teammate" }))
        .reply_text("Open Settings, then Team Members.");
    let router = app(tenant, Some(Ai::fake(config(), fake.clone())), &USE);
    let (status, text, _) = post(&router, "/ai/chat", &hello()).await;
    assert_eq!(status, StatusCode::OK, "{text}");
    let calls = fake.calls();
    assert_eq!(calls.len(), 2);
    // The guides' parts, with their links, went back to the model.
    let second = calls[1].body["messages"].to_string();
    assert!(second.contains("help.weldsuite.eu/settings/"), "{second}");
}
