//! The record chat tools, in process end to end: each runs its
//! `/v1/record-chats` route as the member, which hands it to WeldChat (faked
//! here; `weldsuite-chat` tests what it does).

use std::sync::{Arc, Mutex};

use axum::Router;
use axum::body::to_bytes;
use axum::extract::{Request, State};
use http::request::Parts;
use serde_json::{Value, json};
use weldsuite_auth::AuthContext;
use weldsuite_db::{Keyring, Tenant, WorkspaceConfig, WorkspaceRestrictions, Workspaces};
use weldsuite_events::{EntityEventPublisher, TaskTracker};
use weldsuite_external_api::{ExternalApiState, MailBindings};

use crate::{McpSession, McpState, rpc};

/// Method and path, the person, and the body of one call WeldChat took.
type Call = (String, Option<String>, String);

#[derive(Clone, Default)]
struct FakeChat(Arc<Mutex<Vec<Call>>>);

async fn answer(State(chat): State<FakeChat>, request: Request) -> &'static str {
    let (parts, body) = request.into_parts();
    let body = to_bytes(body, usize::MAX).await.expect("body");
    chat.0.lock().expect("calls").push((
        format!("{} {}", parts.method, parts.uri),
        parts
            .extensions
            .get::<AuthContext>()
            .map(|auth| auth.user_id.clone()),
        String::from_utf8_lossy(&body).into_owned(),
    ));
    r#"{"data":{"id":"ch_1","name":"Ship it"}}"#
}

fn lazy_pool() -> weldsuite_db::PgPool {
    sqlx::postgres::PgPoolOptions::new()
        .connect_lazy("postgres://mcp:unused@127.0.0.1:1/unused")
        .expect("a lazy pool")
}

fn server(chat: &FakeChat) -> McpState {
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
        record_chats: Some(Router::new().fallback(answer).with_state(chat.clone())),
        agent_bridge: None,
        collab: None,
        http: None,
    };
    let v1 = weldsuite_external_api::router::<()>(external, &|module| module == "chat");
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

async fn call(state: &McpState, session: &McpSession, name: &str, arguments: &Value) -> Value {
    let message = json!({
        "jsonrpc": "2.0",
        "id": 1,
        "method": "tools/call",
        "params": { "name": name, "arguments": arguments },
    });
    rpc::handle(state, session, &parts(), &message).await["result"].clone()
}

#[tokio::test]
async fn each_tool_runs_its_record_chat_route_as_the_member() {
    let chat = FakeChat::default();
    let state = server(&chat);
    let session = member(&["channels:read", "messages:create"]);
    let record = json!({ "recordType": "project", "recordId": "prj_1" });
    let message = json!({
        "recordType": "project", "recordId": "prj_1", "body": "Done", "parentId": "msg_1",
        "poll": { "options": [{ "text": "Yes" }, { "text": "No", "description": "Not yet" }] },
    });
    for (name, arguments) in [
        ("search_record_chats", json!({ "filter": "all" })),
        ("get_record_chat", record.clone()),
        ("open_record_chat", record.clone()),
        ("search_record_chat_messages", record.clone()),
        ("send_record_chat_message", message),
    ] {
        let result = call(&state, &session, name, &arguments).await;
        assert_eq!(result.get("isError"), None, "{name}: {result}");
    }
    let calls = chat.0.lock().expect("calls").clone();
    assert_eq!(
        calls.iter().map(|c| c.0.as_str()).collect::<Vec<_>>(),
        [
            "GET /?filter=all&limit=25",
            "GET /project/prj_1/channel",
            "POST /project/prj_1/follow",
            "GET /project/prj_1/messages?limit=25",
            "POST /project/prj_1/messages",
        ]
    );
    assert!(calls.iter().all(|c| c.1.as_deref() == Some("user_member")));
    let sent: Value = serde_json::from_str(&calls[4].2).expect("JSON");
    assert_eq!(
        sent,
        json!({
            "content": "Done",
            "parentId": "msg_1",
            "poll": { "options": [{ "text": "Yes" }, { "text": "No", "description": "Not yet" }] },
        })
    );
}

#[tokio::test]
async fn writing_needs_the_members_own_chat_permission() {
    let chat = FakeChat::default();
    let state = server(&chat);
    let reader = member(&["channels:read"]);
    let arguments = json!({ "recordType": "project", "recordId": "prj_1", "body": "Hi" });
    let result = call(&state, &reader, "send_record_chat_message", &arguments).await;
    assert_eq!(result["isError"], true, "{result}");
    assert!(chat.0.lock().expect("calls").is_empty());
}
