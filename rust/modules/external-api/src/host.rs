//! WeldHost's objects: `/v1/domains` with its DNS zones and records
//! (`routes/v1/domains/index.ts`).
//!
//! A record write goes to the DNS host first and then re-syncs the zone,
//! as WeldHost's own routes do (`weldsuite_host_domain::records`): the DNS
//! host (Hetzner) is the source of truth and `dns_records` its mirror (ADR
//! HOST-003), so a row written here alone would be gone at the next sync.
//! The records WeldReach keeps for a connected domain, and locked records,
//! are refused. Zones stay rows: a zone is made at the DNS host when its
//! domain's ownership is verified, in WeldHost.

use axum::Router;
use axum::body::Bytes;
use axum::extract::{Path, RawQuery, State};
use axum::http::StatusCode;
use axum::response::IntoResponse;
use axum::routing::{get, patch, post};
use http::HeaderMap;
use sea_orm::{ColumnTrait, Condition, EntityTrait, QueryFilter, QuerySelect};
use serde_json::{Map, Value, json};
use weldsuite_catalogs::entity_events::{
    DNS_RECORD_CREATED, DNS_RECORD_DELETED, DNS_RECORD_UPDATED, DNS_ZONE_CREATED, DNS_ZONE_DELETED,
    DNS_ZONE_UPDATED, DOMAIN_CREATED, DOMAIN_DELETED, DOMAIN_UPDATED,
};
use weldsuite_core_domain::plan_counts::Count;
use weldsuite_db::orm;
use weldsuite_host_domain::dns_host::{Dns, RecordInput};
use weldsuite_host_domain::domain_fields::{is_managed_registrar, keep_own_fields};
use weldsuite_host_domain::record_check::invalid_record;
use weldsuite_host_domain::records::{self, Refusal};
use weldsuite_host_domain::{DNS_PROVIDER, DnsSettings, ZoneDns, errors, rows, sync, weldreach};
use weldsuite_kit::ApiError;
use weldsuite_kit::id::generate_id;
use weldsuite_kit::validation::Issues;
use weldsuite_schema::tenant::enums::{HostDomainRegistrationStatus, HostDomainStatus};
use weldsuite_schema::tenant::{dns_records, dns_zones, domains};

use crate::crud::{
    Answer, Caller, Fail, created, dates, field, list_query, no_content, now, ok, soft_delete,
    text, with_id, with_updated,
};
use crate::list::{ListQuery, clamp_limit, label_eq, list_page_mapped, search_any, when};
use crate::schemas_gen::{
    CREATE_DNS_RECORD, CREATE_DNS_ZONE, CREATE_DOMAIN, LIST_DOMAINS, UPDATE_DNS_RECORD,
    UPDATE_DNS_ZONE, UPDATE_DOMAIN,
};
use crate::session::not_found;
use crate::simple::{coerce_dates, scoped};
use crate::tables_gen::{DNS_RECORDS, DNS_ZONES, DOMAINS};
use crate::{ExternalApiState, room_for_one_more, zod};

type S = State<ExternalApiState>;

/// Host's routes.
pub(crate) fn routes(router: Router<ExternalApiState>) -> Router<ExternalApiState> {
    router
        .route(
            "/domains",
            scoped(get(list_domains), "domains:read")
                .merge(scoped(post(create_domain), "domains:write")),
        )
        .route(
            "/domains/{id}",
            scoped(get(get_domain), "domains:read").merge(scoped(
                patch(update_domain).delete(delete_domain),
                "domains:write",
            )),
        )
        .route(
            "/domains/{domainId}/zones",
            scoped(get(list_zones), "domains:read")
                .merge(scoped(post(create_zone), "domains:write")),
        )
        .route(
            "/domains/{domainId}/zones/{id}",
            scoped(get(get_zone), "domains:read").merge(scoped(
                patch(update_zone).delete(delete_zone),
                "domains:write",
            )),
        )
        .route(
            "/domains/{domainId}/zones/{zoneId}/records",
            scoped(get(list_records), "domains:read")
                .merge(scoped(post(create_record), "domains:write")),
        )
        .route(
            "/domains/{domainId}/zones/{zoneId}/records/{id}",
            scoped(get(get_record), "domains:read").merge(scoped(
                patch(update_record).delete(delete_record),
                "domains:write",
            )),
        )
}

