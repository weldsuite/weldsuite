//! WeldInsights' saved reports (ADR EVT-023, phase 9): `/api/insights`. A
//! report is a page of charts; a chart names a metric of an app's analytics
//! catalogue and how to group and draw it.
//!
//! - `GET /metrics`: the metrics of the installed apps whose analytics the
//!   caller may read;
//! - `/reports`: the workspace's reports, everyone with `read` sees them all;
//!   changing one is for whoever made it, or `dashboards:manage`;
//! - `/reports/{id}/charts`: a report's charts and where they sit.
//!
//! Nothing here computes a number: the browser asks each app's own
//! `POST <prefix>/metrics`, so a reader sees what they may see in that app.
//! Building (a new report or chart, or changing a chart) is the plan's report
//! builder; reading, renaming, arranging and deleting are on every plan.
//!
//! The rows are `analytics_reports` and `analytics_charts`, which other apps
//! keep theirs in too: every read and write here is on `app = 'weldinsights'`.

mod charts;
mod input;
mod metrics;
mod reports;

use std::sync::Arc;

use axum::Router;
use axum::body::Bytes;
use axum::extract::FromRequestParts;
use axum::response::{IntoResponse, Response};
use axum::routing::{delete, get, patch, post, put};
use http::HeaderMap;
use http::header::CONTENT_TYPE;
use http::request::Parts;
use sea_orm::DbErr;
use serde_json::{Map, Value};
use weldsuite_analytics::{
    AnalyticsAllowances, AnalyticsError, PlanFeature, load_analytics_plan, plan,
};
use weldsuite_auth::AuthContext;
use weldsuite_catalogs::entity_events::EventName;
use weldsuite_db::{PgPool, Tenant};
use weldsuite_events::{EntityEventPublisher, EventContext, publish_entity_event};
use weldsuite_kit::ApiError;
use weldsuite_kit::validation::{Issues, json_body};
use weldsuite_permissions::{PermissionGate, PermissionQueries, Permissions};

/// The `app` of every row, and of every event.
pub(crate) const APP: &str = "weldinsights";

pub(crate) const READ: &str = "weldinsights:dashboards:read";
pub(crate) const CREATE: &str = "weldinsights:dashboards:create";
pub(crate) const UPDATE: &str = "weldinsights:dashboards:update";
pub(crate) const DELETE: &str = "weldinsights:dashboards:delete";
pub(crate) const MANAGE: &str = "weldinsights:dashboards:manage";

/// What the WeldInsights handlers share.
#[derive(Clone, Debug)]
pub struct InsightsState {
    pub events: EntityEventPublisher,
    pub plans: Plans,
}

/// Where a workspace's analytics allowances come from.
#[derive(Clone, Debug)]
pub enum Plans {
    /// Its plan, in the master database.
    Master(PgPool),
    /// The same allowances for every workspace (tests).
    Fixed(AnalyticsAllowances),
}

/// The WeldInsights routes, relative to `/api/insights`, to nest behind the
/// session, tenant database, licence and flag layers. Each route carries its
/// permission from `gate`.
pub fn router<S, Q>(state: InsightsState, gate: &Arc<PermissionGate<Q>>) -> Router<S>
where
    S: Clone + Send + Sync + 'static,
    Q: PermissionQueries + 'static,
{
    let read = || gate.require([READ]);
    let create = || gate.require([CREATE]);
    let update = || gate.require([UPDATE]);
    let remove = || gate.require([DELETE]);
    Router::new()
        .route("/metrics", get(metrics::list).route_layer(read()))
        .route("/reports", get(reports::list).route_layer(read()))
        .route("/reports", post(reports::create).route_layer(create()))
        .route("/reports/{id}", get(reports::detail).route_layer(read()))
        .route("/reports/{id}", put(reports::update).route_layer(update()))
        .route(
            "/reports/{id}",
            delete(reports::remove).route_layer(remove()),
        )
        .route(
            "/reports/{id}/duplicate",
            post(reports::duplicate).route_layer(create()),
        )
        .route(
            "/reports/{id}/charts",
            post(charts::create).route_layer(update()),
        )
        .route(
            "/reports/{id}/charts/layouts",
            patch(charts::arrange).route_layer(update()),
        )
        .route(
            "/reports/{id}/charts/{chart_id}",
            put(charts::update).route_layer(update()),
        )
        .route(
            "/reports/{id}/charts/{chart_id}",
            delete(charts::remove).route_layer(update()),
        )
        .route(
            "/reports/{id}/charts/{chart_id}/duplicate",
            post(charts::duplicate).route_layer(update()),
        )
        .with_state(state)
}

/// Who is asking, in which workspace.
pub(crate) struct Caller {
    pub(crate) db: PgPool,
    pub(crate) workspace_id: String,
    pub(crate) user_id: String,
    pub(crate) permissions: Permissions,
    /// The apps the workspace's plan or licence includes; `None` is all.
    pub(crate) licensed_apps: Option<Vec<String>>,
    events: EventContext,
}

impl Caller {
    pub(crate) fn can(&self, key: &str) -> bool {
        self.permissions.has_any(&[key])
    }

