//! DIDWW's API v3 (version `2026-11-19`) over the [`OutboundHttp`] port: the
//! carrier WeldCall buys its numbers from (ADR CALL-012). The call module
//! uses it directly; there is one carrier, so no port trait stands in front.
//!
//! - **Auth.** A bearer token minted at the auth URL from the API key
//!   (`DIDWW_API_KEY`), cached for its lifetime and minted again a minute
//!   before it ends, and once more after a 401.
//! - **Rate.** The account has one budget of 20 requests a second, shared by
//!   every pod and workspace. A process-wide limiter holds this process to
//!   [`RATE_PER_SECOND`], so a handful of pods stay well under it, and a 429
//!   waits for its `Retry-After`.
//! - **Shapes.** JSON:API in and out ([`jsonapi`]); the typed calls are in
//!   [`api`] and return the few fields WeldSuite reads.
//! - **Callbacks.** DIDWW signs each one (`X-DIDWW-Signature`); [`callback`]
//!   checks it. A callback is only a hint: the receiver reads the resource
//!   back before it acts.
//!
//! Text messages ([`sms`]) go over a trunk with a login of its own.
//!
//! Money is kept as DIDWW's decimal strings; the caller converts to tokens.

pub mod api;
pub mod callback;
mod jsonapi;
mod limiter;
pub mod sms;
#[cfg(test)]
mod tests;

use std::sync::Arc;
use std::time::{Duration, Instant};

use serde_json::{Value, json};
use tokio::sync::Mutex;
use weldsuite_ports::{HttpRequest, HttpResponse, OutboundHttp, PortError};

pub use api::{
    Address, AvailableDid, City, Country, Did, DidGroup, EmergencyRequirement,
    EmergencyVerification, EncryptedFile, Identity, IdentityInput, NamedType, NewAddress,
    NewEmergencyVerification, NewOrder, NewVerification, Order, OrderStatus, OrderedItem, Pick,
    ProofEntity, PublicKey, Requirement, Reservation, Sku, SupportingDocument, Validation,
    Verification, fingerprint,
};
pub use jsonapi::{Document, Resource};

/// DIDWW's API.
pub const DEFAULT_API_URL: &str = "https://api.didww.com/v3";

/// DIDWW's token service.
pub const DEFAULT_AUTH_URL: &str = "https://auth.didww.com/token";

/// The API version a token selects; pinned so DIDWW's next version can't
/// change an answer under us.
pub const API_VERSION: &str = "2026-11-19";

/// Requests a second this process may send. DIDWW allows 20 for the whole
/// account, so several pods fit under it.
pub const RATE_PER_SECOND: f64 = 8.0;

/// The path DIDWW's callbacks come to, under [`Settings::callback_base_url`].
pub const CALLBACK_PATH: &str = "/public/webhooks/didww";

const MEDIA_TYPE: &str = "application/vnd.api+json";

/// How long before its end a token is replaced.
const TOKEN_MARGIN: Duration = Duration::from_secs(60);

/// The longest a 429 is waited out.
const MAX_RETRY_AFTER: Duration = Duration::from_secs(10);

/// How many times one call is sent: the first, a retry after a new token and
/// a retry after a 429.
const ATTEMPTS: usize = 3;

static LIMITER: limiter::Limiter = limiter::Limiter::new(RATE_PER_SECOND, 8.0);

/// What the carrier needs configured. Without all of it numbers can't be
/// bought: the callbacks would never verify or arrive.
#[derive(Clone, PartialEq, Eq)]
pub struct Settings {
    /// `DIDWW_API_KEY`.
    pub api_key: String,
    /// `DIDWW_API_BASE_URL`, without a trailing slash.
    pub api_url: String,
    /// `DIDWW_AUTH_URL`.
    pub auth_url: String,
    /// `DIDWW_CALLBACK_SECRET`: the enabled callback secret of the account.
    pub callback_secret: String,
    /// `DIDWW_CALLBACK_BASE_URL`: the public origin of this API.
    pub callback_base_url: String,
    /// `DIDWW_INBOUND_TRUNK_ID`: the inbound trunk numbers are routed to.
    pub inbound_trunk_id: String,
    /// `DIDWW_CAPACITY_GROUP_ID`: the capacity group whose channels bought
    /// numbers use. A number without a channel can't be called.
    pub capacity_group_id: Option<String>,
}

