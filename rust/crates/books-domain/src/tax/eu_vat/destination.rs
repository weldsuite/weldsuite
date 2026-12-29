//! EU destination VAT for a document of a legal entity: the database side of
//! [`super::decide`]. It reads the seller's country and OSS registration,
//! asks VIES about the buyer's VAT number, and calculates.
//!
//! It sits next to `calculate_document_tax` and is used for a sales
//! document of an EU entity whose buyer is given (WeldCommerce orders and
//! carts; an invoice built from an order). `calculate_document_tax` itself
//! keeps its rate-table, US, India and Brazil behaviour.

use sea_orm::{ColumnTrait, DbErr, EntityTrait, QueryFilter, QuerySelect};
use serde_json::{Value, json};
use sqlx::PgConnection;
use weldsuite_db::{OrmConn, PgPool};
use weldsuite_ports::OutboundHttp;
use weldsuite_schema::tenant::entities;

use super::decide::{
    self, BuyerVat, DestinationInput, DestinationLine, EuTreatment, EuVatLine, EuVatResult,
    SupplyKind, ZeroRatedGross,
};
use super::rates::{self, RateError, VatCategory};
use crate::tax::{CalculatedDocumentTax, CalculatedLine, TaxError};

/// Why an EU destination calculation failed. Every variant is an error the
/// caller answers (503 `TAX_ENGINE_UNAVAILABLE` for the engine ones): it
/// never becomes zero tax.
#[derive(Debug)]
pub enum EuVatError {
    /// No such (live) entity.
    EntityNotFound(String),
    /// The entity is not in the EU: use `calculate_document_tax`.
    SellerNotEu(String),
    /// The buyer's country is missing or not an ISO alpha-2 code.
    InvalidBuyerCountry(String),
    Rate(RateError),
    Database(DbErr),
}

impl std::fmt::Display for EuVatError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            Self::EntityNotFound(id) => write!(f, "accounting entity {id} not found"),
            Self::SellerNotEu(code) => {
                write!(f, "the entity's jurisdiction {code} is not in the EU")
            }
            Self::InvalidBuyerCountry(country) => {
                write!(f, "the buyer's country {country:?} is not a country code")
            }
            Self::Rate(error) => error.fmt(f),
            Self::Database(error) => error.fmt(f),
        }
    }
}

impl std::error::Error for EuVatError {}

impl From<RateError> for EuVatError {
    fn from(error: RateError) -> Self {
        Self::Rate(error)
    }
}

impl From<DbErr> for EuVatError {
    fn from(error: DbErr) -> Self {
        Self::Database(error)
    }
}

impl From<EuVatError> for TaxError {
    fn from(error: EuVatError) -> Self {
        match error {
            EuVatError::EntityNotFound(_)
            | EuVatError::SellerNotEu(_)
            | EuVatError::InvalidBuyerCountry(_) => Self::Calculation(error.to_string()),
            EuVatError::Rate(_) => Self::Internal(error.to_string()),
            EuVatError::Database(error) => Self::Database(error),
        }
    }
}

/// What [`calculate_eu_destination_tax`] is given.
#[derive(Debug, Clone, Copy)]
pub struct EuTaxArgs<'a> {
    /// The seller: the workspace's default legal entity.
    pub entity_id: &'a str,
    /// The buyer's country (ISO alpha-2).
    pub buyer_country: &'a str,
    /// The buyer's VAT number as typed; a business when present.
    pub buyer_vat_number: Option<&'a str>,
    pub prices_include_vat: bool,
    pub supply: SupplyKind,
    pub zero_rated_gross: ZeroRatedGross,
    /// The tax point (`YYYY-MM-DD`); today when `None`.
    pub date: Option<&'a str>,
    pub lines: &'a [DestinationLine],
}

/// The entity's country, from `entities.jurisdiction_code`.
async fn seller_country(conn: &mut PgConnection, entity_id: &str) -> Result<String, EuVatError> {
    let code: Option<String> = entities::Entity::find()
        .select_only()
        .column(entities::Column::JurisdictionCode)
        .filter(entities::Column::Id.eq(entity_id))
        .filter(entities::Column::DeletedAt.is_null())
        .into_tuple()
        .one(&OrmConn::new(conn))
        .await?;
    let code = code.ok_or_else(|| EuVatError::EntityNotFound(entity_id.to_owned()))?;
    if rates::is_eu_member(&code) {
        Ok(code.to_ascii_uppercase())
    } else {
        Err(EuVatError::SellerNotEu(code))
    }
}

