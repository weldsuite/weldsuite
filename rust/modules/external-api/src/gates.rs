//! The layers after authentication: the licence and read-only gate
//! (`middleware/licence.ts`) and the per-workspace rate limit
//! (`middleware/rate-limit.ts`).

use axum::extract::{OriginalUri, Request, State};
use axum::middleware::Next;
use axum::response::{IntoResponse, Response};
use http::{HeaderValue, Method, StatusCode};
use weldsuite_catalogs::{ApiModule, api_module, find_module_for_path, missing_plan_app_for_path};
use weldsuite_core_domain::api_rate_limit::count_workspace_request;
use weldsuite_db::ReadOnlyReason;
use weldsuite_kit::ApiError;
use weldsuite_pipeline::{app_refused, workspace_read_only};

use crate::ExternalApiState;
use crate::session::{ApiSession, unauthorized};

/// `/v1` objects whose first-party name differs (`EXTERNAL_OBJECT_MODULES`).
fn aliased_module(object: &str) -> Option<&'static str> {
    match object {
        "agent-bridge" => Some("agent"),
        // The assistants' bookkeeping (`books_tools` in the server).
        "books" => Some("books"),
        // Theirs for the shop and the warehouse (`commerce_tools`, `stash_tools`).
        "commerce" => Some("commerce"),
        "knowledge-pages" | "knowledge-spaces" => Some("know"),
        // WeldDesk's BI connector: the OData feed of helpdesk tables.
        "odata" => Some("desk"),
        "quotes" => Some("crm"),
        "record-chats" => Some("chat"),
        // The Square connector's calls (ADR INT-015). Integrations are core
        // platform and never licence-gated (ADR INT-014).
        "square" => Some("core"),
        "stash" => Some("stash"),
        _ => None,
    }
}

/// `findModuleForExternalPath`: the module that owns `/v1/<object>…`, found
/// through the first-party path for the same object.
pub fn module_for_external_path(path: &str) -> &'static ApiModule {
    let core = || find_module_for_path("/api");
    let Some(rest) = path.strip_prefix("/v1/") else {
        return core();
    };
    let object = rest.split(['/', '?']).next().unwrap_or_default();
    if object.is_empty() {
        return core();
    }
    if let Some(module) = aliased_module(object).and_then(api_module) {
        return module;
    }
    find_module_for_path(&format!("/api/{rest}"))
}

/// `missingLicensedApp`: the module's own app when none of its apps is
/// licensed; `None` when the module is never gated or one is.
pub(crate) fn missing_licensed_app<'a>(
    module: &'a ApiModule,
    licensed: &[String],
) -> Option<&'a str> {
    let apps = module.apps.as_ref()?;
    if apps.iter().any(|app| licensed.contains(app)) {
        return None;
    }
    apps.first().map(String::as_str)
}

/// The app a plan-limited workspace lacks for a path of a module it may use:
/// the paths that are one app's own (`missing_plan_app_for_path`), read
/// through the first-party path of the same object. Quotes are WeldCRM's.
fn missing_own_app(path: &str, method: &Method, plan_apps: &[String]) -> Option<&'static str> {
    let rest = path.strip_prefix("/v1/")?;
    let object = rest.split(['/', '?']).next().unwrap_or_default();
    if object == "quotes" {
        return (!plan_apps.iter().any(|app| app == "weldcrm")).then_some("weldcrm");
    }
    if aliased_module(object).is_some() {
        return None;
    }
    let write = !matches!(*method, Method::GET | Method::HEAD | Method::OPTIONS);
    missing_plan_app_for_path(&format!("/api/{rest}"), write, plan_apps)
}

/// The refusal of a path of an app the workspace's plan or licence leaves out.
fn app_refusal(session: &ApiSession, method: &Method, path: &str) -> Option<ApiError> {
    let apps = session.licensed_apps.as_ref()?;
    let missing = missing_licensed_app(module_for_external_path(path), apps).or_else(|| {
        session
            .plan_limited
            .then(|| missing_own_app(path, method, apps))
            .flatten()
    })?;
    Some(app_refused(missing, session.plan_limited))
}

