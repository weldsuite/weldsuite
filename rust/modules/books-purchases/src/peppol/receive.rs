//! A received e-invoice: kept as it came, put in the documents inbox with
//! its fields read (nothing is guessed), and made a draft bill.
//!
//! The provider's id of the document makes it arrive once, however often the
//! access point calls or is asked.

use sea_orm::sea_query::Expr;
use sea_orm::{ActiveModelTrait, ActiveValue::Set, ColumnTrait, DbErr, EntityTrait, QueryFilter};
use sea_orm::{Condition, QueryOrder, QuerySelect};
use serde_json::{Value, json};
use time::OffsetDateTime;
use weldsuite_books_domain::document_posting::load_entity;
use weldsuite_books_domain::http::{BooksState, Caller, Refusal};
use weldsuite_books_domain::peppol::access_point::{AccessPointError, PROVIDER};
use weldsuite_books_domain::peppol::messages::{
    Connection, Message, StoreError, event_data, file_key, store,
};
use weldsuite_books_domain::peppol::read::{Received, ReceivedLine, read};
use weldsuite_books_domain::peppol::settings::PeppolSettings;
use weldsuite_books_domain::peppol::ubl::{cents_text, scaled};
use weldsuite_books_domain::simple_pdf::{self, DocumentPdf, PdfLabels, PdfLine, PdfParty};
use weldsuite_catalogs::entity_events::{ACCOUNTING_DOCUMENT_CREATED, PEPPOL_MESSAGE_RECEIVED};
use weldsuite_db::{OrmConn, PgPool, orm, utc_now};
use weldsuite_i18n::Locale;
use weldsuite_kit::generate_id;
use weldsuite_schema::tenant::{
    bills, companies, documents, parties, peppol_messages, peppol_registrations, tax_rates,
};

use crate::bills::{BillBody, BillLine, create_bill};
use crate::booking_defaults::booking_defaults;

/// The most pages of the inbox one check reads (fifty each).
const MAX_PAGES: u32 = 40;

/// Why an e-invoice was not taken in; it is asked for again.
#[derive(Debug)]
pub(crate) enum ReceiveError {
    AccessPoint(AccessPointError),
    Database(DbErr),
    Other(String),
}

impl std::fmt::Display for ReceiveError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            Self::AccessPoint(error) => error.fmt(f),
            Self::Database(error) => error.fmt(f),
            Self::Other(message) => f.write_str(message),
        }
    }
}

impl From<AccessPointError> for ReceiveError {
    fn from(error: AccessPointError) -> Self {
        Self::AccessPoint(error)
    }
}

impl From<DbErr> for ReceiveError {
    fn from(error: DbErr) -> Self {
        Self::Database(error)
    }
}

impl From<StoreError> for ReceiveError {
    fn from(error: StoreError) -> Self {
        Self::Other(format!("File storage: {error:?}"))
    }
}

async fn known(db: &PgPool, ids: &[String]) -> Result<Vec<String>, DbErr> {
    peppol_messages::Entity::find()
        .select_only()
        .column(peppol_messages::Column::ProviderMessageId)
        .filter(peppol_messages::Column::Provider.eq(PROVIDER))
        .filter(peppol_messages::Column::ProviderMessageId.is_in(ids))
        .into_tuple::<Option<String>>()
        .all(&orm(db))
        .await
        .map(|found| found.into_iter().flatten().collect())
}

