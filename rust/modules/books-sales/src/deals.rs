//! `GET` and `POST /api/invoices/from-deal/:dealId`: a WeldCRM deal
//! (`crm_opportunities`) in the books (ADR BOOKS-016).
//!
//! `GET` answers what the deal page shows: the invoices made for the deal,
//! who would be invoiced, and what can be: an accepted quote of the deal, the
//! deal's own lines, or its amount as one line. `POST` makes a draft invoice
//! from one of those, linked to the deal in `invoices.opportunity_id`. Sending
//! it is the invoice's own e-mail route.
//!
//! Permissions: `opportunities:read` next to WeldBooks' `invoices:read` or
//! `invoices:create`; without `opportunities:scope:all` only the caller's own
//! deals, as in WeldCRM.

use axum::body::Bytes;
use axum::extract::{Path, State};
use axum::response::Response;
use http::HeaderMap;
use sea_orm::{
    ActiveModelTrait, ActiveValue::Set, ColumnTrait, Condition, DbErr, EntityTrait, QueryFilter,
    QueryOrder, QuerySelect,
};
use serde_json::{Value, json};
use weldsuite_books_domain::contacts::load_contact_snapshot;
use weldsuite_books_domain::entity_context::{request_entity, resolve_requested_entity_id};
use weldsuite_books_domain::guards::{AuditInput, write_accounting_audit};
use weldsuite_books_domain::http::{
    BooksState, Caller, Refusal, Reply, created, json_of, ok, reply,
};
use weldsuite_books_domain::reminders::{cents_text, parse_cents};
use weldsuite_catalogs::entity_events::ACCOUNTING_CONTACT_CREATED;
use weldsuite_db::{PgPool, orm, utc_now};
use weldsuite_kit::generate_id;
use weldsuite_legal_entities::{can_see_entity, record_in_request_entity};
use weldsuite_schema::tenant::{
    companies, crm_opportunities, crm_quotes, invoices, parties, people,
};

use crate::body::{InvoiceInput, LineInput};
use crate::delivery::view::{decimal, quote_status};
use crate::errors::SalesError;
use crate::invoices::{numeric_text, row_json};
use crate::persist::{owned, text};
use crate::quotes::{
    FromQuote, invoice_from_quote, invoice_line, invoiced_percentage, named_line, price_line,
    terms_days,
};
use crate::time_billing::line_tax_rate;

/// How many of a deal's invoices and quotes are read.
const MAX_ROWS: u64 = 100;

/// What a deal can be invoiced from.
#[derive(Debug, Clone, PartialEq)]
pub(crate) enum Source {
    /// An accepted quote of the deal with a share left to invoice.
    Quote { id: String, left: f64 },
    /// The deal's own lines.
    Lines,
    /// The deal's amount, as one line.
    Amount,
}

/// The kind a request names (`source`).
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum Kind {
    Quote,
    Lines,
    Amount,
}

/// The checked body of `POST`.
#[derive(Debug, Default, PartialEq, Eq)]
pub(crate) struct FromDeal {
    pub entity_id: Option<String>,
    pub source: Option<Kind>,
    pub quote_id: Option<String>,
}

pub(crate) fn read_from_deal(body: &Value) -> Result<FromDeal, Refusal> {
    let fields = match body {
        Value::Null => return Ok(FromDeal::default()),
        Value::Object(fields) => fields,
        _ => return Err(Refusal::bad_request("The body must be an object")),
    };
    let id = |key: &str| match fields.get(key).filter(|v| !v.is_null()) {
        None => Ok(None),
        Some(Value::String(s)) if !s.is_empty() && s.len() <= 30 => Ok(Some(s.clone())),
        Some(_) => Err(Refusal::bad_request(format!("{key} must be an id"))),
    };
    let quote_id = id("quoteId")?;
    let source = match fields.get("source").filter(|v| !v.is_null()) {
        None => quote_id.as_ref().map(|_| Kind::Quote),
        Some(value) => Some(match value.as_str() {
            Some("quote") => Kind::Quote,
            Some("lines") => Kind::Lines,
            Some("amount") => Kind::Amount,
            _ => {
                return Err(Refusal::bad_request(
                    "source must be quote, lines or amount",
                ));
            }
        }),
    };
    Ok(FromDeal {
        entity_id: id("entityId")?,
        source,
        quote_id,
    })
}

