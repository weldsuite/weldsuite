//! `show_work`: the agent shows something in the workspace it made or worked
//! on (a spreadsheet, a presentation, a board). The chat draws a card for it
//! and opens the item itself next to the conversation, at the cells the agent
//! points at.
//!
//! Unlike the other display tools ([`super::visual_tools`]) it reads the item
//! first, as the person the agent works for: an id that does not exist or that
//! they may not open is never shown, and the name, the size and the few cells
//! on the card come from the item, not from the model.
//!
//! A write to a spreadsheet leaves a `work-change` visual the same way
//! ([`change_visual`]), so the person sees which cells changed and can put
//! them back.

use serde_json::{Map, Value, json};

use super::{ToolContext, ToolSpec, agent_has_grants, effective_agent_permissions, modules};

/// The tool's id.
pub(super) const SHOW_WORK: &str = "agent.show_work";

const UNAVAILABLE: &str = "Showing this is not available to agents here";

/// What the tool tells the model once the item is on screen.
const SHOWN_HINT: &str = "It is open next to the chat now. Do not repeat its contents. Say in one or two sentences what matters. \
In a spreadsheet, write each number or name you mention as a link to its cells, like [\u{20ac} 3,200](#E3) or [these eight](#Renewals!B2:B9), so the user can click to see it.";

/// The cells of a spreadsheet the card shows (`workPreviewRows`, `workPreviewColumns`).
const PREVIEW_RANGE: &str = "A1:E6";
/// The most characters of one of those cells.
const PREVIEW_CHARS: usize = 60;
/// Cells a change carries to be undone from the chat at most (`MAX_BEFORE_CELLS` of the room).
const MAX_UNDO_CELLS: usize = 200;

/// The grants of which one lets an agent show a kind of item: what it may
/// read, or make itself.
fn grants_for(kind: &str) -> [&'static str; 2] {
    match kind {
        "presentation" => ["presentations:read", "presentations:create"],
        "board" => ["boards:read", "boards:create"],
        _ => ["sheets:read", "sheets:create"],
    }
}

pub(super) fn spec() -> ToolSpec {
    ToolSpec {
        id: SHOW_WORK,
        name: "show_work",
        description: concat!(
            "Show the user a spreadsheet, presentation or board: it opens next to the chat, live. ",
            "Use it after you made or changed one, or when the answer is in one. ",
            "Lead with what you found: give the finding as a sentence, the places to look at as points, ",
            "and what you could do next as buttons. Only use ids your tools returned."
        ),
        required_permissions: &[],
        parameters: json!({
            "type": "object",
            "properties": {
                "kind": { "type": "string", "enum": ["sheet", "presentation", "board"],
                    "description": "sheet: a spreadsheet · presentation: slides · board: a whiteboard." },
                "id": { "type": "string", "minLength": 1, "maxLength": 64, "description": "The id your tools returned for it." },
                "finding": { "type": "string", "maxLength": 160,
                    "description": "The one thing that matters in it, as a short sentence, e.g. \"Two renewals are at risk\"." },
                "detail": { "type": "string", "maxLength": 300, "description": "One sentence more on the finding." },
                "points": { "type": "array", "maxItems": 8, "items": { "type": "object", "properties": {
                    "label": { "type": "string", "minLength": 1, "maxLength": 120, "description": "What to look at there, e.g. \"Nordic Foods pays 18% less\"." },
                    "range": { "type": "string", "maxLength": 32, "description": "Spreadsheet: the cells, e.g. E3 or B2:C9." },
                    "tab": { "type": "string", "maxLength": 200, "description": "Spreadsheet: the tab name; default the first tab." },
                    "slide": { "type": "integer", "minimum": 1, "description": "Presentation: the slide number." },
                }, "required": ["label"] },
                    "description": "The places to walk the user through, in order." },
                "next": { "type": "array", "maxItems": 3, "items": { "type": "object", "properties": {
                    "label": { "type": "string", "minLength": 1, "maxLength": 40, "description": "The button, e.g. \"Find out why\"." },
                    "prompt": { "type": "string", "minLength": 1, "maxLength": 300, "description": "What the user says to you when they press it." },
                }, "required": ["label", "prompt"] },
                    "description": "What you could do next, best first. Only what your tools can do." },
            },
            "required": ["kind", "id"],
        }),
    }
}

/// `E3` or `B2:C9`.
fn is_cell_range(text: &str) -> bool {
    let is_cell = |cell: &str| {
        let digits = cell.trim_start_matches(|c: char| c.is_ascii_uppercase());
        let letters = cell.len() - digits.len();
        (1..=3).contains(&letters)
            && (1..=7).contains(&digits.len())
            && !digits.starts_with('0')
            && digits.chars().all(|c| c.is_ascii_digit())
    };
    let mut cells = text.split(':');
    let one = cells.next().is_some_and(is_cell);
    let two = cells.next().is_none_or(is_cell);
    one && two && cells.next().is_none()
}

