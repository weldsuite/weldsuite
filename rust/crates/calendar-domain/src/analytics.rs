//! WeldCalendar's analytics (ADR EVT-023): the metrics of its Analytics
//! overview, on the shared `weldsuite-analytics` crate, read live from the
//! tenant database.
//!
//! | Metric | What it counts |
//! |---|---|
//! | `calendar.bookings` | Bookings made in the range |
//! | `calendar.appointments` | Booked appointments that take place in the range |
//! | `calendar.booked_minutes` | Minutes those appointments take |
//! | `calendar.cancellation_rate` | Cancelled bookings out of those planned in the range |
//! | `calendar.events` | Events in the calendars that start in the range |
//! | `calendar.event_minutes` | Minutes those events take |
//!
//! - **Numbers follow access.** Bookings: those on the booking pages the
//!   caller owns, everyone's with `bookings:scope:all`. Events: those in the
//!   calendars they own or that are shared with them
//!   ([`CalendarAnalytics::calendars`]). Each needs its own read permission
//!   ([`CalendarAnalytics`]'s flags).
//! - Deleted bookings and events count nowhere; cancelled events don't
//!   either.
//! - **A repeating event counts once**, on its first day: the calendar holds
//!   one row for the series.
//! - Events that last all day have no minutes.

use std::sync::LazyLock;

use async_trait::async_trait;
use jiff::civil::Date;
use jiff::tz::TimeZone;
use sea_orm::sea_query::{Expr, Query};
use sea_orm::{
    ColumnTrait, Condition, DbErr, EntityTrait, JoinType, QueryFilter, QuerySelect, RelationDef,
    Select,
};
use weldsuite_analytics::catalogue::Polarity;
use weldsuite_analytics::grouped::{At, Measure, first_day, summed};
use weldsuite_analytics::labels::{name_members, name_rows, name_unset};
use weldsuite_analytics::metric::{Metric, MetricAnswer, MetricQuery, OverviewLayout};
use weldsuite_analytics::tally::{empty, within_period};
use weldsuite_analytics::{
    AccessScope, AnalyticsApp, AnalyticsError, AppContext, Catalogue, CountTally, MetricKind,
    MetricSpec, MinutesTally, RatioTally, Via,
};
use weldsuite_db::PgPool;
use weldsuite_schema::tenant::{
    calendar_booking_pages as pages, calendar_bookings as bookings, calendar_events as events,
    calendar_shares as shares, calendars,
};

/// WeldCalendar as an analytics app: `weldcalendar:analytics:read`, metrics
/// `calendar.*`.
pub const APP: AnalyticsApp = AnalyticsApp::new("weldcalendar", "calendar");

/// The overview page at `/weldcalendar/analytics`.
pub const LAYOUT: OverviewLayout = OverviewLayout {
    kpis: &[
        BOOKINGS.id,
        APPOINTMENTS.id,
        BOOKED_MINUTES.id,
        CANCELLATION_RATE.id,
        EVENTS.id,
        EVENT_MINUTES.id,
    ],
    series: &[BOOKINGS.id, APPOINTMENTS.id, EVENTS.id, EVENT_MINUTES.id],
    breakdowns: &[
        (BOOKINGS.id, "booking_page"),
        (APPOINTMENTS.id, "member"),
        (CANCELLATION_RATE.id, "booking_page"),
        (EVENTS.id, "calendar"),
        (EVENT_MINUTES.id, "event_type"),
    ],
    breakdown_limit: 10,
};

const OF_BOOKINGS: &[&str] = &["booking_page", "member"];
const OF_EVENTS: &[&str] = &["calendar", "event_type"];

const BOOKINGS: MetricSpec = MetricSpec {
    dimensions: OF_BOOKINGS,
    headline: true,
    ..MetricSpec::count(
        "calendar.bookings",
        "calendar.bookings",
        "How many bookings were made on the booking pages in the range, by the day each was made, cancelled ones included.",
    )
};

const APPOINTMENTS: MetricSpec = MetricSpec {
    dimensions: OF_BOOKINGS,
    headline: true,
    ..MetricSpec::count(
        "calendar.appointments",
        "calendar.appointments",
        "How many appointments booked on the booking pages start in the range; cancelled ones are left out.",
    )
};

const BOOKED_MINUTES: MetricSpec = MetricSpec {
    polarity: Polarity::Neutral,
    dimensions: OF_BOOKINGS,
    ..MetricSpec::count(
        "calendar.booked_minutes",
        "calendar.bookedMinutes",
        "How many minutes the booked appointments that start in the range take together; cancelled ones are left out.",
    )
};

