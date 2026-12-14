//! The DNS tables' rows as the API returns them (Drizzle's JSON shape,
//! decided by the entity).

use sea_orm::{ColumnTrait, DbErr, EntityTrait, QueryFilter};
use serde_json::Value;
use weldsuite_db::{PgPool, orm};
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
