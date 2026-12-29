//! What the native WeldAgent apps call, held against the file they generate
//! their client from (`apps/mobile-shared/openapi/weldagent.yaml`): every
//! agent, run and chat operation in it, sent as the file describes it
//! through the router as the server mounts it, on the real tenant schema
//! (`weldsuite_kit::openapi_contract`). The file's credits wallet is checked
//! in `modules/core-platform/tests/openapi_contract_weldagent.rs`.
//!
//! The model is `weldsuite_ai::Ai::fake`, so a run and a chat turn go
//! through the agent loop without a provider, and without a master database
//! nothing is charged.
//!
//! Runs when `WELDSUITE_TEST_TENANT_URL` is set; otherwise returns early.
//! The test's agents, runs and chats belong to a user of its own, removed at
//! its start.

use std::sync::Arc;

use axum::Router;
use serde_json::{Value, json};
use weldsuite_ai::config::Endpoint;
use weldsuite_ai::{Ai, AiConfig, FakeProvider, ProviderId};
use weldsuite_auth::AuthContext;
use weldsuite_catalogs::permission_keys::{
    AGENTS_READ, LEADS_READ, WELDAGENT_CREATE, WELDAGENT_DELETE, WELDAGENT_READ, WELDAGENT_UPDATE,
    WELDAGENT_USE,
};
use weldsuite_db::{PgPool, Tenant, WorkspaceRestrictions, master_pool};
use weldsuite_events::{EntityEventPublisher, TaskTracker};
use weldsuite_kit::openapi_contract::Contract;
use weldsuite_permissions::{
    MemberRow, PermissionGate, PermissionQueries, Permissions, ResolvedPermissions,
};
use weldsuite_ports::RecordingSystemMail;

const USER: &str = "user_openapi_contract_weldagent";
const WORKSPACE: &str = "ws_openapi_contract_weldagent";
const ORG: &str = "org_openapi_contract_weldagent";

/// What an earlier run left.
const CLEAN: &str = "
delete from weldagent_messages where conversation_id in
    (select id from weldagent_conversations where user_id = 'user_openapi_contract_weldagent');
delete from weldagent_conversations where user_id = 'user_openapi_contract_weldagent';
delete from weldagent_agent_runs where agent_id in
    (select id from weldagent_agents where created_by = 'user_openapi_contract_weldagent');
delete from weldagent_agents where created_by = 'user_openapi_contract_weldagent';
";

/// The operations of weldagent.yaml this file checks.
const AGENT_OPERATIONS: &[&str] = &[
    "listAgents",
    "getAgent",
    "createAgent",
    "updateAgent",
    "deleteAgent",
    "activateAgent",
    "pauseAgent",
    "runAgent",
    "listAgentRuns",
    "listAgentTools",
    "listGrantablePermissions",
    "listConversations",
    "createConversation",
    "listConversationMessages",
    "completeConversationTurn",
    "autoTitleConversation",
    "reportAgentMessage",
    "markWorkSeen",
];

struct NoQueries;

impl PermissionQueries for NoQueries {
    type Error = String;

    fn get_member(
        &self,
        _user_id: &str,
    ) -> impl Future<Output = Result<Option<MemberRow>, Self::Error>> + Send {
        std::future::ready(Ok(None))
    }

    fn get_role_permissions(
        &self,
        _role_id: &str,
    ) -> impl Future<Output = Result<Option<Vec<String>>, Self::Error>> + Send {
        std::future::ready(Ok(None))
    }

    fn get_team_permissions(
        &self,
        _member_id: &str,
    ) -> impl Future<Output = Result<Vec<Vec<String>>, Self::Error>> + Send {
        std::future::ready(Ok(Vec::new()))
    }
}

/// The install's AI, answered by the fake: every model call replies `ok`.
fn ai() -> Ai {
    Ai::fake(
        AiConfig {
            default_provider: Some(ProviderId::Mistral),
            mistral: Endpoint {
                base_url: "https://example.test/v1".to_owned(),
                api_key: Some("mistral-key".to_owned()),
            },
            ..AiConfig::default()
        },
        FakeProvider::new(),
    )
}