/// The live deal, when the caller may see it.
async fn load_deal(caller: &Caller, id: &str) -> Result<Option<crm_opportunities::Model>, DbErr> {
    let mut find = crm_opportunities::Entity::find_by_id(id.to_owned())
        .filter(crm_opportunities::Column::DeletedAt.is_null());
    // A trusted in-process caller has no member behind it.
    if let Some(user) = caller
        .user()
        .filter(|_| !caller.can("opportunities:scope:all"))
    {
        find = find.filter(crm_opportunities::Column::OwnerId.eq(user));
    }
    find.one(&orm(&caller.db)).await
}

/// Who a deal is for: the CRM ids it carries, best first. `customer_id` is
/// the company; older rows and imports hold a person or a WeldBooks contact.
fn deal_customers(deal: &crm_opportunities::Model) -> Vec<String> {
    let mut ids: Vec<String> = Vec::new();
    for id in [
        deal.counterparty_id.as_deref(),
        Some(deal.customer_id.as_str()),
        deal.primary_person_id.as_deref(),
        deal.primary_contact_id.as_deref(),
    ]
    .into_iter()
    .flatten()
    .filter(|id| !id.is_empty())
    {
        if !ids.iter().any(|known| known == id) {
            ids.push(id.to_owned());
        }
    }
    ids
}

/// The WeldBooks contact of a deal, when its customer has one.
async fn deal_party(
    db: &PgPool,
    deal: &crm_opportunities::Model,
) -> Result<Option<parties::Model>, DbErr> {
    for id in deal_customers(deal) {
        let found = parties::Entity::find()
            .filter(parties::Column::DeletedAt.is_null())
            .filter(
                Condition::any()
                    .add(parties::Column::Id.eq(id.as_str()))
                    .add(parties::Column::CompanyId.eq(id.as_str()))
                    .add(parties::Column::PersonId.eq(id.as_str())),
            )
            .order_by_asc(parties::Column::CreatedAt)
            .one(&orm(db))
            .await?;
        if found.is_some() {
            return Ok(found);
        }
        if crm_customer(db, &id).await?.is_some() {
            // The deal's customer is this company or person, it only has no
            // contact yet: never fall through to someone else.
            return Ok(None);
        }
    }
    Ok(None)
}

/// A live CRM company or person.
struct CrmCustomer {
    id: String,
    company: bool,
    name: String,
    email: Option<String>,
    address: Option<Value>,
}

async fn crm_customer(db: &PgPool, id: &str) -> Result<Option<CrmCustomer>, DbErr> {
    let company = companies::Entity::find_by_id(id.to_owned())
        .filter(companies::Column::DeletedAt.is_null())
        .one(&orm(db))
        .await?;
    if let Some(company) = company {
        return Ok(Some(CrmCustomer {
            id: company.id,
            company: true,
            name: company.display_name,
            email: company.email,
            address: company.primary_address,
        }));
    }
    let person = people::Entity::find_by_id(id.to_owned())
        .filter(people::Column::DeletedAt.is_null())
        .one(&orm(db))
        .await?;
    Ok(person.map(|person| CrmCustomer {
        id: person.id,
        company: false,
        name: person.display_name,
        email: person.email,
        address: person.primary_address,
    }))
}

async fn deal_crm_customer(
    db: &PgPool,
    deal: &crm_opportunities::Model,
) -> Result<Option<CrmCustomer>, DbErr> {
    for id in deal_customers(deal) {
        let found = crm_customer(db, &id).await?;
        if found.is_some() {
            return Ok(found);
        }
    }
    Ok(None)
}

