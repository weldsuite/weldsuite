//! /domains: the workspace's sender domains for the `marketing` pool.
//!
//! The domains are WeldMail's (`mail_domains`): they are added and verified
//! there (`/api/mail-domains`, which proves ownership first), so a domain
//! verified in WeldMail counts here and the other way round (ADR BOUND-003).
//! `GET /domains` lists them with what WeldBound needs, and
//! `POST /domains/:id/enable` registers a verified domain with the MTA for
//! the `marketing` pool (`MtaDomainApi::ensure_domain_for_pool`): the MTA keeps
//! one DKIM key per domain and adds the pool to it.

use std::sync::{Arc, OnceLock};
use std::time::Duration;

use axum::Router;
use axum::extract::{Path, State};
use axum::response::{IntoResponse, Response};
use axum::routing::{get, post};
use http::StatusCode;
use sea_orm::sea_query::Expr;
use sea_orm::{ColumnTrait, EntityTrait, QueryFilter, QueryOrder};
use serde_json::{Map, Value, json};
use time::OffsetDateTime;
use weldsuite_bound_domain::checks::{MARKETING_METADATA_KEY, marketing_ready};
use weldsuite_catalogs::entity_events::MAIL_DOMAIN_UPDATED;
use weldsuite_catalogs::permission_keys as perm;
use weldsuite_db::{orm, utc_timestamp};
use weldsuite_kit::{ApiError, Data};
use weldsuite_mail_domain::domains::DomainError;
use weldsuite_mail_domain::mta_domains::{MARKETING_POOL, MtaDomainApi};
use weldsuite_permissions::{PermissionGate, PermissionQueries};
use weldsuite_ports::OutboundHttp;
use weldsuite_schema::tenant::enums::MailDomainDnsStatus;
use weldsuite_schema::tenant::mail_domains;

use crate::{BoundState, Caller, Refusal, answer};

pub(crate) fn routes<Q>(gate: &Arc<PermissionGate<Q>>) -> Router<BoundState>
where
    Q: PermissionQueries + 'static,
{
    Router::new()
        .route(
            "/domains",
            get(list).route_layer(gate.require([perm::BOUND_SETTINGS_READ])),
        )
        .route(
            "/domains/{id}/enable",
            post(enable).route_layer(gate.require([perm::BOUND_SETTINGS_UPDATE])),
        )
}

/// A domain as the settings screen shows it.
fn domain_json(row: &mail_domains::Model) -> Value {
    json!({
        "id": row.id,
        "domain": row.domain_name,
        "verified": row.dns_status == Some(MailDomainDnsStatus::Verified),
        "dkimVerified": row.dkim_verified == Some(true),
        "dmarc": row.dmarc_verified == Some(true),
        "marketingReady": marketing_ready(row),
        "records": row.dns_records.clone().unwrap_or_else(|| json!([])),
    })
}

async fn list(State(_state): State<BoundState>, caller: Caller) -> Response {
    answer(list_domains(&caller).await)
}

async fn list_domains(caller: &Caller) -> Result<Response, Refusal> {
    let rows = mail_domains::Entity::find()
        .filter(mail_domains::Column::DeletedAt.is_null())
        .order_by_asc(mail_domains::Column::DomainName)
        .all(&orm(&caller.db))
        .await?;
    Ok(Data(rows.iter().map(domain_json).collect::<Vec<_>>()).into_response())
}

/// The outbound client for the MTA's domain API, built once.
fn http() -> Option<OutboundHttp> {
    static HTTP: OnceLock<Option<OutboundHttp>> = OnceLock::new();
    HTTP.get_or_init(|| {
        weldsuite_adapters_oss::ReqwestOutbound::new(Duration::from_secs(15))
            .inspect_err(
                |error| tracing::error!(%error, "the MTA domain client could not be built"),
            )
            .ok()
            .map(|client| OutboundHttp(Arc::new(client)))
    })
    .clone()
}

/// The MTA's domain API from `MTA_API_URL` and `MTA_API_SECRET`.
fn mta_api() -> Option<MtaDomainApi> {
    let env = |name: &str| {
        std::env::var(name)
            .ok()
            .map(|value| value.trim().to_owned())
            .filter(|value| !value.is_empty())
    };
    let (url, secret) = (env("MTA_API_URL")?, env("MTA_API_SECRET")?);
    Some(MtaDomainApi::new(http()?, &url, secret))
}

async fn enable(
    State(state): State<BoundState>,
    caller: Caller,
    Path(id): Path<String>,
) -> Response {
    answer(enable_domain(&state, &caller, &id).await)
}

async fn enable_domain(state: &BoundState, caller: &Caller, id: &str) -> Result<Response, Refusal> {
    caller.writable()?;
    let conn = orm(&caller.db);
    let row = mail_domains::Entity::find_by_id(id.to_owned())
        .filter(mail_domains::Column::DeletedAt.is_null())
        .one(&conn)
        .await?
        .ok_or_else(|| Refusal::not_found("Domain", id))?;
    if row.dns_status != Some(MailDomainDnsStatus::Verified) || row.dkim_verified != Some(true) {
        return Err(ApiError::conflict(
            "Verify the domain's DNS records in WeldMail before enabling it for campaigns",
        )
        .into());
    }
    let Some(api) = mta_api() else {
        return Err(ApiError::unavailable("Sending is not set up on this installation").into());
    };
    let key = api
        .ensure_domain_for_pool(&row.domain_name, MARKETING_POOL)
        .await
        .map_err(|error| match error {
            DomainError::NotConfigured(message) => ApiError::unavailable(message),
            DomainError::Provider(message) => {
                tracing::warn!(%message, domain = row.domain_name, "[bound] enabling a domain failed");
                ApiError::new(
                    StatusCode::BAD_GATEWAY,
                    "DOMAIN_ENABLE_FAILED",
                    "The domain could not be enabled for campaigns",
                )
            }
        })?;
    let now = OffsetDateTime::now_utc();
    let mut metadata = row
        .metadata
        .as_ref()
        .and_then(Value::as_object)
        .cloned()
        .unwrap_or_else(Map::new);
    metadata.insert(
        MARKETING_METADATA_KEY.to_owned(),
        json!({ "enabledAt": weldsuite_events::iso_timestamp(now), "selector": key.selector }),
    );
    mail_domains::Entity::update_many()
        .col_expr(
            mail_domains::Column::Metadata,
            Expr::value(Value::Object(metadata.clone())),
        )
        .col_expr(
            mail_domains::Column::UpdatedAt,
            Expr::value(utc_timestamp(now)),
        )
        .filter(mail_domains::Column::Id.eq(id))
        .exec(&conn)
        .await?;
    let updated = mail_domains::Model {
        metadata: Some(Value::Object(metadata)),
        ..row
    };
    caller.publish(
        state,
        MAIL_DOMAIN_UPDATED,
        &updated.id,
        &json!({ "id": updated.id, "domainName": updated.domain_name, "marketingReady": marketing_ready(&updated) }),
    );
    Ok(Data(domain_json(&updated)).into_response())
}
