//! The spreadsheets the person points at (AGENT-015): the open sheet and the
//! ones tagged in the chat get the persona the sheet tools, limited to those
//! sheets, with the person's own `sheets:*` permissions.

use super::*;

fn sheet_chat() -> Value {
    json!({
        "messages": [{ "role": "user", "content": "Total column B of <@sheet:sht_tag|Budget>" }],
        "context": { "sheet": { "id": "sht_open", "name": "Sales", "tab": "Q4", "selection": "B2:B9" } },
    })
}

fn system_of(call: &weldsuite_ai::fake::FakeCall) -> String {
    call.body["messages"][0]["content"]
        .as_str()
        .unwrap_or_default()
        .to_owned()
}

#[tokio::test]
async fn the_persona_reads_the_open_and_tagged_sheets_and_no_others() {
    let Some(tenant) = tenant() else { return };
    crate::tools::module_tools_tests::install_fake();
    let fake = FakeProvider::new()
        .reply_tool_call(
            "read_spreadsheet_range",
            &json!({ "spreadsheetId": "sht_open" }),
        )
        .reply_tool_call(
            "read_spreadsheet_range",
            &json!({ "spreadsheetId": "sht_other" }),
        )
        .reply_text("Done");
    // Its own caller: the module stand-in is shared by tests running in
    // parallel, and the next test reads sheets as `user_me` ten times.
    let router = app_as(
        tenant,
        Some(Ai::fake(config(), fake.clone())),
        &["agents:read", "weldagent:use", "sheets:read"],
        "user_sheet_reader",
    );
    let (status, text, _) = post(&router, "/ai/chat", &sheet_chat()).await;
    assert_eq!(status, StatusCode::OK, "{text}");
    assert_eq!(json_of(&text)["data"]["text"], "Done");

    let calls = fake.calls();
    assert_eq!(calls.len(), 3);
    // Reading only: the person may not update sheets.
    assert_eq!(
        lookup_tool_names(&calls[0]),
        ["list_spreadsheet_tabs", "read_spreadsheet_range"]
    );
    let system = system_of(&calls[0]);
    assert!(system.contains("spreadsheetId sht_open"), "{system}");
    assert!(
        system.contains("\"Budget\" (spreadsheetId sht_tag)"),
        "{system}"
    );
    assert!(system.contains("You cannot change them"), "{system}");
    // The open sheet's read reached the sheets module as the person; the other did not.
    let reached = crate::tools::module_tools_tests::calls_of("user_sheet_reader");
    assert_eq!(reached.len(), 1, "{reached:?}");
    assert_eq!(reached[0].2.as_deref(), Some("sht_open"));
    let last = calls[2].body["messages"].to_string();
    assert!(
        last.contains("only work in the spreadsheet the user has open or tagged"),
        "{last}"
    );
}

#[tokio::test]
async fn the_persona_writes_only_with_the_update_permission_and_takes_ten_steps() {
    let Some(tenant) = tenant() else { return };
    crate::tools::module_tools_tests::install_fake();
    let mut fake = FakeProvider::new();
    for _ in 0..9 {
        fake = fake.reply_tool_call(
            "list_spreadsheet_tabs",
            &json!({ "spreadsheetId": "sht_open" }),
        );
    }
    let fake = fake.reply_text("Checked");
    let router = app(
        tenant,
        Some(Ai::fake(config(), fake.clone())),
        &[
            "agents:read",
            "weldagent:use",
            "sheets:read",
            "sheets:update",
        ],
    );
    let (status, text, _) = post(&router, "/ai/chat", &sheet_chat()).await;
    assert_eq!(status, StatusCode::OK, "{text}");
    assert_eq!(json_of(&text)["data"]["text"], "Checked");
    let calls = fake.calls();
    // Ten model requests, not six.
    assert_eq!(calls.len(), 10);
    assert_eq!(
        lookup_tool_names(&calls[0]),
        [
            "list_spreadsheet_tabs",
            "read_spreadsheet_range",
            "write_spreadsheet_range"
        ]
    );
    assert!(system_of(&calls[0]).contains("write_spreadsheet_range writes rows of values"));
}

#[tokio::test]
async fn without_a_sheet_or_the_permission_the_persona_has_no_sheet_tools() {
    let Some(tenant) = tenant() else { return };
    // A sheet is open, but the person may not read sheets.
    let fake = FakeProvider::new().reply_text("No");
    let router = app(tenant.clone(), Some(Ai::fake(config(), fake.clone())), &USE);
    let (status, _, _) = post(&router, "/ai/chat", &sheet_chat()).await;
    assert_eq!(status, StatusCode::OK);
    assert!(lookup_tool_names(&fake.calls()[0]).is_empty());
    assert!(!system_of(&fake.calls()[0]).contains("SPREADSHEETS"));
    // They may, but point at none.
    let fake = FakeProvider::new().reply_text("No");
    let router = app(
        tenant,
        Some(Ai::fake(config(), fake.clone())),
        &["agents:read", "weldagent:use", "sheets:read"],
    );
    let (status, _, _) = post(&router, "/ai/chat", &hello()).await;
    assert_eq!(status, StatusCode::OK);
    assert!(lookup_tool_names(&fake.calls()[0]).is_empty());
}