/// The module's `/api` routes behind the session, tenant and permission
/// layers, for a member who reads, builds, runs and chats with agents, and
/// reads leads (which the test grants its agent).
fn app(tenant: &PgPool, mail: Arc<RecordingSystemMail>) -> Router {
    let state = weldsuite_agent::AgentState {
        events: EntityEventPublisher::new(None, TaskTracker::new()),
        ai: Some(ai()),
        sandbox: false,
        global: false,
        sandboxes: None,
        default_model: weldsuite_agent::agents::POLICY_DEFAULT_MODEL.to_owned(),
        master: None,
        realtime: None,
        push_http: None,
        cache: None,
        report_mail: Some(mail),
    };
    let gate = Arc::new(PermissionGate::new(|_| Ok(NoQueries)));
    let resolved = ResolvedPermissions {
        permissions: [
            WELDAGENT_READ,
            WELDAGENT_CREATE,
            WELDAGENT_UPDATE,
            WELDAGENT_DELETE,
            WELDAGENT_USE,
            AGENTS_READ,
            LEADS_READ,
        ]
        .into_iter()
        .map(str::to_owned)
        .collect(),
        ..ResolvedPermissions::default()
    };
    let db = tenant.clone();
    Router::new()
        .nest("/api", weldsuite_agent::router(state, &gate))
        .layer(axum::middleware::from_fn(
            move |mut request: axum::extract::Request, next: axum::middleware::Next| {
                request.extensions_mut().insert(AuthContext {
                    user_id: USER.to_owned(),
                    org_id: Some(ORG.to_owned()),
                    session_id: "sess_openapi_contract_weldagent".to_owned(),
                    factor_verification_age: None,
                });
                request.extensions_mut().insert(Tenant {
                    workspace_id: WORKSPACE.to_owned(),
                    clerk_org_id: Some(ORG.to_owned()),
                    db: db.clone(),
                    suspended: false,
                    restrictions: WorkspaceRestrictions::default(),
                });
                request.extensions_mut().insert(Permissions::new(
                    resolved.clone(),
                    None,
                    false,
                    USER.to_owned(),
                ));
                next.run(request)
            },
        ))
}

fn id_of(body: &Value) -> String {
    body["data"]["id"]
        .as_str()
        .unwrap_or_else(|| panic!("an id: {body}"))
        .to_owned()
}

