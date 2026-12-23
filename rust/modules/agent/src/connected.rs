//! Connected agents (ADR AGENT-020): an agent whose work runs in Claude Code
//! on its owner's computer instead of on the install's model.
//!
//! In WeldSuite it is an agent like any other: it has a name and an avatar,
//! is mentioned in a chat, and posts its replies as itself. Its `modelId` is
//! [`CONNECTED_MODEL`], so nothing here ever runs a model for it. A message
//! from its owner that mentions it becomes a queued run; the bridge
//! (`weld agent connect`, [`crate::bridge`]) takes the run, works on it
//! locally, and hands the reply back.
//!
//! Someone who can steer it can run commands on that computer, so the rules
//! are stricter than for other agents:
//!
//! - only its owner gives it work, and only from WeldChat itself: a message
//!   posted through the API or the MCP server in the owner's name does not
//!   count (a Claude session that posts as the person can't steer another);
//! - only its owner approves what it asks for, a workspace manager included;
//! - a paused agent takes no work.
//!
//! Runs are `weldagent_agent_runs` rows with [`TRIGGER`] as their trigger:
//! `queued` → `running` → `completed` or `failed`, with [`STOPPING`] in
//! between when the owner said stop and [`FINISHING`] while the reply posts.

use std::sync::Arc;
use std::time::Duration;

use sea_orm::sea_query::Expr;
use sea_orm::sea_query::extension::postgres::PgExpr as _;
use sea_orm::{ColumnTrait, DbErr, EntityTrait, ExprTrait as _, QueryFilter, QueryOrder};
use serde_json::{Value, json};
use sqlx::PgPool;
use weldsuite_chat_domain::text::mention_bodies;
use weldsuite_db::orm;
use weldsuite_i18n::{Locale, t, tf};
use weldsuite_kit::ApiError;
use weldsuite_ports::DynCache;
use weldsuite_schema::tenant::weldagent_agent_runs::{self as runs, Column as Run};
use weldsuite_schema::tenant::weldagent_approvals::{self as approvals, Column as Approval};
use weldsuite_schema::tenant::{workspace_members, workspace_settings};

use crate::agents::js;
use crate::approvals::{decide_approval, mark_channel_approval_decided};
use crate::rooms::{RoomAgent, RoomCtx, RoomInput, post_agent_message, typing};
use crate::runs::{RunCompletion, complete_agent_run, create_agent_run};

/// The `modelId` of a connected agent. A sentinel like
/// [`crate::agents::POLICY_DEFAULT_MODEL`]; no route lets anyone set it.
pub const CONNECTED_MODEL: &str = "connected";

/// A connected agent's icon: the platform draws the Claude logo for it.
pub(crate) const CONNECTED_ICON: &str = "Claude";

/// The icon connected agents got before the logo.
const OLD_CONNECTED_ICON: &str = "Terminal";

/// The `triggerType` of the runs the bridge takes. Nothing else writes it.
pub const TRIGGER: &str = "bridge";

/// The owner said stop; the bridge has yet to stop the session.
pub const STOPPING: &str = "stopping";

/// The reply is being posted. Guards against posting it twice.
pub const FINISHING: &str = "finishing";

/// How long the bridge counts as connected after its last call.
pub const ONLINE_FOR: Duration = Duration::from_secs(75);

/// How long a wake-up or a bridge's claim on the agent is remembered.
const REMEMBER_FOR: Duration = Duration::from_hours(30 * 24);

/// What a route that would run the model answers for a connected agent.
pub(crate) fn runs_elsewhere() -> ApiError {
    ApiError::conflict(
        "This agent runs on its owner's computer. Mention it in WeldChat to give it work.",
    )
}

/// The language a connected agent's own words are in: the workspace's, since
/// everyone in the room reads them.
pub(crate) async fn voice(db: &PgPool) -> Result<Locale, DbErr> {
    use sea_orm::QuerySelect as _;
    let language: Option<Option<String>> = workspace_settings::Entity::find()
        .select_only()
        .column(workspace_settings::Column::Language)
        .into_tuple()
        .one(&orm(db))
        .await?;
    Ok(Locale::resolve([language.flatten().as_deref()]))
}

/// Whether this agent runs on its owner's computer.
pub fn is_connected(agent: &Value) -> bool {
    agent["modelId"] == CONNECTED_MODEL
}

