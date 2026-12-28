//! WeldReach's analytics (ADR EVT-023): the metrics of its Analytics
//! overview, on the shared `weldsuite-analytics` crate, read live from the
//! tenant database and grouped in SQL.
//!
//! | Metric | What it counts |
//! |---|---|
//! | `reach.sent` | E-mails sent in the range |
//! | `reach.replies` | Replies received in the range |
//! | `reach.interested` | Those from someone interested |
//! | `reach.reply_rate` | Replies out of the e-mails sent |
//! | `reach.bounce_rate` | Bounced prospects out of the e-mails sent |
//! | `reach.unsubscribed` | Prospects who unsubscribed in the range |
//!
//! They count what the app's overview counts ([`crate::overview`]), so the
//! last seven days give the same numbers in the same time zone: a reply is
//! one a person wrote (no automatic answer), and falls on the day it came
//! in, whenever the e-mail it answers was sent; a prospect bounced or
//! unsubscribed on the day their enrollment last changed. Both rates are
//! capped at 100%.
//!
//! No WeldReach list filters rows per person, so the access scope is
//! [`RowAccess::All`]. Every reach timestamp is a `timestamptz`.

use std::sync::LazyLock;

use async_trait::async_trait;
use jiff::Timestamp;
use jiff::civil::Date;
use jiff::tz::TimeZone;
use sea_orm::sea_query::{Expr, Func, IntoColumnRef};
use sea_orm::{ColumnTrait, Condition, DbErr, EntityTrait, QueryFilter, QuerySelect, Select};
use time::OffsetDateTime;
use weldsuite_analytics::catalogue::Polarity;
use weldsuite_analytics::grouped::{At, Measure, placed};
use weldsuite_analytics::labels::{name_rows, name_unset};
use weldsuite_analytics::metric::{Metric, MetricAnswer, MetricQuery, OverviewLayout};
use weldsuite_analytics::tally::{Placed, Tally, assemble};
use weldsuite_analytics::{
    AccessScope, AnalyticsApp, AnalyticsError, AppContext, Catalogue, CountTally, MetricKind,
    MetricSpec, MetricValue, RatioTally, RowAccess, Via,
};
use weldsuite_db::{PgPool, orm};
use weldsuite_schema::tenant::{
    reach_campaigns, reach_enrollments as enrollments, reach_mailboxes, reach_messages as messages,
};

/// WeldReach as an analytics app: `weldreach:analytics:read`, metrics
/// `reach.*`.
pub const APP: AnalyticsApp = AnalyticsApp::new("weldreach", "reach");

/// The overview page at `/weldreach/analytics`.
pub const LAYOUT: OverviewLayout = OverviewLayout {
    kpis: &[
        SENT.id,
        REPLIES.id,
        INTERESTED.id,
        REPLY_RATE.id,
        BOUNCE_RATE.id,
        UNSUBSCRIBED.id,
    ],
    series: &[SENT.id, REPLIES.id, INTERESTED.id],
    breakdowns: &[
        (SENT.id, "campaign"),
        (REPLIES.id, "campaign"),
        (REPLY_RATE.id, "campaign"),
        (REPLIES.id, "label"),
        (BOUNCE_RATE.id, "mailbox"),
    ],
    breakdown_limit: 10,
};

const DIMENSIONS: &[&str] = &["campaign", "mailbox"];
const FILTERS: &[&str] = &["campaignId", "mailboxId"];

const SENT: MetricSpec = MetricSpec {
    dimensions: DIMENSIONS,
    filters: FILTERS,
    headline: true,
    ..MetricSpec::count(
        "reach.sent",
        "reach.sent",
        "How many e-mails WeldReach sent in the range, follow-ups and answers from its inbox included; warmup e-mails are left out.",
    )
};

