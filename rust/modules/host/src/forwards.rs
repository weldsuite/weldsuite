//! `/api/domain-forwards`: a WeldHost domain, or a name under it, that
//! forwards its visitors to another address. EU and self-hosted only.
//!
//! ```text
//! GET    /config          whether this install forwards domains
//! GET    /?domainId=      the domain's forwards, each with its host names
//! POST   /                { domainId, hostname, includeWww, targetUrl, statusCode, keepPath, replaceRecords }
//! PATCH  /:id             { targetUrl, statusCode, keepPath }
//! POST   /:id/refresh     { replaceRecords }: DNS records put right, checked now
//! DELETE /:id
//! ```
//!
//! Permissions `dns:read|create|update|delete`; events `domain_forward:*`.
//!
//! Rows live in the master `domain_forwards`, one per host name (`old.nl`
//! and `www.old.nl` are two rows of one forward, the same `forward_id`):
//! the redirect service ([`edge`]) and the sweep ([`sweep_forwards`]) never
//! open a tenant database. A forward goes live in two steps, each checked on
//! add, on refresh and by the sweep every few minutes:
//!
//! 1. **DNS**: address records at the install's ingress, which WeldHost
//!    writes itself ([`dns`]). That the domain is the workspace's needs no
//!    record of its own: only a proven domain has a zone here.
//! 2. **Certificate**: cert-manager issues one over HTTP-01
//!    (`weldsuite_custom_domains`), and the host's `Ingress` sends
//!    everything to the redirect service, over http and https.

mod dns;
mod edge;
mod target;

use std::sync::Arc;

use axum::Router;
use axum::body::Bytes;
use axum::extract::{Path, RawQuery, State};
use axum::response::{IntoResponse, Response};
use axum::routing::{get, patch, post};
use http::{HeaderMap, StatusCode};
use sea_orm::{
    ActiveValue::Set, ColumnTrait, DbErr, EntityTrait, PaginatorTrait, QueryFilter, QueryOrder,
    QuerySelect,
};
use serde_json::{Map, Value, json};
use weldsuite_catalogs::entity_events::{
    DOMAIN_FORWARD_CREATED, DOMAIN_FORWARD_DELETED, DOMAIN_FORWARD_FAILED, DOMAIN_FORWARD_UPDATED,
    DOMAIN_FORWARD_VERIFIED, EventName,
};
use weldsuite_custom_domains::{CertManagerHosts, SSL_FAILED, is_under, normalize_host};
use weldsuite_db::{PgPool, is_unique_violation, orm, utc_now};
use weldsuite_events::{EntityEventPublisher, EventContext, publish_entity_event};
use weldsuite_kit::validation::{Field, Issues, Number, Presence};
use weldsuite_kit::{ApiError, Created, Data, NoContent, generate_id};
use weldsuite_permissions::{PermissionGate, PermissionQueries};
use weldsuite_schema::master::{
    domain_forwards as forwards, forms_custom_domains, panel_custom_domains, storefront_hosts,
};

use crate::js::text;
use crate::rows::{live_zone_of_domain, zone_records};
use crate::{Caller, HostState, internal, validate, validate_query};

pub use edge::{ForwardEdge, forward_edge_router};

/// Host names one domain may forward: Let's Encrypt gives a domain 50 new
/// certificates a week.
const MAX_HOSTS_PER_DOMAIN: u64 = 20;
/// Host names one sweep checks.
const SWEEP_BATCH: u64 = 200;

pub(crate) fn routes<Q>(gate: &Arc<PermissionGate<Q>>) -> Router<HostState>
where
    Q: PermissionQueries + 'static,
{
    let need = |key: &str| gate.require([key.to_owned()]);
    Router::new()
        .route("/config", get(config).route_layer(need("dns:read")))
        .route("/", get(index).route_layer(need("dns:read")))
        .route("/", post(create).route_layer(need("dns:create")))
        .route("/{id}", patch(update).route_layer(need("dns:update")))
        .route(
            "/{id}/refresh",
            post(refresh).route_layer(need("dns:update")),
        )
        .route(
            "/{id}",
            axum::routing::delete(remove).route_layer(need("dns:delete")),
        )
}

/// Why a route stopped: a refusal to answer with, or the database.
enum Failure {
    Refused(ApiError),
    Database(DbErr),
}

