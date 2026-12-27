//! WeldCRM's auto-add for booking pages ([`weldsuite_crm_domain::auto_add`]):
//! someone who books a time with a member is someone the workspace deals
//! with, so with the workspace's setting on they go into the CRM, the page's
//! owner owning them when nobody does. The guests a booker brings along add
//! nobody.

use weldsuite_crm_domain::auto_add::{self, Candidate, Source};
use weldsuite_crm_domain::events::OrderedEvents;
use weldsuite_db::PgPool;
use weldsuite_events::{EventContext, EventSource};

use crate::CalendarState;
use crate::booking_mail::Person;

/// Adds the booker of a booking just made. Never fails the booking.
pub(crate) async fn auto_add_booker(
    state: &CalendarState,
    db: &PgPool,
    workspace_id: &str,
    booker: &Person,
    owner_id: &str,
) {
    let events = OrderedEvents::new(
        state.events.clone(),
        EventContext::new(workspace_id, "system", EventSource::System),
    );
    auto_add::add_logged(
        db,
        &events,
        Source::Bookings,
        &[Candidate::new(&booker.email, booker.name.as_deref())],
        Some(owner_id),
    )
    .await;
}