const REPLIES: MetricSpec = MetricSpec {
    dimensions: &["campaign", "mailbox", "label"],
    filters: FILTERS,
    headline: true,
    ..MetricSpec::count(
        "reach.replies",
        "reach.replies",
        "How many replies prospects wrote in the range, on the day each came in; automatic answers and bounces are left out.",
    )
};

const INTERESTED: MetricSpec = MetricSpec {
    dimensions: DIMENSIONS,
    filters: FILTERS,
    headline: true,
    ..MetricSpec::count(
        "reach.interested",
        "reach.interested",
        "How many of the replies received in the range are labelled interested or meeting request.",
    )
};

const REPLY_RATE: MetricSpec = MetricSpec {
    kind: MetricKind::Ratio,
    dimensions: DIMENSIONS,
    filters: FILTERS,
    headline: true,
    ..MetricSpec::count(
        "reach.reply_rate",
        "reach.replyRate",
        "The replies received in the range out of the e-mails sent in the range, at most 100%.",
    )
};

const BOUNCE_RATE: MetricSpec = MetricSpec {
    kind: MetricKind::Ratio,
    polarity: Polarity::LowerIsBetter,
    dimensions: DIMENSIONS,
    filters: FILTERS,
    ..MetricSpec::count(
        "reach.bounce_rate",
        "reach.bounceRate",
        "The prospects whose e-mail bounced in the range out of the e-mails sent in the range, at most 100%.",
    )
};

const UNSUBSCRIBED: MetricSpec = MetricSpec {
    polarity: Polarity::LowerIsBetter,
    dimensions: DIMENSIONS,
    filters: FILTERS,
    ..MetricSpec::count(
        "reach.unsubscribed",
        "reach.unsubscribed",
        "How many prospects unsubscribed from a campaign in the range.",
    )
};

/// What the reach metrics read with: the tenant database and what the caller
/// may read of it.
#[derive(Debug, Clone)]
pub struct ReachAnalytics {
    pub db: PgPool,
    /// Whether the caller may read campaigns (`reach_campaigns:read`), as
    /// the module's overview asks; without it every metric is refused.
    pub campaigns: bool,
}

/// The caller of a reach metric: who may read campaigns sees every record.
pub fn scope(workspace_id: impl Into<String>, user_id: Option<String>, via: Via) -> AccessScope {
    AccessScope::new(workspace_id, user_id, via, RowAccess::All)
}

static CATALOGUE: LazyLock<Catalogue<ReachAnalytics>> = LazyLock::new(|| {
    Catalogue::new(
        APP,
        vec![
            Box::new(ReachMetric::Sent),
            Box::new(ReachMetric::Replies),
            Box::new(ReachMetric::Interested),
            Box::new(ReachMetric::ReplyRate),
            Box::new(ReachMetric::BounceRate),
            Box::new(ReachMetric::Unsubscribed),
        ],
    )
    .expect("WeldReach's analytics catalogue is valid")
});

#[async_trait]
impl AppContext for ReachAnalytics {
    fn catalogue() -> &'static Catalogue<Self> {
        &CATALOGUE
    }

    fn layout() -> &'static OverviewLayout {
        &LAYOUT
    }

    fn db(&self) -> &PgPool {
        &self.db
    }

    async fn earliest_day(&self, zone: &TimeZone) -> Result<Option<Date>, DbErr> {
        let first: Option<Option<OffsetDateTime>> = messages::Entity::find()
            .select_only()
            .expr(Func::min(Expr::col(messages::Column::CreatedAt)))
            .into_tuple()
            .one(&orm(&self.db))
            .await?;
        Ok(first
            .flatten()
            .and_then(|at| Timestamp::from_nanosecond(at.unix_timestamp_nanos()).ok())
            .map(|at| at.to_zoned(zone.clone()).date()))
    }
}