impl From<ApiError> for Failure {
    fn from(error: ApiError) -> Self {
        Self::Refused(error)
    }
}

impl From<DbErr> for Failure {
    fn from(error: DbErr) -> Self {
        Self::Database(error)
    }
}

/// What a route comes to.
type Outcome = Result<Response, Failure>;

fn answer(result: Outcome, message: &str) -> Response {
    match result {
        Ok(response) => response,
        Err(Failure::Refused(error)) => error.into_response(),
        Err(Failure::Database(error)) => internal(&error, message),
    }
}

/// What forwarding needs: the master database and cert-manager. A 503 where
/// the install has no redirect service.
fn service<'a>(
    state: &'a HostState,
    caller: &Caller,
) -> Result<(PgPool, &'a CertManagerHosts), Failure> {
    caller
        .master(state)
        .zip(state.forwarding.as_deref())
        .ok_or_else(|| {
            ApiError::new(
                StatusCode::SERVICE_UNAVAILABLE,
                "FEATURE_UNAVAILABLE",
                "Domain forwarding isn't available on this install.",
            )
            .into()
        })
}

async fn config(State(state): State<HostState>) -> Response {
    Data(json!({ "available": state.forwarding.is_some() })).into_response()
}

// ── Rows ────────────────────────────────────────────────────────────────────

/// The rows of one of a workspace's forwards, the first host name first.
async fn load(
    master: &PgPool,
    workspace_id: &str,
    id: &str,
) -> Result<Vec<forwards::Model>, Failure> {
    let rows = rows_of(master, workspace_id, id).await?;
    if rows.is_empty() {
        return Err(ApiError::not_found("Domain forward", Some(id)).into());
    }
    Ok(rows)
}

async fn rows_of(
    master: &PgPool,
    workspace_id: &str,
    id: &str,
) -> Result<Vec<forwards::Model>, DbErr> {
    let mut rows = forwards::Entity::find()
        .filter(forwards::Column::ForwardId.eq(id))
        .filter(forwards::Column::WorkspaceId.eq(workspace_id))
        .all(&orm(master))
        .await?;
    rows.sort_by_key(|row| row.hostname.len());
    Ok(rows)
}

fn hostnames(rows: &[forwards::Model]) -> Vec<String> {
    rows.iter().map(|row| row.hostname.clone()).collect()
}

/// A forward's status: live once every host name is, failed when one is.
fn status_of(rows: &[forwards::Model]) -> &'static str {
    if rows.iter().all(|row| row.status == "active") {
        "active"
    } else if rows.iter().any(|row| row.status == "failed") {
        "failed"
    } else {
        "pending"
    }
}

/// A forward as the API answers it. `records` are the zone's, for whether
/// each host name still points here.
fn present(rows: &[forwards::Model], records: &[Value], addresses: &[String]) -> Value {
    let Some(first) = rows.first() else {
        return Value::Null;
    };
    let hosts: Vec<Value> = rows
        .iter()
        .map(|row| {
            json!({
                "hostname": row.hostname,
                "status": row.status,
                "sslStatus": row.ssl_status,
                "dnsReady": dns::ready(records, &row.hostname, addresses),
                "lastError": row.last_error,
                "lastCheckedAt": row.last_checked_at.map(iso),
            })
        })
        .collect();
    json!({
        "id": first.forward_id,
        "domainId": first.domain_id,
        "targetUrl": first.target_url,
        "statusCode": first.status_code,
        "keepPath": first.keep_path,
        "status": status_of(rows),
        "hosts": hosts,
        "createdAt": iso(first.created_at),
        "updatedAt": iso(first.updated_at),
    })
}

fn iso(at: time::PrimitiveDateTime) -> String {
    weldsuite_events::iso_timestamp(at.assume_utc())
}

fn event_data(rows: &[forwards::Model]) -> Value {
    rows.first().map_or(Value::Null, |first| {
        json!({
            "id": first.forward_id,
            "domainId": first.domain_id,
            "hostnames": hostnames(rows),
            "targetUrl": first.target_url,
            "statusCode": first.status_code,
            "keepPath": first.keep_path,
            "status": status_of(rows),
        })
    })
}

