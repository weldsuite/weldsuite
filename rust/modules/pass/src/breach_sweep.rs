//! `weldsuite cron pass-leak-check` (daily): the weekly leak check of the
//! workspaces the `pass_leak_check` due index lists (ADR PASS-014). It tells
//! each teammate how many logins they can open have a leaked password.
//!
//! A workspace joins the index when an admin switches Have I Been Pwned on
//! (`/api/outside-eu-services`) or someone opens a report that checks it,
//! and leaves it when the service is off.

use std::sync::{Arc, Mutex};

use sea_orm::{ColumnTrait, EntityTrait, QueryFilter, QueryOrder, QuerySelect};
use time::{Duration, OffsetDateTime};
use weldsuite_db::due_index::{SweepResult, run_sweep};
use weldsuite_db::{PgPool, orm};
use weldsuite_i18n::Locale;
use weldsuite_notifications::{NewNotification, Notifier, create_and_deliver};
use weldsuite_outside_eu::PASS_LEAK_CHECK_KIND;
use weldsuite_ports::BoxFuture;
use weldsuite_schema::tenant::{notifications, user_preferences, workspace_settings};

use crate::breaches::{allowed, check_workspace};
use crate::{PassError, PassResult, PassState};

/// Opens a workspace's tenant database outside a request: the database and
/// the org id its vaults are kept under.
pub type SweepTenants =
    Arc<dyn Fn(String) -> BoxFuture<'static, Result<(PgPool, String), String>> + Send + Sync>;

/// How often a workspace is checked: new leaks are added all the time.
pub(crate) const EVERY: Duration = Duration::days(7);
/// A teammate whose count didn't grow is reminded after this long.
const REMIND_AFTER: Duration = Duration::days(30);
/// A workspace that failed, or wasn't checked whole, is tried again the next day.
const RETRY_AFTER: Duration = Duration::hours(20);
/// How many workspaces one tick opens at most.
const SWEEP_LIMIT: i64 = 500;
/// How long one workspace's check may take.
const BUDGET: std::time::Duration = std::time::Duration::from_secs(300);

const NOTIFICATION_TYPE: &str = "weldpass_leaked_passwords";

/// One tick: the due-index sweep and how many people were told.
#[derive(Debug, Default, Clone, Copy, PartialEq, Eq)]
pub struct LeakTick {
    pub sweep: SweepResult,
    pub notified: usize,
}

/// One tick over the due workspaces.
pub async fn run_leak_check(
    master: &PgPool,
    tenants: &SweepTenants,
    state: &PassState,
    notifier: &Notifier,
    now: OffsetDateTime,
) -> LeakTick {
    let total = Mutex::new(0);
    let sweep = run_sweep(
        master,
        PASS_LEAK_CHECK_KIND,
        now,
        SWEEP_LIMIT,
        Some(RETRY_AFTER),
        |workspace_id, now| {
            let tenants = tenants.clone();
            let total = &total;
            async move {
                let (db, org) = tenants(workspace_id).await?;
                let (next, told) = sweep_workspace(&db, &org, state, notifier, now)
                    .await
                    .map_err(describe)?;
                if let Ok(mut total) = total.lock() {
                    *total += told;
                }
                Ok::<_, String>(next)
            }
        },
    )
    .await;
    LeakTick {
        sweep,
        notified: total.into_inner().unwrap_or_default(),
    }
}

fn describe(error: PassError) -> String {
    match error {
        PassError::Internal(message) => message,
        PassError::Envelope(error) => error.to_string(),
        _ => "the leak check failed".to_owned(),
    }
}

/// Check one workspace and tell the people it concerns: when it is due next
/// (`None` when it may not be checked) and how many were told.
pub(crate) async fn sweep_workspace(
    db: &PgPool,
    org: &str,
    state: &PassState,
    notifier: &Notifier,
    now: OffsetDateTime,
) -> PassResult<(Option<OffsetDateTime>, usize)> {
    if !allowed(state, db).await? {
        return Ok((None, 0));
    }
    let leaks = check_workspace(db, Some(org), &state.root_keys, &state.http, BUDGET).await?;
    let mut told = 0;
    for (user, count) in leaks.by_member.iter().filter(|(_, count)| **count > 0) {
        if !worth_telling(last_told(db, user).await?, *count, now) {
            continue;
        }
        let locale = locale_of(db, user).await?;
        match create_and_deliver(db, notifier, &notification(org, user, *count, locale)).await {
            Ok(Some(_)) => told += 1,
            Ok(None) => {}
            Err(error) => tracing::error!(%error, user, "[weldpass] could not tell about leaks"),
        }
    }
    let next = now + if leaks.complete { EVERY } else { RETRY_AFTER };
    Ok((Some(next), told))
}

