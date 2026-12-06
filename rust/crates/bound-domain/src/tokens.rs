//! The tokens in `WeldBound`'s public links, and the URLs built from them.
//!
//! A link token is `<workspace id>.<id>[.<link idx>].<sig>`: the workspace
//! leads the public route to its tenant database, `id` is the send (or the
//! person, for `p`), and `sig` is the first 22 characters of
//! `base64url(HMAC-SHA256(key, "<kind>|<workspace id>|<id>[|<idx>]"))`. The
//! kind is part of what is signed, so a click token cannot be replayed as an
//! unsubscribe token. Tokens are stateless; a forged or edited one is refused
//! and the public routes answer it with the same 404 as an unknown one.
//!
//! Double opt-in tokens are different: random, stored only as a SHA-256 hash
//! (`bound_subscriptions.confirm_token_hash`) and valid for seven days
//! ([`confirm_token`], [`parse_confirm_token`]).

use base64::Engine as _;
use base64::engine::general_purpose::URL_SAFE_NO_PAD;
use hmac::{Hmac, KeyInit, Mac};
use sha2::{Digest, Sha256};

/// Length of the signature in a link token.
const SIG_LEN: usize = 22;
/// Random characters in a double opt-in token.
const CONFIRM_LEN: usize = 32;
/// How long a double opt-in token is valid, in days.
pub const CONFIRM_VALID_DAYS: i64 = 7;

/// What a link token is for.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash)]
pub enum TokenKind {
    /// `c`: a click on a link (send id + link index).
    Click,
    /// `o`: the open pixel (send id).
    Open,
    /// `u`: unsubscribe and preferences from a message (send id).
    Unsubscribe,
    /// `p`: preferences without a send (person id).
    Preferences,
    /// `v`: the web view (send id).
    WebView,
}

impl TokenKind {
    #[must_use]
    pub const fn as_char(self) -> char {
        match self {
            Self::Click => 'c',
            Self::Open => 'o',
            Self::Unsubscribe => 'u',
            Self::Preferences => 'p',
            Self::WebView => 'v',
        }
    }

    #[must_use]
    pub const fn from_char(kind: char) -> Option<Self> {
        match kind {
            'c' => Some(Self::Click),
            'o' => Some(Self::Open),
            'u' => Some(Self::Unsubscribe),
            'p' => Some(Self::Preferences),
            'v' => Some(Self::WebView),
            _ => None,
        }
    }
}

/// A verified token's contents.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct TokenParts {
    pub workspace_id: String,
    /// The send id (the person id for [`TokenKind::Preferences`]).
    pub id: String,
    /// The link index, for [`TokenKind::Click`] only.
    pub idx: Option<u32>,
}

/// Why a token is refused. The public routes answer all of them with 404.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum TokenError {
    Malformed,
    BadSignature,
}

impl std::fmt::Display for TokenError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            Self::Malformed => f.write_str("malformed token"),
            Self::BadSignature => f.write_str("bad token signature"),
        }
    }
}

impl std::error::Error for TokenError {}

fn valid_part(part: &str) -> bool {
    !part.is_empty()
        && part.len() <= 64
        && part
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b == b'_' || b == b'-')
}

fn signature(
    key: &[u8],
    kind: TokenKind,
    workspace_id: &str,
    id: &str,
    idx: Option<u32>,
) -> String {
    let payload = match idx {
        Some(idx) => format!("{}|{workspace_id}|{id}|{idx}", kind.as_char()),
        None => format!("{}|{workspace_id}|{id}", kind.as_char()),
    };
    let mut mac =
        <Hmac<Sha256> as KeyInit>::new_from_slice(key).expect("HMAC takes a key of any length");
    mac.update(payload.as_bytes());
    let encoded = URL_SAFE_NO_PAD.encode(mac.finalize().into_bytes());
    encoded[..SIG_LEN].to_owned()
}

/// Equal-length comparison that does not stop at the first difference.
fn constant_time_eq(a: &[u8], b: &[u8]) -> bool {
    if a.len() != b.len() {
        return false;
    }
    a.iter().zip(b).fold(0_u8, |acc, (x, y)| acc | (x ^ y)) == 0
}

