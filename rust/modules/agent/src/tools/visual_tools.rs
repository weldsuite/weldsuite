//! Display tools (`packages/domains/agent/src/visual-tools.ts`, ADR
//! AGENT-017): the model shows a chart, stat tiles, a table, record cards, or
//! a list of tasks, meetings, tickets, emails, invoices, pipeline stages,
//! progress or activity by calling one with a spec. The tool only checks the
//! spec; the loop puts the visual into the reply as a marker
//! (`\u{1e}visual:{json}\u{1e}`, the contract in
//! `@weldsuite/app-api-client/schemas/chat-visuals`) and each client draws it.
//! They read and change nothing, but `show_work`, which looks up the item it
//! shows ([`super::work_tools`]). The general ones (chart, stats, table,
//! records) show anything, so every agent has them; a dedicated one comes
//! with a lookup that feeds it ([`is_fed`]).

use serde_json::{Map, Value, json};

use super::work_tools::drop_cell_links;
use super::{ToolError, ToolSpec};

/// The record separator a marker sits between.
const MARKER: char = '\u{1e}';
const VISUAL_PREFIX: &str = "visual:";

/// What the tool tells the model once a visual is on screen (`SHOWN_HINT`).
const SHOWN_HINT: &str = "The visual is on screen now, where you called the tool. Do not repeat its numbers as a list or markdown table; \
add at most a sentence or two on what stands out.";

/// The record types a card may show (`SEARCH_ENTITY_TYPES`).
const ENTITY_TYPES: [&str; 30] = [
    "contact",
    "customer",
    "lead",
    "opportunity",
    "ticket",
    "article",
    "knowledge_page",
    "product",
    "invoice",
    "bill",
    "project",
    "task",
    "sheet",
    "board",
    "domain",
    "merge_issue",
    "merge_pull_request",
    "document",
    "form",
    "drive_file",
    "conversation",
    "meeting",
    "sign_envelope",
    "warehouse",
    "workflow",
    "agent",
    "reach_campaign",
    "chat_channel",
    "data_list",
    "panel_project",
];

/// The ids of the display tools (`VISUAL_TOOL_IDS`).
pub const VISUAL_TOOL_IDS: [&str; 13] = [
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
];

pub(super) fn is_visual_tool_id(id: &str) -> bool {
    VISUAL_TOOL_IDS.contains(&id)
}

/// The lookups whose results a dedicated display tool shows: it is offered
/// only next to one of them, so a model never gets a list it has nothing to
/// fill with. Empty for every other tool, the general display tools included.
/// Calendar, mail, invoice, deal and activity lookups are not built yet: their
/// display tools wait for them.
fn feeds(id: &str) -> &'static [&'static str] {
    match id {
        "agent.show_tasks" => &["tasks.list"],
        "agent.show_tickets" => &["tickets.list"],
        "agent.show_progress" => &["projects.list"],
        "agent.show_events" => &["calendar.list_events"],
        "agent.show_emails" => &["mail.list_messages"],
        "agent.show_invoices" => &["invoices.list"],
        "agent.show_pipeline" => &["opportunities.list"],
        "agent.show_activity" => &["activities.list"],
        // Something to show: a spreadsheet, a presentation or a board.
        "agent.show_work" => &[
            "sheets.create",
            "sheets.find",
            "sheets.read_range",
            "presentations.create",
            "presentations.find",
            "boards.create",
            "boards.find",
        ],
        _ => &[],
    }
}

/// Whether a tool belongs among `offered`: any tool but a dedicated display
/// tool, and that one only next to a lookup that feeds it.
pub fn is_fed(id: &str, offered: &[&ToolSpec]) -> bool {
    let feeds = feeds(id);
    feeds.is_empty() || offered.iter().any(|tool| feeds.contains(&tool.id))
}

/// The visual type a display tool shows, by its model-facing name.
fn visual_type(name: &str) -> Option<&'static str> {
    match name {
        "show_chart" => Some("chart"),
        "show_stats" => Some("stats"),
        "show_table" => Some("table"),
        "show_records" => Some("records"),
        "show_tasks" => Some("tasks"),
        "show_events" => Some("events"),
        "show_tickets" => Some("tickets"),
        "show_emails" => Some("emails"),
        "show_invoices" => Some("invoices"),
        "show_pipeline" => Some("pipeline"),
        "show_progress" => Some("progress"),
        "show_activity" => Some("activity"),
        "show_work" => Some("work"),
        _ => None,
    }
}

fn format_schema() -> Value {
    json!({
        "type": "object",
        "properties": {
            "style": { "type": "string", "enum": ["number", "currency", "percent", "compact"],
                "description": "number: 1,234.5 · currency: € 1,234 · percent: the value IS the percentage (12.5 → 12.5%) · compact: 1.2K" },
            "currency": { "type": "string", "minLength": 3, "maxLength": 3, "description": "ISO 4217 code for style \"currency\", e.g. \"EUR\"." },
            "decimals": { "type": "integer", "minimum": 0, "maximum": 4, "description": "Fixed number of decimals." },
        },
        "required": ["style"],
        "description": "How numbers are written.",
    })
}

