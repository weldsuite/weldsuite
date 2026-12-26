//! `weldsuite cron mail-follow-ups` (every minute): the "remind me if nobody
//! replies" reminders that came due
//! ([`weldsuite_mail_domain::follow_ups`]). Each puts its mail back on top of
//! the inbox and tells the person who set it. Only the workspaces the
//! `mail_follow_up` due index lists are opened (ADR DATA-008).

use std::sync::Mutex;

use time::{Duration, OffsetDateTime};
use weldsuite_catalogs::entity_events::EMAIL_FOLLOW_UP_DUE;
use weldsuite_db::PgPool;
use weldsuite_db::due_index::{SweepResult, run_sweep};
use weldsuite_events::{EntityEvent, EntityEventPublisher, EventContext, EventSource};
use weldsuite_mail_domain::follow_ups::{
    FOLLOW_UP_KIND, Fired, fire_due, fired_event_data, next_due_at,
};
use weldsuite_notifications::{NewNotification, Notifier, create_and_deliver};

use super::purge::SweepTenants;

/// A workspace that failed is retried after ten minutes.
const RETRY_AFTER: Duration = Duration::minutes(10);
/// How many due workspaces one tick opens at most.
const SWEEP_LIMIT: i64 = 200;

/// One tick: the due-index sweep and how many reminders came due.
#[derive(Debug, Default, Clone, Copy, PartialEq, Eq)]
pub struct FollowUpTick {
    pub sweep: SweepResult,
    pub fired: usize,
}

/// The notification of a reminder that came due.
fn notification(org_id: &str, fired: &Fired) -> NewNotification {
    let subject = fired
        .subject
        .as_deref()
        .map(str::trim)
        .filter(|subject| !subject.is_empty())
        .unwrap_or("(No subject)");
    NewNotification {
        workspace_id: org_id.to_owned(),
        clerk_org_id: Some(org_id.to_owned()),
        user_id: fired.user_id.clone(),
        title: "No reply yet".to_owned(),
        body: subject.chars().take(255).collect(),
        category: "mail".to_owned(),
        notification_type: "email_follow_up_due".to_owned(),
        entity_type: "email".to_owned(),
        entity_id: fired.message_id.clone(),
        action_url: format!("/weldmail/{}/inbox/{}", fired.account_id, fired.message_id),
        severity: "info".to_owned(),
        actor_type: Some("system".to_owned()),
        exclude_email: true,
        data: vec![
            ("emailId".to_owned(), fired.message_id.clone()),
            ("emailAccountId".to_owned(), fired.account_id.clone()),
        ],
        ..NewNotification::default()
    }
}

/// Fires one workspace's due reminders; how many.
pub async fn sweep_workspace(
    db: &PgPool,
    org_id: &str,
    events: &EntityEventPublisher,
    notifier: &Notifier,
    now: OffsetDateTime,
) -> Result<usize, String> {
    let fired = fire_due(db, now).await.map_err(|error| error.to_string())?;
    let context = EventContext::new(org_id, "system", EventSource::System);
    for reminder in &fired {
        events
            .publish_and_wait(
                &context,
                EntityEvent::new(
                    EMAIL_FOLLOW_UP_DUE,
                    &reminder.id,
                    fired_event_data(reminder),
                ),
            )
            .await;
        if let Err(error) = create_and_deliver(db, notifier, &notification(org_id, reminder)).await
        {
            tracing::error!(%error, user = %reminder.user_id, "[MailFollowUps] could not notify");
        }
    }
    Ok(fired.len())
}

/// One tick: the due workspaces of the master database's index, each swept
/// and re-scheduled at its next reminder.
pub async fn run_follow_ups(
    master: &PgPool,
    tenants: &SweepTenants,
    events: &EntityEventPublisher,
    notifier: &Notifier,
    now: OffsetDateTime,
) -> FollowUpTick {
    let total = Mutex::new(0);
    let sweep = run_sweep(
        master,
        FOLLOW_UP_KIND,
        now,
        SWEEP_LIMIT,
        Some(RETRY_AFTER),
        |workspace_id, now| {
            let tenants = tenants.clone();
            let total = &total;
            async move {
                let (db, org_id) = tenants(workspace_id).await?;
                let fired = sweep_workspace(&db, &org_id, events, notifier, now).await?;
                if let Ok(mut total) = total.lock() {
                    *total += fired;
                }
                next_due_at(&db).await.map_err(|error| error.to_string())
            }
        },
    )
    .await;
    FollowUpTick {
        sweep,
        fired: total.into_inner().unwrap_or_default(),
    }
}

#[cfg(test)]
mod tests;
