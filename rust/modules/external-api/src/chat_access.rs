//! Who may read and change WeldChat's objects over `/v1`: for a caller that
//! is a person (a personal key's owner, the member an app session token acts
//! for, an MCP member) the rules of WeldChat's own routes
//! (`rust/modules/chat`), on the shared read boundary of
//! `weldsuite-chat-domain` (ADR CHAT-002, ADR CHAT-006).
//!
//! - Channels, their members and messages: those of the channels the person
//!   may see. Anything else is a 404, as if it did not exist.
//! - A message's author is the person; its author edits it, and its author or
//!   a channel moderator deletes it.
//! - Channel moderators reconfigure a channel and manage its members; a
//!   person may join and leave by themselves where they may read.
//! - Bookmarks and drafts are the person's own.
//!
//! Fields the server keeps (the author, the owner, a row's channel, the
//! counters) are ignored in a body, as WeldChat's routes ignore them.
//!
//! A workspace key or an app install token has no person behind it: these
//! rules leave it as it is, held to its scopes.

use sea_orm::ActiveValue::Set;
use sea_orm::sea_query::Query;
use sea_orm::{ColumnTrait, Condition, EntityTrait, QueryFilter, QuerySelect};
use serde_json::{Map, Value, json};
use weldsuite_chat_domain::agents::{agent_viewer_for, inaccessible_agent_ids};
use weldsuite_chat_domain::entity::{self, can_post_in_record_chat};
use weldsuite_chat_domain::{
    Can, can_access_channel, get_channel_role, is_channel_moderator, listed_channels,
};
use weldsuite_db::{orm, utc_now};
use weldsuite_kit::id::generate_id;
use weldsuite_schema::tenant::{
    chat_bookmarks, chat_channel_members, chat_channels, chat_drafts, chat_messages,
    workspace_members,
};

use crate::crud::{Caller, Fail};
use crate::session::{bad_request, forbidden, not_found};
use crate::zod::Parsed;

/// The WeldChat object a group of routes serves.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum ChatObject {
    Channels,
    Members,
    Messages,
    Bookmarks,
    Drafts,
}

/// What a person sets on a channel.
const CHANNEL_FIELDS: &[&str] = &[
    "name",
    "slug",
    "description",
    "topic",
    "icon",
    "sectionId",
    "voiceCallsEnabled",
    "videoCallsEnabled",
    "threadsEnabled",
    "attachmentsEnabled",
    "reactionsEnabled",
    "slowModeSeconds",
    "isArchived",
    "metadata",
];
const MESSAGE_FIELDS: &[&str] = &[
    "channelId",
    "parentId",
    "body",
    "content",
    "htmlContent",
    "attachments",
    "hasAttachments",
    "mentions",
    "mentionsEveryone",
    "metadata",
];
const MESSAGE_EDIT_FIELDS: &[&str] = &["body", "content", "htmlContent"];
const MEMBER_EDIT_FIELDS: &[&str] = &["role", "isMuted", "notificationPreference"];
const DRAFT_FIELDS: &[&str] = &[
    "channelId",
    "threadParentMessageId",
    "body",
    "content",
    "attachments",
];

/// The person behind the call, if there is one.
fn person(caller: &Caller) -> Option<&str> {
    caller.session.user_id.as_deref()
}

fn keep(body: &mut Map<String, Value>, fields: &[&str]) {
    body.retain(|key, _| fields.contains(&key.as_str()));
}

/// A body's or a row's text, `""` when missing.
fn text_of(value: Option<&Value>) -> &str {
    value.and_then(Value::as_str).unwrap_or_default()
}

fn no_channel_access() -> Fail {
    forbidden("You do not have access to this channel").into()
}

fn missing(label: &str, row: &Value) -> Fail {
    not_found(label, text_of(row.get("id"))).into()
}

impl ChatObject {
    /// The channel a row belongs to.
    fn channel_of(self, row: &Value) -> &str {
        text_of(row.get(if self == Self::Channels {
            "id"
        } else {
            "channelId"
        }))
    }

