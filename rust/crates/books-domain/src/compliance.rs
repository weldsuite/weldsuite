//! Invoice compliance (`@weldsuite/books-domain/accounting-compliance`): the
//! buyer's VAT number, the tax categories of an invoice, the notices the law
//! wants printed, and the finalize checks (mandatory identifiers, buyer name,
//! KOR, reverse charge).

use std::collections::BTreeSet;
use std::sync::LazyLock;

use sea_orm::sea_query::Query;
use sea_orm::{ColumnTrait, DbErr, EntityTrait, QueryFilter, QuerySelect};
use serde_json::Value;
use weldsuite_db::{PgPool, orm};
use weldsuite_ports::OutboundHttp;
use weldsuite_schema::tenant::{companies, invoice_items, parties, tax_rates};

use crate::js::truthy;
use crate::jurisdictions::js_trim;

/// `data/invoice.json` (`tools/invoice-export.mts`): the invoice requirements
/// per jurisdiction and language, the compliance notices, the Intl shapes and
/// the standard PDF font metrics.
pub(crate) static INVOICE_DATA: LazyLock<Value> = LazyLock::new(|| {
    serde_json::from_str(include_str!("../data/invoice.json")).unwrap_or(Value::Null)
});

/// `getAdapter(code).getInvoiceRequirements(locale)` without the number
/// formatter: `{ defaultPadding, requiredFields, requiredFooter?, labels }`.
/// `None` for a code without an adapter.
pub fn invoice_requirements(code: &str, locale: &str) -> Option<&'static Value> {
    let code = code.to_uppercase();
    let by_language = INVOICE_DATA["requirements"].get(code.as_str())?;
    // Which language the law fixes: the Dutch, Belgian and Brazilian invoice
    // requirements are statutory wording, chosen by jurisdiction and
    // language, not a UI language list.
    let variant = match code.as_str() {
        "NL" if locale.starts_with("nl") => "nl",
        "BR" if locale.to_lowercase().starts_with("pt") => "pt",
        "NL" | "BR" => "en",
        "IN" | "US" => "any",
        _ => statutory_language(by_language, locale),
    };
    by_language.get(variant)
}

/// The language of `locale` in `by_language`, English when the law has no
/// wording in it.
fn statutory_language<'a>(by_language: &Value, locale: &'a str) -> &'a str {
    let language = locale.split(['-', '_']).next().unwrap_or_default();
    if by_language.get(language).is_some() {
        language
    } else {
        "en"
    }
}

/// The statements of a country that words them per language, for the tax
/// categories of an invoice.
fn country_notices(code: &str, locale: &str, categories: &BTreeSet<String>) -> Vec<&'static str> {
    let worded = &INVOICE_DATA["countryNotices"][code];
    [
        ("eu_b2b_goods", "euGoods"),
        ("eu_b2b_service", "reverseChargeEu"),
        ("reverse_charge", "reverseChargeDomestic"),
        ("export_goods", "export"),
        ("exempt", "exempt"),
        ("outside_scope", "outsideScope"),
    ]
    .into_iter()
    .filter(|(category, _)| categories.contains(*category))
    .filter_map(|(_, notice)| {
        let texts = &worded[notice];
        texts[statutory_language(texts, locale)].as_str()
    })
    .collect()
}

/// A notice constant (`NL_NOTICE_KOR`, …).
pub fn notice(name: &str) -> &'static str {
    INVOICE_DATA["notices"][name].as_str().unwrap_or_default()
}

/// `buildComplianceNotices(entity, categories)`: the statements the law
/// wants printed on `invoice` (both rows as Drizzle returns them).
pub fn build_compliance_notices(
    entity: &Value,
    invoice: &Value,
    categories: &BTreeSet<String>,
) -> Vec<String> {
    let code = entity["jurisdictionCode"].as_str().unwrap_or_default();
    let has = |c: &str| categories.contains(c);
    let mut notices = Vec::new();
    match code {
        "IN" => {
            if has("reverse_charge") {
                notices.push(notice("IN_NOTICE_REVERSE_CHARGE"));
            }
            if has("export_goods") {
                notices.push(notice("IN_NOTICE_EXPORT"));
            }
        }
        "BR" => {
            let regime = crate::jurisdictions::br::regime_of(entity["taxClassification"].as_str());
            if regime == "simples_nacional" {
                notices.push(notice("BR_NOTICE_SIMPLES"));
            }
            if regime == "mei" {
                notices.push(notice("BR_NOTICE_MEI"));
            }
            if has("export_goods") {
                notices.push(notice("BR_NOTICE_EXPORT"));
            }
            notices.push(notice("BR_NOTICE_NOT_FISCAL"));
        }
        "NL" => {
            // A credit note for an invoice from before the scheme keeps its VAT.
            // One-Stop Shop lines carry another country's VAT: no exemption to state for those.
            if kor_applies(entity, invoice)
                && !charges_tax(invoice)
                && !crate::oss::only_oss(invoice)
            {
                notices.push(notice("NL_NOTICE_KOR"));
            }
            if has("eu_b2b_goods") {
                notices.push(notice("NL_NOTICE_ICL"));
            }
            if has("eu_b2b_service") {
                notices.push(notice("NL_NOTICE_REVERSE_CHARGE_EU"));
            } else if has("reverse_charge") {
                notices.push(notice("NL_NOTICE_REVERSE_CHARGE_DOMESTIC"));
            }
        }
        _ => notices.extend(country_notices(
            code,
            entity["locale"].as_str().unwrap_or_default(),
            categories,
        )),
    }
    notices.into_iter().map(str::to_owned).collect()
}

