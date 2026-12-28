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

#[cfg(test)]
mod tests {
    use std::sync::LazyLock;

    use async_trait::async_trait;
    use http::StatusCode;
    use jiff::civil::Date;
    use jiff::tz::TimeZone;
    use sea_orm::DbErr;
    use serde_json::{Value, json};
    use weldsuite_testkit::{Person, gate};

    use super::*;
    use crate::catalogue::{Catalogue, MetricSpec};
    use crate::metric::{Metric, MetricAnswer, MetricQuery, OverviewLayout};
    use crate::scope::{RowAccess, Via};

    const SEEN: MetricSpec = MetricSpec {
        headline: true,
        ..MetricSpec::count("test.seen", "test.seen", "How many were seen.")
    };

    /// Counts nothing, and refuses whoever doesn't hold `things:read`.
    struct Seen;

    #[async_trait]
    impl Metric<Things> for Seen {
        fn spec(&self) -> &'static MetricSpec {
            &SEEN
        }

        async fn compute(
            &self,
            ctx: &Things,
            query: &MetricQuery<'_>,
        ) -> Result<MetricAnswer, AnalyticsError> {
            if ctx.read {
                Ok(crate::tally::empty(&SEEN, query))
            } else {
                Err(AnalyticsError::Forbidden)
            }
        }
    }

    struct Things {
        db: PgPool,
        read: bool,
    }

    static CATALOGUE: LazyLock<Catalogue<Things>> =
        LazyLock::new(|| Catalogue::new(APP, vec![Box::new(Seen)]).expect("a catalogue"));

    const APP: AnalyticsApp = AnalyticsApp::new("weldcrm", "test");
    const LAYOUT: OverviewLayout = OverviewLayout {
        kpis: &[SEEN.id],
        series: &[],
        breakdowns: &[],
        breakdown_limit: 10,
    };

    #[async_trait]
    impl AppContext for Things {
        fn catalogue() -> &'static Catalogue<Self> {
            &CATALOGUE
        }

        fn layout() -> &'static OverviewLayout {
            &LAYOUT
        }

        fn db(&self) -> &PgPool {
            &self.db
        }

        async fn earliest_day(&self, _zone: &TimeZone) -> Result<Option<Date>, DbErr> {
            Ok(None)
        }
    }

    fn things() -> Router {
        routes(APP, &gate(), |asking| {
            let read = asking.can("things:read");
            let rows = RowAccess::OwnedBy(asking.user_id.clone());
            let user = Some(asking.user_id);
            let scope = AccessScope::new(asking.workspace_id, user, Via::Platform, rows);
            let db = asking.db;
            std::future::ready(Ok((Things { db, read }, scope)))
        })
    }

    /// A database nothing answers from: the time zone falls back to UTC.
    fn no_database() -> PgPool {
        weldsuite_db::master_pool("postgres://nobody@127.0.0.1:1/none", 1).expect("a pool")
    }

    #[tokio::test]
    async fn both_routes_need_the_apps_own_analytics_permission() {
        let person = Person::new(&no_database()).holding(&["things:read"]);
        let api = person.calls(things());
        api.refuses(&[("GET", "/overview"), ("POST", "/metrics")])
            .await;
    }

    #[tokio::test]
    async fn a_bad_question_is_refused() {
        let person = Person::new(&no_database()).holding(&["weldcrm:analytics:read"]);
        let api = person.calls(things());
        let bad_range = "/overview?range=last_decade";
        let (status, _) = api.call("GET", bad_range, Value::Null).await;
        assert_eq!(status, StatusCode::BAD_REQUEST);
        let (status, _) = api.call("POST", "/metrics", json!({})).await;
        assert_eq!(status, StatusCode::BAD_REQUEST);
    }

    #[tokio::test]
    async fn the_app_says_what_the_caller_may_count() {
        let Some(db) = weldsuite_testkit::tenant_db() else {
            return;
        };
        let keys = ["weldcrm:analytics:read", "things:read"];
        let api = Person::new(&db).holding(&keys).calls(things());
        let overview = api.get("/overview").await;
        assert_eq!(overview["kpis"][0]["metric"], "test.seen");
        let body = json!({ "headlines": true });
        let answer = api.expect(200, "POST", "/metrics", body).await;
        assert_eq!(answer["data"]["results"][0]["value"]["value"], 0);

        let api = Person::new(&db).holding(&keys[..1]).calls(things());
        assert_eq!(api.get("/overview").await["kpis"], json!([]));
    }

    #[tokio::test]
    async fn a_route_without_the_callers_layers_is_a_mistake() {
        use axum::body::Body;
        use tower::ServiceExt as _;

        let bare = Router::new().route("/", get(|_: Asking| async {}));
        let request = http::Request::get("/").body(Body::empty()).expect("ok");
        let answer = bare.oneshot(request).await.expect("an answer");
        assert_eq!(answer.status(), StatusCode::INTERNAL_SERVER_ERROR);
    }
}
