//! The calls WeldCall makes, with the few fields of each answer it reads.
//! Sections follow the buying flow: coverage, search and reservation, the
//! order and its numbers, the registration (identities, addresses, documents,
//! verification) and emergency calling.

use std::time::{Duration, Instant};

use base64::Engine;
use base64::engine::general_purpose::STANDARD;
use serde_json::{Map, Value, json};
use sha1::{Digest, Sha1};
use url::form_urlencoded::Serializer;

use crate::jsonapi::{Document, Resource};
use crate::{Call, Didww, DidwwError, Problem};

/// How long a country's cities are kept.
const CITIES_TTL: Duration = Duration::from_secs(600);

/// The most pages one listing follows; a listing that long is a mistake.
const MAX_PAGES: usize = 10;

fn query(pairs: &[(&str, &str)]) -> String {
    let mut out = Serializer::new(String::new());
    for (key, value) in pairs {
        out.append_pair(key, value);
    }
    format!("?{}", out.finish())
}

/// An id that goes into a path: DIDWW's are UUIDs, so anything else is a
/// mistake, and never a way to reach another path.
fn path_id(id: &str) -> Result<&str, DidwwError> {
    if !id.is_empty() && id.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'-') {
        Ok(id)
    } else {
        Err(DidwwError::BadResponse(format!("{id:?} is not a DIDWW id")))
    }
}

fn identifier(kind: &str, id: &str) -> Value {
    json!({ "type": kind, "id": id })
}

fn to_one(kind: &str, id: &str) -> Value {
    json!({ "data": identifier(kind, id) })
}

fn to_many(kind: &str, ids: &[String]) -> Value {
    json!({ "data": ids.iter().map(|id| identifier(kind, id)).collect::<Vec<_>>() })
}

fn required_one(document: &Document, what: &str) -> Result<Resource, DidwwError> {
    document
        .one()
        .ok_or_else(|| DidwwError::BadResponse(format!("no {what} in the answer")))
}

// ── coverage ────────────────────────────────────────────────────────────────

/// A country (`countries`).
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Country {
    pub id: String,
    pub iso: String,
    pub name: String,
}

/// A city and the regulatory area it belongs to (`cities`).
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct City {
    pub id: String,
    pub name: String,
    pub area_id: Option<String>,
    pub area_name: Option<String>,
}

/// One offer of a group: what a number costs, VAT excluded (`stock_keeping_units`).
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Sku {
    pub id: String,
    /// DIDWW's setup charge (`nrc`), a decimal string.
    pub setup_price: String,
    /// The monthly charge, a decimal string.
    pub monthly_price: String,
    pub channels_included: i64,
}

/// A block of numbers sharing a country, city, type and prefix (`did_groups`).
#[derive(Debug, Clone, PartialEq)]
pub struct DidGroup {
    pub id: String,
    pub prefix: String,
    pub area_name: String,
    pub number_type: String,
    pub features: Vec<String>,
    pub is_metered: bool,
    pub service_restrictions: Option<String>,
    pub needs_registration: bool,
    /// Specific numbers of the group can be picked (`/available_dids`).
    pub available_dids_enabled: bool,
    pub city_id: Option<String>,
    /// ISO code of the group's country, when the answer included it.
    pub country_iso: Option<String>,
    /// The registration the group's numbers need, when any.
    pub requirement_id: Option<String>,
    pub skus: Vec<Sku>,
}

impl DidGroup {
    fn from_resource(resource: &Resource, document: &Document) -> Self {
        let skus = resource
            .rel_ids("stock_keeping_units")
            .iter()
            .filter_map(|id| document.included("stock_keeping_units", id))
            .map(|sku| Sku {
                id: sku.id.clone(),
                setup_price: sku.string("setup_price").unwrap_or_else(|| "0".to_owned()),
                monthly_price: sku
                    .string("monthly_price")
                    .unwrap_or_else(|| "0".to_owned()),
                channels_included: sku.int("channels_included_count").unwrap_or(0),
            })
            .collect();
        Self {
            id: resource.id.clone(),
            prefix: resource.string("prefix").unwrap_or_default(),
            area_name: resource.string("area_name").unwrap_or_default(),
            number_type: resource.string("number_type").unwrap_or_default(),
            features: resource.strings("features"),
            is_metered: resource.bool("is_metered").unwrap_or(false),
            service_restrictions: resource.string("service_restrictions"),
            needs_registration: resource.meta_bool("needs_registration").unwrap_or(false),
            available_dids_enabled: resource
                .meta_bool("available_dids_enabled")
                .unwrap_or(false),
            city_id: resource.rel_id("city"),
            country_iso: resource
                .rel_id("country")
                .and_then(|id| document.included("countries", &id).cloned())
                .and_then(|country| country.string("iso")),
            requirement_id: resource.rel_id("address_requirement"),
            skus,
        }
    }
}

/// A number that can be bought (`available_dids`).
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct AvailableDid {
    pub id: String,
    /// E.164 without the `+`.
    pub number: String,
    pub did_group_id: Option<String>,
}

/// A number held for a buyer (`did_reservations`).
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Reservation {
    pub id: String,
    /// ISO 8601; DIDWW doesn't say how long a hold lasts, so it is read.
    pub expires_at: Option<String>,
}

// ── orders and numbers ──────────────────────────────────────────────────────

