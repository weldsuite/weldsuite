//! Finding a number to buy at DIDWW (ADR CALL-012): the cities of a
//! country, the offers (groups) of a country and type with what they cost in
//! tokens and what registering a number there asks for, a held number and
//! the registration requirement of a group.

use axum::body::Bytes;
use axum::extract::{Path, RawQuery, State};
use axum::response::{IntoResponse, Response};
use http::HeaderMap;
use serde_json::{Value, json};
use weldsuite_db::utc_now;
use weldsuite_didww::{DidGroup, DidwwError, Requirement, Sku, SupportingDocument};
use weldsuite_kit::validation::{Presence, Text, query_values};
use weldsuite_kit::{ApiError, Data};

use crate::calls::query_param;
use crate::didww_support::{client, failed, internal_failure, tokens_for};
use crate::number_billing::price_now;
use crate::numbers::price_list;
use crate::{CallState, Caller, validate};

/// The most cities one answer lists.
const MAX_CITIES: usize = 50;

/// The most available numbers one search lists.
const MAX_NUMBERS: usize = 200;

/// Types a buyer can ask for.
const TYPES: [&str; 4] = ["local", "national", "mobile", "toll_free"];

/// Toll-free numbers of these countries need a regulator's allocation.
const NO_TOLL_FREE: [&str; 2] = ["NL", "DE"];

fn two_letters(text: &str) -> bool {
    text.len() == 2 && text.bytes().all(|b| b.is_ascii_alphabetic())
}

/// `GET /api/telephony/coverage/cities?country=NL&q=amst`: the cities of a
/// country whose name starts with `q`. DIDWW can only filter a name exactly,
/// so the country's list is read once and kept for a few minutes.
pub(crate) async fn cities(
    State(state): State<CallState>,
    _caller: Caller,
    RawQuery(query): RawQuery,
) -> Response {
    let query = query_values(query.as_deref());
    let Some(country) = query_param(&query, "country").filter(|c| two_letters(c)) else {
        return ApiError::bad_request("Enter a two-letter country code").into_response();
    };
    let prefix = query_param(&query, "q")
        .map(|q| q.trim().to_lowercase())
        .unwrap_or_default();
    if prefix.chars().count() > 100 {
        return ApiError::bad_request("The search text is too long").into_response();
    }
    let didww = match client(&state) {
        Ok(didww) => didww,
        Err(response) => return *response,
    };
    let found = async {
        let Some(country) = didww.country(&country).await? else {
            return Ok(Vec::new());
        };
        let all = didww.cities(&country.id).await?;
        Ok::<_, DidwwError>(
            all.iter()
                .filter(|city| city.name.to_lowercase().starts_with(&prefix))
                .take(MAX_CITIES)
                .map(|city| {
                    json!({
                        "id": city.id,
                        "name": city.name,
                        "areaId": city.area_id,
                        "areaName": city.area_name,
                    })
                })
                .collect::<Vec<_>>(),
        )
    }
    .await;
    match found {
        Ok(cities) => Data(json!({ "cities": cities })).into_response(),
        Err(error) => failed(&error, "Failed to list cities"),
    }
}

/// What registering a number of a requirement asks for: nothing beyond
/// details, or documents too (a proof, or a form to sign).
fn registration_of(requirement: &Requirement) -> &'static str {
    let forms = [
        &requirement.personal_supporting_document,
        &requirement.business_supporting_document,
        &requirement.personal_onetime_document,
        &requirement.business_onetime_document,
    ];
    if requirement.personal_proof_qty > 0
        || requirement.business_proof_qty > 0
        || requirement.address_proof_qty > 0
        || forms.iter().any(|form| form.is_some())
    {
        "documents"
    } else {
        "details"
    }
}

/// The offer of a group a buyer takes: the cheapest.
fn cheapest(group: &DidGroup) -> Option<&Sku> {
    group.skus.iter().min_by(|a, b| {
        let price = |sku: &Sku| sku.monthly_price.parse::<f64>().unwrap_or(f64::MAX);
        price(a).total_cmp(&price(b))
    })
}