/// `DOMAIN_DATE_FIELDS`.
const DOMAIN_DATES: &[&str] = &[
    "registrarSyncedAt",
    "registeredAt",
    "expiresAt",
    "renewedAt",
    "authCodeExpiresAt",
];

/// `toPublicDomain(row)`: a managed (or missing) registrar reads `WeldSuite`.
fn public_domain(mut row: Value) -> Value {
    let managed = is_managed_registrar(row.get("registrar").and_then(Value::as_str));
    if managed && let Some(object) = row.as_object_mut() {
        object.insert("registrar".into(), json!("WeldSuite"));
    }
    row
}

/// `isHiddenUnpaidDomain(row)`: an unpaid checkout row.
fn hidden_unpaid(row: &Value) -> bool {
    let registration = row.get("registrationStatus").and_then(Value::as_str);
    if registration == Some("pending_payment") {
        return true;
    }
    row.get("status").and_then(Value::as_str) == Some("cancelled") && registration == Some("failed")
}

/// The domain event's data: `{ id, name: row.fullDomain, status }`.
fn domain_data(id: &str, row: &Value) -> Value {
    json!({ "id": id, "name": field(row, "fullDomain"), "status": field(row, "status") })
}

fn zone_data(id: &str, row: &Value) -> Value {
    json!({ "id": id, "name": field(row, "name"), "status": field(row, "status") })
}

/// `isUsedByWeldReach(db, domainId)`: a domain connected to WeldReach
/// carries its mailboxes' mail records; a tenant without the WeldReach
/// tables has none.
async fn used_by_weldreach(caller: &Caller, domain_id: &str) -> Result<bool, Fail> {
    Ok(weldreach::is_domain_used(&caller.db, domain_id).await?)
}

/// `DOMAIN_IN_USE_BY_WELDREACH` with 409.
fn in_use_by_weldreach() -> Answer {
    Err(errors::domain_in_use().into())
}

// ── domains ──────────────────────────────────────────────────────────────────

/// The domains list: live, without the unpaid checkouts
/// (`isHiddenUnpaidDomain`: `registration_status is distinct from
/// 'pending_payment'`, and not `cancelled` with a `failed` registration);
/// the status filter compares the label (`status::text`).
fn domains_list(f: &Value) -> Condition {
    use domains::Column;
    let registration_is_not = |status: HostDomainRegistrationStatus| {
        Condition::any()
            .add(Column::RegistrationStatus.is_null())
            .add(Column::RegistrationStatus.ne(status))
    };
    Condition::all()
        .add(Column::DeletedAt.is_null())
        .add_option(when(f, "search", |v| {
            search_any(&[Column::FullDomain, Column::Name], &v)
        }))
        .add_option(when(f, "status", |v| label_eq(Column::Status, v)))
        .add(registration_is_not(
            HostDomainRegistrationStatus::PendingPayment,
        ))
        .add(
            registration_is_not(HostDomainRegistrationStatus::Failed)
                .add(Column::Status.ne(HostDomainStatus::Cancelled)),
        )
}

async fn list_domains(caller: Caller, RawQuery(raw): RawQuery) -> Answer {
    let q = zod::query(&LIST_DOMAINS, raw.as_deref())?;
    let status = match q.text("status") {
        Some("all") | None => Value::Null,
        Some(status) => json!(status),
    };
    let filters = json!({ "search": text(&q, "search"), "status": status });
    Ok(list_page_mapped(
        &caller.db,
        &DOMAINS.entity,
        domains_list(&filters),
        &list_query(&q),
        |row| public_domain(DOMAINS.js(row)),
    )
    .await?)
}

async fn get_domain(caller: Caller, Path(id): Path<String>) -> Answer {
    match DOMAINS.find_live(&caller.db, &id).await? {
        Some(row) if !hidden_unpaid(&row) => ok(public_domain(row)),
        _ => Err(not_found("Domain", &id).into()),
    }
}

async fn create_domain(State(state): S, caller: Caller, headers: HeaderMap, body: Bytes) -> Answer {
    let parsed = zod::json(&CREATE_DOMAIN, &headers, &body)?;
    let mut body = parsed.body.clone();
    // A new row has no name to keep.
    let _ = keep_own_fields(&mut body, None);
    let mut own = coerce_dates(&mut body, DOMAIN_DATES)?;
    own.extend(["createdAt", "updatedAt"]);
    let id = generate_id("dom");
    let values = with_id(&body, &id, &now());
    let row = DOMAINS
        .insert(&caller.db, &values, &dates(&parsed, &own))
        .await?;
    caller.publish(&state.events, DOMAIN_CREATED, &id, domain_data(&id, &row));
    created(public_domain(row))
}

