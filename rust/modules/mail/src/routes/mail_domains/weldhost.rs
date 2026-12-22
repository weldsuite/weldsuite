//! A mail domain whose DNS zone WeldHost keeps for the same workspace
//! (ADR MAIL-019): its records are written there instead of copied by hand,
//! when the first mailbox goes on the domain ([`PendingDns`]) and from the
//! Domains page ([`publish_dns`]).
//!
//! Writing goes the way WeldHost's own routes write
//! (`weldsuite_host_domain::mail_records`): the DNS host first, then the
//! zone's re-sync, with the same entity event per record, and only for a
//! caller who may create DNS records in WeldHost (`dns:create`). Without that
//! permission, or without such a zone, the domain keeps the records to
//! publish by hand.
//!
//! The records are written before they are looked up for the first time: a
//! resolver that was asked for a record too early remembers for a while that
//! it isn't there.

use std::collections::HashMap;
use std::time::Duration;

use tracing::Instrument as _;
use weldsuite_catalogs::entity_events::DNS_RECORD_CREATED;
use weldsuite_host_domain::dns_host::RecordInput;
use weldsuite_host_domain::mail_records::{self, MailRecord};
use weldsuite_host_domain::rows::{ManagedZone, managed_zones, zone_records};
use weldsuite_host_domain::sync::detect_system_locks;
use weldsuite_host_domain::{DnsSettings, unreachable_http};

use super::{
    Caller, Data, DbErr, IntoResponse as _, MAIL_DOMAIN_UPDATED, MAIL_DOMAIN_VERIFIED, MailDomains,
    MailError, MailResult, MailState, OffsetDateTime, Path, Provisioned, Response, State, Value,
    answer, check, domains_adapter, event_data, find, json, ownership_record, provider_error,
    refuse_weldmail_domain, register_for_reports, reread, store, text, token,
};

/// The permission of WeldHost's own route for a new record, named with its app:
/// these requests come from WeldMail, which has no `dns` of its own.
pub(super) const DNS_CREATE: &str = "weldhost:dns:create";

/// How long written records get to reach the zone's nameservers before they
/// are looked up.
const SETTLE: Duration = if cfg!(test) {
    Duration::ZERO
} else {
    Duration::from_secs(3)
};

/// How long the answer to a new mailbox waits for its domain's records. The
/// writing goes on after that.
const PATIENCE: Duration = Duration::from_secs(20);

/// WeldHost's DNS host as this request reaches it.
fn dns_settings(state: &MailState, caller: &Caller) -> DnsSettings {
    DnsSettings::from_env(
        &|name| caller.bindings.env_value(state, name).map(str::to_owned),
        caller.bindings.http(state).unwrap_or_else(unreachable_http),
    )
    .for_workspace(&caller.workspace_id)
}

/// The zones WeldHost keeps for these mail domains, by name; none on an
/// install without WeldHost's DNS host.
async fn zones(
    state: &MailState,
    caller: &Caller,
    names: &[String],
) -> Result<HashMap<String, ManagedZone>, DbErr> {
    if !dns_settings(state, caller).configured() {
        return Ok(HashMap::new());
    }
    managed_zones(&caller.db, names).await
}

async fn zone_of(
    state: &MailState,
    caller: &Caller,
    domain: &str,
) -> Result<Option<ManagedZone>, DbErr> {
    Ok(zones(state, caller, &[domain.to_owned()])
        .await?
        .remove(domain))
}

/// The zone this caller's writes go to: `None` without `dns:create`, the
/// permission WeldHost's own route asks.
pub(super) async fn writable_zone(
    state: &MailState,
    caller: &Caller,
    domain: &str,
) -> Result<Option<ManagedZone>, DbErr> {
    if !caller.can(DNS_CREATE) {
        return Ok(None);
    }
    zone_of(state, caller, domain).await
}

/// Domain rows as they are answered: `weldHostDomainId` is the WeldHost domain
/// whose zone WeldHost keeps, so its records can be written there; `null` for
/// any other domain.
pub(super) async fn with_zones(
    state: &MailState,
    caller: &Caller,
    mut rows: Vec<Value>,
) -> Result<Vec<Value>, DbErr> {
    let names: Vec<String> = rows
        .iter()
        .map(|row| text(row, "domainName").to_owned())
        .collect();
    let zones = zones(state, caller, &names).await?;
    for (row, name) in rows.iter_mut().zip(&names) {
        row["weldHostDomainId"] = json!(zones.get(name).map(|zone| &zone.domain_id));
    }
    Ok(rows)
}

/// [`with_zones`] of one row.
pub(super) async fn with_zone(
    state: &MailState,
    caller: &Caller,
    row: Value,
) -> Result<Value, DbErr> {
    let mut rows = with_zones(state, caller, vec![row]).await?;
    Ok(rows.pop().unwrap_or_default())
}

/// The records a domain publishes, as the zone takes them.
fn mail_records_of(outcome: &Provisioned) -> Vec<MailRecord> {
    outcome
        .records()
        .map(|record| MailRecord {
            purpose: record.purpose.to_owned(),
            input: RecordInput {
                kind: record.kind.to_owned(),
                name: record.name.clone(),
                content: record.value.clone(),
                ttl: None,
                priority: record.priority.map(f64::from),
                comment: None,
            },
        })
        .collect()
}

/// Says of each of `outcome`'s records where it stands in the zone WeldHost
/// keeps for `domain`, from the zone's mirror. Nothing for another domain.
pub(super) async fn mark_zone(
    state: &MailState,
    caller: &Caller,
    domain: &str,
    outcome: &mut Provisioned,
) -> Result<(), DbErr> {
    let Some(zone) = zone_of(state, caller, domain).await? else {
        return Ok(());
    };
    let rows = zone_records(&caller.db, &zone.id).await?;
    let wanted = mail_records_of(outcome);
    let states = mail_records::states(&caller.db, &zone.id, &wanted, &rows).await?;
    outcome.zone = wanted.into_iter().map(|r| r.purpose).zip(states).collect();
    Ok(())
}

