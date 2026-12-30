//! `GET|POST /api/invoices/:id/peppol` (Rust only, edition feature
//! `books-peppol`): an invoice or credit note as an e-invoice over Peppol.
//!
//! `GET` says whether it can go: the receiver on the network and what the
//! document still lacks. `POST` sends it: a draft is finalized first, as
//! e-mailing does, the e-invoice is stored and goes to the access point. What
//! the access point can't take in now is tried again by `weldsuite cron
//! books-peppol`.

use std::collections::HashMap;

use axum::body::Bytes;
use axum::extract::{Path, State};
use axum::response::Response;
use http::HeaderMap;
use sea_orm::{ColumnTrait, DbErr, EntityTrait, QueryFilter, QuerySelect};
use serde_json::{Value, json};
use weldsuite_books_domain::accounting_entity::load_invoice_entity;
use weldsuite_books_domain::address::normalize_postal_address;
use weldsuite_books_domain::compliance::kor_applies;
use weldsuite_books_domain::currency::to_base_currency;
use weldsuite_books_domain::http::{
    BooksState, Caller, Refusal, Reply, json_of, now_ms, ok, reply,
};
use weldsuite_books_domain::js::parse_float;
use weldsuite_books_domain::peppol::ParticipantId;
use weldsuite_books_domain::peppol::access_point::{AccessPoint, AccessPointError};
use weldsuite_books_domain::peppol::messages::{
    Connection, Message, Outgoing, QueueError, StoreError, attempt, message_json, of_invoice,
    queue, registration_of, sync_due,
};
use weldsuite_books_domain::peppol::participant::legal_registration;
use weldsuite_books_domain::peppol::receiver::{Contact, Receiver, find};
use weldsuite_books_domain::peppol::settings::PeppolSettings;
use weldsuite_books_domain::peppol::ubl::{
    Address, Category, Document, Line, Party, Problem, problems, scaled, write,
};
use weldsuite_books_domain::simple_pdf;
use weldsuite_db::orm;
use weldsuite_schema::tenant::tax_rates;

use super::view::{decimal, invoice_document};
use crate::finalize::{load_invoice, load_items};
use crate::invoices::actions::mark_sent;
use crate::persist::{owned, text};

fn filled(row: &Value, key: &str) -> Option<String> {
    owned(row, key)
        .map(|v| v.trim().to_owned())
        .filter(|v| !v.is_empty())
}

fn cents(row: &Value, key: &str) -> i64 {
    scaled(&decimal(row.get(key), "0"), 2)
        .and_then(|c| i64::try_from(c).ok())
        .unwrap_or(0)
}

fn day(row: &Value, key: &str) -> Option<String> {
    text(row, key).and_then(|t| t.get(..10)).map(str::to_owned)
}

fn address(value: Option<&Value>) -> Address {
    let normal = normalize_postal_address(value).unwrap_or(Value::Null);
    Address {
        line1: filled(&normal, "line1"),
        line2: filled(&normal, "line2"),
        city: filled(&normal, "city"),
        postal_code: filled(&normal, "postalCode"),
        country: filled(&normal, "country"),
    }
}

/// A company's number in its country's register, as an e-invoice names it.
fn registration(country: Option<&str>, number: Option<&str>) -> Option<(Option<String>, String)> {
    legal_registration(country.unwrap_or_default(), number?)
        .map(|(scheme, number)| (scheme.map(str::to_owned), number))
}

fn compact_vat(number: Option<String>) -> Option<String> {
    number
        .map(|n| {
            n.chars()
                .filter(char::is_ascii_alphanumeric)
                .collect::<String>()
                .to_uppercase()
        })
        .filter(|n| n.len() > 4 && n.bytes().take(2).all(|b: u8| b.is_ascii_alphabetic()))
}

/// The lines, with the VAT category of the rate each was given.
async fn lines(caller: &Caller, items: &[Value], small_business: bool) -> Result<Vec<Line>, DbErr> {
    let ids: Vec<String> = items
        .iter()
        .filter_map(|i| filled(i, "taxRateId"))
        .collect();
    let codes: HashMap<String, Option<String>> = if ids.is_empty() {
        HashMap::new()
    } else {
        tax_rates::Entity::find()
            .select_only()
            .column(tax_rates::Column::Id)
            .column(tax_rates::Column::TaxCategoryCode)
            .filter(tax_rates::Column::Id.is_in(ids))
            .into_tuple::<(String, Option<String>)>()
            .all(&orm(&caller.db))
            .await?
            .into_iter()
            .collect()
    };
    Ok(items
        .iter()
        .map(|item| {
            let rate = cents(item, "taxRate");
            let code = filled(item, "taxRateId").and_then(|id| codes.get(&id).cloned().flatten());
            Line {
                description: filled(item, "description").unwrap_or_else(|| "-".to_owned()),
                quantity: decimal(item.get("quantity"), "1"),
                unit: filled(item, "unit"),
                unit_price: decimal(item.get("unitPrice"), "0"),
                net: cents(item, "lineTotal"),
                tax: cents(item, "taxAmount"),
                rate,
                category: Category::of(code.as_deref(), rate, small_business),
            }
        })
        .collect())
}

