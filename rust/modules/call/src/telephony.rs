//! `/api/telephony`: the workspace's numbers (display name, default,
//! removal) and the price list.
//!
//! Buying a number is DIDWW's (ADR CALL-012): searching, the registration
//! (identities, addresses, documents) and the order are `didww_search`,
//! `didww_registration` and `didww_buy`. Removing a number bought there ends
//! it at DIDWW (`didww_buy::release`).

use axum::body::Bytes;
use axum::extract::{Path, State};
use axum::response::{IntoResponse, Response};
use http::HeaderMap;
use sea_orm::prelude::BigDecimal;
use sea_orm::sea_query::{Expr, Func};
use sea_orm::{ActiveValue::Set, ColumnTrait, DbErr, EntityTrait, QueryFilter, QuerySelect};
use serde_json::{Map, Value, json};
use weldsuite_catalogs::entity_events::{VOIP_PHONE_NUMBER_DELETED, VOIP_PHONE_NUMBER_UPDATED};
use weldsuite_db::{orm, utc_now};
use weldsuite_kit::validation::{Presence, Text};
use weldsuite_kit::{ApiError, Data};
use weldsuite_schema::master::telephony_service_rates as rates;
use weldsuite_schema::tenant::{voip_phone_numbers as voip_numbers, workspace_members};

use crate::didww_buy;
use crate::didww_support::{self, PROVIDER};
use crate::numbers;
use crate::registry;
use crate::{CallState, Caller, internal, js, validate};

/// `GET /api/telephony/configured`: numbers can be bought here (through
/// DIDWW, ADR CALL-010).
pub(crate) async fn configured(State(state): State<CallState>, _caller: Caller) -> Response {
    Data(json!({ "configured": state.didww.is_some() })).into_response()
}

/// A live number: `(phoneNumber, status, countryCode, numberType, provider)`.
type LiveNumber = (String, String, String, Option<String>, String);

async fn live_number(caller: &Caller, id: &str) -> Result<Option<LiveNumber>, DbErr> {
    voip_numbers::Entity::find()
        .select_only()
        .columns([
            voip_numbers::Column::PhoneNumber,
            voip_numbers::Column::Status,
            voip_numbers::Column::CountryCode,
            voip_numbers::Column::NumberType,
            voip_numbers::Column::Provider,
        ])
        .filter(voip_numbers::Column::Id.eq(id))
        .filter(voip_numbers::Column::DeletedAt.is_null())
        .into_tuple()
        .one(&orm(&caller.db))
        .await
}

/// `update voip_phone_numbers set … where id = $1`: the columns of `set`
/// on the one number.
async fn update_number_row(
    caller: &Caller,
    id: &str,
    set: voip_numbers::ActiveModel,
) -> Result<(), DbErr> {
    voip_numbers::Entity::update_many()
        .set(set)
        .filter(voip_numbers::Column::Id.eq(id))
        .exec(&orm(&caller.db))
        .await?;
    Ok(())
}

/// Whether `user_id` can be given a number: an active member of the
/// workspace, not a guest (the members a phone rings).
async fn is_active_member(caller: &Caller, user_id: &str) -> Result<bool, DbErr> {
    let upper = |column: workspace_members::Column| Expr::from(Func::upper(Expr::col(column)));
    let found: Option<String> = workspace_members::Entity::find()
        .select_only()
        .column(workspace_members::Column::UserId)
        .filter(workspace_members::Column::UserId.eq(user_id))
        .filter(workspace_members::Column::DeletedAt.is_null())
        .filter(sea_orm::ExprTrait::eq(
            upper(workspace_members::Column::Status),
            "ACTIVE",
        ))
        .filter(sea_orm::ExprTrait::eq(
            upper(workspace_members::Column::MemberType),
            "INTERNAL",
        ))
        .limit(1)
        .into_tuple()
        .one(&orm(&caller.db))
        .await?;
    Ok(found.is_some())
}

