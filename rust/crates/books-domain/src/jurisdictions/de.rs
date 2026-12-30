//! Germany (`jurisdictions/de`): VAT IDs and tax numbers.

use super::{TaxIdValidation, js_trim, strip};

/// The ninth digit of a VAT ID, which checks the eight before it (ISO 7064,
/// MOD 11,10).
fn check_digit(digits: &str) -> u32 {
    let product = digits.bytes().fold(10, |product, digit| {
        let sum = (u32::from(digit - b'0') + product) % 10;
        (if sum == 0 { 10 } else { sum }) * 2 % 11
    });
    (11 - product) % 10
}

/// `validateVatId`: `DE` and nine digits.
pub fn validate_vat_id(value: &str) -> TaxIdValidation {
    let compact = strip(value, &['.', '-']).to_uppercase();
    let digits = compact.strip_prefix("DE").unwrap_or(&compact);
    let valid = digits.len() == 9
        && digits.bytes().all(|b| b.is_ascii_digit())
        && !digits.starts_with('0')
        && digits[8..].parse() == Ok(check_digit(&digits[..8]));
    if valid {
        TaxIdValidation::ok(format!("DE{digits}"))
    } else {
        TaxIdValidation::fail("German VAT ID must be DE and 9 digits, like DE136695976")
    }
}

/// `validateTaxNumber`: the Steuernummer, 10 or 11 digits as the tax office
/// writes it (per state), or 13 in the ELSTER form.
pub fn validate_tax_number(value: &str) -> TaxIdValidation {
    let digits = strip(value, &['/']);
    if matches!(digits.len(), 10 | 11 | 13) && digits.bytes().all(|b| b.is_ascii_digit()) {
        TaxIdValidation::ok(js_trim(value).to_owned())
    } else {
        TaxIdValidation::fail("German tax number must be 10, 11 or 13 digits, like 21/815/08150")
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_vat_id_carries_its_check_digit() {
        let vat = |value: &str| validate_vat_id(value).formatted;
        assert_eq!(vat("de 136 695 976").as_deref(), Some("DE136695976"));
        assert_eq!(vat("136695976").as_deref(), Some("DE136695976"));
        for wrong in [
            "",
            "DE136695978",
            "DE036695976",
            "DE13669597",
            "ATU36695976",
        ] {
            assert!(vat(wrong).is_none(), "{wrong}");
        }
    }

    #[test]
    fn the_tax_number_stays_as_it_is_written() {
        let tax = |value: &str| validate_tax_number(value).formatted;
        assert_eq!(tax(" 21/815/08150 ").as_deref(), Some("21/815/08150"));
        assert!(tax("2181508150").is_some());
        assert!(tax("9181/815/08155").is_none());
        assert!(tax("21/815/0815A").is_none());
    }
}
