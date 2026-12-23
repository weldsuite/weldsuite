//! What the bridge of a connected agent calls (`weld agent connect`; ADR
//! AGENT-020): connect, wait for work, ask for an approval, hand in the
//! reply. The public API serves it at `/v1/agent-bridge/*` and hands each
//! call over in process as the person whose key it is
//! ([`crate::bridge_router`]); it is never on the listener.
//!
//! ```text
//! POST /connect                 { bridgeId, computer, name? }  the person's connected agent, made when there is none
//! POST /inbox                   { agentId, bridgeId, computer, active, capacity }  waits for work or a stop
//! POST /runs/{id}/approvals     { agentId, bridgeId, toolName, label, detail }
//! GET  /approvals/{id}          waits for the decision
//! POST /runs/{id}/finish        { agentId, bridgeId, outcome, text?, turns? }
//! POST /disconnect              { agentId, bridgeId }
//! ```
//!
//! Every call checks that the agent is connected and that the caller owns
//! it, so handing the agent to someone else cuts the old computer off. The
//! waiting calls hold no database connection: they watch a counter in the
//! cache, and look in the tenant database again only when it moved.

use std::collections::HashSet;
use std::sync::Arc;
use std::time::Duration;

use axum::body::Bytes;
use axum::extract::{Path, State};
use axum::response::{IntoResponse, Response};
use http::{HeaderMap, StatusCode};
use sea_orm::{DbErr, EntityTrait};
use serde_json::{Value, json};
use tokio::time::Instant;
use weldsuite_catalogs::permission_keys::{WELDAGENT_CREATE, WELDAGENT_MANAGE};
use weldsuite_db::orm;
use weldsuite_i18n::{Locale, t, tf};
use weldsuite_kit::validation::{Field, Number, Presence, Text};
use weldsuite_kit::{ApiError, Data, NoContent};
use weldsuite_ports::DynCache;
use weldsuite_schema::tenant::chat_messages;

use crate::agents::{
    CreateAgent, UpdateAgent, create_agent, get_agent, js, list_agents, update_agent,
};
use crate::approvals::{create_approval, get_approval};
use crate::connected::{
    self, CONNECTED_ICON, CONNECTED_MODEL, FINISHING, STOPPING, advance, channel_of,
    close_approvals, fail_run, fenced, has_old_icon, is_connected, pending_in, run_of, runs_in,
    voice, wake_count,
};
use crate::rooms::{
    RoomAgent, describe_room, load_reply_reference, load_room_context, post_agent_message, typing,
};
use crate::runs::{RunCompletion, complete_agent_run};
use crate::{AgentState, Caller, failed, validate};

const CONTEXT: &str = "weldagent/bridge";

/// How long a waiting call stays open. Shorter than a server's grace period.
const WAIT: Duration = Duration::from_secs(25);

/// How often a waiting call looks at the counter.
const TICK: Duration = Duration::from_secs(1);

/// "… is working" fades after six seconds in the clients.
const TYPING_EVERY: u32 = 4;

/// The most runs one bridge works on at a time.
const MAX_CAPACITY: f64 = 10.0;

/// A reply longer than this is cut (about ten screens of text).
const MAX_REPLY_CHARS: usize = 40_000;

/// The longest action an approval shows. A longer one is refused rather than
/// cut: nobody should approve what they can't read to the end.
const MAX_DETAIL_CHARS: usize = 12_000;

const ASK_FAILED: &str = "Failed to ask for approval";

const FINISH_FAILED: &str = "Failed to finish the work";

fn no_agent() -> Response {
    ApiError::not_found("Agent", None).into_response()
}

fn replaced() -> Response {
    ApiError::new(
        StatusCode::CONFLICT,
        "BRIDGE_REPLACED",
        "This agent is connected from another computer now",
    )
    .into_response()
}

fn no_cache() -> Response {
    ApiError::new(
        StatusCode::SERVICE_UNAVAILABLE,
        "SERVICE_UNAVAILABLE",
        "Connected agents need the server's cache, which is not available",
    )
    .into_response()
}

fn oops(message: &'static str) -> impl Fn(DbErr) -> Response {
    move |error| failed(&error, CONTEXT, message)
}

