//! `/api/stash-analytics`: WeldStash's Analytics overview and metrics (ADR
//! EVT-023, phase 5 of `weldsuite-documentation/plans/app-analytics.md`).
//!
//! - `GET /overview?range=&compare=`: the overview page at
//!   `/weldstash/analytics` in one answer;
//! - `POST /metrics`: values of the catalogue's metrics, for WeldInsights.
//!
//! Both need `weldstash:analytics:read`. No WeldStash list filters records
//! per person, so the numbers cover every record
//! (`weldsuite_stash_domain::analytics`), with days cut in the workspace's
//! time zone.

use std::sync::Arc;

use axum::Router;
use axum::body::Bytes;
use axum::extract::{FromRequestParts, Query};
use axum::response::{IntoResponse, Response};
use axum::routing::{get, post};
use http::request::Parts;
use jiff::Timestamp;
use weldsuite_analytics::{
    AccessScope, AnalyticsAllowances, AnalyticsError, MetricsRequest, OverviewParams, Preset,
    RangeKey, Run, Via, Window, load_analytics_plan, workspace_time_zone,
};
use weldsuite_db::{PgPool, Tenant};
use weldsuite_kit::{ApiError, Data};
use weldsuite_permissions::{PermissionGate, PermissionQueries};
use weldsuite_stash_domain::analytics::{self as domain, StashAnalytics};

use crate::replenishment::Services;
use crate::{Caller, Refusal, StashState};

pub(crate) fn routes<Q>(gate: &Arc<PermissionGate<Q>>) -> Router<StashState>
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

/// What the request carries beyond [`Caller`]: the workspace (`ws_…`) and
/// the master database, where the server wires it, for the plan.
struct Workspace {
    id: String,
    master: Option<PgPool>,
}

impl<S: Send + Sync> FromRequestParts<S> for Workspace {
    type Rejection = ApiError;

    fn from_request_parts(
        parts: &mut Parts,
        _state: &S,
    ) -> impl Future<Output = Result<Self, Self::Rejection>> + Send {
        let workspace = parts
            .extensions
            .get::<Tenant>()
            .map(|tenant| Self {
                id: tenant.workspace_id.clone(),
                master: parts
                    .extensions
                    .get::<Services>()
                    .and_then(|services| services.master.clone()),
            })
            .ok_or_else(ApiError::internal);
        std::future::ready(workspace)
    }
}

/// The caller's analytics allowances; a workspace whose plan can't be read
/// gets the free plan's (the stash metrics are all live, so this only cuts
/// history once a history metric is added).
async fn allowances(workspace: &Workspace) -> AnalyticsAllowances {
    let free = AnalyticsAllowances {
        history_months: Some(12),
        report_builder: false,
        scheduled_reports: false,
        exports: false,
    };
    let Some(master) = &workspace.master else {
        return free;
    };
    match load_analytics_plan(master, &workspace.id).await {
        Ok(allowances) => allowances,
        Err(error) => {
            tracing::warn!(%error, "[stash-api/stash-analytics] the plan could not be read; free plan's analytics");
            free
        }
    }
}

/// What every analytics request reads first: the metrics' context, the
/// caller's scope, the range in the workspace's zone, the plan.
struct Asked {
    ctx: StashAnalytics,
    scope: AccessScope,
    window: Window,
    plan: AnalyticsAllowances,
}

impl Asked {
    fn run(&self) -> Run<'_, StashAnalytics> {
        Run {
            ctx: &self.ctx,
            scope: &self.scope,
            window: &self.window,
            plan: &self.plan,
        }
    }
}

async fn ask(
    caller: &Caller,
    workspace: &Workspace,
    range: Option<&str>,
    compare: bool,
) -> Result<Asked, Refusal> {
    let range = RangeKey::parse(range).map_err(ApiError::from)?;
    let zone = workspace_time_zone(&caller.db).await?;
    let earliest = if range == RangeKey::Preset(Preset::AllTime) {
        domain::earliest_day(&caller.db, &zone).await?
    } else {
        None
    };
    let window = Window::resolve(range, zone, Timestamp::now(), earliest, compare);
    Ok(Asked {
        ctx: StashAnalytics::new(caller.db.clone()),
        scope: domain::scope(
            workspace.id.clone(),
            Some(caller.user_id.clone()),
            Via::Platform,
        ),
        window,
        plan: allowances(workspace).await,
    })
}

/// An analytics failure: a refusal the caller can fix (400, 403), else the
/// route's 500.
fn refused(error: AnalyticsError) -> Refusal {
    match error {
        AnalyticsError::Database(error) => Refusal::Database(error),
        other => ApiError::from(other).into(),
    }
}

fn data(value: &impl serde::Serialize) -> Result<Response, Refusal> {
    let value = serde_json::to_value(value)
        .map_err(|error| Refusal::Database(sea_orm::DbErr::Json(error.to_string())))?;
    Ok(Data(value).into_response())
}

/// `GET /api/stash-analytics/overview?range=&compare=`.
async fn overview(
    caller: Caller,
    workspace: Workspace,
    Query(params): Query<OverviewParams>,
) -> Response {
    let result = async {
        let asked = ask(
            &caller,
            &workspace,
            params.range.as_deref(),
            params.compare(),
        )
        .await?;
        let overview = domain::catalogue()
            .overview(&asked.run(), &domain::LAYOUT)
            .await
            .map_err(refused)?;
        data(&overview)
    }
    .await;
    result.unwrap_or_else(|refusal| refusal.respond("Failed to fetch analytics overview"))
}

/// `POST /api/stash-analytics/metrics`: `{ range?, compare?, metrics: [{ id,
/// groupBy?, limit?, filters? }] }`.
async fn metrics(caller: Caller, workspace: Workspace, body: Bytes) -> Response {
    let result = async {
        let request: MetricsRequest = weldsuite_analytics::read_body(&body)
            .map_err(|_| Refusal::bad_request("Invalid request body"))?;
        request.check().map_err(refused)?;
        let asked = ask(
            &caller,
            &workspace,
            request.range.as_deref(),
            request.compare(),
        )
        .await?;
        let answered = domain::catalogue()
            .metrics(&asked.run(), &request)
            .await
            .map_err(refused)?;
        data(&answered)
    }
    .await;
    result.unwrap_or_else(|refusal| refusal.respond("Failed to fetch analytics metrics"))
}
