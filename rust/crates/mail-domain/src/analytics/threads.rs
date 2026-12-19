//! The thread metrics (`mail_messages` by mailbox and thread): how long the
//! first reply took, and the threads waiting for one now.
//!
//! Each reads one row per thread, grouped in SQL over the threads that can
//! count (a reply sent in the range; a message in the inbox), and decides
//! the rest here.

use async_trait::async_trait;
use jiff::Timestamp;
use sea_orm::sea_query::{Expr, Func, Query};
use sea_orm::{EntityTrait, FromQueryResult, QueryFilter, QuerySelect};
use time::PrimitiveDateTime;
use weldsuite_analytics::catalogue::{DAY_WEEK_MONTH, Polarity};
use weldsuite_analytics::metric::{Metric, MetricAnswer, MetricQuery};
use weldsuite_analytics::tally::{CountTally, DurationTally, Item, empty, moment, naive, within};
use weldsuite_analytics::{AnalyticsError, MetricKind, MetricSpec};
use weldsuite_db::orm;
use weldsuite_schema::tenant::mail_messages::{Column, Entity};

use super::messages::FILTERS;
use super::{
    MailAnalytics, answer, conversational, in_inbox, received_at, sent, thread_key, visible,
};
use crate::labels::msg;

pub(crate) const FIRST_REPLY_TIME: MetricSpec = MetricSpec {
    kind: MetricKind::Duration,
    polarity: Polarity::LowerIsBetter,
    buckets: DAY_WEEK_MONTH,
    dimensions: &["mailbox"],
    filters: FILTERS,
    headline: true,
    ..MetricSpec::count(
        "mail.first_reply_time",
        "mail.firstReplyTime",
        "How long the first reply took in threads someone else started: from the thread's first received message to the first message sent in it from the same mailbox (median and average), on the day of the reply; promotions and spam start no thread.",
    )
};

pub(crate) const UNANSWERED_THREADS: MetricSpec = MetricSpec {
    polarity: Polarity::LowerIsBetter,
    buckets: &[],
    dimensions: &["mailbox"],
    filters: FILTERS,
    compare: false,
    ..MetricSpec::count(
        "mail.unanswered_threads",
        "mail.unansweredThreads",
        "How many threads are waiting for a reply right now: a received message of the thread is in the inbox and nothing was sent in the thread after the latest of them; the same whatever the range.",
    )
};

/// A thread with a reply sent in the range: when its first conversational
/// message arrived and when its first reply left, ever.
#[derive(Debug, Clone, FromQueryResult)]
struct Replied {
    account_id: String,
    first_received: Option<PrimitiveDateTime>,
    first_sent: Option<PrimitiveDateTime>,
}

impl Replied {
    /// The first reply's moment and how long it took, in seconds, when the
    /// thread counts: someone else started it, and its first reply falls in
    /// `[start, end)`.
    fn first_reply(&self, start: Timestamp, end: Timestamp) -> Option<(Timestamp, i64)> {
        let received = moment(self.first_received?);
        let sent = moment(self.first_sent?);
        if received >= sent || sent < start || sent >= end {
            return None;
        }
        Some((sent, sent.duration_since(received).as_secs()))
    }
}

pub(crate) struct FirstReplyTime;

#[async_trait]
impl Metric<MailAnalytics> for FirstReplyTime {
    fn spec(&self) -> &'static MetricSpec {
        &FIRST_REPLY_TIME
    }

    /// Per thread, on the day of the reply (decided with the app's owner,
    /// 2026-12-19): one long exchange weighs as one thread.
    async fn compute(
        &self,
        ctx: &MailAnalytics,
        query: &MetricQuery<'_>,
    ) -> Result<MetricAnswer, AnalyticsError> {
        let Some(visible) = visible(query) else {
            return Ok(empty(&FIRST_REPLY_TIME, query));
        };
        let (start, end) = (naive(query.period.start), naive(query.period.end));
        // The threads with a message sent in the range, in the mailboxes
        // seen; the grouping below is by mailbox and thread, so a thread key
        // another mailbox shares adds nothing that isn't checked.
        let replied = Query::select()
            .expr(thread_key())
            .from(Entity)
            .cond_where(
                visible
                    .clone()
                    .add(sent())
                    .add(within(Column::SentDate, start, end)),
            )
            .to_owned();
        let threads = Entity::find()
            .select_only()
            .column(Column::AccountId)
            .column_as(
                Expr::from(Func::min(Expr::case(conversational(), received_at()))),
                "first_received",
            )
            .column_as(
                Expr::from(Func::min(Expr::case(sent(), msg(Column::SentDate)))),
                "first_sent",
            )
            .filter(visible)
            .filter(sea_orm::ExprTrait::in_subquery(thread_key(), replied))
            .group_by(Column::AccountId)
            .group_by(thread_key())
            .into_model::<Replied>()
            .all(&orm(&ctx.db))
            .await?;
        let items = threads
            .iter()
            .filter_map(|thread| {
                let (at, seconds) = thread.first_reply(query.period.start, query.period.end)?;
                Some(Item {
                    at,
                    key: Some(thread.account_id.clone()),
                    tally: DurationTally(vec![seconds]),
                })
            })
            .collect();
        Ok(answer(&ctx.db, query, items).await?)
    }
}