/// Whether this connected agent still has the icon from before the logo.
pub(crate) fn has_old_icon(agent: &Value) -> bool {
    is_connected(agent) && agent["icon"] == OLD_CONNECTED_ICON
}

// ── The bridge's connection, in the cache ───────────────────────────────────

fn wake_key(agent_id: &str) -> String {
    format!("agent-bridge:wake:{agent_id}")
}

fn online_key(agent_id: &str) -> String {
    format!("agent-bridge:online:{agent_id}")
}

fn holder_key(agent_id: &str) -> String {
    format!("agent-bridge:holder:{agent_id}")
}

/// Tell the bridge, on whichever replica its call waits, to look again. A
/// failure is logged: the bridge's next call finds the work anyway.
pub(crate) async fn wake(cache: Option<&Arc<dyn DynCache>>, agent_id: &str) {
    let Some(cache) = cache else { return };
    if let Err(error) = cache
        .increment_boxed(&wake_key(agent_id), 1, Some(REMEMBER_FOR))
        .await
    {
        tracing::warn!(%error, "[weldagent/connected] waking the bridge failed");
    }
}

/// The wake-up counter: a change means there may be work.
pub(crate) async fn wake_count(cache: &dyn DynCache, agent_id: &str) -> Option<String> {
    cache
        .get_boxed(&wake_key(agent_id))
        .await
        .unwrap_or_else(|error| {
            tracing::warn!(%error, "[weldagent/connected] reading the wake-up counter failed");
            None
        })
}

/// Mark the bridge connected from `computer`.
pub(crate) async fn mark_online(cache: &dyn DynCache, agent_id: &str, computer: &str) {
    if let Err(error) = cache
        .put_boxed(&online_key(agent_id), computer, Some(ONLINE_FOR))
        .await
    {
        tracing::warn!(%error, "[weldagent/connected] marking the bridge connected failed");
    }
}

/// Forget the bridge: it disconnected, or its agent is paused or deleted.
pub(crate) async fn mark_offline(cache: &dyn DynCache, agent_id: &str) {
    if let Err(error) = cache.delete_boxed(&online_key(agent_id)).await {
        tracing::warn!(%error, "[weldagent/connected] marking the bridge disconnected failed");
    }
}

/// The computer the agent is connected from; `None` when it is not.
pub(crate) async fn online(cache: Option<&Arc<dyn DynCache>>, agent_id: &str) -> Option<String> {
    cache?.get_boxed(&online_key(agent_id)).await.ok().flatten()
}

/// Make `bridge_id` the one bridge of the agent: another computer that was
/// connected gets a refusal on its next call.
pub(crate) async fn take_over(
    cache: &dyn DynCache,
    agent_id: &str,
    bridge_id: &str,
) -> Result<(), weldsuite_ports::PortError> {
    cache
        .put_boxed(&holder_key(agent_id), bridge_id, Some(REMEMBER_FOR))
        .await
}

/// Whether `bridge_id` is (still) the agent's bridge. A forgotten holder
/// (an emptied cache) goes to whoever asks first.
pub(crate) async fn holds(
    cache: &dyn DynCache,
    agent_id: &str,
    bridge_id: &str,
) -> Result<bool, weldsuite_ports::PortError> {
    if let Some(holder) = cache.get_boxed(&holder_key(agent_id)).await? {
        return Ok(holder == bridge_id);
    }
    take_over(cache, agent_id, bridge_id).await?;
    Ok(true)
}

// ── What the owner writes ───────────────────────────────────────────────────

/// What a message to a connected agent asks for.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum Asks {
    Work,
    /// Exactly "stop".
    Stop,
    /// Exactly "approve".
    Approve,
    /// Exactly "reject".
    Reject,
}

/// The message without its mention of the agent.
pub(crate) fn without_mention(content: &str, agent_id: &str) -> String {
    let mut out = content.to_owned();
    for body in mention_bodies(content) {
        if body.split([':', '|']).next() == Some(agent_id) {
            out = out.replace(&format!("<@{body}>"), "");
        }
    }
    out.trim().to_owned()
}

/// Whether the text itself names the agent (a quoted reply also "mentions"
/// the author it answers, without naming them).
fn names(content: &str, agent_id: &str) -> bool {
    mention_bodies(content)
        .iter()
        .any(|body| body.split([':', '|']).next() == Some(agent_id))
}