/// Takes in everything the access point holds that we don't have: how many.
/// One that fails doesn't keep the others out; the check then counts as not
/// done, so it is made again soon.
pub(crate) async fn poll(
    caller: &Caller,
    state: &BooksState,
    connection: &Connection,
) -> Result<usize, ReceiveError> {
    let started = OffsetDateTime::now_utc();
    let mut taken = 0;
    let mut failed = None;
    for page in 1..=MAX_PAGES {
        let (ids, more) = connection.access.inbox(connection.key(), page).await?;
        let have = known(&caller.db, &ids).await?;
        let new: Vec<&String> = ids.iter().filter(|id| !have.contains(id)).collect();
        for id in &new {
            let received = match receive(caller, state, connection, id).await {
                Err(ReceiveError::AccessPoint(error)) if gone(&error) => {
                    tracing::warn!(%error, document = %id, "peppol: an e-invoice can't be fetched");
                    unfetched(caller, state, connection, id).await
                }
                received => received,
            };
            match received {
                Ok(true) => taken += 1,
                Ok(false) => {}
                Err(error) => {
                    tracing::warn!(%error, document = %id, "peppol: an e-invoice could not be taken in");
                    failed = Some(error);
                }
            }
        }
        // Newest first. One that failed before is among the older ones, so
        // two pages are read whatever they hold.
        if !more || (new.is_empty() && page > 1) {
            break;
        }
    }
    if let Some(error) = failed {
        return Err(error);
    }
    peppol_registrations::Entity::update_many()
        .col_expr(
            peppol_registrations::Column::ReceivedCheckedAt,
            Expr::value(started),
        )
        .filter(peppol_registrations::Column::Id.eq(connection.registration.id.as_str()))
        .exec(&orm(&caller.db))
        .await?;
    Ok(taken)
}

/// Whether asking again for this document gives the same answer. A refused
/// key is not that: it says nothing about the document.
fn gone(error: &AccessPointError) -> bool {
    matches!(
        error,
        AccessPointError::Refused {
            status: 404 | 410 | 413 | 422,
            ..
        }
    )
}

/// Puts a note in the inbox in place of an e-invoice that can't be fetched,
/// so that a person asks its sender, and the others are not held up by it.
async fn unfetched(
    caller: &Caller,
    state: &BooksState,
    connection: &Connection,
    document: &str,
) -> Result<bool, ReceiveError> {
    let id = generate_id("ppm");
    let key = file_key(caller, "in", &format!("{id}.txt"));
    let locale = super::locale(&caller.db).await;
    let args = [("reference", document)];
    let note = weldsuite_i18n::tf(locale, "books.peppol.notFetched", &args);
    let size = i32::try_from(note.len()).ok();
    let mime = "text/plain; charset=utf-8";
    store(caller, state, &key, note.into_bytes(), mime).await?;
    let doc = inbox_document(
        caller,
        &connection.registration.entity_id,
        File {
            name: "e-invoice.txt",
            key: &key,
            mime,
            size,
        },
        "failed",
        None,
        None,
    );
    let new = NewMessage {
        id,
        document,
        file_key: key,
        parsed: None,
        error: Some("not_fetched".to_owned()),
    };
    let Some((message, doc)) = record(caller, connection, new, doc).await? else {
        return Ok(false);
    };
    tell_document(caller, state, &doc);
    caller.publish(
        state,
        PEPPOL_MESSAGE_RECEIVED,
        &message.id,
        event_data(&message),
    );
    Ok(true)
}

fn tell_document(caller: &Caller, state: &BooksState, doc: &documents::Model) {
    caller.publish(
        state,
        ACCOUNTING_DOCUMENT_CREATED,
        &doc.id,
        json!({
            "id": doc.id,
            "type": doc.type_,
            "fileName": doc.file_name,
            "source": doc.source,
            "status": doc.status,
            "matchedContactId": doc.matched_contact_id,
        }),
    );
}

