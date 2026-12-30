//! Belgium (`jurisdictions/be`): VAT and enterprise numbers.

use super::{TaxIdValidation, strip};

/// The enterprise number (KBO / BCE) in `value`, as ten digits: it starts
/// with 0 or 1, and its last two digits are 97 minus the remainder of the
/// first eight divided by 97. "BE" in front of it is left out.
fn enterprise_number(value: &str) -> Option<String> {
    let compact = strip(value, &['.', '-']).to_uppercase();
    let digits = compact.strip_prefix("BE").unwrap_or(&compact);
    if digits.len() != 10
        || !digits.starts_with(['0', '1'])
        || !digits.bytes().all(|b| b.is_ascii_digit())
    {
        return None;
    }
    let (number, check) = digits.split_at(8);
    let valid = 97 - number.parse::<u32>().ok()? % 97 == check.parse::<u32>().ok()?;
    valid.then(|| digits.to_owned())
}

/// `validateVatNumber`: `BE` and the enterprise number.
pub fn validate_vat_number(value: &str) -> TaxIdValidation {
    match enterprise_number(value) {
        Some(number) => TaxIdValidation::ok(format!("BE{number}")),
        None => {
            TaxIdValidation::fail("Belgian VAT number must be BE and 10 digits, like BE0123456749")
        }
    }
}

/// `validateEnterpriseNumber`: the ten digits.
pub fn validate_enterprise_number(value: &str) -> TaxIdValidation {
    match enterprise_number(value) {
        Some(number) => TaxIdValidation::ok(number),
        None => {
            TaxIdValidation::fail("Belgian enterprise number must be 10 digits, like 0123.456.749")
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn numbers_carry_their_check_digits() {
        let vat = |value: &str| validate_vat_number(value).formatted;
        assert_eq!(vat("BE 0123.456.749").as_deref(), Some("BE0123456749"));
        assert_eq!(vat("0123456749").as_deref(), Some("BE0123456749"));
        for wrong in [
            "",
            "BE0123456789",
            "BE2123456749",
            "NL0123456749",
            "BE123456749",
        ] {
            assert!(vat(wrong).is_none(), "{wrong}");
        }
        assert_eq!(
            validate_enterprise_number("be 0123-456-749")
                .formatted
                .as_deref(),
            Some("0123456749")
        );
    }
}
