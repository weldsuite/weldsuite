//! The One-Stop Shop (Union scheme, "Unieregeling"): VAT of the customer's
//! country on sales to consumers in other EU countries, declared in one
//! quarterly return next to the regular VAT return.
//!
//! - A line under the scheme has the id of an [`OssRate`] as its
//!   `taxRateId`, `oss:DE:standard:goods`. It is no `tax_rates` row: the
//!   percentage comes from the dated EU rate table
//!   ([`crate::tax::eu_vat::rates`]) on the invoice's date.
//! - Its tax-ledger rows ([`mark`]) have the category [`CATEGORY`] and the
//!   country, so the return can be built and the regular one leaves them out.
//! - The seller is in the scheme while the entity has a live `oss`
//!   registration ([`registered_on`]).
//! - Without it, the seller's own VAT is right until the sales to consumers
//!   in other EU countries pass [`LIMIT`] in a calendar year ([`status`]).
//!
//! Rules (Belastingdienst, "Btw melden via het éénloketsysteem" and "Btw bij
//! verkoop aan particulieren in andere EU-landen"): the return is per
//! calendar quarter, due on the last day of the month after it, also when
//! there is nothing to declare; a change to an earlier quarter goes into the
//! next return, per country and quarter.

use std::collections::BTreeMap;

use sea_orm::sea_query::{Expr, ExprTrait as _, SimpleExpr};
use sea_orm::{
    ColumnTrait, Condition, ConnectionTrait, DbErr, EntityTrait, QueryFilter, QueryOrder,
    QuerySelect,
};
use serde_json::{Map, Value, json};
use weldsuite_db::{PgPool, orm};
use weldsuite_schema::tenant::{
    invoice_items, invoices, legal_entity_registrations as registrations, tax_lines,
};

use crate::dates::{add_months, end_of_month};
use crate::js;
use crate::process_queries::in_base;
use crate::tax::eu_vat::decide::SupplyKind;
use crate::tax::eu_vat::rates::{self, RateError, VatCategory};

/// The tax category of the ledger rows of the scheme, and the key of its
/// settings in `jurisdiction_settings`.
pub const CATEGORY: &str = "oss";
pub const KEY: &str = "oss";

/// The sales to consumers in other EU countries, without VAT per calendar
/// year (euros), up to which the seller's own VAT applies.
pub const LIMIT: f64 = 10_000.0;

/// From this share of the limit on, the turnover is "close".
const NEAR: f64 = 0.8;

const CATEGORIES: [VatCategory; 3] = [
    VatCategory::Standard,
    VatCategory::Reduced,
    VatCategory::SuperReduced,
];

/// A VAT rate of another EU country, for goods or services.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct OssRate {
    /// ISO alpha-2, an EU member state.
    pub country: &'static str,
    pub category: VatCategory,
    pub supply: SupplyKind,
}

impl OssRate {
    /// The rate a `taxRateId` names; `None` for one of the entity's own.
    pub fn parse(id: &str) -> Option<Self> {
        let mut parts = id.strip_prefix("oss:")?.split(':');
        let (country, category, supply) = (parts.next()?, parts.next()?, parts.next()?);
        if parts.next().is_some() {
            return None;
        }
        Some(Self {
            country: member(country)?,
            category: CATEGORIES.into_iter().find(|c| c.as_str() == category)?,
            supply: match supply {
                "goods" => SupplyKind::Goods,
                "services" => SupplyKind::Services,
                _ => return None,
            },
        })
    }

    /// The rate of a line taxed at `category` in `country`.
    pub fn for_line(country: &str, category: VatCategory, supply: SupplyKind) -> Option<Self> {
        Some(Self {
            country: member(&rates::territory(country))?,
            category: CATEGORIES.into_iter().find(|c| *c == category)?,
            supply,
        })
    }

    pub fn id(&self) -> String {
        format!(
            "oss:{}:{}:{}",
            self.country,
            self.category.as_str(),
            self.supply()
        )
    }

