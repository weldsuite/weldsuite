//! The small-business scheme in other EU countries (EU-KOR; art. 284 VAT
//! Directive): an entity's `jurisdictionSettings.euKor`, its turnover per
//! country against each country's limit and all of it against the EU-wide
//! limit, and the quarterly statement of that turnover.
//!
//! `{ startDate, endDate, countries: [{ country, limit }], filed }`. The
//! limits of the countries differ and change, so the entity enters them.
//!
//! What counts where (Belastingdienst, "Omzet die meetelt voor de EU-KOR"):
//! what is taxed in the Netherlands, 0% included, is Dutch turnover; what is
//! taxed in another EU country, or by its customer there, is that country's.
//! Sales to consumers there are Dutch until they pass the EUR 10,000
//! threshold of [`crate::oss`].

use std::collections::BTreeMap;

use sea_orm::sea_query::Expr;
use sea_orm::{DbErr, EntityTrait, ExprTrait, QueryFilter, QueryOrder, QuerySelect};
use serde_json::{Map, Value, json};
use time::PrimitiveDateTime;
use weldsuite_db::{PgPool, orm};
use weldsuite_schema::tenant::invoices;

use crate::dates::is_iso_date;
use crate::js;
use crate::oss::{self, Quarter};
use crate::process_queries::in_base;
use crate::tax::eu_vat::{is_eu_member, rates::territory};

/// The key in `jurisdiction_settings`.
pub const KEY: &str = "euKor";

/// The most turnover in the whole EU per calendar year (euros).
pub const EU_LIMIT: f64 = 100_000.0;

/// From this share of a limit on, the turnover is "close".
const NEAR: f64 = 0.8;

/// The entity's `euKor` settings.
#[derive(Debug, Clone, Default, PartialEq)]
pub struct EuKorSettings {
    /// The first day of the scheme (`YYYY-MM-DD`); without it the entity is not in it.
    pub start_date: Option<String>,
    /// The first day out of it.
    pub end_date: Option<String>,
    /// The countries no VAT is charged in, each with its limit per year when it is entered.
    pub countries: BTreeMap<String, Option<f64>>,
    /// The quarters whose statement is filed (`2026-Q3`).
    pub filed: Vec<String>,
}

impl EuKorSettings {
    /// Read them from an entity's `jurisdictionSettings`.
    pub fn of(settings: Option<&Value>) -> Self {
        let Some(stored) = settings.and_then(|s| s.get(KEY)) else {
            return Self::default();
        };
        let day = |key: &str| {
            stored
                .get(key)
                .and_then(Value::as_str)
                .filter(|d| is_iso_date(d))
                .map(str::to_owned)
        };
        let list = |key: &str| {
            stored
                .get(key)
                .and_then(Value::as_array)
                .into_iter()
                .flatten()
        };
        Self {
            start_date: day("startDate"),
            end_date: day("endDate"),
            countries: list("countries")
                .filter_map(|c| {
                    let code = c.get("country").and_then(Value::as_str)?;
                    Some((code.to_owned(), c.get("limit").and_then(Value::as_f64)))
                })
                .collect(),
            filed: list("filed")
                .filter_map(Value::as_str)
                .map(str::to_owned)
                .collect(),
        }
    }

    /// Whether the entity is in the scheme on some day from `first` to `last`.
    pub fn runs_in(&self, first: &str, last: &str) -> bool {
        self.start_date
            .as_deref()
            .is_some_and(|start| start <= last)
            && self.end_date.as_deref().is_none_or(|end| first < end)
    }

    /// Whether no VAT is charged to a consumer in `country` on `day`.
    pub fn exempt(&self, country: &str, day: &str) -> bool {
        self.runs_in(day, day) && self.countries.contains_key(&territory(country))
    }

