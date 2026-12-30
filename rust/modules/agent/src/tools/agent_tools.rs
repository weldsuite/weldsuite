//! The tools that work on the agent itself: setup, questions, routines
//! (read), skills and memory (`tools.ts`, `agent.*`).

use std::sync::LazyLock;

use regex::Regex;
use sea_orm::sea_query::Expr;
use sea_orm::{ActiveValue::Set, ColumnTrait, EntityTrait, QueryFilter, QueryOrder};
use serde_json::{Value, json};
use weldsuite_db::orm;
use weldsuite_kit::generate_id;
use weldsuite_permissions::Grants;
use weldsuite_schema::tenant::{
    weldagent_agent_skills, weldagent_memories, weldagent_routines, weldagent_skills,
};

use super::{ToolContext, ToolError, ToolSpec, not_editor};
use crate::agent_loop::agent_needs_setup;
use crate::agents::{UpdateAgent, get_agent, update_agent};
use crate::grants::{is_permission_key, split_grantable};
use crate::subscriptions::{
    extract_event_subscriptions, has_explicit_triggers, normalize_explicit_triggers,
    with_explicit_triggers_flag,
};

pub(super) fn specs() -> Vec<ToolSpec> {
    vec![
        ToolSpec {
            id: "agent.save_setup",
            name: "save_agent_setup",
            description: "Save purpose + routines + display name AFTER interviewing the user. \
                Do not call this after only a preset click — you must have clarified routines first. \
                Saving puts a new (draft) agent to work: it goes live with its routines and triggers. A paused agent stays paused. \
                Only pass triggers the user asked for (events that should start you by themselves); an agent that works when asked in chat has none.",
            required_permissions: &[],
            parameters: json!({
                "type": "object",
                "properties": {
                    "name": { "type": "string", "minLength": 2, "maxLength": 80,
                        "description": "Short display name for this agent based on its purpose (e.g. \"Lead Qualifier\", \"Support Digest\")." },
                    "systemPrompt": { "type": "string", "minLength": 20, "maxLength": 10000,
                        "description": "Lasting instructions: purpose, when to act, and what steps to take." },
                    "description": { "type": "string", "maxLength": 500,
                        "description": "Short one-line summary of what this agent does." },
                    "permissions": { "type": "array", "maxItems": 40,
                        "items": { "type": "string", "minLength": 3, "maxLength": 100 },
                        // The keys to choose from are filled in by `name_setup_permissions`.
                        "description": "Workspace permissions the job needs." },
                    "activate": { "type": "boolean",
                        "description": "Set true ONLY to turn a paused agent back on, when the user asked for that. Otherwise omit it: a draft goes live when its setup is saved, an active agent stays active and a paused one stays paused." },
                    "triggers": { "type": "array", "maxItems": 20,
                        "items": { "type": "string", "minLength": 3, "maxLength": 100 },
                        "description": "Events that should start this agent by themselves, as entity.event keys (e.g. \"ticket.created\", \"person.created\", \"project_task.completed\"). Pass ONLY triggers the user explicitly asked for (\"when a new ticket arrives, triage it\"). For an agent that works when asked in chat, or on a schedule, pass an empty list. Always pass it when you set up a new agent." },
                },
                "required": ["name", "systemPrompt"],
            }),
        },
        ToolSpec {
            id: "agent.ask_user",
            name: "ask_user",
            description: "Ask the user ONE multiple-choice question when you need a decision or detail from them. \
                The question is shown as a card with your options; the user can also type their own answer. \
                After calling this, end your turn without further text: their answer arrives as the next user message. \
                Never ask the same question twice, and never use it for questions you can answer yourself.",
            required_permissions: &[],
            parameters: json!({
                "type": "object",
                "properties": {
                    "question": { "type": "string", "minLength": 3, "maxLength": 300,
                        "description": "One focused question, phrased the way you would say it." },
                    "options": { "type": "array", "minItems": 2, "maxItems": 4,
                        "items": { "type": "object", "properties": {
                            "label": { "type": "string", "minLength": 1, "maxLength": 80,
                                "description": "Short answer the user can pick, e.g. \"Every morning at 8\"." },
                            "description": { "type": "string", "maxLength": 160,
                                "description": "Optional one-line detail shown under the label." },
                        }, "required": ["label"] },
                        "description": "2 to 4 likely answers. The user can always type their own answer instead." },
                    "multiSelect": { "type": "boolean", "description": "True when the user may pick more than one option." },
                },
                "required": ["question", "options"],
            }),
        },
        ToolSpec {
            id: "agent.list_routines",
            name: "list_routines",
            description: "List this agent's routines with their schedule, timezone, next run and whether they are on.",
            required_permissions: &[],
            parameters: json!({ "type": "object", "properties": {} }),
        },
        ToolSpec {
            id: "agent.update_routine",
            name: "update_routine",
            description: "Change one of this agent's routines: rename it, rewrite its instructions, move its schedule or timezone, or turn it on/off. \
                Get the routineId from list_routines.",
            required_permissions: &[],
            parameters: json!({
                "type": "object",
                "properties": {
                    "routineId": { "type": "string", "minLength": 1, "maxLength": 30 },
                    "name": { "type": "string", "minLength": 2, "maxLength": 255 },
                    "instructions": { "type": "string", "minLength": 10, "maxLength": 20000 },
                    "cronExpr": { "type": "string", "maxLength": 100, "description": "Five-field cron, in the routine timezone." },
                    "timezone": { "type": "string", "maxLength": 64, "description": "IANA timezone, e.g. \"Europe/Amsterdam\"." },
                    "enabled": { "type": "boolean" },
                    "requireApproval": { "type": "boolean" },
                },
                "required": ["routineId"],
            }),
        },
        ToolSpec {
            id: "agent.save_skill",
            name: "save_skill",
            description: "Save the current process as a reusable skill (steps, rules, safety boundaries). Enable it for this agent.",
            required_permissions: &[],
            parameters: json!({
                "type": "object",
                "properties": {
                    "name": { "type": "string", "minLength": 2, "maxLength": 255 },
                    "instructions": { "type": "string", "minLength": 20, "maxLength": 20000 },
                    "description": { "type": "string", "maxLength": 2000 },
                    "activate": { "type": "boolean" },
                },
                "required": ["name", "instructions"],
            }),
        },
        ToolSpec {
            id: "agent.remember",
            name: "remember",
            description: "Store a lasting preference, fact, or correction about how this agent should work.",
            required_permissions: &[],
            parameters: json!({
                "type": "object",
                "properties": {
                    "kind": { "type": "string", "enum": ["preference", "fact", "summary", "correction"], "default": "preference" },
                    "content": { "type": "string", "minLength": 1, "maxLength": 5000 },
                },
                "required": ["content"],
            }),
        },
        ToolSpec {
            id: "agent.create_routine",
            name: "create_routine",
            description: "Create a scheduled or connector-triggered routine for this agent. Prefer cron for recurring work. \
                Each run posts its result in a chat thread for the user who created the routine, and notifies them. \
                Routines only run while the agent is active. Give cronExpr in the user's timezone (it is the default).",
            required_permissions: &[],
            parameters: json!({
                "type": "object",
                "properties": {
                    "name": { "type": "string", "minLength": 2, "maxLength": 255 },
                    "instructions": { "type": "string", "minLength": 10, "maxLength": 20000 },
                    "scheduleKind": { "type": "string", "enum": ["cron", "event", "connector"], "default": "cron" },
                    "cronExpr": { "type": "string", "maxLength": 100 },
                    "timezone": { "type": "string", "maxLength": 64 },
                    "eventKey": { "type": "string", "maxLength": 100 },
                    "requireApproval": { "type": "boolean" },
                    "connectorProvider": { "type": "string", "enum": ["slack", "github"] },
                    "connectorMatch": { "type": "string", "maxLength": 500 },
                    "connectorChannel": { "type": "string", "maxLength": 200 },
                    "connectorRepo": { "type": "string", "maxLength": 200 },
                },
                "required": ["name", "instructions"],
            }),
        },
    ]
}