pub(super) fn specs() -> Vec<ToolSpec> {
    vec![
        ToolSpec {
            id: "agent.show_chart",
            name: "show_chart",
            description: concat!(
                "Show the user a chart in the chat. Use it when a picture answers better than words: comparing categories ",
                "(bar), a trend over time (line or area), or parts of a whole (pie or donut, up to 8 slices). ",
                "Use only data your tools returned or the user gave; never invent numbers. ",
                "Give one value per label in each series; keep it to a few series and at most a few dozen labels."
            ),
            required_permissions: &[],
            parameters: json!({
                "type": "object",
                "properties": {
                    "kind": { "type": "string", "enum": ["bar", "line", "area", "pie", "donut"],
                        "description": "bar: compare categories · line/area: a trend over time · pie/donut: parts of one whole (first series only, ≤ 8 slices)." },
                    "title": { "type": "string", "minLength": 1, "maxLength": 120, "description": "What the chart shows, e.g. \"Open tickets per status\"." },
                    "description": { "type": "string", "maxLength": 300, "description": "Optional one-line takeaway under the title." },
                    "caption": { "type": "string", "maxLength": 200, "description": "Optional source or period, e.g. \"Last 30 days\"." },
                    "labels": { "type": "array", "minItems": 1, "maxItems": 200, "items": { "type": "string", "maxLength": 80 },
                        "description": "The categories along the x axis (or the slices), in order." },
                    "series": { "type": "array", "minItems": 1, "maxItems": 8, "items": { "type": "object", "properties": {
                        "name": { "type": "string", "minLength": 1, "maxLength": 60, "description": "Series name, shown in the legend." },
                        "values": { "type": "array", "items": { "type": ["number", "null"] },
                            "description": "One value per label, in the same order; null for a gap." },
                    }, "required": ["name", "values"] } },
                    "stacked": { "type": "boolean", "description": "Bar/area: stack the series instead of placing them side by side." },
                    "horizontal": { "type": "boolean", "description": "Bar: draw the bars horizontally (good for long labels)." },
                    "format": format_schema(),
                },
                "required": ["kind", "title", "labels", "series"],
            }),
        },
        ToolSpec {
            id: "agent.show_stats",
            name: "show_stats",
            description: concat!(
                "Show the user a row of key figures (stat tiles), e.g. revenue, open tickets, win rate, each with an optional ",
                "change vs the previous period. Use it for 1 to 8 headline numbers. ",
                "Use only data your tools returned or the user gave; never invent numbers. "
            ),
            required_permissions: &[],
            parameters: json!({
                "type": "object",
                "properties": {
                    "title": { "type": "string", "minLength": 1, "maxLength": 120 },
                    "items": { "type": "array", "minItems": 1, "maxItems": 8, "items": { "type": "object", "properties": {
                        "label": { "type": "string", "minLength": 1, "maxLength": 60 },
                        "value": { "type": ["number", "string"], "maxLength": 40,
                            "description": "A number (formatted with `format`) or a short text." },
                        "format": format_schema(),
                        "change": { "type": "number",
                            "description": "Change vs the previous period as a percentage, e.g. 12.5 for +12.5% or -3 for -3%." },
                        "changeLabel": { "type": "string", "maxLength": 60, "description": "What the change compares to, e.g. \"vs last month\"." },
                        "positiveIsGood": { "type": "boolean",
                            "description": "False when a rise is bad (costs, churn, open tickets). Defaults to true." },
                    }, "required": ["label", "value"] } },
                },
                "required": ["items"],
            }),
        },
        ToolSpec {
            id: "agent.show_table",
            name: "show_table",
            description: concat!(
                "Show the user a table in the chat, for row-by-row detail that does not fit a chart: several columns per item, ",
                "up to 100 rows. Prefer it over a markdown table when there are more than a few rows or columns. ",
                "Use only data your tools returned or the user gave; never invent numbers. ",
                "Pass columns once and each row as an array of cells in column order."
            ),
            required_permissions: &[],
            parameters: json!({
                "type": "object",
                "properties": {
                    "title": { "type": "string", "minLength": 1, "maxLength": 120 },
                    "columns": { "type": "array", "minItems": 1, "maxItems": 12, "items": { "type": "object", "properties": {
                        "label": { "type": "string", "minLength": 1, "maxLength": 60 },
                        "format": format_schema(),
                        "align": { "type": "string", "enum": ["left", "right", "center"] },
                    }, "required": ["label"] } },
                    "rows": { "type": "array", "minItems": 1, "maxItems": 100,
                        "items": { "type": "array", "items": { "type": ["string", "number", "boolean", "null"], "maxLength": 300 } },
                        "description": "One array per row, one cell per column in column order." },
                },
                "required": ["columns", "rows"],
            }),
        },
        ToolSpec {
            id: "agent.show_records",
            name: "show_records",
            description: concat!(
                "Show the user workspace records as cards they can click to open: tickets, tasks, deals (opportunity), leads, ",
                "projects, invoices and the like. Use it when your answer is a short list of records (up to 20). ",
                "Only use ids your tools returned."
            ),
            required_permissions: &[],
            parameters: json!({
                "type": "object",
                "properties": {
                    "title": { "type": "string", "minLength": 1, "maxLength": 120 },
                    "items": { "type": "array", "minItems": 1, "maxItems": 20, "items": { "type": "object", "properties": {
                        "entityType": { "type": "string", "enum": ENTITY_TYPES,
                            "description": "The kind of record, e.g. \"ticket\", \"task\", \"opportunity\"." },
                        "id": { "type": "string", "minLength": 1, "maxLength": 64, "description": "The record id your tools returned." },
                        "label": { "type": "string", "minLength": 1, "maxLength": 160, "description": "Its name or title." },
                        "subtitle": { "type": "string", "maxLength": 160, "description": "One short line, e.g. the company or assignee." },
                        "status": { "type": "string", "maxLength": 40 },
                        "fields": { "type": "array", "maxItems": 4, "items": { "type": "object", "properties": {
                            "label": { "type": "string", "minLength": 1, "maxLength": 40 },
                            "value": { "type": "string", "maxLength": 80 },
                        }, "required": ["label", "value"] },
                            "description": "Up to 4 key facts, e.g. amount or due date." },
                    }, "required": ["entityType", "id", "label"] } },
                },
                "required": ["items"],
            }),
        },
        ToolSpec {
            id: "agent.show_tasks",
            name: "show_tasks",
            description: concat!(
                "Show the user WeldFlow tasks as a task list they can tick off and open. Use it when your answer is a list of ",
                "tasks: what to do first, what is due or overdue, someone's open tasks (up to 20). ",
                "Put them in the order you advise doing them. Only use tasks list_tasks returned."
            ),
            required_permissions: &[],
            parameters: json!({
                "type": "object",
                "properties": {
                    "title": { "type": "string", "minLength": 1, "maxLength": 120, "description": "What the list is, e.g. \"Do these first\"." },
                    "items": { "type": "array", "minItems": 1, "maxItems": 20, "items": { "type": "object", "properties": {
                        "id": { "type": "string", "minLength": 1, "maxLength": 64, "description": "The task id list_tasks returned." },
                        "number": { "type": "integer", "minimum": 1, "description": "The task number list_tasks returned." },
                        "title": { "type": "string", "minLength": 1, "maxLength": 300, "description": "The task title." },
                        "status": { "type": "string", "maxLength": 30, "description": "Its status as list_tasks returned it, e.g. \"todo\" or \"done\"." },
                        "priority": { "type": "string", "enum": ["low", "medium", "high", "urgent", "critical"] },
                        "dueDate": { "type": "string", "maxLength": 40, "description": "Its due date as list_tasks returned it." },
                        "project": { "type": "string", "maxLength": 120, "description": "The name of its project." },
                    }, "required": ["id", "title"] },
                        "description": "The tasks in the order you advise doing them." },
                },
                "required": ["items"],
            }),
        },
        ToolSpec {
            id: "agent.show_events",
            name: "show_events",
            description: concat!(
                "Show the user meetings and calendar events as a list grouped by day, with a Join button for online meetings. ",
                "Use it when your answer is what is on someone's calendar: today, this week, the next meeting (up to 20). ",
                "Put them in time order. Only use events your lookups returned."
            ),
            required_permissions: &[],
            parameters: json!({
                "type": "object",
                "properties": {
                    "title": { "type": "string", "minLength": 1, "maxLength": 120, "description": "What the list is, e.g. \"This week\"." },
                    "items": { "type": "array", "minItems": 1, "maxItems": 20, "items": { "type": "object", "properties": {
                        "id": { "type": "string", "minLength": 1, "maxLength": 64, "description": "The event or meeting id your lookup returned." },
                        "title": { "type": "string", "minLength": 1, "maxLength": 200, "description": "What the event is called." },
                        "start": { "type": "string", "minLength": 1, "maxLength": 40, "description": "When it starts, as your lookup returned it: an ISO date-time, or a date (2026-12-18) for an all-day event." },
                        "end": { "type": "string", "maxLength": 40, "description": "When it ends, as an ISO date-time." },
                        "allDay": { "type": "boolean" },
                        "location": { "type": "string", "maxLength": 200, "description": "Where: a room, an address or the meeting app." },
                        "joinUrl": { "type": "string", "maxLength": 1000, "description": "The https link to join an online meeting." },
                        "attendees": { "type": "array", "maxItems": 20, "items": { "type": "string", "minLength": 1, "maxLength": 80 }, "description": "The names of who is invited." },
                        "color": { "type": "string", "minLength": 7, "maxLength": 7, "description": "The colour of its calendar, as your lookup returned it, e.g. \"#3b82f6\"." },
                    }, "required": ["title", "start"] },
                        "description": "The events in time order." },
                },
                "required": ["items"],
            }),
        },
        ToolSpec {
            id: "agent.show_tickets",
            name: "show_tickets",
            description: concat!(
                "Show the user helpdesk tickets as a list they can open. Use it when your answer is a list of tickets: ",
                "what to handle first, what is waiting, a customer's tickets (up to 20). ",
                "Put them in the order you advise handling them. Only use tickets list_tickets returned."
            ),
            required_permissions: &[],
            parameters: json!({
                "type": "object",
                "properties": {
                    "title": { "type": "string", "minLength": 1, "maxLength": 120, "description": "What the list is, e.g. \"Handle these first\"." },
                    "items": { "type": "array", "minItems": 1, "maxItems": 20, "items": { "type": "object", "properties": {
                        "id": { "type": "string", "minLength": 1, "maxLength": 64, "description": "The ticket id list_tickets returned." },
                        "number": { "type": "integer", "minimum": 1, "description": "The ticket number list_tickets returned." },
                        "subject": { "type": "string", "minLength": 1, "maxLength": 300, "description": "The ticket subject." },
                        "status": { "type": "string", "maxLength": 30, "description": "Its state as list_tickets returned it, e.g. \"open\" or \"closed\"." },
                        "priority": { "type": "string", "enum": ["low", "medium", "high", "urgent", "critical"] },
                        "customer": { "type": "string", "maxLength": 120, "description": "Who asked: the customer name, or the email when there is none." },
                        "updatedAt": { "type": "string", "maxLength": 40, "description": "When it last changed, as an ISO date-time." },
                    }, "required": ["id", "subject"] },
                        "description": "The tickets in the order you advise handling them." },
                },
                "required": ["items"],
            }),
        },
        ToolSpec {
            id: "agent.show_emails",
            name: "show_emails",
            description: concat!(
                "Show the user emails as an inbox list. Use it when your answer is a list of emails: ",
                "what needs a reply, what came in from someone (up to 20). Only use emails your lookups returned."
            ),
            required_permissions: &[],
            parameters: json!({
                "type": "object",
                "properties": {
                    "title": { "type": "string", "minLength": 1, "maxLength": 120, "description": "What the list is, e.g. \"Needs a reply\"." },
                    "items": { "type": "array", "minItems": 1, "maxItems": 20, "items": { "type": "object", "properties": {
                        "id": { "type": "string", "minLength": 1, "maxLength": 64, "description": "The message or thread id your lookup returned." },
                        "from": { "type": "string", "minLength": 1, "maxLength": 120, "description": "The sender name, or the address when there is none." },
                        "subject": { "type": "string", "maxLength": 300, "description": "The subject line." },
                        "snippet": { "type": "string", "maxLength": 300, "description": "The start of the message." },
                        "receivedAt": { "type": "string", "maxLength": 40, "description": "When it arrived, as an ISO date-time." },
                        "unread": { "type": "boolean" },
                    }, "required": ["from", "subject"] },
                        "description": "The emails in the order you advise reading them." },
                },
                "required": ["items"],
            }),
        },
        ToolSpec {
            id: "agent.show_invoices",
            name: "show_invoices",
            description: concat!(
                "Show the user invoices as a list with their amount, due date and status. Use it when your answer is a list ",
                "of invoices: what is overdue, what is open for a customer (up to 20). Only use invoices your lookups returned."
            ),
            required_permissions: &[],
            parameters: json!({
                "type": "object",
                "properties": {
                    "title": { "type": "string", "minLength": 1, "maxLength": 120, "description": "What the list is, e.g. \"Overdue\"." },
                    "items": { "type": "array", "minItems": 1, "maxItems": 20, "items": { "type": "object", "properties": {
                        "id": { "type": "string", "minLength": 1, "maxLength": 64, "description": "The invoice id your lookup returned, so the row opens it." },
                        "number": { "type": "string", "minLength": 1, "maxLength": 40, "description": "The invoice number." },
                        "customer": { "type": "string", "maxLength": 160, "description": "Who it is for." },
                        "amount": { "type": "number", "description": "The amount still due, or the total." },
                        "currency": { "type": "string", "minLength": 3, "maxLength": 3, "description": "ISO 4217 code, e.g. \"EUR\"." },
                        "dueDate": { "type": "string", "maxLength": 40, "description": "Its due date as your lookup returned it." },
                        "status": { "type": "string", "maxLength": 30, "description": "Its status, e.g. \"draft\", \"sent\", \"paid\" or \"overdue\"." },
                    }, "required": ["number", "amount"] } },
                },
                "required": ["items"],
            }),
        },
        ToolSpec {
            id: "agent.show_pipeline",
            name: "show_pipeline",
            description: concat!(
                "Show the user a sales pipeline: how many deals, and how much value, sit in each stage. ",
                "Use it for how the pipeline looks. Give the stages in pipeline order. ",
                "Only use numbers your lookups returned; never invent numbers."
            ),
            required_permissions: &[],
            parameters: json!({
                "type": "object",
                "properties": {
                    "title": { "type": "string", "minLength": 1, "maxLength": 120, "description": "What it shows, e.g. \"Your pipeline\"." },
                    "currency": { "type": "string", "minLength": 3, "maxLength": 3, "description": "ISO 4217 code of the amounts, e.g. \"EUR\"." },
                    "stages": { "type": "array", "minItems": 1, "maxItems": 12, "items": { "type": "object", "properties": {
                        "name": { "type": "string", "minLength": 1, "maxLength": 60, "description": "The stage name." },
                        "count": { "type": "integer", "minimum": 0, "description": "How many deals are in it." },
                        "amount": { "type": "number", "minimum": 0, "description": "Their total value." },
                    }, "required": ["name", "count"] },
                        "description": "The stages in pipeline order, first to last." },
                },
                "required": ["stages"],
            }),
        },
        ToolSpec {
            id: "agent.show_progress",
            name: "show_progress",
            description: concat!(
                "Show the user progress bars: how far along projects or goals are, as done out of total (up to 12). ",
                "Use it for how far along work is, e.g. the completed tasks out of all tasks per project from list_projects. ",
                "Only use numbers your lookups returned."
            ),
            required_permissions: &[],
            parameters: json!({
                "type": "object",
                "properties": {
                    "title": { "type": "string", "minLength": 1, "maxLength": 120, "description": "What it shows, e.g. \"Project progress\"." },
                    "items": { "type": "array", "minItems": 1, "maxItems": 12, "items": { "type": "object", "properties": {
                        "label": { "type": "string", "minLength": 1, "maxLength": 120, "description": "What is progressing, e.g. a project or a goal." },
                        "done": { "type": "number", "minimum": 0, "description": "How much is done, e.g. the completed tasks." },
                        "total": { "type": "number", "minimum": 0, "description": "The whole, e.g. all its tasks. More than 0." },
                        "detail": { "type": "string", "maxLength": 60, "description": "One short fact, e.g. \"Due 19 Dec\"." },
                        "projectId": { "type": "string", "minLength": 1, "maxLength": 64, "description": "The project id list_projects returned, so the row opens it." },
                    }, "required": ["label", "done", "total"] } },
                },
                "required": ["items"],
            }),
        },
        ToolSpec {
            id: "agent.show_activity",
            name: "show_activity",
            description: concat!(
                "Show the user a timeline of what happened: calls, emails, meetings, notes, and changes to tasks, deals and tickets, ",
                "newest first (up to 20). Use it when your answer is what happened with a customer, deal or project. ",
                "Only use activity your lookups returned."
            ),
            required_permissions: &[],
            parameters: json!({
                "type": "object",
                "properties": {
                    "title": { "type": "string", "minLength": 1, "maxLength": 120, "description": "What it covers, e.g. \"Acme this week\"." },
                    "items": { "type": "array", "minItems": 1, "maxItems": 20, "items": { "type": "object", "properties": {
                        "kind": { "type": "string", "enum": ["call", "email", "meeting", "note", "task", "deal", "ticket", "change"] },
                        "title": { "type": "string", "minLength": 1, "maxLength": 200, "description": "What happened, e.g. \"Call with Sanne about the renewal\"." },
                        "at": { "type": "string", "minLength": 1, "maxLength": 40, "description": "When, as an ISO date-time." },
                        "by": { "type": "string", "maxLength": 80, "description": "Who did it." },
                        "detail": { "type": "string", "maxLength": 300, "description": "One line more, e.g. the outcome." },
                    }, "required": ["kind", "title", "at"] },
                        "description": "Newest first." },
                },
                "required": ["items"],
            }),
        },
        super::work_tools::spec(),
    ]
}