/// Tell someone the first time, when the count grew, or as a monthly
/// reminder. Which logins leaked is never stored, so the count is all there
/// is to compare.
fn worth_telling(last: Option<(usize, OffsetDateTime)>, count: usize, now: OffsetDateTime) -> bool {
    last.is_none_or(|(told, at)| count > told || now - at >= REMIND_AFTER)
}

/// The count this person was last told, kept as the notification's entity
/// id, and when.
async fn last_told(db: &PgPool, user: &str) -> PassResult<Option<(usize, OffsetDateTime)>> {
    use notifications::Column as N;
    let row: Option<(Option<String>, OffsetDateTime)> = notifications::Entity::find()
        .select_only()
        .columns([N::EntityId, N::CreatedAt])
        .filter(N::UserId.eq(user))
        .filter(N::NotificationType.eq(NOTIFICATION_TYPE))
        .order_by_desc(N::CreatedAt)
        .into_tuple()
        .one(&orm(db))
        .await?;
    Ok(row.map(|(count, at)| (count.and_then(|c| c.parse().ok()).unwrap_or_default(), at)))
}

/// The person's language, else the workspace's.
async fn locale_of(db: &PgPool, user: &str) -> PassResult<Locale> {
    let db = orm(db);
    let own: Option<String> = user_preferences::Entity::find()
        .select_only()
        .column(user_preferences::Column::Language)
        .filter(user_preferences::Column::UserId.eq(user))
        .into_tuple()
        .one(&db)
        .await?;
    let workspace: Option<Option<String>> = workspace_settings::Entity::find()
        .select_only()
        .column(workspace_settings::Column::Language)
        .into_tuple()
        .one(&db)
        .await?;
    Ok(Locale::resolve([
        own.as_deref(),
        workspace.flatten().as_deref(),
    ]))
}

fn notification(org: &str, user: &str, count: usize, locale: Locale) -> NewNotification {
    let count = count.to_string();
    let body = weldsuite_i18n::t(
        locale,
        if count == "1" {
            "pass.leaked.bodyOne"
        } else {
            "pass.leaked.body"
        },
    );
    NewNotification {
        workspace_id: org.to_owned(),
        clerk_org_id: Some(org.to_owned()),
        user_id: user.to_owned(),
        title: weldsuite_i18n::t(locale, "pass.leaked.title").to_owned(),
        body: weldsuite_i18n::fill(body, &[("count", &count)]),
        category: "weldpass".to_owned(),
        notification_type: NOTIFICATION_TYPE.to_owned(),
        entity_type: "weldpass_leak_count".to_owned(),
        entity_id: count,
        action_url: "/weldpass/health".to_owned(),
        severity: "warning".to_owned(),
        actor_type: Some("system".to_owned()),
        exclude_email: true,
        ..NewNotification::default()
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn tells_once_then_only_about_more_or_after_a_month() {
        let now = OffsetDateTime::UNIX_EPOCH + Duration::days(20_000);
        let last_week = now - Duration::days(7);
        assert!(worth_telling(None, 1, now));
        assert!(!worth_telling(Some((2, last_week)), 2, now));
        assert!(!worth_telling(Some((2, last_week)), 1, now));
        assert!(worth_telling(Some((2, last_week)), 3, now));
        assert!(worth_telling(Some((2, now - Duration::days(30))), 2, now));
    }

    #[test]
    fn the_notification_gives_a_count_and_no_login() {
        let one = notification("org_1", "user_1", 1, Locale::resolve([Some("en")]));
        assert!(!one.body.contains('{'), "{}", one.body);
        let three = notification("org_1", "user_1", 3, Locale::resolve([Some("nl")]));
        assert!(three.body.contains('3'), "{}", three.body);
        assert_eq!(three.entity_id, "3");
        assert_eq!(three.action_url, "/weldpass/health");
        assert!(three.exclude_email);
    }
}
