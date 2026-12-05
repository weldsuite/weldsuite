//! `/internal/licence`: the install's licence (ADR OPS-028) for the admin
//! console's licence page, server to server. Not behind a session: the
//! console sends the server's `OUTBOUND_ADMIN_SECRET` as `x-admin-secret`
//! (the console's key to this server's staff API, named after its first
//! use, `/internal/outbound`) and the acting admin as `x-admin-email`. The
//! rules are `weldsuite licence`'s (`weldsuite_staff_domain::licence`), so
//! only an active non-viewer staff member applies a licence, and every
//! change is audited.
//!
//! - `GET  /`  `{ data: LicenceView }`: state, source, the licence, seats
//!   in use
//! - `POST /`  `{ token, reason }`: applies it; `{ data: LicenceView }`.
//!   400 `VALIDATION_ERROR`, 403 `FORBIDDEN` (not staff, or a viewer), 409
//!   `LICENCE_FROM_ENVIRONMENT` (`WELDSUITE_LICENCE` is in force), 422
//!   `LICENCE_INVALID`.

use std::sync::Arc;

use axum::Router;
use axum::body::Bytes;
use axum::extract::State;
use axum::response::{IntoResponse, Response};
use axum::routing::get;
use http::{HeaderMap, StatusCode};
use serde_json::Value;
use sha2::{Digest, Sha256};
use time::OffsetDateTime;
use weldsuite_db::Workspaces;
use weldsuite_kit::validation::json_body;
use weldsuite_kit::{ApiError, Data};
use weldsuite_staff_domain::StaffError;
use weldsuite_staff_domain::licence::{self, LicenceChangeError};

/// A short secret is a misconfiguration, not a credential.
const MIN_SECRET_LENGTH: usize = 32;

/// The longest body accepted: a token is well under 1 KiB.
const MAX_BODY: usize = 32 * 1024;

#[derive(Clone)]
pub(crate) struct LicenceApi {
    pub(crate) workspaces: Arc<Workspaces>,
    /// `OUTBOUND_ADMIN_SECRET`.
    pub(crate) secret: Option<Arc<str>>,
}

pub(crate) fn routes<S>(api: LicenceApi) -> Router<S>
where
    S: Clone + Send + Sync + 'static,
{
    Router::new()
        .route("/", get(show).post(apply))
        .with_state(api)
}

fn error(status: StatusCode, code: &'static str, message: impl Into<String>) -> Response {
    ApiError::new(status, code, message.into()).into_response()
}

/// The acting admin's email, or the refusal: 503 without a (long enough)
/// secret, 401 on a wrong one, 400 without the admin.
fn admin(api: &LicenceApi, headers: &HeaderMap) -> Result<String, Box<Response>> {
    let Some(expected) = api
        .secret
        .as_deref()
        .filter(|secret| secret.chars().count() >= MIN_SECRET_LENGTH)
    else {
        return Err(Box::new(error(
            StatusCode::SERVICE_UNAVAILABLE,
            "NOT_CONFIGURED",
            "The admin API is not configured",
        )));
    };
    let provided = headers
        .get("x-admin-secret")
        .and_then(|v| v.to_str().ok())
        .unwrap_or_default();
    // Constant time: both sides hashed to equal length first.
    let (a, b) = (
        Sha256::digest(provided.as_bytes()),
        Sha256::digest(expected.as_bytes()),
    );
    if a.iter()
        .zip(b.iter())
        .fold(0_u8, |acc, (x, y)| acc | (x ^ y))
        != 0
    {
        return Err(Box::new(error(
            StatusCode::UNAUTHORIZED,
            "UNAUTHORIZED",
            "Unauthorized",
        )));
    }
    headers
        .get("x-admin-email")
        .and_then(|v| v.to_str().ok())
        .map(|v| v.trim().to_lowercase())
        .filter(|email| !email.is_empty() && email.len() <= 255 && email.contains('@'))
        .ok_or_else(|| {
            Box::new(error(
                StatusCode::BAD_REQUEST,
                "BAD_REQUEST",
                "x-admin-email must identify the acting admin",
            ))
        })
}

fn failed(error: &StaffError) -> Response {
    match error {
        StaffError::Refused(message) => error_response(StatusCode::FORBIDDEN, "FORBIDDEN", message),
        StaffError::Database(db_error) => {
            tracing::error!(error = %weldsuite_db::db_error_text(db_error), "licence api: database");
            ApiError::internal().into_response()
        }
    }
}

fn error_response(status: StatusCode, code: &'static str, message: &str) -> Response {
    error(status, code, message.to_owned())
}

async fn view(api: &LicenceApi) -> Response {
    let now = OffsetDateTime::now_utc();
    match licence::view(
        api.workspaces.master(),
        api.workspaces.install_licence(),
        now,
    )
    .await
    {
        Ok(view) => Data(view.to_json()).into_response(),
        Err(error) => failed(&error),
    }
}

async fn show(State(api): State<LicenceApi>, headers: HeaderMap) -> Response {
    if let Err(refusal) = admin(&api, &headers) {
        return *refusal;
    }
    view(&api).await
}

