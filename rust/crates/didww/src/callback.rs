//! DIDWW's callback signature (`X-DIDWW-Signature`): a lower-case hex
//! HMAC-SHA1, keyed with the account's callback secret, over the callback URL
//! as configured (scheme, userinfo, host with an explicit port, path, query,
//! fragment) followed by the payload's keys and values, sorted by key and
//! joined without delimiters. The URL is the one WeldSuite gave DIDWW, not the
//! one a proxy shows the pod.

use std::collections::BTreeMap;

use hmac::{Hmac, KeyInit, Mac};
use sha1::Sha1;
use url::Url;

/// The URL as DIDWW signs it: the port is always written out.
fn normalized_url(url: &Url) -> Option<String> {
    let mut out = format!("{}://", url.scheme());
    if !url.username().is_empty() {
        out.push_str(url.username());
        if let Some(password) = url.password() {
            out.push(':');
            out.push_str(password);
        }
        out.push('@');
    }
    out.push_str(url.host_str()?);
    out.push(':');
    out.push_str(&url.port_or_known_default()?.to_string());
    out.push_str(url.path());
    if let Some(query) = url.query() {
        out.push('?');
        out.push_str(query);
    }
    if let Some(fragment) = url.fragment() {
        out.push('#');
        out.push_str(fragment);
    }
    Some(out)
}

/// The string DIDWW signs: `None` when `configured_url` isn't a URL with a
/// host.
fn signed_data(configured_url: &str, fields: &[(String, String)]) -> Option<String> {
    let mut data = normalized_url(&Url::parse(configured_url).ok()?)?;
    // Byte order of the keys, as Ruby's `sort` and JavaScript's `sort` give.
    let sorted: BTreeMap<&str, &str> = fields
        .iter()
        .map(|(key, value)| (key.as_str(), value.as_str()))
        .collect();
    for (key, value) in sorted {
        data.push_str(key);
        data.push_str(value);
    }
    Some(data)
}

/// The signature of a callback, in hex.
pub fn signature(
    secret: &str,
    configured_url: &str,
    fields: &[(String, String)],
) -> Option<String> {
    let data = signed_data(configured_url, fields)?;
    let mut mac = Hmac::<Sha1>::new_from_slice(secret.as_bytes()).ok()?;
    mac.update(data.as_bytes());
    Some(hex::encode(mac.finalize().into_bytes()))
}

/// Whether `header` (the `X-DIDWW-Signature` value) is the signature of the
/// callback, compared in constant time.
pub fn verify(
    secret: &str,
    configured_url: &str,
    fields: &[(String, String)],
    header: &str,
) -> bool {
    let Some(data) = signed_data(configured_url, fields) else {
        return false;
    };
    let Ok(wanted) = hex::decode(header.trim()) else {
        return false;
    };
    let Ok(mut mac) = Hmac::<Sha1>::new_from_slice(secret.as_bytes()) else {
        return false;
    };
    mac.update(data.as_bytes());
    mac.verify_slice(&wanted).is_ok()
}

#[cfg(test)]
mod tests {
    use super::*;

    /// DIDWW's documented example (callbacks-details).
    const URL: &str = "https://mycompany.com/didww_callbacks?opaque=123";
    const SECRET: &str = "szrdgh6547umt7tht7xbqhj6g9gdbyp7";
    const SIGNATURE: &str = "30f66e9d72eb5e193051fd02952f70d8e934b4ff";

    fn fields() -> Vec<(String, String)> {
        [
            ("type", "orders"),
            ("status", "completed"),
            ("id", "bf2cee72-6caa-4ae2-917e-bea01945691e"),
        ]
        .into_iter()
        .map(|(k, v)| (k.to_owned(), v.to_owned()))
        .collect()
    }

    #[test]
    fn signs_the_documented_example() {
        assert_eq!(
            signed_data(URL, &fields()).as_deref(),
            Some(
                "https://mycompany.com:443/didww_callbacks?opaque=123idbf2cee72-6caa-4ae2-917e-bea01945691estatuscompletedtypeorders"
            )
        );
        assert_eq!(
            signature(SECRET, URL, &fields()).as_deref(),
            Some(SIGNATURE)
        );
    }

    #[test]
    fn verifies_the_documented_example_and_nothing_else() {
        assert!(verify(SECRET, URL, &fields(), SIGNATURE));
        assert!(verify(SECRET, URL, &fields(), &format!(" {SIGNATURE}\n")));
        assert!(!verify("another secret", URL, &fields(), SIGNATURE));
        assert!(!verify(SECRET, URL, &fields(), ""));
        assert!(!verify(SECRET, URL, &fields(), "not hex"));
        assert!(!verify(SECRET, URL, &fields(), &SIGNATURE[..38]));
        let mut changed = fields();
        changed[1].1 = "canceled".to_owned();
        assert!(!verify(SECRET, URL, &changed, SIGNATURE));
        assert!(!verify(
            SECRET,
            "https://elsewhere.example/hook",
            &fields(),
            SIGNATURE
        ));
        assert!(!verify(SECRET, "not a url", &fields(), SIGNATURE));
    }

    #[test]
    fn the_port_is_explicit_whatever_the_scheme() {
        let http = Url::parse("http://example.com/hook").expect("url");
        assert_eq!(
            normalized_url(&http).as_deref(),
            Some("http://example.com:80/hook")
        );
        let own = Url::parse("https://example.com:8443/hook?a=1#frag").expect("url");
        assert_eq!(
            normalized_url(&own).as_deref(),
            Some("https://example.com:8443/hook?a=1#frag")
        );
        let user = Url::parse("https://user:pw@example.com/hook").expect("url");
        assert_eq!(
            normalized_url(&user).as_deref(),
            Some("https://user:pw@example.com:443/hook")
        );
    }
}
