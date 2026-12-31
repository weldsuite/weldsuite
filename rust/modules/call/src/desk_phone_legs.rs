//! A member's claim on a WeldDesk phone call and what follows from it, and
//! the caller hanging up while waiting.
//!
//! Every state change is a conditional update, so a duplicate or
//! out-of-order event finds the work done and does nothing.

use sea_orm::sea_query::Expr;
use sea_orm::{ColumnTrait, EntityTrait, QueryFilter};
use serde_json::{Map, json};
use time::PrimitiveDateTime;
use weldsuite_catalogs::entity_events::DESK_CONVERSATION_ASSIGNED;
use weldsuite_db::{PgPool, orm, utc_now};
use weldsuite_desk_domain::webchat::{Append, append_desk_message};
use weldsuite_events::{EntityEvent, EventContext, EventSource};
use weldsuite_schema::tenant::{desk_conversations, voip_calls};

use crate::desk_phone_messages::{fanout, member_display_name, post_phone_message};
use crate::desk_phone_realtime::publish_queue_change;
use crate::desk_phone_ring::{Call, Phone, end_ringing_legs, notify_phone_ended};

/// The claim of a call by the member `user_id`: one conditional update, so
/// of two members answering at once only one finds the call unanswered.
/// The answer is also the start of the talk time (`answered_at`, status
/// `active`) and of the wait for the member's browser to join (`flow_stage`
/// `answering`). The call as it is now, or `None` when someone else got it (or it ended).
pub(crate) async fn claim_call(
    db: &PgPool,
    call_id: &str,
    user_id: &str,
) -> Result<Option<voip_calls::Model>, String> {
    let now = utc_now();
    let won = voip_calls::Entity::update_many()
        .col_expr(voip_calls::Column::AgentAnsweredAt, Expr::value(now))
        .col_expr(voip_calls::Column::AnsweredByUserId, Expr::value(user_id))
        .col_expr(voip_calls::Column::UserId, Expr::value(user_id))
        .col_expr(voip_calls::Column::Outcome, Expr::value("answered"))
        .col_expr(voip_calls::Column::UpdatedAt, Expr::value(now))
        .col_expr(voip_calls::Column::AnsweredAt, Expr::value(now))
        .col_expr(voip_calls::Column::Status, Expr::value("active"))
        .col_expr(voip_calls::Column::FlowStage, Expr::value("answering"))
        .filter(voip_calls::Column::Id.eq(call_id))
        .filter(voip_calls::Column::AgentAnsweredAt.is_null())
        .filter(voip_calls::Column::EndedAt.is_null())
        .filter(voip_calls::Column::Outcome.is_null())
        .exec_with_returning(&orm(db))
        .await
        .map_err(|error| error.to_string())?;
    Ok(won.into_iter().next())
}

/// Undo [`claim_call`] of `user_id`: the call is waiting again, without its
/// answer time, its owner as before. `true` when this undid it. `requeue` is
/// the flow stage and round the call goes back to; the undo holds only while
/// the call is still in the `answering` stage, so a member whose browser
/// joined in the meantime (`connected`) keeps the call.
pub(crate) async fn unclaim_call(
    db: &PgPool,
    call_id: &str,
    user_id: &str,
    previous_user_id: &str,
    requeue: (&str, i32),
) -> Result<bool, String> {
    let (stage, round) = requeue;
    let undone = voip_calls::Entity::update_many()
        .col_expr(
            voip_calls::Column::AnsweredAt,
            Expr::value(Option::<PrimitiveDateTime>::None),
        )
        .col_expr(voip_calls::Column::Status, Expr::value("initiated"))
        .col_expr(voip_calls::Column::FlowStage, Expr::value(stage))
        .col_expr(voip_calls::Column::FlowRound, Expr::value(round))
        .filter(voip_calls::Column::FlowStage.eq("answering"))
        .col_expr(
            voip_calls::Column::AgentAnsweredAt,
            Expr::value(Option::<PrimitiveDateTime>::None),
        )
        .col_expr(
            voip_calls::Column::AnsweredByUserId,
            Expr::value(Option::<String>::None),
        )
        .col_expr(
            voip_calls::Column::Outcome,
            Expr::value(Option::<String>::None),
        )
        .col_expr(voip_calls::Column::UserId, Expr::value(previous_user_id))
        .col_expr(voip_calls::Column::UpdatedAt, Expr::value(utc_now()))
        .filter(voip_calls::Column::Id.eq(call_id))
        .filter(voip_calls::Column::AnsweredByUserId.eq(user_id))
        .filter(voip_calls::Column::EndedAt.is_null())
        .exec(&orm(db))
        .await
        .map_err(|error| error.to_string())?;
    Ok(undone.rows_affected > 0)
}