/// A forward with the zone's records as they are now.
async fn shown(
    caller: &Caller,
    cert: &CertManagerHosts,
    rows: &[forwards::Model],
) -> Result<Value, DbErr> {
    let domain_id = rows.first().map(|row| row.domain_id.as_str());
    let records = local_records(caller, domain_id.unwrap_or_default()).await?;
    Ok(present(rows, &records, &cert.target().apex_addresses))
}

/// The domain's records as last synced.
async fn local_records(caller: &Caller, domain_id: &str) -> Result<Vec<Value>, DbErr> {
    let Some(zone) = live_zone_of_domain(&caller.db, domain_id).await? else {
        return Ok(Vec::new());
    };
    zone_records(&caller.db, text(&zone, "id").unwrap_or_default()).await
}

// ── Checks ──────────────────────────────────────────────────────────────────

/// Moves a host name along (routing, certificate) and saves where it
/// stands. A check that can't be made leaves the status as it was.
async fn check(
    master: &PgPool,
    cert: &CertManagerHosts,
    row: forwards::Model,
) -> Result<forwards::Model, DbErr> {
    let now = utc_now();
    let mut change = forwards::ActiveModel {
        id: Set(row.id.clone()),
        last_checked_at: Set(Some(now)),
        ..Default::default()
    };
    match cert.reconcile(&row.hostname).await {
        Ok(state) => {
            let status = if state.status == "active" {
                "active"
            } else if state.ssl_status.as_deref() == Some(SSL_FAILED) {
                "failed"
            } else {
                "pending"
            };
            change.status = Set(status.to_owned());
            change.ssl_status = Set(state.ssl_status);
            change.last_error = Set(state.errors.into_iter().next());
        }
        Err(problem) => {
            tracing::warn!(error = %problem, host = %row.hostname, "[domain-forwards] a check failed");
            change.last_error = Set(Some(problem.message));
        }
    }
    match forwards::Entity::update(change).exec(&orm(master)).await {
        Ok(saved) => Ok(saved),
        // Removed while it was being checked.
        Err(DbErr::RecordNotUpdated) => Ok(row),
        Err(error) => Err(error),
    }
}

async fn check_all(
    master: &PgPool,
    cert: &CertManagerHosts,
    rows: Vec<forwards::Model>,
) -> Result<Vec<forwards::Model>, DbErr> {
    let mut checked = Vec::with_capacity(rows.len());
    for row in rows {
        checked.push(check(master, cert, row).await?);
    }
    Ok(checked)
}

/// The event a forward's change of status deserves.
fn change_event(before: &str, after: &str) -> Option<EventName> {
    match after {
        "active" if before != after => Some(DOMAIN_FORWARD_VERIFIED),
        "failed" if before != after => Some(DOMAIN_FORWARD_FAILED),
        _ => None,
    }
}

/// `weldsuite cron domain-forwards`: checks the host names that aren't live
/// yet, from the master database alone, and publishes the changes. Answers
/// how many were checked.
pub async fn sweep_forwards(
    master: &PgPool,
    cert: &CertManagerHosts,
    events: Option<&EntityEventPublisher>,
) -> Result<usize, DbErr> {
    let rows = forwards::Entity::find()
        .filter(forwards::Column::Status.ne("active"))
        .order_by_asc(forwards::Column::LastCheckedAt)
        .limit(SWEEP_BATCH)
        .all(&orm(master))
        .await?;
    let checked = rows.len();
    for row in rows {
        let before = rows_of(master, &row.workspace_id, &row.forward_id).await?;
        let row = check(master, cert, row).await?;
        let after = rows_of(master, &row.workspace_id, &row.forward_id).await?;
        if let (Some(event), Some(events)) =
            (change_event(status_of(&before), status_of(&after)), events)
            && !after.is_empty()
        {
            let ctx = EventContext::from_ids(&row.workspace_id, None, "system");
            publish_entity_event(events, &ctx, event, &row.forward_id, &event_data(&after));
        }
    }
    Ok(checked)
}

// ── Routes ──────────────────────────────────────────────────────────────────

