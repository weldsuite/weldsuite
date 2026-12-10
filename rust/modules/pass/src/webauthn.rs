//! The `WebAuthn` side of WeldPass passkeys (ADR PASS-013): the key pair, the
//! attestation object and authenticator data, the checks on the
//! `clientDataJSON` the browser extension sends, and the ECDSA signature. No
//! database and no HTTP in here, so every byte is testable.
//!
//! WeldPass is a software authenticator with one algorithm (ES256, COSE `-7`
//! on P-256), no attestation (`fmt: "none"`) and a signature counter that
//! stays 0. Its credentials are synced and backed up, so BE and BS are always
//! set (`WebAuthn` level 3 §6.3.1).

use aws_lc_rs::rand::SystemRandom;
use aws_lc_rs::signature::{ECDSA_P256_SHA256_ASN1_SIGNING, EcdsaKeyPair, KeyPair};
use base64::Engine as _;
use base64::engine::general_purpose::URL_SAFE_NO_PAD;
use serde_json::Value;
use sha2::{Digest, Sha256};

use crate::schemas::is_public_suffix;

/// WeldPass's authenticator model id, `2a2c7ac3-ce7f-46eb-b87c-c4a4798612d6`.
pub(crate) const AAGUID: [u8; 16] = [
    0x2a, 0x2c, 0x7a, 0xc3, 0xce, 0x7f, 0x46, 0xeb, 0xb8, 0x7c, 0xc4, 0xa4, 0x79, 0x86, 0x12, 0xd6,
];

/// COSE `ES256`.
pub(crate) const ALGORITHM_ES256: i32 = -7;

/// How recent a confirmation at WeldID must be for the server to claim user
/// verification (12 hours).
pub(crate) const VERIFICATION_WINDOW_MINUTES: u32 = 720;

/// What a save answers in `transports`.
pub(crate) const TRANSPORTS: [&str; 2] = ["internal", "hybrid"];

/// `clientDataJSON` is at most this many bytes once decoded.
const MAX_CLIENT_DATA_BYTES: usize = 8 * 1024;

/// Authenticator data flags.
const FLAG_USER_PRESENT: u8 = 0x01;
const FLAG_USER_VERIFIED: u8 = 0x04;
const FLAG_BACKUP_ELIGIBLE: u8 = 0x08;
const FLAG_BACKED_UP: u8 = 0x10;
const FLAG_ATTESTED: u8 = 0x40;

/// `SubjectPublicKeyInfo` of a P-256 key up to its 65-byte point: SEQUENCE {
/// SEQUENCE { id-ecPublicKey, prime256v1 }, BIT STRING (0 unused bits) }.
const SPKI_P256_PREFIX: [u8; 26] = [
    0x30, 0x59, 0x30, 0x13, 0x06, 0x07, 0x2a, 0x86, 0x48, 0xce, 0x3d, 0x02, 0x01, 0x06, 0x08, 0x2a,
    0x86, 0x48, 0xce, 0x3d, 0x03, 0x01, 0x07, 0x03, 0x42, 0x00,
];

// ── base64url ──────────────────────────────────────────────────────────────

/// Base64url without padding, as every binary value travels.
pub(crate) fn b64(bytes: &[u8]) -> String {
    URL_SAFE_NO_PAD.encode(bytes)
}

/// The bytes of a base64url value without padding; `None` for anything else.
pub(crate) fn unb64(text: &str) -> Option<Vec<u8>> {
    URL_SAFE_NO_PAD.decode(text).ok()
}

// ── CBOR ───────────────────────────────────────────────────────────────────

/// The few CBOR shapes an attestation object takes (RFC 8949, deterministic
/// encoding: shortest heads, map keys in bytewise order).
mod cbor {
    const UNSIGNED: u8 = 0;
    const NEGATIVE: u8 = 1;
    const BYTES: u8 = 2;
    const TEXT: u8 = 3;
    const MAP: u8 = 5;