    pub fn supply(&self) -> &'static str {
        match self.supply {
            SupplyKind::Goods => "goods",
            SupplyKind::Services => "services",
        }
    }

    /// The percentage on `day`, as the documents hold it (`19`, `25.5`).
    ///
    /// # Errors
    ///
    /// The rate table has no rate on that day.
    pub fn percent(&self, day: &str) -> Result<String, RateError> {
        Ok(percent_text(rates::rate_bps(
            self.country,
            self.category,
            day,
        )?))
    }
}

/// What a line's rate is called on documents.
pub fn rate_name(percent: &str, country: &str) -> String {
    format!("VAT {percent}% {country}")
}

/// `2100` as `21`, `2550` as `25.5`.
fn percent_text(bps: u32) -> String {
    js::number_text(f64::from(bps) / 100.0)
}

/// The member state with this exact ISO code.
fn member(code: &str) -> Option<&'static str> {
    rates::member_states().into_iter().find(|c| *c == code)
}

/// Whether a `taxRateId` names a rate of the scheme.
pub fn is_oss_id(id: &str) -> bool {
    id.starts_with("oss:")
}

/// The rates of `country` a line can take on `day`, the usual one first; a
/// reduced rate only where the country has one of its own.
pub fn rate_options(country: &str, day: &str) -> Vec<Value> {
    let Some(country) = member(&rates::territory(country)) else {
        return Vec::new();
    };
    let mut options = Vec::new();
    for supply in [SupplyKind::Goods, SupplyKind::Services] {
        let mut seen: Vec<String> = Vec::new();
        for category in CATEGORIES {
            let rate = OssRate {
                country,
                category,
                supply,
            };
            let Ok(percent) = rate.percent(day) else {
                continue;
            };
            if seen.contains(&percent) {
                continue;
            }
            options.push(json!({
                "id": rate.id(),
                "name": rate_name(&percent, country),
                "rate": percent,
                "country": country,
                "category": category.as_str(),
                "supply": rate.supply(),
            }));
            seen.push(percent);
        }
    }
    options
}

/// Complete the tax-ledger row of a line under the scheme: its category, the
/// country it is declared for, and goods or services. Other rows stay.
pub fn mark(row: &mut Map<String, Value>) {
    let Some(rate) = row
        .get("taxRateId")
        .and_then(Value::as_str)
        .and_then(OssRate::parse)
    else {
        return;
    };
    row.insert("taxCategoryCode".into(), json!(CATEGORY));
    row.insert("jurisdictionCode".into(), json!(rate.country));
    row.insert("jurisdictionLevel".into(), json!("country"));
    row.insert("reportingCode".into(), json!(rate.supply()));
}

/// The tax of an invoice that is the seller's own, the scheme's left out.
pub fn own_tax(invoice: &Value) -> f64 {
    let tax = |value: Option<&Value>| match value {
        Some(Value::String(text)) => js::numeric_text(Some(text)),
        other => js::js_number_value(other),
    };
    let total = tax(invoice.get("taxTotal"));
    let oss: f64 = oss_rows(invoice).map(|row| tax(row.get("taxAmount"))).sum();
    js::round_money(total - oss)
}

fn oss_rows(invoice: &Value) -> impl Iterator<Item = &Value> {
    invoice
        .get("taxBreakdown")
        .and_then(Value::as_array)
        .into_iter()
        .flatten()
        .filter(|row| {
            row.get("taxRateId")
                .and_then(Value::as_str)
                .is_some_and(is_oss_id)
        })
}

/// Whether every taxed line of the invoice is under the scheme.
pub fn only_oss(invoice: &Value) -> bool {
    let rows = invoice.get("taxBreakdown").and_then(Value::as_array);
    rows.is_some_and(|rows| !rows.is_empty() && oss_rows(invoice).count() == rows.len())
}

/// The entity's live `oss` registration on `day`: its start date (`None`
/// when it has none) inside `Some`.
async fn registration_on(
    db: &impl ConnectionTrait,
    entity_id: &str,
    day: &str,
) -> Result<Option<Option<time::Date>>, DbErr> {
    use registrations::Column as C;
    let day = || Expr::val(day).cast_as("date");
    registrations::Entity::find()
        .select_only()
        .column(C::ValidFrom)
        .filter(C::EntityId.eq(entity_id))
        .filter(C::Type.eq("oss"))
        .filter(C::DeletedAt.is_null())
        .filter(
            Condition::any()
                .add(C::ValidFrom.is_null())
                .add(Expr::col(C::ValidFrom).lte(day())),
        )
        .filter(
            Condition::any()
                .add(C::ValidTo.is_null())
                .add(Expr::col(C::ValidTo).gte(day())),
        )
        .order_by_asc(C::ValidFrom)
        .into_tuple()
        .one(db)
        .await
}

