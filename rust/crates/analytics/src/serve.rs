//! What an app's analytics routes answer with, and the public API, MCP and
//! WeldAgent through `weldsuite-insights-domain`: the range in the
//! workspace's time zone, the plan's allowances, then the catalogue.
//!
//! An app implements [`AppContext`] on what its metrics read with; its
//! module and the cross-app surfaces build a [`Served`] and ask it.

use async_trait::async_trait;
use jiff::Timestamp;
use jiff::civil::Date;
use jiff::tz::TimeZone;
use sea_orm::DbErr;
use serde_json::Value;
use weldsuite_db::PgPool;
use weldsuite_kit::ApiError;

use crate::catalogue::Catalogue;
use crate::error::AnalyticsError;
use crate::metric::OverviewLayout;
use crate::plan::{AnalyticsAllowances, load_analytics_plan};
use crate::range::{Preset, RangeKey, Window};
use crate::response::{
    MetricsRequest, MetricsResponse, OverviewParams, OverviewResponse, read_body,
};
use crate::run::Run;
use crate::scope::AccessScope;
use crate::zone::workspace_time_zone;

/// What an app's metrics read with, and what the app serves of them.
#[async_trait]
pub trait AppContext: Send + Sync + Sized + 'static {
    fn catalogue() -> &'static Catalogue<Self>;

    /// The app's overview page.
    fn layout() -> &'static OverviewLayout;

    /// The workspace's tenant database.
    fn db(&self) -> &PgPool;

    /// The first day in `zone` of the app's oldest record, where `all_time`
    /// starts; `None` when there are none.
    async fn earliest_day(&self, zone: &TimeZone) -> Result<Option<Date>, DbErr>;
}

/// An app's analytics for one caller.
#[derive(Debug, Clone)]
pub struct Served<Ctx> {
    pub ctx: Ctx,
    pub scope: AccessScope,
    /// The master database, for the plan; without one, the free plan's
    /// allowances.
    pub master: Option<PgPool>,
}

/// The allowances of a workspace whose plan can't be read: the free plan's.
const FREE: AnalyticsAllowances = AnalyticsAllowances {
    history_months: Some(12),
    report_builder: false,
    scheduled_reports: false,
    exports: false,
};

impl<Ctx: AppContext> Served<Ctx> {
    async fn window(&self, range: Option<&str>, compare: bool) -> Result<Window, AnalyticsError> {
        let range = RangeKey::parse(range)?;
        let zone = workspace_time_zone(self.ctx.db()).await?;
        let earliest = if range == RangeKey::Preset(Preset::AllTime) {
            self.ctx
                .earliest_day(&zone)
                .await
                .map_err(AnalyticsError::Database)?
        } else {
            None
        };
        Ok(Window::resolve(
            range,
            zone,
            Timestamp::now(),
            earliest,
            compare,
        ))
    }

    async fn plan(&self) -> AnalyticsAllowances {
        let Some(master) = &self.master else {
            return FREE;
        };
        match load_analytics_plan(master, &self.scope.workspace_id).await {
            Ok(allowances) => allowances,
            Err(error) => {
                tracing::warn!(%error, "analytics: the plan could not be read; free plan's analytics");
                FREE
            }
        }
    }

    /// The app's whole overview page.
    pub async fn overview(
        &self,
        range: Option<&str>,
        compare: bool,
    ) -> Result<OverviewResponse, AnalyticsError> {
        let window = self.window(range, compare).await?;
        let plan = self.plan().await;
        let run = Run {
            ctx: &self.ctx,
            scope: &self.scope,
            window: &window,
            plan: &plan,
        };
        Ctx::catalogue().overview(&run, Ctx::layout()).await
    }

    /// Values of the metrics `request` names.
    pub async fn metrics(
        &self,
        request: &MetricsRequest,
    ) -> Result<MetricsResponse, AnalyticsError> {
        request.check()?;
        let window = self
            .window(request.range.as_deref(), request.compare())
            .await?;
        let plan = self.plan().await;
        let run = Run {
            ctx: &self.ctx,
            scope: &self.scope,
            window: &window,
            plan: &plan,
        };
        Ctx::catalogue().metrics(&run, request).await
    }

    /// `GET …/overview`, as the route's `data`.
    pub async fn overview_route(&self, params: &OverviewParams) -> Result<Value, ApiError> {
        let overview = self
            .overview(params.range.as_deref(), params.compare())
            .await
            .map_err(AnalyticsError::into_api_error)?;
        json(&overview)
    }

    /// `POST …/metrics` with its raw body, as the route's `data`.
    pub async fn metrics_route(&self, body: &[u8]) -> Result<Value, ApiError> {
        let request: MetricsRequest =
            read_body(body).map_err(|_| ApiError::bad_request("Invalid request body"))?;
        let answered = self
            .metrics(&request)
            .await
            .map_err(AnalyticsError::into_api_error)?;
        json(&answered)
    }
}

fn json(value: &impl serde::Serialize) -> Result<Value, ApiError> {
    serde_json::to_value(value).map_err(|error| {
        tracing::error!(%error, "analytics: the answer could not be written");
        ApiError::internal()
    })
}
