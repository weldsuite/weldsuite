//! A form domain whose DNS WeldHost keeps for the same workspace: its
//! ownership and routing records are written there instead of copied by hand,
//! as WeldMail's are (ADR MAIL-019). When the domain is added, and again from
//! its card.
//!
//! Only for a member who may create DNS records in WeldHost, and never over
//! what is there: a record in the way is reported and nothing is written.

use std::collections::HashMap;

use sea_orm::DbErr;
use serde_json::{Value, json};
use sqlx::PgPool;
use weldsuite_catalogs::entity_events::DNS_RECORD_CREATED;
use weldsuite_custom_domains::Target;
use weldsuite_host_domain::dns_host::{Created, Dns, RecordInput};
use weldsuite_host_domain::records::{create_all, refusal};
use weldsuite_host_domain::rows::{ManagedZone, managed_zones};
use weldsuite_host_domain::sync::sync_zone;
use weldsuite_host_domain::{DnsSettings, unreachable_http};
use weldsuite_schema::master::forms_custom_domains as domains;

use crate::common::{Ctx, FormsResult, text};
use crate::domains::{VERIFY_LABEL, VERIFY_PREFIX};
use crate::routes::Member;

/// The permission of WeldHost's own route for a new record.
const DNS_CREATE: &str = "weldhost:dns:create";

/// A zone WeldHost keeps, and its domain name.
#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) struct Zone {
    pub(crate) name: String,
    pub(crate) zone: ManagedZone,
}

/// What [`publish`] did.
#[derive(Debug, Default)]
pub(crate) struct Published {
    /// The records written now.
    pub(crate) written: Vec<RecordInput>,
    /// Records in the way (`A forms.acme.com 192.0.2.1`); nothing was written.
    pub(crate) conflicts: Vec<String>,
    /// The DNS host could not be reached or refused a record, in its words.
    pub(crate) error: Option<String>,
}

fn settings(ctx: &Ctx) -> DnsSettings {
    DnsSettings::from_env(
        &|name| ctx.env().get(name),
        ctx.svc.http.clone().unwrap_or_else(unreachable_http),
    )
    .for_workspace(&ctx.workspace_id)
}

/// The names a host's zone can have: itself and its parents, longest first.
fn zone_names(host: &str) -> Vec<String> {
    let mut names = vec![host.to_owned()];
    let mut rest = host;
    while let Some((_, parent)) = rest.split_once('.') {
        if !parent.contains('.') {
            break;
        }
        names.push(parent.to_owned());
        rest = parent;
    }
    names
}

/// The zones this member may write these hosts' records to, by host.
pub(crate) async fn zones(member: &Member, hosts: &[&str]) -> Result<HashMap<String, Zone>, DbErr> {
    let allowed = member
        .permissions
        .as_ref()
        .is_some_and(|permissions| permissions.has_any(&[DNS_CREATE]));
    if !allowed || hosts.is_empty() || !settings(&member.ctx).configured() {
        return Ok(HashMap::new());
    }
    let names: Vec<String> = hosts.iter().flat_map(|host| zone_names(host)).collect();
    let managed = managed_zones(&member.ctx.db, &names).await?;
    Ok(hosts
        .iter()
        .filter_map(|host| {
            let (name, zone) = zone_names(host)
                .into_iter()
                .find_map(|name| managed.get(&name).map(|zone| (name, zone.clone())))?;
            Some(((*host).to_owned(), Zone { name, zone }))
        })
        .collect())
}

fn record(kind: &str, name: &str, content: &str) -> RecordInput {
    RecordInput {
        kind: kind.to_owned(),
        name: name.to_owned(),
        content: content.to_owned(),
        ttl: None,
        priority: None,
        comment: None,
    }
}