/// What VIES says about the buyer, for a sale to another member state.
async fn buyer_vat(
    conn: &mut PgConnection,
    http: Option<&OutboundHttp>,
    seller: &str,
    buyer_country: &str,
    vat_number: Option<&str>,
) -> Result<BuyerVat, DbErr> {
    let Some(number) = vat_number.map(str::trim).filter(|n| !n.is_empty()) else {
        return Ok(BuyerVat::None);
    };
    // VIES is only needed where reverse charge is possible.
    if !rates::is_eu_member(buyer_country)
        || rates::vat_prefix(seller) == rates::vat_prefix(buyer_country)
    {
        return Ok(BuyerVat::None);
    }
    let Some(normalized) = crate::vies::normalize_vat_number(number) else {
        return Ok(BuyerVat::Invalid);
    };
    if normalized.country_code != rates::vat_prefix(buyer_country) {
        return Ok(BuyerVat::Invalid);
    }
    let check = crate::compliance::check_vat_number_on(conn, http, &normalized.full).await?;
    Ok(match (check.available, check.valid) {
        (false, _) => BuyerVat::Unavailable,
        (true, true) => BuyerVat::Valid,
        (true, false) => BuyerVat::Invalid,
    })
}

/// The VAT of a sale of the entity to a buyer in `buyer_country`, by the
/// EU destination rules (ADR COM-014).
///
/// - domestic: the seller's rate of each line's category;
/// - a business in another member state with a VIES-valid VAT number:
///   reverse charge at 0%;
/// - a consumer in another member state: the destination rate when the
///   entity has an active `oss` registration, else the seller's rate;
/// - VIES unreachable: charged as for a consumer, `vies_unavailable` set;
/// - a buyer outside the EU: 0%.
///
/// Errors (database, rates, an entity outside the EU) are returned, never
/// turned into zero tax.
pub async fn calculate_eu_destination_tax(
    db: &PgPool,
    http: Option<&OutboundHttp>,
    args: &EuTaxArgs<'_>,
) -> Result<EuVatResult, EuVatError> {
    let mut conn = db.acquire().await.map_err(weldsuite_db::orm_error)?;
    calculate_eu_destination_tax_on(&mut conn, http, args).await
}

/// [`calculate_eu_destination_tax`] on the caller's connection. A caller
/// inside a transaction (an order being written) uses this one: the tenant
/// pool may hold a single connection, which the transaction already has.
pub async fn calculate_eu_destination_tax_on(
    conn: &mut PgConnection,
    http: Option<&OutboundHttp>,
    args: &EuTaxArgs<'_>,
) -> Result<EuVatResult, EuVatError> {
    let buyer_country = args.buyer_country.trim();
    if buyer_country.len() != 2 || !buyer_country.bytes().all(|b| b.is_ascii_alphabetic()) {
        return Err(EuVatError::InvalidBuyerCountry(
            args.buyer_country.to_owned(),
        ));
    }
    let seller = seller_country(conn, args.entity_id).await?;
    let today = rates::today();
    let date = args.date.unwrap_or(&today);
    // Monaco is French VAT territory: its buyers hold French VAT numbers.
    let territory = rates::territory(buyer_country);
    let vat = buyer_vat(conn, http, &seller, &territory, args.buyer_vat_number).await?;
    let oss = crate::oss::registered_on(&OrmConn::new(conn), args.entity_id, date).await?;
    // Under the Dutch small-business scheme the seller's own VAT is not charged.
    let (treatment, _) = decide::decide_treatment(&seller, buyer_country, vat, oss);
    let own_vat = matches!(
        treatment,
        EuTreatment::Domestic | EuTreatment::SellerRateCrossBorder
    );
    let exempt: Vec<DestinationLine>;
    let lines =
        if own_vat && crate::kor::active_on(&OrmConn::new(conn), args.entity_id, date).await? {
            exempt = args
                .lines
                .iter()
                .map(|line| DestinationLine {
                    category: VatCategory::Exempt,
                    ..*line
                })
                .collect();
            &exempt
        } else {
            args.lines
        };
    Ok(decide::calculate(&DestinationInput {
        seller_country: &seller,
        buyer_country,
        buyer_vat: vat,
        oss_registered: oss,
        date,
        prices_include_vat: args.prices_include_vat,
        supply: args.supply,
        zero_rated_gross: args.zero_rated_gross,
        lines,
    })?)
}

