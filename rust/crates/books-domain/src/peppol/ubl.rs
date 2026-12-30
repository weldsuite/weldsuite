//! An invoice or credit note written as Peppol BIS Billing 3.0 (UBL 2.1,
//! EN 16931), with the rules for Dutch senders.
//!
//! Amounts are the stored document's: nothing is recalculated here, so the
//! e-invoice says what the books say. What the network would refuse and a
//! person can fix is reported first ([`Problem`]).

use std::fmt::Write as _;

use base64::Engine as _;

use super::participant::ParticipantId;

/// `cbc:CustomizationID` of BIS Billing 3.0.
pub const CUSTOMIZATION: &str =
    "urn:cen.eu:en16931:2017#compliant#urn:fdc:peppol.eu:2017:poacc:billing:3.0";
/// `cbc:ProfileID` of BIS Billing 3.0.
pub const PROFILE: &str = "urn:fdc:peppol.eu:2017:poacc:billing:01:1.0";

/// Something on the document that has to be filled in or changed first.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, PartialOrd, Ord)]
pub enum Problem {
    /// Our company has no `KvK` number.
    SellerRegistration,
    /// Our company has no (complete) address.
    SellerAddress,
    /// Our company has no VAT number, and a line needs one.
    SellerVat,
    /// Our company has no IBAN to be paid on.
    SellerIban,
    BuyerName,
    /// The customer has no complete address.
    BuyerAddress,
    /// The VAT is reverse charged and the customer has no VAT number.
    BuyerVat,
    NoLines,
    /// A line's VAT rate has no place on an e-invoice.
    TaxCategory,
    /// A credit note that doesn't say which invoice it credits.
    CreditedInvoice,
    /// The lines and the total don't add up.
    Totals,
    /// A total below zero: that is a credit note.
    NegativeTotal,
}

impl Problem {
    /// The code the platform has a text for.
    pub fn code(self) -> &'static str {
        match self {
            Self::SellerRegistration => "seller_registration",
            Self::SellerAddress => "seller_address",
            Self::SellerVat => "seller_vat",
            Self::SellerIban => "seller_iban",
            Self::BuyerName => "buyer_name",
            Self::BuyerAddress => "buyer_address",
            Self::BuyerVat => "buyer_vat",
            Self::NoLines => "no_lines",
            Self::TaxCategory => "tax_category",
            Self::CreditedInvoice => "credited_invoice",
            Self::Totals => "totals",
            Self::NegativeTotal => "negative_total",
        }
    }
}

/// The VAT category of a line (UNCL5305, as Peppol allows them).
#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord)]
pub enum Category {
    /// S: a rate above zero.
    Standard,
    /// Z: the zero rate.
    Zero,
    /// E: exempt, the small business scheme included.
    Exempt,
    /// AE: the customer accounts for the VAT.
    ReverseCharge,
    /// K: goods to a business in another EU country.
    IntraCommunity,
    /// G: goods out of the EU.
    Export,
}

impl Category {
    pub fn code(self) -> &'static str {
        match self {
            Self::Standard => "S",
            Self::Zero => "Z",
            Self::Exempt => "E",
            Self::ReverseCharge => "AE",
            Self::IntraCommunity => "K",
            Self::Export => "G",
        }
    }

    /// The category of a WeldBooks VAT rate (`tax_rates.tax_category_code`)
    /// on a line taxed at `rate` hundredths of a percent. `small_business`
    /// is a seller under the small business scheme (KOR), who charges none.
    pub fn of(code: Option<&str>, rate: i64, small_business: bool) -> Option<Self> {
        match code.unwrap_or_default() {
            "reverse_charge" | "eu_b2b_service" => Some(Self::ReverseCharge),
            "eu_b2b_goods" => Some(Self::IntraCommunity),
            "export_goods" => Some(Self::Export),
            "exempt" => Some(Self::Exempt),
            _ if rate > 0 => Some(Self::Standard),
            _ if small_business => Some(Self::Exempt),
            "" | "zero" | "standard" | "reduced" | "super_reduced" => Some(Self::Zero),
            _ => None,
        }
    }

    /// Why no VAT is charged: the code (VATEX) and the text. The rates have
    /// no reason, and may not have one.
    fn exemption(self, small_business: bool) -> Option<(Option<&'static str>, &'static str)> {
        match self {
            Self::Standard | Self::Zero => None,
            Self::Exempt if small_business => {
                Some((None, "Small business scheme (kleineondernemersregeling)"))
            }
            Self::Exempt => Some((None, "Exempt from VAT")),
            Self::ReverseCharge => Some((Some("VATEX-EU-AE"), "Reverse charge")),
            Self::IntraCommunity => Some((Some("VATEX-EU-IC"), "Intra-community supply")),
            Self::Export => Some((Some("VATEX-EU-G"), "Export outside the EU")),
        }
    }
}

