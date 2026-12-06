//! The price list's markup (shared with DIDWW numbers) and the regulatory
//! requirements of ordering a Telnyx number
//! (`services/phone-number-requirements.ts`).

use sea_orm::prelude::BigDecimal;
use sea_orm::{ColumnTrait, DbErr, EntityTrait, Order, QueryFilter, QueryOrder, QuerySelect};
use serde_json::{Map, Value, json};
use weldsuite_db::{PgPool, orm};
use weldsuite_schema::master::telephony_number_pricing as pricing;

use crate::js;
use crate::telnyx::{Body, Telnyx, TelnyxError};

/// `asText(value)` (`@weldsuite/text`).
pub(crate) fn as_text(value: &Value) -> String {
    match value {
        Value::Object(_) => value.to_string(),
        other => js::string(other),
    }
}

/// `normalizeNumberType(type)`.
pub(crate) fn normalize_type(kind: &str) -> String {
    weldsuite_kit::validation::js_trim(kind)
        .to_lowercase()
        .replace('_', "-")
}

/// `isDefaultTelephonyPricing(countryCode, numberType)`: the `*`/`*` row.
pub(crate) fn is_default_pricing(country: &str, kind: &str) -> bool {
    weldsuite_kit::validation::js_trim(country) == "*" && normalize_type(kind) == "*"
}

/// An active `telephony_number_pricing` row, numerics as Drizzle reads
/// them (text).
#[derive(Debug, Clone)]
pub(crate) struct PriceRow {
    pub(crate) country_code: String,
    pub(crate) number_type: String,
    pub(crate) monthly_price: String,
    pub(crate) setup_fee: String,
    pub(crate) currency: String,
    pub(crate) stripe_price_id: Option<String>,
    pub(crate) markup: Markup,
}

/// `TelephonyMarkup`.
#[derive(Debug, Clone, Default)]
pub(crate) struct Markup {
    pub(crate) amount: Option<i32>,
    pub(crate) percent: Option<String>,
}

type RawPriceRow = (
    String,
    String,
    BigDecimal,
    BigDecimal,
    String,
    Option<String>,
    Option<i32>,
    Option<BigDecimal>,
);

/// `numeric(p, 2)::text`: exactly two decimals, as Postgres prints it.
fn money(value: &BigDecimal) -> String {
    value.with_scale(2).to_plain_string()
}

/// The active price list, in `order_by` when asked (`country_code`,
/// `number_type`), else as the table returns it.
pub(crate) async fn price_list(master: &PgPool, ordered: bool) -> Result<Vec<PriceRow>, DbErr> {
    let mut list = pricing::Entity::find()
        .select_only()
        .columns([
            pricing::Column::CountryCode,
            pricing::Column::NumberType,
            pricing::Column::MonthlyPrice,
            pricing::Column::SetupFee,
            pricing::Column::Currency,
            pricing::Column::StripePriceId,
            pricing::Column::MarkupAmount,
            pricing::Column::MarkupPercent,
        ])
        .filter(pricing::Column::IsActive.eq(true));
    if ordered {
        list = list
            .order_by(pricing::Column::CountryCode, Order::Asc)
            .order_by(pricing::Column::NumberType, Order::Asc);
    }
    let rows: Vec<RawPriceRow> = list.into_tuple().all(&orm(master)).await?;
    Ok(rows
        .into_iter()
        .map(
            |(
                country_code,
                number_type,
                monthly_price,
                setup_fee,
                currency,
                stripe,
                amount,
                percent,
            )| PriceRow {
                country_code,
                number_type,
                monthly_price: money(&monthly_price),
                setup_fee: money(&setup_fee),
                currency,
                stripe_price_id: stripe,
                markup: Markup {
                    amount,
                    percent: percent.as_ref().map(money),
                },
            },
        )
        .collect())
}

/// `applyTelephonyMarkupMajor(wholesaleMajor, markup)`.
pub(crate) fn apply_markup(wholesale: &str, markup: Option<&Markup>) -> Option<String> {
    let major = js::parse_float(wholesale).filter(|n| n.is_finite())?;
    let mut sell = major;
    if let Some(markup) = markup {
        if let Some(amount) = markup.amount {
            sell = major + f64::from(amount) / 100.0;
        } else if let Some(percent) = &markup.percent
            && let Some(pct) = js::parse_float(percent).filter(|p| p.is_finite())
        {
            sell = major * (1.0 + pct / 100.0);
        }
    }
    Some(js::to_fixed2(sell))
}

/// `majorToCents(major)`.
pub(crate) fn major_to_cents(major: &str) -> i64 {
    match js::parse_float(major) {
        #[allow(clippy::cast_possible_truncation)]
        Some(n) if n.is_finite() && n > 0.0 => (n * 100.0 + 0.5).floor() as i64,
        _ => 0,
    }
}

