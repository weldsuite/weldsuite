//! The spreadsheet, board and WeldMerge tools against a recording stand-in for
//! the modules ([`ModuleTools`]): the arguments the modules get, the shape of
//! what the tools answer, and that a tool the grants do not cover is not there.

use std::sync::{Arc, Mutex, OnceLock};

use serde_json::{Value, json};
use weldsuite_ports::BoxFuture;

use super::modules::{ModuleCall, ModuleTools, install_module_tools};
use super::{ToolContext, ToolError, execute_tool};

type Recorded = (String, String, Option<String>, Value, String);

/// Records every call and answers by operation.
struct Fake {
    calls: Mutex<Vec<Recorded>>,
}

impl ModuleTools for Fake {
    fn call<'a>(&'a self, call: ModuleCall<'a>) -> BoxFuture<'a, Result<Value, String>> {
        Box::pin(async move {
            self.calls.lock().unwrap().push((
                call.module.to_owned(),
                call.op.to_owned(),
                call.id.map(str::to_owned),
                call.input.clone(),
                call.user_id.to_owned(),
            ));
            match (call.module, call.op) {
                ("sheets", "find") => {
                    Ok(json!([{ "id": "sht_t", "name": "Budget", "role": "owner" }]))
                }
                ("sheets", "create") => Ok(json!({ "id": "sht_t", "name": "Renewals" })),
                ("sheets", "write") => Ok(
                    json!({ "ok": true, "name": "Renewals", "tabName": "Sheet1", "before": [[null]],
                    "range": { "r1": 2, "c1": 4, "r2": 2, "c2": 4 } }),
                ),
                ("sheets", "tabs") if call.id == Some("sht_t") => {
                    Ok(json!({ "id": "sht_t", "name": "Renewals",
                    "tabs": [{ "id": "t1", "name": "Sheet1", "hidden": false, "used": { "r1": 0, "c1": 0, "r2": 8, "c2": 4 } }] }))
                }
                ("sheets", "read") if call.id == Some("sht_t") => {
                    Ok(json!({ "ok": true, "values": [["Customer", "Now"], ["Acme", 1200]] }))
                }
                ("sheets", "tabs") => Err("Spreadsheet not found".to_owned()),
                ("sheets", "read") => Err("Spreadsheet with ID 'nope' not found".to_owned()),
                ("boards", "create") => Ok(
                    json!({ "id": "brd_t", "name": call.input["name"], "url": "/weldboard/brd_t" }),
                ),
                ("boards", "read") => Ok(json!({ "id": "brd_t", "name": "Cost flow" })),
                ("boards", "add") => Ok(json!({ "revision": 3, "elementIds": ["e1"] })),
                ("boards", "update") => Ok(json!({ "name": "Renamed", "url": "/weldboard/brd_t" })),
                ("boards", "edit") => {
                    Ok(json!({ "revision": 4, "changed": ["e1"], "skipped": [] }))
                }
                ("merge", _) => Ok(Value::Null),
                _ => Ok(json!({})),
            }
        })
    }
}

/// Installs the shared stand-in for the process (tests in parallel share it).
pub(crate) fn install_fake() {
    install_module_tools(fake());
}

fn fake() -> Arc<Fake> {
    static FAKE: OnceLock<Arc<Fake>> = OnceLock::new();
    FAKE.get_or_init(|| {
        Arc::new(Fake {
            calls: Mutex::new(Vec::new()),
        })
    })
    .clone()
}

fn ctx(grants: &[&str], user: &str) -> ToolContext {
    install_module_tools(fake());
    ToolContext {
        db: sqlx::PgPool::connect_lazy("postgres://localhost/none").unwrap(),
        agent_id: "agt_1".into(),
        actor_user_id: user.into(),
        workspace_id: "ws_1".into(),
        agent_permissions: grants.iter().map(|g| (*g).to_owned()).collect(),
        enabled_tools: Vec::new(),
        user_timezone: None,
        actor_permissions: None,
        actor_can_edit: None,
        row_scope: None,
        events: None,
        sandbox: false,
        channel_id: None,
        conversation_id: None,
        agent_hop: 0,
        max_agent_hops: 2,
        master: None,
        realtime: None,
        push_http: None,
        ai: None,
    }
}

