//! `/api/commerce-analytics`: WeldCommerce's Analytics overview and metrics
//! (ADR EVT-023), counted by `weldsuite_commerce_domain::analytics`.
//!
//! - `GET /overview?range=&compare=`: the page at `/weldcommerce/analytics`
//!   in one answer;
//! - `POST /metrics`: values of the catalogue's metrics, for WeldInsights.
//!
//! Both need `weldcommerce:analytics:read`; every number is about orders, so
//! a caller without `orders:read` gets an empty page.

use std::sync::Arc;

use axum::Router;
use axum::body::Bytes;
use axum::extract::Query;
use axum::routing::{get, post};
use serde_json::Value;
use weldsuite_analytics::{OverviewParams, Served, Via};
use weldsuite_catalogs::permission_keys::ORDERS_READ;
use weldsuite_commerce_domain::analytics::{self as domain, CommerceAnalytics};
use weldsuite_kit::{ApiError, Data};
use weldsuite_permissions::{PermissionGate, PermissionQueries};

use crate::{Caller, CommerceState};

pub(crate) fn routes<Q>(gate: &Arc<PermissionGate<Q>>) -> Router<CommerceState>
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

fn served(caller: Caller) -> Served<CommerceAnalytics> {
    let orders = caller.permissions.has_any(&[ORDERS_READ]);
    Served {
        ctx: CommerceAnalytics {
            db: caller.db,
            orders,
        },
        scope: domain::scope(caller.workspace_id, Some(caller.user_id), Via::Platform),
        master: caller.registry,
    }
}

async fn overview(
    caller: Caller,
    Query(params): Query<OverviewParams>,
) -> Result<Data<Value>, ApiError> {
    served(caller).overview_route(&params).await.map(Data)
}

async fn metrics(caller: Caller, body: Bytes) -> Result<Data<Value>, ApiError> {
    served(caller).metrics_route(&body).await.map(Data)
}