const CANCELLATION_RATE: MetricSpec = MetricSpec {
    kind: MetricKind::Ratio,
    polarity: Polarity::LowerIsBetter,
    dimensions: OF_BOOKINGS,
    headline: true,
    ..MetricSpec::count(
        "calendar.cancellation_rate",
        "calendar.cancellationRate",
        "The share of the bookings planned to start in the range that were cancelled.",
    )
};

const EVENTS: MetricSpec = MetricSpec {
    polarity: Polarity::Neutral,
    dimensions: OF_EVENTS,
    headline: true,
    ..MetricSpec::count(
        "calendar.events",
        "calendar.events",
        "How many events in the calendars the caller sees start in the range; cancelled ones are left out, and a repeating event counts once, on its first day.",
    )
};

const EVENT_MINUTES: MetricSpec = MetricSpec {
    polarity: Polarity::Neutral,
    dimensions: OF_EVENTS,
    ..MetricSpec::count(
        "calendar.event_minutes",
        "calendar.eventMinutes",
        "How many minutes the events that start in the range take together; events that last all day and cancelled ones are left out, and a repeating event counts once.",
    )
};

/// What the calendar metrics read with.
#[derive(Debug, Clone)]
pub struct CalendarAnalytics {
    pub db: PgPool,
    /// Whether the caller may read bookings (`bookings:read`).
    pub bookings: bool,
    /// Whether they may read events (`events:read`).
    pub events: bool,
    /// The member whose own and shared calendars count; `None` for a caller
    /// without a user, who sees every calendar.
    pub calendars: Option<String>,
}

/// The caller of a calendar metric: every booking with `see_all`
/// (`bookings:scope:all`), else those on their own booking pages.
pub fn scope(
    workspace_id: impl Into<String>,
    user_id: Option<String>,
    via: Via,
    see_all: bool,
) -> AccessScope {
    AccessScope::owner_scoped(workspace_id, user_id, via, see_all)
}

static CATALOGUE: LazyLock<Catalogue<CalendarAnalytics>> = LazyLock::new(|| {
    Catalogue::new(
        APP,
        vec![
            Box::new(CalendarMetric::Bookings),
            Box::new(CalendarMetric::Appointments),
            Box::new(CalendarMetric::BookedMinutes),
            Box::new(CalendarMetric::CancellationRate),
            Box::new(CalendarMetric::Events),
            Box::new(CalendarMetric::EventMinutes),
        ],
    )
    .expect("WeldCalendar's analytics catalogue is valid")
});

#[async_trait]
impl AppContext for CalendarAnalytics {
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
        let booked = first_day(&self.db, bookings::Entity::find(), BOOKED, zone).await?;
        let events = first_day(&self.db, self.seen_events(), EVENT_START, zone).await?;
        Ok(booked.into_iter().chain(events).min())
    }
}