/// Takes in one document. `false` when it was here already.
pub(crate) async fn receive(
    caller: &Caller,
    state: &BooksState,
    connection: &Connection,
    document: &str,
) -> Result<bool, ReceiveError> {
    let entity_id = connection.registration.entity_id.as_str();
    if !known(&caller.db, &[document.to_owned()]).await?.is_empty() {
        return Ok(false);
    }
    let xml = connection.access.ubl(connection.key(), document).await?;
    let entity = load_entity(&caller.db, entity_id)
        .await
        .map_err(|error| ReceiveError::Other(error.to_string()))?;
    let id = generate_id("ppm");
    let xml_key = file_key(caller, "in", &format!("{id}.xml"));
    let size = i32::try_from(xml.len()).ok();
    let parsed = read(&xml);
    store(caller, state, &xml_key, xml.into_bytes(), "application/xml").await?;

    let mut contact = None;
    let doc = match &parsed {
        Ok(received) => {
            contact = supplier(&caller.db, received).await?;
            let locale = Locale::resolve([entity["locale"].as_str()]);
            let pdf = received
                .pdf
                .clone()
                .unwrap_or_else(|| simple_pdf::render(&printed(received, &entity, locale)));
            let pdf_key = file_key(caller, "in", &format!("{id}.pdf"));
            let pdf_size = i32::try_from(pdf.len()).ok();
            store(caller, state, &pdf_key, pdf, "application/pdf").await?;
            let name = format!("{} {}.pdf", received.supplier.name, received.number);
            inbox_document(
                caller,
                entity_id,
                File {
                    name: &name,
                    key: &pdf_key,
                    mime: "application/pdf",
                    size: pdf_size,
                },
                "processed",
                Some(received.inbox_fields()),
                contact.clone(),
            )
        }
        // What can't be read is still an e-invoice someone sent: a person
        // looks at the file.
        Err(error) => {
            tracing::warn!(?error, document, "peppol: an e-invoice could not be read");
            inbox_document(
                caller,
                entity_id,
                File {
                    name: "e-invoice.xml",
                    key: &xml_key,
                    mime: "application/xml",
                    size,
                },
                "failed",
                None,
                None,
            )
        }
    };
    let Some((mut message, doc)) = record(
        caller,
        connection,
        NewMessage {
            id,
            document,
            file_key: xml_key,
            parsed: parsed.as_ref().ok(),
            error: parsed.is_err().then(|| "unreadable".to_owned()),
        },
        doc,
    )
    .await?
    else {
        return Ok(false);
    };
    tell_document(caller, state, &doc);
    if let Ok(received) = &parsed
        && PeppolSettings::of(entity.get("jurisdictionSettings")).draft_bills
    {
        attach_bill(caller, state, received, contact.as_deref(), &mut message).await?;
    }
    caller.publish(
        state,
        PEPPOL_MESSAGE_RECEIVED,
        &message.id,
        event_data(&message),
    );
    Ok(true)
}

/// Makes the draft bill of a message just taken in, and links it.
async fn attach_bill(
    caller: &Caller,
    state: &BooksState,
    received: &Received,
    contact: Option<&str>,
    message: &mut Message,
) -> Result<(), DbErr> {
    let document = message.document_id.clone().unwrap_or_default();
    match draft_bill(
        caller,
        state,
        &message.entity_id,
        received,
        contact,
        &document,
    )
    .await
    {
        Ok(Some(bill)) => {
            peppol_messages::Entity::update_many()
                .col_expr(peppol_messages::Column::BillId, Expr::value(bill.as_str()))
                .filter(peppol_messages::Column::Id.eq(message.id.as_str()))
                .exec(&orm(&caller.db))
                .await?;
            message.bill_id = Some(bill);
        }
        Ok(None) => {}
        // It is in the inbox: a person books it from there.
        Err(error) => {
            tracing::warn!(?error, message = message.id, "peppol: no draft bill made");
        }
    }
    Ok(())
}

// ── What is stored ──────────────────────────────────────────────────────────

#[derive(Clone, Copy)]
struct File<'a> {
    name: &'a str,
    key: &'a str,
    mime: &'a str,
    size: Option<i32>,
}

fn inbox_document(
    caller: &Caller,
    entity_id: &str,
    file: File<'_>,
    status: &str,
    fields: Option<Value>,
    contact: Option<String>,
) -> documents::ActiveModel {
    let now = utc_now();
    let name: String = file.name.chars().take(255).collect();
    documents::ActiveModel {
        id: Set(generate_id("doc")),
        created_at: Set(now),
        updated_at: Set(now),
        entity_id: Set(Some(entity_id.to_owned())),
        type_: Set("purchase_invoice".to_owned()),
        file_name: Set(name.clone()),
        original_file_name: Set(Some(name)),
        file_key: Set(file.key.to_owned()),
        file_size: Set(file.size),
        mime_type: Set(Some(file.mime.to_owned())),
        source: Set("peppol".to_owned()),
        status: Set(status.to_owned()),
        ocr_processed_at: Set(fields.is_some().then_some(now)),
        ocr_result: Set(fields),
        matched_contact_id: Set(contact),
        created_by: Set(caller.user().map(str::to_owned)),
        ..Default::default()
    }
}