fn array_len(value: &Value) -> usize {
    value.as_array().map_or(0, Vec::len)
}

/// What the schema cannot say: one value per label, one cell per column.
fn shape_problem(name: &str, args: &Value) -> Option<String> {
    match name {
        "show_chart" => {
            let labels = array_len(&args["labels"]);
            args["series"].as_array()?.iter().enumerate().find_map(|(i, series)| {
                let values = array_len(&series["values"]);
                (values != labels).then(|| {
                    format!("series.{i}.values: Expected {labels} values (one per label), got {values}")
                })
            })
        }
        "show_table" => {
            let columns = array_len(&args["columns"]);
            args["rows"]
                .as_array()?
                .iter()
                .enumerate()
                .find_map(|(i, row)| {
                    let cells = array_len(row);
                    (cells != columns).then(|| {
                        format!("rows.{i}: Expected {columns} cells (one per column), got {cells}")
                    })
                })
        }
        "show_events" => args["items"]
            .as_array()?
            .iter()
            .enumerate()
            .find_map(|(i, item)| {
                if let Some(url) = item["joinUrl"].as_str()
                    && !is_https_link(url)
                {
                    return Some(format!("items.{i}.joinUrl: Expected an https:// link"));
                }
                item["color"]
                    .as_str()
                    .filter(|color| !is_hex_colour(color))
                    .map(|_| format!("items.{i}.color: Expected a colour like \"#3b82f6\""))
            }),
        "show_invoices" => args["items"]
            .as_array()?
            .iter()
            .enumerate()
            .find_map(|(i, item)| {
                item["currency"]
                    .as_str()
                    .filter(|code| !is_currency_code(code))
                    .map(|_| format!("items.{i}.currency: Expected an ISO 4217 code like \"EUR\""))
            }),
        "show_pipeline" => args["currency"]
            .as_str()
            .filter(|code| !is_currency_code(code))
            .map(|_| "currency: Expected an ISO 4217 code like \"EUR\"".to_owned()),
        "show_progress" => args["items"]
            .as_array()?
            .iter()
            .enumerate()
            .find_map(|(i, item)| {
                (item["total"].as_f64().unwrap_or(0.0) <= 0.0)
                    .then(|| format!("items.{i}.total: Expected more than 0"))
            }),
        _ => None,
    }
}