async fn index(
    State(state): State<HostState>,
    caller: Caller,
    RawQuery(raw): RawQuery,
) -> Response {
    let domain_id = match validate_query(raw.as_deref(), |issues, q| {
        issues
            .text(q, "domainId", Presence::Required, Some(1), Some(30))
            .into_option()
            .unwrap_or_default()
    }) {
        Ok(domain_id) => domain_id,
        Err(response) => return *response,
    };
    let result = async {
        let (master, cert) = service(&state, &caller)?;
        let rows = forwards::Entity::find()
            .filter(forwards::Column::WorkspaceId.eq(&caller.workspace_id))
            .filter(forwards::Column::DomainId.eq(&domain_id))
            .order_by_asc(forwards::Column::CreatedAt)
            .order_by_asc(forwards::Column::Hostname)
            .all(&orm(&master))
            .await?;
        let mut grouped: Vec<Vec<forwards::Model>> = Vec::new();
        for row in rows {
            match grouped
                .iter_mut()
                .find(|group| group[0].forward_id == row.forward_id)
            {
                Some(group) => group.push(row),
                None => grouped.push(vec![row]),
            }
        }
        for group in &mut grouped {
            group.sort_by_key(|row| row.hostname.len());
        }
        let records = if grouped.is_empty() {
            Vec::new()
        } else {
            local_records(&caller, &domain_id).await?
        };
        let addresses = &cert.target().apex_addresses;
        Ok(Data(Value::Array(
            grouped
                .iter()
                .map(|group| present(group, &records, addresses))
                .collect(),
        ))
        .into_response())
    }
    .await;
    answer(result, "Failed to list domain forwards")
}

/// `targetUrl`, `statusCode` and `keepPath`; a create's defaults are 301
/// and with the path.
struct Rule {
    target_url: Option<String>,
    status_code: Option<i32>,
    keep_path: Option<bool>,
}

fn rule_fields(issues: &mut Issues, body: &Map<String, Value>, presence: Presence) -> Rule {
    let mut target_url = None;
    if let Field::Set(raw) = issues.text(
        body,
        "targetUrl",
        presence,
        Some(1),
        Some(target::MAX_TARGET),
    ) {
        target_url = target::normalized(&raw);
        if target_url.is_none() {
            issues.custom("targetUrl", "A web address such as https://www.example.com");
        }
    }
    let mut status_code = None;
    if let Field::Set(code) =
        issues.number(body, "statusCode", Presence::Optional, Number::default())
    {
        status_code = [301, 302]
            .into_iter()
            .find(|known| (f64::from(*known) - code).abs() < f64::EPSILON);
        if status_code.is_none() {
            issues.custom("statusCode", "301 (permanent) or 302 (temporary)");
        }
    }
    let keep_path = issues
        .boolean(body, "keepPath", Presence::Optional)
        .into_option();
    Rule {
        target_url,
        status_code,
        keep_path,
    }
}

struct NewForward {
    domain_id: String,
    hostname: String,
    include_www: bool,
    replace_records: bool,
    rule: Rule,
}

fn create_fields(issues: &mut Issues, body: &Map<String, Value>) -> NewForward {
    let domain_id = issues
        .text(body, "domainId", Presence::Required, Some(1), Some(30))
        .into_option()
        .unwrap_or_default();
    let raw = issues
        .text(body, "hostname", Presence::Required, Some(1), Some(253))
        .into_option()
        .unwrap_or_default();
    let hostname = normalize_host(&raw);
    if !raw.is_empty() && !is_host_name(&hostname) {
        issues.custom("hostname", "A domain name such as shop.example.com");
    }
    let mut flag = |key: &str| {
        issues
            .boolean(body, key, Presence::Optional)
            .into_option()
            .unwrap_or_default()
    };
    let (include_www, replace_records) = (flag("includeWww"), flag("replaceRecords"));
    NewForward {
        domain_id,
        hostname,
        include_www,
        replace_records,
        rule: rule_fields(issues, body, Presence::Required),
    }
}

/// Labels of 1 to 63 letters, digits and inner hyphens, at least two.
fn is_host_name(host: &str) -> bool {
    host.len() <= 253
        && host.contains('.')
        && host.split('.').all(|label| {
            (1..=63).contains(&label.len())
                && !label.starts_with('-')
                && !label.ends_with('-')
                && label
                    .bytes()
                    .all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b == b'-')
        })
}

