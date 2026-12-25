//! ALTCHA: a bot check without a third party. The browser finds the number
//! behind a hash (proof of work) and sends it back.
//!
//! A challenge is `{ algorithm, challenge, salt, signature, maxnumber }` with
//! `challenge = SHA-256(salt + secretNumber)` and
//! `signature = HMAC-SHA-256(key, challenge)`; the salt carries its expiry. A
//! solved challenge works once: its use is marked in the cache.

use std::time::Duration;

use aws_lc_rs::{constant_time, digest, hmac};
use base64::Engine;
use base64::alphabet;
use base64::engine::general_purpose::URL_SAFE_NO_PAD;
use base64::engine::{DecodePaddingMode, GeneralPurpose, GeneralPurposeConfig};
use serde::Serialize;
use serde_json::Value;
use weldsuite_ports::{DynCache, PortError};

/// How long a challenge can be solved and sent.
const TTL_SECONDS: i64 = 10 * 60;

/// `atob` after `-`/`_` became `+`/`/`: padding optional, as `atob` takes it.
const LENIENT_BASE64: GeneralPurpose = GeneralPurpose::new(
    &alphabet::STANDARD,
    GeneralPurposeConfig::new()
        .with_decode_padding_mode(DecodePaddingMode::Indifferent)
        .with_decode_allow_trailing_bits(true),
);

#[derive(Debug, Clone, Serialize)]
#[allow(clippy::struct_field_names)] // the names ALTCHA's browsers read
pub struct Challenge {
    algorithm: &'static str,
    challenge: String,
    salt: String,
    signature: String,
    maxnumber: u32,
}

fn sha256_hex(data: &[u8]) -> String {
    hex::encode(digest::digest(&digest::SHA256, data).as_ref())
}

fn hmac_hex(secret: &str, message: &str) -> String {
    let key = hmac::Key::new(hmac::HMAC_SHA256, secret.as_bytes());
    hex::encode(hmac::sign(&key, message.as_bytes()).as_ref())
}

fn safe_equal(a: &str, b: &str) -> bool {
    a.len() == b.len() && constant_time::verify_slices_are_equal(a.as_bytes(), b.as_bytes()).is_ok()
}

fn random_bytes<const N: usize>() -> [u8; N] {
    let mut bytes = [0u8; N];
    #[allow(
        clippy::expect_used,
        reason = "no request can be served safely without the operating system's randomness"
    )]
    aws_lc_rs::rand::fill(&mut bytes).expect("operating system randomness");
    bytes
}

/// A challenge signed with `key`, its number below `max_number`: the higher,
/// the longer the browser works.
pub fn create(key: &str, max_number: u32, now_ms: i64) -> Challenge {
    let salt = format!(
        "{}?expires={}",
        URL_SAFE_NO_PAD.encode(random_bytes::<12>()),
        now_ms.div_euclid(1000) + TTL_SECONDS
    );
    let number = u32::from_le_bytes(random_bytes::<4>()) % max_number.max(1);
    let challenge = sha256_hex(format!("{salt}{number}").as_bytes());
    Challenge {
        algorithm: "SHA-256",
        signature: hmac_hex(key, &challenge),
        challenge,
        salt,
        maxnumber: max_number,
    }
}

struct Payload {
    challenge: String,
    number: u64,
    salt: String,
    signature: String,
}

fn parse(token: &str) -> Option<Payload> {
    let standard = token.replace('-', "+").replace('_', "/");
    let bytes = LENIENT_BASE64.decode(standard.trim_end_matches('=')).ok()?;
    let raw: Value = serde_json::from_slice(&bytes).ok()?;
    if raw["algorithm"] != "SHA-256" {
        return None;
    }
    let text = |key: &str| raw[key].as_str().map(str::to_owned);
    let number = raw["number"].as_f64()?;
    if number < 0.0 || number.fract() != 0.0 || !number.is_finite() {
        return None;
    }
    #[allow(clippy::cast_possible_truncation, clippy::cast_sign_loss)]
    let number = number as u64;
    Some(Payload {
        challenge: text("challenge")?,
        number,
        salt: text("salt")?,
        signature: text("signature")?,
    })
}