struct NewMessage<'a> {
    id: String,
    document: &'a str,
    file_key: String,
    parsed: Option<&'a Received>,
    error: Option<String>,
}

/// The message and its inbox document, together. `None` when another call
/// took the same e-invoice in a moment before.
async fn record(
    caller: &Caller,
    connection: &Connection,
    new: NewMessage<'_>,
    doc: documents::ActiveModel,
) -> Result<Option<(Message, documents::Model)>, DbErr> {
    let now = OffsetDateTime::now_utc();
    let registration = &connection.registration;
    let id_of =
        |id: Option<&weldsuite_books_domain::peppol::ParticipantId>| id.map(ToString::to_string);
    let mut tx = caller.db.begin().await.map_err(weldsuite_db::orm_error)?;
    let doc = doc.insert(&OrmConn::new(&mut tx)).await?;
    let message = peppol_messages::ActiveModel {
        id: Set(new.id),
        created_at: Set(now),
        updated_at: Set(now),
        entity_id: Set(registration.entity_id.clone()),
        direction: Set("in".to_owned()),
        document_type: Set(if new.parsed.is_some_and(|p| p.credit_note) {
            "credit_note"
        } else {
            "invoice"
        }
        .to_owned()),
        document_number: Set(new
            .parsed
            .map(|p| p.number.chars().take(100).collect::<String>())),
        invoice_id: Set(None),
        bill_id: Set(None),
        document_id: Set(Some(doc.id.clone())),
        sender_id: Set(id_of(new.parsed.and_then(|p| p.sender.as_ref()))),
        receiver_id: Set(Some(registration.participant_id.clone())),
        provider: Set(PROVIDER.to_owned()),
        provider_message_id: Set(Some(new.document.to_owned())),
        status: Set(if new.error.is_some() {
            "failed"
        } else {
            "received"
        }
        .to_owned()),
        error: Set(new.error),
        file_key: Set(Some(new.file_key)),
        attempts: Set(1),
        next_attempt_at: Set(None),
        completed_at: Set(Some(now)),
        created_by: Set(None),
    }
    .insert(&OrmConn::new(&mut tx))
    .await;
    match message {
        Ok(message) => {
            tx.commit().await.map_err(weldsuite_db::orm_error)?;
            Ok(Some((message, doc)))
        }
        Err(error) if weldsuite_db::is_unique_violation(&error) => Ok(None),
        Err(error) => Err(error),
    }
}

// ── Who sent it ─────────────────────────────────────────────────────────────

