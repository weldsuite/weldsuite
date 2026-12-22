//! `/v1/agent-bridge`: what `weld agent connect` calls to run a WeldSuite
//! agent in Claude Code on the caller's own computer (ADR AGENT-020).
//!
//! ```text
//! POST /v1/agent-bridge/connect                 the person's connected agent, made when there is none
//! POST /v1/agent-bridge/inbox                   waits for work (at most 25 seconds)
//! POST /v1/agent-bridge/runs/:id/approvals      asks the person for permission, in the chat
//! GET  /v1/agent-bridge/approvals/:id           waits for the decision
//! POST /v1/agent-bridge/runs/:id/finish         the reply
//! POST /v1/agent-bridge/disconnect
//! ```
//!
//! Each route runs WeldAgent's own handlers (`weldsuite_agent::bridge_router`),
//! handed over in process by the server ([`ExternalApiState::agent_bridge`]),
//! as `/v1/record-chats` does with WeldChat's. It is the CLI's protocol, not
//! part of the documented API.
//!
//! Only a personal key with the scope `agents:connect`, granted by name
//! (`weld login` asks for it), may call it: a workspace key, an app's token
//! and an MCP session are refused.

use axum::Router;
use axum::body::to_bytes;
use axum::extract::{Path, Request, State};
use axum::response::{IntoResponse, Response};
use axum::routing::{get, post};
use http::{Method, StatusCode};
use serde_json::Value;
use weldsuite_kit::ApiError;
use weldsuite_kit::cursor::encode_uri_component;

use crate::ExternalApiState;
use crate::record_chats::Acting;
use crate::session::{ApiSession, KeyType, bad_request, forbidden};

/// The largest body read: a long reply.
const MAX_BODY_BYTES: usize = 2 * 1024 * 1024;

pub(crate) fn routes(router: Router<ExternalApiState>) -> Router<ExternalApiState> {
    let connects = || scope!("agents:connect");
    router
        .route(
            "/agent-bridge/connect",
            post(connect).route_layer(connects()),
        )
        .route("/agent-bridge/inbox", post(inbox).route_layer(connects()))
        .route(
            "/agent-bridge/runs/{id}/approvals",
            post(ask).route_layer(connects()),
        )
        .route(
            "/agent-bridge/approvals/{id}",
            get(decision).route_layer(connects()),
        )
        .route(
            "/agent-bridge/runs/{id}/finish",
            post(finish).route_layer(connects()),
        )
        .route(
            "/agent-bridge/disconnect",
            post(disconnect).route_layer(connects()),
        )
}

async fn connect(State(state): State<ExternalApiState>, request: Request) -> Response {
    hand_over(&state, request, "/connect".to_owned()).await
}

async fn inbox(State(state): State<ExternalApiState>, request: Request) -> Response {
    hand_over(&state, request, "/inbox".to_owned()).await
}

async fn disconnect(State(state): State<ExternalApiState>, request: Request) -> Response {
    hand_over(&state, request, "/disconnect".to_owned()).await
}

async fn ask(
    State(state): State<ExternalApiState>,
    Path(id): Path<String>,
    request: Request,
) -> Response {
    let path = format!("/runs/{}/approvals", encode_uri_component(&id));
    hand_over(&state, request, path).await
}

async fn finish(
    State(state): State<ExternalApiState>,
    Path(id): Path<String>,
    request: Request,
) -> Response {
    let path = format!("/runs/{}/finish", encode_uri_component(&id));
    hand_over(&state, request, path).await
}

async fn decision(
    State(state): State<ExternalApiState>,
    Path(id): Path<String>,
    request: Request,
) -> Response {
    let path = format!("/approvals/{}", encode_uri_component(&id));
    hand_over(&state, request, path).await
}

/// Whether this is a person's own key, not something acting for them.
fn is_own_key(session: &ApiSession) -> bool {
    session.key_type == KeyType::Personal
        && session.app_id.is_none()
        && session.install_id.is_none()
        && !session.member.as_ref().is_some_and(|m| m.0.through_mcp())
}