/// The token text. `idx` belongs to [`TokenKind::Click`] only; other kinds
/// ignore it.
///
/// # Panics
///
/// Never in practice: HMAC takes a key of any length.
#[must_use]
pub fn sign(key: &[u8], kind: TokenKind, workspace_id: &str, id: &str, idx: Option<u32>) -> String {
    let idx = if kind == TokenKind::Click { idx } else { None };
    let sig = signature(key, kind, workspace_id, id, idx);
    match idx {
        Some(idx) => format!("{workspace_id}.{id}.{idx}.{sig}"),
        None => format!("{workspace_id}.{id}.{sig}"),
    }
}

/// Checks a token of the given kind and returns what it carries.
///
/// # Errors
///
/// [`TokenError::Malformed`] when the text is not a token of that kind,
/// [`TokenError::BadSignature`] when it was not signed with `key` or was
/// edited.
pub fn verify(key: &[u8], kind: TokenKind, token: &str) -> Result<TokenParts, TokenError> {
    if token.len() > 256 {
        return Err(TokenError::Malformed);
    }
    let parts: Vec<&str> = token.split('.').collect();
    let (workspace_id, id, idx, sig) = match (kind, parts.as_slice()) {
        (TokenKind::Click, [ws, id, idx, sig]) => {
            if idx.is_empty() || idx.len() > 6 || !idx.bytes().all(|b| b.is_ascii_digit()) {
                return Err(TokenError::Malformed);
            }
            let idx: u32 = idx.parse().map_err(|_| TokenError::Malformed)?;
            (*ws, *id, Some(idx), *sig)
        }
        (TokenKind::Click, _) => return Err(TokenError::Malformed),
        (_, [ws, id, sig]) => (*ws, *id, None, *sig),
        _ => return Err(TokenError::Malformed),
    };
    if !valid_part(workspace_id) || !valid_part(id) || sig.len() != SIG_LEN {
        return Err(TokenError::Malformed);
    }
    let expected = signature(key, kind, workspace_id, id, idx);
    if !constant_time_eq(expected.as_bytes(), sig.as_bytes()) {
        return Err(TokenError::BadSignature);
    }
    Ok(TokenParts {
        workspace_id: workspace_id.to_owned(),
        id: id.to_owned(),
        idx,
    })
}

/// The workspace id at the front of a token, before it is verified: the
/// public routes need it to find the tenant (and the key is global, so the
/// signature check can follow).
#[must_use]
pub fn workspace_of(token: &str) -> Option<&str> {
    let first = token.split('.').next()?;
    valid_part(first).then_some(first)
}

const ALPHANUMERIC: &[u8] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789";

fn random_alphanumeric(len: usize) -> String {
    let mut out = String::with_capacity(len);
    // 248 is the largest multiple of 62 below 256: rejecting the rest keeps
    // every character equally likely.
    while out.len() < len {
        let mut bytes = [0_u8; 64];
        getrandom::fill(&mut bytes).expect("the operating system has a random source");
        for byte in bytes {
            if byte < 248 && out.len() < len {
                out.push(char::from(
                    ALPHANUMERIC[usize::from(byte) % ALPHANUMERIC.len()],
                ));
            }
        }
    }
    out
}

/// SHA-256 (lower-case hex) of a double opt-in token, as stored.
#[must_use]
pub fn hash_confirm_token(token: &str) -> String {
    hex::encode(Sha256::digest(token.as_bytes()))
}

/// A new double opt-in token for a workspace (`<workspace id>.<32 random
/// alphanumerics>`) and its SHA-256 hex, which is all that is stored.
#[must_use]
pub fn confirm_token(workspace_id: &str) -> (String, String) {
    let token = format!("{workspace_id}.{}", random_alphanumeric(CONFIRM_LEN));
    let hash = hash_confirm_token(&token);
    (token, hash)
}

/// Splits a double opt-in token into its workspace id and the hash to look
/// the subscription up by. `None` when the text is not shaped like one.
#[must_use]
pub fn parse_confirm_token(token: &str) -> Option<(String, String)> {
    let (workspace_id, random) = token.split_once('.')?;
    if !valid_part(workspace_id)
        || random.len() != CONFIRM_LEN
        || !random.bytes().all(|b| b.is_ascii_alphanumeric())
    {
        return None;
    }
    Some((workspace_id.to_owned(), hash_confirm_token(token)))
}

/// The public URLs of one install, from its link domain (`BOUND_LINK_DOMAIN`).
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Urls {
    base: String,
    host: String,
}