async fn update_domain(
    State(state): S,
    caller: Caller,
    Path(id): Path<String>,
    headers: HeaderMap,
    body: Bytes,
) -> Answer {
    let parsed = zod::json(&UPDATE_DOMAIN, &headers, &body)?;
    let touches_dns =
        parsed.body.contains_key("nameservers") || parsed.body.contains_key("customNameservers");
    if touches_dns && used_by_weldreach(&caller, &id).await? {
        return in_use_by_weldreach();
    }
    let mut body = parsed.body.clone();
    let existing = DOMAINS
        .find_live(&caller.db, &id)
        .await?
        .ok_or_else(|| not_found("Domain", &id))?;
    keep_own_fields(&mut body, Some(&existing)).map_err(ApiError::from)?;
    let mut own = coerce_dates(&mut body, DOMAIN_DATES)?;
    own.push("updatedAt");
    let row = DOMAINS
        .patch(
            &caller.db,
            &id,
            &with_updated(&body, &now()),
            true,
            &dates(&parsed, &own),
        )
        .await?
        .ok_or_else(|| not_found("Domain", &id))?;
    caller.publish(&state.events, DOMAIN_UPDATED, &id, domain_data(&id, &row));
    ok(public_domain(row))
}

async fn delete_domain(State(state): S, caller: Caller, Path(id): Path<String>) -> Answer {
    if used_by_weldreach(&caller, &id).await? {
        return in_use_by_weldreach();
    }
    let row = soft_delete(&caller.db, &DOMAINS, &id)
        .await?
        .ok_or_else(|| not_found("Domain", &id))?;
    caller.publish(&state.events, DOMAIN_DELETED, &id, domain_data(&id, &row));
    no_content()
}

// ── zones ────────────────────────────────────────────────────────────────────

/// `listWithCursor` without a query: the first page of the default size.
fn first_page() -> ListQuery {
    ListQuery {
        cursor: None,
        limit: clamp_limit(None),
    }
}

/// The domain's zones; 404 for a domain that isn't there (the MCP server
/// then reads the `domainId` it was given as a domain name).
async fn list_zones(caller: Caller, Path(domain_id): Path<String>) -> Answer {
    if rows::live_domain(&caller.db, &domain_id).await?.is_none() {
        return Err(not_found("Domain", &domain_id).into());
    }
    // `t.deleted_at is null and t.domain_id = $domainId`.
    let condition = Condition::all()
        .add(dns_zones::Column::DeletedAt.is_null())
        .add(dns_zones::Column::DomainId.eq(domain_id));
    Ok(list_page_mapped(
        &caller.db,
        &DNS_ZONES.entity,
        condition,
        &first_page(),
        |row| DNS_ZONES.js(row),
    )
    .await?)
}

async fn get_zone(caller: Caller, Path((_domain, id)): Path<(String, String)>) -> Answer {
    crate::crud::get_live(&caller.db, &DNS_ZONES, "DnsZone", &id).await
}

async fn create_zone(
    State(state): S,
    caller: Caller,
    Path(domain_id): Path<String>,
    headers: HeaderMap,
    body: Bytes,
) -> Answer {
    let parsed = zod::json(&CREATE_DNS_ZONE, &headers, &body)?;
    room_for_one_more(&state, &caller, Count::DnsZones).await?;
    let id = generate_id("zone");
    // `{ id, createdAt, updatedAt, domainId, ...body }`: the body's
    // `domainId` (required) wins over the path's.
    let mut values = Map::new();
    values.insert("domainId".into(), json!(domain_id));
    values.extend(parsed.body.clone());
    let values = with_id(&values, &id, &now());
    let row = DNS_ZONES
        .insert(
            &caller.db,
            &values,
            &dates(&parsed, &["createdAt", "updatedAt"]),
        )
        .await?;
    caller.publish(&state.events, DNS_ZONE_CREATED, &id, zone_data(&id, &row));
    created(row)
}

