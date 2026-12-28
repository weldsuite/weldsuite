//! WeldVPN: `/api/vpn`.
//!
//! People reach their office network from elsewhere. An **office** is an
//! address range behind one or more **gateways**, computers inside the office
//! that pass traffic on. A **device** is a person's own computer or phone.
//! Traffic goes from the device to the gateway, encrypted, not through
//! WeldSuite.
//!
//! **Who reaches what.** Nobody, until someone with `vpn:manage` adds them to
//! an office. No role opens an office by itself, and a person who leaves the
//! workspace is taken off the network with their devices.
//!
//! **Where it lives.** All of it is on the VPN's control server
//! (`weldsuite_vpn_control`), in an account per workspace. WeldSuite keeps no
//! copy, so there are no tables, and what a screen shows is what is enforced.
//!
//! **How a device joins** ([`enrolment`]). The WeldVPN program shows a code
//! and opens the platform, where its owner confirms it. Only then does it get
//! a key, for itself and good for one use.

mod enrolment;
mod mine;
mod offices;
mod shapes;

use std::sync::Arc;

use axum::Router;
use axum::body::Bytes;
use axum::extract::FromRequestParts;
use axum::response::{IntoResponse, Response};
use axum::routing::{delete, get, patch, post};
use http::HeaderMap;
use http::header::CONTENT_TYPE;
use http::request::Parts;
use serde_json::{Map, Value};
use weldsuite_auth::AuthContext;
use weldsuite_catalogs::entity_events::EventName;
use weldsuite_catalogs::permission_keys::{VPN_CONNECT, VPN_MANAGE, VPN_READ};
use weldsuite_db::{PgPool, Tenant};
use weldsuite_events::{EntityEventPublisher, EventContext, publish_entity_event};
use weldsuite_kit::ApiError;
use weldsuite_kit::validation::{Issues, json_body};
use weldsuite_permissions::{PermissionGate, PermissionQueries};
use weldsuite_ports::{DynCache, PortError};
use weldsuite_vpn_control::{VpnControl, VpnError, Workspace};

/// What the handlers share.
#[derive(Clone)]
pub struct VpnState {
    pub events: EntityEventPublisher,
    pub control: VpnControl,
    /// Devices waiting for their owner to confirm them.
    pub cache: Arc<dyn DynCache>,
    /// The platform, where a device is confirmed (`PUBLIC_APP_URL`).
    pub app_url: String,
}

impl std::fmt::Debug for VpnState {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("VpnState")
            .field("control", &self.control)
            .field("app_url", &self.app_url)
            .finish_non_exhaustive()
    }
}

/// `/api/vpn`, to nest under `/api` behind the session, tenant database,
/// licence and flag layers. Each route carries its permission.
pub fn router<S, Q>(state: VpnState, gate: &Arc<PermissionGate<Q>>) -> Router<S>
where
    S: Clone + Send + Sync + 'static,
    Q: PermissionQueries + 'static,
{
    let read = || gate.require([VPN_READ]);
    let connect = || gate.require([VPN_CONNECT]);
    let manage = || gate.require([VPN_MANAGE]);
    Router::new()
        .route("/mine", get(mine::overview).route_layer(read()))
        .route(
            "/mine/devices/{id}",
            delete(mine::remove_device).route_layer(connect()),
        )
        .route(
            "/enrolments/{code}",
            get(enrolment::waiting).route_layer(connect()),
        )
        .route(
            "/enrolments/{code}/approve",
            post(enrolment::approve).route_layer(connect()),
        )
        .route("/offices", get(offices::list).route_layer(manage()))
        .route("/offices", post(offices::create).route_layer(manage()))
        .route(
            "/offices/{id}",
            patch(offices::update).route_layer(manage()),
        )
        .route(
            "/offices/{id}",
            delete(offices::remove).route_layer(manage()),
        )
        .route(
            "/offices/{id}/gateways",
            post(enrolment::approve_gateway).route_layer(manage()),
        )
        .route("/devices", get(offices::devices).route_layer(manage()))
        .route(
            "/devices/{id}",
            delete(offices::remove_device).route_layer(manage()),
        )
        .with_state(state)
}