/// A thread with a received message in the inbox: when the latest of those
/// arrived and when the latest message was sent in it.
#[derive(Debug, Clone, FromQueryResult)]
struct Waiting {
    account_id: String,
    latest_in_inbox: Option<PrimitiveDateTime>,
    last_sent: Option<PrimitiveDateTime>,
}

impl Waiting {
    /// Nothing was sent after the latest message in the inbox arrived.
    fn unanswered(&self) -> bool {
        match (self.latest_in_inbox, self.last_sent) {
            (Some(waiting), Some(sent)) => sent < waiting,
            (Some(_), None) => true,
            (None, _) => false,
        }
    }
}

pub(crate) struct UnansweredThreads;

#[async_trait]
impl Metric<MailAnalytics> for UnansweredThreads {
    fn spec(&self) -> &'static MetricSpec {
        &UNANSWERED_THREADS
    }

    /// The threads waiting now, whatever the period: the tenant database
    /// holds no past state of the inbox (decided with the app's owner,
    /// 2026-12-19). Archived threads need no reply.
    async fn compute(
        &self,
        ctx: &MailAnalytics,
        query: &MetricQuery<'_>,
    ) -> Result<MetricAnswer, AnalyticsError> {
        let Some(visible) = visible(query) else {
            return Ok(empty(&UNANSWERED_THREADS, query));
        };
        let inbox = Query::select()
            .expr(thread_key())
            .from(Entity)
            .cond_where(visible.clone().add(in_inbox()))
            .to_owned();
        let threads = Entity::find()
            .select_only()
            .column(Column::AccountId)
            .column_as(
                Expr::from(Func::max(Expr::case(in_inbox(), received_at()))),
                "latest_in_inbox",
            )
            .column_as(
                Expr::from(Func::max(Expr::case(sent(), msg(Column::SentDate)))),
                "last_sent",
            )
            .filter(visible)
            .filter(sea_orm::ExprTrait::in_subquery(thread_key(), inbox))
            .group_by(Column::AccountId)
            .group_by(thread_key())
            .into_model::<Waiting>()
            .all(&orm(&ctx.db))
            .await?;
        let items = threads
            .iter()
            .filter(|thread| thread.unanswered())
            .map(|thread| Item {
                at: query.now,
                key: Some(thread.account_id.clone()),
                tally: CountTally(1),
            })
            .collect();
        Ok(answer(&ctx.db, query, items).await?)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn at(text: &str) -> PrimitiveDateTime {
        naive(text.parse().expect("a moment"))
    }

    fn moment_of(text: &str) -> Timestamp {
        text.parse().expect("a moment")
    }

    #[test]
    fn a_first_reply_counts_for_a_thread_someone_else_started() {
        let (start, end) = (
            moment_of("2026-03-01T00:00:00Z"),
            moment_of("2026-03-08T00:00:00Z"),
        );
        let mut thread = Replied {
            account_id: "mac_1".to_owned(),
            first_received: Some(at("2026-03-02T09:00:00Z")),
            first_sent: Some(at("2026-03-02T10:30:00Z")),
        };
        assert_eq!(
            thread.first_reply(start, end),
            Some((moment_of("2026-03-02T10:30:00Z"), 5_400))
        );
        // Started by the mailbox itself: no first reply.
        thread.first_received = Some(at("2026-03-02T11:00:00Z"));
        assert_eq!(thread.first_reply(start, end), None);
        // The first reply left before the range: counted in its own range.
        thread.first_received = Some(at("2026-02-20T09:00:00Z"));
        thread.first_sent = Some(at("2026-02-27T09:00:00Z"));
        assert_eq!(thread.first_reply(start, end), None);
        // Nothing conversational received (a newsletter, spam): no thread.
        thread.first_received = None;
        thread.first_sent = Some(at("2026-03-02T10:30:00Z"));
        assert_eq!(thread.first_reply(start, end), None);
    }

    #[test]
    fn a_thread_waits_until_something_is_sent_after_its_latest_message() {
        let mut thread = Waiting {
            account_id: "mac_1".to_owned(),
            latest_in_inbox: Some(at("2026-03-02T09:00:00Z")),
            last_sent: None,
        };
        assert!(thread.unanswered());
        thread.last_sent = Some(at("2026-03-02T10:00:00Z"));
        assert!(!thread.unanswered());
        // They wrote back after the reply.
        thread.latest_in_inbox = Some(at("2026-03-03T08:00:00Z"));
        assert!(thread.unanswered());
        thread.latest_in_inbox = None;
        assert!(!thread.unanswered());
    }
}
