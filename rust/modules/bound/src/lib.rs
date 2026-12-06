//! WeldBound: email marketing to people who opted in (ADR BOUND-001). No
//! cold outreach: that is WeldReach.
//!
//! Two routers:
//!
//! - [`router`]: `/api/bound/*` behind the session, tenant database and
//!   permission layers: settings and topics, contacts and their consent,
//!   imports, suppressions, templates and the renderer, campaigns, sending
//!   (checks, test, schedule, pause, resume, cancel), the sender domains on
//!   the `marketing` pool and the publishable keys.
//! - [`public_router`]: `/public/bound/*` without a session, served on the
//!   link domain (`BOUND_LINK_DOMAIN`) through the bound portal: tracking
//!   (click, open), one-click unsubscribe, the web view, the portal's pages
//!   (unsubscribe, preferences, confirm) and the signup endpoint behind a
//!   publishable key. A signed token or the key is the credential.
//!
//! The document, renderer, tokens, consent rules and the send pipeline are
//! `weldsuite-bound-domain`'s, which the binary's crons and consumers, the
//! public API and the MCP server share.
//!
//! One file per object: [`overview`], [`settings`] (settings and topics),
//! [`contacts`], [`imports`], [`suppressions`], [`templates`] (templates,
//! starters, render, assets), [`campaigns`], [`sending`] (checks, test,
//! schedule and the rest, `/sending`, audience count), [`domains`], [`keys`]
//! and [`public`].

// JavaScript numbers are mirrored on purpose (casts), and handlers answer a
// `Response` as their refusal.
#![allow(
    clippy::too_many_lines,
    clippy::cast_possible_truncation,
    clippy::cast_possible_wrap,
    clippy::cast_precision_loss,
    clippy::cast_sign_loss,
    clippy::option_option,
    clippy::result_large_err
)]
#![cfg_attr(test, allow(clippy::assert_is_empty))]

mod campaigns;
mod contacts;
mod domains;
mod imports;
mod keys;
mod overview;
mod public;
mod sending;
mod settings;
mod suppressions;
mod templates;

use std::sync::Arc;

use axum::Router;
use axum::body::Bytes;
use axum::extract::FromRequestParts;
use axum::response::{IntoResponse, Response};
use http::HeaderMap;
use http::header::CONTENT_TYPE;
use http::request::Parts;
use serde_json::{Map, Value};
use weldsuite_auth::AuthContext;
use weldsuite_catalogs::entity_events::EventName;
use weldsuite_db::{PgPool, Tenant, Workspaces};
use weldsuite_events::{EntityEventPublisher, EventContext, publish_entity_event};
use weldsuite_kit::ApiError;
use weldsuite_kit::validation::{Issues, json_body};
use weldsuite_permissions::{PermissionGate, PermissionQueries, Permissions};
use weldsuite_pipeline::Flags;
use weldsuite_ports::{DynCache, FileStores};

pub use weldsuite_bound_domain;
pub use weldsuite_bound_domain::config::BoundConfig;

/// What the WeldBound handlers share.
#[derive(Clone)]
pub struct BoundState {
    pub events: EntityEventPublisher,
    /// The master database: sending policies, publishable keys, the due
    /// index, the MTA's domain registry. A request's `MasterDb` wins.
    pub master: Option<PgPool>,
    /// Every workspace's tenant database: the public routes find the
    /// workspace from the token or the key.
    pub workspaces: Option<Arc<Workspaces>>,
    /// The public bucket (template images). A request's [`FileStores`] win.
    pub files: Option<FileStores>,
    /// Rate limits on the public routes.
    pub cache: Option<Arc<dyn DynCache>>,
    /// Which proxies' `X-Forwarded-For` to believe on the public routes.
    pub trusted_proxies: usize,
    /// The link domain, its key and the `marketing` pool's transport.
    pub env: BoundConfig,
}

impl std::fmt::Debug for BoundState {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("BoundState")
            .field("master", &self.master.is_some())
            .field("workspaces", &self.workspaces.is_some())
            .field("env", &self.env)
            .finish_non_exhaustive()
    }
}

/// `/api/bound`, to nest under `/api` behind the session, tenant database,
/// licence and flag layers. Each route carries its permission.
pub fn router<S, Q>(state: BoundState, gate: &Arc<PermissionGate<Q>>) -> Router<S>
where
    S: Clone + Send + Sync + 'static,
    Q: PermissionQueries + 'static,
{
    Router::new()
        .merge(overview::routes(gate))
        .merge(settings::routes(gate))
        .merge(contacts::routes(gate))
        .merge(imports::routes(gate))
        .merge(suppressions::routes(gate))
        .merge(templates::routes(gate))
        .merge(campaigns::routes(gate))
        .merge(sending::routes(gate))
        .merge(domains::routes(gate))
        .merge(keys::routes(gate))
        .with_state(state)
}

/// `/public/bound/*` at its full paths, served ahead of the session: a
/// signed token or a publishable key is the credential.
pub fn public_router<S>(state: BoundState) -> Router<S>
where
    S: Clone + Send + Sync + 'static,
{
    Router::new()
        .nest("/public/bound", public::routes())
        .with_state(state)
}

/// Who is asking, in which workspace. Each route's permission gate has
/// already checked what they may do.
pub(crate) struct Caller {
    pub(crate) db: PgPool,
    pub(crate) user_id: String,
    pub(crate) events: EventContext,
    /// The workspace is read-only.
    pub(crate) read_only: bool,
    /// `workspaces.id`: tokens, the due index and the sending policy use it.
    pub(crate) workspace_id: String,
    flags: Option<Flags>,
    files: Option<FileStores>,
    master: Option<PgPool>,
}