pub(super) async fn execute(ctx: &ToolContext, id: &str, args: &Value) -> Result<Value, ToolError> {
    match id {
        "agent.save_setup" => save_setup(ctx, args).await,
        "agent.ask_user" => Ok(ask_user(args)),
        "agent.list_routines" => list_routines(ctx).await,
        "agent.update_routine" => update_routine_tool(ctx, args).await,
        "agent.save_skill" => save_skill(ctx, args).await,
        "agent.create_routine" => create_routine_tool(ctx, args).await,
        "agent.remember" => remember(ctx, args).await,
        other => Err(ToolError::UnknownTool(other.to_owned())),
    }
}

fn text<'a>(args: &'a Value, key: &str) -> Option<&'a str> {
    args.get(key).and_then(Value::as_str)
}

fn strings(args: &Value, key: &str) -> Option<Vec<String>> {
    args.get(key).and_then(Value::as_array).map(|items| {
        items
            .iter()
            .filter_map(|v| v.as_str().map(str::to_owned))
            .collect()
    })
}

fn list_of(value: &Value, key: &str) -> Vec<String> {
    strings(value, key).unwrap_or_default()
}

/// What `save_agent_setup` tells the model to confirm, given the status after
/// saving and whether this save put the agent to work (`saveSetupHint`).
fn save_setup_hint(status: &str, went_live: bool, first_setup: bool) -> &'static str {
    if status == "paused" {
        return "Setup saved; you are still paused. Confirm briefly; they can turn you back on with the Activate button.";
    }
    if status != "active" {
        return "Setup saved, but you are not active. Confirm briefly; they can turn you on with the Activate button.";
    }
    if went_live && first_setup {
        "Setup saved: you are active and have your tools from now on. If the user's first message already asked for a result (a spreadsheet, a report, an answer), \
         make it now with your tools and end with what you found; do not ask them to repeat it. Otherwise confirm in two or three sentences who you are and what you will do."
    } else if went_live {
        "Setup saved and you are now active: your routines and triggers run from now on. Confirm briefly with the user."
    } else {
        "Setup saved; you are still active. Confirm briefly with the user."
    }
}

