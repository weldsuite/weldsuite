//! WeldChat's analytics (ADR EVT-023): the metrics of its Analytics
//! overview, on the shared `weldsuite-analytics` crate, read live from the
//! tenant database.
//!
//! | Metric | What it counts |
//! |---|---|
//! | `chat.messages` | Messages sent in the range |
//! | `chat.replies` | Those that answer in a thread |
//! | `chat.files` | Those with a file |
//! | `chat.calls` | Calls started in the range |
//! | `chat.call_minutes` | Minutes the answered calls took |
//!
//! - **Numbers follow access**: only the conversations WeldChat lists for
//!   the caller ([`listed_channels`]), so nobody learns from a number that
//!   others talk in private. A caller without a user counts the public
//!   channels.
//! - **There is no number per person.** How much somebody writes says
//!   nothing about their work, and a ranking of colleagues is not what this
//!   page is for. Direct messages are one row together, not one per
//!   colleague.
//! - Deleted messages and WeldChat's own notices count nowhere.

use std::sync::LazyLock;

use async_trait::async_trait;
use jiff::civil::Date;
use jiff::tz::TimeZone;
use sea_orm::sea_query::Expr;
use sea_orm::{
    ColumnTrait, Condition, DbErr, EntityTrait, JoinType, QueryFilter, QuerySelect, RelationDef,
    Select,
};
use std::collections::HashMap;
use weldsuite_analytics::catalogue::Polarity;
use weldsuite_analytics::grouped::{At, Measure, first_day, summed};
use weldsuite_analytics::labels::{name_rows, name_unset};
use weldsuite_analytics::metric::{Metric, MetricAnswer, MetricQuery, OverviewLayout};
use weldsuite_analytics::tally::within_period;
use weldsuite_analytics::{
    AccessScope, AnalyticsApp, AnalyticsError, AppContext, Catalogue, CountTally, MetricSpec,
    MinutesTally, RowAccess, Via,
};
use weldsuite_db::PgPool;
use weldsuite_schema::tenant::{
    chat_calls as calls, chat_channels as channels, chat_messages as messages,
};

use crate::access::{Can, listed_channels, public_channels};

/// WeldChat as an analytics app: `weldchat:analytics:read`, metrics `chat.*`.
pub const APP: AnalyticsApp = AnalyticsApp::new("weldchat", "chat");

/// The overview page at `/weldchat/analytics`.
pub const LAYOUT: OverviewLayout = OverviewLayout {
    kpis: &[MESSAGES.id, REPLIES.id, FILES.id, CALLS.id, CALL_MINUTES.id],
    series: &[MESSAGES.id, REPLIES.id, CALLS.id, CALL_MINUTES.id],
    breakdowns: &[
        (MESSAGES.id, "channel"),
        (MESSAGES.id, "channel_type"),
        (CALL_MINUTES.id, "channel"),
        (FILES.id, "channel"),
    ],
    breakdown_limit: 10,
};

const DIMENSIONS: &[&str] = &["channel", "channel_type"];

const MESSAGES: MetricSpec = MetricSpec {
    polarity: Polarity::Neutral,
    dimensions: DIMENSIONS,
    headline: true,
    ..MetricSpec::count(
        "chat.messages",
        "chat.messages",
        "How many messages were sent in the range in the conversations the caller sees, replies in threads included; deleted messages are left out.",
    )
};

const REPLIES: MetricSpec = MetricSpec {
    polarity: Polarity::Neutral,
    dimensions: DIMENSIONS,
    headline: true,
    ..MetricSpec::count(
        "chat.replies",
        "chat.replies",
        "How many of the messages sent in the range answer in a thread.",
    )
};

const FILES: MetricSpec = MetricSpec {
    polarity: Polarity::Neutral,
    dimensions: DIMENSIONS,
    ..MetricSpec::count(
        "chat.files",
        "chat.files",
        "How many of the messages sent in the range have a file, a picture or a clip with them.",
    )
};

