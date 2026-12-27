//! The company's own tax rate for the VAT of a `WeldCommerce` order.
//!
//! The EU VAT engine gives an order percentages and amounts, not
//! `tax_rates` rows. The tax ledger, and with it the VAT return, only takes
//! VAT with a rate: its rate says which box it goes in. [`SalesRates`] finds
//! the entity's own rate for such an amount.

use sea_orm::prelude::BigDecimal;
use sea_orm::{ColumnTrait, DbErr, EntityTrait, QueryFilter, QueryOrder, QuerySelect};
use serde_json::{Value, json};
use weldsuite_db::{PgPool, orm};
use weldsuite_schema::tenant::tax_rates;

use crate::document_posting::filled;
use crate::js;
use crate::tax::eu_vat::EuTreatment;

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
