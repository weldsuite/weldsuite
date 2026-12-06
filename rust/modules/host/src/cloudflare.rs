//! The legacy Cloudflare Registrar, which only serves rows with
//! `registrar = 'cloudflare'`: the same URLs, bodies, retries (two, on
//! 408/409/429/5xx and connection failures) and error messages as the
//! official `cloudflare` SDK (v7), over the outbound HTTP port.

use std::fmt;
use std::time::Duration;

use serde_json::{Value, json};
use weldsuite_ports::{HttpRequest, HttpResponse, OutboundHttp};

use crate::js::{encode_uri_path, number_of};

const API: &str = "https://api.cloudflare.com/client/v4";

/// The SDK's `APIError` (an `APIConnectionError` has no status).
#[derive(Debug, Clone)]
pub(crate) struct ApiError {
    pub(crate) status: Option<u16>,
    /// `errors[]` as `(code, message)`.
    pub(crate) errors: Vec<(i64, String)>,
    pub(crate) message: String,
    /// A connection failure (`APIConnectionError`), not an answer.
    pub(crate) connection: bool,
}

impl fmt::Display for ApiError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str(&self.message)
    }
}

/// `JSON.stringify(JSON.parse(text))`: the text without insignificant
/// whitespace, keys in their order.
fn minify(text: &str) -> String {
    let mut out = String::with_capacity(text.len());
    let mut in_string = false;
    let mut escaped = false;
    for c in text.chars() {
        if in_string {
            out.push(c);
            if escaped {
                escaped = false;
            } else if c == '\\' {
                escaped = true;
            } else if c == '"' {
                in_string = false;
            }
        } else if c == '"' {
            in_string = true;
            out.push(c);
        } else if !c.is_whitespace() {
            out.push(c);
        }
    }
    out
}

/// `APIError.makeMessage(status, error, message)`.
fn status_message(status: u16, text: &str) -> String {
    let parsed: Option<Value> = serde_json::from_str(text).ok();
    let message = match &parsed {
        Some(error) if crate::js::truthy(Some(error)) || error.is_object() || error.is_array() => {
            match error.get("message") {
                Some(Value::String(m)) if !m.is_empty() => Some(m.clone()),
                Some(other) if crate::js::truthy(Some(other)) => Some(other.to_string()),
                _ => Some(minify(text)),
            }
        }
        Some(_) => Some(text.to_owned()).filter(|t| !t.is_empty()),
        None => Some(text.to_owned()).filter(|t| !t.is_empty()),
    };
    match message {
        Some(message) => format!("{status} {message}"),
        None => format!("{status} status code (no body)"),
    }
}

/// The SDK client: one per call, as the packages build one per call.
#[derive(Clone)]
struct Client {
    http: OutboundHttp,
    token: String,
}

impl Client {
    /// One API call with the SDK's retries; `Ok` with the parsed body.
    async fn call(
        &self,
        method: &str,
        path: &str,
        query: &str,
        body: Option<&Value>,
        max_retries: u32,
    ) -> Result<Value, ApiError> {
        let url = if query.is_empty() {
            format!("{API}{path}")
        } else {
            format!("{API}{path}?{query}")
        };
        let mut retries_remaining = max_retries;
        loop {
            let mut request = HttpRequest::empty(method, url.clone())
                .header("authorization", format!("Bearer {}", self.token))
                .header("accept", "application/json");
            if let Some(body) = body {
                request = request.header("content-type", "application/json");
                request.body = Some(body.to_string().into_bytes());
            }
            let response = match self.http.send(request).await {
                Ok(response) => response,
                Err(error) => {
                    if retries_remaining > 0 {
                        sleep_before_retry(None, retries_remaining, max_retries).await;
                        retries_remaining -= 1;
                        continue;
                    }
                    let timed_out = error.to_string().to_lowercase().contains("timed out")
                        || error.to_string().to_lowercase().contains("timeout");
                    return Err(ApiError {
                        status: None,
                        errors: Vec::new(),
                        message: if timed_out {
                            "Request timed out.".to_owned()
                        } else {
                            "Connection error.".to_owned()
                        },
                        connection: true,
                    });
                }
            };
            if !response.ok() {
                if retries_remaining > 0 && should_retry(&response) {
                    sleep_before_retry(Some(&response), retries_remaining, max_retries).await;
                    retries_remaining -= 1;
                    continue;
                }
                let text = response.text();
                let parsed: Value = serde_json::from_str(&text).unwrap_or(Value::Null);
                let errors = parsed
                    .get("errors")
                    .and_then(Value::as_array)
                    .map(|items| {
                        items
                            .iter()
                            .map(|e| {
                                #[allow(clippy::cast_possible_truncation)]
                                let code = match e.get("code") {
                                    Some(Value::Number(n)) => n.as_f64().unwrap_or(0.0) as i64,
                                    Some(Value::String(s)) => number_of(s).unwrap_or(0.0) as i64,
                                    _ => 0,
                                };
                                let message = match e.get("message") {
                                    None | Some(Value::Null) => String::new(),
                                    Some(other) => crate::js::as_text(other),
                                };
                                (code, message)
                            })
                            .collect()
                    })
                    .unwrap_or_default();
                return Err(ApiError {
                    status: Some(response.status),
                    errors,
                    message: status_message(response.status, &text),
                    connection: false,
                });
            }
            return Ok(serde_json::from_slice(&response.body).unwrap_or(Value::Null));
        }
    }
}

/// `shouldRetry`.
fn should_retry(response: &HttpResponse) -> bool {
    match response.header("x-should-retry") {
        Some("true") => return true,
        Some("false") => return false,
        _ => {}
    }
    matches!(response.status, 408 | 409 | 429) || response.status >= 500
}

