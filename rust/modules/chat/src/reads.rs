//! Read state (`services/chat/channel-reads.ts`): per-message read rows for
//! the "seen by" avatars, the member's read cursor, and the lists' count of
//! unread messages.

use std::collections::HashMap;

use sea_orm::sea_query::{
    Alias, Expr, Func, IntoColumnRef, OnConflict, Query, SelectStatement, SimpleExpr,
};
use sea_orm::{
    ColumnTrait, Condition, DbErr, EntityTrait, JoinType, QueryFilter, QueryOrder, QuerySelect, Set,
};
use serde_json::{Value, json};
use time::{Duration, PrimitiveDateTime};
use weldsuite_db::{PgPool, orm, utc_now, utc_timestamp};
use weldsuite_kit::generate_id;
use weldsuite_notifications::{
    Notifier, ReadNotification, clear_phones, mark_read as mark_read_notices,
};
use weldsuite_schema::tenant::{
    chat_calls as calls, chat_channel_members as members, chat_message_reads as reads,
    chat_messages as messages, notifications,
};

use crate::groups::activity::FEED_TYPES;

/// A `timestamp` as Drizzle hands it back (`toISOString()`).
fn iso(at: PrimitiveDateTime) -> String {
    weldsuite_events::iso_timestamp(at.assume_utc())
}

/// The most a list counts per chat: the apps show "99+" above 99.
pub(crate) const UNREAD_COUNT_CAP: i64 = 100;

/// `date_trunc('milliseconds', col)`: the read marker is a JavaScript `Date`,
/// so a message's time is compared to the millisecond.
fn to_millisecond(col: impl IntoColumnRef) -> SimpleExpr {
    Func::cust(Alias::new("date_trunc"))
        .arg("milliseconds")
        .arg(Expr::col(col))
        .into()
}

/// The lists' `unreadCount`: per channel the caller is a member of, the live
/// top-level messages from others (not system notices) after the caller's
/// read marker, or all of them without one; at most [`UNREAD_COUNT_CAP`].
/// One grouped query for the page; a channel with none is left out.
pub(crate) async fn unread_counts(
    db: &PgPool,
    user_id: &str,
    channel_ids: &[String],
) -> Result<HashMap<String, i64>, DbErr> {
    if channel_ids.is_empty() {
        return Ok(HashMap::new());
    }
    let after_marker = Condition::any()
        .add(members::Column::LastReadAt.is_null())
        .add(sea_orm::ExprTrait::gt(
            to_millisecond((messages::Entity, messages::Column::CreatedAt)),
            to_millisecond((members::Entity, members::Column::LastReadAt)),
        ));
    let rows: Vec<(String, i64)> = messages::Entity::find()
        .select_only()
        .column(messages::Column::ChannelId)
        .column_as(messages::Column::Id.count(), "unread")
        .join(
            JoinType::InnerJoin,
            messages::Entity::belongs_to(members::Entity)
                .from(messages::Column::ChannelId)
                .to(members::Column::ChannelId)
                .into(),
        )
        .filter(members::Column::UserId.eq(user_id))
        .filter(messages::Column::ChannelId.is_in(channel_ids.iter().map(String::as_str)))
        .filter(messages::Column::DeletedAt.is_null())
        .filter(messages::Column::ParentId.is_null())
        .filter(messages::Column::AuthorId.ne(user_id))
        .filter(messages::Column::Type.ne("system"))
        .filter(after_marker)
        .group_by(messages::Column::ChannelId)
        .into_tuple()
        .all(&orm(db))
        .await?;
    Ok(rows
        .into_iter()
        .map(|(channel_id, count)| (channel_id, count.min(UNREAD_COUNT_CAP)))
        .collect())
}

/// Marks the caller's unread notifications of `types` `about` something read,
/// and returns them.
async fn mark_notices_read(
    db: &PgPool,
    user_id: &str,
    types: &[&str],
    about: Condition,
) -> Result<Vec<ReadNotification>, DbErr> {
    use notifications::Column;
    let mine = Condition::all()
        .add(Column::UserId.eq(user_id))
        .add(Column::Category.eq("weldchat"))
        .add(Column::NotificationType.is_in(types.iter().copied()))
        .add(about);
    mark_read_notices(db, mine).await
}

/// The types of notifications opening a chat reads: the Activity feed's, and
/// the direct messages it leaves out.
fn chat_types() -> Vec<&'static str> {
    FEED_TYPES.into_iter().chain(["chat_dm"]).collect()
}

/// How long after a chat was read its notifications are looked at again. A
/// message is on an open screen, and read there, before its notification is
/// written and pushed.
pub(crate) const LATE_NOTICES: std::time::Duration = std::time::Duration::from_secs(2);

/// What the caller read: a channel, or one of its threads.
#[derive(Debug, Clone)]
pub(crate) struct ReadPlace {
    pub channel_id: String,
    pub thread: Option<String>,
}