/// The campaign and the mailbox the query names, if any.
fn filtered<C: ColumnTrait>(query: &MetricQuery<'_>, campaign: C, mailbox: C) -> Condition {
    let named = |key: &str, column: C| {
        query
            .filter(key)
            .map(str::trim)
            .filter(|id| !id.is_empty())
            .map(|id| column.eq(id))
    };
    Condition::all()
        .add_option(named("campaignId", campaign))
        .add_option(named("mailboxId", mailbox))
}

/// `start <= column < end` over the query's period.
fn inside(query: &MetricQuery<'_>, column: impl ColumnTrait) -> Condition {
    let at = |moment: Timestamp| {
        OffsetDateTime::from_unix_timestamp_nanos(moment.as_nanosecond())
            .unwrap_or(OffsetDateTime::UNIX_EPOCH)
    };
    Condition::all()
        .add(column.gte(at(query.period.start)))
        .add(column.lt(at(query.period.end)))
}

fn message_key(dimension: &str) -> Option<Expr> {
    let column = match dimension {
        "campaign" => messages::Column::CampaignId,
        "mailbox" => messages::Column::MailboxId,
        "label" => messages::Column::Label,
        _ => return None,
    };
    Some(Expr::col((messages::Entity, column).into_column_ref()))
}

fn enrollment_key(dimension: &str) -> Option<Expr> {
    let column = match dimension {
        "campaign" => enrollments::Column::CampaignId,
        "mailbox" => enrollments::Column::MailboxId,
        _ => return None,
    };
    Some(Expr::col((enrollments::Entity, column).into_column_ref()))
}

fn messages_of(query: &MetricQuery<'_>) -> Select<messages::Entity> {
    messages::Entity::find().filter(filtered(
        query,
        messages::Column::CampaignId,
        messages::Column::MailboxId,
    ))
}

type Counts = Result<Vec<Placed<CountTally>>, DbErr>;

