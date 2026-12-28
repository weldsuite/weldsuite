//! The Dutch Chamber of Commerce (KvK) register, through its APIs
//! (developers.kvk.nl): Zoeken v2 (free) to find a company by name or
//! number, and the Basisprofiel and Vestigingsprofiel (paid per call) for
//! the details of the one the user picks.
//!
//! The JSON here is read loosely: every field is optional, numbers may come
//! as numbers or strings, and what is missing stays empty.

use serde_json::Value;
use weldsuite_ports::{HttpRequest, OutboundHttp};

use crate::{CompanyAddress, CompanyDetails, LookupError, SbiActivity};

/// Production. The test environment is `https://api.kvk.nl/test/api`.
pub const DEFAULT_KVK_API_URL: &str = "https://api.kvk.nl/api";

/// `KVK_API_URL` and `KVK_API_KEY`.
#[derive(Clone)]
pub struct KvkConfig {
    /// Without a trailing slash (`https://api.kvk.nl/api`).
    pub base_url: String,
    pub api_key: String,
}

impl std::fmt::Debug for KvkConfig {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("KvkConfig")
            .field("base_url", &self.base_url)
            .finish_non_exhaustive()
    }
}

/// One search hit: enough to pick, nothing that costs money.
#[derive(Debug, Clone, PartialEq, Eq, serde::Serialize, serde::Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct KvkMatch {
    pub kvk_number: String,
    /// The branch (vestiging), when the hit is one.
    pub branch_number: Option<String>,
    pub name: String,
    /// `hoofdvestiging`, `nevenvestiging` or `rechtspersoon`.
    pub kind: String,
    pub street: Option<String>,
    pub city: Option<String>,
    /// `NL` for an address in the Netherlands (`binnenlandsAdres`).
    #[serde(default)]
    pub country: Option<String>,
}

/// What a query asks the Zoeken API for.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum KvkQuery {
    /// Eight digits.
    KvkNumber(String),
    /// Twelve digits.
    BranchNumber(String),
    Name(String),
}

impl KvkQuery {
    /// A KvK number (8 digits, dots and spaces ignored), a branch number (12
    /// digits) or a name of at least two characters.
    pub fn parse(raw: &str) -> Option<Self> {
        let trimmed = raw.trim();
        let digits: String = trimmed
            .chars()
            .filter(|c| !matches!(c, ' ' | '.' | '-'))
            .collect();
        if digits.chars().all(|c| c.is_ascii_digit()) {
            match digits.len() {
                8 => return Some(Self::KvkNumber(digits)),
                12 => return Some(Self::BranchNumber(digits)),
                _ => {}
            }
        }
        (trimmed.chars().count() >= 2).then(|| Self::Name(trimmed.chars().take(200).collect()))
    }

    /// The cache key's part for this query.
    pub(crate) fn cache_part(&self) -> String {
        match self {
            Self::KvkNumber(n) => format!("k:{n}"),
            Self::BranchNumber(n) => format!("v:{n}"),
            Self::Name(n) => format!("n:{}", n.to_lowercase()),
        }
    }

    fn url(&self, base: &str) -> String {
        let mut url = format!("{base}/v2/zoeken?resultatenPerPagina=10&");
        let (key, value) = match self {
            Self::KvkNumber(n) => ("kvkNummer", n.as_str()),
            Self::BranchNumber(n) => ("vestigingsnummer", n.as_str()),
            Self::Name(n) => ("naam", n.as_str()),
        };
        url.push_str(
            &url::form_urlencoded::Serializer::new(String::new())
                .append_pair(key, value)
                .finish(),
        );
        url
    }
}

/// `true` for eight digits.
pub fn is_kvk_number(value: &str) -> bool {
    value.len() == 8 && value.bytes().all(|b| b.is_ascii_digit())
}

/// `true` for twelve digits.
pub fn is_branch_number(value: &str) -> bool {
    value.len() == 12 && value.bytes().all(|b| b.is_ascii_digit())
}