/// What `user`'s tools called (users are unique per test, the stand-in is shared).
pub(crate) fn calls_of(user: &str) -> Vec<(String, String, Option<String>, Value)> {
    fake()
        .calls
        .lock()
        .unwrap()
        .iter()
        .filter(|c| c.4 == user)
        .map(|c| (c.0.clone(), c.1.clone(), c.2.clone(), c.3.clone()))
        .collect()
}

#[tokio::test]
async fn sheet_tools_run_as_the_person_and_shape_the_answer() {
    let c = ctx(&["sheets:read"], "u_sheet");
    let found = execute_tool(&c, "find_spreadsheets", &json!({ "query": "bud" }))
        .await
        .unwrap();
    assert_eq!(found["spreadsheets"][0]["name"], "Budget");
    let read = execute_tool(
        &c,
        "read_spreadsheet_range",
        &json!({ "spreadsheetId": "nope" }),
    )
    .await
    .unwrap();
    assert_eq!(read["error"], "Spreadsheet with ID 'nope' not found");
    let calls = calls_of("u_sheet");
    assert_eq!(calls[0].1, "find");
    assert_eq!(calls[1].2.as_deref(), Some("nope"));
    // The sheet id is the route's path, not its body.
    assert!(calls[1].3.get("spreadsheetId").is_none());
    // Without the update grant the write tool is not there at all.
    let refused = execute_tool(
        &c,
        "write_spreadsheet_range",
        &json!({ "spreadsheetId": "s", "values": [[1]] }),
    )
    .await;
    assert!(matches!(refused, Err(ToolError::UnknownTool(_))));
}

#[tokio::test]
async fn creating_a_board_with_content_adds_it_after() {
    let c = ctx(&["boards:create"], "u_board");
    let made = execute_tool(
        &c,
        "create_board",
        &json!({ "name": "Retro", "content": { "items": [{ "type": "sticky", "text": "Hi" }] } }),
    )
    .await
    .unwrap();
    assert_eq!(made["id"], "brd_t");
    assert_eq!(made["content"]["revision"], 3);
    let calls = calls_of("u_board");
    assert_eq!(
        calls.iter().map(|c| c.1.as_str()).collect::<Vec<_>>(),
        ["create", "add"]
    );
    assert_eq!(calls[1].2.as_deref(), Some("brd_t"));
    assert_eq!(calls[1].3["spec"]["items"][0]["text"], "Hi");
}

#[tokio::test]
async fn a_board_update_renames_then_edits_and_needs_something_to_do() {
    let c = ctx(&["boards:update"], "u_upd");
    let none = execute_tool(&c, "update_board", &json!({ "boardId": "brd_t" }))
        .await
        .unwrap();
    assert_eq!(none["error"], "Send a name or changes");
    let both = execute_tool(
        &c,
        "update_board",
        &json!({ "boardId": "brd_t", "name": "Renamed", "changes": [{ "id": "e1", "delete": true }] }),
    )
    .await
    .unwrap();
    assert_eq!(both["name"], "Renamed");
    assert_eq!(both["changed"][0], "e1");
    assert_eq!(
        calls_of("u_upd")
            .iter()
            .map(|c| c.1.as_str())
            .collect::<Vec<_>>(),
        ["update", "edit"]
    );
}

#[tokio::test]
async fn merge_tools_pass_their_name_and_an_empty_answer_is_ok() {
    let c = ctx(&["merge_issues:read"], "u_merge");
    let out = execute_tool(&c, "merge_get_issue", &json!({ "issue": "PLAT-1" }))
        .await
        .unwrap();
    assert_eq!(out, json!({ "ok": true }));
    let calls = calls_of("u_merge");
    assert_eq!(calls[0].0, "merge");
    assert_eq!(calls[0].1, "merge_get_issue");
    let refused = execute_tool(
        &c,
        "merge_create_issue",
        &json!({ "teamId": "t", "title": "x" }),
    )
    .await;
    assert!(matches!(refused, Err(ToolError::UnknownTool(_))));
}

