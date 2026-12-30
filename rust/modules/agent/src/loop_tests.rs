//! The agent loop end to end, on `weldsuite_ai::Ai::fake` (`FakeProvider`): a
//! tool call followed by the final answer, through the chat turn
//! ([`agent_turn`]) and the assistant seam ([`chat_once`]).
//!
//! What they pin: the tool runs with the caller's permissions (the agent's
//! grants narrowed to the person), a high-risk tool is held for approval
//! instead of running, the conversation's messages are stored with the tool
//! steps, and each model call is exactly one call of the AI layer (two
//! requests, two fake calls, nothing charged without a master database).
//!
//! They need the tenant schema, built from the journaled migrations by
//! `scripts/rust-test-db.ts` as CI does, so they run when
//! `WELDSUITE_TEST_TENANT_URL` is set and return early otherwise.

#![allow(clippy::disallowed_methods, reason = "test fixtures")]

use serde_json::{Value, json};
use sqlx::PgPool;
use weldsuite_ai::config::Endpoint;
use weldsuite_ai::{Ai, AiConfig, FakeProvider, ProviderId};

use crate::agent_loop::STOPPED_EARLY;
use crate::agents::{CreateAgent, POLICY_DEFAULT_MODEL, create_agent};
use crate::approvals::{
    create_approval, decide_approval, execute_decided_approval, list_approvals,
};
use crate::assistant::{AgentChat, chat_once, chat_stream};
use crate::conversations::get_or_create_main;
use crate::run::{GO_ON, RunEnv, TurnParams, agent_turn, continue_turn, tool_context};
use crate::tools::module_tools_tests::{calls_of, install_fake};

fn config() -> AiConfig {
    AiConfig {
        default_provider: Some(ProviderId::Mistral),
        mistral: Endpoint {
            base_url: "https://example.test/v1".to_owned(),
            api_key: Some("mistral-key".to_owned()),
        },
        ..AiConfig::default()
    }
}

fn tenant() -> Option<PgPool> {
    let Ok(url) = std::env::var("WELDSUITE_TEST_TENANT_URL") else {
        eprintln!("WELDSUITE_TEST_TENANT_URL not set; skipping");
        return None;
    };
    Some(
        sqlx::postgres::PgPoolOptions::new()
            .connect_lazy(&url)
            .expect("tenant pool"),
    )
}

fn strings(items: &[&str]) -> Vec<String> {
    items.iter().map(|i| (*i).to_owned()).collect()
}

async fn agent(db: &PgPool, grants: &[&str]) -> Value {
    create_agent(
        db,
        CreateAgent {
            name: "Loop test".to_owned(),
            system_prompt: Some("Work on sheets and tickets when asked in chat.".to_owned()),
            permissions: strings(grants),
            created_by: Some("user_owner".to_owned()),
            default_model: POLICY_DEFAULT_MODEL.to_owned(),
            ..CreateAgent::default()
        },
    )
    .await
    .expect("agent")
}

fn tool_names(call: &weldsuite_ai::fake::FakeCall) -> Vec<String> {
    let mut names: Vec<String> = call.body["tools"]
        .as_array()
        .map(|tools| {
            tools
                .iter()
                .filter_map(|tool| tool["function"]["name"].as_str().map(str::to_owned))
                .collect()
        })
        .unwrap_or_default();
    names.sort();
    names
}

async fn messages_of(db: &PgPool, conversation_id: &str) -> Vec<Value> {
    sqlx::query_scalar::<_, Value>(
        "select to_jsonb(m) from weldagent_messages m where m.conversation_id = $1
         order by m.created_at, m.id",
    )
    .bind(conversation_id)
    .fetch_all(db)
    .await
    .expect("messages")
    .into_iter()
    .map(weldsuite_db::js_row)
    .collect()
}