impl Caller {
    /// The master database: the request's, else the state's.
    pub(crate) fn master(&self, state: &BoundState) -> Option<PgPool> {
        self.master.clone().or_else(|| state.master.clone())
    }

    /// The buckets: the request's, else the state's.
    pub(crate) fn files(&self, state: &BoundState) -> Option<FileStores> {
        self.files.clone().or_else(|| state.files.clone())
    }

    /// The `weldbound-sending` kill switch (on when there are no flags).
    pub(crate) async fn sending_enabled(&self) -> bool {
        match &self.flags {
            Some(flags) => {
                flags
                    .is_on(weldsuite_catalogs::flags::WELDBOUND_SENDING)
                    .await
            }
            None => true,
        }
    }

    /// Refuse a change in a read-only workspace.
    pub(crate) fn writable(&self) -> Result<(), Refusal> {
        if self.read_only {
            return Err(ApiError::forbidden()
                .with_message("This workspace is read-only")
                .into());
        }
        Ok(())
    }

    /// `publishEntityEvent({ c, entityType, action, entityId, data })`.
    pub(crate) fn publish(&self, state: &BoundState, event: EventName, id: &str, data: &Value) {
        publish_entity_event(&state.events, &self.events, event, id, data);
    }

    /// The same, with `changes`.
    pub(crate) fn publish_changes(
        &self,
        state: &BoundState,
        event: EventName,
        id: &str,
        data: &Value,
        changes: Map<String, Value>,
    ) {
        let entity =
            weldsuite_events::EntityEvent::new(event, id, data.clone()).with_changes(changes);
        state.events.publish(&self.events, entity);
    }
}

/// Behind the session, tenant database and permission layers; without them
/// it is a routing mistake (500).
impl<S: Send + Sync> FromRequestParts<S> for Caller {
    type Rejection = ApiError;

    fn from_request_parts(
        parts: &mut Parts,
        _state: &S,
    ) -> impl Future<Output = Result<Self, Self::Rejection>> + Send {
        let auth = parts.extensions.get::<AuthContext>();
        let tenant = parts.extensions.get::<Tenant>();
        let permissions = parts.extensions.get::<Permissions>();
        let caller = if let (Some(auth), Some(tenant), Some(_)) = (auth, tenant, permissions) {
            Ok(Self {
                db: tenant.db.clone(),
                user_id: auth.user_id.clone(),
                events: EventContext::for_request(auth, tenant),
                read_only: tenant.read_only_reason().is_some(),
                workspace_id: tenant.workspace_id.clone(),
                flags: parts.extensions.get::<Flags>().cloned(),
                files: parts.extensions.get::<FileStores>().cloned(),
                master: parts
                    .extensions
                    .get::<weldsuite_db::MasterDb>()
                    .map(|master| master.0.clone()),
            })
        } else {
            tracing::error!("bound: a route without the session, tenant or permission layer");
            Err(ApiError::internal())
        };
        std::future::ready(caller)
    }
}

/// A route's answer off the happy path: a response the route writes itself
/// (400, 403, 404, 409, 422), or an unexpected error (500).
#[derive(Debug)]
pub(crate) enum Refusal {
    Response(Box<Response>),
    Database(sea_orm::DbErr),
}

impl From<sea_orm::DbErr> for Refusal {
    fn from(error: sea_orm::DbErr) -> Self {
        Self::Database(error)
    }
}

impl From<sqlx::Error> for Refusal {
    fn from(error: sqlx::Error) -> Self {
        Self::Database(weldsuite_db::orm_error(error))
    }
}

impl From<ApiError> for Refusal {
    fn from(error: ApiError) -> Self {
        Self::Response(Box::new(error.into_response()))
    }
}

impl Refusal {
    pub(crate) fn not_found(resource: &str, id: &str) -> Self {
        ApiError::not_found(resource, Some(id)).into()
    }

    pub(crate) fn respond(self) -> Response {
        match self {
            Self::Response(response) => *response,
            Self::Database(error) => {
                tracing::error!(%error, "[bound-api] a query failed");
                ApiError::internal().into_response()
            }
        }
    }
}

/// The handler's result as a response.
pub(crate) fn answer(result: Result<Response, Refusal>) -> Response {
    result.unwrap_or_else(Refusal::respond)
}

/// A JSON body read by `read`, or the 400 (bad JSON, or the issues).
pub(crate) fn validate<T>(
    headers: &HeaderMap,
    body: &Bytes,
    read: impl FnOnce(&mut Issues, &Map<String, Value>) -> T,
) -> Result<T, Refusal> {
    let rejected = |response: Response| Refusal::Response(Box::new(response));
    let content_type = headers
        .get(CONTENT_TYPE)
        .and_then(|value| value.to_str().ok());
    let body = json_body(content_type, body).map_err(|bad| rejected(bad.into_response()))?;
    let mut issues = Issues::default();
    let value = issues.object(&body).map(|fields| read(&mut issues, fields));
    issues
        .finish()
        .map_err(|invalid| rejected(invalid.into_response()))?;
    value.ok_or_else(|| ApiError::internal().into())
}

/// The query string read by `read`, or the 400.
pub(crate) fn validate_query<T>(
    raw: Option<&str>,
    read: impl FnOnce(&mut Issues, &Map<String, Value>) -> T,
) -> Result<T, Refusal> {
    let query = weldsuite_kit::validation::query_values(raw);
    let mut issues = Issues::default();
    let value = read(&mut issues, &query);
    issues
        .finish()
        .map_err(|invalid| Refusal::Response(Box::new(invalid.into_response())))?;
    Ok(value)
}
