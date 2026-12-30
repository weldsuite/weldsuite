//! Where the OIDC provider's keys come from: a fixed JWKS document (a mounted
//! file, or tests) or keys fetched from a JWKS URL or from the `jwks_uri` of
//! the issuer's discovery document (`{issuer}/.well-known/openid-configuration`,
//! read on first use and again after a failed key fetch). Fetched on first
//! use, reused for an hour, and fetched again (at most every 30 seconds) when
//! a token names a key id the cached set doesn't have, which is how a key
//! rotation reaches us. After a failed fetch the next one waits 30 seconds
//! too, and the keys we have keep serving meanwhile.

use std::sync::{Arc, RwLock};
use std::time::{Duration, Instant};

use serde_json::Value;
use tokio::sync::Mutex;
use weldsuite_kit::ApiError;

use crate::oidc::{OidcRules, OidcSettings};
use crate::verifier::{AuthContext, KeyError, KeySet, TokenError, VerifiedSession};

/// How long a fetched key set is reused.
const KEYS_TTL: Duration = Duration::from_secs(3600);

/// The least time between two fetches triggered by unknown key ids, and
/// after a failed one.
const REFETCH_INTERVAL: Duration = Duration::from_secs(30);

/// Fetched keys and when they were fetched.
struct Fetched {
    keys: Arc<KeySet>,
    at: Instant,
}

/// Where fetched keys come from.
enum Source {
    /// A JWKS URL.
    Url { url: String },
    /// The `jwks_uri` of the issuer's discovery document, cached once read.
    Discovery {
        discovery_url: String,
        issuer: String,
        jwks_uri: RwLock<Option<String>>,
    },
}

/// The keys we have, and when a fetch last failed.
#[derive(Default)]
struct State {
    fetched: Option<Fetched>,
    failed_at: Option<Instant>,
}

impl State {
    fn keys(&self) -> Option<Arc<KeySet>> {
        self.fetched
            .as_ref()
            .map(|fetched| Arc::clone(&fetched.keys))
    }
}

struct Remote {
    source: Source,
    /// [`REFETCH_INTERVAL`] unless changed with
    /// [`SessionVerifier::with_refetch_interval`].
    refetch_interval: Duration,
    client: reqwest::Client,
    state: RwLock<State>,
    /// Serialises fetches, so a burst of requests fetches once.
    fetching: Mutex<()>,
}

/// Verifies an OIDC provider's session tokens, with a fixed key set or keys
/// fetched from a JWKS URL or through discovery.
pub struct SessionVerifier {
    keys: Keys,
    rules: OidcRules,
    /// Sensitive actions ask for step-up ([`Self::with_step_up`]).
    step_up: bool,
}

enum Keys {
    Fixed(Arc<KeySet>),
    Remote(Box<Remote>),
}

impl std::fmt::Debug for SessionVerifier {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        let kind = match &self.keys {
            Keys::Fixed(_) => "fixed",
            Keys::Remote(remote) => match &remote.source {
                Source::Url { url } => url.as_str(),
                Source::Discovery { discovery_url, .. } => discovery_url.as_str(),
            },
        };
        f.debug_struct("SessionVerifier")
            .field("keys", &kind)
            .field("step_up", &self.step_up)
            .finish_non_exhaustive()
    }
}

fn http_client() -> Result<reqwest::Client, KeyError> {
    reqwest::Client::builder()
        .timeout(Duration::from_secs(10))
        .build()
        .map_err(|error| KeyError::new(error.to_string()))
}

impl SessionVerifier {
    /// An OIDC provider's tokens, with its keys fetched from
    /// `settings.jwks_url` or, without one, through discovery. Nothing is
    /// fetched until the first token arrives, so the server starts while the
    /// provider is still coming up.
    pub fn oidc(settings: OidcSettings) -> Result<Self, KeyError> {
        Self::check_oidc(&settings)?;
        let source = match &settings.jwks_url {
            Some(url) => Source::Url { url: url.clone() },
            None => Source::Discovery {
                discovery_url: settings.discovery_url(),
                issuer: settings.issuer.clone(),
                jwks_uri: RwLock::new(None),
            },
        };
        Ok(Self {
            keys: Keys::Remote(Box::new(Remote::new(source)?)),
            rules: OidcRules { settings },
            step_up: false,
        })
    }

    /// An OIDC provider's tokens against a fixed JWKS document (a mounted
    /// file, or tests).
    pub fn oidc_with_jwks(settings: OidcSettings, jwks: &str) -> Result<Self, KeyError> {
        Self::check_oidc(&settings)?;
        Ok(Self {
            keys: Keys::Fixed(Arc::new(KeySet::from_jwks_signing(jwks)?)),
            rules: OidcRules { settings },
            step_up: false,
        })
    }

