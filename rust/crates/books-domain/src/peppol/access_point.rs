//! The access point that carries e-invoices on the Peppol network for the
//! install: e-invoice.be (`PEPPOL_PROVIDER`), through its REST API.
//!
//! The install's reseller key (`PEPPOL_API_KEY`) makes one company per legal
//! entity there; that company's own key sends, looks up and reads for it.
//! In the sandbox (`PEPPOL_ENV=sandbox`) nothing reaches the network:
//! companies are test companies and are never registered as receivers.

use std::collections::HashMap;
use std::fmt::Write as _;

use hmac::{Hmac, KeyInit, Mac};
use serde_json::{Value, json};
use sha2::Sha256;
use weldsuite_ports::{HttpRequest, HttpResponse, OutboundHttp};

use super::participant::ParticipantId;

/// The provider as it is stored (`peppol_registrations.provider`).
pub const PROVIDER: &str = "e-invoice.be";
const API: &str = "https://api.e-invoice.be";
/// The largest e-invoice taken in.
pub const MAX_UBL_BYTES: usize = 40 * 1024 * 1024;

/// The document types a receiver can take, in the ids the lookup answers.
const INVOICE_TYPE: &str = "urn:oasis:names:specification:ubl:schema:xsd:Invoice-2::Invoice";
const CREDIT_NOTE_TYPE: &str =
    "urn:oasis:names:specification:ubl:schema:xsd:CreditNote-2::CreditNote";

/// Why the access point did not do it.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum AccessPointError {
    /// It could not be reached, or is down or busy: worth another try.
    Unavailable(String),
    /// It refused, with its reason.
    Refused { status: u16, message: String },
}

impl AccessPointError {
    pub fn retryable(&self) -> bool {
        matches!(self, Self::Unavailable(_))
    }
}

impl std::fmt::Display for AccessPointError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            Self::Unavailable(message) | Self::Refused { message, .. } => f.write_str(message),
        }
    }
}

type Answer<T> = Result<T, AccessPointError>;

/// The company to make at the access point.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct NewCompany<'a> {
    /// Unique at the access point: our registration's id.
    pub reference: &'a str,
    pub name: &'a str,
    pub participant: &'a ParticipantId,
    pub registration: Option<&'a str>,
    pub vat: Option<&'a str>,
    pub street: Option<&'a str>,
    pub postal_code: Option<&'a str>,
    pub city: Option<&'a str>,
    pub country: &'a str,
    pub email: Option<&'a str>,
}

/// What the network knows of a participant.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct Lookup {
    pub registered: bool,
    pub invoices: bool,
    pub credit_notes: bool,
    pub name: Option<String>,
}

/// How far a sent document is.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Delivery {
    /// Made, not sent.
    Draft,
    /// On its way.
    Transit,
    /// Taken in by the receiver's access point.
    Sent,
    Failed,
}

/// The install's account at the access point.
#[derive(Clone)]
pub struct AccessPoint {
    http: OutboundHttp,
    base: String,
    key: String,
    /// Nothing leaves for the network.
    pub sandbox: bool,
}

impl std::fmt::Debug for AccessPoint {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("AccessPoint")
            .field("base", &self.base)
            .field("sandbox", &self.sandbox)
            .finish_non_exhaustive()
    }
}

/// Whether `env` has an account at an access point this build knows.
pub fn configured<'a>(get: impl Fn(&str) -> Option<&'a str>) -> bool {
    let filled = |key: &str| get(key).map(str::trim).filter(|v| !v.is_empty());
    filled("PEPPOL_PROVIDER") == Some(PROVIDER) && filled("PEPPOL_API_KEY").is_some()
}

impl AccessPoint {
    /// `None` while the install has no account. The sandbox is the default:
    /// real e-invoices take `PEPPOL_ENV=production`.
    pub fn from_env(env: &HashMap<String, String>, http: Option<OutboundHttp>) -> Option<Self> {
        let get = |key: &str| env.get(key).map(|v| v.trim());
        if !configured(get) {
            return None;
        }
        Some(Self {
            http: http?,
            base: get("PEPPOL_API_URL")
                .filter(|u| !u.is_empty())
                .unwrap_or(API)
                .trim_end_matches('/')
                .to_owned(),
            key: get("PEPPOL_API_KEY")?.to_owned(),
            sandbox: get("PEPPOL_ENV") != Some("production"),
        })
    }

