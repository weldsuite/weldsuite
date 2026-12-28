//! `/api/reach/analytics`: WeldReach's Analytics overview and metrics (ADR
//! EVT-023), counted by `weldsuite_reach_domain::analytics`.
//!
//! - `GET /overview?range=&compare=`: the page at `/weldreach/analytics` in
//!   one answer;
//! - `POST /metrics`: values of the catalogue's metrics, for WeldInsights.
//!
//! Both need `weldreach:analytics:read`, the numbers `reach_campaigns:read`
//! too, and sit behind the app-access gate
//! as every WeldReach route does.

use std::sync::Arc;

use axum::Router;
use axum::body::Bytes;
use axum::extract::{Query, State};
use axum::routing::{get, post};
use serde_json::Value;
use weldsuite_analytics::{OverviewParams, Served, Via};
use weldsuite_catalogs::permission_keys::REACH_CAMPAIGNS_READ;
use weldsuite_kit::{ApiError, Data};
use weldsuite_permissions::{PermissionGate, PermissionQueries};
use weldsuite_reach_domain::analytics::{self as domain, ReachAnalytics};

use crate::{Caller, ReachState};

pub(crate) fn routes<Q>(gate: &Arc<PermissionGate<Q>>) -> Router<ReachState>
where
    Q: PermissionQueries + 'static,
{
    let read = domain::APP.permission();
    Router::new()
        .route(
            "/overview",
            get(overview).route_layer(gate.require([read.clone()])),
        )
        .route("/metrics", post(metrics).route_layer(gate.require([read])))
}

fn served(caller: Caller, state: &ReachState) -> Served<ReachAnalytics> {
    let master = caller.master(state);
    Served {
        ctx: ReachAnalytics {
            campaigns: caller.permissions.has_any(&[REACH_CAMPAIGNS_READ]),
            db: caller.db,
        },
        scope: domain::scope(caller.workspace_id, Some(caller.user_id), Via::Platform),
        master,
    }
}

async fn overview(
    State(state): State<ReachState>,
    caller: Caller,
    Query(params): Query<OverviewParams>,
) -> Result<Data<Value>, ApiError> {
    served(caller, &state)
        .overview_route(&params)
        .await
        .map(Data)
}

async fn metrics(
    State(state): State<ReachState>,
    caller: Caller,
    body: Bytes,
) -> Result<Data<Value>, ApiError> {
    served(caller, &state).metrics_route(&body).await.map(Data)
}
