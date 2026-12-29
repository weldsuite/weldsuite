//! What agents made for a person and they have not looked at yet: "Ready for
//! you" on Home (ADR AGENT-021). `GET /weldagent/ready` lists it from the
//! replies themselves (a `work` visual with a finding), and
//! `POST /weldagent/conversations/{id}/seen` says the person saw what a
//! conversation holds, by opening it or by waving it off on Home.
//!
//! What was seen is kept on the message (`metadata.seenAt`), so it holds on
//! every device. Conversations are private to their person: like the other
//! conversation routes these ask for the session and filter by the user.

use std::collections::{HashMap, HashSet};

use axum::extract::Path;
use axum::response::{IntoResponse, Response};
use sea_orm::{
    ColumnTrait, Condition, DbErr, EntityTrait, QueryFilter, QueryOrder, QuerySelect, QueryTrait,
    sea_query::Expr,
};
use serde_json::{Value, json};
use sqlx::PgPool;
use time::Duration;
use weldsuite_db::orm;
use weldsuite_kit::Data;
use weldsuite_schema::tenant::weldagent_agents::{self as agents, Column as Agent};
use weldsuite_schema::tenant::weldagent_approvals as approvals;
use weldsuite_schema::tenant::weldagent_conversations::{self as conversations, Column};
use weldsuite_schema::tenant::weldagent_messages::{self as messages, Column as Message};

use crate::agents::now_tz;
use crate::tools::extract_visuals;
use crate::{Caller, failed};

const CONTEXT: &str = "weldagent/ready";

/// Older work is no news.
const DAYS: i64 = 7;
/// Conversations looked at, most recent first.
const CONVERSATIONS: u64 = 50;
/// Replies read.
const REPLIES: u64 = 40;
/// Items listed.
const ITEMS: usize = 5;
/// How a reply carries work, in its content: the marker's own JSON.
const HAS_WORK: &str = r#"%"type":"work"%"#;

const SEEN_AT: &str = "seenAt";

fn seen(message: &messages::Model) -> bool {
    message
        .metadata
        .as_ref()
        .is_some_and(|metadata| metadata[SEEN_AT].is_string())
}

/// The replies that show work in these conversations, newest first.
async fn replies_with_work(
    db: &PgPool,
    conversation_ids: impl IntoIterator<Item = String>,
) -> Result<Vec<messages::Model>, DbErr> {
    messages::Entity::find()
        .filter(Message::ConversationId.is_in(conversation_ids))
        .filter(Message::Role.eq("assistant"))
        .filter(Message::DeletedAt.is_null())
        .filter(Message::CreatedAt.gt(now_tz() - Duration::days(DAYS)))
        .filter(Message::Content.like(HAS_WORK))
        .order_by_desc(Message::CreatedAt)
        .order_by_desc(Message::Id)
        .limit(REPLIES)
        .all(&orm(db))
        .await
}

/// The work with a finding a reply shows; of several, the last.
fn finding_of(content: &str) -> Option<Value> {
    let (_, visuals) = extract_visuals(content);
    visuals.into_iter().rev().find(|visual| {
        visual["type"] == "work"
            && visual["finding"]
                .as_str()
                .is_some_and(|text| !text.is_empty())
    })
}

/// The chats a person can open. They have one with each agent; an older second
/// one cannot be opened.
fn chats_of(user_id: &str) -> Condition {
    Condition::all()
        .add(Column::UserId.eq(user_id))
        .add(Column::DeletedAt.is_null())
        .add(
            Condition::any()
                .add(Column::AgentId.is_null())
                .add(Column::IsMain.eq(true)),
        )
}

/// The names of the agents that are still there.
async fn names_of(db: &PgPool, ids: Vec<String>) -> Result<HashMap<String, String>, DbErr> {
    if ids.is_empty() {
        return Ok(HashMap::new());
    }
    let named = agents::Entity::find()
        .select_only()
        .columns([Agent::Id, Agent::Name])
        .filter(Agent::Id.is_in(ids))
        .filter(Agent::DeletedAt.is_null())
        .into_tuple::<(String, String)>()
        .all(&orm(db))
        .await?;
    Ok(named.into_iter().collect())
}