/// `z.string().regex(/^https:\/\/\S+$/)`: an https link without spaces.
fn is_https_link(url: &str) -> bool {
    url.strip_prefix("https://")
        .is_some_and(|rest| !rest.is_empty() && !rest.chars().any(char::is_whitespace))
}

/// `#rrggbb`.
fn is_hex_colour(colour: &str) -> bool {
    colour.len() == 7
        && colour.starts_with('#')
        && colour[1..].chars().all(|c| c.is_ascii_hexdigit())
}

/// Three capital letters, like `EUR`.
fn is_currency_code(code: &str) -> bool {
    code.len() == 3 && code.chars().all(|c| c.is_ascii_uppercase())
}

/// Run a display tool on arguments the registry already checked against its
/// schema.
pub(super) fn execute(id: &str, args: &Value) -> Result<Value, ToolError> {
    let name = id.trim_start_matches("agent.");
    if visual_type(name).is_none() {
        return Err(ToolError::UnknownTool(id.to_owned()));
    }
    Ok(match shape_problem(name, args) {
        Some(problem) => json!({
            "ok": false,
            "error": format!("The visual was not shown: {problem}. Fix the spec and call again."),
        }),
        None => json!({ "ok": true, "shownToUser": true, "hint": SHOWN_HINT }),
    })
}

