//! WeldMail's analytics (ADR EVT-023, `weldsuite-documentation/plans/app-analytics.md`,
//! phase 4): the metrics of its Analytics overview, on the shared
//! `weldsuite-analytics` crate, read live from the tenant database.
//!
//! | Metric | What it counts |
//! |---|---|
//! | `mail.received` | Messages received in the range, spam left out |
//! | `mail.sent` | Messages sent in the range |
//! | `mail.first_reply_time` | From a thread's first received message to the first reply sent, for threads someone else started |
//! | `mail.unanswered_threads` | Threads waiting in the inbox for a reply right now, whatever the range |
//!
//! Decided with the app's owner on 2026-12-19:
//!
//! - **Per mailbox, not per person.** A sent message records its mailbox,
//!   not who sent it, so every breakdown is by mailbox; a personal mailbox
//!   reads as its person.
//! - **Received** is everything that arrived except spam: the inbox,
//!   promotions, archived and trashed mail. A message falls on when it
//!   arrived (`received_date`), else on its `Date` header (`sent_date`).
//! - **Sent** is what left: a sent copy (`source = 'sent'` or the `SENT`
//!   label), not a scheduled message until it goes out, nor a cancelled or
//!   failed one. It falls on `sent_date`.
//! - **First reply time** is per thread: for a thread someone else started
//!   (its first received message comes before anything was sent in it),
//!   from that message to the first message sent in the thread from the
//!   same mailbox, placed on the day of the reply. Promotions and spam
//!   start no thread.
//! - **Unanswered** threads are waiting in the inbox: a received message of
//!   the thread is in the inbox (not archived, a promotion, spam or trash),
//!   and nothing was sent in the thread after the latest of them.
//!
//! A thread is a mailbox's messages with the same `coalesce(thread_id, id)`
//! (`mail_messages_account_thread_key_idx`): a reply joins the thread of the
//! message it answers in its own mailbox.
//!
//! **Numbers follow access**: a number counts only the mailboxes the caller
//! may open ([`MailAnalytics::scope`], `access::principal_account_ids`, the
//! rule the mailbox lists use). A workspace API key opens the shared
//! mailboxes only.
//!
//! The counts are grouped in SQL, as a mailbox holds far more messages than
//! a CRM holds deals; buckets and hours are cut in the workspace's time zone
//! (`Bucket::sql_trunc`).

mod labels;
mod messages;
mod threads;

use std::sync::LazyLock;

use async_trait::async_trait;
use jiff::civil::Date;
use jiff::tz::TimeZone;
use sea_orm::sea_query::{Expr, Func, Query};
use sea_orm::{ColumnTrait, Condition, DbErr, EntityTrait, QueryFilter, QuerySelect};
use time::PrimitiveDateTime;
use weldsuite_analytics::metric::{MetricAnswer, MetricQuery, OverviewLayout};
use weldsuite_analytics::tally::{Item, Tally, group, moment};
use weldsuite_analytics::{AccessScope, AnalyticsApp, AppContext, Catalogue, RowAccess, Via};
use weldsuite_db::{PgPool, orm};
use weldsuite_schema::tenant::mail_accounts;
use weldsuite_schema::tenant::mail_messages::{Column, Entity};

use crate::access::{MailPrincipal, principal_account_ids};
use crate::labels::{INBOX, PROMOTIONS, SENT, SPAM, TRASH, carries, msg, outgoing};

/// WeldMail as an analytics app: `weldmail:analytics:read`, metrics `mail.*`.
pub const APP: AnalyticsApp = AnalyticsApp::new("weldmail", "mail");

/// The overview page at `/weldmail/analytics`.
pub const LAYOUT: OverviewLayout = OverviewLayout {
    kpis: &[
        messages::RECEIVED.id,
        messages::SENT.id,
        threads::FIRST_REPLY_TIME.id,
        threads::UNANSWERED_THREADS.id,
    ],
    series: &[messages::RECEIVED.id, messages::SENT.id],
    breakdowns: &[
        (messages::RECEIVED.id, "mailbox"),
        (messages::SENT.id, "mailbox"),
        (threads::FIRST_REPLY_TIME.id, "mailbox"),
        (threads::UNANSWERED_THREADS.id, "mailbox"),
        (messages::RECEIVED.id, "hour_of_day"),
    ],
    breakdown_limit: 10,
};

/// What the mail metrics read with: the tenant database.
#[derive(Debug, Clone)]
pub struct MailAnalytics {
    pub db: PgPool,
}

impl MailAnalytics {
    pub fn new(db: PgPool) -> Self {
        Self { db }
    }

