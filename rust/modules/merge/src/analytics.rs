//! `/api/merge/analytics`: WeldMerge's Analytics overview and metrics (ADR
//! EVT-023), counted by `weldsuite_merge_domain::analytics`. A caller who may
//! read issues but not pull requests, or the other way around, gets the
//! numbers of the one they may read.

use std::sync::Arc;

use axum::Router;
use weldsuite_analytics::routes::{Asking, routes as analytics_routes};
use weldsuite_analytics::{AccessScope, Via};
use weldsuite_catalogs::permission_keys::{MERGE_ISSUES_READ, MERGE_PULL_REQUESTS_READ};
use weldsuite_merge_domain::analytics::{self as domain, MergeAnalytics};
use weldsuite_permissions::{PermissionGate, PermissionQueries};

use crate::MergeState;

pub(crate) fn routes<Q>(gate: &Arc<PermissionGate<Q>>) -> Router<MergeState>
where
    Q: PermissionQueries + 'static,
{
    analytics_routes(domain::APP, gate, |asking| {
        std::future::ready(Ok(read(asking)))
    })
}

fn read(asking: Asking) -> (MergeAnalytics, AccessScope) {
    let ctx = MergeAnalytics {
        pull_requests: asking.can(MERGE_PULL_REQUESTS_READ),
        issues: asking.can(MERGE_ISSUES_READ),
        db: asking.db,
    };
    let scope = domain::scope(asking.workspace_id, Some(asking.user_id), Via::Platform);
    (ctx, scope)
}
