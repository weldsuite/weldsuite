//! The refusals WeldHost's routes and the public API answer alike.

use http::StatusCode;
use serde_json::{Value, json};
use weldsuite_kit::ApiError;

use crate::js::as_text;
use crate::{DNS_ERROR_CODE, DNS_PROVIDER_LABEL};

/// 500: the DNS host's credentials aren't configured.
pub fn unconfigured() -> ApiError {
    ApiError::internal().with_message(format!(
        "{DNS_PROVIDER_LABEL} integration is not configured."
    ))
}

/// 400: the domain has no zone at the DNS host yet.
pub fn no_zone_yet() -> ApiError {
    ApiError::bad_request(format!(
        "This domain does not have a {DNS_PROVIDER_LABEL} zone yet."
    ))
}

/// 400: a zone the DNS host doesn't keep.
pub fn not_managed() -> ApiError {
    ApiError::bad_request(format!("This zone is not managed by {DNS_PROVIDER_LABEL}."))
}

/// 400: a record the zone's sync never matched to the DNS host.
pub fn no_host_id() -> ApiError {
    ApiError::bad_request(format!(
        "Record has no {DNS_PROVIDER_LABEL} id — run a sync first."
    ))
}

/// 409 `DOMAIN_IN_USE_BY_WELDREACH`.
pub fn domain_in_use() -> ApiError {
    ApiError::new(
        StatusCode::CONFLICT,
        "DOMAIN_IN_USE_BY_WELDREACH",
        "Disconnect this domain in WeldReach first.",
    )
}

/// 409 `DNS_RECORD_MANAGED_BY_WELDREACH`.
pub fn record_managed() -> ApiError {
    ApiError::new(
        StatusCode::CONFLICT,
        "DNS_RECORD_MANAGED_BY_WELDREACH",
        "This record is managed by WeldReach. Disconnect the domain in WeldReach first.",
    )
}

/// The message of a locked record: its first lock's reason.
pub fn locked_message(reasons: &[Value]) -> String {
    reasons
        .first()
        .map_or_else(|| "This record is locked.".to_owned(), as_text)
}

/// 423 `RECORD_LOCKED`, the locks' reasons in `details.reasons`.
pub fn locked(reasons: &[Value]) -> ApiError {
    let message = locked_message(reasons);
    ApiError::new(StatusCode::LOCKED, "RECORD_LOCKED", message)
        .with_details(json!({ "reasons": reasons }))
}

/// 422 [`DNS_ERROR_CODE`]: the DNS host refused the change, in its words.
pub fn refused(message: &str) -> ApiError {
    ApiError::new(
        StatusCode::UNPROCESSABLE_ENTITY,
        DNS_ERROR_CODE,
        message.to_owned(),
    )
}