    async fn call(&self, key: &str, mut request: HttpRequest) -> Answer<HttpResponse> {
        request
            .headers
            .push(("authorization".to_owned(), format!("Bearer {key}")));
        let response = self
            .http
            .0
            .send(request)
            .await
            .map_err(|error| AccessPointError::Unavailable(error.to_string()))?;
        match response.status {
            200..=299 => Ok(response),
            status => {
                let message = refusal_text(&response);
                if status == 408 || status == 429 || status >= 500 {
                    Err(AccessPointError::Unavailable(message))
                } else {
                    Err(AccessPointError::Refused { status, message })
                }
            }
        }
    }

    async fn json(&self, key: &str, request: HttpRequest) -> Answer<Value> {
        let response = self.call(key, request).await?;
        serde_json::from_slice(&response.body).map_err(|_| unreadable())
    }

    fn url(&self, path: &str) -> String {
        format!("{}{path}", self.base)
    }

    // ── The company of a legal entity ───────────────────────────────────────

    /// Makes the company; its id there.
    ///
    /// # Errors
    ///
    /// The access point's.
    pub async fn create_company(&self, company: &NewCompany<'_>) -> Answer<String> {
        let body = json!({
            "name": company.reference,
            "company_name": company.name,
            "peppol_ids": [company.participant.to_string()],
            "company_number": company.registration,
            "company_tax_id": company.vat,
            "company_address": company.street,
            "company_zip": company.postal_code,
            "company_city": company.city,
            "company_country": company.country,
            "company_email": company.email,
        });
        let answer = self
            .json(
                &self.key,
                HttpRequest::json("POST", self.url("/api/admin/tenants"), &body),
            )
            .await?;
        id_of(&answer)
    }

    /// Makes the company's own key.
    ///
    /// # Errors
    ///
    /// The access point's.
    pub async fn create_key(&self, company: &str) -> Answer<String> {
        let path = format!("/api/admin/tenants/{}/api-keys", segment(company));
        let answer = self
            .json(
                &self.key,
                HttpRequest::json("POST", self.url(&path), &json!({ "name": "WeldBooks" })),
            )
            .await?;
        // The key's id is the key.
        id_of(&answer)
    }

    /// Asks to be called at `url` about the company's documents: the
    /// webhook's id and the secret its calls are signed with.
    ///
    /// # Errors
    ///
    /// The access point's.
    pub async fn create_webhook(&self, key: &str, url: &str) -> Answer<(String, String)> {
        let body = json!({
            "url": url,
            "events": ["document.received", "document.sent", "document.sent.failed"],
            "enabled": true,
        });
        let answer = self
            .json(
                key,
                HttpRequest::json("POST", self.url("/api/webhooks/"), &body),
            )
            .await?;
        let secret = text(&answer, "secret").ok_or_else(unreadable)?;
        Ok((id_of(&answer)?, secret))
    }

    /// Publishes the company as a receiver on the network. Nothing in the
    /// sandbox, which has no network.
    ///
    /// # Errors
    ///
    /// The access point's; a 409 is a company that receives through another
    /// provider.
    pub async fn register(&self, company: &str, participant: &ParticipantId) -> Answer<()> {
        if self.sandbox {
            return Ok(());
        }
        let path = format!("/api/admin/tenants/{}/peppol/register", segment(company));
        let body = json!({ "peppol_id": participant.to_string() });
        let answer = self
            .json(&self.key, HttpRequest::json("POST", self.url(&path), &body))
            .await?;
        if answer["success"] == json!(false) {
            return Err(AccessPointError::Refused {
                status: 409,
                message: "The access point did not register the company".to_owned(),
            });
        }
        Ok(())
    }

