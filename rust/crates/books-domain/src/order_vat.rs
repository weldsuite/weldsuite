//! The company's own tax rate for the VAT of a `WeldCommerce` order.
//!
//! The EU VAT engine gives an order percentages and amounts, not
//! `tax_rates` rows. The tax ledger, and with it the VAT return, only takes
//! VAT with a rate: its rate says which box it goes in. [`SalesRates`] finds
//! the entity's own rate for such an amount.

use std::collections::HashMap;

use sea_orm::prelude::BigDecimal;
use sea_orm::{ColumnTrait, DbErr, EntityTrait, QueryFilter, QueryOrder, QuerySelect};
use serde_json::{Value, json};
use weldsuite_db::{PgPool, orm};
use weldsuite_schema::tenant::{invoices, tax_rates};

use crate::document_posting::filled;
use crate::js;
use crate::tax::eu_vat::EuTreatment;

const EXPORT: &str = "export_goods";
/// Goods to a business in another EU country (box 3b and the ICP): a webshop
/// sells goods.
const INTRA_EU_GOODS: &str = "eu_b2b_goods";

/// Treatments whose rates are not the seller's own VAT, though their
/// percentage can be the same (a Belgian One-Stop Shop rate is 21% too).
const NOT_OWN_VAT: [&str; 6] = [
    "eu_b2c_distance",
    INTRA_EU_GOODS,
    "eu_b2b_service",
    "reverse_charge",
    "import_goods",
    EXPORT,
];

struct Rate {
    id: String,
    percent: f64,
    category: String,
}

/// The entity's active sales rates, its default one first.
pub struct SalesRates(Vec<Rate>);

impl SalesRates {
    pub async fn load(db: &PgPool, entity_id: &str) -> Result<Self, DbErr> {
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
                    percent: js::numeric_text(Some(&rate.to_string())),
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

    /// The rate for `percent` VAT of a sale with this treatment.
    pub fn of(&self, treatment: EuTreatment, percent: f64) -> Option<&str> {
        match treatment {
            EuTreatment::Domestic | EuTreatment::SellerRateCrossBorder => self.own(percent),
            EuTreatment::OutsideEu => self.category(EXPORT),
            EuTreatment::ReverseCharge => self.category(INTRA_EU_GOODS),
            // The One-Stop Shop has rate ids of its own.
            EuTreatment::Oss => None,
        }
    }

    fn category(&self, category: &str) -> Option<&str> {
        self.0
            .iter()
            .find(|rate| rate.category == category)
            .map(|rate| rate.id.as_str())
    }
}

/// Give a row of a VAT breakdown its rate; whether it got one.
pub fn link_row(row: &mut Value, treatment: EuTreatment, rates: &SalesRates) -> bool {
    let percent = js::js_number_value(row.get("taxRate"));
    match rates.of(treatment, percent) {
        Some(id) if filled(row, "taxRateId").is_none() => {
            row["taxRateId"] = json!(id);
            true
        }
        _ => false,
    }
}

/// The buyer's VAT number of an order's invoice or credit note: the one the
/// buyer gave with the order. A person has no company record to hold it, and
/// a company's can be another one.
pub fn buyer_vat_number(invoice: &Value) -> Option<&str> {
    filled(invoice, "commerceOrderId")?;
    filled(invoice, "contactTaxNumber").map(str::trim)
}

/// [`buyer_vat_number`] of each of the invoices `ids` that has one.
pub async fn buyer_vat_numbers(
    db: &PgPool,
    ids: Vec<String>,
) -> Result<HashMap<String, String>, DbErr> {
    use invoices::Column;
    if ids.is_empty() {
        return Ok(HashMap::new());
    }
    let rows: Vec<(String, String)> = invoices::Entity::find()
        .select_only()
        .column(Column::Id)
        .column(Column::ContactTaxNumber)
        .filter(Column::Id.is_in(ids))
        .filter(Column::CommerceOrderId.is_not_null())
        .filter(Column::ContactTaxNumber.is_not_null())
        .into_tuple()
        .all(&orm(db))
        .await?;
    Ok(rows
        .into_iter()
        .map(|(id, number)| (id, number.trim().to_owned()))
        .filter(|(_, number)| !number.is_empty())
        .collect())
}
