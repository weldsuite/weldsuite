//! WeldCall's analytics (ADR EVT-023): the metrics of its Analytics
//! overview, on the shared `weldsuite-analytics` crate, read live from the
//! tenant database.
//!
//! | Metric | What it counts |
//! |---|---|
//! | `call.calls` | Calls placed and received in the range |
//! | `call.talk_minutes` | Minutes talked on them |
//! | `call.call_length` | How long an answered call takes |
//! | `call.answer_rate` | Answered calls out of the calls that ended |
//! | `call.missed` | Calls received that nobody answered |
//! | `call.wait_time` | How long a caller waits in the queue for a member |
//!
//! - **Numbers follow access**: a member counts the calls in their own call
//!   history (`user_id`), everyone's with `activities:scope:all`; a caller
//!   without `activities:read` gets none of these numbers.
//! - A call falls on the day it started (`initiated_at`), also when it was
//!   answered or ended after midnight.
//! - **Answered** is by a person, or by an AI agent that handled the call to
//!   its end: a call the phone menu, the queue or the voicemail took has an
//!   answer time too, but an `outcome` that says nobody got to it. Calls
//!   without an outcome (outgoing ones, a member's own number) go by the
//!   answer time.
//! - Calls that have not ended are in the number of calls, not in a share.

use std::sync::LazyLock;

use async_trait::async_trait;
use jiff::civil::Date;
use jiff::tz::TimeZone;
use sea_orm::sea_query::Expr;
use sea_orm::{ColumnTrait, Condition, DbErr, EntityTrait, ExprTrait as _, QueryFilter, Select};
use weldsuite_analytics::catalogue::Polarity;
use weldsuite_analytics::grouped::{At, Measure, durations, first_day, summed};
use weldsuite_analytics::labels::{name_members, name_rows, name_unset};
use weldsuite_analytics::metric::{Metric, MetricAnswer, MetricQuery, OverviewLayout};
use weldsuite_analytics::tally::{empty, within_period};
use weldsuite_analytics::{
    AccessScope, AnalyticsApp, AnalyticsError, AppContext, Catalogue, CountTally, MetricKind,
    MetricSpec, MinutesTally, RatioTally, Via,
};
use weldsuite_db::PgPool;
use weldsuite_schema::tenant::{helpdesk_departments as departments, voip_calls as calls};

/// WeldCall as an analytics app: `weldcall:analytics:read`, metrics `call.*`.
pub const APP: AnalyticsApp = AnalyticsApp::new("weldcall", "call");

/// The overview page at `/weldcall/analytics`.
pub const LAYOUT: OverviewLayout = OverviewLayout {
    kpis: &[
        CALLS.id,
        TALK_MINUTES.id,
        ANSWER_RATE.id,
        MISSED.id,
        CALL_LENGTH.id,
        WAIT_TIME.id,
    ],
    series: &[CALLS.id, TALK_MINUTES.id, MISSED.id, ANSWER_RATE.id],
    breakdowns: &[
        (CALLS.id, "direction"),
        (CALLS.id, "member"),
        (TALK_MINUTES.id, "member"),
        (ANSWER_RATE.id, "direction"),
        (MISSED.id, "department"),
    ],
    breakdown_limit: 10,
};

const DIMENSIONS: &[&str] = &["direction", "member", "department"];
const FILTERS: &[&str] = &["direction"];

const CALLS: MetricSpec = MetricSpec {
    polarity: Polarity::Neutral,
    dimensions: DIMENSIONS,
    filters: FILTERS,
    headline: true,
    ..MetricSpec::count(
        "call.calls",
        "call.calls",
        "How many phone calls were placed and received in the range, answered or not, by the day each started.",
    )
};

const TALK_MINUTES: MetricSpec = MetricSpec {
    polarity: Polarity::Neutral,
    dimensions: DIMENSIONS,
    filters: FILTERS,
    headline: true,
    ..MetricSpec::count(
        "call.talk_minutes",
        "call.talkMinutes",
        "How many minutes the answered phone calls that started in the range took together, rounded to whole minutes.",
    )
};

