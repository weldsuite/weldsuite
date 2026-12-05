//! The self-hosted install licence (ADR OPS-028): an offline, Ed25519-signed
//! token that a self-hosted install may carry. Without one the install runs
//! as the community edition, every module for any number of users; a licence
//! adds the contract's seats, modules, support tier and LTS entitlement,
//! which the server enforces for that install. Nothing phones home.
//!
//! # The token
//!
//! ```text
//! wsl1.<base64url(json)>.<base64url(ed25519 signature)>
//! ```
//!
//! Base64url without padding. The signature covers the ASCII bytes of
//! `wsl1.<base64url(json)>`, so the prefix (the format version) is signed
//! too. The JSON ([`Licence`]):
//!
//! ```json
//! { "id": "lic_…", "kid": "weldsuite-2027-1", "customer": "Acme B.V.",
//!   "edition": "self-hosted", "seats": 50, "modules": ["weldcrm", "welddesk"],
//!   "support": "standard", "lts": true, "issued": "2026-12-05T00:00:00Z",
//!   "notBefore": "2026-12-05T00:00:00Z", "expires": "2027-12-05T00:00:00Z" }
//! ```
//!
//! `seats` absent (or `null`) is unlimited; `modules` is `"*"` (every module)
//! or a list of app codes (`PERMISSION_APPS`, as a partner licence's
//! `allowed_apps`). Unknown fields are ignored, so a later licensor can add
//! one without breaking older servers.
//!
//! # Keys
//!
//! Public keys are compiled into the binary as a keyring by key id
//! ([`RELEASE_KEYS`] in `src/keys.rs`): the licence's `kid` picks the key, so
//! a key can be rotated. **Adding the production key is a one-line change**
//! to that list; `src/keys.rs` says how. Until it lands a release build
//! trusts no key at all: any token is refused and installs run as community.
//! The test key, and its private half, exist only for tests ([`testing`],
//! behind `cfg(test)` or the `test-key` feature, which only
//! `[dev-dependencies]` enable).
//!
//! # States
//!
//! [`State`]: `community` (no licence), `valid`, `grace` (expired at most
//! [`GRACE_DAYS`] days ago: everything still works), `expired` (past grace:
//! the install is read-only) and `invalid` (malformed, signed by a key this
//! build doesn't trust, tampered with, or not valid yet: refused, never
//! silently treated as community).

mod keys;
#[cfg(any(test, feature = "test-key"))]
pub mod testing;
#[cfg(test)]
mod tests;

use std::fmt;

use base64::Engine as _;
use base64::engine::general_purpose::URL_SAFE_NO_PAD;
use serde::{Deserialize, Deserializer, Serialize, Serializer};
use time::format_description::well_known::Rfc3339;
use time::{Duration, OffsetDateTime};

pub use keys::RELEASE_KEYS;

/// The token's prefix and format version.
pub const PREFIX: &str = "wsl1";

/// Days a licence keeps working after it expires.
pub const GRACE_DAYS: i64 = 30;

/// [`GRACE_DAYS`] as a duration.
pub const GRACE: Duration = Duration::days(GRACE_DAYS);

/// The longest token accepted, in bytes; a real one is well under 1 KiB.
pub const MAX_TOKEN_BYTES: usize = 16 * 1024;

/// One trusted public key: its id (a licence's `kid`) and its 32 bytes.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct PublicKey {
    pub id: &'static str,
    pub key: [u8; 32],
}

impl PublicKey {
    /// A key from its id and 64 hex digits; evaluated at compile time in a
    /// `const`, where a bad digit or length fails the build.
    ///
    /// # Panics
    ///
    /// On anything but 64 hex digits.
    pub const fn hex(id: &'static str, hex: &'static str) -> Self {
        Self {
            id,
            key: hex32(hex),
        }
    }
}