/// The contact that sent it, by what only it has: its Peppol id, its VAT or
/// chamber of commerce number, its IBAN; else the very same name.
async fn supplier(db: &PgPool, received: &Received) -> Result<Option<String>, DbErr> {
    use sea_orm::ExprTrait as _;
    use sea_orm::sea_query::{Func, Query};
    let of_company = |condition: Condition| {
        parties::Column::CompanyId.in_subquery(
            Query::select()
                .column(companies::Column::Id)
                .from(companies::Entity)
                .and_where(companies::Column::DeletedAt.is_null())
                .cond_where(condition)
                .to_owned(),
        )
    };
    // Numbers are typed with dots and spaces.
    let bare = |column: companies::Column| {
        Expr::expr(Func::upper(Func::cust("regexp_replace").args([
            Expr::col(column),
            Expr::val("[^0-9A-Za-z]"),
            Expr::val(""),
            Expr::val("g"),
        ])))
    };
    let compact = |text: &str| {
        text.chars()
            .filter(char::is_ascii_alphanumeric)
            .collect::<String>()
            .to_uppercase()
    };
    let from = &received.supplier;
    let mut ways = Vec::new();
    if let Some(id) = &received.sender {
        ways.push(
            Expr::expr(Func::lower(Expr::col(parties::Column::PeppolId)))
                .eq(id.to_string().to_lowercase()),
        );
    }
    if let Some(vat) = from.vat.as_deref().map(compact).filter(|v| v.len() > 4) {
        ways.push(of_company(
            Condition::all().add(bare(companies::Column::VatNumber).eq(vat)),
        ));
    }
    if let Some((_, number)) = &from.registration
        && let number = compact(number)
        && number.len() >= 6
    {
        ways.push(of_company(
            Condition::all().add(bare(companies::Column::RegistrationNumber).eq(number)),
        ));
    }
    if let Some(iban) = &from.iban {
        ways.push(parties::Column::Iban.eq(iban.as_str()));
    }
    ways.push(
        Expr::expr(Func::lower(Expr::col(parties::Column::DisplayName)))
            .eq(from.name.trim().to_lowercase()),
    );
    for way in ways {
        let found: Option<String> = parties::Entity::find()
            .select_only()
            .column(parties::Column::Id)
            .filter(parties::Column::DeletedAt.is_null())
            .filter(way)
            .order_by_asc(parties::Column::CreatedAt)
            .into_tuple()
            .one(&orm(db))
            .await?;
        if found.is_some() {
            return Ok(found);
        }
    }
    Ok(None)
}

// ── The draft bill ──────────────────────────────────────────────────────────

/// The codes of the VAT rate a line is booked under, the best first. A
/// supplier's reverse charge depends on where it is.
fn rate_codes(line: &ReceivedLine, supplier: Option<&str>) -> &'static [&'static str] {
    const EU: [&str; 27] = [
        "AT", "BE", "BG", "CY", "CZ", "DE", "DK", "EE", "EL", "ES", "FI", "FR", "GR", "HR", "HU",
        "IE", "IT", "LT", "LU", "LV", "MT", "PL", "PT", "RO", "SE", "SI", "SK",
    ];
    match line.category.as_str() {
        "S" => &["standard", "reduced", "super_reduced"],
        "K" => &["eu_b2b_goods", "eu_b2b_service"],
        "AE" => match supplier {
            Some(country) if EU.contains(&country) => &["eu_b2b_service", "eu_b2b_goods"],
            Some("NL") | None => &["reverse_charge"],
            Some(_) => &["import_goods"],
        },
        "G" => &["import_goods"],
        "E" => &["exempt", "zero"],
        "Z" => &["zero"],
        _ => &[],
    }
}

/// The entity's purchase rates: id, hundredths of a percent, code, and
/// whether it is for purchases alone.
async fn purchase_rates(
    db: &PgPool,
    entity_id: &str,
) -> Result<Vec<(String, i64, String, bool)>, DbErr> {
    let rows = tax_rates::Entity::find()
        .filter(tax_rates::Column::EntityId.eq(entity_id))
        .filter(tax_rates::Column::DeletedAt.is_null())
        .filter(tax_rates::Column::Type.is_in(["purchase", "both"]))
        .filter(
            Condition::any()
                .add(tax_rates::Column::IsActive.is_null())
                .add(tax_rates::Column::IsActive.eq(true)),
        )
        .order_by_asc(tax_rates::Column::CreatedAt)
        .order_by_asc(tax_rates::Column::Id)
        .all(&orm(db))
        .await?;
    Ok(rows
        .into_iter()
        .map(|row| {
            let rate = scaled(&row.rate.to_plain_string(), 2)
                .and_then(|r| i64::try_from(r).ok())
                .unwrap_or(0);
            (
                row.id,
                rate,
                row.tax_category_code.unwrap_or_default(),
                row.type_ == "purchase",
            )
        })
        .collect())
}