/// Runs `path` on WeldAgent's bridge as the person whose key this is.
async fn hand_over(state: &ExternalApiState, request: Request, path: String) -> Response {
    let Some(bridge) = state.agent_bridge.clone() else {
        return ApiError::new(
            StatusCode::SERVICE_UNAVAILABLE,
            "SERVICE_UNAVAILABLE",
            "WeldAgent is not available on this server",
        )
        .into_response();
    };
    let own = request
        .extensions()
        .get::<ApiSession>()
        .is_some_and(is_own_key);
    let Some(person) = Acting::person(&request).filter(|_| own) else {
        return forbidden("Connecting an agent needs a personal API key. Run weld login.")
            .into_response();
    };
    let method = request.method().clone();
    let body = if method == Method::GET {
        None
    } else {
        let Ok(bytes) = to_bytes(request.into_body(), MAX_BODY_BYTES).await else {
            return bad_request("The message is too large").into_response();
        };
        match serde_json::from_slice::<Value>(&bytes) {
            Ok(body) => Some(body),
            Err(_) => return bad_request("The body is not JSON").into_response(),
        }
    };
    person.forward(bridge, method, path, body).await
}

#[cfg(test)]
mod tests {
    use std::sync::{Arc, Mutex};

    use axum::body::Body;
    use tower::ServiceExt;
    use weldsuite_auth::AuthContext;

    use super::*;
    use crate::owner::OwnerRule;
    use crate::record_chats::tests::{personal_session, state_with, with_session};

    type Calls = Arc<Mutex<Vec<(String, String)>>>;

    /// `/v1` for `session`, with a bridge that records who called what.
    fn app(session: ApiSession) -> (Router, Calls) {
        let calls = Calls::default();
        let seen = Arc::clone(&calls);
        let bridge = Router::new().fallback(move |request: Request| {
            let seen = Arc::clone(&seen);
            async move {
                let person = request
                    .extensions()
                    .get::<AuthContext>()
                    .map(|auth| auth.user_id.clone())
                    .unwrap_or_default();
                let call = format!("{} {}", request.method(), request.uri());
                seen.lock().expect("calls").push((person, call));
                r#"{"data":{}}"#
            }
        });
        let mut state = state_with(None);
        state.agent_bridge = Some(bridge);
        (with_session(state, session), calls)
    }

    fn keyed(scopes: &[&str], permissions: &[&str]) -> ApiSession {
        let scopes: Vec<String> = scopes.iter().map(|s| (*s).to_owned()).collect();
        let grants = weldsuite_permissions::Grants {
            permissions: permissions.iter().map(|p| (*p).to_owned()).collect(),
            denies: Vec::new(),
        };
        ApiSession {
            member: Some(OwnerRule::scopes(scopes.clone(), grants)),
            scopes,
            ..personal_session(Some("user_ann"))
        }
    }

    async fn status(app: &Router, method: &str, path: &str) -> StatusCode {
        let request = Request::builder()
            .method(method)
            .uri(path)
            .header("x-user-id", "user_mallory")
            .body(Body::from("{}"))
            .expect("request");
        app.clone().oneshot(request).await.expect("answer").status()
    }

    #[tokio::test]
    async fn the_persons_own_named_key_reaches_the_bridge_as_them() {
        let (app, calls) = app(keyed(&["agents:connect"], &["weldagent:use"]));
        for (method, path) in [
            ("POST", "/v1/agent-bridge/connect"),
            ("POST", "/v1/agent-bridge/runs/run_1/finish"),
            ("GET", "/v1/agent-bridge/approvals/apr_1"),
        ] {
            assert_eq!(status(&app, method, path).await, StatusCode::OK, "{path}");
        }
        let calls = calls.lock().expect("calls").clone();
        assert_eq!(
            calls,
            [
                ("user_ann".to_owned(), "POST /connect".to_owned()),
                ("user_ann".to_owned(), "POST /runs/run_1/finish".to_owned()),
                ("user_ann".to_owned(), "GET /approvals/apr_1".to_owned()),
            ]
        );
    }

    #[tokio::test]
    async fn anything_else_is_refused() {
        let named = ["agents:connect"];
        let app_token = ApiSession {
            app_id: Some("app_1".to_owned()),
            ..keyed(&named, &["weldagent:use"])
        };
        let workspace_key = ApiSession {
            scopes: vec!["agents:connect".to_owned()],
            ..personal_session(None)
        };
        for (why, session) in [
            ("a wildcard key", keyed(&["*"], &["*"])),
            ("no permission", keyed(&named, &["weldagent:read"])),
            ("an app's token", app_token),
            ("a workspace key", workspace_key),
        ] {
            let (app, calls) = app(session);
            assert_eq!(
                status(&app, "POST", "/v1/agent-bridge/connect").await,
                StatusCode::FORBIDDEN,
                "{why}"
            );
            assert!(calls.lock().expect("calls").is_empty(), "{why}");
        }
    }
}
