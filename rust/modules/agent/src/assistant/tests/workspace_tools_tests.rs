//! The workspace beyond the persona's own tools (AGENT-018, AGENT-019): a
//! stand-in for the server's MCP tools, installed for the process, records
//! who asked what; and the help center, which needs no stand-in.

use std::sync::{Arc, Mutex, OnceLock, PoisonError};

use weldsuite_ports::BoxFuture;

use super::*;
use crate::tools::{WorkspaceMember, WorkspaceTools, install_workspace_tools};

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

impl WorkspaceTools for FakeReads {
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

    /// As the server's: a delete waits for the person's yes.
    fn change<'a>(
        &'a self,
        member: &'a WorkspaceMember,
        name: &'a str,
        arguments: &'a Value,
        confirmed: bool,
    ) -> BoxFuture<'a, Result<String, String>> {
        self.record(member, format!("change {name} {arguments} {confirmed}"));
        let waits = name.starts_with("delete_") && !confirmed;
        Box::pin(async move {
            if waits {
                Err(format!(
                    "Not done: {name} deletes or replaces data. Ask the user to confirm."
                ))
            } else {
                Ok("Done.".to_owned())
            }
        })
    }
}

/// The stand-in, installed once for the test process.
fn installed() -> Arc<FakeReads> {
    static FAKE: OnceLock<Arc<FakeReads>> = OnceLock::new();
    Arc::clone(FAKE.get_or_init(|| {
        let fake = Arc::new(FakeReads::default());
        install_workspace_tools(Arc::clone(&fake) as Arc<dyn WorkspaceTools>);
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
async fn the_persona_changes_the_workspace_as_the_person_and_a_delete_waits_for_a_yes() {
    let Some(tenant) = tenant() else { return };
    let tools = installed();
    let update = json!({ "id": "per_1", "jobTitle": "CFO" });
    let delete = json!({ "id": "per_2" });
    let fake = FakeProvider::new()
        .reply_tool_call(
            "change_workspace",
            &json!({ "name": "update_contact", "arguments": update }),
        )
        .reply_tool_call(
            "change_workspace",
            &json!({ "name": "delete_contact", "arguments": delete }),
        )
        .reply_text("Shall I delete Bo Jansen?");
    let user = "user_workspace_changer";
    let router = app_as(
        tenant.clone(),
        Some(Ai::fake(config(), fake.clone())),
        &[
            "agents:read",
            "weldagent:use",
            "contacts:read",
            "contacts:update",
        ],
        user,
    );
    let (status, text, _) = post(&router, "/ai/chat", &hello()).await;
    assert_eq!(status, StatusCode::OK, "{text}");

    let calls = fake.calls();
    assert_eq!(calls.len(), 3);
    assert!(
        tool_names(&calls[0]).contains(&"change_workspace".to_owned()),
        "{:?}",
        tool_names(&calls[0])
    );
    let system = calls[0].body["messages"][0]["content"]
        .as_str()
        .unwrap_or_default()
        .to_owned();
    assert!(system.contains("MAKING CHANGES"), "{system}");
    assert!(!system.contains("You only read"), "{system}");
    // The update ran; the delete went back to the model to ask about.
    let last = calls[2].body["messages"].to_string();
    assert!(last.contains("Done."), "{last}");
    assert!(last.contains("Not done: delete_contact"), "{last}");

    // The person says yes; only now is the delete confirmed.
    let fake = FakeProvider::new()
        .reply_tool_call(
            "change_workspace",
            &json!({ "name": "delete_contact", "arguments": delete, "confirmed": true }),
        )
        .reply_text("Deleted Bo Jansen.");
    let router = app_as(
        tenant,
        Some(Ai::fake(config(), fake.clone())),
        &[
            "agents:read",
            "weldagent:use",
            "contacts:read",
            "contacts:update",
        ],
        user,
    );
    let (status, text, _) = post(&router, "/ai/chat", &hello()).await;
    assert_eq!(status, StatusCode::OK, "{text}");

    let asked = asked_by(&tools, user);
    let changes: Vec<&str> = asked.iter().map(|(_, _, what)| what.as_str()).collect();
    assert_eq!(
        changes,
        [
            r#"change update_contact {"id":"per_1","jobTitle":"CFO"} false"#,
            r#"change delete_contact {"id":"per_2"} false"#,
            r#"change delete_contact {"id":"per_2"} true"#,
        ]
    );
    // As the person, with their permissions.
    assert!(asked[0].1.contains(&"contacts:update".to_owned()));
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