const CALL_LENGTH: MetricSpec = MetricSpec {
    kind: MetricKind::Duration,
    polarity: Polarity::Neutral,
    dimensions: DIMENSIONS,
    filters: FILTERS,
    ..MetricSpec::count(
        "call.call_length",
        "call.callLength",
        "How long the answered phone calls that started in the range took (median and average).",
    )
};

const ANSWER_RATE: MetricSpec = MetricSpec {
    kind: MetricKind::Ratio,
    dimensions: DIMENSIONS,
    filters: FILTERS,
    headline: true,
    ..MetricSpec::count(
        "call.answer_rate",
        "call.answerRate",
        "The share of the ended phone calls that started in the range that a person or an AI agent answered, calls placed and received together; group or filter by direction for either.",
    )
};

const MISSED: MetricSpec = MetricSpec {
    polarity: Polarity::LowerIsBetter,
    dimensions: &["department"],
    headline: true,
    ..MetricSpec::count(
        "call.missed",
        "call.missed",
        "How many phone calls received in the range ended without a person or an AI agent answering, those that went to voicemail or hung up in the queue included.",
    )
};

const WAIT_TIME: MetricSpec = MetricSpec {
    kind: MetricKind::Duration,
    polarity: Polarity::LowerIsBetter,
    dimensions: &["department", "member"],
    ..MetricSpec::count(
        "call.wait_time",
        "call.waitTime",
        "How long callers waited in the queue before a member answered (median and average), for the phone calls received in the range; callers who hung up are left out.",
    )
};

/// What the call metrics read with.
#[derive(Debug, Clone)]
pub struct CallAnalytics {
    pub db: PgPool,
    /// Whether the caller may read calls (`activities:read`); without it
    /// every metric is refused.
    pub calls: bool,
}

/// The caller of a call metric: every call with `see_all`
/// (`activities:scope:all`), else the calls in their own history.
pub fn scope(
    workspace_id: impl Into<String>,
    user_id: Option<String>,
    via: Via,
    see_all: bool,
) -> AccessScope {
    AccessScope::owner_scoped(workspace_id, user_id, via, see_all)
}

static CATALOGUE: LazyLock<Catalogue<CallAnalytics>> = LazyLock::new(|| {
    Catalogue::new(
        APP,
        vec![
            Box::new(CallMetric::Calls),
            Box::new(CallMetric::TalkMinutes),
            Box::new(CallMetric::CallLength),
            Box::new(CallMetric::AnswerRate),
            Box::new(CallMetric::Missed),
            Box::new(CallMetric::WaitTime),
        ],
    )
    .expect("WeldCall's analytics catalogue is valid")
});

#[async_trait]
impl AppContext for CallAnalytics {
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
        first_day(&self.db, calls::Entity::find(), STARTED, zone).await
    }
}

