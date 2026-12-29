//! `/api/call-analytics`: WeldCall's Analytics overview and metrics (ADR
//! EVT-023), counted by `weldsuite_call_domain::analytics` over the calls the
//! caller's own list shows.

use std::sync::Arc;

use axum::Router;
use weldsuite_analytics::routes::{Asking, routes as analytics_routes};
use weldsuite_analytics::{AccessScope, Via};
use weldsuite_call_domain::analytics::{self as domain, CallAnalytics};
use weldsuite_catalogs::permission_keys::{ACTIVITIES_READ, ACTIVITIES_SCOPE_ALL};
use weldsuite_permissions::{PermissionGate, PermissionQueries};

use crate::CallState;

pub(crate) fn routes<Q>(gate: &Arc<PermissionGate<Q>>) -> Router<CallState>
where
    Q: PermissionQueries + 'static,
{
    analytics_routes(domain::APP, gate, |asking| {
        std::future::ready(Ok(read(asking)))
    })
}

fn read(asking: Asking) -> (CallAnalytics, AccessScope) {
    let calls = asking.can(ACTIVITIES_READ);
    let see_all = asking.can(ACTIVITIES_SCOPE_ALL);
    let user = Some(asking.user_id);
    (
        CallAnalytics {
            db: asking.db,
            calls,
        },
        domain::scope(asking.workspace_id, user, Via::Platform, see_all),
    )
}