    /// A head: the major type and its argument, in the shortest form.
    fn head(out: &mut Vec<u8>, major: u8, value: u64) {
        let major = major << 5;
        if value < 24 {
            out.push(major | u8::try_from(value).unwrap_or_default());
        } else if let Ok(value) = u8::try_from(value) {
            out.extend([major | 0x18, value]);
        } else if let Ok(value) = u16::try_from(value) {
            out.push(major | 0x19);
            out.extend(value.to_be_bytes());
        } else if let Ok(value) = u32::try_from(value) {
            out.push(major | 0x1a);
            out.extend(value.to_be_bytes());
        } else {
            out.push(major | 0x1b);
            out.extend(value.to_be_bytes());
        }
    }

    pub(super) fn int(out: &mut Vec<u8>, value: i64) {
        match u64::try_from(value) {
            Ok(unsigned) => head(out, UNSIGNED, unsigned),
            Err(_) => head(out, NEGATIVE, value.unsigned_abs() - 1),
        }
    }

    pub(super) fn bytes(out: &mut Vec<u8>, value: &[u8]) {
        head(out, BYTES, value.len() as u64);
        out.extend(value);
    }

    pub(super) fn text(out: &mut Vec<u8>, value: &str) {
        head(out, TEXT, value.len() as u64);
        out.extend(value.as_bytes());
    }

    pub(super) fn map(out: &mut Vec<u8>, entries: usize) {
        head(out, MAP, entries as u64);
    }
}

/// The `COSE_Key` of an ES256 public key: `{1: 2, 3: -7, -1: 1, -2: x, -3: y}`
/// (kty EC2, alg ES256, crv P-256), keys in canonical order.
fn cose_key(x: &[u8], y: &[u8]) -> Vec<u8> {
    let mut out = Vec::with_capacity(77);
    cbor::map(&mut out, 5);
    cbor::int(&mut out, 1);
    cbor::int(&mut out, 2);
    cbor::int(&mut out, 3);
    cbor::int(&mut out, i64::from(ALGORITHM_ES256));
    cbor::int(&mut out, -1);
    cbor::int(&mut out, 1);
    cbor::int(&mut out, -2);
    cbor::bytes(&mut out, x);
    cbor::int(&mut out, -3);
    cbor::bytes(&mut out, y);
    out
}

/// `{"fmt": "none", "attStmt": {}, "authData": <bytes>}`, keys in canonical
/// order (shorter first).
pub(crate) fn attestation_object(authenticator_data: &[u8]) -> Vec<u8> {
    let mut out = Vec::with_capacity(authenticator_data.len() + 32);
    cbor::map(&mut out, 3);
    cbor::text(&mut out, "fmt");
    cbor::text(&mut out, "none");
    cbor::text(&mut out, "attStmt");
    cbor::map(&mut out, 0);
    cbor::text(&mut out, "authData");
    cbor::bytes(&mut out, authenticator_data);
    out
}

// ── Keys ───────────────────────────────────────────────────────────────────

/// A fresh passkey: the PKCS#8 document to seal and keep, and the public key
/// as the uncompressed point (`0x04 ‖ x ‖ y`, 65 bytes).
pub(crate) struct NewKey {
    pub(crate) pkcs8: Vec<u8>,
    pub(crate) point: Vec<u8>,
}

/// `EcdsaKeyPair::generate_pkcs8` on P-256.
pub(crate) fn generate_key() -> Result<NewKey, String> {
    let rng = SystemRandom::new();
    let document = EcdsaKeyPair::generate_pkcs8(&ECDSA_P256_SHA256_ASN1_SIGNING, &rng)
        .map_err(|_| "The passkey's key pair could not be made".to_owned())?;
    let pair = EcdsaKeyPair::from_pkcs8(&ECDSA_P256_SHA256_ASN1_SIGNING, document.as_ref())
        .map_err(|_| "The passkey's key pair could not be read".to_owned())?;
    Ok(NewKey {
        pkcs8: document.as_ref().to_vec(),
        point: pair.public_key().as_ref().to_vec(),
    })
}