/// Which number an order buys.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Pick {
    /// Any one number of the offer.
    Any,
    /// The number held by a reservation.
    Reservation(String),
    /// A specific available number.
    Available(String),
}

/// An order for one number.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct NewOrder {
    pub sku_id: String,
    pub pick: Pick,
    /// `<workspace id>:<number row id>`: what the callback finds the buyer by.
    pub external_reference_id: String,
    pub callback_url: String,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum OrderStatus {
    Pending,
    Completed,
    Canceled,
    /// A state this client doesn't know.
    Other(String),
}

/// What an order charged for one item, VAT included.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct OrderedItem {
    pub nrc: Option<String>,
    pub mrc: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Order {
    pub id: String,
    pub status: OrderStatus,
    pub reference: Option<String>,
    pub external_reference_id: Option<String>,
    /// The total charged, VAT included.
    pub amount: Option<String>,
    pub items: Vec<OrderedItem>,
}

impl Order {
    fn from_resource(resource: &Resource) -> Self {
        let status = match resource.str("status") {
            Some("pending") => OrderStatus::Pending,
            Some("completed") => OrderStatus::Completed,
            Some("canceled") => OrderStatus::Canceled,
            other => OrderStatus::Other(other.unwrap_or_default().to_owned()),
        };
        let items = resource
            .attributes
            .get("items")
            .and_then(Value::as_array)
            .map(|items| {
                items
                    .iter()
                    .map(|item| {
                        let text = |key: &str| {
                            item.pointer(&format!("/attributes/{key}"))
                                .and_then(Value::as_str)
                                .map(str::to_owned)
                        };
                        OrderedItem {
                            nrc: text("nrc"),
                            mrc: text("mrc"),
                        }
                    })
                    .collect()
            })
            .unwrap_or_default();
        Self {
            id: resource.id.clone(),
            status,
            reference: resource.string("reference"),
            external_reference_id: resource.string("external_reference_id"),
            amount: resource.string("amount"),
            items,
        }
    }
}

/// A number the account holds (`dids`).
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Did {
    pub id: String,
    /// E.164 without the `+`.
    pub number: String,
    pub awaiting_registration: bool,
    pub blocked: bool,
    pub terminated: bool,
    /// The end of the billing period.
    pub expires_at: Option<String>,
    pub trunk_id: Option<String>,
    pub did_group_id: Option<String>,
    /// The channels of its own, included and dedicated: how many calls it
    /// takes at once without a capacity group.
    pub channels: i64,
}

impl Did {
    fn from_resource(resource: &Resource) -> Option<Self> {
        Some(Self {
            id: resource.id.clone(),
            number: resource.string("number")?,
            awaiting_registration: resource.bool("awaiting_registration").unwrap_or(false),
            blocked: resource.bool("blocked").unwrap_or(false),
            terminated: resource.bool("terminated").unwrap_or(false),
            expires_at: resource.string("expires_at"),
            trunk_id: resource.rel_id("voice_in_trunk"),
            did_group_id: resource.rel_id("did_group"),
            channels: resource.int("channels_included_count").unwrap_or(0)
                + resource.int("dedicated_channels_count").unwrap_or(0),
        })
    }
}

// ── registration ────────────────────────────────────────────────────────────

/// A document type: a proof type, or a template of a supporting document.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct NamedType {
    pub id: String,
    pub name: String,
}

/// A form the customer fills in, with the blank to download.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct SupportingDocument {
    pub template_id: String,
    pub name: String,
    pub url: String,
}

/// What registering a number asks for (`address_requirements`).
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Requirement {
    pub id: String,
    pub number_type: String,
    /// `any`, `personal` or `business`.
    pub identity_type: String,
    pub personal_area_level: Option<String>,
    pub business_area_level: Option<String>,
    pub address_area_level: String,
    pub personal_mandatory_fields: Vec<String>,
    pub business_mandatory_fields: Vec<String>,
    pub personal_proof_qty: i64,
    pub business_proof_qty: i64,
    pub address_proof_qty: i64,
    pub personal_proof_types: Vec<NamedType>,
    pub business_proof_types: Vec<NamedType>,
    pub address_proof_types: Vec<NamedType>,
    /// Forms kept with the identity (permanent) …
    pub personal_supporting_document: Option<SupportingDocument>,
    pub business_supporting_document: Option<SupportingDocument>,
    /// … and forms sent with each verification (one-time).
    pub personal_onetime_document: Option<SupportingDocument>,
    pub business_onetime_document: Option<SupportingDocument>,
    pub service_description_required: bool,
    pub restriction_message: Option<String>,
    /// ISO code of the country.
    pub country_code: Option<String>,
}