    /// The condition a list adds: the rows the person may see. A `channelId`
    /// they may not read is a 403, as in WeldChat.
    pub(crate) async fn listed(self, caller: &Caller, q: &Parsed) -> Result<Condition, Fail> {
        let all = Condition::all();
        let Some(user) = person(caller) else {
            return Ok(all);
        };
        let column = match self {
            Self::Bookmarks => return Ok(all.add(chat_bookmarks::Column::UserId.eq(user))),
            Self::Drafts => return Ok(all.add(chat_drafts::Column::UserId.eq(user))),
            Self::Channels => return Ok(listed_channels(&caller.db, user, None).await?),
            Self::Members => chat_channel_members::Column::ChannelId.into_expr(),
            Self::Messages => chat_messages::Column::ChannelId.into_expr(),
        };
        if let Some(channel) = q.text("channelId") {
            // The list's own filter keeps it to that channel.
            return if can_access_channel(&caller.db, channel, user, None).await? {
                Ok(all)
            } else {
                Err(no_channel_access())
            };
        }
        let channels = Query::select()
            .column((chat_channels::Entity, chat_channels::Column::Id))
            .from(chat_channels::Entity)
            .cond_where(listed_channels(&caller.db, user, None).await?)
            .to_owned();
        Ok(all.add(sea_orm::ExprTrait::in_subquery(column, channels)))
    }

    /// Whether the person may see `row`, or the 404.
    pub(crate) async fn read(self, caller: &Caller, label: &str, row: &Value) -> Result<(), Fail> {
        let Some(user) = person(caller) else {
            return Ok(());
        };
        let visible = match self {
            Self::Bookmarks | Self::Drafts => text_of(row.get("userId")) == user,
            Self::Channels | Self::Members | Self::Messages => {
                can_access_channel(&caller.db, self.channel_of(row), user, None).await?
            }
        };
        if visible {
            Ok(())
        } else {
            Err(missing(label, row))
        }
    }

    /// Before a create: whether the person may, and the fields that are not
    /// theirs to choose.
    pub(crate) async fn create(
        self,
        caller: &Caller,
        body: &mut Map<String, Value>,
    ) -> Result<(), Fail> {
        let Some(user) = person(caller) else {
            return Ok(());
        };
        match self {
            Self::Channels => {
                let kind = match body.get("type") {
                    None | Some(Value::Null) => "public".to_owned(),
                    Some(kind) => text_of(Some(kind)).to_owned(),
                };
                if kind != "public" && kind != "private" {
                    return Err(bad_request("type must be public or private").into());
                }
                keep(body, CHANNEL_FIELDS);
                body.insert("type".into(), json!(kind));
                body.insert("createdBy".into(), json!(user));
                // The creator, who joins as its owner ([`Self::created`]).
                body.insert("memberCount".into(), json!(1));
                Ok(())
            }
            Self::Members => create_member(caller, user, body).await,
            Self::Messages => create_message(caller, user, body).await,
            Self::Bookmarks => create_bookmark(caller, user, body).await,
            Self::Drafts => {
                keep(body, DRAFT_FIELDS);
                body.insert("userId".into(), json!(user));
                Ok(())
            }
        }
    }

    /// After a create: a channel's creator is its owner, or they could not
    /// open or manage it.
    pub(crate) async fn created(self, caller: &Caller, id: &str) -> Result<(), Fail> {
        let (Self::Channels, Some(user)) = (self, person(caller)) else {
            return Ok(());
        };
        let at = utc_now();
        chat_channel_members::Entity::insert(chat_channel_members::ActiveModel {
            id: Set(generate_id("cmb")),
            channel_id: Set(id.to_owned()),
            user_id: Set(user.to_owned()),
            role: Set("owner".to_owned()),
            joined_at: Set(at),
            created_at: Set(at),
            ..Default::default()
        })
        .exec_without_returning(&orm(&caller.db))
        .await?;
        Ok(())
    }