/// A random credential id: 16 bytes.
pub(crate) fn random_credential_id() -> Result<[u8; 16], String> {
    let mut id = [0_u8; 16];
    getrandom::fill(&mut id).map_err(|_| "No random bytes are available".to_owned())?;
    Ok(id)
}

/// The public key as `SubjectPublicKeyInfo` DER.
pub(crate) fn spki(point: &[u8]) -> Vec<u8> {
    let mut out = Vec::with_capacity(SPKI_P256_PREFIX.len() + point.len());
    out.extend(SPKI_P256_PREFIX);
    out.extend(point);
    out
}

// ── Authenticator data ─────────────────────────────────────────────────────

/// The credential a registration attests.
pub(crate) struct Attested<'a> {
    pub(crate) credential_id: &'a [u8],
    /// The uncompressed point, 65 bytes.
    pub(crate) point: &'a [u8],
}

/// SHA-256 of the RP id ‖ flags ‖ counter (0) and, on a registration, the
/// attested credential data: AAGUID ‖ id length ‖ id ‖ COSE key. UP, BE and
/// BS are always set; UV when `user_verified`.
pub(crate) fn authenticator_data(
    rp_id: &str,
    user_verified: bool,
    attested: Option<&Attested<'_>>,
) -> Result<Vec<u8>, String> {
    let mut flags = FLAG_USER_PRESENT | FLAG_BACKUP_ELIGIBLE | FLAG_BACKED_UP;
    if user_verified {
        flags |= FLAG_USER_VERIFIED;
    }
    let mut out = Vec::with_capacity(37 + 18 + 77);
    out.extend(Sha256::digest(rp_id.as_bytes()));
    if attested.is_some() {
        flags |= FLAG_ATTESTED;
    }
    out.push(flags);
    out.extend(0_u32.to_be_bytes());
    if let Some(attested) = attested {
        let id_length = u16::try_from(attested.credential_id.len())
            .map_err(|_| "The credential id is too long".to_owned())?;
        let (x, y) = match attested.point {
            [0x04, rest @ ..] if rest.len() == 64 => rest.split_at(32),
            _ => return Err("The public key is not an uncompressed P-256 point".to_owned()),
        };
        out.extend(AAGUID);
        out.extend(id_length.to_be_bytes());
        out.extend(attested.credential_id);
        out.extend(cose_key(x, y));
    }
    Ok(out)
}

/// ECDSA P-256 with SHA-256 over `authenticator_data ‖ SHA-256(clientDataJSON)`,
/// as an ASN.1 DER signature.
pub(crate) fn sign(
    pkcs8: &[u8],
    authenticator_data: &[u8],
    client_data_json: &[u8],
) -> Result<Vec<u8>, String> {
    let pair = EcdsaKeyPair::from_pkcs8(&ECDSA_P256_SHA256_ASN1_SIGNING, pkcs8)
        .map_err(|_| "The passkey's key could not be read".to_owned())?;
    let mut message = Vec::with_capacity(authenticator_data.len() + 32);
    message.extend(authenticator_data);
    message.extend(Sha256::digest(client_data_json));
    let signature = pair
        .sign(&SystemRandom::new(), &message)
        .map_err(|_| "The sign-in could not be signed".to_owned())?;
    Ok(signature.as_ref().to_vec())
}

// ── clientDataJSON ─────────────────────────────────────────────────────────

/// Which ceremony a `clientDataJSON` is for.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum Ceremony {
    Create,
    Get,
}

impl Ceremony {
    fn kind(self) -> &'static str {
        match self {
            Self::Create => "webauthn.create",
            Self::Get => "webauthn.get",
        }
    }
}

/// A `clientDataJSON` that passed [`check_client_data`].
#[derive(Debug)]
pub(crate) struct ClientData {
    /// The bytes the signature covers (their hash), exactly as sent.
    pub(crate) raw: Vec<u8>,
    /// The caller's origin, as the trail records it.
    pub(crate) origin: String,
}

