//! `/api/mail-analytics`: WeldMail's Analytics overview and metrics (ADR
//! EVT-023, phase 4 of `weldsuite-documentation/plans/app-analytics.md`).
//!
//! - `GET /overview?range=&compare=`: the overview page at
//!   `/weldmail/analytics` in one answer;
//! - `POST /metrics`: values of the catalogue's metrics, for WeldInsights.
//!
//! Both need `weldmail:analytics:read` and count only the mailboxes the
//! caller may open (`weldsuite_mail_domain::analytics`), with days cut in
//! the workspace's time zone.

use std::sync::Arc;

use axum::Router;
use axum::body::Bytes;
use axum::extract::{Query, State};
use axum::response::{IntoResponse, Response};
use axum::routing::{get, post};
use jiff::Timestamp;
use weldsuite_analytics::{
    AnalyticsAllowances, AnalyticsError, MetricsRequest, OverviewParams, Preset, RangeKey, Run,
    Via, Window, load_analytics_plan, workspace_time_zone,
};
use weldsuite_kit::{ApiError, Data};
use weldsuite_mail_domain::access::MailPrincipal;
use weldsuite_mail_domain::analytics::{self as domain, MailAnalytics};
use weldsuite_permissions::{PermissionGate, PermissionQueries};

use crate::util::{MailError, MailResult, answer};
use crate::{Caller, MailState};

pub(crate) fn routes<S, Q>(state: MailState, gate: &Arc<PermissionGate<Q>>) -> Router<S>
where
    S: Clone + Send + Sync + 'static,
    Q: PermissionQueries + 'static,
{
    let read = domain::APP.permission();
    Router::new()
        .route(
            "/mail-analytics/overview",
            get(overview).route_layer(gate.require([read.clone()])),
        )
        .route(
            "/mail-analytics/metrics",
            post(metrics).route_layer(gate.require([read])),
        )
        .with_state(state)
}

/// The caller's analytics allowances; a workspace whose plan can't be read
/// gets the free plan's (the mail metrics are all live, so this only cuts
/// history once a history metric is added).
async fn allowances(caller: &Caller, state: &MailState) -> AnalyticsAllowances {
    let free = AnalyticsAllowances {
        history_months: Some(12),
        report_builder: false,
        scheduled_reports: false,
        exports: false,
    };
    let Some(master) = caller.bindings.master(state) else {
        return free;
    };
    match load_analytics_plan(&master, &caller.workspace_id).await {
        Ok(allowances) => allowances,
        Err(error) => {
            tracing::warn!(%error, "[mail-api/mail-analytics] the plan could not be read; free plan's analytics");
            free
        }
    }
}

/// What every analytics request reads first: the metrics' context, the
/// caller's scope, the range in the workspace's zone, the plan.
struct Asked {
    ctx: MailAnalytics,
    scope: weldsuite_analytics::AccessScope,
    window: Window,
    plan: AnalyticsAllowances,
}

impl Asked {
    fn run(&self) -> Run<'_, MailAnalytics> {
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
    state: &MailState,
    range: Option<&str>,
    compare: bool,
) -> MailResult<Asked> {
    let range = RangeKey::parse(range).map_err(ApiError::from)?;
    let zone = workspace_time_zone(&caller.db).await?;
    let earliest = if range == RangeKey::Preset(Preset::AllTime) {
        domain::earliest_day(&caller.db, &zone).await?
    } else {
        None
    };
    let window = Window::resolve(range, zone, Timestamp::now(), earliest, compare);
    let principal = MailPrincipal::User(caller.user_id.clone());
    Ok(Asked {
        ctx: MailAnalytics::new(caller.db.clone()),
        scope: MailAnalytics::scope(
            &caller.db,
            caller.workspace_id.clone(),
            &principal,
            Via::Platform,
        )
        .await?,
        window,
        plan: allowances(caller, state).await,
    })
}

/// An analytics failure: a refusal the caller can fix (400, 403), else the
/// route's 500.
fn refused(error: AnalyticsError) -> MailError {
    match error {
        AnalyticsError::Database(error) => MailError::Database(error),
        other => MailError::api(ApiError::from(other)),
    }
}

fn data(value: &impl serde::Serialize) -> MailResult<Response> {
    let value = serde_json::to_value(value)
        .map_err(|error| MailError::Database(sea_orm::DbErr::Json(error.to_string())))?;
    Ok(Data(value).into_response())
}

/// `GET /api/mail-analytics/overview?range=&compare=`.
async fn overview(
    caller: Caller,
    State(state): State<MailState>,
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
    answer(result, "Failed to fetch analytics overview")
}

/// `POST /api/mail-analytics/metrics`: `{ range?, compare?, metrics: [{ id,
/// groupBy?, limit?, filters? }] }`.
async fn metrics(caller: Caller, State(state): State<MailState>, body: Bytes) -> Response {
    let result = async {
        let request: MetricsRequest = weldsuite_analytics::read_body(&body)
            .map_err(|_| MailError::bad_request("Invalid request body"))?;
        // Before any query: `{}` parses (headlines and metrics are optional)
        // but asks for nothing.
        request.check().map_err(refused)?;
        let asked = ask(&caller, &state, request.range.as_deref(), request.compare()).await?;
        let answered = domain::catalogue()
            .metrics(&asked.run(), &request)
            .await
            .map_err(refused)?;
        data(&answered)
    }
    .await;
    answer(result, "Failed to fetch analytics metrics")
}