/// The caller's own connected agent.
async fn own_agent(caller: &Caller, agent_id: &str) -> Result<Value, Response> {
    get_agent(&caller.db, agent_id)
        .await
        .map_err(oops("Failed to load the agent"))?
        .filter(|agent| {
            is_connected(agent) && agent["ownerId"].as_str() == Some(caller.user_id.as_str())
        })
        .ok_or_else(no_agent)
}

/// The agent, for the bridge that holds it.
async fn held_agent(
    state: &AgentState,
    caller: &Caller,
    agent_id: &str,
    bridge_id: &str,
) -> Result<(Value, Arc<dyn DynCache>), Response> {
    let cache = state.cache.clone().ok_or_else(no_cache)?;
    let agent = own_agent(caller, agent_id).await?;
    match connected::holds(cache.as_ref(), agent_id, bridge_id).await {
        Ok(true) => Ok((agent, cache)),
        Ok(false) => Err(replaced()),
        Err(error) => {
            tracing::error!(%error, "[agent-api/{CONTEXT}] reading the bridge failed");
            Err(no_cache())
        }
    }
}

fn id_of(value: &Value) -> &str {
    value["id"].as_str().unwrap_or_default()
}

// ── POST /connect ───────────────────────────────────────────────────────────

/// `POST /connect`: the caller's connected agent, created when they have
/// none, and this computer as its one bridge. Work a previous bridge left
/// half done is closed and said so, never started again by itself.
pub(crate) async fn connect(
    State(state): State<AgentState>,
    caller: Caller,
    headers: HeaderMap,
    body: Bytes,
) -> Response {
    connect_with(&state, &caller, &headers, &body)
        .await
        .unwrap_or_else(|response| response)
}

async fn connect_with(
    state: &AgentState,
    caller: &Caller,
    headers: &HeaderMap,
    body: &Bytes,
) -> Result<Response, Response> {
    let (bridge_id, computer, name) = validate(headers, body, |issues, fields| {
        (
            issues
                .text(fields, "bridgeId", Presence::Required, Some(8), Some(100))
                .into_option()
                .unwrap_or_default(),
            issues
                .text(fields, "computer", Presence::Required, Some(1), Some(255))
                .into_option()
                .unwrap_or_default(),
            issues
                .text_with(
                    fields,
                    "name",
                    Presence::Optional,
                    Text::trimmed(Some(1), Some(255)),
                )
                .into_option(),
        )
    })?;
    let cache = state.cache.clone().ok_or_else(no_cache)?;
    let mine = list_agents(&caller.db, None, &caller.viewer())
        .await
        .map_err(oops("Failed to load the agent"))?
        .into_iter()
        .find(|agent| {
            is_connected(agent) && agent["ownerId"].as_str() == Some(caller.user_id.as_str())
        });
    let created = mine.is_none();
    let agent = if let Some(agent) = mine {
        if has_old_icon(&agent) {
            let patch = UpdateAgent {
                icon: Field::Set(CONNECTED_ICON.to_owned()),
                ..UpdateAgent::default()
            };
            update_agent(&caller.db, id_of(&agent), patch)
                .await
                .map_err(oops("Failed to connect the agent"))?
                .unwrap_or(agent)
        } else {
            agent
        }
    } else {
        if !caller
            .permissions
            .has_any(&[WELDAGENT_CREATE, WELDAGENT_MANAGE])
        {
            return Err(ApiError::forbidden()
                .with_message("Missing permission: weldagent:create")
                .into_response());
        }
        create_agent(
            &caller.db,
            CreateAgent {
                name: name.unwrap_or_else(|| "Claude Code".to_owned()),
                description: Some("Claude Code on its owner's computer".to_owned()),
                icon: Some(CONNECTED_ICON.to_owned()),
                model_id: Some(CONNECTED_MODEL.to_owned()),
                created_by: Some(caller.user_id.clone()),
                status: Some("active".to_owned()),
                visibility: Some("private".to_owned()),
                ..CreateAgent::default()
            },
        )
        .await
        .map_err(oops("Failed to create agent"))?
    };
    let agent_id = id_of(&agent);
    connected::take_over(cache.as_ref(), agent_id, &bridge_id)
        .await
        .map_err(|error| {
            tracing::error!(%error, "[agent-api/{CONTEXT}] taking the agent over failed");
            no_cache()
        })?;
    // Another computer's waiting call learns it was replaced.
    connected::wake(Some(&cache), agent_id).await;
    connected::mark_online(cache.as_ref(), agent_id, &computer).await;
    close_leftovers(state, caller, &agent)
        .await
        .map_err(oops("Failed to connect the agent"))?;
    Ok(Data(json!({
        "agent": { "id": agent_id, "name": agent["name"], "status": agent["status"] },
        "created": created,
    }))
    .into_response())
}

