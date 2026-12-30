//! The new-email notifications of mail somebody dealt with: read, archived,
//! deleted or moved to spam, on the web, in an app or through the API. The
//! bell's rows become read, and the notifications leave the members' phones
//! (`weldsuite_notifications::clear_phone`), with the inbox's unread count as
//! the app's new badge.
//!
//! An email is read for everyone who opens its mailbox, so a shared
//! mailbox's notifications go for all of its members.

use sea_orm::{ColumnTrait, Condition, DbErr, EntityTrait, QueryFilter, QuerySelect};
use serde_json::Value;
use time::{OffsetDateTime, PrimitiveDateTime};
use tracing::Instrument as _;
use weldsuite_db::{PgPool, orm};
use weldsuite_events::TaskTracker;
use weldsuite_notifications::{Notifier, clear_phone, mark_read, phone_clears};
use weldsuite_schema::tenant::{mail_messages, notifications};

use crate::labels::{INBOX, labels_of};

/// The most ids one statement names.
const BATCH: usize = 500;

/// [`settle`] after the response. Failures are logged.
pub fn settle_later(tracker: &TaskTracker, db: &PgPool, notifier: Notifier, ids: Vec<String>) {
    if ids.is_empty() {
        return;
    }
    let db = db.clone();
    tracker.spawn(
        async move {
            if let Err(error) = settle(&db, &notifier, &ids).await {
                tracing::error!(%error, "[Mail] Clearing read notifications failed");
            }
        }
        .in_current_span(),
    );
}

/// After a change to `ids`: the notifications of those that no longer wait
/// in the inbox unread.
pub async fn settle(db: &PgPool, notifier: &Notifier, ids: &[String]) -> Result<(), DbErr> {
    let mut read = Vec::new();
    for batch in ids.chunks(BATCH) {
        let done = dealt_with(db, batch).await?;
        if done.is_empty() {
            continue;
        }
        let about = Condition::all()
            .add(notifications::Column::EntityType.eq("email"))
            .add(notifications::Column::Category.eq("mail"))
            .add(notifications::Column::EntityId.is_in(done));
        read.extend(mark_read(db, about).await?);
    }
    for clear in phone_clears(read, OffsetDateTime::now_utc()) {
        let badge = async {
            inbox_unread(db, &clear.user_id)
                .await
                .inspect_err(|error| {
                    tracing::error!(%error, "[Mail] Failed to count unread inbox messages");
                })
                .ok()
        };
        clear_phone(db, notifier, &clear, badge).await;
    }
    Ok(())
}

/// What decides whether an email still waits: read, trash, spam, deleted,
/// labels.
type Flags = (
    String,
    bool,
    Option<bool>,
    Option<bool>,
    Option<PrimitiveDateTime>,
    Option<Value>,
);

async fn dealt_with(db: &PgPool, ids: &[String]) -> Result<Vec<String>, DbErr> {
    use mail_messages::Column;
    let rows: Vec<Flags> = mail_messages::Entity::find()
        .select_only()
        .columns([
            Column::Id,
            Column::IsRead,
            Column::IsTrash,
            Column::IsSpam,
            Column::DeletedAt,
            Column::Labels,
        ])
        .filter(Column::Id.is_in(ids))
        .into_tuple()
        .all(&orm(db))
        .await?;
    Ok(rows
        .into_iter()
        .filter(|(_, read, trash, spam, deleted, labels)| {
            *read
                || trash == &Some(true)
                || spam == &Some(true)
                || deleted.is_some()
                || !labels_of(labels.as_ref()).iter().any(|l| l == INBOX)
        })
        .map(|(id, ..)| id)
        .collect())
}

/// `workspaceInboxUnread(db, userId)`: the unread inbox count across the
/// mailboxes the member may open, the app's badge.
pub async fn inbox_unread(db: &PgPool, user_id: &str) -> Result<i64, DbErr> {
    let accounts = crate::access::accessible_account_ids(db, user_id).await?;
    let stats = crate::messages::message_stats(db, &accounts).await?;
    Ok(stats["inboxUnread"].as_i64().unwrap_or(0))
}