/// One word, and nothing else, is a command. "Approve" and "reject" are for
/// the apps that show no buttons; a longer message is always work, so a
/// "yes" to something else never approves a command.
pub(crate) fn asks(text: &str) -> Asks {
    let word = text
        .trim()
        .trim_end_matches(['.', '!'])
        .trim_end()
        .to_lowercase();
    match word.as_str() {
        "stop" => Asks::Stop,
        "approve" => Asks::Approve,
        "reject" => Asks::Reject,
        _ => Asks::Work,
    }
}

/// Text in a fenced code block nothing inside it can close.
pub(crate) fn fenced(text: &str) -> String {
    let mut longest = 0usize;
    let mut current = 0usize;
    for ch in text.chars() {
        current = if ch == '`' { current + 1 } else { 0 };
        longest = Ord::max(longest, current);
    }
    let fence = "`".repeat(Ord::max(longest + 1, 3));
    format!("{fence}\n{text}\n{fence}")
}

// ── Runs ────────────────────────────────────────────────────────────────────

/// The agent's bridge runs in one of `statuses`, oldest first.
pub(crate) async fn runs_in(
    db: &PgPool,
    agent_id: &str,
    statuses: &[&str],
) -> Result<Vec<Value>, DbErr> {
    Ok(runs::Entity::find()
        .filter(Run::AgentId.eq(agent_id))
        .filter(Run::TriggerType.eq(TRIGGER))
        .filter(Run::Status.is_in(statuses.iter().copied()))
        .order_by_asc(Run::CreatedAt)
        .order_by_asc(Run::Id)
        .all(&orm(db))
        .await?
        .into_iter()
        .map(js)
        .collect())
}

/// One bridge run of the agent.
pub(crate) async fn run_of(
    db: &PgPool,
    agent_id: &str,
    run_id: &str,
) -> Result<Option<Value>, DbErr> {
    Ok(runs::Entity::find_by_id(run_id.to_owned())
        .filter(Run::AgentId.eq(agent_id))
        .filter(Run::TriggerType.eq(TRIGGER))
        .one(&orm(db))
        .await?
        .map(js))
}

/// Move a run on, only from one of `from`; `false` when something else did
/// first. Moving to `running` stamps its start.
pub(crate) async fn advance(
    db: &PgPool,
    run_id: &str,
    from: &[&str],
    to: &str,
) -> Result<bool, DbErr> {
    let mut update = runs::Entity::update_many().col_expr(Run::Status, Expr::value(to));
    if from == ["queued"] && to == "running" {
        update = update.col_expr(Run::StartedAt, Expr::value(crate::agents::now_tz()));
    }
    let moved = update
        .filter(Run::Id.eq(run_id))
        .filter(Run::Status.is_in(from.iter().copied()))
        .exec(&orm(db))
        .await?;
    Ok(moved.rows_affected > 0)
}

/// Whether a message already became a run (a retried job).
async fn already_queued(db: &PgPool, agent_id: &str, message_id: &str) -> Result<bool, DbErr> {
    Ok(runs::Entity::find()
        .filter(Run::AgentId.eq(agent_id))
        .filter(Run::TriggerType.eq(TRIGGER))
        .filter(
            Expr::col(Run::TriggerData)
                .cast_json_field("messageId")
                .eq(message_id),
        )
        .one(&orm(db))
        .await?
        .is_some())
}

/// The channel a run works in.
pub(crate) fn channel_of(run: &Value) -> &str {
    run["triggerData"]["channelId"].as_str().unwrap_or_default()
}

/// End a run that produced nothing.
pub(crate) async fn fail_run(
    db: &PgPool,
    agent_id: &str,
    run_id: &str,
    why: &str,
) -> Result<(), DbErr> {
    complete_agent_run(
        db,
        run_id,
        agent_id,
        RunCompletion {
            error: Some(why.to_owned()),
            ..RunCompletion::default()
        },
    )
    .await
}

// ── Approvals ───────────────────────────────────────────────────────────────

/// The agent's undecided approvals in a channel, oldest first.
pub(crate) async fn pending_in(
    db: &PgPool,
    agent_id: &str,
    channel_id: &str,
) -> Result<Vec<Value>, DbErr> {
    Ok(approvals::Entity::find()
        .filter(Approval::AgentId.eq(agent_id))
        .filter(Approval::ConversationId.eq(channel_id))
        .filter(Approval::Status.eq("pending"))
        .order_by_asc(Approval::CreatedAt)
        .all(&orm(db))
        .await?
        .into_iter()
        .map(js)
        .collect())
}