/// End the runs no bridge works on any more, and say so where they were asked.
async fn close_leftovers(state: &AgentState, caller: &Caller, agent: &Value) -> Result<(), DbErr> {
    let agent_id = id_of(agent);
    let voice = voice(&caller.db).await?;
    for run in runs_in(&caller.db, agent_id, &["running", STOPPING, FINISHING]).await? {
        fail_run(&caller.db, agent_id, id_of(&run), "Interrupted").await?;
        close_approvals(
            &caller.db,
            state.cache.as_ref(),
            agent_id,
            &run,
            &caller.user_id,
        )
        .await?;
        if run["status"] == "running" {
            post(
                state,
                caller,
                agent,
                &run,
                t(voice, "agent.connected.interrupted"),
                json!({ "failed": true }),
            )
            .await?;
        }
    }
    Ok(())
}

/// Post in the run's chat as the agent, under the message that asked, and
/// tell the owner. Returns the message id.
async fn post(
    state: &AgentState,
    caller: &Caller,
    agent: &Value,
    run: &Value,
    content: &str,
    extra: Value,
) -> Result<String, DbErr> {
    let trigger = &run["triggerData"];
    let message_id = trigger["messageId"].as_str().unwrap_or_default();
    let reply_to = load_reply_reference(&caller.db, message_id).await?;
    let mut metadata = extra.as_object().cloned().unwrap_or_default();
    metadata.insert("replyToMessageId".into(), json!(message_id));
    metadata.insert("runId".into(), run["id"].clone());
    post_agent_message(
        &caller.db,
        &state.run_env().notifier(),
        &caller.workspace_id,
        channel_of(run),
        &RoomAgent::of(agent),
        &caller.user_id,
        content,
        trigger["parentId"].as_str(),
        0,
        reply_to.as_ref(),
        std::slice::from_ref(&caller.user_id),
        Value::Object(metadata),
    )
    .await
}

// ── POST /inbox ─────────────────────────────────────────────────────────────

struct Inbox {
    agent_id: String,
    bridge_id: String,
    computer: String,
    /// The runs the bridge is working on.
    active: Vec<String>,
    /// How many more it can take.
    capacity: usize,
}

/// What a look in the inbox found.
#[derive(Default)]
struct Found {
    runs: Vec<Value>,
    stop: Vec<String>,
    /// Chats with work going on that waits for nobody.
    working: Vec<String>,
    paused: bool,
}

/// `POST /inbox`: wait until there is work for this bridge or something to
/// stop, at most [`WAIT`]. Taking work marks it running; a run the bridge
/// does not name as active never reached it and is given again.
pub(crate) async fn inbox(
    State(state): State<AgentState>,
    caller: Caller,
    headers: HeaderMap,
    body: Bytes,
) -> Response {
    inbox_with(&state, &caller, &headers, &body)
        .await
        .unwrap_or_else(|response| response)
}

