//! What changing a WeldSocial post does to its approval (TASK-426). With
//! "Require approval" on, an approval covers the text, media and accounts it
//! was given for: changing one of those takes it away, and a planned post
//! goes back to pending approval. Another time, campaign or note keeps it.
//! `/api/social-posts` and the public API (and so MCP) update posts, and both
//! apply this.

use sea_orm::ActiveValue::Set;
use sea_orm::{ColumnTrait, DbErr, EntityTrait, QueryFilter, QuerySelect};
use serde_json::{Map, Value, json};
use time::OffsetDateTime;
use weldsuite_db::{PgPool, orm};
use weldsuite_events::iso_timestamp;
use weldsuite_kit::generate_id;
use weldsuite_schema::tenant::enums::SocialApprovalStatus;
use weldsuite_schema::tenant::{social_approvals, workspace_settings};

/// A list of ids for comparing: a missing one is empty, and the order of the
/// accounts means nothing (that of the media does).
fn ids(value: Option<&Value>, sorted: bool) -> Vec<&str> {
    let mut ids: Vec<&str> = value
        .and_then(Value::as_array)
        .map(|list| list.iter().filter_map(Value::as_str).collect())
        .unwrap_or_default();
    if sorted {
        ids.sort_unstable();
    }
    ids
}

/// Whether the update changes what was approved: the text, the media or the
/// accounts. The time, the campaign and the notes can change freely.
pub(crate) fn changes_approved_content(data: &Map<String, Value>, existing: &Value) -> bool {
    let text = ["content", "platformContent", "firstComment"]
        .iter()
        .any(|key| {
            data.get(*key)
                .is_some_and(|new| new != existing.get(*key).unwrap_or(&Value::Null))
        });
    let lists = [("mediaIds", false), ("targetAccountIds", true)]
        .iter()
        .any(|(key, sorted)| {
            data.get(*key)
                .is_some_and(|new| ids(Some(new), *sorted) != ids(existing.get(*key), *sorted))
        });
    text || lists
}

/// What an update means for the approval of the post.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Approval {
    /// It stands (or there is none).
    Keep,
    /// It no longer counts; the post isn't planned, so nothing is asked yet.
    Drop,
    /// It no longer counts, and the post waits for this new one.
    AskAgain { approval_id: String },
}

/// What the change does to the approval, before anything is written.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum Effect {
    Keep,
    Drop,
    AskAgain,
}

fn effect(data: &Map<String, Value>, existing: &Value) -> Effect {
    let approved = existing.get("approvedAt").is_some_and(|v| !v.is_null());
    if !approved || !changes_approved_content(data, existing) {
        return Effect::Keep;
    }
    let status = data
        .get("status")
        .filter(|v| !v.is_null())
        .or_else(|| existing.get("status"))
        .and_then(Value::as_str);
    match status {
        Some("scheduled" | "approved") => Effect::AskAgain,
        Some("draft" | "pending_approval") => Effect::Drop,
        _ => Effect::Keep,
    }
}

/// Whether the workspace has "Require approval" on
/// (`workspace_settings.custom_settings.social.defaultApprovalRequired`).
///
/// # Errors
///
/// When the settings cannot be read.
pub async fn approval_required(db: &PgPool, clerk_org_id: Option<&str>) -> Result<bool, DbErr> {
    let custom: Option<Option<Value>> = workspace_settings::Entity::find()
        .select_only()
        .column(workspace_settings::Column::CustomSettings)
        .filter(workspace_settings::Column::Id.eq(clerk_org_id))
        .into_tuple()
        .one(&orm(db))
        .await?;
    Ok(custom
        .flatten()
        .as_ref()
        .and_then(|custom| custom.pointer("/social/defaultApprovalRequired"))
        == Some(&json!(true)))
}

/// Applies the rule to an update of the post `existing` (as its entity
/// serializes it) before it is written: changes `data` in place, and asks for
/// the new approval when the post needs one. That comes before the post's own
/// write, because a pending post nobody can decide on would be stuck. After
/// [`Approval::AskAgain`] `data` holds `approvalRequestedAt` as a date text,
/// and the caller publishes [`created_event`].
///
/// # Errors
///
/// When a statement fails.
pub async fn settle(
    db: &PgPool,
    clerk_org_id: Option<&str>,
    user_id: &str,
    data: &mut Map<String, Value>,
    existing: &Value,
) -> Result<Approval, DbErr> {
    let effect = effect(data, existing);
    if effect == Effect::Keep || !approval_required(db, clerk_org_id).await? {
        return Ok(Approval::Keep);
    }
    data.insert("approvedAt".to_owned(), Value::Null);
    data.insert("approvedByUserId".to_owned(), Value::Null);
    if effect == Effect::Drop {
        return Ok(Approval::Drop);
    }
    let post_id = existing.get("id").and_then(Value::as_str).unwrap_or("");
    let at = OffsetDateTime::now_utc();
    let stamp = weldsuite_db::utc_timestamp(at);
    let approval_id = generate_id("sap");
    social_approvals::Entity::insert(social_approvals::ActiveModel {
        id: Set(approval_id.clone()),
        post_id: Set(post_id.to_owned()),
        version: Set(1),
        status: Set(SocialApprovalStatus::Pending),
        submitted_by_user_id: Set(user_id.to_owned()),
        submitted_at: Set(stamp),
        created_at: Set(stamp),
        updated_at: Set(stamp),
        ..Default::default()
    })
    .exec_without_returning(&orm(db))
    .await?;
    data.insert("status".to_owned(), json!("pending_approval"));
    data.insert("approvalRequestedAt".to_owned(), json!(iso_timestamp(at)));
    Ok(Approval::AskAgain { approval_id })
}

/// The `social_approval:created` event's data for a new approval.
#[must_use]
pub fn created_event(approval_id: &str, post_id: &str, user_id: &str) -> Value {
    json!({
        "id": approval_id,
        "postId": post_id,
        "status": "pending",
        "submittedByUserId": user_id,
    })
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

    fn approved_post() -> Value {
        json!({
            "status": "scheduled",
            "approvedAt": "2026-12-20T10:00:00.000Z",
            "content": "Hello",
            "mediaIds": null,
            "targetAccountIds": ["a", "b"],
        })
    }

    #[test]
    fn another_time_keeps_the_approval() {
        // The composer sends every field, changed or not.
        let same = body(json!({
            "content": "Hello",
            "mediaIds": [],
            "targetAccountIds": ["b", "a"],
            "status": "scheduled",
            "scheduledAt": "2027-01-04T09:00:00.000Z",
        }));
        assert_eq!(effect(&same, &approved_post()), Effect::Keep);
    }

    #[test]
    fn another_text_media_or_account_needs_a_new_approval() {
        for change in [
            json!({ "content": "Hi" }),
            json!({ "mediaIds": ["m"] }),
            json!({ "targetAccountIds": ["a"] }),
        ] {
            assert_eq!(
                effect(&body(change.clone()), &approved_post()),
                Effect::AskAgain,
                "{change}"
            );
        }
    }

    #[test]
    fn a_draft_loses_its_approval_without_asking_for_one() {
        let draft = body(json!({ "content": "Hi", "status": "draft" }));
        assert_eq!(effect(&draft, &approved_post()), Effect::Drop);
    }

    #[test]
    fn a_post_nobody_approved_is_left_alone() {
        let mut post = approved_post();
        post["approvedAt"] = Value::Null;
        let edit = body(json!({ "content": "Hi" }));
        assert_eq!(effect(&edit, &post), Effect::Keep);
    }
}
