//! Polls: a message whose text is the question and whose `metadata.poll`
//! holds the answers to choose from, with who chose them:
//!
//! ```text
//! { "multiple": false, "options": [{ "id": "1", "text": "Yes", "description"?: "…", "votes": ["user_1"] }] }
//! ```
//!
//! Only the server writes it. A `metadata.poll` a caller sends is dropped
//! ([`crate::post`]): a poll is created from the validated `poll` field, and
//! a vote is always the caller's own.

use axum::body::Bytes;
use axum::extract::{Path, State};
use axum::response::{IntoResponse, Response};
use http::HeaderMap;
use sea_orm::sea_query::Expr;
use sea_orm::{ColumnTrait, EntityTrait, QueryFilter, QuerySelect, TransactionTrait};
use serde_json::{Map, Value, json};
use weldsuite_catalogs::entity_events::CHAT_MESSAGE_UPDATED;
use weldsuite_chat_domain::can_access_message;
use weldsuite_db::{orm, utc_now};
use weldsuite_kit::validation::{Field, Issues, Presence, Text};
use weldsuite_kit::{ApiError, Data};
use weldsuite_schema::tenant::chat_messages::{Column, Entity};

use crate::ChatState;
use crate::access::{Caller, ChatError, ChatResult, answer, unhandled, validate};
use crate::util::consume_rate_limit;

/// The fewest and the most answers a poll offers.
const MIN_OPTIONS: usize = 2;
const MAX_OPTIONS: usize = 10;

/// The optional `poll` of a send: `{ options: [{ text, description? }], multiple? }`,
/// as `metadata.poll` stores it, without votes.
pub(crate) fn read_poll(issues: &mut Issues, body: &Map<String, Value>) -> Option<Value> {
    let poll = issues.nested(body, "poll", Presence::Optional, |issues, fields| {
        let options = issues
            .list(
                fields,
                "options",
                Presence::Required,
                Some(MIN_OPTIONS),
                Some(MAX_OPTIONS),
                |issues, item| {
                    let option = issues.object(item)?;
                    let text = issues.string(option, "text", true, Some(1), Some(200))?;
                    let description = issues.string(option, "description", false, None, Some(500));
                    Some((text, description))
                },
            )
            .into_option()
            .unwrap_or_default();
        let multiple = issues
            .boolean(fields, "multiple", Presence::Optional)
            .into_option()
            .unwrap_or(false);
        let options: Vec<Value> = options
            .into_iter()
            .enumerate()
            .map(|(index, (text, description))| {
                let mut option = json!({
                    "id": (index + 1).to_string(),
                    "text": text.trim(),
                    "votes": [],
                });
                if let Some(description) = description.filter(|d| !d.trim().is_empty()) {
                    option["description"] = Value::from(description.trim());
                }
                option
            })
            .collect();
        json!({ "multiple": multiple, "options": options })
    });
    match poll {
        Field::Set(poll) => Some(poll),
        _ => None,
    }
}

/// `poll` with `user`'s vote replaced by `chosen` (none: withdrawn).
fn with_vote(poll: &Value, user: &str, chosen: &[String]) -> ChatResult<Value> {
    let mut poll = poll.clone();
    let multiple = poll["multiple"] == true;
    let Some(options) = poll["options"].as_array_mut() else {
        return Err(ChatError::bad_request("This message has no poll"));
    };
    let known = |id: &String| {
        options
            .iter()
            .any(|o| o["id"].as_str() == Some(id.as_str()))
    };
    if !chosen.iter().all(known) {
        return Err(ChatError::bad_request("This option is not in the poll"));
    }
    if !multiple && chosen.iter().any(|id| *id != chosen[0]) {
        return Err(ChatError::bad_request("Choose one option in this poll"));
    }
    for option in options {
        let picked = chosen
            .iter()
            .any(|id| option["id"].as_str() == Some(id.as_str()));
        let mut votes = option["votes"].as_array().cloned().unwrap_or_default();
        let chosen_before = votes.iter().any(|v| v.as_str() == Some(user));
        if picked && !chosen_before {
            votes.push(Value::from(user));
        } else if !picked && chosen_before {
            votes.retain(|v| v.as_str() != Some(user));
        }
        option["votes"] = Value::Array(votes);
    }
    Ok(poll)
}