/// Whether a tool, by the name the model calls, shows a visual (`show_*`).
pub(crate) fn is_display_tool(name: &str) -> bool {
    visual_type(name).is_some()
}

/// The marker for a display tool call that succeeded (its answer has
/// `ok: true`) or a spreadsheet write that did, or `None` for any other call.
pub fn shown_visual_marker(name: &str, args: &Value, answer: &Value) -> Option<String> {
    if let Some(change) = super::work_tools::change_visual(name, args, answer) {
        return Some(marker_of(&change));
    }
    let kind = visual_type(name)?;
    if answer["ok"] != Value::Bool(true) {
        return None;
    }
    let mut visual = Map::new();
    visual.insert("type".into(), json!(kind));
    for (key, value) in args.as_object()? {
        visual.insert(key.clone(), value.clone());
    }
    // What the shown item says about itself, never what the model wrote.
    if kind == "work" {
        for key in ["title", "size", "preview"] {
            visual.remove(key);
        }
    }
    if let Some(item) = answer["item"].as_object() {
        visual.extend(item.clone());
    }
    Some(marker_of(&Value::Object(visual)))
}

/// A visual as a reply carries it.
pub(crate) fn marker_of(visual: &Value) -> String {
    format!("{MARKER}{VISUAL_PREFIX}{visual}{MARKER}")
}

/// The visuals carried in a reply, in order, and its text without them
/// (`extractVisuals`): a WeldChat message keeps the specs in
/// `metadata.visuals` and plain text in `content`.
pub fn extract_visuals(raw: &str) -> (String, Vec<Value>) {
    let mut texts: Vec<String> = Vec::new();
    let mut visuals = Vec::new();
    for part in split(raw) {
        match part {
            Part::Text(text) => texts.push(text),
            Part::Visual(visual) => visuals.push(visual),
        }
    }
    (texts.join("\n\n"), visuals)
}

enum Part {
    Text(String),
    Visual(Value),
}

/// A reply split at its markers. A malformed or unfinished marker is dropped.
fn split(raw: &str) -> Vec<Part> {
    let mut parts = Vec::new();
    let push_text = |text: &str, parts: &mut Vec<Part>| {
        let clean = text.trim();
        if !clean.is_empty() {
            parts.push(Part::Text(clean.to_owned()));
        }
    };
    let mut rest = raw;
    while let Some(start) = rest.find(MARKER) {
        push_text(&rest[..start], &mut parts);
        let after = &rest[start + MARKER.len_utf8()..];
        let Some(end) = after.find(MARKER) else {
            return parts;
        };
        let body = &after[..end];
        if let Some(json) = body.strip_prefix(VISUAL_PREFIX) {
            if let Ok(visual) = serde_json::from_str::<Value>(json) {
                if visual.is_object() {
                    parts.push(Part::Visual(visual));
                }
            }
        }
        rest = &after[end + MARKER.len_utf8()..];
    }
    push_text(rest, &mut parts);
    parts
}

const DATA_TEXT_LIMIT: usize = 1500;

fn kind_name(visual: &Value) -> &'static str {
    match visual["type"].as_str() {
        Some("work") => match visual["kind"].as_str() {
            Some("presentation") => "Presentation",
            Some("board") => "Board",
            _ => "Spreadsheet",
        },
        Some("work-change") => "Changed",
        Some("chart") => "Chart",
        Some("stats") => "Figures",
        Some("table") => "Table",
        Some("tasks") => "Tasks",
        Some("events") => "Events",
        Some("tickets") => "Tickets",
        Some("emails") => "Emails",
        Some("invoices") => "Invoices",
        Some("pipeline") => "Pipeline",
        Some("progress") => "Progress",
        Some("activity") => "Activity",
        _ => "Records",
    }
}

fn labels_of(items: &Value, key: &str) -> String {
    items
        .as_array()
        .map(|items| {
            items
                .iter()
                .filter_map(|item| item[key].as_str())
                .collect::<Vec<_>>()
                .join(", ")
        })
        .unwrap_or_default()
}

/// Cells with their tab: `Renewals!E3`, or `E3` without one.
fn cells_name(at: &Value) -> String {
    [text_of(at, "tab"), text_of(at, "range")]
        .into_iter()
        .flatten()
        .collect::<Vec<_>>()
        .join("!")
}

/// A piece of work as text: `sheet sht_1 "Two renewals are at risk" (E3 Nordic Foods pays 18% less)`.
fn work_text(visual: &Value) -> String {
    let finding = text_of(visual, "finding").map_or(String::new(), |f| format!(" \"{f}\""));
    let points = visual["points"].as_array().into_iter().flatten();
    with_facts(
        format!(
            "{} {}{finding}",
            cell_text(&visual["kind"]),
            cell_text(&visual["id"])
        ),
        points
            .map(|point| {
                let place = match (cells_name(point), point["slide"].as_u64()) {
                    (cells, _) if !cells.is_empty() => format!("{cells} "),
                    (_, Some(slide)) => format!("slide {slide} "),
                    _ => String::new(),
                };
                Some(format!("{place}{}", cell_text(&point["label"])))
            })
            .collect(),
    )
}