    /// The caller of a mail metric: the live mailboxes `principal` may open,
    /// as the mailbox lists show them (shared, assigned to them, or for an
    /// admin assigned to nobody; the workspace opens the shared ones).
    pub async fn scope(
        db: &PgPool,
        workspace_id: impl Into<String>,
        principal: &MailPrincipal,
        via: Via,
    ) -> Result<AccessScope, DbErr> {
        let user_id = match principal {
            MailPrincipal::User(user) => Some(user.clone()),
            MailPrincipal::Workspace => None,
        };
        let mailboxes = principal_account_ids(db, principal).await?;
        Ok(AccessScope::new(
            workspace_id,
            user_id,
            via,
            RowAccess::Within(mailboxes.into_iter().collect()),
        ))
    }
}

static CATALOGUE: LazyLock<Catalogue<MailAnalytics>> = LazyLock::new(|| {
    Catalogue::new(
        APP,
        vec![
            Box::new(messages::Received),
            Box::new(messages::Sent),
            Box::new(threads::FirstReplyTime),
            Box::new(threads::UnansweredThreads),
        ],
    )
    .expect("WeldMail's analytics catalogue is valid")
});

/// WeldMail's metric catalogue. Its test checks it, so a mistake fails CI
/// rather than the first request.
pub fn catalogue() -> &'static Catalogue<MailAnalytics> {
    &CATALOGUE
}

/// What the shared serving code asks of the app
/// ([`weldsuite_analytics::Served`]).
#[async_trait]
impl AppContext for MailAnalytics {
    fn catalogue() -> &'static Catalogue<Self> {
        catalogue()
    }

    fn layout() -> &'static OverviewLayout {
        &LAYOUT
    }

    fn db(&self) -> &PgPool {
        &self.db
    }

    async fn earliest_day(&self, zone: &TimeZone) -> Result<Option<Date>, DbErr> {
        earliest_day(&self.db, zone).await
    }
}

/// The first day of the oldest live message in `zone`, where `all_time`
/// starts; `None` when there are none.
pub async fn earliest_day(db: &PgPool, zone: &TimeZone) -> Result<Option<Date>, DbErr> {
    let (received, sent): (Option<PrimitiveDateTime>, Option<PrimitiveDateTime>) = Entity::find()
        .select_only()
        .expr(Func::min(Expr::col(Column::ReceivedDate)))
        .expr(Func::min(Expr::col(Column::SentDate)))
        .filter(Column::DeletedAt.is_null())
        .into_tuple()
        .one(&orm(db))
        .await?
        .unwrap_or_default();
    let first = match (received, sent) {
        (Some(a), Some(b)) => Some(a.min(b)),
        (a, b) => a.or(b),
    };
    Ok(first.map(|at| moment(at).to_zoned(zone.clone()).date()))
}

// ── which messages ──────────────────────────────────────────────────────────

/// The messages a metric of `query` may count: live ones in the mailboxes
/// the caller opens, narrowed to one mailbox by the `mailboxId` filter.
/// `None` when the caller opens none.
pub(crate) fn visible(query: &MetricQuery<'_>) -> Option<Condition> {
    let mut visible = Condition::all().add(Column::DeletedAt.is_null());
    match &query.scope.rows {
        RowAccess::Nothing | RowAccess::OwnedBy(_) => return None,
        RowAccess::Within(mailboxes) if mailboxes.is_empty() => return None,
        RowAccess::Within(mailboxes) => {
            visible = visible.add(Column::AccountId.is_in(mailboxes.iter().cloned()));
        }
        RowAccess::All => {
            visible = visible.add(
                Column::AccountId.in_subquery(
                    Query::select()
                        .column(mail_accounts::Column::Id)
                        .from(mail_accounts::Entity)
                        .and_where(mail_accounts::Column::DeletedAt.is_null())
                        .to_owned(),
                ),
            );
        }
    }
    if let Some(mailbox) = filter(query, "mailboxId") {
        visible = visible.add(Column::AccountId.eq(mailbox));
    }
    Some(visible)
}

/// `coalesce(column, '')`: a text column that may be null, compared safely
/// under a `not`.
fn text_or_empty(column: Column) -> Expr {
    Func::coalesce([msg(column), Expr::val("")]).into()
}

/// `coalesce(column, false)`.
fn flag(column: Column) -> Expr {
    Func::coalesce([msg(column), Expr::val(false)]).into()
}

/// A sent copy: `source = 'sent'` or the `SENT` label.
fn sent_copy() -> Condition {
    Condition::any()
        .add(sea_orm::ExprTrait::eq(
            text_or_empty(Column::Source),
            "sent",
        ))
        .add(carries(SENT))
}

/// Messages without the label.
fn lacks(label: &str) -> Condition {
    Condition::all().add(carries(label)).not()
}

/// A message that left the mailbox: a sent copy that isn't a draft, nor a
/// scheduled message still waiting, cancelled or failed.
pub(crate) fn sent() -> Condition {
    Condition::all()
        .add(sent_copy())
        .add(sea_orm::ExprTrait::is_not_in(
            text_or_empty(Column::SendStatus),
            ["scheduled", "cancelled", "failed"],
        ))
        .add(sea_orm::ExprTrait::eq(flag(Column::IsDraft), false))
}