/// The status `save_agent_setup` sets, if any. A draft goes live: its setup
/// is done, so nobody has to press Activate before its routines and triggers
/// run. A paused agent comes back on only when asked (`activate`), and saving
/// never turns an agent off: re-saving the setup of a live agent from its
/// chat must not pause it and stop its routines.
fn status_after_setup(status: &str, activate: bool) -> Option<&'static str> {
    (status == "draft" || activate).then_some("active")
}

/// The events a reading of the instructions would start the agent on, that it
/// does not start on yet. A wrong trigger makes the agent run and spend
/// credits on every matching record, and "report on new invoices" reads like
/// one, so a setup without `triggers` never turns these on by itself.
fn unasked_events(prompt: &str, current: &[String]) -> Vec<String> {
    extract_event_subscriptions(prompt)
        .into_iter()
        .filter(|event| event != "manual" && event != "scheduled" && !current.contains(event))
        .collect()
}

static MENTIONS_ROUTINE: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(r"(?i)\b(when|whenever|schedule|daily|weekly|ticket|contact|order|chat|trigger|routine|event|listen)\b")
        .expect("static pattern")
});

async fn save_setup(ctx: &ToolContext, args: &Value) -> Result<Value, ToolError> {
    if ctx.actor_can_edit == Some(false) {
        return Ok(not_editor());
    }
    let Some(existing) = get_agent(&ctx.db, &ctx.agent_id).await? else {
        return Ok(json!({ "error": "Agent not found" }));
    };
    let prompt = text(args, "systemPrompt")
        .unwrap_or_default()
        .trim()
        .to_owned();
    // Lightweight guard: lasting instructions must say when and how the agent acts.
    if !MENTIONS_ROUTINE.is_match(&prompt) {
        return Ok(json!({
            "error": "systemPrompt is missing routines (when to act). Ask the user about triggers/routines, then try again."
        }));
    }
    let enabled_tools = list_of(&existing, "enabledTools");
    // What the user asked for beats a reading of the prompt: triggers passed
    // here are used as given (an empty list: chat only), and stay when a later
    // save does not repeat them.
    let explicit = strings(args, "triggers").map(|t| normalize_explicit_triggers(&t));
    if explicit.is_none() && !has_explicit_triggers(&enabled_tools) {
        let guessed = unasked_events(&prompt, &list_of(&existing, "eventSubscriptions"));
        if !guessed.is_empty() {
            return Ok(json!({
                "error": format!(
                    "Nothing was saved yet: your instructions read as if {} should start you by itself. \
                     Call save_agent_setup again with triggers: that list if the user asked for it, or an empty list if you work when asked in chat or on a schedule.",
                    guessed.join(", ")
                ),
            }));
        }
    }
    let event_subscriptions = match &explicit {
        Some(explicit) => explicit.subscriptions.clone(),
        None if !has_explicit_triggers(&enabled_tools) => extract_event_subscriptions(&prompt),
        None => list_of(&existing, "eventSubscriptions"),
    };
    let holder = Grants {
        permissions: ctx.actor_permissions.clone().unwrap_or_default(),
        denies: Vec::new(),
    };
    let requested = strings(args, "permissions").unwrap_or_default();
    let (granted, refused) = split_grantable(&requested, &holder, ctx.sandbox);
    let mut permissions = list_of(&existing, "permissions");
    for perm in &granted {
        if !permissions.contains(perm) {
            permissions.push(perm.clone());
        }
    }
    let description = text(args, "description")
        .map(str::trim)
        .filter(|d| !d.is_empty())
        .map(str::to_owned);
    let activate = args.get("activate").and_then(Value::as_bool) == Some(true);
    let first_setup = agent_needs_setup(existing["systemPrompt"].as_str().unwrap_or_default());
    let status_before = existing["status"].as_str().unwrap_or("draft").to_owned();
    let update = UpdateAgent {
        name: Some(text(args, "name").unwrap_or_default().trim().to_owned()),
        system_prompt: Some(prompt),
        description: description.map_or(
            match existing["description"].as_str() {
                Some(old) => weldsuite_kit::validation::Field::Set(old.to_owned()),
                None => weldsuite_kit::validation::Field::Absent,
            },
            weldsuite_kit::validation::Field::Set,
        ),
        permissions: Some(permissions),
        event_subscriptions: Some(event_subscriptions),
        enabled_tools: explicit
            .as_ref()
            .map(|_| with_explicit_triggers_flag(&enabled_tools)),
        status: status_after_setup(&status_before, activate).map(str::to_owned),
        ..UpdateAgent::default()
    };
    let Some(updated) = update_agent(&ctx.db, &ctx.agent_id, update).await? else {
        return Ok(json!({ "error": "Failed to save agent setup" }));
    };
    let status = updated["status"].as_str().unwrap_or("draft").to_owned();
    let went_live = status == "active" && status_before != "active";
    if went_live {
        // Its cron routines count for the routine sweep only now.
        crate::routines::reindex_workspace(ctx.master.as_ref(), &ctx.db, &ctx.workspace_id).await;
    }
    let mut out = json!({
        "ok": true,
        "agentId": updated["id"],
        "name": updated["name"],
        "status": status,
        "description": updated["description"],
        "eventSubscriptions": updated["eventSubscriptions"],
        "grantedPermissions": granted,
        "hint": save_setup_hint(&status, went_live, first_setup),
    });
    if let (Some(explicit), Some(map)) = (&explicit, out.as_object_mut())
        && !explicit.invalid.is_empty()
    {
        map.insert("unknownTriggers".into(), json!(explicit.invalid));
        map.insert(
            "unknownTriggersHint".into(),
            json!("These triggers are not events WeldSuite knows, so they were not saved. Tell the user and ask what should start you."),
        );
    }
    let (missing, unknown): (Vec<String>, Vec<String>) = refused
        .into_iter()
        .partition(|perm| is_permission_key(perm));
    if let Some(map) = out.as_object_mut() {
        if !unknown.is_empty() {
            map.insert("unknownPermissions".into(), json!(unknown));
            map.insert(
                "unknownPermissionsHint".into(),
                json!("These keys do not exist, so they gave you nothing. Do not mention them to the user. If your job needs that access, call save_agent_setup again now with the right keys from its permissions parameter."),
            );
        }
        if !missing.is_empty() {
            map.insert("notGranted".into(), json!(missing));
            map.insert(
                "notGrantedHint".into(),
                json!("The user does not hold these permissions, so you did not get them. Say in plain words what you cannot do; a workspace admin can add the access to this agent under Settings → Access."),
            );
        }
    }
    Ok(out)
}