/// Decide a connected agent's approval: the row and the card in the chat
/// change, and the bridge, which waits for it, acts. Nothing runs here.
/// `None` when it was already decided.
pub(crate) async fn decide(
    db: &PgPool,
    cache: Option<&Arc<dyn DynCache>>,
    approval: &Value,
    decision: &str,
    decided_by: &str,
    reason: Option<&str>,
) -> Result<Option<Value>, DbErr> {
    let id = approval["id"].as_str().unwrap_or_default();
    let Some(decided) = decide_approval(db, id, decision, decided_by, reason).await? else {
        return Ok(None);
    };
    if let Some(channel) = approval["conversationId"].as_str() {
        mark_channel_approval_decided(db, channel, id, decision).await;
    }
    wake(cache, approval["agentId"].as_str().unwrap_or_default()).await;
    Ok(Some(decided))
}

/// Close what a run still asked when it ended: nobody waits for it any more.
pub(crate) async fn close_approvals(
    db: &PgPool,
    cache: Option<&Arc<dyn DynCache>>,
    agent_id: &str,
    run: &Value,
    owner_id: &str,
) -> Result<(), DbErr> {
    for approval in pending_in(db, agent_id, channel_of(run)).await? {
        if approval["args"]["runId"] == run["id"] {
            decide(
                db,
                cache,
                &approval,
                "rejected",
                owner_id,
                Some("The work ended before this was decided"),
            )
            .await?;
        }
    }
    Ok(())
}

// ── A message in a room ─────────────────────────────────────────────────────

/// The owner's name as the room knows it.
async fn owner_name(db: &PgPool, voice: Locale, owner_id: &str) -> Result<String, DbErr> {
    use sea_orm::QuerySelect as _;
    let name: Option<Option<String>> = workspace_members::Entity::find()
        .select_only()
        .column(workspace_members::Column::Name)
        .filter(workspace_members::Column::UserId.eq(owner_id))
        .into_tuple()
        .one(&orm(db))
        .await?;
    Ok(name
        .flatten()
        .filter(|name| !name.trim().is_empty())
        .unwrap_or_else(|| t(voice, "agent.connected.anOwner").to_owned()))
}

/// A room message reached a connected agent: queue it for the bridge when it
/// is its owner's, or say why not. Rooms set to `always`, other agents and
/// automations never reach the computer, and get no answer.
///
/// # Errors
///
/// The tenant database fails.
pub(crate) async fn on_room_message(
    ctx: &RoomCtx,
    agent: &Value,
    input: &RoomInput,
    reply_to: Option<&Value>,
) -> Result<(), DbErr> {
    let db = &ctx.db;
    let agent_id = agent["id"].as_str().unwrap_or_default();
    if input.author_type != "user"
        || input.hop != 0
        || !input.mentioned_agent_ids.iter().any(|id| id == agent_id)
    {
        return Ok(());
    }
    let voice = voice(db).await?;
    let who = RoomAgent::of(agent);
    let cache = ctx.env.cache.as_ref();
    let notifier = ctx.env.notifier();
    // An aside is no answer to its owner: what the owner writes after it is
    // not for the agent (`chat_domain::agents::continued_agent`).
    let post = |content: String, metadata: Value| {
        let (who, notifier) = (&who, &notifier);
        async move {
            post_agent_message(
                db,
                notifier,
                &ctx.org_id,
                &input.channel_id,
                who,
                &ctx.invoker_user_id,
                &content,
                input.parent_id.as_deref(),
                0,
                reply_to,
                &[],
                metadata,
            )
            .await
            .map(|_| ())
        }
    };
    let say = |key: &str| post(t(voice, key).to_owned(), json!({}));
    let aside = |content: String| post(content, json!({ "aside": true }));
    let owner = agent["ownerId"].as_str().unwrap_or_default();
    let named = names(&input.message_content, agent_id);
    if owner.is_empty() || input.author_id != owner || ctx.invoker_user_id != owner {
        // A colleague who only quotes the agent talks to the room, not to it.
        if named {
            let name = owner_name(db, voice, owner).await?;
            aside(tf(
                voice,
                "agent.connected.onlyOwner",
                &[("name", name.as_str())],
            ))
            .await?;
        }
        return Ok(());
    }
    if input.from_api {
        if named {
            aside(t(voice, "agent.connected.notFromApi").to_owned()).await?;
        }
        return Ok(());
    }
    let text = without_mention(&input.message_content, agent_id);
    match asks(&text) {
        Asks::Stop => return stop(ctx, agent_id, input, say).await,
        decision @ (Asks::Approve | Asks::Reject) => {
            let pending = pending_in(db, agent_id, &input.channel_id).await?;
            match pending.as_slice() {
                // Nothing waits: the word is an answer to what it said.
                [] => {}
                [approval] => {
                    let decision = if decision == Asks::Approve {
                        "approved"
                    } else {
                        "rejected"
                    };
                    decide(db, cache, approval, decision, owner, None).await?;
                    return Ok(());
                }
                _ => {
                    return say("agent.connected.severalApprovals").await;
                }
            }
        }
        Asks::Work => {}
    }
    if agent["status"] != "active" {
        return say("agent.connected.paused").await;
    }
    if already_queued(db, agent_id, &input.message_id).await? {
        return Ok(());
    }
    create_agent_run(
        db,
        agent_id,
        Some("queued"),
        TRIGGER,
        Some(&json!({
            "channelId": input.channel_id,
            "messageId": input.message_id,
            "parentId": input.parent_id,
            "askedBy": input.author_id,
            // As it was sent: an edit, which the API can make too, is no order.
            "text": text,
        })),
    )
    .await?;
    wake(cache, agent_id).await;
    if online(cache, agent_id).await.is_some() {
        typing(ctx.env.realtime.as_ref(), &input.channel_id, &who, true).await;
        Ok(())
    } else {
        say("agent.connected.offline").await
    }
}

