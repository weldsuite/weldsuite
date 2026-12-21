//! `/api/sign-analytics`: WeldSign's Analytics overview and metrics (ADR
//! EVT-023, phase 6 of `weldsuite-documentation/plans/app-analytics.md`).
//!
//! - `GET /overview?range=&compare=`: the overview page at
//!   `/weldsign/analytics` in one answer;
//! - `POST /metrics`: values of the catalogue's metrics, for WeldInsights.
//!
//! Both need `weldsign:analytics:read`. A member without
//! `sign_envelopes:manage` counts only the envelopes they sent; with it,
//! the whole workspace (`weldsuite_sign_domain::analytics`). Days are cut in
//! the workspace's time zone.

use std::sync::Arc;

use axum::Router;
use axum::body::Bytes;
use axum::extract::{Query, State};
use axum::response::{IntoResponse, Response};
use axum::routing::{get, post};
use jiff::Timestamp;
use weldsuite_analytics::{
    AccessScope, AnalyticsAllowances, AnalyticsError, MetricsRequest, OverviewParams, Preset,
    RangeKey, Run, Via, Window, load_analytics_plan, workspace_time_zone,
};
use weldsuite_catalogs::permission_keys::SIGN_ENVELOPES_MANAGE;
use weldsuite_kit::{ApiError, Data};
use weldsuite_permissions::{PermissionGate, PermissionQueries};
use weldsuite_sign_domain::analytics::{self as domain, SignAnalytics};

use crate::{Caller, SignError, SignResult, SignState, answer};

/// `/sign-analytics`, to nest under `/api` behind the session, tenant
/// database, licence and flag layers.
pub fn router<S, Q>(state: SignState, gate: &Arc<PermissionGate<Q>>) -> Router<S>
where
    S: Clone + Send + Sync + 'static,
    Q: PermissionQueries + 'static,
{
    let read = domain::APP.permission();
    Router::new()
        .route(
            "/overview",
            get(overview).route_layer(gate.require([read.clone()])),
        )
        .route("/metrics", post(metrics).route_layer(gate.require([read])))
        .with_state(state)
}

/// The caller's analytics allowances; a workspace whose plan can't be read
/// gets the free plan's (the sign metrics are all live, so this only cuts
/// history once a history metric is added).
async fn allowances(caller: &Caller, state: &SignState) -> AnalyticsAllowances {
    let free = AnalyticsAllowances {
        history_months: Some(12),
        report_builder: false,
        scheduled_reports: false,
        exports: false,
    };
    let Some(master) = caller.master.clone().or_else(|| state.master.clone()) else {
        return free;
    };
    match load_analytics_plan(&master, &caller.workspace_id).await {
        Ok(allowances) => allowances,
        Err(error) => {
            tracing::warn!(%error, "[sign-api/sign-analytics] the plan could not be read; free plan's analytics");
            free
        }
    }
}

/// What every analytics request reads first: the metrics' context, the
/// caller's scope, the range in the workspace's zone, the plan.
struct Asked {
    ctx: SignAnalytics,
    scope: AccessScope,
    window: Window,
    plan: AnalyticsAllowances,
}

impl Asked {
    fn run(&self) -> Run<'_, SignAnalytics> {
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
    state: &SignState,
    range: Option<&str>,
    compare: bool,
) -> SignResult<Asked> {
    let range = RangeKey::parse(range).map_err(refused)?;
    let zone = workspace_time_zone(&caller.db).await?;
    let earliest = if range == RangeKey::Preset(Preset::AllTime) {
        domain::earliest_day(&caller.db, &zone).await?
    } else {
        None
    };
    let window = Window::resolve(range, zone, Timestamp::now(), earliest, compare);
    Ok(Asked {
        ctx: SignAnalytics::new(caller.db.clone()),
        scope: domain::scope(
            caller.workspace_id.clone(),
            Some(caller.user_id.clone()),
            Via::Platform,
            caller.can(SIGN_ENVELOPES_MANAGE),
        ),
        window,
        plan: allowances(caller, state).await,
    })
}

/// An analytics failure: a refusal the caller can fix (400, 403), else the
/// route's 500.
fn refused(error: AnalyticsError) -> SignError {
    match error {
        AnalyticsError::Database(error) => SignError::Database(error),
        other => SignError::Response(Box::new(ApiError::from(other).into_response())),
    }
}

fn data(value: &impl serde::Serialize) -> SignResult<Response> {
    let value = serde_json::to_value(value)
        .map_err(|error| SignError::Database(sea_orm::DbErr::Json(error.to_string())))?;
    Ok(Data(value).into_response())
}

/// `GET /api/sign-analytics/overview?range=&compare=`.
async fn overview(
    caller: Caller,
    State(state): State<SignState>,
    Query(params): Query<OverviewParams>,
) -> Response {
    let result = async {
        let asked = ask(&caller, &state, params.range.as_deref(), params.compare()).await?;
        let overview = domain::catalogue()
            .overview(&asked.run(), &domain::LAYOUT)
            .await
            .map_err(refused)?;
        data(&overview)
    }
    .await;
    answer(result)
}

/// `POST /api/sign-analytics/metrics`: `{ range?, compare?, metrics: [{ id,
/// groupBy?, limit?, filters? }] }`.
async fn metrics(caller: Caller, State(state): State<SignState>, body: Bytes) -> Response {
    let result = async {
        let request: MetricsRequest = weldsuite_analytics::read_body(&body)
            .map_err(|_| SignError::invalid("Invalid request body"))?;
        request.check().map_err(refused)?;
        let asked = ask(&caller, &state, request.range.as_deref(), request.compare()).await?;
        let answered = domain::catalogue()
            .metrics(&asked.run(), &request)
            .await
            .map_err(refused)?;
        data(&answered)
    }
    .await;
    answer(result)
}
