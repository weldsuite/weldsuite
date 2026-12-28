//! `/api/ad-accounts`: the ad accounts the connections hold, the ones people
//! add by hand, and which of them campaigns are created on.
//!
//! An account needs a connection. One added by hand hangs under its
//! platform's local connection: a row without a platform user or tokens.

use axum::body::Bytes;
use axum::extract::{Path, RawQuery, State};
use axum::response::{IntoResponse, Response};
use http::HeaderMap;
use sea_orm::sea_query::Expr;
use sea_orm::{
    ActiveEnum, ColumnTrait, DbErr, EntityTrait, QueryFilter, QueryOrder, Set, TransactionTrait,
};
use serde_json::{Value, json};
use weldsuite_catalogs::entity_events::{
    AD_ACCOUNT_CREATED, AD_ACCOUNT_DELETED, AD_ACCOUNT_UPDATED, AD_PLATFORM_CONNECTION_CREATED,
};
use weldsuite_db::{orm, utc_now};
use weldsuite_kit::validation::{Presence, Text, query_values};
use weldsuite_kit::{ApiError, Created, Data, NoContent, generate_id};
use weldsuite_schema::tenant::enums::{AdPlatform, AdPlatformConnectionStatus};
use weldsuite_schema::tenant::{ad_accounts, ad_campaigns, ad_platform_connections};

use crate::{AdsState, Caller, internal, json_error, query_param, validate};

/// `GET /api/ad-accounts[?connectionId=]`: the live accounts.
pub(crate) async fn list(caller: Caller, RawQuery(query): RawQuery) -> Response {
    let query = query_values(query.as_deref());
    let connection_id = query_param(&query, "connectionId").filter(|id| !id.is_empty());
    match live_accounts(&caller, connection_id).await {
        Ok(found) => Data(found).into_response(),
        Err(error) => internal(&error, "Failed to list ad accounts"),
    }
}

/// The live accounts, of one connection when it is given.
async fn live_accounts(
    caller: &Caller,
    connection_id: Option<String>,
) -> Result<Vec<Value>, DbErr> {
    let mut find = ad_accounts::Entity::find().filter(ad_accounts::Column::DeletedAt.is_null());
    if let Some(connection_id) = connection_id {
        find = find.filter(ad_accounts::Column::ConnectionId.eq(connection_id));
    }
    find.all(&orm(&caller.db))
        .await?
        .into_iter()
        .map(|account| serde_json::to_value(account).map_err(json_error))
        .collect()
}

/// The account `id`; `live_only` skips a deleted one.
async fn account_row(caller: &Caller, id: &str, live_only: bool) -> Result<Option<Value>, DbErr> {
    let mut find = ad_accounts::Entity::find().filter(ad_accounts::Column::Id.eq(id));
    if live_only {
        find = find.filter(ad_accounts::Column::DeletedAt.is_null());
    }
    find.one(&orm(&caller.db))
        .await?
        .map(|account| serde_json::to_value(account).map_err(json_error))
        .transpose()
}

/// Whether the connection `id` is live.
async fn live_connection(caller: &Caller, id: &str) -> Result<bool, DbErr> {
    let found = ad_platform_connections::Entity::find()
        .filter(ad_platform_connections::Column::Id.eq(id))
        .filter(ad_platform_connections::Column::DeletedAt.is_null())
        .one(&orm(&caller.db))
        .await?;
    Ok(found.is_some())
}

/// `PATCH /api/ad-accounts/:id { isSelected }`: (un)select the account
/// campaigns are created on.
pub(crate) async fn update(
    State(state): State<AdsState>,
    caller: Caller,
    Path(id): Path<String>,
    headers: HeaderMap,
    body: Bytes,
) -> Response {
    let is_selected = match validate(&headers, &body, |issues, fields| {
        issues.boolean(fields, "isSelected", Presence::Required)
    }) {
        Ok(field) => field.into_option().unwrap_or_default(),
        Err(response) => return *response,
    };
    let account = match account_row(&caller, &id, true).await {
        Ok(Some(account)) => account,
        Ok(None) => return ApiError::not_found("Ad account", Some(&id)).into_response(),
        Err(error) => return internal(&error, "Internal server error"),
    };
    let connection_id = account["connectionId"]
        .as_str()
        .unwrap_or_default()
        .to_owned();
    match live_connection(&caller, &connection_id).await {
        Ok(true) => {}
        Ok(false) => {
            return ApiError::not_found("Ad connection", Some(&connection_id)).into_response();
        }
        Err(error) => return internal(&error, "Internal server error"),
    }
    let selected = ad_accounts::Entity::update_many()
        .col_expr(ad_accounts::Column::IsSelected, Expr::value(is_selected))
        .col_expr(ad_accounts::Column::UpdatedAt, Expr::value(utc_now()))
        .filter(ad_accounts::Column::Id.eq(&id))
        .exec(&orm(&caller.db))
        .await;
    if let Err(error) = selected {
        return internal(&error, "Failed to update ad account");
    }
    match account_row(&caller, &id, false).await {
        Ok(updated) => {
            let updated = updated.unwrap_or(Value::Null);
            caller.publish(&state, AD_ACCOUNT_UPDATED, &id, &updated);
            Data(updated).into_response()
        }
        Err(error) => internal(&error, "Failed to update ad account"),
    }
}

const PLATFORMS: [&str; 2] = ["facebook", "google"];

/// What an account added by hand is made of.
struct NewAccount {
    platform: AdPlatform,
    name: String,
    currency: String,
}

/// An ISO 4217 code: three capitals.
fn is_currency_code(text: &str) -> bool {
    text.len() == 3 && text.bytes().all(|b| b.is_ascii_uppercase())
}

