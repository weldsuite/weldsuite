//! France (`jurisdictions/fr`): VAT numbers, SIREN and SIRET.

use super::{TaxIdValidation, strip};

/// The Luhn check of a SIREN or SIRET.
fn passes_luhn(digits: &str) -> bool {
    let sum: u32 = digits
        .bytes()
        .rev()
        .enumerate()
        .map(|(index, digit)| {
            let value = u32::from(digit - b'0') * if index % 2 == 1 { 2 } else { 1 };
            if value > 9 { value - 9 } else { value }
        })
        .sum();
    sum.is_multiple_of(10)
}

fn is_number(text: &str, length: usize) -> bool {
    text.len() == length && text.bytes().all(|b| b.is_ascii_digit()) && passes_luhn(text)
}

/// Whether `key` can stand before the SIREN: two digits that follow from it,
/// or two characters with a letter (no I or O) that do not.
fn is_key(key: &str, siren: &str) -> bool {
    if key.bytes().all(|b| b.is_ascii_digit()) {
        let siren: u32 = siren.parse().unwrap_or_default();
        return key.parse() == Ok((12 + 3 * (siren % 97)) % 97);
    }
    key.bytes()
        .all(|b| b.is_ascii_digit() || (b.is_ascii_uppercase() && !matches!(b, b'I' | b'O')))
}

/// `validateVatNumber`: `FR`, a key of two characters and the SIREN.
pub fn validate_vat_number(value: &str) -> TaxIdValidation {
    let compact = strip(value, &['.', '-']).to_uppercase();
    let number = compact.strip_prefix("FR").unwrap_or(&compact);
    let valid = number
        .split_at_checked(2)
        .is_some_and(|(key, siren)| is_number(siren, 9) && is_key(key, siren));
    if valid {
        TaxIdValidation::ok(format!("FR{number}"))
    } else {
        TaxIdValidation::fail(
            "French VAT number must be FR, 2 characters and the SIREN, like FR44732829320",
        )
    }
}

/// `validateSiren`: the SIREN of the company, or the SIRET of its seat, which
/// starts with it.
pub fn validate_siren(value: &str) -> TaxIdValidation {
    let digits = strip(value, &['.', '-']);
    let siret = is_number(&digits, 14) && is_number(&digits[..9], 9);
    if siret || is_number(&digits, 9) {
        TaxIdValidation::ok(digits)
    } else {
        TaxIdValidation::fail("SIREN must be 9 digits, like 732829320, or a SIRET of 14 digits")
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_vat_number_is_a_key_and_the_siren() {
        let vat = |value: &str| validate_vat_number(value).formatted;
        assert_eq!(vat("fr 44 732 829 320").as_deref(), Some("FR44732829320"));
        assert!(vat("FRK7732829320").is_some());
        for wrong in [
            "",
            "FR45732829320",
            "FR44732829321",
            "FRO1732829320",
            "732829320",
            "FRé1732829320",
        ] {
            assert!(vat(wrong).is_none(), "{wrong}");
        }
    }

    #[test]
    fn a_siren_or_the_siret_that_starts_with_it() {
        let siren = |value: &str| validate_siren(value).formatted;
        assert_eq!(siren("732 829 320").as_deref(), Some("732829320"));
        assert_eq!(
            siren("732 829 320 00074").as_deref(),
            Some("73282932000074")
        );
        for wrong in ["", "732829321", "73282932000075", "7328293200007"] {
            assert!(siren(wrong).is_none(), "{wrong}");
        }
    }
}
