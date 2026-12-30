//! What a catalogue price leaves without VAT. Catalogue prices include VAT
//! when a consumer channel of the shop says so; the rate is the one of the
//! seller's country for the product's VAT category.

use sea_orm::{ColumnTrait, DbErr, EntityTrait, QueryFilter, QuerySelect};
use time::OffsetDateTime;
use weldsuite_books_domain::tax::eu_vat::{VatCategory, rate_bps};
use weldsuite_db::{PgPool, orm};
use weldsuite_schema::tenant::{commerce_channels, entities};

use weldsuite_commerce_domain::money::{Cents, div_round};

#[derive(Debug, Clone, Default)]
pub(crate) struct Basis {
    pub(crate) prices_include_tax: bool,
    /// The seller entity's jurisdiction (its country code).
    pub(crate) country: Option<String>,
}

impl Basis {
    pub(crate) async fn load(db: &PgPool) -> Result<Self, DbErr> {
        let inclusive: Option<String> = commerce_channels::Entity::find()
            .select_only()
            .column(commerce_channels::Column::Id)
            .filter(commerce_channels::Column::DeletedAt.is_null())
            .filter(commerce_channels::Column::Status.eq("active"))
            .filter(commerce_channels::Column::Audience.eq("b2c"))
            .filter(commerce_channels::Column::PricesIncludeTax.eq(true))
            .into_tuple()
            .one(&orm(db))
            .await?;
        let mut conn = db
            .acquire()
            .await
            .map_err(weldsuite_commerce_domain::db::from_sqlx)?;
        let seller = weldsuite_commerce_domain::vat::seller_entity_id(&mut conn).await?;
        // Given back first: on a pool of one, the next query would wait for it.
        drop(conn);
        let country = match seller {
            Some(id) => {
                entities::Entity::find_by_id(id)
                    .select_only()
                    .column(entities::Column::JurisdictionCode)
                    .into_tuple::<String>()
                    .one(&orm(db))
                    .await?
            }
            None => None,
        };
        Ok(Self {
            prices_include_tax: inclusive.is_some(),
            country,
        })
    }

    /// The VAT a catalogue price of this category holds, in basis points: 0
    /// when prices are kept without it, `None` when the rate is not known.
    pub(crate) fn vat_bps(&self, category: &str) -> Option<i64> {
        if !self.prices_include_tax {
            return Some(0);
        }
        let country = self.country.as_deref()?;
        let category = VatCategory::parse(category).unwrap_or(VatCategory::Standard);
        let today = OffsetDateTime::now_utc().date().to_string();
        rate_bps(country, category, &today).ok().map(i64::from)
    }

    /// `price` without VAT; `None` when the rate is not known.
    pub(crate) fn without_vat(&self, price: Cents, category: &str) -> Option<Cents> {
        let rate = Cents::from(self.vat_bps(category)?);
        Some(div_round(price * 10_000, 10_000 + rate))
    }
}

/// Percent of the price without VAT that is left after the cost price.
pub(crate) fn margin(price: Cents, cost: Cents) -> Option<i64> {
    (price > 0).then(|| i64::try_from(div_round((price - cost) * 100, price)).unwrap_or(0))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn vat_is_taken_off_an_inclusive_price() {
        let basis = Basis {
            prices_include_tax: true,
            country: Some("NL".to_owned()),
        };
        assert_eq!(basis.without_vat(12_100, "standard"), Some(10_000));
        assert_eq!(
            Basis::default().without_vat(12_100, "standard"),
            Some(12_100)
        );
        assert_eq!(margin(10_000, 6_000), Some(40));
        assert_eq!(margin(0, 6_000), None);
    }
}