/// The routes served before authentication, to nest at `/api/vpn`: a device
/// asking to join, and the keys the control server checks WeldSuite's tokens
/// with.
pub fn public_router<S>(state: VpnState) -> Router<S>
where
    S: Clone + Send + Sync + 'static,
{
    Router::new()
        .route("/enrol/device", post(enrolment::ask))
        .route("/enrol/token", post(enrolment::poll))
        .route("/jwks.json", get(enrolment::jwks))
        .with_state(state)
}

/// Who is asking, and in which workspace.
pub(crate) struct Caller {
    pub(crate) db: PgPool,
    pub(crate) user_id: String,
    pub(crate) workspace_id: String,
    events: EventContext,
}

impl Caller {
    pub(crate) fn publish(&self, state: &VpnState, event: EventName, id: &str, data: &Value) {
        publish_entity_event(&state.events, &self.events, event, id, data);
    }

    /// The workspace's account on the control server.
    pub(crate) fn vpn<'a>(&'a self, state: &'a VpnState) -> Workspace<'a> {
        state.control.workspace(&self.workspace_id)
    }
}

/// Behind the session and tenant database layers; without them it is a
/// routing mistake (500). A workspace API key has no devices, so it is a 401.
impl<S: Send + Sync> FromRequestParts<S> for Caller {
    type Rejection = ApiError;

    fn from_request_parts(
        parts: &mut Parts,
        _state: &S,
    ) -> impl Future<Output = Result<Self, Self::Rejection>> + Send {
        let auth = parts.extensions.get::<AuthContext>();
        let tenant = parts.extensions.get::<Tenant>();
        let caller = match (auth, tenant) {
            (Some(auth), Some(_)) if auth.user_id.is_empty() => Err(ApiError::unauthorized()),
            (Some(auth), Some(tenant)) => Ok(Self {
                db: tenant.db.clone(),
                user_id: auth.user_id.clone(),
                workspace_id: tenant.workspace_id.clone(),
                events: EventContext::for_request(auth, tenant),
            }),
            _ => {
                tracing::error!("vpn: a route without the session or tenant layer");
                Err(ApiError::internal())
            }
        };
        std::future::ready(caller)
    }
}

/// Why a handler stopped.
#[derive(Debug)]
pub(crate) enum Refusal {
    Response(Box<Response>),
    Database(sea_orm::DbErr),
    Control(VpnError),
    Cache(PortError),
}

impl From<ApiError> for Refusal {
    fn from(error: ApiError) -> Self {
        Self::Response(Box::new(error.into_response()))
    }
}

impl From<sea_orm::DbErr> for Refusal {
    fn from(error: sea_orm::DbErr) -> Self {
        Self::Database(error)
    }
}

impl From<VpnError> for Refusal {
    fn from(error: VpnError) -> Self {
        Self::Control(error)
    }
}

impl From<PortError> for Refusal {
    fn from(error: PortError) -> Self {
        Self::Cache(error)
    }
}

impl IntoResponse for Refusal {
    fn into_response(self) -> Response {
        match self {
            Self::Response(response) => *response,
            Self::Database(error) => {
                tracing::error!(%error, "vpn: a query failed");
                ApiError::internal().into_response()
            }
            Self::Control(VpnError::NotFound) => {
                ApiError::not_found("Office", None).into_response()
            }
            Self::Control(error) => {
                tracing::error!(%error, "vpn: the control server failed");
                ApiError::unavailable("WeldVPN can't be reached right now").into_response()
            }
            Self::Cache(error) => {
                tracing::error!(%error, "vpn: the cache failed");
                ApiError::internal().into_response()
            }
        }
    }
}

pub(crate) type Outcome = Result<Response, Refusal>;

/// The body read by `read`, or the 400.
pub(crate) fn validate<T>(
    headers: &HeaderMap,
    body: &Bytes,
    read: impl FnOnce(&mut Issues, &Map<String, Value>) -> Option<T>,
) -> Result<T, Refusal> {
    let refuse = |response: Response| Refusal::Response(Box::new(response));
    let content_type = headers
        .get(CONTENT_TYPE)
        .and_then(|value| value.to_str().ok());
    let body = json_body(content_type, body).map_err(|bad| refuse(bad.into_response()))?;
    let mut issues = Issues::default();
    let value = issues
        .object(&body)
        .and_then(|fields| read(&mut issues, fields));
    issues
        .finish()
        .map_err(|invalid| refuse(invalid.into_response()))?;
    value.ok_or_else(|| ApiError::internal().into())
}
