//! `GET /done` and `POST /done/{id}/undo`: what was done without asking (and
//! the answers that can be taken back).

use std::sync::Arc;

use axum::Router;
use axum::extract::{Path, RawQuery, State};
use axum::response::{IntoResponse, Response};
use axum::routing::{get, post};
use sea_orm::sea_query::Expr;
use sea_orm::{ColumnTrait, EntityTrait, QueryFilter};
use serde_json::{Value, json};
use time::OffsetDateTime;
use weldsuite_catalogs::entity_events::{COMMERCE_COMPANY_SETTINGS_UPDATED, DISCOUNT_UPDATED};
use weldsuite_catalogs::permission_keys::{COMPANIES_UPDATE, DISCOUNTS_UPDATE, ORDERS_READ};
use weldsuite_commerce_domain::{accounts, money};
use weldsuite_core_domain::app_assistant::{self, TakeBack};
use weldsuite_db::{OrmConn, PgPool, orm};
use weldsuite_kit::{ApiError, Data};
use weldsuite_permissions::{PermissionGate, PermissionQueries};
use weldsuite_schema::tenant::discounts;

use super::{APP, time_zone};
use crate::wire::refuse;
use crate::{Caller, CommerceState, Refusal, now};

const LIMIT: u64 = 25;
const MAX_LIMIT: u64 = 100;

pub(crate) fn routes<Q>(gate: &Arc<PermissionGate<Q>>) -> Router<CommerceState>
where
    Q: PermissionQueries + 'static,
{
    Router::new()
        .route("/done", get(list).route_layer(gate.require([ORDERS_READ])))
        .route("/done/{id}/undo", post(undo).route_layer(gate.resolve()))
}

/// Yesterday at midnight in the workspace's time zone.
pub(crate) async fn since_yesterday(db: &PgPool) -> Result<OffsetDateTime, sqlx::Error> {
    let zone = time_zone(db)
        .await
        .map_err(|error| sqlx::Error::Protocol(error.to_string()))?;
    #[allow(
        clippy::disallowed_methods,
        reason = "a day boundary in a named time zone, which the query builder cannot express"
    )]
    sqlx::query_scalar(
        "select (date_trunc('day', now() at time zone $1) - interval '1 day') at time zone $1",
    )
    .bind(zone)
    .fetch_one(db)
    .await
}

/// The newest `limit` things done, and how many since yesterday.
pub(crate) async fn page(
    db: &PgPool,
    before: Option<&str>,
    limit: u64,
) -> Result<(Vec<Value>, bool, i64), Refusal> {
    let since = since_yesterday(db).await?;
    let conn = orm(db);
    let mut items = app_assistant::done(&conn, APP, before, limit + 1)
        .await?
        .ok_or_else(|| super::invalid("before", "before is not a row of this list"))?;
    let more = items.len() as u64 > limit;
    items.truncate(usize::try_from(limit).unwrap_or(usize::MAX));
    let count = app_assistant::done_since(&conn, APP, since).await?;
    Ok((items, more, count))
}

async fn list(caller: Caller, RawQuery(query): RawQuery) -> Response {
    const FAILED: &str = "Failed to fetch what was done";
    let fields = weldsuite_kit::validation::query_values(query.as_deref());
    let text = |key: &str| fields.get(key).and_then(Value::as_str);
    let limit = text("limit")
        .and_then(|l| l.parse().ok())
        .unwrap_or(LIMIT)
        .clamp(1, MAX_LIMIT);
    match page(&caller.db, text("before"), limit).await {
        Ok((items, more, count)) => {
            Data(json!({ "items": items, "hasMore": more, "sinceYesterday": count }))
                .into_response()
        }
        Err(refusal) => refusal.respond(FAILED),
    }
}

/// It can't be taken back, or it already was.
fn closed() -> Refusal {
    ApiError::conflict("This can't be undone anymore").into()
}

async fn undo(
    State(state): State<CommerceState>,
    caller: Caller,
    Path(id): Path<String>,
) -> Response {
    const FAILED: &str = "Failed to undo";
    let result = async {
        let mut tx = caller.db.begin().await?;
        let taken = {
            let conn = OrmConn::new(&mut tx);
            app_assistant::take_back(&conn, APP, &id, &caller.user_id).await?
        };
        let taken = match taken {
            TakeBack::Open(taken) => taken,
            TakeBack::Closed => return Err(closed()),
            TakeBack::Unknown => return Err(Refusal::not_found("Activity", &id)),
        };
        let entity = taken.entity_id.clone().unwrap_or_default();
        match taken.what.as_str() {
            "raised_limit" => {
                require(&caller, COMPANIES_UPDATE)?;
                let company = taken.data["companyId"].as_str().unwrap_or_default();
                let from = taken.data["from"].as_str().and_then(money::parse);
                let currency = taken.data["currency"].as_str().unwrap_or_default();
                accounts::set_company_settings(
                    &mut tx,
                    company,
                    from.map(|amount| (amount, currency.to_owned())),
                )
                .await
                .map_err(refuse)?;
            }
            "started_offer" => {
                require(&caller, DISCOUNTS_UPDATE)?;
                let conn = OrmConn::new(&mut tx);
                discounts::Entity::update_many()
                    .col_expr(discounts::Column::Status, Expr::value("archived"))
                    .col_expr(
                        discounts::Column::UpdatedAt,
                        Expr::value(weldsuite_db::utc_now()),
                    )
                    .filter(discounts::Column::Id.eq(entity.as_str()))
                    .exec(&conn)
                    .await?;
            }
            _ => return Err(closed()),
        }
        tx.commit().await?;
        Ok::<_, Refusal>((taken.what, entity))
    }
    .await;
    match result {
        Ok((what, entity)) => {
            if what == "started_offer" {
                caller.publish(
                    &state,
                    DISCOUNT_UPDATED,
                    &entity,
                    &json!({ "id": entity, "status": "archived", "updatedAt": now() }),
                );
            } else {
                caller.publish(
                    &state,
                    COMMERCE_COMPANY_SETTINGS_UPDATED,
                    &entity,
                    &json!({ "companyId": entity }),
                );
            }
            Data(json!({ "id": id })).into_response()
        }
        Err(refusal) => refusal.respond(FAILED),
    }
}

pub(crate) fn require(caller: &Caller, key: &str) -> Result<(), Refusal> {
    if caller.permissions.has_any(&[key]) {
        Ok(())
    } else {
        Err(Refusal::from(ApiError::forbidden()))
    }
}
