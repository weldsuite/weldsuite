use std::collections::HashSet;
use std::fmt;

use jsonwebtoken::jwk::{Jwk, PublicKeyUse};
use jsonwebtoken::{Algorithm, DecodingKey, Validation};
use serde_json::{Map, Value};
use weldsuite_kit::ApiError;

/// Who is calling, from the provider's claims (`oidc.rs`).
#[derive(Debug, Clone, PartialEq)]
pub struct AuthContext {
    /// `sub`: the user id (the OIDC provider's).
    pub user_id: String,
    /// The active organization: the configured organization claim; none in
    /// membership mode.
    pub org_id: Option<String>,
    /// `sid`, or an empty string when the token has none.
    pub session_id: String,
    /// Minutes since the first and the second factor were verified in this
    /// session, -1 for never. `None` when `auth_time` and `amr` don't say
    /// (`oidc.rs`).
    pub factor_verification_age: Option<[f64; 2]>,
}

/// A verified session token: the context, and every claim, for a surface that
/// reads more of them.
#[derive(Debug, Clone, PartialEq)]
pub struct VerifiedSession {
    pub context: AuthContext,
    pub claims: Map<String, Value>,
}

/// Every claim of the request's verified session token, which
/// [`session_auth`](crate::session_auth) puts in the request extensions next
/// to the [`AuthContext`]: for a layer that reads more than the context
/// (a customer's own provider's email and name, in membership mode).
#[derive(Debug, Clone, PartialEq)]
pub struct SessionClaims(pub std::sync::Arc<Map<String, Value>>);

/// Why a token was refused. Never contains the token.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum TokenError {
    Malformed,
    UnsupportedAlgorithm,
    UnsupportedType,
    UnknownKey,
    BadSignature,
    MissingExpiry,
    Expired,
    NotYetValid,
    IssuedInFuture,
    MissingSubject,
    EmptySubject,
    /// OIDC: `iss` is not the configured issuer.
    WrongIssuer,
    /// OIDC: no `aud` value is a configured audience.
    WrongAudience,
    /// OIDC: issued to a client that registered itself at the provider, not
    /// to one of WeldSuite's own apps.
    OtherClient,
}

impl fmt::Display for TokenError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        let text = match self {
            Self::Malformed => "malformed token",
            Self::UnsupportedAlgorithm => "unsupported signing algorithm",
            Self::UnsupportedType => "unsupported token type",
            Self::UnknownKey => "no key matches the token",
            Self::BadSignature => "invalid signature",
            Self::MissingExpiry => "no expiry claim",
            Self::Expired => "token expired",
            Self::NotYetValid => "token not valid yet",
            Self::IssuedInFuture => "token issued in the future",
            Self::MissingSubject => "no subject claim",
            Self::EmptySubject => "empty subject claim",
            Self::WrongIssuer => "iss is not the configured issuer",
            Self::WrongAudience => "aud names none of the configured audiences",
            Self::OtherClient => "issued to a client that registered itself",
        };
        f.write_str(text)
    }
}

impl std::error::Error for TokenError {}

/// The verification key could not be loaded.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct KeyError(String);

impl fmt::Display for KeyError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        write!(f, "invalid verification key: {}", self.0)
    }
}

impl std::error::Error for KeyError {}

impl KeyError {
    pub(crate) fn new(reason: String) -> Self {
        Self(reason)
    }
}

/// The 401 a refused token is answered with.
pub(crate) fn refusal(error: TokenError) -> ApiError {
    if error == TokenError::EmptySubject {
        ApiError::unauthorized().with_message("Invalid token payload")
    } else {
        tracing::warn!(%error, "OIDC auth: token refused");
        ApiError::unauthorized().with_message("Token verification failed")
    }
}

/// Verification keys: a JWKS document whose `kid` picks the key, fixed or
/// fetched (`keys.rs`). Each entry is the key id, the key's declared `alg` and
/// the key.
pub(crate) struct KeySet(Vec<(Option<String>, Option<String>, DecodingKey)>);