/// The e-mails sent in the period.
async fn sent(db: &PgPool, query: &MetricQuery<'_>) -> Counts {
    let find = messages_of(query)
        .filter(messages::Column::Direction.eq("out"))
        .filter(messages::Column::Status.eq("sent"))
        .filter(inside(query, messages::Column::SentAt));
    let at = At::Zoned(r#""reach_messages"."sent_at""#);
    placed(db, query, find, Measure::rows(at, message_key)).await
}

/// The replies received in the period; the interested ones alone if so
/// asked.
async fn replies(db: &PgPool, query: &MetricQuery<'_>, interested: bool) -> Counts {
    let mut find = messages_of(query)
        .filter(messages::Column::Direction.eq("in"))
        .filter(messages::Column::Kind.eq("reply"))
        .filter(inside(query, messages::Column::ReceivedAt));
    if interested {
        find = find.filter(messages::Column::Label.is_in(["interested", "meeting_request"]));
    }
    let at = At::Zoned(r#""reach_messages"."received_at""#);
    placed(db, query, find, Measure::rows(at, message_key)).await
}

/// The enrollments that ended as `status` in the period.
async fn ended(db: &PgPool, query: &MetricQuery<'_>, status: &str) -> Counts {
    let find = enrollments::Entity::find()
        .filter(filtered(
            query,
            enrollments::Column::CampaignId,
            enrollments::Column::MailboxId,
        ))
        .filter(enrollments::Column::Status.eq(status))
        .filter(inside(query, enrollments::Column::UpdatedAt));
    let at = At::Zoned(r#""reach_enrollments"."updated_at""#);
    placed(db, query, find, Measure::rows(at, enrollment_key)).await
}

/// A share of the e-mails sent, at most all of them: a reply can come in
/// after the range its e-mail was sent in.
#[derive(Debug, Clone, Copy, Default)]
struct OfSent(RatioTally);

impl Tally for OfSent {
    fn value(&self) -> MetricValue {
        let RatioTally {
            numerator,
            denominator,
        } = self.0;
        MetricValue::ratio(numerator.min(denominator), denominator)
    }

    fn merged(&self, other: &Self) -> Self {
        Self(self.0.merged(&other.0))
    }
}

/// `part` out of `sent`, group by group.
fn rate(
    query: &MetricQuery<'_>,
    part: Vec<Placed<CountTally>>,
    sent: Vec<Placed<CountTally>>,
) -> MetricAnswer {
    let share = |rows: Vec<Placed<CountTally>>, tally: fn(i64) -> RatioTally| {
        rows.into_iter().map(move |row| Placed {
            bucket: row.bucket,
            key: row.key,
            tally: OfSent(tally(row.tally.0)),
        })
    };
    let parts = share(part, |numerator| RatioTally {
        numerator,
        denominator: 0,
    });
    let sent = share(sent, |denominator| RatioTally {
        numerator: 0,
        denominator,
    });
    assemble(query, parts.chain(sent).collect())
}

#[derive(Debug, Clone, Copy)]
enum ReachMetric {
    Sent,
    Replies,
    Interested,
    ReplyRate,
    BounceRate,
    Unsubscribed,
}

#[async_trait]
impl Metric<ReachAnalytics> for ReachMetric {
    fn spec(&self) -> &'static MetricSpec {
        match self {
            Self::Sent => &SENT,
            Self::Replies => &REPLIES,
            Self::Interested => &INTERESTED,
            Self::ReplyRate => &REPLY_RATE,
            Self::BounceRate => &BOUNCE_RATE,
            Self::Unsubscribed => &UNSUBSCRIBED,
        }
    }

    async fn compute(
        &self,
        ctx: &ReachAnalytics,
        query: &MetricQuery<'_>,
    ) -> Result<MetricAnswer, AnalyticsError> {
        if !ctx.campaigns {
            return Err(AnalyticsError::Forbidden);
        }
        let db = &ctx.db;
        let mut answer = match self {
            Self::Sent => assemble(query, sent(db, query).await?),
            Self::Replies => assemble(query, replies(db, query, false).await?),
            Self::Interested => assemble(query, replies(db, query, true).await?),
            Self::ReplyRate => rate(
                query,
                replies(db, query, false).await?,
                sent(db, query).await?,
            ),
            Self::BounceRate => rate(
                query,
                ended(db, query, "bounced").await?,
                sent(db, query).await?,
            ),
            Self::Unsubscribed => assemble(query, ended(db, query, "unsubscribed").await?),
        };
        match query.dimension() {
            Some("campaign") => {
                let (id, name) = (reach_campaigns::Column::Id, reach_campaigns::Column::Name);
                name_rows::<reach_campaigns::Entity>(db, id, name, &mut answer).await?;
            }
            Some("mailbox") => {
                let (id, name) = (reach_mailboxes::Column::Id, reach_mailboxes::Column::Email);
                name_rows::<reach_mailboxes::Entity>(db, id, name, &mut answer).await?;
            }
            _ => name_unset(&mut answer),
        }
        Ok(answer)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_catalogue_and_its_layout_are_valid() {
        let catalogue = ReachAnalytics::catalogue();
        assert_eq!(catalogue.len(), 6);
        catalogue.check_layout(&LAYOUT).expect("a valid layout");
        assert_eq!(catalogue.headlines().count(), 4);
        for spec in catalogue.specs() {
            assert!(spec.description.ends_with('.'), "{}", spec.id);
            for filter in FILTERS {
                assert!(spec.takes_filter(filter), "{} {filter}", spec.id);
            }
            for dimension in spec.dimensions {
                assert!(message_key(dimension).is_some(), "{} {dimension}", spec.id);
            }
        }
    }

    #[test]
    fn a_rate_is_never_more_than_everything_sent() {
        let share = OfSent(RatioTally {
            numerator: 3,
            denominator: 2,
        });
        assert_eq!(share.value(), MetricValue::ratio(2, 2));
        assert_eq!(OfSent::default().value(), MetricValue::ratio(0, 0));
    }
}
