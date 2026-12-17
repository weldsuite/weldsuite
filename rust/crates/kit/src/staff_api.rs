//! The admin console's key to this server's staff API (`/internal/*`), server
//! to server: the console sends the server's `OUTBOUND_ADMIN_SECRET` as
//! `x-admin-secret` (named after its first use, `/internal/outbound`) and the
//! signed-in admin as `x-admin-email`. [`acting_admin`] checks both.

use axum::response::{IntoResponse, Response};
use http::{HeaderMap, StatusCode};
use sha2::{Digest, Sha256};

use crate::ApiError;
use crate::validation::Format;

/// A short secret is a misconfiguration, not a credential.
pub const MIN_SECRET_LENGTH: usize = 32;

/// The acting admin's email, lowercased, or the refusal: 503
/// `NOT_CONFIGURED` without a secret of at least [`MIN_SECRET_LENGTH`]
/// characters, 401 `UNAUTHORIZED` on a wrong or missing one, 400
/// `BAD_REQUEST` without a valid `x-admin-email`.
pub fn acting_admin(expected: Option<&str>, headers: &HeaderMap) -> Result<String, Box<Response>> {
    // Each message is a literal at its `ApiError::new`, so `pnpm rust:i18n`
    // lists it for translation.
    let Some(expected) = expected
        .filter(|secret| secret.chars().map(char::len_utf16).sum::<usize>() >= MIN_SECRET_LENGTH)
    else {
        return Err(Box::new(
            ApiError::new(
                StatusCode::SERVICE_UNAVAILABLE,
                "NOT_CONFIGURED",
                "The admin API is not configured",
            )
            .into_response(),
        ));
    };
    let provided = headers
        .get("x-admin-secret")
        .and_then(|value| value.to_str().ok())
        .unwrap_or_default();
    if !same_secret(provided, expected) {
        return Err(Box::new(
            ApiError::new(StatusCode::UNAUTHORIZED, "UNAUTHORIZED", "Unauthorized").into_response(),
        ));
    }
    headers
        .get("x-admin-email")
        .and_then(|value| value.to_str().ok())
        .map(|value| value.trim().to_lowercase())
        .filter(|email| email.len() <= 255 && Format::Email.accepts(email))
        .ok_or_else(|| {
            Box::new(
                ApiError::new(
                    StatusCode::BAD_REQUEST,
                    "BAD_REQUEST",
                    "x-admin-email must identify the acting admin",
                )
                .into_response(),
            )
        })
}

/// Constant time: both sides hashed to equal length first.
fn same_secret(provided: &str, expected: &str) -> bool {
    let (a, b) = (
        Sha256::digest(provided.as_bytes()),
        Sha256::digest(expected.as_bytes()),
    );
    a.iter()
        .zip(b.iter())
        .fold(0_u8, |acc, (x, y)| acc | (x ^ y))
        == 0
}

#[cfg(test)]
mod tests {
    use super::*;

    const SECRET: &str = "0123456789abcdef0123456789abcdef";

    fn headers(secret: Option<&str>, email: Option<&str>) -> HeaderMap {
        let mut headers = HeaderMap::new();
        if let Some(secret) = secret {
            headers.insert("x-admin-secret", secret.parse().expect("header"));
        }
        if let Some(email) = email {
            headers.insert("x-admin-email", email.parse().expect("header"));
        }
        headers
    }

    fn status(result: Result<String, Box<Response>>) -> Result<String, StatusCode> {
        result.map_err(|response| response.status())
    }

    #[test]
    fn the_right_secret_and_an_admin_pass() {
        assert_eq!(
            status(acting_admin(
                Some(SECRET),
                &headers(Some(SECRET), Some(" Ops@WeldSuite.eu "))
            )),
            Ok("ops@weldsuite.eu".to_owned())
        );
    }

    #[test]
    fn no_or_a_short_secret_is_not_configured() {
        let sent = headers(Some(SECRET), Some("ops@weldsuite.eu"));
        assert_eq!(
            status(acting_admin(None, &sent)),
            Err(StatusCode::SERVICE_UNAVAILABLE)
        );
        assert_eq!(
            status(acting_admin(Some("short"), &sent)),
            Err(StatusCode::SERVICE_UNAVAILABLE)
        );
    }

    #[test]
    fn a_wrong_or_missing_secret_is_refused() {
        let wrong = headers(
            Some("0123456789abcdef0123456789abcdeX"),
            Some("ops@weldsuite.eu"),
        );
        assert_eq!(
            status(acting_admin(Some(SECRET), &wrong)),
            Err(StatusCode::UNAUTHORIZED)
        );
        let missing = headers(None, Some("ops@weldsuite.eu"));
        assert_eq!(
            status(acting_admin(Some(SECRET), &missing)),
            Err(StatusCode::UNAUTHORIZED)
        );
    }

    #[test]
    fn the_admin_must_be_named() {
        for email in [None, Some("not-an-email"), Some("")] {
            assert_eq!(
                status(acting_admin(Some(SECRET), &headers(Some(SECRET), email))),
                Err(StatusCode::BAD_REQUEST),
                "{email:?}"
            );
        }
    }
}
