//! DIDWW's callbacks (`POST /public/webhooks/didww`, ADR CALL-012): an order
//! completed or canceled, an address verification or an emergency
//! verification approved or rejected.
//!
//! A callback is only a hint. Its signature is checked against the URL
//! WeldSuite gave DIDWW; then the resource is read back from DIDWW and the
//! workspace and number are found from the resource's own
//! `external_reference_id` (`<workspace id>:<number id>`), never from the
//! payload. Callbacks repeat, so every update checks what it finds first. A
//! callback for a workspace or number that isn't ours is answered 200, so
//! DIDWW doesn't retry it for days; a failure on our side answers 500 so it
//! does.

use axum::body::Bytes;
use axum::extract::State;
use axum::response::{IntoResponse, Response};
use http::{HeaderMap, StatusCode};
use sea_orm::{ActiveValue::Set, ColumnTrait, EntityTrait, QueryFilter};
use serde_json::{Value, json};
use weldsuite_catalogs::entity_events::{EventName, VOIP_PHONE_NUMBER_UPDATED};
use weldsuite_db::{PgPool, orm, utc_now};
use weldsuite_didww::{Didww, OrderStatus, Verification, callback};
use weldsuite_events::{EventContext, EventSource, publish_entity_event};
use weldsuite_kit::ApiError;
use weldsuite_schema::tenant::{notifications, voip_phone_numbers as numbers};

use crate::didww_buy::{Ctx, cancel, complete};
use crate::didww_registration::identity_row;
use crate::didww_support::find_number;
use crate::registry;
use crate::{CallState, PublicCtx};

/// The header DIDWW signs a callback in.
const SIGNATURE_HEADER: &str = "x-didww-signature";

/// `external_reference_id` as `(workspace id, number id)`.
fn split(reference: &str) -> Option<(&str, &str)> {
    let (workspace, number) = reference.split_once(':')?;
    (!workspace.is_empty() && !number.is_empty()).then_some((workspace, number))
}

fn ack() -> Response {
    (StatusCode::OK, axum::Json(json!({ "ok": true }))).into_response()
}

fn retry(error: &str) -> Response {
    tracing::error!(%error, "[DIDWW callback] processing failed");
    (
        StatusCode::INTERNAL_SERVER_ERROR,
        axum::Json(json!({ "error": "Webhook processing failed" })),
    )
        .into_response()
}

/// `POST /public/webhooks/didww`.
pub(crate) async fn receive(
    State(state): State<CallState>,
    ctx: PublicCtx,
    headers: HeaderMap,
    body: Bytes,
) -> Response {
    let Some(didww) = state.didww.clone() else {
        return ApiError::unavailable("DIDWW callbacks are not configured").into_response();
    };
    let fields: Vec<(String, String)> = form_urlencoded::parse(&body).into_owned().collect();
    let signed = headers
        .get(SIGNATURE_HEADER)
        .and_then(|value| value.to_str().ok())
        .is_some_and(|signature| {
            callback::verify(
                &didww.settings().callback_secret,
                &didww.settings().callback_url(),
                &fields,
                signature,
            )
        });
    if !signed {
        tracing::warn!("[DIDWW callback] rejected: the signature does not match");
        return ApiError::unauthorized().into_response();
    }
    let field = |name: &str| {
        fields
            .iter()
            .find(|(key, _)| key == name)
            .map(|(_, value)| value.as_str())
    };
    let (Some(kind), Some(id)) = (field("type"), field("id")) else {
        return ack();
    };
    match handle(&state, &ctx, &didww, kind, id).await {
        Ok(()) => ack(),
        Err(error) => retry(&error),
    }
}

/// A workspace and number a callback is about, opened for work.
struct Target {
    db: PgPool,
    master: PgPool,
    workspace_id: String,
    registry_ref: String,
    row: numbers::Model,
}

/// Finds the number a resource names; `None` for anything that isn't ours.
async fn find_target(
    state: &CallState,
    ctx: &PublicCtx,
    reference: Option<&str>,
) -> Result<Option<Target>, String> {
    let Some((workspace_id, number_id)) = reference.and_then(split) else {
        return Ok(None);
    };
    let master = ctx.master(state).ok_or("no master database")?;
    let Some(registry_ref) = registry::reference_of(&master, workspace_id)
        .await
        .map_err(|error| error.to_string())?
    else {
        return Ok(None);
    };
    let db = ctx.tenant(state, workspace_id).await?;
    let found = numbers::Entity::find_by_id(number_id)
        .one(&orm(&db))
        .await
        .map_err(|error| error.to_string())?;
    Ok(found
        .filter(|row| row.provider == crate::didww_support::PROVIDER)
        .map(|row| Target {
            db,
            master,
            workspace_id: workspace_id.to_owned(),
            registry_ref,
            row,
        }))
}

