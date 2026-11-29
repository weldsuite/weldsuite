//! `/v1/panel`: WeldPanel's product analytics, read only, with the scope
//! `panel:read` (ADR PANEL-013; `routes/v1/panel` of the worker).
//!
//! ```text
//! GET  /v1/panel/projects                     tracked projects
//! POST /v1/panel/query                        a typed query spec (never SQL); the body is the spec, or { spec }
//! GET  /v1/panel/reports[?projectId&kind]     saved reports
//! GET  /v1/panel/reports/:id                  one report
//! GET  /v1/panel/reports/:id/results[?preset] the report run (today|7d|30d|90d|12m)
//! GET  /v1/panel/dashboards[?projectId]       dashboards
//! GET  /v1/panel/dashboards/:id               one dashboard with its tiles
//! GET  /v1/panel/cohorts?projectId            saved cohorts
//! GET  /v1/panel/events?projectId             the lexicon: event and property names seen
//! GET  /v1/panel/people?projectId[&search]    tracked people
//! GET  /v1/panel/people/:distinctId?projectId one person's profile
//! GET  /v1/panel/groups?projectId&type        group profiles (companies, accounts)
//! GET  /v1/panel/groups/:type/:key?projectId  one group: profile, members, recent events
//! ```
//!
//! Each route hands the call to WeldPanel's internal read API
//! (`/internal/panel/v1/:workspaceId/*`, `weldsuite_panel::internal_v1_router`):
//! the platform's own handlers behind an allow-list of reads, so the API
//! answers what the app answers, with WeldPanel's cache and query path. On
//! Global that was panel-api's `PanelApiInternal` entrypoint over a service
//! binding. Module crates don't depend on each other, so the server hands
//! the router over in process instead ([`ExternalApiState::panel`]); without
//! it (WeldPanel not served) every route answers 503.
//!
//! Who the call acts for: a personal key acts as its owner (`x-weld-user`:
//! their WeldPanel permissions and private reports); a workspace key or an
//! app token as itself (`x-weld-workspace-key`): shared reports and
//! dashboards only. WeldPanel's answers, refusals included, are passed
//! through as they are.

use axum::Router;
use axum::body::{Body, to_bytes};
use axum::extract::{MatchedPath, OriginalUri, Path, Request, State};
use axum::response::{IntoResponse, Response};
use axum::routing::{get, post};
use http::{HeaderValue, Method, StatusCode, header};
use serde_json::Value;
use tower::ServiceExt;
use weldsuite_kit::ApiError;
use weldsuite_kit::cursor::encode_uri_component;

use crate::ExternalApiState;
use crate::session::{ApiSession, bad_request, internal};

/// The largest query spec accepted: a spec is small, and this stops a body
/// being used as a payload.
pub(crate) const MAX_SPEC_BYTES: usize = 64 * 1024;

/// `/v1/panel/*`, each behind `requireScope('panel:read')`.
pub(crate) fn routes(router: Router<ExternalApiState>) -> Router<ExternalApiState> {
    router
        .route(
            "/panel/projects",
            get(projects).route_layer(scope!("panel:read")),
        )
        .route(
            "/panel/query",
            post(query).route_layer(scope!("panel:read")),
        )
        .route(
            "/panel/reports",
            get(reports).route_layer(scope!("panel:read")),
        )
        .route(
            "/panel/reports/{id}",
            get(report).route_layer(scope!("panel:read")),
        )
        .route(
            "/panel/reports/{id}/results",
            get(report_results).route_layer(scope!("panel:read")),
        )
        .route(
            "/panel/dashboards",
            get(dashboards).route_layer(scope!("panel:read")),
        )
        .route(
            "/panel/dashboards/{id}",
            get(dashboard).route_layer(scope!("panel:read")),
        )
        .route(
            "/panel/cohorts",
            get(cohorts).route_layer(scope!("panel:read")),
        )
        .route(
            "/panel/events",
            get(events).route_layer(scope!("panel:read")),
        )
        .route(
            "/panel/people",
            get(people).route_layer(scope!("panel:read")),
        )
        .route(
            "/panel/people/{distinctId}",
            get(person).route_layer(scope!("panel:read")),
        )
        .route(
            "/panel/groups",
            get(groups).route_layer(scope!("panel:read")),
        )
        .route(
            "/panel/groups/{type}/{key}",
            get(group).route_layer(scope!("panel:read")),
        )
}

/// One path segment, as the worker encodes it (`encodeURIComponent`).
fn seg(value: &str) -> String {
    encode_uri_component(value)
}

async fn projects(State(state): State<ExternalApiState>, request: Request) -> Response {
    forward(&state, request, "/projects", None).await
}

async fn reports(State(state): State<ExternalApiState>, request: Request) -> Response {
    forward(&state, request, "/reports", None).await
}

async fn report(
    State(state): State<ExternalApiState>,
    Path(id): Path<String>,
    request: Request,
) -> Response {
    forward(&state, request, &format!("/reports/{}", seg(&id)), None).await
}

async fn report_results(
    State(state): State<ExternalApiState>,
    Path(id): Path<String>,
    request: Request,
) -> Response {
    let path = format!("/reports/{}/results", seg(&id));
    forward(&state, request, &path, None).await
}

