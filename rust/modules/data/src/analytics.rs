//! `/api/welddata/analytics`: WeldData's Analytics overview and metrics (ADR
//! EVT-023), counted by `weldsuite_data_domain::analytics`.

use std::sync::Arc;

use axum::Router;
use weldsuite_analytics::routes::{Asking, routes as analytics_routes};
use weldsuite_analytics::{AccessScope, Via};
use weldsuite_catalogs::permission_keys::PROSPECTS_READ;
use weldsuite_data_domain::analytics::{self as domain, DataAnalytics};
use weldsuite_permissions::{PermissionGate, PermissionQueries};

use crate::DataState;

pub(crate) fn routes<Q>(gate: &Arc<PermissionGate<Q>>) -> Router<DataState>
where
    Q: PermissionQueries + 'static,
{
    analytics_routes(domain::APP, gate, |asking| {
        std::future::ready(Ok(read(asking)))
    })
}

fn read(asking: Asking) -> (DataAnalytics, AccessScope) {
    let ctx = DataAnalytics {
        leads: asking.can(PROSPECTS_READ),
        db: asking.db,
    };
    let scope = domain::scope(asking.workspace_id, Some(asking.user_id), Via::Platform);
    (ctx, scope)
}