/// The records a domain needs in its zone. The zone's own name can't be a
/// CNAME, so it takes the ingress addresses.
fn wanted(row: &domains::Model, zone: &str, target: &Target) -> Vec<RecordInput> {
    let mut records = vec![record(
        "TXT",
        &format!("{VERIFY_LABEL}.{}", row.hostname),
        &format!("{VERIFY_PREFIX}{}", row.verification_token),
    )];
    if row.hostname == zone {
        records.extend(target.apex_addresses.iter().map(|address| {
            let kind = if address.contains(':') { "AAAA" } else { "A" };
            record(kind, &row.hostname, address)
        }));
    } else {
        records.push(record("CNAME", &row.hostname, &target.host));
    }
    records
}

fn bare(name: &str) -> String {
    name.trim().trim_end_matches('.').to_lowercase()
}

/// Whether the zone's row is the wanted record.
fn same(row: &Value, input: &RecordInput) -> bool {
    text(row, "type") == input.kind
        && bare(text(row, "name")) == bare(&input.name)
        && if input.kind == "TXT" {
            text(row, "value") == input.content
        } else {
            bare(text(row, "value")) == bare(&input.content)
        }
}

/// Whether the zone's row keeps the wanted record from working: a CNAME
/// stands alone at its name, and addresses elsewhere take visitors away.
fn in_the_way(row: &Value, input: &RecordInput, wanted: &[RecordInput]) -> bool {
    if bare(text(row, "name")) != bare(&input.name) || wanted.iter().any(|w| same(row, w)) {
        return false;
    }
    match (input.kind.as_str(), text(row, "type")) {
        ("CNAME", _) | (_, "CNAME") => true,
        ("A" | "AAAA", kind) => matches!(kind, "A" | "AAAA"),
        _ => false,
    }
}

/// Writes the records the zone misses.
async fn write(
    db: &PgPool,
    dns: &Dns,
    zone: &ManagedZone,
    wanted: &[RecordInput],
) -> Result<Published, DbErr> {
    let current = sync_zone(db, dns, &zone.id, Some(&zone.external_id)).await?;
    if !current.ok {
        return Ok(Published {
            error: Some(current.error.unwrap_or_default()),
            ..Published::default()
        });
    }
    let mut conflicts: Vec<String> = current
        .records
        .iter()
        .filter(|row| wanted.iter().any(|input| in_the_way(row, input, wanted)))
        .map(|row| {
            format!(
                "{} {} {}",
                text(row, "type"),
                text(row, "name"),
                text(row, "value")
            )
        })
        .collect();
    let missing: Vec<RecordInput> = wanted
        .iter()
        .filter(|input| !current.records.iter().any(|row| same(row, input)))
        .cloned()
        .collect();
    for input in &missing {
        if refusal(db, &zone.id, None, Some(input)).await?.is_some() {
            conflicts.push(format!("{} {}", input.kind, input.name));
        }
    }
    if !conflicts.is_empty() {
        return Ok(Published {
            conflicts,
            ..Published::default()
        });
    }
    if missing.is_empty() {
        return Ok(Published::default());
    }
    let (outcomes, _) = create_all(db, dns, &zone.id, &zone.external_id, &missing).await?;
    let mut published = Published::default();
    for (input, outcome) in missing.into_iter().zip(outcomes) {
        match outcome {
            Ok(Created::Created) => published.written.push(input),
            Ok(Created::Duplicate) => {}
            Err(message) => published.error = Some(message),
        }
    }
    Ok(published)
}

/// Writes a domain's records into its zone, with WeldHost's own event for
/// each. A repeated call writes nothing.
pub(crate) async fn publish(
    member: &Member,
    target: &Target,
    row: &domains::Model,
    zone: &Zone,
) -> FormsResult<Published> {
    let Some(dns) = settings(&member.ctx).host() else {
        return Ok(Published::default());
    };
    let wanted = wanted(row, &zone.name, target);
    let published = write(&member.ctx.db, &dns, &zone.zone, &wanted).await?;
    for input in &published.written {
        member.publish(
            DNS_RECORD_CREATED,
            &zone.zone.id,
            &json!({
                "id": zone.zone.id,
                "zoneId": zone.zone.id,
                "name": input.name,
                "type": input.kind,
                "value": input.content,
            }),
        );
    }
    Ok(published)
}