impl std::fmt::Debug for Settings {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("Settings")
            .field("api_url", &self.api_url)
            .field("callback_base_url", &self.callback_base_url)
            .finish_non_exhaustive()
    }
}

impl Settings {
    /// From the environment: `None` unless the key, the callback secret, the
    /// callback origin and the inbound trunk are all set.
    pub fn from_lookup(get: &impl Fn(&str) -> Option<String>) -> Option<Self> {
        let read = |name: &str| {
            get(name)
                .map(|v| v.trim().to_owned())
                .filter(|v| !v.is_empty())
        };
        Some(Self {
            api_key: read("DIDWW_API_KEY")?,
            callback_secret: read("DIDWW_CALLBACK_SECRET")?,
            callback_base_url: read("DIDWW_CALLBACK_BASE_URL")?
                .trim_end_matches('/')
                .to_owned(),
            inbound_trunk_id: read("DIDWW_INBOUND_TRUNK_ID")?,
            capacity_group_id: read("DIDWW_CAPACITY_GROUP_ID"),
            api_url: read("DIDWW_API_BASE_URL")
                .unwrap_or_else(|| DEFAULT_API_URL.to_owned())
                .trim_end_matches('/')
                .to_owned(),
            auth_url: read("DIDWW_AUTH_URL").unwrap_or_else(|| DEFAULT_AUTH_URL.to_owned()),
        })
    }

    /// Where DIDWW posts callbacks: signed over exactly this URL.
    pub fn callback_url(&self) -> String {
        format!("{}{CALLBACK_PATH}", self.callback_base_url)
    }
}

/// One thing DIDWW found wrong, from a 422's `errors`.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Problem {
    /// The attribute, from the error's JSON pointer (`/data/attributes/vat_id`
    /// is `vat_id`); `None` for a problem of the request as a whole.
    pub field: Option<String>,
    pub message: String,
}

/// An error entry of DIDWW's `errors` document.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ApiErrorItem {
    pub title: String,
    pub detail: String,
    pub code: String,
    pub pointer: Option<String>,
}

/// Why a call failed.
#[derive(Debug)]
pub enum DidwwError {
    /// DIDWW or its token service couldn't be reached.
    Unreachable(PortError),
    /// An answer that isn't what the API documents.
    BadResponse(String),
    /// DIDWW refused: its status and the `errors` it sent.
    Api {
        status: u16,
        errors: Vec<ApiErrorItem>,
    },
}

impl DidwwError {
    /// The HTTP status DIDWW answered with, when it did.
    pub fn status(&self) -> Option<u16> {
        match self {
            Self::Api { status, .. } => Some(*status),
            _ => None,
        }
    }

    /// DIDWW answered with `status`.
    pub fn is_status(&self, wanted: u16) -> bool {
        self.status() == Some(wanted)
    }

    /// DIDWW refused because of WeldSuite's own account there (an empty
    /// prepaid balance, a key it no longer takes), not because of what was
    /// asked for: asking for another number doesn't help, topping up or
    /// fixing the account does.
    pub fn is_account_problem(&self) -> bool {
        let Self::Api { status, errors } = self else {
            return false;
        };
        matches!(status, 401..=403)
            || errors.iter().any(|error| {
                [&error.title, &error.detail]
                    .iter()
                    .any(|text| text.to_ascii_lowercase().contains("insufficient balance"))
            })
    }