fn new_account(headers: &HeaderMap, body: &Bytes) -> Result<NewAccount, Box<Response>> {
    validate(headers, body, |issues, fields| {
        let platform = issues
            .choice(fields, "platform", Presence::Required, &PLATFORMS)
            .into_option();
        let name = issues
            .text_with(
                fields,
                "name",
                Presence::Required,
                Text::trimmed(Some(1), Some(255)),
            )
            .into_option();
        let currency = issues
            .text(fields, "currency", Presence::Required, None, None)
            .into_option();
        if currency
            .as_deref()
            .is_some_and(|code| !is_currency_code(code))
        {
            issues.custom("currency", "Enter a three-letter currency code");
        }
        NewAccount {
            platform: platform
                .and_then(|platform| AdPlatform::try_from_value(&platform).ok())
                .unwrap_or(AdPlatform::Facebook),
            name: name.unwrap_or_default(),
            currency: currency.unwrap_or_default(),
        }
    })
}

/// `POST /api/ad-accounts { platform, name, currency }`: an account kept in
/// WeldSuite only, ready for campaigns.
pub(crate) async fn create(
    State(state): State<AdsState>,
    caller: Caller,
    headers: HeaderMap,
    body: Bytes,
) -> Response {
    let input = match new_account(&headers, &body) {
        Ok(input) => input,
        Err(response) => return *response,
    };
    match add_account(&caller, input).await {
        Ok((new_connection, account)) => {
            if let Some(connection) = new_connection {
                let id = connection["id"].as_str().unwrap_or_default().to_owned();
                caller.publish(&state, AD_PLATFORM_CONNECTION_CREATED, &id, &connection);
            }
            let id = account["id"].as_str().unwrap_or_default().to_owned();
            caller.publish(&state, AD_ACCOUNT_CREATED, &id, &account);
            Created(account).into_response()
        }
        Err(error) => internal(&error, "Failed to add ad account"),
    }
}

/// The account's row, and its connection's when this made it.
async fn add_account(caller: &Caller, input: NewAccount) -> Result<(Option<Value>, Value), DbErr> {
    let tx = orm(&caller.db).begin().await?;
    let now = utc_now();
    let local = ad_platform_connections::Entity::find()
        .filter(ad_platform_connections::Column::Platform.eq(input.platform))
        .filter(ad_platform_connections::Column::DeletedAt.is_null())
        .filter(ad_platform_connections::Column::MetaUserId.is_null())
        .filter(ad_platform_connections::Column::OauthTokens.is_null())
        .order_by_asc(ad_platform_connections::Column::CreatedAt)
        .one(&tx)
        .await?;
    let (connection_id, new_connection) = if let Some(connection) = local {
        (connection.id, None)
    } else {
        let connection =
            ad_platform_connections::Entity::insert(ad_platform_connections::ActiveModel {
                id: Set(generate_id("adc")),
                platform: Set(input.platform),
                status: Set(AdPlatformConnectionStatus::Active),
                created_at: Set(now),
                updated_at: Set(now),
                ..Default::default()
            })
            .exec_with_returning(&tx)
            .await?;
        let id = connection.id.clone();
        let event = json!({ "id": id, "platform": connection.platform });
        (id, Some(event))
    };
    let id = generate_id("ada");
    let account = ad_accounts::Entity::insert(ad_accounts::ActiveModel {
        id: Set(id.clone()),
        connection_id: Set(connection_id),
        // Unique per connection; the platform doesn't know this account.
        platform_account_id: Set(id),
        name: Set(input.name),
        currency: Set(Some(input.currency)),
        is_selected: Set(true),
        created_at: Set(now),
        updated_at: Set(now),
        ..Default::default()
    })
    .exec_with_returning(&tx)
    .await?;
    tx.commit().await?;
    Ok((
        new_connection,
        serde_json::to_value(account).map_err(json_error)?,
    ))
}

/// `DELETE /api/ad-accounts/:id`: the account and its campaigns go (soft).
pub(crate) async fn remove(
    State(state): State<AdsState>,
    caller: Caller,
    Path(id): Path<String>,
) -> Response {
    let account = match account_row(&caller, &id, true).await {
        Ok(Some(account)) => account,
        Ok(None) => return ApiError::not_found("Ad account", Some(&id)).into_response(),
        Err(error) => return internal(&error, "Internal server error"),
    };
    if let Err(error) = delete_account(&caller, &id).await {
        return internal(&error, "Failed to remove ad account");
    }
    caller.publish(
        &state,
        AD_ACCOUNT_DELETED,
        &id,
        &json!({ "id": id, "name": account["name"] }),
    );
    NoContent.into_response()
}

async fn delete_account(caller: &Caller, id: &str) -> Result<(), DbErr> {
    let tx = orm(&caller.db).begin().await?;
    let now = utc_now();
    ad_campaigns::Entity::update_many()
        .col_expr(ad_campaigns::Column::DeletedAt, Expr::value(now))
        .col_expr(ad_campaigns::Column::UpdatedAt, Expr::value(now))
        .filter(ad_campaigns::Column::AdAccountId.eq(id))
        .filter(ad_campaigns::Column::DeletedAt.is_null())
        .exec(&tx)
        .await?;
    ad_accounts::Entity::update_many()
        .col_expr(ad_accounts::Column::DeletedAt, Expr::value(now))
        .col_expr(ad_accounts::Column::UpdatedAt, Expr::value(now))
        .col_expr(ad_accounts::Column::IsSelected, Expr::value(false))
        .filter(ad_accounts::Column::Id.eq(id))
        .exec(&tx)
        .await?;
    tx.commit().await
}
