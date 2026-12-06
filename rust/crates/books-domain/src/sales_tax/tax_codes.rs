//! WeldBooks product tax codes and their mapping to the provider's codes
//! (`jurisdictions/us/tax-codes.ts`). Products store a WeldBooks code in
//! `products.tax_class`, document lines in `tax_code`; the manual engine keys
//! its rules on it, Avalara gets its own code. A line may also carry a
//! provider code directly (`PC040100`), which passes through to Avalara.

use serde_json::{Value, json};

use super::errors::EngineError;
use super::provider::invalid_request;
use super::types::TaxUse;

/// `WELD_TAX_CODES`.
pub const WELD_TAX_CODES: [&str; 12] = [
    "general",
    "saas",
    "digital_goods",
    "services",
    "professional_services",
    "shipping",
    "handling",
    "food_grocery",
    "prepared_food",
    "clothing",
    "prescription_drugs",
    "non_taxable",
];

/// `DEFAULT_WELD_TAX_CODE`: taxable as general tangible goods.
pub const DEFAULT_WELD_TAX_CODE: &str = "general";

/// `isWeldTaxCode(value)`.
pub fn is_weld_tax_code(value: &str) -> bool {
    WELD_TAX_CODES.contains(&value)
}

/// `WELD_TAX_CODE_INFO[code]`: `{ code, label, description, kind }`.
pub fn weld_tax_code_info(code: &str) -> Option<Value> {
    let (label, description, kind) = match code {
        "general" => (
            "General goods",
            "Tangible personal property: physical products that have no special treatment.",
            "goods",
        ),
        "saas" => (
            "Software as a service",
            "Hosted software the customer uses online. Taxable in some states (for example NY, TX, WA, PA, OH) and not in others.",
            "digital",
        ),
        "digital_goods" => (
            "Digital goods",
            "Downloaded software, e-books, music, video and other electronically delivered products.",
            "digital",
        ),
        "services" => (
            "Services",
            "General services. Most states do not tax them; some tax specific kinds.",
            "service",
        ),
        "professional_services" => (
            "Professional services",
            "Consulting, legal, accounting and similar services.",
            "service",
        ),
        "shipping" => (
            "Shipping",
            "Shipping and delivery charges. Taxable in some states when the goods are, and exempt in others when separately stated.",
            "charge",
        ),
        "handling" => (
            "Handling",
            "Handling, packaging and service fees charged with a sale.",
            "charge",
        ),
        "food_grocery" => (
            "Groceries",
            "Food and beverages for home consumption. Exempt or reduced in many states.",
            "goods",
        ),
        "prepared_food" => (
            "Prepared food",
            "Restaurant meals, heated food and food sold with utensils.",
            "goods",
        ),
        "clothing" => (
            "Clothing",
            "Apparel and footwear. Exempt or reduced in some states (for example NJ, PA, MN).",
            "goods",
        ),
        "prescription_drugs" => (
            "Prescription drugs",
            "Drugs sold on a prescription. Exempt in nearly every state.",
            "goods",
        ),
        "non_taxable" => (
            "Non-taxable",
            "Never taxed (for example donations, reimbursements, or items you have confirmed are exempt everywhere you sell).",
            "exempt",
        ),
        _ => return None,
    };
    Some(json!({ "code": code, "label": label, "description": description, "kind": kind }))
}

fn pick(business: &'static str, personal: &'static str, tax_use: TaxUse) -> &'static str {
    match tax_use {
        TaxUse::Business => business,
        TaxUse::Personal => personal,
    }
}

fn avalara_code(code: &str, tax_use: TaxUse) -> Option<&'static str> {
    Some(match code {
        "general" => "P0000000",
        "saas" => pick("SW054002", "SW054000", tax_use),
        "digital_goods" => "D0000000",
        "services" => "S0000000",
        "professional_services" => "SP140000",
        "shipping" => "FR020100",
        "handling" => "OH010000",
        "food_grocery" => "PF050001",
        "prepared_food" => "PA0010000",
        "clothing" => pick("PC030100", "PC040100", tax_use),
        "prescription_drugs" => "PH050102",
        "non_taxable" => "NT",
        _ => return None,
    })
}

/// `isAvalaraTaxCode(value)`: `/^[A-Z]{1,2}[A-Z0-9]{0,10}$/` with a digit,
/// or `NT`.
pub fn is_avalara_tax_code(value: &str) -> bool {
    let bytes = value.as_bytes();
    if bytes.is_empty() || bytes.len() > 12 {
        return false;
    }
    if !bytes
        .iter()
        .all(|b| b.is_ascii_uppercase() || b.is_ascii_digit())
    {
        return false;
    }
    // One or two letters first: the first character is a letter, and the
    // rest (at most ten after the leading letters) letters or digits.
    if !bytes[0].is_ascii_uppercase() {
        return false;
    }
    let leading = if bytes.len() > 1 && bytes[1].is_ascii_uppercase() {
        2
    } else {
        1
    };
    // `[A-Z]{1,2}[A-Z0-9]{0,10}`: up to 12 in all, and any split works when
    // the second char is a letter; with one letter the rest is at most 10.
    if leading == 1 && bytes.len() > 11 {
        return false;
    }
    value == "NT" || bytes.iter().any(u8::is_ascii_digit)
}

/// `toAvalaraTaxCode(code, use)`.
pub fn to_avalara_tax_code(code: &str, tax_use: TaxUse) -> Result<String, EngineError> {
    if let Some(mapped) = avalara_code(code, tax_use) {
        return Ok(mapped.to_owned());
    }
    if is_avalara_tax_code(code) {
        return Ok(code.to_owned());
    }
    if crate::jurisdictions::js_trim(code).is_empty() {
        return Ok("P0000000".to_owned());
    }
    Err(invalid_request(format!(
        "No Avalara tax code is mapped for \"{code}\""
    )))
}

/// `normalizeWeldTaxCode(value)`.
pub fn normalize_weld_tax_code(value: Option<&str>) -> &str {
    match value {
        Some(code) if is_weld_tax_code(code) => code,
        _ => DEFAULT_WELD_TAX_CODE,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn provider_codes() {
        assert!(is_avalara_tax_code("PC040100"));
        assert!(is_avalara_tax_code("NT"));
        assert!(is_avalara_tax_code("P0000000"));
        assert!(is_avalara_tax_code("PA0010000"));
        assert!(!is_avalara_tax_code("general"));
        assert!(!is_avalara_tax_code("ABC"));
        assert!(!is_avalara_tax_code("1A"));
        assert_eq!(
            to_avalara_tax_code("clothing", TaxUse::Business).as_deref(),
            Ok("PC030100")
        );
        assert_eq!(
            to_avalara_tax_code(" ", TaxUse::Business).as_deref(),
            Ok("P0000000")
        );
    }
}