/// Stores the caller's vote: the message's channel and its new metadata. The
/// row stays locked from read to write, so two votes at once both count.
async fn store_vote(caller: &Caller, id: &str, chosen: &[String]) -> ChatResult<(String, Value)> {
    let tx = orm(&caller.db).begin().await?;
    let row: Option<(String, Option<Value>)> = Entity::find()
        .select_only()
        .columns([Column::ChannelId, Column::Metadata])
        .filter(Column::Id.eq(id))
        .filter(Column::DeletedAt.is_null())
        .lock_exclusive()
        .into_tuple()
        .one(&tx)
        .await?;
    let Some((channel, metadata)) = row else {
        return Err(ChatError::not_found("Chat message", Some(id)));
    };
    let mut metadata = metadata.unwrap_or(Value::Null);
    let poll = with_vote(&metadata["poll"], &caller.user_id, chosen)?;
    metadata["poll"] = poll;
    Entity::update_many()
        .col_expr(Column::Metadata, Expr::value(metadata.clone()))
        .col_expr(Column::UpdatedAt, Expr::value(utc_now()))
        .filter(Column::Id.eq(id))
        .exec(&tx)
        .await?;
    tx.commit().await?;
    Ok((channel, metadata))
}

/// `PUT /:id/poll-vote`: `{ optionIds }` becomes the caller's vote; an empty
/// list withdraws it.
pub(crate) async fn vote(
    State(state): State<ChatState>,
    caller: Caller,
    Path(id): Path<String>,
    headers: HeaderMap,
    body: Bytes,
) -> Response {
    let chosen = validate(&headers, &body, |issues, body| {
        issues
            .list(
                body,
                "optionIds",
                Presence::Required,
                None,
                Some(MAX_OPTIONS),
                |issues, item| issues.item_text(item, Text::default()),
            )
            .into_option()
            .unwrap_or_default()
    });
    let chosen = match chosen {
        Ok(chosen) => chosen,
        Err(error) => return error.respond(""),
    };
    match can_access_message(&caller.db, &id, &caller.user_id, None).await {
        Ok(true) => {}
        Ok(false) => return ChatError::not_found("Chat message", Some(&id)).respond(""),
        Err(error) => return unhandled(error.into()),
    }
    let org = caller.org_id.clone().unwrap_or_else(|| "x".to_owned());
    if !consume_rate_limit(
        &caller,
        &state,
        &format!("vote:{org}:{}", caller.user_id),
        120,
    )
    .await
    {
        return ApiError::bad_request("Too many votes — slow down and try again").into_response();
    }
    let result = async {
        let (channel, metadata) = store_vote(&caller, &id, &chosen).await?;
        caller.publish(
            &state,
            CHAT_MESSAGE_UPDATED,
            &id,
            &json!({ "id": id, "channelId": channel }),
        );
        Caller::realtime(&state)
            .message_updated(&channel, &id, json!({ "id": id, "metadata": metadata }))
            .await;
        Ok(Data(json!({
            "messageId": id,
            "channelId": channel,
            "poll": metadata["poll"],
        }))
        .into_response())
    }
    .await;
    answer(result, "Failed to save your vote")
}

#[cfg(test)]
mod tests {
    use serde_json::json;

    use super::*;

    fn poll(multiple: bool) -> Value {
        json!({ "multiple": multiple, "options": [
            { "id": "1", "text": "Yes", "votes": ["ann"] },
            { "id": "2", "text": "No", "votes": ["bob"] },
        ] })
    }

    fn votes(poll: &Value) -> [Value; 2] {
        [0, 1].map(|i| poll["options"][i]["votes"].clone())
    }

    #[test]
    fn a_vote_moves_and_leaves_the_others_alone() {
        let changed = with_vote(&poll(false), "ann", &["2".to_owned()]).expect("a vote");
        assert_eq!(votes(&changed), [json!([]), json!(["bob", "ann"])]);
    }

    #[test]
    fn an_empty_choice_withdraws_the_vote() {
        let changed = with_vote(&poll(false), "ann", &[]).expect("a vote");
        assert_eq!(votes(&changed), [json!([]), json!(["bob"])]);
    }

    #[test]
    fn several_answers_only_where_the_poll_takes_them() {
        let both = ["1".to_owned(), "2".to_owned()];
        assert!(with_vote(&poll(false), "cas", &both).is_err());
        let changed = with_vote(&poll(true), "cas", &both).expect("a vote");
        assert_eq!(
            votes(&changed),
            [json!(["ann", "cas"]), json!(["bob", "cas"])]
        );
    }

    #[test]
    fn an_unknown_option_or_no_poll_is_refused() {
        assert!(with_vote(&poll(false), "ann", &["9".to_owned()]).is_err());
        assert!(with_vote(&Value::Null, "ann", &["1".to_owned()]).is_err());
    }
}