impl Requirement {
    fn from_document(document: &Document) -> Result<Self, DidwwError> {
        let r = required_one(document, "address requirement")?;
        let types = |name: &str| -> Vec<NamedType> {
            r.rel_ids(name)
                .iter()
                .filter_map(|id| document.included("proof_types", id))
                .map(|t| NamedType {
                    id: t.id.clone(),
                    name: t.string("name").unwrap_or_default(),
                })
                .collect()
        };
        let form = |name: &str| -> Option<SupportingDocument> {
            let id = r.rel_id(name)?;
            let template = document.included("supporting_document_templates", &id)?;
            Some(SupportingDocument {
                template_id: id,
                name: template.string("name").unwrap_or_default(),
                url: template.string("url").unwrap_or_default(),
            })
        };
        Ok(Self {
            id: r.id.clone(),
            number_type: r.string("number_type").unwrap_or_default(),
            identity_type: r
                .string("identity_type")
                .unwrap_or_else(|| "any".to_owned()),
            personal_area_level: r.string("personal_area_level"),
            business_area_level: r.string("business_area_level"),
            address_area_level: r
                .string("address_area_level")
                .unwrap_or_else(|| "world_wide".to_owned()),
            personal_mandatory_fields: r.strings("personal_mandatory_fields"),
            business_mandatory_fields: r.strings("business_mandatory_fields"),
            personal_proof_qty: r.int("personal_proof_qty").unwrap_or(0),
            business_proof_qty: r.int("business_proof_qty").unwrap_or(0),
            address_proof_qty: r.int("address_proof_qty").unwrap_or(0),
            personal_proof_types: types("personal_proof_types"),
            business_proof_types: types("business_proof_types"),
            address_proof_types: types("address_proof_types"),
            personal_supporting_document: form("personal_permanent_document"),
            business_supporting_document: form("business_permanent_document"),
            personal_onetime_document: form("personal_onetime_document"),
            business_onetime_document: form("business_onetime_document"),
            service_description_required: r.bool("service_description_required").unwrap_or(false),
            restriction_message: r.string("restriction_message"),
            country_code: r
                .rel_id("country")
                .and_then(|id| document.included("countries", &id).cloned())
                .and_then(|country| country.string("iso")),
        })
    }
}

/// The result of DIDWW's dry run of a registration.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Validation {
    Ok,
    Problems(Vec<Problem>),
}

/// An identity as sent to DIDWW, and as read from it. Every field is
/// optional so a change sends only what changed.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct IdentityInput {
    /// `personal` or `business`; DIDWW can't change it afterwards.
    pub identity_type: Option<String>,
    pub first_name: Option<String>,
    pub last_name: Option<String>,
    /// Digits only.
    pub phone_number: Option<String>,
    pub contact_email: Option<String>,
    pub company_name: Option<String>,
    pub company_website: Option<String>,
    pub company_reg_number: Option<String>,
    pub vat_id: Option<String>,
    pub id_number: Option<String>,
    pub personal_tax_id: Option<String>,
    /// `YYYY-MM-DD`.
    pub birth_date: Option<String>,
    pub description: Option<String>,
    pub external_reference_id: Option<String>,
    /// DIDWW's id of the country.
    pub country_id: Option<String>,
    pub birth_country_id: Option<String>,
}

impl IdentityInput {
    fn attributes(&self) -> Value {
        let mut out = Map::new();
        for (key, value) in [
            ("identity_type", &self.identity_type),
            ("first_name", &self.first_name),
            ("last_name", &self.last_name),
            ("phone_number", &self.phone_number),
            ("contact_email", &self.contact_email),
            ("company_name", &self.company_name),
            ("company_website", &self.company_website),
            ("company_reg_number", &self.company_reg_number),
            ("vat_id", &self.vat_id),
            ("id_number", &self.id_number),
            ("personal_tax_id", &self.personal_tax_id),
            ("birth_date", &self.birth_date),
            ("description", &self.description),
            ("external_reference_id", &self.external_reference_id),
        ] {
            if let Some(value) = value {
                out.insert(key.to_owned(), json!(value));
            }
        }
        Value::Object(out)
    }

    fn relationships(&self) -> Value {
        let mut out = Map::new();
        if let Some(id) = &self.country_id {
            out.insert("country".to_owned(), to_one("countries", id));
        }
        if let Some(id) = &self.birth_country_id {
            out.insert("birth_country".to_owned(), to_one("countries", id));
        }
        Value::Object(out)
    }
}

/// An identity as DIDWW holds it.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct Identity {
    pub id: String,
    pub data: IdentityInput,
    /// ISO code of its country, when it has one.
    pub country_code: Option<String>,
    pub birth_country_code: Option<String>,
}

impl Identity {
    fn from_document(document: &Document) -> Result<Self, DidwwError> {
        let r = required_one(document, "identity")?;
        let iso = |name: &str| {
            r.rel_id(name).and_then(|id| {
                document
                    .included("countries", &id)
                    .and_then(|c| c.string("iso"))
            })
        };
        Ok(Self {
            id: r.id.clone(),
            data: IdentityInput {
                identity_type: r.string("identity_type"),
                first_name: r.string("first_name"),
                last_name: r.string("last_name"),
                phone_number: r.string("phone_number"),
                contact_email: r.string("contact_email"),
                company_name: r.string("company_name"),
                company_website: r.string("company_website"),
                company_reg_number: r.string("company_reg_number"),
                vat_id: r.string("vat_id"),
                id_number: r.string("id_number"),
                personal_tax_id: r.string("personal_tax_id"),
                birth_date: r.string("birth_date"),
                description: r.string("description"),
                external_reference_id: r.string("external_reference_id"),
                country_id: r.rel_id("country"),
                birth_country_id: r.rel_id("birth_country"),
            },
            country_code: iso("country"),
            birth_country_code: iso("birth_country"),
        })
    }
}

/// An address to register. DIDWW fixes the identity and country at creation.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct NewAddress {
    pub identity_id: String,
    pub country_id: String,
    pub address: String,
    pub city_name: String,
    pub postal_code: String,
    pub external_reference_id: Option<String>,
}

