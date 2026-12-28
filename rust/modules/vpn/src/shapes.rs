//! What the routes answer.

use serde_json::{Value, json};
use weldsuite_vpn_control::{Device, Office, Snapshot};

/// An office as someone who reaches `offices`, this one among them, sees it.
pub(crate) fn office_json(office: &Office, offices: &[Office], snapshot: &Snapshot) -> Value {
    json!({
        "id": office.id,
        "name": office.name,
        "addresses": office.lan.to_string(),
        "secondAddresses": office.alias.to_string(),
        "direct": office.is_direct(offices),
        "online": gateways(office, snapshot).any(|device| device.peer.connected),
    })
}

/// An office as someone who manages it sees it.
pub(crate) fn managed_office_json(office: &Office, snapshot: &Snapshot) -> Value {
    let mut value = office_json(office, &snapshot.offices(), snapshot);
    value["people"] = json!(office.people);
    value["gateways"] = gateways(office, snapshot)
        .map(|device| device_json(&device))
        .collect();
    value
}

fn gateways<'a>(office: &'a Office, snapshot: &Snapshot) -> impl Iterator<Item = Device> + 'a {
    snapshot
        .devices()
        .into_iter()
        .filter(|device| device.office.as_deref() == Some(office.id.as_str()))
}

pub(crate) fn device_json(device: &Device) -> Value {
    json!({
        "id": device.peer.id,
        "name": device.peer.name,
        "system": device.peer.os,
        "address": device.peer.ip,
        "online": device.peer.connected,
        "lastSeenAt": device.peer.last_seen,
        "userId": device.person,
        "officeId": device.office,
    })
}
