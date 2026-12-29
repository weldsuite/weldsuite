//! WeldMeet's analytics (ADR EVT-023): the metrics of its Analytics
//! overview, on the shared `weldsuite-analytics` crate, read live from the
//! tenant database.
//!
//! | Metric | What it counts |
//! |---|---|
//! | `meet.meetings` | Meetings that started in the range |
//! | `meet.minutes` | Minutes they took |
//! | `meet.length` | How long a meeting takes |
//! | `meet.participants` | People who joined them, once per meeting |
//! | `meet.recorded` | Meetings that were recorded |
//!
//! - **A meeting counts each time it is held**: a session
//!   (`meeting_sessions`), on the day it started. Meetings nobody opened and
//!   deleted ones count nowhere.
//! - **Numbers follow access, as a subset of the list**: a member counts the
//!   meetings they organize, as in their recordings, everyone's with
//!   `meetings:scope:all`. A caller without `meetings:read` gets none of
//!   these numbers.
//! - Minutes and lengths are of the meetings that ended.

use std::sync::LazyLock;

use async_trait::async_trait;
use jiff::civil::Date;
use jiff::tz::TimeZone;
use sea_orm::sea_query::Expr;
use sea_orm::{
    ColumnTrait, Condition, DbErr, EntityTrait, JoinType, QueryFilter, QuerySelect, RelationDef,
    Select,
};
use weldsuite_analytics::catalogue::Polarity;
use weldsuite_analytics::grouped::{At, Measure, durations, first_day, summed};
use weldsuite_analytics::labels::{name_members, name_unset};
use weldsuite_analytics::metric::{Metric, MetricAnswer, MetricQuery, OverviewLayout};
use weldsuite_analytics::tally::{empty, within_period};
use weldsuite_analytics::{
    AccessScope, AnalyticsApp, AnalyticsError, AppContext, Catalogue, CountTally, MetricKind,
    MetricSpec, MinutesTally, Via,
};
use weldsuite_db::PgPool;
use weldsuite_schema::tenant::{meeting_sessions as sessions, meetings};

/// WeldMeet as an analytics app: `weldmeet:analytics:read`, metrics `meet.*`.
pub const APP: AnalyticsApp = AnalyticsApp::new("weldmeet", "meet");

/// The overview page at `/weldmeet/analytics`.
pub const LAYOUT: OverviewLayout = OverviewLayout {
    kpis: &[
        MEETINGS.id,
        MINUTES.id,
        PARTICIPANTS.id,
        LENGTH.id,
        RECORDED.id,
    ],
    series: &[MEETINGS.id, MINUTES.id, PARTICIPANTS.id],
    breakdowns: &[
        (MEETINGS.id, "organizer"),
        (MINUTES.id, "organizer"),
        (MEETINGS.id, "meeting_type"),
        (RECORDED.id, "organizer"),
    ],
    breakdown_limit: 10,
};

const DIMENSIONS: &[&str] = &["organizer", "meeting_type"];

const MEETINGS: MetricSpec = MetricSpec {
    polarity: Polarity::Neutral,
    dimensions: DIMENSIONS,
    headline: true,
    ..MetricSpec::count(
        "meet.meetings",
        "meet.meetings",
        "How many meetings were held in the range, by the day each started; one that was opened twice counts twice.",
    )
};

const MINUTES: MetricSpec = MetricSpec {
    polarity: Polarity::Neutral,
    dimensions: DIMENSIONS,
    headline: true,
    ..MetricSpec::count(
        "meet.minutes",
        "meet.minutes",
        "How many minutes the ended meetings that started in the range took together, rounded to whole minutes, whoever was in them.",
    )
};

const LENGTH: MetricSpec = MetricSpec {
    kind: MetricKind::Duration,
    polarity: Polarity::Neutral,
    dimensions: DIMENSIONS,
    headline: true,
    ..MetricSpec::count(
        "meet.length",
        "meet.length",
        "How long the ended meetings that started in the range took (median and average).",
    )
};

const PARTICIPANTS: MetricSpec = MetricSpec {
    polarity: Polarity::Neutral,
    dimensions: DIMENSIONS,
    headline: true,
    ..MetricSpec::count(
        "meet.participants",
        "meet.participants",
        "How many people joined the meetings held in the range, guests included; someone in two meetings counts twice.",
    )
};

const RECORDED: MetricSpec = MetricSpec {
    polarity: Polarity::Neutral,
    dimensions: DIMENSIONS,
    ..MetricSpec::count(
        "meet.recorded",
        "meet.recorded",
        "How many of the meetings held in the range have a recording; deleted recordings are left out.",
    )
};

/// What the meet metrics read with.
#[derive(Debug, Clone)]
pub struct MeetAnalytics {
    pub db: PgPool,
    /// Whether the caller may read meetings (`meetings:read`); without it
    /// every metric is refused.
    pub meetings: bool,
}

