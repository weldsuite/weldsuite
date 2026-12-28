//! `/api/vpn/mine`: what the caller may reach, and their own devices.

use axum::extract::{Path, State};
use axum::response::IntoResponse;
use serde_json::{Value, json};
use weldsuite_catalogs::entity_events::VPN_DEVICE_REMOVED;
use weldsuite_kit::{ApiError, Data, NoContent};

use crate::shapes::{device_json, office_json};
use crate::{Caller, Outcome, VpnState};

pub(crate) async fn overview(State(state): State<VpnState>, caller: Caller) -> Outcome {
    let snapshot = caller.vpn(&state).snapshot().await?;
    let mut reachable = snapshot.offices();
    reachable.retain(|office| office.people.contains(&caller.user_id));
    let offices: Vec<Value> = reachable
        .iter()
        .map(|office| office_json(office, &reachable, &snapshot))
        .collect();
    let devices: Vec<Value> = snapshot
        .devices()
        .iter()
        .filter(|device| device.person.as_deref() == Some(caller.user_id.as_str()))
        .map(device_json)
        .collect();
    Ok(Data(json!({ "offices": offices, "devices": devices })).into_response())
}

/// Removes one of the caller's own devices; anyone else's is a 404.
pub(crate) async fn remove_device(
    State(state): State<VpnState>,
    caller: Caller,
    Path(id): Path<String>,
) -> Outcome {
    let vpn = caller.vpn(&state);
    let own = vpn.snapshot().await?.devices().into_iter().any(|device| {
        device.peer.id == id && device.person.as_deref() == Some(caller.user_id.as_str())
    });
    if !own {
        return Err(ApiError::not_found("Device", Some(&id)).into());
    }
    vpn.remove_device(&id).await?;
    let data = json!({ "id": id, "officeId": null });
    caller.publish(&state, VPN_DEVICE_REMOVED, &id, &data);
    Ok(NoContent.into_response())
}