/// What waits for the person: the newest work of each conversation, unless
/// they saw it, and the actions that wait for their yes.
pub(crate) async fn ready_for(db: &PgPool, user_id: &str) -> Result<Value, DbErr> {
    let conn = orm(db);
    let chats: HashMap<String, Option<String>> = conversations::Entity::find()
        .select_only()
        .columns([Column::Id, Column::AgentId])
        .filter(chats_of(user_id))
        .filter(Column::LastMessageAt.gt(now_tz() - Duration::days(DAYS)))
        .order_by_desc(Column::LastMessageAt)
        .limit(CONVERSATIONS)
        .into_tuple::<(String, Option<String>)>()
        .all(&conn)
        .await?
        .into_iter()
        .collect();
    let names = names_of(db, chats.values().flatten().cloned().collect()).await?;

    let mut looked_at = HashSet::new();
    let mut shown = HashSet::new();
    let mut items = Vec::new();
    for reply in replies_with_work(db, chats.keys().cloned()).await? {
        // The newest decides: what came before it was followed up.
        if !looked_at.insert(reply.conversation_id.clone()) || seen(&reply) {
            continue;
        }
        let agent_id = chats.get(&reply.conversation_id).cloned().flatten();
        let agent_name = agent_id.as_ref().and_then(|id| names.get(id));
        if agent_id.is_some() && agent_name.is_none() {
            continue;
        }
        let Some(work) = finding_of(&reply.content) else {
            continue;
        };
        if !shown.insert(format!("{}:{}", work["kind"], work["id"])) {
            continue;
        }
        items.push(json!({
            "messageId": reply.id,
            "conversationId": reply.conversation_id,
            "agentId": agent_id,
            "agentName": agent_name,
            "createdAt": weldsuite_events::iso_timestamp(reply.created_at),
            "work": work,
        }));
        if items.len() == ITEMS {
            break;
        }
    }
    Ok(json!({
        "work": items,
        "approvals": approvals_for(db, user_id).await?,
    }))
}

/// The actions that wait for this person's yes in their own chats, counted per
/// agent, however long ago they were asked. What an agent asks in a room is
/// asked there.
async fn approvals_for(db: &PgPool, user_id: &str) -> Result<Vec<Value>, DbErr> {
    let own = conversations::Entity::find()
        .select_only()
        .column(Column::Id)
        .filter(chats_of(user_id))
        .into_query();
    let waiting = approvals::Entity::find()
        .select_only()
        .column(approvals::Column::AgentId)
        .column_as(approvals::Column::Id.count(), "waiting")
        .filter(approvals::Column::Status.eq("pending"))
        .filter(approvals::Column::ConversationId.in_subquery(own))
        .group_by(approvals::Column::AgentId)
        .order_by_asc(approvals::Column::AgentId)
        .into_tuple::<(String, i64)>()
        .all(&orm(db))
        .await?;
    let names = names_of(db, waiting.iter().map(|(id, _)| id.clone()).collect()).await?;
    Ok(waiting
        .into_iter()
        .filter_map(|(agent_id, count)| {
            let name = names.get(&agent_id)?;
            Some(json!({ "agentId": agent_id, "agentName": name, "count": count }))
        })
        .collect())
}

/// Marks the work a conversation shows as seen. False when it is not this
/// person's conversation.
pub(crate) async fn mark_seen(
    db: &PgPool,
    user_id: &str,
    conversation_id: &str,
) -> Result<bool, DbErr> {
    let conn = orm(db);
    let own = conversations::Entity::find_by_id(conversation_id)
        .filter(Column::UserId.eq(user_id))
        .filter(Column::DeletedAt.is_null())
        .one(&conn)
        .await?;
    if own.is_none() {
        return Ok(false);
    }
    let now = now_tz();
    for reply in replies_with_work(db, [conversation_id.to_owned()]).await? {
        if seen(&reply) {
            continue;
        }
        let mut metadata = match reply.metadata {
            Some(Value::Object(fields)) => fields,
            _ => serde_json::Map::new(),
        };
        metadata.insert(
            SEEN_AT.to_owned(),
            json!(weldsuite_events::iso_timestamp(now)),
        );
        messages::Entity::update_many()
            .col_expr(Message::Metadata, Expr::value(Value::Object(metadata)))
            .filter(Message::Id.eq(reply.id))
            .exec(&conn)
            .await?;
    }
    Ok(true)
}

/// `GET /weldagent/ready`.
pub(crate) async fn list(caller: Caller) -> Response {
    match ready_for(&caller.db, &caller.user_id).await {
        Ok(items) => Data(items).into_response(),
        Err(error) => failed(&error, CONTEXT, "Failed to list what is ready"),
    }
}

/// `POST /weldagent/conversations/{conversation_id}/seen`.
pub(crate) async fn see(caller: Caller, Path(conversation_id): Path<String>) -> Response {
    match mark_seen(&caller.db, &caller.user_id, &conversation_id).await {
        Ok(true) => weldsuite_kit::NoContent.into_response(),
        Ok(false) => weldsuite_kit::ApiError::not_found("Conversation", Some(&conversation_id))
            .into_response(),
        Err(error) => failed(&error, CONTEXT, "Failed to mark the work as seen"),
    }
}

#[cfg(test)]
#[allow(clippy::disallowed_methods, reason = "test fixtures")]
mod tests {
    use super::*;
    use crate::conversations::touch_conversation;
    use sea_orm::ActiveValue::Set;
    use weldsuite_kit::generate_id;

    fn work(id: &str, finding: Option<&str>) -> String {
        let mut spec = json!({ "type": "work", "kind": "sheet", "id": id, "title": "Tickets" });
        if let Some(finding) = finding {
            spec["finding"] = json!(finding);
        }
        format!("{}Here it is.", crate::tools::visual_marker(&spec))
    }