impl ReadPlace {
    /// Whether someone else wrote here after `at`.
    async fn has_news(
        &self,
        db: &PgPool,
        user_id: &str,
        at: PrimitiveDateTime,
    ) -> Result<bool, DbErr> {
        let place = match &self.thread {
            Some(parent) => messages::Column::ParentId.eq(parent),
            None => messages::Column::ParentId.is_null(),
        };
        let newer: Option<String> = messages::Entity::find()
            .select_only()
            .column(messages::Column::Id)
            .filter(messages::Column::ChannelId.eq(&self.channel_id))
            .filter(place)
            .filter(messages::Column::AuthorId.ne(user_id))
            .filter(messages::Column::CreatedAt.gt(at))
            .into_tuple()
            .one(&orm(db))
            .await?;
        Ok(newer.is_some())
    }

    /// Marks this place's notifications read, and returns them.
    async fn mark_notices(
        &self,
        db: &PgPool,
        user_id: &str,
    ) -> Result<Vec<ReadNotification>, DbErr> {
        match &self.thread {
            Some(parent) => mark_thread_activity_read(db, &self.channel_id, parent, user_id).await,
            None => mark_channel_activity_read(db, &self.channel_id, user_id).await,
        }
    }
}

/// Take what was read in `place` at `at` off the caller's phones: `read`, and
/// the notifications of messages already read when they were written, unless
/// something new came in meanwhile. Failures are logged.
pub(crate) async fn clear_read(
    db: PgPool,
    notifier: Notifier,
    user_id: String,
    place: ReadPlace,
    at: PrimitiveDateTime,
    mut read: Vec<ReadNotification>,
) {
    tokio::time::sleep(LATE_NOTICES).await;
    let late = async {
        if place.has_news(&db, &user_id, at).await? {
            return Ok::<_, DbErr>(Vec::new());
        }
        place.mark_notices(&db, &user_id).await
    };
    match late.await {
        Ok(late) => read.extend(late),
        Err(error) => tracing::error!(%error, "[app-api/chat] late notifications stay unread"),
    }
    clear_phones(&db, &notifier, read).await;
}

/// The channel's messages, for an activity item's `entity_id`: a stored
/// notification names its message or call, not its channel.
fn message_ids(channel_id: &str) -> SelectStatement {
    Query::select()
        .column(messages::Column::Id)
        .from(messages::Entity)
        .and_where(messages::Column::ChannelId.eq(channel_id))
        .to_owned()
}

/// Opening a channel reads the notifications of what it shows: mentions and
/// replies in the channel itself, its direct messages and missed calls. One in
/// a thread stays until the thread is opened ([`mark_thread_activity_read`]).
async fn mark_channel_activity_read(
    db: &PgPool,
    channel_id: &str,
    user_id: &str,
) -> Result<Vec<ReadNotification>, DbErr> {
    use notifications::Column;
    let top_level = message_ids(channel_id)
        .and_where(messages::Column::ParentId.is_null())
        .to_owned();
    let channel_calls = Query::select()
        .column(calls::Column::Id)
        .from(calls::Entity)
        .and_where(calls::Column::ChannelId.eq(channel_id))
        .to_owned();
    let about = Condition::any()
        .add(
            Condition::all()
                .add(Column::EntityType.eq("chat_message"))
                .add(Column::EntityId.in_subquery(top_level)),
        )
        .add(
            Condition::all()
                .add(Column::EntityType.eq("chat_call"))
                .add(Column::EntityId.in_subquery(channel_calls)),
        )
        .add(
            Condition::all()
                .add(Column::EntityType.eq("chat_channel"))
                .add(Column::EntityId.eq(channel_id)),
        );
    mark_notices_read(db, user_id, &chat_types(), about).await
}

/// Opening a thread reads the Activity items of its replies.
pub(crate) async fn mark_thread_activity_read(
    db: &PgPool,
    channel_id: &str,
    parent_id: &str,
    user_id: &str,
) -> Result<Vec<ReadNotification>, DbErr> {
    use notifications::Column;
    let replies = message_ids(channel_id)
        .and_where(messages::Column::ParentId.eq(parent_id))
        .to_owned();
    let about = Condition::all()
        .add(Column::EntityType.eq("chat_message"))
        .add(Column::EntityId.in_subquery(replies));
    mark_notices_read(db, user_id, &FEED_TYPES, about).await
}

