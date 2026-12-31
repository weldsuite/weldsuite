//! Peppol participant ids (`scheme:value`): how a company is addressed on the
//! network, and which ids its registration and VAT numbers lead to.

use crate::jurisdictions::nl::{validate_btw_number, validate_kvk};

/// A participant id, `0106:12345678`.
#[derive(Debug, Clone, PartialEq, Eq, Hash)]
pub struct ParticipantId {
    /// The four digits of the ISO 6523 (or EAS) scheme.
    pub scheme: String,
    pub value: String,
}

impl ParticipantId {
    /// The Dutch Chamber of Commerce (`KvK`).
    pub const KVK: &'static str = "0106";
    /// The Dutch government's organisation number (OIN).
    pub const OIN: &'static str = "0190";
    /// The Belgian enterprise number (KBO).
    pub const KBO: &'static str = "0208";

    fn new(scheme: &str, value: impl Into<String>) -> Self {
        Self {
            scheme: scheme.to_owned(),
            value: value.into(),
        }
    }

    /// Reads `scheme:value` as a person typed it: spaces are left out. `None`
    /// when it isn't four digits, a colon and an identifier.
    pub fn parse(raw: &str) -> Option<Self> {
        let compact: String = raw.chars().filter(|c| !c.is_whitespace()).collect();
        let (scheme, value) = compact.split_once(':')?;
        let shaped = scheme.len() == 4
            && scheme.bytes().all(|b| b.is_ascii_digit())
            && (1..=50).contains(&value.len())
            && value
                .bytes()
                .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'-' | b'.' | b'_' | b'/'));
        shaped.then(|| Self::new(scheme, value))
    }

    /// The same participant: the network compares ids without case.
    pub fn same(&self, other: &Self) -> bool {
        self.scheme == other.scheme && self.value.eq_ignore_ascii_case(&other.value)
    }
}

impl std::fmt::Display for ParticipantId {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        write!(f, "{}:{}", self.scheme, self.value)
    }
}

/// The scheme of a VAT number, by its country prefix (the EAS code list).
const VAT_SCHEMES: [(&str, &str); 24] = [
    ("AT", "9914"),
    ("BE", "9925"),
    ("BG", "9926"),
    ("CY", "9928"),
    ("CZ", "9929"),
    ("DE", "9930"),
    ("EE", "9931"),
    ("EL", "9933"),
    ("ES", "9920"),
    ("FR", "9957"),
    ("GB", "9932"),
    ("HR", "9934"),
    ("HU", "9910"),
    ("IE", "9935"),
    ("IT", "0211"),
    ("LT", "9937"),
    ("LU", "9938"),
    ("LV", "9939"),
    ("MT", "9943"),
    ("NL", "9944"),
    ("PL", "9945"),
    ("PT", "9946"),
    ("RO", "9947"),
    ("SI", "9949"),
];

/// A number without its separators, in upper case.
fn compact(value: &str) -> String {
    value
        .chars()
        .filter(char::is_ascii_alphanumeric)
        .collect::<String>()
        .to_uppercase()
}

fn digits(value: &str, len: usize) -> bool {
    value.len() == len && value.bytes().all(|b| b.is_ascii_digit())
}

/// The company's legal registration as an invoice names it: the scheme (when
/// the number is one of a register with a scheme) and the number.
pub fn legal_registration(country: &str, number: &str) -> Option<(Option<&'static str>, String)> {
    let number = compact(number);
    if number.is_empty() {
        return None;
    }
    let scheme = match country {
        "NL" if validate_kvk(&number).valid => Some(ParticipantId::KVK),
        "NL" if digits(&number, 20) => Some(ParticipantId::OIN),
        "BE" if digits(number.trim_start_matches("BE"), 10) => {
            return Some((
                Some(ParticipantId::KBO),
                number.trim_start_matches("BE").to_owned(),
            ));
        }
        _ => None,
    };
    Some((scheme, number))
}