#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct Address {
    pub line1: Option<String>,
    pub line2: Option<String>,
    pub city: Option<String>,
    pub postal_code: Option<String>,
    /// ISO 3166-1, two letters.
    pub country: Option<String>,
}

impl Address {
    fn complete(&self) -> bool {
        let filled = |v: &Option<String>| v.as_deref().is_some_and(|t| !t.trim().is_empty());
        filled(&self.line1)
            && filled(&self.city)
            && filled(&self.postal_code)
            && self.country.as_deref().is_some_and(|c| c.len() == 2)
    }
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Party {
    pub endpoint: ParticipantId,
    pub name: String,
    pub address: Address,
    /// With its country prefix.
    pub vat: Option<String>,
    /// The scheme (where the register has one) and the number.
    pub registration: Option<(Option<String>, String)>,
    pub email: Option<String>,
    pub phone: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Line {
    pub description: String,
    /// Decimal text, as stored.
    pub quantity: String,
    /// A unit as the user wrote it (`uur`, `kg`).
    pub unit: Option<String>,
    /// Decimal text, without VAT.
    pub unit_price: String,
    /// The line without VAT, in cents.
    pub net: i64,
    /// The line's VAT, in cents.
    pub tax: i64,
    /// Hundredths of a percent.
    pub rate: i64,
    pub category: Option<Category>,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Document {
    pub credit_note: bool,
    pub number: String,
    /// `yyyy-mm-dd`.
    pub issue_date: String,
    pub due_date: Option<String>,
    /// The customer's reference; the document's number stands in for it.
    pub reference: Option<String>,
    pub note: Option<String>,
    pub currency: String,
    /// The VAT in euros, in cents, on a document in another currency.
    pub tax_in_euro: Option<i64>,
    pub seller: Party,
    pub buyer: Party,
    /// Where goods went, when that isn't the buyer's address.
    pub delivery: Option<Address>,
    pub iban: Option<String>,
    pub bic: Option<String>,
    pub lines: Vec<Line>,
    /// In cents, VAT included.
    pub total: i64,
    /// Already paid, in cents.
    pub paid: i64,
    /// The invoice a credit note credits: its number and date.
    pub credits: Option<(String, Option<String>)>,
    pub small_business: bool,
    /// The invoice as a PDF, sent along.
    pub pdf: Option<Vec<u8>>,
}

/// `1234` cents as `12.34`.
pub fn cents_text(cents: i64) -> String {
    let sign = if cents < 0 { "-" } else { "" };
    let abs = cents.unsigned_abs();
    format!("{sign}{}.{:02}", abs / 100, abs % 100)
}

/// Decimal text times ten to the `places`, rounded half away from zero.
/// `None` for anything that isn't a plain decimal.
pub fn scaled(text: &str, places: u32) -> Option<i128> {
    let text = text.trim();
    let (negative, digits) = match text.strip_prefix('-') {
        Some(rest) => (true, rest),
        None => (false, text),
    };
    let (whole, fraction) = digits.split_once('.').unwrap_or((digits, ""));
    if whole.is_empty()
        || whole.len() > 20
        || !whole
            .bytes()
            .chain(fraction.bytes())
            .all(|b| b.is_ascii_digit())
    {
        return None;
    }
    let places = usize::try_from(places).ok()?;
    let mut kept: String = fraction.chars().take(places).collect();
    while kept.len() < places {
        kept.push('0');
    }
    let mut value: i128 = format!("{whole}{kept}").parse().ok()?;
    if fraction.as_bytes().get(places).is_some_and(|b| *b >= b'5') {
        value += 1;
    }
    Some(if negative { -value } else { value })
}

fn divide(numerator: i128, denominator: i128) -> i128 {
    let half = denominator / 2;
    if numerator < 0 {
        (numerator - half) / denominator
    } else {
        (numerator + half) / denominator
    }
}

/// `value / 10^places` without trailing zeros.
fn decimal(value: i128, places: usize) -> String {
    let sign = if value < 0 { "-" } else { "" };
    let digits = format!("{:0>width$}", value.unsigned_abs(), width = places + 1);
    let (whole, fraction) = digits.split_at(digits.len() - places);
    let fraction = fraction.trim_end_matches('0');
    if fraction.is_empty() {
        format!("{sign}{whole}")
    } else {
        format!("{sign}{whole}.{fraction}")
    }
}

/// A line's quantity, price and discount as an e-invoice may say them: the
/// price is never negative, and quantity times price less the discount is
/// the line's amount.
#[derive(Debug, PartialEq, Eq)]
struct Priced {
    quantity: String,
    price: String,
    /// In cents.
    discount: Option<i64>,
}

fn price(line: &Line) -> Option<Priced> {
    // Four decimals each, as they are stored.
    let mut quantity = scaled(&line.quantity, 4)?;
    let mut unit = scaled(&line.unit_price, 4)?;
    if unit < 0 {
        unit = -unit;
        quantity = -quantity;
    }
    let gross = divide(quantity * unit, 1_000_000);
    let net = i128::from(line.net);
    let plain = |discount| {
        Some(Priced {
            quantity: decimal(quantity, 4),
            price: decimal(unit, 4),
            discount,
        })
    };
    if gross == net {
        return plain(None);
    }
    if quantity > 0 && gross > net && net >= 0 {
        return plain(Some(i64::try_from(gross - net).ok()?));
    }
    // The discount of a line that takes money off, or a price that was typed
    // with VAT: the price that gives the line's amount. One piece when no
    // positive price does.
    if quantity != 0 && (net < 0) == (quantity < 0) {
        let unit = divide(net.abs() * 10_000_000_000, quantity.abs());
        return Some(Priced {
            quantity: decimal(quantity, 4),
            price: decimal(unit, 8),
            discount: None,
        });
    }
    Some(Priced {
        quantity: if net < 0 { "-1" } else { "1" }.to_owned(),
        price: decimal(net.abs(), 2),
        discount: None,
    })
}

/// The UN/ECE Recommendation 20 code of a unit as people write it; `C62`
/// ("one") for anything else.
fn unit_code(unit: Option<&str>) -> &'static str {
    let unit = unit.unwrap_or_default().trim().to_lowercase();
    match unit.trim_end_matches('.') {
        "uur" | "uren" | "u" | "h" | "hr" | "hrs" | "hour" | "hours" => "HUR",
        "minuut" | "minuten" | "min" | "minute" | "minutes" => "MIN",
        "dag" | "dagen" | "day" | "days" => "DAY",
        "week" | "weken" | "weeks" => "WEE",
        "maand" | "maanden" | "mnd" | "month" | "months" => "MON",
        "jaar" | "jaren" | "year" | "years" => "ANN",
        "km" | "kilometer" | "kilometers" => "KMT",
        "m" | "meter" | "meters" => "MTR",
        "m2" | "m²" => "MTK",
        "m3" | "m³" => "MTQ",
        "kg" | "kilo" | "kilogram" => "KGM",
        "g" | "gram" => "GRM",
        "ton" | "tonne" => "TNE",
        "l" | "liter" | "litre" => "LTR",
        _ => "C62",
    }
}

/// What has to change on the document before it can go, in a fixed order.
pub fn problems(doc: &Document) -> Vec<Problem> {
    let mut out = Vec::new();
    let mut check = |ok: bool, problem: Problem| {
        if !ok {
            out.push(problem);
        }
    };
    let uses = |categories: &[Category]| {
        doc.lines
            .iter()
            .any(|l| l.category.is_some_and(|c| categories.contains(&c)))
    };
    // NL-R-003: a Dutch seller is named with its KvK number or OIN.
    check(
        doc.seller.registration.as_ref().is_some_and(|(scheme, _)| {
            matches!(
                scheme.as_deref(),
                Some(ParticipantId::KVK | ParticipantId::OIN)
            )
        }),
        Problem::SellerRegistration,
    );
    check(doc.seller.address.complete(), Problem::SellerAddress);
    // Every category this writes needs the seller's VAT number.
    check(doc.seller.vat.is_some(), Problem::SellerVat);
    check(doc.credit_note || doc.iban.is_some(), Problem::SellerIban);
    check(!doc.buyer.name.trim().is_empty(), Problem::BuyerName);
    check(doc.buyer.address.complete(), Problem::BuyerAddress);
    check(
        doc.buyer.vat.is_some() || !uses(&[Category::ReverseCharge, Category::IntraCommunity]),
        Problem::BuyerVat,
    );
    check(!doc.lines.is_empty(), Problem::NoLines);
    check(
        doc.lines.iter().all(|l| {
            l.category
                .is_some_and(|c| c == Category::Standard || l.tax == 0)
        }),
        Problem::TaxCategory,
    );
    check(
        !doc.credit_note || doc.credits.is_some(),
        Problem::CreditedInvoice,
    );
    let sum: i64 = doc.lines.iter().map(|l| l.net + l.tax).sum();
    check(
        doc.lines.is_empty() || (sum == doc.total && doc.lines.iter().all(|l| price(l).is_some())),
        Problem::Totals,
    );
    check(doc.total >= 0, Problem::NegativeTotal);
    out
}

// ── Writing ─────────────────────────────────────────────────────────────────

/// The XML as it grows. Text is escaped, and what XML can't hold left out.
struct Xml {
    out: String,
}

fn escape(text: &str, out: &mut String) {
    for c in text.chars() {
        match c {
            '&' => out.push_str("&amp;"),
            '<' => out.push_str("&lt;"),
            '>' => out.push_str("&gt;"),
            '"' => out.push_str("&quot;"),
            '\n' | '\t' => out.push(c),
            c if c.is_control() || matches!(c, '\u{fffe}' | '\u{ffff}') => {}
            c => out.push(c),
        }
    }
}

impl Xml {
    fn text(&mut self, name: &str, value: &str) {
        self.with(name, &[], value);
    }

    fn with(&mut self, name: &str, attributes: &[(&str, &str)], value: &str) {
        let _ = write!(self.out, "<cbc:{name}");
        for (key, value) in attributes {
            let _ = write!(self.out, " {key}=\"");
            escape(value, &mut self.out);
            self.out.push('"');
        }
        self.out.push('>');
        escape(value.trim(), &mut self.out);
        let _ = write!(self.out, "</cbc:{name}>");
    }

    fn optional(&mut self, name: &str, value: Option<&str>) {
        if let Some(value) = value.map(str::trim).filter(|v| !v.is_empty()) {
            self.text(name, value);
        }
    }

    fn group(&mut self, name: &str, body: impl FnOnce(&mut Self)) {
        let _ = write!(self.out, "<cac:{name}>");
        body(self);
        let _ = write!(self.out, "</cac:{name}>");
    }

    fn amount(&mut self, name: &str, cents: i64, currency: &str) {
        self.with(name, &[("currencyID", currency)], &cents_text(cents));
    }
}

fn address(xml: &mut Xml, group: &str, address: &Address) {
    xml.group(group, |xml| {
        xml.optional("StreetName", address.line1.as_deref());
        xml.optional("AdditionalStreetName", address.line2.as_deref());
        xml.optional("CityName", address.city.as_deref());
        xml.optional("PostalZone", address.postal_code.as_deref());
        xml.group("Country", |xml| {
            xml.optional("IdentificationCode", address.country.as_deref());
        });
    });
}

fn party(xml: &mut Xml, group: &str, party: &Party) {
    xml.group(group, |xml| {
        xml.group("Party", |xml| {
            xml.with(
                "EndpointID",
                &[("schemeID", &party.endpoint.scheme)],
                &party.endpoint.value,
            );
            xml.group("PartyName", |xml| xml.text("Name", &party.name));
            address(xml, "PostalAddress", &party.address);
            if let Some(vat) = &party.vat {
                xml.group("PartyTaxScheme", |xml| {
                    xml.text("CompanyID", vat);
                    xml.group("TaxScheme", |xml| xml.text("ID", "VAT"));
                });
            }
            xml.group("PartyLegalEntity", |xml| {
                xml.text("RegistrationName", &party.name);
                if let Some((scheme, number)) = &party.registration {
                    match scheme {
                        Some(scheme) => xml.with("CompanyID", &[("schemeID", scheme)], number),
                        None => xml.text("CompanyID", number),
                    }
                }
            });
            let filled = |v: &Option<String>| v.as_deref().is_some_and(|t| !t.trim().is_empty());
            if filled(&party.email) || filled(&party.phone) {
                xml.group("Contact", |xml| {
                    xml.optional("Telephone", party.phone.as_deref());
                    xml.optional("ElectronicMail", party.email.as_deref());
                });
            }
        });
    });
}

/// Hundredths of a percent as `21` or `9.5`.
fn rate_text(rate: i64) -> String {
    decimal(i128::from(rate), 2)
}

fn tax_category(xml: &mut Xml, group: &str, category: Category, rate: i64) {
    xml.group(group, |xml| {
        category_body(xml, category, rate, None);
    });
}

fn category_body(
    xml: &mut Xml,
    category: Category,
    rate: i64,
    exemption: Option<(Option<&'static str>, &'static str)>,
) {
    xml.text("ID", category.code());
    // Without VAT the rate is zero, whatever rate the books compute with.
    let rate = if category == Category::Standard {
        rate
    } else {
        0
    };
    xml.text("Percent", &rate_text(rate));
    if let Some((code, reason)) = exemption {
        xml.optional("TaxExemptionReasonCode", code);
        xml.text("TaxExemptionReason", reason);
    }
    xml.group("TaxScheme", |xml| xml.text("ID", "VAT"));
}

/// The VAT per category and rate: taxable amount and VAT, in cents.
fn tax_groups(lines: &[Line]) -> Vec<(Category, i64, i64, i64)> {
    let mut out: Vec<(Category, i64, i64, i64)> = Vec::new();
    for line in lines {
        let Some(category) = line.category else {
            continue;
        };
        let rate = if category == Category::Standard {
            line.rate
        } else {
            0
        };
        match out.iter_mut().find(|g| g.0 == category && g.1 == rate) {
            Some(group) => {
                group.2 += line.net;
                group.3 += line.tax;
            }
            None => out.push((category, rate, line.net, line.tax)),
        }
    }
    out.sort_by_key(|g| (g.0, g.1));
    out
}

fn line(xml: &mut Xml, doc: &Document, index: usize, line: &Line) {
    let (Some(category), Some(priced)) = (line.category, price(line)) else {
        return;
    };
    let (group, quantity) = if doc.credit_note {
        ("CreditNoteLine", "CreditedQuantity")
    } else {
        ("InvoiceLine", "InvoicedQuantity")
    };
    let description = line.description.trim();
    // The name is the first line of the description, as short as buyers'
    // systems expect it; the whole text goes along when there is more.
    let first = description.lines().next().unwrap_or_default().trim();
    let name: String = first.chars().take(100).collect();
    let name = if name.is_empty() { "-" } else { name.as_str() };
    xml.group(group, |xml| {
        xml.text("ID", &(index + 1).to_string());
        xml.with(
            quantity,
            &[("unitCode", unit_code(line.unit.as_deref()))],
            &priced.quantity,
        );
        xml.amount("LineExtensionAmount", line.net, &doc.currency);
        if let Some(discount) = priced.discount {
            xml.group("AllowanceCharge", |xml| {
                xml.text("ChargeIndicator", "false");
                xml.text("AllowanceChargeReasonCode", "95");
                xml.text("AllowanceChargeReason", "Discount");
                xml.amount("Amount", discount, &doc.currency);
            });
        }
        xml.group("Item", |xml| {
            if description != name {
                xml.optional("Description", Some(description));
            }
            xml.text("Name", name);
            tax_category(xml, "ClassifiedTaxCategory", category, line.rate);
        });
        xml.group("Price", |xml| {
            xml.with(
                "PriceAmount",
                &[("currencyID", &doc.currency)],
                &priced.price,
            );
        });
    });
}

fn payment(xml: &mut Xml, doc: &Document) {
    let Some(iban) = &doc.iban else { return };
    xml.group("PaymentMeans", |xml| {
        // A SEPA transfer in euros, else a credit transfer.
        xml.text(
            "PaymentMeansCode",
            if doc.currency == "EUR" { "58" } else { "30" },
        );
        xml.text("PaymentID", &doc.number);
        xml.group("PayeeFinancialAccount", |xml| {
            xml.text("ID", iban);
            xml.text("Name", &doc.seller.name);
            if let Some(bic) = doc.bic.as_deref().filter(|b| !b.trim().is_empty()) {
                xml.group("FinancialInstitutionBranch", |xml| xml.text("ID", bic));
            }
        });
    });
}

fn tax_total(xml: &mut Xml, doc: &Document) {
    let groups = tax_groups(&doc.lines);
    xml.group("TaxTotal", |xml| {
        xml.amount("TaxAmount", groups.iter().map(|g| g.3).sum(), &doc.currency);
        for (category, rate, net, tax) in groups {
            xml.group("TaxSubtotal", |xml| {
                xml.amount("TaxableAmount", net, &doc.currency);
                xml.amount("TaxAmount", tax, &doc.currency);
                xml.group("TaxCategory", |xml| {
                    category_body(xml, category, rate, category.exemption(doc.small_business));
                });
            });
        }
    });
    if let Some(euro) = doc.tax_in_euro.filter(|_| doc.currency != "EUR") {
        xml.group("TaxTotal", |xml| xml.amount("TaxAmount", euro, "EUR"));
    }
}

/// The document as XML, or what has to change first.
///
/// # Errors
///
/// Every [`Problem`] of the document.
pub fn write(doc: &Document) -> Result<String, Vec<Problem>> {
    let found = problems(doc);
    if !found.is_empty() {
        return Err(found);
    }
    let root = if doc.credit_note {
        "CreditNote"
    } else {
        "Invoice"
    };
    let mut xml = Xml {
        out: String::with_capacity(8 * 1024),
    };
    let _ = write!(
        xml.out,
        "<?xml version=\"1.0\" encoding=\"UTF-8\"?>\n<{root} \
         xmlns=\"urn:oasis:names:specification:ubl:schema:xsd:{root}-2\" \
         xmlns:cac=\"urn:oasis:names:specification:ubl:schema:xsd:CommonAggregateComponents-2\" \
         xmlns:cbc=\"urn:oasis:names:specification:ubl:schema:xsd:CommonBasicComponents-2\">"
    );
    header(&mut xml, doc);
    party(&mut xml, "AccountingSupplierParty", &doc.seller);
    party(&mut xml, "AccountingCustomerParty", &doc.buyer);
    // Goods to another EU country say when and where they were delivered.
    let goods = doc
        .lines
        .iter()
        .any(|l| l.category == Some(Category::IntraCommunity));
    if goods || doc.delivery.is_some() {
        xml.group("Delivery", |xml| {
            xml.text("ActualDeliveryDate", &doc.issue_date);
            xml.group("DeliveryLocation", |xml| {
                address(
                    xml,
                    "Address",
                    doc.delivery.as_ref().unwrap_or(&doc.buyer.address),
                );
            });
        });
    }
    payment(&mut xml, doc);
    if doc.credit_note || doc.due_date.is_none() {
        xml.group("PaymentTerms", |xml| {
            xml.text(
                "Note",
                if doc.credit_note {
                    "Credit note"
                } else {
                    "Payable on receipt"
                },
            );
        });
    }
    tax_total(&mut xml, doc);
    let net: i64 = doc.lines.iter().map(|l| l.net).sum();
    xml.group("LegalMonetaryTotal", |xml| {
        xml.amount("LineExtensionAmount", net, &doc.currency);
        xml.amount("TaxExclusiveAmount", net, &doc.currency);
        xml.amount("TaxInclusiveAmount", doc.total, &doc.currency);
        if doc.paid != 0 {
            xml.amount("PrepaidAmount", doc.paid, &doc.currency);
        }
        xml.amount("PayableAmount", doc.total - doc.paid, &doc.currency);
    });
    for (index, item) in doc.lines.iter().enumerate() {
        line(&mut xml, doc, index, item);
    }
    let _ = write!(xml.out, "</{root}>");
    Ok(xml.out)
}

fn header(xml: &mut Xml, doc: &Document) {
    xml.text("CustomizationID", CUSTOMIZATION);
    xml.text("ProfileID", PROFILE);
    xml.text("ID", &doc.number);
    xml.text("IssueDate", &doc.issue_date);
    if doc.credit_note {
        xml.text("CreditNoteTypeCode", "381");
    } else {
        xml.optional("DueDate", doc.due_date.as_deref());
        xml.text("InvoiceTypeCode", "380");
    }
    xml.optional("Note", doc.note.as_deref());
    xml.text("DocumentCurrencyCode", &doc.currency);
    if doc.tax_in_euro.is_some() && doc.currency != "EUR" {
        xml.text("TaxCurrencyCode", "EUR");
    }
    let reference = doc.reference.as_deref().map(str::trim);
    xml.text(
        "BuyerReference",
        reference.filter(|r| !r.is_empty()).unwrap_or(&doc.number),
    );
    if let Some((number, date)) = &doc.credits {
        xml.group("BillingReference", |xml| {
            xml.group("InvoiceDocumentReference", |xml| {
                xml.text("ID", number);
                xml.optional("IssueDate", date.as_deref());
            });
        });
    }
    if let Some(pdf) = &doc.pdf {
        xml.group("AdditionalDocumentReference", |xml| {
            xml.text("ID", &doc.number);
            xml.group("Attachment", |xml| {
                let name: String = doc
                    .number
                    .chars()
                    .map(|c| {
                        if c.is_ascii_alphanumeric() || matches!(c, '-' | '_') {
                            c
                        } else {
                            '-'
                        }
                    })
                    .collect();
                xml.with(
                    "EmbeddedDocumentBinaryObject",
                    &[
                        ("mimeCode", "application/pdf"),
                        ("filename", &format!("{name}.pdf")),
                    ],
                    &base64::engine::general_purpose::STANDARD.encode(pdf),
                );
            });
        });
    }
}

#[cfg(test)]
#[allow(clippy::unwrap_used, reason = "tests")]
mod tests {
    use super::*;
    use crate::peppol::read::read;

    fn id(text: &str) -> ParticipantId {
        ParticipantId::parse(text).unwrap()
    }

    #[allow(clippy::unnecessary_wraps, reason = "for the optional fields")]
    fn some(text: &str) -> Option<String> {
        Some(text.to_owned())
    }

    fn line(text: &str, quantity: &str, unit_price: &str, net: i64, rate: i64) -> Line {
        Line {
            description: text.to_owned(),
            quantity: quantity.to_owned(),
            unit: None,
            unit_price: unit_price.to_owned(),
            net,
            tax: i64::try_from(divide(i128::from(net * rate), 10_000)).unwrap(),
            rate,
            category: Category::of(None, rate, false),
        }
    }

    fn with(category: Category, mut line: Line) -> Line {
        line.category = Some(category);
        line.tax = 0;
        line
    }

    fn buyer(country: &str, endpoint: &str, vat: Option<&str>) -> Party {
        Party {
            endpoint: id(endpoint),
            name: "Klant & Zoon".to_owned(),
            address: Address {
                line1: some("Marktplein 1"),
                line2: None,
                city: some("Plaats"),
                postal_code: some("1000"),
                country: some(country),
            },
            vat: vat.map(str::to_owned),
            registration: None,
            email: None,
            phone: None,
        }
    }

    fn document(lines: Vec<Line>) -> Document {
        let mut buyer = buyer("NL", "0106:87654321", Some("NL987654321B01"));
        buyer.registration = Some((some("0106"), "87654321".to_owned()));
        Document {
            credit_note: false,
            number: "2026-0042".to_owned(),
            issue_date: "2026-12-01".to_owned(),
            due_date: some("2026-12-31"),
            reference: some("PO 4500 <A>"),
            note: some("Bedankt voor uw opdracht"),
            currency: "EUR".to_owned(),
            tax_in_euro: None,
            seller: Party {
                endpoint: id("0106:12345678"),
                name: "Lassers B.V.".to_owned(),
                address: Address {
                    line1: some("Dorpsstraat 5"),
                    line2: some("Unit 2"),
                    city: some("Utrecht"),
                    postal_code: some("3511 AB"),
                    country: some("NL"),
                },
                vat: some("NL123456789B01"),
                registration: Some((some("0106"), "12345678".to_owned())),
                email: some("info@example.com"),
                phone: some("+31 30 1234567"),
            },
            buyer,
            delivery: None,
            iban: some("NL91ABNA0417164300"),
            bic: some("ABNANL2A"),
            total: lines.iter().map(|l| l.net + l.tax).sum(),
            lines,
            paid: 0,
            credits: None,
            small_business: false,
            pdf: None,
        }
    }

    /// One document per thing that can go wrong on the network. The files in
    /// `tests/fixtures/peppol` pass the official rules (EN 16931 and Peppol
    /// BIS Billing 3.0, release of November 2026).
    fn fixtures() -> Vec<(&'static str, Document)> {
        let mut domestic = document(vec![
            Line {
                unit: some("uur"),
                ..line(
                    "Laswerk\nTwee dagen op locatie",
                    "16",
                    "72.5",
                    104_400,
                    2_100,
                )
            },
            line("Boek", "3", "19.99", 5_997, 900),
            line("Vaste korting", "1", "-50", -5_000, 2_100),
        ]);
        domestic.paid = 10_000;
        domestic.pdf = Some(b"%PDF-1.4 test".to_vec());
        // Per line rounding, forty times half a cent.
        let rounding = document(
            (0..40)
                .map(|i| line(&format!("Onderdeel {i}"), "0.3333", "0.7411", 25, 2_100))
                .collect(),
        );
        let mut service = document(vec![with(
            Category::ReverseCharge,
            line("Advies", "1", "1000", 100_000, 0),
        )]);
        service.buyer = buyer("BE", "0208:1018265814", Some("BE1018265814"));
        let mut goods = document(vec![with(
            Category::IntraCommunity,
            line("Machine", "2", "500.5", 100_100, 0),
        )]);
        goods.buyer = buyer("DE", "9930:DE123456789", Some("DE123456789"));
        let mut export = document(vec![with(
            Category::Export,
            line("Machine", "1", "250", 25_000, 0),
        )]);
        export.buyer = buyer("GB", "9932:GB123456789", None);
        let mut small = document(vec![with(
            Category::Exempt,
            line("Les", "1", "40", 4_000, 0),
        )]);
        small.small_business = true;
        small.due_date = None;
        small.reference = None;
        let mut credit = document(vec![line("Retour", "1", "100", 10_000, 2_100)]);
        credit.credit_note = true;
        credit.credits = Some(("2026-0041".to_owned(), some("2026-11-20")));
        let mut dollars = document(vec![line("Support", "1", "99.95", 9_995, 2_100)]);
        dollars.currency = "USD".to_owned();
        dollars.tax_in_euro = Some(1_934);
        let zero = document(vec![line("Nultarief", "1", "10", 1_000, 0)]);
        vec![
            ("domestic", domestic),
            ("rounding", rounding),
            ("reverse-charge", service),
            ("intra-community", goods),
            ("export", export),
            ("small-business", small),
            ("credit-note", credit),
            ("dollars", dollars),
            ("zero", zero),
        ]
    }

    #[test]
    fn writes_the_documents_the_official_rules_passed() {
        let folder = concat!(env!("CARGO_MANIFEST_DIR"), "/tests/fixtures/peppol");
        for (name, doc) in fixtures() {
            let xml = write(&doc).unwrap();
            let path = format!("{folder}/{name}.xml");
            // `PEPPOL_FIXTURES=write` rewrites them: validate them again then.
            if std::env::var("PEPPOL_FIXTURES").as_deref() == Ok("write") {
                std::fs::create_dir_all(folder).unwrap();
                std::fs::write(&path, &xml).unwrap();
            }
            assert_eq!(xml, std::fs::read_to_string(&path).unwrap(), "{name}");
        }
    }

    #[test]
    fn what_was_written_reads_back_the_same() {
        for (name, doc) in fixtures() {
            let back = read(&write(&doc).unwrap()).unwrap();
            assert_eq!(back.credit_note, doc.credit_note, "{name}");
            assert_eq!(back.number, doc.number);
            assert_eq!(back.total, doc.total);
            assert_eq!(back.supplier.vat, doc.seller.vat);
            assert_eq!(back.supplier.iban, doc.iban);
            assert_eq!(back.sender.as_ref(), Some(&doc.seller.endpoint));
            assert_eq!(back.receiver.as_ref(), Some(&doc.buyer.endpoint));
            assert_eq!(back.pdf, doc.pdf);
            assert_eq!(back.lines.len(), doc.lines.len());
            for (read, written) in back.lines.iter().zip(&doc.lines) {
                assert_eq!(read.net, written.net, "{name}");
                assert_eq!(read.description, written.description);
            }
        }
    }

    #[test]
    fn prices_stay_positive_and_give_the_amount() {
        let priced = |q: &str, p: &str, net| {
            let p = price(&line("x", q, p, net, 0)).unwrap();
            (p.quantity, p.price, p.discount)
        };
        let is = |q: &str, p: &str, d| (q.to_owned(), p.to_owned(), d);
        assert_eq!(priced("2", "10.50", 2_100), is("2", "10.5", None));
        assert_eq!(priced("2", "10", 1_800), is("2", "10", Some(200)));
        assert_eq!(priced("1", "-50", -5_000), is("-1", "50", None));
        // A discount on money off, and a price with VAT in it.
        assert_eq!(priced("1", "-50", -4_500), is("-1", "45", None));
        assert_eq!(priced("2", "12.10", 2_500), is("2", "12.5", None));
        assert_eq!(priced("0", "5", 700), is("1", "7", None));
        assert_eq!(price(&line("x", "1e3", "5", 700, 0)), None);
    }

    #[test]
    fn says_what_is_missing() {
        let mut doc = document(vec![with(
            Category::ReverseCharge,
            line("Advies", "1", "10", 1_000, 0),
        )]);
        doc.seller.registration = None;
        doc.seller.address.city = None;
        doc.seller.vat = None;
        doc.iban = None;
        doc.buyer.vat = None;
        doc.buyer.address.country = None;
        doc.total = 999;
        assert_eq!(
            write(&doc).unwrap_err(),
            [
                Problem::SellerRegistration,
                Problem::SellerAddress,
                Problem::SellerVat,
                Problem::SellerIban,
                Problem::BuyerAddress,
                Problem::BuyerVat,
                Problem::Totals,
            ]
        );
        let mut credit = document(vec![line("x", "1", "10", 1_000, 2_100)]);
        credit.credit_note = true;
        assert_eq!(write(&credit).unwrap_err(), [Problem::CreditedInvoice]);
        assert_eq!(
            write(&document(Vec::new())).unwrap_err(),
            [Problem::NoLines]
        );
    }

    #[test]
    fn vat_rates_have_their_category() {
        let of = |code, rate| Category::of(Some(code), rate, false).map(Category::code);
        assert_eq!(of("standard", 2_100), Some("S"));
        assert_eq!(of("reduced", 900), Some("S"));
        assert_eq!(of("oss", 1_900), Some("S"));
        assert_eq!(of("zero", 0), Some("Z"));
        assert_eq!(of("reverse_charge", 2_100), Some("AE"));
        assert_eq!(of("eu_b2b_service", 0), Some("AE"));
        assert_eq!(of("eu_b2b_goods", 0), Some("K"));
        assert_eq!(of("export_goods", 0), Some("G"));
        assert_eq!(of("import_goods", 0), None);
        assert_eq!(Category::of(None, 0, true), Some(Category::Exempt));
    }
}