async fn dashboards(State(state): State<ExternalApiState>, request: Request) -> Response {
    forward(&state, request, "/dashboards", None).await
}

async fn dashboard(
    State(state): State<ExternalApiState>,
    Path(id): Path<String>,
    request: Request,
) -> Response {
    forward(&state, request, &format!("/dashboards/{}", seg(&id)), None).await
}

async fn cohorts(State(state): State<ExternalApiState>, request: Request) -> Response {
    forward(&state, request, "/cohorts", None).await
}

/// The lexicon, under the name the API gives it.
async fn events(State(state): State<ExternalApiState>, request: Request) -> Response {
    forward(&state, request, "/lexicon", None).await
}

async fn people(State(state): State<ExternalApiState>, request: Request) -> Response {
    forward(&state, request, "/people", None).await
}

async fn person(
    State(state): State<ExternalApiState>,
    Path(distinct_id): Path<String>,
    request: Request,
) -> Response {
    let path = format!("/people/{}", seg(&distinct_id));
    forward(&state, request, &path, None).await
}

async fn groups(State(state): State<ExternalApiState>, request: Request) -> Response {
    forward(&state, request, "/groups", None).await
}

async fn group(
    State(state): State<ExternalApiState>,
    Path((group_type, key)): Path<(String, String)>,
    request: Request,
) -> Response {
    let path = format!("/groups/{}/{}", seg(&group_type), seg(&key));
    forward(&state, request, &path, None).await
}

/// `POST /query`: the spec, or the `{ spec }` envelope a tool call sends,
/// checked for size and JSON here and handed over as JSON.
async fn query(State(state): State<ExternalApiState>, request: Request) -> Response {
    let (parts, body) = request.into_parts();
    let Ok(bytes) = to_bytes(body, MAX_SPEC_BYTES).await else {
        return bad_request("The query spec is too large").into_response();
    };
    let body: Value = if bytes.is_empty() {
        Value::Object(serde_json::Map::new())
    } else {
        match serde_json::from_slice(&bytes) {
            Ok(body) => body,
            Err(_) => return bad_request("The body is not JSON").into_response(),
        }
    };
    let Ok(spec) = serde_json::to_vec(&unwrap_spec(body)) else {
        return internal().into_response();
    };
    let request = Request::from_parts(parts, Body::empty());
    forward(&state, request, "/query", Some(spec)).await
}

/// `unwrapSpec(body)`: the spec itself, or the one inside a `{ spec }`
/// envelope (an object with `spec` and no `kind` of its own).
pub(crate) fn unwrap_spec(body: Value) -> Value {
    match body {
        Value::Object(mut fields)
            if !fields.contains_key("kind") && fields.contains_key("spec") =>
        {
            fields.remove("spec").unwrap_or(Value::Null)
        }
        other => other,
    }
}

/// 503 `SERVICE_UNAVAILABLE`: this server serves no WeldPanel.
fn unavailable() -> Response {
    ApiError::new(
        StatusCode::SERVICE_UNAVAILABLE,
        "SERVICE_UNAVAILABLE",
        "WeldPanel is not available on this server",
    )
    .into_response()
}

/// Who the call acts for, as WeldPanel's read API reads it: a key's owner,
/// else the key.
fn actor(session: &ApiSession) -> (&'static str, &str) {
    match &session.user_id {
        Some(user) => ("x-weld-user", user),
        None => ("x-weld-workspace-key", &session.key_id),
    }
}

/// Hands the call to `/<workspace><path>` of WeldPanel's read API with the
/// request's query string (a POST with `body`, else a GET), and passes its
/// answer through as JSON.
async fn forward(
    state: &ExternalApiState,
    request: Request,
    path: &str,
    body: Option<Vec<u8>>,
) -> Response {
    let (parts, _) = request.into_parts();
    let (Some(panel), Some(session)) = (state.panel.clone(), parts.extensions.get::<ApiSession>())
    else {
        return unavailable();
    };
    let (actor_header, actor) = actor(session);
    let Ok(actor) = HeaderValue::from_str(actor) else {
        return internal().into_response();
    };
    let search = parts
        .uri
        .query()
        .map(|query| format!("?{query}"))
        .unwrap_or_default();
    let uri = format!("/{}{path}{search}", seg(&session.workspace_id));
    let method = if body.is_some() {
        Method::POST
    } else {
        Method::GET
    };
    let Ok(mut inner) = Request::builder()
        .method(method)
        .uri(uri)
        .header(header::CONTENT_TYPE, "application/json")
        .header(actor_header, actor)
        .body(body.map_or_else(Body::empty, Body::from))
    else {
        return internal().into_response();
    };
    // Only what the server put on the request travels on (the bindings a
    // test gives); the caller's own headers never do.
    let mut extensions = parts.extensions;
    extensions.remove::<MatchedPath>();
    extensions.remove::<OriginalUri>();
    *inner.extensions_mut() = extensions;
    let response = match panel.oneshot(inner).await {
        Ok(response) => response,
        Err(never) => match never {},
    };
    let (answer, body) = response.into_parts();
    let mut response = Response::new(body);
    *response.status_mut() = answer.status;
    response.headers_mut().insert(
        header::CONTENT_TYPE,
        HeaderValue::from_static("application/json"),
    );
    response
}

#[cfg(test)]
mod tests;