    pub fn to_json(&self) -> Value {
        let countries: Vec<Value> = self
            .countries
            .iter()
            .map(|(country, limit)| json!({ "country": country, "limit": limit }))
            .collect();
        json!({
            "startDate": self.start_date,
            "endDate": self.end_date,
            "countries": countries,
            "filed": self.filed,
        })
    }

    /// `jurisdictionSettings` with these in it.
    #[must_use]
    pub fn stored_in(&self, settings: Option<&Value>) -> Value {
        let mut all = settings
            .and_then(Value::as_object)
            .cloned()
            .unwrap_or_default();
        all.insert(KEY.to_owned(), self.to_json());
        Value::Object(all)
    }

    /// With a quarter marked as filed, or not.
    #[must_use]
    pub fn with_filed(mut self, quarter: Quarter, filed: bool) -> Self {
        let key = quarter.key();
        self.filed.retain(|q| *q != key);
        if filed {
            self.filed.push(key);
            self.filed.sort();
        }
        self
    }

    /// Changed as `patch` says (`startDate`, `endDate`, `countries`); what it
    /// does not name stays.
    ///
    /// # Errors
    ///
    /// The message of the 400.
    pub fn changed(mut self, patch: &Map<String, Value>, own: &str) -> Result<Self, &'static str> {
        for (key, slot) in [
            ("startDate", &mut self.start_date),
            ("endDate", &mut self.end_date),
        ] {
            match patch.get(key) {
                None => {}
                Some(Value::Null) => *slot = None,
                Some(Value::String(day)) if is_iso_date(day) => *slot = Some(day.clone()),
                Some(_) => return Err("The start and end date must be dates (YYYY-MM-DD)"),
            }
        }
        if let Some(countries) = patch.get("countries") {
            self.countries = countries
                .as_array()
                .ok_or("countries must be a list")?
                .iter()
                .map(|row| country_of(row, own))
                .collect::<Result<_, _>>()?;
        }
        if self.start_date.is_some() && self.countries.is_empty() {
            return Err("Add at least one country you use the EU-KOR in");
        }
        if let (Some(start), Some(end)) = (&self.start_date, &self.end_date)
            && end < start
        {
            return Err("The EU-KOR can't end before it starts");
        }
        Ok(self)
    }
}

/// A row of `countries` in a request.
fn country_of(row: &Value, own: &str) -> Result<(String, Option<f64>), &'static str> {
    let country = row
        .get("country")
        .and_then(Value::as_str)
        .map(territory)
        .filter(|code| is_eu_member(code) && code != own)
        .ok_or("Each country must be another EU country")?;
    let limit = match row.get("limit") {
        None | Some(Value::Null) => None,
        Some(limit) => Some(
            limit
                .as_f64()
                .filter(|l| *l > 0.0 && l.is_finite())
                .ok_or("The limit of a country must be more than 0")?,
        ),
    };
    Ok((country, limit))
}

/// What one booked invoice adds to the turnover of one country.
#[derive(Debug, Clone, PartialEq)]
struct Sale {
    invoice_id: String,
    number: Option<String>,
    day: String,
    country: String,
    currency: String,
    amount: f64,
}

/// What an invoice adds in the customer's country whoever they are, in its own
/// currency: the lines with that country's VAT, and services an EU business
/// pays the VAT of itself.
const ABROAD: &str = "(SELECT COALESCE(SUM(i.line_total), 0) FROM invoice_items i \
     LEFT JOIN tax_rates r ON r.id = i.tax_rate_id \
     WHERE i.invoice_id = invoices.id AND i.deleted_at IS NULL \
     AND (r.tax_category_code = 'eu_b2b_service' OR i.tax_rate_id LIKE 'oss:%')) \
     * (CASE WHEN invoices.type = 'credit_note' THEN -1 ELSE 1 END)";

/// The entity, as the queries need it.
struct Seller<'a> {
    entity: &'a Value,
    id: &'a str,
    country: &'a str,
    base: &'a str,
}

