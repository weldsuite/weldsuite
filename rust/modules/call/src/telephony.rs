//! `/api/telephony` (`routes/telephony`): the workspace's numbers (display
//! name, default, removal, syncing Telnyx's), a Telnyx order's regulatory
//! requirements, and the price list.
//!
//! Buying a number is DIDWW's now (ADR CALL-012): searching, the
//! registration (identities, addresses, documents) and the order are
//! `didww_search`, `didww_registration` and `didww_buy`. Removing a number
//! bought there ends it at DIDWW (`didww_buy::release`).
//!
//! A number on a customer's own phone system (provider `sip_trunk`,
//! `sip_trunks`) is not Telnyx's to describe: a sync leaves it as it is and
//! it is removed from its phone system, not here (409).

use axum::body::Bytes;
use axum::extract::{Path, State};
use axum::response::{IntoResponse, Response};
use http::HeaderMap;
use sea_orm::prelude::BigDecimal;
use sea_orm::sea_query::{Expr, Func};
use sea_orm::{ActiveValue::Set, ColumnTrait, DbErr, EntityTrait, QueryFilter, QuerySelect};
use serde_json::{Map, Value, json};
use weldsuite_catalogs::entity_events::{
    VOIP_PHONE_NUMBER_CREATED, VOIP_PHONE_NUMBER_DELETED, VOIP_PHONE_NUMBER_UPDATED,
};
use weldsuite_db::{orm, utc_now};
use weldsuite_kit::validation::{Issues, Presence, Text};
use weldsuite_kit::{ApiError, Data};
use weldsuite_schema::master::{phone_number_registry, telephony_service_rates as rates};
use weldsuite_schema::tenant::{
    voip_phone_numbers as voip_numbers, voip_porting_orders, workspace_members,
};

use crate::didww_buy;
use crate::didww_support::{self, PROVIDER};
use crate::numbers;
use crate::registry::{self, Entry};
use crate::sip_trunks::{TRUNK_NUMBER_REFUSAL, TRUNK_PROVIDER};
use crate::{CallState, Caller, internal, js, validate};

const NOT_ACTIVATED: &str = "Phone service is not activated";