#[tokio::test]
async fn a_chat_turn_runs_the_tool_as_the_person_and_stores_the_steps() {
    let Some(db) = tenant() else { return };
    install_fake();
    // The agent may read and write sheets; the person only reads.
    let agent = agent(&db, &["sheets:read", "sheets:update"]).await;
    let agent_id = agent["id"].as_str().unwrap().to_owned();
    let user = format!("user_loop_{}", &agent_id[agent_id.len() - 6..]);
    let conversation = get_or_create_main(&db, &user, &agent_id, "Loop test")
        .await
        .expect("conversation");
    let conversation_id = conversation["id"].as_str().unwrap().to_owned();

    let fake = FakeProvider::new()
        .reply_tool_call(
            "read_spreadsheet_range",
            &json!({ "spreadsheetId": "sht_loop" }),
        )
        .reply_text("The sheet is empty.");
    let ai = Ai::fake(config(), fake.clone());
    let done = agent_turn(
        Some(&ai),
        TurnParams {
            db: db.clone(),
            workspace_id: "ws_loop".to_owned(),
            user_id: user.clone(),
            conversation_id: conversation_id.clone(),
            content: "What is in the sheet?".to_owned(),
            continues: false,
            agent_id: None,
            actor_permissions: strings(&["weldagent:use", "weldagent:read", "sheets:read"]),
            timezone: None,
            extra_system: None,
            wait: true,
            events: None,
            env: RunEnv::default(),
        },
    )
    .await
    .expect("turn");
    assert_eq!(done["status"], "completed", "{done}");
    assert_eq!(done["success"], true, "{done}");
    assert_eq!(done["assistantMessage"]["content"], "The sheet is empty.");
    // Nothing is charged without a master database.
    assert_eq!(done["creditsUsed"], 0);

    // Two model requests: the call, then the answer with the tool's result.
    let calls = fake.calls();
    assert_eq!(calls.len(), 2);
    // The person's role narrowed the agent: reading, not writing.
    assert_eq!(
        tool_names(&calls[0])
            .iter()
            .filter(|n| n.contains("spreadsheet"))
            .cloned()
            .collect::<Vec<_>>(),
        [
            "find_spreadsheets",
            "list_spreadsheet_tabs",
            "read_spreadsheet_range"
        ]
    );
    assert!(
        calls[1].body["messages"]
            .to_string()
            .contains("\"role\":\"tool\"")
    );
    // The tool reached the sheets module as that person.
    let reached = calls_of(&user);
    assert_eq!(reached.len(), 1, "{reached:?}");
    assert_eq!(reached[0].0, "sheets");
    assert_eq!(reached[0].2.as_deref(), Some("sht_loop"));

    // The conversation: the question, then the answer with the tool step.
    let stored = messages_of(&db, &conversation_id).await;
    let roles: Vec<&str> = stored.iter().filter_map(|m| m["role"].as_str()).collect();
    assert_eq!(roles, ["user", "assistant"]);
    assert_eq!(stored[1]["content"], "The sheet is empty.");
    let step = &stored[1]["toolInvocations"][0];
    assert_eq!(step["toolName"], "read_spreadsheet_range");
    assert_eq!(step["state"], "result");
}

#[tokio::test]
async fn a_high_risk_tool_is_held_for_approval_and_the_model_is_told() {
    let Some(db) = tenant() else { return };
    let agent = agent(&db, &["tickets:create"]).await;
    let agent_id = agent["id"].as_str().unwrap().to_owned();
    let fake = FakeProvider::new()
        .reply_tool_call("create_ticket", &json!({ "subject": "Printer is on fire" }))
        .reply_text("I asked for approval.");
    let ai = Ai::fake(config(), fake.clone());
    let done = chat_once(
        Some(&ai),
        AgentChat {
            db: db.clone(),
            workspace_id: "ws_loop".to_owned(),
            actor_user_id: "user_approver".to_owned(),
            agent: agent.clone(),
            messages: vec![(
                "user".to_owned(),
                "Open a ticket for the printer".to_owned(),
            )],
            model: None,
            temperature: None,
            max_tokens: None,
            extra_system: None,
            actor_permissions: strings(&["tickets:create", "weldagent:use"]),
            env: RunEnv::default(),
            events: None,
        },
    )
    .await
    .expect("chat");
    assert_eq!(done["text"], "I asked for approval.");
    assert_eq!(done["creditsUsed"], 0);
    // The ticket was not created: the call parked an approval.
    let step = &done["toolInvocations"][0];
    assert_eq!(step["toolName"], "create_ticket");
    assert_eq!(step["result"]["pendingApproval"], true, "{step}");
    let (tool, risk, status): (String, String, String) = sqlx::query_as(
        "select tool_name, risk_level, status from weldagent_approvals where agent_id = $1",
    )
    .bind(&agent_id)
    .fetch_one(&db)
    .await
    .expect("approval row");
    assert_eq!(
        (tool.as_str(), risk.as_str(), status.as_str()),
        ("create_ticket", "high", "pending")
    );
    let tickets: i64 = sqlx::query_scalar(
        "select count(*) from desk_conversations where title = 'Printer is on fire'",
    )
    .fetch_one(&db)
    .await
    .expect("count");
    assert_eq!(tickets, 0);
    // The model heard that the action waits.
    let second = fake.calls()[1].body["messages"].to_string();
    assert!(second.contains("Held for approval"), "{second}");
    assert_eq!(fake.calls().len(), 2);
}