    /// Takes the company off the network and closes it: its registration
    /// first, so another provider can take over. One that is gone is done.
    ///
    /// # Errors
    ///
    /// The access point's.
    pub async fn remove_company(&self, company: &str, participant: &ParticipantId) -> Answer<()> {
        let gone = |result: Answer<HttpResponse>| match result {
            Ok(_) | Err(AccessPointError::Refused { status: 404, .. }) => Ok(()),
            Err(error) => Err(error),
        };
        let company = segment(company);
        if !self.sandbox {
            let body = json!({ "peppol_id": participant.to_string() });
            let url = self.url(&format!("/api/admin/tenants/{company}/peppol/unregister"));
            gone(
                self.call(&self.key, HttpRequest::json("DELETE", url, &body))
                    .await,
            )?;
        }
        let url = self.url(&format!("/api/admin/tenants/{company}"));
        gone(
            self.call(&self.key, HttpRequest::empty("DELETE", url))
                .await,
        )
    }

    // ── Documents, with the company's own key ───────────────────────────────

    /// Whether `participant` is on the network, and what it takes.
    ///
    /// # Errors
    ///
    /// The access point's.
    pub async fn lookup(&self, key: &str, participant: &ParticipantId) -> Answer<Lookup> {
        let url = self.url(&format!(
            "/api/validate/peppol-id?peppol_id={}",
            segment(&participant.to_string())
        ));
        let answer = match self.json(key, HttpRequest::empty("GET", url)).await {
            Err(AccessPointError::Refused {
                status: 404 | 422, ..
            }) => return Ok(Lookup::default()),
            other => other?,
        };
        let registered = answer["is_valid"] == json!(true);
        let takes = |kind: &str| {
            registered
                && answer["supported_document_types"]
                    .as_array()
                    .is_some_and(|types| {
                        types
                            .iter()
                            .filter_map(Value::as_str)
                            .any(|t| t.contains(kind))
                    })
        };
        Ok(Lookup {
            registered,
            invoices: takes(INVOICE_TYPE),
            credit_notes: takes(CREDIT_NOTE_TYPE),
            name: text(&answer["business_card"], "name"),
        })
    }

    /// Hands over the UBL, not sent yet: the document's id there.
    ///
    /// # Errors
    ///
    /// The access point's; it validates the document.
    pub async fn upload(&self, key: &str, file_name: &str, ubl: &str) -> Answer<String> {
        let boundary = format!("weldbooks-{}", uuid::Uuid::new_v4().simple());
        let safe: String = file_name
            .chars()
            .map(|c| {
                if c.is_ascii_alphanumeric() || matches!(c, '-' | '_' | '.') {
                    c
                } else {
                    '-'
                }
            })
            .collect();
        let mut body = format!(
            "--{boundary}\r\ncontent-disposition: form-data; name=\"file\"; \
             filename=\"{safe}\"\r\ncontent-type: application/xml\r\n\r\n"
        );
        body.push_str(ubl);
        let _ = write!(body, "\r\n--{boundary}--\r\n");
        let request = HttpRequest {
            method: "POST".to_owned(),
            url: self.url("/api/documents/ubl"),
            headers: vec![(
                "content-type".to_owned(),
                format!("multipart/form-data; boundary={boundary}"),
            )],
            body: Some(body.into_bytes()),
        };
        id_of(&self.json(key, request).await?)
    }

    /// Sends an uploaded document.
    ///
    /// # Errors
    ///
    /// The access point's.
    pub async fn send(
        &self,
        key: &str,
        document: &str,
        sender: &ParticipantId,
        receiver: &ParticipantId,
    ) -> Answer<Delivery> {
        let url = self.url(&format!(
            "/api/documents/{}/send?sender_peppol_scheme={}&sender_peppol_id={}\
             &receiver_peppol_scheme={}&receiver_peppol_id={}",
            segment(document),
            segment(&sender.scheme),
            segment(&sender.value),
            segment(&receiver.scheme),
            segment(&receiver.value),
        ));
        let answer = self.json(key, HttpRequest::empty("POST", url)).await?;
        Ok(delivery_of(&answer))
    }