/// Whether `rp_id` can be an RP id at all: a host name that is not a public
/// suffix and not an IP address. `localhost` is allowed for development.
pub(crate) fn valid_rp_id(rp_id: &str) -> bool {
    if rp_id == "localhost" {
        return true;
    }
    let host_name = !rp_id.is_empty()
        && rp_id.len() <= 253
        && rp_id.contains('.')
        && !rp_id.starts_with('.')
        && !rp_id.ends_with('.')
        && rp_id
            .bytes()
            .all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || matches!(b, b'.' | b'-'));
    host_name && rp_id.parse::<std::net::IpAddr>().is_err() && !is_public_suffix(rp_id)
}

/// The origin's host when the origin is one a passkey may be used from:
/// `https` with a host, or `http` on `localhost`; no path beyond `/`, no
/// query, fragment or credentials; the host is a name, not an address.
fn origin_host(origin: &str) -> Result<String, String> {
    let bad = || "The origin is not one a passkey can be used from".to_owned();
    let url = url::Url::parse(origin).map_err(|_| bad())?;
    let host = match url.host() {
        Some(url::Host::Domain(host)) => host.to_ascii_lowercase(),
        _ => return Err(bad()),
    };
    let scheme_ok = match url.scheme() {
        "https" => true,
        "http" => host == "localhost",
        _ => false,
    };
    let plain = url.path() == "/"
        && url.query().is_none()
        && url.fragment().is_none()
        && url.username().is_empty()
        && url.password().is_none();
    if scheme_ok && plain {
        Ok(host)
    } else {
        Err(bad())
    }
}

/// Everything the server checks on a `clientDataJSON` (base64url): its
/// type, a challenge, an origin inside `rp_id`, no `crossOrigin`. The
/// challenge itself is the page's to check; the server only needs it present.
pub(crate) fn check_client_data(
    encoded: &str,
    ceremony: Ceremony,
    rp_id: &str,
) -> Result<ClientData, String> {
    let raw = unb64(encoded).ok_or_else(|| "clientDataJSON is not base64url".to_owned())?;
    if raw.len() > MAX_CLIENT_DATA_BYTES {
        return Err("clientDataJSON is too large".to_owned());
    }
    let Ok(Value::Object(data)) = serde_json::from_slice::<Value>(&raw) else {
        return Err("clientDataJSON is not a JSON object".to_owned());
    };
    if data.get("type").and_then(Value::as_str) != Some(ceremony.kind()) {
        return Err(format!("clientDataJSON is not for {}", ceremony.kind()));
    }
    let challenge_ok = data
        .get("challenge")
        .and_then(Value::as_str)
        .is_some_and(|challenge| !challenge.is_empty() && unb64(challenge).is_some());
    if !challenge_ok {
        return Err("clientDataJSON has no challenge".to_owned());
    }
    if !matches!(data.get("crossOrigin"), None | Some(Value::Bool(false))) {
        return Err("A passkey cannot be used from a cross-origin frame".to_owned());
    }
    let origin = data
        .get("origin")
        .and_then(Value::as_str)
        .ok_or_else(|| "clientDataJSON has no origin".to_owned())?;
    let host = origin_host(origin)?;
    if !valid_rp_id(rp_id) {
        return Err("The RP id is not one a passkey can be made for".to_owned());
    }
    if host != rp_id && !host.ends_with(&format!(".{rp_id}")) {
        return Err("The origin is not inside the RP id".to_owned());
    }
    Ok(ClientData {
        raw,
        origin: origin.to_owned(),
    })
}

/// The host a page URL offers passkeys for: `https` (or `http` on
/// `localhost`), lower-cased. Unlike the login match the leading `www.`
/// stays: an RP id may be `www.example.com`.
pub(crate) fn page_host(url: Option<&str>) -> Option<String> {
    let url = url::Url::parse(url?.trim()).ok()?;
    let Some(url::Host::Domain(host)) = url.host() else {
        return None;
    };
    let host = host.to_ascii_lowercase();
    match url.scheme() {
        "https" => Some(host),
        "http" if host == "localhost" => Some(host),
        _ => None,
    }
}

