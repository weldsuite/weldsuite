//! Email addresses as `WeldBound` stores and shows them: normalised, hashed
//! (the suppression list and the consent log keep only the hash) and masked
//! (the public pages show `j***@example.com`).

use sha2::{Digest, Sha256};

/// The address as stored and compared: trimmed and lower-cased.
#[must_use]
pub fn normalize_email(email: &str) -> String {
    email.trim().to_lowercase()
}

/// SHA-256 (lower-case hex) of the normalised address.
#[must_use]
pub fn email_hash(email: &str) -> String {
    hex::encode(Sha256::digest(normalize_email(email).as_bytes()))
}

/// `j***@example.com`: the first character of the local part, then `***`.
/// Input without an `@` is masked completely.
#[must_use]
pub fn mask_email(email: &str) -> String {
    let email = email.trim();
    let Some((local, domain)) = email.rsplit_once('@') else {
        return "***".to_owned();
    };
    match local.chars().next() {
        Some(first) => format!("{first}***@{domain}"),
        None => format!("***@{domain}"),
    }
}

/// A cheap shape check (one `@`, a dotted domain, no spaces, at most 320
/// characters). Delivery is the real test; this keeps typos out.
#[must_use]
pub fn is_plausible_email(email: &str) -> bool {
    let email = email.trim();
    if email.is_empty()
        || email.len() > 320
        || email.chars().any(|c| c.is_whitespace() || c.is_control())
    {
        return false;
    }
    let Some((local, domain)) = email.split_once('@') else {
        return false;
    };
    !local.is_empty()
        && local.len() <= 64
        && !domain.contains('@')
        && domain.contains('.')
        && !domain.starts_with('.')
        && !domain.ends_with('.')
        && !domain.contains("..")
}

#[cfg(test)]
#[allow(clippy::unwrap_used, reason = "tests")]
mod tests {
    use super::*;

    #[test]
    fn normalizes() {
        assert_eq!(normalize_email("  Jane@Example.COM "), "jane@example.com");
    }

    #[test]
    fn hash_ignores_case_and_whitespace() {
        assert_eq!(
            email_hash("Jane@Example.com "),
            email_hash("jane@example.com")
        );
        assert_eq!(email_hash("a@b.co").len(), 64);
        assert_ne!(email_hash("a@b.co"), email_hash("c@b.co"));
    }

    #[test]
    fn masks() {
        assert_eq!(mask_email("jane@example.com"), "j***@example.com");
        assert_eq!(mask_email("nonsense"), "***");
        assert_eq!(mask_email("@example.com"), "***@example.com");
    }

    #[test]
    fn plausible() {
        assert!(is_plausible_email("a@b.co"));
        assert!(!is_plausible_email("a@b"));
        assert!(!is_plausible_email("a b@c.de"));
        assert!(!is_plausible_email("a@@c.de"));
        assert!(!is_plausible_email(""));
    }
}