    /// What was wrong, per error entry.
    pub fn problems(&self) -> Vec<Problem> {
        let Self::Api { errors, .. } = self else {
            return Vec::new();
        };
        errors
            .iter()
            .map(|error| Problem {
                field: error
                    .pointer
                    .as_deref()
                    .and_then(|pointer| pointer.rsplit('/').next())
                    .filter(|field| !field.is_empty() && *field != "data")
                    .map(str::to_owned),
                message: if error.detail.is_empty() {
                    error.title.clone()
                } else {
                    error.detail.clone()
                },
            })
            .collect()
    }
}

impl std::fmt::Display for DidwwError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            Self::Unreachable(error) => write!(f, "DIDWW is unreachable: {error}"),
            Self::BadResponse(what) => write!(f, "DIDWW sent an unexpected answer: {what}"),
            Self::Api { status, errors } => {
                write!(f, "DIDWW answered {status}")?;
                for error in errors {
                    write!(f, "; {}", error.detail)?;
                }
                Ok(())
            }
        }
    }
}

impl std::error::Error for DidwwError {}

impl From<PortError> for DidwwError {
    fn from(error: PortError) -> Self {
        Self::Unreachable(error)
    }
}

struct Token {
    value: String,
    until: Instant,
}

/// Cities per country id, with when they were read.
type CityCache = Mutex<std::collections::HashMap<String, (Instant, Arc<Vec<City>>)>>;

/// DIDWW's country id per ISO code.
type CountryCache = Mutex<std::collections::HashMap<String, String>>;

struct Inner {
    settings: Settings,
    http: OutboundHttp,
    token: Mutex<Option<Token>>,
    /// Cities per country id: the list is long and DIDWW can't filter it by
    /// the start of a name.
    cities: CityCache,
    countries: CountryCache,
}

/// DIDWW's API for the account `DIDWW_API_KEY` belongs to. Cheap to clone:
/// clones share the token, the caches and (with every other client of the
/// process) the rate limit.
#[derive(Clone)]
pub struct Didww {
    inner: Arc<Inner>,
}

impl std::fmt::Debug for Didww {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("Didww")
            .field("settings", &self.inner.settings)
            .finish_non_exhaustive()
    }
}

/// What one call sends.
#[derive(Clone)]
pub(crate) struct Call {
    method: &'static str,
    path: String,
    body: Option<(String, Vec<u8>)>,
    /// `GET /public_keys` takes no token and spends none of the budget.
    bearer: bool,
}

impl Call {
    pub(crate) fn get(path: String) -> Self {
        Self {
            method: "GET",
            path,
            body: None,
            bearer: true,
        }
    }

    pub(crate) fn json(method: &'static str, path: &str, body: &Value) -> Self {
        Self {
            method,
            path: path.to_owned(),
            body: Some((MEDIA_TYPE.to_owned(), body.to_string().into_bytes())),
            bearer: true,
        }
    }

    pub(crate) fn delete(path: String) -> Self {
        Self {
            method: "DELETE",
            path,
            body: None,
            bearer: true,
        }
    }

    pub(crate) fn multipart(path: &str, boundary: &str, body: Vec<u8>) -> Self {
        Self {
            method: "POST",
            path: path.to_owned(),
            body: Some((format!("multipart/form-data; boundary={boundary}"), body)),
            bearer: true,
        }
    }

    pub(crate) fn without_token(mut self) -> Self {
        self.bearer = false;
        self
    }
}

impl Didww {
    pub fn new(settings: Settings, http: OutboundHttp) -> Self {
        Self {
            inner: Arc::new(Inner {
                settings,
                http,
                token: Mutex::new(None),
                cities: Mutex::default(),
                countries: Mutex::default(),
            }),
        }
    }

    pub fn settings(&self) -> &Settings {
        &self.inner.settings
    }

    pub(crate) fn caches(&self) -> (&CityCache, &CountryCache) {
        (&self.inner.cities, &self.inner.countries)
    }

