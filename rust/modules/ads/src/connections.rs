//! `/api/ad-connections`: the workspace's ad platform connections, and
//! disconnecting one.

use axum::extract::{Path, State};
use axum::response::{IntoResponse, Response};
use sea_orm::sea_query::Expr;
use sea_orm::{ColumnTrait, DbErr, EntityTrait, QueryFilter, QueryOrder, QuerySelect};
use serde_json::{Value, json};
use weldsuite_catalogs::entity_events::AD_PLATFORM_CONNECTION_DELETED;
use weldsuite_db::{orm, utc_now};
use weldsuite_kit::{ApiError, Data, NoContent};
use weldsuite_schema::tenant::ad_platform_connections as connections;
use weldsuite_schema::tenant::enums::AdPlatformConnectionStatus;
use weldsuite_schema::tenant::{ad_accounts, ad_campaigns};

use crate::{AdsState, Caller, internal, json_error};

/// `GET /api/ad-connections`: the live connections, newest first, without
/// their tokens.
pub(crate) async fn list(caller: Caller) -> Response {
    match live_connections(&caller).await {
        Ok(found) => Data(found).into_response(),
        Err(error) => internal(&error, "Failed to list ad connections"),
    }
}

/// The live connections, newest first, as Drizzle returns the rows, without
/// their tokens.
async fn live_connections(caller: &Caller) -> Result<Vec<Value>, DbErr> {
    connections::Entity::find()
        .filter(connections::Column::DeletedAt.is_null())
        .order_by_desc(connections::Column::CreatedAt)
        .all(&orm(&caller.db))
        .await?
        .into_iter()
        .map(|connection| {
            serde_json::to_value(connection)
                .map(without_tokens)
                .map_err(json_error)
        })
        .collect()
}

/// A connection row without its `oauthTokens`.
fn without_tokens(mut row: Value) -> Value {
    if let Value::Object(fields) = &mut row {
        fields.remove("oauthTokens");
    }
    row
}

/// The live connection `id`, as Drizzle returns the row.
async fn live_connection(caller: &Caller, id: &str) -> Result<Option<Value>, DbErr> {
    connections::Entity::find()
        .filter(connections::Column::Id.eq(id))
        .filter(connections::Column::DeletedAt.is_null())
        .one(&orm(&caller.db))
        .await?
        .map(|connection| serde_json::to_value(connection).map_err(json_error))
        .transpose()
}

/// `DELETE /api/ad-connections/:id`: the connection, its accounts and
/// campaigns go (soft).
pub(crate) async fn remove(
    State(state): State<AdsState>,
    caller: Caller,
    Path(id): Path<String>,
) -> Response {
    let connection = match live_connection(&caller, &id).await {
        Ok(Some(connection)) => connection,
        Ok(None) => return ApiError::not_found("Ad connection", Some(&id)).into_response(),
        Err(error) => return internal(&error, "Internal server error"),
    };
    if let Err(error) = disconnect(&caller, &id).await {
        return internal(&error, "Internal server error");
    }
    caller.publish(
        &state,
        AD_PLATFORM_CONNECTION_DELETED,
        &id,
        &json!({ "id": id, "platform": connection["platform"] }),
    );
    NoContent.into_response()
}

/// The connection's campaigns and accounts deleted (soft) and its accounts
/// unselected, then the connection itself deleted (soft).
async fn disconnect(caller: &Caller, id: &str) -> Result<(), DbErr> {
    let db = orm(&caller.db);
    let account_ids: Vec<String> = ad_accounts::Entity::find()
        .select_only()
        .column(ad_accounts::Column::Id)
        .filter(ad_accounts::Column::ConnectionId.eq(id))
        .filter(ad_accounts::Column::DeletedAt.is_null())
        .into_tuple()
        .all(&db)
        .await?;
    let now = utc_now();
    if !account_ids.is_empty() {
        ad_campaigns::Entity::update_many()
            .col_expr(ad_campaigns::Column::DeletedAt, Expr::value(now))
            .col_expr(ad_campaigns::Column::UpdatedAt, Expr::value(now))
            .filter(ad_campaigns::Column::AdAccountId.is_in(account_ids))
            .filter(ad_campaigns::Column::DeletedAt.is_null())
            .exec(&db)
            .await?;
    }
    ad_accounts::Entity::update_many()
        .col_expr(ad_accounts::Column::DeletedAt, Expr::value(now))
        .col_expr(ad_accounts::Column::UpdatedAt, Expr::value(now))
        .col_expr(ad_accounts::Column::IsSelected, Expr::value(false))
        .filter(ad_accounts::Column::ConnectionId.eq(id))
        .filter(ad_accounts::Column::DeletedAt.is_null())
        .exec(&db)
        .await?;
    connections::Entity::update_many()
        .col_expr(connections::Column::DeletedAt, Expr::val(now))
        .col_expr(connections::Column::UpdatedAt, Expr::val(now))
        .col_expr(
            connections::Column::Status,
            connections::Column::Status.save_as(Expr::val(AdPlatformConnectionStatus::Error)),
        )
        .filter(connections::Column::Id.eq(id))
        .exec(&db)
        .await?;
    Ok(())
}