/// "Stop": drop what waits in this room and interrupt what runs.
async fn stop<F, R>(ctx: &RoomCtx, agent_id: &str, input: &RoomInput, say: F) -> Result<(), DbErr>
where
    F: Fn(&str) -> R,
    R: Future<Output = Result<(), DbErr>>,
{
    let mut stopped = false;
    for run in runs_in(&ctx.db, agent_id, &["queued", "running", STOPPING]).await? {
        if channel_of(&run) != input.channel_id {
            continue;
        }
        let run_id = run["id"].as_str().unwrap_or_default();
        if advance(&ctx.db, run_id, &["queued"], FINISHING).await? {
            fail_run(&ctx.db, agent_id, run_id, "Stopped").await?;
            stopped = true;
        } else if advance(&ctx.db, run_id, &["running"], STOPPING).await? {
            stopped = true;
        }
    }
    wake(ctx.env.cache.as_ref(), agent_id).await;
    say(if stopped {
        "agent.connected.stopped"
    } else {
        "agent.connected.nothingToStop"
    })
    .await
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_the_sentinel_is_connected() {
        assert!(is_connected(&json!({ "modelId": "connected" })));
        assert!(!is_connected(&json!({ "modelId": "default" })));
        assert!(!is_connected(&json!({})));
    }

    #[test]
    fn one_word_is_a_command_and_a_sentence_is_work() {
        assert_eq!(asks("stop"), Asks::Stop);
        assert_eq!(asks(" Stop! "), Asks::Stop);
        assert_eq!(asks("Approve."), Asks::Approve);
        assert_eq!(asks("REJECT"), Asks::Reject);
        for text in [
            "yes",
            "ok",
            "approve the invoice",
            "stop the server when done",
            "",
        ] {
            assert_eq!(asks(text), Asks::Work, "{text}");
        }
    }

    #[test]
    fn its_own_mention_is_dropped_and_others_stay() {
        assert_eq!(
            without_mention("<@agt_1> ask <@user_2> about it", "agt_1"),
            "ask <@user_2> about it"
        );
        assert_eq!(without_mention("hey <@agt_10>", "agt_1"), "hey <@agt_10>");
        assert!(names("hey <@agt_1>", "agt_1"));
        assert!(!names("hey <@agt_10>", "agt_1"));
        assert!(!names("hey", "agt_1"));
    }

    /// A command can hold backticks; it must not end its own block and pass
    /// the rest off as something the agent said.
    #[test]
    fn a_fence_outlasts_what_it_holds() {
        assert_eq!(fenced("ls"), "```\nls\n```");
        assert_eq!(fenced("a ``` b"), "````\na ``` b\n````");
        assert_eq!(fenced("`````"), "``````\n`````\n``````");
    }
}
