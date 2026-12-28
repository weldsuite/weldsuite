//! WeldSign's analytics (ADR EVT-023, `weldsuite-documentation/plans/app-analytics.md`,
//! phase 6): the metrics of its Analytics overview, on the shared
//! `weldsuite-analytics` crate, read live from the tenant database.
//!
//! | Metric | What it counts |
//! |---|---|
//! | `sign.sent` | Signature requests sent in the range |
//! | `sign.completed` | Requests completed (every signer signed) in the range |
//! | `sign.declined` | Requests a signer declined, dated by the latest decline, in the range |
//! | `sign.time_to_sign` | From sending to completion, for the requests completed in the range |
//! | `sign.outstanding` | Requests still waiting for signatures right now, whatever the range |
//!
//! Decided with the app's owner on 2026-12-21:
//!
//! - **Numbers follow access, as a subset of the list.** Without
//!   `sign_envelopes:manage` a member's numbers count the envelopes they
//!   sent (`sender_user_id`), never the requests colleagues sent them to
//!   sign. With it, and for a workspace API key (which acts for nobody),
//!   they count the whole workspace, with a breakdown per sender.
//! - **Only live envelopes**, never templates (`kind = 'envelope'`).
//! - **Declined** has no date of its own on the envelope: it falls on the
//!   latest `declined_at` of its recipients.
//! - **Outstanding** is sent or in progress and not past its expiry: the
//!   expiry sweep runs on a schedule and can lag, so the status alone
//!   would count a request that has already lapsed. It is read now (at
//!   the end of a past range), the tenant database holding no past state.
//!
//! Volumes are small next to a mailbox, so rows are read with the columns
//! a metric needs and grouped here, in the workspace's time zone.

use std::collections::HashMap;
use std::sync::LazyLock;

use async_trait::async_trait;
use jiff::Timestamp;
use jiff::civil::Date;
use jiff::tz::TimeZone;
use sea_orm::sea_query::{Expr, Func, Query};
use sea_orm::{ColumnTrait, Condition, DbErr, EntityTrait, QueryFilter, QuerySelect};
use time::OffsetDateTime;
use weldsuite_analytics::catalogue::Polarity;
use weldsuite_analytics::metric::{Metric, MetricAnswer, MetricQuery, OverviewLayout};
use weldsuite_analytics::tally::{CountTally, DurationTally, Item, Tally, empty, group};
use weldsuite_analytics::{
    AccessScope, AnalyticsApp, AnalyticsError, AppContext, Catalogue, MetricKind, MetricSpec,
    RowAccess, Via,
};
use weldsuite_db::{PgPool, orm};
use weldsuite_schema::tenant::{sign_envelopes, sign_recipients, workspace_members};

/// WeldSign as an analytics app: `weldsign:analytics:read`, metrics `sign.*`.
pub const APP: AnalyticsApp = AnalyticsApp::new("weldsign", "sign");

/// The overview page at `/weldsign/analytics`.
pub const LAYOUT: OverviewLayout = OverviewLayout {
    kpis: &[
        SENT.id,
        COMPLETED.id,
        DECLINED.id,
        TIME_TO_SIGN.id,
        OUTSTANDING.id,
    ],
    series: &[SENT.id, COMPLETED.id],
    breakdowns: &[
        (SENT.id, "sender"),
        (COMPLETED.id, "sender"),
        (TIME_TO_SIGN.id, "sender"),
        (OUTSTANDING.id, "sender"),
    ],
    breakdown_limit: 10,
};

/// Every sign metric breaks down by who sent the request.
const DIMENSIONS: &[&str] = &["sender"];

pub(crate) const SENT: MetricSpec = MetricSpec {
    polarity: Polarity::Neutral,
    dimensions: DIMENSIONS,
    headline: true,
    ..MetricSpec::count(
        "sign.sent",
        "sign.sent",
        "How many signature requests were sent out in the range, by the day each was sent.",
    )
};

pub(crate) const COMPLETED: MetricSpec = MetricSpec {
    dimensions: DIMENSIONS,
    headline: true,
    ..MetricSpec::count(
        "sign.completed",
        "sign.completed",
        "How many signature requests were completed in the range, with every signer having signed, by the day each completed.",
    )
};

