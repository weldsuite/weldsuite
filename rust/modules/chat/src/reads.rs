//! Read state (`services/chat/channel-reads.ts`): per-message read rows for
//! the "seen by" avatars, the member's read cursor, and the lists' count of
//! unread messages.

use std::collections::HashMap;

use sea_orm::sea_query::{Alias, Expr, Func, IntoColumnRef, OnConflict, SimpleExpr};
use sea_orm::{
    ColumnTrait, Condition, DbErr, EntityTrait, JoinType, QueryFilter, QueryOrder, QuerySelect, Set,
};
use serde_json::{Value, json};
use time::{Duration, PrimitiveDateTime};
use weldsuite_db::{PgPool, orm, utc_now, utc_timestamp};
use weldsuite_kit::generate_id;
use weldsuite_schema::tenant::{
    chat_channel_members as members, chat_message_reads as reads, chat_messages as messages,
};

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

/// `markChannelRead`: every live message read, the cursor on the newest.
pub(crate) async fn mark_read(
    db: &PgPool,
    channel_id: &str,
    user_id: &str,
) -> Result<Value, DbErr> {
    let orm = orm(db);
    let all: Vec<String> = messages::Entity::find()
        .select_only()
        .column(messages::Column::Id)
        .filter(messages::Column::ChannelId.eq(channel_id))
        .filter(messages::Column::DeletedAt.is_null())
        .order_by_desc(messages::Column::CreatedAt)
        .into_tuple()
        .all(&orm)
        .await?;
    let existing: Vec<String> = reads::Entity::find()
        .select_only()
        .column(reads::Column::MessageId)
        .filter(reads::Column::ChannelId.eq(channel_id))
        .filter(reads::Column::UserId.eq(user_id))
        .into_tuple()
        .all(&orm)
        .await?;
    let unread: Vec<String> = all
        .iter()
        .filter(|id| !existing.contains(id))
        .cloned()
        .collect();
    let at = utc_now();
    let latest = all.first().cloned();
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
    Ok(json!({
        "channelId": channel_id,
        "lastReadAt": iso(at),
        "lastReadMessageId": latest,
        "previousLastReadAt": previous.flatten().map(iso),
    }))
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