#[tokio::test]
async fn the_persona_makes_a_spreadsheet_and_shows_it() {
    let Some(tenant) = tenant() else { return };
    crate::tools::module_tools_tests::install_fake();
    let fake = FakeProvider::new()
        .reply_tool_call(
            "create_spreadsheet",
            &json!({ "name": "Renewals", "values": [["Customer", "Now"]] }),
        )
        .reply_tool_call(
            "write_spreadsheet_range",
            &json!({ "spreadsheetId": "sht_t", "range": "E3", "values": [[3200]] }),
        )
        .reply_tool_call(
            "show_work",
            &json!({ "kind": "sheet", "id": "sht_t", "finding": "Two renewals are at risk" }),
        )
        .reply_text("Acme pays [3200](#E3).");
    let router = app_as(
        tenant,
        Some(Ai::fake(config(), fake.clone())),
        &[
            "agents:read",
            "weldagent:use",
            "sheets:read",
            "sheets:create",
            "sheets:update",
        ],
        "user_sheet_maker",
    );
    let (status, text, _) = post(&router, "/ai/chat", &hello()).await;
    assert_eq!(status, StatusCode::OK, "{text}");
    let reply = json_of(&text)["data"]["text"]
        .as_str()
        .unwrap_or_default()
        .to_owned();
    let (_, visuals) = crate::tools::extract_visuals(&reply);
    let types: Vec<&str> = visuals.iter().filter_map(|v| v["type"].as_str()).collect();
    assert_eq!(types, ["work-change", "work"], "{reply}");
    assert_eq!(visuals[1]["title"], "Renewals");
    let reached = crate::tools::module_tools_tests::calls_of("user_sheet_maker");
    assert_eq!(reached[0].1, "create");
    assert_eq!(reached[1].1, "write");
    // The next turn may work in what it showed.
    let shown = crate::assistant::tags::shown_sheets(&[("assistant".to_owned(), reply)]);
    assert_eq!(shown, [("sht_t".to_owned(), Some("Renewals".to_owned()))]);
}

#[tokio::test]
async fn the_persona_draws_on_the_whiteboard_it_makes_and_shows_it() {
    let Some(tenant) = tenant() else { return };
    crate::tools::module_tools_tests::install_fake();
    let content = json!({
        "items": [
            { "key": "a", "type": "shape", "text": "Bill" },
            { "key": "b", "type": "shape", "text": "Payment" },
        ],
        "lines": [{ "from": "a", "to": "b" }],
    });
    let fake = FakeProvider::new()
        .reply_tool_call(
            "create_board",
            &json!({ "name": "Cost flow", "content": content }),
        )
        .reply_tool_call("show_work", &json!({ "kind": "board", "id": "brd_t" }))
        .reply_text("The flow is on the board.");
    let router = app_as(
        tenant,
        Some(Ai::fake(config(), fake.clone())),
        &[
            "agents:read",
            "weldagent:use",
            "boards:read",
            "boards:create",
        ],
        "user_board_maker",
    );
    let (status, text, _) = post(&router, "/ai/chat", &hello()).await;
    assert_eq!(status, StatusCode::OK, "{text}");
    let reply = json_of(&text)["data"]["text"]
        .as_str()
        .unwrap_or_default()
        .to_owned();
    let (_, visuals) = crate::tools::extract_visuals(&reply);
    assert_eq!(visuals[0]["kind"], "board", "{reply}");
    assert_eq!(visuals[0]["title"], "Cost flow");
    // The boxes and the arrow went on the board, not only its name.
    let reached = crate::tools::module_tools_tests::calls_of("user_board_maker");
    assert_eq!(reached[0].1, "create");
    assert_eq!(reached[1].1, "add");
    assert_eq!(reached[1].2.as_deref(), Some("brd_t"));
    assert_eq!(reached[1].3["spec"], content);
    let call = &fake.calls()[0];
    assert!(system_of(call).contains("WHITEBOARDS"));
    // Without the permission to change boards it only makes and reads them.
    let offered = lookup_tool_names(call);
    assert!(offered.contains(&"create_board".to_owned()), "{offered:?}");
    assert!(!offered.contains(&"add_to_board".to_owned()), "{offered:?}");
}

#[test]
fn a_tag_names_the_sheet_once_and_the_open_sheet_leads() {
    use crate::assistant::persona::{OpenSheet, PersonaSheets, open_sheet_instructions};
    let messages = vec![
        (
            "user".to_owned(),
            "<@sheet:s1|A> and <@sheet:s2> and <@task:t1|T> and <@sheet:s1|A>".to_owned(),
        ),
        ("assistant".to_owned(), "<@sheet:s3|Nope>".to_owned()),
    ];
    let tagged = crate::assistant::tags::tagged_sheets(&messages);
    assert_eq!(
        tagged,
        [
            ("s1".to_owned(), Some("A".to_owned())),
            ("s2".to_owned(), None)
        ]
    );
    let sheets = PersonaSheets {
        open: Some(OpenSheet {
            id: "s2".into(),
            ..OpenSheet::default()
        }),
        tagged,
        ..PersonaSheets::default()
    };
    assert_eq!(sheets.ids(), ["s2", "s1"]);
    let note = open_sheet_instructions("sht_1", Some(" Sales "), Some("Q4"), None);
    assert!(
        note.contains("\"Sales\" open (spreadsheetId sht_1), on the tab \"Q4\"."),
        "{note}"
    );
}