/// `PUT /api/telephony/phone-numbers/:id { displayName?, isDefault?,
/// enableRecording?, assignedUserId? }`. Recording is asked for here; a call
/// is recorded only where the install records calls
/// (`call_recordings::can_record`). `assignedUserId` is the member an inbound
/// call rings when the number has no `WeldDesk` route (`inbound_flow`); null
/// or empty assigns it to nobody.
pub(crate) async fn update_number(
    State(state): State<CallState>,
    caller: Caller,
    Path(id): Path<String>,
    headers: HeaderMap,
    body: Bytes,
) -> Response {
    let (display_name, is_default, enable_recording, assigned_user) =
        match validate(&headers, &body, |issues, fields| {
            (
                issues.text_with(fields, "displayName", Presence::Nullish, Text::default()),
                issues
                    .boolean(fields, "isDefault", Presence::Optional)
                    .into_option(),
                issues
                    .boolean(fields, "enableRecording", Presence::Optional)
                    .into_option(),
                issues.text_with(fields, "assignedUserId", Presence::Nullish, Text::default()),
            )
        }) {
            Ok(data) => data,
            Err(response) => return *response,
        };
    let result = async {
        let Some((phone, status, _, _, _)) = live_number(&caller, &id).await? else {
            return Ok(ApiError::not_found("Phone number", Some(&id)).into_response());
        };
        let assignee = assigned_user
            .as_set()
            .map(String::as_str)
            .filter(|user| !user.is_empty());
        if let Some(user) = assignee
            && !is_active_member(&caller, user).await?
        {
            return Ok(
                ApiError::bad_request("User is not an active member of this workspace")
                    .into_response(),
            );
        }
        let mut set = voip_numbers::ActiveModel {
            updated_at: Set(utc_now()),
            ..Default::default()
        };
        if !display_name.is_absent() {
            set.display_name = Set(display_name.as_set().cloned());
        }
        if let Some(is_default) = is_default {
            set.is_default = Set(Some(is_default));
        }
        if let Some(enable_recording) = enable_recording {
            set.enable_recording = Set(Some(enable_recording));
        }
        if !assigned_user.is_absent() {
            set.assigned_user_id = Set(assignee.map(str::to_owned));
            set.assigned_at = Set(assignee.map(|_| utc_now()));
        }
        update_number_row(&caller, &id, set).await?;
        caller.publish(
            &state,
            VOIP_PHONE_NUMBER_UPDATED,
            &id,
            &json!({ "id": id, "phoneNumber": phone, "status": status }),
        );
        Ok::<_, DbErr>(Data(json!({ "success": true })).into_response())
    }
    .await;
    result.unwrap_or_else(|error| internal(&error, "Failed to update phone number"))
}

/// `DELETE /api/telephony/phone-numbers/:id`: a soft delete, and the number
/// leaves the inbound registry.
pub(crate) async fn delete_number(
    State(state): State<CallState>,
    caller: Caller,
    Path(id): Path<String>,
) -> Response {
    let result = async {
        let Some((phone, status, _, _, provider)) = live_number(&caller, &id).await? else {
            return Ok(ApiError::not_found("Phone number", Some(&id)).into_response());
        };
        // A number bought at DIDWW is ended there first (ADR CALL-012); the
        // month paid is not refunded.
        if provider == PROVIDER {
            let Some(model) = didww_support::find_number(&caller.db, &id).await? else {
                return Ok(ApiError::not_found("Phone number", Some(&id)).into_response());
            };
            if let Err(response) = didww_buy::release(&state, &caller, &model).await {
                return Ok(response);
            }
            caller.publish(
                &state,
                VOIP_PHONE_NUMBER_DELETED,
                &id,
                &json!({ "id": id, "phoneNumber": phone, "status": "released" }),
            );
            return Ok(Data(json!({ "success": true })).into_response());
        }
        let now = utc_now();
        update_number_row(
            &caller,
            &id,
            voip_numbers::ActiveModel {
                deleted_at: Set(Some(now)),
                updated_at: Set(now),
                ..Default::default()
            },
        )
        .await?;
        let org = caller.org();
        let own = registry::OwnRow {
            phone_number: &phone,
            clerk_org_id: &org,
            voip_phone_number_id: &id,
        };
        if let Err(error) = registry::deactivate(caller.master(&state).as_ref(), own).await {
            tracing::error!(%error, "[Telephony] Failed to deactivate phone registry");
        }
        caller.publish(
            &state,
            VOIP_PHONE_NUMBER_DELETED,
            &id,
            &json!({ "id": id, "phoneNumber": phone, "status": status }),
        );
        Ok::<_, DbErr>(Data(json!({ "success": true })).into_response())
    }
    .await;
    result.unwrap_or_else(|error| internal(&error, "Failed to delete phone number"))
}

