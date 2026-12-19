//! `POST /v1/user-apps/git-deploys/{code}`: a GitHub Actions workflow in the
//! repository connected to an app deploys a version with the run's OIDC
//! token instead of an API key (ADR APPS-012). The route checks its own
//! credential, so it is mounted before authentication, like `/v1/oauth`.
//! `GET /v1/user-apps/git-deploys` names the audience the token must be for:
//! the install's canonical API origin, which a client calling the API by
//! another of the install's names (`api.<domain>` beside `app.<domain>`)
//! can't guess.
//!
//! The token must be GitHub's, for this server's API origin, and from a run
//! of the connected workflow file on the connected branch of the connected
//! repository; the first deploy pins the repository's GitHub id, so a
//! repository later created under the same name cannot deploy. The member
//! who connected the repository must still be allowed to develop apps in the
//! app's workspace: the version is theirs. A token deploys once.

use std::sync::OnceLock;
use std::time::Duration;

use axum::Json;
use axum::extract::{Path, Request, State};
use axum::response::{IntoResponse, Response};
use http::StatusCode;
use sea_orm::sea_query::Expr;
use sea_orm::{ColumnTrait, EntityTrait, QueryFilter};
use serde_json::{Map, Value, json};
use weldsuite_auth::{OidcSettings, SessionVerifier};
use weldsuite_db::{TenantPermissionQueries, orm};
use weldsuite_events::EventContext;
use weldsuite_kit::ApiError;
use weldsuite_permissions::{Grants, has_app_permission, resolve_effective_permissions};
use weldsuite_ports::{DynCache, StorageBuckets};
use weldsuite_schema::master::user_apps;

use crate::session::{forbidden, internal, internal_with, unauthorized};
use crate::user_apps::{NewVersion, VersionStore, parse_upload, respond, store_version, text};
use crate::{ExternalApiState, RequestApiCache, master_db};

/// Where the routes live, for the layers that let them through unauthenticated.
const GIT_DEPLOYS_PATH: &str = "/v1/user-apps/git-deploys";

/// Whether `path` is one of the Git deploy routes.
pub(crate) fn is_git_deploy_path(path: &str) -> bool {
    path.strip_prefix(GIT_DEPLOYS_PATH)
        .is_some_and(|rest| rest.is_empty() || rest.starts_with('/'))
}

/// GitHub Actions' token issuer.
const GITHUB_ISSUER: &str = "https://token.actions.githubusercontent.com";

/// The settings naming this server's public API origin, which a run asks
/// GitHub for as its token's audience.
const AUDIENCE_SETTINGS: [&str; 2] = ["PUBLIC_API_URL", "APP_API_PUBLIC_URL"];

/// The permission the connecting member must still hold.
const DEVELOP: &str = "weldapps:develop";

/// How long a used token's id is remembered: past the token's lifetime.
const USED_TOKEN_TTL: Duration = Duration::from_hours(1);

const NOT_CONNECTED: &str = "This app is not connected to the workflow's repository";

/// The pinned GitHub id no longer matches: only disconnecting clears the pin,
/// since connecting the same name again keeps it (`connect_git` in core-apps).
const REPLACED: &str = "The connected repository was deleted or replaced since its first deploy. If you trust the new one, disconnect it under Deploy from GitHub and connect it again";

/// What GitHub's token says about the run.
#[derive(Debug, PartialEq, Eq)]
struct Run<'a> {
    /// `owner/name`.
    repository: &'a str,
    repository_id: &'a str,
    /// `refs/heads/<branch>` for a branch.
    git_ref: &'a str,
    /// `owner/name/.github/workflows/<file>@<ref>`: the workflow that ran.
    workflow_ref: &'a str,
    /// The commit, 40 hex digits.
    sha: &'a str,
    /// The token's id.
    jti: &'a str,
}

impl<'a> Run<'a> {
    fn from_claims(claims: &'a Map<String, Value>) -> Option<Self> {
        let claim = |key: &str| {
            claims
                .get(key)
                .and_then(Value::as_str)
                .filter(|value| !value.is_empty())
        };
        let run = Self {
            repository: claim("repository")?,
            repository_id: claim("repository_id")?,
            git_ref: claim("ref")?,
            workflow_ref: claim("workflow_ref")?,
            sha: claim("sha")?,
            jti: claim("jti")?,
        };
        let is_commit = run.sha.len() == 40 && run.sha.bytes().all(|byte| byte.is_ascii_hexdigit());
        let is_id = run.repository_id.len() <= 30
            && run.repository_id.bytes().all(|byte| byte.is_ascii_digit());
        (is_commit && is_id).then_some(run)
    }
}

