//! `lib/notify.ts`: "assigned to you", in the background
//! (`executionCtx.waitUntil`), so a notification never slows down or fails
//! the response that caused it.

use weldsuite_catalogs::permission_keys as perm;
use weldsuite_db::{PgPool, TenantPermissionQueries};
use weldsuite_desk_domain::notify::{
    EntityKind, HelpdeskNotification, note_mention, ticket_assigned,
};
use weldsuite_notifications::{NewNotification, Notifier, create_and_deliver};
use weldsuite_permissions::{has_app_permission, resolve_effective_permissions};

use crate::{Caller, DeskState};

/// `notifyAssigned(c, params)`.
pub(crate) struct Assigned {
    /// The new assignee; none (an unassign) sends nothing.
    pub(crate) assignee_id: Option<String>,
    /// The assignee before the change; an unchanged assignee sends nothing.
    pub(crate) previous: Option<String>,
    pub(crate) kind: EntityKind,
    pub(crate) entity_id: String,
    pub(crate) subject: Option<String>,
    pub(crate) reference: Option<String>,
    /// Who made the change; `None` for the system.
    pub(crate) by: Option<String>,
}

/// `notifyAssigned`: nothing without an assignee or when it did not change.
pub(crate) fn assigned(state: &DeskState, caller: &Caller, params: Assigned) {
    let Some(assignee) = params.assignee_id.filter(|a| !a.is_empty()) else {
        return;
    };
    if Some(&assignee) == params.previous.as_ref() {
        return;
    }
    let db = caller.db.clone();
    let workspace = caller.clerk_org_id.clone();
    let state = state.clone();
    state.events.tracker().clone().spawn(async move {
        let notification = ticket_assigned(
            &db,
            &assignee,
            params.by.as_deref(),
            params.kind,
            &params.entity_id,
            params.subject.as_deref(),
            params.reference.as_deref(),
        )
        .await;
        match notification {
            Ok(Some(notification)) => deliver(&db, &state, &workspace, &notification).await,
            Ok(None) => {}
            Err(error) => {
                tracing::error!(%error, "[desk-api/notify] assignment notification failed");
            }
        }
    });
}

/// An internal note that names teammates.
pub(crate) struct NoteMention {
    pub(crate) author_id: String,
    pub(crate) conversation_id: String,
    pub(crate) subject: Option<String>,
    pub(crate) note: String,
}

/// Whether a member may read the conversations, as the routes' gate would say
/// for them in WeldDesk. Only an active member resolves to any permission.
async fn may_read_conversations(db: &PgPool, user_id: &str) -> bool {
    let queries = TenantPermissionQueries::new(db.clone());
    match resolve_effective_permissions(&queries, user_id).await {
        Ok(permissions) => {
            has_app_permission(&permissions, perm::CONVERSATIONS_READ, Some("welddesk"))
        }
        Err(error) => {
            tracing::error!(%error, "[desk-api/notify] resolving a mentioned member failed");
            false
        }
    }
}

/// The ids to check for a mention: each once, without the author.
fn mention_candidates(author: &str, mentions: Vec<String>) -> Vec<String> {
    let mut ids: Vec<String> = Vec::new();
    for id in mentions {
        if id != author && !ids.contains(&id) {
            ids.push(id);
        }
    }
    ids
}

/// Tell the teammates a note names, in the background. Returns those who get
/// nothing (not an active member, or no access to conversations), so the
/// author can be told.
pub(crate) async fn mentioned(
    state: &DeskState,
    caller: &Caller,
    note: NoteMention,
    mentions: Vec<String>,
) -> Vec<String> {
    let mut readers = Vec::new();
    let mut unnotified = Vec::new();
    for id in mention_candidates(&note.author_id, mentions) {
        if may_read_conversations(&caller.db, &id).await {
            readers.push(id);
        } else {
            unnotified.push(id);
        }
    }
    if !readers.is_empty() {
        let db = caller.db.clone();
        let workspace = caller.clerk_org_id.clone();
        let state = state.clone();
        state.events.tracker().clone().spawn(async move {
            for reader in &readers {
                let notification = note_mention(
                    &db,
                    reader,
                    &note.author_id,
                    &note.conversation_id,
                    note.subject.as_deref(),
                    &note.note,
                )
                .await;
                deliver(&db, &state, &workspace, &notification).await;
            }
        });
    }
    unnotified
}

/// `createAndDeliverNotification` (`@weldsuite/notifications`): the in-app
/// row, its realtime publish, and email/push as the member's preferences
/// say. A failure is logged, as the worker's `.catch` does.
async fn deliver(
    db: &weldsuite_db::PgPool,
    state: &DeskState,
    workspace: &str,
    notification: &HelpdeskNotification,
) {
    deliver_with(db, &notifier(state), workspace, notification).await;
}

/// Where a request's notifications go out (`c.env` as `NotificationEnv`):
/// in-app over realtime, and system mail.
pub(crate) fn notifier(state: &DeskState) -> Notifier {
    Notifier {
        realtime: state.realtime.clone(),
        presence: None,
        mail: state.mail.clone(),
        http: state.push_http.clone(),
        apns: None,
    }
}

/// [`deliver`] through the given channels (the SLA sweep's, outside a
/// request).
pub(crate) async fn deliver_with(
    db: &weldsuite_db::PgPool,
    notifier: &Notifier,
    workspace: &str,
    notification: &HelpdeskNotification,
) {
    let data = notification
        .data
        .as_object()
        .map(|fields| {
            fields
                .iter()
                .filter_map(|(key, value)| value.as_str().map(|v| (key.clone(), v.to_owned())))
                .collect()
        })
        .unwrap_or_default();
    let params = NewNotification {
        workspace_id: workspace.to_owned(),
        user_id: notification.user_id.clone(),
        title: notification.title.clone(),
        body: notification.body.clone(),
        category: notification.category.to_owned(),
        notification_type: notification.notification_type.to_owned(),
        entity_type: notification.entity_type.to_owned(),
        entity_id: notification.entity_id.clone(),
        action_url: notification.action_url.clone(),
        severity: notification.severity.to_owned(),
        actor_type: Some(notification.actor_type.to_owned()),
        actor_id: notification.actor_id.clone(),
        data,
        ..NewNotification::default()
    };
    if let Err(error) = create_and_deliver(db, notifier, &params).await {
        tracing::error!(%error, kind = notification.notification_type, "[desk-api/notify] notification failed");
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_mention_is_checked_once_and_never_for_its_author() {
        let mentions = vec!["a".into(), "me".into(), "b".into(), "a".into()];
        assert_eq!(mention_candidates("me", mentions), vec!["a", "b"]);
    }
}
