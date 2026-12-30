//! The realtime subscriber: `entity-realtime-consumer.ts` in
//! realtime-worker. Every entity event becomes a `WorkspaceHub` publish on
//! the workspace's channel, through the realtime port (Valkey pub/sub on
//! Kubernetes), which the WebSocket gateway fans out to the browsers. The
//! payload is what `RealtimePublisher.publish` POSTs to `/publish/workspace`
//! (`RealtimeMessage::workspace`): topic = entity type, event = action.
//!
//! When the event names `accessUserIds`, they ride along as
//! `data._access.userIds`, so only those users get it. Delivery is
//! at-least-once; a duplicate frame is acceptable (EVT-002).
//!
//! The whole workspace gets a frame, so in a workspace of private people one
//! about a Drive item carries ids only: a private file's name is its maker's
//! alone (`weldsuite_core_domain::audit_privacy`). The apps refetch on such
//! a frame and read nothing else from it. The same goes for a task from
//! WeldHR, whose title says who is joining or leaving, and for a record that
//! is its owner's or participants' own (mail, calendar, meetings, HR, banking,
//! documents and chat).

use std::sync::Arc;

use serde_json::{Map, Value, json};
use weldsuite_core_domain::audit_privacy::is_drive_entity;
use weldsuite_db::is_personal_workspace;
use weldsuite_flow_domain::hr_tasks::HR_TASK_ID_PREFIX;
use weldsuite_ports::{
    BatchHandler, BoxFuture, Delivery, Disposition, DynRealtimePublisher, RealtimeMessage,
};

use crate::event::HubEvent;
use crate::tenants::Tenants;

/// Records that are not the whole workspace's to read, besides `hr_*` and
/// `bank_*`.
const IDS_ONLY: &[&str] = &[
    "email",
    "email_follow_up",
    "email_rule",
    "mail_account",
    "mail_attachment",
    "mail_draft",
    "mail_folder",
    "mail_label",
    "mail_signature",
    "mail_subscription",
    "calendar",
    "calendar_booking",
    "calendar_event",
    "calendar_share",
    "meeting",
    "meeting_bot_session",
    "meeting_message",
    "meeting_session",
    "meeting_waitlist",
    "transcription",
    "legal_entity_bank_account",
    "payroll_connection",
    "payroll_import",
    "helpdesk_conversation_message",
    "helpdesk_message",
    "doc",
    "doc_version",
    "sheet",
    "sheet_data_source",
    "sheet_version",
    "board",
    "board_version",
    "presentation",
    "presentation_poll_response",
    "presentation_show",
    "presentation_version",
    "chat_channel",
    "chat_message",
    "personal_task",
];

/// Does a frame about this type of record carry ids only?
fn ids_only(entity_type: &str) -> bool {
    entity_type.starts_with("hr_")
        || entity_type.starts_with("bank_")
        || IDS_ONLY.contains(&entity_type)
}

/// The realtime publish for `event` on the hub named `hub_key`, or `None`
/// for an event without a workspace.
pub fn realtime_message(event: &HubEvent, hub_key: &str) -> RealtimeMessage {
    message_with(event, hub_key, event.data_value())
}

/// [`realtime_message`] with `data` in place of the event's.
fn message_with(event: &HubEvent, hub_key: &str, data: Value) -> RealtimeMessage {
    let data = match &event.access_user_ids {
        Some(ids) if !ids.is_empty() => {
            let mut spread = js_spread(data);
            spread.insert("_access".to_owned(), json!({ "userIds": ids }));
            Value::Object(spread)
        }
        _ => data,
    };
    let user_id = event
        .metadata
        .user_id
        .as_deref()
        .filter(|id| !id.is_empty())
        .unwrap_or("system");
    RealtimeMessage::workspace(hub_key, &event.entity_type, &event.action, data, user_id)
}

/// `{ ...(value as object) }`: an object's entries, an array's or a string's
/// by index, nothing for anything else.
fn js_spread(value: Value) -> Map<String, Value> {
    match value {
        Value::Object(map) => map,
        Value::Array(items) => items
            .into_iter()
            .enumerate()
            .map(|(index, item)| (index.to_string(), item))
            .collect(),
        Value::String(text) => text
            .encode_utf16()
            .enumerate()
            .map(|(index, unit)| {
                (
                    index.to_string(),
                    Value::String(String::from_utf16_lossy(&[unit])),
                )
            })
            .collect(),
        _ => Map::new(),
    }
}