/// An address as DIDWW holds it.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Address {
    pub id: String,
    pub identity_id: Option<String>,
    pub country_id: Option<String>,
    pub address: String,
    pub city_name: String,
    pub postal_code: String,
    /// The city and regulatory area DIDWW matched the address to.
    pub city_id: Option<String>,
    pub area_id: Option<String>,
}

/// The public key of DIDWW's two, in its order.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct PublicKey {
    pub id: String,
    /// PEM.
    pub key: String,
}

/// A staged, encrypted file; DIDWW deletes it after 24 hours.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct EncryptedFile {
    pub id: String,
}

/// What the key fingerprint is for: both keys, joined by `:::`, each the
/// lower-case hex SHA-1 of the key's DER.
pub fn fingerprint(pems: &[String]) -> Result<String, DidwwError> {
    if pems.len() != 2 {
        return Err(DidwwError::BadResponse(format!(
            "{} public keys, expected 2",
            pems.len()
        )));
    }
    let mut parts = Vec::with_capacity(2);
    for pem in pems {
        let body: String = pem
            .lines()
            .map(str::trim)
            .filter(|line| !line.is_empty() && !line.starts_with("-----"))
            .collect();
        let der = STANDARD
            .decode(body)
            .map_err(|error| DidwwError::BadResponse(format!("a public key: {error}")))?;
        parts.push(hex::encode(Sha1::digest(der)));
    }
    Ok(parts.join(":::"))
}

/// What a verification needs.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct NewVerification {
    pub address_id: String,
    pub did_ids: Vec<String>,
    /// Staged files of the one-time forms.
    pub onetime_file_ids: Vec<String>,
    pub service_description: Option<String>,
    pub external_reference_id: String,
    pub callback_url: String,
}

/// DIDWW's review of a registration (`address_verifications`).
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Verification {
    pub id: String,
    /// `pending`, `approved` or `rejected`.
    pub status: String,
    pub reject_reasons: Vec<String>,
    pub reject_comment: Option<String>,
    pub external_reference_id: Option<String>,
}

impl Verification {
    fn from_document(document: &Document, what: &str) -> Result<Self, DidwwError> {
        let r = required_one(document, what)?;
        Ok(Self {
            id: r.id.clone(),
            status: r.string("status").unwrap_or_else(|| "pending".to_owned()),
            reject_reasons: r.strings("reject_reasons"),
            reject_comment: r.string("reject_comment"),
            external_reference_id: r.string("external_reference_id"),
        })
    }
}

// ── emergency calling ───────────────────────────────────────────────────────

/// What emergency calling asks of a country and number type.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct EmergencyRequirement {
    pub id: String,
    /// Null at DIDWW means the account has no rate for it.
    pub monthly_price: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct NewEmergencyVerification {
    pub address_id: String,
    pub did_ids: Vec<String>,
    pub external_reference_id: String,
    pub callback_url: String,
}

/// DIDWW's review of an emergency registration (`emergency_verifications`).
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct EmergencyVerification {
    pub verification: Verification,
    /// The emergency calling service the numbers are on, once there is one.
    pub service_id: Option<String>,
}

impl EmergencyVerification {
    fn from_document(document: &Document) -> Result<Self, DidwwError> {
        let r = required_one(document, "emergency verification")?;
        Ok(Self {
            verification: Verification::from_document(document, "emergency verification")?,
            service_id: r.rel_id("emergency_calling_service"),
        })
    }
}

// ── the calls ───────────────────────────────────────────────────────────────

impl Didww {
    async fn get_one(&self, path: String) -> Result<Document, DidwwError> {
        self.send(Call::get(path)).await
    }

    /// Every page of a listing, following `links.next`.
    async fn get_pages(&self, first: String) -> Result<Vec<Document>, DidwwError> {
        let mut pages = Vec::new();
        let mut next = Some(first);
        while let Some(path) = next.take() {
            if pages.len() >= MAX_PAGES {
                break;
            }
            let page = self.get_one(path).await?;
            next = page.next_path(&self.settings().api_url);
            pages.push(page);
        }
        Ok(pages)
    }

    async fn post(
        &self,
        path: &str,
        kind: &str,
        attributes: Value,
        relationships: Value,
    ) -> Result<Document, DidwwError> {
        let mut data = json!({ "type": kind });
        if attributes.as_object().is_some_and(|a| !a.is_empty()) {
            data["attributes"] = attributes;
        }
        if relationships.as_object().is_some_and(|r| !r.is_empty()) {
            data["relationships"] = relationships;
        }
        self.send(Call::json("POST", path, &json!({ "data": data })))
            .await
    }

    // coverage

    /// A country by its ISO code, remembered.
    pub async fn country(&self, iso: &str) -> Result<Option<Country>, DidwwError> {
        let iso = iso.trim().to_ascii_uppercase();
        if iso.len() != 2 || !iso.bytes().all(|b| b.is_ascii_uppercase()) {
            return Ok(None);
        }
        let (_, countries) = self.caches();
        if let Some(id) = countries.lock().await.get(&iso) {
            return Ok(Some(Country {
                id: id.clone(),
                iso: iso.clone(),
                name: String::new(),
            }));
        }
        let document = self
            .get_one(format!("/countries{}", query(&[("filter[iso]", &iso)])))
            .await?;
        let found = document.many().into_iter().next().map(|c| Country {
            id: c.id.clone(),
            iso: c.string("iso").unwrap_or_else(|| iso.clone()),
            name: c.string("name").unwrap_or_default(),
        });
        if let Some(country) = &found {
            countries.lock().await.insert(iso, country.id.clone());
        }
        Ok(found)
    }