    /// How far a document is.
    ///
    /// # Errors
    ///
    /// The access point's.
    pub async fn delivery(&self, key: &str, document: &str) -> Answer<Delivery> {
        let url = self.url(&format!("/api/documents/{}", segment(document)));
        Ok(delivery_of(
            &self.json(key, HttpRequest::empty("GET", url)).await?,
        ))
    }

    /// The received documents of `page` (from 1), newest first, and whether
    /// there are more.
    ///
    /// # Errors
    ///
    /// The access point's.
    pub async fn inbox(&self, key: &str, page: u32) -> Answer<(Vec<String>, bool)> {
        let url = self.url(&format!(
            "/api/inbox/?page={page}&page_size=50&sort_by=created_at&sort_order=desc"
        ));
        let answer = self.json(key, HttpRequest::empty("GET", url)).await?;
        let items = answer["items"].as_array().ok_or_else(unreadable)?;
        let more = answer["has_next_page"] == json!(true) || items.len() == 50;
        Ok((items.iter().filter_map(|i| text(i, "id")).collect(), more))
    }

    /// The UBL of a document, as it was received.
    ///
    /// # Errors
    ///
    /// The access point's, or a file that is too large or not text.
    pub async fn ubl(&self, key: &str, document: &str) -> Answer<String> {
        let url = self.url(&format!("/api/documents/{}/ubl", segment(document)));
        let answer = self.json(key, HttpRequest::empty("GET", url)).await?;
        let link = text(&answer, "signed_url")
            .filter(|u| u.starts_with("https://"))
            .ok_or_else(unreadable)?;
        // The link carries its own signature: the key stays out of it.
        let response = self
            .http
            .0
            .send(HttpRequest::empty("GET", link))
            .await
            .map_err(|error| AccessPointError::Unavailable(error.to_string()))?;
        if !(200..300).contains(&response.status) {
            let message = format!("The e-invoice could not be fetched ({})", response.status);
            return Err(match response.status {
                status @ (404 | 410) => AccessPointError::Refused { status, message },
                _ => AccessPointError::Unavailable(message),
            });
        }
        if response.body.len() > MAX_UBL_BYTES {
            return Err(AccessPointError::Refused {
                status: 413,
                message: "The e-invoice is too large".to_owned(),
            });
        }
        String::from_utf8(response.body).map_err(|_| unreadable())
    }
}

fn unreadable() -> AccessPointError {
    AccessPointError::Unavailable("The access point's answer could not be read".to_owned())
}

fn text(value: &Value, key: &str) -> Option<String> {
    value[key]
        .as_str()
        .filter(|t| !t.is_empty())
        .map(str::to_owned)
}

fn id_of(answer: &Value) -> Answer<String> {
    text(answer, "id").ok_or_else(unreadable)
}

fn segment(value: &str) -> String {
    form_urlencoded::byte_serialize(value.as_bytes())
        .collect::<String>()
        .replace('+', "%20")
}

fn delivery_of(document: &Value) -> Delivery {
    match document["state"].as_str() {
        Some("SENT") => Delivery::Sent,
        Some("FAILED") => Delivery::Failed,
        Some("DRAFT") => Delivery::Draft,
        _ => Delivery::Transit,
    }
}

/// The reason in a refusal: `detail` as text, or as a list of messages.
fn refusal_text(response: &HttpResponse) -> String {
    let body: Value = serde_json::from_slice(&response.body).unwrap_or(Value::Null);
    let message = |value: &Value| -> Option<String> {
        value
            .as_str()
            .or_else(|| value["message"].as_str())
            .or_else(|| value["msg"].as_str())
            .map(str::to_owned)
    };
    let found = [&body["detail"], &body["message"], &body["error"]]
        .into_iter()
        .find_map(|value| match value {
            Value::Array(items) => {
                let all: Vec<String> = items.iter().filter_map(message).collect();
                (!all.is_empty()).then(|| all.join("; "))
            }
            other => message(other),
        });
    found.map_or_else(
        || format!("The access point answered {}", response.status),
        |text| text.chars().take(1_000).collect(),
    )
}

// ── The access point's calls to us ──────────────────────────────────────────