/// Whether the entity is in the KOR on the invoice's own date.
pub fn kor_applies(entity: &Value, invoice: &Value) -> bool {
    let issued = invoice["issueDate"]
        .as_str()
        .and_then(crate::js::js_date_millis)
        .unwrap_or_else(crate::http::now_ms);
    crate::guards::is_kor_active(
        entity["jurisdictionCode"].as_str().unwrap_or_default(),
        entity.get("jurisdictionSettings"),
        issued,
    )
}

/// Whether the invoice charges the seller's own VAT.
fn charges_tax(invoice: &Value) -> bool {
    crate::oss::own_tax(invoice).abs() > 0.0
}

/// `entityHasInvoiceAddress(entity)`: a street line and a city at least.
pub fn entity_has_invoice_address(entity: &Value) -> bool {
    crate::address::normalize_postal_address(entity.get("address"))
        .is_some_and(|a| truthy(a.get("line1")) && truthy(a.get("city")))
}

/// `CHECKED_INVOICE_FIELDS`.
const CHECKED_INVOICE_FIELDS: [&str; 5] =
    ["vatNumber", "registrationNumber", "iban", "bic", "address"];

/// `missingEntityInvoiceFieldCodes(entity, requirements)`.
pub fn missing_entity_invoice_field_codes(entity: &Value, requirements: &Value) -> Vec<String> {
    let tax_identifier = |field: &str| truthy(entity["taxIdentifiers"].get(field));
    let present = |field: &str| match field {
        "vatNumber" if truthy(requirements.get("registrationNumberSuffices")) => {
            tax_identifier(field) || tax_identifier("registrationNumber")
        }
        "vatNumber" | "registrationNumber" => tax_identifier(field),
        "iban" | "bic" => truthy(entity["bankDetails"].get(field)),
        "address" => entity_has_invoice_address(entity),
        _ => true,
    };
    let mut required: Vec<String> = requirements["requiredFields"]
        .as_array()
        .map(|fields| {
            fields
                .iter()
                .filter_map(Value::as_str)
                .map(str::to_owned)
                .collect()
        })
        .unwrap_or_default();
    if !required.iter().any(|f| f == "address") {
        required.push("address".into());
    }
    required
        .into_iter()
        .filter(|field| CHECKED_INVOICE_FIELDS.contains(&field.as_str()) && !present(field))
        .collect()
}

/// What VIES said about a VAT number (`ViesResult`, the part finalize reads).
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct ViesCheck {
    pub available: bool,
    pub valid: bool,
}

/// `checkVatNumber(db, vatNumber)`: the buyer's VAT number against VIES
/// ([`crate::vies`], through the outbound HTTP port, cached in
/// `vies_checks`). Without the port VIES reads as unavailable: a
/// reverse-charge invoice is finalized with the "could not verify" warning, as
/// on Global while VIES is down.
pub async fn check_vat_number(
    db: &PgPool,
    http: Option<&OutboundHttp>,
    vat_number: &str,
) -> Result<ViesCheck, DbErr> {
    let result = crate::vies::check_vat_number(db, http, vat_number).await?;
    Ok(ViesCheck {
        available: result.available,
        valid: result.valid,
    })
}

/// [`check_vat_number`] on the caller's connection (inside a transaction).
pub async fn check_vat_number_on(
    conn: &mut sqlx::PgConnection,
    http: Option<&OutboundHttp>,
    vat_number: &str,
) -> Result<ViesCheck, DbErr> {
    let result = crate::vies::check_vat_number_on(conn, http, vat_number).await?;
    Ok(ViesCheck {
        available: result.available,
        valid: result.valid,
    })
}