/// `POST /api/telephony/phone-numbers/:id/set-default`.
pub(crate) async fn set_default(
    State(state): State<CallState>,
    caller: Caller,
    Path(id): Path<String>,
) -> Response {
    let result = async {
        let Some((phone, status, _, _, _)) = live_number(&caller, &id).await? else {
            return Ok(ApiError::not_found("Phone number", Some(&id)).into_response());
        };
        let now = utc_now();
        voip_numbers::Entity::update_many()
            .col_expr(voip_numbers::Column::IsDefault, Expr::value(false))
            .col_expr(voip_numbers::Column::UpdatedAt, Expr::value(now))
            .filter(voip_numbers::Column::IsDefault.eq(true))
            .filter(voip_numbers::Column::DeletedAt.is_null())
            .filter(voip_numbers::Column::Id.ne(&id))
            .exec(&orm(&caller.db))
            .await?;
        update_number_row(
            &caller,
            &id,
            voip_numbers::ActiveModel {
                is_default: Set(Some(true)),
                updated_at: Set(now),
                ..Default::default()
            },
        )
        .await?;
        caller.publish(
            &state,
            VOIP_PHONE_NUMBER_UPDATED,
            &id,
            &json!({ "id": id, "phoneNumber": phone, "status": status }),
        );
        Ok::<_, DbErr>(Data(json!({ "success": true })).into_response())
    }
    .await;
    result.unwrap_or_else(|error| internal(&error, "Failed to set default phone number"))
}

/// `GET /api/telephony/pricing`: the price list with markup, without the
/// default row.
pub(crate) async fn pricing(State(state): State<CallState>, caller: Caller) -> Response {
    let Some(master) = caller.master(&state) else {
        return internal(&"no master database", "Failed to fetch pricing");
    };
    match numbers::price_list(&master, true).await {
        Ok(rows) => {
            let pricing: Vec<Value> = rows
                .iter()
                .filter(|r| !numbers::is_default_pricing(&r.country_code, &r.number_type))
                .map(|r| {
                    let customer = numbers::apply_markup(&r.monthly_price, Some(&r.markup));
                    let setup = numbers::apply_markup(&r.setup_fee, Some(&r.markup));
                    let number =
                        |text: &str| js::json_number(weldsuite_kit::validation::js_number(text));
                    let mut row = Map::new();
                    row.insert(
                        "countryCode".to_owned(),
                        json!(r.country_code.to_uppercase()),
                    );
                    row.insert(
                        "numberType".to_owned(),
                        json!(numbers::normalize_type(&r.number_type)),
                    );
                    row.insert(
                        "monthlyPrice".to_owned(),
                        number(customer.as_deref().unwrap_or(&r.monthly_price)),
                    );
                    row.insert(
                        "setupFee".to_owned(),
                        number(setup.as_deref().unwrap_or(&r.setup_fee)),
                    );
                    row.insert("currency".to_owned(), json!(r.currency));
                    if let Some(price) = &r.stripe_price_id {
                        row.insert("stripePriceId".to_owned(), json!(price));
                    }
                    Value::Object(row)
                })
                .collect();
            Data(json!({ "pricing": pricing })).into_response()
        }
        Err(error) => internal(&error, "Failed to fetch pricing"),
    }
}

/// `GET /api/telephony/service-rates`: credits per call and transcription
/// minute.
pub(crate) async fn service_rates(State(state): State<CallState>, caller: Caller) -> Response {
    let Some(master) = caller.master(&state) else {
        return internal(&"no master database", "Failed to fetch service rates");
    };
    let found: Result<Vec<(String, BigDecimal)>, DbErr> = rates::Entity::find()
        .select_only()
        .columns([rates::Column::ServiceType, rates::Column::CreditsPerUnit])
        .filter(rates::Column::IsActive.eq(true))
        .into_tuple()
        .all(&orm(&master))
        .await;
    match found {
        Ok(rows) => {
            let rate = |service: &str, fallback: i64| {
                rows.iter().rev().find(|(kind, _)| kind == service).map_or(
                    json!(fallback),
                    |(_, credits)| {
                        // `credits_per_unit::text`: a `numeric(10, 2)` prints
                        // two decimals.
                        let text = credits.with_scale(2).to_plain_string();
                        js::json_number(weldsuite_kit::validation::js_number(&text))
                    },
                )
            };
            Data(json!({
                "rates": {
                    "voipCallMinute": rate("voip_call_minute", 3),
                    "callTranscriptionMinute": rate("call_transcription_minute", 2),
                },
            }))
            .into_response()
        }
        Err(error) => internal(&error, "Failed to fetch service rates"),
    }
}
