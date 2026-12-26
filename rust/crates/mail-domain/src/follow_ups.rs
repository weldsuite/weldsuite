//! Follow-up reminders: "remind me if nobody replies" on a sent mail
//! (`mail_follow_ups`).
//!
//! A person has at most one open reminder per thread; setting it again moves
//! it. A reply that arrives in the thread cancels everyone's
//! ([`cancel_for_reply`]). One that comes due ([`fire_due`]) puts the mail in
//! the inbox, where its thread is listed under the time it came due
//! ([`crate::threads`]), so it stands on top.
//!
//! The sweep only opens the workspaces the [`FOLLOW_UP_KIND`] due index
//! lists (ADR DATA-008); setting a reminder marks its workspace due.

use sea_orm::sea_query::{Expr, IntoCondition, OnConflict};
use sea_orm::{
    ActiveValue::{NotSet, Set},
    ColumnTrait, Condition, DbErr, EntityTrait, QueryFilter, QueryOrder, QuerySelect,
};
use serde_json::{Value, json};
use time::{Duration, OffsetDateTime, PrimitiveDateTime};
use weldsuite_db::{OrmConn, PgPool, orm, orm_error, utc_timestamp};
use weldsuite_kit::generate_id;
use weldsuite_schema::tenant::{mail_follow_ups, mail_messages};

use crate::access::check_account_access;
use crate::labels::{INBOX, SPAM, TRASH, add_labels, labels_of, labels_value};

/// The due-index kind of the follow-up sweep.
pub const FOLLOW_UP_KIND: &str = "mail_follow_up";

/// How far ahead a reminder can be set.
pub const MAX_AHEAD: Duration = Duration::days(365);

/// Reminders one sweep takes of a workspace; the rest stay due.
const PER_SWEEP: u64 = 100;

/// A scheduled mail that is not out yet when its reminder comes due (it was
/// rescheduled) is asked about this long after it goes.
const AFTER_SEND: Duration = Duration::days(1);

/// Neither come due nor cancelled.
fn open() -> Condition {
    Condition::all()
        .add(mail_follow_ups::Column::FiredAt.is_null())
        .add(mail_follow_ups::Column::CancelledAt.is_null())
}

/// Sets `user_id`'s reminder on the thread of a sent mail, or moves the open
/// one there to this mail and time.
pub async fn set_follow_up(
    db: &PgPool,
    message: &SentMessage,
    user_id: &str,
    remind_at: OffsetDateTime,
    now: OffsetDateTime,
) -> Result<mail_follow_ups::Model, DbErr> {
    use mail_follow_ups::Column;
    let at = utc_timestamp(now);
    let row = mail_follow_ups::ActiveModel {
        id: Set(generate_id("mfu")),
        account_id: Set(message.account_id.clone()),
        message_id: Set(message.id.clone()),
        thread_key: Set(message.thread_key.clone()),
        user_id: Set(user_id.to_owned()),
        remind_at: Set(utc_timestamp(remind_at)),
        fired_at: NotSet,
        cancelled_at: NotSet,
        created_at: Set(at),
        updated_at: Set(at),
    };
    mail_follow_ups::Entity::insert(row)
        .on_conflict(
            OnConflict::columns([Column::AccountId, Column::ThreadKey, Column::UserId])
                .target_and_where(Column::FiredAt.is_null())
                .target_and_where(Column::CancelledAt.is_null())
                .update_columns([Column::MessageId, Column::RemindAt, Column::UpdatedAt])
                .to_owned(),
        )
        .exec_with_returning(&orm(db))
        .await
}

/// A mail a reminder can be set on.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct SentMessage {
    pub id: String,
    pub account_id: String,
    /// `coalesce(thread_id, id)`.
    pub thread_key: String,
    /// When a scheduled mail goes out; `None` once it has.
    pub goes_out_at: Option<OffsetDateTime>,
}

/// The live message with this id, and whether the mailbox sent it (or is
/// about to). `None` when there is none.
pub async fn find_message(db: &PgPool, id: &str) -> Result<Option<(SentMessage, bool)>, DbErr> {
    let row = mail_messages::Entity::find_by_id(id)
        .filter(mail_messages::Column::DeletedAt.is_null())
        .one(&orm(db))
        .await?;
    Ok(row.map(|row| {
        let sent = row.source.as_deref() == Some("sent") && row.is_draft != Some(true);
        let goes_out_at = waiting_until(&row);
        let message = SentMessage {
            thread_key: row.thread_id.unwrap_or_else(|| row.id.clone()),
            id: row.id,
            account_id: row.account_id,
            goes_out_at,
        };
        (message, sent)
    }))
}