fn rate_of(
    rates: &[(String, i64, String, bool)],
    line: &ReceivedLine,
    supplier: Option<&str>,
) -> Option<String> {
    let codes = rate_codes(line, supplier);
    rates
        .iter()
        .filter(|(_, rate, ..)| line.category != "S" || *rate == line.rate)
        .filter_map(|(id, _, code, own)| {
            let at = codes.iter().position(|c| c == code)?;
            Some(((at, !own), id))
        })
        .min_by_key(|(order, _)| *order)
        .map(|(_, id)| id.clone())
}

/// The draft bill, with the lines as sent. `None` for one that is here
/// already, or that takes money off as an invoice: those are for a person.
async fn draft_bill(
    caller: &Caller,
    state: &BooksState,
    entity_id: &str,
    received: &Received,
    contact: Option<&str>,
    document_id: &str,
) -> Result<Option<String>, Refusal> {
    let db = &caller.db;
    if received.total < 0 {
        return Ok(None);
    }
    let mut same = bills::Entity::find()
        .select_only()
        .column(bills::Column::Id)
        .filter(bills::Column::DeletedAt.is_null())
        .filter(bills::Column::EntityId.eq(entity_id))
        .filter(bills::Column::ExternalReference.eq(received.number.as_str()));
    same = match contact {
        Some(contact) => same.filter(bills::Column::ContactId.eq(contact)),
        None => same.filter(bills::Column::ContactName.eq(received.supplier.name.as_str())),
    };
    if same.into_tuple::<String>().one(&orm(db)).await?.is_some() {
        return Ok(None);
    }
    let defaults = match contact {
        Some(contact) => booking_defaults(db, Some(entity_id), contact).await?,
        None => None,
    };
    let account = defaults
        .as_ref()
        .and_then(|d| d["account"]["accountId"].as_str())
        .map(str::to_owned);
    let rates = purchase_rates(db, entity_id).await?;
    let country = received
        .supplier
        .vat
        .as_deref()
        .and_then(|v| v.get(..2))
        .filter(|c| c.bytes().all(|b| b.is_ascii_uppercase()))
        .or(received.supplier.address.country.as_deref());
    let clip = |text: &str, max: usize| text.chars().take(max).collect::<String>();
    let items = received
        .lines
        .iter()
        .map(|line| BillLine {
            description: if line.description.trim().is_empty() {
                received.supplier.name.clone()
            } else {
                line.description.clone()
            },
            quantity: line.quantity.clone(),
            unit_price: line.unit_price.clone(),
            discount_percent: "0".to_owned(),
            tax_rate_id: rate_of(&rates, line, country),
            account_id: account.clone(),
            ..BillLine::default()
        })
        .collect();
    let from = &received.supplier.address;
    let bill = create_bill(
        caller,
        state,
        BillBody {
            entity_id: Some(entity_id.to_owned()),
            contact_id: contact.map(str::to_owned),
            contact_name: Some(clip(&received.supplier.name, 255)),
            issue_date: Some(received.issue_date.clone()),
            due_date: Some(
                received
                    .due_date
                    .clone()
                    .unwrap_or_else(|| received.issue_date.clone()),
            ),
            currency: Some(received.currency.clone()),
            external_reference: Some(clip(&received.number, 100)),
            reference: received.payment_reference.as_deref().map(|r| clip(r, 100)),
            notes: received.note.clone(),
            vendor_address: weldsuite_kit::validation::Field::Set(json!({
                "line1": from.line1,
                "line2": from.line2,
                "city": from.city,
                "postalCode": from.postal_code,
                "country": from.country,
            })),
            source_document_id: Some(document_id.to_owned()),
            bill_type: received.credit_note.then(|| "credit_note".to_owned()),
            items: Some(items),
            ..BillBody::default()
        },
    )
    .await?;
    let id = bill["id"].as_str().unwrap_or_default().to_owned();
    note_other_total(db, &bill, received).await?;
    Ok(Some(id))
}