#[cfg(test)]
mod tests {
    use aws_lc_rs::signature::{ECDSA_P256_SHA256_ASN1, UnparsedPublicKey};
    use serde_json::json;

    use super::*;

    fn client_data(extra: &Value) -> String {
        let mut data = json!({
            "type": "webauthn.get",
            "challenge": "dGVzdC1jaGFsbGVuZ2U",
            "origin": "https://login.example.com",
        });
        if let (Some(base), Some(extra)) = (data.as_object_mut(), extra.as_object()) {
            for (key, value) in extra {
                if value.is_null() {
                    base.remove(key);
                } else {
                    base.insert(key.clone(), value.clone());
                }
            }
        }
        b64(data.to_string().as_bytes())
    }

    fn check(extra: &Value, ceremony: Ceremony, rp: &str) -> Result<ClientData, String> {
        check_client_data(&client_data(extra), ceremony, rp)
    }

    #[test]
    fn accepts_an_origin_inside_the_rp_id() {
        let ok = check(&json!({}), Ceremony::Get, "example.com").expect("a subdomain");
        assert_eq!(ok.origin, "https://login.example.com");
        assert!(
            check(
                &json!({"origin": "https://example.com"}),
                Ceremony::Get,
                "example.com"
            )
            .is_ok()
        );
        assert!(
            check(
                &json!({"origin": "https://example.com:8443"}),
                Ceremony::Get,
                "example.com"
            )
            .is_ok()
        );
        assert!(check(&json!({}), Ceremony::Get, "login.example.com").is_ok());
        assert!(check(&json!({"crossOrigin": false}), Ceremony::Get, "example.com").is_ok());
        let local = json!({"origin": "http://localhost:3000"});
        assert!(check(&local, Ceremony::Get, "localhost").is_ok());
    }

    #[test]
    fn refuses_a_public_suffix_or_an_ip_as_rp_id() {
        for rp in ["com", "co.uk", "github.io", "127.0.0.1", "", "Example.com"] {
            let origin = json!({"origin": "https://a.github.io"});
            assert!(check(&origin, Ceremony::Get, rp).is_err(), "{rp}");
        }
        let ip = json!({"origin": "https://127.0.0.1"});
        assert!(check(&ip, Ceremony::Get, "127.0.0.1").is_err());
        // `a.github.io` is a registrable name under a private suffix.
        let site = json!({"origin": "https://a.github.io"});
        assert!(check(&site, Ceremony::Get, "a.github.io").is_ok());
    }

    #[test]
    fn refuses_a_sibling_or_lookalike_host() {
        let sibling = json!({"origin": "https://other.example.com"});
        assert!(check(&sibling, Ceremony::Get, "login.example.com").is_err());
        let lookalike = json!({"origin": "https://evilexample.com"});
        assert!(check(&lookalike, Ceremony::Get, "example.com").is_err());
        let parent = json!({"origin": "https://example.com"});
        assert!(check(&parent, Ceremony::Get, "login.example.com").is_err());
        let other = json!({"origin": "https://example.org"});
        assert!(check(&other, Ceremony::Get, "example.com").is_err());
    }

    #[test]
    fn refuses_origins_a_passkey_cannot_be_used_from() {
        for origin in [
            "http://login.example.com",
            "http://example.com",
            "ftp://example.com",
            "https://example.com/path",
            "https://example.com/?q=1",
            "https://example.com/#frag",
            "https://user@example.com",
            "https://[::1]",
            "not a url",
            "",
        ] {
            let data = json!({ "origin": origin });
            assert!(
                check(&data, Ceremony::Get, "example.com").is_err(),
                "{origin}"
            );
        }
        // Plain http is for localhost only.
        let local = json!({"origin": "http://localhost:3000"});
        assert!(check(&local, Ceremony::Get, "localhost").is_ok());
        let local_sub = json!({"origin": "http://app.localhost"});
        assert!(check(&local_sub, Ceremony::Get, "localhost").is_err());
        // No origin at all.
        assert!(check(&json!({"origin": null}), Ceremony::Get, "example.com").is_err());
    }