    /// The cities of a country where numbers can be bought, with their
    /// regulatory areas. DIDWW can't filter by the start of a name, so the
    /// list is kept for ten minutes and the caller narrows it.
    pub async fn cities(&self, country_id: &str) -> Result<std::sync::Arc<Vec<City>>, DidwwError> {
        let country_id = path_id(country_id)?;
        let (cities, _) = self.caches();
        if let Some((at, list)) = cities.lock().await.get(country_id)
            && at.elapsed() < CITIES_TTL
        {
            return Ok(std::sync::Arc::clone(list));
        }
        let first = format!(
            "/cities{}",
            query(&[
                ("filter[country.id]", country_id),
                ("filter[is_available]", "true"),
                ("include", "area"),
                ("sort", "name"),
                ("page[size]", "1000"),
            ])
        );
        let mut list = Vec::new();
        for page in self.get_pages(first).await? {
            for city in page.many() {
                let area_id = city.rel_id("area");
                let area_name = area_id
                    .as_deref()
                    .and_then(|id| page.included("areas", id))
                    .and_then(|area| area.string("name"));
                if let Some(name) = city.string("name") {
                    list.push(City {
                        id: city.id.clone(),
                        name,
                        area_id,
                        area_name,
                    });
                }
            }
        }
        let list = std::sync::Arc::new(list);
        cities.lock().await.insert(
            country_id.to_owned(),
            (Instant::now(), std::sync::Arc::clone(&list)),
        );
        Ok(list)
    }

    /// The groups of numbers for sale with voice, with their prices and the
    /// registration they need.
    pub async fn did_groups(
        &self,
        country_id: &str,
        number_type: &str,
        city_id: Option<&str>,
    ) -> Result<Vec<DidGroup>, DidwwError> {
        let mut pairs = vec![
            ("filter[country.id]", path_id(country_id)?),
            ("filter[number_type]", number_type),
            ("filter[features]", "voice_in"),
            ("filter[is_available]", "true"),
            ("filter[is_demo]", "false"),
            ("include", "stock_keeping_units,address_requirement"),
            ("page[size]", "100"),
        ];
        if let Some(city) = city_id {
            pairs.push(("filter[city.id]", path_id(city)?));
        }
        let mut groups = Vec::new();
        for page in self
            .get_pages(format!("/did_groups{}", query(&pairs)))
            .await?
        {
            groups.extend(
                page.many()
                    .iter()
                    .map(|group| DidGroup::from_resource(group, &page)),
            );
        }
        Ok(groups)
    }

    /// One group, as the buyer's order names it: its registration and offers
    /// are read from DIDWW, not from what the browser sent.
    pub async fn did_group(&self, id: &str) -> Result<DidGroup, DidwwError> {
        let document = self
            .get_one(format!(
                "/did_groups/{}{}",
                path_id(id)?,
                query(&[("include", "stock_keeping_units,address_requirement,country")])
            ))
            .await?;
        let group = required_one(&document, "number group")?;
        Ok(DidGroup::from_resource(&group, &document))
    }

    /// Specific numbers of the groups. A 403 means the account can't pick
    /// numbers (DIDWW enables that per account).
    pub async fn available_dids(
        &self,
        group_ids: &[String],
    ) -> Result<Vec<AvailableDid>, DidwwError> {
        if group_ids.is_empty() {
            return Ok(Vec::new());
        }
        for id in group_ids {
            path_id(id)?;
        }
        let groups = group_ids.join(",");
        let document = self
            .get_one(format!(
                "/available_dids{}",
                query(&[("filter[did_group.id]", &groups), ("include", "did_group")])
            ))
            .await?;
        Ok(document
            .many()
            .iter()
            .filter_map(|did| {
                Some(AvailableDid {
                    id: did.id.clone(),
                    number: did.string("number")?,
                    did_group_id: did.rel_id("did_group"),
                })
            })
            .collect())
    }

    /// Holds an available number for the buyer.
    pub async fn reserve(
        &self,
        available_did_id: &str,
        description: &str,
    ) -> Result<Reservation, DidwwError> {
        let document = self
            .post(
                "/did_reservations",
                "did_reservations",
                json!({ "description": description }),
                json!({ "available_did": to_one("available_dids", path_id(available_did_id)?) }),
            )
            .await?;
        let r = required_one(&document, "reservation")?;
        Ok(Reservation {
            id: r.id.clone(),
            expires_at: r.string("expires_at"),
        })
    }

    // orders and numbers

    /// Orders one number. `allow_back_ordering` is off: a number out of stock
    /// is refused instead of left pending for who knows how long.
    pub async fn order(&self, order: &NewOrder) -> Result<Order, DidwwError> {
        let mut item = json!({ "sku_id": path_id(&order.sku_id)? });
        match &order.pick {
            Pick::Any => item["qty"] = json!(1),
            Pick::Reservation(id) => item["did_reservation_id"] = json!(path_id(id)?),
            Pick::Available(id) => item["available_did_id"] = json!(path_id(id)?),
        }
        let document = self
            .post(
                "/orders",
                "orders",
                json!({
                    "allow_back_ordering": false,
                    "external_reference_id": order.external_reference_id,
                    "callback_url": order.callback_url,
                    "callback_method": "post",
                    "items": [{ "type": "did_order_items", "attributes": item }],
                }),
                Value::Null,
            )
            .await?;
        Ok(Order::from_resource(&required_one(&document, "order")?))
    }