/// `GET /api/telephony/configured`: numbers can be bought here, through
/// DIDWW (ADR CALL-010) or Telnyx. Where Telnyx is the only carrier, a
/// workspace on the EU edition that has not switched Telnyx on (ADR OPS-026)
/// reads `configured: false` with `outsideEuOff: true`, so the platform
/// explains why instead of offering numbers every Telnyx route would refuse.
pub(crate) async fn configured(State(state): State<CallState>, caller: Caller) -> Response {
    if state.didww.is_some() {
        return Data(json!({ "configured": true })).into_response();
    }
    let configured = caller.telnyx(&state).configured();
    if configured
        && matches!(
            weldsuite_outside_eu::require(&caller.db, weldsuite_outside_eu::ServiceId::Telnyx)
                .await,
            Err(weldsuite_outside_eu::OutsideEuError::Off(_))
        )
    {
        return Data(json!({ "configured": false, "outsideEuOff": true })).into_response();
    }
    Data(json!({ "configured": configured })).into_response()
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
        // A number on the customer's own phone system is not ours (nor
        // billed): it is removed from that system.
        if provider == TRUNK_PROVIDER {
            return Ok(ApiError::conflict(TRUNK_NUMBER_REFUSAL).into_response());
        }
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
        // The worker asks billing-worker to drop the number's Stripe price
        // here, ignoring any failure; billing is Global-only.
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

/// A number on the Telnyx account (`GET /phone_numbers`).
struct AccountNumber {
    id: Value,
    phone_number: String,
    connection_id: Value,
}

/// `ownedProviderNumbers(env, listed, tenant, clerkOrgId)` with
/// `selectOwnedProviderNumbers` (`services/phone-number-sync.ts`): the Telnyx
/// account is shared by every workspace, so a sync keeps only the numbers
/// this workspace owns (TASK-1044). A number is its own when the master
/// registry assigns it to this workspace, or, with no registry row yet,
/// when its Telnyx `customer_reference` is one of the workspace's own
/// `voip_phone_numbers` ids (a number order) or `voip_porting_orders` ids
/// (a port whose registration failed): both are generated server-side,
/// unlike a row's `providerPhoneNumberId`. `Err` where the worker throws (a
/// listed number without a phone number, which `normalizeE164` can't read).
async fn owned_numbers(
    caller: &Caller,
    master: Option<&weldsuite_db::PgPool>,
    listed: Vec<Value>,
    mut references: Vec<String>,
) -> Result<Vec<Value>, String> {
    let ports: Vec<String> = voip_porting_orders::Entity::find()
        .select_only()
        .column(voip_porting_orders::Column::Id)
        .filter(voip_porting_orders::Column::DeletedAt.is_null())
        .into_tuple()
        .all(&orm(&caller.db))
        .await
        .map_err(|e| e.to_string())?;
    references.extend(ports);
    let normalized: Vec<String> = listed
        .iter()
        .map(|n| n["phone_number"].as_str().map(registry::normalize_e164))
        .collect::<Option<_>>()
        .ok_or("Cannot read properties of undefined (reading 'trim')")?;
    let master = master.ok_or("no master database")?;
    // Never empty: a sync without numbers stops before this.
    let rows: Vec<(String, String)> = phone_number_registry::Entity::find()
        .select_only()
        .columns([
            phone_number_registry::Column::PhoneNumber,
            phone_number_registry::Column::ClerkOrgId,
        ])
        .filter(phone_number_registry::Column::PhoneNumber.is_in(&normalized))
        .into_tuple()
        .all(&orm(master))
        .await
        .map_err(|e| e.to_string())?;
    let org = caller.clerk_org_id.as_deref();
    let owner_of = |phone: &str| {
        let phone = registry::normalize_e164(phone);
        rows.iter()
            .rev()
            .find(|(registered, _)| registry::normalize_e164(registered) == phone)
            .map(|(_, owner)| owner.as_str())
    };
    let owned: Vec<Value> = listed
        .into_iter()
        .filter(|number| {
            let Some(phone) = number["phone_number"].as_str().filter(|p| !p.is_empty()) else {
                return false;
            };
            match owner_of(phone) {
                Some(owner) => Some(owner) == org,
                None => number["customer_reference"]
                    .as_str()
                    .filter(|r| !r.is_empty())
                    .is_some_and(|r| references.iter().any(|known| known == r)),
            }
        })
        .collect();
    let skipped = normalized.len() - owned.len();
    if skipped > 0 {
        tracing::warn!(skipped, org = ?org, "[Telephony] Sync skipped numbers this workspace does not own");
    }
    Ok(owned)
}

/// `POST /api/telephony/phone-numbers/sync`: the account's active numbers
/// this workspace owns into the workspace (and the inbound registry).
#[allow(clippy::too_many_lines)] // the route, step by step
pub(crate) async fn sync(State(state): State<CallState>, caller: Caller) -> Response {
    let telnyx = caller.telnyx(&state);
    if !telnyx.configured() {
        return ApiError::bad_request(NOT_ACTIVATED).into_response();
    }
    let result = async {
        let connection = caller.env("TELNYX_CONNECTION_ID");
        let mut pairs: Vec<(&str, &str)> = vec![("page[size]", "250"), ("filter[status]", "active")];
        if let Some(connection) = connection.as_deref() {
            pairs.push(("filter[connection_id]", connection));
        }
        let response = telnyx
            .request(
                "GET",
                &format!("/phone_numbers?{}", js::search_params(&pairs)),
                None,
            )
            .await
            .map_err(|e| e.to_string())?;
        let numbers: Vec<Value> = response["data"].as_array().cloned().unwrap_or_default();
        if numbers.is_empty() {
            return Ok(json!({ "count": 0 }));
        }
        let existing: Vec<(String, String, Option<String>, String)> = voip_numbers::Entity::find()
            .select_only()
            .columns([
                voip_numbers::Column::Id,
                voip_numbers::Column::PhoneNumber,
                voip_numbers::Column::ProviderPhoneNumberId,
                voip_numbers::Column::Provider,
            ])
            .filter(voip_numbers::Column::DeletedAt.is_null())
            .into_tuple()
            .all(&orm(&caller.db))
            .await
            .map_err(|e| e.to_string())?;
        // A number on a customer's own phone system is not ours to sync:
        // leave it as it is.
        let trunk_numbers: Vec<&str> = existing
            .iter()
            .filter(|(_, _, _, provider)| provider == TRUNK_PROVIDER)
            .map(|(_, phone, _, _)| phone.as_str())
            .collect();
        let master = caller.master(&state);
        let tenant_ids: Vec<String> = existing.iter().map(|(id, _, _, _)| id.clone()).collect();
        let numbers = owned_numbers(&caller, master.as_ref(), numbers, tenant_ids).await?;
        let org = caller.clerk_org_id.clone().unwrap_or_default();
        let mut synced = 0;
        for raw in numbers {
            if raw["phone_number"]
                .as_str()
                .is_some_and(|phone| trunk_numbers.contains(&phone))
            {
                continue;
            }
            let Some(phone) = raw["phone_number"].as_str().map(str::to_owned) else {
                tracing::error!("[Telephony] Failed to sync a number without a phone number");
                continue;
            };
            let number = AccountNumber {
                id: raw["id"].clone(),
                phone_number: phone,
                connection_id: raw["connection_id"].clone(),
            };
            let found = existing.iter().find(|(_, existing_phone, provider_id, _)| {
                provider_id
                    .as_deref()
                    .is_some_and(|p| number.id.as_str() == Some(p))
                    || *existing_phone == number.phone_number
            });
            let text = |value: &Value| match value {
                Value::Null => None,
                Value::String(text) => Some(text.clone()),
                other => Some(other.to_string()),
            };
            let written = async {
                let id = if let Some((id, _, _, _)) = found {
                    // A field Telnyx sent (even `null`) is written; a missing
                    // one keeps the column.
                    let mut set = voip_numbers::ActiveModel {
                        status: Set("active".to_owned()),
                        updated_at: Set(utc_now()),
                        ..Default::default()
                    };
                    if raw.get("id").is_some() {
                        set.provider_phone_number_id = Set(text(&number.id));
                    }
                    if raw.get("connection_id").is_some() {
                        set.provider_connection_id = Set(text(&number.connection_id));
                    }
                    update_number_row(&caller, id, set).await?;
                    id.clone()
                } else {
                    let id = weldsuite_kit::generate_id("vpn");
                    let now = utc_now();
                    let country = if number.phone_number.starts_with("+1") { "US" } else { "INTL" };
                    voip_numbers::Entity::insert(voip_numbers::ActiveModel {
                        id: Set(id.clone()),
                        provider: Set("telnyx".to_owned()),
                        phone_number: Set(number.phone_number.clone()),
                        formatted_number: Set(Some(number.phone_number.clone())),
                        country_code: Set(country.to_owned()),
                        number_type: Set(Some("local".to_owned())),
                        status: Set("active".to_owned()),
                        provider_phone_number_id: Set(text(&number.id)),
                        provider_connection_id: Set(text(&number.connection_id)),
                        is_default: Set(Some(false)),
                        enable_recording: Set(Some(false)),
                        created_at: Set(now),
                        updated_at: Set(now),
                        ..Default::default()
                    })
                    .exec_without_returning(&orm(&caller.db))
                    .await?;
                    caller.publish(
                        &state,
                        VOIP_PHONE_NUMBER_CREATED,
                        &id,
                        &json!({ "id": id, "phoneNumber": number.phone_number, "status": "active" }),
                    );
                    id
                };
                Ok::<_, DbErr>(id)
            }
            .await;
            match written {
                Ok(id) => {
                    if let Err(error) = registry::upsert(
                        master.as_ref(),
                        Entry {
                            phone_number: &number.phone_number,
                            clerk_org_id: &org,
                            voip_phone_number_id: &id,
                            is_active: true,
                        },
                    )
                    .await
                    {
                        tracing::error!(%error, "[Telephony] Failed to register a number");
                    }
                    synced += 1;
                }
                Err(error) => tracing::error!(%error, "[Telephony] Failed to sync a number"),
            }
        }
        Ok::<_, String>(json!({ "count": synced }))
    }
    .await;
    match result {
        Ok(count) => Data(count).into_response(),
        Err(error) => internal(&error, "Failed to refresh phone numbers"),
    }
}

/// `GET /api/telephony/phone-numbers/:id/regulatory-requirements`: what the
/// number's Telnyx order still owes.
pub(crate) async fn order_requirements(
    State(state): State<CallState>,
    caller: Caller,
    Path(id): Path<String>,
) -> Response {
    let telnyx = caller.telnyx(&state);
    if !telnyx.configured() {
        return Data(json!({ "requirementsMet": true, "requirements": [] })).into_response();
    }
    let result = async {
        let Some((phone, status, country, kind, _)) =
            live_number(&caller, &id).await.map_err(|e| e.to_string())?
        else {
            return Ok(ApiError::not_found("Phone number", Some(&id)).into_response());
        };
        let kind = kind
            .filter(|k| !k.is_empty())
            .unwrap_or_else(|| "local".to_owned());
        let pending = numbers::pending_requirements(&telnyx, &id, &phone, &country, &kind)
            .await
            .map_err(|e| e.to_string())?;
        Ok::<_, String>(match pending {
            Some(pending) => Data(pending).into_response(),
            None => Data(json!({ "requirementsMet": status == "active", "requirements": [] }))
                .into_response(),
        })
    }
    .await;
    result.unwrap_or_else(|error| internal(&error, "Failed to list regulatory requirements"))
}

/// `submitRequirementsSchema`: `(requirementId, fieldValue)` pairs.
fn read_values(issues: &mut Issues, fields: &Map<String, Value>) -> Vec<(String, String)> {
    issues
        .list(
            fields,
            "values",
            Presence::Required,
            Some(1),
            None,
            |issues, item| {
                let fields = issues.object(item)?;
                let id = issues
                    .text(fields, "requirementId", Presence::Required, Some(1), None)
                    .into_option();
                let value = issues
                    .text(fields, "fieldValue", Presence::Required, Some(1), None)
                    .into_option();
                id.zip(value)
            },
        )
        .into_option()
        .unwrap_or_default()
}

/// `POST /api/telephony/phone-numbers/:id/regulatory-requirements { values }`:
/// documents and answers for a paid order; the number goes live once
/// Telnyx has everything.
pub(crate) async fn submit_order_requirements(
    State(state): State<CallState>,
    caller: Caller,
    Path(id): Path<String>,
    headers: HeaderMap,
    body: Bytes,
) -> Response {
    let values = match validate(&headers, &body, read_values) {
        Ok(values) => values,
        Err(response) => return *response,
    };
    let telnyx = caller.telnyx(&state);
    if !telnyx.configured() {
        return ApiError::bad_request(NOT_ACTIVATED).into_response();
    }
    let result = async {
        let Some((phone, status, country, kind, _)) =
            live_number(&caller, &id).await.map_err(|e| e.to_string())?
        else {
            return Ok(ApiError::not_found("Phone number", Some(&id)).into_response());
        };
        let kind = kind
            .filter(|k| !k.is_empty())
            .unwrap_or_else(|| "local".to_owned());
        let Some(pending) = numbers::pending_requirements(&telnyx, &id, &phone, &country, &kind)
            .await
            .map_err(|e| e.to_string())?
        else {
            return Ok(
                ApiError::bad_request("No Telnyx order found for this number").into_response(),
            );
        };
        let line = js::string(&pending["phoneNumberOrderId"]);
        let met = numbers::submit_requirements(&telnyx, &line, &values)
            .await
            .map_err(|e| e.to_string())?;
        if met && status != "active" {
            update_number_row(
                &caller,
                &id,
                voip_numbers::ActiveModel {
                    status: Set("active".to_owned()),
                    updated_at: Set(utc_now()),
                    ..Default::default()
                },
            )
            .await
            .map_err(|e| e.to_string())?;
            if let Err(error) = registry::upsert(
                caller.master(&state).as_ref(),
                Entry {
                    phone_number: &phone,
                    clerk_org_id: caller.clerk_org_id.as_deref().unwrap_or_default(),
                    voip_phone_number_id: &id,
                    is_active: true,
                },
            )
            .await
            {
                tracing::error!(%error, "[Telephony] Registry activate after documents failed");
            }
            caller.publish(
                &state,
                VOIP_PHONE_NUMBER_UPDATED,
                &id,
                &json!({ "id": id, "phoneNumber": phone, "status": "active" }),
            );
        }
        Ok::<_, String>(Data(json!({ "requirementsMet": met })).into_response())
    }
    .await;
    result.unwrap_or_else(|error| {
        tracing::error!(%error, "[Telephony] Failed to submit order requirements");
        ApiError::internal().with_message(error).into_response()
    })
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