async fn apply(State(api): State<LicenceApi>, headers: HeaderMap, body: Bytes) -> Response {
    let email = match admin(&api, &headers) {
        Ok(email) => email,
        Err(refusal) => return *refusal,
    };
    if body.len() > MAX_BODY {
        return error(
            StatusCode::PAYLOAD_TOO_LARGE,
            "PAYLOAD_TOO_LARGE",
            "The request body is too large",
        );
    }
    // The shared JSON reader every route uses: an untyped tree, of which only
    // the two strings below are read.
    let content_type = headers
        .get(http::header::CONTENT_TYPE)
        .and_then(|value| value.to_str().ok());
    let Ok(body) = json_body(content_type, &body) else {
        return ApiError::bad_request("Invalid request body").into_response();
    };
    let text = |field: &str| body.get(field).and_then(Value::as_str).map(str::trim);
    let token = text("token").unwrap_or_default();
    let reason = text("reason").unwrap_or_default();
    if token.is_empty() {
        return error(
            StatusCode::BAD_REQUEST,
            "VALIDATION_ERROR",
            "Paste the licence: it starts with wsl1.",
        );
    }
    if reason.chars().count() < 3 {
        return error(
            StatusCode::BAD_REQUEST,
            "VALIDATION_ERROR",
            "Give a reason of at least 3 characters",
        );
    }
    let install = api.workspaces.install_licence();
    let applied = licence::apply(
        api.workspaces.master(),
        install,
        &email,
        token,
        reason,
        false,
        OffsetDateTime::now_utc(),
    )
    .await;
    match applied {
        Ok(_) => {
            install.forget();
            view(&api).await
        }
        Err(LicenceChangeError::FromEnvironment) => error(
            StatusCode::CONFLICT,
            "LICENCE_FROM_ENVIRONMENT",
            LicenceChangeError::FromEnvironment.to_string(),
        ),
        Err(LicenceChangeError::Invalid(why)) => error(
            StatusCode::UNPROCESSABLE_ENTITY,
            "LICENCE_INVALID",
            LicenceChangeError::Invalid(why).to_string(),
        ),
        Err(LicenceChangeError::Staff(staff)) => failed(&staff),
    }
}

#[cfg(test)]
mod tests {
    use axum::body::Body;
    use http::Request;
    use http_body_util::BodyExt as _;
    use tower::ServiceExt as _;
    use weldsuite_db::{Keyring, WorkspaceConfig};

    use super::*;

    const SECRET: &str = "0123456789abcdef0123456789abcdef";

    fn api(secret: Option<&str>) -> Router {
        let master = sqlx::postgres::PgPoolOptions::new()
            .connect_lazy("postgres://u:p@127.0.0.1:1/db")
            .expect("url");
        routes(LicenceApi {
            workspaces: Arc::new(Workspaces::new(
                master,
                Keyring::default(),
                WorkspaceConfig::default(),
            )),
            secret: secret.map(Arc::from),
        })
    }

    async fn call(router: Router, request: Request<Body>) -> (u16, serde_json::Value) {
        let response = router.oneshot(request).await.expect("response");
        let status = response.status().as_u16();
        let bytes = response
            .into_body()
            .collect()
            .await
            .expect("body")
            .to_bytes();
        (
            status,
            serde_json::from_slice(&bytes).unwrap_or(serde_json::Value::Null),
        )
    }

    fn post(secret: &str, email: Option<&str>, body: &str) -> Request<Body> {
        let mut request = Request::post("/")
            .header("x-admin-secret", secret)
            .header("content-type", "application/json");
        if let Some(email) = email {
            request = request.header("x-admin-email", email);
        }
        request.body(Body::from(body.to_owned())).expect("request")
    }

    #[tokio::test]
    async fn the_console_must_prove_itself() {
        let (status, body) = call(
            api(None),
            Request::get("/").body(Body::empty()).expect("request"),
        )
        .await;
        assert_eq!(
            (status, body["error"]["code"].as_str()),
            (503, Some("NOT_CONFIGURED"))
        );
        let (status, _) = call(api(Some("short")), post("short", Some("a@b.eu"), "{}")).await;
        assert_eq!(status, 503);
        let (status, _) = call(api(Some(SECRET)), post("wrong", Some("a@b.eu"), "{}")).await;
        assert_eq!(status, 401);
        let (status, body) = call(api(Some(SECRET)), post(SECRET, None, "{}")).await;
        assert_eq!(
            (status, body["error"]["code"].as_str()),
            (400, Some("BAD_REQUEST"))
        );
    }

    #[tokio::test]
    async fn apply_checks_its_body_first() {
        let (status, body) = call(
            api(Some(SECRET)),
            post(SECRET, Some("ops@example.eu"), r#"{"reason":"renewal"}"#),
        )
        .await;
        assert_eq!(
            (status, body["error"]["code"].as_str()),
            (400, Some("VALIDATION_ERROR"))
        );
        let (status, body) = call(
            api(Some(SECRET)),
            post(
                SECRET,
                Some("ops@example.eu"),
                r#"{"token":"wsl1.a.b","reason":"x"}"#,
            ),
        )
        .await;
        assert_eq!(
            (status, body["error"]["code"].as_str()),
            (400, Some("VALIDATION_ERROR"))
        );
        let (status, _) = call(
            api(Some(SECRET)),
            post(SECRET, Some("ops@example.eu"), "not json"),
        )
        .await;
        assert_eq!(status, 400);
    }
}
