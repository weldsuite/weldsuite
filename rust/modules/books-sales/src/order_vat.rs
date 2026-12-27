//! The company's own tax rate on the invoice of a `WeldCommerce` order.
//!
//! The EU VAT engine gives an order percentages and amounts, not
//! `tax_rates` rows. The tax ledger, and with it the VAT return, only takes
//! VAT with a rate: its rate says which box it goes in. So the invoice's
//! lines are linked to the entity's own rate, when the invoice is made
//! ([`link`]) and, for a draft without it, when it is finalised
//! ([`link_draft`]). A booked invoice is never changed here.

use sea_orm::prelude::BigDecimal;
use sea_orm::{ColumnTrait, DbErr, EntityTrait, QueryFilter, QueryOrder, QuerySelect};
use serde_json::{Map, Value, json};
use weldsuite_books_domain::js;
use weldsuite_books_domain::tables::{INVOICE_ITEMS, INVOICES};
use weldsuite_books_domain::tax::CalculatedDocumentTax;
use weldsuite_books_domain::tax::eu_vat::EuTreatment;
use weldsuite_db::{PgPool, orm};
use weldsuite_schema::tenant::{orders, tax_rates};

use crate::invoices::numeric_text;
use crate::persist::text;

const EXPORT: &str = "export_goods";

/// Treatments whose rates are not the seller's own VAT, though their
/// percentage can be the same (a Belgian One-Stop Shop rate is 21% too).
const NOT_OWN_VAT: [&str; 6] = [
    "eu_b2c_distance",
    "eu_b2b_goods",
    "eu_b2b_service",
    "reverse_charge",
    "import_goods",
    EXPORT,
];

/// A text that is set and not empty; the breakdown of an order's invoice has `""` for no rate.
fn filled<'a>(row: &'a Value, key: &str) -> Option<&'a str> {
    text(row, key).filter(|v| !v.is_empty())
}

struct Rate {
    id: String,
    percent: f64,
    category: String,
}

/// The entity's active sales rates, its default one first.
pub(crate) struct SalesRates(Vec<Rate>);

impl SalesRates {
    pub(crate) async fn load(db: &PgPool, entity_id: &str) -> Result<Self, DbErr> {
        use tax_rates::Column;
        let rows: Vec<(String, BigDecimal, Option<String>)> = tax_rates::Entity::find()
            .select_only()
            .column(Column::Id)
            .column(Column::Rate)
            .column(Column::TaxCategoryCode)
            .filter(Column::EntityId.eq(entity_id))
            .filter(Column::DeletedAt.is_null())
            .filter(Column::IsActive.eq(true))
            .filter(Column::Type.ne("purchase"))
            .order_by_desc(Column::IsDefault)
            .order_by_asc(Column::Id)
            .into_tuple()
            .all(&orm(db))
            .await?;
        Ok(Self(
            rows.into_iter()
                .map(|(id, rate, category)| Rate {
                    id,
                    percent: js::numeric_text(Some(&numeric_text::<4>(&rate))),
                    category: category.unwrap_or_default(),
                })
                .collect(),
        ))
    }

    /// The rate of the seller's own VAT of `percent`; none for 0%, which can
    /// have several reasons.
    fn own(&self, percent: f64) -> Option<&str> {
        self.0
            .iter()
            .filter(|rate| percent > 0.0 && !NOT_OWN_VAT.contains(&rate.category.as_str()))
            .find(|rate| (rate.percent - percent).abs() < 0.01)
            .map(|rate| rate.id.as_str())
    }

    fn of(&self, treatment: EuTreatment, percent: f64) -> Option<&str> {
        match treatment {
            EuTreatment::Domestic | EuTreatment::SellerRateCrossBorder => self.own(percent),
            EuTreatment::OutsideEu => self
                .0
                .iter()
                .find(|rate| rate.category == EXPORT)
                .map(|rate| rate.id.as_str()),
            // The One-Stop Shop has rate ids of its own. A reverse-charge rate
            // makes finalising require the buyer's VAT number on the company.
            EuTreatment::Oss | EuTreatment::ReverseCharge => None,
        }
    }
}

/// Link the lines and the VAT breakdown of an invoice being made to `rates`.
pub(crate) fn link(calc: &mut CalculatedDocumentTax, treatment: EuTreatment, rates: &SalesRates) {
    for line in &mut calc.processed_items {
        let percent = js::numeric_text(line.tax_rate.as_deref());
        if line.tax_rate_id.is_none() {
            line.tax_rate_id = rates.of(treatment, percent).map(str::to_owned);
        }
    }
    for row in &mut calc.tax_breakdown {
        link_row(row, treatment, rates);
    }
}

/// Whether the breakdown row got a rate.
fn link_row(row: &mut Value, treatment: EuTreatment, rates: &SalesRates) -> bool {
    let percent = js::js_number_value(row.get("taxRate"));
    match rates.of(treatment, percent) {
        Some(id) if filled(row, "taxRateId").is_none() => {
            row["taxRateId"] = json!(id);
            true
        }
        _ => false,
    }
}

/// Link a draft that was made from an order without rates, so its VAT
/// reaches the ledger when it is booked. A credit note keeps what its invoice
/// has: when that one is not in the VAT return, neither is the credit.
pub(crate) async fn link_draft(
    db: &PgPool,
    invoice: &mut Value,
    items: &mut [Value],
) -> Result<(), DbErr> {
    let Some(order_id) = filled(invoice, "commerceOrderId") else {
        return Ok(());
    };
    let unlinked = invoice["taxBreakdown"].as_array().is_some_and(|rows| {
        rows.iter().any(|row| {
            filled(row, "taxRateId").is_none() && js::js_number_value(row.get("taxAmount")) != 0.0
        })
    });
    if !unlinked || text(invoice, "type") == Some("credit_note") {
        return Ok(());
    }
    let treatment: Option<Option<String>> = orders::Entity::find_by_id(order_id.to_owned())
        .select_only()
        .column(orders::Column::VatTreatment)
        .into_tuple()
        .one(&orm(db))
        .await?;
    let Some(treatment) = treatment.flatten().as_deref().and_then(EuTreatment::parse) else {
        return Ok(());
    };
    let rates = SalesRates::load(db, text(invoice, "entityId").unwrap_or_default()).await?;
    let mut linked = false;
    if let Some(rows) = invoice["taxBreakdown"].as_array_mut() {
        for row in rows {
            linked |= link_row(row, treatment, &rates);
        }
    }
    if !linked {
        return Ok(());
    }
    let mut tx = db.begin().await.map_err(weldsuite_db::orm_error)?;
    let mut header = Map::new();
    header.insert("taxBreakdown".to_owned(), invoice["taxBreakdown"].clone());
    INVOICES
        .patch_raw(
            &mut *tx,
            text(invoice, "id").unwrap_or_default(),
            INVOICES.values(&header),
            false,
        )
        .await?;
    for item in items {
        let percent = js::numeric_text(text(item, "taxRate"));
        let Some(rate) = rates
            .of(treatment, percent)
            .filter(|_| filled(item, "taxRateId").is_none())
        else {
            continue;
        };
        item["taxRateId"] = json!(rate);
        let mut columns = Map::new();
        columns.insert("taxRateId".to_owned(), json!(rate));
        INVOICE_ITEMS
            .patch_raw(
                &mut *tx,
                text(item, "id").unwrap_or_default(),
                INVOICE_ITEMS.values(&columns),
                false,
            )
            .await?;
    }
    tx.commit().await.map_err(weldsuite_db::orm_error)
}
