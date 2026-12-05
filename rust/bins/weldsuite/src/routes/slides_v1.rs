//! `/v1/presentations`: WeldSlides in the public API and the MCP server's
//! `find_presentations`, `create_presentation`, `read_presentation`,
//! `add_slides` and `update_presentation`.
//!
//! A deck lives in its room and in the caller's WeldDrive access, which the
//! slides module owns; `external-api` cannot depend on it. The server composes
//! these routes beside the others instead (as [`super::agent_modules`] does
//! for agent tools) and runs them through `weldsuite_slides::agent_call`, the
//! same surface the agent tools use: the call acts for a person (a personal
//! key's owner, or the member behind an MCP session), with the
//! `presentations:*` permissions they hold now.
//!
//! A workspace key or an app token has no person, so it has no WeldDrive
//! access to answer for: it is refused.

use axum::Router;
use axum::body::Bytes;
use axum::extract::{FromRequestParts, Path, RawQuery, State};
use axum::response::{IntoResponse, Response};
use axum::routing::{get, post};
use http::request::Parts;
use serde_json::{Map, Value, json};
use weldsuite_db::{PgPool, ReadOnlyReason, Tenant};
use weldsuite_external_api::ApiSession;
use weldsuite_kit::validation::query_values;
use weldsuite_kit::{ApiError, Created, Data};
use weldsuite_slides::{AgentScope, SlidesState, agent_call};

/// Who is asking: the key's or member's session and the workspace's tenant.
struct V1Caller {
    session: ApiSession,
    db: PgPool,
}

impl<S: Send + Sync> FromRequestParts<S> for V1Caller {
    type Rejection = ApiError;

    fn from_request_parts(
        parts: &mut Parts,
        _state: &S,
    ) -> impl Future<Output = Result<Self, Self::Rejection>> + Send {
        let session = parts.extensions.get::<ApiSession>().cloned();
        let tenant = parts.extensions.get::<Tenant>().cloned();
        let caller = match (session, tenant) {
            (Some(session), Some(tenant)) => Ok(Self {
                session,
                db: tenant.db,
            }),
            (None, _) => Err(ApiError::unauthorized()),
            (Some(_), None) => {
                tracing::error!("slides /v1: a route without the tenant database");
                Err(ApiError::internal())
            }
        };
        std::future::ready(caller)
    }
}

/// The routes, to merge into the `/v1` router (before its layers).
pub(super) fn routes<S>(state: SlidesState) -> Router<S>
where
    S: Clone + Send + Sync + 'static,
{
    Router::new()
        .route("/presentations", get(find).post(create))
        .route("/presentations/{id}", get(read).patch(update))
        .route("/presentations/{id}/slides", post(add))
        .with_state(state)
}

/// The module's message for the model as the status the API answers.
fn failure(message: &str) -> ApiError {
    match message {
        "Forbidden" => ApiError::forbidden(),
        "Internal server error" => ApiError::internal(),
        text if text.ends_with("not found") => ApiError::not_found("Presentation", None),
        text => ApiError::bad_request(text),
    }
}

fn reason_of(session: &ApiSession) -> Option<ReadOnlyReason> {
    session
        .read_only
        .then_some(match session.read_only_reason.as_deref() {
            Some("partner_suspended") => ReadOnlyReason::PartnerSuspended,
            Some("database_move") => ReadOnlyReason::DatabaseMove,
            _ => ReadOnlyReason::LicenceInactive,
        })
}

/// The scope the route needs, then the module's call for the person.
async fn run(
    state: &SlidesState,
    caller: &V1Caller,
    scope: &str,
    op: &str,
    id: Option<&str>,
    input: &Value,
) -> Result<Value, ApiError> {
    if !caller.session.has_scope(scope) {
        return Err(ApiError::forbidden().with_message(format!("Missing required scope: {scope}")));
    }
    let Some(user_id) = caller
        .session
        .user_id
        .as_deref()
        .filter(|user| !user.is_empty())
    else {
        return Err(ApiError::forbidden().with_message(
            "Presentations belong to a person's WeldDrive: use a personal key or the MCP server",
        ));
    };
    let scope = AgentScope {
        db: &caller.db,
        user_id,
        workspace_id: &caller.session.workspace_id,
        read_only: reason_of(&caller.session),
    };
    agent_call(state, &scope, op, id, input)
        .await
        .map_err(|message| failure(&message))
}

fn object(body: &Bytes) -> Result<Map<String, Value>, ApiError> {
    match serde_json::from_slice::<Value>(body) {
        Ok(Value::Object(fields)) => Ok(fields),
        _ => Err(ApiError::bad_request("Send a JSON object")),
    }
}