async fn update_zone(
    State(state): S,
    caller: Caller,
    Path((domain_id, id)): Path<(String, String)>,
    headers: HeaderMap,
    body: Bytes,
) -> Answer {
    if used_by_weldreach(&caller, &domain_id).await? {
        return in_use_by_weldreach();
    }
    let parsed = zod::json(&UPDATE_DNS_ZONE, &headers, &body)?;
    let mut body = parsed.body.clone();
    let mut own = coerce_dates(&mut body, &["syncedAt"])?;
    own.push("updatedAt");
    let row = DNS_ZONES
        .patch(
            &caller.db,
            &id,
            &with_updated(&body, &now()),
            true,
            &dates(&parsed, &own),
        )
        .await?
        .ok_or_else(|| not_found("DnsZone", &id))?;
    caller.publish(&state.events, DNS_ZONE_UPDATED, &id, zone_data(&id, &row));
    ok(row)
}

async fn delete_zone(
    State(state): S,
    caller: Caller,
    Path((domain_id, id)): Path<(String, String)>,
) -> Answer {
    if used_by_weldreach(&caller, &domain_id).await? {
        return in_use_by_weldreach();
    }
    let row = soft_delete(&caller.db, &DNS_ZONES, &id)
        .await?
        .ok_or_else(|| not_found("DnsZone", &id))?;
    caller.publish(&state.events, DNS_ZONE_DELETED, &id, zone_data(&id, &row));
    no_content()
}

// ── records ──────────────────────────────────────────────────────────────────

/// The path's zone: live, of the path's live domain.
async fn path_zone(caller: &Caller, domain_id: &str, zone_id: &str) -> Result<Value, Fail> {
    if rows::live_domain(&caller.db, domain_id).await?.is_none() {
        return Err(not_found("Domain", domain_id).into());
    }
    rows::live_zone(&caller.db, zone_id)
        .await?
        .filter(|zone| zone["domainId"].as_str() == Some(domain_id))
        .ok_or_else(|| not_found("DnsZone", zone_id).into())
}

/// The path's record, of the path's zone.
async fn zone_record(caller: &Caller, zone_id: &str, id: &str) -> Result<Value, Fail> {
    rows::any_record(&caller.db, id)
        .await?
        .filter(|record| record["zoneId"].as_str() == Some(zone_id))
        .ok_or_else(|| not_found("DnsRecord", id).into())
}

/// Where the caller's zones are kept (`HETZNER_DNS_API_TOKEN`,
/// `WELDHOST_NAMESERVERS`).
fn dns_settings(state: &ExternalApiState, caller: &Caller) -> DnsSettings {
    let http = state
        .http
        .clone()
        .unwrap_or_else(weldsuite_host_domain::unreachable_http);
    DnsSettings::from_env(&|name| state.env.get(name).cloned(), http)
        .for_workspace(&caller.session.workspace_id)
}

/// The zone's DNS host and its id there: a zone WeldHost doesn't keep at
/// the DNS host has no records to write.
fn zone_host(settings: &DnsSettings, zone: &Value) -> Result<(Dns, String), Fail> {
    match settings.zone_dns(Some(zone)) {
        ZoneDns::Ready(dns) => {
            let external = zone["externalZoneId"].as_str().unwrap_or_default();
            Ok((dns, external.to_owned()))
        }
        ZoneDns::Unconfigured => Err(errors::unconfigured().into()),
        ZoneDns::Unmanaged if zone["provider"].as_str() == Some(DNS_PROVIDER) => {
            Err(errors::no_zone_yet().into())
        }
        ZoneDns::Unmanaged => Err(errors::not_managed().into()),
    }
}

/// 409 for a record WeldReach keeps, 423 for a locked one.
fn refused(refusal: &Refusal) -> Fail {
    match refusal {
        Refusal::ManagedByWeldReach => errors::record_managed(),
        Refusal::Locked(reasons) => errors::locked(reasons),
    }
    .into()
}

/// The record a create or update body describes (`createDnsRecordSchema`).
fn record_input(body: &Map<String, Value>) -> RecordInput {
    let text = |key: &str| body.get(key).and_then(Value::as_str).map(str::to_owned);
    RecordInput {
        kind: text("type").unwrap_or_default(),
        name: text("name").unwrap_or_default(),
        content: text("value").unwrap_or_default(),
        ttl: body.get("ttl").and_then(Value::as_f64),
        priority: body.get("priority").and_then(Value::as_f64),
        comment: text("comment"),
    }
}