    pub async fn get_order(&self, id: &str) -> Result<Order, DidwwError> {
        let document = self.get_one(format!("/orders/{}", path_id(id)?)).await?;
        Ok(Order::from_resource(&required_one(&document, "order")?))
    }

    /// The numbers an order bought.
    pub async fn dids_of_order(&self, order_id: &str) -> Result<Vec<Did>, DidwwError> {
        let document = self
            .get_one(format!(
                "/dids{}",
                query(&[
                    ("filter[order.id]", path_id(order_id)?),
                    ("include", "voice_in_trunk,did_group"),
                ])
            ))
            .await?;
        Ok(document
            .many()
            .iter()
            .filter_map(Did::from_resource)
            .collect())
    }

    pub async fn did(&self, id: &str) -> Result<Did, DidwwError> {
        let document = self
            .get_one(format!(
                "/dids/{}{}",
                path_id(id)?,
                query(&[("include", "voice_in_trunk,did_group")])
            ))
            .await?;
        let r = required_one(&document, "number")?;
        Did::from_resource(&r)
            .ok_or_else(|| DidwwError::BadResponse("a number without digits".to_owned()))
    }

    /// Routes the number's calls to an inbound trunk.
    pub async fn route_did_to_trunk(&self, did_id: &str, trunk_id: &str) -> Result<(), DidwwError> {
        let did_id = path_id(did_id)?;
        let body = json!({ "data": {
            "id": did_id,
            "type": "dids",
            "relationships": { "voice_in_trunk": to_one("voice_in_trunks", path_id(trunk_id)?) },
        } });
        self.send(Call::json("PATCH", &format!("/dids/{did_id}"), &body))
            .await
            .map(|_| ())
    }

    /// Lets the number use a capacity group's channels, after its own.
    pub async fn add_did_to_capacity_group(
        &self,
        did_id: &str,
        group_id: &str,
    ) -> Result<(), DidwwError> {
        let did_id = path_id(did_id)?;
        let group = to_one("shared_capacity_groups", path_id(group_id)?);
        let body = json!({ "data": {
            "id": did_id,
            "type": "dids",
            "relationships": { "shared_capacity_group": group },
        } });
        self.send(Call::json("PATCH", &format!("/dids/{did_id}"), &body))
            .await
            .map(|_| ())
    }

    /// Cancels the number: it leaves service at the end of the billing period.
    pub async fn terminate_did(&self, did_id: &str) -> Result<(), DidwwError> {
        let did_id = path_id(did_id)?;
        let body = json!({ "data": {
            "id": did_id,
            "type": "dids",
            "attributes": { "terminated": true },
        } });
        self.send(Call::json("PATCH", &format!("/dids/{did_id}"), &body))
            .await
            .map(|_| ())
    }

    // registration

    /// What registering a group's numbers asks for.
    pub async fn requirement(&self, id: &str) -> Result<Requirement, DidwwError> {
        let document = self
            .get_one(format!(
                "/address_requirements/{}{}",
                path_id(id)?,
                query(&[(
                    "include",
                    "country,personal_permanent_document,business_permanent_document,personal_onetime_document,business_onetime_document,personal_proof_types,business_proof_types,address_proof_types",
                )])
            ))
            .await?;
        Requirement::from_document(&document)
    }

    /// DIDWW's dry run: whether the identity and address satisfy the
    /// requirement. A 422 is the answer "not yet" with what is missing.
    pub async fn validate(
        &self,
        requirement_id: &str,
        identity_id: Option<&str>,
        address_id: Option<&str>,
    ) -> Result<Validation, DidwwError> {
        let mut relationships = Map::new();
        relationships.insert(
            "address_requirement".to_owned(),
            to_one("address_requirements", path_id(requirement_id)?),
        );
        if let Some(id) = identity_id {
            relationships.insert("identity".to_owned(), to_one("identities", path_id(id)?));
        }
        if let Some(id) = address_id {
            relationships.insert("address".to_owned(), to_one("addresses", path_id(id)?));
        }
        match self
            .post(
                "/address_requirement_validations",
                "address_requirement_validations",
                Value::Null,
                Value::Object(relationships),
            )
            .await
        {
            Ok(_) => Ok(Validation::Ok),
            Err(error) if error.is_status(422) => Ok(Validation::Problems(error.problems())),
            Err(error) => Err(error),
        }
    }

    pub async fn create_identity(&self, input: &IdentityInput) -> Result<Identity, DidwwError> {
        let document = self
            .post(
                "/identities",
                "identities",
                input.attributes(),
                input.relationships(),
            )
            .await?;
        self.identity(&required_one(&document, "identity")?.id)
            .await
    }

    pub async fn identity(&self, id: &str) -> Result<Identity, DidwwError> {
        let document = self
            .get_one(format!(
                "/identities/{}{}",
                path_id(id)?,
                query(&[("include", "country,birth_country")])
            ))
            .await?;
        Identity::from_document(&document)
    }

