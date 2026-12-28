//! WeldSocial: accounts, posts, campaigns, media, approvals, team members,
//! settings and analytics under `/api`, and publishing the posts
//! ([`publishing`]).

mod accounts;
mod analytics;
mod approvals;
mod crud;
mod js;
mod objects;
mod posts;
pub mod publishing;
mod settings;
mod table;
#[rustfmt::skip]
mod tables;

use std::sync::Arc;

use axum::Router;
use axum::body::Bytes;
use axum::extract::FromRequestParts;
use axum::response::{IntoResponse, Response};
use http::HeaderMap;
use http::header::CONTENT_TYPE;
use http::request::Parts;
use serde_json::{Map, Value};
use time::OffsetDateTime;
use weldsuite_auth::AuthContext;
use weldsuite_catalogs::entity_events::EventName;
use weldsuite_db::{PgPool, Tenant};
use weldsuite_events::{EntityEventPublisher, EventContext, iso_timestamp, publish_entity_event};
use weldsuite_kit::ApiError;
use weldsuite_kit::validation::{Issues, json_body};
use weldsuite_permissions::{PermissionGate, PermissionQueries};

pub use publishing::connect::{SocialPublicState, public_router};
pub use publishing::sweep::{PublishTick, run_publish};
pub use publishing::{AppKeys, Publishing};

/// What the WeldSocial handlers share.
#[derive(Clone)]
pub struct SocialState {
    pub events: EntityEventPublisher,
    /// Publishing to the networks; `None` where no app is set up.
    pub publishing: Option<Arc<Publishing>>,
}

impl std::fmt::Debug for SocialState {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("SocialState")
            .field("events", &self.events)
            .field("publishing", &self.publishing)
            .finish()
    }
}

/// WeldSocial's routes, relative to `/api`, to merge behind the session,
/// tenant database, licence and flag layers.
pub fn router<S, Q>(state: SocialState, gate: &Arc<PermissionGate<Q>>) -> Router<S>
where
    S: Clone + Send + Sync + 'static,
    Q: PermissionQueries + 'static,
{
    Router::new()
        .nest("/social-accounts", accounts::routes(gate))
        .nest("/social-analytics", analytics::routes(gate))
        .nest("/social-approvals", approvals::routes(gate))
        .nest("/social-campaigns", objects::campaigns(gate))
        .nest("/social-media", objects::media(gate))
        .nest("/social-posts", posts::routes(gate))
        .nest("/social-settings", settings::routes(gate))
        .nest("/social-team-members", objects::team_members(gate))
        .with_state(state)
}

/// Who is asking, in which workspace.
pub(crate) struct Caller {
    pub(crate) db: PgPool,
    pub(crate) user_id: String,
    pub(crate) workspace_id: String,
    /// The workspace's Clerk org id, the key of its settings row.
    pub(crate) clerk_org_id: Option<String>,
    pub(crate) events: EventContext,
}

impl Caller {
    /// Publishes the entity event of a mutation.
    pub(crate) fn publish(
        &self,
        state: &SocialState,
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
                user_id: auth.user_id.clone(),
                workspace_id: tenant.workspace_id.clone(),
                clerk_org_id: tenant.clerk_org_id.clone(),
                events: EventContext::for_request(auth, tenant),
            })
        } else {
            tracing::error!("social: a route without the session or tenant layer");
            Err(ApiError::internal())
        };
        std::future::ready(caller)
    }
}

/// `new Date()` as Drizzle writes it.
pub(crate) fn now() -> String {
    iso_timestamp(OffsetDateTime::now_utc())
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
    tracing::error!(%error, "[social-api] {message}");
    ApiError::internal().with_message(message).into_response()
}