// ── regulatory requirements ──────────────────────────────────────────────────

/// `fieldTypeOf(raw)`.
fn field_type_of(raw: &Value) -> &'static str {
    let kind = match raw {
        Value::Null => String::new(),
        other => as_text(other).to_lowercase(),
    };
    match kind.as_str() {
        "address" => "address",
        "document" => "document",
        "action" => "action",
        "datetime" => "datetime",
        _ => "textual",
    }
}

/// `row.a ?? row.b ?? fallback` as `asText` reads it.
fn text_or(row: &Value, keys: &[&str], fallback: &str) -> String {
    keys.iter()
        .map(|key| &row[*key])
        .find(|value| !value.is_null())
        .map_or_else(|| fallback.to_owned(), as_text)
}

/// `flattenOrderingRequirements(raw)`.
pub(crate) fn flatten_requirements(raw: &[Value]) -> Vec<Value> {
    fn visit(node: &Value, out: &mut Vec<Value>, seen: &mut Vec<String>) {
        let Value::Object(row) = node else {
            return;
        };
        let record_type = text_or(node, &["record_type"], "");
        let looks_like_type = record_type == "requirement_type"
            || row.get("type").is_some_and(Value::is_string)
            || row.get("field_type").is_some_and(Value::is_string);
        if looks_like_type
            && let Some(id) = row
                .get("id")
                .and_then(Value::as_str)
                .filter(|i| !i.is_empty())
            && !seen.iter().any(|s| s == id)
        {
            seen.push(id.to_owned());
            let mut requirement = Map::new();
            requirement.insert("id".to_owned(), json!(id));
            requirement.insert(
                "name".to_owned(),
                json!(text_or(node, &["name", "title"], "Requirement")),
            );
            requirement.insert(
                "description".to_owned(),
                json!(text_or(node, &["description", "example"], "")),
            );
            let kind = if node["type"].is_null() {
                &node["field_type"]
            } else {
                &node["type"]
            };
            requirement.insert("fieldType".to_owned(), json!(field_type_of(kind)));
            if let Some(example) = node["example"].as_str() {
                requirement.insert("example".to_owned(), json!(example));
            }
            out.push(Value::Object(requirement));
        }
        let nested = row
            .get("requirement_types")
            .and_then(Value::as_array)
            .or_else(|| row.get("requirements").and_then(Value::as_array));
        for child in nested.into_iter().flatten() {
            visit(child, out, seen);
        }
    }
    let mut out = Vec::new();
    let mut seen = Vec::new();
    for item in raw {
        visit(item, &mut out, &mut seen);
    }
    out
}

/// `data ?? []` as the list to walk: `Err` where `for … of` would throw.
fn data_list(response: &Value) -> Result<Vec<Value>, ()> {
    match &response["data"] {
        Value::Null => Ok(Vec::new()),
        Value::Array(items) => Ok(items.clone()),
        _ => Err(()),
    }
}

/// `listOrderingRequirements(env, countryCode, numberType)`: Telnyx's
/// requirements catalog, or its older regulatory endpoint when that fails.
pub(crate) async fn ordering_requirements(
    telnyx: &Telnyx,
    country_code: &str,
    number_type: &str,
) -> Result<Vec<Value>, TelnyxError> {
    let country = country_code.to_uppercase();
    let kind = number_type.replace('-', "_");
    let params = js::search_params(&[
        ("filter[country_code]", &country),
        ("filter[phone_number_type]", &kind),
        ("filter[action]", "ordering"),
    ]);
    let first = telnyx
        .request("GET", &format!("/requirements?{params}"), None)
        .await
        .ok()
        .and_then(|response| data_list(&response).ok());
    if let Some(list) = first {
        return Ok(flatten_requirements(&list));
    }
    let fallback = telnyx
        .request(
            "GET",
            &format!("/phone_number_regulatory_requirements?{params}"),
            None,
        )
        .await?;
    let list = data_list(&fallback)
        .map_err(|()| TelnyxError::BadJson("raw is not iterable".to_owned()))?;
    Ok(flatten_requirements(&list))
}

/// `pickOrder(rows, phoneNumber)`.
fn pick_order(rows: &[Value], phone_number: &str) -> Option<Value> {
    let e164 = weldsuite_kit::validation::js_trim(phone_number);
    rows.iter()
        .find(|o| {
            o["phone_numbers"]
                .as_array()
                .is_some_and(|list| list.iter().any(|n| n["phone_number"] == e164))
        })
        .or_else(|| rows.first())
        .cloned()
}

