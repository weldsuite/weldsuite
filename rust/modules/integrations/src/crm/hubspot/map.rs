//! `HubSpot`'s properties as `WeldCRM`'s fields. An empty property is left
//! out, and text longer than its column is cut.

use std::collections::HashMap;

use serde_json::{Map, Value, json};

pub(super) const COMPANY_PROPERTIES: &[&str] = &[
    "name",
    "domain",
    "website",
    "phone",
    "industry",
    "description",
    "numberofemployees",
    "address",
    "address2",
    "city",
    "state",
    "zip",
    "country",
    "hs_country_code",
];
pub(super) const CONTACT_PROPERTIES: &[&str] = &[
    "firstname",
    "lastname",
    "email",
    "phone",
    "mobilephone",
    "jobtitle",
    "address",
    "city",
    "state",
    "zip",
    "country",
    "hs_country_code",
];
pub(super) const DEAL_PROPERTIES: &[&str] = &[
    "dealname",
    "amount",
    "deal_currency_code",
    "description",
    "closedate",
    "pipeline",
    "dealstage",
];

/// The first `max` characters.
pub(super) fn cut(text: &str, max: usize) -> String {
    text.chars().take(max).collect()
}

/// An id, which `HubSpot` gives as text or as a number.
pub(super) fn id_text(id: &Value) -> Option<String> {
    match id {
        Value::String(id) if !id.is_empty() => Some(id.clone()),
        Value::Number(id) => Some(id.to_string()),
        _ => None,
    }
}

fn text<'a>(properties: &'a Map<String, Value>, key: &str) -> Option<&'a str> {
    properties
        .get(key)
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|text| !text.is_empty())
}

/// Copies properties to fields: `(property, field, the column's width)`.
fn copy(properties: &Map<String, Value>, fields: &[(&str, &str, usize)]) -> Map<String, Value> {
    fields
        .iter()
        .filter_map(|(from, to, max)| {
            let value = text(properties, from)?;
            Some(((*to).to_owned(), json!(cut(value, *max))))
        })
        .collect()
}

/// The address, when there is any of it.
fn address(properties: &Map<String, Value>) -> Option<Value> {
    let mut address = copy(
        properties,
        &[
            ("address", "line1", 255),
            ("address", "street", 255),
            ("address2", "line2", 255),
            ("zip", "postalCode", 50),
            ("city", "city", 255),
            ("state", "state", 255),
        ],
    );
    if let Some(country) =
        text(properties, "hs_country_code").or_else(|| text(properties, "country"))
    {
        address.insert("country".to_owned(), json!(country));
    }
    (!address.is_empty()).then_some(Value::Object(address))
}

/// `COMPUTER_SOFTWARE` as `Computer software`; an industry of the company's
/// own stays as it is.
fn industry(value: &str) -> String {
    if value.chars().any(|c| c.is_ascii_lowercase()) {
        return value.to_owned();
    }
    let words = value.replace('_', " ").to_lowercase();
    let mut chars = words.chars();
    chars
        .next()
        .map(|first| first.to_uppercase().chain(chars).collect())
        .unwrap_or_default()
}

pub(super) fn company(properties: &Map<String, Value>) -> Map<String, Value> {
    let mut out = copy(
        properties,
        &[
            ("name", "name", 255),
            ("phone", "phone", 50),
            ("description", "description", usize::MAX),
            ("numberofemployees", "employeeCount", 50),
        ],
    );
    if !out.contains_key("name")
        && let Some(domain) = text(properties, "domain")
    {
        out.insert("name".to_owned(), json!(cut(domain, 255)));
    }
    if let Some(site) = text(properties, "website").or_else(|| text(properties, "domain")) {
        let site = if site.contains("://") {
            site.to_owned()
        } else {
            format!("https://{site}")
        };
        out.insert("website".to_owned(), json!(cut(&site, 500)));
    }
    if let Some(value) = text(properties, "industry") {
        out.insert("industry".to_owned(), json!(cut(&industry(value), 100)));
    }
    if let Some(address) = address(properties) {
        out.insert("primaryAddress".to_owned(), address);
    }
    out
}