    /// Before an update of `row`: whether the person may, and only the fields
    /// they may change. False when that leaves nothing to write.
    pub(crate) async fn update(
        self,
        caller: &Caller,
        label: &str,
        row: &Value,
        body: &mut Map<String, Value>,
    ) -> Result<bool, Fail> {
        let Some(user) = person(caller) else {
            return Ok(true);
        };
        if self != Self::Members {
            self.read(caller, label, row).await?;
        }
        let channel = self.channel_of(row);
        match self {
            Self::Channels => {
                if !is_channel_moderator(&caller.db, channel, user).await? {
                    return Err(forbidden(
                        "Only channel owners and admins can update this channel",
                    )
                    .into());
                }
                keep(body, CHANNEL_FIELDS);
            }
            Self::Members => {
                let moderator = is_channel_moderator(&caller.db, channel, user).await?;
                if !moderator && text_of(row.get("userId")) != user {
                    self.read(caller, label, row).await?;
                    return Err(forbidden("You cannot modify this membership").into());
                }
                keep(body, MEMBER_EDIT_FIELDS);
                let role = text_of(body.get("role"));
                let grants = moderator
                    && (role != "owner" || role_in(caller, channel, user).await? == "owner");
                if !grants {
                    body.remove("role");
                }
            }
            Self::Messages => {
                if text_of(row.get("authorId")) != user {
                    return Err(forbidden("You can only edit your own messages").into());
                }
                if text_of(row.get("type")) == "system" {
                    return Err(bad_request("System messages cannot be edited").into());
                }
                keep(body, MESSAGE_EDIT_FIELDS);
            }
            Self::Bookmarks => keep(body, &["note"]),
            Self::Drafts => keep(body, DRAFT_FIELDS),
        }
        Ok(!body.is_empty())
    }

    /// Whether the person may remove `row`.
    pub(crate) async fn remove(
        self,
        caller: &Caller,
        label: &str,
        row: &Value,
    ) -> Result<(), Fail> {
        let Some(user) = person(caller) else {
            return Ok(());
        };
        let own = match self {
            // One's own membership goes even where the channel is closed.
            Self::Members => text_of(row.get("userId")) == user,
            Self::Messages => {
                self.read(caller, label, row).await?;
                text_of(row.get("authorId")) == user
            }
            Self::Channels => {
                self.read(caller, label, row).await?;
                false
            }
            Self::Bookmarks | Self::Drafts => {
                return self.read(caller, label, row).await;
            }
        };
        if own || is_channel_moderator(&caller.db, self.channel_of(row), user).await? {
            return Ok(());
        }
        self.read(caller, label, row).await?;
        Err(forbidden(match self {
            Self::Members => "You cannot remove this member",
            Self::Messages => "You can only delete your own messages",
            _ => "Only channel owners and admins can delete this channel",
        })
        .into())
    }
}

/// The person's role in the channel, `""` without a membership.
async fn role_in(caller: &Caller, channel: &str, user: &str) -> Result<String, Fail> {
    Ok(get_channel_role(&caller.db, channel, user)
        .await?
        .unwrap_or_default())
}

/// Joining oneself takes access to the channel and gives the plain role;
/// adding someone else takes a channel moderator, and only an owner makes
/// another owner. An agent must be one the person may use.
async fn create_member(
    caller: &Caller,
    user: &str,
    body: &mut Map<String, Value>,
) -> Result<(), Fail> {
    let channel = text_of(body.get("channelId")).to_owned();
    let target = text_of(body.get("userId")).to_owned();
    let mut role = match text_of(body.get("role")) {
        "" => "member".to_owned(),
        role => role.to_owned(),
    };
    let agent = target.starts_with("agt_");
    if !agent && text_of(body.get("memberType")) == "agent" {
        return Err(bad_request(format!("Invalid agent id: {target}")).into());
    }
    if agent {
        let grants = caller.session.member.as_ref().and_then(|m| m.0.grants());
        let viewer = agent_viewer_for(user, grants);
        if !inaccessible_agent_ids(&caller.db, std::slice::from_ref(&target), &viewer)
            .await?
            .is_empty()
        {
            return Err(forbidden("You do not have access to this agent").into());
        }
    }
    if target == user {
        if !can_access_channel(&caller.db, &channel, user, None).await? {
            return Err(forbidden("You cannot join this channel").into());
        }
        "member".clone_into(&mut role);
    } else {
        if !is_channel_moderator(&caller.db, &channel, user).await? {
            return Err(forbidden("Only a channel admin can add members").into());
        }
        if role == "owner" && role_in(caller, &channel, user).await? != "owner" {
            "admin".clone_into(&mut role);
        }
    }
    body.clear();
    body.insert("channelId".into(), json!(channel));
    body.insert("userId".into(), json!(target));
    body.insert("role".into(), json!(role));
    body.insert(
        "memberType".into(),
        json!(if agent { "agent" } else { "user" }),
    );
    Ok(())
}

