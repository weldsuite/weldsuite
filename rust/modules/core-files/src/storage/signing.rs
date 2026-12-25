//! Read credentials for private objects, HMAC-SHA256 under
//! `STORAGE_SIGNING_KEY`: the per-workspace files cookie and the short-lived
//! signed URL. Each signs its own purpose string, so a cookie value never
//! verifies as a URL signature or the other way round.
//!
//! Both name the person they were made for ([`Holder`]). They prove who asks,
//! not what that person may open: whoever serves the object checks that when
//! it is opened, so a link stops working with the access it was made under.

use std::time::{SystemTime, UNIX_EPOCH};

use aws_lc_rs::{constant_time, hmac};
use base64::Engine;
use base64::engine::general_purpose::URL_SAFE_NO_PAD;
use weldsuite_kit::validation::js_number;

use super::PRIVATE_OBJECT_PATH;
use crate::private_object_url;

/// Name of the per-workspace files cookie (one per workspace, path-scoped).
pub(crate) const FILES_COOKIE: &str = "ws_files";

/// Files cookie lifetime (`FILES_COOKIE_TTL_SECONDS`).
pub(crate) const FILES_COOKIE_TTL_SECONDS: i64 = 60 * 60;

/// Default and maximum lifetime of a signed object URL.
pub(crate) const SIGNED_URL_TTL_SECONDS: i64 = 15 * 60;
pub(crate) const SIGNED_URL_MAX_TTL_SECONDS: i64 = 24 * 60 * 60;

/// `Math.floor(Date.now() / 1000)`.
pub(crate) fn now_seconds() -> i64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map_or(0, |elapsed| {
            i64::try_from(elapsed.as_secs()).unwrap_or(i64::MAX)
        })
}

fn hmac_text(secret: &str, message: &str) -> String {
    let key = hmac::Key::new(hmac::HMAC_SHA256, secret.as_bytes());
    URL_SAFE_NO_PAD.encode(hmac::sign(&key, message.as_bytes()).as_ref())
}

/// `safeEqual`: the same bytes, compared without an early exit.
fn safe_equal(a: &str, b: &str) -> bool {
    constant_time::verify_slices_are_equal(a.as_bytes(), b.as_bytes()).is_ok()
}

fn cookie_message(workspace_id: &str, exp: i64, user: &str) -> String {
    format!("ws-files-cookie:v2:{workspace_id}:{exp}:{user}")
}

/// `user` is encoded, so it holds no `:`.
fn url_message(key: &str, exp: i64, user: &str) -> String {
    if user.is_empty() {
        return format!("ws-files-url:v1:{key}:{exp}");
    }
    format!("ws-files-url:v2:{user}:{key}:{exp}")
}

/// Who a cookie or signed URL was made for.
#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) struct Holder {
    /// `None` for no person: a workspace API key, or a cookie or URL from
    /// before they named one.
    pub(crate) user_id: Option<String>,
}

/// A user id as cookies and URLs carry it; empty for nobody.
fn encode_user(user_id: Option<&str>) -> String {
    URL_SAFE_NO_PAD.encode(user_id.unwrap_or_default())
}

fn decode_user(text: &str) -> Option<Holder> {
    let user = String::from_utf8(URL_SAFE_NO_PAD.decode(text).ok()?).ok()?;
    Some(Holder {
        user_id: Some(user).filter(|user| !user.is_empty()),
    })
}

/// How long an HMAC-SHA256 is in base64.
const MAC_LENGTH: usize = 43;

/// `Number(text)` when it is an integer JavaScript prints as plain digits;
/// `None` otherwise (`Number.isInteger` fails, or it is too large for the
/// server ever to have signed it).
fn js_integer(text: &str) -> Option<i64> {
    let number = js_number(text);
    if !number.is_finite() || number.fract() != 0.0 || number.abs() >= 9.0e15 {
        return None;
    }
    // Checked as an integer of at most 2^53 above.
    #[allow(clippy::cast_possible_truncation)]
    Some(number as i64)
}

/// `signFilesCookie`: a cookie value for `user_id`'s reads of one
/// workspace's private objects, and when it lapses.
pub(crate) fn sign_files_cookie(
    secret: &str,
    workspace_id: &str,
    user_id: &str,
    now: i64,
) -> (String, i64) {
    let exp = now + FILES_COOKIE_TTL_SECONDS;
    let user = encode_user(Some(user_id));
    let sig = hmac_text(secret, &cookie_message(workspace_id, exp, &user));
    (format!("v2.{workspace_id}.{exp}.{user}.{sig}"), exp)
}