const BOOKED: At = At::Naive(r#""calendar_bookings"."created_at""#);
const BOOKING_START: At = At::Naive(r#""calendar_bookings"."start_time""#);
const EVENT_START: At = At::Naive(r#""calendar_events"."start_time""#);

const BOOKING_SECONDS: &str = r#"coalesce(sum(extract(epoch from "calendar_bookings"."end_time" - "calendar_bookings"."start_time")), 0)::bigint"#;
const EVENT_SECONDS: &str = r#"coalesce(sum(extract(epoch from "calendar_events"."end_time" - "calendar_events"."start_time")), 0)::bigint"#;

fn key(dimension: &str) -> Option<Expr> {
    Some(Expr::cust(match dimension {
        "booking_page" => r#""calendar_bookings"."booking_page_id""#,
        "member" => r#""calendar_booking_pages"."owner_id""#,
        "calendar" => r#""calendar_events"."calendar_id""#,
        "event_type" => r#""calendar_events"."type""#,
        _ => return None,
    }))
}

/// The live bookings on the pages `query`'s caller sees.
fn seen_bookings(query: &MetricQuery<'_>) -> Select<bookings::Entity> {
    let page: RelationDef = bookings::Entity::belongs_to(pages::Entity)
        .from(bookings::Column::BookingPageId)
        .to(pages::Column::Id)
        .into();
    let owner = query.scope.owner();
    bookings::Entity::find()
        .join(JoinType::InnerJoin, page)
        .filter(bookings::Column::DeletedAt.is_null())
        .filter(Condition::all().add_option(owner.map(|owner| pages::Column::OwnerId.eq(owner))))
}

impl CalendarAnalytics {
    /// The live events in the calendars the caller sees, cancelled ones left
    /// out.
    fn seen_events(&self) -> Select<events::Entity> {
        let mut calendar = Query::select()
            .column(calendars::Column::Id)
            .from(calendars::Entity)
            .and_where(calendars::Column::DeletedAt.is_null())
            .to_owned();
        if let Some(user) = &self.calendars {
            let shared = Query::select()
                .column(shares::Column::CalendarId)
                .from(shares::Entity)
                .and_where(shares::Column::SharedWithId.eq(user))
                .and_where(shares::Column::DeletedAt.is_null())
                .to_owned();
            calendar.cond_where(
                Condition::any()
                    .add(calendars::Column::OwnerId.eq(user))
                    .add(calendars::Column::Id.in_subquery(shared)),
            );
        }
        events::Entity::find()
            .filter(events::Column::DeletedAt.is_null())
            .filter(events::Column::Status.ne("cancelled"))
            .filter(events::Column::CalendarId.in_subquery(calendar))
    }

    fn may_read(&self, metric: CalendarMetric) -> bool {
        match metric {
            CalendarMetric::Events | CalendarMetric::EventMinutes => self.events,
            _ => self.bookings,
        }
    }

    async fn bookings_answer(
        &self,
        metric: CalendarMetric,
        query: &MetricQuery<'_>,
    ) -> Result<MetricAnswer, DbErr> {
        let db = &self.db;
        let seen = seen_bookings(query);
        if matches!(metric, CalendarMetric::Bookings) {
            let find = seen.filter(within_period(bookings::Column::CreatedAt, query));
            return summed::<_, CountTally>(db, query, find, Measure::rows(BOOKED, key)).await;
        }
        let find = seen.filter(within_period(bookings::Column::StartTime, query));
        let rows = Measure::rows(BOOKING_START, key);
        if matches!(metric, CalendarMetric::CancellationRate) {
            let cancelled = r#"count(*) filter (where "calendar_bookings"."status" = 'cancelled')"#;
            let share = Measure {
                part: Some(Expr::cust(cancelled)),
                ..rows
            };
            return summed::<_, RatioTally>(db, query, find, share).await;
        }
        let find = find.filter(bookings::Column::Status.ne("cancelled"));
        if matches!(metric, CalendarMetric::BookedMinutes) {
            let seconds = Measure {
                count: Expr::cust(BOOKING_SECONDS),
                ..rows
            };
            return summed::<_, MinutesTally>(db, query, find, seconds).await;
        }
        summed::<_, CountTally>(db, query, find, rows).await
    }

    async fn events_answer(
        &self,
        minutes: bool,
        query: &MetricQuery<'_>,
    ) -> Result<MetricAnswer, DbErr> {
        let db = &self.db;
        let find = self
            .seen_events()
            .filter(within_period(events::Column::StartTime, query));
        let rows = Measure::rows(EVENT_START, key);
        if !minutes {
            return summed::<_, CountTally>(db, query, find, rows).await;
        }
        let find = find.filter(
            Condition::any()
                .add(events::Column::AllDay.is_null())
                .add(events::Column::AllDay.eq(false)),
        );
        let seconds = Measure {
            count: Expr::cust(EVENT_SECONDS),
            ..rows
        };
        summed::<_, MinutesTally>(db, query, find, seconds).await
    }
}

#[derive(Debug, Clone, Copy)]
enum CalendarMetric {
    Bookings,
    Appointments,
    BookedMinutes,
    CancellationRate,
    Events,
    EventMinutes,
}

#[async_trait]
impl Metric<CalendarAnalytics> for CalendarMetric {
    fn spec(&self) -> &'static MetricSpec {
        match self {
            Self::Bookings => &BOOKINGS,
            Self::Appointments => &APPOINTMENTS,
            Self::BookedMinutes => &BOOKED_MINUTES,
            Self::CancellationRate => &CANCELLATION_RATE,
            Self::Events => &EVENTS,
            Self::EventMinutes => &EVENT_MINUTES,
        }
    }

    async fn compute(
        &self,
        ctx: &CalendarAnalytics,
        query: &MetricQuery<'_>,
    ) -> Result<MetricAnswer, AnalyticsError> {
        if !ctx.may_read(*self) {
            return Err(AnalyticsError::Forbidden);
        }
        let db = &ctx.db;
        let mut answer = match self {
            Self::Events => ctx.events_answer(false, query).await?,
            Self::EventMinutes => ctx.events_answer(true, query).await?,
            _ if query.scope.sees_nothing() => empty(self.spec(), query),
            _ => ctx.bookings_answer(*self, query).await?,
        };
        match query.dimension() {
            Some("booking_page") => {
                let (id, name) = (pages::Column::Id, pages::Column::Name);
                name_rows::<pages::Entity>(db, id, name, &mut answer).await?;
            }
            Some("calendar") => {
                let (id, name) = (calendars::Column::Id, calendars::Column::Name);
                name_rows::<calendars::Entity>(db, id, name, &mut answer).await?;
            }
            Some("member") => name_members(db, &mut answer).await?,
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
        let catalogue = CalendarAnalytics::catalogue();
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