    /// Changes the fields set in `input` (the identity's type stays).
    pub async fn update_identity(
        &self,
        id: &str,
        input: &IdentityInput,
    ) -> Result<Identity, DidwwError> {
        let id = path_id(id)?;
        let mut attributes = input.attributes();
        if let Some(map) = attributes.as_object_mut() {
            map.remove("identity_type");
        }
        let mut data = json!({ "id": id, "type": "identities", "attributes": attributes });
        let relationships = input.relationships();
        if relationships.as_object().is_some_and(|r| !r.is_empty()) {
            data["relationships"] = relationships;
        }
        self.send(Call::json(
            "PATCH",
            &format!("/identities/{id}"),
            &json!({ "data": data }),
        ))
        .await?;
        self.identity(id).await
    }

    pub async fn delete_identity(&self, id: &str) -> Result<(), DidwwError> {
        self.send(Call::delete(format!("/identities/{}", path_id(id)?)))
            .await
            .map(|_| ())
    }

    pub async fn create_address(&self, new: &NewAddress) -> Result<Address, DidwwError> {
        let mut attributes = json!({
            "address": new.address,
            "city_name": new.city_name,
            "postal_code": new.postal_code,
        });
        if let Some(reference) = &new.external_reference_id {
            attributes["external_reference_id"] = json!(reference);
        }
        let document = self
            .post(
                "/addresses",
                "addresses",
                attributes,
                json!({
                    "identity": to_one("identities", path_id(&new.identity_id)?),
                    "country": to_one("countries", path_id(&new.country_id)?),
                }),
            )
            .await?;
        self.address(&required_one(&document, "address")?.id).await
    }

    pub async fn address(&self, id: &str) -> Result<Address, DidwwError> {
        let document = self
            .get_one(format!(
                "/addresses/{}{}",
                path_id(id)?,
                query(&[("include", "identity,country,area,city")])
            ))
            .await?;
        let r = required_one(&document, "address")?;
        Ok(Address {
            id: r.id.clone(),
            identity_id: r.rel_id("identity"),
            country_id: r.rel_id("country"),
            address: r.string("address").unwrap_or_default(),
            city_name: r.string("city_name").unwrap_or_default(),
            postal_code: r.string("postal_code").unwrap_or_default(),
            city_id: r.rel_id("city"),
            area_id: r.rel_id("area"),
        })
    }

    /// Changes an address's street, city name and postal code; its identity
    /// and country stay.
    pub async fn update_address(
        &self,
        id: &str,
        address: Option<&str>,
        city_name: Option<&str>,
        postal_code: Option<&str>,
    ) -> Result<Address, DidwwError> {
        let id = path_id(id)?;
        let mut attributes = Map::new();
        for (key, value) in [
            ("address", address),
            ("city_name", city_name),
            ("postal_code", postal_code),
        ] {
            if let Some(value) = value {
                attributes.insert(key.to_owned(), json!(value));
            }
        }
        self.send(Call::json(
            "PATCH",
            &format!("/addresses/{id}"),
            &json!({ "data": { "id": id, "type": "addresses", "attributes": attributes } }),
        ))
        .await?;
        self.address(id).await
    }

    pub async fn delete_address(&self, id: &str) -> Result<(), DidwwError> {
        self.send(Call::delete(format!("/addresses/{}", path_id(id)?)))
            .await
            .map(|_| ())
    }

    /// DIDWW's two public keys, in its order. Needs no token.
    pub async fn public_keys(&self) -> Result<Vec<PublicKey>, DidwwError> {
        let document = self
            .send(Call::get("/public_keys".to_owned()).without_token())
            .await?;
        Ok(document
            .many()
            .iter()
            .filter_map(|key| {
                Some(PublicKey {
                    id: key.id.clone(),
                    key: key.string("key")?,
                })
            })
            .collect())
    }

    /// Stages an encrypted file (the browser's `.enc` bytes) for a proof, a
    /// permanent document or a verification. DIDWW checks the fingerprint
    /// against its current keys (422 when they were rotated).
    pub async fn upload_encrypted_file(
        &self,
        file_name: &str,
        bytes: &[u8],
        fingerprint: &str,
    ) -> Result<EncryptedFile, DidwwError> {
        let mut random = [0_u8; 12];
        getrandom::fill(&mut random)
            .map_err(|error| DidwwError::BadResponse(format!("no random source: {error}")))?;
        let boundary = format!("weldsuite-{}", hex::encode(random));
        let safe: String = file_name
            .chars()
            .map(|c| {
                if c.is_ascii_alphanumeric() || c == '.' || c == '-' {
                    c
                } else {
                    '_'
                }
            })
            .collect();
        let safe = if std::path::Path::new(&safe)
            .extension()
            .is_some_and(|ext| ext.eq_ignore_ascii_case("enc"))
        {
            safe
        } else {
            format!("{safe}.enc")
        };
        let mut body = Vec::with_capacity(bytes.len() + 512);
        body.extend_from_slice(
            format!(
                "--{boundary}\r\nContent-Disposition: form-data; name=\"encrypted_files[file]\"; filename=\"{safe}\"\r\nContent-Type: application/octet-stream\r\n\r\n"
            )
            .as_bytes(),
        );
        body.extend_from_slice(bytes);
        body.extend_from_slice(
            format!(
                "\r\n--{boundary}\r\nContent-Disposition: form-data; name=\"encrypted_files[encryption_fingerprint]\"\r\n\r\n{fingerprint}\r\n--{boundary}--\r\n"
            )
            .as_bytes(),
        );
        let document = self
            .send(Call::multipart("/encrypted_files", &boundary, body))
            .await?;
        Ok(EncryptedFile {
            id: required_one(&document, "encrypted file")?.id,
        })
    }

