//! WeldAds: the workspace's ad platform connections (`/api/ad-connections`,
//! listed and disconnected), the ad accounts they hold or people added by hand
//! (`/api/ad-accounts`) and the campaigns on them (`/api/ad-campaigns`), created
//! and edited in WeldSuite, with an analytics overview (`/api/ads-analytics`).

mod accounts;
mod analytics;
mod campaigns;
mod connections;
mod orm_bridge;

use std::sync::Arc;

use axum::Router;
use axum::body::Bytes;
use axum::extract::FromRequestParts;
use axum::response::{IntoResponse, Response};
use axum::routing::{delete, get, patch, post};
use http::HeaderMap;
use http::header::CONTENT_TYPE;
use http::request::Parts;
use sea_orm::DbErr;
use serde_json::{Map, Value};
use weldsuite_auth::AuthContext;
use weldsuite_catalogs::entity_events::EventName;
use weldsuite_catalogs::permission_keys::{
    AD_ACCOUNTS_READ, AD_ACCOUNTS_UPDATE, AD_CAMPAIGNS_CREATE, AD_CAMPAIGNS_READ,
    AD_CAMPAIGNS_UPDATE,
};
use weldsuite_db::{PgPool, Tenant};
use weldsuite_events::{EntityEventPublisher, EventContext, publish_entity_event};
use weldsuite_kit::ApiError;
use weldsuite_kit::validation::{Issues, json_body};
use weldsuite_permissions::{PermissionGate, PermissionQueries};

/// What the WeldAds handlers share.
#[derive(Clone, Debug)]
pub struct AdsState {
    pub events: EntityEventPublisher,
    /// The master database, for the plan's analytics allowances; without
    /// one, the free plan's.
    pub master: Option<PgPool>,
}

/// The WeldAds routes, relative to `/api`, to merge behind the session,
/// tenant database, licence and flag layers. Each route carries its
/// permission from `gate`.
pub fn router<S, Q>(state: AdsState, gate: &Arc<PermissionGate<Q>>) -> Router<S>
where
    S: Clone + Send + Sync + 'static,
    Q: PermissionQueries + 'static,
{
    let accounts_read = || gate.require([AD_ACCOUNTS_READ]);
    let accounts_update = || gate.require([AD_ACCOUNTS_UPDATE]);
    let campaigns_read = || gate.require([AD_CAMPAIGNS_READ]);
    Router::new()
        .nest("/ads-analytics", analytics::routes(gate))
        .route(
            "/ad-accounts",
            get(accounts::list).route_layer(accounts_read()),
        )
        .route(
            "/ad-accounts",
            post(accounts::create).route_layer(accounts_update()),
        )
        .route(
            "/ad-accounts/{id}",
            patch(accounts::update).route_layer(accounts_update()),
        )
        .route(
            "/ad-accounts/{id}",
            delete(accounts::remove).route_layer(accounts_update()),
        )
        .route(
            "/ad-campaigns",
            get(campaigns::list).route_layer(campaigns_read()),
        )
        .route(
            "/ad-campaigns",
            post(campaigns::create).route_layer(gate.require([AD_CAMPAIGNS_CREATE])),
        )
        .route(
            "/ad-campaigns/{id}",
            get(campaigns::detail).route_layer(campaigns_read()),
        )
        .route(
            "/ad-campaigns/{id}",
            patch(campaigns::update).route_layer(gate.require([AD_CAMPAIGNS_UPDATE])),
        )
        .route(
            "/ad-connections",
            get(connections::list).route_layer(accounts_read()),
        )
        .route(
            "/ad-connections/{id}",
            delete(connections::remove).route_layer(accounts_update()),
        )
        .with_state(state)
}

/// Who is asking, in which workspace.
pub(crate) struct Caller {
    pub(crate) db: PgPool,
    pub(crate) events: EventContext,
}

impl Caller {
    /// `publishEntityEvent({ c, entityType, action, entityId, data })`.
    pub(crate) fn publish(
        &self,
        state: &AdsState,
        event: EventName,
        entity_id: &str,
        data: &Value,
    ) {
        publish_entity_event(&state.events, &self.events, event, entity_id, data);
    }
}

/// Behind the session and tenant database layers; without them it is a
/// routing mistake (500).
impl<S: Send + Sync> FromRequestParts<S> for Caller {
    type Rejection = ApiError;

    fn from_request_parts(
        parts: &mut Parts,
        _state: &S,
    ) -> impl Future<Output = Result<Self, Self::Rejection>> + Send {
        let extensions = &parts.extensions;
        let caller = if let (Some(auth), Some(tenant)) =
            (extensions.get::<AuthContext>(), extensions.get::<Tenant>())
        {
            Ok(Self {
                db: tenant.db.clone(),
                events: EventContext::for_request(auth, tenant),
            })
        } else {
            tracing::error!("ads: a route without the session or tenant layer");
            Err(ApiError::internal())
        };
        std::future::ready(caller)
    }
}

/// `zValidator('json', schema)`: the body read by `read`, or the 400 (bad
/// JSON, or the schema's issues).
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

/// A 500 carrying the route's message, after logging what went wrong.
pub(crate) fn internal(error: &dyn std::fmt::Display, message: &str) -> Response {
    tracing::error!(%error, "[ads-api] {message}");
    ApiError::internal().with_message(message).into_response()
}

/// `c.req.query(name)`: the first value of a parameter.
pub(crate) fn query_param(query: &Map<String, Value>, name: &str) -> Option<String> {
    match query.get(name)? {
        Value::Array(values) => values.first().and_then(Value::as_str).map(str::to_owned),
        value => value.as_str().map(str::to_owned),
    }
}

/// A row read through its entity that serde could not turn into JSON (the
/// entity serializes as Drizzle returned the row), as the statement's error.
#[allow(clippy::needless_pass_by_value, reason = "a `map_err` callback")]
pub(crate) fn json_error(error: serde_json::Error) -> DbErr {
    DbErr::Json(error.to_string())
}