/// A message in a channel the person may write in, by the person.
async fn create_message(
    caller: &Caller,
    user: &str,
    body: &mut Map<String, Value>,
) -> Result<(), Fail> {
    let db = &caller.db;
    let channel = text_of(body.get("channelId"));
    if channel.is_empty() {
        return Err(bad_request("channelId is required").into());
    }
    if !can_access_channel(db, channel, user, None).await? {
        return Err(no_channel_access());
    }
    // Some record chats are read by more people than may write in them
    // (ADR CHAT-007).
    let record: Option<(String, Option<String>, Option<String>)> =
        chat_channels::Entity::find_by_id(channel)
            .select_only()
            .columns([
                chat_channels::Column::Type,
                chat_channels::Column::EntityType,
                chat_channels::Column::EntityId,
            ])
            .into_tuple()
            .one(&orm(db))
            .await?;
    if let Some((kind, Some(entity_type), Some(entity_id))) = record
        && kind == "entity"
        && let Some(provider) = entity::provider(&entity_type)
        && !can_post_in_record_chat(provider, db, user, &entity_id, &Can::user(db, user)).await?
    {
        return Err(forbidden("You may read this chat but not write in it").into());
    }
    let parent = text_of(body.get("parentId"));
    if !parent.is_empty() && message_channel(caller, parent).await?.as_deref() != Some(channel) {
        return Err(bad_request("Thread parent message not found in this channel").into());
    }
    let name: Option<Option<String>> = workspace_members::Entity::find()
        .select_only()
        .column(workspace_members::Column::Name)
        .filter(workspace_members::Column::UserId.eq(user))
        .into_tuple()
        .one(&orm(db))
        .await?;
    keep(body, MESSAGE_FIELDS);
    // The quote of an inline reply is the server's to make.
    if let Some(Value::Object(metadata)) = body.get_mut("metadata") {
        metadata.remove("replyTo");
    }
    body.insert("authorId".into(), json!(user));
    body.insert(
        "authorName".into(),
        json!(name.flatten().unwrap_or_else(|| "Unknown".to_owned())),
    );
    Ok(())
}

/// The channel of a live message.
async fn message_channel(caller: &Caller, id: &str) -> Result<Option<String>, Fail> {
    Ok(chat_messages::Entity::find_by_id(id)
        .select_only()
        .column(chat_messages::Column::ChannelId)
        .filter(chat_messages::Column::DeletedAt.is_null())
        .into_tuple()
        .one(&orm(&caller.db))
        .await?)
}

/// The person's bookmark on a message they may read, in the channel it was
/// posted in.
async fn create_bookmark(
    caller: &Caller,
    user: &str,
    body: &mut Map<String, Value>,
) -> Result<(), Fail> {
    let message = text_of(body.get("messageId")).to_owned();
    if message.is_empty() {
        return Err(bad_request("messageId is required").into());
    }
    let sent = text_of(body.get("channelId"));
    let channel = match message_channel(caller, &message).await? {
        Some(channel)
            if (sent.is_empty() || sent == channel)
                && can_access_channel(&caller.db, &channel, user, None).await? =>
        {
            channel
        }
        _ => return Err(not_found("ChatMessage", &message).into()),
    };
    keep(body, &["messageId", "note"]);
    body.insert("channelId".into(), json!(channel));
    body.insert("userId".into(), json!(user));
    Ok(())
}

#[cfg(test)]
mod tests;
