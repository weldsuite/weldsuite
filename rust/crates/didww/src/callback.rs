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
    use serde_json::Value;

    use super::*;

    /// DIDWW's documented example (callbacks-details).
    struct Example {
        url: String,
        secret: String,
        fields: Vec<(String, String)>,
        signature: String,
    }

    fn example() -> Example {
        let v: Value =
            serde_json::from_str(include_str!("../tests/fixtures/callback-example.json"))
                .expect("fixture parses");
        let text = |value: &Value| value.as_str().expect("a string").to_owned();
        Example {
            url: text(&v["url"]),
            secret: text(&v["secret"]),
            fields: v["fields"]
                .as_array()
                .expect("fields")
                .iter()
                .map(|pair| (text(&pair[0]), text(&pair[1])))
                .collect(),
            signature: text(&v["signature"]),
        }
    }

    #[test]
    fn signs_the_documented_example() {
        let e = example();
        assert_eq!(
            signed_data(&e.url, &e.fields).as_deref(),
            Some(
                "https://mycompany.com:443/didww_callbacks?opaque=123idbf2cee72-6caa-4ae2-917e-bea01945691estatuscompletedtypeorders"
            )
        );
        assert_eq!(
            signature(&e.secret, &e.url, &e.fields).as_deref(),
            Some(e.signature.as_str())
        );
    }

    #[test]
    fn verifies_the_documented_example_and_nothing_else() {
        let Example {
            url,
            secret,
            fields,
            signature,
        } = example();
        assert!(verify(&secret, &url, &fields, &signature));
        assert!(verify(&secret, &url, &fields, &format!(" {signature}\n")));
        assert!(!verify(&format!("{secret}x"), &url, &fields, &signature));
        assert!(!verify(&secret, &url, &fields, ""));
        assert!(!verify(&secret, &url, &fields, "not hex"));
        assert!(!verify(&secret, &url, &fields, &signature[..38]));
        let mut changed = fields.clone();
        changed[1].1 = "canceled".to_owned();
        assert!(!verify(&secret, &url, &changed, &signature));
        assert!(!verify(
            &secret,
            "https://elsewhere.example/hook",
            &fields,
            &signature
        ));
        assert!(!verify(&secret, "not a url", &fields, &signature));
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
