//! The Netherlands (`jurisdictions/nl`): BTW and `KvK` numbers, the names of
//! the seeded rates the lazy rate update renames or adds.

use super::{DATA, TaxIdValidation, strip};

/// The Belastingdienst's account for what is paid on a return (BTW,
/// loonheffing, the other taxes it collects), as an IBAN without spaces. A
/// payment out to it that names a VAT return is booked to VAT payable by the
/// automatic bank matching.
pub const TAX_AUTHORITY_IBANS: &[&str] = &["NL86INGB0002445588"];

/// Whether `iban` (any spacing and case) is the tax authority's.
pub fn is_tax_authority_iban(iban: &str) -> bool {
    let normalized = strip(iban, &[]).to_uppercase();
    TAX_AUTHORITY_IBANS.contains(&normalized.as_str())
}

/// Whether a payment's description names a VAT return: an *aangifte*,
/// *btw* or *omzetbelasting* reference.
pub fn names_vat_return(description: &str) -> bool {
    let lower = description.to_lowercase();
    ["aangifte", "btw", "omzetbelasting"]
        .iter()
        .any(|word| lower.contains(word))
}

/// `validateBtwNumber`: `NL` + 9 digits + `B` + 2 digits.
pub fn validate_btw_number(value: &str) -> TaxIdValidation {
    let normalized = strip(value, &[]).to_uppercase();
    let bytes = normalized.as_bytes();
    let shaped = bytes.len() == 14
        && normalized.starts_with("NL")
        && bytes[2..11].iter().all(u8::is_ascii_digit)
        && bytes[11] == b'B'
        && bytes[12..].iter().all(u8::is_ascii_digit);
    if !shaped {
        return TaxIdValidation::fail("Dutch BTW number must match format NL123456789B01");
    }
    TaxIdValidation::ok(normalized)
}

/// The omzetbelastingnummer a return is filed under: nine digits that pass
/// the elfproef (a BSN or RSIN), `B` and a suffix from 01, without "NL"
/// (`001234567B01`). A company's is its btw-id without "NL". A sole trader's
/// btw-id has other digits than their omzetbelastingnummer (which contains
/// their BSN), and those fail the elfproef.
pub fn validate_omzetbelastingnummer(value: &str) -> TaxIdValidation {
    let compact = strip(value, &['.', '-']).to_uppercase();
    let number = compact.strip_prefix("NL").unwrap_or(&compact);
    let bytes = number.as_bytes();
    let shaped = bytes.len() == 12
        && bytes[..9].iter().all(u8::is_ascii_digit)
        && !number.starts_with("000")
        && bytes[9] == b'B'
        && bytes[10..].iter().all(u8::is_ascii_digit)
        && !number.ends_with("00");
    if !shaped || !passes_elfproef(&bytes[..9]) {
        return TaxIdValidation::fail(
            "The omzetbelastingnummer must be the 9 digits, B and 2 digits from the letter of the Belastingdienst, like 123456782B01",
        );
    }
    TaxIdValidation::ok(number)
}

/// The Belastingdienst's elfproef over nine ASCII digits: the first eight
/// weighted 9 to 2, modulo 11, is the ninth.
fn passes_elfproef(digits: &[u8]) -> bool {
    let sum: u32 = digits[..8]
        .iter()
        .zip((2..=9).rev())
        .map(|(digit, weight)| u32::from(digit - b'0') * weight)
        .sum();
    sum % 11 == u32::from(digits[8] - b'0')
}

/// `validateKvk`: 8 digits.
pub fn validate_kvk(value: &str) -> TaxIdValidation {
    let normalized = strip(value, &[]);
    if normalized.len() != 8 || !normalized.bytes().all(|b| b.is_ascii_digit()) {
        return TaxIdValidation::fail("KVK number must be 8 digits");
    }
    TaxIdValidation::ok(normalized)
}

fn name(key: &str) -> &'static str {
    DATA["nl"][key].as_str().unwrap_or_default()
}

/// `NL_EU_SERVICES_RATE_NAME`.
pub fn eu_services_rate_name() -> &'static str {
    name("euServicesRateName")
}

/// `NL_ICL_GOODS_RATE_NAME`.
pub fn icl_goods_rate_name() -> &'static str {
    name("iclGoodsRateName")
}

/// `NL_LEGACY_EU_RATE_NAME`.
pub fn legacy_eu_rate_name() -> &'static str {
    name("legacyEuRateName")
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn omzetbelastingnummer() {
        let read = |value: &str| validate_omzetbelastingnummer(value).formatted;
        assert_eq!(read("123456782B01").as_deref(), Some("123456782B01"));
        assert_eq!(read("NL 0010.00044.b37").as_deref(), Some("001000044B37"));
        for wrong in [
            "",
            // Fails the elfproef, as a sole trader's btw-id does.
            "NL123456789B01",
            "123456782B00",
            "000000000B01",
            "123456782C01",
            "12345678B01",
            "123456782",
        ] {
            assert!(read(wrong).is_none(), "{wrong}");
        }
    }
}