async fn get_json(
    http: &OutboundHttp,
    config: &KvkConfig,
    url: String,
) -> Result<Option<Value>, LookupError> {
    let response = http
        .send(
            HttpRequest::empty("GET", url)
                .header("apikey", config.api_key.clone())
                .header("accept", "application/json"),
        )
        .await
        .map_err(|error| LookupError::Unavailable(format!("KvK: {error:?}")))?;
    // 404 is the API's "no results".
    if response.status == 404 {
        return Ok(None);
    }
    if !response.ok() {
        return Err(LookupError::Unavailable(format!(
            "KvK HTTP {}",
            response.status
        )));
    }
    serde_json::from_slice(&response.body)
        .map(Some)
        .map_err(|_| LookupError::Unavailable("KvK returned an unreadable response".to_owned()))
}

/// The Zoeken API's hits for `query`.
pub(crate) async fn search(
    http: &OutboundHttp,
    config: &KvkConfig,
    query: &KvkQuery,
) -> Result<Vec<KvkMatch>, LookupError> {
    let body = get_json(http, config, query.url(&config.base_url)).await?;
    Ok(body.as_ref().map(parse_search).unwrap_or_default())
}

/// The Basisprofiel of `kvk_number`, or the Vestigingsprofiel of
/// `branch_number` when one is given; `None` when KvK doesn't know it.
pub(crate) async fn profile(
    http: &OutboundHttp,
    config: &KvkConfig,
    kvk_number: &str,
    branch_number: Option<&str>,
) -> Result<Option<CompanyDetails>, LookupError> {
    let base = &config.base_url;
    if let Some(branch) = branch_number {
        let url = format!("{base}/v1/vestigingsprofielen/{branch}");
        return Ok(get_json(http, config, url)
            .await?
            .map(|body| parse_branch_profile(&body)));
    }
    let url = format!("{base}/v1/basisprofielen/{kvk_number}");
    Ok(get_json(http, config, url)
        .await?
        .map(|body| parse_basic_profile(&body)))
}

fn text(value: Option<&Value>) -> Option<String> {
    match value? {
        Value::String(s) => Some(s.trim().to_owned()).filter(|s| !s.is_empty()),
        Value::Number(n) => Some(n.to_string()),
        _ => None,
    }
}

fn field(value: &Value, key: &str) -> Option<String> {
    text(value.get(key))
}

/// The Zoeken response's `resultaten`.
pub fn parse_search(body: &Value) -> Vec<KvkMatch> {
    body.get("resultaten")
        .and_then(Value::as_array)
        .map(|hits| {
            hits.iter()
                .filter_map(|hit| {
                    let kvk_number = field(hit, "kvkNummer")?;
                    let name = field(hit, "naam")?;
                    let address = hit.get("adres").and_then(|a| {
                        a.get("binnenlandsAdres")
                            .or_else(|| a.get("buitenlandsAdres"))
                    });
                    let country = hit
                        .get("adres")
                        .and_then(|a| a.get("binnenlandsAdres"))
                        .map(|_| "NL".to_owned());
                    let street = address.and_then(|a| {
                        field(a, "straatnaam").or_else(|| field(a, "straatHuisnummer"))
                    });
                    let city = address.and_then(|a| {
                        field(a, "plaats").or_else(|| field(a, "postcodeWoonplaats"))
                    });
                    Some(KvkMatch {
                        kvk_number,
                        branch_number: field(hit, "vestigingsnummer"),
                        name,
                        kind: field(hit, "type").unwrap_or_default(),
                        street,
                        city,
                        country,
                    })
                })
                .collect()
        })
        .unwrap_or_default()
}

/// `straatnaam huisnummer huisletter-toevoeging`, or `Postbus n`.
fn address_line(address: &Value) -> Option<String> {
    if let Some(street) = field(address, "straatnaam") {
        let mut number = field(address, "huisnummer").unwrap_or_default();
        if let Some(letter) = field(address, "huisletter") {
            number.push_str(&letter);
        }
        if let Some(addition) = field(address, "huisnummerToevoeging") {
            if number.is_empty() {
                number = addition;
            } else {
                number = format!("{number}-{addition}");
            }
        }
        return Some(if number.is_empty() {
            street
        } else {
            format!("{street} {number}")
        });
    }
    if let Some(po_box) = field(address, "postbusnummer") {
        return Some(format!("Postbus {po_box}"));
    }
    field(address, "straatHuisnummer")
}

/// The ISO code of a KvK `land`: the register writes the Dutch name.
fn country_code(land: Option<&str>) -> Option<String> {
    match land.map(str::trim) {
        None | Some("" | "Nederland") => Some("NL".to_owned()),
        Some("België" | "Belgie") => Some("BE".to_owned()),
        Some("Duitsland") => Some("DE".to_owned()),
        Some(_) => None,
    }
}

