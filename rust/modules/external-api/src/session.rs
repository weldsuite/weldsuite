//! The caller of a `/v1` request: the session a `wsk_` key or a `wsat_` app
//! token opens (`ApiKeySession` in `apps/workers/external-api/src/types.ts`),
//! the scope rule (`lib/scopes.ts`) and the extractor the routes read it with.

use axum::extract::{FromRequestParts, Request, State};
use axum::middleware::Next;
use axum::response::{IntoResponse, Response};
use http::StatusCode;
use http::request::Parts;
use serde::{Deserialize, Serialize};
use weldsuite_db::{PgPool, Tenant};
use weldsuite_kit::ApiError;
use weldsuite_permissions::Grants;

/// Whose key it is: a member's own (`personal`), the workspace's
/// (`workspace`), or an installed app's token (`app`).
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum KeyType {
    Personal,
    Workspace,
    App,
}

/// The validated session (`ApiKeySession`): what the key may do, in which
/// workspace, and the workspace's plan tier and restrictions.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ApiSession {
    /// The key's id (the token's id for an app token).
    pub key_id: String,
    pub key_type: KeyType,
    /// `workspaces.id`.
    pub workspace_id: String,
    /// The owner of a personal key; `None` for workspace keys and app tokens.
    #[serde(default)]
    pub user_id: Option<String>,
    #[serde(default)]
    pub scopes: Vec<String>,
    /// `free`, `starter`, `business`, `business-plus`, `scale` or `enterprise`.
    #[serde(default = "free_tier")]
    pub tier: String,
    /// Requests a minute the workspace's plan allows on the API and MCP
    /// together (`weldsuite_core_domain::api_rate_limit`); `None` is unlimited.
    #[serde(default)]
    pub requests_per_minute: Option<i64>,
    /// The workspace's identity-provider organization id.
    #[serde(default)]
    pub clerk_org_id: Option<String>,
    /// Apps the workspace may use: its plan's, or a partner-managed one's
    /// licence; `None` is unrestricted.
    #[serde(default)]
    pub licensed_apps: Option<Vec<String>>,
    /// `licensed_apps` is what the workspace's plan includes.
    #[serde(default)]
    pub plan_limited: bool,
    #[serde(default)]
    pub read_only: bool,
    /// `partner_suspended`, `licence_inactive` or `database_move`.
    #[serde(default)]
    pub read_only_reason: Option<String>,
    /// An app token's app, by id and code, and the install it was minted for.
    #[serde(default)]
    pub app_id: Option<String>,
    #[serde(default)]
    pub app_code: Option<String>,
    #[serde(default)]
    pub install_id: Option<String>,
    /// A workspace member calling through the MCP server instead of a key:
    /// its scope rule replaces the key's (see [`MemberScopes`]).
    #[serde(skip)]
    pub member: Option<MemberScopes>,
}

/// The scope rule of a `/v1` caller that is a workspace member rather than a
/// key: the MCP server's tools (`apps/workers/mcp-server`), whose copy of
/// these routes checks the member's effective permissions, by the request's
/// method, in place of a key's scopes (its `src/api/lib/scopes.ts`).
pub trait MemberScopeRule: Send + Sync {
    /// `requireScope(scope)` on `method` at the matched route (Hono's
    /// pattern, `/v1/reach/campaigns/:id/launch`): `Err(message)` is the 403.
    fn require(
        &self,
        scope: &str,
        method: &http::Method,
        route: Option<&str>,
    ) -> Result<(), String>;
    /// `hasScope(session.scopes, scope)` inside a route.
    fn holds(&self, scope: &str) -> bool;
    /// The member's effective permissions, for a route whose answer follows
    /// what the member may see in the app (`/v1/analytics`); `None` when the
    /// rule has none to give, which such a route refuses.
    fn grants(&self) -> Option<&Grants> {
        None
    }
    /// Whether the member calls through the MCP server rather than a key.
    fn through_mcp(&self) -> bool {
        false
    }
}

/// The member's scope rule, carried on its [`ApiSession`].
#[derive(Clone)]
pub struct MemberScopes(pub std::sync::Arc<dyn MemberScopeRule>);

impl std::fmt::Debug for MemberScopes {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str("MemberScopes")
    }
}

fn free_tier() -> String {
    "free".to_owned()
}