/// A visual's title, or its labels when it has none (`visualTitle`).
fn visual_title(visual: &Value) -> String {
    if visual["type"] == "work-change" {
        return cells_name(visual);
    }
    if let Some(title) = visual["title"].as_str().filter(|t| !t.is_empty()) {
        return title.to_owned();
    }
    match visual["type"].as_str() {
        Some("stats" | "records" | "progress") => labels_of(&visual["items"], "label"),
        Some("table") => labels_of(&visual["columns"], "label"),
        Some("tasks" | "events" | "activity") => labels_of(&visual["items"], "title"),
        Some("tickets" | "emails") => labels_of(&visual["items"], "subject"),
        Some("invoices") => labels_of(&visual["items"], "number"),
        Some("pipeline") => labels_of(&visual["stages"], "name"),
        _ => String::new(),
    }
}

fn cell_text(value: &Value) -> String {
    match value {
        Value::Null => String::new(),
        Value::String(text) => text.clone(),
        other => other.to_string(),
    }
}

/// One task as text: `task tsk_1 #1042 "Send the quote" (todo, urgent, due 2026-12-16)`.
fn task_text(item: &Value) -> String {
    let number = item["number"]
        .as_u64()
        .map_or(String::new(), |n| format!(" #{n}"));
    let mut facts: Vec<String> = ["status", "priority"]
        .iter()
        .filter_map(|key| {
            item[*key]
                .as_str()
                .filter(|v| !v.is_empty())
                .map(str::to_owned)
        })
        .collect();
    if let Some(due) = item["dueDate"].as_str().filter(|v| !v.is_empty()) {
        facts.push(format!("due {due}"));
    }
    let base = format!(
        "task {}{number} \"{}\"",
        cell_text(&item["id"]),
        cell_text(&item["title"])
    );
    if facts.is_empty() {
        base
    } else {
        format!("{base} ({})", facts.join(", "))
    }
}

/// A field that is set and not empty.
fn text_of(item: &Value, key: &str) -> Option<String> {
    item[key]
        .as_str()
        .filter(|v| !v.is_empty())
        .map(str::to_owned)
}

/// `base (fact, fact)`, or `base` without facts (`withFacts`).
fn with_facts(base: String, facts: Vec<Option<String>>) -> String {
    let shown: Vec<String> = facts.into_iter().flatten().collect();
    if shown.is_empty() {
        base
    } else {
        format!("{base} ({})", shown.join(", "))
    }
}

/// One event as text: `event evt_1 "Weekly sync" (2026-12-17T10:30 – 2026-12-17T11:00, WeldMeet)`.
fn event_text(item: &Value) -> String {
    let id = text_of(item, "id").map_or(String::new(), |id| format!(" {id}"));
    let start = cell_text(&item["start"]);
    let when = if item["allDay"] == Value::Bool(true) {
        format!("{start} all day")
    } else if let Some(end) = text_of(item, "end") {
        format!("{start} – {end}")
    } else {
        start
    };
    with_facts(
        format!("event{id} \"{}\"", cell_text(&item["title"])),
        vec![Some(when), text_of(item, "location")],
    )
}

/// One ticket as text: `ticket tkt_1 #1042 "Printer jammed" (open, urgent, Acme BV)`.
fn ticket_text(item: &Value) -> String {
    let number = item["number"]
        .as_u64()
        .map_or(String::new(), |n| format!(" #{n}"));
    with_facts(
        format!(
            "ticket {}{number} \"{}\"",
            cell_text(&item["id"]),
            cell_text(&item["subject"])
        ),
        vec![
            text_of(item, "status"),
            text_of(item, "priority"),
            text_of(item, "customer"),
        ],
    )
}

/// One email as text: `email from Sanne Bakker "Quote" (2026-12-17T09:12, unread)`.
fn email_text(item: &Value) -> String {
    with_facts(
        format!(
            "email from {} \"{}\"",
            cell_text(&item["from"]),
            cell_text(&item["subject"])
        ),
        vec![
            text_of(item, "receivedAt"),
            (item["unread"] == Value::Bool(true)).then(|| "unread".to_owned()),
        ],
    )
}

/// One invoice as text: `invoice INV-014 "Acme BV" 1250 EUR (overdue, due 2026-12-01)`.
fn invoice_text(item: &Value) -> String {
    let customer = text_of(item, "customer").map_or(String::new(), |c| format!(" \"{c}\""));
    let amount = match text_of(item, "currency") {
        Some(currency) => format!("{} {currency}", cell_text(&item["amount"])),
        None => cell_text(&item["amount"]),
    };
    with_facts(
        format!("invoice {}{customer} {amount}", cell_text(&item["number"])),
        vec![
            text_of(item, "status"),
            text_of(item, "dueDate").map(|due| format!("due {due}")),
        ],
    )
}

/// One pipeline stage as text: `Proposal 4 deals 48000 EUR`.
fn stage_text(stage: &Value, currency: Option<&str>) -> String {
    let amount = match (&stage["amount"], currency) {
        (Value::Null, _) => String::new(),
        (amount, Some(currency)) => format!(" {} {currency}", cell_text(amount)),
        (amount, None) => format!(" {}", cell_text(amount)),
    };
    format!(
        "{} {} deals{amount}",
        cell_text(&stage["name"]),
        cell_text(&stage["count"])
    )
}

/// One progress bar as text: `Website relaunch 12/40 (Due 19 Dec)`.
fn progress_text(item: &Value) -> String {
    with_facts(
        format!(
            "{} {}/{}",
            cell_text(&item["label"]),
            cell_text(&item["done"]),
            cell_text(&item["total"])
        ),
        vec![text_of(item, "detail")],
    )
}

/// One activity as text: `call 2026-12-16T14:00 "Call with Sanne" (Daniel)`.
fn activity_text(item: &Value) -> String {
    with_facts(
        format!(
            "{} {} \"{}\"",
            cell_text(&item["kind"]),
            cell_text(&item["at"]),
            cell_text(&item["title"])
        ),
        vec![text_of(item, "by")],
    )
}

