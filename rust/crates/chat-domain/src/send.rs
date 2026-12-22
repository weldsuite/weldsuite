//! Whether a channel takes a message: the checks every way of posting shares
//! (`rust/modules/chat`'s send pipeline and the public API).

use sea_orm::{ColumnTrait, DbErr, EntityTrait, QueryFilter, QuerySelect};
use weldsuite_db::{PgPool, orm, utc_timestamp};
use weldsuite_schema::tenant::{chat_channels as channels, chat_messages as messages};

use crate::Can;
use crate::entity::{self, can_post_in_record_chat};

/// `ChatFeatureError` (status and message), or a database failure.
#[derive(Debug)]
pub enum PostError {
    Feature(u16, String),
    Database(DbErr),
}

impl PostError {
    pub fn bad_request(message: impl Into<String>) -> Self {
        Self::Feature(400, message.into())
    }

    fn forbidden(message: impl Into<String>) -> Self {
        Self::Feature(403, message.into())
    }

    fn not_found(message: impl Into<String>) -> Self {
        Self::Feature(404, message.into())
    }
}

impl From<DbErr> for PostError {
    fn from(error: DbErr) -> Self {
        Self::Database(error)
    }
}

/// Most files one message may carry.
pub const MAX_MESSAGE_ATTACHMENTS: usize = 10;

/// `getChannelFeatureFlags`: threads, attachments, reactions, slow mode,
/// archived; `None` for a missing or deleted channel.
pub async fn channel_feature_flags(
    db: &PgPool,
    channel_id: &str,
) -> Result<Option<(bool, bool, bool, i32, bool)>, DbErr> {
    channels::Entity::find()
        .select_only()
        .column(channels::Column::ThreadsEnabled)
        .column(channels::Column::AttachmentsEnabled)
        .column(channels::Column::ReactionsEnabled)
        .column(channels::Column::SlowModeSeconds)
        .column(channels::Column::IsArchived)
        .filter(channels::Column::Id.eq(channel_id))
        .filter(channels::Column::DeletedAt.is_null())
        .into_tuple()
        .one(&orm(db))
        .await
}

/// The live message's channel.
pub async fn live_message_channel(db: &PgPool, message_id: &str) -> Result<Option<String>, DbErr> {
    messages::Entity::find()
        .select_only()
        .column(messages::Column::ChannelId)
        .filter(messages::Column::Id.eq(message_id))
        .filter(messages::Column::DeletedAt.is_null())
        .into_tuple()
        .one(&orm(db))
        .await
}

/// Whether the channel takes this message from its author now: not archived,
/// threads and attachments as configured, a thread parent of its own, a
/// record chat they may write in, and slow mode.
pub async fn assert_channel_allows_send(
    db: &PgPool,
    channel_id: &str,
    author: &str,
    parent_id: Option<&str>,
    attachments: usize,
) -> Result<(), PostError> {
    let Some((threads, attachments_on, _, slow_mode, archived)) =
        channel_feature_flags(db, channel_id).await?
    else {
        return Err(PostError::not_found("Channel not found"));
    };
    if archived {
        return Err(PostError::bad_request("This channel is archived"));
    }
    let parent_id = parent_id.filter(|p| !p.is_empty());
    if parent_id.is_some() && !threads {
        return Err(PostError::bad_request(
            "Threads are disabled in this channel",
        ));
    }
    if attachments > 0 && !attachments_on {
        return Err(PostError::bad_request(
            "Attachments are disabled in this channel",
        ));
    }
    if attachments > MAX_MESSAGE_ATTACHMENTS {
        return Err(PostError::bad_request(format!(
            "A message can have at most {MAX_MESSAGE_ATTACHMENTS} attachments"
        )));
    }
    if let Some(parent) = parent_id {
        let parent_channel = live_message_channel(db, parent).await?;
        if parent_channel.as_deref() != Some(channel_id) {
            return Err(PostError::bad_request(
                "Thread parent message not found in this channel",
            ));
        }
    }
    assert_may_write_in_record_chat(db, channel_id, author).await?;
    if slow_mode > 0 {
        let cutoff = utc_timestamp(
            time::OffsetDateTime::now_utc() - time::Duration::seconds(i64::from(slow_mode)),
        );
        let recent: Option<String> = messages::Entity::find()
            .select_only()
            .column(messages::Column::Id)
            .filter(messages::Column::ChannelId.eq(channel_id))
            .filter(messages::Column::AuthorId.eq(author))
            .filter(messages::Column::DeletedAt.is_null())
            .filter(messages::Column::CreatedAt.gt(cutoff))
            .into_tuple()
            .one(&orm(db))
            .await?;
        if recent.is_some() {
            return Err(PostError::bad_request(format!(
                "Slow mode is enabled — wait {slow_mode}s between messages"
            )));
        }
    }
    Ok(())
}

/// A record chat may take more than reading it to write in (ADR CHAT-007).
async fn assert_may_write_in_record_chat(
    db: &PgPool,
    channel_id: &str,
    author: &str,
) -> Result<(), PostError> {
    let channel: Option<(String, Option<String>, Option<String>)> = channels::Entity::find()
        .select_only()
        .column(channels::Column::Type)
        .column(channels::Column::EntityType)
        .column(channels::Column::EntityId)
        .filter(channels::Column::Id.eq(channel_id))
        .into_tuple()
        .one(&orm(db))
        .await?;
    let Some((kind, Some(entity_type), Some(entity_id))) = channel else {
        return Ok(());
    };
    if kind != "entity" || entity_type.is_empty() || entity_id.is_empty() {
        return Ok(());
    }
    let Some(provider) = entity::provider(&entity_type).filter(|p| p.has_post_check()) else {
        return Ok(());
    };
    let can = Can::user(db, author);
    if !can_post_in_record_chat(provider, db, author, &entity_id, &can).await? {
        return Err(PostError::forbidden(
            "You may read this chat but not write in it",
        ));
    }
    Ok(())
}
