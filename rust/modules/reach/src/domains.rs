//! `/api/reach/domains` (`routes/domains`, `services/domains.ts`): the
//! WeldHost domains connected to WeldReach. There is no mailbox provider to
//! connect a domain at, so the routes list and read the workspace's
//! connected domains and disconnect one that has no mailboxes left.

use std::sync::Arc;

use axum::Router;
use axum::extract::{Path, State};
use axum::response::{IntoResponse, Response};
use axum::routing::get;
use sea_orm::sea_query::Expr;
use sea_orm::{ColumnTrait, EntityTrait, QueryFilter};
use serde_json::{Value, json};
use weldsuite_catalogs::entity_events::REACH_DOMAIN_DISCONNECTED;
use weldsuite_catalogs::permission_keys as perm;
use weldsuite_db::orm;
use weldsuite_kit::{Data, List, NoContent, Pagination};
use weldsuite_permissions::{PermissionGate, PermissionQueries};
use weldsuite_reach_domain::{EventSink, ReachError, ReachEvent, domains};
use weldsuite_schema::master::reach_routes;
use weldsuite_schema::tenant::reach_domains;

use crate::{Caller, ReachState, account_workspace, db_error, respond};

pub(crate) fn routes<Q: PermissionQueries + 'static>(
    gate: &Arc<PermissionGate<Q>>,
) -> Router<ReachState> {
    let read = || gate.require([perm::REACH_MAILBOXES_READ]);
    Router::new()
        .route("/", get(list).route_layer(read()))
        .route(
            "/{id}",
            get(read_one).route_layer(read()).merge(
                axum::routing::delete(disconnect)
                    .route_layer(gate.require([perm::REACH_MAILBOXES_DELETE])),
            ),
        )
}

fn listed(items: Vec<Value>) -> Response {
    let n = items.len() as u64;
    List::new(items, Pagination::new(n, false, None)).into_response()
}

async fn list(caller: Caller) -> Response {
    respond(domains::list(&caller.db).await.map(listed))
}

async fn read_one(caller: Caller, Path(id): Path<String>) -> Response {
    respond(
        domains::get(&caller.db, &id)
            .await
            .map(|d| Data(d).into_response()),
    )
}

async fn disconnect(
    State(state): State<ReachState>,
    caller: Caller,
    Path(id): Path<String>,
) -> Response {
    respond(
        async {
            let (workspace_id, _) = account_workspace(&caller)?;
            let master = crate::require_master(&caller, &state)?;
            let db = &caller.db;
            let row = domains::require(db, &id).await?;
            let count = domains::mailbox_counts(db, std::slice::from_ref(&id))
                .await?
                .first()
                .map_or(0, |(_, n)| *n);
            if count > 0 {
                return Err(ReachError::new(
                    409,
                    "DOMAIN_HAS_MAILBOXES",
                    "Delete the mailboxes on this domain before disconnecting it.",
                )
                .with_details(json!({ "mailboxCount": count })));
            }
            // The domain's master route, written when it was connected.
            reach_routes::Entity::update_many()
                .col_expr(reach_routes::Column::Status, Expr::value("deleted"))
                .col_expr(reach_routes::Column::UpdatedAt, Expr::value(caller.now()))
                .filter(reach_routes::Column::Kind.eq("mailpool_domain"))
                .filter(reach_routes::Column::TenantEntityId.eq(&id))
                .filter(reach_routes::Column::WorkspaceId.eq(&workspace_id))
                .exec(&orm(&master))
                .await
                .map_err(db_error)?;
            reach_domains::Entity::delete_by_id(id.clone())
                .exec(&orm(db))
                .await
                .map_err(db_error)?;
            caller
                .sink(&state)
                .emit(ReachEvent::new(REACH_DOMAIN_DISCONNECTED, &id, row));
            Ok(NoContent.into_response())
        }
        .await,
    )
}