const STARTED: At = At::Naive(r#""voip_calls"."initiated_at""#);

/// A person answered, or an AI agent handled the call.
const ANSWERED: &str =
    r#"coalesce("voip_calls"."outcome" = 'answered', "voip_calls"."answered_at" is not null)"#;

fn answered() -> Expr {
    Expr::cust(ANSWERED)
}

fn key(dimension: &str) -> Option<Expr> {
    Some(Expr::cust(match dimension {
        "direction" => r#"lower("voip_calls"."direction")"#,
        // A call nobody took yet belongs to `system`.
        "member" => r#"nullif("voip_calls"."user_id", 'system')"#,
        "department" => r#""voip_calls"."department_id""#,
        _ => return None,
    }))
}

/// The calls that started in the period, of those `query`'s caller sees.
fn started(query: &MetricQuery<'_>) -> Select<calls::Entity> {
    let direction = query
        .filter("direction")
        .map(str::trim)
        .filter(|direction| !direction.is_empty());
    calls::Entity::find()
        .filter(within_period(calls::Column::InitiatedAt, query))
        .filter(
            Condition::all()
                .add_option(
                    query
                        .scope
                        .owner()
                        .map(|owner| calls::Column::UserId.eq(owner)),
                )
                .add_option(direction.map(|direction| calls::Column::Direction.eq(direction))),
        )
}

#[derive(Debug, Clone, Copy)]
enum CallMetric {
    Calls,
    TalkMinutes,
    CallLength,
    AnswerRate,
    Missed,
    WaitTime,
}

#[async_trait]
impl Metric<CallAnalytics> for CallMetric {
    fn spec(&self) -> &'static MetricSpec {
        match self {
            Self::Calls => &CALLS,
            Self::TalkMinutes => &TALK_MINUTES,
            Self::CallLength => &CALL_LENGTH,
            Self::AnswerRate => &ANSWER_RATE,
            Self::Missed => &MISSED,
            Self::WaitTime => &WAIT_TIME,
        }
    }

    async fn compute(
        &self,
        ctx: &CallAnalytics,
        query: &MetricQuery<'_>,
    ) -> Result<MetricAnswer, AnalyticsError> {
        if !ctx.calls {
            return Err(AnalyticsError::Forbidden);
        }
        if query.scope.sees_nothing() {
            return Ok(empty(self.spec(), query));
        }
        let db = &ctx.db;
        let find = started(query);
        let rows = Measure::rows(STARTED, key);
        let mut answer = match self {
            Self::Calls => summed::<_, CountTally>(db, query, find, rows).await?,
            Self::TalkMinutes => {
                let seconds = Measure {
                    count: Expr::cust(r#"coalesce(sum("voip_calls"."duration"), 0)::bigint"#),
                    ..rows
                };
                summed::<_, MinutesTally>(db, query, find.filter(answered()), seconds).await?
            }
            Self::CallLength => {
                let length = Expr::cust(r#""voip_calls"."duration"::bigint"#);
                let find = find
                    .filter(answered())
                    .filter(calls::Column::EndedAt.is_not_null());
                durations(db, query, find, STARTED, key, length).await?
            }
            Self::AnswerRate => {
                let share = Measure {
                    part: Some(Expr::cust(format!("count(*) filter (where {ANSWERED})"))),
                    ..rows
                };
                let find = find.filter(calls::Column::EndedAt.is_not_null());
                summed::<_, RatioTally>(db, query, find, share).await?
            }
            Self::Missed => {
                let find = find
                    .filter(calls::Column::Direction.eq("inbound"))
                    .filter(calls::Column::EndedAt.is_not_null())
                    .filter(answered().not());
                summed::<_, CountTally>(db, query, find, rows).await?
            }
            Self::WaitTime => {
                let waited = Expr::cust(
                    r#"extract(epoch from "voip_calls"."agent_answered_at" - "voip_calls"."queue_entered_at")::bigint"#,
                );
                let find = find
                    .filter(calls::Column::QueueEnteredAt.is_not_null())
                    .filter(calls::Column::AgentAnsweredAt.is_not_null());
                durations(db, query, find, STARTED, key, waited).await?
            }
        };
        match query.dimension() {
            Some("member") => name_members(db, &mut answer).await?,
            Some("department") => {
                let (id, name) = (departments::Column::Id, departments::Column::Name);
                name_rows::<departments::Entity>(db, id, name, &mut answer).await?;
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
        let catalogue = CallAnalytics::catalogue();
        assert_eq!(catalogue.len(), 6);
        catalogue.check_layout(&LAYOUT).expect("a valid layout");
        assert_eq!(catalogue.headlines().count(), 4);
        for spec in catalogue.specs() {
            assert!(spec.description.ends_with('.'), "{}", spec.id);
            for dimension in spec.dimensions {
                assert!(key(dimension).is_some(), "{} {dimension}", spec.id);
            }
        }
        assert!(key("unknown").is_none());
    }
}