impl KeySet {
    /// The signing keys of an OIDC provider's JWKS. Encryption keys and keys
    /// this crate can't use (another `kty`, a symmetric key) are skipped, as
    /// a provider may publish them next to its signing keys; at least one
    /// must remain.
    pub(crate) fn from_jwks_signing(jwks: &str) -> Result<Self, KeyError> {
        let document: Value = serde_json::from_str(jwks).map_err(|e| KeyError(e.to_string()))?;
        let Some(entries) = document.get("keys").and_then(Value::as_array) else {
            return Err(KeyError("the JWKS has no keys array".to_owned()));
        };
        let keys = entries
            .iter()
            .filter_map(|entry| {
                // `oct` keys are shared secrets: never a provider's signing key.
                if entry.get("kty").and_then(Value::as_str) == Some("oct") {
                    return None;
                }
                let jwk: Jwk = serde_json::from_value(entry.clone()).ok()?;
                if matches!(
                    jwk.common.public_key_use,
                    Some(PublicKeyUse::Encryption | PublicKeyUse::Other(_))
                ) {
                    return None;
                }
                let key = DecodingKey::from_jwk(&jwk).ok()?;
                Some((jwk.common.key_id.clone(), declared_alg(&jwk), key))
            })
            .collect();
        Self::non_empty(keys)
    }

    fn non_empty(
        keys: Vec<(Option<String>, Option<String>, DecodingKey)>,
    ) -> Result<Self, KeyError> {
        if keys.is_empty() {
            return Err(KeyError("the JWKS has no keys".to_owned()));
        }
        Ok(Self(keys))
    }

    /// The key for `kid` and the `alg` it declares. A set of one key also
    /// serves a token without a `kid`.
    pub(crate) fn key_for(
        &self,
        kid: Option<&str>,
    ) -> Result<(&DecodingKey, Option<&str>), TokenError> {
        let keys = &self.0;
        let matched = match kid {
            Some(kid) => keys.iter().find(|(id, _, _)| id.as_deref() == Some(kid)),
            None if keys.len() == 1 => keys.first(),
            None => None,
        };
        matched
            .map(|(_, alg, key)| (key, alg.as_deref()))
            .ok_or(TokenError::UnknownKey)
    }
}

/// The JWK's `alg`, spelled as in a JWT header (`RS256`, `EdDSA`).
fn declared_alg(jwk: &Jwk) -> Option<String> {
    jwk.common.key_algorithm.map(|alg| format!("{alg:?}"))
}

/// Check the signature with `key` and return the claims; no claim is
/// validated here.
pub(crate) fn decode_claims(
    token: &str,
    alg: Algorithm,
    key: &DecodingKey,
) -> Result<Map<String, Value>, TokenError> {
    let mut validation = Validation::new(alg);
    validation.validate_exp = false;
    validation.validate_nbf = false;
    validation.validate_aud = false;
    validation.required_spec_claims = HashSet::new();
    jsonwebtoken::decode::<Map<String, Value>>(token, key, &validation)
        .map(|data| data.claims)
        .map_err(|e| match e.kind() {
            jsonwebtoken::errors::ErrorKind::InvalidSignature => TokenError::BadSignature,
            _ => TokenError::Malformed,
        })
}

/// `sub`: required and not empty.
pub(crate) fn subject(claims: &Map<String, Value>) -> Result<String, TokenError> {
    match claims.get("sub") {
        Some(Value::String(sub)) if sub.is_empty() => Err(TokenError::EmptySubject),
        Some(Value::String(sub)) => Ok(sub.clone()),
        _ => Err(TokenError::MissingSubject),
    }
}

/// `exp` is required; `nbf` and `iat` are checked when they are numbers.
/// All three allow `skew` seconds.
pub(crate) fn check_times(
    claims: &Map<String, Value>,
    now: u64,
    skew: f64,
) -> Result<(), TokenError> {
    // Unix seconds fit an f64 exactly until the year 285 million.
    #[allow(clippy::cast_precision_loss)]
    let now = now as f64;
    let number = |name: &str| claims.get(name).and_then(Value::as_f64);

    let exp = number("exp").ok_or(TokenError::MissingExpiry)?;
    if exp <= now - skew {
        return Err(TokenError::Expired);
    }
    if number("nbf").is_some_and(|nbf| nbf > now + skew) {
        return Err(TokenError::NotYetValid);
    }
    if number("iat").is_some_and(|iat| iat > now + skew) {
        return Err(TokenError::IssuedInFuture);
    }
    Ok(())
}

pub(crate) fn non_empty_str(value: Option<&Value>) -> Option<String> {
    value
        .and_then(Value::as_str)
        .filter(|s| !s.is_empty())
        .map(str::to_owned)
}