impl Urls {
    /// `links.example.eu` (or a full `https://links.example.eu` / local
    /// `http://localhost:3033` origin).
    #[must_use]
    pub fn new(link_domain: &str) -> Self {
        let trimmed = link_domain.trim().trim_end_matches('/');
        let (base, host) = if let Some(host) = trimmed
            .strip_prefix("https://")
            .or_else(|| trimmed.strip_prefix("http://"))
        {
            (trimmed.to_owned(), host.to_owned())
        } else {
            (format!("https://{trimmed}"), trimmed.to_owned())
        };
        Self { base, host }
    }

    /// The origin, `https://<link domain>`.
    #[must_use]
    pub fn origin(&self) -> &str {
        &self.base
    }

    /// The host, for the `mailto:unsubscribe@<host>` address.
    #[must_use]
    pub fn host(&self) -> &str {
        &self.host
    }

    /// `L/public/bound/c/<t>`: 302 to the link.
    #[must_use]
    pub fn click(&self, token: &str) -> String {
        format!("{}/public/bound/c/{token}", self.base)
    }

    /// `L/public/bound/o/<t>`: the 1x1 GIF.
    #[must_use]
    pub fn open(&self, token: &str) -> String {
        format!("{}/public/bound/o/{token}", self.base)
    }

    /// `L/public/bound/l/<t>`: List-Unsubscribe (POST one-click, GET redirect).
    #[must_use]
    pub fn list_unsubscribe(&self, token: &str) -> String {
        format!("{}/public/bound/l/{token}", self.base)
    }

    /// `L/unsubscribe/<t>`: the portal page the footer links to.
    #[must_use]
    pub fn unsubscribe_page(&self, token: &str) -> String {
        format!("{}/unsubscribe/{token}", self.base)
    }

    /// `L/preferences/<t>`: the portal's preference centre.
    #[must_use]
    pub fn preferences_page(&self, token: &str) -> String {
        format!("{}/preferences/{token}", self.base)
    }

    /// `L/public/bound/v/<t>`: the web view.
    #[must_use]
    pub fn web_view(&self, token: &str) -> String {
        format!("{}/public/bound/v/{token}", self.base)
    }

    /// `L/confirm/<token>`: the double opt-in page.
    #[must_use]
    pub fn confirm_page(&self, token: &str) -> String {
        format!("{}/confirm/{token}", self.base)
    }

    /// `L/public/bound/a/<workspace id>/<file>`: an uploaded image.
    #[must_use]
    pub fn asset(&self, workspace_id: &str, file: &str) -> String {
        format!("{}/public/bound/a/{workspace_id}/{file}", self.base)
    }

    /// The `List-Unsubscribe` header value for an `u` token.
    #[must_use]
    pub fn list_unsubscribe_header(&self, token: &str) -> String {
        format!(
            "<{}>, <mailto:unsubscribe@{}?subject={token}>",
            self.list_unsubscribe(token),
            self.host
        )
    }
}

#[cfg(test)]
#[allow(clippy::unwrap_used, reason = "tests")]
mod tests {
    use super::*;

    /// A key made at run time: the code scan's hard-coded credential check flags a
    /// literal key, in a test too.
    fn random_key() -> [u8; 32] {
        let mut key = [0u8; 32];
        getrandom::fill(&mut key).unwrap();
        key
    }

    #[test]
    fn click_token_round_trips() {
        let key = random_key();
        let token = sign(&key, TokenKind::Click, "ws_abc", "bsnd_123", Some(7));
        let parts = verify(&key, TokenKind::Click, &token).unwrap();
        assert_eq!(
            parts,
            TokenParts {
                workspace_id: "ws_abc".into(),
                id: "bsnd_123".into(),
                idx: Some(7)
            }
        );
        assert_eq!(token.rsplit('.').next().unwrap().len(), 22);
        assert_eq!(workspace_of(&token), Some("ws_abc"));
    }

    #[test]
    fn other_kinds_round_trip_without_index() {
        let key = random_key();
        for kind in [
            TokenKind::Open,
            TokenKind::Unsubscribe,
            TokenKind::Preferences,
            TokenKind::WebView,
        ] {
            let token = sign(&key, kind, "ws_abc", "bsnd_123", Some(3));
            assert_eq!(token.matches('.').count(), 2, "idx ignored for {kind:?}");
            let parts = verify(&key, kind, &token).unwrap();
            assert_eq!(parts.id, "bsnd_123");
            assert_eq!(parts.idx, None);
        }
    }