/// The realtime subscriber.
#[derive(Clone)]
pub struct RealtimeSubscriber {
    tenants: Arc<dyn Tenants>,
    realtime: Arc<dyn DynRealtimePublisher>,
}

impl std::fmt::Debug for RealtimeSubscriber {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("RealtimeSubscriber").finish_non_exhaustive()
    }
}

impl RealtimeSubscriber {
    pub fn new(tenants: Arc<dyn Tenants>, realtime: Arc<dyn DynRealtimePublisher>) -> Self {
        Self { tenants, realtime }
    }

    /// Is this about a record that only some may read ([`ids_only`]), a task
    /// from WeldHR, or a Drive item of private people?
    /// Also when the workspace cannot be looked up: the frame goes out all the
    /// same, with less in it.
    async fn names_may_be_private(&self, event: &HubEvent) -> bool {
        if ids_only(&event.entity_type) || event.entity_id.starts_with(HR_TASK_ID_PREFIX) {
            return true;
        }
        if !is_drive_entity(&event.entity_type) {
            return false;
        }
        match self.tenants.tenant(&event.metadata.workspace_id).await {
            Ok(tenant) => is_personal_workspace(&tenant.db),
            Err(error) => {
                tracing::warn!(%error, event_id = event.id, "realtime: workspace not resolved; sending ids only");
                true
            }
        }
    }

    /// `handleEntityRealtimeMessage`: publish, or say why not.
    pub async fn handle_one(&self, delivery: &Delivery) -> Disposition {
        let event = match HubEvent::parse(&delivery.payload) {
            Ok(event) => event,
            Err(error) => {
                tracing::error!(%error, subject = delivery.subject, "realtime: not an entity event; dropped");
                return Disposition::Ack;
            }
        };
        if event.metadata.workspace_id.is_empty() {
            tracing::warn!(
                event_id = event.id,
                "realtime: skipping event, missing workspaceId"
            );
            return Disposition::Ack;
        }
        let hub_key = match self.tenants.hub_key(&event.metadata.workspace_id).await {
            Ok(key) => key,
            Err(error) => {
                return Disposition::retry(format!("cannot find the workspace hub: {error}"));
            }
        };
        let message = if self.names_may_be_private(&event).await {
            message_with(&event, &hub_key, event.data_ids())
        } else {
            realtime_message(&event, &hub_key)
        };
        match self.realtime.publish_boxed(&message).await {
            Ok(()) => Disposition::Ack,
            Err(error) => Disposition::retry(format!(
                "WorkspaceHub publish failed for {}: {error}",
                event.event_type
            )),
        }
    }
}

impl BatchHandler for RealtimeSubscriber {
    fn handle<'a>(&'a self, batch: &'a [Delivery]) -> BoxFuture<'a, Vec<Disposition>> {
        Box::pin(async move {
            let mut out = Vec::with_capacity(batch.len());
            for delivery in batch {
                out.push(self.handle_one(delivery).await);
            }
            out
        })
    }
}

#[cfg(test)]
mod tests {
    use sqlx::postgres::{PgConnectOptions, PgPoolOptions};
    use weldsuite_db::PERSONAL_APPLICATION_NAME;
    use weldsuite_ports::RecordingRealtime;

    use super::*;
    use crate::tenants::{ResolvedTenant, TenantError};

    #[test]
    fn access_lists_ride_in_data() {
        let event = HubEvent::parse(
            br#"{"id":"evt_1","entityType":"ticket","action":"updated","data":{"id":"t1"},"accessUserIds":["u2"],"metadata":{"workspaceId":"org_1","userId":""}}"#,
        )
        .expect("parses");
        let message = realtime_message(&event, "org_1");
        assert_eq!(message.channel, "workspace:org_1");
        assert_eq!(
            message.payload,
            json!({
                "workspaceId": "org_1",
                "topic": "ticket",
                "event": "updated",
                "data": { "id": "t1", "_access": { "userIds": ["u2"] } },
                "userId": "system",
            })
        );
    }