    async fn conversation(db: &PgPool, user: &str) -> String {
        let id = generate_id("conv");
        conversations::Entity::insert(conversations::ActiveModel {
            id: Set(id.clone()),
            user_id: Set(user.to_owned()),
            name: Set("Chat".to_owned()),
            ..Default::default()
        })
        .exec_without_returning(&orm(db))
        .await
        .expect("conversation");
        id
    }

    async fn reply(db: &PgPool, conversation_id: &str, content: String, minutes_ago: i64) {
        let conn = orm(db);
        messages::Entity::insert(messages::ActiveModel {
            id: Set(generate_id("msg")),
            conversation_id: Set(conversation_id.to_owned()),
            role: Set("assistant".to_owned()),
            content: Set(content),
            created_at: Set(now_tz() - Duration::minutes(minutes_ago)),
            ..Default::default()
        })
        .exec_without_returning(&conn)
        .await
        .expect("message");
        touch_conversation(&conn, conversation_id)
            .await
            .expect("touched");
    }

    fn findings(ready: &Value) -> Vec<&str> {
        ready["work"]
            .as_array()
            .into_iter()
            .flatten()
            .filter_map(|item| item["work"]["finding"].as_str())
            .collect()
    }

    #[tokio::test]
    async fn work_waits_on_home_until_its_person_saw_it() {
        let Ok(url) = std::env::var("WELDSUITE_TEST_TENANT_URL") else {
            eprintln!("WELDSUITE_TEST_TENANT_URL not set; skipping");
            return;
        };
        let db = sqlx::postgres::PgPoolOptions::new()
            .connect_lazy(&url)
            .expect("tenant pool");
        let user = generate_id("user");
        let first = conversation(&db, &user).await;
        let second = conversation(&db, &user).await;
        reply(&db, &first, work("sht_1", Some("Old news")), 50).await;
        reply(&db, &first, work("sht_1", Some("Two are late")), 40).await;
        reply(&db, &first, "Anything else?".to_owned(), 39).await;
        reply(&db, &second, work("sht_2", Some("All paid")), 20).await;
        // Without a finding there is nothing to tell; too old is no news.
        let plain = conversation(&db, &user).await;
        reply(&db, &plain, work("sht_3", None), 5).await;
        let stale = conversation(&db, &user).await;
        reply(&db, &stale, work("sht_4", Some("Stale")), 60 * 24 * 8).await;

        let items = ready_for(&db, &user).await.expect("ready");
        assert_eq!(findings(&items), ["All paid", "Two are late"], "{items}");
        assert_eq!(items["work"][0]["conversationId"], second.as_str());

        // Someone else's conversation cannot be waved off.
        assert!(!mark_seen(&db, "user_other", &second).await.expect("seen"));
        assert!(mark_seen(&db, &user, &second).await.expect("seen"));
        let items = ready_for(&db, &user).await.expect("ready");
        assert_eq!(findings(&items), ["Two are late"]);

        // Seen is about what was there: the next result is news again.
        reply(&db, &second, work("sht_2", Some("One is unpaid")), 0).await;
        let items = ready_for(&db, &user).await.expect("ready");
        assert_eq!(findings(&items), ["One is unpaid", "Two are late"]);
    }

    #[tokio::test]
    async fn an_action_waits_on_home_however_old_its_chat_is() {
        let Ok(url) = std::env::var("WELDSUITE_TEST_TENANT_URL") else {
            eprintln!("WELDSUITE_TEST_TENANT_URL not set; skipping");
            return;
        };
        let db = sqlx::postgres::PgPoolOptions::new()
            .connect_lazy(&url)
            .expect("tenant pool");
        let conn = orm(&db);
        let user = generate_id("user");
        let agent_id = generate_id("agt");
        agents::Entity::insert(agents::ActiveModel {
            id: Set(agent_id.clone()),
            name: Set("Invoice chaser".to_owned()),
            ..Default::default()
        })
        .exec_without_returning(&conn)
        .await
        .expect("agent");
        let chat = generate_id("conv");
        conversations::Entity::insert(conversations::ActiveModel {
            id: Set(chat.clone()),
            user_id: Set(user.clone()),
            agent_id: Set(Some(agent_id.clone())),
            is_main: Set(true),
            name: Set("Chat".to_owned()),
            last_message_at: Set(Some(now_tz() - Duration::days(30))),
            ..Default::default()
        })
        .exec_without_returning(&conn)
        .await
        .expect("conversation");
        let args = json!({});
        crate::approvals::create_approval(&db, &agent_id, Some(&chat), "send_email", &args, None)
            .await
            .expect("approval");

        let items = ready_for(&db, &user).await.expect("ready");
        let expected = json!([{ "agentId": agent_id, "agentName": "Invoice chaser", "count": 1 }]);
        assert_eq!(items["approvals"], expected);
        let items = ready_for(&db, "user_other").await.expect("ready");
        assert_eq!(items["approvals"], json!([]));
    }
}
