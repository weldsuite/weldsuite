//! Who released a planned WeldSocial post for publishing. A post goes out to
//! a connected account only when a member planned or approved it in WeldSocial
//! itself: agents and API keys plan posts, and never publish them. The mark
//! is `social_posts.metadata.release` (`{ by, at }`), owned by the server:
//! what a request body says there is dropped.

use serde_json::{Map, Value, json};
use time::OffsetDateTime;
use weldsuite_events::iso_timestamp;

use crate::social_approval::changes_approved_content;

const KEY: &str = "release";

/// The mark of a release by `user_id`, now.
fn mark(user_id: &str) -> Value {
    json!({ "by": user_id, "at": iso_timestamp(OffsetDateTime::now_utc()) })
}

/// Whether a member released the post for publishing.
#[must_use]
pub fn is_released(metadata: Option<&Value>) -> bool {
    metadata
        .and_then(|metadata| metadata.pointer("/release/by"))
        .and_then(Value::as_str)
        .is_some_and(|by| !by.is_empty())
}

/// `metadata` with a release by `user_id`.
#[must_use]
pub fn released(metadata: Option<&Value>, user_id: &str) -> Value {
    let mut fields = object(metadata);
    fields.insert(KEY.to_owned(), mark(user_id));
    Value::Object(fields)
}

fn object(value: Option<&Value>) -> Map<String, Value> {
    value
        .and_then(Value::as_object)
        .cloned()
        .unwrap_or_default()
}

/// Writes `release` into the `metadata` of `data`, over what the body or the
/// stored row says. `data` keeps no `metadata` when there is nothing to
/// change.
fn write(data: &mut Map<String, Value>, stored: Option<&Value>, release: Option<Value>) {
    let sent = data.contains_key("metadata");
    if !sent && stored.and_then(|m| m.get(KEY)) == release.as_ref() {
        return;
    }
    let mut fields = object(if sent { data.get("metadata") } else { stored });
    fields.remove(KEY);
    if let Some(release) = release {
        fields.insert(KEY.to_owned(), release);
    }
    data.insert("metadata".to_owned(), Value::Object(fields));
}

fn text<'a>(data: &'a Map<String, Value>, existing: &'a Value, key: &str) -> Option<&'a str> {
    match data.get(key) {
        Some(value) => value.as_str(),
        None => existing.get(key).and_then(Value::as_str),
    }
}

/// A member writes the post in WeldSocial. Planning it (or moving it) releases
/// it, unless it still needs an approval; a change that takes the approval
/// away takes the release too. Runs after
/// [`social_approval::settle`](crate::social_approval::settle), on what will
/// be written. `existing` is `Value::Null` for a new post.
pub fn by_member(
    data: &mut Map<String, Value>,
    existing: &Value,
    user_id: &str,
    approval_required: bool,
) {
    let stored = existing.get("metadata").cloned();
    let planned = text(data, existing, "status") == Some("scheduled")
        && text(data, existing, "scheduledAt").is_some();
    let approved = text(data, existing, "approvedAt").is_some();
    let plans = data.contains_key("status") || data.contains_key("scheduledAt");
    let release = if !planned || (approval_required && !approved) {
        None
    } else if plans {
        Some(mark(user_id))
    } else {
        stored.as_ref().and_then(|m| m.get(KEY)).cloned()
    };
    write(data, stored.as_ref(), release);
}

/// The public API or an agent writes the post: it never releases one, and
/// changing what goes out, or when, takes a release away.
pub fn by_api(data: &mut Map<String, Value>, existing: &Value) {
    let stored = existing.get("metadata").cloned();
    let replanned = ["status", "scheduledAt"].iter().any(|key| {
        data.get(*key)
            .is_some_and(|new| new != existing.get(*key).unwrap_or(&Value::Null))
    });
    let release = if replanned || changes_approved_content(data, existing) {
        None
    } else {
        stored.as_ref().and_then(|m| m.get(KEY)).cloned()
    };
    write(data, stored.as_ref(), release);
}

/// Drops what only connecting an account writes from the body of an account:
/// its tokens and its connection. An account that is there also keeps its
/// network and its id on it.
pub fn strip_connection(data: &mut Map<String, Value>, create: bool) {
    for key in [
        "accessToken",
        "refreshToken",
        "tokenExpiresAt",
        "scopes",
        "platformSettings",
        "metadata",
        "lastError",
    ] {
        data.remove(key);
    }
    if !create {
        data.remove("platform");
        data.remove("platformAccountId");
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn body(value: Value) -> Map<String, Value> {
        match value {
            Value::Object(fields) => fields,
            _ => Map::new(),
        }
    }

    fn planned() -> Map<String, Value> {
        body(json!({ "status": "scheduled", "scheduledAt": "2027-01-04T09:00:00.000Z" }))
    }

    fn stored() -> Value {
        json!({
            "status": "scheduled",
            "scheduledAt": "2027-01-04T09:00:00.000Z",
            "content": "Hello",
            "metadata": { "source": "x", "release": { "by": "user_1", "at": "t" } },
        })
    }

    #[test]
    fn a_member_releases_what_they_plan() {
        let mut data = planned();
        by_member(&mut data, &Value::Null, "user_1", false);
        assert!(is_released(data.get("metadata")));
        assert_eq!(data["metadata"]["release"]["by"], "user_1");
    }

    #[test]
    fn a_post_that_needs_an_approval_is_not_released_without_it() {
        let mut data = planned();
        by_member(&mut data, &Value::Null, "user_1", true);
        assert!(!is_released(data.get("metadata")));
        data.insert("approvedAt".into(), json!("2027-01-01T09:00:00.000Z"));
        by_member(&mut data, &Value::Null, "user_1", true);
        assert!(is_released(data.get("metadata")));
    }

    #[test]
    fn a_note_does_not_release_what_an_agent_planned() {
        let mut existing = stored();
        existing["metadata"] = Value::Null;
        let mut data = body(json!({ "internalNotes": "Nice" }));
        by_member(&mut data, &existing, "user_1", false);
        assert!(!is_released(data.get("metadata")));
    }

    #[test]
    fn the_body_cannot_claim_a_release() {
        let mut data = planned();
        data.insert(
            "metadata".into(),
            json!({ "release": { "by": "me" }, "a": 1 }),
        );
        by_api(&mut data, &Value::Null);
        assert_eq!(data["metadata"], json!({ "a": 1 }));
    }

    #[test]
    fn a_change_through_the_api_takes_the_release_away() {
        for change in [
            json!({ "content": "Buy now" }),
            json!({ "scheduledAt": "2027-01-05T09:00:00.000Z" }),
        ] {
            let mut data = body(change);
            by_api(&mut data, &stored());
            assert_eq!(data["metadata"], json!({ "source": "x" }));
        }
        let mut note = body(json!({ "internalNotes": "Nice" }));
        by_api(&mut note, &stored());
        assert!(!note.contains_key("metadata"));
    }
}