/// `POST /api/telephony/phone-numbers/search { country, numberType, cityId? }`.
#[allow(clippy::too_many_lines)] // the search, step by step
pub(crate) async fn search(
    State(state): State<CallState>,
    caller: Caller,
    headers: HeaderMap,
    body: Bytes,
) -> Response {
    let (country, number_type, city_id) = match validate(&headers, &body, |issues, fields| {
        (
            issues
                .text(fields, "country", Presence::Required, Some(2), Some(2))
                .into_option()
                .unwrap_or_default(),
            issues
                .choice(fields, "numberType", Presence::Required, &TYPES)
                .into_option()
                .unwrap_or_default(),
            issues
                .text_with(
                    fields,
                    "cityId",
                    Presence::Nullish,
                    Text::trimmed(Some(1), Some(64)),
                )
                .into_option(),
        )
    }) {
        Ok(data) => data,
        Err(response) => return *response,
    };
    let country = country.to_ascii_uppercase();
    let none =
        || Data(json!({ "groups": [], "numbers": [], "canPickNumber": false })).into_response();
    if !two_letters(&country)
        || (number_type == "toll_free" && NO_TOLL_FREE.contains(&country.as_str()))
    {
        return none();
    }
    let didww = match client(&state) {
        Ok(didww) => didww,
        Err(response) => return *response,
    };
    let Some(master) = caller.master(&state) else {
        return internal_failure(&"no master database", "Failed to search phone numbers");
    };
    let rows = match price_list(&master, false).await {
        Ok(rows) => rows,
        Err(error) => return internal_failure(&error, "Failed to search phone numbers"),
    };
    // Without a price in the price list the type isn't sold in the country.
    let Some(tokens) = tokens_for(&rows, &country, &number_type) else {
        return none();
    };
    let found = async {
        let Some(found) = didww.country(&country).await? else {
            return Ok(None);
        };
        let groups = didww
            .did_groups(&found.id, &number_type, city_id.as_deref())
            .await?;
        // Several groups share a requirement: it is read once.
        let mut requirements: Vec<(String, Requirement)> = Vec::new();
        for group in &groups {
            if let Some(id) = &group.requirement_id
                && !requirements.iter().any(|(known, _)| known == id)
            {
                requirements.push((id.clone(), didww.requirement(id).await?));
            }
        }
        Ok::<_, DidwwError>(Some((groups, requirements)))
    }
    .await;
    let (groups, requirements) = match found {
        Ok(Some(found)) => found,
        Ok(None) => return none(),
        Err(error) => return failed(&error, "Failed to search phone numbers"),
    };
    let (first_charge, billing) = match price_now(
        state.number_billing.as_deref(),
        &caller.workspace_id,
        tokens,
        utc_now(),
    )
    .await
    {
        Ok(price) => price,
        Err(error) => return error.into_response(),
    };
    let offered: Vec<(&DidGroup, &Sku)> = groups
        .iter()
        .filter_map(|group| cheapest(group).map(|sku| (group, sku)))
        .collect();
    let group_json: Vec<Value> = offered
        .iter()
        .map(|(group, sku)| {
            let requirement = group
                .requirement_id
                .as_ref()
                .and_then(|id| requirements.iter().find(|(known, _)| known == id))
                .map(|(_, requirement)| requirement);
            json!({
                "id": group.id,
                "skuId": sku.id,
                "numberType": group.number_type,
                "areaName": group.area_name,
                "prefix": group.prefix,
                "features": group.features,
                "monthlyPriceTokens": tokens.monthly,
                "firstChargeTokens": first_charge,
                "registration": requirement.map_or("none", registration_of),
                "requirementId": group.requirement_id,
                "restrictionMessage": group.service_restrictions,
            })
        })
        .collect();
    // Picking a number is something DIDWW switches on per account.
    let pickable: Vec<String> = offered
        .iter()
        .filter(|(group, _)| group.available_dids_enabled)
        .map(|(group, _)| group.id.clone())
        .collect();
    let can_pick = !pickable.is_empty();
    let numbers = if can_pick {
        match didww.available_dids(&pickable).await {
            Ok(numbers) => numbers
                .iter()
                .take(MAX_NUMBERS)
                .map(|number| {
                    json!({
                        "id": number.id,
                        "number": number.number,
                        "groupId": number.did_group_id,
                    })
                })
                .collect::<Vec<_>>(),
            Err(error) => return failed(&error, "Failed to list available numbers"),
        }
    } else {
        Vec::new()
    };
    Data(json!({
        "groups": group_json,
        "numbers": numbers,
        "canPickNumber": can_pick,
        "billing": billing,
    }))
    .into_response()
}

