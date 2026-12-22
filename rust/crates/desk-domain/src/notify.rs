//! WeldDesk's notification helpers (`@weldsuite/notifications`,
//! `helpers/helpdesk.ts`): a conversation or ticket was assigned to a
//! teammate, and a customer replied on one a teammate owns.
//!
//! Both honour the workspace's helpdesk notification settings
//! (`helpdesk_settings.notifications.notifyOnAssignment` /
//! `notifyOnCustomerReply`); a missing row or key counts as on. This module
//! decides whether to notify and builds the notification; delivering it
//! (the `notifications` row, in-app, email, push) is
//! `createAndDeliverNotification`, the shared notifications crate.

use sea_orm::sea_query::{Expr, Func};
use sea_orm::{ColumnTrait, DbErr, EntityTrait, QueryFilter, QuerySelect};
use serde_json::{Value, json};
use weldsuite_db::{PgPool, orm};
use weldsuite_schema::tenant::{helpdesk_settings, workspace_members};

/// What the notification points at.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum EntityKind {
    Conversation,
    Ticket,
}

impl EntityKind {
    fn noun(self) -> &'static str {
        match self {
            Self::Conversation => "conversation",
            Self::Ticket => "ticket",
        }
    }

    /// `actionUrlFor`.
    pub fn action_url(self, id: &str) -> String {
        match self {
            Self::Ticket => format!("/welddesk/tickets/{id}"),
            Self::Conversation => format!("/welddesk/inbox/{id}"),
        }
    }

    /// `entityTypeFor`.
    pub fn entity_type(self) -> &'static str {
        match self {
            Self::Ticket => "ticket",
            Self::Conversation => "desk_conversation",
        }
    }

    /// The push data (`{ ticketId }` / `{ conversationId }`).
    pub fn data(self, id: &str) -> Value {
        match self {
            Self::Ticket => json!({ "ticketId": id }),
            Self::Conversation => json!({ "conversationId": id }),
        }
    }
}

/// A helpdesk notification to deliver (`CreateNotificationParams`).
#[derive(Debug, Clone, PartialEq)]
pub struct HelpdeskNotification {
    pub user_id: String,
    pub title: String,
    pub body: String,
    /// Always `helpdesk`.
    pub category: &'static str,
    pub notification_type: &'static str,
    pub entity_type: &'static str,
    pub entity_id: String,
    pub action_url: String,
    pub severity: &'static str,
    pub actor_type: &'static str,
    pub actor_id: Option<String>,
    pub data: Value,
}

/// `helpdeskPreview(text, max)`: whitespace collapsed, cut to `max`
/// characters (UTF-16 units) with an ellipsis.
pub fn preview(text: Option<&str>, max: usize) -> String {
    let flat = text
        .unwrap_or_default()
        .split(|c: char| c.is_whitespace())
        .filter(|part| !part.is_empty())
        .collect::<Vec<_>>()
        .join(" ");
    let units: Vec<u16> = flat.encode_utf16().collect();
    if units.len() <= max {
        return flat;
    }
    let cut = String::from_utf16_lossy(&units[..max - 1]);
    format!("{}…", cut.trim_end())
}

/// `loadHelpdeskNotificationSettings` + `isHelpdeskNotificationEnabled`:
/// on unless the stored settings say `false`.
async fn enabled(db: &PgPool, key: &str) -> Result<bool, DbErr> {
    let row: Option<Option<Value>> = helpdesk_settings::Entity::find()
        .select_only()
        .column(helpdesk_settings::Column::Notifications)
        .filter(helpdesk_settings::Column::DeletedAt.is_null())
        .into_tuple()
        .one(&orm(db))
        .await?;
    Ok(row
        .flatten()
        .is_none_or(|settings| settings[key] != Value::Bool(false)))
}

/// `memberName(db, userId)`: the member's trimmed name, if any; a failed
/// lookup is no name.
async fn member_name(db: &PgPool, user_id: &str) -> Option<String> {
    let row: Result<Option<Option<String>>, DbErr> = workspace_members::Entity::find()
        .select_only()
        .column(workspace_members::Column::Name)
        .filter(workspace_members::Column::UserId.eq(user_id))
        .into_tuple()
        .one(&orm(db))
        .await;
    match row {
        Ok(name) => name
            .flatten()
            .map(|n| n.trim().to_owned())
            .filter(|n| !n.is_empty()),
        Err(error) => {
            tracing::error!(%error, "[Notifications] Failed to resolve member name");
            None
        }
    }
}