/// `1234` as `12.34`.
fn money(minor: i64) -> String {
    let sign = if minor < 0 { "-" } else { "" };
    let abs = minor.unsigned_abs();
    format!("{sign}{}.{:02}", abs / 100, abs % 100)
}

/// `2100` as `21`, `2550` as `25.5`.
fn rate_text(rate_bps: u32) -> String {
    let (whole, part) = (rate_bps / 100, rate_bps % 100);
    match part {
        0 => whole.to_string(),
        p if p % 10 == 0 => format!("{whole}.{}", p / 10),
        p => format!("{whole}.{p:02}"),
    }
}

impl EuVatResult {
    /// The `taxRateId` of a line taxed under the One-Stop Shop.
    fn oss_rate_id(&self, line: &EuVatLine, supply: SupplyKind) -> Option<String> {
        if self.treatment != EuTreatment::Oss || line.rate_bps == 0 {
            return None;
        }
        let country = self.rate_country.as_deref()?;
        crate::oss::OssRate::for_line(country, line.category, supply).map(|rate| rate.id())
    }

    /// The result as the shape invoices use (`CalculatedDocumentTax`), for
    /// an invoice built from an order. `discount_total_minor` is what the
    /// lines were already reduced by (informational, as on invoices). A line
    /// under the One-Stop Shop gets its `oss:` rate id, so it reaches the tax
    /// ledger and the OSS return.
    pub fn to_calculated(
        &self,
        discount_total_minor: i64,
        supply: SupplyKind,
    ) -> CalculatedDocumentTax {
        let mut breakdown: Vec<(u32, Option<String>, i64, i64)> = Vec::new();
        for line in &self.lines {
            let id = self.oss_rate_id(line, supply);
            match breakdown
                .iter_mut()
                .find(|(rate, of, _, _)| *rate == line.rate_bps && *of == id)
            {
                Some((_, _, net, tax)) => {
                    *net += line.net_minor;
                    *tax += line.tax_minor;
                }
                None => breakdown.push((line.rate_bps, id, line.net_minor, line.tax_minor)),
            }
        }
        let tax_breakdown: Vec<Value> = breakdown
            .into_iter()
            .map(|(rate, id, net, tax)| {
                let mut row = json!({
                    "taxRateId": id.clone().unwrap_or_default(),
                    "taxRateName": match &self.rate_country {
                        Some(country) => format!("VAT {}% {country}", rate_text(rate)),
                        None => format!("VAT {}%", rate_text(rate)),
                    },
                    "taxRate": f64::from(rate) / 100.0,
                    "taxableAmount": amount_number(net),
                    "taxAmount": amount_number(tax),
                });
                if id.is_some() {
                    row["taxCategoryCode"] = Value::String(crate::oss::CATEGORY.to_owned());
                }
                if let Some(code) = self.reverse_charge_category {
                    row["taxCategoryCode"] = Value::String(code.to_owned());
                }
                row
            })
            .collect();
        CalculatedDocumentTax {
            subtotal: money(self.net_total_minor),
            discount_total: money(discount_total_minor),
            tax_total: money(self.tax_total_minor),
            total: money(self.gross_total_minor),
            balance_due: money(self.gross_total_minor),
            tax_breakdown,
            processed_items: self
                .lines
                .iter()
                .map(|line| CalculatedLine {
                    line_total: money(line.net_minor),
                    line_total_with_tax: money(line.gross_minor),
                    tax_amount: money(line.tax_minor),
                    tax_rate_id: self.oss_rate_id(line, supply),
                    tax_rate: Some(rate_text(line.rate_bps)),
                    tax_code: self.reverse_charge_category.map(str::to_owned),
                })
                .collect(),
            sales_tax: None,
            tax_warnings: self
                .vies_unavailable
                .then(|| vec!["VIES could not be reached; charged as for a consumer".to_owned()]),
        }
    }
}

/// A money amount as the breakdown rows hold it: a JSON number of two decimals.
fn amount_number(minor: i64) -> Value {
    money(minor)
        .parse::<f64>()
        .ok()
        .and_then(serde_json::Number::from_f64)
        .map_or(Value::Null, Value::Number)
}