/// The ids a company may be registered under, the likeliest first: its
/// chamber of commerce number, then its VAT number.
pub fn candidates(
    country: Option<&str>,
    registration: Option<&str>,
    vat: Option<&str>,
) -> Vec<ParticipantId> {
    let vat = vat.map(compact).filter(|v| v.len() > 4);
    let vat_country = vat.as_deref().and_then(|v| v.get(..2)).unwrap_or_default();
    let country = country
        .map(str::to_uppercase)
        .filter(|c| c.len() == 2)
        .unwrap_or_else(|| vat_country.to_owned());
    let mut out: Vec<ParticipantId> = Vec::new();
    if let Some((Some(scheme), number)) =
        registration.and_then(|number| legal_registration(&country, number))
    {
        out.push(ParticipantId::new(scheme, number));
    }
    if let Some(vat) = &vat {
        // A Belgian VAT number is the enterprise number.
        if let Some(number) = vat.strip_prefix("BE").filter(|n| digits(n, 10)) {
            out.push(ParticipantId::new(ParticipantId::KBO, number));
        }
        if let Some((_, scheme)) = VAT_SCHEMES.iter().find(|(c, _)| *c == vat_country) {
            out.push(ParticipantId::new(scheme, vat.clone()));
        }
    }
    let mut unique: Vec<ParticipantId> = Vec::new();
    for id in out {
        if !unique.iter().any(|u| u.same(&id)) {
            unique.push(id);
        }
    }
    unique
}

/// The id a Dutch company registers under: its `KvK` number, else its VAT
/// number.
pub fn dutch_participant(kvk: Option<&str>, vat: Option<&str>) -> Option<ParticipantId> {
    if let Some(number) = kvk.and_then(|n| validate_kvk(n).formatted) {
        return Some(ParticipantId::new(ParticipantId::KVK, number));
    }
    vat.and_then(|n| validate_btw_number(n).formatted)
        .map(|number| ParticipantId::new("9944", number))
}

#[cfg(test)]
#[allow(clippy::unwrap_used, reason = "tests")]
mod tests {
    use super::*;

    fn texts(ids: &[ParticipantId]) -> Vec<String> {
        ids.iter().map(ToString::to_string).collect()
    }

    #[test]
    fn reads_an_id_as_typed() {
        assert_eq!(
            ParticipantId::parse(" 0106: 1234 5678")
                .unwrap()
                .to_string(),
            "0106:12345678"
        );
        for wrong in [
            "", "0106", "106:1", "0106:", "abcd:1", "0106:1<2", "0106:1&2",
        ] {
            assert!(ParticipantId::parse(wrong).is_none(), "{wrong}");
        }
        assert!(
            ParticipantId::parse("9944:nl123456789b01")
                .unwrap()
                .same(&ParticipantId::parse("9944:NL123456789B01").unwrap())
        );
    }

    #[test]
    fn the_numbers_of_a_company_lead_to_its_ids() {
        assert_eq!(
            texts(&candidates(
                Some("nl"),
                Some("1234 5678"),
                Some("NL123456789B01")
            )),
            ["0106:12345678", "9944:NL123456789B01"]
        );
        // The same Belgian number twice is one id.
        assert_eq!(
            texts(&candidates(
                Some("BE"),
                Some("1018.265.814"),
                Some("BE 1018.265.814")
            )),
            ["0208:1018265814", "9925:BE1018265814"]
        );
        assert_eq!(
            texts(&candidates(None, None, Some("DE123456789"))),
            ["9930:DE123456789"]
        );
        assert_eq!(candidates(Some("US"), Some("12-3456789"), None), []);
        assert_eq!(candidates(Some("NL"), Some("123"), None), []);
    }

    #[test]
    fn a_dutch_company_registers_with_its_kvk_number() {
        assert_eq!(
            dutch_participant(Some("12345678"), Some("NL123456789B01"))
                .unwrap()
                .to_string(),
            "0106:12345678"
        );
        assert_eq!(
            dutch_participant(Some("12"), Some("NL123456789B01"))
                .unwrap()
                .to_string(),
            "9944:NL123456789B01"
        );
        assert!(dutch_participant(None, None).is_none());
    }
}