/// The caller of a meet metric: every meeting with `see_all`
/// (`meetings:scope:all`), else the ones they organize.
pub fn scope(
    workspace_id: impl Into<String>,
    user_id: Option<String>,
    via: Via,
    see_all: bool,
) -> AccessScope {
    AccessScope::owner_scoped(workspace_id, user_id, via, see_all)
}

static CATALOGUE: LazyLock<Catalogue<MeetAnalytics>> = LazyLock::new(|| {
    Catalogue::new(
        APP,
        vec![
            Box::new(MeetMetric::Meetings),
            Box::new(MeetMetric::Minutes),
            Box::new(MeetMetric::Length),
            Box::new(MeetMetric::Participants),
            Box::new(MeetMetric::Recorded),
        ],
    )
    .expect("WeldMeet's analytics catalogue is valid")
});

#[async_trait]
impl AppContext for MeetAnalytics {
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
        first_day(&self.db, sessions::Entity::find(), STARTED, zone).await
    }
}

const STARTED: At = At::Naive(r#""meeting_sessions"."started_at""#);

fn key(dimension: &str) -> Option<Expr> {
    Some(Expr::cust(match dimension {
        "organizer" => r#""meetings"."organizer_id""#,
        "meeting_type" => r#""meeting_sessions"."session_type""#,
        _ => return None,
    }))
}

/// The sessions that started in the period, of the live meetings `query`'s
/// caller sees.
fn held(query: &MetricQuery<'_>) -> Select<sessions::Entity> {
    let meeting: RelationDef = sessions::Entity::belongs_to(meetings::Entity)
        .from(sessions::Column::MeetingId)
        .to(meetings::Column::Id)
        .into();
    let owner = query.scope.owner();
    sessions::Entity::find()
        .join(JoinType::InnerJoin, meeting)
        .filter(within_period(sessions::Column::StartedAt, query))
        .filter(meetings::Column::DeletedAt.is_null())
        .filter(
            Condition::all().add_option(owner.map(|owner| meetings::Column::OrganizerId.eq(owner))),
        )
}

/// `count` of each group, instead of its rows.
fn counting(count: &'static str) -> Measure {
    Measure {
        count: Expr::cust(count),
        ..Measure::rows(STARTED, key)
    }
}

#[derive(Debug, Clone, Copy)]
enum MeetMetric {
    Meetings,
    Minutes,
    Length,
    Participants,
    Recorded,
}

#[async_trait]
impl Metric<MeetAnalytics> for MeetMetric {
    fn spec(&self) -> &'static MetricSpec {
        match self {
            Self::Meetings => &MEETINGS,
            Self::Minutes => &MINUTES,
            Self::Length => &LENGTH,
            Self::Participants => &PARTICIPANTS,
            Self::Recorded => &RECORDED,
        }
    }

    async fn compute(
        &self,
        ctx: &MeetAnalytics,
        query: &MetricQuery<'_>,
    ) -> Result<MetricAnswer, AnalyticsError> {
        if !ctx.meetings {
            return Err(AnalyticsError::Forbidden);
        }
        if query.scope.sees_nothing() {
            return Ok(empty(self.spec(), query));
        }
        let db = &ctx.db;
        let find = held(query);
        let mut answer = match self {
            Self::Meetings => {
                summed::<_, CountTally>(db, query, find, Measure::rows(STARTED, key)).await?
            }
            Self::Minutes => {
                let seconds = r#"coalesce(sum("meeting_sessions"."duration"), 0)::bigint"#;
                let find = find.filter(sessions::Column::EndedAt.is_not_null());
                summed::<_, MinutesTally>(db, query, find, counting(seconds)).await?
            }
            Self::Length => {
                let length = Expr::cust(r#""meeting_sessions"."duration"::bigint"#);
                let find = find.filter(sessions::Column::EndedAt.is_not_null());
                durations(db, query, find, STARTED, key, length).await?
            }
            Self::Participants => {
                let people = r#"coalesce(sum(case when jsonb_typeof("meeting_sessions"."participants") = 'array' then jsonb_array_length("meeting_sessions"."participants") end), 0)::bigint"#;
                summed::<_, CountTally>(db, query, find, counting(people)).await?
            }
            Self::Recorded => {
                let find = find
                    .filter(
                        Condition::any()
                            .add(sessions::Column::RecordingStatus.is_not_null())
                            .add(sessions::Column::RecordingUrl.is_not_null())
                            .add(sessions::Column::RecordingKey.is_not_null()),
                    )
                    .filter(
                        Condition::any()
                            .add(sessions::Column::RecordingStatus.is_null())
                            .add(
                                sessions::Column::RecordingStatus.is_not_in(["deleted", "failed"]),
                            ),
                    );
                summed::<_, CountTally>(db, query, find, Measure::rows(STARTED, key)).await?
            }
        };
        if query.dimension() == Some("organizer") {
            name_members(db, &mut answer).await?;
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
        let catalogue = MeetAnalytics::catalogue();
        assert_eq!(catalogue.len(), 5);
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
