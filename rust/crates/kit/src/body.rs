//! Upper bounds on request bodies. Axum's `DefaultBodyLimit` only reaches the
//! extractors that ask for it: a handler that reads the body itself names its
//! own bound with [`read_body`], and the server caps every body it takes with
//! [`cap_body`].

use axum::body::{Body, Bytes};
use axum::extract::Request;
use http::StatusCode;
use http_body_util::{LengthLimitError, Limited};

use crate::response::ApiError;

/// The message of a `413`.
pub const BODY_TOO_LARGE: &str = "Request body too large";

/// Why a body was not read.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum BodyError {
    /// Longer than the bound: answer `413`.
    TooLarge,
    /// The client stopped sending, or sent something broken.
    Unreadable,
}

/// The whole body, when it is at most `limit` bytes. The bound holds for a
/// chunked body too.
pub async fn read_body(body: Body, limit: usize) -> Result<Bytes, BodyError> {
    axum::body::to_bytes(body, limit).await.map_err(|error| {
        let mut source: Option<&(dyn std::error::Error + 'static)> = Some(&error);
        while let Some(cause) = source {
            if cause.is::<LengthLimitError>() {
                return BodyError::TooLarge;
            }
            source = cause.source();
        }
        BodyError::Unreadable
    })
}

/// `request` with a body that fails after `limit` bytes; a declared length
/// above it is refused outright.
pub fn cap_body(request: Request, limit: usize) -> Result<Request, ApiError> {
    let declared = request
        .headers()
        .get(http::header::CONTENT_LENGTH)
        .and_then(|value| value.to_str().ok())
        .and_then(|value| value.parse::<u64>().ok());
    if declared.is_some_and(|length| length > limit as u64) {
        return Err(ApiError::new(
            StatusCode::PAYLOAD_TOO_LARGE,
            "PAYLOAD_TOO_LARGE",
            BODY_TOO_LARGE,
        ));
    }
    Ok(request.map(|body| Body::new(Limited::new(body, limit))))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[tokio::test]
    async fn a_body_is_read_up_to_its_bound() {
        let read = read_body(Body::from("abcd"), 4).await.expect("body");
        assert_eq!(&read[..], b"abcd");
        assert_eq!(
            read_body(Body::from("abcde"), 4).await,
            Err(BodyError::TooLarge)
        );
    }

    #[tokio::test]
    async fn a_capped_request_refuses_a_longer_body() {
        let declared = Request::builder()
            .header(http::header::CONTENT_LENGTH, "5")
            .body(Body::empty())
            .expect("request");
        let refused = cap_body(declared, 4).expect_err("over the bound");
        assert_eq!(refused.status(), StatusCode::PAYLOAD_TOO_LARGE);

        // No declared length: the body itself stops at the bound.
        let capped = cap_body(Request::new(Body::from("abcde")), 4).expect("request");
        assert_eq!(
            read_body(capped.into_body(), usize::MAX).await,
            Err(BodyError::TooLarge)
        );
    }
}