/// An agent's streamed reply, whole.
async fn streamed(db: &PgPool, agent: Value, fake: &FakeProvider, permissions: &[&str]) -> String {
    streamed_after(db, agent, fake, permissions, &["Go ahead"]).await
}

async fn streamed_after(
    db: &PgPool,
    agent: Value,
    fake: &FakeProvider,
    permissions: &[&str],
    said: &[&str],
) -> String {
    use futures_util::StreamExt;
    let ai = Ai::fake(config(), fake.clone());
    let mut chunks = chat_stream(
        Some(&ai),
        AgentChat {
            db: db.clone(),
            workspace_id: "ws_loop".to_owned(),
            actor_user_id: "user_streamer".to_owned(),
            agent,
            messages: said
                .iter()
                .map(|text| ("user".to_owned(), (*text).to_owned()))
                .collect(),
            model: None,
            temperature: None,
            max_tokens: None,
            extra_system: None,
            actor_permissions: strings(permissions),
            env: RunEnv::default(),
            events: None,
        },
    )
    .await
    .expect("stream");
    let mut text = Vec::new();
    while let Some(chunk) = chunks.next().await {
        text.extend_from_slice(&chunk.expect("chunk"));
    }
    String::from_utf8(text).expect("utf-8")
}

#[tokio::test]
async fn a_streamed_turn_shows_an_action_that_waits_for_approval() {
    let Some(db) = tenant() else { return };
    let agent = agent(&db, &["tickets:create"]).await;
    let fake = FakeProvider::new()
        .reply_tool_call("create_ticket", &json!({ "subject": "Stream test" }))
        .reply_text("I asked for approval.");
    let text = streamed(&db, agent, &fake, &["tickets:create", "weldagent:use"]).await;
    let states: Vec<Value> = text
        .split('\u{1e}')
        .filter_map(|piece| piece.strip_prefix("tool:"))
        .map(|step| serde_json::from_str::<Value>(step).expect("json")["state"].clone())
        .collect();
    assert_eq!(states, ["running", "waiting"], "{text}");
    assert!(!text.contains("Stream test"), "{text}");
    assert!(text.ends_with("I asked for approval."), "{text}");
}

/// An agent that looked something up and then hit a limit says it stopped: a
/// chat that ends after a tool step looks broken.
#[tokio::test]
async fn a_turn_that_ends_early_says_so() {
    let Some(db) = tenant() else { return };
    let agent = agent(&db, &["bills:read"]).await;
    let cut_off = FakeProvider::new()
        .reply_tool_call("list_bills", &json!({}))
        .reply_cut_off();
    let text = streamed(&db, agent.clone(), &cut_off, &["*"]).await;
    assert!(text.ends_with(STOPPED_EARLY), "{text}");
    assert_eq!(cut_off.calls().len(), 2);
    // The limit nobody chose leaves room for a tool call full of cells, on top
    // of the 8,000 for the model's thinking.
    assert_eq!(cut_off.calls()[0].body["max_tokens"], 24_000);

    let mut one_step = agent;
    one_step["maxIterations"] = json!(1);
    let out_of_steps = FakeProvider::new().reply_tool_call("list_bills", &json!({}));
    let text = streamed(&db, one_step, &out_of_steps, &["*"]).await;
    assert!(text.ends_with(STOPPED_EARLY), "{text}");
}

