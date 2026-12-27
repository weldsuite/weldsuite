//! `/api/vat-returns/eu-kor`: the quarterly turnover statement of the
//! small-business scheme in other EU countries
//! ([`weldsuite_books_domain::eu_kor`]). WeldBooks calculates it from the
//! booked invoices on request; the user copies it to the Belastingdienst's
//! portal and marks the quarter as filed.
//!
//! - `GET /?year=&quarter=`: the statement; the last finished quarter when
//!   left out.
//! - `POST /mark-filed` `{ year, quarter, filed }`.

use axum::body::Bytes;
use axum::extract::State;
use axum::response::Response;
use http::HeaderMap;
use serde_json::{Map, Value, json};
use weldsuite_books_domain::differences;
use weldsuite_books_domain::entity_context::resolve_entity_id;
use weldsuite_books_domain::eu_kor::{EuKorSettings, statement};
use weldsuite_books_domain::guards::{AuditInput, change, write_accounting_audit};
use weldsuite_books_domain::http::{BooksState, Caller, Refusal, Reply, ok, reply};
use weldsuite_books_domain::oss::Quarter;
use weldsuite_catalogs::entity_events::ACCOUNTING_SETTINGS_UPDATED;

use crate::oss::{asked_quarter, filing_of};
use crate::vat_returns::entity_row;

/// The entity of the request, a Dutch one.
async fn seller(caller: &Caller) -> Result<Value, Refusal> {
    let Some(entity_id) = resolve_entity_id(caller).await? else {
        return Err(Refusal::bad_request("No accounting entity resolved"));
    };
    let Some(entity) = entity_row(&caller.db, &entity_id, true).await? else {
        return Err(Refusal::not_found("Entity", &entity_id));
    };
    if entity["jurisdictionCode"] != "NL" {
        return Err(Refusal::bad_request(
            "The EU-KOR is for Dutch companies only",
        ));
    }
    Ok(entity)
}

pub(crate) async fn read(caller: Caller) -> Response {
    let result = async {
        let quarter = asked_quarter(&caller)?;
        let entity = seller(&caller).await?;
        Ok(ok(statement(&caller.db, &entity, quarter).await?))
    }
    .await;
    reply(result, "Failed to fetch the EU-KOR turnover statement")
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
    reply(result, "Failed to update the EU-KOR turnover statement")
}

async fn set_filed(caller: &Caller, state: &BooksState, quarter: Quarter, filed: bool) -> Reply {
    let mut entity = seller(caller).await?;
    let id = entity["id"].as_str().unwrap_or_default().to_owned();
    let before = EuKorSettings::of(entity.get("jurisdictionSettings"));
    let after = before.clone().with_filed(quarter, filed);
    if before != after {
        let next = after.stored_in(entity.get("jurisdictionSettings"));
        differences::store(&caller.db, &id, &next).await?;
        let mut changes = Map::new();
        changes.insert(
            "euKorFiled".into(),
            change(json!(before.filed), json!(after.filed)),
        );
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
            json!({ "entityId": id, "euKor": after.to_json() }),
        );
        entity["jurisdictionSettings"] = next;
    }
    Ok(ok(statement(&caller.db, &entity, quarter).await?))
}
