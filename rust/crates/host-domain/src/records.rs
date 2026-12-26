//! Writing a zone's records (`services/dns-records.ts`): the DNS host first,
//! then the zone's re-sync, "so a partial failure or a silent refusal can
//! never leave our DB stale" (ADR HOST-003). WeldHost's routes and the public
//! API (and through it the MCP server's DNS tools) write here; neither writes
//! a record row by itself.
//!
//! Before a write, [`refusal`]: the records WeldReach keeps for its
//! mailboxes, and locked records, are changed by nobody.

use std::time::{Duration, Instant};

use sea_orm::{ActiveValue::Set, ColumnTrait, DbErr, EntityTrait, QueryFilter, QuerySelect};
use serde_json::Value;
use weldsuite_db::{PgPool, orm};
use weldsuite_schema::tenant::dns_records;

use crate::dns_host::{Created, Dns, RecordInput};
use crate::js::{as_text, text};
use crate::sync::{SyncResult, record_locks, sync_zone};
use crate::weldreach::{domain_name_for_zone, duplicates_record, is_managed_record};

/// Why a record may not be written.
#[derive(Debug, Clone, PartialEq)]
pub enum Refusal {
    /// A record WeldReach keeps for a connected domain (its MX, SPF, DKIM or
    /// DMARC), or one that would duplicate them.
    ManagedByWeldReach,
    /// A locked record: its locks' reasons.
    Locked(Vec<Value>),
}

/// Whether `existing` may be changed or deleted, or `input` written into the
/// zone: `None` when nothing stands in the way.
pub async fn refusal(
    db: &PgPool,
    zone_id: &str,
    existing: Option<&Value>,
    input: Option<&RecordInput>,
) -> Result<Option<Refusal>, DbErr> {
    if let Some(reach) = domain_name_for_zone(db, zone_id).await? {
        let field = |record: &Value, key: &str| record.get(key).map(as_text).unwrap_or_default();
        let managed = existing.is_some_and(|record| {
            is_managed_record(
                &reach,
                &field(record, "type"),
                &field(record, "name"),
                &field(record, "value"),
            )
        });
        let duplicates = input.is_some_and(|input| {
            duplicates_record(&reach, &input.kind, &input.name, &input.content)
        });
        if managed || duplicates {
            return Ok(Some(Refusal::ManagedByWeldReach));
        }
    }
    let locks = existing
        .map(|record| record_locks(record.get("metadata")))
        .unwrap_or_default();
    if locks.is_empty() {
        return Ok(None);
    }
    Ok(Some(Refusal::Locked(
        locks.iter().map(|lock| lock["reason"].clone()).collect(),
    )))
}

/// What a write did.
#[derive(Debug, Clone)]
pub struct Write {
    /// The DNS host's refusal, in its words. The zone was re-synced anyway.
    pub refused: Option<String>,
    /// The zone's re-sync after the write.
    pub sync: SyncResult,
    /// The written record's row after the re-sync (a create or an update),
    /// `None` when the DNS host doesn't list it yet.
    pub record: Option<Value>,
    /// A create found the record already there.
    pub duplicate: bool,
}

/// The row of a DNS host record id.
fn by_external(records: &[Value], id: &str) -> Option<Value> {
    records
        .iter()
        .find(|row| text(row, "externalRecordId") == Some(id))
        .cloned()
}

/// Creates a record in a zone at the DNS host (`external_zone_id`), then
/// re-syncs the zone (`zone_id`).
pub async fn create(
    db: &PgPool,
    dns: &Dns,
    zone_id: &str,
    external_zone_id: &str,
    input: &RecordInput,
) -> Result<Write, DbErr> {
    let (refused, written) = match dns.create_record(external_zone_id, input).await {
        Ok(written) => (None, Some(written)),
        Err(error) => {
            tracing::error!(
                %error,
                kind = input.kind,
                name = input.name,
                "[dns-records.service] createDnsRecordInZone failed"
            );
            (Some(error.message), None)
        }
    };
    let sync = sync_zone(db, dns, zone_id, Some(external_zone_id)).await?;
    let record = written
        .as_ref()
        .and_then(|written| written.id.as_deref())
        .and_then(|id| by_external(&sync.records, id));
    Ok(Write {
        refused,
        record,
        duplicate: written.is_some_and(|written| written.outcome == Created::Duplicate),
        sync,
    })
}

/// How long [`create_all`] goes on after a failure: a DNS host that takes this
/// long to fail once isn't asked for the rest.
const CREATE_ALL_LIMIT: Duration = Duration::from_secs(20);

