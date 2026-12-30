//! `/api/meet-analytics`: WeldMeet's Analytics overview and metrics (ADR
//! EVT-023), counted by `weldsuite_meet_domain::analytics` over the meetings
//! the caller organizes, or everyone's with `meetings:scope:all`.

use std::sync::Arc;

use axum::Router;
use weldsuite_analytics::routes::{Asking, routes as analytics_routes};
use weldsuite_analytics::{AccessScope, Via};
use weldsuite_catalogs::permission_keys::{MEETINGS_READ, MEETINGS_SCOPE_ALL};
use weldsuite_meet_domain::analytics::{self as domain, MeetAnalytics};
use weldsuite_permissions::{PermissionGate, PermissionQueries};

use crate::MeetState;

pub(crate) fn routes<Q>(gate: &Arc<PermissionGate<Q>>) -> Router<MeetState>
where
    Q: PermissionQueries + 'static,
{
    analytics_routes(domain::APP, gate, |asking| {
        std::future::ready(Ok(read(asking)))
    })
}

fn read(asking: Asking) -> (MeetAnalytics, AccessScope) {
    let meetings = asking.can(MEETINGS_READ);
    let see_all = asking.can(MEETINGS_SCOPE_ALL);
    let user = Some(asking.user_id);
    (
        MeetAnalytics {
            db: asking.db,
            meetings,
        },
        domain::scope(asking.workspace_id, user, Via::Platform, see_all),
    )
}