async fn handle(
    state: &CallState,
    ctx: &PublicCtx,
    didww: &Didww,
    kind: &str,
    id: &str,
) -> Result<(), String> {
    match kind {
        "orders" => {
            let order = didww.get_order(id).await.map_err(|e| e.to_string())?;
            let Some(target) =
                find_target(state, ctx, order.external_reference_id.as_deref()).await?
            else {
                return Ok(());
            };
            let events = EventContext::new(&target.workspace_id, "system", EventSource::System);
            let publish = |event: EventName, id: &str, payload: &Value| {
                publish_entity_event(&state.events, &events, event, id, payload);
            };
            let ctx = Ctx {
                didww,
                db: &target.db,
                master: &target.master,
                workspace_id: &target.workspace_id,
                registry_ref: &target.registry_ref,
                billing: state.number_billing.as_deref(),
                publish: &publish,
            };
            match order.status {
                OrderStatus::Completed => complete(&ctx, &target.row, &order).await,
                OrderStatus::Canceled => cancel(&ctx, &target.row).await,
                _ => Ok(()),
            }
        }
        "address_verifications" => {
            let verification = didww
                .address_verification(id)
                .await
                .map_err(|e| e.to_string())?;
            let Some(target) =
                find_target(state, ctx, verification.external_reference_id.as_deref()).await?
            else {
                return Ok(());
            };
            registration_reviewed(state, didww, &target, &verification).await
        }
        "emergency_verifications" => {
            let found = didww
                .emergency_verification(id)
                .await
                .map_err(|e| e.to_string())?;
            let Some(target) = find_target(
                state,
                ctx,
                found.verification.external_reference_id.as_deref(),
            )
            .await?
            else {
                return Ok(());
            };
            emergency_reviewed(state, didww, &target, &found).await
        }
        _ => Ok(()),
    }
}

fn announce(state: &CallState, target: &Target, row: &numbers::Model) {
    let events = EventContext::new(&target.workspace_id, "system", EventSource::System);
    publish_entity_event(
        &state.events,
        &events,
        VOIP_PHONE_NUMBER_UPDATED,
        &row.id,
        &json!({
            "id": row.id,
            "phoneNumber": row.phone_number,
            "status": row.status,
            "verificationStatus": row.verification_status,
            "emergencyStatus": row.emergency_status,
        }),
    );
}

/// The registration review finished: approved makes the number `active`,
/// rejected keeps it `pending` with the reasons for a new submission. The
/// buyer is told either way, once.
async fn registration_reviewed(
    state: &CallState,
    _didww: &Didww,
    target: &Target,
    review: &Verification,
) -> Result<(), String> {
    let row = &target.row;
    // An older submission's answer must not undo a newer one.
    if row
        .verification_id
        .as_deref()
        .is_some_and(|known| known != review.id)
    {
        return Ok(());
    }
    let repeat = row.verification_id.as_deref() == Some(review.id.as_str())
        && row.verification_status.as_deref() == Some(review.status.as_str());
    let set = match review.status.as_str() {
        "approved" => numbers::ActiveModel {
            verification_id: Set(Some(review.id.clone())),
            verification_status: Set(Some("approved".to_owned())),
            verification_reject_reasons: Set(None),
            verification_reject_comment: Set(None),
            status: Set(if row.status == "pending" {
                "active".to_owned()
            } else {
                row.status.clone()
            }),
            updated_at: Set(utc_now()),
            ..Default::default()
        },
        "rejected" => numbers::ActiveModel {
            verification_id: Set(Some(review.id.clone())),
            verification_status: Set(Some("rejected".to_owned())),
            verification_reject_reasons: Set(Some(json!(review.reject_reasons))),
            verification_reject_comment: Set(review.reject_comment.clone()),
            updated_at: Set(utc_now()),
            ..Default::default()
        },
        _ => return Ok(()),
    };
    // A repeat of what is stored writes the same values again; only the
    // notification and the event are held back.
    numbers::Entity::update_many()
        .set(set)
        .filter(numbers::Column::Id.eq(&row.id))
        .exec(&orm(&target.db))
        .await
        .map_err(|error| error.to_string())?;
    if repeat {
        return Ok(());
    }
    let updated = find_number(&target.db, &row.id)
        .await
        .map_err(|error| error.to_string())?
        .unwrap_or_else(|| row.clone());
    announce(state, target, &updated);
    let (title, body, severity) = if review.status == "approved" {
        (
            "Phone number verified",
            format!("{} is verified and ready to use.", row.phone_number),
            "success",
        )
    } else {
        (
            "Phone number registration rejected",
            format!(
                "The registration of {} was rejected. Open the number to see why and submit it again.",
                row.phone_number
            ),
            "warning",
        )
    };
    tell_buyer(target, title, body, severity).await;
    Ok(())
}