async fn inbox_with(
    state: &AgentState,
    caller: &Caller,
    headers: &HeaderMap,
    body: &Bytes,
) -> Result<Response, Response> {
    let input = validate(headers, body, |issues, fields| Inbox {
        agent_id: issues
            .text(fields, "agentId", Presence::Required, Some(1), Some(30))
            .into_option()
            .unwrap_or_default(),
        bridge_id: issues
            .text(fields, "bridgeId", Presence::Required, Some(8), Some(100))
            .into_option()
            .unwrap_or_default(),
        computer: issues
            .text(fields, "computer", Presence::Required, Some(1), Some(255))
            .into_option()
            .unwrap_or_default(),
        active: issues
            .list(
                fields,
                "active",
                Presence::Required,
                None,
                Some(50),
                |issues, item| issues.item_text(item, Text::length(Some(1), Some(30))),
            )
            .into_option()
            .unwrap_or_default(),
        capacity: issues
            .whole_number(
                fields,
                "capacity",
                Presence::Required,
                Number {
                    min: Some(0.0),
                    max: Some(MAX_CAPACITY),
                    ..Number::default()
                },
            )
            .into_option()
            .and_then(|n| usize::try_from(n).ok())
            .unwrap_or_default(),
    })?;
    let until = Instant::now() + WAIT;
    loop {
        let (agent, cache) = held_agent(state, caller, &input.agent_id, &input.bridge_id).await?;
        connected::mark_online(cache.as_ref(), &input.agent_id, &input.computer).await;
        // Read before the look: what arrives during it moves the counter.
        let seen = wake_count(cache.as_ref(), &input.agent_id).await;
        let found = look(state, caller, &agent, &input)
            .await
            .map_err(oops("Failed to read the agent's work"))?;
        if !found.runs.is_empty() || !found.stop.is_empty() {
            return Ok(answer(&found));
        }
        let who = RoomAgent::of(&agent);
        let mut ticks = 0u32;
        loop {
            if ticks.is_multiple_of(TYPING_EVERY) {
                for channel in &found.working {
                    typing(state.realtime.as_ref(), channel, &who, true).await;
                }
            }
            if Instant::now() >= until {
                return Ok(answer(&found));
            }
            tokio::time::sleep(TICK).await;
            ticks += 1;
            if wake_count(cache.as_ref(), &input.agent_id).await != seen {
                break;
            }
        }
    }
}

fn answer(found: &Found) -> Response {
    Data(json!({ "runs": found.runs, "stop": found.stop, "paused": found.paused })).into_response()
}

async fn look(
    state: &AgentState,
    caller: &Caller,
    agent: &Value,
    input: &Inbox,
) -> Result<Found, DbErr> {
    let agent_id = input.agent_id.as_str();
    let mut found = Found {
        paused: agent["status"] != "active",
        ..Found::default()
    };
    let mut busy: HashSet<String> = HashSet::new();
    let open = runs_in(&caller.db, agent_id, &["running", STOPPING, FINISHING]).await?;
    // What has ended here must not go on there.
    found.stop.extend(
        input
            .active
            .iter()
            .filter(|active| !open.iter().any(|run| id_of(run) == active.as_str()))
            .cloned(),
    );
    for run in open {
        if run["status"] == FINISHING {
            busy.insert(channel_of(&run).to_owned());
            continue;
        }
        let id = id_of(&run);
        let has_it = input.active.iter().any(|active| active == id);
        if found.paused || run["status"] == STOPPING {
            if has_it {
                found.stop.push(id.to_owned());
            } else {
                fail_run(&caller.db, agent_id, id, "Stopped").await?;
            }
            continue;
        }
        if has_it {
            let channel = channel_of(&run).to_owned();
            if pending_in(&caller.db, agent_id, &channel).await?.is_empty() {
                found.working.push(channel.clone());
            }
            busy.insert(channel);
        } else if let Some(job) = job_of(caller, agent, &run).await? {
            busy.insert(channel_of(&run).to_owned());
            found.runs.push(job);
        }
    }
    if found.paused {
        return Ok(found);
    }
    for run in runs_in(&caller.db, agent_id, &["queued"]).await? {
        if found.runs.len() >= input.capacity {
            break;
        }
        // One session per chat: what comes next there waits its turn.
        let channel = channel_of(&run).to_owned();
        if busy.contains(&channel)
            || !advance(&caller.db, id_of(&run), &["queued"], "running").await?
        {
            continue;
        }
        if let Some(job) = job_of(caller, agent, &run).await? {
            typing(
                state.realtime.as_ref(),
                &channel,
                &RoomAgent::of(agent),
                true,
            )
            .await;
            busy.insert(channel);
            found.runs.push(job);
        }
    }
    Ok(found)
}