/// `isReadOnlyRequestAllowed` of external-api: reads always, a write only on
/// `/v1/search`.
pub(crate) fn is_read_only_request_allowed(method: &Method, path: &str) -> bool {
    if matches!(*method, Method::GET | Method::HEAD | Method::OPTIONS) {
        return true;
    }
    path == "/v1/search" || path.starts_with("/v1/search/")
}

/// A read-only workspace's refusal of a write, by the session's
/// `read_only_reason`: a moving database answers a retryable 503; anything
/// else 403 `WORKSPACE_READ_ONLY` with its reason (an unknown one reads as an
/// inactive licence).
pub(crate) fn read_only_refusal(reason: Option<&str>) -> ApiError {
    match reason.and_then(ReadOnlyReason::parse) {
        Some(ReadOnlyReason::DatabaseMove) => ApiError::workspace_moving(),
        reason => workspace_read_only(reason),
    }
}

/// `licenceMiddleware`: the apps of the workspace's plan, a partner-managed workspace's licence and the
/// install's (ADR OPS-028), and a read-only workspace's refusal of writes (a
/// moving database answers a retryable 503).
pub async fn licence_gate(request: Request, next: Next) -> Response {
    let path = full_path(&request);
    if is_before_authentication(&path) {
        return next.run(request).await;
    }
    if let Some(session) = request.extensions().get::<ApiSession>() {
        let path = path.as_str();
        if let Some(refusal) = app_refusal(session, request.method(), path) {
            return refusal.into_response();
        }
        if session.read_only && !is_read_only_request_allowed(request.method(), path) {
            return read_only_refusal(session.read_only_reason.as_deref()).into_response();
        }
    }
    next.run(request).await
}

/// The request's full path (`/v1/...`), also inside the nested `/v1` router.
pub(crate) fn full_path(request: &Request) -> String {
    request.extensions().get::<OriginalUri>().map_or_else(
        || request.uri().path().to_owned(),
        |uri| uri.path().to_owned(),
    )
}

/// `/v1/oauth` is mounted before authentication: the client credentials in
/// the body are its authentication. So are WeldApps' Git deploys, whose
/// credential is a GitHub Actions run's token.
pub(crate) fn is_before_authentication(path: &str) -> bool {
    path.starts_with("/v1/oauth/") || crate::git_deploy::is_git_deploy_path(path)
}

