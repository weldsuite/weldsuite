//! Holds an OAuth `state` to the browser that asked for it. The route that
//! starts a connection sends the state (or its nonce) as a cookie next to the
//! consent URL, and the callback acts only when the browser brings it back.

use http::HeaderMap;
use http::header::COOKIE;

/// The `Set-Cookie` value: readable by the server only, sent along when the
/// provider redirects back (`Lax`), and `Secure` unless `public_url`, where
/// the callback is served, is plain `http`.
pub fn state_cookie(
    name: &str,
    value: &str,
    path: &str,
    max_age_seconds: i64,
    public_url: &str,
) -> String {
    let secure = if public_url.starts_with("http://") {
        ""
    } else {
        "; Secure"
    };
    format!(
        "{name}={value}; Path={path}; Max-Age={max_age_seconds}; HttpOnly; SameSite=Lax{secure}"
    )
}

/// Whether the browser holds `value` in the cookie `name`.
pub fn holds_state(headers: &HeaderMap, name: &str, value: &str) -> bool {
    !value.is_empty()
        && headers
            .get_all(COOKIE)
            .iter()
            .filter_map(|line| line.to_str().ok())
            .flat_map(|line| line.split(';'))
            .filter_map(|pair| pair.trim().split_once('='))
            .any(|(found, held)| found == name && held == value)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_the_browser_with_the_cookie_holds_the_state() {
        let mut headers = HeaderMap::new();
        assert!(!holds_state(&headers, "connect", "abc"));
        headers.insert(COOKIE, "other=abc; connect=abc".parse().expect("a header"));
        assert!(holds_state(&headers, "connect", "abc"));
        assert!(!holds_state(&headers, "connect", "abd"));
        assert!(!holds_state(&headers, "missing", "abc"));
        headers.insert(COOKIE, "connect=".parse().expect("a header"));
        assert!(!holds_state(&headers, "connect", ""));
    }

    #[test]
    fn the_cookie_is_secure_unless_the_install_is_plain_http() {
        assert_eq!(
            state_cookie("connect", "abc", "/cb", 600, "https://app.example.test"),
            "connect=abc; Path=/cb; Max-Age=600; HttpOnly; SameSite=Lax; Secure"
        );
        assert_eq!(
            state_cookie("connect", "abc", "/cb", 600, "http://localhost:8080"),
            "connect=abc; Path=/cb; Max-Age=600; HttpOnly; SameSite=Lax"
        );
    }
}