/// A run as the bridge gets it: what the owner wrote, where, and what was
/// said since the agent last spoke there. `None`, and the run failed, when
/// the message is gone or is not the owner's.
async fn job_of(caller: &Caller, agent: &Value, run: &Value) -> Result<Option<Value>, DbErr> {
    let agent_id = id_of(agent);
    let trigger = &run["triggerData"];
    let message_id = trigger["messageId"].as_str().unwrap_or_default();
    let message = chat_messages::Entity::find_by_id(message_id.to_owned())
        .one(&orm(&caller.db))
        .await?
        .map(js)
        .filter(|message| {
            message["deletedAt"].is_null()
                && message["authorId"].as_str() == Some(caller.user_id.as_str())
                && trigger["askedBy"].as_str() == Some(caller.user_id.as_str())
        });
    let Some(message) = message else {
        fail_run(
            &caller.db,
            agent_id,
            id_of(run),
            "The message is gone, or the agent has another owner now",
        )
        .await?;
        return Ok(None);
    };
    let channel_id = channel_of(run);
    let parent_id = trigger["parentId"].as_str();
    let spoken = format!("[{}]:", agent["name"].as_str().unwrap_or("Agent"));
    let recent = load_room_context(&caller.db, channel_id, message_id, parent_id).await?;
    let since = recent
        .iter()
        .rposition(|said| {
            said.role == weldsuite_ai::Role::Assistant && said.content.starts_with(&spoken)
        })
        .map_or(0, |last| last + 1);
    let attachments: Vec<&str> = message["attachments"]
        .as_array()
        .into_iter()
        .flatten()
        .filter_map(|file| file["name"].as_str().or(file["fileName"].as_str()))
        .collect();
    Ok(Some(json!({
        "id": run["id"],
        "channelId": channel_id,
        "text": trigger["text"],
        "author": message["authorName"],
        "attachments": attachments,
        "room": describe_room(&caller.db, channel_id).await?,
        "earlier": recent[since..].iter().map(|said| said.content.as_str()).collect::<Vec<_>>(),
    })))
}

// ── Approvals ───────────────────────────────────────────────────────────────

/// `POST /runs/{id}/approvals`: ask the owner, in the run's chat, whether the
/// session may do something.
pub(crate) async fn ask(
    State(state): State<AgentState>,
    caller: Caller,
    Path(run_id): Path<String>,
    headers: HeaderMap,
    body: Bytes,
) -> Response {
    ask_with(&state, &caller, &run_id, &headers, &body)
        .await
        .unwrap_or_else(|response| response)
}

async fn ask_with(
    state: &AgentState,
    caller: &Caller,
    run_id: &str,
    headers: &HeaderMap,
    body: &Bytes,
) -> Result<Response, Response> {
    let [agent_id, bridge_id, tool, label, detail] = validate(headers, body, |issues, fields| {
        [
            ("agentId", 1, 30),
            ("bridgeId", 8, 100),
            ("toolName", 1, 200),
            ("label", 1, 200),
            ("detail", 1, MAX_DETAIL_CHARS),
        ]
        .map(|(key, min, max)| {
            issues
                .text(fields, key, Presence::Required, Some(min), Some(max))
                .into_option()
                .unwrap_or_default()
        })
    })?;
    let (agent, cache) = held_agent(state, caller, &agent_id, &bridge_id).await?;
    let run = run_of(&caller.db, &agent_id, run_id)
        .await
        .map_err(oops(ASK_FAILED))?
        .filter(|run| run["status"] == "running")
        .ok_or_else(|| ApiError::conflict("This work has already ended").into_response())?;
    let name: String = format!("claude_code:{tool}").chars().take(100).collect();
    let approval = create_approval(
        &caller.db,
        &agent_id,
        Some(channel_of(&run)),
        &name,
        &json!({ "runId": run_id, "label": label, "detail": detail }),
        Some(&caller.user_id),
    )
    .await
    .map_err(oops(ASK_FAILED))?;
    let voice = voice(&caller.db).await.map_err(oops(ASK_FAILED))?;
    let content = format!(
        "{}\n\n{}\n\n{}",
        t(voice, "agent.connected.approval"),
        fenced(&detail),
        t(voice, "agent.connected.approvalHow"),
    );
    typing(
        state.realtime.as_ref(),
        channel_of(&run),
        &RoomAgent::of(&agent),
        false,
    )
    .await;
    post(
        state,
        caller,
        &agent,
        &run,
        &content,
        json!({ "approvals": [{ "id": approval["id"], "label": label, "status": "pending" }] }),
    )
    .await
    .map_err(oops(ASK_FAILED))?;
    // The waiting inbox call stops showing the chat as being worked on.
    connected::wake(Some(&cache), &agent_id).await;
    Ok(Data(json!({ "id": approval["id"], "status": "pending" })).into_response())
}