/// `Number(new URLSearchParams(salt.split('?')[1] ?? '').get('expires'))`.
fn salt_expiry(salt: &str) -> Option<f64> {
    let query = salt.split('?').nth(1).unwrap_or_default();
    let expires = form_urlencoded::parse(query.as_bytes())
        .find(|(name, _)| name == "expires")
        .map(|(_, value)| value.into_owned());
    // `Number(null)` is 0; `Number('')` too.
    let text = expires.unwrap_or_default();
    let trimmed = weldsuite_kit::validation::js_trim(&text);
    if trimmed.is_empty() {
        return Some(0.0);
    }
    let number = weldsuite_kit::validation::js_number(trimmed);
    number.is_finite().then_some(number)
}

/// Whether `token` solves a challenge of `key` that hasn't expired and wasn't
/// used before. Uses are marked in `cache` under `scope`.
///
/// # Errors
///
/// When the cache can't be reached.
pub async fn verify(
    cache: &dyn DynCache,
    scope: &str,
    key: &str,
    token: &str,
    now_ms: i64,
) -> Result<bool, PortError> {
    let Some(payload) = parse(token) else {
        return Ok(false);
    };
    #[allow(clippy::cast_precision_loss)]
    let now = now_ms as f64;
    match salt_expiry(&payload.salt) {
        Some(expires) if expires * 1000.0 >= now => {}
        _ => return Ok(false),
    }
    let hash = sha256_hex(format!("{}{}", payload.salt, payload.number).as_bytes());
    if !safe_equal(&hash, &payload.challenge)
        || !safe_equal(&hmac_hex(key, &payload.challenge), &payload.signature)
    {
        return Ok(false);
    }
    // Counted, not read and then written: two requests with one solution
    // can't both be the first.
    let used = format!("{scope}:altcha:{}", payload.challenge);
    let ttl = Duration::from_secs(u64::try_from(TTL_SECONDS + 60).unwrap_or(660));
    Ok(cache.increment_boxed(&used, 1, Some(ttl)).await? == 1)
}

/// What a browser sends for `challenge`, for tests.
#[doc(hidden)]
pub fn solve(challenge: &Challenge) -> Option<String> {
    let number = (0..challenge.maxnumber).find(|number| {
        sha256_hex(format!("{}{number}", challenge.salt).as_bytes()) == challenge.challenge
    })?;
    let payload = serde_json::json!({
        "algorithm": challenge.algorithm,
        "challenge": challenge.challenge,
        "number": number,
        "salt": challenge.salt,
        "signature": challenge.signature,
    });
    Some(base64::engine::general_purpose::STANDARD.encode(payload.to_string()))
}

#[cfg(test)]
mod tests {
    use weldsuite_ports::MemoryCache;

    use super::*;

    const NOW: i64 = 1_700_000_000_000;

    #[test]
    fn salts_carry_their_expiry() {
        let salt = create("key", 50, NOW).salt;
        assert_eq!(salt_expiry(&salt), Some(1_700_000_600.0));
        let (bare, _) = salt.split_once('?').expect("an expiry");
        assert_eq!(salt_expiry(bare), Some(0.0));
        assert_eq!(salt_expiry(&salt.replace("=17", "=soon")), None);
    }

    #[test]
    fn payloads_parse_like_atob_json() {
        let token = base64::engine::general_purpose::STANDARD.encode(
            br#"{"algorithm":"SHA-256","challenge":"c","salt":"s?expires=1","signature":"x","maxnumber":50000,"number":12}"#,
        );
        assert_eq!(parse(&token).expect("parses").number, 12);
        assert!(parse("bm90IGpzb24").is_none());
    }

    #[tokio::test]
    async fn a_solution_works_once_in_time_and_for_its_own_key() {
        let cache = MemoryCache::new();
        let token = solve(&create("key", 50, NOW)).expect("solved");
        let check = async |key: &str, now| {
            verify(&cache, "test", key, &token, now)
                .await
                .expect("cache")
        };
        assert!(!check("other", NOW).await);
        assert!(!check("key", NOW + 11 * 60 * 1000).await);
        assert!(check("key", NOW).await);
        assert!(!check("key", NOW).await, "used");
    }
}