    fn check_oidc(settings: &OidcSettings) -> Result<(), KeyError> {
        if settings.issuer.is_empty() {
            return Err(KeyError::new("the OIDC issuer is empty".to_owned()));
        }
        if settings.audiences.iter().all(String::is_empty) {
            return Err(KeyError::new("no OIDC audience is configured".to_owned()));
        }
        if settings.org_claim.is_empty() {
            return Err(KeyError::new(
                "the OIDC organization claim is empty".to_owned(),
            ));
        }
        Ok(())
    }

    /// How soon after a fetch a token with an unknown key id may trigger the
    /// next one, and how long a failed fetch holds off the next (30 seconds
    /// by default). No effect on fixed keys.
    #[must_use]
    pub fn with_refetch_interval(mut self, interval: Duration) -> Self {
        if let Keys::Remote(remote) = &mut self.keys {
            remote.refetch_interval = interval;
        }
        self
    }

    /// Sensitive actions ask for step-up: the middleware puts
    /// [`crate::StepUpEnabled`] on every request it lets through. For a
    /// provider whose access tokens carry `auth_time` and `amr` and that
    /// honours `max_age` and `acr_values` (WeldID). Zitadel's access tokens
    /// carry neither, so no step-up could be met there.
    #[must_use]
    pub fn with_step_up(mut self, step_up: bool) -> Self {
        self.step_up = step_up;
        self
    }

    /// Whether sensitive actions ask for step-up ([`Self::with_step_up`]).
    pub fn step_up(&self) -> bool {
        self.step_up
    }

    /// Verify a token of WeldSuite's own apps at `now` (Unix seconds). A
    /// client that registered itself at the provider is refused.
    pub async fn verify(&self, token: &str, now: u64) -> Result<AuthContext, TokenError> {
        let remote = match &self.keys {
            Keys::Fixed(keys) => return self.rules.verify(keys, token, now),
            Keys::Remote(remote) => remote,
        };
        let keys = remote.keys(false).await?;
        match self.rules.verify(&keys, token, now) {
            // A key we don't have yet: the provider may have rotated keys.
            Err(TokenError::UnknownKey) => {
                let keys = remote.keys(true).await?;
                self.rules.verify(&keys, token, now)
            }
            result => result,
        }
    }

    /// Check an `Authorization` header value.
    pub async fn authenticate(
        &self,
        authorization: Option<&str>,
        now: u64,
    ) -> Result<AuthContext, ApiError> {
        let Some(token) = authorization.and_then(|value| value.strip_prefix("Bearer ")) else {
            return Err(
                ApiError::unauthorized().with_message("Missing or invalid Authorization header")
            );
        };
        self.verify(token, now)
            .await
            .map_err(crate::verifier::refusal)
    }
}

impl SessionVerifier {
    /// [`SessionVerifier::verify`] for a token of any client, keeping every
    /// claim: the MCP server takes clients that registered themselves, and
    /// other issuers' tokens name none.
    pub async fn verify_with_claims(
        &self,
        token: &str,
        now: u64,
    ) -> Result<VerifiedSession, TokenError> {
        let remote = match &self.keys {
            Keys::Fixed(keys) => return self.rules.verify_claims(keys, token, now),
            Keys::Remote(remote) => remote,
        };
        let keys = remote.keys(false).await?;
        match self.rules.verify_claims(&keys, token, now) {
            Err(TokenError::UnknownKey) => {
                let keys = remote.keys(true).await?;
                self.rules.verify_claims(&keys, token, now)
            }
            result => result,
        }
    }

    /// [`SessionVerifier::authenticate`], keeping every claim.
    pub async fn authenticate_with_claims(
        &self,
        authorization: Option<&str>,
        now: u64,
    ) -> Result<VerifiedSession, ApiError> {
        let Some(token) = authorization.and_then(|value| value.strip_prefix("Bearer ")) else {
            return Err(
                ApiError::unauthorized().with_message("Missing or invalid Authorization header")
            );
        };
        let session = self
            .verify_with_claims(token, now)
            .await
            .map_err(crate::verifier::refusal)?;
        self.rules
            .own_client(&session)
            .map_err(crate::verifier::refusal)?;
        Ok(session)
    }
}

impl Remote {
    fn new(source: Source) -> Result<Self, KeyError> {
        Ok(Self {
            source,
            client: http_client()?,
            state: RwLock::new(State::default()),
            fetching: Mutex::new(()),
            refetch_interval: REFETCH_INTERVAL,
        })
    }

