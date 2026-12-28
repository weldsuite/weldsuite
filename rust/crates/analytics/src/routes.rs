//! An app's two analytics routes, the same for every app that serves them
//! from here:
//!
//! - `GET /overview?range=&compare=`: its Analytics page in one answer;
//! - `POST /metrics`: values of its catalogue's metrics, for `WeldInsights`.
//!
//! Both need the app's `<app>:analytics:read`. The app says what the caller
//! may count ([`routes`]' `read`), as its own lists do.

use std::sync::Arc;

use axum::Router;
use axum::body::Bytes;
use axum::extract::{FromRequestParts, Query};
use axum::routing::{get, post};
use http::request::Parts;
use weldsuite_auth::AuthContext;
use weldsuite_db::{MasterDb, PgPool, Tenant};
use weldsuite_kit::{ApiError, Data};
use weldsuite_permissions::{PermissionGate, PermissionQueries, Permissions};

use crate::catalogue::AnalyticsApp;
use crate::error::AnalyticsError;
use crate::response::OverviewParams;
use crate::scope::AccessScope;
use crate::serve::{AppContext, Served};

/// The member who asks for an app's numbers. Behind the session, tenant
/// database and permission layers; without them it is a routing mistake
/// (500).
#[derive(Debug, Clone)]
pub struct Asking {
    pub db: PgPool,
    pub workspace_id: String,
    pub user_id: String,
    pub permissions: Permissions,
    /// The master database, for the plan's analytics allowances; without
    /// one, the free plan's.
    master: Option<PgPool>,
}

impl Asking {
    /// Whether they hold `key`.
    pub fn can(&self, key: &str) -> bool {
        self.permissions.has_any(&[key])
    }
}

impl<S: Send + Sync> FromRequestParts<S> for Asking {
    type Rejection = ApiError;

    fn from_request_parts(
        parts: &mut Parts,
        _state: &S,
    ) -> impl Future<Output = Result<Self, Self::Rejection>> + Send {
        let extensions = &parts.extensions;
        let asking = if let (Some(auth), Some(tenant), Some(permissions)) = (
            extensions.get::<AuthContext>(),
            extensions.get::<Tenant>(),
            extensions.get::<Permissions>(),
        ) {
            Ok(Self {
                db: tenant.db.clone(),
                workspace_id: tenant.workspace_id.clone(),
                user_id: auth.user_id.clone(),
                permissions: permissions.clone(),
                master: extensions.get::<MasterDb>().map(|master| master.0.clone()),
            })
        } else {
            tracing::error!("analytics: a route without the session, tenant or permission layer");
            Err(ApiError::internal())
        };
        std::future::ready(asking)
    }
}

/// `app`'s routes, relative to its analytics prefix. `read` is what its
/// metrics read with for the caller, and whose records they count.
pub fn routes<S, Q, Ctx, Read, Reading>(
    app: AnalyticsApp,
    gate: &Arc<PermissionGate<Q>>,
    read: Read,
) -> Router<S>
where
    S: Clone + Send + Sync + 'static,
    Q: PermissionQueries + 'static,
    Ctx: AppContext,
    Read: Fn(Asking) -> Reading + Clone + Send + Sync + 'static,
    Reading: Future<Output = Result<(Ctx, AccessScope), AnalyticsError>> + Send + 'static,
{
    let serve = move |asking: Asking| {
        let master = asking.master.clone();
        let reading = read(asking);
        async move {
            let (ctx, scope) = reading.await.map_err(AnalyticsError::into_api_error)?;
            Ok::<_, ApiError>(Served { ctx, scope, master })
        }
    };
    let of_metrics = serve.clone();
    let overview = move |asking: Asking, Query(params): Query<OverviewParams>| {
        let served = serve(asking);
        async move { served.await?.overview_route(&params).await.map(Data) }
    };
    let metrics = move |asking: Asking, body: Bytes| {
        let served = of_metrics(asking);
        async move { served.await?.metrics_route(&body).await.map(Data) }
    };
    let permission = app.permission();
    Router::new()
        .route(
            "/overview",
            get(overview).route_layer(gate.require([permission.clone()])),
        )
        .route(
            "/metrics",
            post(metrics).route_layer(gate.require([permission])),
        )
}