/// 64 hex digits as 32 bytes, in a `const` context.
///
/// # Panics
///
/// On anything but 64 hex digits.
pub const fn hex32(hex: &str) -> [u8; 32] {
    const fn digit(c: u8) -> u8 {
        match c {
            b'0'..=b'9' => c - b'0',
            b'a'..=b'f' => c - b'a' + 10,
            b'A'..=b'F' => c - b'A' + 10,
            _ => panic!("a key is 64 hex digits"),
        }
    }
    let bytes = hex.as_bytes();
    assert!(bytes.len() == 64, "a key is 64 hex digits");
    let mut out = [0_u8; 32];
    let mut i = 0;
    while i < 32 {
        out[i] = (digit(bytes[2 * i]) << 4) | digit(bytes[2 * i + 1]);
        i += 1;
    }
    out
}

/// The public keys a build trusts, by key id.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct Keyring {
    keys: Vec<(String, [u8; 32])>,
}

impl Keyring {
    /// What a release build trusts: [`RELEASE_KEYS`], and nothing else.
    pub fn release() -> Self {
        Self::from_keys(RELEASE_KEYS)
    }

    pub fn from_keys(keys: &[PublicKey]) -> Self {
        Self {
            keys: keys
                .iter()
                .map(|key| (key.id.to_owned(), key.key))
                .collect(),
        }
    }

    /// This keyring and one more key (the licensor's `inspect --public-key`).
    #[must_use]
    pub fn with(mut self, id: impl Into<String>, key: [u8; 32]) -> Self {
        self.keys.push((id.into(), key));
        self
    }

    pub fn is_empty(&self) -> bool {
        self.keys.is_empty()
    }

    pub fn contains(&self, id: &str) -> bool {
        self.get(id).is_some()
    }

    /// The key ids, in order.
    pub fn ids(&self) -> impl Iterator<Item = &str> {
        self.keys.iter().map(|(id, _)| id.as_str())
    }

    fn get(&self, id: &str) -> Option<&[u8; 32]> {
        self.keys
            .iter()
            .find(|(known, _)| known == id)
            .map(|(_, key)| key)
    }
}

/// The modules a licence covers: every one, or these app codes.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Modules {
    All,
    Only(Vec<String>),
}

impl Modules {
    /// Whether the licence covers `app` (an app code, `weldcrm`).
    pub fn covers(&self, app: &str) -> bool {
        match self {
            Self::All => true,
            Self::Only(apps) => apps.iter().any(|known| known == app),
        }
    }

    /// The app codes, `None` for every module.
    pub fn apps(&self) -> Option<&[String]> {
        match self {
            Self::All => None,
            Self::Only(apps) => Some(apps),
        }
    }
}

impl Serialize for Modules {
    fn serialize<S: Serializer>(&self, serializer: S) -> Result<S::Ok, S::Error> {
        match self {
            Self::All => serializer.serialize_str("*"),
            Self::Only(apps) => apps.serialize(serializer),
        }
    }
}

impl<'de> Deserialize<'de> for Modules {
    fn deserialize<D: Deserializer<'de>>(deserializer: D) -> Result<Self, D::Error> {
        #[derive(Deserialize)]
        #[serde(untagged)]
        enum Raw {
            Star(String),
            List(Vec<String>),
        }
        match Raw::deserialize(deserializer)? {
            Raw::Star(star) if star == "*" => Ok(Self::All),
            Raw::Star(other) => Err(serde::de::Error::custom(format!(
                "modules is \"*\" or a list of app codes, not {other:?}"
            ))),
            Raw::List(apps) => Ok(Self::Only(apps)),
        }
    }
}

/// RFC 3339 timestamps (`2026-12-05T00:00:00Z`) in the token's JSON.
mod rfc3339 {
    use serde::{Deserialize, Deserializer, Serializer};
    use time::OffsetDateTime;
    use time::format_description::well_known::Rfc3339;

    pub(super) fn serialize<S: Serializer>(
        at: &OffsetDateTime,
        serializer: S,
    ) -> Result<S::Ok, S::Error> {
        let text = at.format(&Rfc3339).map_err(serde::ser::Error::custom)?;
        serializer.serialize_str(&text)
    }