/// The first of `hosts` another app of the install serves already: its
/// `Ingress` and the forward's would fight over the name.
async fn taken(master: &PgPool, hosts: &[String]) -> Result<Option<String>, DbErr> {
    let db = orm(master);
    let forward = forwards::Entity::find()
        .filter(forwards::Column::Hostname.is_in(hosts))
        .one(&db)
        .await?
        .map(|row| row.hostname);
    if forward.is_some() {
        return Ok(forward);
    }
    let form = forms_custom_domains::Entity::find()
        .filter(forms_custom_domains::Column::Hostname.is_in(hosts))
        .one(&db)
        .await?
        .map(|row| row.hostname);
    if form.is_some() {
        return Ok(form);
    }
    let shop = storefront_hosts::Entity::find()
        .filter(storefront_hosts::Column::Hostname.is_in(hosts))
        .one(&db)
        .await?
        .map(|row| row.hostname);
    if shop.is_some() {
        return Ok(shop);
    }
    Ok(panel_custom_domains::Entity::find()
        .filter(panel_custom_domains::Column::Hostname.is_in(hosts))
        .one(&db)
        .await?
        .map(|row| row.hostname))
}

fn host_taken(host: &str) -> Failure {
    ApiError::new(
        StatusCode::CONFLICT,
        "HOST_TAKEN",
        "This address is already in use for a forward or another app",
    )
    .with_details(json!({ "hostname": host }))
    .into()
}

fn forward_loop() -> Failure {
    ApiError::new(
        StatusCode::BAD_REQUEST,
        "FORWARD_LOOP",
        "This target leads back to the address it forwards",
    )
    .with_details(json!({ "field": "targetUrl" }))
    .into()
}

async fn create(
    State(state): State<HostState>,
    caller: Caller,
    headers: HeaderMap,
    body: Bytes,
) -> Response {
    let input = match validate(&headers, &body, create_fields) {
        Ok(input) => input,
        Err(response) => return *response,
    };
    answer(
        create_forward(&state, &caller, input).await,
        "Failed to add the domain forward",
    )
}

async fn create_forward(state: &HostState, caller: &Caller, input: NewForward) -> Outcome {
    let (master, cert) = service(state, caller)?;
    let zone = dns::zone(state, caller, &input.domain_id).await?;
    let domain = text(&zone.domain, "fullDomain")
        .map(normalize_host)
        .unwrap_or_default();
    if !is_under(&input.hostname, &domain) || cert.is_install_host(&input.hostname) {
        return Err(ApiError::new(
            StatusCode::BAD_REQUEST,
            "HOST_OUTSIDE_DOMAIN",
            "This address isn't part of the domain",
        )
        .with_details(json!({ "field": "hostname" }))
        .into());
    }
    let mut hosts = vec![input.hostname.clone()];
    if input.include_www && input.hostname == domain {
        hosts.push(format!("www.{domain}"));
    }
    if let Some(host) = taken(&master, &hosts).await? {
        return Err(host_taken(&host));
    }
    let count = forwards::Entity::find()
        .filter(forwards::Column::WorkspaceId.eq(&caller.workspace_id))
        .filter(forwards::Column::DomainId.eq(&input.domain_id))
        .count(&orm(&master))
        .await?;
    if count + hosts.len() as u64 > MAX_HOSTS_PER_DOMAIN {
        return Err(ApiError::new(
            StatusCode::CONFLICT,
            "TOO_MANY_FORWARDS",
            format!("A domain can forward at most {MAX_HOSTS_PER_DOMAIN} addresses"),
        )
        .into());
    }
    let target_url = input.rule.target_url.unwrap_or_default();
    if target::leads_back(&master, &hosts, &target_url).await? {
        return Err(forward_loop());
    }

    // The rows first: the unique host name settles who gets it before any
    // DNS record changes.
    let now = utc_now();
    let forward_id = generate_id("dfw");
    let rows = hosts.iter().map(|host| forwards::ActiveModel {
        id: Set(generate_id("dfh")),
        created_at: Set(now),
        updated_at: Set(now),
        forward_id: Set(forward_id.clone()),
        workspace_id: Set(caller.workspace_id.clone()),
        domain_id: Set(input.domain_id.clone()),
        hostname: Set(host.clone()),
        target_url: Set(target_url.clone()),
        status_code: Set(input.rule.status_code.unwrap_or(301)),
        keep_path: Set(input.rule.keep_path.unwrap_or(true)),
        status: Set("pending".to_owned()),
        ssl_status: Set(None),
        last_error: Set(None),
        last_checked_at: Set(None),
        created_by_user_id: Set(Some(caller.events.user_id.clone())),
    });
    if let Err(error) = forwards::Entity::insert_many(rows)
        .exec_without_returning(&orm(&master))
        .await
    {
        if is_unique_violation(&error) {
            return Err(host_taken(&input.hostname));
        }
        return Err(error.into());
    }
    let addresses = &cert.target().apex_addresses;
    if let Err(failure) = dns::point(
        state,
        caller,
        &zone,
        &hosts,
        addresses,
        input.replace_records,
    )
    .await
    {
        delete_rows(&master, &caller.workspace_id, &forward_id).await?;
        return Err(failure);
    }
    edge::forget(caller.cache(state).as_ref(), &hosts).await;
    let rows = load(&master, &caller.workspace_id, &forward_id).await?;
    let rows = check_all(&master, cert, rows).await?;
    caller.publish(
        state,
        DOMAIN_FORWARD_CREATED,
        &forward_id,
        &event_data(&rows),
    );
    Ok(Created(shown(caller, cert, &rows).await?).into_response())
}