/// The connection on the app's row.
#[derive(Debug)]
struct Connection<'a> {
    repository: &'a str,
    /// Pinned by the first deploy.
    repository_id: Option<&'a str>,
    branch: &'a str,
    workflow: &'a str,
}

impl<'a> Connection<'a> {
    fn of(app: &'a Value) -> Option<Self> {
        let field = |key: &str| {
            app.get(key)
                .and_then(Value::as_str)
                .filter(|value| !value.is_empty())
        };
        Some(Self {
            repository: field("gitRepository")?,
            repository_id: field("gitRepositoryId"),
            branch: field("gitBranch")?,
            workflow: field("gitWorkflow")?,
        })
    }
}

/// Why the run may not deploy over the connection, if it may not. Owner and
/// repository names are matched without case, as GitHub does; the branch and
/// the workflow file exactly.
fn refusal(connection: &Connection<'_>, run: &Run<'_>) -> Option<&'static str> {
    if !run.repository.eq_ignore_ascii_case(connection.repository) {
        return Some(NOT_CONNECTED);
    }
    if connection
        .repository_id
        .is_some_and(|id| id != run.repository_id)
    {
        return Some(REPLACED);
    }
    if run.git_ref != format!("refs/heads/{}", connection.branch) {
        return Some("Only the connected branch deploys this app");
    }
    let expected = format!(".github/workflows/{}@{}", connection.workflow, run.git_ref);
    let ran = run.workflow_ref.split_once('/').and_then(|(owner, rest)| {
        rest.split_once('/')
            .map(|(name, path)| (format!("{owner}/{name}"), path))
    });
    match ran {
        Some((repository, path))
            if repository.eq_ignore_ascii_case(connection.repository) && path == expected =>
        {
            None
        }
        _ => Some("Only the connected workflow deploys this app"),
    }
}

/// This server's API origin, which a run's token must be for.
fn audience(state: &ExternalApiState, request: &Request) -> Option<String> {
    let request_env = request.extensions().get::<weldsuite_kit::RequestEnv>();
    AUDIENCE_SETTINGS.iter().find_map(|key| {
        request_env
            .map_or_else(
                || state.env.get(*key).cloned(),
                |env| env.0.get(*key).cloned(),
            )
            .map(|value| value.trim().trim_end_matches('/').to_owned())
            .filter(|value| !value.is_empty())
    })
}

/// The verifier of GitHub's tokens for `audience`, built once: its keys are
/// fetched on the first deploy and kept.
fn github(audience: &str) -> Result<&'static SessionVerifier, ApiError> {
    static VERIFIER: OnceLock<SessionVerifier> = OnceLock::new();
    if let Some(verifier) = VERIFIER.get() {
        return Ok(verifier);
    }
    let verifier =
        SessionVerifier::oidc(OidcSettings::new(GITHUB_ISSUER, vec![audience.to_owned()]))
            .map_err(|error| {
                tracing::error!(%error, "external-api: GitHub token verifier not built");
                internal()
            })?;
    Ok(VERIFIER.get_or_init(|| verifier))
}

fn now_seconds() -> u64 {
    u64::try_from(time::OffsetDateTime::now_utc().unix_timestamp()).unwrap_or_default()
}

/// Mark the token used; `false` when it already was.
async fn first_use(cache: Option<&dyn DynCache>, jti: &str) -> bool {
    let Some(cache) = cache else {
        return true;
    };
    let key = format!("uagit:jti:{jti}");
    match cache.get_boxed(&key).await {
        Ok(Some(_)) => false,
        Ok(None) => {
            if let Err(error) = cache.put_boxed(&key, "1", Some(USED_TOKEN_TTL)).await {
                tracing::warn!(%error, "external-api: used GitHub token not remembered");
            }
            true
        }
        Err(error) => {
            tracing::warn!(%error, "external-api: used GitHub tokens not read");
            true
        }
    }
}

/// Whether `member` may still develop apps in the workspace whose tenant
/// database is `tenant`.
async fn may_develop(tenant: &weldsuite_db::Tenant, member: &str) -> Result<bool, ApiError> {
    let queries = TenantPermissionQueries::new(tenant.db.clone());
    let resolved = resolve_effective_permissions(&queries, member)
        .await
        .map_err(|error| {
            tracing::error!(%error, "external-api: connecting member's permissions not resolved");
            internal()
        })?;
    if resolved.role.is_empty() {
        return Ok(false);
    }
    let grants = Grants {
        permissions: resolved.permissions,
        denies: resolved.denies,
    };
    Ok(has_app_permission(&grants, DEVELOP, None))
}