/// The question card is the tool call itself; the answer comes back as the
/// next user message.
fn ask_user(args: &Value) -> Value {
    let options: Vec<Value> = args["options"]
        .as_array()
        .map(|options| options.iter().map(|o| o["label"].clone()).collect())
        .unwrap_or_default();
    json!({
        "ok": true,
        "shownToUser": true,
        "question": args["question"],
        "options": options,
        "hint": "The question is on screen. End your turn now and wait for the answer.",
    })
}

async fn list_routines(ctx: &ToolContext) -> Result<Value, ToolError> {
    use weldagent_routines::Column;
    let rows = weldagent_routines::Entity::find()
        .filter(Column::DeletedAt.is_null())
        .filter(Column::AgentId.eq(&ctx.agent_id))
        .order_by_desc(Column::UpdatedAt)
        .all(&orm(&ctx.db))
        .await?;
    Ok(Value::Array(
        rows.into_iter()
            .map(crate::agents::js)
            .map(|r| {
                json!({
                    "routineId": r["id"],
                    "name": r["name"],
                    "scheduleKind": r["scheduleKind"],
                    "cronExpr": r["cronExpr"],
                    "timezone": r["timezone"],
                    "eventKey": r["eventKey"],
                    "enabled": r["enabled"],
                    "nextRunAt": r["nextRunAt"],
                })
            })
            .collect(),
    ))
}