    /// A token that is good for at least another minute, minted when there is
    /// none. Held under the lock, so a burst of calls mints one.
    async fn token(&self) -> Result<String, DidwwError> {
        let mut cached = self.inner.token.lock().await;
        if let Some(token) = cached.as_ref()
            && token.until > Instant::now()
        {
            return Ok(token.value.clone());
        }
        let body = json!({
            "aud": ["api.didww.com"],
            "scope": "full",
            "api_version": API_VERSION,
            "expires_in": 3600,
        });
        let request = HttpRequest::json("POST", self.inner.settings.auth_url.clone(), &body)
            .header("api-key", self.inner.settings.api_key.clone());
        let response = self.inner.http.send(request).await?;
        let answer = response.json();
        let value = answer
            .get("access_token")
            .and_then(Value::as_str)
            .filter(|token| !token.is_empty());
        let (true, Some(value)) = (response.ok(), value) else {
            let reason = answer
                .get("error_description")
                .or_else(|| answer.get("error"))
                .and_then(Value::as_str)
                .unwrap_or("no token");
            return Err(DidwwError::BadResponse(format!(
                "the token service answered {}: {reason}",
                response.status
            )));
        };
        let lifetime = answer
            .get("expires_in")
            .and_then(Value::as_u64)
            .unwrap_or(900);
        let value = value.to_owned();
        *cached = Some(Token {
            value: value.clone(),
            until: Instant::now() + Duration::from_secs(lifetime).saturating_sub(TOKEN_MARGIN),
        });
        Ok(value)
    }

    /// Drops the cached token if it is still `used`: another call may have
    /// replaced it already.
    async fn forget_token(&self, used: &str) {
        let mut cached = self.inner.token.lock().await;
        if cached.as_ref().is_some_and(|token| token.value == used) {
            *cached = None;
        }
    }

    /// Sends one call: through the limiter, with the token, once more after a
    /// 401 on a new token and after a 429 once its `Retry-After` has passed.
    pub(crate) async fn send(&self, call: Call) -> Result<Document, DidwwError> {
        let mut last = None;
        let mut renewed = false;
        for _ in 0..ATTEMPTS {
            let token = if call.bearer {
                LIMITER.acquire().await;
                Some(self.token().await?)
            } else {
                None
            };
            let mut request = HttpRequest::empty(
                call.method,
                format!("{}{}", self.inner.settings.api_url, call.path),
            )
            .header("accept", MEDIA_TYPE);
            if let Some(token) = &token {
                request = request.header("authorization", format!("Bearer {token}"));
            }
            if let Some((content_type, body)) = &call.body {
                request = request.header("content-type", content_type.clone());
                request.body = Some(body.clone());
            }
            let response = self.inner.http.send(request).await?;
            match response.status {
                // A token DIDWW refuses is replaced once; a second refusal is
                // the answer.
                401 if token.is_some() && !renewed => {
                    renewed = true;
                    if let Some(token) = &token {
                        self.forget_token(token).await;
                    }
                    last = Some(response);
                }
                429 => {
                    let wait = retry_after(&response);
                    last = Some(response);
                    tokio::time::sleep(wait).await;
                }
                _ => return Document::read(&response),
            }
        }
        match last {
            Some(response) => Document::read(&response),
            None => Err(DidwwError::BadResponse("no attempt was made".to_owned())),
        }
    }
}

/// `Retry-After` in seconds (at most [`MAX_RETRY_AFTER`]) and a little
/// jitter, so pods that were refused together don't come back together.
fn retry_after(response: &HttpResponse) -> Duration {
    let seconds = response
        .header("retry-after")
        .and_then(|value| value.trim().parse::<u64>().ok())
        .unwrap_or(1);
    let jitter = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map_or(0, |since| u64::from(since.subsec_millis()) % 250);
    (Duration::from_secs(seconds) + Duration::from_millis(jitter)).min(MAX_RETRY_AFTER)
}