/// The deal's WeldBooks contact; its CRM company or person becomes one when
/// it is invoiced for the first time.
async fn ensure_party(
    caller: &Caller,
    state: &BooksState,
    deal: &crm_opportunities::Model,
) -> Result<parties::Model, Refusal> {
    let db = &caller.db;
    if let Some(party) = deal_party(db, deal).await? {
        return Ok(party);
    }
    let Some(customer) = deal_crm_customer(db, deal).await? else {
        return Err(Refusal::bad_request("The deal has no customer to invoice"));
    };
    let now = utc_now();
    let kind = if customer.company {
        "company"
    } else {
        "person"
    };
    let party = parties::ActiveModel {
        id: Set(generate_id("acn")),
        kind: Set(Some(kind.to_owned())),
        role: Set("customer".to_owned()),
        display_name: Set(Some(customer.name.clone())),
        company_id: Set(customer.company.then(|| customer.id.clone())),
        person_id: Set((!customer.company).then(|| customer.id.clone())),
        billing_address: Set(customer.address),
        owner_id: Set(caller.user().map(str::to_owned)),
        created_at: Set(now),
        updated_at: Set(now),
        ..Default::default()
    }
    .insert(&orm(db))
    .await?;
    write_accounting_audit(
        caller,
        db,
        AuditInput {
            accounting_entity_id: None,
            entity_type: "accounting_contact",
            entity_id: &party.id,
            action: "created",
            changes: None,
        },
    )
    .await;
    caller.publish(
        state,
        ACCOUNTING_CONTACT_CREATED,
        &party.id,
        json!({
            "id": party.id,
            "displayName": party.display_name,
            "kind": party.kind,
            "role": party.role,
            "companyId": party.company_id,
            "personId": party.person_id,
        }),
    );
    Ok(party)
}

/// The deal's live quotes, newest first.
async fn deal_quotes(db: &PgPool, deal_id: &str) -> Result<Vec<Value>, DbErr> {
    crm_quotes::Entity::find()
        .filter(crm_quotes::Column::OpportunityId.eq(deal_id))
        .filter(crm_quotes::Column::DeletedAt.is_null())
        .order_by_desc(crm_quotes::Column::CreatedAt)
        .order_by_desc(crm_quotes::Column::Id)
        .limit(MAX_ROWS)
        .all(&orm(db))
        .await?
        .into_iter()
        .map(row_json)
        .collect()
}

fn deal_lines(deal: &crm_opportunities::Model) -> Vec<Value> {
    deal.line_items
        .as_ref()
        .and_then(Value::as_array)
        .map(|lines| lines.iter().map(named_line).collect())
        .unwrap_or_default()
}

/// The sum of lines before tax, in cents; `None` when one can't be read.
fn lines_total(lines: &[Value]) -> Option<i64> {
    lines
        .iter()
        .enumerate()
        .map(|(i, line)| price_line(line, i).ok().map(|priced| priced.total))
        .sum()
}

/// What the deal can be invoiced from, the best first, each with how it is
/// shown.
async fn sources(
    db: &PgPool,
    deal: &crm_opportunities::Model,
    quotes: &[Value],
    now_ms: i64,
) -> Result<Vec<(Source, Value)>, DbErr> {
    let mut out = Vec::new();
    for quote in quotes {
        if quote_status(quote, now_ms).0 != "accepted" {
            continue;
        }
        let left = 100.0 - invoiced_percentage(db, quote).await?;
        if left <= 0.01 || text(quote, "status") == Some("invoiced") {
            continue;
        }
        out.push((
            Source::Quote {
                id: owned(quote, "id").unwrap_or_default(),
                left,
            },
            json!({
                "source": "quote",
                "quoteId": quote["id"],
                "quoteNumber": quote["quoteNumber"],
                "name": quote["name"],
                "subtotal": quote["subtotal"],
                "currency": quote["currency"],
                "percentageLeft": (left * 100.0).round() / 100.0,
            }),
        ));
    }
    let lines = deal_lines(deal);
    if !lines.is_empty() {
        out.push((
            Source::Lines,
            json!({
                "source": "lines",
                "lineCount": lines.len(),
                "subtotal": lines_total(&lines).map(cents_text),
                "currency": deal.currency,
            }),
        ));
    }
    let amount = numeric_text::<2>(&deal.amount);
    if parse_cents(&amount).is_some_and(|cents| cents > 0) {
        out.push((
            Source::Amount,
            json!({ "source": "amount", "subtotal": amount, "currency": deal.currency }),
        ));
    }
    Ok(out)
}