/// A message that arrived and isn't spam: not a sent copy, draft or
/// scheduled message, not marked spam.
pub(crate) fn received() -> Condition {
    Condition::all()
        .add(outgoing().not())
        .add(lacks(SPAM))
        .add(sea_orm::ExprTrait::eq(flag(Column::IsSpam), false))
}

/// A received message that can start a conversation: not a promotion.
pub(crate) fn conversational() -> Condition {
    received().add(lacks(PROMOTIONS))
}

/// A received message waiting in the inbox: not archived, a promotion, in
/// the trash or spam.
pub(crate) fn in_inbox() -> Condition {
    received()
        .add(carries(INBOX))
        .add(lacks(TRASH))
        .add(sea_orm::ExprTrait::eq(flag(Column::IsTrash), false))
}

/// When a received message falls: when it arrived, else its `Date` header.
pub(crate) fn received_at() -> Expr {
    Func::coalesce([msg(Column::ReceivedDate), msg(Column::SentDate)]).into()
}

/// [`received_at`] as trusted SQL, for `Bucket::sql_trunc`.
pub(crate) const RECEIVED_AT_SQL: &str =
    r#"coalesce("mail_messages"."received_date", "mail_messages"."sent_date")"#;

/// When a sent message falls, as trusted SQL.
pub(crate) const SENT_AT_SQL: &str = r#""mail_messages"."sent_date""#;

/// A message's thread in its mailbox: `coalesce(thread_id, id)`.
pub(crate) fn thread_key() -> Expr {
    Func::coalesce([msg(Column::ThreadId), msg(Column::Id)]).into()
}

// ── answers ─────────────────────────────────────────────────────────────────

/// A filter's value as given, trimmed; `None` when empty.
pub(crate) fn filter<'a>(query: &'a MetricQuery<'_>, key: &str) -> Option<&'a str> {
    query
        .filter(key)
        .map(str::trim)
        .filter(|value| !value.is_empty())
}

/// Groups `items` as `query` asks, with each kept row's name looked up.
pub(crate) async fn answer<T: Tally>(
    db: &PgPool,
    query: &MetricQuery<'_>,
    items: Vec<Item<T>>,
) -> Result<MetricAnswer, DbErr> {
    let mut answer = group(query, items);
    if let Some(dimension) = query.dimension() {
        labels::relabel(db, dimension, &mut answer).await?;
    }
    Ok(answer)
}

#[cfg(test)]
mod tests {
    use std::collections::BTreeMap;

    use weldsuite_analytics::metric::Grouping;
    use weldsuite_analytics::range::{Days, Period};

    use super::*;

    #[test]
    fn the_catalogue_and_its_layout_are_valid() {
        let catalogue = catalogue();
        assert_eq!(catalogue.len(), 4);
        catalogue.check_layout(&LAYOUT).expect("a valid layout");
        let headlines: Vec<&str> = catalogue.headlines().map(|spec| spec.id).collect();
        assert_eq!(
            headlines,
            ["mail.received", "mail.sent", "mail.first_reply_time"]
        );
        // Unanswered is now, whatever the range: never compared.
        let unanswered = catalogue
            .get("mail.unanswered_threads")
            .expect("unanswered")
            .spec();
        assert!(!unanswered.compare && unanswered.buckets.is_empty());
        for spec in catalogue.specs() {
            assert!(spec.description.ends_with('.'), "{}", spec.id);
            assert!(spec.takes_dimension("mailbox"), "{}", spec.id);
            assert!(spec.takes_filter("mailboxId"), "{}", spec.id);
        }
        assert_eq!(APP.permission(), "weldmail:analytics:read");
    }

    #[test]
    fn numbers_cover_only_the_mailboxes_opened() {
        let zone = TimeZone::UTC;
        let day = "2026-03-01".parse().expect("a day");
        let period = Period::new(Days::new(day, day), &zone);
        let filters = BTreeMap::new();
        let ask = |scope: &AccessScope, filters: &BTreeMap<String, String>| {
            let query = MetricQuery {
                scope,
                period: &period,
                zone: &zone,
                now: period.end,
                grouping: &Grouping::Total,
                buckets: None,
                limit: 10,
                filters,
                previous: false,
            };
            visible(&query).is_some()
        };
        let within = |ids: &[&str]| {
            AccessScope::new(
                "ws_1",
                Some("usr_1".to_owned()),
                Via::Platform,
                RowAccess::Within(ids.iter().map(|id| (*id).to_owned()).collect()),
            )
        };
        assert!(ask(&within(&["mac_1"]), &filters));
        assert!(!ask(&within(&[]), &filters));
        let owned = AccessScope::owner_scoped("ws_1", Some("usr_1".to_owned()), Via::Mcp, false);
        assert!(!ask(&owned, &filters));
        let one = BTreeMap::from([("mailboxId".to_owned(), " mac_1 ".to_owned())]);
        assert!(ask(&within(&["mac_1", "mac_2"]), &one));
    }
}
