//! `/api/vpn/offices` and `/api/vpn/devices`: running WeldVPN for a
//! workspace.

use std::collections::HashSet;

use axum::body::Bytes;
use axum::extract::{Path, State};
use axum::response::IntoResponse;
use http::HeaderMap;
use sea_orm::{ColumnTrait, DbErr, EntityTrait, QueryFilter, QuerySelect};
use serde_json::{Map, Value, json};
use weldsuite_catalogs::entity_events::{
    EventName, VPN_DEVICE_REMOVED, VPN_OFFICE_CREATED, VPN_OFFICE_DELETED, VPN_OFFICE_UPDATED,
};
use weldsuite_db::orm;
use weldsuite_kit::validation::{Issues, Presence, Text};
use weldsuite_kit::{ApiError, Created, Data, NoContent};
use weldsuite_schema::tenant::workspace_members as members;
use weldsuite_vpn_control::{Lan, NewOffice, Office};

use crate::shapes::{device_json, managed_office_json};
use crate::{Caller, Outcome, VpnState, validate};

/// The most people one office opens to.
const MAX_PEOPLE: usize = 1000;

fn read_name(issues: &mut Issues, body: &Map<String, Value>, presence: Presence) -> Option<String> {
    issues
        .text_with(body, "name", presence, Text::trimmed(Some(1), Some(100)))
        .into_option()
}

fn read_people(issues: &mut Issues, body: &Map<String, Value>) -> Option<Vec<String>> {
    issues
        .list(
            body,
            "people",
            Presence::Optional,
            None,
            Some(MAX_PEOPLE),
            |issues, item| issues.item_text(item, Text::length(Some(1), Some(255))),
        )
        .into_option()
}

/// The office's range. A public or an odd one is a 400 that says so.
fn read_addresses(issues: &mut Issues, body: &Map<String, Value>) -> Option<Lan> {
    let text = issues.string(body, "addresses", true, None, Some(50))?;
    let lan = Lan::parse(&text);
    if lan.is_none() {
        issues.custom(
            "addresses",
            "Enter the address range of the office network, such as 192.168.1.0/24",
        );
    }
    lan
}

/// Everyone in the workspace right now.
async fn active_members(caller: &Caller) -> Result<HashSet<String>, DbErr> {
    let ids: Vec<String> = members::Entity::find()
        .select_only()
        .column(members::Column::UserId)
        .filter(members::Column::Status.eq("ACTIVE"))
        .filter(members::Column::DeletedAt.is_null())
        .into_tuple()
        .all(&orm(&caller.db))
        .await?;
    Ok(ids.into_iter().collect())
}

/// Of `people`, the members of the workspace, each once.
async fn only_members(caller: &Caller, people: Vec<String>) -> Result<Vec<String>, DbErr> {
    if people.is_empty() {
        return Ok(people);
    }
    let members = active_members(caller).await?;
    let mut people: Vec<String> = people
        .into_iter()
        .filter(|person| members.contains(person))
        .collect();
    people.sort_unstable();
    people.dedup();
    Ok(people)
}

fn announce(caller: &Caller, state: &VpnState, event: EventName, office: &Office) {
    let data = json!({ "id": office.id, "name": office.name });
    caller.publish(state, event, &office.id, &data);
}

pub(crate) async fn list(State(state): State<VpnState>, caller: Caller) -> Outcome {
    let vpn = caller.vpn(&state);
    let mut snapshot = vpn.snapshot().await?;
    // Leaving the workspace takes a person off the network. Should that have
    // failed then, the next look at the offices finishes it.
    let members = active_members(&caller).await?;
    let mut left = false;
    for person in snapshot.people() {
        if !members.contains(&person) {
            vpn.remove_person(&person).await?;
            left = true;
        }
    }
    if left {
        snapshot = vpn.snapshot().await?;
    }
    let offices: Vec<Value> = snapshot
        .offices()
        .iter()
        .map(|office| managed_office_json(office, &snapshot))
        .collect();
    Ok(Data(offices).into_response())
}

pub(crate) async fn create(
    State(state): State<VpnState>,
    caller: Caller,
    headers: HeaderMap,
    body: Bytes,
) -> Outcome {
    let (name, lan, people) = validate(&headers, &body, |issues, fields| {
        let name = read_name(issues, fields, Presence::Required);
        let lan = read_addresses(issues, fields);
        let people = read_people(issues, fields);
        Some((name?, lan?, people.unwrap_or_default()))
    })?;
    let people = only_members(&caller, people).await?;
    let vpn = caller.vpn(&state);
    let made = vpn
        .create_office(NewOffice {
            name: &name,
            lan,
            people: &people,
        })
        .await?;
    let Some(office) = made else {
        return Err(ApiError::conflict("There is no room for another office").into());
    };
    announce(&caller, &state, VPN_OFFICE_CREATED, &office);
    let snapshot = vpn.snapshot().await?;
    Ok(Created(managed_office_json(&office, &snapshot)).into_response())
}

pub(crate) async fn update(
    State(state): State<VpnState>,
    caller: Caller,
    Path(id): Path<String>,
    headers: HeaderMap,
    body: Bytes,
) -> Outcome {
    let (name, people) = validate(&headers, &body, |issues, fields| {
        Some((
            read_name(issues, fields, Presence::Optional),
            read_people(issues, fields),
        ))
    })?;
    let people = match people {
        Some(people) => Some(only_members(&caller, people).await?),
        None => None,
    };
    let vpn = caller.vpn(&state);
    let office = vpn
        .update_office(&id, name.as_deref(), people.as_deref())
        .await?;
    announce(&caller, &state, VPN_OFFICE_UPDATED, &office);
    let snapshot = vpn.snapshot().await?;
    Ok(Data(managed_office_json(&office, &snapshot)).into_response())
}

pub(crate) async fn remove(
    State(state): State<VpnState>,
    caller: Caller,
    Path(id): Path<String>,
) -> Outcome {
    let vpn = caller.vpn(&state);
    let Some(office) = vpn.snapshot().await?.office(&id) else {
        return Err(ApiError::not_found("Office", Some(&id)).into());
    };
    vpn.remove_office(&id).await?;
    announce(&caller, &state, VPN_OFFICE_DELETED, &office);
    Ok(NoContent.into_response())
}

/// Every device in the workspace, gateways included.
pub(crate) async fn devices(State(state): State<VpnState>, caller: Caller) -> Outcome {
    let snapshot = caller.vpn(&state).snapshot().await?;
    let devices: Vec<Value> = snapshot.devices().iter().map(device_json).collect();
    Ok(Data(devices).into_response())
}

pub(crate) async fn remove_device(
    State(state): State<VpnState>,
    caller: Caller,
    Path(id): Path<String>,
) -> Outcome {
    let vpn = caller.vpn(&state);
    let devices = vpn.snapshot().await?.devices();
    let Some(device) = devices.into_iter().find(|device| device.peer.id == id) else {
        return Err(ApiError::not_found("Device", Some(&id)).into());
    };
    vpn.remove_device(&id).await?;
    let data = json!({ "id": id, "officeId": device.office });
    caller.publish(&state, VPN_DEVICE_REMOVED, &id, &data);
    Ok(NoContent.into_response())
}
