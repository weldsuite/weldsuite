//! `/api/knowledge/analytics`: WeldKnow's Analytics overview and metrics
//! (ADR EVT-023), counted by `weldsuite_know_domain::analytics` over the
//! spaces whose pages the caller may read.

use std::sync::Arc;

use axum::Router;
use weldsuite_analytics::routes::{Asking, routes as analytics_routes};
use weldsuite_analytics::{AccessScope, AnalyticsError, Via};
use weldsuite_catalogs::permission_keys::KNOWLEDGE_READ;
use weldsuite_know_domain::analytics::{self as domain, KnowAnalytics};
use weldsuite_permissions::{PermissionGate, PermissionQueries};

use crate::KnowState;

pub(crate) fn routes<Q>(gate: &Arc<PermissionGate<Q>>) -> Router<KnowState>
where
    Q: PermissionQueries + 'static,
{
    analytics_routes(domain::APP, gate, read)
}

async fn read(asking: Asking) -> Result<(KnowAnalytics, AccessScope), AnalyticsError> {
    let pages = asking.can(KNOWLEDGE_READ);
    let user = Some(asking.user_id);
    let scope = domain::scope(&asking.db, asking.workspace_id, user, Via::Platform).await?;
    let ctx = KnowAnalytics {
        db: asking.db,
        pages,
    };
    Ok((ctx, scope))
}