#[test]
fn the_catalog_is_the_global_one_without_the_in_sandbox_tools() {
    let catalog = super::list_tool_catalog();
    let ids: Vec<&str> = catalog
        .as_array()
        .unwrap()
        .iter()
        .map(|t| t["id"].as_str().unwrap())
        .collect();
    // `PLATFORM_TOOLS`' own order: the builder's catalog and the
    // `toolPermissions` list are compared in conformance as they come.
    assert_eq!(
        ids,
        [
            "agent.save_setup",
            "agent.ask_user",
            "agent.list_routines",
            "agent.update_routine",
            "agent.save_skill",
            "agent.remember",
            "agent.create_routine",
            "people.list",
            "people.get",
            "people.create",
            "tickets.list",
            "tickets.create",
            "tasks.list",
            "tasks.create",
            "projects.list",
            "projects.get",
            "bills.list",
            "invoices.list",
            "sheets.find",
            "sheets.create",
            "sheets.list_tabs",
            "sheets.read_range",
            "sheets.write_range",
            "boards.find",
            "boards.create",
            "boards.read",
            "boards.add",
            "boards.update",
            "presentations.find",
            "presentations.create",
            "presentations.read",
            "presentations.add",
            "presentations.update",
            "merge.list_issues",
            "merge.get_issue",
            "merge.create_issue",
            "merge.update_issue",
            "merge.comment_on_issue",
            "merge.list_pull_requests",
            "merge.get_pull_request",
            "merge.open_draft_pull_request",
            "merge.list_findings",
            "merge.get_finding",
            "merge.update_finding",
            "knowledge.search",
            "analytics.list_metrics",
            "analytics.get_metric",
            "agent.show_chart",
            "agent.show_stats",
            "agent.show_table",
            "agent.show_records",
            "agent.show_tasks",
            "agent.show_events",
            "agent.show_tickets",
            "agent.show_emails",
            "agent.show_invoices",
            "agent.show_pipeline",
            "agent.show_progress",
            "agent.show_activity",
            "agent.show_work",
            "chat.message_agent",
            "chat.create_agent_group",
            "browser.open",
            "browser.act",
            "browser.close",
        ]
    );
    assert!(!ids.contains(&"sandbox.exec"));
    assert!(!ids.contains(&"web.search"));
    let permissions = super::list_tool_permissions();
    assert_eq!(permissions.len(), 29, "{permissions:?}");
    assert!(!permissions.iter().any(|p| p == "computer:use"));
    // The model is still offered the sandbox tools.
    assert!(
        super::platform_tools()
            .iter()
            .any(|t| t.id == "sandbox.exec")
    );
}

#[test]
fn every_global_tool_is_in_the_registry() {
    let ids: Vec<&str> = super::platform_tools().iter().map(|t| t.id).collect();
    for id in super::PORTED {
        assert!(ids.contains(&id), "{id}");
    }
    assert!(super::LEFT_OUT.is_empty());
    let permissions = super::list_tool_permissions();
    for key in [
        "tickets:read",
        "tickets:create",
        "sheets:read",
        "sheets:update",
        "boards:read",
        "merge_issues:read",
        "merge_pull_requests:review",
        "merge_connections:read",
        "analytics:read",
        "browser:use",
    ] {
        assert!(permissions.iter().any(|p| p == key), "{key}");
    }
}

#[tokio::test]
async fn work_is_shown_from_the_item_itself() {
    let c = ctx(&["sheets:read"], "u_work");
    let args = json!({ "kind": "sheet", "id": "sht_t", "finding": "Two renewals are at risk",
        "points": [{ "label": "Nordic Foods", "range": "E3" }] });
    let answer = execute_tool(&c, "show_work", &args).await.unwrap();
    assert_eq!(answer["ok"], true, "{answer}");
    let marker = super::shown_visual_marker("show_work", &args, &answer).unwrap();
    let (_, visuals) = super::extract_visuals(&marker);
    assert_eq!(visuals[0]["type"], "work");
    assert_eq!(visuals[0]["title"], "Renewals");
    assert_eq!(visuals[0]["size"], 9);
    assert_eq!(visuals[0]["preview"][1][0], "Acme");
    assert_eq!(visuals[0]["points"][0]["range"], "E3");

    // An id that does not exist, cells that are none, a kind it has no grant for.
    for (bad, says) in [
        (json!({ "kind": "sheet", "id": "nope" }), "not found"),
        (
            json!({ "kind": "sheet", "id": "sht_t", "points": [{ "label": "x", "range": "row 3" }] }),
            "E3 or B2:C9",
        ),
        (json!({ "kind": "board", "id": "brd_t" }), "no access"),
    ] {
        let answer = execute_tool(&c, "show_work", &bad).await.unwrap();
        assert_eq!(answer["ok"], false);
        assert!(answer["error"].as_str().unwrap().contains(says), "{answer}");
        assert!(super::shown_visual_marker("show_work", &bad, &answer).is_none());
    }
}