/// The invoice a credit note credits: its number and date.
async fn credited(
    caller: &Caller,
    invoice: &Value,
) -> Result<Option<(String, Option<String>)>, DbErr> {
    let Some(id) = filled(invoice, "creditNoteForInvoiceId") else {
        return Ok(None);
    };
    let row = load_invoice(&caller.db, &id).await?;
    Ok(row.and_then(|row| Some((filled(&row, "invoiceNumber")?, day(&row, "issueDate")))))
}

/// The VAT in the entity's euros, for a document in another currency.
#[allow(clippy::cast_possible_truncation, reason = "cents of an invoice")]
fn tax_in_euro(entity: &Value, invoice: &Value, currency: &str) -> Option<i64> {
    if currency == "EUR" || text(entity, "baseCurrency") != Some("EUR") {
        return None;
    }
    let rate = parse_float(&decimal(invoice.get("exchangeRate"), "1"));
    let tax = parse_float(&decimal(invoice.get("taxTotal"), "0"));
    Some((to_base_currency(tax, rate) * 100.0).round() as i64)
}

/// The invoice as an e-invoice has it, without the PDF.
async fn document(
    caller: &Caller,
    entity: &Value,
    invoice: &Value,
    items: &[Value],
    contact: &Contact,
    sender: ParticipantId,
    receiver: ParticipantId,
) -> Result<Document, DbErr> {
    let credit_note = text(invoice, "type") == Some("credit_note");
    let small_business = kor_applies(entity, invoice);
    let nothing = Value::Null;
    let part = |key: &str| entity.get(key).unwrap_or(&nothing);
    let (tax_ids, bank, reach) = (part("taxIdentifiers"), part("bankDetails"), part("contact"));
    let currency = filled(invoice, "currency")
        .or_else(|| filled(entity, "baseCurrency"))
        .unwrap_or_else(|| "EUR".to_owned())
        .to_uppercase();
    let mut seller_address = address(entity.get("address"));
    if seller_address.country.is_none() {
        seller_address.country = filled(entity, "jurisdictionCode");
    }
    let known = address(contact.address.as_ref());
    let buyer_vat = compact_vat(contact.vat.clone());
    let mut buyer_address = match address(invoice.get("billingAddress")) {
        empty if empty == Address::default() => known.clone(),
        given => given,
    };
    if buyer_address.country.is_none() {
        buyer_address.country = known.country.or_else(|| {
            buyer_vat
                .as_deref()
                .and_then(|v| v.get(..2))
                .map(str::to_owned)
        });
    }
    let shipped = address(invoice.get("shippingAddress"));
    Ok(Document {
        credit_note,
        number: filled(invoice, "invoiceNumber").unwrap_or_default(),
        issue_date: day(invoice, "issueDate").unwrap_or_default(),
        due_date: if credit_note {
            None
        } else {
            day(invoice, "dueDate")
        },
        reference: filled(invoice, "reference"),
        note: filled(invoice, "notes"),
        tax_in_euro: tax_in_euro(entity, invoice, &currency),
        currency,
        seller: Party {
            endpoint: sender,
            name: filled(entity, "legalName")
                .or_else(|| filled(entity, "name"))
                .unwrap_or_default(),
            registration: registration(
                Some(text(entity, "jurisdictionCode").unwrap_or("NL")),
                filled(tax_ids, "registrationNumber").as_deref(),
            ),
            address: seller_address,
            vat: compact_vat(filled(tax_ids, "vatNumber")),
            email: filled(reach, "email"),
            phone: filled(reach, "phone"),
        },
        buyer: Party {
            endpoint: receiver,
            name: contact
                .name
                .clone()
                .or_else(|| filled(invoice, "contactName"))
                .unwrap_or_default(),
            registration: registration(
                buyer_address.country.as_deref(),
                contact.registration.as_deref(),
            ),
            vat: buyer_vat,
            email: filled(invoice, "contactEmail"),
            phone: None,
            address: buyer_address.clone(),
        },
        delivery: Some(shipped).filter(|a| a.country.is_some() && *a != buyer_address),
        iban: filled(bank, "iban").map(|i| i.replace(' ', "")),
        bic: filled(bank, "bic"),
        lines: lines(caller, items, small_business).await?,
        total: cents(invoice, "total"),
        paid: cents(invoice, "amountPaid"),
        credits: credited(caller, invoice).await?,
        small_business,
        pdf: None,
    })
}