    /// A workspace whose database pool says whether it is private people's;
    /// `None` cannot be looked up.
    struct Plan(Option<&'static str>);

    impl Tenants for Plan {
        fn tenant<'a>(
            &'a self,
            reference: &'a str,
        ) -> BoxFuture<'a, Result<ResolvedTenant, TenantError>> {
            let found = self.0.map(|name| ResolvedTenant {
                workspace_id: reference.to_owned(),
                clerk_org_id: None,
                db: PgPoolOptions::new()
                    .connect_lazy_with(PgConnectOptions::new().application_name(name)),
            });
            Box::pin(std::future::ready(found.ok_or(TenantError::NotFound)))
        }

        fn hub_key<'a>(&'a self, reference: &'a str) -> BoxFuture<'a, Result<String, TenantError>> {
            Box::pin(std::future::ready(Ok(reference.to_owned())))
        }
    }

    /// The `data` published for an event about `entity_type`.
    async fn published(plan: Option<&'static str>, entity_type: &str) -> Value {
        published_for(plan, entity_type, "x1").await
    }

    async fn published_for(plan: Option<&'static str>, entity_type: &str, id: &str) -> Value {
        let hub = Arc::new(RecordingRealtime::new());
        let event = json!({
            "id": "evt_1", "entityType": entity_type, "entityId": id, "action": "updated",
            "data": { "id": id, "folderId": null, "projectId": "p1", "name": "diary.txt", "fileSize": 3 },
            "metadata": { "workspaceId": "org_1", "userId": "u1" },
        });
        let delivery = Delivery {
            subject: format!("entity-events.{entity_type}.updated"),
            payload: event.to_string().into(),
            attempt: 1,
            deferrals: 0,
        };
        let done = RealtimeSubscriber::new(Arc::new(Plan(plan)), hub.clone())
            .handle_one(&delivery)
            .await;
        assert_eq!(done, Disposition::Ack);
        let messages = hub.messages();
        assert_eq!(messages.len(), 1);
        messages[0].payload["data"].clone()
    }

    #[tokio::test]
    async fn private_peoples_file_names_stay_out() {
        let ids = json!({ "id": "x1", "folderId": null, "projectId": "p1" });
        let family = Some(PERSONAL_APPLICATION_NAME);
        for entity_type in ["file", "folder"] {
            assert_eq!(published(family, entity_type).await, ids, "{entity_type}");
            assert_eq!(published(None, entity_type).await, ids, "{entity_type}");
            let business = published(Some("weldsuite"), entity_type).await;
            assert_eq!(business["name"], "diary.txt", "{entity_type}");
            assert_eq!(business["fileSize"], 3, "{entity_type}");
        }
        assert_eq!(published(family, "company").await["name"], "diary.txt");
    }

    #[tokio::test]
    async fn a_record_that_is_not_the_whole_workspaces_goes_out_as_ids() {
        let ids = json!({ "id": "x1", "folderId": null, "projectId": "p1" });
        let business = Some("weldsuite");
        for entity_type in [
            "mail_draft",
            "email",
            "calendar_event",
            "meeting_message",
            "hr_payslip",
            "bank_transaction",
            "helpdesk_message",
            "sheet",
            "doc_version",
            "chat_message",
        ] {
            assert_eq!(published(business, entity_type).await, ids, "{entity_type}");
        }
        for entity_type in ["company", "desk_message", "email_template", "project"] {
            let data = published(business, entity_type).await;
            assert_eq!(data["name"], "diary.txt", "{entity_type}");
        }
    }

    #[tokio::test]
    async fn a_task_from_weldhr_goes_out_without_its_title() {
        let business = Some("weldsuite");
        let hr = published_for(business, "project_task", "task_hr_1").await;
        assert_eq!(
            hr,
            json!({ "id": "task_hr_1", "folderId": null, "projectId": "p1" })
        );
        let task = published_for(business, "project_task", "task_1").await;
        assert_eq!(task["name"], "diary.txt");
    }

    #[test]
    fn spreading_follows_javascript() {
        assert_eq!(
            Value::Object(js_spread(json!("ab"))),
            json!({ "0": "a", "1": "b" })
        );
        assert_eq!(Value::Object(js_spread(json!(null))), json!({}));
    }
}