impl<'a> Seller<'a> {
    fn of(entity: &'a Value) -> Self {
        let text = |key: &str| entity.get(key).and_then(Value::as_str).unwrap_or_default();
        Self {
            entity,
            id: text("id"),
            country: text("jurisdictionCode"),
            base: text("baseCurrency"),
        }
    }
}

/// The first day of `year` on which sales to consumers in other EU countries
/// are taxed there: from the invoice that passes the threshold on, all year
/// when the year before was over it. `None` while they are below it.
async fn taxed_there_from(
    db: &PgPool,
    seller: &Seller<'_>,
    year: i64,
) -> Result<Option<String>, DbErr> {
    let status = oss::status(db, seller.entity, &format!("{year}-12-31"), None).await?;
    if js::js_number_value(status.get("previousTurnover"))
        > js::js_number_value(status.get("limit"))
    {
        return Ok(Some(format!("{year}-01-01")));
    }
    Ok(status
        .pointer("/crossedBy/issueDate")
        .and_then(Value::as_str)
        .map(str::to_owned))
}

/// The booked sales of a calendar year, oldest first, by the EU country they
/// count in. What is taxed outside the EU is left out.
async fn sales(
    db: &PgPool,
    seller: &Seller<'_>,
    year: i64,
    except: Option<&str>,
) -> Result<Vec<Sale>, DbErr> {
    use invoices::Column as C;
    type Raw = (
        String,
        Option<String>,
        PrimitiveDateTime,
        String,
        Option<String>,
        bool,
        Option<String>,
        Option<String>,
    );
    let amount =
        |sql: &'static str| Expr::expr(in_base("invoices", sql, seller.base)).cast_as("text");
    let rows: Vec<Raw> = invoices::Entity::find()
        .filter(crate::kor::booked_in(seller.id, year, except)?)
        .select_only()
        .columns([C::Id, C::InvoiceNumber, C::IssueDate, C::Currency])
        .expr_as(Expr::cust(oss::BUYER_COUNTRY), "buyer")
        .expr_as(
            Expr::cust(format!("({}) IS NULL", oss::BUYER_VAT)),
            "consumer",
        )
        .expr_as(amount(crate::kor::COUNTED), "here")
        .expr_as(amount(ABROAD), "abroad")
        .order_by_asc(C::IssueDate)
        .order_by_asc(C::CreatedAt)
        .order_by_asc(C::Id)
        .into_tuple()
        .all(&orm(db))
        .await?;
    let from = taxed_there_from(db, seller, year).await?;
    let mut out = Vec::new();
    for (invoice_id, number, issued, currency, buyer, consumer, here, abroad) in rows {
        let day = issued.date().to_string();
        let buyer = buyer.map(|c| territory(&c));
        let there = buyer.filter(|c| is_eu_member(c) && c != seller.country);
        let consumer_there = consumer && from.as_ref().is_some_and(|from| *from <= day);
        let mut add = |country: Option<String>, amount: Option<String>| {
            let amount = js::round_money(js::numeric_text(amount.as_deref()));
            if let Some(country) = country.filter(|_| amount != 0.0) {
                out.push(Sale {
                    invoice_id: invoice_id.clone(),
                    number: number.clone(),
                    day: day.clone(),
                    country,
                    currency: currency.clone(),
                    amount,
                });
            }
        };
        let taxed_in = there.clone().filter(|_| consumer_there);
        add(taxed_in.or_else(|| Some(seller.country.to_owned())), here);
        add(there, abroad);
    }
    Ok(out)
}

/// The turnover per country.
fn per_country<'a>(sales: impl IntoIterator<Item = &'a Sale>) -> BTreeMap<&'a str, f64> {
    let mut out = BTreeMap::new();
    for sale in sales {
        let sum = out.entry(sale.country.as_str()).or_insert(0.0);
        *sum = js::round_money(*sum + sale.amount);
    }
    out
}