/// `POST /git-deploys/{code}`.
/// `GET /v1/user-apps/git-deploys`: what a run asks GitHub for.
pub(crate) async fn describe(State(state): State<ExternalApiState>, request: Request) -> Response {
    match audience(&state, &request) {
        Some(audience) => (
            StatusCode::OK,
            Json(json!({ "data": { "issuer": GITHUB_ISSUER, "audience": audience } })),
        )
            .into_response(),
        None => respond(Err(not_configured())),
    }
}

fn not_configured() -> ApiError {
    ApiError::unavailable("Deploying from GitHub is not configured on this server")
}

pub(crate) async fn deploy(
    State(state): State<ExternalApiState>,
    Path(code): Path<String>,
    request: Request,
) -> Response {
    respond(run(state, code, request).await)
}

#[allow(clippy::too_many_lines)] // the checks in the order the module docs give them
async fn run(
    state: ExternalApiState,
    code: String,
    request: Request,
) -> Result<Response, ApiError> {
    let audience = audience(&state, &request).ok_or_else(not_configured)?;
    let token = request
        .headers()
        .get(http::header::AUTHORIZATION)
        .and_then(|value| value.to_str().ok())
        .and_then(|value| value.strip_prefix("Bearer "))
        .map(str::trim)
        .filter(|token| !token.is_empty())
        .map(str::to_owned)
        .ok_or_else(|| unauthorized("A GitHub Actions OIDC token is required"))?;
    let verified = github(&audience)?
        .verify_with_claims(&token, now_seconds())
        .await
        .map_err(|error| {
            tracing::info!(%error, "external-api: GitHub token refused");
            unauthorized("Invalid GitHub Actions token")
        })?;
    let claims = verified.claims;
    let run = Run::from_claims(&claims)
        .ok_or_else(|| unauthorized("The GitHub Actions token does not describe a run"))?;
    let master = master_db(&state, request.extensions());
    let cache = match request.extensions().get::<RequestApiCache>() {
        Some(RequestApiCache(cache)) => cache.clone(),
        None => state.cache.clone(),
    };
    let storage = request
        .extensions()
        .get::<StorageBuckets>()
        .and_then(|buckets| buckets.public.clone())
        .or_else(|| state.public_files.clone())
        .ok_or_else(|| internal_with("Bundle storage is not configured"))?;
    let row = user_apps::Entity::find()
        .filter(user_apps::Column::Code.eq(code.as_str()))
        .filter(user_apps::Column::DeletedAt.is_null())
        .one(&orm(&master))
        .await
        .map_err(|error| crate::session::database_error(&error))?;
    let app = match row {
        Some(row) => serde_json::to_value(row).map_err(|_| internal())?,
        None => return Err(forbidden(NOT_CONNECTED)),
    };
    let connection = Connection::of(&app).ok_or_else(|| forbidden(NOT_CONNECTED))?;
    if let Some(reason) = refusal(&connection, &run) {
        return Err(forbidden(reason));
    }
    let pin = connection.repository_id.is_none();
    let member = text(&app, "gitConnectedBy").to_owned();
    let workspace_id = text(&app, "ownerWorkspaceId").to_owned();
    let tenant = state
        .workspaces
        .tenant(&workspace_id)
        .await
        .map_err(|error| {
            tracing::warn!(%error, "external-api: app's workspace not resolved");
            internal()
        })?;
    if member.is_empty() || !may_develop(&tenant, &member).await? {
        return Err(forbidden(
            "The member who connected the repository may no longer develop apps in this workspace: connect it again",
        ));
    }
    if !first_use(cache.as_deref(), run.jti).await {
        return Err(unauthorized("This GitHub Actions token was already used"));
    }
    if pin {
        user_apps::Entity::update_many()
            .col_expr(
                user_apps::Column::GitRepositoryId,
                Expr::value(run.repository_id),
            )
            .filter(user_apps::Column::Id.eq(text(&app, "id")))
            .filter(user_apps::Column::GitRepositoryId.is_null())
            .exec(&orm(&master))
            .await
            .map_err(|error| crate::session::database_error(&error))?;
    }
    let commit = run.sha.to_owned();
    let upload = parse_upload(request, &code).await?;
    let stored = store_version(
        &VersionStore {
            master: &master,
            storage: storage.as_ref(),
            cache: cache.as_deref(),
            events: &state.events,
            context: EventContext::from_ids(&workspace_id, tenant.clerk_org_id.as_deref(), &member),
        },
        NewVersion {
            app: &app,
            upload,
            created_by: &member,
            git_commit: Some(&commit),
        },
    )
    .await?;
    Ok((StatusCode::CREATED, Json(json!({ "data": stored }))).into_response())
}

