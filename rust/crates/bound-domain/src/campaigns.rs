//! Campaign drafts (ADR BOUND-008): the one implementation of creating and
//! changing a campaign that the session API (`/api/bound/campaigns`) and the
//! public API (`/v1/bound/campaigns`) both run.
//!
//! Each surface reads and validates its own request body into
//! [`DraftFields`]; everything after that is here: the checks on the
//! document, topic and template, the rules for which status takes which
//! change, the blank row, the insert and the conditional update. The caller
//! publishes the entity event after a successful write and answers with
//! [`campaign_json`].
//!
//! Scheduling and the other state changes are [`crate::send`]'s.

use sea_orm::ActiveValue::Set;
use sea_orm::{
    ActiveModelTrait, ColumnTrait, DbErr, EntityTrait, IntoActiveModel, PaginatorTrait, QueryFilter,
};
use serde_json::{Value, json};
use time::OffsetDateTime;
use weldsuite_db::{PgPool, orm};
use weldsuite_kit::{ApiError, generate_id};
use weldsuite_schema::tenant::{bound_campaigns, bound_settings, bound_templates, bound_topics};

use crate::document::{Document, validate};
use crate::policy;
use crate::text::Locale;

/// The largest document (as JSON) a template or campaign keeps.
pub const MAX_DOCUMENT_BYTES: usize = 512 * 1024;
/// At most this many lists in an audience.
pub const MAX_LISTS: usize = 200;

/// Why a draft could not be created or changed. A refusal is the API's
/// answer as it is, written here in English so `pnpm rust:i18n` lists its
/// message for translation.
#[derive(Debug)]
pub enum DraftError {
    /// A 400 or 409 with its message.
    Refused(ApiError),
    /// 400 `VALIDATION_ERROR` "The document is not valid", the issues (path
    /// and message) as details.
    InvalidDocument(Value),
    /// 404: no live campaign with that id.
    NotFound,
    Db(DbErr),
}

impl From<DbErr> for DraftError {
    fn from(error: DbErr) -> Self {
        Self::Db(error)
    }
}

/// The message of the 400 for a document that fails validation.
pub const INVALID_DOCUMENT: &str = "The document is not valid";

/// Parses, sanitises and validates a document sent by a client: the typed
/// document and the JSON that is stored.
///
/// # Errors
/// [`DraftError::Refused`] (400) for a document over [`MAX_DOCUMENT_BYTES`],
/// [`DraftError::InvalidDocument`] with the issues otherwise.
pub fn prepare_document(value: &Value) -> Result<(Document, Value), DraftError> {
    let size = serde_json::to_vec(value).map_or(usize::MAX, |bytes| bytes.len());
    if size > MAX_DOCUMENT_BYTES {
        return Err(DraftError::Refused(ApiError::bad_request(
            "The document is too large (at most 512 KB)",
        )));
    }
    let mut document: Document = serde_json::from_value(value.clone()).map_err(|error| {
        DraftError::InvalidDocument(json!([{ "path": "document", "message": error.to_string() }]))
    })?;
    document.sanitize();
    validate(&document).map_err(|issues| DraftError::InvalidDocument(json!(issues)))?;
    let stored = serde_json::to_value(&document).map_err(|error| {
        DraftError::Db(DbErr::Custom(format!(
            "a validated document could not be stored: {error}"
        )))
    })?;
    Ok((document, stored))
}

/// A template's document, for a campaign that starts from it.
///
/// # Errors
/// [`DraftError::Refused`] (400) when the template does not exist.
pub async fn template_document(db: &PgPool, id: &str) -> Result<Value, DraftError> {
    bound_templates::Entity::find_by_id(id)
        .filter(bound_templates::Column::DeletedAt.is_null())
        .one(&orm(db))
        .await?
        .map(|row| row.document)
        .ok_or_else(|| DraftError::Refused(ApiError::bad_request("The template does not exist")))
}

/// The topic must exist and not be archived.
///
/// # Errors
/// [`DraftError::Refused`] (400) when it does not.
pub async fn check_topic(db: &PgPool, id: &str) -> Result<(), DraftError> {
    let found = bound_topics::Entity::find_by_id(id)
        .filter(bound_topics::Column::ArchivedAt.is_null())
        .count(&orm(db))
        .await?;
    if found == 0 {
        return Err(DraftError::Refused(ApiError::bad_request(
            "The topic does not exist",
        )));
    }
    Ok(())
}

