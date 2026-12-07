//! JSON:API documents as DIDWW writes them: a primary resource or a list, the
//! `included` resources, `meta`, and the `errors` of a refusal.

use serde_json::Value;
use weldsuite_ports::HttpResponse;

use crate::{ApiErrorItem, DidwwError};

/// One resource: `{ id, type, attributes, relationships, meta }`.
#[derive(Debug, Clone, PartialEq)]
pub struct Resource {
    pub id: String,
    pub kind: String,
    pub attributes: Value,
    pub relationships: Value,
    pub meta: Value,
}

impl Resource {
    fn from_value(value: &Value) -> Option<Self> {
        let id = value.get("id")?.as_str()?.to_owned();
        let kind = value.get("type")?.as_str()?.to_owned();
        let part = |name: &str| value.get(name).cloned().unwrap_or(Value::Null);
        Some(Self {
            id,
            kind,
            attributes: part("attributes"),
            relationships: part("relationships"),
            meta: part("meta"),
        })
    }

    /// An attribute that is a non-empty string.
    pub fn str(&self, name: &str) -> Option<&str> {
        self.attributes
            .get(name)
            .and_then(Value::as_str)
            .filter(|text| !text.is_empty())
    }

    pub fn string(&self, name: &str) -> Option<String> {
        self.str(name).map(str::to_owned)
    }

    pub fn bool(&self, name: &str) -> Option<bool> {
        self.attributes.get(name).and_then(Value::as_bool)
    }

    pub fn int(&self, name: &str) -> Option<i64> {
        self.attributes.get(name).and_then(Value::as_i64)
    }

    /// An attribute that is a list of strings.
    pub fn strings(&self, name: &str) -> Vec<String> {
        self.attributes
            .get(name)
            .and_then(Value::as_array)
            .map(|items| {
                items
                    .iter()
                    .filter_map(Value::as_str)
                    .map(str::to_owned)
                    .collect()
            })
            .unwrap_or_default()
    }

    /// The id a to-one relationship points to: only present when the request
    /// asked for it with `include`.
    pub fn rel_id(&self, name: &str) -> Option<String> {
        self.relationships
            .get(name)?
            .get("data")?
            .get("id")?
            .as_str()
            .map(str::to_owned)
    }

    /// The ids a to-many relationship points to.
    pub fn rel_ids(&self, name: &str) -> Vec<String> {
        self.relationships
            .get(name)
            .and_then(|rel| rel.get("data"))
            .and_then(Value::as_array)
            .map(|items| {
                items
                    .iter()
                    .filter_map(|item| item.get("id").and_then(Value::as_str))
                    .map(str::to_owned)
                    .collect()
            })
            .unwrap_or_default()
    }

    pub fn meta_str(&self, name: &str) -> Option<String> {
        self.meta
            .get(name)
            .and_then(Value::as_str)
            .map(str::to_owned)
    }

    pub fn meta_bool(&self, name: &str) -> Option<bool> {
        self.meta.get(name).and_then(Value::as_bool)
    }
}

/// A successful answer.
#[derive(Debug, Clone, Default, PartialEq)]
pub struct Document {
    data: Value,
    included: Vec<Resource>,
    pub meta: Value,
    /// `links.next` of a page, when there is one.
    next: Option<String>,
}

impl Document {
    /// The answer, or the error DIDWW's refusal carries.
    pub(crate) fn read(response: &HttpResponse) -> Result<Self, DidwwError> {
        if !response.ok() {
            return Err(refusal(response));
        }
        if response.status == 204 || response.body.is_empty() {
            return Ok(Self::default());
        }
        let body = response.json();
        if !body.is_object() {
            return Err(DidwwError::BadResponse(format!(
                "answer {} is not JSON",
                response.status
            )));
        }
        Ok(Self {
            data: body.get("data").cloned().unwrap_or(Value::Null),
            included: body
                .get("included")
                .and_then(Value::as_array)
                .map(|items| items.iter().filter_map(Resource::from_value).collect())
                .unwrap_or_default(),
            meta: body.get("meta").cloned().unwrap_or(Value::Null),
            next: body
                .pointer("/links/next")
                .and_then(Value::as_str)
                .map(str::to_owned),
        })
    }

    /// The primary resource of a single-resource document.
    pub fn one(&self) -> Option<Resource> {
        Resource::from_value(&self.data)
    }

    /// The primary resources of a list.
    pub fn many(&self) -> Vec<Resource> {
        self.data
            .as_array()
            .map(|items| items.iter().filter_map(Resource::from_value).collect())
            .unwrap_or_default()
    }

    /// An included resource by type and id.
    pub fn included(&self, kind: &str, id: &str) -> Option<&Resource> {
        self.included
            .iter()
            .find(|resource| resource.kind == kind && resource.id == id)
    }

    /// Every included resource of a type.
    pub fn included_of(&self, kind: &str) -> impl Iterator<Item = &Resource> {
        self.included
            .iter()
            .filter(move |resource| resource.kind == kind)
    }

    /// The path and query of the next page, relative to the API.
    pub(crate) fn next_path(&self, api_url: &str) -> Option<String> {
        let next = self.next.as_deref()?;
        let relative = next.strip_prefix(api_url).unwrap_or(next);
        relative.starts_with('/').then(|| relative.to_owned())
    }
}

/// DIDWW's `errors` document (or the token service's `error`).
fn refusal(response: &HttpResponse) -> DidwwError {
    let body = response.json();
    let text = |value: &Value, key: &str| {
        value
            .get(key)
            .map(|v| v.as_str().map_or_else(|| v.to_string(), str::to_owned))
            .unwrap_or_default()
    };
    let mut errors: Vec<ApiErrorItem> = body
        .get("errors")
        .and_then(Value::as_array)
        .map(|items| {
            items
                .iter()
                .map(|item| ApiErrorItem {
                    title: text(item, "title"),
                    detail: text(item, "detail"),
                    code: text(item, "code"),
                    pointer: item
                        .pointer("/source/pointer")
                        .and_then(Value::as_str)
                        .map(str::to_owned),
                })
                .collect()
        })
        .unwrap_or_default();
    if errors.is_empty() {
        errors.push(ApiErrorItem {
            title: text(&body, "error"),
            detail: text(&body, "error_description"),
            code: String::new(),
            pointer: None,
        });
    }
    DidwwError::Api {
        status: response.status,
        errors,
    }
}