/// Writes the records `row`'s domain misses into its zone, looks them all up
/// and stores what was found. Trouble at the DNS host is part of what is
/// stored, record by record, not an error.
async fn publish(
    state: &MailState,
    caller: &Caller,
    adapter: &dyn MailDomains,
    row: &Value,
    zone: &ManagedZone,
) -> MailResult<()> {
    let (id, domain, token) = (text(row, "id"), text(row, "domainName"), token(row));
    let Some(dns) = dns_settings(state, caller).host() else {
        return Ok(());
    };
    // The workspace holds the domain in WeldHost, so it may be registered
    // before its ownership record, if it has one, is found.
    let setup = adapter.register(domain).await.map_err(|error| {
        provider_error(
            "DOMAIN_PROVISION_FAILED",
            format!("Couldn't set up mail for {domain}"),
            &error,
        )
    })?;
    let registered = Provisioned::new(setup, token.map(|token| ownership_record(domain, token)));
    let wanted = mail_records_of(&registered);
    let published =
        mail_records::publish(&caller.db, &dns, &zone.id, &zone.external_id, &wanted).await?;
    // As WeldHost's own route publishes them (`POST /dns-records`).
    for record in &published.written {
        caller.publish(
            state,
            DNS_RECORD_CREATED,
            &zone.id,
            &json!({
                "id": zone.id,
                "zoneId": zone.id,
                "name": record.name,
                "type": record.kind,
                "value": record.content,
            }),
        );
    }
    if !published.written.is_empty() {
        tokio::time::sleep(SETTLE).await;
    }
    let mut outcome = match check(adapter, domain, token, true).await {
        Ok(outcome) => outcome,
        Err(error) => {
            tracing::warn!(%error, "[mail-domains] looking up {domain} after writing its records failed");
            if text(row, "dnsStatus") == "verified" {
                return Ok(());
            }
            registered
        }
    };
    outcome.zone = wanted
        .into_iter()
        .map(|record| record.purpose)
        .zip(published.states)
        .collect();
    let at = OffsetDateTime::now_utc();
    store(&caller.db, id, Some(adapter.provider()), &outcome, true, at).await?;
    // The records are WeldMail's from now on: WeldHost locks them.
    if let Err(error) = detect_system_locks(&caller.db, &zone.id, domain).await {
        tracing::error!(%error, "[mail-domains] locking the records of {domain} failed");
    }
    let after = reread(&caller.db, id).await?;
    let event = if outcome.verified() {
        register_for_reports(state, caller, id, domain).await;
        MAIL_DOMAIN_VERIFIED
    } else {
        MAIL_DOMAIN_UPDATED
    };
    caller.publish(state, event, id, &event_data(&after));
    Ok(())
}

/// A mail domain whose records go into its WeldHost zone once the mailbox (or
/// group) that needs them is there.
#[derive(Debug)]
#[must_use = "the domain's records are only written by `publish`"]
pub(crate) struct PendingDns {
    /// `mail_domains.id`.
    pub(super) id: String,
    pub(super) zone: ManagedZone,
}

impl PendingDns {
    /// Writes the records. Whatever goes wrong is logged and leaves the
    /// domain pending; the mailbox stays. In a task of its own, so neither a
    /// slow DNS host nor a client that hangs up stops it halfway.
    pub(crate) async fn publish(self, state: &MailState, caller: &Caller) {
        let Some(adapter) = state.domains.clone() else {
            return;
        };
        let (state, caller) = (state.clone(), caller.clone());
        let work = async move {
            let result = async {
                let Some(row) = find(&caller.db, &self.id).await? else {
                    return Ok(());
                };
                publish(&state, &caller, adapter.as_ref(), &row, &self.zone).await
            }
            .await;
            if let Err(error) = result {
                tracing::error!(
                    ?error,
                    id = self.id,
                    "[mail-domains] writing the records failed"
                );
            }
        };
        let task = tokio::spawn(work.in_current_span());
        match tokio::time::timeout(PATIENCE, task).await {
            Ok(Ok(())) => {}
            Ok(Err(error)) => {
                tracing::error!(%error, "[mail-domains] writing the records stopped");
            }
            Err(_) => tracing::warn!("[mail-domains] still writing the records; not waiting"),
        }
    }
}

/// `POST /:id/publish-dns`: writes the records the domain misses into its
/// WeldHost zone and looks them up. Changes nothing that is there, so it is
/// safe to repeat. Needs `dns:create` besides the mail permission.
pub(super) async fn publish_dns(
    State(state): State<MailState>,
    caller: Caller,
    Path(id): Path<String>,
) -> Response {
    let result = async {
        let Some(existing) = find(&caller.db, &id).await? else {
            return Err(MailError::not_found("Domain", None));
        };
        let domain = text(&existing, "domainName").to_owned();
        refuse_weldmail_domain(&state, &caller, &domain)?;
        let adapter = domains_adapter(&state)?;
        let Some(zone) = zone_of(&state, &caller, &domain).await? else {
            return Err(MailError::bad_request(format!(
                "WeldHost doesn't manage the DNS of {domain}. Add the records where its DNS is managed."
            )));
        };
        publish(&state, &caller, adapter.as_ref(), &existing, &zone).await?;
        let after = reread(&caller.db, &id).await?;
        Ok(Data(with_zone(&state, &caller, after).await?).into_response())
    }
    .await;
    answer(result, "Failed to publish the domain's DNS records")
}