/// `ComplianceCheckResult`.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct ComplianceCheck {
    pub errors: Vec<String>,
    pub warnings: Vec<String>,
    pub buyer_vat_number: Option<String>,
    pub missing_entity_fields: Vec<String>,
}

impl ComplianceCheck {
    pub fn ok(&self) -> bool {
        self.errors.is_empty()
    }
}

fn label(labels: &Value, field: &str) -> String {
    match field {
        "vatNumber" => labels["vatNumberLabel"]
            .as_str()
            .unwrap_or(field)
            .to_owned(),
        "registrationNumber" => labels["registrationLabel"]
            .as_str()
            .unwrap_or(field)
            .to_owned(),
        "iban" => "IBAN".to_owned(),
        "bic" => "BIC".to_owned(),
        "address" => "business address (street and city)".to_owned(),
        other => other.to_owned(),
    }
}

/// `validateInvoiceForFinalize(db, entity, invoice, categories)`: the
/// jurisdiction's invoice requirements, checked when an invoice is
/// finalized. `entity` and `invoice` are rows as Drizzle returns them.
pub async fn validate_invoice_for_finalize(
    db: &PgPool,
    http: Option<&OutboundHttp>,
    entity: &Value,
    invoice: &Value,
    categories: &BTreeSet<String>,
) -> Result<ComplianceCheck, DbErr> {
    let mut check = ComplianceCheck::default();
    let code = entity["jurisdictionCode"].as_str().unwrap_or_default();
    if crate::jurisdictions::has_adapter(code) {
        // The message is English, so it names the fields in English too ("VAT number", not
        // "BTW-nummer"): the required fields are the same in every language of the jurisdiction.
        if let Some(requirements) = invoice_requirements(code, "en") {
            check.missing_entity_fields = missing_entity_invoice_field_codes(entity, requirements);
            let missing: Vec<String> = check
                .missing_entity_fields
                .iter()
                .map(|field| label(&requirements["labels"], field))
                .collect();
            if !missing.is_empty() {
                check.errors.push(format!(
                    "Entity is missing legally required invoice fields: {}. Add them under Settings > Bookkeeping & payroll > (this entity) > Edit before finalizing.",
                    missing.join(", ")
                ));
            }
        }
    }

    // The buyer's name is on every invoice: the document's own, else the contact's.
    if !invoice_has_buyer_name(db, invoice).await? {
        check.errors.push("The invoice has no customer name. Choose a customer (or enter the customer name) on the invoice before finalizing.".to_owned());
    }

    if kor_applies(entity, invoice)
        && charges_tax(invoice)
        && invoice["type"].as_str() != Some("credit_note")
    {
        check.errors.push("This entity uses the kleineondernemersregeling (KOR) — invoices must not charge BTW. Use the exempt tax rate on all lines.".to_owned());
    }

    if invoice_uses_reverse_charge(categories) {
        let ordered = crate::order_vat::buyer_vat_number(invoice).map(str::to_owned);
        let from_order = ordered.is_some();
        let buyer = match ordered {
            Some(number) => Some(number),
            None => get_contact_vat_number(db, invoice["contactId"].as_str()).await?,
        };
        match buyer.as_deref().filter(|v| !v.is_empty()) {
            None => check.errors.push("Reverse-charge / intracommunautaire invoices require the customer's VAT number on their company record.".to_owned()),
            Some(vat) => {
                let vies = check_vat_number(db, http, vat).await?;
                if vies.available && !vies.valid && from_order {
                    // It was valid when the order was placed, which decides the VAT.
                    check.warnings.push(format!("Customer VAT number {vat} was valid when the order was placed, but VIES no longer accepts it. The invoice was finalized without VAT, as ordered; check the number with the customer."));
                } else if vies.available && !vies.valid {
                    check.errors.push(format!("Customer VAT number {vat} failed VIES validation — the 0% reverse-charge treatment is not allowed with an invalid number."));
                } else if !vies.available {
                    check.warnings.push(format!("VIES is currently unavailable — could not verify customer VAT number {vat}. The invoice was finalized; re-validate later."));
                }
            }
        }
        check.buyer_vat_number = buyer;
    }
    check_oss(db, entity, invoice, &mut check).await?;
    Ok(check)
}