    /// A proof of identity or address from a staged file. Returns its id and
    /// when DIDWW stops accepting it.
    pub async fn create_proof(
        &self,
        proof_type_id: &str,
        entity: ProofEntity<'_>,
        file_id: &str,
    ) -> Result<(String, Option<String>), DidwwError> {
        let (kind, id) = match entity {
            ProofEntity::Identity(id) => ("identities", id),
            ProofEntity::Address(id) => ("addresses", id),
        };
        let document = self
            .post(
                "/proofs",
                "proofs",
                Value::Null,
                json!({
                    "proof_type": to_one("proof_types", path_id(proof_type_id)?),
                    "entity": to_one(kind, path_id(id)?),
                    "files": to_many("encrypted_files", &[path_id(file_id)?.to_owned()]),
                }),
            )
            .await?;
        let r = required_one(&document, "proof")?;
        Ok((r.id.clone(), r.string("expires_at")))
    }

    pub async fn delete_proof(&self, id: &str) -> Result<(), DidwwError> {
        self.send(Call::delete(format!("/proofs/{}", path_id(id)?)))
            .await
            .map(|_| ())
    }

    /// A form kept with the identity (a permanent supporting document).
    pub async fn create_permanent_supporting_document(
        &self,
        template_id: &str,
        identity_id: &str,
        file_id: &str,
    ) -> Result<String, DidwwError> {
        let document = self
            .post(
                "/permanent_supporting_documents",
                "permanent_supporting_documents",
                Value::Null,
                json!({
                    "template": to_one("supporting_document_templates", path_id(template_id)?),
                    "identity": to_one("identities", path_id(identity_id)?),
                    "files": to_many("encrypted_files", &[path_id(file_id)?.to_owned()]),
                }),
            )
            .await?;
        Ok(required_one(&document, "supporting document")?.id)
    }

    pub async fn delete_permanent_supporting_document(&self, id: &str) -> Result<(), DidwwError> {
        self.send(Call::delete(format!(
            "/permanent_supporting_documents/{}",
            path_id(id)?
        )))
        .await
        .map(|_| ())
    }

    /// Submits the registration for DIDWW's review.
    pub async fn create_address_verification(
        &self,
        new: &NewVerification,
    ) -> Result<Verification, DidwwError> {
        let mut attributes = json!({
            "callback_url": new.callback_url,
            "callback_method": "post",
            "external_reference_id": new.external_reference_id,
        });
        if let Some(description) = &new.service_description {
            attributes["service_description"] = json!(description);
        }
        let mut relationships = Map::new();
        relationships.insert(
            "address".to_owned(),
            to_one("addresses", path_id(&new.address_id)?),
        );
        for id in &new.did_ids {
            path_id(id)?;
        }
        relationships.insert("dids".to_owned(), to_many("dids", &new.did_ids));
        if !new.onetime_file_ids.is_empty() {
            for id in &new.onetime_file_ids {
                path_id(id)?;
            }
            relationships.insert(
                "onetime_files".to_owned(),
                to_many("encrypted_files", &new.onetime_file_ids),
            );
        }
        let document = self
            .post(
                "/address_verifications",
                "address_verifications",
                attributes,
                Value::Object(relationships),
            )
            .await?;
        Verification::from_document(&document, "verification")
    }

    pub async fn address_verification(&self, id: &str) -> Result<Verification, DidwwError> {
        let document = self
            .get_one(format!("/address_verifications/{}", path_id(id)?))
            .await?;
        Verification::from_document(&document, "verification")
    }

    // emergency calling

    /// What emergency calling asks for a country and number type. Empty when
    /// DIDWW has none for the account.
    pub async fn emergency_requirements(
        &self,
        country_id: &str,
        number_type: &str,
    ) -> Result<Vec<EmergencyRequirement>, DidwwError> {
        let document = self
            .get_one(format!(
                "/emergency_requirements{}",
                query(&[
                    ("filter[country.id]", path_id(country_id)?),
                    ("filter[number_type]", number_type),
                ])
            ))
            .await?;
        Ok(document
            .many()
            .iter()
            .map(|r| EmergencyRequirement {
                id: r.id.clone(),
                monthly_price: r.meta_str("monthly_price"),
            })
            .collect())
    }

    /// Registers numbers for emergency calling at an address.
    pub async fn create_emergency_verification(
        &self,
        new: &NewEmergencyVerification,
    ) -> Result<EmergencyVerification, DidwwError> {
        for id in &new.did_ids {
            path_id(id)?;
        }
        let document = self
            .post(
                "/emergency_verifications",
                "emergency_verifications",
                json!({
                    "callback_url": new.callback_url,
                    "callback_method": "post",
                    "external_reference_id": new.external_reference_id,
                }),
                json!({
                    "address": to_one("addresses", path_id(&new.address_id)?),
                    "dids": to_many("dids", &new.did_ids),
                }),
            )
            .await?;
        EmergencyVerification::from_document(&document)
    }

    pub async fn emergency_verification(
        &self,
        id: &str,
    ) -> Result<EmergencyVerification, DidwwError> {
        let document = self
            .get_one(format!(
                "/emergency_verifications/{}{}",
                path_id(id)?,
                query(&[("include", "emergency_calling_service")])
            ))
            .await?;
        EmergencyVerification::from_document(&document)
    }
}

/// What a proof is about.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum ProofEntity<'a> {
    Identity(&'a str),
    Address(&'a str),
}