pub(crate) const DECLINED: MetricSpec = MetricSpec {
    polarity: Polarity::LowerIsBetter,
    dimensions: DIMENSIONS,
    ..MetricSpec::count(
        "sign.declined",
        "sign.declined",
        "How many signature requests a signer declined in the range, by the day of the latest decline.",
    )
};

pub(crate) const TIME_TO_SIGN: MetricSpec = MetricSpec {
    kind: MetricKind::Duration,
    polarity: Polarity::LowerIsBetter,
    dimensions: DIMENSIONS,
    headline: true,
    ..MetricSpec::count(
        "sign.time_to_sign",
        "sign.timeToSign",
        "How long the signature requests completed in the range took, from being sent to being completed (median and average), by the day each completed.",
    )
};

pub(crate) const OUTSTANDING: MetricSpec = MetricSpec {
    polarity: Polarity::Neutral,
    buckets: &[],
    dimensions: DIMENSIONS,
    compare: false,
    ..MetricSpec::count(
        "sign.outstanding",
        "sign.outstanding",
        "How many signature requests are still waiting for signatures right now, sent and not yet expired; the same whatever the range.",
    )
};

/// What the sign metrics read with: the tenant database.
#[derive(Debug, Clone)]
pub struct SignAnalytics {
    pub db: PgPool,
}

impl SignAnalytics {
    pub fn new(db: PgPool) -> Self {
        Self { db }
    }
}

/// The caller of a sign metric: the whole workspace with
/// `sign_envelopes:manage` (`see_all`) and for a workspace API key, which
/// acts for nobody; else only the envelopes the user sent.
pub fn scope(
    workspace_id: impl Into<String>,
    user_id: Option<String>,
    via: Via,
    see_all: bool,
) -> AccessScope {
    let rows = match (&user_id, see_all) {
        (Some(user), false) => RowAccess::OwnedBy(user.clone()),
        _ => RowAccess::All,
    };
    AccessScope::new(workspace_id, user_id, via, rows)
}

static CATALOGUE: LazyLock<Catalogue<SignAnalytics>> = LazyLock::new(|| {
    Catalogue::new(
        APP,
        vec![
            Box::new(Sent),
            Box::new(Completed),
            Box::new(Declined),
            Box::new(TimeToSign),
            Box::new(Outstanding),
        ],
    )
    .expect("WeldSign's analytics catalogue is valid")
});

/// WeldSign's metric catalogue. Its test checks it, so a mistake fails CI
/// rather than the first request.
pub fn catalogue() -> &'static Catalogue<SignAnalytics> {
    &CATALOGUE
}