/// `0` → `A`, `26` → `AA`.
fn column_name(mut column: u64) -> String {
    let mut name = String::new();
    loop {
        let letter = u8::try_from(column % 26).unwrap_or_default();
        name.insert(0, char::from(b'A' + letter));
        if column < 26 {
            return name;
        }
        column = column / 26 - 1;
    }
}

/// The room's `{ r1, c1, r2, c2 }` as `B2:C9`, or `E3` for one cell.
fn a1(range: &Value) -> Option<String> {
    let at = |key: &str| range[key].as_u64();
    let cell = |row: u64, column: u64| format!("{}{}", column_name(column), row + 1);
    let first = cell(at("r1")?, at("c1")?);
    let last = cell(at("r2")?, at("c2")?);
    Some(if first == last {
        first
    } else {
        format!("{first}:{last}")
    })
}

fn refused(why: &str) -> Value {
    json!({ "ok": false, "error": format!("Nothing was shown: {why}") })
}

/// The first rows of a spreadsheet, short enough for a card, without the
/// empty rows and columns at their end.
fn preview_of(read: &Value) -> Vec<Vec<Value>> {
    let mut rows: Vec<Vec<Value>> = read["values"]
        .as_array()
        .into_iter()
        .flatten()
        .map(|row| {
            row.as_array()
                .into_iter()
                .flatten()
                .map(|cell| match cell.as_str() {
                    Some(text) => json!(text.chars().take(PREVIEW_CHARS).collect::<String>()),
                    None => cell.clone(),
                })
                .collect()
        })
        .collect();
    while rows
        .last()
        .is_some_and(|row| row.iter().all(Value::is_null))
    {
        rows.pop();
    }
    let used = |row: &Vec<Value>| row.iter().rposition(|cell| !cell.is_null());
    let width = rows
        .iter()
        .filter_map(used)
        .max()
        .map_or(0, |last| last + 1);
    for row in &mut rows {
        row.truncate(width);
    }
    rows
}

/// What the item itself says: its name, its size and, for a spreadsheet, its
/// first cells. `Err` is why it cannot be shown.
async fn look_up(ctx: &ToolContext, args: &Value) -> Result<Map<String, Value>, String> {
    let id = args["id"].as_str();
    let kind = args["kind"].as_str().unwrap_or_default();
    let (module, op) = match kind {
        "presentation" => ("presentations", "read"),
        "board" => ("boards", "read"),
        _ => ("sheets", "tabs"),
    };
    let item = modules::call(ctx, module, op, id, json!({}), UNAVAILABLE).await;
    if let Some(error) = item["error"].as_str() {
        return Err(error.to_owned());
    }
    let mut facts = Map::new();
    if let Some(name) = item["name"].as_str().filter(|name| !name.trim().is_empty()) {
        facts.insert("title".into(), json!(name));
    }
    if kind == "presentation"
        && let Some(slides) = item["outline"]["slides"]
            .as_array()
            .or_else(|| item["outline"].as_array())
    {
        facts.insert("size".into(), json!(slides.len()));
    }
    if kind == "sheet" {
        let first = item["tabs"]
            .as_array()
            .and_then(|tabs| tabs.iter().find(|tab| tab["hidden"] != json!(true)));
        if let Some(last) = first.and_then(|tab| tab["used"]["r2"].as_u64()) {
            facts.insert("size".into(), json!(last + 1));
        }
        let range = json!({ "range": PREVIEW_RANGE });
        let read = modules::call(ctx, "sheets", "read", id, range, UNAVAILABLE).await;
        let preview = preview_of(&read);
        if !preview.is_empty() {
            facts.insert("preview".into(), json!(preview));
        }
    }
    Ok(facts)
}

/// What is wrong with the places the agent points at.
fn point_problem(args: &Value) -> Option<String> {
    let points = args["points"].as_array()?;
    points.iter().enumerate().find_map(|(i, point)| {
        point["range"]
            .as_str()
            .filter(|range| !is_cell_range(range))
            .map(|_| {
                format!("points.{i}.range: Expected cells like E3 or B2:C9. Fix it and call again.")
            })
    })
}

/// Runs `show_work`. The answer's `item` goes into the visual
/// ([`super::visual_tools::shown_visual_marker`]).
pub(super) async fn execute(ctx: &ToolContext, args: &Value) -> Value {
    let kind = args["kind"].as_str().unwrap_or_default();
    let grants =
        effective_agent_permissions(&ctx.agent_permissions, ctx.actor_permissions.as_deref());
    if !grants_for(kind)
        .iter()
        .any(|key| agent_has_grants(&grants, &[key]))
    {
        return refused("you have no access to this kind of item.");
    }
    if let Some(problem) = point_problem(args) {
        return refused(&problem);
    }
    match look_up(ctx, args).await {
        Ok(item) => json!({ "ok": true, "shownToUser": true, "item": item, "hint": SHOWN_HINT }),
        Err(why) => refused(&why),
    }
}