#[cfg(test)]
mod tests {
    use super::*;

    const SHA: &str = "0a1b2c3d4e5f60718293a4b5c6d7e8f901234567";

    #[test]
    fn only_the_git_deploy_routes_skip_authentication() {
        assert!(is_git_deploy_path("/v1/user-apps/git-deploys"));
        assert!(is_git_deploy_path("/v1/user-apps/git-deploys/weldcoach"));
        assert!(!is_git_deploy_path("/v1/user-apps/git-deploysx"));
        assert!(!is_git_deploy_path("/v1/user-apps/uapp_1/versions"));
    }

    fn claims(workflow_ref: &str, git_ref: &str) -> Map<String, Value> {
        json!({
            "repository": "WeldSuite/WeldCoach",
            "repository_id": "123456",
            "ref": git_ref,
            "workflow_ref": workflow_ref,
            "sha": SHA,
            "jti": "token-1",
        })
        .as_object()
        .cloned()
        .expect("an object")
    }

    fn connection(repository_id: Option<&str>) -> Connection<'_> {
        Connection {
            repository: "weldsuite/weldcoach",
            repository_id,
            branch: "main",
            workflow: "deploy-weld-app.yml",
        }
    }

    const MAIN_WORKFLOW: &str =
        "WeldSuite/WeldCoach/.github/workflows/deploy-weld-app.yml@refs/heads/main";

    #[test]
    fn the_connected_workflow_on_the_connected_branch_deploys() {
        let claims = claims(MAIN_WORKFLOW, "refs/heads/main");
        let run = Run::from_claims(&claims).expect("a run");
        assert_eq!(refusal(&connection(None), &run), None);
        assert_eq!(refusal(&connection(Some("123456")), &run), None);
    }

    #[test]
    fn anything_else_is_refused() {
        let main = claims(MAIN_WORKFLOW, "refs/heads/main");
        let run = Run::from_claims(&main).expect("a run");
        // Another repository under the connected name.
        assert_eq!(refusal(&connection(Some("999")), &run), Some(REPLACED));
        // Another repository.
        let other = Connection {
            repository: "weldsuite/other",
            ..connection(None)
        };
        assert_eq!(refusal(&other, &run), Some(NOT_CONNECTED));

        // Another branch, a pull request, a tag.
        for git_ref in ["refs/heads/dev", "refs/pull/4/merge", "refs/tags/main"] {
            let workflow =
                format!("WeldSuite/WeldCoach/.github/workflows/deploy-weld-app.yml@{git_ref}");
            let claims = claims(&workflow, git_ref);
            let run = Run::from_claims(&claims).expect("a run");
            assert!(refusal(&connection(None), &run).is_some(), "{git_ref}");
        }

        // Another workflow file, or one of another repository's.
        for workflow in [
            "WeldSuite/WeldCoach/.github/workflows/other.yml@refs/heads/main",
            "WeldSuite/Fork/.github/workflows/deploy-weld-app.yml@refs/heads/main",
            "WeldSuite/WeldCoach/.github/workflows/Deploy-Weld-App.yml@refs/heads/main",
        ] {
            let claims = claims(workflow, "refs/heads/main");
            let run = Run::from_claims(&claims).expect("a run");
            assert_eq!(
                refusal(&connection(None), &run),
                Some("Only the connected workflow deploys this app"),
                "{workflow}"
            );
        }
    }

    #[test]
    fn a_token_without_a_run_is_not_one() {
        let mut bad = claims(MAIN_WORKFLOW, "refs/heads/main");
        bad.insert("sha".to_owned(), json!("not-a-commit"));
        assert_eq!(Run::from_claims(&bad), None);
        let mut bad = claims(MAIN_WORKFLOW, "refs/heads/main");
        bad.remove("jti");
        assert_eq!(Run::from_claims(&bad), None);
        let mut bad = claims(MAIN_WORKFLOW, "refs/heads/main");
        bad.insert("repository_id".to_owned(), json!("12a"));
        assert_eq!(Run::from_claims(&bad), None);
    }

    #[test]
    fn a_connection_needs_its_repository_branch_and_workflow() {
        let app = json!({
            "gitRepository": "weldsuite/weldcoach",
            "gitBranch": "main",
            "gitWorkflow": "deploy-weld-app.yml",
            "gitRepositoryId": null,
        });
        let connection = Connection::of(&app).expect("a connection");
        assert_eq!(connection.repository_id, None);
        assert!(Connection::of(&json!({ "gitRepository": null })).is_none());
    }
}
