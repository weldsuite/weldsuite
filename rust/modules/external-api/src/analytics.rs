//! Every app's analytics on the public API (ADR EVT-023, phase 8 of
//! `weldsuite-documentation/plans/app-analytics.md`), scope
//! `analytics:read`:
//!
//! - `GET /v1/analytics/metrics?app=`: the metric catalogue of each app the
//!   caller may read, or of one app: what each metric counts, how it can be
//!   grouped and filtered;
//! - `GET /v1/analytics/metrics/{id}?range=&compare=&groupBy=&limit=`: one
//!   metric; every other query parameter is one of the metric's filters
//!   (`?pipelineId=…`). MCP's `get_analytics_metric` calls it;
//! - `POST /v1/analytics/query`: values of one app's metrics, `{ app?,
//!   range?, compare?, headlines?, metrics?: [{ id, groupBy?, limit?,
//!   filters? }] }`, answered as the app's own `POST …/metrics` answers them.
//!   One metric may be asked flat instead (`{ metric, groupBy?, limit?,
//!   filters? }`). `app` may be left out when the metric ids name it
//!   (`crm.won_value`).
//!
//! The numbers follow access, as on the app's pages: a personal key and an
//! MCP member get their own numbers and need the app's
//! `<app>:analytics:read`; a workspace key and an app install token, whose
//! scope was the check, get the whole workspace (in WeldMail, its shared
//! mailboxes).

use std::collections::BTreeMap;

use axum::Router;
use axum::body::Bytes;
use axum::extract::RawQuery;
use axum::response::IntoResponse;
use axum::routing::{get, post};
use serde::Deserialize;
use serde_json::Value;
use weldsuite_analytics::{AnalyticsError, MetricAsk, MetricsRequest, Via};
use weldsuite_insights_domain::{self as insights, App, Asker};
use weldsuite_kit::validation::query_values;
use weldsuite_permissions::Grants;
use weldsuite_pipeline::app_refused;

use crate::ExternalApiState;
use crate::crud::{Answer, Caller, Fail, ok};
use crate::session::{ApiSession, bad_request, forbidden};

const READ_SCOPE: &str = "analytics:read";

pub(crate) fn routes(router: Router<ExternalApiState>) -> Router<ExternalApiState> {
    router
        .route(
            "/analytics/metrics",
            get(catalogue).route_layer(scope!("analytics:read")),
        )
        .route(
            "/analytics/metrics/{id}",
            get(one_metric).route_layer(scope!("analytics:read")),
        )
        .route(
            "/analytics/query",
            post(query).route_layer(scope!("analytics:read")),
        )
}

/// `GET /v1/analytics/metrics/{id}?range=&compare=&groupBy=&limit=&<filter>=`
/// as the body of `POST /v1/analytics/query`.
fn metric_body(id: String, raw: Option<&str>) -> Result<QueryBody, Fail> {
    let fields = query_values(raw);
    let mut body = QueryBody {
        app: None,
        range: None,
        compare: None,
        headlines: false,
        metrics: Vec::new(),
        metric: Some(id),
        group_by: None,
        limit: None,
        filters: BTreeMap::new(),
    };
    for (key, value) in fields {
        let Value::String(value) = value else {
            return Err(Fail::from(
                bad_request(format!("{key} may be given once")).into_response(),
            ));
        };
        match key.as_str() {
            "range" => body.range = Some(value),
            "compare" => {
                body.compare = Some(match value.as_str() {
                    "true" => true,
                    "false" => false,
                    _ => {
                        return Err(Fail::from(
                            bad_request("compare must be true or false").into_response(),
                        ));
                    }
                });
            }
            "groupBy" => body.group_by = Some(value),
            "limit" => {
                body.limit = Some(value.parse().map_err(|_| {
                    Fail::from(bad_request("limit must be a whole number").into_response())
                })?);
            }
            _ => {
                body.filters.insert(key, value);
            }
        }
    }
    Ok(body)
}

/// `GET /v1/analytics/metrics/{id}`: one metric, as `POST /v1/analytics/query`
/// answers it.
async fn one_metric(
    caller: Caller,
    axum::extract::Path(id): axum::extract::Path<String>,
    RawQuery(raw): RawQuery,
) -> Answer {
    let body = metric_body(id, raw.as_deref())?;
    answer_query(caller, body).await
}

/// Who the numbers are for: a member's own (with their grants), else the
/// workspace's.
struct Principal<'a> {
    user_id: Option<&'a str>,
    grants: Option<&'a Grants>,
    via: Via,
}