/// An invoice with everything its e-invoice is made of.
struct Loaded {
    invoice: Value,
    items: Vec<Value>,
    entity: Value,
    contact: Contact,
}

impl Loaded {
    async fn of(caller: &Caller, state: &BooksState, id: &str) -> Result<Self, Refusal> {
        let db = &caller.db;
        let Some(invoice) = load_invoice(db, id).await? else {
            return Err(Refusal::not_found("Invoice", id));
        };
        let entity_id = text(&invoice, "entityId").unwrap_or_default();
        let keyring = caller.keyring(state);
        let entity = load_invoice_entity(db, entity_id, Some(&keyring))
            .await
            .map_err(|error| Refusal::Internal(error.to_string()))?
            .ok_or_else(|| Refusal::not_found("Entity", entity_id))?;
        Ok(Self {
            items: load_items(db, id, false).await?,
            contact: Contact::load(db, text(&invoice, "contactId")).await?,
            entity,
            invoice,
        })
    }

    fn credit_note(&self) -> bool {
        text(&self.invoice, "type") == Some("credit_note")
    }

    async fn document(
        &self,
        caller: &Caller,
        connection: &Connection,
        receiver: &ParticipantId,
    ) -> Result<Document, Refusal> {
        let sender = ParticipantId::parse(&connection.registration.participant_id)
            .ok_or_else(|| Refusal::Internal("The registration has no valid id".to_owned()))?;
        Ok(document(
            caller,
            &self.entity,
            &self.invoice,
            &self.items,
            &self.contact,
            sender,
            receiver.clone(),
        )
        .await?)
    }
}

fn codes(found: &[Problem]) -> Value {
    json!(found.iter().map(|p| p.code()).collect::<Vec<_>>())
}

fn away(error: &AccessPointError) -> Refusal {
    tracing::warn!(%error, "peppol: the access point can't be asked");
    Refusal::unavailable("The Peppol network can't be reached right now. Try again later.")
}

// ── GET ─────────────────────────────────────────────────────────────────────

pub(crate) async fn status(
    caller: Caller,
    State(state): State<BooksState>,
    Path(id): Path<String>,
) -> Response {
    reply(
        peppol_status(&caller, &state, &id).await,
        "Failed to look up the e-invoice",
    )
}

pub(crate) async fn peppol_status(caller: &Caller, state: &BooksState, id: &str) -> Reply {
    let loaded = Loaded::of(caller, state, id).await?;
    let entity_id = text(&loaded.invoice, "entityId").unwrap_or_default();
    let sent = of_invoice(&caller.db, id).await?;
    let messages: Vec<Value> = sent.iter().map(message_json).collect();
    let registration = registration_of(&caller.db, entity_id).await?;
    let mut out = json!({
        "configured": AccessPoint::from_env(&state.env, caller.http(state)).is_some(),
        "registration": registration.map(|r| json!({ "participantId": r.participant_id, "status": r.status })),
        "receiver": null,
        "lookupFailed": false,
        "problems": [],
        "canSend": false,
        "messages": messages,
    });
    // One that went out has nothing left to look up.
    let open = !sent
        .iter()
        .any(|m| m.direction == "out" && m.status != "failed");
    if open
        && text(&loaded.invoice, "status") != Some("cancelled")
        && let Some(connection) = Connection::of_entity(caller, state, entity_id).await?
    {
        let receiver = match find(&connection, &loaded.contact.ids()).await {
            Ok(receiver) => receiver,
            Err(error) => {
                tracing::warn!(%error, "peppol: a receiver can't be looked up");
                out["lookupFailed"] = json!(true);
                None
            }
        };
        // What the document lacks doesn't depend on who gets it.
        let to = receiver.as_ref().map_or_else(
            || ParticipantId {
                scheme: ParticipantId::KVK.to_owned(),
                value: "0".to_owned(),
            },
            |r| r.id.clone(),
        );
        let found = problems(&loaded.document(caller, &connection, &to).await?);
        out["canSend"] = json!(
            found.is_empty()
                && receiver
                    .as_ref()
                    .is_some_and(|r| r.takes(loaded.credit_note()))
        );
        out["problems"] = codes(&found);
        out["receiver"] = receiver.map_or(Value::Null, |r| r.to_json());
    }
    Ok(ok(out))
}

// ── POST ────────────────────────────────────────────────────────────────────