    #[test]
    fn tampering_is_rejected() {
        let key = random_key();
        let token = sign(&key, TokenKind::Click, "ws_abc", "bsnd_123", Some(7));
        let edited_idx = token.replace(".7.", ".8.");
        assert_eq!(
            verify(&key, TokenKind::Click, &edited_idx),
            Err(TokenError::BadSignature)
        );
        let edited_id = token.replace("bsnd_123", "bsnd_124");
        assert_eq!(
            verify(&key, TokenKind::Click, &edited_id),
            Err(TokenError::BadSignature)
        );
        let edited_ws = token.replace("ws_abc", "ws_abd");
        assert_eq!(
            verify(&key, TokenKind::Click, &edited_ws),
            Err(TokenError::BadSignature)
        );
        assert_eq!(
            verify(&random_key(), TokenKind::Click, &token),
            Err(TokenError::BadSignature)
        );
    }

    #[test]
    fn a_token_is_only_valid_for_its_kind() {
        let key = random_key();
        let open = sign(&key, TokenKind::Open, "ws_abc", "bsnd_123", None);
        assert_eq!(
            verify(&key, TokenKind::Unsubscribe, &open),
            Err(TokenError::BadSignature)
        );
        assert_eq!(
            verify(&key, TokenKind::Click, &open),
            Err(TokenError::Malformed)
        );
    }

    #[test]
    fn malformed_tokens_are_rejected() {
        let key = random_key();
        for bad in [
            "",
            "a",
            "a.b",
            "a.b.c.d.e",
            "ws_abc.bsnd_1.short",
            "ws abc.bsnd_1.0123456789012345678901",
            "..",
        ] {
            assert!(verify(&key, TokenKind::Open, bad).is_err(), "{bad}");
        }
        assert!(
            verify(
                &key,
                TokenKind::Click,
                "ws_abc.bsnd_1.x.0123456789012345678901"
            )
            .is_err()
        );
        assert!(verify(&key, TokenKind::Open, &"a".repeat(300)).is_err());
    }

    #[test]
    fn confirm_tokens_hash_and_parse() {
        let (token, hash) = confirm_token("ws_abc");
        assert!(token.starts_with("ws_abc."));
        assert_eq!(token.len(), "ws_abc.".len() + 32);
        assert_eq!(hash.len(), 64);
        let (workspace, parsed_hash) = parse_confirm_token(&token).unwrap();
        assert_eq!(workspace, "ws_abc");
        assert_eq!(parsed_hash, hash);
        let (other, _) = confirm_token("ws_abc");
        assert_ne!(token, other);
        assert!(parse_confirm_token("ws_abc.short").is_none());
        assert!(parse_confirm_token("nodot").is_none());
        assert!(parse_confirm_token(&format!("ws_abc.{}!", "a".repeat(31))).is_none());
    }

    #[test]
    fn urls_follow_the_spec() {
        let urls = Urls::new("links.example.eu");
        assert_eq!(urls.origin(), "https://links.example.eu");
        assert_eq!(urls.click("T"), "https://links.example.eu/public/bound/c/T");
        assert_eq!(urls.open("T"), "https://links.example.eu/public/bound/o/T");
        assert_eq!(
            urls.list_unsubscribe("T"),
            "https://links.example.eu/public/bound/l/T"
        );
        assert_eq!(
            urls.unsubscribe_page("T"),
            "https://links.example.eu/unsubscribe/T"
        );
        assert_eq!(
            urls.preferences_page("T"),
            "https://links.example.eu/preferences/T"
        );
        assert_eq!(
            urls.web_view("T"),
            "https://links.example.eu/public/bound/v/T"
        );
        assert_eq!(urls.confirm_page("T"), "https://links.example.eu/confirm/T");
        assert_eq!(
            urls.asset("ws_1", "a.png"),
            "https://links.example.eu/public/bound/a/ws_1/a.png"
        );
        assert_eq!(
            urls.list_unsubscribe_header("T"),
            "<https://links.example.eu/public/bound/l/T>, <mailto:unsubscribe@links.example.eu?subject=T>"
        );
        assert_eq!(Urls::new("https://x.eu/").origin(), "https://x.eu");
        assert_eq!(Urls::new("http://localhost:3033").host(), "localhost:3033");
    }
}
