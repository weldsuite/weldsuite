//! The VAT of webshop orders that was booked but never reached the VAT return.
//!
//! Invoices of orders `WeldCommerce` priced with the EU VAT engine were
//! booked without the entity's own tax rate until [`crate::order_vat`]
//! linked them: their VAT is on the VAT account, not on the tax ledger.
//! [`find`] lists them, with why one is left alone; [`repair`] adds the
//! missing tax-ledger rows of the ones in a period that is not filed yet.
//!
//! A filed period never changes: its VAT returns and the tax and hard lock
//! dates decide. A closed book period does not stop the repair, as the
//! journal stays as it is. A credit note follows its invoice: when the
//! invoice's VAT is not in the return, taking the credit out would lower it.

use std::collections::HashMap;

use sea_orm::sea_query::Expr;
use sea_orm::{
    ColumnTrait, ConnectionTrait, DbErr, EntityTrait, PaginatorTrait, QueryFilter, QueryOrder,
    QuerySelect,
};
use serde_json::{Map, Value, json};
use time::PrimitiveDateTime;
use weldsuite_db::{OrmConn, PgPool, orm};
use weldsuite_schema::tenant::{entities, invoices, orders, tax_lines, vat_returns};

use crate::accounting_entity::entity_lock_dates_on;
use crate::catch_up::{day_of, items_of, tax_rows_for};
use crate::db_values::to_json_rows;
use crate::document_posting::{build_invoice_posting, filled, owned, text};
use crate::js::{self, round_money};
use crate::order_vat::{SalesRates, link_row};
use crate::posting::PostError;
use crate::tables::{INVOICE_ITEMS, INVOICES, TAX_LINES};
use crate::tax::eu_vat::EuTreatment;

/// The statuses of a VAT return the tax authority has.
pub const FILED_STATUSES: [&str; 3] = ["filed", "submitted", "accepted"];

/// Why the VAT of a document is not added.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Reason {
    /// In a period with a filed return, or on or before the tax or hard lock date.
    Filed,
    /// A credit note of an invoice that is left alone.
    Invoice,
    /// Written off: the VAT was taken back as a bad debt.
    WrittenOff,
    /// The entity has no rate of this percentage, or the document can't be read.
    NoRate,
}

impl Reason {
    fn as_str(self) -> &'static str {
        match self {
            Self::Filed => "filed",
            Self::Invoice => "invoice",
            Self::WrittenOff => "written_off",
            Self::NoRate => "no_rate",
        }
    }
}

/// A booked invoice or credit note whose VAT is not on the tax ledger.
#[derive(Debug, Clone)]
pub struct Missing {
    pub id: String,
    number: Option<String>,
    credit_note: bool,
    pub date: String,
    /// In the entity's base currency; negative on a credit note.
    pub taxable: f64,
    pub tax: f64,
    /// Not set: it can be added.
    pub reason: Option<Reason>,
    /// What the repair writes: the tax-ledger rows, the breakdown with its
    /// rates, and the rate of each line.
    rows: Vec<Map<String, Value>>,
    breakdown: Value,
    lines: Vec<(String, String)>,
}

impl Missing {
    pub fn to_json(&self) -> Value {
        json!({
            "id": self.id,
            "number": self.number,
            "type": if self.credit_note { "credit_note" } else { "invoice" },
            "date": self.date,
            "taxableAmount": js::number_value(self.taxable),
            "taxAmount": js::number_value(self.tax),
            "reason": self.reason.map(Reason::as_str),
        })
    }
}

/// The days of an entity that are in a filed period.
struct FiledDays {
    /// The later of the tax and the hard lock date.
    locked_to: Option<String>,
    periods: Vec<(String, String)>,
}

impl FiledDays {
    async fn load<C: ConnectionTrait>(db: &C, entity_id: &str) -> Result<Self, DbErr> {
        use vat_returns::Column;
        let locks = entity_lock_dates_on(db, entity_id).await?;
        let periods: Vec<(PrimitiveDateTime, PrimitiveDateTime)> = vat_returns::Entity::find()
            .select_only()
            .column(Column::PeriodStart)
            .column(Column::PeriodEnd)
            .filter(Column::EntityId.eq(entity_id))
            .filter(Column::Status.is_in(FILED_STATUSES))
            .filter(Column::DeletedAt.is_null())
            .into_tuple()
            .all(db)
            .await?;
        Ok(Self {
            locked_to: locks.and_then(|l| l.tax_lock_date.max(l.hard_lock_date)),
            periods: periods
                .into_iter()
                .map(|(start, end)| (start.date().to_string(), end.date().to_string()))
                .collect(),
        })
    }