/// `retryRequest`'s wait: `retry-after-ms`, `retry-after`, else exponential
/// backoff from half a second (jitter left out).
async fn sleep_before_retry(response: Option<&HttpResponse>, remaining: u32, max: u32) {
    let header = |name: &str| {
        response
            .and_then(|r| r.header(name))
            .and_then(|v| v.trim().parse::<f64>().ok())
    };
    let millis = header("retry-after-ms")
        .or_else(|| header("retry-after").map(|s| s * 1000.0))
        .filter(|ms| (0.0..60_000.0).contains(ms))
        .unwrap_or_else(|| {
            let attempt = f64::from(max - remaining);
            (0.5 * 2_f64.powf(attempt)).min(8.0) * 0.875 * 1000.0
        });
    #[allow(clippy::cast_possible_truncation, clippy::cast_sign_loss)]
    tokio::time::sleep(Duration::from_millis(millis as u64)).await;
}

// ── The legacy registrar (`@weldsuite/cloudflare-registrar`) ────────────────

/// `CloudflareApiError`, or a connection failure the package re-throws as
/// it is.
#[derive(Debug, Clone)]
pub(crate) enum RegistrarError {
    Api { status: u16, message: String },
    Connection(String),
}

impl fmt::Display for RegistrarError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::Api { status, message } => write!(f, "CloudflareApiError {status}: {message}"),
            Self::Connection(message) => f.write_str(message),
        }
    }
}

/// `translateErrors(endpoint, …)`.
fn registrar_error(endpoint: &str, error: ApiError) -> RegistrarError {
    if error.connection {
        return RegistrarError::Connection(error.message);
    }
    let detail = if error.errors.is_empty() {
        error.message.clone()
    } else {
        error
            .errors
            .iter()
            .map(|(code, message)| format!("{message} (code {code})"))
            .collect::<Vec<_>>()
            .join("; ")
    };
    let status = error
        .status
        .map_or_else(|| "(no status)".to_owned(), |s| s.to_string());
    RegistrarError::Api {
        status: error.status.unwrap_or(0),
        message: format!("Cloudflare API {status} on {endpoint}: {detail}"),
    }
}

/// A registration as `getDomain` maps it.
#[derive(Debug, Clone)]
pub(crate) struct Registration {
    pub(crate) id: String,
    pub(crate) status: Value,
    pub(crate) expires_at: Option<String>,
    pub(crate) auto_renew: Value,
    pub(crate) locked: Value,
}

/// `CloudflareRegistrar`.
#[derive(Clone)]
pub(crate) struct CloudflareRegistrar {
    client: Client,
    account: String,
}

impl CloudflareRegistrar {
    pub(crate) fn new(http: OutboundHttp, token: &str, account: &str) -> Self {
        Self {
            client: Client {
                http,
                token: token.to_owned(),
            },
            account: account.to_owned(),
        }
    }

    fn path(&self, resource: &str, name: &str) -> String {
        format!(
            "/accounts/{}/registrar/{resource}/{}",
            encode_uri_path(&self.account),
            encode_uri_path(name)
        )
    }

    /// `getDomain`: `GET /accounts/{account}/registrar/registrations/{domain}`.
    pub(crate) async fn get_domain(&self, name: &str) -> Result<Registration, RegistrarError> {
        let body = self
            .client
            .call("GET", &self.path("registrations", name), "", None, 2)
            .await
            .map_err(|e| registrar_error("registrations", e))?;
        let r = &body["result"];
        Ok(Registration {
            id: r
                .get("domain_name")
                .map(crate::js::as_text)
                .unwrap_or_default(),
            status: r.get("status").cloned().unwrap_or(Value::Null),
            expires_at: r
                .get("expires_at")
                .filter(|v| !v.is_null())
                .map(crate::js::as_text),
            auto_renew: r.get("auto_renew").cloned().unwrap_or(Value::Null),
            locked: r.get("locked").cloned().unwrap_or(Value::Null),
        })
    }

    /// `updateDomain(name, { autoRenew, locked })`.
    pub(crate) async fn update_domain(
        &self,
        name: &str,
        auto_renew: Option<bool>,
        locked: Option<bool>,
    ) -> Result<(), RegistrarError> {
        if let Some(auto_renew) = auto_renew {
            self.client
                .call(
                    "PATCH",
                    &self.path("registrations", name),
                    "",
                    Some(&json!({ "auto_renew": auto_renew })),
                    2,
                )
                .await
                .map_err(|e| registrar_error("registrations", e))?;
        }
        if let Some(locked) = locked {
            self.client
                .call(
                    "PUT",
                    &self.path("domains", name),
                    "",
                    Some(&json!({ "locked": locked })),
                    2,
                )
                .await
                .map_err(|e| registrar_error("domains", e))?;
        }
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn error_messages_match_the_sdk() {
        assert_eq!(
            status_message(403, r#"{ "success": false, "errors": [] }"#),
            r#"403 {"success":false,"errors":[]}"#
        );
        assert_eq!(status_message(500, ""), "500 status code (no body)");
        assert_eq!(status_message(502, "Bad gateway"), "502 Bad gateway");
        let error = registrar_error(
            "registrations",
            ApiError {
                status: Some(400),
                errors: vec![(81058, "dup".to_owned())],
                message: String::new(),
                connection: false,
            },
        );
        assert_eq!(
            error.to_string(),
            "CloudflareApiError 400: Cloudflare API 400 on registrations: dup (code 81058)"
        );
    }
}