/// `content` (the deck spec) is named `spec` in the module's input.
fn with_spec(mut fields: Map<String, Value>) -> Result<Value, ApiError> {
    let Some(content) = fields.remove("content").filter(Value::is_object) else {
        return Err(ApiError::bad_request("content must be an object"));
    };
    fields.insert("spec".to_owned(), content);
    Ok(Value::Object(fields))
}

async fn find(
    State(state): State<SlidesState>,
    caller: V1Caller,
    RawQuery(query): RawQuery,
) -> Response {
    let fields = query_values(query.as_deref());
    let input = json!({
        "query": fields.get("query").and_then(Value::as_str),
        "limit": fields
            .get("limit")
            .and_then(Value::as_str)
            .and_then(|limit| limit.parse::<i64>().ok()),
    });
    match run(&state, &caller, "presentations:read", "find", None, &input).await {
        Ok(found) => Data(found).into_response(),
        Err(error) => error.into_response(),
    }
}

async fn create(State(state): State<SlidesState>, caller: V1Caller, body: Bytes) -> Response {
    let input = match object(&body).and_then(with_spec) {
        Ok(input) => input,
        Err(error) => return error.into_response(),
    };
    match run(
        &state,
        &caller,
        "presentations:write",
        "create",
        None,
        &input,
    )
    .await
    {
        Ok(made) => Created(made).into_response(),
        Err(error) => error.into_response(),
    }
}

async fn read(
    State(state): State<SlidesState>,
    caller: V1Caller,
    Path(id): Path<String>,
    RawQuery(query): RawQuery,
) -> Response {
    let fields = query_values(query.as_deref());
    let input = json!({ "format": fields.get("format").and_then(Value::as_str) });
    match run(
        &state,
        &caller,
        "presentations:read",
        "read",
        Some(&id),
        &input,
    )
    .await
    {
        Ok(deck) => Data(deck).into_response(),
        Err(error) => error.into_response(),
    }
}

async fn add(
    State(state): State<SlidesState>,
    caller: V1Caller,
    Path(id): Path<String>,
    body: Bytes,
) -> Response {
    let input = match object(&body).and_then(with_spec) {
        Ok(input) => input,
        Err(error) => return error.into_response(),
    };
    match run(
        &state,
        &caller,
        "presentations:write",
        "add",
        Some(&id),
        &input,
    )
    .await
    {
        Ok(added) => Created(added).into_response(),
        Err(error) => error.into_response(),
    }
}

async fn update(
    State(state): State<SlidesState>,
    caller: V1Caller,
    Path(id): Path<String>,
    body: Bytes,
) -> Response {
    let input = match object(&body) {
        Ok(fields) => Value::Object(fields),
        Err(error) => return error.into_response(),
    };
    match run(
        &state,
        &caller,
        "presentations:write",
        "update",
        Some(&id),
        &input,
    )
    .await
    {
        Ok(updated) => Data(updated).into_response(),
        Err(error) => error.into_response(),
    }
}

#[cfg(test)]
mod tests {
    use http::StatusCode;

    use super::*;

    #[test]
    fn the_modules_messages_become_statuses() {
        let status = |message: &str| failure(message).into_response().status();
        assert_eq!(status("Forbidden"), StatusCode::FORBIDDEN);
        assert_eq!(status("Presentation not found"), StatusCode::NOT_FOUND);
        assert_eq!(
            status("Internal server error"),
            StatusCode::INTERNAL_SERVER_ERROR
        );
        assert_eq!(
            status("The deck spec is not valid"),
            StatusCode::BAD_REQUEST
        );
    }

    #[test]
    fn content_is_the_spec() {
        let fields = serde_json::from_str::<Map<String, Value>>(
            r#"{"name":"Q3","content":{"slides":[{"title":"Hi"}]}}"#,
        )
        .expect("object");
        let input = with_spec(fields).expect("spec");
        assert_eq!(input["spec"]["slides"][0]["title"], "Hi");
        assert_eq!(input["name"], "Q3");
        assert!(input.get("content").is_none());
        assert!(with_spec(Map::new()).is_err());
    }

    #[test]
    fn a_read_only_session_names_its_reason() {
        let session = |reason: Option<&str>, read_only: bool| -> ApiSession {
            serde_json::from_value(json!({
                "keyId": "k", "keyType": "personal", "workspaceId": "ws_1",
                "readOnly": read_only, "readOnlyReason": reason,
            }))
            .expect("session")
        };
        assert_eq!(reason_of(&session(None, false)), None);
        assert_eq!(
            reason_of(&session(Some("database_move"), true)),
            Some(ReadOnlyReason::DatabaseMove)
        );
        assert_eq!(
            reason_of(&session(None, true)),
            Some(ReadOnlyReason::LicenceInactive)
        );
    }
}