    /// Whether they are among those who may change what `owner` made (on top
    /// of the route's own permission).
    pub(crate) fn may_change(&self, owner: Option<&str>) -> bool {
        may_change(&self.user_id, owner, self.can(MANAGE), self.can(UPDATE))
    }

    /// A report's `canEdit`.
    pub(crate) fn can_edit(&self, owner: Option<&str>) -> bool {
        self.can(UPDATE) && self.may_change(owner)
    }

    pub(crate) fn publish(
        &self,
        state: &InsightsState,
        event: EventName,
        entity_id: &str,
        data: &Value,
    ) {
        publish_entity_event(&state.events, &self.events, event, entity_id, data);
    }

    /// `Ok` when the workspace's plan includes building reports; else the 403
    /// `PLAN_REQUIRED`.
    pub(crate) async fn require_builder(&self, state: &InsightsState) -> Result<(), Failure> {
        let allowances = match &state.plans {
            Plans::Master(master) => load_analytics_plan(master, &self.workspace_id).await?,
            Plans::Fixed(allowances) => *allowances,
        };
        plan::require(&allowances, PlanFeature::ReportBuilder)?;
        Ok(())
    }
}

/// Behind the session, tenant database and permission layers; without them it
/// is a routing mistake (500).
impl<S: Send + Sync> FromRequestParts<S> for Caller {
    type Rejection = ApiError;

    fn from_request_parts(
        parts: &mut Parts,
        _state: &S,
    ) -> impl Future<Output = Result<Self, Self::Rejection>> + Send {
        let extensions = &parts.extensions;
        let caller = if let (Some(auth), Some(tenant), Some(permissions)) = (
            extensions.get::<AuthContext>(),
            extensions.get::<Tenant>(),
            extensions.get::<Permissions>(),
        ) {
            Ok(Self {
                db: tenant.db.clone(),
                workspace_id: tenant.workspace_id.clone(),
                user_id: auth.user_id.clone(),
                permissions: permissions.clone(),
                licensed_apps: tenant.licensed_apps().map(<[String]>::to_vec),
                events: EventContext::for_request(auth, tenant),
            })
        } else {
            tracing::error!("insights: a route without the session, tenant or permission layer");
            Err(ApiError::internal())
        };
        std::future::ready(caller)
    }
}

/// Who may change what `owner` made: its maker and whoever manages reports;
/// one without a maker, anyone who may update.
fn may_change(user: &str, owner: Option<&str>, manages: bool, updates: bool) -> bool {
    match owner.filter(|owner| !owner.is_empty()) {
        Some(owner) => manages || owner == user,
        None => manages || updates,
    }
}

/// Why a request gets no answer of its own.
pub(crate) enum Failure {
    Answer(Box<Response>),
    Database(DbErr),
}

impl From<DbErr> for Failure {
    fn from(error: DbErr) -> Self {
        Self::Database(error)
    }
}

impl From<ApiError> for Failure {
    fn from(error: ApiError) -> Self {
        Self::Answer(Box::new(error.into_response()))
    }
}

impl From<AnalyticsError> for Failure {
    fn from(error: AnalyticsError) -> Self {
        error.into_api_error().into()
    }
}

impl From<Box<Response>> for Failure {
    fn from(response: Box<Response>) -> Self {
        Self::Answer(response)
    }
}

pub(crate) type Reply = Result<Response, Failure>;

/// The reply; a database failure is logged and answered with a 500 carrying
/// the route's message.
pub(crate) fn reply(result: Reply, message: &str) -> Response {
    match result {
        Ok(response) => response,
        Err(Failure::Answer(response)) => *response,
        Err(Failure::Database(error)) => {
            tracing::error!(%error, "[insights-api] {message}");
            ApiError::internal().with_message(message).into_response()
        }
    }
}

/// The body read by `read`, or the 400 (bad JSON, or the schema's issues).
pub(crate) fn validate<T>(
    headers: &HeaderMap,
    body: &Bytes,
    read: impl FnOnce(&mut Issues, &Map<String, Value>) -> T,
) -> Result<T, Box<Response>> {
    let content_type = headers
        .get(CONTENT_TYPE)
        .and_then(|value| value.to_str().ok());
    let body = json_body(content_type, body).map_err(|bad| Box::new(bad.into_response()))?;
    let mut issues = Issues::default();
    let value = issues.object(&body).map(|fields| read(&mut issues, fields));
    issues
        .finish()
        .map_err(|invalid| Box::new(invalid.into_response()))?;
    value.ok_or_else(|| Box::new(ApiError::internal().into_response()))
}

/// A row read through its entity that serde could not turn into JSON, as the
/// statement's error.
#[allow(clippy::needless_pass_by_value, reason = "a `map_err` callback")]
pub(crate) fn json_error(error: serde_json::Error) -> DbErr {
    DbErr::Json(error.to_string())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_report_is_changed_by_its_maker_or_a_manager() {
        let maker = Some("user_maker");
        assert!(may_change("user_maker", maker, false, true));
        assert!(may_change("user_other", maker, true, false));
        assert!(!may_change("user_other", maker, false, true));
        // Without a maker, whoever may update.
        assert!(may_change("user_other", None, false, true));
        assert!(may_change("user_other", Some(""), false, true));
        assert!(!may_change("user_other", None, false, false));
    }
}