/// The `work-change` visual of a spreadsheet write that succeeded, or `None`
/// for any other call. `args` are the write's; `answer` is the module's.
pub(super) fn change_visual(name: &str, args: &Value, answer: &Value) -> Option<Value> {
    if name != "write_spreadsheet_range" || answer["ok"] != json!(true) {
        return None;
    }
    let mut change = Map::new();
    change.insert("type".into(), json!("work-change"));
    change.insert("changeId".into(), json!(weldsuite_kit::generate_id("chg")));
    change.insert("kind".into(), json!("sheet"));
    change.insert("id".into(), args["spreadsheetId"].clone());
    change.insert("range".into(), json!(a1(&answer["range"])?));
    for (key, from) in [("title", "name"), ("tab", "tabName")] {
        if answer[from].is_string() {
            change.insert(key.into(), answer[from].clone());
        }
    }
    let cells: usize = args["values"].as_array().map_or(0, |rows| {
        rows.iter().map(|r| r.as_array().map_or(0, Vec::len)).sum()
    });
    if answer["before"].is_array() && cells <= MAX_UNDO_CELLS {
        change.insert("before".into(), answer["before"].clone());
        change.insert("after".into(), args["values"].clone());
    }
    if args["proposal"] == json!(true) {
        change.insert("proposal".into(), json!(true));
    }
    Some(Value::Object(change))
}

/// The item a call just made or changed, as the chat of the person hears it
/// while the agent is still working: `{ conversationId?, work, at? }`. `None`
/// for any other call, and in a room.
fn progress_of(ctx: &ToolContext, name: &str, args: &Value, answer: &Value) -> Option<Value> {
    if ctx.channel_id.is_some() || answer["error"].is_string() {
        return None;
    }
    let (kind, id) = match name {
        "create_spreadsheet" => ("sheet", &answer["id"]),
        "write_spreadsheet_range" => ("sheet", &args["spreadsheetId"]),
        "create_presentation" => ("presentation", &answer["id"]),
        "add_slides" | "update_presentation" => ("presentation", &args["presentationId"]),
        "create_board" => ("board", &answer["id"]),
        "add_to_board" | "update_board" => ("board", &args["boardId"]),
        _ => return None,
    };
    let mut work = Map::new();
    work.insert("type".into(), json!("work"));
    work.insert("kind".into(), json!(kind));
    work.insert("id".into(), json!(id.as_str()?));
    if let Some(title) = answer["name"].as_str() {
        work.insert("title".into(), json!(title));
    }
    let mut event = Map::new();
    if let Some(conversation) = &ctx.conversation_id {
        event.insert("conversationId".into(), json!(conversation));
    }
    event.insert("work".into(), Value::Object(work));
    if name == "write_spreadsheet_range"
        && let Some(range) = a1(&answer["range"])
    {
        event.insert(
            "at".into(),
            json!({ "range": range, "tab": answer["tabName"] }),
        );
    }
    Some(Value::Object(event))
}

/// Tells the person's own chat what the agent is working on, so it opens
/// while it is being made. Never fails.
pub(super) async fn announce(ctx: &ToolContext, name: &str, args: &Value, answer: &Value) {
    let (Some(realtime), Some(events)) = (&ctx.realtime, &ctx.events) else {
        return;
    };
    let Some(event) = progress_of(ctx, name, args, answer) else {
        return;
    };
    // The event context carries the key the gateway knows the workspace by.
    let message = weldsuite_ports::RealtimeMessage::personal(
        &events.context.workspace_id,
        &format!("inbox.{}", ctx.actor_user_id),
        "weldagent.work",
        event,
        &ctx.actor_user_id,
    );
    if let Err(error) = realtime.publish_boxed(&message).await {
        tracing::warn!(%error, "[weldagent/tools] could not show the work in progress");
    }
}

/// The visuals a room message carries: everyone in the room reads those, also
/// people who may not open the item, so the cells on a card stay out and a
/// change is not shown.
pub fn for_room(visuals: Vec<Value>) -> Vec<Value> {
    visuals
        .into_iter()
        .filter(|visual| visual["type"] != "work-change")
        .map(|mut visual| {
            if visual["type"] == "work"
                && let Some(work) = visual.as_object_mut()
            {
                work.remove("preview");
            }
            visual
        })
        .collect()
}