/// The caller as analytics sees it. A member (a personal key's owner, an
/// MCP member) without grants to read is refused rather than given the
/// workspace's numbers.
fn principal(session: &ApiSession) -> Result<Principal<'_>, Fail> {
    match (&session.member, session.user_id.as_deref()) {
        (Some(member), user) => {
            let grants = member.0.grants().ok_or_else(|| refuse(READ_SCOPE))?;
            Ok(Principal {
                user_id: user,
                grants: Some(grants),
                via: if member.0.through_mcp() {
                    Via::Mcp
                } else {
                    Via::ApiKey
                },
            })
        }
        (None, Some(_)) => Err(refuse(READ_SCOPE)),
        (None, None) => Ok(Principal {
            user_id: None,
            grants: None,
            via: Via::ApiKey,
        }),
    }
}

fn refuse(scope: &str) -> Fail {
    Fail::from(forbidden(format!("Missing required permission for: {scope}")).into_response())
}

fn not_included(session: &ApiSession, app: App) -> Fail {
    Fail::from(app_refused(app.code(), session.plan_limited).into_response())
}

/// Whether the workspace's plan or licence (a partner-managed workspace)
/// includes the app.
fn licensed(session: &ApiSession, app: App) -> bool {
    session
        .licensed_apps
        .as_ref()
        .is_none_or(|apps| apps.iter().any(|licensed| licensed == app.code()))
}

fn asker<'a>(caller: &'a Caller, principal: &Principal<'a>) -> Asker<'a> {
    Asker {
        db: &caller.db,
        master: caller.master.as_ref(),
        workspace_id: &caller.session.workspace_id,
        user_id: principal.user_id,
        grants: principal.grants,
        via: principal.via,
    }
}

fn analytics_failure(error: AnalyticsError) -> Fail {
    Fail::from(error.into_api_error().into_response())
}

/// `GET /v1/analytics/metrics?app=`: `[{ app, metrics }]` for every app the
/// caller may read, or the one asked.
async fn catalogue(caller: Caller, RawQuery(raw): RawQuery) -> Answer {
    let principal = principal(&caller.session)?;
    let asker = asker(&caller, &principal);
    let fields = query_values(raw.as_deref());
    let apps: Vec<App> = match fields.get("app").and_then(Value::as_str) {
        Some(name) => {
            let app = App::find(name).ok_or_else(|| unknown_app(name))?;
            if !licensed(&caller.session, app) {
                return Err(not_included(&caller.session, app));
            }
            if !asker.may_read(app) {
                return Err(refuse(&app.analytics().permission()));
            }
            vec![app]
        }
        None => asker
            .readable()
            .filter(|app| licensed(&caller.session, *app))
            .collect(),
    };
    ok(Value::Array(apps.into_iter().map(App::listing).collect()))
}

fn unknown_app(name: &str) -> Fail {
    let known: Vec<&str> = App::ALL.iter().map(|app| app.code()).collect();
    Fail::from(
        bad_request(format!(
            "Unknown app {name}; analytics covers {}",
            known.join(", ")
        ))
        .into_response(),
    )
}

/// The body of `POST /v1/analytics/query`: the app's `POST …/metrics` body
/// and the app.
#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct QueryBody {
    #[serde(default)]
    app: Option<String>,
    #[serde(default)]
    range: Option<String>,
    #[serde(default)]
    compare: Option<bool>,
    #[serde(default)]
    headlines: bool,
    #[serde(default)]
    metrics: Vec<MetricAsk>,
    /// One metric, asked flat: its id, then its grouping, limit and filters.
    #[serde(default)]
    metric: Option<String>,
    #[serde(default)]
    group_by: Option<String>,
    #[serde(default)]
    limit: Option<i64>,
    #[serde(default)]
    filters: BTreeMap<String, String>,
}

impl QueryBody {
    /// Moves a flat metric to the front of `metrics`. A grouping, limit or
    /// filter without one is refused: it would otherwise be silently lost.
    fn flatten(&mut self) -> Result<(), Fail> {
        match self.metric.take() {
            Some(id) => self.metrics.insert(
                0,
                MetricAsk {
                    id,
                    group_by: self.group_by.take(),
                    limit: self.limit.take(),
                    filters: std::mem::take(&mut self.filters),
                },
            ),
            None if self.group_by.is_some() || self.limit.is_some() || !self.filters.is_empty() => {
                return Err(Fail::from(
                    bad_request("groupBy, limit and filters go with metric, or inside metrics")
                        .into_response(),
                ));
            }
            None => {}
        }
        Ok(())
    }
}

/// The app a query is for: the one named, else the one its metric ids name.
/// Every metric must be of that app.
fn query_app(body: &QueryBody) -> Result<App, Fail> {
    let named = match body.app.as_deref() {
        Some(name) => Some(App::find(name).ok_or_else(|| unknown_app(name))?),
        None => None,
    };
    let mut app = named;
    for ask in &body.metrics {
        let Some(of) = App::of_metric(&ask.id) else {
            return Err(analytics_failure(AnalyticsError::UnknownMetric(
                ask.id.clone(),
            )));
        };
        match app {
            None => app = Some(of),
            Some(app) if app != of => {
                return Err(Fail::from(
                    bad_request(format!(
                        "Metric {} is not one of {}'s; ask one app at a time",
                        ask.id,
                        app.code()
                    ))
                    .into_response(),
                ));
            }
            Some(_) => {}
        }
    }
    app.ok_or_else(|| {
        Fail::from(bad_request("Name the app, or ask for its metrics by id").into_response())
    })
}