/// The visiting address (`bezoekadres`) of `adressen`, else the first one.
fn pick_address(addresses: Option<&Value>) -> Option<CompanyAddress> {
    let list = addresses?.as_array()?;
    let chosen = list
        .iter()
        .find(|a| field(a, "type").as_deref() == Some("bezoekadres"))
        .or_else(|| list.first())?;
    let line1 = address_line(chosen);
    let house_number = field(chosen, "huisnummer").map(|n| {
        let mut n = n;
        if let Some(letter) = field(chosen, "huisletter") {
            n.push_str(&letter);
        }
        if let Some(addition) = field(chosen, "huisnummerToevoeging") {
            n = format!("{n}-{addition}");
        }
        n
    });
    let address = CompanyAddress {
        line1,
        line2: None,
        street: field(chosen, "straatnaam"),
        house_number,
        postal_code: field(chosen, "postcode"),
        city: field(chosen, "plaats"),
        country: country_code(field(chosen, "land").as_deref()),
    };
    (!address.is_empty()).then_some(address)
}

fn sbi_activities(value: Option<&Value>) -> Vec<SbiActivity> {
    value
        .and_then(Value::as_array)
        .map(|list| {
            list.iter()
                .filter_map(|a| {
                    Some(SbiActivity {
                        code: field(a, "sbiCode")?,
                        description: field(a, "sbiOmschrijving").unwrap_or_default(),
                        main: field(a, "indHoofdactiviteit")
                            .is_some_and(|v| v.eq_ignore_ascii_case("ja")),
                    })
                })
                .collect()
        })
        .unwrap_or_default()
}

/// The description of the main activity (else the first), as `industry`
/// holds it: at most 100 characters.
fn industry(activities: &[SbiActivity]) -> Option<String> {
    activities
        .iter()
        .find(|a| a.main)
        .or_else(|| activities.first())
        .map(|a| a.description.chars().take(100).collect::<String>())
        .filter(|d| !d.is_empty())
}

/// `20170519` as `2017-05-19`. KvK writes an unknown month or day as `00`
/// (`20170500`), which is no date, so it is dropped.
fn iso_date(value: Option<String>) -> Option<String> {
    let v = value?;
    if v.len() != 8 || !v.bytes().all(|b| b.is_ascii_digit()) {
        return None;
    }
    let month: u8 = v[4..6].parse().ok()?;
    let day: u8 = v[6..].parse().ok()?;
    ((1..=12).contains(&month) && (1..=31).contains(&day))
        .then(|| format!("{}-{}-{}", &v[..4], &v[4..6], &v[6..]))
}

fn first_website(value: Option<&Value>) -> Option<String> {
    value
        .and_then(Value::as_array)
        .and_then(|list| list.iter().find_map(|w| text(Some(w))))
}

/// A trading name only when it differs from the legal name.
fn trading_name(name: &str, candidate: Option<String>) -> Option<String> {
    candidate.filter(|t| !t.eq_ignore_ascii_case(name))
}

/// A Basisprofiel, with its embedded main branch (`hoofdvestiging`) and
/// owner (`eigenaar`): the address sits at the main branch, or at the owner
/// when there are no branches.
pub fn parse_basic_profile(body: &Value) -> CompanyDetails {
    let embedded = body.get("_embedded");
    let main_branch = embedded.and_then(|e| e.get("hoofdvestiging"));
    let owner = embedded.and_then(|e| e.get("eigenaar"));
    let name = field(body, "statutaireNaam")
        .or_else(|| field(body, "naam"))
        .unwrap_or_default();
    let first_trade_name = body
        .get("handelsnamen")
        .and_then(Value::as_array)
        .and_then(|names| {
            names.iter().min_by_key(|n| {
                n.get("volgorde")
                    .and_then(Value::as_i64)
                    .unwrap_or(i64::MAX)
            })
        })
        .and_then(|n| field(n, "naam"))
        .or_else(|| field(body, "naam"));
    let activities = sbi_activities(body.get("sbiActiviteiten"));
    CompanyDetails {
        trading_name: trading_name(&name, first_trade_name),
        registration_number: field(body, "kvkNummer"),
        branch_number: main_branch.and_then(|b| field(b, "vestigingsnummer")),
        vat_number: None,
        legal_form: owner
            .and_then(|o| field(o, "uitgebreideRechtsvorm").or_else(|| field(o, "rechtsvorm"))),
        industry: industry(&activities),
        website: main_branch
            .and_then(|b| first_website(b.get("websites")))
            .or_else(|| owner.and_then(|o| first_website(o.get("websites")))),
        employee_count: field(body, "totaalWerkzamePersonen")
            .or_else(|| main_branch.and_then(|b| field(b, "totaalWerkzamePersonen"))),
        foundation_date: iso_date(
            body.get("materieleRegistratie")
                .and_then(|m| field(m, "datumAanvang")),
        ),
        address: main_branch
            .and_then(|b| pick_address(b.get("adressen")))
            .or_else(|| owner.and_then(|o| pick_address(o.get("adressen")))),
        sbi_activities: activities,
        name,
        source: "kvk".to_owned(),
    }
}

