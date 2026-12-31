//! The price list and its markup.

use sea_orm::prelude::BigDecimal;
use sea_orm::{ColumnTrait, DbErr, EntityTrait, Order, QueryFilter, QueryOrder, QuerySelect};
use weldsuite_db::{PgPool, orm};
use weldsuite_schema::master::telephony_number_pricing as pricing;

use crate::js;

/// `normalizeNumberType(type)`.
pub(crate) fn normalize_type(kind: &str) -> String {
    weldsuite_kit::validation::js_trim(kind)
        .to_lowercase()
        .replace('_', "-")
}

/// `isDefaultTelephonyPricing(countryCode, numberType)`: the `*`/`*` row.
pub(crate) fn is_default_pricing(country: &str, kind: &str) -> bool {
    weldsuite_kit::validation::js_trim(country) == "*" && normalize_type(kind) == "*"
}

/// An active `telephony_number_pricing` row, numerics as Drizzle reads
/// them (text).
#[derive(Debug, Clone)]
pub(crate) struct PriceRow {
    pub(crate) country_code: String,
    pub(crate) number_type: String,
    pub(crate) monthly_price: String,
    pub(crate) setup_fee: String,
    pub(crate) currency: String,
    pub(crate) stripe_price_id: Option<String>,
    pub(crate) markup: Markup,
}

/// `TelephonyMarkup`.
#[derive(Debug, Clone, Default)]
pub(crate) struct Markup {
    pub(crate) amount: Option<i32>,
    pub(crate) percent: Option<String>,
}

type RawPriceRow = (
    String,
    String,
    BigDecimal,
    BigDecimal,
    String,
    Option<String>,
    Option<i32>,
    Option<BigDecimal>,
);

/// `numeric(p, 2)::text`: exactly two decimals, as Postgres prints it.
fn money(value: &BigDecimal) -> String {
    value.with_scale(2).to_plain_string()
}

/// The active price list, in `order_by` when asked (`country_code`,
/// `number_type`), else as the table returns it.
pub(crate) async fn price_list(master: &PgPool, ordered: bool) -> Result<Vec<PriceRow>, DbErr> {
    let mut list = pricing::Entity::find()
        .select_only()
        .columns([
            pricing::Column::CountryCode,
            pricing::Column::NumberType,
            pricing::Column::MonthlyPrice,
            pricing::Column::SetupFee,
            pricing::Column::Currency,
            pricing::Column::StripePriceId,
            pricing::Column::MarkupAmount,
            pricing::Column::MarkupPercent,
        ])
        .filter(pricing::Column::IsActive.eq(true));
    if ordered {
        list = list
            .order_by(pricing::Column::CountryCode, Order::Asc)
            .order_by(pricing::Column::NumberType, Order::Asc);
    }
    let rows: Vec<RawPriceRow> = list.into_tuple().all(&orm(master)).await?;
    Ok(rows
        .into_iter()
        .map(
            |(
                country_code,
                number_type,
                monthly_price,
                setup_fee,
                currency,
                stripe,
                amount,
                percent,
            )| PriceRow {
                country_code,
                number_type,
                monthly_price: money(&monthly_price),
                setup_fee: money(&setup_fee),
                currency,
                stripe_price_id: stripe,
                markup: Markup {
                    amount,
                    percent: percent.as_ref().map(money),
                },
            },
        )
        .collect())
}

/// `applyTelephonyMarkupMajor(wholesaleMajor, markup)`.
pub(crate) fn apply_markup(wholesale: &str, markup: Option<&Markup>) -> Option<String> {
    let major = js::parse_float(wholesale).filter(|n| n.is_finite())?;
    let mut sell = major;
    if let Some(markup) = markup {
        if let Some(amount) = markup.amount {
            sell = major + f64::from(amount) / 100.0;
        } else if let Some(percent) = &markup.percent
            && let Some(pct) = js::parse_float(percent).filter(|p| p.is_finite())
        {
            sell = major * (1.0 + pct / 100.0);
        }
    }
    Some(js::to_fixed2(sell))
}

/// `majorToCents(major)`.
pub(crate) fn major_to_cents(major: &str) -> i64 {
    match js::parse_float(major) {
        #[allow(clippy::cast_possible_truncation)]
        Some(n) if n.is_finite() && n > 0.0 => (n * 100.0 + 0.5).floor() as i64,
        _ => 0,
    }
}

#[cfg(test)]
mod tests {
    use super::major_to_cents;

    #[test]
    fn amounts_are_cents() {
        assert_eq!(major_to_cents("1.50"), 150);
        assert_eq!(major_to_cents("0"), 0);
        assert_eq!(major_to_cents("free"), 0);
    }
}