const CALLS: MetricSpec = MetricSpec {
    polarity: Polarity::Neutral,
    dimensions: DIMENSIONS,
    headline: true,
    ..MetricSpec::count(
        "chat.calls",
        "chat.calls",
        "How many voice and video calls were started in the range in the conversations the caller sees, answered or not.",
    )
};

const CALL_MINUTES: MetricSpec = MetricSpec {
    polarity: Polarity::Neutral,
    dimensions: DIMENSIONS,
    headline: true,
    ..MetricSpec::count(
        "chat.call_minutes",
        "chat.callMinutes",
        "How many minutes the answered calls that started in the range took together, whoever was in them.",
    )
};

/// What the chat metrics read with.
#[derive(Debug, Clone)]
pub struct ChatAnalytics {
    pub db: PgPool,
    /// The conversations that count, as a condition on `chat_channels`.
    channels: Condition,
    /// Whether the caller may read messages (`messages:read`); without it
    /// every metric is refused.
    messages: bool,
}

impl ChatAnalytics {
    /// The conversations WeldChat lists for `user`, or the public channels
    /// without one. `messages` is whether they may read messages at all;
    /// `can` checks what else they may (a record chat's record).
    pub async fn load(
        db: PgPool,
        user: Option<&str>,
        can: Option<&Can<'_>>,
        messages: bool,
    ) -> Result<Self, DbErr> {
        let channels = match user {
            Some(user) if messages => listed_channels(&db, user, can).await?,
            _ => public_channels(),
        };
        Ok(Self {
            db,
            channels,
            messages,
        })
    }

    /// The messages sent in the period in the caller's conversations.
    fn sent(&self, query: &MetricQuery<'_>) -> Select<messages::Entity> {
        let channel: RelationDef = messages::Entity::belongs_to(channels::Entity)
            .from(messages::Column::ChannelId)
            .to(channels::Column::Id)
            .into();
        messages::Entity::find()
            .join(JoinType::InnerJoin, channel)
            .filter(self.channels.clone())
            .filter(within_period(messages::Column::CreatedAt, query))
            .filter(messages::Column::DeletedAt.is_null())
            .filter(messages::Column::Type.ne("system"))
    }

    /// The calls started in the period in the caller's conversations.
    fn called(&self, query: &MetricQuery<'_>) -> Select<calls::Entity> {
        let channel: RelationDef = calls::Entity::belongs_to(channels::Entity)
            .from(calls::Column::ChannelId)
            .to(channels::Column::Id)
            .into();
        calls::Entity::find()
            .join(JoinType::InnerJoin, channel)
            .filter(self.channels.clone())
            .filter(within_period(calls::Column::CreatedAt, query))
    }
}

/// The caller of a chat metric. What they see is a condition on the
/// conversations ([`ChatAnalytics::load`]), not a list of ids.
pub fn scope(workspace_id: impl Into<String>, user_id: Option<String>, via: Via) -> AccessScope {
    let rows = user_id.clone().map_or(RowAccess::All, RowAccess::OwnedBy);
    AccessScope::new(workspace_id, user_id, via, rows)
}

static CATALOGUE: LazyLock<Catalogue<ChatAnalytics>> = LazyLock::new(|| {
    Catalogue::new(
        APP,
        vec![
            Box::new(ChatMetric::Messages),
            Box::new(ChatMetric::Replies),
            Box::new(ChatMetric::Files),
            Box::new(ChatMetric::Calls),
            Box::new(ChatMetric::CallMinutes),
        ],
    )
    .expect("WeldChat's analytics catalogue is valid")
});

#[async_trait]
impl AppContext for ChatAnalytics {
    fn catalogue() -> &'static Catalogue<Self> {
        &CATALOGUE
    }

    fn layout() -> &'static OverviewLayout {
        &LAYOUT
    }

    fn db(&self) -> &PgPool {
        &self.db
    }

    /// The first conversation's day: no message is older, and there are far
    /// fewer of them to look through.
    async fn earliest_day(&self, zone: &TimeZone) -> Result<Option<Date>, DbErr> {
        let find = channels::Entity::find().filter(self.channels.clone());
        let created = At::Naive(r#""chat_channels"."created_at""#);
        first_day(&self.db, find, created, zone).await
    }
}