/// `sendTicketAssignedNotification`, up to the delivery: the notification,
/// or `None` when nothing is sent (no assignee, a self-assignment, the
/// workspace turned `notifyOnAssignment` off).
#[allow(clippy::too_many_arguments)]
pub async fn ticket_assigned(
    db: &PgPool,
    assignee_id: &str,
    assigned_by: Option<&str>,
    kind: EntityKind,
    entity_id: &str,
    subject: Option<&str>,
    reference: Option<&str>,
) -> Result<Option<HelpdeskNotification>, DbErr> {
    if assignee_id.is_empty() || Some(assignee_id) == assigned_by {
        return Ok(None);
    }
    if !enabled(db, "notifyOnAssignment").await? {
        return Ok(None);
    }
    let assigner = match assigned_by {
        Some(user) => member_name(db, user).await,
        None => None,
    };
    let noun = kind.noun();
    let label = Some(preview(subject, 120))
        .filter(|l| !l.is_empty())
        .or_else(|| {
            reference
                .map(str::trim)
                .filter(|r| !r.is_empty())
                .map(str::to_owned)
        })
        .unwrap_or_else(|| format!("a {noun}"));
    let body = match assigner {
        Some(name) => format!("{name} assigned \"{label}\" to you"),
        None => format!("\"{label}\" was assigned to you"),
    };
    Ok(Some(HelpdeskNotification {
        user_id: assignee_id.to_owned(),
        title: match kind {
            EntityKind::Ticket => "Ticket assigned to you".to_owned(),
            EntityKind::Conversation => "Conversation assigned to you".to_owned(),
        },
        body,
        category: "helpdesk",
        notification_type: "ticket_assigned",
        entity_type: kind.entity_type(),
        entity_id: entity_id.to_owned(),
        action_url: kind.action_url(entity_id),
        severity: "info",
        actor_type: if assigned_by.is_some() {
            "user"
        } else {
            "system"
        },
        actor_id: assigned_by.map(str::to_owned),
        data: kind.data(entity_id),
    }))
}

/// `PREVIEW_MAX`: the default length of `helpdeskPreview`.
pub const PREVIEW_MAX: usize = 180;

/// A teammate named with "@" in a conversation's internal note.
pub async fn note_mention(
    db: &PgPool,
    user_id: &str,
    author_id: &str,
    conversation_id: &str,
    subject: Option<&str>,
    note: &str,
) -> HelpdeskNotification {
    let author = member_name(db, author_id)
        .await
        .unwrap_or_else(|| "Someone".to_owned());
    mention_notification(user_id, &author, author_id, conversation_id, subject, note)
}

fn mention_notification(
    user_id: &str,
    author: &str,
    author_id: &str,
    conversation_id: &str,
    subject: Option<&str>,
    note: &str,
) -> HelpdeskNotification {
    let kind = EntityKind::Conversation;
    let label = preview(subject, 120);
    let title = if label.is_empty() {
        format!("{author} mentioned you in a conversation")
    } else {
        format!("{author} mentioned you on \"{label}\"")
    };
    HelpdeskNotification {
        user_id: user_id.to_owned(),
        title: preview(Some(&title), 255),
        body: preview(Some(note), PREVIEW_MAX),
        category: "helpdesk",
        notification_type: "mention",
        entity_type: kind.entity_type(),
        entity_id: conversation_id.to_owned(),
        action_url: kind.action_url(conversation_id),
        severity: "info",
        actor_type: "user",
        actor_id: Some(author_id.to_owned()),
        data: kind.data(conversation_id),
    }
}

/// `sendTicketReplyNotification`, up to the delivery: the notification for
/// the assignee when a customer replied, or `None` (no assignee, the
/// workspace turned `notifyOnCustomerReply` off).
#[allow(clippy::too_many_arguments)]
pub async fn customer_reply(
    db: &PgPool,
    assignee_id: Option<&str>,
    kind: EntityKind,
    entity_id: &str,
    customer_name: &str,
    customer_contact_id: Option<&str>,
    message_body: Option<&str>,
    subject: Option<&str>,
) -> Result<Option<HelpdeskNotification>, DbErr> {
    let Some(assignee) = assignee_id.filter(|a| !a.is_empty()) else {
        return Ok(None);
    };
    if !enabled(db, "notifyOnCustomerReply").await? {
        return Ok(None);
    }
    let who = weldsuite_kit::validation::js_trim(customer_name);
    let who = if who.is_empty() { "A customer" } else { who };
    let body = [
        preview(message_body, PREVIEW_MAX),
        preview(subject, PREVIEW_MAX),
    ]
    .into_iter()
    .find(|p| !p.is_empty())
    .unwrap_or_else(|| "New reply".to_owned());
    let contact = customer_contact_id.filter(|c| !c.is_empty());
    Ok(Some(HelpdeskNotification {
        user_id: assignee.to_owned(),
        title: format!("{who} replied"),
        body,
        category: "helpdesk",
        notification_type: "ticket_reply",
        entity_type: kind.entity_type(),
        entity_id: entity_id.to_owned(),
        action_url: kind.action_url(entity_id),
        severity: "info",
        actor_type: if contact.is_some() {
            "contact"
        } else {
            "system"
        },
        actor_id: contact.map(str::to_owned),
        data: kind.data(entity_id),
    }))
}

/// Cap on the team-wide SLA fallback (`MAX_SLA_RECIPIENTS`).
const MAX_SLA_RECIPIENTS: i64 = 200;