fn level_of(turnover: f64, limit: Option<f64>) -> &'static str {
    match limit {
        Some(limit) if turnover > limit => "over",
        Some(limit) if turnover >= limit * NEAR => "near",
        _ => "ok",
    }
}

/// The invoice that took the turnover over the EU-wide limit.
fn crossed_by(sales: &[Sale]) -> Value {
    let mut sum = 0.0;
    for sale in sales {
        sum = js::round_money(sum + sale.amount);
        if sum > EU_LIMIT {
            return json!({
                "invoiceId": sale.invoice_id,
                "invoiceNumber": sale.number,
                "issueDate": sale.day,
            });
        }
    }
    Value::Null
}

/// Where the entity stands on `day`: the settings, the year's turnover in the
/// whole EU against its limit, and per country against that country's. The
/// limits are in euros: with books in another currency nothing is counted and
/// `limit` is null.
///
/// # Errors
///
/// The database's.
pub async fn status(db: &PgPool, entity: &Value, day: &str) -> Result<Value, DbErr> {
    let seller = Seller::of(entity);
    let settings = EuKorSettings::of(entity.get("jurisdictionSettings"));
    let available = seller.country == "NL";
    let year: i64 = day.get(..4).and_then(|y| y.parse().ok()).unwrap_or(0);
    let euros = seller.base == "EUR";
    // The turnover only matters in the scheme.
    let sales = if available && euros && settings.start_date.is_some() {
        sales(db, &seller, year, None).await?
    } else {
        Vec::new()
    };
    let turnover = per_country(&sales);
    let total = js::round_money(turnover.values().sum());
    let mut codes: Vec<&str> = settings
        .countries
        .keys()
        .map(String::as_str)
        .chain(turnover.keys().copied())
        .collect();
    codes.sort_unstable();
    codes.dedup();
    let countries: Vec<Value> = codes
        .into_iter()
        .map(|country| {
            let sold = turnover.get(country).copied().unwrap_or(0.0);
            let limit = settings.countries.get(country).copied().flatten();
            json!({
                "country": country,
                "exempt": settings.countries.contains_key(country),
                "turnover": js::number_value(sold),
                "limit": limit.map(js::number_value),
                "level": level_of(sold, limit),
            })
        })
        .collect();
    Ok(json!({
        "entityId": seller.id,
        "available": available,
        "active": available && settings.runs_in(day, day),
        "startDate": settings.start_date,
        "endDate": settings.end_date,
        "year": year,
        "turnover": js::number_value(total),
        "limit": euros.then(|| js::number_value(EU_LIMIT)),
        "level": level_of(total, Some(EU_LIMIT)),
        "crossedBy": crossed_by(&sales),
        "countries": countries,
    }))
}