/// `rateLimitMiddleware`: the workspace's requests a minute, from its plan
/// (`weldsuite_core_domain::api_rate_limit`), counted together with its MCP
/// sessions. 429 with `Retry-After` past the limit; `X-RateLimit-Limit`, `-Remaining` and
/// `-Reset` on every counted answer. An unlimited plan is not counted; a
/// request that could not be counted (no cache, or the counter failed) goes
/// through with only `X-RateLimit-Limit`.
pub async fn rate_limit(
    State(state): State<ExternalApiState>,
    request: Request,
    next: Next,
) -> Response {
    if is_before_authentication(&full_path(&request)) {
        return next.run(request).await;
    }
    let Some(session) = request.extensions().get::<ApiSession>() else {
        return unauthorized("Unauthorized").into_response();
    };
    let limit = session.requests_per_minute;
    let verdict = count_workspace_request(state.cache.as_ref(), &session.workspace_id, limit).await;
    let mut response = match verdict {
        Some(verdict) if !verdict.allowed => ApiError::new(
            StatusCode::TOO_MANY_REQUESTS,
            "RATE_LIMITED",
            "Too many requests. Please try again later.",
        )
        .into_response(),
        _ => next.run(request).await,
    };
    let headers = response.headers_mut();
    match (verdict, limit) {
        (Some(verdict), _) => verdict.apply(headers),
        (None, Some(limit)) => {
            headers.insert("x-ratelimit-limit", HeaderValue::from(limit));
        }
        (None, None) => {}
    }
    response
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn external_paths_map_onto_their_module() {
        assert_eq!(module_for_external_path("/v1/knowledge-pages/x").id, "know");
        assert_eq!(module_for_external_path("/v1/quotes").id, "crm");
        assert_eq!(
            module_for_external_path("/v1/record-chats/task/task_1/messages").id,
            "chat"
        );
        assert_eq!(module_for_external_path("/v1/tickets/t_1").id, "desk");
        // WeldDesk's BI connector (the OData feed).
        assert_eq!(
            module_for_external_path("/v1/odata/Conversations?$top=5").id,
            "desk"
        );
        assert_eq!(module_for_external_path("/v1/odata/$metadata").id, "desk");
        assert_eq!(module_for_external_path("/v1/odata").id, "desk");
        assert_eq!(module_for_external_path("/v1/people?limit=5").id, "crm");
        assert_eq!(module_for_external_path("/v1").id, "core");
        assert_eq!(module_for_external_path("/v1/app-storage/x").id, "core");
        assert_eq!(module_for_external_path("/v1/square/payments").id, "core");
    }

    #[test]
    fn licences_and_read_only() {
        let crm = module_for_external_path("/v1/people");
        let own = crm.apps.as_ref().expect("gated")[0].clone();
        assert_eq!(missing_licensed_app(crm, std::slice::from_ref(&own)), None);
        assert_eq!(missing_licensed_app(crm, &[]), Some(own.as_str()));
        // Integrations are never licence-gated (ADR INT-014), Square included.
        let square = module_for_external_path("/v1/square/connection");
        assert_eq!(missing_licensed_app(square, &[]), None);
        assert!(is_read_only_request_allowed(&Method::GET, "/v1/people"));
        assert!(!is_read_only_request_allowed(&Method::POST, "/v1/people"));
        assert!(is_read_only_request_allowed(&Method::POST, "/v1/search/x"));
        assert!(!is_read_only_request_allowed(&Method::POST, "/v1/searches"));
    }

    #[test]
    fn a_plan_keeps_each_apps_own_objects() {
        let mail = vec!["weldmail".to_owned()];
        let missing = |method: Method, path: &str| missing_own_app(path, &method, &mail);
        assert_eq!(missing(Method::GET, "/v1/people?limit=5"), None);
        assert_eq!(
            missing(Method::GET, "/v1/opportunities/opp_1"),
            Some("weldcrm")
        );
        assert_eq!(missing(Method::GET, "/v1/quotes"), Some("weldcrm"));
        assert_eq!(missing(Method::GET, "/v1/projects"), None);
        assert_eq!(missing(Method::POST, "/v1/projects"), Some("weldflow"));
        assert_eq!(missing(Method::GET, "/v1/square/connection"), None);
        assert_eq!(missing(Method::GET, "/v1/record-chats/task/tsk_1"), None);
    }

    #[test]
    fn read_only_refusals_carry_their_reason() {
        let refusal = |reason| {
            let error = read_only_refusal(reason);
            (
                error.status().as_u16(),
                error.code().to_owned(),
                error
                    .details()
                    .and_then(|d| d["reason"].as_str().map(str::to_owned)),
            )
        };
        assert_eq!(
            refusal(Some("database_move")),
            (503, "WORKSPACE_MOVING".to_owned(), None)
        );
        for reason in [
            "partner_suspended",
            "install_licence_expired",
            "licence_inactive",
        ] {
            assert_eq!(
                refusal(Some(reason)),
                (
                    403,
                    "WORKSPACE_READ_ONLY".to_owned(),
                    Some(reason.to_owned())
                )
            );
        }
        assert_eq!(refusal(None).2.as_deref(), Some("licence_inactive"));
        assert_eq!(
            refusal(Some("other")).2.as_deref(),
            Some("licence_inactive")
        );
    }
}