/// What the shared serving code asks of the app
/// ([`weldsuite_analytics::Served`]).
#[async_trait]
impl AppContext for SignAnalytics {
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

/// The first day of the oldest live envelope in `zone`, where `all_time`
/// starts; `None` when there are none.
pub async fn earliest_day(db: &PgPool, zone: &TimeZone) -> Result<Option<Date>, DbErr> {
    let first: Option<OffsetDateTime> = sign_envelopes::Entity::find()
        .select_only()
        .expr(Func::min(Expr::col(sign_envelopes::Column::CreatedAt)))
        .filter(sign_envelopes::Column::Kind.eq("envelope"))
        .filter(sign_envelopes::Column::DeletedAt.is_null())
        .into_tuple::<Option<OffsetDateTime>>()
        .one(&orm(db))
        .await?
        .flatten();
    Ok(first.map(|at| moment(at).to_zoned(zone.clone()).date()))
}

// ── which envelopes ─────────────────────────────────────────────────────────

/// The envelopes a metric of `query` may count: live envelopes (never
/// templates) the caller sees. `None` when they see none.
fn visible(query: &MetricQuery<'_>) -> Option<Condition> {
    let live = Condition::all()
        .add(sign_envelopes::Column::Kind.eq("envelope"))
        .add(sign_envelopes::Column::DeletedAt.is_null());
    match &query.scope.rows {
        RowAccess::All => Some(live),
        RowAccess::OwnedBy(user) => Some(live.add(sign_envelopes::Column::SenderUserId.eq(user))),
        RowAccess::Within(_) | RowAccess::Nothing => None,
    }
}

/// A tenant `timestamptz` as a moment.
fn moment(at: OffsetDateTime) -> Timestamp {
    Timestamp::from_nanosecond(at.unix_timestamp_nanos()).unwrap_or(Timestamp::UNIX_EPOCH)
}

/// A moment as a `timestamptz` value for a condition.
fn timestamptz(at: Timestamp) -> OffsetDateTime {
    OffsetDateTime::from_unix_timestamp_nanos(at.as_nanosecond())
        .unwrap_or(OffsetDateTime::UNIX_EPOCH)
}

/// `column` from the query's period start (included) to its end (excluded).
fn in_period(column: sign_envelopes::Column, query: &MetricQuery<'_>) -> Condition {
    Condition::all()
        .add(column.gte(timestamptz(query.period.start)))
        .add(column.lt(timestamptz(query.period.end)))
}

/// The columns a metric reads of an envelope.
type Row = (String, Option<OffsetDateTime>, Option<OffsetDateTime>);

async fn rows(db: &PgPool, condition: Condition) -> Result<Vec<Row>, DbErr> {
    sign_envelopes::Entity::find()
        .select_only()
        .columns([
            sign_envelopes::Column::SenderUserId,
            sign_envelopes::Column::SentAt,
            sign_envelopes::Column::CompletedAt,
        ])
        .filter(condition)
        .into_tuple()
        .all(&orm(db))
        .await
}

/// Groups `items` as `query` asks, with each kept sender's name looked up.
async fn answer<T: Tally>(
    db: &PgPool,
    query: &MetricQuery<'_>,
    items: Vec<Item<T>>,
) -> Result<MetricAnswer, DbErr> {
    let mut answer = group(query, items);
    if query.dimension() == Some("sender") {
        let names = senders(db, &answer.row_keys()).await?;
        answer.relabel(&names);
    }
    Ok(answer)
}

/// Members by user id: their name, else their e-mail address.
async fn senders(db: &PgPool, keys: &[String]) -> Result<HashMap<String, String>, DbErr> {
    let ids: Vec<&str> = keys
        .iter()
        .map(String::as_str)
        .filter(|key| *key != weldsuite_analytics::tally::NONE)
        .collect();
    if ids.is_empty() {
        return Ok(HashMap::new());
    }
    let rows: Vec<(String, Option<String>, Option<String>)> = workspace_members::Entity::find()
        .select_only()
        .columns([
            workspace_members::Column::UserId,
            workspace_members::Column::Name,
            workspace_members::Column::Email,
        ])
        .filter(workspace_members::Column::UserId.is_in(ids))
        .into_tuple()
        .all(&orm(db))
        .await?;
    let mut names = HashMap::new();
    for (user_id, name, email) in rows {
        let label = [name, email]
            .into_iter()
            .flatten()
            .map(|text| text.trim().to_owned())
            .find(|text| !text.is_empty());
        if let Some(label) = label {
            // A member listed twice (left and rejoined) keeps the first name.
            names.entry(user_id).or_insert(label);
        }
    }
    Ok(names)
}

/// The sender of an envelope as its dimension's key.
fn key(sender: String, query: &MetricQuery<'_>) -> Option<String> {
    query.dimension().map(|_| sender)
}

// ── the metrics ─────────────────────────────────────────────────────────────

pub(crate) struct Sent;

#[async_trait]
impl Metric<SignAnalytics> for Sent {
    fn spec(&self) -> &'static MetricSpec {
        &SENT
    }

    async fn compute(
        &self,
        ctx: &SignAnalytics,
        query: &MetricQuery<'_>,
    ) -> Result<MetricAnswer, AnalyticsError> {
        let Some(visible) = visible(query) else {
            return Ok(empty(&SENT, query));
        };
        let envelopes = rows(
            &ctx.db,
            visible.add(in_period(sign_envelopes::Column::SentAt, query)),
        )
        .await?;
        let items = envelopes
            .into_iter()
            .filter_map(|(sender, sent_at, _)| {
                Some(Item {
                    at: moment(sent_at?),
                    key: key(sender, query),
                    tally: CountTally(1),
                })
            })
            .collect();
        Ok(answer(&ctx.db, query, items).await?)
    }
}

