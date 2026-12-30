//! The waiting rows as the contract's `OrderQuestion`, with what each kind
//! names read in one go per kind.

use std::collections::HashMap;

use sea_orm::prelude::BigDecimal;
use sea_orm::{ColumnTrait, DbErr, EntityTrait, QueryFilter, QueryOrder, QuerySelect};
use serde_json::{Value, json};
use time::{OffsetDateTime, PrimitiveDateTime};
use weldsuite_commerce_domain::db::cents_or_zero;
use weldsuite_core_domain::app_assistant::Settings;
use weldsuite_db::{PgPool, orm};
use weldsuite_events::iso_timestamp;
use weldsuite_schema::tenant::{
    commerce_buyers, commerce_company_settings, commerce_payments, companies, order_approvals,
    parties,
};

use super::super::orders::Extra;
use super::super::rules::{as_number, payment_records};
use super::super::{catalog, text};
use crate::Refusal;

const SUGGESTIONS: usize = 3;

pub(super) fn midnight(date: &str) -> Option<OffsetDateTime> {
    Some(super::super::date_of(date)?.midnight().assume_utc())
}

/// Where the last payment of an order sent the shopper back to.
pub(super) async fn last_return_url(db: &PgPool, order_id: &str) -> Result<Option<String>, DbErr> {
    let url: Option<Option<String>> = commerce_payments::Entity::find()
        .select_only()
        .column(commerce_payments::Column::RedirectUrl)
        .filter(commerce_payments::Column::OrderId.eq(order_id))
        .order_by_desc(commerce_payments::Column::CreatedAt)
        .into_tuple()
        .one(&orm(db))
        .await?;
    Ok(url.flatten())
}

/// The pending approval of each order: why, who asked and when.
type Approval = (String, Option<String>, PrimitiveDateTime);

#[derive(Default)]
struct Approvals {
    requests: HashMap<String, Approval>,
    companies: HashMap<String, String>,
    thresholds: HashMap<String, BigDecimal>,
    spend: HashMap<(String, String), BigDecimal>,
    parties: HashMap<String, (Option<Value>, Option<BigDecimal>)>,
    records: HashMap<String, super::super::rules::PaymentRecord>,
}

async fn approvals(db: &PgPool, rows: &[&Value]) -> Result<Approvals, Refusal> {
    let mut out = Approvals::default();
    if rows.is_empty() {
        return Ok(out);
    }
    let conn = orm(db);
    let of = |key: &str| -> Vec<String> {
        rows.iter()
            .filter_map(|row| row[key].as_str().map(str::to_owned))
            .collect()
    };
    let found: Vec<(String, String, Option<String>, PrimitiveDateTime)> =
        order_approvals::Entity::find()
            .select_only()
            .columns([
                order_approvals::Column::OrderId,
                order_approvals::Column::Reason,
                order_approvals::Column::RequestedByPersonId,
                order_approvals::Column::CreatedAt,
            ])
            .filter(order_approvals::Column::OrderId.is_in(of("id")))
            .filter(order_approvals::Column::Decision.eq("pending"))
            .into_tuple()
            .all(&conn)
            .await?;
    out.requests = found
        .into_iter()
        .map(|(order, reason, person, at)| (order, (reason, person, at)))
        .collect();
    let company_ids = of("companyId");
    if !company_ids.is_empty() {
        let found: Vec<(String, String)> = companies::Entity::find()
            .select_only()
            .columns([companies::Column::Id, companies::Column::Name])
            .filter(companies::Column::Id.is_in(company_ids.clone()))
            .into_tuple()
            .all(&conn)
            .await?;
        out.companies = found.into_iter().collect();
        let found: Vec<(String, Option<BigDecimal>)> = commerce_company_settings::Entity::find()
            .select_only()
            .columns([
                commerce_company_settings::Column::CompanyId,
                commerce_company_settings::Column::ApprovalThreshold,
            ])
            .filter(commerce_company_settings::Column::CompanyId.is_in(company_ids.clone()))
            .into_tuple()
            .all(&conn)
            .await?;
        out.thresholds = found
            .into_iter()
            .filter_map(|(company, limit)| Some((company, limit?)))
            .collect();
        let found: Vec<(String, String, Option<BigDecimal>)> = commerce_buyers::Entity::find()
            .select_only()
            .columns([
                commerce_buyers::Column::CompanyId,
                commerce_buyers::Column::PersonId,
                commerce_buyers::Column::SpendLimit,
            ])
            .filter(commerce_buyers::Column::CompanyId.is_in(company_ids))
            .into_tuple()
            .all(&conn)
            .await?;
        out.spend = found
            .into_iter()
            .filter_map(|(company, person, limit)| Some(((company, person), limit?)))
            .collect();
    }
    let party_ids = of("counterpartyId");
    if !party_ids.is_empty() {
        let found: Vec<(String, Option<Value>, Option<BigDecimal>)> = parties::Entity::find()
            .select_only()
            .columns([
                parties::Column::Id,
                parties::Column::CreditLimit,
                parties::Column::OutstandingBalance,
            ])
            .filter(parties::Column::Id.is_in(party_ids.clone()))
            .into_tuple()
            .all(&conn)
            .await?;
        out.parties = found
            .into_iter()
            .map(|(id, limit, balance)| (id, (limit, balance)))
            .collect();
        out.records = payment_records(db, &party_ids).await?;
    }
    Ok(out)
}