async fn delete_rows(master: &PgPool, workspace_id: &str, id: &str) -> Result<(), DbErr> {
    forwards::Entity::delete_many()
        .filter(forwards::Column::ForwardId.eq(id))
        .filter(forwards::Column::WorkspaceId.eq(workspace_id))
        .exec(&orm(master))
        .await?;
    Ok(())
}

async fn update(
    State(state): State<HostState>,
    caller: Caller,
    Path(id): Path<String>,
    headers: HeaderMap,
    body: Bytes,
) -> Response {
    let rule = match validate(&headers, &body, |issues, body| {
        rule_fields(issues, body, Presence::Optional)
    }) {
        Ok(rule) => rule,
        Err(response) => return *response,
    };
    let result = async {
        let (master, cert) = service(&state, &caller)?;
        let rows = load(&master, &caller.workspace_id, &id).await?;
        let hosts = hostnames(&rows);
        let mut change = forwards::ActiveModel {
            updated_at: Set(utc_now()),
            ..Default::default()
        };
        if let Some(target_url) = rule.target_url {
            if target::leads_back(&master, &hosts, &target_url).await? {
                return Err(forward_loop());
            }
            change.target_url = Set(target_url);
        }
        if let Some(code) = rule.status_code {
            change.status_code = Set(code);
        }
        if let Some(keep) = rule.keep_path {
            change.keep_path = Set(keep);
        }
        forwards::Entity::update_many()
            .set(change)
            .filter(forwards::Column::ForwardId.eq(&id))
            .filter(forwards::Column::WorkspaceId.eq(&caller.workspace_id))
            .exec(&orm(&master))
            .await?;
        edge::forget(caller.cache(&state).as_ref(), &hosts).await;
        let rows = load(&master, &caller.workspace_id, &id).await?;
        caller.publish(&state, DOMAIN_FORWARD_UPDATED, &id, &event_data(&rows));
        Ok(Data(shown(&caller, cert, &rows).await?).into_response())
    }
    .await;
    answer(result, "Failed to update the domain forward")
}

async fn refresh(
    State(state): State<HostState>,
    caller: Caller,
    Path(id): Path<String>,
    headers: HeaderMap,
    body: Bytes,
) -> Response {
    let replace = match validate(&headers, &body, |issues, body| {
        issues
            .boolean(body, "replaceRecords", Presence::Optional)
            .into_option()
            .unwrap_or_default()
    }) {
        Ok(replace) => replace,
        Err(response) => return *response,
    };
    let result = async {
        let (master, cert) = service(&state, &caller)?;
        let rows = load(&master, &caller.workspace_id, &id).await?;
        let before = status_of(&rows);
        let zone = dns::zone(&state, &caller, &rows[0].domain_id).await?;
        let addresses = &cert.target().apex_addresses;
        let hosts = hostnames(&rows);
        dns::point(&state, &caller, &zone, &hosts, addresses, replace).await?;
        let rows = check_all(&master, cert, rows).await?;
        let event = change_event(before, status_of(&rows)).unwrap_or(DOMAIN_FORWARD_UPDATED);
        caller.publish(&state, event, &id, &event_data(&rows));
        Ok(Data(shown(&caller, cert, &rows).await?).into_response())
    }
    .await;
    answer(result, "Failed to check the domain forward")
}