/// Whether the entity is in the scheme on `day` (`YYYY-MM-DD`).
///
/// # Errors
///
/// The database's.
pub async fn registered_on(
    db: &impl ConnectionTrait,
    entity_id: &str,
    day: &str,
) -> Result<bool, DbErr> {
    Ok(registration_on(db, entity_id, day).await?.is_some())
}

/// Whether the entity is in the scheme for (part of) a quarter, so that it has
/// a return for it.
///
/// # Errors
///
/// The database's.
pub async fn registered_in(
    db: &impl ConnectionTrait,
    entity_id: &str,
    quarter: Quarter,
) -> Result<bool, DbErr> {
    Ok(registered_on(db, entity_id, &quarter.end()).await?
        || registered_on(db, entity_id, &quarter.start()).await?)
}

// ── who bought it ───────────────────────────────────────────────────────────

/// The country an invoice is delivered to: its own address, else the
/// customer's.
pub(crate) const BUYER_COUNTRY: &str = "UPPER(TRIM(COALESCE(\
     NULLIF(invoices.shipping_address->>'country', ''), \
     NULLIF(invoices.billing_address->>'country', ''), \
     (SELECT COALESCE(NULLIF(p.shipping_address->>'country', ''), NULLIF(p.billing_address->>'country', ''), \
         NULLIF(c.primary_address->>'country', '')) \
      FROM parties p LEFT JOIN companies c ON c.id = p.company_id WHERE p.id = invoices.contact_id))))";

/// The customer's VAT number: as it was when the invoice was booked, else as
/// it is now.
pub(crate) const BUYER_VAT: &str = "COALESCE(NULLIF(TRIM(invoices.contact_tax_number), ''), \
     (SELECT NULLIF(TRIM(c.vat_number), '') FROM parties p JOIN companies c ON c.id = p.company_id \
      WHERE p.id = invoices.contact_id))";

/// Who an invoice is for.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct Buyer {
    /// The country whose VAT rules apply (Monaco is France).
    pub country: Option<String>,
    pub vat_number: Option<String>,
}

/// The buyer of a stored invoice.
///
/// # Errors
///
/// The database's.
pub async fn buyer_of(db: &PgPool, invoice_id: &str) -> Result<Buyer, DbErr> {
    let row: Option<(Option<String>, Option<String>)> = invoices::Entity::find()
        .select_only()
        .expr_as(Expr::cust(BUYER_COUNTRY), "country")
        .expr_as(Expr::cust(BUYER_VAT), "vat_number")
        .filter(invoices::Column::Id.eq(invoice_id))
        .into_tuple()
        .one(&orm(db))
        .await?;
    let (country, vat_number) = row.unwrap_or_default();
    Ok(Buyer {
        country: country
            .filter(|c| !c.is_empty())
            .map(|c| rates::territory(&c)),
        vat_number,
    })
}

/// The rates of the scheme on an invoice's lines.
///
/// # Errors
///
/// The database's.
pub async fn rates_used(db: &PgPool, invoice_id: &str) -> Result<Vec<OssRate>, DbErr> {
    let ids: Vec<Option<String>> = invoice_items::Entity::find()
        .select_only()
        .column(invoice_items::Column::TaxRateId)
        .distinct()
        .filter(invoice_items::Column::InvoiceId.eq(invoice_id))
        .filter(invoice_items::Column::DeletedAt.is_null())
        .filter(invoice_items::Column::TaxRateId.starts_with("oss:"))
        .into_tuple()
        .all(&orm(db))
        .await?;
    Ok(ids
        .into_iter()
        .flatten()
        .filter_map(|id| OssRate::parse(&id))
        .collect())
}

// ── the €10,000 threshold ───────────────────────────────────────────────────