/// The One-Stop Shop ([`crate::oss`]): its VAT must be the customer's
/// country's, a business is not in it, and a seller over the threshold
/// without a registration is told so.
async fn check_oss(
    db: &PgPool,
    entity: &Value,
    invoice: &Value,
    check: &mut ComplianceCheck,
) -> Result<(), DbErr> {
    let id = invoice["id"].as_str().unwrap_or_default();
    if invoice["type"].as_str() == Some("credit_note") {
        return Ok(());
    }
    let rates = crate::oss::rates_used(db, id).await?;
    if !rates.is_empty() {
        let buyer = crate::oss::buyer_of(db, id).await?;
        match buyer.country.as_deref() {
            None => check.warnings.push("The invoice charges the VAT of the customer's country (OSS), but the customer has no country. Enter the country in the customer's address.".to_owned()),
            Some(country) => {
                if let Some(other) = rates.iter().find(|r| r.country != country)
                    && invoice["commerceOrderId"].as_str().is_none()
                {
                    check.errors.push(format!("The invoice charges the VAT of {} (OSS), but it goes to {country}. Choose a VAT rate of {country}.", other.country));
                }
            }
        }
        if let Some(vat) = buyer.vat_number {
            check.warnings.push(format!("The customer has a VAT number ({vat}). The One-Stop Shop (OSS) is for consumers: a business in another EU country usually gets a reverse-charge invoice."));
        }
    }
    check
        .warnings
        .extend(crate::oss::missing_registration(db, entity, invoice).await?);
    Ok(())
}

/// `invoiceHasBuyerName(db, invoice)`.
async fn invoice_has_buyer_name(db: &PgPool, invoice: &Value) -> Result<bool, DbErr> {
    if invoice["contactName"]
        .as_str()
        .is_some_and(|n| !js_trim(n).is_empty())
    {
        return Ok(true);
    }
    let Some(contact_id) = invoice["contactId"].as_str().filter(|id| !id.is_empty()) else {
        return Ok(false);
    };
    let name: Option<Option<String>> = parties::Entity::find()
        .select_only()
        .column(parties::Column::DisplayName)
        .filter(parties::Column::Id.eq(contact_id))
        .into_tuple()
        .one(&orm(db))
        .await?;
    Ok(name.flatten().is_some_and(|n| !js_trim(&n).is_empty()))
}

/// `getContactVatNumber(db, partyId)`: parties carry no tax ids, the
/// company row they wrap does.
pub async fn get_contact_vat_number(
    db: &PgPool,
    party_id: Option<&str>,
) -> Result<Option<String>, DbErr> {
    let Some(party_id) = party_id.filter(|id| !id.is_empty()) else {
        return Ok(None);
    };
    let db = orm(db);
    let company: Option<Option<String>> = parties::Entity::find()
        .select_only()
        .column(parties::Column::CompanyId)
        .filter(parties::Column::Id.eq(party_id))
        .into_tuple()
        .one(&db)
        .await?;
    let Some(company_id) = company.flatten().filter(|id| !id.is_empty()) else {
        return Ok(None);
    };
    let vat: Option<Option<String>> = companies::Entity::find()
        .select_only()
        .column(companies::Column::VatNumber)
        .filter(companies::Column::Id.eq(company_id))
        .into_tuple()
        .one(&db)
        .await?;
    Ok(vat.flatten())
}

/// `collectInvoiceTaxCategories(db, invoiceId)`: the distinct tax category
/// codes of the invoice's live lines.
pub async fn collect_invoice_tax_categories(
    db: &PgPool,
    invoice_id: &str,
) -> Result<BTreeSet<String>, DbErr> {
    let rates_used = Query::select()
        .column(invoice_items::Column::TaxRateId)
        .from(invoice_items::Entity)
        .and_where(invoice_items::Column::InvoiceId.eq(invoice_id))
        .and_where(invoice_items::Column::DeletedAt.is_null())
        .and_where(invoice_items::Column::TaxRateId.ne(""))
        .to_owned();
    let codes: Vec<Option<String>> = tax_rates::Entity::find()
        .select_only()
        .column(tax_rates::Column::TaxCategoryCode)
        .filter(tax_rates::Column::Id.in_subquery(rates_used))
        .into_tuple()
        .all(&orm(db))
        .await?;
    Ok(codes
        .into_iter()
        .flatten()
        .filter(|code| !code.is_empty())
        .collect())
}

/// `invoiceUsesReverseCharge(categories)`.
pub fn invoice_uses_reverse_charge(categories: &BTreeSet<String>) -> bool {
    ["reverse_charge", "eu_b2b_service", "eu_b2b_goods"]
        .iter()
        .any(|code| categories.contains(*code))
}
