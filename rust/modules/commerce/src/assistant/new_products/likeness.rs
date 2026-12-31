//! What a new product takes from the shop's other products: the margin they
//! are priced at and their VAT category, by category and for the whole shop.

use std::collections::HashMap;

use sea_orm::prelude::BigDecimal;
use sea_orm::{ColumnTrait, EntityTrait, QueryFilter, QueryOrder, QuerySelect};
use weldsuite_commerce_domain::db::cents_or_zero;
use weldsuite_commerce_domain::money::{Cents, div_round};
use weldsuite_db::{PgPool, orm};
use weldsuite_schema::tenant::{categories, category_products, products};

use crate::Refusal;
use crate::assistant::money_basis::{Basis, margin};

/// The most products looked at.
const SAMPLE: u64 = 2000;

#[derive(Debug, Default)]
pub(super) struct Others {
    /// Lower-cased category name to its id and name.
    pub(super) categories: HashMap<String, (String, String)>,
    margins: HashMap<String, Vec<i64>>,
    vat: HashMap<String, HashMap<String, usize>>,
    shop_margins: Vec<i64>,
    shop_vat: HashMap<String, usize>,
}

fn median(values: &[i64]) -> Option<i64> {
    let mut sorted = values.to_vec();
    sorted.sort_unstable();
    sorted.get(sorted.len() / 2).copied()
}

fn most(counts: &HashMap<String, usize>) -> Option<String> {
    counts
        .iter()
        .max_by(|a, b| a.1.cmp(b.1).then_with(|| b.0.cmp(a.0)))
        .map(|(value, _)| value.clone())
}

/// The price (as the catalogue keeps it) that leaves `percent` of the price
/// without VAT after `cost`, rounded up to the next .95.
pub(super) fn price_for(cost: Cents, percent: i64, vat_bps: i64) -> Option<Cents> {
    if cost <= 0 || !(0..95).contains(&percent) {
        return None;
    }
    let without = div_round(cost * 100, Cents::from(100 - percent));
    let with = div_round(without * Cents::from(10_000 + vat_bps), 10_000);
    Some((with - 95 + 99).div_euclid(100) * 100 + 95)
}

impl Others {
    pub(super) fn usual_margin(&self, category: Option<&str>) -> Option<i64> {
        category
            .and_then(|id| self.margins.get(id))
            .and_then(|m| median(m))
            .or_else(|| median(&self.shop_margins))
    }

    pub(super) fn vat_category(&self, category: Option<&str>) -> String {
        category
            .and_then(|id| self.vat.get(id))
            .and_then(most)
            .or_else(|| most(&self.shop_vat))
            .unwrap_or_else(|| "standard".to_owned())
    }

    pub(super) async fn load(db: &PgPool, basis: &Basis) -> Result<Self, Refusal> {
        let conn = orm(db);
        let mut out = Self::default();
        let found: Vec<(String, String)> = categories::Entity::find()
            .select_only()
            .columns([categories::Column::Id, categories::Column::Name])
            .filter(categories::Column::DeletedAt.is_null())
            .into_tuple()
            .all(&conn)
            .await?;
        out.categories = found
            .into_iter()
            .map(|(id, name)| (name.trim().to_lowercase(), (id, name)))
            .collect();
        let found: Vec<(String, BigDecimal, Option<BigDecimal>, String)> = products::Entity::find()
            .select_only()
            .columns([
                products::Column::Id,
                products::Column::Price,
                products::Column::CostPrice,
                products::Column::VatCategory,
            ])
            .filter(products::Column::DeletedAt.is_null())
            .filter(products::Column::Status.eq("active"))
            .order_by_desc(products::Column::CreatedAt)
            .limit(SAMPLE)
            .into_tuple()
            .all(&conn)
            .await?;
        let ids: Vec<&str> = found.iter().map(|p| p.0.as_str()).collect();
        let links: Vec<(String, String)> = category_products::Entity::find()
            .select_only()
            .columns([
                category_products::Column::ProductId,
                category_products::Column::CategoryId,
            ])
            .filter(category_products::Column::ProductId.is_in(ids))
            .into_tuple()
            .all(&conn)
            .await?;
        let mut of: HashMap<String, Vec<String>> = HashMap::new();
        for (product, category) in links {
            of.entry(product).or_default().push(category);
        }
        for (id, price, cost, vat) in found {
            let cost = cents_or_zero(cost.as_ref());
            let margin = basis
                .without_vat(cents_or_zero(Some(&price)), &vat)
                .filter(|_| cost > 0)
                .and_then(|price| margin(price, cost))
                .filter(|m| *m > 0);
            out.shop_margins.extend(margin);
            *out.shop_vat.entry(vat.clone()).or_default() += 1;
            for category in of.remove(&id).unwrap_or_default() {
                if let Some(margin) = margin {
                    out.margins
                        .entry(category.clone())
                        .or_default()
                        .push(margin);
                }
                *out.vat
                    .entry(category)
                    .or_default()
                    .entry(vat.clone())
                    .or_default() += 1;
            }
        }
        Ok(out)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_price_keeps_the_usual_margin_and_ends_in_95() {
        assert_eq!(price_for(600, 40, 0), Some(1095));
        assert_eq!(price_for(600, 40, 2100), Some(1295));
        assert_eq!(price_for(597, 40, 0), Some(995));
        assert_eq!(price_for(0, 40, 0), None);
        assert_eq!(median(&[10, 50, 40]), Some(40));
    }
}