    pub(super) fn deserialize<'de, D: Deserializer<'de>>(
        deserializer: D,
    ) -> Result<OffsetDateTime, D::Error> {
        let text = String::deserialize(deserializer)?;
        OffsetDateTime::parse(&text, &Rfc3339)
            .map(|at| at.to_offset(time::UtcOffset::UTC))
            .map_err(|_| serde::de::Error::custom(format!("{text:?} is not an RFC 3339 time")))
    }
}

/// What a licence says: the token's JSON.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Licence {
    /// The licence's own id (`lic_…`), for support and the ledger.
    pub id: String,
    /// The id of the key that signed it.
    pub kid: String,
    /// Who it was issued to.
    pub customer: String,
    /// The commercial edition (`self-hosted`); shown, not enforced.
    pub edition: String,
    /// Active members across the install; `None` is unlimited.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub seats: Option<u32>,
    pub modules: Modules,
    /// The support tier (`standard`, `priority`, …); shown, not enforced.
    pub support: String,
    /// Entitled to the `lts` release channel.
    #[serde(default)]
    pub lts: bool,
    #[serde(with = "rfc3339")]
    pub issued: OffsetDateTime,
    #[serde(with = "rfc3339")]
    pub not_before: OffsetDateTime,
    #[serde(with = "rfc3339")]
    pub expires: OffsetDateTime,
}

/// Where a licence stands at a moment.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Status {
    /// Before `notBefore`.
    NotYetValid,
    Valid,
    /// Expired, at most [`GRACE_DAYS`] days ago.
    Grace,
    /// Expired more than [`GRACE_DAYS`] days ago: read-only.
    Expired,
}

/// What an install runs as.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum State {
    /// No licence: the community edition.
    Community,
    Valid,
    Grace,
    Expired,
    /// Refused: malformed, untrusted, tampered with or not valid yet.
    Invalid,
}

impl State {
    /// `community`, `valid`, `grace`, `expired` or `invalid`.
    pub fn as_str(self) -> &'static str {
        match self {
            Self::Community => "community",
            Self::Valid => "valid",
            Self::Grace => "grace",
            Self::Expired => "expired",
            Self::Invalid => "invalid",
        }
    }

    /// The state of an install carrying `licence` (already verified) at `now`.
    pub fn of(licence: Option<&Licence>, now: OffsetDateTime) -> Self {
        match licence.map(|licence| licence.status_at(now)) {
            None => Self::Community,
            Some(Status::NotYetValid) => Self::Invalid,
            Some(Status::Valid) => Self::Valid,
            Some(Status::Grace) => Self::Grace,
            Some(Status::Expired) => Self::Expired,
        }
    }
}

impl fmt::Display for State {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str(self.as_str())
    }
}

const DAY_SECONDS: i64 = 86_400;

impl Licence {
    /// When the install becomes read-only: [`GRACE_DAYS`] after `expires`.
    pub fn read_only_at(&self) -> OffsetDateTime {
        self.expires.checked_add(GRACE).unwrap_or(self.expires)
    }

    pub fn status_at(&self, now: OffsetDateTime) -> Status {
        if now < self.not_before {
            Status::NotYetValid
        } else if now < self.expires {
            Status::Valid
        } else if now < self.read_only_at() {
            Status::Grace
        } else {
            Status::Expired
        }
    }

    /// Whole days left, rounded up: until `expires` while valid, until
    /// read-only in grace; `None` otherwise.
    pub fn days_left(&self, now: OffsetDateTime) -> Option<u32> {
        let until = match self.status_at(now) {
            Status::Valid => self.expires,
            Status::Grace => self.read_only_at(),
            Status::NotYetValid | Status::Expired => return None,
        };
        let seconds = (until - now).whole_seconds();
        u32::try_from((seconds + DAY_SECONDS - 1) / DAY_SECONDS).ok()
    }