/// The turnover statement of a quarter: what was sold per EU country, the
/// entity's own first.
///
/// # Errors
///
/// The database's.
pub async fn statement(db: &PgPool, entity: &Value, quarter: Quarter) -> Result<Value, DbErr> {
    let seller = Seller::of(entity);
    let settings = EuKorSettings::of(entity.get("jurisdictionSettings"));
    let (first, last) = (quarter.start(), quarter.end());
    let mut sales = sales(db, &seller, i64::from(quarter.year), None).await?;
    sales.retain(|sale| sale.day >= first && sale.day <= last);
    let mut turnover = per_country(&sales);
    let own = turnover.remove(seller.country).unwrap_or(0.0);
    let total = js::round_money(own + turnover.values().sum::<f64>());
    let lines: Vec<Value> = std::iter::once((seller.country, own))
        .chain(turnover)
        .map(|(country, sold)| json!({ "country": country, "turnover": js::number_value(sold) }))
        .collect();
    let mut foreign: Vec<&str> = sales
        .iter()
        .map(|sale| sale.currency.as_str())
        .filter(|c| *c != seller.base)
        .collect();
    foreign.sort_unstable();
    foreign.dedup();
    Ok(json!({
        "entityId": seller.id,
        "year": quarter.year,
        "quarter": quarter.quarter,
        "periodStart": first,
        "periodEnd": last,
        "dueDate": quarter.due(),
        "currency": seller.base,
        "registered": settings.runs_in(&first, &last),
        "filed": settings.filed.contains(&quarter.key()),
        "lines": lines,
        "total": js::number_value(total),
        "foreignCurrencies": foreign,
    }))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn settings(value: &Value) -> EuKorSettings {
        EuKorSettings::of(Some(&json!({ "euKor": value })))
    }

    #[test]
    fn it_runs_from_the_start_date_until_the_end_date_in_the_chosen_countries() {
        let eu = settings(&json!({
            "startDate": "2026-04-01", "endDate": "2026-10-15",
            "countries": [{ "country": "DE", "limit": 25000 }, { "country": "FR", "limit": null }],
        }));
        assert!(!eu.exempt("DE", "2026-03-31"));
        assert!(eu.exempt("DE", "2026-04-01"));
        assert!(eu.exempt("FR", "2026-10-14"));
        assert!(!eu.exempt("FR", "2026-10-15"));
        assert!(!eu.exempt("BE", "2026-05-01"));
        assert!(!eu.runs_in("2026-01-01", "2026-03-31"));
        assert!(eu.runs_in("2026-10-01", "2026-12-31"));
        assert!(!EuKorSettings::default().exempt("DE", "2026-04-01"));
    }

    #[test]
    fn a_change_keeps_the_rest_and_is_checked() {
        let stored = settings(&json!({
            "startDate": "2026-04-01", "countries": [{ "country": "DE", "limit": 25000 }], "filed": ["2026-Q2"],
        }));
        let change = |patch: &Value| {
            stored
                .clone()
                .changed(patch.as_object().expect("object"), "NL")
        };
        let more = change(
            &json!({ "countries": [{ "country": "el" }, { "country": "DE", "limit": 22000 }] }),
        )
        .expect("changed");
        assert_eq!(more.countries.get("GR"), Some(&None));
        assert_eq!(more.countries.get("DE"), Some(&Some(22_000.0)));
        assert_eq!(more.start_date.as_deref(), Some("2026-04-01"));
        assert_eq!(more.filed, ["2026-Q2"]);
        for bad in [
            json!({ "countries": [] }),
            json!({ "countries": [{ "country": "NL" }] }),
            json!({ "countries": [{ "country": "US" }] }),
            json!({ "countries": [{ "country": "DE", "limit": 0 }] }),
            json!({ "endDate": "2026-03-01" }),
            json!({ "startDate": "soon" }),
        ] {
            assert!(change(&bad).is_err(), "{bad}");
        }
        assert!(change(&json!({ "startDate": null, "countries": [] })).is_ok());
    }

    #[test]
    fn a_quarter_is_filed_once() {
        let quarter = Quarter::new(2026, 3).expect("quarter");
        let filed = EuKorSettings::default()
            .with_filed(quarter, true)
            .with_filed(quarter, true);
        assert_eq!(filed.filed, ["2026-Q3"]);
        let all = filed.clone().stored_in(Some(&json!({ "kor": 1 })));
        assert_eq!(all["kor"], 1);
        assert_eq!(EuKorSettings::of(Some(&all)), filed);
        assert_eq!(filed.with_filed(quarter, false).filed, Vec::<String>::new());
    }

    #[test]
    fn a_level_needs_a_limit() {
        assert_eq!(level_of(90_000.0, None), "ok");
        assert_eq!(level_of(79_999.0, Some(EU_LIMIT)), "ok");
        assert_eq!(level_of(80_000.0, Some(EU_LIMIT)), "near");
        assert_eq!(level_of(100_000.0, Some(EU_LIMIT)), "near");
        assert_eq!(level_of(100_000.01, Some(EU_LIMIT)), "over");
    }
}