/// A visual's data as compact text the model can read back next turn.
fn visual_data_text(visual: &Value) -> String {
    let empty = Vec::new();
    let items = |key: &str| visual[key].as_array().unwrap_or(&empty).clone();
    match visual["type"].as_str() {
        Some("chart") => {
            let labels = items("labels");
            items("series")
                .iter()
                .map(|series| {
                    let values = series["values"].as_array().cloned().unwrap_or_default();
                    let points: Vec<String> = labels
                        .iter()
                        .enumerate()
                        .map(|(i, label)| {
                            let value = values
                                .get(i)
                                .filter(|v| !v.is_null())
                                .map_or("-".to_owned(), cell_text);
                            format!("{} {value}", cell_text(label))
                        })
                        .collect();
                    format!("{}: {}", cell_text(&series["name"]), points.join(", "))
                })
                .collect::<Vec<_>>()
                .join("; ")
        }
        Some("stats") => items("items")
            .iter()
            .map(|item| {
                let base = format!(
                    "{} {}",
                    cell_text(&item["label"]),
                    cell_text(&item["value"])
                );
                match item["change"].as_f64() {
                    Some(change) => {
                        let sign = if change > 0.0 { "+" } else { "" };
                        format!("{base} ({sign}{}%)", cell_text(&item["change"]))
                    }
                    None => base,
                }
            })
            .collect::<Vec<_>>()
            .join(", "),
        Some("table") => {
            let mut lines = vec![labels_of(&visual["columns"], "label").replace(", ", " | ")];
            for row in items("rows") {
                let cells: Vec<String> = row
                    .as_array()
                    .map(|r| r.iter().map(cell_text).collect())
                    .unwrap_or_default();
                lines.push(cells.join(" | "));
            }
            lines.join("\n")
        }
        Some("tasks") => items("items")
            .iter()
            .map(task_text)
            .collect::<Vec<_>>()
            .join(", "),
        Some("events") => joined(&items("items"), event_text),
        Some("tickets") => joined(&items("items"), ticket_text),
        Some("emails") => joined(&items("items"), email_text),
        Some("invoices") => joined(&items("items"), invoice_text),
        Some("pipeline") => {
            let currency = visual["currency"].as_str();
            joined(&items("stages"), |stage| stage_text(stage, currency))
        }
        Some("progress") => joined(&items("items"), progress_text),
        Some("activity") => joined(&items("items"), activity_text),
        Some("work") => work_text(visual),
        Some("work-change") => format!("spreadsheet {}", cell_text(&visual["id"])),
        _ => items("items")
            .iter()
            .map(|item| {
                let base = format!(
                    "{} {} \"{}\"",
                    cell_text(&item["entityType"]),
                    cell_text(&item["id"]),
                    cell_text(&item["label"])
                );
                match item["status"].as_str() {
                    Some(status) => format!("{base} ({status})"),
                    None => base,
                }
            })
            .collect::<Vec<_>>()
            .join(", "),
    }
}

/// Items as text, one after another.
fn joined(items: &[Value], text: impl Fn(&Value) -> String) -> String {
    items.iter().map(text).collect::<Vec<_>>().join(", ")
}

/// One visual as text: its summary line and, with `with_data`, its numbers
/// (`visualToPlainText`).
pub fn visual_to_plain_text(visual: &Value, with_data: bool) -> String {
    let name: String = visual_title(visual).chars().take(120).collect();
    let kind = kind_name(visual);
    let line = if name.is_empty() {
        kind.to_owned()
    } else {
        format!("{kind}: {name}")
    };
    if !with_data {
        return format!("[{line}]");
    }
    let data = visual_data_text(visual);
    let clipped = if data.chars().count() > DATA_TEXT_LIMIT {
        format!(
            "{}…",
            data.chars().take(DATA_TEXT_LIMIT).collect::<String>()
        )
    } else {
        data
    };
    format!("[{line} — shown to the user: {clipped}]")
}

/// A stored reply as plain text for the model's history: each visual becomes
/// its summary line with its numbers (`replyToPlainText(raw, { detail: 'data' })`).
pub fn reply_to_plain_text(raw: &str) -> String {
    reply_text(raw, true)
}

/// A stored reply as plain text for a run summary or a preview: each visual
/// becomes its one summary line (`replyToPlainText(raw)`).
pub fn reply_to_summary_text(raw: &str) -> String {
    reply_text(raw, false)
}

