//! EU VAT numbers, through VIES (`weldsuite_books_domain::vies`, with its
//! tenant cache): whether the number is registered and, where the member
//! state discloses them, the trader's name and address.

use weldsuite_books_domain::vies::ViesResult;

use crate::CompanyAddress;

/// The answer to a VAT check.
#[derive(Debug, Clone, PartialEq, Eq, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct VatCheck {
    /// Whether VIES could be consulted. When it can't, `valid` means nothing.
    pub available: bool,
    pub valid: bool,
    /// Normalized: country prefix, no spaces or dots (`NL123456789B01`).
    pub vat_number: String,
    pub country_code: String,
    /// Withheld by some member states (Germany and Spain among them).
    pub name: Option<String>,
    pub address: Option<CompanyAddress>,
    /// The address as VIES wrote it, one line per line.
    pub raw_address: Option<String>,
}

impl VatCheck {
    pub(crate) fn from_vies(result: ViesResult) -> Self {
        let country = iso_country(&result.country_code);
        let address = result
            .trader_address
            .as_deref()
            .and_then(|raw| parse_address(raw, country.as_deref()));
        Self {
            available: result.available,
            valid: result.valid,
            vat_number: result.vat_number,
            country_code: result.country_code,
            name: result.trader_name,
            address,
            raw_address: result.trader_address,
        }
    }
}

/// VIES's country prefix as an ISO code: Greece is `EL` in VIES.
fn iso_country(prefix: &str) -> Option<String> {
    match prefix {
        "" => None,
        "EL" => Some("GR".to_owned()),
        other => Some(other.to_owned()),
    }
}

/// VIES's free-text address, best effort: the first line is the street, and
/// a last line that starts with a number is `postal code + city` (a Dutch
/// code's two letters included). What doesn't fit stays in `line1`.
pub fn parse_address(raw: &str, country: Option<&str>) -> Option<CompanyAddress> {
    let lines: Vec<&str> = raw
        .lines()
        .map(str::trim)
        .filter(|line| !line.is_empty())
        .collect();
    let (first, rest) = lines.split_first()?;
    let mut address = CompanyAddress {
        line1: Some((*first).to_owned()),
        country: country.map(str::to_owned),
        ..CompanyAddress::default()
    };
    if let Some(last) = rest.last() {
        let mut words = last.split_whitespace();
        let code = words
            .next()
            .filter(|w| w.chars().any(|c| c.is_ascii_digit()));
        if let Some(code) = code {
            let mut postal = code.to_owned();
            let mut city: Vec<&str> = words.collect();
            // `1234 AB AMSTERDAM`
            if postal.len() == 4
                && city.len() > 1
                && city[0].len() == 2
                && city[0].chars().all(|c| c.is_ascii_alphabetic())
            {
                postal = format!("{postal}{}", city.remove(0).to_uppercase());
            }
            address.postal_code = Some(postal);
            address.city = Some(city.join(" ")).filter(|c| !c.is_empty());
        }
        // Lines between the street and the city (a building, a district).
        if rest.len() > 1 || address.postal_code.is_none() {
            let middle: Vec<&str> = if address.postal_code.is_some() {
                rest[..rest.len() - 1].to_vec()
            } else {
                rest.to_vec()
            };
            if !middle.is_empty() {
                address.line2 = Some(middle.join(", "));
            }
        }
    }
    Some(address)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn splits_a_dutch_address() {
        let address =
            parse_address("KERKSTRAAT 00001\n1234 AB AMSTERDAM\n", Some("NL")).expect("address");
        assert_eq!(address.line1.as_deref(), Some("KERKSTRAAT 00001"));
        assert_eq!(address.postal_code.as_deref(), Some("1234AB"));
        assert_eq!(address.city.as_deref(), Some("AMSTERDAM"));
        assert_eq!(address.line2, None);
    }

    #[test]
    fn splits_a_belgian_address_with_a_middle_line() {
        let address = parse_address("Rue de la Loi 16\nBoîte 2\n1000 Bruxelles", Some("BE"))
            .expect("address");
        assert_eq!(address.line2.as_deref(), Some("Boîte 2"));
        assert_eq!(address.postal_code.as_deref(), Some("1000"));
        assert_eq!(address.city.as_deref(), Some("Bruxelles"));
    }

    #[test]
    fn keeps_an_unsplittable_address() {
        let address = parse_address("12 RUE DE PARIS 75001 PARIS", Some("FR")).expect("address");
        assert_eq!(
            address.line1.as_deref(),
            Some("12 RUE DE PARIS 75001 PARIS")
        );
        assert_eq!(address.postal_code, None);
        assert!(parse_address("  \n ", None).is_none());
    }

    #[test]
    fn maps_greece() {
        assert_eq!(iso_country("EL").as_deref(), Some("GR"));
        assert_eq!(iso_country("").as_deref(), None);
    }
}