const SENT: At = At::Naive(r#""chat_messages"."created_at""#);
const CALLED: At = At::Naive(r#""chat_calls"."created_at""#);

/// The key of the direct messages together.
const DIRECT: &str = "dm";

fn key(dimension: &str) -> Option<Expr> {
    Some(Expr::cust(match dimension {
        "channel" => {
            r#"case when "chat_channels"."type" = 'dm' then 'dm' else "chat_channels"."id" end"#
        }
        "channel_type" => r#""chat_channels"."type""#,
        _ => return None,
    }))
}

#[derive(Debug, Clone, Copy)]
enum ChatMetric {
    Messages,
    Replies,
    Files,
    Calls,
    CallMinutes,
}

#[async_trait]
impl Metric<ChatAnalytics> for ChatMetric {
    fn spec(&self) -> &'static MetricSpec {
        match self {
            Self::Messages => &MESSAGES,
            Self::Replies => &REPLIES,
            Self::Files => &FILES,
            Self::Calls => &CALLS,
            Self::CallMinutes => &CALL_MINUTES,
        }
    }

    async fn compute(
        &self,
        ctx: &ChatAnalytics,
        query: &MetricQuery<'_>,
    ) -> Result<MetricAnswer, AnalyticsError> {
        if !ctx.messages {
            return Err(AnalyticsError::Forbidden);
        }
        let db = &ctx.db;
        let sent = Measure::rows(SENT, key);
        let called = Measure::rows(CALLED, key);
        let mut answer = match self {
            Self::Messages => summed::<_, CountTally>(db, query, ctx.sent(query), sent).await?,
            Self::Replies => {
                let find = ctx
                    .sent(query)
                    .filter(messages::Column::ParentId.is_not_null());
                summed::<_, CountTally>(db, query, find, sent).await?
            }
            Self::Files => {
                let find = ctx
                    .sent(query)
                    .filter(messages::Column::HasAttachments.eq(true));
                summed::<_, CountTally>(db, query, find, sent).await?
            }
            Self::Calls => summed::<_, CountTally>(db, query, ctx.called(query), called).await?,
            Self::CallMinutes => {
                // A missed call has a length too: how long it rang.
                let find = ctx.called(query).filter(calls::Column::Status.eq("ended"));
                let seconds = Measure {
                    count: Expr::cust(r#"coalesce(sum("chat_calls"."duration"), 0)::bigint"#),
                    ..called
                };
                summed::<_, MinutesTally>(db, query, find, seconds).await?
            }
        };
        if query.dimension() == Some("channel") {
            let (id, name) = (channels::Column::Id, channels::Column::Name);
            name_rows::<channels::Entity>(db, id, name, &mut answer).await?;
            let direct = "Direct messages".to_owned();
            answer.relabel(&HashMap::from([(DIRECT.to_owned(), direct)]));
        } else {
            name_unset(&mut answer);
        }
        Ok(answer)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_catalogue_and_its_layout_are_valid() {
        let catalogue = ChatAnalytics::catalogue();
        assert_eq!(catalogue.len(), 5);
        catalogue.check_layout(&LAYOUT).expect("a valid layout");
        assert_eq!(catalogue.headlines().count(), 4);
        for spec in catalogue.specs() {
            assert!(spec.description.ends_with('.'), "{}", spec.id);
            for dimension in spec.dimensions {
                assert!(key(dimension).is_some(), "{} {dimension}", spec.id);
            }
            // No ranking of colleagues, on any surface.
            for person in ["member", "author", "sender"] {
                assert!(!spec.takes_dimension(person), "{} {person}", spec.id);
            }
        }
        assert!(key("unknown").is_none());
    }
}