pub(crate) struct Completed;

#[async_trait]
impl Metric<SignAnalytics> for Completed {
    fn spec(&self) -> &'static MetricSpec {
        &COMPLETED
    }

    async fn compute(
        &self,
        ctx: &SignAnalytics,
        query: &MetricQuery<'_>,
    ) -> Result<MetricAnswer, AnalyticsError> {
        let Some(visible) = visible(query) else {
            return Ok(empty(&COMPLETED, query));
        };
        let envelopes = rows(
            &ctx.db,
            visible.add(in_period(sign_envelopes::Column::CompletedAt, query)),
        )
        .await?;
        let items = envelopes
            .into_iter()
            .filter_map(|(sender, _, completed_at)| {
                Some(Item {
                    at: moment(completed_at?),
                    key: key(sender, query),
                    tally: CountTally(1),
                })
            })
            .collect();
        Ok(answer(&ctx.db, query, items).await?)
    }
}

pub(crate) struct TimeToSign;

/// Seconds from sending to completion, never below zero.
fn seconds_to_sign(sent_at: OffsetDateTime, completed_at: OffsetDateTime) -> i64 {
    (completed_at - sent_at).whole_seconds().max(0)
}

#[async_trait]
impl Metric<SignAnalytics> for TimeToSign {
    fn spec(&self) -> &'static MetricSpec {
        &TIME_TO_SIGN
    }

    async fn compute(
        &self,
        ctx: &SignAnalytics,
        query: &MetricQuery<'_>,
    ) -> Result<MetricAnswer, AnalyticsError> {
        let Some(visible) = visible(query) else {
            return Ok(empty(&TIME_TO_SIGN, query));
        };
        let envelopes = rows(
            &ctx.db,
            visible
                .add(in_period(sign_envelopes::Column::CompletedAt, query))
                .add(sign_envelopes::Column::SentAt.is_not_null()),
        )
        .await?;
        let items = envelopes
            .into_iter()
            .filter_map(|(sender, sent_at, completed_at)| {
                let (sent_at, completed_at) = (sent_at?, completed_at?);
                Some(Item {
                    at: moment(completed_at),
                    key: key(sender, query),
                    tally: DurationTally(vec![seconds_to_sign(sent_at, completed_at)]),
                })
            })
            .collect();
        Ok(answer(&ctx.db, query, items).await?)
    }
}

pub(crate) struct Declined;

#[async_trait]
impl Metric<SignAnalytics> for Declined {
    fn spec(&self) -> &'static MetricSpec {
        &DECLINED
    }

    /// Declined envelopes, each placed on the latest `declined_at` of its
    /// recipients (the envelope has no decline date of its own).
    async fn compute(
        &self,
        ctx: &SignAnalytics,
        query: &MetricQuery<'_>,
    ) -> Result<MetricAnswer, AnalyticsError> {
        let Some(visible) = visible(query) else {
            return Ok(empty(&DECLINED, query));
        };
        let visible = visible.add(sign_envelopes::Column::Status.eq("declined"));
        let senders: Vec<(String, String)> = sign_envelopes::Entity::find()
            .select_only()
            .columns([
                sign_envelopes::Column::Id,
                sign_envelopes::Column::SenderUserId,
            ])
            .filter(visible.clone())
            .into_tuple()
            .all(&orm(&ctx.db))
            .await?;
        if senders.is_empty() {
            return Ok(empty(&DECLINED, query));
        }
        let declined: Vec<(String, Option<OffsetDateTime>)> = sign_recipients::Entity::find()
            .select_only()
            .columns([
                sign_recipients::Column::EnvelopeId,
                sign_recipients::Column::DeclinedAt,
            ])
            .filter(sign_recipients::Column::Status.eq("declined"))
            .filter(sign_recipients::Column::DeclinedAt.is_not_null())
            .filter(
                sign_recipients::Column::EnvelopeId.in_subquery(
                    Query::select()
                        .column(sign_envelopes::Column::Id)
                        .from(sign_envelopes::Entity)
                        .cond_where(visible)
                        .to_owned(),
                ),
            )
            .into_tuple()
            .all(&orm(&ctx.db))
            .await?;
        let items = declined_items(senders, declined, query);
        Ok(answer(&ctx.db, query, items).await?)
    }
}

