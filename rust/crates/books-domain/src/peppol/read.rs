//! A received e-invoice: Peppol BIS Billing 3.0 (or another EN 16931 UBL)
//! read into what a draft bill needs. The sender's amounts are kept as they
//! are; nothing is trusted beyond being text.

use base64::Engine as _;
use serde_json::{Value, json};

use super::participant::ParticipantId;
use super::ubl::{Address, cents_text, scaled};
use super::xml::{Node, parse};
use crate::dates::is_iso_date;
use crate::js::number_value;

/// The largest attached PDF that is kept as the document to look at.
const MAX_PDF_BYTES: usize = 20 * 1024 * 1024;
/// More lines than any invoice has.
const MAX_LINES: usize = 5_000;

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum ReadError {
    /// Not well-formed XML.
    NotXml,
    /// Not an invoice or a credit note.
    OtherDocument,
    /// A field an invoice can't do without is missing or unreadable.
    Missing(&'static str),
}

impl std::fmt::Display for ReadError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            Self::NotXml => f.write_str("The e-invoice is not valid XML"),
            Self::OtherDocument => f.write_str("The document is not an invoice or a credit note"),
            Self::Missing(field) => write!(f, "The e-invoice has no readable {field}"),
        }
    }
}

#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct Supplier {
    pub name: String,
    pub vat: Option<String>,
    /// The number in its country's register, with the scheme it came under.
    pub registration: Option<(Option<String>, String)>,
    pub address: Address,
    pub iban: Option<String>,
    pub bic: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ReceivedLine {
    pub description: String,
    /// Decimal text; quantity times price is `net`.
    pub quantity: String,
    pub unit_price: String,
    /// In cents, without VAT.
    pub net: i64,
    /// The VAT category as sent (`S`, `AE`, …).
    pub category: String,
    /// Hundredths of a percent.
    pub rate: i64,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Received {
    pub credit_note: bool,
    pub number: String,
    pub issue_date: String,
    pub due_date: Option<String>,
    pub currency: String,
    pub sender: Option<ParticipantId>,
    pub receiver: Option<ParticipantId>,
    pub supplier: Supplier,
    /// The reference to pay with, else the buyer's reference.
    pub payment_reference: Option<String>,
    pub note: Option<String>,
    pub lines: Vec<ReceivedLine>,
    /// In cents.
    pub subtotal: i64,
    pub tax: i64,
    pub total: i64,
    /// The sender's own PDF of the invoice.
    pub pdf: Option<Vec<u8>>,
}

fn amount(node: &Node, path: &str) -> Option<i64> {
    i64::try_from(scaled(node.at(path)?.value()?, 2)?).ok()
}

fn date(node: &Node, path: &str) -> Option<String> {
    let text = node.text_at(path)?;
    let day = text.get(..10)?;
    is_iso_date(day).then(|| day.to_owned())
}

fn endpoint(party: &Node) -> Option<ParticipantId> {
    let id = party.child("EndpointID")?;
    ParticipantId::parse(&format!("{}:{}", id.attribute("schemeID")?, id.value()?))
}

fn address_of(party: &Node) -> Address {
    let Some(node) = party.child("PostalAddress") else {
        return Address::default();
    };
    Address {
        line1: node.text_at("StreetName"),
        line2: node.text_at("AdditionalStreetName"),
        city: node.text_at("CityName"),
        postal_code: node.text_at("PostalZone"),
        country: node
            .text_at("Country/IdentificationCode")
            .map(|c| c.to_uppercase()),
    }
}

fn supplier_of(root: &Node, party: &Node) -> Supplier {
    let legal = party.child("PartyLegalEntity");
    let account = root
        .all("PaymentMeans")
        .find_map(|means| means.child("PayeeFinancialAccount"));
    Supplier {
        name: party
            .text_at("PartyName/Name")
            .or_else(|| party.text_at("PartyLegalEntity/RegistrationName"))
            .unwrap_or_default(),
        vat: party
            .all("PartyTaxScheme")
            .find(|s| s.text_at("TaxScheme/ID").as_deref() == Some("VAT"))
            .and_then(|s| s.text_at("CompanyID")),
        registration: legal.and_then(|l| l.child("CompanyID")).and_then(|id| {
            Some((
                id.attribute("schemeID").map(str::to_owned),
                id.value()?.to_owned(),
            ))
        }),
        address: address_of(party),
        iban: account
            .and_then(|a| a.text_at("ID"))
            .map(|i| crate::identifiers::normalize_iban(&i))
            .filter(|i| crate::identifiers::is_valid_iban(i)),
        bic: account.and_then(|a| a.text_at("FinancialInstitutionBranch/ID")),
    }
}

/// `value / 10^4` as decimal text.
fn four(value: i128) -> String {
    let sign = if value < 0 { "-" } else { "" };
    let abs = value.unsigned_abs();
    format!("{sign}{}.{:04}", abs / 10_000, abs % 10_000)
}

/// The line's quantity and price when they give its amount in the four
/// decimals a bill stores, else one piece for the amount: a discount, a
/// price per hundred or a long price must not change what is owed.
fn quantity_and_price(line: &Node, quantity: &str, net: i64) -> (String, String) {
    let parts = (|| {
        let quantity = scaled(line.at(quantity)?.value()?, 4)?;
        let price = scaled(line.at("Price/PriceAmount")?.value()?, 4)?;
        let base = match line.at("Price/BaseQuantity").and_then(Node::value) {
            Some(base) => scaled(base, 4)?,
            None => 10_000,
        };
        (base == 10_000 && quantity != 0).then_some((quantity, price))
    })();
    if let Some((quantity, price)) = parts {
        let product = quantity * price;
        let gross = if product < 0 {
            (product - 500_000) / 1_000_000
        } else {
            (product + 500_000) / 1_000_000
        };
        if gross == i128::from(net) {
            return (four(quantity), four(price));
        }
    }
    ("1".to_owned(), cents_text(net))
}

fn category_of(node: Option<&Node>) -> (String, i64) {
    let id = node
        .and_then(|n| n.text_at("ID"))
        .unwrap_or_else(|| "S".to_owned());
    let rate = node
        .and_then(|n| n.text_at("Percent"))
        .and_then(|p| scaled(&p, 2))
        .and_then(|r| i64::try_from(r).ok())
        .unwrap_or(0);
    (id, rate)
}

fn line_of(line: &Node, quantity: &str) -> Option<ReceivedLine> {
    let net = amount(line, "LineExtensionAmount")?;
    let name = line.text_at("Item/Name").unwrap_or_default();
    let description = match line.text_at("Item/Description") {
        Some(text) if text.starts_with(&name) => text,
        Some(text) => format!("{name}\n{text}"),
        None => name,
    };
    let (category, rate) = category_of(line.at("Item/ClassifiedTaxCategory"));
    let (quantity, unit_price) = quantity_and_price(line, quantity, net);
    Some(ReceivedLine {
        description,
        quantity,
        unit_price,
        net,
        category,
        rate,
    })
}

/// A discount or charge on the whole document, as a line of its own.
fn document_charge(node: &Node) -> Option<ReceivedLine> {
    let charge = node.text_at("ChargeIndicator").as_deref() == Some("true");
    let amount = amount(node, "Amount")?;
    let net = if charge { amount } else { -amount };
    let (category, rate) = category_of(node.child("TaxCategory"));
    Some(ReceivedLine {
        description: node
            .text_at("AllowanceChargeReason")
            .unwrap_or_else(|| if charge { "Charge" } else { "Discount" }.to_owned()),
        quantity: "1".to_owned(),
        unit_price: cents_text(net),
        net,
        category,
        rate,
    })
}

/// The first attached PDF.
fn pdf_of(root: &Node) -> Option<Vec<u8>> {
    root.all("AdditionalDocumentReference")
        .filter_map(|r| r.at("Attachment/EmbeddedDocumentBinaryObject"))
        .filter(|o| o.attribute("mimeCode") == Some("application/pdf"))
        .find_map(|o| {
            let encoded: String = o.text.chars().filter(|c| !c.is_whitespace()).collect();
            if encoded.len() / 4 * 3 > MAX_PDF_BYTES {
                return None;
            }
            base64::engine::general_purpose::STANDARD
                .decode(encoded)
                .ok()
                .filter(|bytes| bytes.starts_with(b"%PDF-"))
        })
}

/// Reads an invoice or credit note, with or without the envelope it
/// travelled in.
///
/// # Errors
///
/// [`ReadError`]: it isn't one, or it lacks its number, date, supplier,
/// lines or total.
pub fn read(xml: &str) -> Result<Received, ReadError> {
    let mut root = parse(xml).ok_or(ReadError::NotXml)?;
    if root.name == "StandardBusinessDocument" {
        root = root
            .children
            .into_iter()
            .find(|c| matches!(c.name.as_str(), "Invoice" | "CreditNote"))
            .ok_or(ReadError::OtherDocument)?;
    }
    let (credit_note, line_name, quantity) = match root.name.as_str() {
        "Invoice" => (false, "InvoiceLine", "InvoicedQuantity"),
        "CreditNote" => (true, "CreditNoteLine", "CreditedQuantity"),
        _ => return Err(ReadError::OtherDocument),
    };
    let supplier_party = root
        .at("AccountingSupplierParty/Party")
        .ok_or(ReadError::Missing("supplier"))?;
    let supplier = supplier_of(&root, supplier_party);
    if supplier.name.is_empty() {
        return Err(ReadError::Missing("supplier"));
    }
    if root.all(line_name).count() > MAX_LINES {
        return Err(ReadError::Missing("lines"));
    }
    let mut lines = root
        .all(line_name)
        .map(|l| line_of(l, quantity))
        .collect::<Option<Vec<_>>>()
        .filter(|l| !l.is_empty())
        .ok_or(ReadError::Missing("lines"))?;
    lines.extend(
        root.all("AllowanceCharge")
            .filter_map(document_charge)
            .filter(|l| l.net != 0),
    );
    let currency = root
        .text_at("DocumentCurrencyCode")
        .map(|c| c.to_uppercase())
        .filter(|c| c.len() == 3 && c.bytes().all(|b| b.is_ascii_uppercase()))
        .ok_or(ReadError::Missing("currency"))?;
    let total = amount(&root, "LegalMonetaryTotal/TaxInclusiveAmount")
        .ok_or(ReadError::Missing("total"))?;
    let subtotal = amount(&root, "LegalMonetaryTotal/TaxExclusiveAmount")
        .unwrap_or_else(|| lines.iter().map(|l| l.net).sum());
    Ok(Received {
        credit_note,
        number: root.text_at("ID").ok_or(ReadError::Missing("number"))?,
        issue_date: date(&root, "IssueDate").ok_or(ReadError::Missing("date"))?,
        due_date: date(&root, "DueDate").or_else(|| date(&root, "PaymentMeans/PaymentDueDate")),
        currency,
        sender: endpoint(supplier_party),
        receiver: root.at("AccountingCustomerParty/Party").and_then(endpoint),
        payment_reference: root
            .all("PaymentMeans")
            .find_map(|m| m.text_at("PaymentID")),
        note: root.text_at("Note"),
        supplier,
        lines,
        subtotal,
        tax: total - subtotal,
        total,
        pdf: pdf_of(&root),
    })
}

impl Received {
    /// What the documents inbox keeps of a document it has read
    /// (`documents.ocr_result`): the same fields a scan gives.
    pub fn inbox_fields(&self) -> Value {
        #[allow(clippy::cast_precision_loss, reason = "cents of an invoice")]
        let money = |cents: i64| number_value(cents as f64 / 100.0);
        let decimal = |text: &str| number_value(crate::js::parse_float(text));
        let mut breakdown: Vec<(i64, i64)> = Vec::new();
        for line in &self.lines {
            match breakdown.iter_mut().find(|b| b.0 == line.rate) {
                Some(row) => row.1 += line.net,
                None => breakdown.push((line.rate, line.net)),
            }
        }
        let address = [
            self.supplier.address.line1.clone(),
            self.supplier.address.postal_code.clone(),
            self.supplier.address.city.clone(),
            self.supplier.address.country.clone(),
        ]
        .into_iter()
        .flatten()
        .collect::<Vec<_>>()
        .join(", ");
        let kvk = self
            .supplier
            .registration
            .as_ref()
            .filter(|(scheme, _)| scheme.as_deref() == Some(ParticipantId::KVK))
            .map(|(_, number)| number);
        json!({
            "vendor": {
                "name": self.supplier.name,
                "address": Some(address).filter(|a| !a.is_empty()),
                "taxNumber": self.supplier.vat,
                "kvkNumber": kvk,
                "iban": self.supplier.iban,
                "bic": self.supplier.bic,
            },
            "invoiceNumber": self.number,
            "invoiceDate": self.issue_date,
            "dueDate": self.due_date,
            "currency": self.currency,
            "lineItems": self.lines.iter().map(|l| json!({
                "description": l.description,
                "quantity": decimal(&l.quantity),
                "unitPrice": decimal(&l.unit_price),
                "taxRate": money(l.rate),
                "total": money(l.net),
            })).collect::<Vec<_>>(),
            "subtotal": money(self.subtotal),
            "taxBreakdown": breakdown.iter().map(|(rate, net)| json!({
                "rate": money(*rate),
                "taxableAmount": money(*net),
                "taxAmount": money((net * rate + 5_000 * net.signum()) / 10_000),
            })).collect::<Vec<_>>(),
            "totalTax": money(self.tax),
            "total": money(self.total),
            "paymentReference": self.payment_reference,
            "iban": self.supplier.iban,
            // Read from structured data, not guessed.
            "confidence": { "overall": 1, "fields": {} },
            "rawText": null,
            "documentKind": if self.credit_note { "credit_note" } else { "invoice" },
        })
    }
}