async fn remove(
    State(state): State<HostState>,
    caller: Caller,
    Path(id): Path<String>,
) -> Response {
    let result = async {
        let (master, cert) = service(&state, &caller)?;
        let rows = load(&master, &caller.workspace_id, &id).await?;
        let hosts = hostnames(&rows);
        // The DNS records first: without them nobody arrives here any more.
        // A zone that is gone has none left.
        match dns::zone(&state, &caller, &rows[0].domain_id).await {
            Ok(zone) => {
                let addresses = &cert.target().apex_addresses;
                dns::unpoint(&state, &caller, &zone, &hosts, addresses).await?;
            }
            Err(Failure::Refused(_)) => {}
            Err(failure) => return Err(failure),
        }
        for host in &hosts {
            cert.remove(host).await.map_err(|error| {
                tracing::error!(%error, host, "[domain-forwards] a certificate was not removed");
                ApiError::internal()
                    .with_message("The forward's certificate and route could not be removed")
            })?;
        }
        delete_rows(&master, &caller.workspace_id, &id).await?;
        edge::forget(caller.cache(&state).as_ref(), &hosts).await;
        caller.publish(&state, DOMAIN_FORWARD_DELETED, &id, &event_data(&rows));
        Ok(NoContent.into_response())
    }
    .await;
    answer(result, "Failed to remove the domain forward")
}

/// Ends the forwards of a domain that was removed from the workspace, with
/// their certificates; its zone went with it. Best effort: the domain is
/// gone either way.
pub(crate) async fn drop_domain(state: &HostState, caller: &Caller, domain_id: &str) {
    let Ok((master, cert)) = service(state, caller) else {
        return;
    };
    let result: Result<(), DbErr> = async {
        let rows = forwards::Entity::find()
            .filter(forwards::Column::WorkspaceId.eq(&caller.workspace_id))
            .filter(forwards::Column::DomainId.eq(domain_id))
            .all(&orm(&master))
            .await?;
        if rows.is_empty() {
            return Ok(());
        }
        let hosts = hostnames(&rows);
        for host in &hosts {
            if let Err(error) = cert.remove(host).await {
                tracing::error!(%error, host, "[domain-forwards] a certificate was not removed");
            }
        }
        forwards::Entity::delete_many()
            .filter(forwards::Column::WorkspaceId.eq(&caller.workspace_id))
            .filter(forwards::Column::DomainId.eq(domain_id))
            .exec(&orm(&master))
            .await?;
        edge::forget(caller.cache(state).as_ref(), &hosts).await;
        let mut by_forward: Vec<Vec<forwards::Model>> = Vec::new();
        for row in rows {
            match by_forward
                .iter_mut()
                .find(|group| group[0].forward_id == row.forward_id)
            {
                Some(group) => group.push(row),
                None => by_forward.push(vec![row]),
            }
        }
        for group in &by_forward {
            caller.publish(
                state,
                DOMAIN_FORWARD_DELETED,
                &group[0].forward_id,
                &event_data(group),
            );
        }
        Ok(())
    }
    .await;
    if let Err(error) = result {
        tracing::error!(%error, domain_id, "[domain-forwards] a removed domain's forwards stayed");
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn host_names() {
        for good in [
            "old.nl",
            "shop.old.co.uk",
            "a-b.old.nl",
            "xn--mnchen-3ya.de",
        ] {
            assert!(is_host_name(good), "{good}");
        }
        for bad in [
            "old",
            "-a.old.nl",
            "a..nl",
            "Old.nl",
            "a_b.old.nl",
            "*.old.nl",
        ] {
            assert!(!is_host_name(bad), "{bad}");
        }
    }

    #[test]
    fn a_status_change_is_told_once() {
        assert_eq!(
            change_event("pending", "active"),
            Some(DOMAIN_FORWARD_VERIFIED)
        );
        assert_eq!(
            change_event("pending", "failed"),
            Some(DOMAIN_FORWARD_FAILED)
        );
        assert_eq!(change_event("active", "active"), None);
        assert_eq!(change_event("failed", "pending"), None);
    }
}