/// `findNumberOrderForPhone(env, { customerReference, phoneNumber })`.
async fn find_number_order(
    telnyx: &Telnyx,
    customer_reference: &str,
    phone_number: &str,
) -> Result<Option<Value>, TelnyxError> {
    let by_ref = js::search_params(&[
        ("filter[customer_reference]", customer_reference),
        ("page[size]", "20"),
    ]);
    let response = telnyx
        .request("GET", &format!("/number_orders?{by_ref}"), None)
        .await?;
    let rows = response["data"].as_array().cloned().unwrap_or_default();
    if let Some(order) = pick_order(&rows, phone_number) {
        return Ok(Some(order));
    }
    let by_number =
        js::search_params(&[("filter[phone_number]", phone_number), ("page[size]", "20")]);
    let response = telnyx
        .request("GET", &format!("/number_orders?{by_number}"), None)
        .await?;
    let rows = response["data"].as_array().cloned().unwrap_or_default();
    Ok(pick_order(&rows, phone_number))
}

/// `listPendingOrderRequirements(env, args)`: what a paid order still
/// owes, or `None` without an order.
pub(crate) async fn pending_requirements(
    telnyx: &Telnyx,
    customer_reference: &str,
    phone_number: &str,
    country_code: &str,
    number_type: &str,
) -> Result<Option<Value>, TelnyxError> {
    let Some(order) = find_number_order(telnyx, customer_reference, phone_number).await? else {
        return Ok(None);
    };
    let lines = order["phone_numbers"]
        .as_array()
        .cloned()
        .unwrap_or_default();
    let line = lines
        .iter()
        .find(|n| n["phone_number"] == phone_number)
        .or_else(|| lines.first())
        .cloned()
        .unwrap_or(Value::Null);
    if !js::truthy(&order["id"]) || !js::truthy(&line["id"]) {
        return Ok(None);
    }
    let catalog = ordering_requirements(telnyx, country_code, number_type).await?;
    let raw = line["regulatory_requirements"]
        .as_array()
        .cloned()
        .unwrap_or_default();
    let requirements: Vec<Value> = if raw.is_empty() {
        catalog
    } else {
        raw.iter()
            .filter(|r| js::truthy(&r["requirement_id"]))
            .map(|r| {
                let meta = catalog.iter().find(|c| c["id"] == r["requirement_id"]);
                let mut requirement = Map::new();
                requirement.insert("id".to_owned(), r["requirement_id"].clone());
                requirement.insert(
                    "name".to_owned(),
                    meta.map_or(json!("Requirement"), |m| m["name"].clone()),
                );
                requirement.insert(
                    "description".to_owned(),
                    meta.map_or(json!(""), |m| m["description"].clone()),
                );
                let kind = if r["field_type"].is_null() {
                    meta.map_or(Value::Null, |m| m["fieldType"].clone())
                } else {
                    r["field_type"].clone()
                };
                requirement.insert("fieldType".to_owned(), json!(field_type_of(&kind)));
                if let Some(example) = meta.and_then(|m| m.get("example")) {
                    requirement.insert("example".to_owned(), example.clone());
                }
                if js::truthy(&r["field_value"]) {
                    requirement.insert("fieldValue".to_owned(), r["field_value"].clone());
                }
                if let Some(status) = r.get("status") {
                    requirement.insert("status".to_owned(), status.clone());
                }
                Value::Object(requirement)
            })
            .collect()
    };
    Ok(Some(json!({
        "orderId": order["id"],
        "phoneNumberOrderId": line["id"],
        "requirementsMet": line["requirements_met"] == true,
        "requirements": requirements,
    })))
}

/// `submitNumberOrderRequirements(env, { phoneNumberOrderId, values })`:
/// whether Telnyx now has everything.
pub(crate) async fn submit_requirements(
    telnyx: &Telnyx,
    phone_number_order_id: &str,
    values: &[(String, String)],
) -> Result<bool, TelnyxError> {
    let requirements: Vec<Value> = values
        .iter()
        .map(|(id, value)| json!({ "requirement_id": id, "field_value": value }))
        .collect();
    let response = telnyx
        .request(
            "PATCH",
            &format!(
                "/number_order_phone_numbers/{}",
                js::encode_uri_component(phone_number_order_id)
            ),
            Some(Body::Json(
                json!({ "regulatory_requirements": requirements }),
            )),
        )
        .await?;
    Ok(response["data"]["requirements_met"] == true)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn requirements_flatten_like_the_worker() {
        let raw = vec![json!({
            "record_type": "requirement",
            "requirement_types": [
                { "id": "rt_1", "type": "document", "name": "ID", "example": "passport" },
                { "id": "rt_1", "type": "document" },
                { "id": "rt_2", "field_type": "Address", "title": "Where" },
            ],
        })];
        let flat = flatten_requirements(&raw);
        assert_eq!(flat.len(), 2);
        assert_eq!(flat[0]["description"], "passport");
        assert_eq!(flat[1]["fieldType"], "address");
        assert_eq!(flat[1]["name"], "Where");
    }
}
