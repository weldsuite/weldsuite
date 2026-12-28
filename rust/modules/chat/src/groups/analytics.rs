//! `/api/chat-analytics`: WeldChat's Analytics overview and metrics (ADR
//! EVT-023), counted by `weldsuite_chat_domain::analytics` over the
//! conversations WeldChat lists for the caller.

use std::sync::Arc;

use axum::Router;
use weldsuite_analytics::routes::{Asking, routes as analytics_routes};
use weldsuite_analytics::{AccessScope, AnalyticsError, Via};
use weldsuite_catalogs::permission_keys::MESSAGES_READ;
use weldsuite_chat_domain::Can;
use weldsuite_chat_domain::analytics::{self as domain, ChatAnalytics};
use weldsuite_permissions::{PermissionGate, PermissionQueries};

use crate::ChatState;

pub(crate) fn router<Q>(gate: &Arc<PermissionGate<Q>>) -> Router<ChatState>
where
    Q: PermissionQueries + 'static,
{
    analytics_routes(domain::APP, gate, read)
}

async fn read(asking: Asking) -> Result<(ChatAnalytics, AccessScope), AnalyticsError> {
    let messages = asking.can(MESSAGES_READ);
    let can = Can::Context(&asking.permissions);
    let user = asking.user_id;
    let ctx = ChatAnalytics::load(asking.db, Some(&user), Some(&can), messages)
        .await
        .map_err(AnalyticsError::Database)?;
    let scope = domain::scope(asking.workspace_id, Some(user), Via::Platform);
    Ok((ctx, scope))
}