/// What an invoice adds to the turnover, in its own currency: its lines
/// without VAT, less a credit note's. What is taxed at the buyer or exported
/// is no consumer sale.
const COUNTED: &str = "(SELECT COALESCE(SUM(i.line_total), 0) FROM invoice_items i \
     LEFT JOIN tax_rates r ON r.id = i.tax_rate_id \
     WHERE i.invoice_id = invoices.id AND i.deleted_at IS NULL \
     AND COALESCE(r.tax_category_code, '-') NOT IN ('eu_b2b_goods', 'eu_b2b_service', 'reverse_charge', 'export_goods')) \
     * (CASE WHEN invoices.type = 'credit_note' THEN -1 ELSE 1 END)";

/// An invoice to a consumer in another EU country than `seller`.
fn to_eu_consumers(seller: &str) -> Condition {
    // As an address may name them: Greece's VAT prefix, and Monaco (French VAT territory).
    let abroad = rates::member_states()
        .into_iter()
        .chain(["EL", "MC"])
        .filter(|c| rates::territory(c) != seller);
    Condition::all()
        .add(SimpleExpr::from(Expr::cust(BUYER_COUNTRY)).is_in(abroad))
        .add(SimpleExpr::from(Expr::cust(BUYER_VAT)).is_null())
}

/// The sales of `year` to consumers in other EU countries, without VAT, in
/// `base` currency, from the booked invoices.
///
/// Every line counts. The law counts goods and digital services only: other
/// services to a consumer are taxed in the seller's country, but nothing on
/// a line tells them apart, so this can be more than what counts.
async fn turnover(
    db: &PgPool,
    entity: &Seller<'_>,
    year: i64,
    except: Option<&str>,
) -> Result<f64, DbErr> {
    let rows = invoices::Entity::find()
        .filter(crate::kor::booked_in(entity.id, year, except)?)
        .filter(to_eu_consumers(entity.country));
    let tally = crate::process_queries::aggregate(
        &orm(db),
        rows,
        Some(in_base("invoices", COUNTED, entity.base)),
        None,
    )
    .await?;
    Ok(js::round_money(js::numeric_text(
        tally.amount.map(|a| a.to_string()).as_deref(),
    )))
}

/// The entity, as the queries need it.
struct Seller<'a> {
    id: &'a str,
    country: &'a str,
    base: &'a str,
}

impl<'a> Seller<'a> {
    fn of(entity: &'a Value) -> Self {
        let text = |key: &str| entity.get(key).and_then(Value::as_str).unwrap_or_default();
        Self {
            id: text("id"),
            country: text("jurisdictionCode"),
            base: text("baseCurrency"),
        }
    }
}

/// Where the entity stands on `day`: whether it is registered, the year's
/// sales to consumers in other EU countries against the threshold, and
/// `level` (`ok`, `near`, `over`). Over in the year before is over all this
/// year. `except` leaves an invoice out.
///
/// The threshold is in euros, so `limit` is null and nothing is counted for an
/// entity that keeps its books in another currency.
///
/// # Errors
///
/// The database's.
pub async fn status(
    db: &PgPool,
    entity: &Value,
    day: &str,
    except: Option<&str>,
) -> Result<Value, DbErr> {
    let seller = Seller::of(entity);
    let available = rates::is_eu_member(seller.country);
    let year: i64 = day.get(..4).and_then(|y| y.parse().ok()).unwrap_or(0);
    let mut out = json!({
        "entityId": seller.id,
        "available": available,
        "registered": false,
        "registeredFrom": null,
        "year": year,
        "turnover": 0,
        "previousTurnover": 0,
        "limit": (seller.base == "EUR").then(|| js::number_value(LIMIT)),
        "level": "ok",
        "crossedBy": null,
    });
    if !available {
        return Ok(out);
    }
    let registration = registration_on(&orm(db), seller.id, day).await?;
    out["registered"] = json!(registration.is_some());
    out["registeredFrom"] = json!(registration.flatten().map(|d| d.to_string()));
    if seller.base != "EUR" {
        return Ok(out);
    }
    let current = turnover(db, &seller, year, except).await?;
    let previous = turnover(db, &seller, year - 1, except).await?;
    let level = level_of(current, previous);
    out["turnover"] = js::number_value(current);
    out["previousTurnover"] = js::number_value(previous);
    out["level"] = json!(level);
    if current > LIMIT {
        out["crossedBy"] = crate::kor::crossing(
            db,
            invoices::Entity::find()
                .filter(crate::kor::booked_in(seller.id, year, except)?)
                .filter(to_eu_consumers(seller.country)),
            in_base("invoices", COUNTED, seller.base),
            LIMIT,
        )
        .await?;
    }
    Ok(out)
}