fn reply_text(raw: &str, with_data: bool) -> String {
    if !raw.contains(MARKER) {
        return raw.to_owned();
    }
    split(raw)
        .into_iter()
        .map(|part| match part {
            Part::Text(text) => drop_cell_links(&text),
            Part::Visual(visual) => visual_to_plain_text(&visual, with_data),
        })
        .collect::<Vec<_>>()
        .join("\n\n")
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::tools::schema;

    fn chart() -> Value {
        json!({
            "kind": "bar",
            "title": "Open tickets per status",
            "labels": ["Open", "Solved"],
            "series": [{ "name": "Tickets", "values": [3, 9] }],
        })
    }

    fn spec(name: &str) -> ToolSpec {
        specs().into_iter().find(|s| s.name == name).expect("spec")
    }

    #[test]
    fn the_specs_are_the_display_tools_needing_no_permission() {
        let names: Vec<&str> = specs().iter().map(|s| s.name).collect();
        assert_eq!(
            names,
            [
                "show_chart",
                "show_stats",
                "show_table",
                "show_records",
                "show_tasks",
                "show_events",
                "show_tickets",
                "show_emails",
                "show_invoices",
                "show_pipeline",
                "show_progress",
                "show_activity",
                "show_work",
            ]
        );
        assert!(specs().iter().all(|s| s.required_permissions.is_empty()));
        assert!(specs().iter().all(|s| is_visual_tool_id(s.id)));
        // Same wording as the TypeScript tools, which the catalog route answers.
        assert!(
            spec("show_stats")
                .description
                .ends_with("never invent numbers. ")
        );
    }

    #[test]
    fn a_valid_spec_is_shown_and_becomes_a_marker() {
        let args = schema::validate(&spec("show_chart").parameters, &chart()).expect("valid");
        let answer = execute("agent.show_chart", &args).expect("runs");
        assert_eq!(answer["ok"], true);
        let marker = shown_visual_marker("show_chart", &args, &answer).expect("marker");
        let (text, visuals) = extract_visuals(&format!("Here.{marker}Done."));
        assert_eq!(text, "Here.\n\nDone.");
        assert_eq!(visuals.len(), 1);
        assert_eq!(visuals[0]["type"], "chart");
        assert_eq!(visuals[0]["title"], "Open tickets per status");
    }

    #[test]
    fn a_spec_with_the_wrong_shape_is_refused_with_a_reason() {
        let mut bad = chart();
        bad["series"][0]["values"] = json!([1]);
        let answer = execute("agent.show_chart", &bad).expect("runs");
        assert_eq!(answer["ok"], false);
        assert!(answer["error"].as_str().unwrap().contains("one per label"));
        assert!(shown_visual_marker("show_chart", &bad, &answer).is_none());

        let table =
            json!({ "columns": [{ "label": "A" }, { "label": "B" }], "rows": [["only one"]] });
        let answer = execute("agent.show_table", &table).expect("runs");
        assert!(answer["error"].as_str().unwrap().contains("one per column"));

        let missing = schema::validate(&spec("show_records").parameters, &json!({}));
        assert!(missing.is_err());
        let bad_priority =
            json!({ "items": [{ "id": "tsk_1", "title": "Ship it", "priority": "asap" }] });
        assert!(schema::validate(&spec("show_tasks").parameters, &bad_priority).is_err());

        let http = json!({ "items": [{ "title": "Sync", "start": "2026-12-17T10:30", "joinUrl": "http://meet.example" }] });
        let answer = execute("agent.show_events", &http).expect("runs");
        assert!(answer["error"].as_str().unwrap().contains("https://"));
        let euro = json!({ "items": [{ "number": "INV-1", "amount": 10, "currency": "eur" }] });
        let answer = execute("agent.show_invoices", &euro).expect("runs");
        assert!(answer["error"].as_str().unwrap().contains("ISO 4217"));
        let empty = json!({ "items": [{ "label": "Launch", "done": 0, "total": 0 }] });
        let answer = execute("agent.show_progress", &empty).expect("runs");
        assert!(answer["error"].as_str().unwrap().contains("more than 0"));
    }

    #[test]
    fn a_dedicated_display_tool_comes_with_a_lookup_that_feeds_it() {
        let tool = |id: &'static str| ToolSpec {
            id,
            name: "x",
            description: "",
            required_permissions: &[],
            parameters: json!({}),
        };
        let tickets = tool("tickets.list");
        let chart = tool("agent.show_chart");
        assert!(is_fed("agent.show_chart", &[]));
        assert!(is_fed("tickets.list", &[]));
        assert!(!is_fed("agent.show_tickets", &[&chart]));
        assert!(is_fed("agent.show_tickets", &[&tickets, &chart]));
        assert!(!is_fed("agent.show_events", &[&tickets]));
    }

    #[test]
    fn only_display_tools_make_markers() {
        let ok = json!({ "ok": true });
        assert!(shown_visual_marker("list_tasks", &chart(), &ok).is_none());
        assert!(execute("agent.ask_user", &chart()).is_err());
    }

    #[test]
    fn a_reply_reads_back_as_text_with_its_numbers() {
        let answer = json!({ "ok": true });
        let chart_marker = shown_visual_marker("show_chart", &chart(), &answer).unwrap();
        let stats = json!({ "items": [{ "label": "Revenue", "value": 10, "change": 5 }] });
        let stats_marker = shown_visual_marker("show_stats", &stats, &answer).unwrap();
        let table = json!({ "columns": [{ "label": "Deal" }, { "label": "Stage" }], "rows": [["A", null]] });
        let table_marker = shown_visual_marker("show_table", &table, &answer).unwrap();
        let records = json!({ "items": [{ "entityType": "task", "id": "tsk_1", "label": "Ship it", "status": "Open" }] });
        let records_marker = shown_visual_marker("show_records", &records, &answer).unwrap();
        let tasks = json!({ "title": "Do these first", "items": [
            { "id": "tsk_1", "number": 1042, "title": "Send the quote", "status": "todo", "priority": "urgent", "dueDate": "2026-12-16" },
            { "id": "tsk_2", "title": "Review the budget" },
        ] });
        let tasks_marker = shown_visual_marker("show_tasks", &tasks, &answer).unwrap();

        assert_eq!(reply_to_plain_text("plain"), "plain");
        assert_eq!(
            reply_to_plain_text(&format!("Here.\n\n{chart_marker}")),
            "Here.\n\n[Chart: Open tickets per status — shown to the user: Tickets: Open 3, Solved 9]"
        );
        assert_eq!(
            reply_to_plain_text(&stats_marker),
            "[Figures: Revenue — shown to the user: Revenue 10 (+5%)]"
        );
        assert_eq!(
            reply_to_plain_text(&table_marker),
            "[Table: Deal, Stage — shown to the user: Deal | Stage\nA | ]"
        );
        assert_eq!(
            reply_to_plain_text(&records_marker),
            "[Records: Ship it — shown to the user: task tsk_1 \"Ship it\" (Open)]"
        );
        assert_eq!(
            reply_to_plain_text(&tasks_marker),
            "[Tasks: Do these first — shown to the user: task tsk_1 #1042 \"Send the quote\" (todo, urgent, due 2026-12-16), task tsk_2 \"Review the budget\"]"
        );
        assert_eq!(
            visual_to_plain_text(&json!({ "type": "chart" }), false),
            "[Chart]"
        );
    }

    #[test]
    fn a_summary_names_each_visual_in_one_line() {
        let answer = json!({ "ok": true });
        let rows: Vec<Value> = (0..100).map(|i| json!([format!("Deal {i}"), i])).collect();
        let table = json!({ "title": "Open deals", "columns": [{ "label": "Deal" }, { "label": "Value" }], "rows": rows });
        let table_marker = shown_visual_marker("show_table", &table, &answer).unwrap();

        assert_eq!(reply_to_summary_text("plain"), "plain");
        // A run reply puts its visuals before the text: the summary still reads, and stays short.
        assert_eq!(
            reply_to_summary_text(&format!("{table_marker}\n\nThese are the open deals.")),
            "[Table: Open deals]\n\nThese are the open deals."
        );
    }

    #[test]
    fn an_unfinished_or_broken_marker_is_dropped() {
        let (text, visuals) = extract_visuals("a\u{1e}visual:{nope\u{1e}b\u{1e}visual:{\"type\"");
        assert_eq!(text, "a\n\nb");
        assert!(visuals.is_empty());
    }
}