    fn has(&self, day: &str) -> bool {
        self.locked_to.as_deref().is_some_and(|lock| day <= lock)
            || self
                .periods
                .iter()
                .any(|(start, end)| start.as_str() <= day && day <= end.as_str())
    }
}

/// The booked invoices and credit notes of `WeldCommerce` orders without a
/// tax-ledger row, with their order's VAT treatment.
async fn candidates(db: &PgPool, entity_id: &str) -> Result<Vec<(Value, EuTreatment)>, DbErr> {
    use invoices::Column;
    let rows = invoices::Entity::find()
        .filter(Column::EntityId.eq(entity_id))
        .filter(Column::DeletedAt.is_null())
        .filter(Column::CommerceOrderId.is_not_null())
        // A reversed entry (a cancelled invoice) has nothing left to declare.
        .filter(Expr::cust(
            "EXISTS (SELECT 1 FROM journal_entries j WHERE j.id = invoices.journal_entry_id AND j.status = 'posted')",
        ))
        .filter(Expr::cust(
            "NOT EXISTS (SELECT 1 FROM tax_lines t WHERE t.journal_entry_id = invoices.journal_entry_id)",
        ))
        .order_by_asc(Column::IssueDate)
        .order_by_asc(Column::Id)
        .all(&orm(db))
        .await?;
    let rows = to_json_rows(rows)?;
    let order_ids: Vec<&str> = rows
        .iter()
        .filter_map(|row| filled(row, "commerceOrderId"))
        .collect();
    let treatments: HashMap<String, EuTreatment> = orders::Entity::find()
        .select_only()
        .column(orders::Column::Id)
        .column(orders::Column::VatTreatment)
        .filter(orders::Column::Id.is_in(order_ids))
        .filter(orders::Column::VatTreatment.is_not_null())
        .into_tuple::<(String, String)>()
        .all(&orm(db))
        .await?
        .into_iter()
        .filter_map(|(id, treatment)| Some((id, EuTreatment::parse(&treatment)?)))
        .collect();
    Ok(rows
        .into_iter()
        .filter_map(|row| {
            let treatment = *treatments.get(filled(&row, "commerceOrderId")?)?;
            Some((row, treatment))
        })
        // The One-Stop Shop has its own return, and a reverse-charge sale has no VAT.
        .filter(|(_, t)| !matches!(t, EuTreatment::Oss | EuTreatment::ReverseCharge))
        .collect())
}

/// The document with its rates linked, and the rows that would have been
/// posted with it.
async fn missing_of(
    db: &PgPool,
    entity_id: &str,
    mut invoice: Value,
    treatment: EuTreatment,
    rates: &SalesRates,
) -> Result<Option<Missing>, PostError> {
    let id = owned(&invoice, "id").unwrap_or_default();
    let credit_note = text(&invoice, "type") == Some("credit_note");
    let date = day_of(&invoice, "issueDate");
    let sign = if credit_note { -1.0 } else { 1.0 };
    let Some(breakdown) = invoice["taxBreakdown"].as_array_mut() else {
        return Ok(None);
    };
    let mut linked = false;
    let (mut taxable, mut tax) = (0.0, 0.0);
    for row in breakdown {
        linked |= link_row(row, treatment, rates);
        taxable += sign * js::js_number_value(row.get("taxableAmount"));
        tax += sign * js::js_number_value(row.get("taxAmount"));
    }
    let mut missing = Missing {
        id: id.clone(),
        number: owned(&invoice, "invoiceNumber"),
        credit_note,
        taxable: round_money(taxable),
        tax: round_money(tax),
        reason: None,
        rows: Vec::new(),
        breakdown: invoice["taxBreakdown"].clone(),
        lines: Vec::new(),
        date,
    };
    if !linked {
        missing.reason = Some(Reason::NoRate);
        // Without VAT there is nothing to miss.
        return Ok((missing.tax != 0.0).then_some(missing));
    }
    let items = items_of(db, true, &id).await?;
    let built = match build_invoice_posting(db, None, &invoice, &items).await {
        Ok(built) => built,
        Err(error) if error.user_message().is_some() => {
            missing.reason = Some(Reason::NoRate);
            return Ok(Some(missing));
        }
        Err(error) => return Err(error),
    };
    missing.rows = tax_rows_for(
        &built.tax_lines,
        entity_id,
        if credit_note {
            "credit_note"
        } else {
            "invoice"
        },
        &id,
        text(&invoice, "journalEntryId").unwrap_or_default(),
        &missing.date,
    );
    if missing.rows.is_empty() {
        return Ok(None);
    }
    let sum = |key: &str| {
        round_money(
            missing
                .rows
                .iter()
                .map(|row| js::js_number_value(row.get(key)))
                .sum(),
        )
    };
    (missing.taxable, missing.tax) = (sum("baseTaxableAmount"), sum("baseTaxAmount"));
    missing.lines = items
        .iter()
        .filter(|item| filled(item, "taxRateId").is_none())
        .filter_map(|item| {
            let rate = rates.of(treatment, js::numeric_text(text(item, "taxRate")))?;
            Some((owned(item, "id")?, rate.to_owned()))
        })
        .collect();
    Ok(Some(missing))
}