    /// The fields' own rules; the signature says nothing about these.
    pub fn validate(&self) -> Result<(), LicenceError> {
        let text = |name: &str, value: &str, max: usize| {
            if value.trim().is_empty() || value.chars().count() > max {
                Err(LicenceError::Malformed(format!(
                    "{name} must be 1 to {max} characters"
                )))
            } else {
                Ok(())
            }
        };
        text("id", &self.id, 64)?;
        text("kid", &self.kid, 64)?;
        text("customer", &self.customer, 200)?;
        text("edition", &self.edition, 64)?;
        text("support", &self.support, 64)?;
        if self.seats == Some(0) {
            return Err(LicenceError::Malformed(
                "seats is at least 1 (leave it out for unlimited)".to_owned(),
            ));
        }
        if let Modules::Only(apps) = &self.modules {
            if apps.is_empty() {
                return Err(LicenceError::Malformed(
                    "modules is \"*\" or a list of at least one app code".to_owned(),
                ));
            }
            if let Some(bad) = apps.iter().find(|app| !is_app_code(app)) {
                return Err(LicenceError::Malformed(format!(
                    "{bad:?} is not an app code"
                )));
            }
        }
        if self.expires <= self.not_before {
            return Err(LicenceError::Malformed(
                "expires must be after notBefore".to_owned(),
            ));
        }
        Ok(())
    }

    /// `base64url(json)`: the token's middle part.
    pub fn encode_payload(&self) -> String {
        // A struct of strings, numbers and times always serializes.
        URL_SAFE_NO_PAD.encode(serde_json::to_vec(self).unwrap_or_default())
    }
}

/// An app code: lowercase letters, digits and dashes, as `PERMISSION_APPS`.
fn is_app_code(app: &str) -> bool {
    !app.is_empty()
        && app.len() <= 64
        && app
            .bytes()
            .all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b == b'-' || b == b'_')
}

/// Why a token was refused.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum LicenceError {
    /// Not a `wsl1` token, bad base64 or JSON, or a field breaks its rules.
    Malformed(String),
    /// Signed by a key this build doesn't trust (the `kid`).
    UnknownKey(String),
    /// The signature doesn't match: tampered with, or signed by another key.
    BadSignature,
    /// Not valid before this time.
    NotYetValid(OffsetDateTime),
}

impl fmt::Display for LicenceError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::Malformed(why) => write!(f, "not a valid WeldSuite licence: {why}"),
            Self::UnknownKey(kid) => write!(
                f,
                "the licence is signed by key {kid:?}, which this build of WeldSuite doesn't trust"
            ),
            Self::BadSignature => f.write_str(
                "the licence's signature doesn't match: it was changed or not signed by WeldSuite",
            ),
            Self::NotYetValid(at) => {
                write!(f, "the licence is not valid before {}", format_time(*at))
            }
        }
    }
}

impl std::error::Error for LicenceError {}

/// RFC 3339 in UTC, as the token writes it.
pub fn format_time(at: OffsetDateTime) -> String {
    at.to_offset(time::UtcOffset::UTC)
        .format(&Rfc3339)
        .unwrap_or_default()
}

/// The bytes the signature covers: `wsl1.<payload>`.
pub fn signing_input(payload: &str) -> Vec<u8> {
    format!("{PREFIX}.{payload}").into_bytes()
}

/// The token from its payload and signature.
pub fn assemble(payload: &str, signature: &[u8; 64]) -> String {
    format!("{PREFIX}.{payload}.{}", URL_SAFE_NO_PAD.encode(signature))
}

/// The token's parts: the payload text, its decoded JSON and the signature.
struct Parts<'a> {
    payload: &'a str,
    json: Vec<u8>,
    signature: Vec<u8>,
}

fn split(token: &str) -> Result<Parts<'_>, LicenceError> {
    let malformed = |why: &str| LicenceError::Malformed(why.to_owned());
    if token.len() > MAX_TOKEN_BYTES {
        return Err(malformed("the token is too long"));
    }
    let mut parts = token.split('.');
    let (Some(prefix), Some(payload), Some(signature), None) =
        (parts.next(), parts.next(), parts.next(), parts.next())
    else {
        return Err(malformed("a licence is wsl1.<payload>.<signature>"));
    };
    if prefix != PREFIX {
        return Err(malformed("a licence starts with wsl1."));
    }
    let json = URL_SAFE_NO_PAD
        .decode(payload)
        .map_err(|_| malformed("the payload is not base64url"))?;
    let signature = URL_SAFE_NO_PAD
        .decode(signature)
        .map_err(|_| malformed("the signature is not base64url"))?;
    if signature.len() != 64 {
        return Err(malformed("the signature is not 64 bytes"));
    }
    Ok(Parts {
        payload,
        json,
        signature,
    })
}