pub(super) fn contact(properties: &Map<String, Value>) -> Map<String, Value> {
    let mut out = copy(
        properties,
        &[
            ("firstname", "firstName", 100),
            ("lastname", "lastName", 100),
            ("email", "email", 255),
            ("phone", "directPhone", 50),
            ("mobilephone", "mobilePhone", 50),
            ("jobtitle", "title", 100),
        ],
    );
    if let Some(address) = address(properties) {
        out.insert("primaryAddress".to_owned(), address);
    }
    out
}

/// A deal without its stage, company and contact.
pub(super) fn deal(properties: &Map<String, Value>) -> Map<String, Value> {
    let mut out = copy(
        properties,
        &[
            ("dealname", "name", 255),
            ("description", "description", usize::MAX),
            ("closedate", "closeDate", 50),
        ],
    );
    if let Some(amount) =
        text(properties, "amount").filter(|a| a.parse::<f64>().is_ok_and(f64::is_finite))
    {
        out.insert("amount".to_owned(), json!(amount));
    }
    if let Some(currency) = text(properties, "deal_currency_code").filter(|c| c.len() == 3) {
        out.insert("currency".to_owned(), json!(currency.to_uppercase()));
    }
    out
}

/// A deal's stage among all pipelines. A stage's id is its own only within
/// its pipeline.
pub(super) fn stage_key(properties: &Map<String, Value>) -> Option<String> {
    let stage = text(properties, "dealstage")?;
    let pipeline = text(properties, "pipeline").unwrap_or("default");
    Some(format!("{pipeline}:{stage}"))
}

/// A stage here.
pub(super) struct Stage {
    pub id: String,
    pub pipeline_id: String,
    pub won: bool,
    pub lost: bool,
}

impl Stage {
    /// The status of a deal that ended on it.
    pub(super) fn closed_as(&self) -> Option<&'static str> {
        if self.won {
            Some("won")
        } else if self.lost {
            Some("lost")
        } else {
            None
        }
    }
}

/// A pipeline as `HubSpot` has it.
pub(super) struct Pipeline {
    pub id: String,
    pub label: String,
    pub stages: Vec<StageSpec>,
}

pub(super) struct StageSpec {
    pub id: String,
    pub name: String,
    pub position: i32,
    /// In percent.
    pub probability: i32,
    pub won: bool,
    pub lost: bool,
}

impl Pipeline {
    pub(super) fn key(&self, stage: &StageSpec) -> String {
        format!("{}:{}", self.id, stage.id)
    }
}

pub(super) fn pipelines(answer: &Value) -> Vec<Pipeline> {
    let list = |value: &Value| value.as_array().cloned().unwrap_or_default();
    let label = |value: &Value| cut(value["label"].as_str().unwrap_or("HubSpot"), 255);
    list(&answer["results"])
        .iter()
        .filter_map(|pipeline| {
            let mut stages = list(&pipeline["stages"]);
            stages.sort_by_key(|stage| stage["displayOrder"].as_i64());
            let stages = (0..).zip(&stages).filter_map(|(position, stage)| {
                // Both come as text: `"isClosed": "true", "probability": "1.0"`.
                let of = |key: &str| match &stage["metadata"][key] {
                    Value::String(text) => text.clone(),
                    other => other.to_string(),
                };
                let probability = of("probability").parse::<f64>().unwrap_or(0.0);
                let closed = of("isClosed") == "true";
                Some(StageSpec {
                    id: id_text(&stage["id"])?,
                    name: label(stage),
                    position,
                    #[allow(clippy::cast_possible_truncation, reason = "0 to 100")]
                    probability: (probability.clamp(0.0, 1.0) * 100.0).round() as i32,
                    won: closed && probability >= 1.0,
                    lost: closed && probability <= 0.0,
                })
            });
            Some(Pipeline {
                id: id_text(&pipeline["id"])?,
                label: label(pipeline),
                stages: stages.collect(),
            })
        })
        .collect()
}