/// The live campaign `id`.
///
/// # Errors
/// The database failed.
pub async fn find_live(db: &PgPool, id: &str) -> Result<Option<bound_campaigns::Model>, DbErr> {
    bound_campaigns::Entity::find_by_id(id)
        .filter(bound_campaigns::Column::DeletedAt.is_null())
        .one(&orm(db))
        .await
}

/// The campaign's own serialisation; in a list without the rendered snapshot.
/// `pauseReason` (why it is paused or failed) is written out in `locale`.
#[must_use]
pub fn campaign_json(row: &bound_campaigns::Model, snapshot: bool, locale: Locale) -> Value {
    let mut value = serde_json::to_value(row).unwrap_or(Value::Null);
    if let Some(object) = value.as_object_mut() {
        if !snapshot {
            object.remove("html");
            object.remove("textContent");
        }
        if let Some(stored) = row.pause_reason.as_deref() {
            object.insert(
                "pauseReason".to_owned(),
                Value::String(policy::reason_text(locale, stored)),
            );
        }
    }
    value
}

/// What a `bound_campaign` entity event carries after a create or an update.
#[must_use]
pub fn campaign_event(row: &bound_campaigns::Model) -> Value {
    json!({
        "id": row.id,
        "name": row.name,
        "status": row.status,
        "topicId": row.topic_id,
        "templateId": row.template_id,
        "subject": row.subject,
    })
}

/// The audience as stored: the lists to send to and the lists to leave out.
#[must_use]
pub fn audience_json(list_ids: &[String], exclude_list_ids: &[String]) -> Value {
    json!({ "listIds": list_ids, "excludeListIds": exclude_list_ids })
}

/// A new draft: every counter zero, nothing scheduled or rendered.
#[must_use]
pub fn blank_campaign(
    id: String,
    name: String,
    user_id: &str,
    now: OffsetDateTime,
) -> bound_campaigns::Model {
    bound_campaigns::Model {
        id,
        name,
        status: "draft".to_owned(),
        topic_id: None,
        audience: audience_json(&[], &[]),
        subject: String::new(),
        preheader: None,
        from_name: None,
        from_email: None,
        reply_to: None,
        template_id: None,
        document: None,
        html: None,
        text_content: None,
        track_opens: true,
        track_clicks: true,
        utm: None,
        scheduled_at: None,
        started_at: None,
        finished_at: None,
        paused_at: None,
        pause_reason: None,
        resume_count: 0,
        recipients_total: 0,
        submitted_count: 0,
        delivered_count: 0,
        bounced_count: 0,
        soft_bounced_count: 0,
        failed_count: 0,
        skipped_count: 0,
        opened_count: 0,
        open_total: 0,
        clicked_count: 0,
        click_total: 0,
        machine_click_total: 0,
        unsubscribed_count: 0,
        complained_count: 0,
        created_by: Some(user_id.to_owned()),
        updated_by: Some(user_id.to_owned()),
        created_at: now,
        updated_at: now,
        deleted_at: None,
    }
}

/// Inserts a campaign row.
///
/// # Errors
/// The database failed.
pub async fn insert_campaign(
    db: &PgPool,
    row: bound_campaigns::Model,
) -> Result<bound_campaigns::Model, DbErr> {
    let active = row.into_active_model().reset_all();
    bound_campaigns::Entity::insert(active)
        .exec_with_returning(&orm(db))
        .await
}

/// The fields of a create or update body; `None` is "not sent", and for a
/// nullable field `Some(None)` is "clear it".
#[derive(Debug, Default, Clone)]
#[allow(
    clippy::option_option,
    reason = "not sent, cleared and set are three different requests"
)]
pub struct DraftFields {
    pub name: Option<String>,
    pub topic_id: Option<Option<String>>,
    pub audience: Option<Value>,
    pub subject: Option<String>,
    pub preheader: Option<Option<String>>,
    pub from_name: Option<Option<String>>,
    pub from_email: Option<Option<String>>,
    pub reply_to: Option<Option<String>>,
    pub template_id: Option<Option<String>>,
    /// The document as sent; checked by [`prepare_document`] when it is
    /// used (`Some(None)` clears).
    pub document: Option<Option<Value>>,
    pub track_opens: Option<bool>,
    pub track_clicks: Option<bool>,
    pub utm: Option<Option<Value>>,
}