pub(crate) async fn send(
    caller: Caller,
    State(state): State<BooksState>,
    Path(id): Path<String>,
    headers: HeaderMap,
    body: Bytes,
) -> Response {
    let result = async {
        let body = if body.is_empty() {
            Value::Null
        } else {
            json_of(&headers, &body)?
        };
        let to = match body.get("receiverId").filter(|v| !v.is_null()) {
            None => None,
            Some(value) => Some(
                value
                    .as_str()
                    .and_then(ParticipantId::parse)
                    .ok_or_else(|| Refusal::bad_request("receiverId must be a Peppol id"))?,
            ),
        };
        send_invoice(&caller, &state, &id, to).await
    }
    .await;
    reply(result, "Failed to send the e-invoice")
}

/// The receiver, on the network and taking this kind of document.
async fn receiver_of(
    connection: &Connection,
    loaded: &Loaded,
    to: Option<ParticipantId>,
) -> Result<Receiver, Refusal> {
    let ids = to.map_or_else(|| loaded.contact.ids(), |id| vec![id]);
    let receiver = find(connection, &ids)
        .await
        .map_err(|error| away(&error))?
        .ok_or_else(|| {
            Refusal::bad_request(
                "The customer has no Peppol ID, chamber of commerce number or VAT number to find it by",
            )
        })?;
    if !receiver.found.registered {
        return Err(Refusal::bad_request(
            "The customer can't receive e-invoices over Peppol",
        ));
    }
    if !receiver.takes(loaded.credit_note()) {
        return Err(Refusal::bad_request(
            "The customer doesn't take this kind of document over Peppol",
        ));
    }
    Ok(receiver)
}

fn incomplete(found: &[Problem]) -> Refusal {
    Refusal::bad_request_with(
        "The invoice is missing something an e-invoice needs",
        json!({ "problems": codes(found) }),
    )
}

pub(crate) async fn send_invoice(
    caller: &Caller,
    state: &BooksState,
    id: &str,
    to: Option<ParticipantId>,
) -> Reply {
    let mut loaded = Loaded::of(caller, state, id).await?;
    let status = text(&loaded.invoice, "status")
        .unwrap_or_default()
        .to_owned();
    if status == "cancelled" {
        return Err(Refusal::bad_request("A cancelled invoice cannot be sent"));
    }
    let entity_id = owned(&loaded.invoice, "entityId").unwrap_or_default();
    let Some(connection) = Connection::of_entity(caller, state, &entity_id).await? else {
        return Err(Refusal::bad_request(
            "This company is not registered on Peppol yet. Register it in the WeldBooks settings.",
        ));
    };
    if caller.buckets(state).file_stores().is_none() {
        return Err(Refusal::unavailable("File storage is not configured"));
    }
    if let Some(earlier) = of_invoice(&caller.db, id)
        .await?
        .into_iter()
        .find(|m| m.direction == "out" && m.status != "failed")
    {
        return Err(already(&earlier));
    }
    // Everything that can be refused, before a draft is finalized.
    let receiver = receiver_of(&connection, &loaded, to).await?;
    let found = problems(&loaded.document(caller, &connection, &receiver.id).await?);
    if !found.is_empty() {
        return Err(incomplete(&found));
    }
    if status == "draft" || status == "finalized" {
        mark_sent(caller, state, id).await.map_err(Refusal::from)?;
        loaded = Loaded::of(caller, state, id).await?;
    }
    let mut doc = loaded.document(caller, &connection, &receiver.id).await?;
    if PeppolSettings::of(loaded.entity.get("jurisdictionSettings")).attach_pdf
        && let Some(view) = invoice_document(
            &caller.db,
            &caller.keyring(state),
            &loaded.invoice,
            &loaded.items,
            now_ms(),
        )
        .await?
    {
        doc.pdf = Some(simple_pdf::render(&view.pdf));
    }
    let ubl = write(&doc).map_err(|found| incomplete(&found))?;
    let queued = queue(
        caller,
        state,
        &connection,
        Outgoing {
            invoice_id: id,
            credit_note: doc.credit_note,
            number: &doc.number,
            receiver: &receiver.id,
            ubl,
        },
    )
    .await
    .map_err(|error| match error {
        QueueError::Already(earlier) => already(&earlier),
        QueueError::Store(StoreError::NoStorage) => {
            Refusal::unavailable("File storage is not configured")
        }
        QueueError::Store(StoreError::Failed(error)) => {
            tracing::error!(error, "peppol: the e-invoice could not be stored");
            Refusal::unavailable("The e-invoice could not be stored")
        }
        QueueError::Database(error) => Refusal::Database(error),
    })?;
    let message = attempt(caller, state, &connection, &queued.id)
        .await?
        .unwrap_or(queued);
    sync_due(caller, state).await;
    let mut out = load_invoice(&caller.db, id).await?.unwrap_or(Value::Null);
    out["peppol"] = message_json(&message);
    Ok(ok(out))
}

fn already(earlier: &Message) -> Refusal {
    Refusal::conflict_with(
        "This invoice was already sent over Peppol",
        json!({ "peppol": message_json(earlier) }),
    )
}
