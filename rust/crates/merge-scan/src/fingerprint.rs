//! Fingerprints: what makes a finding the same finding from one scan to the
//! next (ADR MERGE-010). Each survives line moves:
//!
//! | Kind | Fingerprint over |
//! |---|---|
//! | dependency | advisory id, purl without version, manifest path |
//! | secret | rule, HMAC of the secret, file path |
//! | code | rule, file path, hash of the normalised matched lines |
//! | config | check id, file path, resource |
//! | licence | purl without version, licence |
//!
//! A fingerprint is the SHA-256 (hex, 64 characters) of the kind and its
//! parts, separated by NUL so no two part lists collide.
//!
//! Secrets: the pod hashes each value with [`secret_hmac`] under a key the
//! server derives per workspace ([`workspace_secret_key`]) from
//! `MERGE_SECRET_FINGERPRINT_KEY`, so a weak password can't be recovered from
//! a plain hash, and the install's key never enters a pod.

use hmac::{Hmac, KeyInit, Mac};
use sha2::{Digest, Sha256};

use crate::kind::Kind;
use crate::sbom::purl_without_version;

/// The shortest secret that gets a preview.
pub const PREVIEW_MIN_LEN: usize = 20;

fn digest(kind: Kind, parts: &[&str]) -> String {
    let mut hasher = Sha256::new();
    hasher.update(kind.as_str().as_bytes());
    for part in parts {
        hasher.update([0u8]);
        hasher.update(part.as_bytes());
    }
    hex::encode(hasher.finalize())
}

/// A dependency finding: the advisory, the package (any version) and the
/// manifest it was found in.
pub fn dependency(advisory_id: &str, purl: &str, manifest_path: &str) -> String {
    digest(
        Kind::Dependency,
        &[advisory_id, &purl_without_version(purl), manifest_path],
    )
}

/// A secret finding.
pub fn secret(rule_id: &str, secret_hmac: &str, file: &str) -> String {
    digest(Kind::Secret, &[rule_id, secret_hmac, file])
}

/// A code (SAST) finding; `match_hash` is [`match_hash`] of the matched
/// lines.
pub fn code(rule_id: &str, file: &str, match_hash: &str) -> String {
    digest(Kind::Code, &[rule_id, file, match_hash])
}

/// An IaC finding.
pub fn config(check_id: &str, file: &str, resource: &str) -> String {
    digest(Kind::Config, &[check_id, file, resource])
}

/// A licence finding.
pub fn licence(purl: &str, licence: &str) -> String {
    digest(Kind::Licence, &[&purl_without_version(purl), licence])
}

/// The SHA-256 (hex) of the matched lines with whitespace runs collapsed and
/// trimmed, so re-indenting or reflowing doesn't make a new finding.
pub fn match_hash(matched: &str) -> String {
    let normalised = matched.split_whitespace().collect::<Vec<_>>().join(" ");
    hex::encode(Sha256::digest(normalised.as_bytes()))
}

/// The key a workspace's secrets are hashed under:
/// `HMAC-SHA256(MERGE_SECRET_FINGERPRINT_KEY, "weldmerge-secret:" + workspace id)`,
/// hex. What the server puts in a [`crate::ScanRequest`].
///
/// # Panics
///
/// Never: HMAC takes a key of any length.
pub fn workspace_secret_key(install_key: &str, workspace_id: &str) -> String {
    let mut mac = Hmac::<Sha256>::new_from_slice(install_key.as_bytes()).expect("any key length");
    mac.update(b"weldmerge-secret:");
    mac.update(workspace_id.as_bytes());
    hex::encode(mac.finalize().into_bytes())
}

/// `HMAC-SHA256(key, secret)`, hex: the only trace of a secret's value that
/// leaves the pod. `key_hex` is a [`workspace_secret_key`]; one that is not
/// hex is used as its bytes.
///
/// # Panics
///
/// Never: HMAC takes a key of any length.
pub fn secret_hmac(key_hex: &str, secret: &str) -> String {
    let key = hex::decode(key_hex).unwrap_or_else(|_| key_hex.as_bytes().to_vec());
    let mut mac = Hmac::<Sha256>::new_from_slice(&key).expect("any key length");
    mac.update(secret.as_bytes());
    hex::encode(mac.finalize().into_bytes())
}

/// The first and last four characters of a secret of at least
/// [`PREVIEW_MIN_LEN`] characters (`ghp_…x9Qz`); `None` for a shorter one,
/// whose ends would give too much of it away.
pub fn secret_preview(secret: &str) -> Option<String> {
    let chars: Vec<char> = secret.chars().collect();
    if chars.len() < PREVIEW_MIN_LEN {
        return None;
    }
    let head: String = chars[..4].iter().collect();
    let tail: String = chars[chars.len() - 4..].iter().collect();
    Some(format!("{head}\u{2026}{tail}"))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn fingerprints_are_stable_and_distinct() {
        let a = dependency("GHSA-1", "pkg:npm/lodash@4.17.20", "package-lock.json");
        let b = dependency("GHSA-1", "pkg:npm/lodash@4.17.21", "package-lock.json");
        // The version doesn't count: a bump that doesn't fix is the same finding.
        assert_eq!(a, b);
        assert_eq!(a.len(), 64);
        assert_ne!(
            a,
            dependency("GHSA-1", "pkg:npm/lodash@4.17.20", "web/package-lock.json")
        );
        // NUL separation: moving text between parts changes the fingerprint.
        assert_ne!(config("a", "bc", "d"), config("ab", "c", "d"));
        assert_ne!(
            code("r", "f", &match_hash("x")),
            secret("r", &match_hash("x"), "f")
        );
        assert_eq!(
            licence("pkg:npm/a@1", "GPL-3.0-only"),
            licence("pkg:npm/a@2", "GPL-3.0-only")
        );
    }

    #[test]
    fn match_hash_ignores_whitespace() {
        assert_eq!(
            match_hash("eval( input )\n"),
            match_hash("  eval(  input  )")
        );
        assert_ne!(match_hash("eval(input)"), match_hash("eval(other)"));
    }

    #[test]
    fn secrets_hash_per_workspace() {
        let install = "install-key";
        let a = workspace_secret_key(install, "ws_a");
        let b = workspace_secret_key(install, "ws_b");
        assert_ne!(a, b);
        assert_eq!(a.len(), 64);
        let h1 = secret_hmac(&a, "hunter2");
        assert_eq!(h1, secret_hmac(&a, "hunter2"));
        assert_ne!(h1, secret_hmac(&b, "hunter2"));
        assert_ne!(h1, hex::encode(Sha256::digest(b"hunter2")));
    }

    #[test]
    fn previews_only_long_secrets() {
        assert_eq!(secret_preview("short-secret"), None);
        assert_eq!(
            secret_preview("ghp_abcdefghijklmnopqrstuvwx9Qz").as_deref(),
            Some("ghp_\u{2026}x9Qz")
        );
    }
}