/// `slaRecipients(db, assigneeId)`: the assignee, else every active
/// internal teammate who can work the inbox.
async fn sla_recipients(db: &PgPool, assignee_id: Option<&str>) -> Result<Vec<String>, DbErr> {
    use workspace_members::Column;
    if let Some(assignee) = assignee_id.filter(|a| !a.is_empty()) {
        return Ok(vec![assignee.to_owned()]);
    }
    let rows: Vec<String> = workspace_members::Entity::find()
        .select_only()
        .column(Column::UserId)
        .filter(crate::upper_is(Column::Status, "ACTIVE"))
        .filter(crate::upper_is(Column::MemberType, "INTERNAL"))
        .filter(sea_orm::ExprTrait::ne(
            Expr::from(Func::upper(Expr::col(Column::Role))),
            "VIEWER",
        ))
        .limit(u64::try_from(MAX_SLA_RECIPIENTS).unwrap_or(0))
        .into_tuple()
        .all(&orm(db))
        .await?;
    let mut out: Vec<String> = Vec::new();
    for user_id in rows {
        if !out.contains(&user_id) {
            out.push(user_id);
        }
    }
    Ok(out)
}

/// An SLA warning or breach to tell the team about.
pub struct SlaAlert<'a> {
    /// `warning` or `breach`.
    pub kind: &'a str,
    /// `first_response`, `next_response` or `resolution`.
    pub metric: &'a str,
    pub conversation_id: &'a str,
    pub assignee_id: Option<&'a str>,
    pub subject: Option<&'a str>,
    /// `#318`.
    pub reference: Option<&'a str>,
    /// ISO.
    pub due_at: Option<String>,
}

/// `sendDeskSlaNotification`, up to the delivery: one notification per
/// recipient (the assignee, or the whole team when unassigned), or none
/// when the workspace turned `notifyOnSLABreach` off.
pub async fn sla_alert(
    db: &PgPool,
    alert: &SlaAlert<'_>,
) -> Result<Vec<HelpdeskNotification>, DbErr> {
    if !enabled(db, "notifyOnSLABreach").await? {
        return Ok(Vec::new());
    }
    let recipients = sla_recipients(db, alert.assignee_id).await?;
    let label = Some(preview(alert.subject, 120))
        .filter(|l| !l.is_empty())
        .or_else(|| {
            alert
                .reference
                .map(weldsuite_kit::validation::js_trim)
                .filter(|r| !r.is_empty())
                .map(str::to_owned)
        })
        .unwrap_or_else(|| "a conversation".to_owned());
    let metric_label = match alert.metric {
        "first_response" => "First response",
        "next_response" => "Next response",
        _ => "Resolution",
    };
    let breach = alert.kind == "breach";
    let title = if breach {
        format!("SLA breached: {metric_label}")
    } else {
        format!("SLA due soon: {metric_label}")
    };
    let lower = metric_label.to_lowercase();
    let body = if breach {
        format!("\"{label}\" missed its {lower} target")
    } else {
        format!("\"{label}\" reaches its {lower} target soon")
    };
    let mut data = serde_json::Map::new();
    data.insert("conversationId".to_owned(), json!(alert.conversation_id));
    data.insert("metric".to_owned(), json!(alert.metric));
    if let Some(due_at) = &alert.due_at {
        data.insert("dueAt".to_owned(), json!(due_at));
    }
    let kind = EntityKind::Conversation;
    Ok(recipients
        .into_iter()
        .map(|user_id| HelpdeskNotification {
            user_id,
            title: title.clone(),
            body: body.clone(),
            category: "helpdesk",
            notification_type: if breach {
                "sla_breached"
            } else {
                "sla_warning"
            },
            entity_type: kind.entity_type(),
            entity_id: alert.conversation_id.to_owned(),
            action_url: kind.action_url(alert.conversation_id),
            severity: if breach { "error" } else { "warning" },
            actor_type: "system",
            actor_id: None,
            data: Value::Object(data.clone()),
        })
        .collect())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn previews_collapse_and_cut() {
        assert_eq!(preview(Some("  a \n b  "), 180), "a b");
        assert_eq!(preview(None, 10), "");
        assert_eq!(preview(Some("abcdefghijkl"), 5), "abcd…");
        assert_eq!(preview(Some("abc defghijkl"), 5), "abc…");
    }

    #[test]
    fn a_mention_names_the_author_and_opens_the_conversation() {
        let sent = mention_notification("u2", "Ann", "u1", "conv_1", Some("Broken"), "@Bo  look");
        assert_eq!(sent.title, "Ann mentioned you on \"Broken\"");
        assert_eq!(sent.body, "@Bo look");
        assert_eq!(sent.notification_type, "mention");
        assert_eq!(sent.action_url, "/welddesk/inbox/conv_1");

        let untitled = mention_notification("u2", "Ann", "u1", "conv_1", None, "hi");
        assert_eq!(untitled.title, "Ann mentioned you in a conversation");
    }
}
