//! `/api/calendar-analytics`: WeldCalendar's Analytics overview and metrics
//! (ADR EVT-023), counted by `weldsuite_calendar_domain::analytics` over the
//! bookings and the calendars the caller's own lists show.

use std::sync::Arc;

use axum::Router;
use weldsuite_analytics::routes::{Asking, routes as analytics_routes};
use weldsuite_analytics::{AccessScope, Via};
use weldsuite_calendar_domain::analytics::{self as domain, CalendarAnalytics};
use weldsuite_catalogs::permission_keys::{BOOKINGS_READ, BOOKINGS_SCOPE_ALL, EVENTS_READ};
use weldsuite_permissions::{PermissionGate, PermissionQueries};

use crate::CalendarState;

pub(crate) fn routes<Q>(gate: &Arc<PermissionGate<Q>>) -> Router<CalendarState>
where
    Q: PermissionQueries + 'static,
{
    analytics_routes(domain::APP, gate, |asking| {
        std::future::ready(Ok(read(asking)))
    })
}

fn read(asking: Asking) -> (CalendarAnalytics, AccessScope) {
    let (bookings, events) = (asking.can(BOOKINGS_READ), asking.can(EVENTS_READ));
    let see_all = asking.can(BOOKINGS_SCOPE_ALL);
    let user = Some(asking.user_id);
    (
        CalendarAnalytics {
            db: asking.db,
            bookings,
            events,
            calendars: user.clone(),
        },
        domain::scope(asking.workspace_id, user, Via::Platform, see_all),
    )
}
