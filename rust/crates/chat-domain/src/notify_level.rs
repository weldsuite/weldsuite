//! Whom a conversation may notify: a member's own mute (`is_muted`) and
//! notification level (`notification_preference`) on `chat_channel_members`.
//!
//! | Level | Mentions | DMs, thread replies | Missed calls |
//! |---|---|---|---|
//! | `all` (default) | yes | yes | yes |
//! | `mentions` | yes | no | yes |
//! | `none`, or muted | no | no | no |
//!
//! `all` doesn't notify on every channel message: it is the stored default,
//! so nobody chose it. A live call always rings; only the notice that it was
//! missed is held back.

use std::collections::HashSet;

use sea_orm::{ColumnTrait, DbErr, EntityTrait, QueryFilter, QuerySelect};
use sqlx::PgPool;
use weldsuite_db::orm;
use weldsuite_schema::tenant::chat_channel_members as members;

/// What a conversation wants to notify someone about.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum ChatNotice {
    /// They are named, or an agent answers them.
    Mention,
    /// A direct message.
    DirectMessage,
    /// A reply in a thread they take part in.
    ThreadReply,
    /// A call they didn't pick up.
    MissedCall,
}

/// Whether a member with this mute and level hears about `notice`. A level
/// this code doesn't know reads as `all`, as in the apps.
pub fn allows(is_muted: bool, level: &str, notice: ChatNotice) -> bool {
    if is_muted {
        return false;
    }
    match level {
        "none" => false,
        "mentions" => matches!(notice, ChatNotice::Mention | ChatNotice::MissedCall),
        _ => true,
    }
}

/// The members of `channel_id` who don't want to hear about `notice`.
/// Someone without a member row has no setting and is never in it. A failed
/// lookup is logged and silences nobody: a notice too many beats a lost one.
pub async fn silenced_members(
    db: &PgPool,
    channel_id: &str,
    notice: ChatNotice,
) -> HashSet<String> {
    let rows: Result<Vec<(String, bool, String)>, DbErr> = members::Entity::find()
        .select_only()
        .column(members::Column::UserId)
        .column(members::Column::IsMuted)
        .column(members::Column::NotificationPreference)
        .filter(members::Column::ChannelId.eq(channel_id))
        .into_tuple()
        .all(&orm(db))
        .await;
    match rows {
        Ok(rows) => rows
            .into_iter()
            .filter(|(_, muted, level)| !allows(*muted, level, notice))
            .map(|(user_id, _, _)| user_id)
            .collect(),
        Err(error) => {
            tracing::error!(%error, "[chat-domain] notification level lookup failed");
            HashSet::new()
        }
    }
}

#[cfg(test)]
mod tests {
    use super::{ChatNotice, allows};

    const NOTICES: [ChatNotice; 4] = [
        ChatNotice::Mention,
        ChatNotice::DirectMessage,
        ChatNotice::ThreadReply,
        ChatNotice::MissedCall,
    ];

    #[test]
    fn muted_or_none_hears_nothing() {
        for notice in NOTICES {
            for level in ["all", "mentions", "none"] {
                assert!(!allows(true, level, notice), "muted, {level}, {notice:?}");
            }
            assert!(!allows(false, "none", notice), "{notice:?}");
        }
    }

    #[test]
    fn all_hears_everything_sent_today() {
        for notice in NOTICES {
            assert!(allows(false, "all", notice), "{notice:?}");
        }
    }

    #[test]
    fn mentions_leaves_out_dms_and_thread_replies() {
        assert!(allows(false, "mentions", ChatNotice::Mention));
        assert!(allows(false, "mentions", ChatNotice::MissedCall));
        assert!(!allows(false, "mentions", ChatNotice::DirectMessage));
        assert!(!allows(false, "mentions", ChatNotice::ThreadReply));
    }
}