/// When a scheduled mail that is not out yet goes.
fn waiting_until(message: &mail_messages::Model) -> Option<OffsetDateTime> {
    message
        .scheduled_for
        .filter(|_| message.send_status.as_deref() == Some("scheduled"))
        .map(PrimitiveDateTime::assume_utc)
}

/// `user_id`'s open reminder on a thread.
pub async fn thread_follow_up(
    db: &PgPool,
    account_id: &str,
    thread_key: &str,
    user_id: &str,
) -> Result<Option<mail_follow_ups::Model>, DbErr> {
    mail_follow_ups::Entity::find()
        .filter(mail_follow_ups::Column::AccountId.eq(account_id))
        .filter(mail_follow_ups::Column::ThreadKey.eq(thread_key))
        .filter(mail_follow_ups::Column::UserId.eq(user_id))
        .filter(open())
        .one(&orm(db))
        .await
}

/// Cancels the open reminders `which` matches; the rows it closed.
async fn cancel(
    db: &PgPool,
    which: Condition,
    now: OffsetDateTime,
) -> Result<Vec<mail_follow_ups::Model>, DbErr> {
    let at = utc_timestamp(now);
    mail_follow_ups::Entity::update_many()
        .col_expr(mail_follow_ups::Column::CancelledAt, Expr::value(at))
        .col_expr(mail_follow_ups::Column::UpdatedAt, Expr::value(at))
        .filter(open())
        .filter(which)
        .exec_with_returning(&orm(db))
        .await
}

/// Cancels `user_id`'s own open reminder; `None` when there is none.
pub async fn cancel_follow_up(
    db: &PgPool,
    id: &str,
    user_id: &str,
    now: OffsetDateTime,
) -> Result<Option<mail_follow_ups::Model>, DbErr> {
    let which = Condition::all()
        .add(mail_follow_ups::Column::Id.eq(id))
        .add(mail_follow_ups::Column::UserId.eq(user_id));
    Ok(cancel(db, which, now).await?.pop())
}

/// A reply arrived in the thread: nobody needs reminding of it any more.
pub async fn cancel_for_reply(
    db: &PgPool,
    account_id: &str,
    thread_key: &str,
    now: OffsetDateTime,
) -> Result<Vec<mail_follow_ups::Model>, DbErr> {
    let which = Condition::all()
        .add(mail_follow_ups::Column::AccountId.eq(account_id))
        .add(mail_follow_ups::Column::ThreadKey.eq(thread_key));
    cancel(db, which, now).await
}

/// A reminder that came due, for the notification.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Fired {
    pub id: String,
    pub account_id: String,
    pub message_id: String,
    pub thread_key: String,
    pub user_id: String,
    pub subject: Option<String>,
}

/// Whether nobody waits for an answer to this mail any more: it is in Trash
/// or Spam, or never went out.
fn is_moot(message: &mail_messages::Model) -> bool {
    let labels = labels_of(message.labels.as_ref());
    message.deleted_at.is_some()
        || message.is_trash == Some(true)
        || message.is_spam == Some(true)
        || labels.iter().any(|label| label == TRASH || label == SPAM)
        || matches!(message.send_status.as_deref(), Some("failed" | "cancelled"))
}