    #[test]
    fn refuses_the_wrong_ceremony() {
        assert!(check(&json!({}), Ceremony::Create, "example.com").is_err());
        let create = json!({"type": "webauthn.create"});
        assert!(check(&create, Ceremony::Create, "example.com").is_ok());
        assert!(check(&create, Ceremony::Get, "example.com").is_err());
        assert!(check(&json!({"type": "other"}), Ceremony::Get, "example.com").is_err());
        assert!(check(&json!({"type": null}), Ceremony::Get, "example.com").is_err());
    }

    #[test]
    fn refuses_a_cross_origin_frame() {
        assert!(check(&json!({"crossOrigin": true}), Ceremony::Get, "example.com").is_err());
        assert!(
            check(
                &json!({"crossOrigin": "false"}),
                Ceremony::Get,
                "example.com"
            )
            .is_err()
        );
    }

    #[test]
    fn needs_a_challenge() {
        assert!(check(&json!({"challenge": null}), Ceremony::Get, "example.com").is_err());
        assert!(check(&json!({"challenge": ""}), Ceremony::Get, "example.com").is_err());
        assert!(
            check(
                &json!({"challenge": "not base64!"}),
                Ceremony::Get,
                "example.com"
            )
            .is_err()
        );
        assert!(check(&json!({"challenge": 7}), Ceremony::Get, "example.com").is_err());
    }

    #[test]
    fn refuses_a_malformed_or_oversized_client_data() {
        assert!(check_client_data("***", Ceremony::Get, "example.com").is_err());
        assert!(check_client_data(&b64(b"[]"), Ceremony::Get, "example.com").is_err());
        assert!(check_client_data(&b64(b"not json"), Ceremony::Get, "example.com").is_err());
        let big = json!({ "padding": "x".repeat(9000) });
        assert!(check(&big, Ceremony::Get, "example.com").is_err());
        // Padding is not base64url without padding.
        assert!(check_client_data("e30=", Ceremony::Get, "example.com").is_err());
    }

    #[test]
    fn page_hosts_keep_www_and_need_https_or_localhost() {
        assert_eq!(
            page_host(Some("https://www.Example.com/login?x=1")).as_deref(),
            Some("www.example.com")
        );
        assert_eq!(page_host(Some("http://example.com")), None);
        assert_eq!(
            page_host(Some("http://localhost:3000/a")).as_deref(),
            Some("localhost")
        );
        assert_eq!(page_host(Some("https://127.0.0.1")), None);
        assert_eq!(page_host(Some("chrome://settings")), None);
        assert_eq!(page_host(Some("nonsense")), None);
        assert_eq!(page_host(None), None);
    }

    #[test]
    fn cbor_heads_are_shortest_form() {
        let mut out = Vec::new();
        for value in [
            0, 1, 23, 24, 255, 256, 65_535, 65_536, -1, -7, -24, -25, -256, -257,
        ] {
            cbor::int(&mut out, value);
        }
        assert_eq!(
            out,
            [
                0x00, 0x01, 0x17, 0x18, 0x18, 0x18, 0xff, 0x19, 0x01, 0x00, 0x19, 0xff, 0xff, 0x1a,
                0x00, 0x01, 0x00, 0x00, 0x20, 0x26, 0x37, 0x38, 0x18, 0x38, 0xff, 0x39, 0x01, 0x00
            ]
        );
    }

    #[test]
    fn the_attestation_object_is_the_canonical_none_statement() {
        let object = attestation_object(&[0xaa, 0xbb]);
        let mut expected = vec![0xa3];
        expected.extend([0x63, b'f', b'm', b't', 0x64, b'n', b'o', b'n', b'e']);
        expected.extend([0x67]);
        expected.extend(b"attStmt");
        expected.push(0xa0);
        expected.push(0x68);
        expected.extend(b"authData");
        expected.extend([0x42, 0xaa, 0xbb]);
        assert_eq!(object, expected);
    }