/// Says so on the bill when its lines don't come to the total that was sent.
async fn note_other_total(db: &PgPool, bill: &Value, received: &Received) -> Result<(), DbErr> {
    let id = bill["id"].as_str().unwrap_or_default();
    let total = bill["total"]
        .as_str()
        .and_then(|t| scaled(t, 2))
        .and_then(|t| i64::try_from(t).ok());
    // Their VAT may be rounded over the whole invoice, or a rate is not one
    // of ours: the person who approves it has to know.
    if total != Some(received.total) {
        let locale = super::locale(db).await;
        let args = [
            ("sent", cents_text(received.total)),
            ("bill", cents_text(total.unwrap_or(0))),
        ];
        let args = args.each_ref().map(|(k, v)| (*k, v.as_str()));
        bills::Entity::update_many()
            .col_expr(
                bills::Column::InternalNotes,
                Expr::value(weldsuite_i18n::tf(locale, "books.peppol.otherTotal", &args)),
            )
            .filter(bills::Column::Id.eq(id))
            .exec(&orm(db))
            .await?;
    }
    Ok(())
}

// ── A page to look at ───────────────────────────────────────────────────────

/// The e-invoice as a page, for a sender who sent no PDF along.
fn printed(received: &Received, entity: &Value, locale: Locale) -> DocumentPdf {
    let word =
        |key: &str| weldsuite_i18n::t(locale, &format!("books.peppol.page.{key}")).to_owned();
    let money = |cents: i64| format!("{} {}", received.currency, cents_text(cents));
    let from = &received.supplier;
    let mut lines: Vec<String> = [
        from.address.line1.clone(),
        from.address.line2.clone(),
        Some(
            [&from.address.postal_code, &from.address.city]
                .into_iter()
                .flatten()
                .cloned()
                .collect::<Vec<_>>()
                .join(" "),
        ),
        from.address.country.clone(),
        from.vat.clone(),
        from.registration.as_ref().map(|(_, n)| n.clone()),
    ]
    .into_iter()
    .flatten()
    .filter(|l| !l.is_empty())
    .collect();
    lines.dedup();
    let mut meta = vec![(word("date"), received.issue_date.clone())];
    if let Some(due) = &received.due_date {
        meta.push((word("due"), due.clone()));
    }
    DocumentPdf {
        title: word(if received.credit_note {
            "creditNote"
        } else {
            "invoice"
        }),
        number: received.number.clone(),
        seller: PdfParty {
            name: from.name.clone(),
            lines,
        },
        buyer: PdfParty {
            name: entity["name"].as_str().unwrap_or_default().to_owned(),
            lines: Vec::new(),
        },
        meta,
        labels: PdfLabels {
            description: word("description"),
            quantity: word("quantity"),
            unit_price: word("unitPrice"),
            tax: word("tax"),
            amount: word("amount"),
            subtotal: word("subtotal"),
            total: word("total"),
            paid: String::new(),
            balance_due: String::new(),
            notes: word("notes"),
            payment: word("payment"),
            from: word("from"),
            to: word("to"),
        },
        lines: received
            .lines
            .iter()
            .map(|l| PdfLine {
                description: l.description.clone(),
                quantity: trimmed(&l.quantity),
                unit_price: money_text(&received.currency, &l.unit_price),
                tax_rate: trimmed(&cents_text(l.rate)),
                total: money(l.net),
            })
            .collect(),
        subtotal: money(received.subtotal),
        taxes: vec![(word("tax"), money(received.tax))],
        total: money(received.total),
        paid: None,
        balance_due: None,
        notes: received.note.clone(),
        payment_lines: from
            .iban
            .iter()
            .cloned()
            .chain(received.payment_reference.clone())
            .collect(),
        qr: None,
        pay_link: None,
    }
}

/// `2.5000` as `2.5`.
fn trimmed(text: &str) -> String {
    if text.contains('.') {
        text.trim_end_matches('0').trim_end_matches('.').to_owned()
    } else {
        text.to_owned()
    }
}

/// A price with at least its cents.
fn money_text(currency: &str, price: &str) -> String {
    let cut = trimmed(price);
    let text = match cut.split_once('.') {
        None => format!("{cut}.00"),
        Some((_, fraction)) if fraction.len() == 1 => format!("{cut}0"),
        Some(_) => cut,
    };
    format!("{currency} {text}")
}
