//! A forward's DNS records: address records of its host names at the
//! install's ingress, written into the domain's zone at the DNS host. A name
//! that already points somewhere is only taken over when asked to.

use std::net::IpAddr;

use http::StatusCode;
use serde_json::{Value, json};
use weldsuite_catalogs::entity_events::{DNS_RECORD_CREATED, DNS_RECORD_DELETED};
use weldsuite_host_domain::dns_host::{Dns, RecordInput};
use weldsuite_host_domain::records::{Refusal, refusal};
use weldsuite_host_domain::sync::sync_zone;
use weldsuite_host_domain::{ZoneDns, errors};
use weldsuite_kit::ApiError;

use super::Failure;
use crate::js::text;
use crate::rows::{live_domain, live_zone_of_domain};
use crate::{Caller, HostState};

/// Short, so a forward that is added or removed is soon noticed.
const TTL: f64 = 300.0;

/// The zone of a domain, ready to write to.
pub(super) struct Zone {
    pub(super) domain: Value,
    pub(super) id: String,
    external: String,
    dns: Dns,
}

/// The domain's zone at the DNS host, or why there is none to write to. A
/// zone is only there once the workspace proved the domain is its own.
pub(super) async fn zone(
    state: &HostState,
    caller: &Caller,
    domain_id: &str,
) -> Result<Zone, Failure> {
    let Some(domain) = live_domain(&caller.db, domain_id).await? else {
        return Err(ApiError::not_found("Domain", Some(domain_id)).into());
    };
    let row = live_zone_of_domain(&caller.db, domain_id).await?;
    let field = |key: &str| {
        row.as_ref()
            .and_then(|zone| text(zone, key))
            .unwrap_or_default()
            .to_owned()
    };
    match caller.providers(state).zone_dns(row.as_ref()) {
        ZoneDns::Unmanaged => Err(errors::no_zone_yet().into()),
        ZoneDns::Unconfigured => Err(errors::unconfigured().into()),
        ZoneDns::Ready(dns) => Ok(Zone {
            domain,
            id: field("id"),
            external: field("externalZoneId"),
            dns,
        }),
    }
}

/// The type of an address record.
fn kind_of(address: &str) -> &'static str {
    if address.contains(':') { "AAAA" } else { "A" }
}

fn same_address(a: &str, b: &str) -> bool {
    match (a.trim().parse::<IpAddr>(), b.trim().parse::<IpAddr>()) {
        (Ok(a), Ok(b)) => a == b,
        _ => false,
    }
}

/// A host name's records that say where it points, split into the
/// forwarding ones and the others, and the addresses it still lacks.
struct Standing<'a> {
    ours: Vec<&'a Value>,
    others: Vec<&'a Value>,
    missing: Vec<&'a str>,
}

fn standing<'a>(records: &'a [Value], host: &str, addresses: &'a [String]) -> Standing<'a> {
    let value = |record: &Value| text(record, "value").unwrap_or_default().to_owned();
    let (ours, others): (Vec<&Value>, Vec<&Value>) = records
        .iter()
        .filter(|record| {
            matches!(text(record, "type"), Some("A" | "AAAA" | "CNAME"))
                && text(record, "name")
                    .is_some_and(|name| name.trim_end_matches('.').eq_ignore_ascii_case(host))
        })
        .partition(|record| {
            text(record, "type") != Some("CNAME")
                && addresses.iter().any(|a| same_address(a, &value(record)))
        });
    let missing = addresses
        .iter()
        .filter(|a| !ours.iter().any(|record| same_address(a, &value(record))))
        .map(String::as_str)
        .collect();
    Standing {
        ours,
        others,
        missing,
    }
}

/// Whether a host name points at the install and nowhere else, as the
/// zone's records say.
pub(super) fn ready(records: &[Value], host: &str, addresses: &[String]) -> bool {
    let standing = standing(records, host, addresses);
    standing.others.is_empty() && standing.missing.is_empty() && !addresses.is_empty()
}

/// The records an answer names.
fn named(records: &[&Value]) -> Vec<Value> {
    records
        .iter()
        .map(|r| json!({ "type": r["type"], "name": r["name"], "value": r["value"] }))
        .collect()
}

fn refused(refusal: &Refusal) -> Failure {
    match refusal {
        Refusal::ManagedByWeldReach => errors::record_managed().into(),
        Refusal::Locked(reasons) => errors::locked(reasons).into(),
    }
}

/// A row as a record to write again.
fn input_of(record: &Value) -> RecordInput {
    let field = |key: &str| text(record, key).unwrap_or_default().to_owned();
    RecordInput {
        kind: field("type"),
        name: field("name"),
        content: field("value"),
        ttl: record["ttl"].as_f64(),
        priority: record["priority"].as_f64(),
        comment: None,
    }
}

fn published(zone: &Zone, input: &RecordInput) -> Value {
    json!({
        "id": zone.id, "zoneId": zone.id,
        "name": input.name, "type": input.kind, "value": input.content,
    })
}

/// The zone's records, fresh from the DNS host.
async fn fresh(caller: &Caller, zone: &Zone) -> Result<Vec<Value>, Failure> {
    let sync = sync_zone(&caller.db, &zone.dns, &zone.id, Some(&zone.external)).await?;
    if sync.ok {
        return Ok(sync.records);
    }
    Err(errors::refused(
        sync.error
            .as_deref()
            .unwrap_or("The DNS host can't be reached"),
    )
    .into())
}