impl DraftFields {
    /// Subject, preheader, document and template: what a paused campaign
    /// keeps.
    #[must_use]
    pub fn touches_content(&self) -> bool {
        self.subject.is_some()
            || self.preheader.is_some()
            || self.document.is_some()
            || self.template_id.is_some()
    }

    /// Nothing was sent.
    #[must_use]
    pub fn is_empty(&self) -> bool {
        self.name.is_none()
            && self.topic_id.is_none()
            && self.audience.is_none()
            && !self.touches_content()
            && self.from_name.is_none()
            && self.from_email.is_none()
            && self.reply_to.is_none()
            && self.track_opens.is_none()
            && self.track_clicks.is_none()
            && self.utm.is_none()
    }
}

/// The 409 for a campaign in `status` that can't take a change that touches
/// the content (or anything at all).
#[must_use]
pub fn patch_refusal(status: &str, touches_content: bool) -> Option<ApiError> {
    match status {
        "paused" if touches_content => Some(ApiError::conflict(
            "A paused campaign's subject and content can't be changed",
        )),
        "draft" | "paused" => None,
        _ => Some(ApiError::conflict(
            "A campaign can only be changed while it is a draft or paused",
        )),
    }
}

/// The 409 for a campaign in `status` that can't be deleted.
#[must_use]
pub fn delete_refusal(status: &str) -> Option<ApiError> {
    match status {
        "sending" | "paused" => Some(ApiError::conflict(
            "A campaign that is sending or paused can't be deleted",
        )),
        "scheduled" => Some(ApiError::conflict(
            "Unschedule the campaign before deleting it",
        )),
        _ => None,
    }
}

/// The plain fields of a body onto a row (name, topic, template and
/// document are the callers': they are checked first).
fn apply(row: &mut bound_campaigns::Model, fields: DraftFields) {
    if let Some(audience) = fields.audience {
        row.audience = audience;
    }
    if let Some(subject) = fields.subject {
        row.subject = subject;
    }
    if let Some(preheader) = fields.preheader {
        row.preheader = preheader;
    }
    if let Some(from_name) = fields.from_name {
        row.from_name = from_name;
    }
    if let Some(from_email) = fields.from_email {
        row.from_email = from_email;
    }
    if let Some(reply_to) = fields.reply_to {
        row.reply_to = reply_to;
    }
    if let Some(track_opens) = fields.track_opens {
        row.track_opens = track_opens;
    }
    if let Some(track_clicks) = fields.track_clicks {
        row.track_clicks = track_clicks;
    }
    if let Some(utm) = fields.utm {
        row.utm = utm;
    }
}

/// Creates a draft for `user_id` (a member, or the key's owner or id).
/// Tracking starts from the workspace's settings, the topic is the one sent
/// or else the workspace's default, and the content is the document sent or
/// else the template's copy.
///
/// # Errors
/// [`DraftError::Refused`] for a topic or template that does not exist,
/// [`DraftError::InvalidDocument`] for a document that fails validation.
pub async fn create_draft(
    db: &PgPool,
    user_id: &str,
    fields: DraftFields,
) -> Result<bound_campaigns::Model, DraftError> {
    let conn = orm(db);
    let mut row = blank_campaign(
        generate_id("bcmp"),
        fields.name.clone().unwrap_or_default(),
        user_id,
        OffsetDateTime::now_utc(),
    );
    if let Some(settings) = bound_settings::Entity::find().one(&conn).await? {
        row.track_opens = settings.track_opens;
        row.track_clicks = settings.track_clicks;
    }
    row.topic_id = match fields.topic_id.clone() {
        Some(Some(topic)) => {
            check_topic(db, &topic).await?;
            Some(topic)
        }
        Some(None) => None,
        None => bound_topics::Entity::find()
            .filter(bound_topics::Column::IsDefault.eq(true))
            .filter(bound_topics::Column::ArchivedAt.is_null())
            .one(&conn)
            .await?
            .map(|topic| topic.id),
    };
    row.template_id = fields.template_id.clone().flatten();
    row.document = match &fields.document {
        Some(Some(value)) => Some(prepare_document(value)?.1),
        _ => match &row.template_id {
            Some(template) => Some(template_document(db, template).await?),
            None => None,
        },
    };
    apply(&mut row, fields);
    Ok(insert_campaign(db, row).await?)
}

