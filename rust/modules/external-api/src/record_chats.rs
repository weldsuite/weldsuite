//! `/v1/record-chats`: the WeldChat chat that belongs to a record (a task, a
//! company, a person, a project, a domain, …; ADR CHAT-003).
//!
//! ```text
//! GET  /v1/record-chats[?filter&type&search&cursor&limit]   the person's record chats
//! GET  /v1/record-chats/:recordType/:recordId               the record's chat, or null
//! POST /v1/record-chats/:recordType/:recordId/open          create it when there is none, and follow it
//! GET  /v1/record-chats/:recordType/:recordId/messages      newest first; parentId: a thread's replies
//! POST /v1/record-chats/:recordType/:recordId/messages      { body, parentId?, poll? }
//! ```
//!
//! Each route runs WeldChat's own handlers (`weldsuite_chat::record_chats_v1_router`),
//! handed over in process by the server ([`ExternalApiState::record_chats`];
//! module crates don't depend on each other), as `/v1/panel` does with
//! WeldPanel's. So access follows the record, and followers, counters,
//! realtime, notifications and entity events are WeldChat's.
//!
//! A record chat is a person's: the call acts as the personal key's owner,
//! the app token's member or the MCP member, with that person's live
//! permissions. A workspace key or an app install token has no person and is
//! refused. The person comes from the authenticated session alone: nothing
//! the caller sends (a header, an `authorId`) travels on.

use axum::Router;
use axum::body::{Body, to_bytes};
use axum::extract::{Path, Request, State};
use axum::response::{IntoResponse, Response};
use axum::routing::{get, post};
use http::{HeaderValue, Method, StatusCode, header};
use sea_orm::{ColumnTrait, DbErr, EntityTrait, QueryFilter, QuerySelect};
use serde_json::{Map, Value, json};
use tower::ServiceExt;
use weldsuite_auth::AuthContext;
use weldsuite_db::{Tenant, orm};
use weldsuite_kit::ApiError;
use weldsuite_kit::cursor::encode_uri_component;
use weldsuite_schema::tenant::tasks;

use crate::ExternalApiState;
use crate::session::{ApiSession, bad_request, conflict, database_error, forbidden, internal};

/// The largest message body read.
const MAX_MESSAGE_BYTES: usize = 256 * 1024;

/// `/v1/record-chats/*`. Personal keys and MCP members also need the
/// permission WeldChat's own route checks (`owner::ROUTE_PERMISSIONS`).
pub(crate) fn routes(router: Router<ExternalApiState>) -> Router<ExternalApiState> {
    router
        .route(
            "/record-chats",
            get(list).route_layer(scope!("channels:read")),
        )
        .route(
            "/record-chats/{recordType}/{recordId}",
            get(chat).route_layer(scope!("channels:read")),
        )
        .route(
            "/record-chats/{recordType}/{recordId}/open",
            post(open).route_layer(scope!("channels:write")),
        )
        .route(
            "/record-chats/{recordType}/{recordId}/messages",
            get(messages).route_layer(scope!("chat_messages:read")),
        )
        .route(
            "/record-chats/{recordType}/{recordId}/messages",
            post(send).route_layer(scope!("chat_messages:write")),
        )
}

async fn list(State(state): State<ExternalApiState>, request: Request) -> Response {
    let (chat, person) = match Acting::of(&state, &request) {
        Ok(acting) => acting,
        Err(response) => return *response,
    };
    let search = query_string(&request);
    person
        .forward(chat, Method::GET, format!("/{search}"), None)
        .await
}

async fn chat(
    State(state): State<ExternalApiState>,
    Path((record_type, record_id)): Path<(String, String)>,
    request: Request,
) -> Response {
    record(
        &state,
        request,
        &record_type,
        &record_id,
        Method::GET,
        "channel",
        None,
    )
    .await
}

async fn open(
    State(state): State<ExternalApiState>,
    Path((record_type, record_id)): Path<(String, String)>,
    request: Request,
) -> Response {
    record(
        &state,
        request,
        &record_type,
        &record_id,
        Method::POST,
        "follow",
        None,
    )
    .await
}

async fn messages(
    State(state): State<ExternalApiState>,
    Path((record_type, record_id)): Path<(String, String)>,
    request: Request,
) -> Response {
    record(
        &state,
        request,
        &record_type,
        &record_id,
        Method::GET,
        "messages",
        None,
    )
    .await
}

async fn send(
    State(state): State<ExternalApiState>,
    Path((record_type, record_id)): Path<(String, String)>,
    request: Request,
) -> Response {
    let (parts, body) = request.into_parts();
    let Ok(bytes) = to_bytes(body, MAX_MESSAGE_BYTES).await else {
        return bad_request("The message is too large").into_response();
    };
    let message = match message_of(&bytes) {
        Ok(message) => message,
        Err(error) => return error.into_response(),
    };
    let request = Request::from_parts(parts, Body::empty());
    record(
        &state,
        request,
        &record_type,
        &record_id,
        Method::POST,
        "messages",
        Some(message),
    )
    .await
}

/// `{ body, parentId?, poll? }` as WeldChat's send takes it. Only these travel
/// on: the author is always the person acting. WeldChat checks the poll.
fn message_of(bytes: &[u8]) -> Result<Value, ApiError> {
    let sent: Value =
        serde_json::from_slice(bytes).map_err(|_| bad_request("The body is not JSON"))?;
    let Some(content) = sent["body"].as_str().filter(|body| !body.trim().is_empty()) else {
        return Err(bad_request("body is required"));
    };
    let mut message = Map::new();
    message.insert("content".to_owned(), json!(content));
    match &sent["parentId"] {
        Value::Null => {}
        Value::String(parent) if !parent.is_empty() => {
            message.insert("parentId".to_owned(), json!(parent));
        }
        _ => return Err(bad_request("parentId must be a message id")),
    }
    if !sent["poll"].is_null() {
        message.insert("poll".to_owned(), sent["poll"].clone());
    }
    Ok(Value::Object(message))
}