/// `POST /api/telephony/phone-numbers/reserve { availableNumberId }`: holds
/// a number while the buyer registers and pays. Nothing of the workspace's is
/// written.
pub(crate) async fn reserve(
    State(state): State<CallState>,
    _caller: Caller,
    headers: HeaderMap,
    body: Bytes,
) -> Response {
    let available = match validate(&headers, &body, |issues, fields| {
        issues
            .text_with(
                fields,
                "availableNumberId",
                Presence::Required,
                Text::trimmed(Some(1), Some(64)),
            )
            .into_option()
            .unwrap_or_default()
    }) {
        Ok(id) => id,
        Err(response) => return *response,
    };
    let didww = match client(&state) {
        Ok(didww) => didww,
        Err(response) => return *response,
    };
    match didww.reserve(&available, "WeldSuite").await {
        Ok(reservation) => Data(json!({
            "reservationId": reservation.id,
            "expiresAt": reservation.expires_at,
        }))
        .into_response(),
        Err(error) if error.is_status(404) || error.is_status(422) => {
            ApiError::conflict("This number is no longer available").into_response()
        }
        Err(error) => failed(&error, "Failed to reserve a number"),
    }
}

fn form_json(form: Option<&SupportingDocument>) -> Value {
    form.map_or(
        Value::Null,
        |form| json!({ "templateId": form.template_id, "name": form.name, "url": form.url }),
    )
}

fn types_json(types: &[weldsuite_didww::NamedType]) -> Vec<Value> {
    types
        .iter()
        .map(|kind| json!({ "id": kind.id, "name": kind.name }))
        .collect()
}

/// A requirement as the API shows it.
pub(crate) fn requirement_json(requirement: &Requirement) -> Value {
    json!({
        "id": requirement.id,
        "numberType": requirement.number_type,
        "identityType": requirement.identity_type,
        "personalAreaLevel": requirement.personal_area_level,
        "businessAreaLevel": requirement.business_area_level,
        "addressAreaLevel": requirement.address_area_level,
        "personalMandatoryFields": requirement.personal_mandatory_fields,
        "businessMandatoryFields": requirement.business_mandatory_fields,
        "personalProofQty": requirement.personal_proof_qty,
        "businessProofQty": requirement.business_proof_qty,
        "addressProofQty": requirement.address_proof_qty,
        "personalProofTypes": types_json(&requirement.personal_proof_types),
        "businessProofTypes": types_json(&requirement.business_proof_types),
        "addressProofTypes": types_json(&requirement.address_proof_types),
        "personalSupportingDocument": form_json(requirement.personal_supporting_document.as_ref()),
        "businessSupportingDocument": form_json(requirement.business_supporting_document.as_ref()),
        "personalOnetimeDocument": form_json(requirement.personal_onetime_document.as_ref()),
        "businessOnetimeDocument": form_json(requirement.business_onetime_document.as_ref()),
        "serviceDescriptionRequired": requirement.service_description_required,
        "restrictionMessage": requirement.restriction_message,
        "countryCode": requirement.country_code,
    })
}

/// A DIDWW id as it may reach a path.
pub(crate) fn is_didww_id(id: &str) -> bool {
    (1..=64).contains(&id.len()) && id.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'-')
}

/// `GET /api/telephony/requirements/:requirementId`.
pub(crate) async fn requirement(
    State(state): State<CallState>,
    _caller: Caller,
    Path(id): Path<String>,
) -> Response {
    if !is_didww_id(&id) {
        return ApiError::not_found("Requirement", Some(&id)).into_response();
    }
    let didww = match client(&state) {
        Ok(didww) => didww,
        Err(response) => return *response,
    };
    match didww.requirement(&id).await {
        Ok(requirement) => {
            Data(json!({ "requirement": requirement_json(&requirement) })).into_response()
        }
        Err(error) if error.is_status(404) => {
            ApiError::not_found("Requirement", Some(&id)).into_response()
        }
        Err(error) => failed(&error, "Failed to read a requirement"),
    }
}