    fn registered() -> (NewKey, [u8; 16], Vec<u8>) {
        let key = generate_key().expect("key");
        let id = random_credential_id().expect("id");
        let data = authenticator_data(
            "example.com",
            true,
            Some(&Attested {
                credential_id: &id,
                point: &key.point,
            }),
        )
        .expect("authenticator data");
        (key, id, data)
    }

    #[test]
    fn registration_authenticator_data_has_the_layout_and_flags() {
        let (key, id, data) = registered();
        assert_eq!(key.point.len(), 65);
        assert_eq!(key.point[0], 0x04);
        assert_eq!(&data[..32], Sha256::digest(b"example.com").as_slice());
        // UP, UV, BE, BS and AT.
        assert_eq!(data[32], 0x01 | 0x04 | 0x08 | 0x10 | 0x40);
        assert_eq!(&data[33..37], &[0, 0, 0, 0]);
        assert_eq!(&data[37..53], &AAGUID);
        assert_eq!(&data[53..55], &[0, 16]);
        assert_eq!(&data[55..71], &id);
        // The COSE key: {1: 2, 3: -7, -1: 1, -2: x, -3: y}.
        let cose = &data[71..];
        assert_eq!(
            &cose[..10],
            &[0xa5, 0x01, 0x02, 0x03, 0x26, 0x20, 0x01, 0x21, 0x58, 0x20]
        );
        assert_eq!(&cose[10..42], &key.point[1..33]);
        assert_eq!(&cose[42..45], &[0x22, 0x58, 0x20]);
        assert_eq!(&cose[45..], &key.point[33..]);
        assert_eq!(cose.len(), 77);
    }

    #[test]
    fn assertion_authenticator_data_is_37_bytes_and_flags_follow_verification() {
        let verified = authenticator_data("example.com", true, None).expect("data");
        assert_eq!(verified.len(), 37);
        assert_eq!(verified[32], 0x01 | 0x04 | 0x08 | 0x10);
        let unverified = authenticator_data("example.com", false, None).expect("data");
        assert_eq!(unverified[32], 0x01 | 0x08 | 0x10);
        assert_eq!(&unverified[33..], &[0, 0, 0, 0]);
        let registered = authenticator_data(
            "example.com",
            false,
            Some(&Attested {
                credential_id: &[1; 16],
                point: &generate_key().expect("key").point,
            }),
        )
        .expect("data");
        assert_eq!(registered[32], 0x01 | 0x08 | 0x10 | 0x40);
    }

    #[test]
    fn refuses_a_point_that_is_not_p256_uncompressed() {
        let attested = |point: &[u8]| {
            authenticator_data(
                "example.com",
                false,
                Some(&Attested {
                    credential_id: &[1; 16],
                    point,
                }),
            )
        };
        assert!(attested(&[0x04; 10]).is_err());
        assert!(attested(&[0x02; 65]).is_err());
    }

    #[test]
    fn the_public_key_is_a_p256_spki() {
        let key = generate_key().expect("key");
        let der = spki(&key.point);
        assert_eq!(der.len(), 91);
        assert_eq!(&der[..26], &SPKI_P256_PREFIX);
        assert_eq!(&der[26..], &key.point[..]);
    }

    #[test]
    fn a_signature_verifies_over_authenticator_data_and_the_client_data_hash() {
        let key = generate_key().expect("key");
        let data = authenticator_data("example.com", true, None).expect("data");
        let client = client_data(&json!({}));
        let client = unb64(&client).expect("bytes");
        let signature = sign(&key.pkcs8, &data, &client).expect("signed");

        let public = UnparsedPublicKey::new(&ECDSA_P256_SHA256_ASN1, &key.point);
        let mut message = data.clone();
        message.extend(Sha256::digest(&client));
        assert!(public.verify(&message, &signature).is_ok());
        // Another client data, or other authenticator data, does not verify.
        let mut other = data;
        other.extend(Sha256::digest(b"another"));
        assert!(public.verify(&other, &signature).is_err());
    }

