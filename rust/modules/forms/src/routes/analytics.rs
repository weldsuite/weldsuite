//! `/api/forms-analytics`: WeldForms' Analytics overview and metrics (ADR
//! EVT-023, phase 6 of `weldsuite-documentation/plans/app-analytics.md`).
//!
//! - `GET /overview?range=&compare=`: the overview page at
//!   `/weldforms/analytics` in one answer;
//! - `POST /metrics`: values of the catalogue's metrics, for WeldInsights.
//!
//! Both need `weldforms:analytics:read` and count only the forms whose
//! responses the member may read (`weldsuite_forms_domain::analytics::scope`,
//! the rule of the response routes), with days cut in the workspace's time
//! zone.

use std::sync::Arc;

use axum::Router;
use axum::body::Bytes;
use axum::extract::Query;
use axum::response::{IntoResponse, Response};
use axum::routing::{get, post};
use jiff::Timestamp;
use weldsuite_analytics::{
    AccessScope, AnalyticsAllowances, AnalyticsError, MetricsRequest, OverviewParams, Preset,
    RangeKey, Run, Via, Window, load_analytics_plan, workspace_time_zone,
};
use weldsuite_forms_domain::analytics::{self as domain, FormsAccess, FormsAnalytics};
use weldsuite_kit::{ApiError, Data};
use weldsuite_permissions::{PermissionGate, PermissionQueries};

use super::Member;
use crate::FormsState;
use crate::common::{Fail, FormsResult, answer, forms_error};

/// `/forms-analytics`, nested at `/api` beside `/forms`.
pub fn routes<S, Q>(state: FormsState, gate: &Arc<PermissionGate<Q>>) -> Router<S>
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
/// gets the free plan's (the forms metrics are all live, so this only cuts
/// history once a history metric is added).
async fn allowances(member: &Member) -> AnalyticsAllowances {
    let free = AnalyticsAllowances {
        history_months: Some(12),
        report_builder: false,
        scheduled_reports: false,
        exports: false,
    };
    let Some(master) = member.ctx.master.as_ref() else {
        return free;
    };
    match load_analytics_plan(master, &member.ctx.workspace_id).await {
        Ok(allowances) => allowances,
        Err(error) => {
            tracing::warn!(%error, "[forms-api/forms-analytics] the plan could not be read; free plan's analytics");
            free
        }
    }
}

/// What every analytics request reads first: the metrics' context, the
/// caller's scope, the range in the workspace's zone, the plan.
struct Asked {
    ctx: FormsAnalytics,
    scope: AccessScope,
    window: Window,
    plan: AnalyticsAllowances,
}

impl Asked {
    fn run(&self) -> Run<'_, FormsAnalytics> {
        Run {
            ctx: &self.ctx,
            scope: &self.scope,
            window: &self.window,
            plan: &self.plan,
        }
    }
}

async fn ask(member: &Member, range: Option<&str>, compare: bool) -> FormsResult<Asked> {
    let range = RangeKey::parse(range).map_err(ApiError::from)?;
    let db = &member.ctx.db;
    let zone = workspace_time_zone(db).await?;
    let earliest = if range == RangeKey::Preset(Preset::AllTime) {
        domain::earliest_day(db, &zone).await?
    } else {
        None
    };
    let window = Window::resolve(range, zone, Timestamp::now(), earliest, compare);
    let grants = member.grants();
    let access = FormsAccess {
        read_responses: grants.responses_read,
        manage: grants.manage,
    };
    Ok(Asked {
        ctx: FormsAnalytics::new(db.clone()),
        scope: domain::scope(
            db,
            member.ctx.workspace_id.clone(),
            Some(member.user_id.clone()),
            Via::Platform,
            access,
        )
        .await?,
        window,
        plan: allowances(member).await,
    })
}

/// An analytics failure: a refusal the caller can fix (400, 403), else the
/// route's 500.
fn refused(error: AnalyticsError) -> Fail {
    match error {
        AnalyticsError::Database(error) => Fail::from(error),
        other => Fail::Api(ApiError::from(other)),
    }
}

fn data(value: &impl serde::Serialize) -> FormsResult<Response> {
    Ok(Data(serde_json::to_value(value)?).into_response())
}

/// `GET /api/forms-analytics/overview?range=&compare=`.
async fn overview(member: Member, Query(params): Query<OverviewParams>) -> Response {
    answer(
        async {
            let asked = ask(&member, params.range.as_deref(), params.compare()).await?;
            let overview = domain::catalogue()
                .overview(&asked.run(), &domain::LAYOUT)
                .await
                .map_err(refused)?;
            data(&overview)
        }
        .await,
    )
}

/// `POST /api/forms-analytics/metrics`: `{ range?, compare?, metrics: [{ id,
/// groupBy?, limit?, filters? }] }`.
async fn metrics(member: Member, body: Bytes) -> Response {
    answer(
        async {
            let request: MetricsRequest = weldsuite_analytics::read_body(&body)
                .map_err(|_| forms_error(400, "BAD_REQUEST", "Invalid request body"))?;
            // Refused before any database is read.
            request.check().map_err(refused)?;
            let asked = ask(&member, request.range.as_deref(), request.compare()).await?;
            let answered = domain::catalogue()
                .metrics(&asked.run(), &request)
                .await
                .map_err(refused)?;
            data(&answered)
        }
        .await,
    )
}
