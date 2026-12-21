//! The pieces of an inbound call's start that do not depend on the carrier
//! (ADR CALL-011): the number's row, its route, linking the caller's CRM
//! contact to the desk conversation and starting the SLA clock. The Telnyx
//! handler (`webhook::inbound`) and the media server's (`livekit_inbound`)
//! both run them, so a call lands in WeldDesk the same way whichever carrier
//! brought it. Lifted from `webhook::inbound` unchanged.

use sea_orm::{ActiveValue::Set, ColumnTrait, EntityTrait, QueryFilter, QuerySelect};
use serde_json::Value;
use time::PrimitiveDateTime;
use weldsuite_db::{PgPool, orm};
use weldsuite_schema::tenant::{
    desk_conversations, desk_phone_routes, voip_phone_numbers as voip_numbers,
};

use crate::crm;
use crate::desk_phone_inbound::Route;

/// A number the call came in on: `(id, assignedUserId, allowInbound,
/// enableRecording, sipTrunkId, providerConnectionId)`.
pub(crate) type PhoneRow = (
    String,
    Option<String>,
    Option<bool>,
    Option<bool>,
    Option<String>,
    Option<String>,
);

/// A number's route: `(action, voiceAgentId, forwardToE164, options)`.
type RouteRow = (String, Option<String>, Option<String>, Option<Value>);

/// The workspace's number `number_id` (the registry's answer), unless it was
/// deleted.
pub(crate) async fn load_phone(db: &PgPool, number_id: &str) -> Result<Option<PhoneRow>, String> {
    voip_numbers::Entity::find()
        .select_only()
        .columns([
            voip_numbers::Column::Id,
            voip_numbers::Column::AssignedUserId,
            voip_numbers::Column::AllowInbound,
            voip_numbers::Column::EnableRecording,
            voip_numbers::Column::SipTrunkId,
            voip_numbers::Column::ProviderConnectionId,
        ])
        .filter(voip_numbers::Column::Id.eq(number_id))
        .filter(voip_numbers::Column::DeletedAt.is_null())
        .into_tuple()
        .one(&orm(db))
        .await
        .map_err(|e| e.to_string())
}

/// A number's `(status, provider)`, which the media server's inbound handler
/// checks before it takes a call; `None` for a number that was deleted.
pub(crate) async fn phone_status(
    db: &PgPool,
    number_id: &str,
) -> Result<Option<(String, String)>, String> {
    voip_numbers::Entity::find()
        .select_only()
        .columns([voip_numbers::Column::Status, voip_numbers::Column::Provider])
        .filter(voip_numbers::Column::Id.eq(number_id))
        .filter(voip_numbers::Column::DeletedAt.is_null())
        .into_tuple()
        .one(&orm(db))
        .await
        .map_err(|e| e.to_string())
}

/// The route of the number `phone_id`, when it has one.
pub(crate) async fn load_route(db: &PgPool, phone_id: &str) -> Result<Option<Route>, String> {
    let route: Option<RouteRow> = desk_phone_routes::Entity::find()
        .select_only()
        .columns([
            desk_phone_routes::Column::Action,
            desk_phone_routes::Column::VoiceAgentId,
            desk_phone_routes::Column::ForwardToE164,
            desk_phone_routes::Column::Options,
        ])
        .filter(desk_phone_routes::Column::VoipPhoneNumberId.eq(phone_id))
        .into_tuple()
        .one(&orm(db))
        .await
        .map_err(|e| e.to_string())?;
    Ok(
        route.map(|(action, voice_agent_id, forward_to_e164, options)| Route {
            action,
            voice_agent_id,
            forward_to_e164,
            options,
        }),
    )
}

/// `syncConversationCaller`: the CRM contact the caller matched onto the
/// call's desk conversation, unless it is linked already.
pub(crate) async fn sync_conversation_caller(
    db: &PgPool,
    conversation: &Value,
    conversation_id: &str,
    caller: &crm::Caller,
    now: PrimitiveDateTime,
) -> Result<(), String> {
    let Some(contact) = caller.contact_id.as_deref() else {
        return Ok(());
    };
    let linked = crate::js::truthy(&conversation["contactId"])
        && conversation["name"].as_str() == caller.caller_name.as_deref();
    if linked {
        return Ok(());
    }
    desk_conversations::Entity::update_many()
        .set(desk_conversations::ActiveModel {
            contact_id: Set(Some(contact.to_owned())),
            name: Set(caller
                .caller_name
                .clone()
                .or_else(|| conversation["name"].as_str().map(str::to_owned))),
            email: Set(caller
                .email
                .clone()
                .or_else(|| conversation["email"].as_str().map(str::to_owned))),
            updated_at: Set(now),
            ..Default::default()
        })
        .filter(desk_conversations::Column::Id.eq(conversation_id))
        .exec(&orm(db))
        .await
        .map_err(|e| e.to_string())?;
    Ok(())
}

/// The caller's message may start an SLA clock: tell desk-api's SLA sweep
/// (best effort). The registry has the Clerk org id (`workspace_ref`); the
/// due index is keyed by `workspaces.id`. `sla_check_at` is the ingest's
/// `slaCheckAt`.
pub(crate) async fn mark_sla_due(
    master: &PgPool,
    workspace_ref: &str,
    sla_check_at: Option<i64>,
    log_prefix: &str,
) {
    let Some(at) = sla_check_at.and_then(weldsuite_desk_domain::sla::instant) else {
        return;
    };
    match crate::credits::resolve_workspace(master, workspace_ref).await {
        Ok(Some(workspace_id)) => {
            weldsuite_db::due_index::mark_due(
                master,
                weldsuite_desk_domain::sla::DUE_KIND,
                &workspace_id,
                at,
            )
            .await;
        }
        Ok(None) => {}
        Err(error) => tracing::warn!(%error, "[{log_prefix}] desk SLA due mark failed"),
    }
}