/// Nothing left to say after an action was parked is a finished turn: asking
/// the agent to continue could park the action twice.
#[tokio::test]
async fn a_turn_that_waits_for_approval_did_not_stop_early() {
    let Some(db) = tenant() else { return };
    let agent = agent(&db, &["tickets:create"]).await;
    let fake = FakeProvider::new()
        .reply_tool_call("create_ticket", &json!({ "subject": "Stream test" }))
        .reply_text("");
    let text = streamed(&db, agent, &fake, &["tickets:create", "weldagent:use"]).await;
    assert_eq!(fake.calls().len(), 2);
    assert!(!text.contains(STOPPED_EARLY), "{text}");
}

#[tokio::test]
async fn a_streamed_question_reaches_the_chat() {
    let Some(db) = tenant() else { return };
    let agent = agent(&db, &[]).await;
    let question = json!({
        "question": "How often?",
        "options": [{ "label": "Daily" }, { "label": "Weekly" }],
    });
    let fake = FakeProvider::new().reply_tool_call("ask_user", &question);
    let text = streamed(&db, agent, &fake, &["weldagent:use"]).await;
    let asked = text
        .strip_prefix("\u{1e}ask:")
        .and_then(|rest| rest.strip_suffix('\u{1e}'))
        .unwrap_or_else(|| panic!("no question in {text:?}"));
    assert_eq!(
        serde_json::from_str::<Value>(asked).expect("json"),
        question
    );
}

/// Someone asks a new agent for a spreadsheet and answers "only when I ask in
/// chat": the setup names real grants, turns no trigger on, and the same turn
/// makes the spreadsheet.
#[tokio::test]
async fn a_new_agent_does_what_it_was_asked_right_after_its_setup() {
    let Some(db) = tenant() else { return };
    install_fake();
    let draft = create_agent(
        &db,
        CreateAgent {
            name: "Untitled".to_owned(),
            created_by: Some("user_streamer".to_owned()),
            default_model: POLICY_DEFAULT_MODEL.to_owned(),
            ..CreateAgent::default()
        },
    )
    .await
    .expect("draft");
    let id = draft["id"].as_str().unwrap().to_owned();
    let prompt = "Report costs per month in a spreadsheet when asked in chat. Cover each new invoice and flag big jumps.";
    let setup = |permissions: &[&str], triggers: Option<&[&str]>| {
        let mut args = json!({
            "name": "Monthly Cost Analyst",
            "systemPrompt": prompt,
            "permissions": permissions,
        });
        if let Some(triggers) = triggers {
            args["triggers"] = json!(triggers);
        }
        args
    };
    let fake = FakeProvider::new()
        // Without triggers the prompt reads like "new invoice": not saved.
        .reply_tool_call("save_agent_setup", &setup(&["sheets:create"], None))
        // A made-up key gives nothing, and the model is told so.
        .reply_tool_call(
            "save_agent_setup",
            &setup(&["spreadsheets:create"], Some(&[])),
        )
        .reply_tool_call(
            "save_agent_setup",
            &setup(&["sheets:create", "sheets:read", "bills:read"], Some(&[])),
        )
        .reply_tool_call("create_spreadsheet", &json!({ "name": "Costs" }))
        .reply_text("Here are your costs.");
    let text = streamed_after(
        &db,
        draft,
        &fake,
        &["*"],
        &["Make a spreadsheet with our costs", "Only when I ask"],
    )
    .await;
    assert!(text.contains("Here are your costs."), "{text}");

    let calls = fake.calls();
    assert_eq!(calls.len(), 5);
    let sent = |at: usize| calls[at].body["messages"].to_string();
    assert_eq!(tool_names(&calls[0]).len(), 2);
    assert!(sent(1).contains("Nothing was saved yet"), "{}", sent(1));
    assert!(sent(1).contains("invoice.created"), "{}", sent(1));
    assert_eq!(tool_names(&calls[1]).len(), 2);
    assert!(sent(2).contains("unknownPermissions"), "{}", sent(2));
    assert!(!sent(2).contains("notGranted"), "{}", sent(2));
    let now = tool_names(&calls[3]);
    for tool in ["create_spreadsheet", "list_bills", "show_work"] {
        assert!(now.iter().any(|name| name == tool), "{tool} in {now:?}");
    }
    // It goes on as the agent it became, not in the interview.
    assert!(!calls[3].body.to_string().contains("SETUP MODE"));
    assert!(calls[3].body.to_string().contains("flag big jumps"));

    let saved = crate::agents::get_agent(&db, &id).await.unwrap().unwrap();
    assert_eq!(saved["eventSubscriptions"], json!(["manual"]));
    assert_eq!(saved["status"], "active");
    assert_eq!(
        saved["permissions"],
        json!(["sheets:create", "sheets:read", "bills:read"])
    );
}