/// `verifyFilesCookie`: whose unexpired files cookie for `workspace_id` it
/// is. One from before cookies named a person (`v1`) lapses within the hour;
/// until then it is nobody's in particular.
pub(crate) fn verify_files_cookie(
    secret: &str,
    value: &str,
    workspace_id: &str,
    now: i64,
) -> Option<Holder> {
    let parts: Vec<&str> = value.split('.').collect();
    let (ws, exp_raw, user, sig) = match parts.as_slice() {
        ["v2", ws, exp, user, sig] => (*ws, *exp, Some(*user), *sig),
        ["v1", ws, exp, sig] => (*ws, *exp, None, *sig),
        _ => return None,
    };
    let exp = js_integer(exp_raw)?;
    if ws != workspace_id || exp < now {
        return None;
    }
    let message = match user {
        Some(user) => cookie_message(ws, exp, user),
        None => format!("ws-files-cookie:v1:{ws}:{exp}"),
    };
    safe_equal(sig, &hmac_text(secret, &message))
        .then(|| decode_user(user.unwrap_or_default()))
        .flatten()
}

/// `filesCookiePath`: the Path a workspace's files cookie is scoped to.
pub(crate) fn files_cookie_path(workspace_id: &str) -> String {
    format!("{PRIVATE_OBJECT_PATH}workspaces/{workspace_id}/")
}

/// `signPrivateObjectUrl`: a short-lived URL with which `user_id` reads one
/// private object.
pub(crate) fn sign_private_object_url(
    secret: &str,
    origin: &str,
    key: &str,
    user_id: Option<&str>,
    ttl_seconds: Option<i64>,
    now: i64,
) -> (String, i64) {
    let ttl = ttl_seconds
        .unwrap_or(SIGNED_URL_TTL_SECONDS)
        .clamp(1, SIGNED_URL_MAX_TTL_SECONDS);
    let exp = now + ttl;
    (
        sign_private_object_url_until(secret, origin, key, user_id, exp),
        exp,
    )
}

/// The same until `exp`. Whom it is for follows the signature, in the same
/// parameter.
pub(crate) fn sign_private_object_url_until(
    secret: &str,
    origin: &str,
    key: &str,
    user_id: Option<&str>,
    exp: i64,
) -> String {
    let user = encode_user(user_id);
    let sig = hmac_text(secret, &url_message(key, exp, &user));
    format!(
        "{}?exp={exp}&sig={sig}{user}",
        private_object_url(origin, key)
    )
}

/// `verifyPrivateObjectSignature`: whom `exp`/`sig` were made for, when they
/// sign `key` and have not lapsed (nor reach further than the longest
/// lifetime).
pub(crate) fn verify_private_object_signature(
    secret: &str,
    key: &str,
    exp_raw: Option<&str>,
    sig: Option<&str>,
    now: i64,
) -> Option<Holder> {
    let exp = js_integer(exp_raw.filter(|v| !v.is_empty())?)?;
    if exp < now || exp > now + SIGNED_URL_MAX_TTL_SECONDS {
        return None;
    }
    let (sig, user) = sig?.split_at_checked(MAC_LENGTH)?;
    safe_equal(sig, &hmac_text(secret, &url_message(key, exp, user)))
        .then(|| decode_user(user))
        .flatten()
}

/// `cookieValues`: every value of cookie `name` in a `Cookie` header
/// (path-scoped cookies can repeat).
pub(crate) fn cookie_values(header: Option<&str>, name: &str) -> Vec<String> {
    let Some(header) = header.filter(|h| !h.is_empty()) else {
        return Vec::new();
    };
    header
        .split(';')
        .filter_map(|part| {
            let (cookie, value) = part.split_once('=')?;
            (js_trim(cookie) == name).then(|| js_trim(value).to_owned())
        })
        .collect()
}

fn js_trim(text: &str) -> &str {
    weldsuite_kit::validation::js_trim(text)
}

#[cfg(test)]
mod tests {
    use super::*;

    const SECRET: &str = "test-signing-key";
    const NOW: i64 = 1_793_271_652;

    fn holder(user_id: Option<&str>) -> Holder {
        Holder {
            user_id: user_id.map(str::to_owned),
        }
    }