/// Creates several records in a zone at the DNS host, then re-syncs the zone
/// once. One record's refusal doesn't keep the others from being written; the
/// outcomes come in the order of `inputs`, a refusal in the host's words.
pub async fn create_all(
    db: &PgPool,
    dns: &Dns,
    zone_id: &str,
    external_zone_id: &str,
    inputs: &[RecordInput],
) -> Result<(Vec<Result<Created, String>>, SyncResult), DbErr> {
    let started = Instant::now();
    let mut outcomes: Vec<Result<Created, String>> = Vec::with_capacity(inputs.len());
    let mut failed: Option<String> = None;
    for input in inputs {
        if let Some(message) = &failed
            && started.elapsed() > CREATE_ALL_LIMIT
        {
            outcomes.push(Err(message.clone()));
            continue;
        }
        match dns.create_record(external_zone_id, input).await {
            Ok(written) => outcomes.push(Ok(written.outcome)),
            Err(error) => {
                tracing::error!(%error, "[dns-records.service] createDnsRecordInZone failed");
                failed = Some(error.message.clone());
                outcomes.push(Err(error.message));
            }
        }
    }
    let sync = sync_zone(db, dns, zone_id, Some(external_zone_id)).await?;
    Ok((outcomes, sync))
}

/// Updates a record (its row, which has a DNS host id) at the DNS host, then
/// re-syncs the zone. The row keeps its id: a DNS host id follows the
/// record's value, so the row is moved to the new one before the sync.
pub async fn update(
    db: &PgPool,
    dns: &Dns,
    zone_id: &str,
    external_zone_id: &str,
    record: &Value,
    input: &RecordInput,
) -> Result<Write, DbErr> {
    let local = text(record, "id").unwrap_or_default().to_owned();
    let external = text(record, "externalRecordId").unwrap_or_default();
    let (refused, moved_to) = match dns.update_record(external_zone_id, external, input).await {
        Ok(id) => (None, id),
        Err(error) => {
            tracing::error!(
                %error,
                kind = input.kind,
                name = input.name,
                "[dns-records.service] updateDnsRecordInZone failed"
            );
            (Some(error.message), None)
        }
    };
    if let Some(id) = moved_to.as_deref().filter(|id| *id != external) {
        carry_over(db, zone_id, &local, id).await?;
    }
    let sync = sync_zone(db, dns, zone_id, Some(external_zone_id)).await?;
    let record = sync
        .records
        .iter()
        .find(|row| text(row, "id") == Some(local.as_str()))
        .cloned()
        .or_else(|| {
            moved_to
                .as_deref()
                .and_then(|id| by_external(&sync.records, id))
        });
    Ok(Write {
        refused,
        sync,
        record,
        duplicate: false,
    })
}

/// Points a row at the DNS host id its record has now, unless another row of
/// the zone already holds that id (the update made it a duplicate: the sync
/// then drops this row).
async fn carry_over(db: &PgPool, zone_id: &str, row_id: &str, id: &str) -> Result<(), DbErr> {
    let taken: Option<String> = dns_records::Entity::find()
        .select_only()
        .column(dns_records::Column::Id)
        .filter(dns_records::Column::ZoneId.eq(zone_id))
        .filter(dns_records::Column::ExternalRecordId.eq(id))
        .into_tuple()
        .one(&orm(db))
        .await?;
    if taken.is_some() {
        return Ok(());
    }
    dns_records::Entity::update_many()
        .set(dns_records::ActiveModel {
            external_record_id: Set(Some(id.to_owned())),
            ..Default::default()
        })
        .filter(dns_records::Column::Id.eq(row_id))
        .exec(&orm(db))
        .await?;
    Ok(())
}

/// Deletes a record (its row) at the DNS host, then re-syncs the zone. A row
/// without a DNS host id goes with the sync.
pub async fn delete(
    db: &PgPool,
    dns: &Dns,
    zone_id: &str,
    external_zone_id: &str,
    record: &Value,
) -> Result<Write, DbErr> {
    let mut refused = None;
    if let Some(external) = text(record, "externalRecordId").filter(|e| !e.is_empty())
        && let Err(error) = dns.delete_record(external_zone_id, external).await
    {
        tracing::error!(%error, "[dns-records.service] deleteDnsRecordInZone failed");
        refused = Some(error.message);
    }
    let sync = sync_zone(db, dns, zone_id, Some(external_zone_id)).await?;
    Ok(Write {
        refused,
        sync,
        record: None,
        duplicate: false,
    })
}
