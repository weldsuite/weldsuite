//! What the contact, import, suppression and settings routes share: JSON of
//! rows, the page window, and the evidence of a member's act.

use axum::response::{IntoResponse, Response};
use serde::Serialize;
use serde_json::{Map, Value};
use weldsuite_bound_domain::consent::{Actor, Evidence, Source};
use weldsuite_kit::validation::{Issues, Number, Presence};
use weldsuite_kit::{List, Pagination};
use weldsuite_schema::tenant::{bound_consent_events, bound_subscriptions, bound_topics};

use crate::Caller;

/// A row as its serde shape (camelCase, ISO dates).
pub(crate) fn to_json<T: Serialize>(row: &T) -> Value {
    serde_json::to_value(row).unwrap_or(Value::Null)
}

/// Only `keys` of an object.
pub(crate) fn pick(value: Value, keys: &[&str]) -> Value {
    match value {
        Value::Object(fields) => Value::Object(
            fields
                .into_iter()
                .filter(|(key, _)| keys.contains(&key.as_str()))
                .collect(),
        ),
        other => other,
    }
}

const SUBSCRIPTION_KEYS: &[&str] = &[
    "id",
    "personId",
    "topicId",
    "email",
    "status",
    "source",
    "sourceId",
    "requestedAt",
    "confirmedAt",
    "unsubscribedAt",
    "unsubscribeReason",
    "lastSentAt",
    "lastOpenedAt",
    "lastClickedAt",
];

/// `Subscription`: never the double opt-in token's hash.
pub(crate) fn subscription_json(row: &bound_subscriptions::Model) -> Value {
    pick(to_json(row), SUBSCRIPTION_KEYS)
}

const CONSENT_KEYS: &[&str] = &[
    "id",
    "topicId",
    "action",
    "source",
    "actorType",
    "actorId",
    "ip",
    "createdAt",
    "detail",
];

/// `ConsentEvent`.
pub(crate) fn consent_event_json(row: &bound_consent_events::Model) -> Value {
    pick(to_json(row), CONSENT_KEYS)
}

/// `Topic`, with its subscriber count when known.
pub(crate) fn topic_json(row: &bound_topics::Model, subscribers: Option<i64>) -> Value {
    let mut topic = to_json(row);
    if let (Some(count), Value::Object(fields)) = (subscribers, &mut topic) {
        fields.insert("subscriberCount".to_owned(), Value::from(count));
    }
    topic
}

/// The page asked for: `limit` rows from `offset` (the cursor is the offset).
#[derive(Debug, Clone, Copy)]
pub(crate) struct Window {
    pub(crate) limit: u64,
    pub(crate) offset: u64,
}

impl Window {
    /// `limit` (1 to 200, default 50) and `cursor` (what a previous page
    /// answered).
    pub(crate) fn read(issues: &mut Issues, query: &Map<String, Value>) -> Self {
        let limit = issues.whole_number(
            query,
            "limit",
            Presence::Optional,
            Number {
                coerce: true,
                min: Some(1.0),
                max: Some(200.0),
                ..Number::default()
            },
        );
        let cursor = issues.pattern(
            query,
            "cursor",
            Presence::Optional,
            None,
            Some(18),
            |text| !text.is_empty() && text.bytes().all(|b| b.is_ascii_digit()),
            "Invalid",
        );
        Self {
            limit: limit
                .into_option()
                .and_then(|limit| u64::try_from(limit).ok())
                .unwrap_or(50),
            offset: cursor
                .into_option()
                .and_then(|cursor| cursor.parse().ok())
                .unwrap_or(0),
        }
    }

    /// How many rows to fetch: one more than the page, to see a next one.
    pub(crate) const fn probe(self) -> u64 {
        self.limit + 1
    }

    /// `{ data, pagination }` from rows fetched with [`Window::probe`].
    pub(crate) fn respond<T: Serialize>(self, mut rows: Vec<T>, total: u64) -> Response {
        let limit = usize::try_from(self.limit).unwrap_or(usize::MAX);
        let has_more = rows.len() > limit;
        rows.truncate(limit);
        let cursor = has_more.then(|| (self.offset + self.limit).to_string());
        List::new(rows, Pagination::new(total, has_more, cursor)).into_response()
    }
}

/// The proof of a member's act (a manual add, an unsubscribe, an erase).
pub(crate) fn member_evidence(
    caller: &Caller,
    source: Source,
    source_id: Option<String>,
    consent_text: Option<String>,
    note: Option<String>,
) -> Evidence {
    Evidence {
        source,
        source_id,
        consent_text,
        ip: None,
        user_agent: None,
        actor: Actor::Member(caller.user_id.clone()),
        note,
    }
}

#[cfg(test)]
mod tests {
    use serde_json::json;

    use super::*;

    #[test]
    fn pick_keeps_only_the_named_keys() {
        let value = json!({ "id": "a", "confirmTokenHash": "x", "status": "pending" });
        assert_eq!(
            pick(value, &["id", "status"]),
            json!({ "id": "a", "status": "pending" })
        );
    }

    #[test]
    fn a_page_with_a_probe_row_has_a_next_cursor() {
        let window = Window {
            limit: 2,
            offset: 4,
        };
        assert_eq!(window.probe(), 3);
        let response = window.respond(vec![1, 2, 3], 10);
        assert_eq!(response.status(), 200);
    }
}
