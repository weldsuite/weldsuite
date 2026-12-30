//! An access point in memory, for tests: the calls of [`super::access_point`]
//! answered as e-invoice.be answers them.

#![allow(clippy::unwrap_used, clippy::missing_panics_doc, reason = "tests")]

use std::collections::{BTreeMap, BTreeSet, HashMap};
use std::sync::{Arc, LazyLock, Mutex};

use hmac::{Hmac, KeyInit, Mac};
use serde_json::{Value, json};
use sha2::Sha256;
use weldsuite_ports::{
    BoxFuture, DynOutboundHttp, HttpRequest, HttpResponse, OutboundHttp, PortError,
};

/// The install's own key.
pub const RESELLER_KEY: &str = "reseller-key";
/// What every company's calls are signed with.
pub static SECRET: LazyLock<String> = LazyLock::new(|| weldsuite_kit::generate_id("whs"));
const BASE: &str = "https://access-point.test";

#[derive(Debug, Clone)]
pub struct Document {
    pub company: String,
    pub inbound: bool,
    pub state: String,
    pub ubl: String,
}

#[derive(Debug, Default)]
struct Inner {
    next: u32,
    /// The companies by id, with what they were made with.
    companies: BTreeMap<String, Value>,
    documents: BTreeMap<String, Document>,
    /// Who is on the network.
    network: BTreeSet<String>,
    /// Nothing answers.
    down: bool,
    /// A send gets no answer, though the document leaves.
    lose_answers: bool,
    /// Where a sent document is right after sending.
    sent_state: String,
    calls: Vec<String>,
}

/// The access point.
#[derive(Debug, Clone, Default)]
pub struct FakeAccessPoint(Arc<Mutex<Inner>>);

fn answer(status: u16, body: &Value) -> HttpResponse {
    HttpResponse::new(status, body.to_string().into_bytes())
}

impl FakeAccessPoint {
    /// One where sending ends at once and `participants` receive.
    pub fn new(participants: &[&str]) -> Self {
        let fake = Self::default();
        fake.with(|i| {
            "SENT".clone_into(&mut i.sent_state);
            i.network = participants.iter().map(|p| (*p).to_owned()).collect();
        });
        fake
    }

    fn with<T>(&self, change: impl FnOnce(&mut Inner) -> T) -> T {
        change(&mut self.0.lock().unwrap())
    }

    pub fn http(&self) -> OutboundHttp {
        OutboundHttp(Arc::new(self.clone()))
    }

    /// The settings of an install that uses it.
    pub fn env() -> HashMap<String, String> {
        [
            ("PEPPOL_PROVIDER", super::access_point::PROVIDER),
            ("PEPPOL_API_KEY", RESELLER_KEY),
            ("PEPPOL_API_URL", BASE),
            ("PEPPOL_ENV", "production"),
            ("PUBLIC_URL", "https://app.example.test"),
        ]
        .map(|(k, v)| (k.to_owned(), v.to_owned()))
        .into()
    }

    pub fn set_down(&self, down: bool) {
        self.with(|i| i.down = down);
    }

    pub fn lose_answers(&self, lose: bool) {
        self.with(|i| i.lose_answers = lose);
    }

    pub fn sent_state(&self, state: &str) {
        self.with(|i| state.clone_into(&mut i.sent_state));
    }

    pub fn set_state(&self, document: &str, state: &str) {
        self.with(|i| state.clone_into(&mut i.documents.get_mut(document).unwrap().state));
    }

    pub fn joins(&self, participant: &str) {
        self.with(|i| i.network.insert(participant.to_owned()));
    }

    pub fn leaves(&self, participant: &str) {
        self.with(|i| i.network.remove(participant));
    }

    pub fn on_network(&self, participant: &str) -> bool {
        self.with(|i| i.network.contains(participant))
    }

    pub fn companies(&self) -> usize {
        self.with(|i| i.companies.len())
    }

    /// The documents sent through it, by id.
    pub fn sent(&self) -> Vec<(String, Document)> {
        self.with(|i| {
            i.documents
                .iter()
                .filter(|(_, d)| !d.inbound)
                .map(|(id, d)| (id.clone(), d.clone()))
                .collect()
        })
    }

    /// The calls since the last time, `METHOD path`.
    pub fn calls(&self) -> Vec<String> {
        self.with(|i| std::mem::take(&mut i.calls))
    }

    /// Someone sends `ubl` to the company registered as `participant`: the
    /// document's id.
    pub fn receive(&self, participant: &str, ubl: &str) -> String {
        self.with(|i| {
            let company = i
                .companies
                .iter()
                .find(|(_, c)| c["peppol_ids"][0] == participant)
                .map(|(id, _)| id.clone())
                .unwrap();
            i.next += 1;
            let id = format!("doc_in_{}_{}", company, i.next);
            i.documents.insert(
                id.clone(),
                Document {
                    company,
                    inbound: true,
                    state: "RECEIVED".to_owned(),
                    ubl: ubl.to_owned(),
                },
            );
            id
        })
    }