fn level_of(current: f64, previous: f64) -> &'static str {
    if current > LIMIT || previous > LIMIT {
        "over"
    } else if current >= LIMIT * NEAR {
        "near"
    } else {
        "ok"
    }
}

/// What to say when a consumer in another EU country gets the seller's own
/// VAT while the threshold is passed and there is no registration; `None`
/// when that is fine. In a country of the EU-KOR the invoice has no VAT at all.
///
/// # Errors
///
/// The database's.
pub async fn missing_registration(
    db: &PgPool,
    entity: &Value,
    invoice: &Value,
) -> Result<Option<String>, DbErr> {
    let seller = Seller::of(entity);
    let id = invoice["id"].as_str().unwrap_or_default();
    if !rates::is_eu_member(seller.country)
        || invoice["type"].as_str() == Some("credit_note")
        || only_oss(invoice)
    {
        return Ok(None);
    }
    let buyer = buyer_of(db, id).await?;
    let Some(country) = buyer
        .country
        .filter(|c| buyer.vat_number.is_none() && c != seller.country && rates::is_eu_member(c))
    else {
        return Ok(None);
    };
    let day = invoice["issueDate"]
        .as_str()
        .and_then(|d| d.get(..10))
        .unwrap_or_default();
    let eu_kor = crate::eu_kor::EuKorSettings::of(entity.get("jurisdictionSettings"));
    if seller.country == "NL" && eu_kor.exempt(&country, day) {
        let charged = js::js_number_value(invoice.get("taxTotal")) != 0.0;
        return Ok(charged.then(|| {
            format!("You use the small-business scheme (EU-KOR) in {country}, so an invoice to a consumer there has no VAT. Choose no VAT on its lines.")
        }));
    }
    let before = status(db, entity, day, Some(id)).await?;
    if before["registered"] == true || before["limit"] == Value::Null {
        return Ok(None);
    }
    let own = turnover_of(db, id, seller.base).await?;
    let sum = js::js_number_value(before.get("turnover")) + own;
    let previous = js::js_number_value(before.get("previousTurnover"));
    if level_of(sum, previous) != "over" {
        return Ok(None);
    }
    Ok(Some(format!(
        "The customer is a consumer in {country}, and sales to consumers in other EU countries are over the threshold of EUR {LIMIT} a year. Goods and digital services now take the VAT of the customer's country: register for the One-Stop Shop (OSS) and add the registration under Settings > Legal entities. Other services keep your own VAT."
    )))
}

/// What one invoice adds, booked or not.
async fn turnover_of(db: &PgPool, id: &str, base: &str) -> Result<f64, DbErr> {
    let tally = crate::process_queries::aggregate(
        &orm(db),
        invoices::Entity::find().filter(invoices::Column::Id.eq(id)),
        Some(in_base("invoices", COUNTED, base)),
        None,
    )
    .await?;
    Ok(js::numeric_text(
        tally.amount.map(|a| a.to_string()).as_deref(),
    ))
}

// ── the quarterly return ────────────────────────────────────────────────────

/// A calendar quarter.
#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord)]
pub struct Quarter {
    pub year: i32,
    /// 1 to 4.
    pub quarter: u8,
}

impl Quarter {
    pub fn new(year: i32, quarter: u8) -> Option<Self> {
        ((2021..=2100).contains(&year) && (1..=4).contains(&quarter))
            .then_some(Self { year, quarter })
    }

    pub fn of(day: time::Date) -> Self {
        Self {
            year: day.year(),
            quarter: (u8::from(day.month()) - 1) / 3 + 1,
        }
    }

    /// `2026-Q3`, as the filed quarters are stored.
    pub fn key(self) -> String {
        format!("{}-Q{}", self.year, self.quarter)
    }