impl ApiSession {
    /// The actor of the request: the key's owner, else the key itself
    /// (`session.userId ?? session.keyId`), as entity events record it.
    pub fn actor(&self) -> &str {
        self.user_id.as_deref().unwrap_or(&self.key_id)
    }

    pub fn has_scope(&self, required: &str) -> bool {
        match &self.member {
            Some(member) => member.0.holds(required),
            None => has_scope(&self.scopes, required),
        }
    }
}

/// Scopes a key holds only when granted by name: neither `*` nor
/// `<namespace>:*` covers them (ADR API-011).
pub(crate) const NAMED_ONLY_SCOPES: [&str; 4] = [
    "agents:connect",
    "mail_messages:send",
    "reach_inbox:reply",
    "bound_campaigns:send",
];

/// `hasScope(scopes, required)`: the scope itself, `*` (except a named-only
/// scope) or `<namespace>:*`.
pub fn has_scope<S: AsRef<str>>(scopes: &[S], required: &str) -> bool {
    let holds = |scope: &str| scopes.iter().any(|held| held.as_ref() == scope);
    if holds(required) {
        return true;
    }
    if NAMED_ONLY_SCOPES.contains(&required) {
        return false;
    }
    if holds("*") {
        return true;
    }
    let namespace = required.split(':').next().unwrap_or_default();
    !namespace.is_empty() && holds(&format!("{namespace}:*"))
}

/// `error.unauthorized(c, message)`.
pub(crate) fn unauthorized(message: &str) -> ApiError {
    ApiError::new(StatusCode::UNAUTHORIZED, "UNAUTHORIZED", message)
}

/// `error.forbidden(c, message)`.
pub(crate) fn forbidden(message: impl Into<String>) -> ApiError {
    ApiError::new(StatusCode::FORBIDDEN, "FORBIDDEN", message)
}

/// The error handler's answer to anything unexpected.
pub(crate) fn internal() -> ApiError {
    ApiError::new(
        StatusCode::INTERNAL_SERVER_ERROR,
        "INTERNAL_ERROR",
        "An internal server error occurred",
    )
}

/// `error.internal(c, message)`: a route's own 500.
pub(crate) fn internal_with(message: impl Into<String>) -> ApiError {
    ApiError::new(StatusCode::INTERNAL_SERVER_ERROR, "INTERNAL_ERROR", message)
}

/// `error.badRequest(c, message)`.
pub(crate) fn bad_request(message: impl Into<String>) -> ApiError {
    ApiError::new(StatusCode::BAD_REQUEST, "BAD_REQUEST", message)
}

/// `error.notFound(c, resource, id)`.
pub(crate) fn not_found(resource: &str, id: &str) -> ApiError {
    ApiError::new(
        StatusCode::NOT_FOUND,
        "NOT_FOUND",
        format!("{resource} with ID '{id}' not found"),
    )
}

/// `error.notFound(c, resource)`: a resource without an id.
pub(crate) fn not_found_resource(resource: &str) -> ApiError {
    ApiError::new(
        StatusCode::NOT_FOUND,
        "NOT_FOUND",
        format!("{resource} not found"),
    )
}

/// `error.conflict(c, message)`.
pub(crate) fn conflict(message: impl Into<String>) -> ApiError {
    ApiError::new(StatusCode::CONFLICT, "CONFLICT", message)
}