/// The invoices of the deal: the ones linked to it and the ones made from its
/// quotes before the link existed, in the entities the request may read.
async fn deal_invoices(
    caller: &Caller,
    deal_id: &str,
    quotes: &[Value],
) -> Result<Vec<invoices::Model>, DbErr> {
    let request = request_entity(caller).await?;
    let access = request.access();
    let quote_ids: Vec<String> = quotes.iter().filter_map(|q| owned(q, "id")).collect();
    let mut find = invoices::Entity::find()
        .filter(invoices::Column::DeletedAt.is_null())
        .filter(
            Condition::any()
                .add(invoices::Column::OpportunityId.eq(deal_id))
                .add_option(
                    (!quote_ids.is_empty()).then(|| invoices::Column::QuoteId.is_in(quote_ids)),
                ),
        );
    if !access.uniform {
        let ids: Vec<String> = access
            .entity_ids()
            .filter(|id| {
                can_see_entity(access, Some(id)) && record_in_request_entity(&request, Some(id))
            })
            .map(str::to_owned)
            .collect();
        find = find.filter(invoices::Column::EntityId.is_in(ids));
    }
    find.order_by_desc(invoices::Column::CreatedAt)
        .order_by_desc(invoices::Column::Id)
        .limit(MAX_ROWS)
        .all(&orm(&caller.db))
        .await
}

// ── GET ─────────────────────────────────────────────────────────────────────

pub(crate) async fn overview(caller: Caller, Path(deal_id): Path<String>) -> Response {
    reply(
        deal_overview(&caller, &deal_id).await,
        "Failed to fetch the deal's invoices",
    )
}

pub(crate) async fn deal_overview(caller: &Caller, deal_id: &str) -> Reply {
    let db = &caller.db;
    let Some(deal) = load_deal(caller, deal_id).await? else {
        return Err(Refusal::not_found("Opportunity", deal_id));
    };
    let quotes = deal_quotes(db, deal_id).await?;
    let contact = if let Some(party) = deal_party(db, &deal).await? {
        let snapshot = load_contact_snapshot(db, Some(&party.id)).await?;
        json!({ "id": party.id, "name": snapshot.name, "email": snapshot.email })
    } else {
        deal_crm_customer(db, &deal).await?.map_or(
            Value::Null,
            |customer| json!({ "id": null, "name": customer.name, "email": customer.email }),
        )
    };
    let rows: Vec<Value> = deal_invoices(caller, deal_id, &quotes)
        .await?
        .into_iter()
        .map(|invoice| {
            let row = row_json(invoice)?;
            Ok(json!({
                "id": row["id"],
                "invoiceNumber": row["invoiceNumber"],
                "type": row["type"],
                "status": row["status"],
                "total": row["total"],
                "balanceDue": row["balanceDue"],
                "currency": row["currency"],
                "issueDate": row["issueDate"],
                "dueDate": row["dueDate"],
                "entityId": row["entityId"],
                "quoteId": row.get("quoteId"),
            }))
        })
        .collect::<Result<_, DbErr>>()?;
    let sources: Vec<Value> = sources(db, &deal, &quotes, caller.now_ms())
        .await?
        .into_iter()
        .map(|(_, shown)| shown)
        .collect();
    Ok(ok(json!({
        "contact": contact,
        "sources": sources,
        "invoices": rows,
    })))
}