/// What [`update_draft`] did.
#[derive(Debug)]
pub struct Updated {
    /// The campaign as it is now.
    pub row: bound_campaigns::Model,
    /// `false` when the body held nothing to change (no write, no event).
    pub changed: bool,
}

/// Changes a draft or paused campaign. A paused campaign keeps its subject
/// and content; a new template brings its document unless one is sent with
/// it; the write only lands while the campaign still has the status it had
/// when we looked, so a schedule or pause in between wins.
///
/// # Errors
/// [`DraftError::NotFound`], [`DraftError::Refused`] (409) for a status that
/// takes no change or a campaign that changed meanwhile, [`DraftError::Refused`]
/// and [`DraftError::InvalidDocument`] as for [`create_draft`].
pub async fn update_draft(
    db: &PgPool,
    user_id: &str,
    id: &str,
    fields: DraftFields,
) -> Result<Updated, DraftError> {
    use bound_campaigns::Column as C;
    let current = find_live(db, id).await?.ok_or(DraftError::NotFound)?;
    if let Some(refusal) = patch_refusal(&current.status, fields.touches_content()) {
        return Err(DraftError::Refused(refusal));
    }
    if fields.is_empty() {
        return Ok(Updated {
            row: current,
            changed: false,
        });
    }

    let mut next = current.clone();
    if let Some(name) = fields.name.clone() {
        next.name = name;
    }
    if let Some(topic) = fields.topic_id.clone() {
        if let Some(topic) = &topic {
            check_topic(db, topic).await?;
        }
        next.topic_id = topic;
    }
    if let Some(template) = fields.template_id.clone() {
        if template != current.template_id
            && let Some(template) = &template
            && fields.document.is_none()
        {
            next.document = Some(template_document(db, template).await?);
        }
        next.template_id = template;
    }
    match &fields.document {
        Some(Some(value)) => next.document = Some(prepare_document(value)?.1),
        Some(None) => next.document = None,
        None => {}
    }
    apply(&mut next, fields);
    next.updated_by = Some(user_id.to_owned());
    next.updated_at = OffsetDateTime::now_utc();

    let active = bound_campaigns::ActiveModel {
        name: Set(next.name.clone()),
        topic_id: Set(next.topic_id.clone()),
        audience: Set(next.audience.clone()),
        subject: Set(next.subject.clone()),
        preheader: Set(next.preheader.clone()),
        from_name: Set(next.from_name.clone()),
        from_email: Set(next.from_email.clone()),
        reply_to: Set(next.reply_to.clone()),
        template_id: Set(next.template_id.clone()),
        document: Set(next.document.clone()),
        track_opens: Set(next.track_opens),
        track_clicks: Set(next.track_clicks),
        utm: Set(next.utm.clone()),
        updated_by: Set(next.updated_by.clone()),
        updated_at: Set(next.updated_at),
        ..Default::default()
    };
    let result = bound_campaigns::Entity::update_many()
        .set(active)
        .filter(C::Id.eq(id))
        .filter(C::Status.eq(current.status.clone()))
        .filter(C::DeletedAt.is_null())
        .exec(&orm(db))
        .await?;
    if result.rows_affected == 0 {
        return Err(DraftError::Refused(ApiError::conflict(
            "The campaign changed while you were editing it",
        )));
    }
    let row = find_live(db, id).await?.ok_or(DraftError::NotFound)?;
    Ok(Updated { row, changed: true })
}

#[cfg(test)]
#[allow(clippy::unwrap_used, reason = "tests")]
mod tests {
    use super::*;

    fn row() -> bound_campaigns::Model {
        blank_campaign(
            "bcmp_1".to_owned(),
            "Spring".to_owned(),
            "user_1",
            OffsetDateTime::now_utc(),
        )
    }

    #[test]
    fn a_new_draft_starts_empty_and_unsent() {
        let campaign = row();
        assert_eq!(campaign.status, "draft");
        assert_eq!(campaign.recipients_total, 0);
        assert_eq!(campaign.submitted_count, 0);
        assert!(campaign.track_opens && campaign.track_clicks);
        assert_eq!(
            campaign.audience,
            json!({ "listIds": [], "excludeListIds": [] })
        );
        assert_eq!(campaign.created_by.as_deref(), Some("user_1"));
        assert!(campaign.scheduled_at.is_none() && campaign.html.is_none());
    }