#[tokio::test]
async fn the_chat_hears_of_the_work_while_it_is_being_made() {
    let hub = std::sync::Arc::new(weldsuite_ports::RecordingRealtime::default());
    let mut c = ctx(&["sheets:read", "sheets:create", "sheets:update"], "u_live");
    c.realtime = Some(hub.clone());
    c.conversation_id = Some("conv_1".into());
    c.events = Some(super::EventSink {
        publisher: weldsuite_events::EntityEventPublisher::new(
            None,
            weldsuite_events::TaskTracker::new(),
        ),
        context: weldsuite_events::EventContext::new(
            "org_live",
            "u_live",
            weldsuite_events::EventSource::System,
        ),
    });
    let write = json!({ "spreadsheetId": "sht_t", "range": "E3", "values": [[3200]] });
    execute_tool(&c, "write_spreadsheet_range", &write)
        .await
        .unwrap();
    // Reading says nothing.
    execute_tool(
        &c,
        "read_spreadsheet_range",
        &json!({ "spreadsheetId": "sht_t" }),
    )
    .await
    .unwrap();
    let sent = hub.messages();
    assert_eq!(sent.len(), 1, "{sent:?}");
    assert_eq!(sent[0].channel, "workspace:org_live");
    let payload = &sent[0].payload;
    assert_eq!(payload["topic"], "inbox.u_live");
    assert_eq!(payload["event"], "weldagent.work");
    assert_eq!(payload["data"]["conversationId"], "conv_1");
    assert_eq!(payload["data"]["work"]["id"], "sht_t");
    assert!(payload["data"]["at"]["range"].is_string());
    assert_eq!(payload["data"]["_access"]["userIds"], json!(["u_live"]));
}

/// The pages about a question, from an open teamspace but not from one the
/// person is not in, and nothing at all without the grant.
#[allow(clippy::disallowed_methods, reason = "a test sets up its own rows")]
#[tokio::test]
async fn search_knowledge_answers_from_the_pages_the_person_may_open() {
    let Ok(url) = std::env::var("WELDSUITE_TEST_TENANT_URL") else {
        eprintln!("WELDSUITE_TEST_TENANT_URL not set; skipping");
        return;
    };
    let mut c = ctx(&["knowledge:read"], "u_pages");
    c.db = sqlx::PgPool::connect(&url).await.unwrap();
    let stamp = time::OffsetDateTime::now_utc().unix_timestamp_nanos();
    let word = format!("zaagblad{stamp}");
    for (kind, visibility) in [("open", "open"), ("shut", "private")] {
        let space = format!("ks_{kind}{stamp}");
        sqlx::query(
            "insert into knowledge_spaces (id, name, kind, visibility) values ($1, $1, 'team', $2)",
        )
        .bind(&space)
        .bind(visibility)
        .execute(&c.db)
        .await
        .unwrap();
        let line = format!("Sharpen the {word} every Friday ({kind})");
        sqlx::query(
            "insert into knowledge_pages (id, space_id, title, content_json, content_text) \
             values ($1, $2, 'Workshop', $3, $4)",
        )
        .bind(format!("kpag_{kind}{stamp}"))
        .bind(&space)
        .bind(json!([{ "type": "paragraph", "content": [{ "type": "text", "text": line }] }]))
        .bind(&line)
        .execute(&c.db)
        .await
        .unwrap();
    }
    let query = json!({ "query": format!("When do we sharpen the {word}?") });
    let found = execute_tool(&c, "search_knowledge", &query).await.unwrap();
    let pages = found["pages"].as_array().unwrap();
    let page = pages
        .iter()
        .find(|page| page["text"].as_str().unwrap_or_default().contains(&word))
        .expect("the open page");
    assert_eq!(page["url"], format!("/weldknow/page/kpag_open{stamp}"));
    assert!(!found.to_string().contains(&format!("kpag_shut{stamp}")));
    sqlx::query("delete from knowledge_pages where id like '%' || $1")
        .bind(stamp.to_string())
        .execute(&c.db)
        .await
        .unwrap();
    sqlx::query("delete from knowledge_spaces where id like '%' || $1")
        .bind(stamp.to_string())
        .execute(&c.db)
        .await
        .unwrap();

    let without = ctx(&["people:read"], "u_pages");
    assert!(matches!(
        execute_tool(&without, "search_knowledge", &query).await,
        Err(ToolError::UnknownTool(_))
    ));
}