/// Hands one record's call to WeldChat: `/{type}/{id}/{what}`.
async fn record(
    state: &ExternalApiState,
    request: Request,
    record_type: &str,
    record_id: &str,
    method: Method,
    what: &str,
    body: Option<Value>,
) -> Response {
    let (chat, person) = match Acting::of(state, &request) {
        Ok(acting) => acting,
        Err(response) => return *response,
    };
    let record_id = if record_type == "task" {
        match task_id(&person.tenant, record_id).await {
            Ok(id) => id,
            Err(error) => return error.into_response(),
        }
    } else {
        record_id.to_owned()
    };
    let search = query_string(&request);
    let path = format!(
        "/{}/{}/{what}{search}",
        encode_uri_component(record_type),
        encode_uri_component(&record_id)
    );
    person.forward(chat, method, path, body).await
}

/// `?…` of the request, or nothing.
fn query_string(request: &Request) -> String {
    request
        .uri()
        .query()
        .map(|query| format!("?{query}"))
        .unwrap_or_default()
}

/// The number of a task reference (`36`, `#36`, `TASK-36`); an id is none.
fn task_number(reference: &str) -> Option<i32> {
    let digits = reference.strip_prefix('#').unwrap_or_else(|| {
        reference
            .get(..5)
            .filter(|prefix| prefix.eq_ignore_ascii_case("task-"))
            .map_or(reference, |_| &reference[5..])
    });
    if digits.is_empty() || !digits.bytes().all(|b| b.is_ascii_digit()) {
        return None;
    }
    digits.parse().ok()
}

/// The task a `recordId` means: its id as sent, or the one task with that
/// number. A number no task has is passed on as it is, so WeldChat answers it
/// like any record the person may not see.
async fn task_id(tenant: &Tenant, reference: &str) -> Result<String, ApiError> {
    let Some(number) = task_number(reference) else {
        return Ok(reference.to_owned());
    };
    let found: Result<Vec<String>, DbErr> = tasks::Entity::find()
        .select_only()
        .column(tasks::Column::Id)
        .filter(tasks::Column::Number.eq(number))
        .filter(tasks::Column::DeletedAt.is_null())
        .limit(2)
        .into_tuple()
        .all(&orm(&tenant.db))
        .await;
    let mut found = found.map_err(|error| database_error(&error))?;
    match found.len() {
        0 => Ok(reference.to_owned()),
        1 => Ok(found.remove(0)),
        _ => Err(conflict(
            "Several tasks have this number: use the task's id",
        )),
    }
}

/// The person a call acts for, and what WeldChat needs to know of them.
pub(crate) struct Acting {
    person: String,
    tenant: Tenant,
    master: Option<weldsuite_db::MasterDb>,
}

impl Acting {
    /// The chat routes and the person, or the refusal: 503 without WeldChat,
    /// 403 for a caller that is not a person.
    fn of(state: &ExternalApiState, request: &Request) -> Result<(Router, Self), Box<Response>> {
        let extensions = request.extensions();
        let (Some(chat), Some(_), Some(_)) = (
            state.record_chats.clone(),
            extensions.get::<ApiSession>(),
            extensions.get::<Tenant>(),
        ) else {
            return Err(Box::new(unavailable()));
        };
        let Some(acting) = Self::person(request) else {
            return Err(Box::new(
                forbidden(
                    "Record chats need a person: use a personal API key, not a workspace key or an app install token",
                )
                .into_response(),
            ));
        };
        Ok((chat, acting))
    }

    /// The person the session acts for; `None` for a workspace key or an app
    /// install token.
    pub(crate) fn person(request: &Request) -> Option<Self> {
        let extensions = request.extensions();
        Some(Self {
            person: extensions.get::<ApiSession>()?.user_id.clone()?,
            tenant: extensions.get::<Tenant>()?.clone(),
            master: extensions.get::<weldsuite_db::MasterDb>().cloned(),
        })
    }

    /// Runs `path` on `module`'s router as this person. The request is a new
    /// one: none of the caller's headers or earlier extensions (resolved
    /// permissions included) travel on, so the module resolves the person's
    /// permissions itself.
    pub(crate) async fn forward(
        self,
        module: Router,
        method: Method,
        path: String,
        body: Option<Value>,
    ) -> Response {
        let Ok(mut inner) = Request::builder()
            .method(method)
            .uri(path)
            .header(header::CONTENT_TYPE, "application/json")
            .body(body.map_or_else(Body::empty, |body| Body::from(body.to_string())))
        else {
            return internal().into_response();
        };
        let extensions = inner.extensions_mut();
        extensions.insert(AuthContext {
            user_id: self.person,
            org_id: self.tenant.clerk_org_id.clone(),
            session_id: String::new(),
            factor_verification_age: None,
        });
        extensions.insert(self.tenant);
        if let Some(master) = self.master {
            extensions.insert(master);
        }
        let response = match module.oneshot(inner).await {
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
}

/// 503 `SERVICE_UNAVAILABLE`: this server serves no WeldChat.
fn unavailable() -> Response {
    ApiError::new(
        StatusCode::SERVICE_UNAVAILABLE,
        "SERVICE_UNAVAILABLE",
        "WeldChat is not available on this server",
    )
    .into_response()
}

#[cfg(test)]
pub(crate) mod tests;