/// `GET /approvals/{id}`: the decision, waiting for it at most [`WAIT`].
pub(crate) async fn decision(
    State(state): State<AgentState>,
    caller: Caller,
    Path(id): Path<String>,
) -> Response {
    decision_with(&state, &caller, &id)
        .await
        .unwrap_or_else(|response| response)
}

async fn decision_with(
    state: &AgentState,
    caller: &Caller,
    id: &str,
) -> Result<Response, Response> {
    let cache = state.cache.clone().ok_or_else(no_cache)?;
    let until = Instant::now() + WAIT;
    let mut agent_id: Option<String> = None;
    loop {
        let seen = match &agent_id {
            Some(agent_id) => wake_count(cache.as_ref(), agent_id).await,
            None => None,
        };
        let approval = get_approval(&caller.db, id)
            .await
            .map_err(oops("Failed to load the approval"))?
            .ok_or_else(|| ApiError::not_found("Approval", None).into_response())?;
        let Some(of_agent) = agent_id.clone() else {
            // The first look finds whose it is; the next one can wait.
            let of_agent = approval["agentId"].as_str().unwrap_or_default().to_owned();
            own_agent(caller, &of_agent).await?;
            agent_id = Some(of_agent);
            continue;
        };
        if approval["status"] != "pending" {
            return Ok(Data(
                json!({ "id": id, "status": approval["status"], "reason": approval["reason"] }),
            )
            .into_response());
        }
        loop {
            if Instant::now() >= until {
                return Ok(Data(json!({ "id": id, "status": "pending" })).into_response());
            }
            tokio::time::sleep(TICK).await;
            if wake_count(cache.as_ref(), &of_agent).await != seen {
                break;
            }
        }
    }
}

// ── POST /runs/{id}/finish ──────────────────────────────────────────────────

/// `POST /runs/{id}/finish`: the work ended. `done` posts `text` as the
/// agent's reply, `failed` posts that it could not finish and why, `stopped`
/// posts nothing (the agent said so when it was asked to stop).
pub(crate) async fn finish(
    State(state): State<AgentState>,
    caller: Caller,
    Path(run_id): Path<String>,
    headers: HeaderMap,
    body: Bytes,
) -> Response {
    finish_with(&state, &caller, &run_id, &headers, &body)
        .await
        .unwrap_or_else(|response| response)
}