/// Every booked document of an order whose VAT is missing from the tax
/// ledger, oldest first.
pub async fn find(db: &PgPool, entity_id: &str) -> Result<Vec<Missing>, PostError> {
    let candidates = candidates(db, entity_id).await?;
    if candidates.is_empty() {
        return Ok(Vec::new());
    }
    let rates = SalesRates::load(db, entity_id).await?;
    let filed = FiledDays::load(&orm(db), entity_id).await?;
    let mut found = Vec::new();
    let mut credited = HashMap::new();
    for (invoice, treatment) in candidates {
        let written_off = text(&invoice, "status") == Some("uncollectible");
        let credits = owned(&invoice, "creditNoteForInvoiceId");
        let Some(mut missing) = missing_of(db, entity_id, invoice, treatment, &rates).await? else {
            continue;
        };
        if filed.has(&missing.date) {
            missing.reason = Some(Reason::Filed);
        } else if written_off {
            missing.reason = Some(Reason::WrittenOff);
        }
        if let Some(invoice) = credits.filter(|_| missing.credit_note) {
            credited.insert(missing.id.clone(), invoice);
        }
        found.push(missing);
    }
    let left_alone: Vec<String> = found
        .iter()
        .filter(|m| m.reason.is_some())
        .map(|m| m.id.clone())
        .collect();
    for missing in &mut found {
        if missing.reason.is_none()
            && credited
                .get(&missing.id)
                .is_some_and(|invoice| left_alone.contains(invoice))
        {
            missing.reason = Some(Reason::Invoice);
        }
    }
    Ok(found)
}

/// Add the missing VAT of the documents without a [`Reason`]; the ids of the
/// changed ones. All or nothing, and safe to run twice.
pub async fn repair(
    db: &PgPool,
    entity_id: &str,
    found: &[Missing],
) -> Result<Vec<String>, PostError> {
    let open: Vec<Missing> = found
        .iter()
        .filter(|m| m.reason.is_none())
        .cloned()
        .collect();
    let entity_id = entity_id.to_owned();
    weldsuite_db::atomically_with(db, move |conn| {
        Box::pin(async move {
            let tx = OrmConn::new(conn);
            // Filing a return locks the same row to move the tax lock date.
            entities::Entity::find_by_id(entity_id.clone())
                .select_only()
                .column(entities::Column::Id)
                .lock_exclusive()
                .into_tuple::<String>()
                .one(&tx)
                .await?;
            let filed = FiledDays::load(&tx, &entity_id).await?;
            if open.iter().any(|m| filed.has(&m.date)) {
                return Err(PostError::Posting(
                    "A VAT return was filed in the meantime. Reload and try again.".to_owned(),
                ));
            }
            let mut done = Vec::new();
            for missing in &open {
                if add(&tx, missing).await? {
                    done.push(missing.id.clone());
                }
            }
            Ok(done)
        })
    })
    .await
}

/// Write one document's tax-ledger rows and rates, unless another run did.
async fn add<C: ConnectionTrait>(tx: &C, missing: &Missing) -> Result<bool, DbErr> {
    let there = tax_lines::Entity::find()
        .filter(tax_lines::Column::SourceId.eq(&missing.id))
        .count(tx)
        .await?;
    if there > 0 {
        return Ok(false);
    }
    for row in &missing.rows {
        TAX_LINES.insert_raw_on(tx, TAX_LINES.values(row)).await?;
    }
    // A later credit note copies the rates, and so takes its VAT back out.
    let mut header = Map::new();
    header.insert("taxBreakdown".to_owned(), missing.breakdown.clone());
    INVOICES
        .patch_raw_on(tx, &missing.id, INVOICES.values(&header), false)
        .await?;
    for (line, rate) in &missing.lines {
        let mut columns = Map::new();
        columns.insert("taxRateId".to_owned(), json!(rate));
        INVOICE_ITEMS
            .patch_raw_on(tx, line, INVOICE_ITEMS.values(&columns), false)
            .await?;
    }
    Ok(true)
}