/// The reminders due at `now`: each mail back in the inbox. A reminder on
/// mail that is gone, or in a mailbox its owner may no longer open, is
/// cancelled instead; one on scheduled mail that is not out yet waits.
pub async fn fire_due(db: &PgPool, now: OffsetDateTime) -> Result<Vec<Fired>, DbErr> {
    use mail_follow_ups::Column;
    let due = mail_follow_ups::Entity::find()
        .filter(open())
        .filter(Column::RemindAt.lte(utc_timestamp(now)))
        .order_by_asc(Column::RemindAt)
        .limit(PER_SWEEP)
        .all(&orm(db))
        .await?;
    let mut fired = Vec::new();
    for reminder in due {
        let message = mail_messages::Entity::find_by_id(&reminder.message_id)
            .one(&orm(db))
            .await?;
        let message = match message {
            Some(message)
                if !is_moot(&message)
                    && check_account_access(db, &reminder.account_id, &reminder.user_id)
                        .await? =>
            {
                message
            }
            _ => {
                cancel(db, Column::Id.eq(&reminder.id).into_condition(), now).await?;
                continue;
            }
        };
        if let Some(goes_out_at) = waiting_until(&message) {
            postpone(
                db,
                &reminder.id,
                Ord::max(goes_out_at, now) + AFTER_SEND,
                now,
            )
            .await?;
        } else if fire(db, &reminder, &message, now).await? {
            fired.push(Fired {
                id: reminder.id,
                account_id: reminder.account_id,
                message_id: reminder.message_id,
                thread_key: reminder.thread_key,
                user_id: reminder.user_id,
                subject: message.subject,
            });
        }
    }
    Ok(fired)
}

async fn postpone(
    db: &PgPool,
    id: &str,
    remind_at: OffsetDateTime,
    now: OffsetDateTime,
) -> Result<(), DbErr> {
    mail_follow_ups::Entity::update_many()
        .col_expr(
            mail_follow_ups::Column::RemindAt,
            Expr::value(utc_timestamp(remind_at)),
        )
        .col_expr(
            mail_follow_ups::Column::UpdatedAt,
            Expr::value(utc_timestamp(now)),
        )
        .filter(mail_follow_ups::Column::Id.eq(id))
        .filter(open())
        .exec(&orm(db))
        .await?;
    Ok(())
}

/// Closes one due reminder and puts its mail in the inbox, together. `false`
/// when a reply, its owner or another run closed it first.
async fn fire(
    db: &PgPool,
    reminder: &mail_follow_ups::Model,
    message: &mail_messages::Model,
    now: OffsetDateTime,
) -> Result<bool, DbErr> {
    let at = utc_timestamp(now);
    let labels = add_labels(&labels_of(message.labels.as_ref()), &[INBOX.to_owned()]);
    let mut tx = db.begin().await.map_err(orm_error)?;
    let claimed = {
        let conn = OrmConn::new(&mut tx);
        let claimed = mail_follow_ups::Entity::update_many()
            .col_expr(mail_follow_ups::Column::FiredAt, Expr::value(at))
            .col_expr(mail_follow_ups::Column::UpdatedAt, Expr::value(at))
            .filter(mail_follow_ups::Column::Id.eq(&reminder.id))
            .filter(open())
            .exec(&conn)
            .await?
            .rows_affected
            == 1;
        if claimed {
            mail_messages::Entity::update_many()
                .col_expr(
                    mail_messages::Column::Labels,
                    Expr::value(labels_value(&labels)),
                )
                .col_expr(mail_messages::Column::UpdatedAt, Expr::value(at))
                .filter(mail_messages::Column::Id.eq(&message.id))
                .exec(&conn)
                .await?;
        }
        claimed
    };
    tx.commit().await.map_err(orm_error)?;
    Ok(claimed)
}

/// When the workspace's next reminder comes due; `None` with none open.
pub async fn next_due_at(db: &PgPool) -> Result<Option<OffsetDateTime>, DbErr> {
    let earliest: Option<Option<PrimitiveDateTime>> = mail_follow_ups::Entity::find()
        .select_only()
        .column_as(mail_follow_ups::Column::RemindAt.min(), "earliest")
        .filter(open())
        .into_tuple()
        .one(&orm(db))
        .await?;
    Ok(earliest.flatten().map(PrimitiveDateTime::assume_utc))
}

/// The payload of a reminder's entity events: which mail, never what it says.
pub fn event_data(row: &mail_follow_ups::Model) -> Value {
    json!({ "id": row.id, "accountId": row.account_id, "messageId": row.message_id })
}

/// [`event_data`] of a reminder that came due.
pub fn fired_event_data(fired: &Fired) -> Value {
    json!({ "id": fired.id, "accountId": fired.account_id, "messageId": fired.message_id })
}

/// A reminder as the API answers it.
pub fn follow_up_json(row: &mail_follow_ups::Model) -> Result<Value, DbErr> {
    serde_json::to_value(row).map_err(|error| DbErr::Json(error.to_string()))
}
