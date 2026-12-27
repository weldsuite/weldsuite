//! `/api/vat-returns/order-vat`: the VAT of webshop orders that was booked
//! but is missing from the VAT return, and sales to EU businesses missing from
//! box 3b and the ICP
//! ([`weldsuite_books_domain::order_vat_repair`]).
//!
//! - `GET /`: the invoices and credit notes, with why one can't be added.
//! - `POST /`: adds the VAT of the ones in periods that are not filed yet;
//!   answers the number of changed documents and what is left.

use axum::extract::State;
use axum::response::Response;
use serde_json::{Map, Value, json};
use weldsuite_books_domain::entity_context::resolve_entity_id;
use weldsuite_books_domain::guards::{AuditInput, change, write_accounting_audit};
use weldsuite_books_domain::http::{BooksState, Caller, Refusal, Reply, ok, reply};
use weldsuite_books_domain::order_vat_repair::{Missing, find, repair};
use weldsuite_books_domain::posting::PostError;
use weldsuite_catalogs::entity_events::INVOICE_UPDATED;

use crate::vat_returns::{entity_row, has_feature};

fn refusal(error: &PostError) -> Refusal {
    match error.user_message() {
        Some(message) => Refusal::bad_request(message),
        None => Refusal::Internal(error.to_string()),
    }
}

/// The entity of the request, one that files this VAT return.
async fn entity_of(caller: &Caller) -> Result<String, Refusal> {
    let Some(id) = resolve_entity_id(caller).await? else {
        return Err(Refusal::bad_request("No accounting entity resolved"));
    };
    let Some(entity) = entity_row(&caller.db, &id, true).await? else {
        return Err(Refusal::not_found("Entity", &id));
    };
    if !has_feature(entity["jurisdictionCode"].as_str(), "vatReturn") {
        return Err(Refusal::bad_request(
            "This entity's jurisdiction has no Dutch VAT return",
        ));
    }
    Ok(id)
}

fn documents(found: &[Missing]) -> Value {
    found.iter().map(Missing::to_json).collect()
}

pub(crate) async fn read(caller: Caller) -> Response {
    let result = async {
        let entity_id = entity_of(&caller).await?;
        let found = find(&caller.db, &entity_id)
            .await
            .map_err(|error| refusal(&error))?;
        Ok(ok(json!({ "documents": documents(&found) })))
    }
    .await;
    reply(result, "Failed to check the VAT of webshop orders")
}

pub(crate) async fn add(caller: Caller, State(state): State<BooksState>) -> Response {
    reply(
        add_missing(&caller, &state).await,
        "Failed to add the VAT of webshop orders",
    )
}

async fn add_missing(caller: &Caller, state: &BooksState) -> Reply {
    let entity_id = entity_of(caller).await?;
    let found = find(&caller.db, &entity_id)
        .await
        .map_err(|error| refusal(&error))?;
    let done = repair(&caller.db, &entity_id, &found)
        .await
        .map_err(|error| refusal(&error))?;
    for missing in found.iter().filter(|m| done.contains(&m.id)) {
        let amounts = missing.to_json();
        let mut changes = Map::new();
        changes.insert(
            "vatReturnTaxableAmount".into(),
            change(Value::Null, amounts["taxableAmount"].clone()),
        );
        changes.insert(
            "vatReturnTaxAmount".into(),
            change(Value::Null, amounts["taxAmount"].clone()),
        );
        if let Some(number) = &missing.vat_number {
            changes.insert(
                "contactTaxNumber".into(),
                change(Value::Null, json!(number)),
            );
        }
        write_accounting_audit(
            caller,
            &caller.db,
            AuditInput {
                accounting_entity_id: Some(&entity_id),
                entity_type: "invoice",
                entity_id: &missing.id,
                action: "updated",
                changes: Some(changes),
            },
        )
        .await;
        caller.publish(
            state,
            INVOICE_UPDATED,
            &missing.id,
            json!({ "id": missing.id }),
        );
    }
    let left = find(&caller.db, &entity_id)
        .await
        .map_err(|error| refusal(&error))?;
    Ok(ok(
        json!({ "added": done.len(), "documents": documents(&left) }),
    ))
}