// ── POST ────────────────────────────────────────────────────────────────────

pub(crate) async fn from_deal(
    caller: Caller,
    State(state): State<BooksState>,
    Path(deal_id): Path<String>,
    headers: HeaderMap,
    body: Bytes,
) -> Response {
    let result = async {
        let parsed = if body.is_empty() {
            Value::Null
        } else {
            json_of(&headers, &body)?
        };
        invoice_from_deal(&caller, &state, &deal_id, read_from_deal(&parsed)?)
            .await
            .map_err(Refusal::from)
    }
    .await;
    reply(result, "Failed to create invoice from deal")
}

/// The source the request names, or the best one. Without a name a deal that
/// has an invoice is refused, so a repeated call never bills it twice.
async fn choose(
    caller: &Caller,
    deal: &crm_opportunities::Model,
    body: &FromDeal,
) -> Result<Source, Refusal> {
    let db = &caller.db;
    let quotes = deal_quotes(db, &deal.id).await?;
    let offered = sources(db, deal, &quotes, caller.now_ms()).await?;
    let found = offered
        .into_iter()
        .map(|(source, _)| source)
        .find(|source| match (body.source, source) {
            (None, _)
            | (Some(Kind::Lines), Source::Lines)
            | (Some(Kind::Amount), Source::Amount) => true,
            (Some(Kind::Quote), Source::Quote { id, .. }) => {
                body.quote_id.as_ref().is_none_or(|named| named == id)
            }
            _ => false,
        });
    let Some(found) = found else {
        return Err(match body.source {
            Some(Kind::Quote) => {
                Refusal::conflict("The deal has no accepted quote left to invoice")
            }
            Some(Kind::Lines) => Refusal::bad_request("The deal has no lines to invoice"),
            Some(Kind::Amount) => Refusal::bad_request("The deal has no amount to invoice"),
            None => Refusal::bad_request("The deal has nothing to invoice"),
        });
    };
    if body.source.is_none() && !matches!(found, Source::Quote { .. }) {
        let billed = invoices::Entity::find()
            .filter(invoices::Column::DeletedAt.is_null())
            .filter(invoices::Column::Status.ne("cancelled"))
            .filter(
                Condition::any()
                    .add(invoices::Column::OpportunityId.eq(deal.id.as_str()))
                    .add(
                        invoices::Column::QuoteId
                            .is_in(quotes.iter().filter_map(|q| owned(q, "id"))),
                    ),
            )
            .one(&orm(db))
            .await?;
        if billed.is_some() {
            return Err(Refusal::conflict(
                "The deal is invoiced already; name a source to invoice it again",
            ));
        }
    }
    Ok(found)
}