    #[test]
    fn cookies_verify_for_their_workspace_until_they_lapse() {
        let (value, exp) = sign_files_cookie(SECRET, "org_a", "u.1", NOW);
        assert_eq!(exp, NOW + 3600);
        assert!(value.starts_with(&format!("v2.org_a.{exp}.")));
        assert_eq!(
            verify_files_cookie(SECRET, &value, "org_a", NOW),
            Some(holder(Some("u.1")))
        );
        assert_eq!(
            verify_files_cookie(SECRET, &value, "org_a", exp),
            Some(holder(Some("u.1")))
        );
        assert_eq!(verify_files_cookie(SECRET, &value, "org_a", exp + 1), None);
        assert_eq!(verify_files_cookie(SECRET, &value, "org_b", NOW), None);
        assert_eq!(verify_files_cookie("other-key", &value, "org_a", NOW), None);
        let kim = value.replace(&encode_user(Some("u.1")), &encode_user(Some("u.2")));
        assert_eq!(verify_files_cookie(SECRET, &kim, "org_a", NOW), None);
        let forged = value.replace(&exp.to_string(), &(exp + 100).to_string());
        assert_eq!(verify_files_cookie(SECRET, &forged, "org_a", NOW), None);
        for bad in [
            "",
            "v1.org_a",
            "v1.org_a.123",
            "v2.org_a.9999999999.x",
            "v1.org_a.1.5.x",
        ] {
            assert_eq!(
                verify_files_cookie(SECRET, bad, "org_a", NOW),
                None,
                "{bad}"
            );
        }
    }

    /// Until they lapse, those from before they named a person.
    #[test]
    fn older_cookies_and_urls_are_nobodys() {
        let cookie = "v1.org_a.1793275252.QkEhIc2FKG1dCjNSGjuymyfqkv16kGkv8mDghK46E-w";
        assert_eq!(
            verify_files_cookie(SECRET, cookie, "org_a", NOW),
            Some(holder(None))
        );
        let sig = hmac_text(SECRET, &format!("ws-files-url:v1:a/b:{NOW}"));
        let exp = NOW.to_string();
        assert_eq!(
            verify_private_object_signature(SECRET, "a/b", Some(&exp), Some(&sig), NOW),
            Some(holder(None))
        );
        // Naming someone on it takes a signature of its own.
        let named = format!("{sig}{}", encode_user(Some("u_1")));
        assert_eq!(
            verify_private_object_signature(SECRET, "a/b", Some(&exp), Some(&named), NOW),
            None
        );
    }

    #[test]
    fn signed_urls_verify_for_their_key_only() {
        let key = "workspaces/org_a/drive/a b.pdf";
        let (url, exp) =
            sign_private_object_url(SECRET, "https://api.example", key, Some("u_1"), None, NOW);
        assert_eq!(exp, NOW + 900);
        let (base, query) = url.split_once('?').expect("a query");
        assert_eq!(
            base,
            "https://api.example/api/storage/private/workspaces/org_a/drive/a%20b.pdf"
        );
        let sig = query.split_once("&sig=").expect("sig").1;
        let exp_text = exp.to_string();
        assert_eq!(
            verify_private_object_signature(SECRET, key, Some(&exp_text), Some(sig), NOW),
            Some(holder(Some("u_1")))
        );
        assert_eq!(
            verify_private_object_signature(
                SECRET,
                "workspaces/org_a/other.pdf",
                Some(&exp_text),
                Some(sig),
                NOW
            ),
            None
        );
        assert_eq!(
            verify_private_object_signature(SECRET, key, Some(&exp_text), Some(sig), exp + 1),
            None
        );
        assert_eq!(
            verify_private_object_signature(SECRET, key, None, Some(sig), NOW),
            None
        );
        assert_eq!(
            verify_private_object_signature(SECRET, key, Some(&exp_text), Some(""), NOW),
            None
        );
        // A lifetime beyond the maximum is refused even when signed.
        let (far, far_exp) =
            sign_private_object_url(SECRET, "http://x", key, Some("u_1"), Some(86_400), NOW);
        let far_sig = far.split_once("&sig=").expect("sig").1;
        assert_eq!(
            verify_private_object_signature(
                SECRET,
                key,
                Some(&far_exp.to_string()),
                Some(far_sig),
                NOW
            ),
            Some(holder(Some("u_1")))
        );
        assert_eq!(
            verify_private_object_signature(
                SECRET,
                key,
                Some(&far_exp.to_string()),
                Some(far_sig),
                NOW - 1
            ),
            None
        );
        // Clamped like `Math.min(Math.max(1, ttl), max)`.
        assert_eq!(
            sign_private_object_url(SECRET, "http://x", key, Some("u_1"), Some(0), NOW).1,
            NOW + 1
        );
        assert_eq!(
            sign_private_object_url(SECRET, "http://x", key, Some("u_1"), Some(10 * 86_400), NOW).1,
            NOW + 86_400
        );
    }

    #[test]
    fn cookie_headers_repeat() {
        assert_eq!(
            cookie_values(Some("a=1; ws_files=x ;ws_files= y; b"), FILES_COOKIE),
            vec!["x".to_owned(), "y".to_owned()]
        );
        assert_eq!(cookie_values(None, FILES_COOKIE), Vec::<String>::new());
        assert_eq!(cookie_values(Some(""), FILES_COOKIE), Vec::<String>::new());
    }
}