/// `POST /v1/analytics/query`.
async fn query(caller: Caller, body: Bytes) -> Answer {
    let body: QueryBody = weldsuite_analytics::read_body(&body).map_err(|error| {
        Fail::from(bad_request(format!("Invalid request body: {error}")).into_response())
    })?;
    answer_query(caller, body).await
}

async fn answer_query(caller: Caller, mut body: QueryBody) -> Answer {
    body.flatten()?;
    let app = query_app(&body)?;
    if !licensed(&caller.session, app) {
        return Err(not_included(&caller.session, app));
    }
    let principal = principal(&caller.session)?;
    let asker = asker(&caller, &principal);
    if !asker.may_read(app) {
        return Err(refuse(&app.analytics().permission()));
    }
    let request = MetricsRequest {
        range: body.range,
        compare: body.compare,
        headlines: body.headlines,
        metrics: body.metrics,
    };
    let answer = insights::metrics(&asker, app, &request)
        .await
        .map_err(analytics_failure)?;
    let value = serde_json::to_value(answer)
        .map_err(|error| Fail::from(sea_orm::DbErr::Json(error.to_string())))?;
    ok(value)
}

#[cfg(test)]
mod tests {
    use serde_json::json;

    use super::*;

    fn body(value: Value) -> QueryBody {
        serde_json::from_value(value).expect("a body")
    }

    #[test]
    fn the_app_comes_from_the_body_or_the_metric_ids() {
        assert_eq!(
            query_app(&body(json!({ "app": "weldcrm", "headlines": true }))).ok(),
            Some(App::Crm)
        );
        assert_eq!(
            query_app(&body(json!({ "metrics": [{ "id": "stash.units_in" }] }))).ok(),
            Some(App::Stash)
        );
        assert_eq!(
            query_app(&body(
                json!({ "app": "sign", "metrics": [{ "id": "sign.sent" }] })
            ))
            .ok(),
            Some(App::Sign)
        );
        // Two apps, an unknown prefix, an unknown app, nothing named.
        for refused in [
            json!({ "metrics": [{ "id": "crm.won_value" }, { "id": "mail.received" }] }),
            json!({ "app": "weldmail", "metrics": [{ "id": "crm.won_value" }] }),
            json!({ "metrics": [{ "id": "panel.visits" }] }),
            json!({ "app": "weldpanel" }),
            json!({ "headlines": true }),
        ] {
            assert!(query_app(&body(refused.clone())).is_err(), "{refused}");
        }
    }

    #[test]
    fn one_metric_may_be_asked_flat() {
        let mut flat = body(json!({
            "metric": "crm.won_value",
            "groupBy": "owner",
            "limit": 5,
            "filters": { "pipelineId": "pl_1" },
            "metrics": [{ "id": "crm.deals_won" }],
        }));
        assert!(flat.flatten().is_ok());
        assert_eq!(flat.metrics.len(), 2);
        assert_eq!(flat.metrics[0].id, "crm.won_value");
        assert_eq!(flat.metrics[0].group_by.as_deref(), Some("owner"));
        assert_eq!(flat.metrics[0].limit, Some(5));
        assert_eq!(flat.metrics[0].filters["pipelineId"], "pl_1");
        assert_eq!(query_app(&flat).ok(), Some(App::Crm));

        let mut stray = body(json!({ "app": "weldcrm", "groupBy": "owner" }));
        assert!(stray.flatten().is_err());
    }

    #[test]
    fn a_metric_read_by_get_takes_its_filters_from_the_query() {
        let Ok(mut asked) = metric_body(
            "crm.won_value".to_owned(),
            Some("range=last_7_days&compare=false&groupBy=owner&limit=5&pipelineId=pl_1"),
        ) else {
            panic!("a body");
        };
        assert_eq!(asked.range.as_deref(), Some("last_7_days"));
        assert_eq!(asked.compare, Some(false));
        assert!(asked.flatten().is_ok());
        assert_eq!(asked.metrics[0].group_by.as_deref(), Some("owner"));
        assert_eq!(asked.metrics[0].limit, Some(5));
        assert_eq!(
            asked.metrics[0].filters,
            BTreeMap::from([("pipelineId".to_owned(), "pl_1".to_owned())])
        );
        for refused in ["compare=maybe", "limit=ten", "range=a&range=b"] {
            assert!(
                metric_body("crm.won_value".to_owned(), Some(refused)).is_err(),
                "{refused}"
            );
        }
    }

    #[test]
    fn a_body_with_an_unknown_field_is_refused() {
        assert!(
            serde_json::from_value::<QueryBody>(json!({ "metricId": "crm.won_value" })).is_err()
        );
    }
}