    #[test]
    fn a_draft_takes_any_change() {
        assert_eq!(patch_refusal("draft", true), None);
        assert_eq!(patch_refusal("draft", false), None);
    }

    #[test]
    fn a_paused_campaign_keeps_its_subject_and_content() {
        assert!(patch_refusal("paused", true).is_some());
        assert_eq!(patch_refusal("paused", false), None);
    }

    #[test]
    fn nothing_else_takes_a_change() {
        for status in ["scheduled", "sending", "sent", "cancelled", "failed"] {
            assert!(patch_refusal(status, false).is_some(), "{status}");
        }
    }

    #[test]
    fn content_fields_are_told_from_the_rest() {
        let mut fields = DraftFields::default();
        assert!(fields.is_empty());
        fields.name = Some("New".to_owned());
        fields.track_opens = Some(false);
        assert!(!fields.is_empty());
        assert!(!fields.touches_content());
        for content in [
            DraftFields {
                subject: Some(String::new()),
                ..DraftFields::default()
            },
            DraftFields {
                preheader: Some(None),
                ..DraftFields::default()
            },
            DraftFields {
                document: Some(None),
                ..DraftFields::default()
            },
            DraftFields {
                template_id: Some(None),
                ..DraftFields::default()
            },
        ] {
            assert!(content.touches_content());
        }
    }

    #[test]
    fn only_a_quiet_campaign_is_deleted() {
        for status in ["sending", "paused", "scheduled"] {
            assert!(delete_refusal(status).is_some(), "{status}");
        }
        for status in ["draft", "sent", "cancelled", "failed"] {
            assert_eq!(delete_refusal(status), None, "{status}");
        }
    }

    #[test]
    fn a_list_item_leaves_out_the_snapshot() {
        let mut campaign = row();
        campaign.html = Some("<p>hi</p>".to_owned());
        campaign.text_content = Some("hi".to_owned());
        let item = campaign_json(&campaign, false, Locale::EN);
        assert!(item.get("html").is_none() && item.get("textContent").is_none());
        assert_eq!(
            campaign_json(&campaign, true, Locale::EN)["html"],
            "<p>hi</p>"
        );
        assert_eq!(item["name"], "Spring");
        assert_eq!(item["status"], "draft");
        assert!(item["pauseReason"].is_null());
    }

    #[test]
    fn the_pause_reason_is_written_in_the_readers_language() {
        let mut campaign = row();
        campaign.status = "paused".to_owned();
        campaign.pause_reason = Some(policy::MANUAL_PAUSE.to_owned());
        let dutch = Locale::resolve([Some("nl")]);
        assert_eq!(
            campaign_json(&campaign, false, dutch)["pauseReason"],
            "Gepauzeerd door een teamlid"
        );
        assert_eq!(
            campaign_json(&campaign, true, Locale::EN)["pauseReason"],
            "Paused by a team member"
        );
    }

    #[test]
    fn the_event_names_the_campaign_without_its_content() {
        let event = campaign_event(&row());
        assert_eq!(event["id"], "bcmp_1");
        assert_eq!(event["status"], "draft");
        assert!(event.get("html").is_none() && event.get("document").is_none());
    }

    #[test]
    fn a_document_with_a_problem_is_refused_with_its_issues() {
        let bad = json!({ "version": 1, "blocks": [{ "id": "b1", "type": "nope", "props": {} }] });
        assert!(matches!(
            prepare_document(&bad),
            Err(DraftError::InvalidDocument(_))
        ));
        let empty = json!({ "version": 1, "blocks": [] });
        let (document, stored) = prepare_document(&empty).unwrap();
        assert_eq!(document.blocks.len(), 0);
        assert_eq!(stored["version"], 1);
    }

    #[test]
    fn a_document_over_the_limit_is_refused() {
        let big = json!({ "version": 1, "blocks": [], "pad": "x".repeat(MAX_DOCUMENT_BYTES) });
        assert!(matches!(
            prepare_document(&big),
            Err(DraftError::Refused(_))
        ));
    }
}