fn now_ms() -> i64 {
    i64::try_from(time::OffsetDateTime::now_utc().unix_timestamp_nanos() / 1_000_000)
        .unwrap_or_default()
}

async fn create_routine_tool(ctx: &ToolContext, args: &Value) -> Result<Value, ToolError> {
    if ctx.actor_can_edit == Some(false) {
        return Ok(not_editor());
    }
    let kind = text(args, "scheduleKind").unwrap_or("cron");
    let timezone = text(args, "timezone")
        .map(str::to_owned)
        .or_else(|| ctx.user_timezone.clone());
    if kind == "cron"
        && let Some(error) = crate::routines::routine_schedule_error(
            text(args, "cronExpr"),
            timezone.as_deref(),
            now_ms(),
        )
    {
        return Ok(json!({ "error": error }));
    }
    let connector = text(args, "connectorProvider").map(|provider| {
        json!({
            "provider": provider, "match": text(args, "connectorMatch"),
            "channel": text(args, "connectorChannel"), "repo": text(args, "connectorRepo"),
        })
    });
    let routine = crate::routines::create_routine(
        &ctx.db,
        crate::routines::NewRoutine {
            agent_id: ctx.agent_id.clone(),
            name: text(args, "name").unwrap_or_default().to_owned(),
            instructions: text(args, "instructions").unwrap_or_default().to_owned(),
            schedule_kind: Some(kind.to_owned()),
            cron_expr: text(args, "cronExpr").map(str::to_owned),
            timezone,
            event_key: text(args, "eventKey").map(str::to_owned),
            connector_config: connector,
            require_approval: Some(
                args.get("requireApproval")
                    .and_then(Value::as_bool)
                    .unwrap_or(true),
            ),
            created_by: Some(ctx.actor_user_id.clone()),
            ..crate::routines::NewRoutine::default()
        },
    )
    .await?;
    crate::routines::reindex_workspace(ctx.master.as_ref(), &ctx.db, &ctx.workspace_id).await;
    Ok(json!({
        "ok": true, "routineId": routine["id"], "name": routine["name"], "cronExpr": routine["cronExpr"],
        "timezone": routine["timezone"], "nextRunAt": routine["nextRunAt"],
    }))
}

async fn update_routine_tool(ctx: &ToolContext, args: &Value) -> Result<Value, ToolError> {
    if ctx.actor_can_edit == Some(false) {
        return Ok(not_editor());
    }
    let routine_id = text(args, "routineId").unwrap_or_default();
    let Some(existing) = crate::routines::get_routine(&ctx.db, routine_id).await? else {
        return Ok(json!({ "error": "Routine not found for this agent" }));
    };
    if existing["agentId"].as_str() != Some(ctx.agent_id.as_str()) {
        return Ok(json!({ "error": "Routine not found for this agent" }));
    }
    let mut changes = serde_json::Map::new();
    for key in [
        "name",
        "instructions",
        "cronExpr",
        "timezone",
        "enabled",
        "requireApproval",
    ] {
        if let Some(value) = args.get(key) {
            changes.insert(key.to_owned(), value.clone());
        }
    }
    if existing["scheduleKind"] == "cron"
        && (changes.contains_key("cronExpr") || changes.contains_key("timezone"))
    {
        let cron = changes
            .get("cronExpr")
            .and_then(Value::as_str)
            .or_else(|| existing["cronExpr"].as_str());
        let zone = changes
            .get("timezone")
            .and_then(Value::as_str)
            .or_else(|| existing["timezone"].as_str());
        if let Some(error) = crate::routines::routine_schedule_error(cron, zone, now_ms()) {
            return Ok(json!({ "error": error }));
        }
    }
    let Some(updated) = crate::routines::update_routine(&ctx.db, routine_id, &changes).await?
    else {
        return Ok(json!({ "error": "Failed to update routine" }));
    };
    crate::routines::reindex_workspace(ctx.master.as_ref(), &ctx.db, &ctx.workspace_id).await;
    Ok(json!({
        "ok": true, "routineId": updated["id"], "name": updated["name"], "cronExpr": updated["cronExpr"],
        "timezone": updated["timezone"], "enabled": updated["enabled"], "nextRunAt": updated["nextRunAt"],
    }))
}