/// The emergency calling review finished.
async fn emergency_reviewed(
    state: &CallState,
    _didww: &Didww,
    target: &Target,
    found: &weldsuite_didww::EmergencyVerification,
) -> Result<(), String> {
    let row = &target.row;
    let review = &found.verification;
    if row
        .emergency_verification_id
        .as_deref()
        .is_some_and(|known| known != review.id)
    {
        return Ok(());
    }
    if !matches!(review.status.as_str(), "approved" | "rejected") {
        return Ok(());
    }
    let repeat = row.emergency_verification_id.as_deref() == Some(review.id.as_str())
        && row.emergency_status.as_deref() == Some(review.status.as_str());
    numbers::Entity::update_many()
        .set(numbers::ActiveModel {
            emergency_verification_id: Set(Some(review.id.clone())),
            emergency_status: Set(Some(review.status.clone())),
            emergency_service_id: Set(found
                .service_id
                .clone()
                .or_else(|| row.emergency_service_id.clone())),
            updated_at: Set(utc_now()),
            ..Default::default()
        })
        .filter(numbers::Column::Id.eq(&row.id))
        .exec(&orm(&target.db))
        .await
        .map_err(|error| error.to_string())?;
    if repeat {
        return Ok(());
    }
    let updated = find_number(&target.db, &row.id)
        .await
        .map_err(|error| error.to_string())?
        .unwrap_or_else(|| row.clone());
    announce(state, target, &updated);
    let (title, body, severity) = if review.status == "approved" {
        (
            "Emergency calling is on",
            format!("Emergency calling is active for {}.", row.phone_number),
            "success",
        )
    } else {
        (
            "Emergency calling was rejected",
            format!(
                "Emergency calling for {} was rejected. Check the address and try again.",
                row.phone_number
            ),
            "warning",
        )
    };
    tell_buyer(target, title, body, severity).await;
    Ok(())
}

/// An in-app notification to whoever registered the number's identity,
/// best effort.
async fn tell_buyer(target: &Target, title: &str, body: String, severity: &str) {
    let Some(identity_id) = target.row.registration_identity_id.as_deref() else {
        return;
    };
    let Ok(identity) = identity_row(&target.db, identity_id).await else {
        return;
    };
    let inserted = notifications::Entity::insert(notifications::ActiveModel {
        id: Set(weldsuite_kit::generate_id("ntf")),
        user_id: Set(identity.created_by_user_id),
        title: Set(title.to_owned()),
        body: Set(Some(body)),
        category: Set("system".to_owned()),
        notification_type: Set("system_update".to_owned()),
        entity_type: Set(Some("voip_phone_number".to_owned())),
        entity_id: Set(Some(target.row.id.clone())),
        action_url: Set(Some("/settings/apps/phone-numbers".to_owned())),
        icon: Set(Some("phone".to_owned())),
        severity: Set(severity.to_owned()),
        is_read: Set(false),
        delivered_in_app: Set(true),
        delivered_email: Set(false),
        delivered_push: Set(false),
        created_at: Set(utc_now().assume_utc()),
        ..Default::default()
    })
    .exec_without_returning(&orm(&target.db))
    .await;
    if let Err(error) = inserted {
        tracing::error!(%error, "[DIDWW callback] Failed to insert notification");
    }
}

#[cfg(test)]
mod tests {
    use super::split;

    #[test]
    fn the_reference_names_the_workspace_and_the_number() {
        assert_eq!(split("ws_abc:vpn_123"), Some(("ws_abc", "vpn_123")));
        assert_eq!(split("ws_abc"), None);
        assert_eq!(split(":vpn_1"), None);
        assert_eq!(split("ws_abc:"), None);
    }
}
