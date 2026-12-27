//! The unsubscribe link of a campaign email: the hosted page in the footer
//! and the one-click `List-Unsubscribe` header (RFC 8058).
//!
//! The link is `https://<REACH_LINK_DOMAIN>/public/reach/unsubscribe/<token>`
//! and the token `<workspace id>.<message id>.<sig>`: the workspace leads the
//! public route to its tenant, the message (`reach_messages`) says who opts
//! out of what, and `sig` is the first 22 characters of
//! `base64url(HMAC-SHA256(key, "weldreach:unsubscribe|<workspace>|<message>"))`.
//! The key is the install's field key (`DATABASE_ENCRYPTION_KEY(_V2)`), so a
//! link needs no secret of its own; links signed with the older key keep
//! working while it is configured.
//!
//! Cold email carries no `WeldSuite` domain (ADR REACH-001), so the link
//! domain is a host of its own. Without one, emails keep the `mailto:`
//! `List-Unsubscribe` only.

use base64::Engine as _;
use base64::engine::general_purpose::URL_SAFE_NO_PAD;
use hmac::{Hmac, KeyInit, Mac};
use sha2::Sha256;
use weldsuite_db::Keyring;

const SIG_LEN: usize = 22;

/// The path the public route is served under.
pub const UNSUBSCRIBE_PATH: &str = "/public/reach/unsubscribe";

/// What a verified token names.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct UnsubscribeToken {
    pub workspace_id: String,
    /// The `reach_messages` row the link was sent in.
    pub message_id: String,
}

fn valid_part(part: &str) -> bool {
    !part.is_empty()
        && part.len() <= 64
        && part
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b == b'_' || b == b'-')
}

fn mac(key: &str, workspace_id: &str, message_id: &str) -> Option<Hmac<Sha256>> {
    let mut mac = <Hmac<Sha256> as KeyInit>::new_from_slice(key.as_bytes()).ok()?;
    mac.update(format!("weldreach:unsubscribe|{workspace_id}|{message_id}").as_bytes());
    Some(mac)
}

fn signature(key: &str, workspace_id: &str, message_id: &str) -> Option<String> {
    let bytes = mac(key, workspace_id, message_id)?.finalize().into_bytes();
    let mut encoded = URL_SAFE_NO_PAD.encode(bytes);
    encoded.truncate(SIG_LEN);
    Some(encoded)
}

/// Equal-length comparison that does not stop at the first difference.
fn constant_time_eq(a: &[u8], b: &[u8]) -> bool {
    a.len() == b.len() && a.iter().zip(b).fold(0_u8, |acc, (x, y)| acc | (x ^ y)) == 0
}

fn keys(keyring: &Keyring) -> impl Iterator<Item = &str> {
    [keyring.v2.as_deref(), keyring.v1.as_deref()]
        .into_iter()
        .flatten()
        .filter(|key| !key.is_empty())
}

/// The token of a message's link; `None` without a key.
pub fn sign(keyring: &Keyring, workspace_id: &str, message_id: &str) -> Option<String> {
    let sig = signature(keys(keyring).next()?, workspace_id, message_id)?;
    Some(format!("{workspace_id}.{message_id}.{sig}"))
}

/// What a token names; `None` when it is forged, edited or malformed.
pub fn verify(keyring: &Keyring, token: &str) -> Option<UnsubscribeToken> {
    if token.len() > 256 {
        return None;
    }
    let parts: Vec<&str> = token.split('.').collect();
    let [workspace_id, message_id, sig] = parts.as_slice() else {
        return None;
    };
    if !valid_part(workspace_id) || !valid_part(message_id) || sig.len() != SIG_LEN {
        return None;
    }
    keys(keyring)
        .filter_map(|key| signature(key, workspace_id, message_id))
        .any(|expected| constant_time_eq(expected.as_bytes(), sig.as_bytes()))
        .then(|| UnsubscribeToken {
            workspace_id: (*workspace_id).to_owned(),
            message_id: (*message_id).to_owned(),
        })
}

/// The install's link domain (`REACH_LINK_DOMAIN`).
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct LinkDomain(String);

impl LinkDomain {
    /// A host (`links.example.eu`) or an origin (`http://localhost:8080`).
    pub fn new(domain: &str) -> Option<Self> {
        let trimmed = domain.trim().trim_end_matches('/');
        if trimmed.is_empty() {
            return None;
        }
        let origin = if trimmed.starts_with("https://") || trimmed.starts_with("http://") {
            trimmed.to_owned()
        } else {
            format!("https://{trimmed}")
        };
        Some(Self(origin))
    }

    /// `REACH_LINK_DOMAIN` from the process environment.
    pub fn from_env() -> Option<Self> {
        std::env::var("REACH_LINK_DOMAIN")
            .ok()
            .and_then(|domain| Self::new(&domain))
    }

    /// The page of `token`.
    pub fn url(&self, token: &str) -> String {
        format!("{}{UNSUBSCRIBE_PATH}/{token}", self.0)
    }
}

/// Whose links a send writes: the link domain and the workspace.
#[derive(Debug, Clone, Copy)]
pub struct WorkspaceLinks<'a> {
    pub domain: &'a LinkDomain,
    /// `workspaces.id`.
    pub workspace_id: &'a str,
}

impl WorkspaceLinks<'_> {
    /// The link of message `message_id`; `None` when it cannot be signed.
    pub fn url(&self, keyring: &Keyring, message_id: &str) -> Option<String> {
        sign(keyring, self.workspace_id, message_id).map(|token| self.domain.url(&token))
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn keyring(v1: Option<&str>, v2: Option<&str>) -> Keyring {
        Keyring {
            v1: v1.map(str::to_owned),
            v2: v2.map(str::to_owned),
        }
    }

    #[test]
    fn a_token_names_its_message_and_nothing_else_passes() {
        let ring = keyring(Some("old"), None);
        let token = sign(&ring, "ws_1", "rmsg_1").expect("token");
        assert_eq!(
            verify(&ring, &token),
            Some(UnsubscribeToken {
                workspace_id: "ws_1".to_owned(),
                message_id: "rmsg_1".to_owned(),
            })
        );
        for forged in [
            token.replace("rmsg_1", "rmsg_2"),
            token.replace("ws_1", "ws_2"),
            format!("{token}x"),
            "ws_1.rmsg_1".to_owned(),
            String::new(),
            "x".repeat(300),
        ] {
            assert_eq!(verify(&ring, &forged), None, "{forged}");
        }
        assert_eq!(verify(&keyring(Some("other"), None), &token), None);
    }

    #[test]
    fn a_link_outlives_a_new_key() {
        let token = sign(&keyring(Some("old"), None), "ws_1", "rmsg_1").expect("token");
        let rotated = keyring(Some("old"), Some("new"));
        assert!(verify(&rotated, &token).is_some());
        assert_ne!(sign(&rotated, "ws_1", "rmsg_1"), Some(token));
        assert_eq!(sign(&keyring(None, None), "ws_1", "rmsg_1"), None);
    }

    #[test]
    fn link_domains() {
        let url = |domain: &str| LinkDomain::new(domain).map(|d| d.url("t"));
        assert_eq!(
            url("links.example.eu/").as_deref(),
            Some("https://links.example.eu/public/reach/unsubscribe/t")
        );
        assert_eq!(
            url("http://localhost:8080").as_deref(),
            Some("http://localhost:8080/public/reach/unsubscribe/t")
        );
        assert_eq!(url("  "), None);
    }
}