/// The record a write left, as `GET` answers it; `None` when the zone's
/// re-sync doesn't list it yet.
async fn written_row(caller: &Caller, write: &records::Write) -> Result<Option<Value>, Fail> {
    let Some(id) = write.record.as_ref().and_then(|row| row["id"].as_str()) else {
        return Ok(None);
    };
    Ok(DNS_RECORDS.find_any(&caller.db, id).await?)
}

/// 202: the DNS host took the write, but the zone's re-sync doesn't list
/// the record yet.
#[allow(clippy::unnecessary_wraps)] // a handler's answer
fn accepted() -> Answer {
    Ok((StatusCode::ACCEPTED, axum::Json(json!({ "data": null }))).into_response())
}

/// The zone's records, synced from the DNS host first when the zone is
/// kept there and has none or never synced (`listDnsRecordsByZone`);
/// cursor-paged (`cursor`, `limit`).
async fn list_records(
    State(state): S,
    caller: Caller,
    Path((domain_id, zone_id)): Path<(String, String)>,
    RawQuery(raw): RawQuery,
) -> Answer {
    let mut issues = Issues::default();
    let page = ListQuery::read(&mut issues, raw.as_deref());
    if let Err(invalid) = issues.finish() {
        return Ok(invalid.into_response());
    }
    let zone = path_zone(&caller, &domain_id, &zone_id).await?;
    if let ZoneDns::Ready(dns) = dns_settings(&state, &caller).zone_dns(Some(&zone)) {
        let empty = dns_records::Entity::find()
            .filter(dns_records::Column::ZoneId.eq(&zone_id))
            .select_only()
            .column(dns_records::Column::Id)
            .into_tuple::<String>()
            .one(&orm(&caller.db))
            .await?
            .is_none();
        if empty || zone["syncedAt"].is_null() {
            let external = zone["externalZoneId"].as_str();
            sync::sync_zone(&caller.db, &dns, &zone_id, external).await?;
        }
    }
    // `t.zone_id = $zoneId`: records have no soft delete.
    Ok(list_page_mapped(
        &caller.db,
        &DNS_RECORDS.entity,
        Condition::all().add(dns_records::Column::ZoneId.eq(zone_id)),
        &page,
        |row| DNS_RECORDS.js(row),
    )
    .await?)
}

async fn get_record(
    caller: Caller,
    Path((domain_id, zone_id, id)): Path<(String, String, String)>,
) -> Answer {
    path_zone(&caller, &domain_id, &zone_id).await?;
    match DNS_RECORDS.find_any(&caller.db, &id).await? {
        Some(row) if row["zoneId"].as_str() == Some(zone_id.as_str()) => ok(row),
        _ => Err(not_found("DnsRecord", &id).into()),
    }
}

fn record_data(id: &str, zone_id: &Value, row: &Value) -> Value {
    json!({
        "id": id,
        "zoneId": zone_id,
        "name": field(row, "name"),
        "type": field(row, "type"),
        "value": field(row, "value"),
    })
}

/// Creates the record at the DNS host: 201 with it, 200 with the record
/// that was already there, 202 when the re-sync doesn't list it yet.
async fn create_record(
    State(state): S,
    caller: Caller,
    Path((domain_id, zone_id)): Path<(String, String)>,
    headers: HeaderMap,
    body: Bytes,
) -> Answer {
    let parsed = zod::json(&CREATE_DNS_RECORD, &headers, &body)?;
    let input = record_input(&parsed.body);
    if let Some(invalid) = invalid_record(&input) {
        return Err(invalid.into());
    }
    let zone = path_zone(&caller, &domain_id, &zone_id).await?;
    let (dns, external) = zone_host(&dns_settings(&state, &caller), &zone)?;
    if let Some(refusal) = records::refusal(&caller.db, &zone_id, None, Some(&input)).await? {
        return Err(refused(&refusal));
    }
    let write = records::create(&caller.db, &dns, &zone_id, &external, &input).await?;
    if let Some(message) = &write.refused {
        return Err(errors::refused(message).into());
    }
    let row = written_row(&caller, &write).await?;
    if write.duplicate
        && let Some(row) = row
    {
        return ok(row);
    }
    let Some(row) = row else {
        // The entity's id is the zone's, as WeldHost's own route has it.
        caller.publish(
            &state.events,
            DNS_RECORD_CREATED,
            &zone_id,
            record_data(
                &zone_id,
                &json!(zone_id),
                &json!({ "name": input.name, "type": input.kind, "value": input.content }),
            ),
        );
        return accepted();
    };
    let id = row["id"].as_str().unwrap_or_default().to_owned();
    caller.publish(
        &state.events,
        DNS_RECORD_CREATED,
        &id,
        record_data(&id, &json!(zone_id), &row),
    );
    created(row)
}