    pub fn start(self) -> String {
        format!("{}-{:02}-01", self.year, (self.quarter - 1) * 3 + 1)
    }

    pub fn end(self) -> String {
        add_months(&self.start(), 2)
            .and_then(|month| end_of_month(&month))
            .unwrap_or_default()
    }

    /// The last day to file and pay: the last day of the month after it.
    pub fn due(self) -> String {
        add_months(&self.start(), 3)
            .and_then(|month| end_of_month(&month))
            .unwrap_or_default()
    }

    #[must_use]
    pub fn next(self) -> Self {
        if self.quarter == 4 {
            Self {
                year: self.year + 1,
                quarter: 1,
            }
        } else {
            Self {
                quarter: self.quarter + 1,
                ..self
            }
        }
    }
}

/// The quarters the entity marked as filed (`2026-Q3`).
pub fn filed_quarters(settings: Option<&Value>) -> Vec<String> {
    settings
        .and_then(|s| s.pointer("/oss/filed"))
        .and_then(Value::as_array)
        .into_iter()
        .flatten()
        .filter_map(Value::as_str)
        .map(str::to_owned)
        .collect()
}

/// `jurisdictionSettings` with a quarter marked as filed, or not.
#[must_use]
pub fn with_filed(settings: Option<&Value>, quarter: Quarter, filed: bool) -> Value {
    let key = quarter.key();
    let mut quarters = filed_quarters(settings);
    quarters.retain(|q| *q != key);
    if filed {
        quarters.push(key);
        quarters.sort();
    }
    let mut all = settings
        .and_then(Value::as_object)
        .cloned()
        .unwrap_or_default();
    all.insert(KEY.to_owned(), json!({ "filed": quarters }));
    Value::Object(all)
}

/// A tax-ledger row of the scheme.
struct Row {
    country: String,
    supply: String,
    /// Percent, as text (`19`).
    rate: String,
    currency: String,
    taxable: f64,
    tax: f64,
    /// The quarter of the sale it is about.
    about: Quarter,
}

/// The invoice a ledger row changes was issued on: a credit note's original,
/// else the invoice's own date (a write-off is booked later than its sale).
const SOLD_ON: &str = "COALESCE((SELECT COALESCE(o.issue_date, n.issue_date) FROM invoices n \
     LEFT JOIN invoices o ON o.id = n.credit_note_for_invoice_id \
     WHERE n.id = tax_lines.source_id)::date, tax_lines.tax_date)";

async fn rows_of(db: &PgPool, entity_id: &str, quarter: Quarter) -> Result<Vec<Row>, DbErr> {
    use tax_lines::Column as C;
    type Raw = (
        Option<String>,
        Option<String>,
        String,
        String,
        String,
        String,
        time::Date,
    );
    let day = |text: String| Expr::val(text).cast_as("date");
    let text = |column: C| Expr::col((tax_lines::Entity, column)).cast_as("text");
    let rows: Vec<Raw> = tax_lines::Entity::find()
        .select_only()
        .column(C::JurisdictionCode)
        .column(C::ReportingCode)
        .expr_as(text(C::Rate), "rate")
        .column(C::Currency)
        .expr_as(text(C::BaseTaxableAmount), "taxable")
        .expr_as(text(C::BaseTaxAmount), "tax")
        .expr_as(Expr::cust(SOLD_ON), "sold_on")
        .filter(C::EntityId.eq(entity_id))
        .filter(C::TaxCategoryCode.eq(CATEGORY))
        .filter(Expr::col((tax_lines::Entity, C::TaxDate)).gte(day(quarter.start())))
        .filter(Expr::col((tax_lines::Entity, C::TaxDate)).lte(day(quarter.end())))
        .into_tuple()
        .all(&orm(db))
        .await?;
    Ok(rows
        .into_iter()
        .map(
            |(country, supply, rate, currency, taxable, tax, sold_on)| Row {
                country: country.unwrap_or_default(),
                supply: supply.unwrap_or_default(),
                rate: js::number_text(js::numeric_text(Some(&rate))),
                currency,
                taxable: js::numeric_text(Some(&taxable)),
                tax: js::numeric_text(Some(&tax)),
                about: Quarter::of(sold_on),
            },
        )
        .collect())
}