fn parse_claims(json: &[u8]) -> Result<Licence, LicenceError> {
    let licence: Licence = serde_json::from_slice(json)
        .map_err(|error| LicenceError::Malformed(format!("the payload: {error}")))?;
    licence.validate()?;
    Ok(licence)
}

/// Verifies `token` (surrounding whitespace ignored) against `keyring` and
/// returns what it says. Says nothing about time: see [`check`].
pub fn verify(token: &str, keyring: &Keyring) -> Result<Licence, LicenceError> {
    #[derive(Deserialize)]
    struct KeyId {
        kid: String,
    }
    let parts = split(token.trim())?;
    // The key first, from the unverified payload: a changed claim then reads
    // as a bad signature, not as whatever the change broke.
    let kid = serde_json::from_slice::<KeyId>(&parts.json)
        .map_err(|_| LicenceError::Malformed("the payload names no key (kid)".to_owned()))?
        .kid;
    let key = keyring
        .get(&kid)
        .ok_or_else(|| LicenceError::UnknownKey(kid.clone()))?;
    aws_lc_rs::signature::UnparsedPublicKey::new(&aws_lc_rs::signature::ED25519, &key[..])
        .verify(&signing_input(parts.payload), &parts.signature)
        .map_err(|_| LicenceError::BadSignature)?;
    parse_claims(&parts.json)
}

/// [`verify`], and refused before its `notBefore`. An expired licence is
/// still a licence: its [`Licence::status_at`] says so.
pub fn check(token: &str, keyring: &Keyring, now: OffsetDateTime) -> Result<Licence, LicenceError> {
    let licence = verify(token, keyring)?;
    if licence.status_at(now) == Status::NotYetValid {
        return Err(LicenceError::NotYetValid(licence.not_before));
    }
    Ok(licence)
}

/// What `token` claims, without checking who signed it: for showing a
/// token that was refused. Never trust its answer.
pub fn decode_unverified(token: &str) -> Result<Licence, LicenceError> {
    parse_claims(&split(token.trim())?.json)
}

/// The Ed25519 public key of a 32-byte seed.
#[cfg(any(test, feature = "signing"))]
pub fn public_key_of_seed(seed: &[u8; 32]) -> Result<[u8; 32], LicenceError> {
    use aws_lc_rs::signature::KeyPair as _;
    let pair = aws_lc_rs::signature::Ed25519KeyPair::from_seed_unchecked(seed)
        .map_err(|_| LicenceError::Malformed("not an Ed25519 seed".to_owned()))?;
    <[u8; 32]>::try_from(pair.public_key().as_ref())
        .map_err(|_| LicenceError::Malformed("not an Ed25519 public key".to_owned()))
}

/// Signs `licence` with a raw Ed25519 seed: the licensor's file key, for
/// tests. Production licences are signed on the hardware token.
#[cfg(any(test, feature = "signing"))]
pub fn sign_with_seed(licence: &Licence, seed: &[u8; 32]) -> Result<String, LicenceError> {
    licence.validate()?;
    let pair = aws_lc_rs::signature::Ed25519KeyPair::from_seed_unchecked(seed)
        .map_err(|_| LicenceError::Malformed("not an Ed25519 seed".to_owned()))?;
    let payload = licence.encode_payload();
    let signature = pair.sign(&signing_input(&payload));
    let signature = <[u8; 64]>::try_from(signature.as_ref())
        .map_err(|_| LicenceError::Malformed("not an Ed25519 signature".to_owned()))?;
    Ok(assemble(&payload, &signature))
}