/// Replaces the record at the DNS host (the body is the whole record). The
/// row keeps its id.
async fn update_record(
    State(state): S,
    caller: Caller,
    Path((domain_id, zone_id, id)): Path<(String, String, String)>,
    headers: HeaderMap,
    body: Bytes,
) -> Answer {
    let parsed = zod::json(&UPDATE_DNS_RECORD, &headers, &body)?;
    let input = record_input(&parsed.body);
    if let Some(invalid) = invalid_record(&input) {
        return Err(invalid.into());
    }
    let zone = path_zone(&caller, &domain_id, &zone_id).await?;
    let record = zone_record(&caller, &zone_id, &id).await?;
    let (dns, external) = zone_host(&dns_settings(&state, &caller), &zone)?;
    if let Some(refusal) =
        records::refusal(&caller.db, &zone_id, Some(&record), Some(&input)).await?
    {
        return Err(refused(&refusal));
    }
    if record["externalRecordId"]
        .as_str()
        .is_none_or(str::is_empty)
    {
        return Err(errors::no_host_id().into());
    }
    let write = records::update(&caller.db, &dns, &zone_id, &external, &record, &input).await?;
    if let Some(message) = &write.refused {
        return Err(errors::refused(message).into());
    }
    let row = written_row(&caller, &write).await?;
    let written_id = row
        .as_ref()
        .and_then(|row| row["id"].as_str())
        .unwrap_or(&id)
        .to_owned();
    caller.publish(
        &state.events,
        DNS_RECORD_UPDATED,
        &written_id,
        record_data(
            &written_id,
            &json!(zone_id),
            row.as_ref().unwrap_or(
                &json!({ "name": input.name, "type": input.kind, "value": input.content }),
            ),
        ),
    );
    match row {
        Some(row) => ok(row),
        None => accepted(),
    }
}

/// Deletes the record at the DNS host.
async fn delete_record(
    State(state): S,
    caller: Caller,
    Path((domain_id, zone_id, id)): Path<(String, String, String)>,
) -> Answer {
    let zone = path_zone(&caller, &domain_id, &zone_id).await?;
    let record = zone_record(&caller, &zone_id, &id).await?;
    let (dns, external) = zone_host(&dns_settings(&state, &caller), &zone)?;
    if let Some(refusal) = records::refusal(&caller.db, &zone_id, Some(&record), None).await? {
        return Err(refused(&refusal));
    }
    let write = records::delete(&caller.db, &dns, &zone_id, &external, &record).await?;
    if let Some(message) = &write.refused {
        return Err(errors::refused(message).into());
    }
    caller.publish(
        &state.events,
        DNS_RECORD_DELETED,
        &id,
        json!({ "id": id, "zoneId": zone_id }),
    );
    no_content()
}

#[cfg(test)]
mod dns_records_db;

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn managed_registrars_read_weldsuite() {
        assert_eq!(
            public_domain(json!({ "registrar": "cloudflare" }))["registrar"],
            "WeldSuite"
        );
        assert_eq!(
            public_domain(json!({ "registrar": null }))["registrar"],
            "WeldSuite"
        );
        assert_eq!(
            public_domain(json!({ "registrar": "GoDaddy" }))["registrar"],
            "GoDaddy"
        );
    }

    #[test]
    fn unpaid_checkouts_are_hidden() {
        assert!(hidden_unpaid(
            &json!({ "registrationStatus": "pending_payment" })
        ));
        assert!(hidden_unpaid(
            &json!({ "status": "cancelled", "registrationStatus": "failed" })
        ));
        assert!(!hidden_unpaid(
            &json!({ "status": "active", "registrationStatus": "failed" })
        ));
    }
}