/// Every operation the apps send, in the order a person meets them: an agent
/// made from its name (`agent/new`), listed, opened, set up (which puts it to
/// work), activated, paused and run (`agent/[id]`); a chat started with it (`chat/new`), a
/// message answered in the background as the apps send it and one waited
/// for, the messages, the title (`chat/[id]`); and the agent deleted.
#[tokio::test]
#[allow(clippy::too_many_lines)]
async fn agents_runs_and_chats_are_what_the_weldagent_apps_read() {
    let Ok(url) = std::env::var("WELDSUITE_TEST_TENANT_URL") else {
        eprintln!("WELDSUITE_TEST_TENANT_URL not set; skipping");
        return;
    };
    let tenant = master_pool(&url, 2).expect("tenant pool");
    sqlx::raw_sql(CLEAN).execute(&tenant).await.expect("clean");
    let mail = Arc::new(RecordingSystemMail::new());
    let app = app(&tenant, mail.clone());
    let contract = Contract::load("weldagent");

    // agent/new
    let created = contract
        .success(
            &app,
            "createAgent",
            &[],
            &[],
            Some(&json!({ "name": "Lead helper" })),
        )
        .await;
    let agent = id_of(&created);
    assert_eq!(created["data"]["status"], "draft", "{created}");
    assert_eq!(
        created["data"]["capabilities"]["canEdit"], true,
        "{created}"
    );

    // The Agents tab and Home.
    let all = contract.success(&app, "listAgents", &[], &[], None).await;
    assert!(
        all["data"]
            .as_array()
            .is_some_and(|agents| agents.iter().any(|a| a["id"] == agent.as_str())),
        "{all}"
    );

    // agent/[id]
    let detail = contract
        .success(&app, "getAgent", &[("id", &agent)], &[], None)
        .await;
    assert!(detail["data"]["availableTools"].is_array(), "{detail}");
    let grantable = contract
        .success(&app, "listGrantablePermissions", &[], &[], None)
        .await;
    assert!(
        grantable["data"]
            .as_array()
            .is_some_and(|keys| keys.iter().any(|k| k == LEADS_READ)),
        "{grantable}"
    );
    let tools = contract
        .success(&app, "listAgentTools", &[], &[], None)
        .await;
    assert!(
        tools["data"].as_array().is_some_and(|t| !t.is_empty()),
        "{tools}"
    );

    let saved = contract
        .success(
            &app,
            "updateAgent",
            &[("id", &agent)],
            &[],
            Some(&json!({
                "name": "Lead helper",
                "description": "Qualifies new leads",
                "systemPrompt": "When a lead comes in, check the company and summarise it.",
                "permissions": [LEADS_READ],
            })),
        )
        .await;
    assert_eq!(saved["data"]["permissions"], json!([LEADS_READ]), "{saved}");
    // Set up, the draft goes live by itself, listening for what its
    // instructions describe.
    assert_eq!(saved["data"]["status"], "active", "{saved}");
    assert_eq!(
        saved["data"]["eventSubscriptions"],
        json!(["lead.created"]),
        "{saved}"
    );
    // The apps clear a description with an empty text.
    contract
        .success(
            &app,
            "updateAgent",
            &[("id", &agent)],
            &[],
            Some(&json!({ "description": "" })),
        )
        .await;
    // A key the person doesn't hold can't be granted.
    let refused = contract
        .failure(
            &app,
            "updateAgent",
            &[("id", &agent)],
            Some(&json!({ "permissions": ["billing:manage"] })),
        )
        .await;
    assert_eq!(refused.status, 403);

    let active = contract
        .success(&app, "activateAgent", &[("id", &agent)], &[], None)
        .await;
    assert_eq!(active["data"]["status"], "active", "{active}");
    let active_only = contract
        .success(&app, "listAgents", &[], &[("status", "active")], None)
        .await;
    assert!(
        active_only["data"]
            .as_array()
            .is_some_and(|agents| agents.iter().all(|a| a["status"] == "active")),
        "{active_only}"
    );
    let paused = contract
        .success(&app, "pauseAgent", &[("id", &agent)], &[], None)
        .await;
    assert_eq!(paused["data"]["status"], "paused", "{paused}");

    // Run now, then the agent's recent runs (and Activity's).
    let run = contract
        .success(
            &app,
            "runAgent",
            &[("id", &agent)],
            &[],
            Some(&json!({ "message": "Check the newest lead." })),
        )
        .await;
    assert_eq!(run["data"]["success"], true, "{run}");
    let runs = contract
        .success(
            &app,
            "listAgentRuns",
            &[("id", &agent)],
            &[("limit", "20")],
            None,
        )
        .await;
    assert_eq!(runs["data"].as_array().map(Vec::len), Some(1), "{runs}");
    assert_eq!(runs["data"][0]["triggerType"], "manual", "{runs}");

    // chat/new: a chat with the agent, without a name, so the first message
    // names it.
    let chat = contract
        .success(
            &app,
            "createConversation",
            &[],
            &[],
            Some(&json!({ "agentId": agent })),
        )
        .await;
    let conversation = id_of(&chat);
    assert_eq!(chat["data"]["agentId"], agent.as_str(), "{chat}");

    // chat/[id]: the message as the apps send it, answered in the background …
    let accepted = contract
        .success(
            &app,
            "completeConversationTurn",
            &[("conversationId", &conversation)],
            &[],
            Some(
                &json!({ "content": "Which leads came in today?", "timezone": "Europe/Amsterdam" }),
            ),
        )
        .await;
    assert_eq!(accepted["data"]["pending"], true, "{accepted}");
    assert!(accepted["data"]["assistantMessage"].is_null(), "{accepted}");
    // … and one waited for.
    let completed = contract
        .success(
            &app,
            "completeConversationTurn",
            &[("conversationId", &conversation)],
            &[],
            Some(&json!({ "content": "And yesterday?", "wait": true })),
        )
        .await;
    assert_eq!(completed["data"]["status"], "completed", "{completed}");
    assert_eq!(
        completed["data"]["assistantMessage"]["role"], "assistant",
        "{completed}"
    );

    let messages = contract
        .success(
            &app,
            "listConversationMessages",
            &[("conversationId", &conversation)],
            &[("limit", "200")],
            None,
        )
        .await;
    assert!(
        messages["data"].as_array().is_some_and(|m| m.len() >= 3),
        "{messages}"
    );

    // Reporting the reply mails it to WeldSuite; the person's own message is
    // not one to report.
    let reply = completed["data"]["assistantMessage"]["id"]
        .as_str()
        .expect("the reply's id")
        .to_owned();
    let reported = contract
        .success(
            &app,
            "reportAgentMessage",
            &[("conversationId", &conversation), ("messageId", &reply)],
            &[],
            Some(&json!({ "comment": "This is <rude>" })),
        )
        .await;
    assert_eq!(reported["data"]["reported"], true, "{reported}");
    let sent = mail.sent();
    assert_eq!(sent.len(), 1);
    assert_eq!(sent[0].to[0].email, "support@weldsuite.eu");
    assert!(sent[0].text.contains("This is <rude>"), "{}", sent[0].text);
    assert!(sent[0].text.contains(&reply), "{}", sent[0].text);
    assert!(sent[0].html.contains("&lt;rude&gt;"), "{}", sent[0].html);
    let own = accepted["data"]["userMessage"]["id"]
        .as_str()
        .expect("the message's id");
    let refused = contract
        .failure(
            &app,
            "reportAgentMessage",
            &[("conversationId", &conversation), ("messageId", own)],
            Some(&json!({})),
        )
        .await;
    assert_eq!(refused.status, 404);
    assert_eq!(mail.sent().len(), 1);

    // Opening the chat says its work was seen.
    contract
        .success(
            &app,
            "markWorkSeen",
            &[("conversationId", &conversation)],
            &[],
            None,
        )
        .await;

    let titled = contract
        .success(
            &app,
            "autoTitleConversation",
            &[("conversationId", &conversation)],
            &[],
            Some(&json!({ "firstUserMessage": "Which leads came in today?" })),
        )
        .await;
    assert_eq!(titled["data"]["generated"], true, "{titled}");
    assert_eq!(
        titled["data"]["name"], "Which leads came in today?",
        "{titled}"
    );

    let chats = contract
        .success(&app, "listConversations", &[], &[("limit", "50")], None)
        .await;
    assert!(
        chats["data"]
            .as_array()
            .is_some_and(|c| c.iter().any(|c| c["id"] == conversation.as_str())),
        "{chats}"
    );

    // A chat without an agent isn't answered here (yet): 503.
    let personal = contract
        .success(&app, "createConversation", &[], &[], Some(&json!({})))
        .await;
    let unanswered = contract
        .failure(
            &app,
            "completeConversationTurn",
            &[("conversationId", &id_of(&personal))],
            Some(&json!({ "content": "Hello" })),
        )
        .await;
    assert_eq!(unanswered.status, 503);

    // Delete agent.
    contract
        .success(&app, "deleteAgent", &[("id", &agent)], &[], None)
        .await;
    let gone = contract
        .failure(&app, "getAgent", &[("id", &agent)], None)
        .await;
    assert_eq!(gone.status, 404);

    contract.finish_only(AGENT_OPERATIONS);
}