    /// The call about `document`: its body and signature.
    pub fn notice(event: &str, document: &str) -> (String, String) {
        // Already as it is signed: sorted, with Python's spaces.
        let body = format!(r#"{{"data": {{"document_id": "{document}"}}, "type": "{event}"}}"#);
        let mut mac = Hmac::<Sha256>::new_from_slice(SECRET.as_bytes()).unwrap();
        mac.update(body.as_bytes());
        let signature = format!("sha256={}", hex::encode(mac.finalize().into_bytes()));
        (body, signature)
    }

    #[allow(clippy::too_many_lines, reason = "one arm per call")]
    fn respond(&self, request: &HttpRequest) -> Result<HttpResponse, PortError> {
        let lost = || PortError::backend("no answer");
        let path = request.url.strip_prefix(BASE).unwrap_or(&request.url);
        let (path, query) = path.split_once('?').unwrap_or((path, ""));
        let bearer = request
            .headers
            .iter()
            .find(|(name, _)| name == "authorization")
            .and_then(|(_, value)| value.strip_prefix("Bearer "))
            .unwrap_or_default()
            .to_owned();
        let text =
            String::from_utf8_lossy(request.body.as_deref().unwrap_or_default()).into_owned();
        let body: Value = serde_json::from_str(&text).unwrap_or(Value::Null);
        self.with(|i| {
            i.calls.push(format!("{} {path}", request.method));
            if i.down {
                return Err(lost());
            }
            let parts: Vec<&str> = path.trim_matches('/').split('/').collect();
            let company = bearer.strip_prefix("key-").map(str::to_owned);
            let admin = parts.get(1) == Some(&"admin");
            if admin && bearer != RESELLER_KEY || !admin && parts[0] == "api" && company.is_none() {
                return Ok(answer(401, &json!({ "detail": "Unauthorized" })));
            }
            let company = company.unwrap_or_default();
            Ok(match (request.method.as_str(), parts.as_slice()) {
                ("POST", ["api", "admin", "tenants"]) => {
                    i.next += 1;
                    let id = format!("ten_{}_{}", body["name"].as_str().unwrap(), i.next);
                    i.companies.insert(id.clone(), body);
                    answer(200, &json!({ "id": id }))
                }
                ("POST", ["api", "admin", "tenants", id, "api-keys"]) => {
                    answer(200, &json!({ "id": format!("key-{id}") }))
                }
                ("POST", ["api", "admin", "tenants", _, "peppol", "register"]) => {
                    if i.network.insert(body["peppol_id"].as_str().unwrap().to_owned()) {
                        answer(200, &json!({ "success": true }))
                    } else {
                        answer(409, &json!({ "detail": "Already registered" }))
                    }
                }
                ("DELETE", ["api", "admin", "tenants", _, "peppol", "unregister"]) => {
                    i.network.remove(body["peppol_id"].as_str().unwrap());
                    answer(200, &json!({ "success": true }))
                }
                ("DELETE", ["api", "admin", "tenants", id]) => {
                    i.companies.remove(*id);
                    answer(200, &json!({}))
                }
                ("POST", ["api", "webhooks"]) => {
                    answer(200, &json!({ "id": "wh_1", "secret": *SECRET }))
                }
                ("GET", ["api", "validate", "peppol-id"]) => {
                    let id: String = form_urlencoded::parse(query.as_bytes())
                        .find(|(k, _)| k == "peppol_id")
                        .map(|(_, v)| v.into_owned())
                        .unwrap();
                    let known = i.network.contains(&id);
                    answer(
                        200,
                        &json!({
                            "is_valid": known,
                            "business_card": { "name": known.then_some("Ontvanger BV") },
                            "supported_document_types": if known { json!([
                                "urn:oasis:names:specification:ubl:schema:xsd:Invoice-2::Invoice##x",
                                "urn:oasis:names:specification:ubl:schema:xsd:CreditNote-2::CreditNote##x",
                            ]) } else { json!([]) },
                        }),
                    )
                }
                ("POST", ["api", "documents", "ubl"]) => {
                    i.next += 1;
                    let id = format!("doc_out_{company}_{}", i.next);
                    let from = text.find("<?xml").unwrap();
                    let to = text.rfind("\r\n--").unwrap();
                    i.documents.insert(
                        id.clone(),
                        Document {
                            company,
                            inbound: false,
                            state: "DRAFT".to_owned(),
                            ubl: text[from..to].to_owned(),
                        },
                    );
                    answer(200, &json!({ "id": id, "state": "DRAFT" }))
                }
                ("POST", ["api", "documents", id, "send"]) => {
                    let state = i.sent_state.clone();
                    let silent = i.lose_answers;
                    let document = i.documents.get_mut(*id).unwrap();
                    if document.state != "DRAFT" {
                        return Ok(answer(400, &json!({ "detail": "Already sent" })));
                    }
                    document.state = state;
                    if silent {
                        return Err(lost());
                    }
                    answer(200, &json!({ "id": id, "state": document.state }))
                }
                ("GET", ["api", "documents", id]) => match i.documents.get(*id) {
                    Some(d) => answer(200, &json!({ "id": id, "state": d.state })),
                    None => answer(404, &json!({ "detail": "Not found" })),
                },
                ("GET", ["api", "documents", id, "ubl"]) => {
                    answer(200, &json!({ "signed_url": format!("{BASE}/files/{id}") }))
                }
                ("GET", ["files", id]) => {
                    HttpResponse::new(200, i.documents[*id].ubl.clone().into_bytes())
                },
                ("GET", ["api", "inbox"]) => {
                    let items: Vec<Value> = i
                        .documents
                        .iter()
                        .filter(|(_, d)| d.inbound && d.company == company)
                        .map(|(id, _)| json!({ "id": id }))
                        .collect();
                    answer(200, &json!({ "items": items, "has_next_page": false }))
                }
                _ => answer(404, &json!({ "detail": format!("no route {path}") })),
            })
        })
    }
}

impl DynOutboundHttp for FakeAccessPoint {
    fn send(&self, request: HttpRequest) -> BoxFuture<'_, Result<HttpResponse, PortError>> {
        Box::pin(async move { self.respond(&request) })
    }
}