/// The declined envelopes dated by their latest decline, those falling in
/// the query's period as items.
fn declined_items(
    senders: Vec<(String, String)>,
    declined: Vec<(String, Option<OffsetDateTime>)>,
    query: &MetricQuery<'_>,
) -> Vec<Item<CountTally>> {
    let mut latest: HashMap<String, OffsetDateTime> = HashMap::new();
    for (envelope, at) in declined {
        if let Some(at) = at {
            latest
                .entry(envelope)
                .and_modify(|known| *known = (*known).max(at))
                .or_insert(at);
        }
    }
    senders
        .into_iter()
        .filter_map(|(id, sender)| {
            let at = moment(*latest.get(&id)?);
            (at >= query.period.start && at < query.period.end).then(|| Item {
                at,
                key: key(sender, query),
                tally: CountTally(1),
            })
        })
        .collect()
}

pub(crate) struct Outstanding;

#[async_trait]
impl Metric<SignAnalytics> for Outstanding {
    fn spec(&self) -> &'static MetricSpec {
        &OUTSTANDING
    }

    /// The requests open at the moment read, whatever the period: sent or
    /// in progress, and not past `expires_at` (the expiry sweep may lag).
    async fn compute(
        &self,
        ctx: &SignAnalytics,
        query: &MetricQuery<'_>,
    ) -> Result<MetricAnswer, AnalyticsError> {
        let Some(visible) = visible(query) else {
            return Ok(empty(&OUTSTANDING, query));
        };
        let as_of = query.as_of();
        let open = visible
            .add(sign_envelopes::Column::Status.is_in(["sent", "in_progress"]))
            .add(
                Condition::any()
                    .add(sign_envelopes::Column::ExpiresAt.is_null())
                    .add(sign_envelopes::Column::ExpiresAt.gt(timestamptz(as_of))),
            );
        let envelopes = rows(&ctx.db, open).await?;
        let items = envelopes
            .into_iter()
            .map(|(sender, _, _)| Item {
                at: as_of,
                key: key(sender, query),
                tally: CountTally(1),
            })
            .collect();
        Ok(answer(&ctx.db, query, items).await?)
    }
}

#[cfg(test)]
mod tests {
    use std::collections::BTreeMap;

    use weldsuite_analytics::metric::Grouping;
    use weldsuite_analytics::range::{Days, Period};
    use weldsuite_analytics::{Bucket, Buckets};

    use super::*;

    fn stamp(text: &str) -> OffsetDateTime {
        timestamptz(text.parse().expect("a moment"))
    }

    #[test]
    fn the_catalogue_and_its_layout_are_valid() {
        let catalogue = catalogue();
        assert_eq!(catalogue.len(), 5);
        catalogue.check_layout(&LAYOUT).expect("a valid layout");
        let headlines: Vec<&str> = catalogue.headlines().map(|spec| spec.id).collect();
        assert_eq!(
            headlines,
            ["sign.sent", "sign.completed", "sign.time_to_sign"]
        );
        // Outstanding is now, whatever the range: never compared.
        let outstanding = catalogue
            .get("sign.outstanding")
            .expect("outstanding")
            .spec();
        assert!(!outstanding.compare && outstanding.buckets.is_empty());
        for spec in catalogue.specs() {
            assert!(spec.description.ends_with('.'), "{}", spec.id);
            assert!(spec.takes_dimension("sender"), "{}", spec.id);
        }
        assert_eq!(TIME_TO_SIGN.kind, MetricKind::Duration);
        assert_eq!(TIME_TO_SIGN.polarity, Polarity::LowerIsBetter);
        assert_eq!(DECLINED.polarity, Polarity::LowerIsBetter);
        assert_eq!(APP.permission(), "weldsign:analytics:read");
    }

