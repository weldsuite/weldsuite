//! `/api/ads-analytics`: WeldAds' Analytics overview and metrics (ADR
//! EVT-023), counted by `weldsuite_ads_domain::analytics`.
//!
//! - `GET /overview?range=&compare=`: the page at `/weldads/analytics` in
//!   one answer;
//! - `POST /metrics`: values of the catalogue's metrics, for WeldInsights.
//!
//! Both need `weldads:analytics:read`; every number is about campaigns, so a
//! caller without `ad_campaigns:read` gets an empty page.

use std::sync::Arc;

use axum::Router;
use axum::body::Bytes;
use axum::extract::{FromRequestParts, Query};
use axum::routing::{get, post};
use http::request::Parts;
use serde_json::Value;
use weldsuite_ads_domain::analytics::{self as domain, AdsAnalytics};
use weldsuite_analytics::{OverviewParams, Served, Via};
use weldsuite_auth::AuthContext;
use weldsuite_catalogs::permission_keys::AD_CAMPAIGNS_READ;
use weldsuite_db::Tenant;
use weldsuite_kit::{ApiError, Data};
use weldsuite_permissions::{PermissionGate, PermissionQueries, Permissions};

use crate::AdsState;

pub(crate) fn routes<Q>(gate: &Arc<PermissionGate<Q>>) -> Router<AdsState>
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

/// WeldAds' numbers for the member who asks. Behind the session, tenant
/// database and permission layers; without them it is a routing mistake
/// (500).
struct Asked(Served<AdsAnalytics>);

impl FromRequestParts<AdsState> for Asked {
    type Rejection = ApiError;

    fn from_request_parts(
        parts: &mut Parts,
        state: &AdsState,
    ) -> impl Future<Output = Result<Self, Self::Rejection>> + Send {
        std::future::ready(asked(parts, state))
    }
}

fn asked(parts: &Parts, state: &AdsState) -> Result<Asked, ApiError> {
    let extensions = &parts.extensions;
    let (Some(auth), Some(tenant), Some(permissions)) = (
        extensions.get::<AuthContext>(),
        extensions.get::<Tenant>(),
        extensions.get::<Permissions>(),
    ) else {
        tracing::error!("ads: a route without the session, tenant or permission layer");
        return Err(ApiError::internal());
    };
    Ok(Asked(Served {
        ctx: AdsAnalytics {
            db: tenant.db.clone(),
            campaigns: permissions.has_any(&[AD_CAMPAIGNS_READ]),
        },
        scope: domain::scope(
            tenant.workspace_id.clone(),
            Some(auth.user_id.clone()),
            Via::Platform,
        ),
        master: state.master.clone(),
    }))
}

async fn overview(
    Asked(served): Asked,
    Query(params): Query<OverviewParams>,
) -> Result<Data<Value>, ApiError> {
    served.overview_route(&params).await.map(Data)
}

async fn metrics(Asked(served): Asked, body: Bytes) -> Result<Data<Value>, ApiError> {
    served.metrics_route(&body).await.map(Data)
}