/// JSON as the access point signs it: Python's `json.dumps(value,
/// sort_keys=True)`.
fn canonical(value: &Value, out: &mut String) {
    match value {
        Value::Object(map) => {
            let mut keys: Vec<&String> = map.keys().collect();
            keys.sort();
            out.push('{');
            for (index, key) in keys.into_iter().enumerate() {
                if index > 0 {
                    out.push_str(", ");
                }
                quote(key, out);
                out.push_str(": ");
                canonical(&map[key], out);
            }
            out.push('}');
        }
        Value::Array(items) => {
            out.push('[');
            for (index, item) in items.iter().enumerate() {
                if index > 0 {
                    out.push_str(", ");
                }
                canonical(item, out);
            }
            out.push(']');
        }
        Value::String(text) => quote(text, out),
        other => out.push_str(&other.to_string()),
    }
}

fn quote(text: &str, out: &mut String) {
    out.push('"');
    for c in text.chars() {
        match c {
            '"' => out.push_str("\\\""),
            '\\' => out.push_str("\\\\"),
            '\n' => out.push_str("\\n"),
            '\r' => out.push_str("\\r"),
            '\t' => out.push_str("\\t"),
            '\u{8}' => out.push_str("\\b"),
            '\u{c}' => out.push_str("\\f"),
            ' '..='~' => out.push(c),
            c => {
                let mut units = [0u16; 2];
                for unit in c.encode_utf16(&mut units) {
                    let _ = write!(out, "\\u{unit:04x}");
                }
            }
        }
    }
    out.push('"');
}

/// What a call says: the kind of event and the document it is about.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Notice {
    pub event: String,
    pub document: String,
}

/// The call's content when `signature` (`X-Signature`) is `secret`'s over it.
/// `None` for anything else.
pub fn verify_notice(body: &[u8], signature: &str, secret: &str) -> Option<Notice> {
    let value: Value = serde_json::from_slice(body).ok()?;
    let mut signed = String::new();
    canonical(&value, &mut signed);
    let given = hex::decode(signature.trim().strip_prefix("sha256=")?).ok()?;
    let mut mac = Hmac::<Sha256>::new_from_slice(secret.as_bytes()).ok()?;
    mac.update(signed.as_bytes());
    mac.verify_slice(&given).ok()?;
    Some(Notice {
        event: text(&value, "type")?,
        document: text(&value["data"], "document_id")?,
    })
}

#[cfg(test)]
#[allow(clippy::unwrap_used, reason = "tests")]
mod tests {
    use super::*;

    #[test]
    fn signs_json_the_way_python_writes_it() {
        let value = json!({ "text": "Factuur € \u{1F600}\n\"x\"\u{7f}", "a": [1, null, true], "data": { "z": 1.5, "b": {} } });
        let mut out = String::new();
        canonical(&value, &mut out);
        // python3 -c 'json.dumps(…, sort_keys=True)'
        assert_eq!(
            out,
            r#"{"a": [1, null, true], "data": {"b": {}, "z": 1.5}, "text": "Factuur \u20ac \ud83d\ude00\n\"x\"\u007f"}"#
        );
    }

    #[test]
    fn takes_only_a_signed_call() {
        let body = br#"{"type":"document.received","tenant_id":"t","data":{"document_id":"d1"},"created_at":1}"#;
        let signed = r#"{"created_at": 1, "data": {"document_id": "d1"}, "tenant_id": "t", "type": "document.received"}"#;
        let secret = weldsuite_kit::generate_id("whs");
        let other = weldsuite_kit::generate_id("whs");
        let mut mac = Hmac::<Sha256>::new_from_slice(secret.as_bytes()).unwrap();
        mac.update(signed.as_bytes());
        let signature = format!("sha256={}", hex::encode(mac.finalize().into_bytes()));
        assert_eq!(
            verify_notice(body, &signature, &secret),
            Some(Notice {
                event: "document.received".to_owned(),
                document: "d1".to_owned()
            })
        );
        assert_eq!(verify_notice(body, &signature, &other), None);
        assert_eq!(verify_notice(body, "", &secret), None);
        assert_eq!(verify_notice(b"no", &signature, &secret), None);
    }
}