/// `markChannelRead`: every live message read, the cursor on the newest, and
/// the channel's notifications with them, which are returned next to the
/// answer.
pub(crate) async fn mark_read(
    db: &PgPool,
    channel_id: &str,
    user_id: &str,
) -> Result<(Value, Vec<ReadNotification>), DbErr> {
    let orm = orm(db);
    // Only what is unread: opening a channel with a long history must not
    // read all of it every time.
    let already_read = Query::select()
        .column(reads::Column::MessageId)
        .from(reads::Entity)
        .and_where(reads::Column::ChannelId.eq(channel_id))
        .and_where(reads::Column::UserId.eq(user_id))
        .to_owned();
    let unread: Vec<String> = messages::Entity::find()
        .select_only()
        .column(messages::Column::Id)
        .filter(messages::Column::ChannelId.eq(channel_id))
        .filter(messages::Column::DeletedAt.is_null())
        .filter(messages::Column::Id.not_in_subquery(already_read))
        .order_by_desc(messages::Column::CreatedAt)
        .into_tuple()
        .all(&orm)
        .await?;
    let latest: Option<String> = messages::Entity::find()
        .select_only()
        .column(messages::Column::Id)
        .filter(messages::Column::ChannelId.eq(channel_id))
        .filter(messages::Column::DeletedAt.is_null())
        .order_by_desc(messages::Column::CreatedAt)
        .into_tuple()
        .one(&orm)
        .await?;
    let at = utc_now();
    let previous: Option<Option<PrimitiveDateTime>> = members::Entity::find()
        .select_only()
        .column(members::Column::LastReadAt)
        .filter(members::Column::ChannelId.eq(channel_id))
        .filter(members::Column::UserId.eq(user_id))
        .into_tuple()
        .one(&orm)
        .await?;
    for batch in unread.chunks(100) {
        let rows: Vec<reads::ActiveModel> = batch
            .iter()
            .map(|message_id| reads::ActiveModel {
                id: Set(generate_id("cmr")),
                message_id: Set(message_id.clone()),
                channel_id: Set(channel_id.to_owned()),
                user_id: Set(user_id.to_owned()),
                read_at: Set(at),
                ..Default::default()
            })
            .collect();
        reads::Entity::insert_many(rows)
            .on_conflict(OnConflict::new().do_nothing().to_owned())
            .exec_without_returning(&orm)
            .await?;
    }
    members::Entity::update_many()
        .col_expr(members::Column::LastReadAt, Expr::value(at))
        .col_expr(
            members::Column::LastReadMessageId,
            Expr::value(latest.clone()),
        )
        .col_expr(members::Column::UnreadMentionCount, Expr::value(0))
        .filter(members::Column::ChannelId.eq(channel_id))
        .filter(members::Column::UserId.eq(user_id))
        .exec(&orm)
        .await?;
    let notices = mark_channel_activity_read(db, channel_id, user_id).await?;
    let answer = json!({
        "channelId": channel_id,
        "lastReadAt": iso(at),
        "lastReadMessageId": latest,
        "previousLastReadAt": previous.flatten().map(iso),
    });
    Ok((answer, notices))
}

/// `markChannelUnreadFrom`: unread from `before` onwards; `None` when the
/// message is not in the channel.
pub(crate) async fn mark_unread_from(
    db: &PgPool,
    channel_id: &str,
    user_id: &str,
    before: &str,
) -> Result<Option<Value>, DbErr> {
    let orm = orm(db);
    let anchor: Option<PrimitiveDateTime> = messages::Entity::find()
        .select_only()
        .column(messages::Column::CreatedAt)
        .filter(messages::Column::Id.eq(before))
        .filter(messages::Column::ChannelId.eq(channel_id))
        .into_tuple()
        .one(&orm)
        .await?;
    // The anchor's `Date`, to the millisecond, as the TypeScript route binds it.
    let Some(anchor) = anchor.map(|at| utc_timestamp(at.assume_utc())) else {
        return Ok(None);
    };
    let to_unread: Vec<String> = messages::Entity::find()
        .select_only()
        .column(messages::Column::Id)
        .filter(messages::Column::ChannelId.eq(channel_id))
        .filter(messages::Column::CreatedAt.gte(anchor))
        .into_tuple()
        .all(&orm)
        .await?;
    for batch in to_unread.chunks(100) {
        reads::Entity::delete_many()
            .filter(reads::Column::ChannelId.eq(channel_id))
            .filter(reads::Column::UserId.eq(user_id))
            .filter(reads::Column::MessageId.is_in(batch))
            .exec(&orm)
            .await?;
    }
    let previous: Option<(String, PrimitiveDateTime)> = messages::Entity::find()
        .select_only()
        .column(messages::Column::Id)
        .column(messages::Column::CreatedAt)
        .filter(messages::Column::ChannelId.eq(channel_id))
        .filter(messages::Column::DeletedAt.is_null())
        .filter(messages::Column::CreatedAt.lt(anchor))
        .order_by_desc(messages::Column::CreatedAt)
        .into_tuple()
        .one(&orm)
        .await?;
    // `new Date(anchor.getTime() - 1)` without an earlier message.
    let (previous_id, last_read_at) = match previous {
        Some((id, at)) => (Some(id), utc_timestamp(at.assume_utc())),
        None => (None, anchor.saturating_sub(Duration::milliseconds(1))),
    };
    members::Entity::update_many()
        .col_expr(members::Column::LastReadAt, Expr::value(last_read_at))
        .col_expr(
            members::Column::LastReadMessageId,
            Expr::value(previous_id.clone()),
        )
        .filter(members::Column::ChannelId.eq(channel_id))
        .filter(members::Column::UserId.eq(user_id))
        .exec(&orm)
        .await?;
    Ok(Some(json!({
        "channelId": channel_id,
        "lastReadAt": iso(last_read_at),
        "lastReadMessageId": previous_id,
    })))
}