/// A Vestigingsprofiel: one branch, without the legal form (which is the
/// company's, in its Basisprofiel).
pub fn parse_branch_profile(body: &Value) -> CompanyDetails {
    let name = field(body, "statutaireNaam")
        .or_else(|| field(body, "eersteHandelsnaam"))
        .unwrap_or_default();
    let activities = sbi_activities(body.get("sbiActiviteiten"));
    CompanyDetails {
        trading_name: trading_name(&name, field(body, "eersteHandelsnaam")),
        registration_number: field(body, "kvkNummer"),
        branch_number: field(body, "vestigingsnummer"),
        vat_number: None,
        legal_form: None,
        industry: industry(&activities),
        website: first_website(body.get("websites")),
        employee_count: field(body, "totaalWerkzamePersonen"),
        foundation_date: None,
        address: pick_address(body.get("adressen")),
        sbi_activities: activities,
        name,
        source: "kvk".to_owned(),
    }
}

#[cfg(test)]
mod tests {
    use serde_json::json;

    use super::*;

    #[test]
    fn parses_queries() {
        assert_eq!(
            KvkQuery::parse(" 6875 0110 "),
            Some(KvkQuery::KvkNumber("68750110".to_owned()))
        );
        assert_eq!(
            KvkQuery::parse("000037178598"),
            Some(KvkQuery::BranchNumber("000037178598".to_owned()))
        );
        assert_eq!(
            KvkQuery::parse("Acme"),
            Some(KvkQuery::Name("Acme".to_owned()))
        );
        assert_eq!(KvkQuery::parse(" a "), None);
        assert!(
            KvkQuery::Name("Jansen & Zn".to_owned())
                .url(DEFAULT_KVK_API_URL)
                .ends_with("naam=Jansen+%26+Zn")
        );
    }

    #[test]
    fn parses_search_hits() {
        // As the test environment answers `?naam=test`.
        let body = json!({
            "pagina": 1, "totaal": 2,
            "resultaten": [
                { "kvkNummer": "68750110", "naam": "Test BV Donald", "type": "rechtspersoon" },
                { "kvkNummer": "69599068", "vestigingsnummer": "000038509504",
                  "naam": "Test Stichting Bolderbast", "type": "hoofdvestiging",
                  "adres": { "binnenlandsAdres": { "type": "bezoekadres", "straatnaam": "Oosterwal", "plaats": "Lochem" } } },
                { "naam": "no number" }
            ]
        });
        let hits = parse_search(&body);
        assert_eq!(hits.len(), 2);
        assert_eq!(hits[0].branch_number, None);
        assert_eq!(hits[1].branch_number.as_deref(), Some("000038509504"));
        assert_eq!(hits[1].street.as_deref(), Some("Oosterwal"));
        assert_eq!(hits[1].city.as_deref(), Some("Lochem"));
    }