    /// The current key set; fetched when there is none, when it is older than
    /// [`KEYS_TTL`], or when `refresh` asks and the last fetch is older than
    /// the refetch interval. Never within the refetch interval of a failed
    /// fetch: while the JWKS endpoint (or an OIDC discovery document) is down
    /// or slow, every request would otherwise wait out a fetch of its own.
    async fn keys(&self, refresh: bool) -> Result<Arc<KeySet>, TokenError> {
        if let Some(cached) = self.cached(refresh) {
            return cached;
        }
        let _guard = self.fetching.lock().await;
        // Another request may have fetched while this one waited.
        if let Some(cached) = self.cached(refresh) {
            return cached;
        }
        let fetched = self.fetch().await;
        let mut state = self
            .state
            .write()
            .unwrap_or_else(std::sync::PoisonError::into_inner);
        match fetched {
            Ok(keys) => {
                let keys = Arc::new(keys);
                state.fetched = Some(Fetched {
                    keys: Arc::clone(&keys),
                    at: Instant::now(),
                });
                state.failed_at = None;
                Ok(keys)
            }
            Err(error) => {
                tracing::error!(%error, source = %self.describe(), "session keys: fetching the JWKS failed");
                state.failed_at = Some(Instant::now());
                // Keep serving with the keys we have, if any.
                state.keys().ok_or(TokenError::UnknownKey)
            }
        }
    }

    fn describe(&self) -> &str {
        match &self.source {
            Source::Url { url } => url,
            Source::Discovery { discovery_url, .. } => discovery_url,
        }
    }

    /// The answer without fetching, or `None` when it is time to fetch.
    fn cached(&self, refresh: bool) -> Option<Result<Arc<KeySet>, TokenError>> {
        let state = self
            .state
            .read()
            .unwrap_or_else(std::sync::PoisonError::into_inner);
        if state
            .failed_at
            .is_some_and(|at| at.elapsed() < self.refetch_interval)
        {
            return Some(state.keys().ok_or(TokenError::UnknownKey));
        }
        let fetched = state.fetched.as_ref()?;
        let age = fetched.at.elapsed();
        let fresh = if refresh {
            age < self.refetch_interval
        } else {
            age < KEYS_TTL
        };
        fresh.then(|| Ok(Arc::clone(&fetched.keys)))
    }

    async fn fetch(&self) -> Result<KeySet, KeyError> {
        match &self.source {
            Source::Url { url } => {
                let body = self.get(url).await?;
                KeySet::from_jwks_signing(&body)
            }
            Source::Discovery {
                discovery_url,
                issuer,
                jwks_uri,
            } => {
                let cached = jwks_uri
                    .read()
                    .unwrap_or_else(std::sync::PoisonError::into_inner)
                    .clone();
                let url = if let Some(url) = cached {
                    url
                } else {
                    let url = self.discover(discovery_url, issuer).await?;
                    *jwks_uri
                        .write()
                        .unwrap_or_else(std::sync::PoisonError::into_inner) = Some(url.clone());
                    url
                };
                let keys = self
                    .get(&url)
                    .await
                    .and_then(|body| KeySet::from_jwks_signing(&body));
                if keys.is_err() {
                    // The provider may have moved its keys: discover again
                    // next time.
                    *jwks_uri
                        .write()
                        .unwrap_or_else(std::sync::PoisonError::into_inner) = None;
                }
                keys
            }
        }
    }

    /// The discovery document's `jwks_uri`, after checking it describes the
    /// configured issuer (`OpenID` Connect Discovery 1.0, section 4.3).
    async fn discover(&self, discovery_url: &str, issuer: &str) -> Result<String, KeyError> {
        let body = self.get(discovery_url).await?;
        let document: Value = serde_json::from_str(&body)
            .map_err(|error| KeyError::new(format!("discovery document: {error}")))?;
        let announced = document.get("issuer").and_then(Value::as_str);
        if announced != Some(issuer) {
            return Err(KeyError::new(format!(
                "the discovery document names issuer {}, not the configured {issuer}",
                announced.unwrap_or("(none)")
            )));
        }
        document
            .get("jwks_uri")
            .and_then(Value::as_str)
            .filter(|uri| !uri.is_empty())
            .map(str::to_owned)
            .ok_or_else(|| KeyError::new("the discovery document has no jwks_uri".to_owned()))
    }

    async fn get(&self, url: &str) -> Result<String, KeyError> {
        let response = self
            .client
            .get(url)
            .send()
            .await
            .and_then(reqwest::Response::error_for_status)
            .map_err(|error| KeyError::new(error.without_url().to_string()))?;
        response
            .text()
            .await
            .map_err(|error| KeyError::new(error.to_string()))
    }
}