/// Sum rows under a key, to the cent.
fn sums<'a, K: Ord>(
    rows: impl Iterator<Item = &'a Row>,
    key: impl Fn(&'a Row) -> K,
) -> BTreeMap<K, (f64, f64)> {
    let mut out: BTreeMap<K, (f64, f64)> = BTreeMap::new();
    for row in rows {
        let sum = out.entry(key(row)).or_default();
        sum.0 = js::round_money(sum.0 + row.taxable);
        sum.1 = js::round_money(sum.1 + row.tax);
    }
    out
}

/// Booked webshop invoices of the quarter with a consumer's destination VAT
/// that are not in the tax ledger: they were made before the scheme was in
/// WeldBooks. `[{ id, invoiceNumber }]`.
async fn outside_ledger(
    db: &PgPool,
    entity_id: &str,
    quarter: Quarter,
) -> Result<Vec<Value>, DbErr> {
    use invoices::Column as C;
    let day = |text: String| Expr::val(text).cast_as("date");
    let rows: Vec<(String, Option<String>)> = invoices::Entity::find()
        .select_only()
        .columns([C::Id, C::InvoiceNumber])
        .filter(C::EntityId.eq(entity_id))
        .filter(C::DeletedAt.is_null())
        .filter(C::JournalEntryId.is_not_null())
        .filter(Expr::col((invoices::Entity, C::IssueDate)).cast_as("date").gte(day(quarter.start())))
        .filter(Expr::col((invoices::Entity, C::IssueDate)).cast_as("date").lte(day(quarter.end())))
        .filter(Expr::cust(
            "EXISTS (SELECT 1 FROM orders o WHERE o.id = invoices.commerce_order_id AND o.vat_treatment = 'oss')",
        ))
        .filter(Expr::cust(
            "NOT EXISTS (SELECT 1 FROM tax_lines t WHERE t.source_id = invoices.id AND t.tax_category_code = 'oss')",
        ))
        .filter(C::TaxTotal.ne(0))
        .order_by_asc(C::IssueDate)
        .order_by_asc(C::Id)
        .into_tuple()
        .all(&orm(db))
        .await?;
    Ok(rows
        .into_iter()
        .map(|(id, number)| json!({ "id": id, "invoiceNumber": number }))
        .collect())
}