    #[test]
    fn numbers_follow_who_may_see_everything() {
        let user = || Some("usr_1".to_owned());
        assert_eq!(
            scope("ws_1", user(), Via::Platform, true).rows,
            RowAccess::All
        );
        assert_eq!(scope("ws_1", None, Via::ApiKey, false).rows, RowAccess::All);
        assert_eq!(
            scope("ws_1", user(), Via::Platform, false).rows,
            RowAccess::OwnedBy("usr_1".to_owned())
        );
    }

    fn with_query<T>(rows: RowAccess, run: impl FnOnce(&MetricQuery<'_>) -> T) -> T {
        let zone = TimeZone::get("Europe/Amsterdam").expect("a zone");
        let day = "2026-03-01".parse().expect("a day");
        let period = Period::new(Days::new(day, day), &zone);
        let scope = AccessScope::new("ws_1", Some("usr_1".to_owned()), Via::Platform, rows);
        let filters = BTreeMap::new();
        let query = MetricQuery {
            scope: &scope,
            period: &period,
            zone: &zone,
            now: period.end,
            grouping: &Grouping::Dimension("sender".to_owned()),
            buckets: None,
            limit: 10,
            filters: &filters,
            previous: false,
        };
        run(&query)
    }

    #[test]
    fn only_the_envelopes_the_caller_may_count_are_visible() {
        with_query(RowAccess::All, |query| assert!(visible(query).is_some()));
        with_query(RowAccess::OwnedBy("usr_1".to_owned()), |query| {
            assert!(visible(query).is_some());
        });
        with_query(RowAccess::Nothing, |query| {
            assert!(visible(query).is_none());
        });
    }

    #[test]
    fn a_declined_envelope_falls_on_its_latest_decline() {
        with_query(RowAccess::All, |query| {
            // 2026-03-01 in Amsterdam: 2026-02-28T23:00Z to 2026-03-01T23:00Z.
            let declined = vec![
                ("env_1".to_owned(), Some(stamp("2026-02-20T10:00:00Z"))),
                ("env_1".to_owned(), Some(stamp("2026-03-01T10:00:00Z"))),
                ("env_2".to_owned(), Some(stamp("2026-02-28T22:59:00Z"))),
                ("env_3".to_owned(), None),
            ];
            let senders = vec![
                ("env_1".to_owned(), "usr_1".to_owned()),
                ("env_2".to_owned(), "usr_2".to_owned()),
                ("env_3".to_owned(), "usr_2".to_owned()),
                ("env_4".to_owned(), "usr_2".to_owned()),
            ];
            let items = declined_items(senders, declined, query);
            assert_eq!(items.len(), 1);
            assert_eq!(items[0].key.as_deref(), Some("usr_1"));
            assert_eq!(items[0].at.to_string(), "2026-03-01T10:00:00Z");
        });
    }

    #[test]
    fn time_to_sign_is_never_negative() {
        let sent = stamp("2026-03-01T09:00:00Z");
        assert_eq!(
            seconds_to_sign(sent, stamp("2026-03-01T11:30:00Z")),
            2 * 3_600 + 1_800
        );
        assert_eq!(seconds_to_sign(sent, stamp("2026-03-01T08:00:00Z")), 0);
    }

    #[test]
    fn days_are_cut_in_the_workspace_zone() {
        // A moment shortly after local midnight in Amsterdam is still the
        // previous day in UTC: the buckets follow the workspace's zone.
        let zone = TimeZone::get("Europe/Amsterdam").expect("a zone");
        let first = "2026-03-01".parse().expect("a day");
        let last = "2026-03-02".parse().expect("a day");
        let period = Period::new(Days::new(first, last), &zone);
        let buckets = Buckets::new(Bucket::Day, &period, &zone);
        let at = moment(stamp("2026-03-01T23:30:00Z"));
        assert_eq!(buckets.index_of(at), Some(1));
    }
}