pub(crate) async fn invoice_from_deal(
    caller: &Caller,
    state: &BooksState,
    deal_id: &str,
    body: FromDeal,
) -> Result<Response, SalesError> {
    let db = &caller.db;
    let Some(deal) = load_deal(caller, deal_id).await? else {
        return Err(Refusal::not_found("Opportunity", deal_id).into());
    };
    let source = choose(caller, &deal, &body).await?;
    let Some(entity_id) = resolve_requested_entity_id(caller, body.entity_id.as_deref()).await?
    else {
        return Err(Refusal::bad_request(
            "No accounting entity resolved — name one in entityId or configure a default entity.",
        )
        .into());
    };
    let raw = match &source {
        Source::Quote { .. } => Vec::new(),
        Source::Lines => deal_lines(&deal),
        Source::Amount => vec![json!({
            "description": deal.name,
            "quantity": 1,
            "unitPrice": numeric_text::<2>(&deal.amount),
        })],
    };
    // Read before the contact is made: a line that can't be invoiced leaves nothing behind.
    let mut items: Vec<LineInput> = raw
        .iter()
        .enumerate()
        .map(|(i, line)| invoice_line(line, 100.0, i))
        .collect::<Result<_, _>>()?;
    let party = ensure_party(caller, state, &deal).await?;

    if let Source::Quote { id, left } = source {
        return invoice_from_quote(
            caller,
            state,
            &id,
            FromQuote {
                entity_id: Some(entity_id),
                percentage: Some(left),
                fallback_contact_id: Some(party.id),
                opportunity_id: Some(deal.id),
                ..FromQuote::default()
            },
        )
        .await;
    }

    // A line without a rate of its own gets the customer's or the entity's
    // default rate, as invoiced hours do.
    let rate = line_tax_rate(db, &entity_id, &party).await?;
    let account = party
        .default_revenue_account_id
        .clone()
        .filter(|id| !id.is_empty());
    for (item, line) in items.iter_mut().zip(&raw) {
        let own_rate = !decimal(line.get("taxRate"), "").is_empty();
        if !own_rate && item.tax_rate_id.is_none() {
            item.tax_rate_id.clone_from(&rate);
        }
        if item.account_id.is_none() {
            item.account_id.clone_from(&account);
        }
    }
    let today = time::OffsetDateTime::now_utc();
    let days = terms_days(party.payment_terms.as_deref());
    let invoice = crate::invoices::write::create_in_entity(
        caller,
        state,
        InvoiceInput {
            status: Some("draft".to_owned()),
            contact_id: Some(party.id),
            issue_date: Some(weldsuite_events::iso_timestamp(today)),
            due_date: Some(weldsuite_events::iso_timestamp(
                today + time::Duration::days(days),
            )),
            currency: deal.currency,
            payment_terms_days: Some(f64::from(u32::try_from(days).unwrap_or(14))),
            items: Some(items),
            opportunity_id: Some(deal.id),
            ..InvoiceInput::default()
        },
        entity_id,
    )
    .await?;
    Ok(created(invoice))
}

#[cfg(test)]
mod db_tests;

#[cfg(test)]
#[allow(clippy::unwrap_used, reason = "tests")]
mod tests {
    use super::*;

    #[test]
    fn the_body_names_a_source() {
        assert_eq!(read_from_deal(&Value::Null).unwrap(), FromDeal::default());
        let read = read_from_deal(&json!({ "source": "lines", "entityId": "ent_1" })).unwrap();
        assert_eq!(read.source, Some(Kind::Lines));
        assert_eq!(read.entity_id.as_deref(), Some("ent_1"));
        // A quote alone says enough.
        let read = read_from_deal(&json!({ "quoteId": "quote_1" })).unwrap();
        assert_eq!(read.source, Some(Kind::Quote));
        for bad in [
            json!([]),
            json!({ "source": "order" }),
            json!({ "source": 1 }),
            json!({ "quoteId": "" }),
            json!({ "entityId": 3 }),
        ] {
            assert!(read_from_deal(&bad).is_err(), "{bad}");
        }
    }

    #[test]
    fn free_form_lines_are_read_by_their_usual_names() {
        let line = named_line(&json!({ "name": "Seat", "qty": 3, "price": "10", "vatRate": 9 }));
        let item = invoice_line(&line, 100.0, 0).unwrap();
        assert_eq!(item.description, "Seat");
        assert_eq!(item.quantity, "3");
        assert_eq!(item.unit_price, "10");
        assert_eq!(item.tax_rate.as_deref(), Some("9"));
        let line = named_line(&json!({ "title": "Setup", "quantity": 4, "total": 250 }));
        let item = invoice_line(&line, 100.0, 0).unwrap();
        assert_eq!(
            (item.quantity.as_str(), item.unit_price.as_str()),
            ("1", "250")
        );
        assert_eq!(lines_total(&[line]), Some(25_000));
        assert_eq!(lines_total(&[json!({ "name": "no price" })]), None);
    }
}