/// A database failure as the error handler answers it: a moved workspace
/// database is a retryable 503, anything else the generic 500.
pub(crate) fn database_error(error: &(dyn std::error::Error + 'static)) -> ApiError {
    if weldsuite_db::pg_errors::classify_moved_database_error(error).is_some() {
        return ApiError::workspace_moving();
    }
    tracing::error!(%error, "external-api: unhandled database error");
    internal()
}

/// `requireScope(scope)` as a route layer: no session is 401, a key without
/// the scope 403 `Missing required scope: <scope>`.
pub(crate) async fn require_scope(
    State(scope): State<&'static str>,
    request: Request,
    next: Next,
) -> Response {
    match request.extensions().get::<ApiSession>() {
        None => unauthorized("Unauthorized").into_response(),
        Some(ApiSession {
            member: Some(member),
            ..
        }) => {
            let route = request
                .extensions()
                .get::<axum::extract::MatchedPath>()
                .map(|path| hono_pattern(path.as_str()));
            match member.0.require(scope, request.method(), route.as_deref()) {
                Ok(()) => next.run(request).await,
                Err(message) => forbidden(message).into_response(),
            }
        }
        Some(session) if !session.has_scope(scope) => {
            forbidden(format!("Missing required scope: {scope}")).into_response()
        }
        Some(_) => next.run(request).await,
    }
}

/// An axum route (`/v1/reach/campaigns/{id}/launch`) as Hono writes it
/// (`/v1/reach/campaigns/:id/launch`).
fn hono_pattern(path: &str) -> String {
    path.split('/')
        .map(
            |segment| match segment.strip_prefix('{').and_then(|s| s.strip_suffix('}')) {
                Some(name) => format!(":{}", name.trim_start_matches('*')),
                None => segment.to_owned(),
            },
        )
        .collect::<Vec<_>>()
        .join("/")
}

/// Who is asking: the key's session and the workspace's tenant database.
/// (An object group that publishes entity events builds its
/// `EventContext::from_ids(workspace, clerk org, session.actor())` from it:
/// a workspace key's events are the key's own, `userId ?? keyId`.)
pub(crate) struct Key {
    pub(crate) session: ApiSession,
    pub(crate) db: PgPool,
}

impl<S: Send + Sync> FromRequestParts<S> for Key {
    type Rejection = ApiError;

    fn from_request_parts(
        parts: &mut Parts,
        _state: &S,
    ) -> impl Future<Output = Result<Self, Self::Rejection>> + Send {
        let session = parts.extensions.get::<ApiSession>().cloned();
        let tenant = parts.extensions.get::<Tenant>().cloned();
        let key = match (session, tenant) {
            (Some(session), Some(tenant)) => Ok(Self {
                db: tenant.db,
                session,
            }),
            (None, _) => Err(unauthorized("Unauthorized")),
            (Some(_), None) => {
                tracing::error!("external-api: a /v1 route without the tenant database");
                Err(internal())
            }
        };
        std::future::ready(key)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn scopes_follow_has_scope() {
        assert!(has_scope(&["crm:read"], "crm:read"));
        assert!(!has_scope(&["crm:read"], "crm:write"));
        assert!(has_scope(&["*"], "tickets:write"));
        assert!(has_scope(&["tickets:*"], "tickets:write"));
        assert!(!has_scope(&["tickets:*"], "people:read"));
        // Named-only scopes need their own grant.
        assert!(!has_scope(&["*"], "mail_messages:send"));
        assert!(!has_scope(&["mail_messages:*"], "mail_messages:send"));
        assert!(has_scope(&["mail_messages:send"], "mail_messages:send"));
        assert!(!has_scope(&["*"], "reach_inbox:reply"));
        assert!(has_scope(&["reach_inbox:reply"], "reach_inbox:reply"));
        assert!(!has_scope::<&str>(&[], "people:read"));
    }

    /// ADR BOUND-008: scheduling a campaign is granted by name only.
    #[test]
    fn scheduling_a_bound_campaign_is_named_only() {
        let send = "bound_campaigns:send";
        assert!(!has_scope(&["*"], send));
        assert!(!has_scope(&["bound_campaigns:*"], send));
        assert!(!has_scope(
            &["bound_campaigns:write", "bound_campaigns:read"],
            send
        ));
        assert!(has_scope(&[send], send));
        assert!(has_scope(&["*", send], send));
        // The drafts and the reads stay with the broad grants.
        assert!(has_scope(&["*"], "bound_campaigns:write"));
        assert!(has_scope(&["bound_campaigns:*"], "bound_campaigns:write"));
        assert!(has_scope(&["bound_campaigns:*"], "bound_campaigns:read"));
        assert!(NAMED_ONLY_SCOPES.contains(&send));
    }

    #[test]
    fn sessions_read_the_typescript_shape() {
        let session: ApiSession = serde_json::from_value(serde_json::json!({
            "keyId": "key_test",
            "keyType": "workspace",
            "workspaceId": "ws_test",
            "userId": null,
            "scopes": ["*"],
            "tier": "enterprise",
            "databaseUrl": null,
            "licensedApps": null,
        }))
        .expect("session");
        assert_eq!(session.key_type, KeyType::Workspace);
        assert_eq!(session.actor(), "key_test");
        assert!(!session.read_only);
    }
}
