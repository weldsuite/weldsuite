//! The DNS tables' rows as the API returns them (Drizzle's JSON shape,
//! decided by the entity).

use std::collections::HashMap;

use sea_orm::{ColumnTrait, DbErr, EntityTrait, QueryFilter, QueryOrder, QuerySelect};
use serde_json::Value;
use weldsuite_db::{PgPool, orm};
use weldsuite_schema::tenant::enums::{HostDnsProvider, HostDomainStatus};
use weldsuite_schema::tenant::{dns_records, dns_zones, domains};

/// A row as JSON.
fn js(model: impl serde::Serialize) -> Result<Value, DbErr> {
    serde_json::to_value(model).map_err(|error| DbErr::Json(error.to_string()))
}

/// A row that may be missing, as JSON.
fn js_option(model: Option<impl serde::Serialize>) -> Result<Option<Value>, DbErr> {
    model.map(js).transpose()
}

/// `getDomain`: a live domain.
pub async fn live_domain(db: &PgPool, id: &str) -> Result<Option<Value>, DbErr> {
    let row = domains::Entity::find_by_id(id.to_owned())
        .filter(domains::Column::DeletedAt.is_null())
        .one(&orm(db))
        .await?;
    js_option(row)
}

/// A live zone by id (`getDnsZone`).
pub async fn live_zone(db: &PgPool, id: &str) -> Result<Option<Value>, DbErr> {
    let row = dns_zones::Entity::find_by_id(id.to_owned())
        .filter(dns_zones::Column::DeletedAt.is_null())
        .one(&orm(db))
        .await?;
    js_option(row)
}

/// A zone, deleted or not.
pub async fn any_zone(db: &PgPool, id: &str) -> Result<Option<Value>, DbErr> {
    let row = dns_zones::Entity::find_by_id(id.to_owned())
        .one(&orm(db))
        .await?;
    js_option(row)
}

/// A domain's live zone (`getDnsZoneByDomain`).
pub async fn live_zone_of_domain(db: &PgPool, domain_id: &str) -> Result<Option<Value>, DbErr> {
    let row = dns_zones::Entity::find()
        .filter(dns_zones::Column::DomainId.eq(domain_id))
        .filter(dns_zones::Column::DeletedAt.is_null())
        .one(&orm(db))
        .await?;
    js_option(row)
}

/// A zone WeldHost keeps at its DNS host.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ManagedZone {
    /// `dns_zones.id`.
    pub id: String,
    /// `domains.id`.
    pub domain_id: String,
    /// The DNS host's id of the zone.
    pub external_id: String,
}

/// The zones WeldHost keeps at its DNS host for these domain names, by name:
/// only of the workspace's active WeldHost domains. A zone kept elsewhere, or
/// a domain that isn't active, has none.
pub async fn managed_zones(
    db: &PgPool,
    names: &[String],
) -> Result<HashMap<String, ManagedZone>, DbErr> {
    if names.is_empty() {
        return Ok(HashMap::new());
    }
    let by_id: HashMap<String, String> = domains::Entity::find()
        .select_only()
        .columns([domains::Column::Id, domains::Column::FullDomain])
        .filter(domains::Column::FullDomain.is_in(names))
        .filter(domains::Column::Status.eq(HostDomainStatus::Active))
        .filter(domains::Column::DeletedAt.is_null())
        .into_tuple::<(String, String)>()
        .all(&orm(db))
        .await?
        .into_iter()
        .collect();
    if by_id.is_empty() {
        return Ok(HashMap::new());
    }
    let zones: Vec<(String, String, Option<String>)> = dns_zones::Entity::find()
        .select_only()
        .columns([
            dns_zones::Column::Id,
            dns_zones::Column::DomainId,
            dns_zones::Column::ExternalZoneId,
        ])
        .filter(dns_zones::Column::DomainId.is_in(by_id.keys().cloned()))
        .filter(dns_zones::Column::Provider.eq(HostDnsProvider::Hetzner))
        .filter(dns_zones::Column::DeletedAt.is_null())
        .order_by_asc(dns_zones::Column::Id)
        .into_tuple()
        .all(&orm(db))
        .await?;
    let mut managed = HashMap::new();
    for (id, domain_id, external_id) in zones {
        if let (Some(name), Some(external_id)) = (
            by_id.get(&domain_id),
            external_id.filter(|external| !external.is_empty()),
        ) {
            managed.entry(name.clone()).or_insert(ManagedZone {
                id,
                domain_id,
                external_id,
            });
        }
    }
    Ok(managed)
}

/// A record by id (`loadDnsRecordWithZone`'s first read).
pub async fn any_record(db: &PgPool, id: &str) -> Result<Option<Value>, DbErr> {
    let row = dns_records::Entity::find_by_id(id.to_owned())
        .one(&orm(db))
        .await?;
    js_option(row)
}

/// A zone's records (`select().from(hostDnsRecords).where(eq(zoneId))`).
pub async fn zone_records(db: &PgPool, zone_id: &str) -> Result<Vec<Value>, DbErr> {
    dns_records::Entity::find()
        .filter(dns_records::Column::ZoneId.eq(zone_id))
        .all(&orm(db))
        .await?
        .into_iter()
        .map(js)
        .collect()
}