/// An approved change is shown in the chat with the way back, and the agent
/// goes on by itself once nothing else waits. The chat shows no message for
/// that which the person never typed.
#[tokio::test]
async fn an_approved_change_can_be_undone_and_the_agent_goes_on() {
    let Some(db) = tenant() else { return };
    install_fake();
    let grants = ["sheets:read", "sheets:update", "weldagent:use"];
    let agent = agent(&db, &grants).await;
    let agent_id = agent["id"].as_str().unwrap().to_owned();
    let user = format!("user_undo_{}", &agent_id[agent_id.len() - 6..]);
    let chat = get_or_create_main(&db, &user, &agent_id, "Loop test")
        .await
        .expect("conversation");
    let chat_id = chat["id"].as_str().unwrap().to_owned();
    let params = |content: &str, continues: bool| TurnParams {
        db: db.clone(),
        workspace_id: "ws_loop".to_owned(),
        user_id: user.clone(),
        conversation_id: chat_id.clone(),
        content: content.to_owned(),
        continues,
        agent_id: None,
        actor_permissions: strings(&grants),
        timezone: None,
        extra_system: None,
        wait: true,
        events: None,
        env: RunEnv::default(),
    };
    let write =
        |value: i64| json!({ "spreadsheetId": "sht_t", "range": "E3", "values": [[value]] });
    let fake = FakeProvider::new()
        .reply_tool_call("write_spreadsheet_range", &write(1))
        .reply_tool_call("write_spreadsheet_range", &write(2))
        .reply_text("Both wait for you.")
        .reply_text("The total is in E3.");
    let ai = Ai::fake(config(), fake.clone());
    agent_turn(Some(&ai), params("Fill it in", false))
        .await
        .expect("turn");

    let ctx = tool_context(
        &agent,
        &RunEnv::default(),
        Some(&ai),
        &db,
        "ws_loop",
        &user,
        Some(strings(&grants)),
        None,
    );
    let waiting = list_approvals(&db, Some(&agent_id), Some("pending"))
        .await
        .expect("approvals");
    assert_eq!(waiting.len(), 2);
    let mut went_on = Vec::new();
    for approval in &waiting {
        let id = approval["id"].as_str().unwrap();
        let decided = decide_approval(&db, id, "approved", &user, None)
            .await
            .expect("decide")
            .expect("pending");
        went_on.push(execute_decided_approval(&ctx, &decided).await.continues);
    }
    // Only once nothing waits any more.
    assert_eq!(went_on, [false, true]);
    continue_turn(Some(&ai), params(GO_ON, true)).await;

    let said = messages_of(&db, &chat_id).await;
    let roles: Vec<&str> = said.iter().filter_map(|m| m["role"].as_str()).collect();
    assert_eq!(
        roles,
        ["user", "assistant", "assistant", "assistant", "assistant"]
    );
    let outcome = said[3]["content"].as_str().unwrap();
    assert!(outcome.contains("\"type\":\"work-change\""), "{outcome}");
    assert!(outcome.contains("\"before\":[[null]]"), "{outcome}");
    assert_eq!(said[3]["metadata"]["continues"], true);
    assert_eq!(said[4]["content"], "The total is in E3.");
    let asked = fake.calls()[3].body["messages"].to_string();
    assert!(asked.contains("Go on with what they asked"), "{asked}");

    // Two approved before either has run: the agent goes on once, not twice.
    let mut together = Vec::new();
    for value in [3, 4] {
        let waiting = create_approval(
            &db,
            &agent_id,
            Some(&chat_id),
            "write_spreadsheet_range",
            &write(value),
            Some(&user),
        )
        .await
        .expect("approval");
        together.push(waiting["id"].as_str().unwrap().to_owned());
    }
    let mut decided = Vec::new();
    for id in &together {
        decided.push(
            decide_approval(&db, id, "approved", &user, None)
                .await
                .expect("decide")
                .expect("pending"),
        );
    }
    let mut went_on = Vec::new();
    for approval in &decided {
        went_on.push(execute_decided_approval(&ctx, approval).await.continues);
    }
    assert_eq!(went_on, [false, true]);
}