/// The amount of a Money value (`{ amount, currency }`) in `currency`.
fn money_in(value: Option<&Value>, currency: &str) -> Option<f64> {
    let value = value?;
    if !value["currency"]
        .as_str()
        .is_some_and(|c| c.eq_ignore_ascii_case(currency))
    {
        return None;
    }
    value["amount"]
        .as_f64()
        .or_else(|| value["amount"].as_str()?.parse().ok())
}

/// Questions for `rows` (the waiting rows of [`super::super::orders`]).
#[allow(
    clippy::too_many_lines,
    reason = "one arm per kind, read top to bottom"
)]
pub(crate) async fn build(
    db: &PgPool,
    rows: &[Value],
    settings: &Settings,
    user_id: &str,
) -> Result<Vec<Value>, Refusal> {
    let extra = Extra::load(db, rows).await?;
    let of = |code: &str| -> Vec<&Value> { rows.iter().filter(|r| r["code"] == code).collect() };
    let approvals = approvals(db, &of("waits_approval")).await?;

    let failed: Vec<String> = of("payment_failed")
        .iter()
        .filter_map(|r| r["id"].as_str().map(str::to_owned))
        .collect();
    let mut failed_at: HashMap<String, PrimitiveDateTime> = HashMap::new();
    if !failed.is_empty() {
        let found: Vec<(String, Option<PrimitiveDateTime>, Option<PrimitiveDateTime>)> =
            commerce_payments::Entity::find()
                .select_only()
                .columns([
                    commerce_payments::Column::OrderId,
                    commerce_payments::Column::FailedAt,
                    commerce_payments::Column::ExpiredAt,
                ])
                .filter(commerce_payments::Column::OrderId.is_in(failed))
                .into_tuple()
                .all(&orm(db))
                .await?;
        for (order, failed, expired) in found {
            if let Some(at) = failed.into_iter().chain(expired).max() {
                let kept = failed_at.entry(order).or_insert(at);
                *kept = (*kept).max(at);
            }
        }
    }

    // Suggestions for unknown lines: one search for all, ranked per line.
    let unknown: Vec<&super::super::orders::Item> = of("unknown_product")
        .iter()
        .filter_map(|r| extra.items.get(r["unknownItem"].as_str()?))
        .collect();
    let candidates = if unknown.is_empty() {
        Vec::new()
    } else {
        let skus: Vec<String> = unknown.iter().filter_map(|i| i.sku.clone()).collect();
        let names: Vec<&str> = unknown.iter().map(|i| i.name.as_str()).collect();
        catalog::matching(db, &skus, &names).await?
    };

    let short: Vec<String> = of("waits_stock")
        .iter()
        .filter_map(|r| r["stockProduct"].as_str().map(str::to_owned))
        .collect();
    let sellables = catalog::by_ids(db, &short).await?;

    let now = OffsetDateTime::now_utc();
    let mut out = Vec::with_capacity(rows.len());
    for row in rows {
        let Some(question) = row["question"].as_str() else {
            continue;
        };
        let order = row["id"].as_str().unwrap_or_default();
        let currency = row["currency"].as_str().unwrap_or("EUR");
        let mut since = row["createdAt"].as_str().unwrap_or_default().to_owned();
        let (kind, mut fields) = match row["code"].as_str().unwrap_or_default() {
            "waits_approval" => {
                let request = approvals.requests.get(order);
                if let Some((_, _, at)) = request {
                    since = iso_timestamp(at.assume_utc());
                }
                let company = row["companyId"].as_str().unwrap_or_default();
                let party = row["counterpartyId"].as_str().unwrap_or_default();
                let reason = request.map_or("company_threshold", |r| {
                    if r.0 == "buyer_limit" {
                        "buyer_limit"
                    } else {
                        "company_threshold"
                    }
                });
                let limit = if reason == "buyer_limit" {
                    request
                        .and_then(|r| r.1.clone())
                        .and_then(|person| approvals.spend.get(&(company.to_owned(), person)))
                } else {
                    approvals.thresholds.get(company)
                };
                let account = approvals.parties.get(party);
                let record = approvals.records.get(party).copied().unwrap_or_default();
                (
                    "approval",
                    json!({
                        "companyId": row["companyId"],
                        "companyName": approvals.companies.get(company),
                        "reason": reason,
                        "limit": limit.map(|l| as_number(cents_or_zero(Some(l)))),
                        "open": account.map_or(0.0, |a| as_number(cents_or_zero(a.1.as_ref()))),
                        "creditLimit": account.and_then(|a| money_in(a.0.as_ref(), currency)),
                        "invoicesPaid": record.paid,
                        "paidEarlyDays": record.early_days.map(f64::round),
                    }),
                )
            }
            "waits_address" => {
                let address = &row["address"];
                let text_of =
                    |keys: &[&str]| keys.iter().find_map(|key| text::said(&address[*key], 255));
                (
                    "address",
                    json!({
                        "address": {
                            "address1": text_of(&["address1", "line1", "street"]),
                            "address2": text_of(&["address2", "line2"]),
                            "city": text_of(&["city"]),
                            "postalCode": text_of(&["postalCode", "postal_code", "zip"]),
                            "country": text_of(&["countryCode", "country"]),
                        },
                        "problem": row["addressProblem"],
                    }),
                )
            }
            "payment_failed" => {
                let at = failed_at
                    .get(order)
                    .map(|at| iso_timestamp(at.assume_utc()));
                if let Some(at) = &at {
                    since.clone_from(at);
                }
                (
                    "payment_failed",
                    json!({ "failedAt": at, "linkSentAt": extra.link_sent.get(order) }),
                )
            }
            "unknown_product" => {
                let item_id = row["unknownItem"].as_str().unwrap_or_default();
                let Some(item) = extra.items.get(item_id) else {
                    continue;
                };
                let said = text::words(&item.name);
                let mut ranked: Vec<(f64, &catalog::Sellable)> = candidates
                    .iter()
                    .map(|c| {
                        let sku = item.sku.is_some() && c.sku == item.sku;
                        let score = catalog::likeness(&c.name, &said);
                        (if sku { score + 1.0 } else { score }, c)
                    })
                    .filter(|(score, _)| *score > 0.2)
                    .collect();
                ranked.sort_by(|a, b| b.0.total_cmp(&a.0));
                let suggestions: Vec<Value> = ranked
                    .iter()
                    .take(SUGGESTIONS)
                    .map(|(_, c)| c.json())
                    .collect();
                (
                    "unknown_product",
                    json!({
                        "orderItemId": item_id,
                        "itemName": item.name,
                        "itemSku": item.sku,
                        "quantity": item.quantity,
                        "suggestions": suggestions,
                    }),
                )
            }
            "waits_stock" => {
                let product = row["stockProduct"].as_str().unwrap_or_default().to_owned();
                let variant = row["stockVariant"].as_str().map(str::to_owned);
                let Some(item) = sellables.get(&(product.clone(), variant)) else {
                    continue;
                };
                (
                    "no_stock",
                    json!({
                        "item": item.json(),
                        "needed": row["stockNeeded"],
                        "free": row["stockFree"],
                        "expectedOn": extra.expected.get(&product),
                    }),
                )
            }
            _ => continue,
        };
        let waiting =
            time::OffsetDateTime::parse(&since, &time::format_description::well_known::Rfc3339)
                .map_or(time::Duration::ZERO, |at| now - at);
        let base = json!({
            "id": question,
            "kind": kind,
            "orderId": order,
            "orderNumber": row["orderNumber"],
            "customerName": row["customerName"],
            "customerEmail": row["customerEmail"],
            "total": row["total"],
            "currency": currency,
            "since": since,
            "mine": settings.asks("orders", user_id, waiting),
        });
        if let (Some(into), Value::Object(base)) = (fields.as_object_mut(), base) {
            into.extend(base);
        }
        out.push(fields);
    }
    Ok(out)
}