/// Points `hosts` at `addresses`. Records that point them elsewhere are in
/// the way: 409 with the records, or with `replace` deleted first. When the
/// DNS host refuses half way, what was changed is put back.
pub(super) async fn point(
    state: &HostState,
    caller: &Caller,
    zone: &Zone,
    hosts: &[String],
    addresses: &[String],
    replace: bool,
) -> Result<(), Failure> {
    let records = fresh(caller, zone).await?;
    let standings: Vec<(&String, Standing<'_>)> = hosts
        .iter()
        .map(|host| (host, standing(&records, host, addresses)))
        .collect();
    let others: Vec<&Value> = standings
        .iter()
        .flat_map(|(_, standing)| standing.others.iter().copied())
        .collect();
    for record in &others {
        if let Some(why) = refusal(&caller.db, &zone.id, Some(record), None).await? {
            return Err(refused(&why));
        }
    }
    if !others.is_empty() && !replace {
        return Err(ApiError::new(
            StatusCode::CONFLICT,
            "DNS_RECORDS_IN_THE_WAY",
            "DNS records already point this address somewhere else",
        )
        .with_details(json!({ "records": named(&others) }))
        .into());
    }
    let missing: Vec<RecordInput> = standings
        .iter()
        .flat_map(|(host, standing)| {
            standing.missing.iter().map(|address| RecordInput {
                kind: kind_of(address).to_owned(),
                name: (*host).clone(),
                content: (*address).to_owned(),
                ttl: Some(TTL),
                priority: None,
                comment: None,
            })
        })
        .collect();
    if others.is_empty() && missing.is_empty() {
        return Ok(());
    }

    let mut deleted: Vec<RecordInput> = Vec::new();
    let mut created: Vec<(RecordInput, Option<String>)> = Vec::new();
    let mut failure: Option<String> = None;
    for record in &others {
        let id = text(record, "externalRecordId").unwrap_or_default();
        match zone.dns.delete_record(&zone.external, id).await {
            Ok(()) => deleted.push(input_of(record)),
            Err(error) => {
                failure = Some(error.message);
                break;
            }
        }
    }
    if failure.is_none() {
        for input in missing {
            match zone.dns.create_record(&zone.external, &input).await {
                Ok(written) => created.push((input, written.id)),
                Err(error) => {
                    failure = Some(error.message);
                    break;
                }
            }
        }
    }
    if failure.is_some() {
        for (_, id) in &created {
            if let Some(id) = id
                && let Err(error) = zone.dns.delete_record(&zone.external, id).await
            {
                tracing::error!(%error, "[domain-forwards] a new record was not taken back");
            }
        }
        for input in &deleted {
            if let Err(error) = zone.dns.create_record(&zone.external, input).await {
                tracing::error!(%error, kind = input.kind, name = input.name, "[domain-forwards] a replaced record was not put back");
            }
        }
    }
    sync_zone(&caller.db, &zone.dns, &zone.id, Some(&zone.external)).await?;
    if let Some(message) = failure {
        return Err(errors::refused(&message).into());
    }
    for input in &deleted {
        caller.publish(state, DNS_RECORD_DELETED, &zone.id, &published(zone, input));
    }
    for (input, _) in &created {
        caller.publish(state, DNS_RECORD_CREATED, &zone.id, &published(zone, input));
    }
    Ok(())
}

/// Takes the forwarding records of `hosts` out of the zone; any other
/// record stays.
pub(super) async fn unpoint(
    state: &HostState,
    caller: &Caller,
    zone: &Zone,
    hosts: &[String],
    addresses: &[String],
) -> Result<(), Failure> {
    let records = fresh(caller, zone).await?;
    let ours: Vec<&Value> = hosts
        .iter()
        .flat_map(|host| standing(&records, host, addresses).ours)
        .collect();
    if ours.is_empty() {
        return Ok(());
    }
    for record in &ours {
        if let Some(why) = refusal(&caller.db, &zone.id, Some(record), None).await? {
            return Err(refused(&why));
        }
    }
    let mut failure = None;
    for record in ours {
        let id = text(record, "externalRecordId").unwrap_or_default();
        match zone.dns.delete_record(&zone.external, id).await {
            Ok(()) => caller.publish(
                state,
                DNS_RECORD_DELETED,
                &zone.id,
                &published(zone, &input_of(record)),
            ),
            Err(error) => failure = Some(error.message),
        }
    }
    sync_zone(&caller.db, &zone.dns, &zone.id, Some(&zone.external)).await?;
    failure.map_or(Ok(()), |message| Err(errors::refused(&message).into()))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn row(kind: &str, name: &str, value: &str) -> Value {
        json!({ "type": kind, "name": name, "value": value })
    }

    #[test]
    fn a_name_points_here_only_when_nothing_else_does() {
        let ours = ["203.0.113.10".to_owned(), "2001:db8::10".to_owned()];
        let v4 = row("A", "old.nl", "203.0.113.10");
        let v6 = row("AAAA", "Old.nl.", "2001:0db8:0::10");
        let mail = row("MX", "old.nl", "mx.old.nl");
        assert!(ready(&[v4.clone(), v6.clone(), mail], "old.nl", &ours));
        // One address short.
        assert!(!ready(std::slice::from_ref(&v4), "old.nl", &ours));
        // Another server beside ours.
        let other = row("A", "old.nl", "198.51.100.1");
        let records = [v4, v6, other];
        assert!(!ready(&records, "old.nl", &ours));
        let standing = standing(&records, "old.nl", &ours);
        assert_eq!(standing.ours.len(), 2);
        assert_eq!(standing.others.len(), 1);
        assert_eq!(standing.missing, [] as [&str; 0]);
        // Another name's records don't count, and a CNAME is in the way.
        assert!(!ready(&records, "www.old.nl", &ours));
        let alias = [row("CNAME", "www.old.nl", "old.nl")];
        assert_eq!(super::standing(&alias, "www.old.nl", &ours).others.len(), 1);
        assert!(!ready(&[], "old.nl", &[]));
    }
}