/// `recordAnswer(ctx, call, userId)`: give the conversation to the answerer
/// (when nobody owns it) and say who answered.
pub(crate) async fn record_answer(phone: &Phone<'_>, call: &Call, user_id: &str) {
    let Some(conversation_id) = call.conversation() else {
        return;
    };
    if let Err(error) = assign_to_answerer(phone, conversation_id, user_id).await {
        tracing::error!(%error, "[desk-phone] assigning the conversation failed");
    }
    let name = member_display_name(phone.db, user_id)
        .await
        .ok()
        .flatten()
        .unwrap_or_else(|| "an agent".to_owned());
    post_phone_message(
        phone,
        Some(conversation_id),
        format!("Call answered by {name}"),
        json!({ "event": "call_answered", "callId": call.id, "userId": user_id }),
    )
    .await;
}

/// The conversation's owner becomes the member who answered, when it has
/// none: the `assigned` event on its timeline, published as the widget and
/// email paths publish an assignment.
async fn assign_to_answerer(
    phone: &Phone<'_>,
    conversation_id: &str,
    user_id: &str,
) -> Result<(), String> {
    let claimed = desk_conversations::Entity::update_many()
        .col_expr(desk_conversations::Column::AssigneeId, Expr::value(user_id))
        .col_expr(
            desk_conversations::Column::UpdatedAt,
            Expr::value(utc_now()),
        )
        .filter(desk_conversations::Column::Id.eq(conversation_id))
        .filter(desk_conversations::Column::AssigneeId.is_null())
        .exec(&orm(phone.db))
        .await
        .map_err(|error| error.to_string())?;
    if claimed.rows_affected == 0 {
        return Ok(());
    }
    let mut metadata = Map::new();
    metadata.insert("eventType".to_owned(), json!("assigned"));
    metadata.insert("assigneeId".to_owned(), json!(user_id));
    metadata.insert("via".to_owned(), json!("phone"));
    let (conversation, message) = append_desk_message(
        phone.db,
        Append {
            conversation_id,
            kind: "event",
            author_type: "system",
            author_id: None,
            body: None,
            attachments: None,
            metadata: Some(metadata),
            assignee_id: Some(Some(user_id.to_owned())),
        },
    )
    .await
    .map_err(|error| error.to_string())?;
    let context = EventContext::new(phone.workspace, "system", EventSource::System);
    phone
        .state
        .events
        .publish_and_wait(
            &context,
            EntityEvent::new(
                DESK_CONVERSATION_ASSIGNED,
                conversation["id"].as_str().unwrap_or_default(),
                conversation.clone(),
            ),
        )
        .await;
    fanout(phone.state, phone.workspace, &conversation, &message, true).await;
    Ok(())
}

/// The caller hung up; for a call that was waiting for an agent: it is
/// abandoned, the ringing browsers stop and
/// the queue count drops.
///
/// True when browsers were ringing for it: those members are free again,
/// and the caller of this offers them the next waiting caller
/// (`ring_waiting_calls`) once it has finished with this call.
pub(crate) async fn handle_caller_left_queue(
    phone: &Phone<'_>,
    call_id: &str,
) -> Result<bool, String> {
    let abandoned = voip_calls::Entity::update_many()
        .col_expr(voip_calls::Column::Outcome, Expr::value("abandoned"))
        .col_expr(voip_calls::Column::UpdatedAt, Expr::value(utc_now()))
        .filter(voip_calls::Column::Id.eq(call_id))
        .filter(voip_calls::Column::QueueEnteredAt.is_not_null())
        .filter(voip_calls::Column::AgentAnsweredAt.is_null())
        .filter(voip_calls::Column::Outcome.is_null())
        .exec(&orm(phone.db))
        .await
        .map_err(|error| error.to_string())?;
    if abandoned.rows_affected == 0 {
        return Ok(false);
    }
    let ended = end_ringing_legs(phone, call_id, None).await?;
    notify_phone_ended(phone, call_id, &ended, "caller_hung_up").await;
    publish_queue_change(phone).await;
    Ok(!ended.is_empty())
}