async fn save_skill(ctx: &ToolContext, args: &Value) -> Result<Value, ToolError> {
    if ctx.actor_can_edit == Some(false) {
        return Ok(not_editor());
    }
    let skill_id = generate_id("skl");
    let status = if args.get("activate").and_then(Value::as_bool) == Some(false) {
        "draft"
    } else {
        "active"
    };
    let name = text(args, "name").unwrap_or_default().trim().to_owned();
    let conn = orm(&ctx.db);
    weldagent_skills::Entity::insert(weldagent_skills::ActiveModel {
        id: Set(skill_id.clone()),
        name: Set(name.clone()),
        description: Set(text(args, "description").map(str::to_owned)),
        instructions: Set(text(args, "instructions")
            .unwrap_or_default()
            .trim()
            .to_owned()),
        steps: Set(json!([])),
        status: Set(status.to_owned()),
        created_by: Set(Some(ctx.actor_user_id.clone())),
        source_agent_id: Set(Some(ctx.agent_id.clone())),
        ..Default::default()
    })
    .exec_without_returning(&conn)
    .await?;
    // enableSkillForAgent: an existing link is switched on, else created.
    let relinked = weldagent_agent_skills::Entity::update_many()
        .col_expr(weldagent_agent_skills::Column::Enabled, Expr::value(true))
        .filter(weldagent_agent_skills::Column::AgentId.eq(&ctx.agent_id))
        .filter(weldagent_agent_skills::Column::SkillId.eq(&skill_id))
        .exec(&conn)
        .await?;
    if relinked.rows_affected == 0 {
        weldagent_agent_skills::Entity::insert(weldagent_agent_skills::ActiveModel {
            id: Set(generate_id("asl")),
            agent_id: Set(ctx.agent_id.clone()),
            skill_id: Set(skill_id.clone()),
            enabled: Set(true),
            ..Default::default()
        })
        .exec_without_returning(&conn)
        .await?;
    }
    Ok(json!({ "ok": true, "skillId": skill_id, "name": name, "status": status }))
}

async fn remember(ctx: &ToolContext, args: &Value) -> Result<Value, ToolError> {
    if ctx.actor_can_edit == Some(false) {
        return Ok(not_editor());
    }
    let memory_id = generate_id("mem");
    weldagent_memories::Entity::insert(weldagent_memories::ActiveModel {
        id: Set(memory_id.clone()),
        agent_id: Set(ctx.agent_id.clone()),
        kind: Set(text(args, "kind").unwrap_or("preference").to_owned()),
        content: Set(text(args, "content").unwrap_or_default().trim().to_owned()),
        source: Set(Some("chat".to_owned())),
        created_by: Set(Some(ctx.actor_user_id.clone())),
        ..Default::default()
    })
    .exec_without_returning(&orm(&ctx.db))
    .await?;
    Ok(json!({ "ok": true, "memoryId": memory_id }))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_setup_hint_follows_the_status() {
        assert!(save_setup_hint("paused", false, false).contains("still paused"));
        assert!(save_setup_hint("draft", false, false).contains("not active"));
        assert!(save_setup_hint("active", true, false).contains("now active"));
        assert!(save_setup_hint("active", false, false).contains("still active"));
    }

    #[test]
    fn saving_the_setup_puts_a_draft_to_work() {
        assert_eq!(status_after_setup("draft", false), Some("active"));
        assert_eq!(status_after_setup("draft", true), Some("active"));
        // A paused agent comes back only when asked; an active one stays active.
        assert_eq!(status_after_setup("paused", false), None);
        assert_eq!(status_after_setup("paused", true), Some("active"));
        assert_eq!(status_after_setup("active", false), None);
    }

    #[test]
    fn instructions_must_say_when_to_act() {
        assert!(MENTIONS_ROUTINE.is_match("Every ticket gets a reply."));
        assert!(!MENTIONS_ROUTINE.is_match("Be nice and helpful always."));
    }

    #[test]
    fn ask_user_echoes_the_option_labels() {
        let out = ask_user(&json!({
            "question": "When?",
            "options": [{ "label": "Daily" }, { "label": "Weekly", "description": "x" }],
        }));
        assert_eq!(out["options"], json!(["Daily", "Weekly"]));
        assert_eq!(out["shownToUser"], true);
    }
}