    #[test]
    fn parses_a_basic_profile() {
        // The test environment's 68750110, trimmed.
        let body = json!({
            "kvkNummer": "68750110", "naam": "Test BV Donald",
            "materieleRegistratie": { "datumAanvang": "20170519" },
            "totaalWerkzamePersonen": 1, "statutaireNaam": "Test BV Donald",
            "handelsnamen": [
                { "naam": "Test BV Donald Nevenvestiging", "volgorde": 1 },
                { "naam": "Test BV Donald", "volgorde": 0 }
            ],
            "sbiActiviteiten": [{ "sbiCode": "01241", "sbiOmschrijving": "Teelt van appels en peren", "indHoofdactiviteit": "Ja" }],
            "_embedded": {
                "eigenaar": { "rsin": "857587973", "rechtsvorm": "Besloten vennootschap", "uitgebreideRechtsvorm": "Besloten vennootschap" },
                "hoofdvestiging": {
                    "vestigingsnummer": "000037178598",
                    "adressen": [
                        { "type": "correspondentieadres", "postcode": "1000AE", "postbusnummer": 200, "plaats": "Rommeldam", "land": "Nederland" },
                        { "type": "bezoekadres", "straatnaam": "Hizzaarderlaan", "huisnummer": 3, "huisnummerToevoeging": "A", "postcode": "8823SJ", "plaats": "Lollum", "land": "Nederland" }
                    ]
                }
            }
        });
        let details = parse_basic_profile(&body);
        assert_eq!(details.name, "Test BV Donald");
        assert_eq!(details.trading_name, None);
        assert_eq!(details.registration_number.as_deref(), Some("68750110"));
        assert_eq!(details.branch_number.as_deref(), Some("000037178598"));
        assert_eq!(details.legal_form.as_deref(), Some("Besloten vennootschap"));
        assert_eq!(
            details.industry.as_deref(),
            Some("Teelt van appels en peren")
        );
        assert_eq!(details.employee_count.as_deref(), Some("1"));
        assert_eq!(details.foundation_date.as_deref(), Some("2017-05-19"));
        let address = details.address.expect("address");
        assert_eq!(address.line1.as_deref(), Some("Hizzaarderlaan 3-A"));
        assert_eq!(address.house_number.as_deref(), Some("3-A"));
        assert_eq!(address.postal_code.as_deref(), Some("8823SJ"));
        assert_eq!(address.city.as_deref(), Some("Lollum"));
        assert_eq!(address.country.as_deref(), Some("NL"));
    }

    #[test]
    fn falls_back_to_the_owner_address_and_po_box() {
        let body = json!({
            "kvkNummer": "69599084", "naam": "Test Eenmanszaak",
            "_embedded": { "eigenaar": {
                "adressen": [{ "type": "correspondentieadres", "postbusnummer": 12, "postcode": "1000AA", "plaats": "Amsterdam" }],
                "websites": ["www.example.nl"]
            } }
        });
        let details = parse_basic_profile(&body);
        assert_eq!(details.website.as_deref(), Some("www.example.nl"));
        let address = details.address.expect("address");
        assert_eq!(address.line1.as_deref(), Some("Postbus 12"));
        assert_eq!(address.street, None);
    }

    #[test]
    fn drops_dates_with_an_unknown_month_or_day() {
        assert_eq!(
            iso_date(Some("20170519".to_owned())).as_deref(),
            Some("2017-05-19")
        );
        assert_eq!(iso_date(Some("20170500".to_owned())), None);
        assert_eq!(iso_date(Some("20170000".to_owned())), None);
        assert_eq!(iso_date(Some("2017".to_owned())), None);
    }

    #[test]
    fn parses_a_branch_profile() {
        let body = json!({
            "vestigingsnummer": "000038509504", "kvkNummer": "69599068",
            "eersteHandelsnaam": "Bolderbast Lochem", "statutaireNaam": "Test Stichting Bolderbast",
            "totaalWerkzamePersonen": 4, "websites": ["https://bolderbast.nl"],
            "adressen": [{ "type": "bezoekadres", "straatnaam": "Oosterwal", "huisnummer": 8, "huisletter": "B", "postcode": "7241AR", "plaats": "Lochem" }]
        });
        let details = parse_branch_profile(&body);
        assert_eq!(details.name, "Test Stichting Bolderbast");
        assert_eq!(details.trading_name.as_deref(), Some("Bolderbast Lochem"));
        assert_eq!(details.branch_number.as_deref(), Some("000038509504"));
        assert_eq!(details.legal_form, None);
        let address = details.address.expect("address");
        assert_eq!(address.line1.as_deref(), Some("Oosterwal 8B"));
        assert_eq!(address.country.as_deref(), Some("NL"));
    }
}
