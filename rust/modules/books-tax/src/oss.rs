//! `/api/vat-returns/oss`: the quarterly One-Stop Shop return (Union scheme,
//! [`weldsuite_books_domain::oss`]), apart from the regular VAT return.
//! WeldBooks calculates it from the tax ledger on request; the user copies it
//! to the Belastingdienst's portal and marks the quarter as filed.
//!
//! - `GET /?year=&quarter=`: the return; the last finished quarter when left
//!   out.
//! - `POST /mark-filed` `{ year, quarter, filed }`.

use axum::body::Bytes;
use axum::extract::State;
use axum::response::Response;
use http::HeaderMap;
use serde_json::{Map, Value, json};
use weldsuite_books_domain::differences;
use weldsuite_books_domain::entity_context::resolve_entity_id;
use weldsuite_books_domain::guards::{AuditInput, change, write_accounting_audit};
use weldsuite_books_domain::http::{BooksState, Caller, Refusal, Reply, json_of, now, ok, reply};
use weldsuite_books_domain::js::parse_int;
use weldsuite_books_domain::oss::{Quarter, filed_quarters, quarter_return, with_filed};
use weldsuite_books_domain::tax::eu_vat::is_eu_member;
use weldsuite_catalogs::entity_events::ACCOUNTING_SETTINGS_UPDATED;

use crate::vat_returns::entity_row;

const BAD_QUARTER: &str = "year and quarter (1 to 4) must name a calendar quarter from 2021 on";

fn quarter_of(year: Option<i64>, quarter: Option<i64>) -> Result<Quarter, Refusal> {
    year.and_then(|y| i32::try_from(y).ok())
        .zip(quarter.and_then(|q| u8::try_from(q).ok()))
        .and_then(|(year, quarter)| Quarter::new(year, quarter))
        .ok_or_else(|| Refusal::bad_request(BAD_QUARTER))
}

/// The quarter before the one `today` is in.
fn last_finished(today: &str) -> Result<Quarter, Refusal> {
    let part = |range: std::ops::Range<usize>| today.get(range).and_then(|t| t.parse::<i64>().ok());
    let (year, month) = (part(0..4), part(5..7));
    match month.map(|m| (m - 1) / 3) {
        Some(0) => quarter_of(year.map(|y| y - 1), Some(4)),
        before => quarter_of(year, before),
    }
}

/// `?year=&quarter=`; the last finished quarter without them.
pub(crate) fn asked_quarter(caller: &Caller) -> Result<Quarter, Refusal> {
    let query = caller.query();
    let asked = |key: &str| query.get(key).filter(|v| !v.is_empty());
    match (asked("year"), asked("quarter")) {
        (None, None) => last_finished(&now()),
        (year, quarter) => quarter_of(year.and_then(parse_int), quarter.and_then(parse_int)),
    }
}

/// `{ year, quarter, filed }`: only a quarter that has ended can be filed.
pub(crate) fn filing_of(headers: &HeaderMap, body: &Bytes) -> Result<(Quarter, bool), Refusal> {
    let body = json_of(headers, body)?;
    let number = |key: &str| body.get(key).and_then(Value::as_i64);
    let quarter = quarter_of(number("year"), number("quarter"))?;
    let filed = body
        .get("filed")
        .and_then(Value::as_bool)
        .ok_or_else(|| Refusal::bad_request("filed must be true or false"))?;
    if filed && quarter.end().as_str() >= now().get(..10).unwrap_or_default() {
        return Err(Refusal::bad_request("The quarter has not ended yet"));
    }
    Ok((quarter, filed))
}

/// The entity of the request, an EU one.
async fn seller(caller: &Caller) -> Result<Value, Refusal> {
    let Some(entity_id) = resolve_entity_id(caller).await? else {
        return Err(Refusal::bad_request("No accounting entity resolved"));
    };
    let Some(entity) = entity_row(&caller.db, &entity_id, true).await? else {
        return Err(Refusal::not_found("Entity", &entity_id));
    };
    if !is_eu_member(entity["jurisdictionCode"].as_str().unwrap_or_default()) {
        return Err(Refusal::bad_request(
            "The One-Stop Shop is for companies in the EU",
        ));
    }
    Ok(entity)
}

async fn answer(caller: &Caller, entity: &Value, quarter: Quarter) -> Reply {
    Ok(ok(quarter_return(&caller.db, entity, quarter).await?))
}

pub(crate) async fn read(caller: Caller) -> Response {
    let result = async {
        let quarter = asked_quarter(&caller)?;
        let entity = seller(&caller).await?;
        answer(&caller, &entity, quarter).await
    }
    .await;
    reply(result, "Failed to fetch the One-Stop Shop return")
}

pub(crate) async fn mark_filed(
    caller: Caller,
    State(state): State<BooksState>,
    headers: HeaderMap,
    body: Bytes,
) -> Response {
    let result = async {
        let (quarter, filed) = filing_of(&headers, &body)?;
        set_filed(&caller, &state, quarter, filed).await
    }
    .await;
    reply(result, "Failed to update the One-Stop Shop return")
}

async fn set_filed(caller: &Caller, state: &BooksState, quarter: Quarter, filed: bool) -> Reply {
    let mut entity = seller(caller).await?;
    let id = entity["id"].as_str().unwrap_or_default().to_owned();
    let before = filed_quarters(entity.get("jurisdictionSettings"));
    let next = with_filed(entity.get("jurisdictionSettings"), quarter, filed);
    let after = filed_quarters(Some(&next));
    if before != after {
        differences::store(&caller.db, &id, &next).await?;
        let mut changes = Map::new();
        changes.insert("ossFiled".into(), change(json!(before), json!(after)));
        write_accounting_audit(
            caller,
            &caller.db,
            AuditInput {
                accounting_entity_id: Some(&id),
                entity_type: "accounting_settings",
                entity_id: &id,
                action: "updated",
                changes: Some(changes),
            },
        )
        .await;
        caller.publish(
            state,
            ACCOUNTING_SETTINGS_UPDATED,
            &id,
            json!({ "entityId": id, "oss": next["oss"] }),
        );
        entity["jurisdictionSettings"] = next;
    }
    answer(caller, &entity, quarter).await
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_last_finished_quarter() {
        let key = |day: &str| last_finished(day).ok().map(Quarter::key);
        assert_eq!(key("2026-12-27T10:00:00.000Z").as_deref(), Some("2026-Q3"));
        assert_eq!(key("2027-01-02T10:00:00.000Z").as_deref(), Some("2026-Q4"));
        assert_eq!(key("2027-04-01T10:00:00.000Z").as_deref(), Some("2027-Q1"));
    }

    #[test]
    fn a_quarter_is_checked() {
        assert!(quarter_of(Some(2026), Some(0)).is_err());
        assert!(quarter_of(Some(2020), Some(1)).is_err());
        assert!(quarter_of(None, Some(1)).is_err());
        assert!(quarter_of(Some(2026), Some(4)).is_ok());
    }
}
