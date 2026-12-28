//! `/api/weldhr/analytics`: WeldHR's Analytics overview and metrics (ADR
//! EVT-023), counted by `weldsuite_hr_domain::analytics`.
//!
//! - `GET /analytics/overview?range=&compare=`: the page at
//!   `/weldhr/analytics` in one answer;
//! - `POST /analytics/metrics`: values of the catalogue's metrics, for
//!   WeldInsights.
//!
//! Both need `weldhr:analytics:read`. The numbers cover the employees the
//! caller's employee list shows (`X-Legal-Entity-Id` and per-entity access,
//! [`crate::entity_scope`]), and a number about records the caller may not
//! read (sick reports, leave) is left out.

use std::sync::Arc;

use axum::Router;
use axum::body::Bytes;
use axum::extract::{Query, State};
use axum::response::IntoResponse;
use axum::routing::{get, post};
use weldsuite_analytics::{OverviewParams, Served, Via};
use weldsuite_catalogs::permission_keys::{ABSENCES_READ, EMPLOYEES_READ, LEAVE_READ};
use weldsuite_hr_domain::analytics::{self as domain, HrAnalytics};
use weldsuite_kit::Data;
use weldsuite_permissions::{PermissionGate, PermissionQueries};

use crate::{Caller, HrError, HrResult, HrState};

/// The routes, relative to `/api/weldhr`.
pub(crate) fn routes<Q>(gate: &Arc<PermissionGate<Q>>) -> Router<HrState>
where
    Q: PermissionQueries + 'static,
{
    let read = domain::APP.permission();
    Router::new()
        .route(
            "/analytics/overview",
            get(overview).route_layer(gate.require([read.clone()])),
        )
        .route(
            "/analytics/metrics",
            post(metrics).route_layer(gate.require([read])),
        )
}

async fn served(caller: Caller, state: &HrState) -> Result<Served<HrAnalytics>, HrError> {
    let ctx = HrAnalytics {
        db: caller.db.clone(),
        entities: caller.scope().await?.into_condition(),
        employees: caller.can(EMPLOYEES_READ),
        absences: caller.can(ABSENCES_READ),
        leave: caller.can(LEAVE_READ),
    };
    Ok(Served {
        scope: ctx.scope(
            caller.workspace_id.clone(),
            Some(caller.user_id.clone()),
            Via::Platform,
        ),
        master: caller.master(state),
        ctx,
    })
}

async fn overview(
    State(state): State<HrState>,
    caller: Caller,
    Query(params): Query<OverviewParams>,
) -> HrResult {
    let served = served(caller, &state).await?;
    Ok(match served.overview_route(&params).await {
        Ok(overview) => Data(overview).into_response(),
        Err(error) => error.into_response(),
    })
}

async fn metrics(State(state): State<HrState>, caller: Caller, body: Bytes) -> HrResult {
    let served = served(caller, &state).await?;
    Ok(match served.metrics_route(&body).await {
        Ok(answered) => Data(answered).into_response(),
        Err(error) => error.into_response(),
    })
}