/// The return of a quarter: turnover and VAT per country, supply and rate,
/// and apart from it what changes earlier quarters.
///
/// # Errors
///
/// The database's.
pub async fn quarter_return(db: &PgPool, entity: &Value, quarter: Quarter) -> Result<Value, DbErr> {
    let seller = Seller::of(entity);
    let rows = rows_of(db, seller.id, quarter).await?;
    let (own, earlier): (Vec<&Row>, Vec<&Row>) = rows.iter().partition(|r| r.about >= quarter);
    let lines: Vec<Value> = sums(own.iter().copied(), |r| {
        (r.country.as_str(), r.supply.as_str(), r.rate.as_str())
    })
    .into_iter()
    .map(|((country, supply, rate), (taxable, tax))| {
        json!({
            "country": country,
            "supply": supply,
            "rate": js::number_value(js::numeric_text(Some(rate))),
            "taxable": js::number_value(taxable),
            "tax": js::number_value(tax),
        })
    })
    .collect();
    let corrections: Vec<Value> = sums(earlier.iter().copied(), |r| (r.about, r.country.as_str()))
        .into_iter()
        .map(|((about, country), (taxable, tax))| {
            json!({
                "year": about.year,
                "quarter": about.quarter,
                "country": country,
                "taxable": js::number_value(taxable),
                "tax": js::number_value(tax),
            })
        })
        .collect();
    let total = |pick: fn(&Row) -> f64, of: &[&Row]| {
        js::number_value(js::round_money(of.iter().map(|r| pick(r)).sum()))
    };
    let mut foreign: Vec<&str> = rows
        .iter()
        .map(|r| r.currency.as_str())
        .filter(|c| *c != seller.base)
        .collect();
    foreign.sort_unstable();
    foreign.dedup();
    let filed = filed_quarters(entity.get("jurisdictionSettings"));
    Ok(json!({
        "entityId": seller.id,
        "year": quarter.year,
        "quarter": quarter.quarter,
        "periodStart": quarter.start(),
        "periodEnd": quarter.end(),
        "dueDate": quarter.due(),
        "currency": seller.base,
        "registered": registered_in(&orm(db), seller.id, quarter).await?,
        "filed": filed.contains(&quarter.key()),
        "lines": lines,
        "totals": { "taxable": total(|r| r.taxable, &own), "tax": total(|r| r.tax, &own) },
        "corrections": corrections,
        "correctionTax": total(|r| r.tax, &earlier),
        "foreignCurrencies": foreign,
        "missingInvoices": outside_ledger(db, seller.id, quarter).await?,
    }))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_rate_id_names_country_category_and_supply() {
        let rate = OssRate::parse("oss:DE:standard:goods").expect("rate");
        assert_eq!(rate.id(), "oss:DE:standard:goods");
        assert_eq!(rate.percent("2026-05-01").as_deref(), Ok("19"));
        for id in [
            "txr_1",
            "oss:XX:standard:goods",
            "oss:de:standard:goods",
            "oss:DE:zero:goods",
            "oss:DE:standard:other",
            "oss:DE:standard",
            "oss:DE:standard:goods:x",
        ] {
            assert_eq!(OssRate::parse(id), None, "{id}");
        }
    }

    #[test]
    fn every_id_fits_the_column() {
        for country in rates::member_states() {
            for option in rate_options(country, "2026-01-01") {
                assert!(option["id"].as_str().is_some_and(|id| id.len() <= 30));
            }
        }
    }

    #[test]
    fn a_country_offers_each_of_its_rates_once() {
        // Denmark has one rate, for goods and for services.
        assert_eq!(rate_options("DK", "2026-01-01").len(), 2);
        let german = rate_options("DE", "2026-01-01");
        assert_eq!(german[0]["name"], "VAT 19% DE");
        assert_eq!(german[1]["rate"], "7");
        assert_eq!(rate_options("MC", "2026-01-01")[0]["country"], "FR");
        assert_eq!(rate_options("US", "2026-01-01"), Vec::<Value>::new());
    }

    #[test]
    fn quarters_and_their_deadline() {
        let last = Quarter::new(2026, 4).expect("quarter");
        assert_eq!(
            (last.start(), last.end()),
            ("2026-10-01".into(), "2026-12-31".into())
        );
        assert_eq!(last.due(), "2027-01-31");
        assert_eq!(last.next(), Quarter::new(2027, 1).expect("quarter"));
        assert_eq!(last.next().due(), "2027-04-30");
        assert_eq!(Quarter::new(2026, 5), None);
        assert_eq!(
            Quarter::of(time::macros::date!(2026 - 09 - 30)).key(),
            "2026-Q3"
        );
    }

    #[test]
    fn a_quarter_is_marked_filed_next_to_the_other_settings() {
        let quarter = Quarter::new(2026, 3).expect("quarter");
        let stored = json!({ "kor": { "enabled": true }, "oss": { "filed": ["2026-Q2"] } });
        let filed = with_filed(Some(&stored), quarter, true);
        assert_eq!(filed_quarters(Some(&filed)), ["2026-Q2", "2026-Q3"]);
        assert_eq!(filed["kor"]["enabled"], true);
        assert_eq!(
            filed_quarters(Some(&with_filed(Some(&filed), quarter, false))),
            ["2026-Q2"]
        );
    }

    #[test]
    fn the_schemes_tax_is_not_the_sellers_own() {
        let invoice = json!({ "taxTotal": "40.00", "taxBreakdown": [
            { "taxRateId": "txr_1", "taxAmount": 21 },
            { "taxRateId": "oss:DE:standard:goods", "taxAmount": 19 },
        ] });
        assert!((own_tax(&invoice) - 21.0).abs() < 0.001);
        assert!(!only_oss(&invoice));
        assert!(!only_oss(&json!({ "taxTotal": "0", "taxBreakdown": [] })));
    }

    #[test]
    fn last_year_over_is_over_all_this_year() {
        assert_eq!(level_of(100.0, 10_000.01), "over");
        assert_eq!(level_of(10_000.0, 10_000.0), "near");
        assert_eq!(level_of(7_999.0, 0.0), "ok");
    }
}