/// Per record, the ids it goes with, from an answer of
/// `/crm/v4/associations/.../batch/read`: the one labelled primary first.
pub(super) fn associations(answer: &Value) -> HashMap<String, Vec<String>> {
    let list = |value: &Value| value.as_array().cloned().unwrap_or_default();
    list(&answer["results"])
        .iter()
        .filter_map(|result| {
            let from = id_text(&result["from"]["id"])?;
            let mut to: Vec<(bool, String)> = list(&result["to"])
                .iter()
                .filter_map(|other| {
                    let primary = list(&other["associationTypes"])
                        .iter()
                        .any(|kind| kind["label"].as_str() == Some("Primary"));
                    Some((!primary, id_text(&other["toObjectId"])?))
                })
                .collect();
            to.sort_by_key(|(secondary, _)| *secondary);
            Some((from, to.into_iter().map(|(_, id)| id).collect()))
        })
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    fn properties(value: &Value) -> Map<String, Value> {
        value.as_object().cloned().expect("object")
    }

    #[test]
    fn companies_get_a_website_an_industry_and_an_address() {
        let mapped = company(&properties(&json!({
            "name": " Hub Co ", "domain": "hub.test", "website": null, "phone": "",
            "industry": "COMPUTER_SOFTWARE", "city": "Utrecht", "country": "Netherlands",
            "hs_country_code": "NL",
        })));
        assert_eq!(
            Value::Object(mapped),
            json!({
                "name": "Hub Co", "website": "https://hub.test", "industry": "Computer software",
                "primaryAddress": { "city": "Utrecht", "country": "NL" },
            })
        );
        let nameless = company(&properties(&json!({ "domain": "hub.test" })));
        assert_eq!(nameless["name"], json!("hub.test"));
    }

    #[test]
    fn long_text_is_cut_and_a_bad_amount_left_out() {
        let mapped = contact(&properties(&json!({ "phone": "1".repeat(80) })));
        assert_eq!(mapped["directPhone"], json!("1".repeat(50)));
        let mapped = deal(&properties(&json!({
            "dealname": "Deal", "amount": "a lot", "deal_currency_code": "usd",
        })));
        assert_eq!(
            Value::Object(mapped),
            json!({ "name": "Deal", "currency": "USD" })
        );
    }

    #[test]
    fn stages_say_when_a_deal_is_won_or_lost() {
        let read = pipelines(&json!({ "results": [{
            "id": "default", "label": "Sales", "stages": [
                { "id": "lost", "label": "Lost", "displayOrder": 3,
                  "metadata": { "isClosed": "true", "probability": "0.0" } },
                { "id": "won", "label": "Won", "displayOrder": 2,
                  "metadata": { "isClosed": "true", "probability": "1.0" } },
                { "id": "new", "label": "New", "displayOrder": 0,
                  "metadata": { "isClosed": "false", "probability": "0.2" } },
            ],
        }]}));
        let stages: Vec<_> = read[0]
            .stages
            .iter()
            .map(|s| (s.name.as_str(), s.position, s.probability, s.won, s.lost))
            .collect();
        assert_eq!(
            stages,
            [
                ("New", 0, 20, false, false),
                ("Won", 1, 100, true, false),
                ("Lost", 2, 0, false, true),
            ]
        );
    }

    #[test]
    fn the_primary_company_comes_first() {
        let read = associations(&json!({ "results": [{
            "from": { "id": "601" },
            "to": [
                { "toObjectId": 502, "associationTypes": [{ "typeId": 279, "label": null }] },
                { "toObjectId": 501, "associationTypes": [
                    { "typeId": 279, "label": null }, { "typeId": 1, "label": "Primary" }] },
            ],
        }]}));
        assert_eq!(read["601"], ["501", "502"]);
    }
}
