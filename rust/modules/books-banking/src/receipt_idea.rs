//! What a receipt that was just photographed says about the payment it is
//! for: the shop, the total, the lines and the VAT on it. Read by
//! `POST /api/accounting-assistant/questions/:id/think` when it names a
//! document. Nothing is linked or booked here: the person agrees first.

use sea_orm::{ColumnTrait, DbErr, EntityTrait, QueryFilter};
use serde_json::{Value, json};
use weldsuite_books_domain::bank_split::purchase_tax_is_deductible;
use weldsuite_books_domain::document_posting::load_entity;
use weldsuite_books_domain::http::{Caller, Refusal};
use weldsuite_books_domain::js::{js_number_value, round_money};
use weldsuite_books_domain::tables::DOCUMENTS;
use weldsuite_db::orm;
use weldsuite_schema::tenant::tax_rates;

use crate::common::{posting_refusal, text};

/// The lines of a receipt the model reads; a long till receipt says no more.
const LINES: usize = 12;

/// The document's text as it was read, when it may go with a line of
/// `entity_id`: one of that entity or of none, and not linked to anything
/// but this line.
pub(crate) async fn read_receipt(
    caller: &Caller,
    entity_id: &str,
    line_id: &str,
    document_id: &str,
) -> Result<Value, Refusal> {
    let gone = || Refusal::not_found("Document", document_id);
    let Some(document) = DOCUMENTS.find_live(&caller.db, document_id).await? else {
        return Err(gone());
    };
    let filled = |key: &str| text(&document, key).filter(|value| !value.is_empty());
    let elsewhere = filled("entityId").is_some_and(|entity| entity != entity_id)
        || (filled("linkedEntityType").is_some()
            && !(filled("linkedEntityType") == Some("bank_transaction")
                && filled("linkedEntityId") == Some(line_id)));
    if elsewhere {
        return Err(gone());
    }
    match &document["ocrResult"] {
        read @ Value::Object(_) => Ok(read.clone()),
        _ => Err(Refusal::bad_request("This document has not been read yet")),
    }
}

/// The receipt as the model reads it.
pub(crate) fn receipt_words(read: &Value) -> Value {
    let bought: Vec<&Value> = read["lineItems"]
        .as_array()
        .map(|lines| {
            lines
                .iter()
                .map(|line| &line["description"])
                .filter(|description| description.as_str().is_some_and(|d| !d.is_empty()))
                .take(LINES)
                .collect()
        })
        .unwrap_or_default();
    json!({ "shop": read["vendor"]["name"], "bought": bought, "total": read["total"] })
}

/// Whether the receipt is for this very payment: the same money.
fn same_amount(read: &Value, amount: f64) -> bool {
    (js_number_value(read.get("total")).abs() - amount.abs()).abs() < 0.005
}

/// The one VAT percentage on the receipt; none when it has several, which one
/// booking cannot hold.
fn only_rate(read: &Value) -> Option<f64> {
    let mut rates: Vec<f64> = read["taxBreakdown"]
        .as_array()
        .into_iter()
        .flatten()
        .filter_map(|row| row["rate"].as_f64())
        .collect();
    rates.sort_by(f64::total_cmp);
    rates.dedup();
    match rates[..] {
        [rate] if rate > 0.0 => Some(rate),
        _ => None,
    }
}

/// The entity's purchase rate of `percent`; one for purchases goes before one
/// for both.
async fn purchase_rate(
    caller: &Caller,
    entity_id: &str,
    percent: f64,
) -> Result<Option<String>, DbErr> {
    let mut rates: Vec<(String, String)> = tax_rates::Entity::find()
        .filter(tax_rates::Column::EntityId.eq(entity_id))
        .filter(tax_rates::Column::DeletedAt.is_null())
        .filter(tax_rates::Column::Type.is_in(["purchase", "both"]))
        .all(&orm(&caller.db))
        .await?
        .into_iter()
        .filter(|rate| rate.is_active != Some(false))
        .filter(|rate| {
            rate.rate
                .to_string()
                .parse::<f64>()
                .is_ok_and(|have| (have - percent).abs() < 0.005)
        })
        .map(|rate| (rate.type_, rate.id))
        .collect();
    // "purchase" sorts after "both".
    rates.sort_by(|a, b| b.0.cmp(&a.0).then_with(|| a.1.cmp(&b.1)));
    Ok(rates.into_iter().next().map(|(_, id)| id))
}

/// What the receipt adds to the answer: what it says (`receipt`), whether it
/// is for this payment (`matches`), the VAT rate to book with, and the VAT
/// that comes back with it. No rate when the receipt is for another amount or
/// carries several percentages: the VAT would be a guess.
pub(crate) async fn receipt_facts(
    caller: &Caller,
    entity_id: &str,
    txn: &Value,
    currency: &str,
    read: &Value,
) -> Result<(Value, Option<String>), Refusal> {
    let amount = js_number_value(txn.get("amount"));
    let foreign = text(read, "currency").is_some_and(|c| !c.eq_ignore_ascii_case(currency));
    let matches = !foreign && same_amount(read, amount);
    let entity = load_entity(&caller.db, entity_id)
        .await
        .map_err(posting_refusal)?;
    let percent = only_rate(read)
        .filter(|_| matches && amount < 0.0 && purchase_tax_is_deductible(&entity, txn));
    let rate = match percent {
        Some(percent) => purchase_rate(caller, entity_id, percent).await?,
        None => None,
    };
    let back = percent
        .filter(|_| rate.is_some())
        .map(|percent| round_money(amount.abs() * percent / (100.0 + percent)));
    let facts = json!({
        "name": read["vendor"]["name"],
        "total": read["total"].as_f64(),
        "currency": text(read, "currency").unwrap_or(currency),
        "matches": matches,
        "vatBack": back,
    });
    Ok((facts, rate))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_receipt_with_one_percentage_has_a_rate_and_a_mixed_one_has_none() {
        let read = |rates: &[f64]| {
            let rows: Vec<Value> = rates.iter().map(|rate| json!({ "rate": rate })).collect();
            json!({ "taxBreakdown": rows, "total": 389.0 })
        };
        assert_eq!(only_rate(&read(&[21.0])), Some(21.0));
        assert_eq!(only_rate(&read(&[21.0, 21.0])), Some(21.0));
        assert_eq!(only_rate(&read(&[9.0, 21.0])), None);
        assert_eq!(only_rate(&read(&[0.0])), None);
        assert_eq!(only_rate(&read(&[])), None);
        assert!(same_amount(&read(&[]), -389.0));
        assert!(!same_amount(&read(&[]), -38.9));
    }

    #[test]
    fn the_model_reads_the_shop_and_what_was_bought() {
        let read = json!({
            "vendor": { "name": "Elektro Smit" }, "total": 389.0,
            "lineItems": [{ "description": "Monitor 27\"" }, { "description": "" }],
        });
        assert_eq!(
            receipt_words(&read),
            json!({ "shop": "Elektro Smit", "bought": ["Monitor 27\""], "total": 389.0 })
        );
    }
}
