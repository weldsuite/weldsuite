//! The download link's token: `v1.<workspace id>.<export id>.<expiry>.<sig>`,
//! HMAC-SHA256 under `STORAGE_SIGNING_KEY` over a purpose string of its
//! own, so no other signed value of the install (a files cookie, a signed
//! object URL) verifies as one. The expiry is in Unix seconds.

use std::time::{SystemTime, UNIX_EPOCH};

use aws_lc_rs::{constant_time, hmac};
use base64::Engine;
use base64::engine::general_purpose::URL_SAFE_NO_PAD;

/// Seconds since the Unix epoch.
pub(super) fn now_seconds() -> i64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map_or(0, |elapsed| {
            i64::try_from(elapsed.as_secs()).unwrap_or(i64::MAX)
        })
}

fn message(workspace_id: &str, export_id: &str, expires: i64) -> String {
    format!("ws-export-download:v1:{workspace_id}:{export_id}:{expires}")
}

fn signature(secret: &str, message: &str) -> String {
    let key = hmac::Key::new(hmac::HMAC_SHA256, secret.as_bytes());
    URL_SAFE_NO_PAD.encode(hmac::sign(&key, message.as_bytes()).as_ref())
}

/// An id as ids are made (`ws_…`, `wsexp_…`): nothing that could split
/// the token or the purpose string.
fn plain_id(id: &str) -> bool {
    !id.is_empty()
        && id.len() <= 64
        && id
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || c == '_' || c == '-')
}

/// A token for the export `export_id` of `workspace_id`, valid until
/// `expires`.
pub(super) fn sign(secret: &str, workspace_id: &str, export_id: &str, expires: i64) -> String {
    let sig = signature(secret, &message(workspace_id, export_id, expires));
    format!("v1.{workspace_id}.{export_id}.{expires}.{sig}")
}

/// The workspace and export of an unexpired token signed with `secret`.
pub(super) fn verify(secret: &str, token: &str, now: i64) -> Option<(String, String)> {
    let mut parts = token.split('.');
    let (Some("v1"), Some(workspace_id), Some(export_id), Some(expires), Some(sig), None) = (
        parts.next(),
        parts.next(),
        parts.next(),
        parts.next(),
        parts.next(),
        parts.next(),
    ) else {
        return None;
    };
    if !plain_id(workspace_id) || !plain_id(export_id) {
        return None;
    }
    if expires.is_empty() || !expires.bytes().all(|b| b.is_ascii_digit()) {
        return None;
    }
    let expires: i64 = expires.parse().ok()?;
    let expected = signature(secret, &message(workspace_id, export_id, expires));
    if constant_time::verify_slices_are_equal(expected.as_bytes(), sig.as_bytes()).is_err() {
        return None;
    }
    (expires > now).then(|| (workspace_id.to_owned(), export_id.to_owned()))
}

#[cfg(test)]
mod tests {
    use super::*;

    const KEY: &str = "a-signing-key-for-tests";

    #[test]
    fn a_token_verifies_until_it_expires() {
        let token = sign(KEY, "ws_1", "wsexp_2", 1_000);
        assert_eq!(
            verify(KEY, &token, 999),
            Some(("ws_1".to_owned(), "wsexp_2".to_owned()))
        );
        assert_eq!(verify(KEY, &token, 1_000), None);
    }

    #[test]
    fn a_token_is_bound_to_its_key_workspace_and_export() {
        let token = sign(KEY, "ws_1", "wsexp_2", 1_000);
        assert_eq!(verify("another-key", &token, 0), None);
        let other_workspace = token.replacen("ws_1", "ws_9", 1);
        assert_eq!(verify(KEY, &other_workspace, 0), None);
        let other_export = token.replacen("wsexp_2", "wsexp_3", 1);
        assert_eq!(verify(KEY, &other_export, 0), None);
        let later = token.replacen(".1000.", ".9000.", 1);
        assert_eq!(verify(KEY, &later, 0), None);
    }

    #[test]
    fn malformed_tokens_are_refused() {
        let token = sign(KEY, "ws_1", "wsexp_2", 1_000);
        for bad in [
            String::new(),
            "v1".to_owned(),
            token.replacen("v1.", "v2.", 1),
            format!("{token}.extra"),
            token.replacen(".1000.", ".-1000.", 1),
            token.replacen(".1000.", "..", 1),
        ] {
            assert_eq!(verify(KEY, &bad, 0), None, "{bad}");
        }
    }
}