    #[test]
    fn credential_ids_are_16_random_bytes() {
        let first = random_credential_id().expect("id");
        let second = random_credential_id().expect("id");
        assert_ne!(first, second);
        assert_eq!(unb64(&b64(&first)).as_deref(), Some(&first[..]));
    }

    /// Registers and signs in against `webauthn-rs`, which WeldID verifies
    /// with: what this module makes is what a relying party accepts.
    #[test]
    fn webauthn_rs_accepts_a_registration_and_a_sign_in() {
        use webauthn_rs::WebauthnBuilder;
        use webauthn_rs::prelude::{PublicKeyCredential, RegisterPublicKeyCredential, Url, Uuid};

        let origin = Url::parse("https://login.example.com").expect("url");
        let relying_party = WebauthnBuilder::new("example.com", &origin)
            .expect("builder")
            .rp_name("Example")
            .build()
            .expect("webauthn");
        let client_data = |kind: &str, challenge: &str| {
            json!({
                "type": kind,
                "challenge": challenge,
                "origin": "https://login.example.com",
                "crossOrigin": false,
            })
            .to_string()
        };
        let challenge_of = |value: &Value| {
            value["publicKey"]["challenge"]
                .as_str()
                .expect("a challenge")
                .to_owned()
        };

        // Register.
        let (creation, registration) = relying_party
            .start_passkey_registration(Uuid::new_v4(), "ann@example.com", "Ann", None)
            .expect("started");
        let creation = serde_json::to_value(&creation).expect("json");
        let created = client_data("webauthn.create", &challenge_of(&creation));
        let checked = check_client_data(&b64(created.as_bytes()), Ceremony::Create, "example.com")
            .expect("our checks accept it");
        let key = generate_key().expect("key");
        let credential = random_credential_id().expect("id");
        let data = authenticator_data(
            "example.com",
            true,
            Some(&Attested {
                credential_id: &credential,
                point: &key.point,
            }),
        )
        .expect("data");
        let registered: RegisterPublicKeyCredential = serde_json::from_value(json!({
            "id": b64(&credential),
            "rawId": b64(&credential),
            "type": "public-key",
            "response": {
                "attestationObject": b64(&attestation_object(&data)),
                "clientDataJSON": b64(&checked.raw),
            },
            "extensions": {},
        }))
        .expect("credential");
        let passkey = relying_party
            .finish_passkey_registration(&registered, &registration)
            .expect("webauthn-rs accepts the registration");

        // Sign in.
        let (request, authentication) = relying_party
            .start_passkey_authentication(std::slice::from_ref(&passkey))
            .expect("started");
        let request = serde_json::to_value(&request).expect("json");
        let asked = client_data("webauthn.get", &challenge_of(&request));
        let checked = check_client_data(&b64(asked.as_bytes()), Ceremony::Get, "example.com")
            .expect("our checks accept it");
        let assertion_data = authenticator_data("example.com", true, None).expect("data");
        let signature = sign(&key.pkcs8, &assertion_data, &checked.raw).expect("signed");
        let signed_in: PublicKeyCredential = serde_json::from_value(json!({
            "id": b64(&credential),
            "rawId": b64(&credential),
            "type": "public-key",
            "response": {
                "authenticatorData": b64(&assertion_data),
                "clientDataJSON": b64(&checked.raw),
                "signature": b64(&signature),
                "userHandle": b64(b"user"),
            },
            "extensions": {},
        }))
        .expect("credential");
        let result = relying_party
            .finish_passkey_authentication(&signed_in, &authentication)
            .expect("webauthn-rs accepts the sign-in");
        assert!(result.user_verified());
        assert_eq!(result.cred_id().as_slice(), &credential[..]);
    }
}