/// An answer without its links to cells (`dropCellLinks`): `[€ 3,200](#E3)`
/// reads `€ 3,200` where nothing can point at them.
pub fn drop_cell_links(text: &str) -> String {
    let mut out = String::with_capacity(text.len());
    let mut rest = text;
    while let Some(at) = rest.find("](#") {
        let end = rest[at + 3..].find([')', '\n']);
        let label = rest[..at].rfind(['[', ']', '\n']);
        let link = match (label, end) {
            (Some(open), Some(end))
                if rest.as_bytes()[open] == b'['
                    && rest.as_bytes()[at + 3 + end] == b')'
                    && open + 1 < at =>
            {
                let target = &rest[at + 3..at + 3 + end];
                let cells = target.rsplit('!').next().unwrap_or_default();
                is_cell_range(cells).then_some((open, at + 3 + end + 1))
            }
            _ => None,
        };
        if let Some((open, after)) = link {
            out.push_str(&rest[..open]);
            out.push_str(&rest[open + 1..at]);
            rest = &rest[after..];
        } else {
            out.push_str(&rest[..at + 3]);
            rest = &rest[at + 3..];
        }
    }
    out.push_str(rest);
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn ranges_read_like_a_spreadsheet() {
        assert_eq!(
            a1(&json!({ "r1": 2, "c1": 4, "r2": 2, "c2": 4 })).as_deref(),
            Some("E3")
        );
        assert_eq!(
            a1(&json!({ "r1": 0, "c1": 25, "r2": 8, "c2": 26 })).as_deref(),
            Some("Z1:AA9")
        );
        assert_eq!(column_name(701), "ZZ");
        assert_eq!(column_name(702), "AAA");
        for good in ["E3", "B2:C9", "AAA1048576"] {
            assert!(is_cell_range(good), "{good}");
        }
        for bad in [
            "", "e3", "E0", "E", "3", "E3:", "E3:F4:G5", "ABCD1", "Tab!E3",
        ] {
            assert!(!is_cell_range(bad), "{bad}");
        }
    }

    #[test]
    fn a_card_shows_the_used_cells_only() {
        let read = json!({ "values": [["Customer", "Now", null], ["Acme", 1200, null], [null, null, null]] });
        assert_eq!(
            preview_of(&read),
            vec![
                vec![json!("Customer"), json!("Now")],
                vec![json!("Acme"), json!(1200)]
            ]
        );
        assert!(preview_of(&json!({ "error": "no" })).is_empty());
        let long = json!({ "values": [["x".repeat(500)]] });
        assert_eq!(
            preview_of(&long)[0][0].as_str().map(str::len),
            Some(PREVIEW_CHARS)
        );
    }

    #[test]
    fn a_write_leaves_a_change_that_can_be_undone() {
        let args = json!({ "spreadsheetId": "sht_1", "values": [[3200]], "proposal": true });
        let answer = json!({ "ok": true, "name": "Renewals", "tabName": "Sheet1", "before": [["=D3"]],
            "range": { "r1": 2, "c1": 4, "r2": 2, "c2": 4 } });
        let change = change_visual("write_spreadsheet_range", &args, &answer).unwrap();
        assert_eq!(change["type"], "work-change");
        assert_eq!(change["range"], "E3");
        assert_eq!(change["tab"], "Sheet1");
        assert_eq!(change["before"], json!([["=D3"]]));
        assert_eq!(change["after"], json!([[3200]]));
        assert_eq!(change["proposal"], true);

        let mut large = answer.clone();
        large.as_object_mut().unwrap().remove("before");
        let change = change_visual("write_spreadsheet_range", &args, &large).unwrap();
        assert!(change.get("after").is_none());
        let failed = json!({ "error": "You can only view this" });
        assert!(change_visual("write_spreadsheet_range", &args, &failed).is_none());
        assert!(change_visual("read_spreadsheet_range", &args, &answer).is_none());
    }

    #[test]
    fn a_room_never_gets_the_cells() {
        let shown = for_room(vec![
            json!({ "type": "work", "kind": "sheet", "id": "sht_1", "preview": [["Salary"]] }),
            json!({ "type": "work-change", "id": "sht_1" }),
            json!({ "type": "chart" }),
        ]);
        assert_eq!(shown.len(), 2);
        assert!(shown[0].get("preview").is_none());
        assert_eq!(shown[1]["type"], "chart");
    }

    #[test]
    fn links_to_cells_read_as_their_text() {
        assert_eq!(
            drop_cell_links("Acme pays [\u{20ac} 3,200](#E3), see [these](#Q1 plan!B2:C9)."),
            "Acme pays \u{20ac} 3,200, see these."
        );
        for same in [
            "[docs](https://x.test/#E3)",
            "[top](#intro)",
            "a](#E3)",
            "[open](#E3",
            "plain",
            "[x]\n](#E3)",
        ] {
            assert_eq!(drop_cell_links(same), same);
        }
    }
}