async fn finish_with(
    state: &AgentState,
    caller: &Caller,
    run_id: &str,
    headers: &HeaderMap,
    body: &Bytes,
) -> Result<Response, Response> {
    let (agent_id, bridge_id, outcome, text, turns) = validate(headers, body, |issues, fields| {
        (
            issues
                .text(fields, "agentId", Presence::Required, Some(1), Some(30))
                .into_option()
                .unwrap_or_default(),
            issues
                .text(fields, "bridgeId", Presence::Required, Some(8), Some(100))
                .into_option()
                .unwrap_or_default(),
            issues
                .choice(
                    fields,
                    "outcome",
                    Presence::Required,
                    &["done", "failed", "stopped"],
                )
                .into_option()
                .unwrap_or_default(),
            issues
                .text(fields, "text", Presence::Optional, None, None)
                .into_option()
                .unwrap_or_default(),
            issues
                .whole_number(
                    fields,
                    "turns",
                    Presence::Optional,
                    Number {
                        min: Some(0.0),
                        max: Some(1_000_000.0),
                        ..Number::default()
                    },
                )
                .into_option()
                .unwrap_or_default(),
        )
    })?;
    let (agent, cache) = held_agent(state, caller, &agent_id, &bridge_id).await?;
    let ended = || ApiError::conflict("This work has already ended").into_response();
    let run = run_of(&caller.db, &agent_id, run_id)
        .await
        .map_err(oops(FINISH_FAILED))?
        .ok_or_else(ended)?;
    // A repeated call, or one after the owner took the agent elsewhere,
    // posts nothing.
    if !advance(&caller.db, run_id, &["running", STOPPING], FINISHING)
        .await
        .map_err(oops(FINISH_FAILED))?
    {
        return Err(ended());
    }
    let stopped = outcome == "stopped" || run["status"] == STOPPING;
    let success = outcome == "done" && !stopped;
    let said = text.trim();
    let voice = voice(&caller.db).await.map_err(oops(FINISH_FAILED))?;
    let reply: Option<String> = if stopped {
        None
    } else if success {
        Some(if said.is_empty() {
            t(voice, "agent.connected.done").to_owned()
        } else {
            shortened(voice, said)
        })
    } else {
        let reason: String = said.chars().take(2000).collect();
        Some(tf(voice, "agent.connected.failed", &[("reason", &reason)]))
    };
    typing(
        state.realtime.as_ref(),
        channel_of(&run),
        &RoomAgent::of(&agent),
        false,
    )
    .await;
    if let Some(reply) = &reply {
        let extra = if success {
            json!({})
        } else {
            json!({ "failed": true })
        };
        if let Err(error) = post(state, caller, &agent, &run, reply, extra).await {
            // Not posted: the bridge may hand it in again.
            if let Err(error) = advance(&caller.db, run_id, &[FINISHING], "running").await {
                tracing::error!(%error, "[agent-api/{CONTEXT}] reopening the run failed");
            }
            return Err(failed(&error, CONTEXT, FINISH_FAILED));
        }
    }
    let error = if stopped {
        Some("Stopped".to_owned())
    } else {
        (!success).then(|| said.chars().take(2000).collect())
    };
    complete_agent_run(
        &caller.db,
        run_id,
        &agent_id,
        RunCompletion {
            success,
            result: success.then(|| {
                json!({
                    "summary": said.chars().take(2000).collect::<String>(),
                    "actionsPerformed": [],
                })
            }),
            error,
            total_iterations: turns,
            ..RunCompletion::default()
        },
    )
    .await
    .map_err(oops(FINISH_FAILED))?;
    close_approvals(&caller.db, Some(&cache), &agent_id, &run, &caller.user_id)
        .await
        .map_err(oops(FINISH_FAILED))?;
    // The chat is free: work that waited for it can start.
    connected::wake(Some(&cache), &agent_id).await;
    Ok(NoContent.into_response())
}

fn shortened(voice: Locale, text: &str) -> String {
    if text.chars().count() <= MAX_REPLY_CHARS {
        return text.to_owned();
    }
    let cut: String = text.chars().take(MAX_REPLY_CHARS).collect();
    format!("{cut}…\n\n{}", t(voice, "agent.connected.tooLong"))
}

// ── POST /disconnect ────────────────────────────────────────────────────────

/// `POST /disconnect`: the bridge stops. What it was working on is closed.
pub(crate) async fn disconnect(
    State(state): State<AgentState>,
    caller: Caller,
    headers: HeaderMap,
    body: Bytes,
) -> Response {
    let result = async {
        let [agent_id, bridge_id] = validate(&headers, &body, |issues, fields| {
            [("agentId", 1, 30), ("bridgeId", 8, 100)].map(|(key, min, max)| {
                issues
                    .text(fields, key, Presence::Required, Some(min), Some(max))
                    .into_option()
                    .unwrap_or_default()
            })
        })?;
        let (agent, cache) = held_agent(&state, &caller, &agent_id, &bridge_id).await?;
        connected::mark_offline(cache.as_ref(), &agent_id).await;
        close_leftovers(&state, &caller, &agent)
            .await
            .map_err(oops("Failed to disconnect the agent"))?;
        Ok(NoContent.into_response())
    }
    .await;
    result.unwrap_or_else(|response: Response| response)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_long_reply_is_cut_and_says_so() {
        assert_eq!(shortened(Locale::default(), "short"), "short");
        let long = "é".repeat(MAX_REPLY_CHARS + 1);
        let cut = shortened(Locale::default(), &long);
        assert!(cut.starts_with(&"é".repeat(MAX_REPLY_CHARS)));
        assert!(cut.ends_with("too long to post.)"));
    }
}
