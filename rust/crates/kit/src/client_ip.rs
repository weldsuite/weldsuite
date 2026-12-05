//! The caller's address behind the install's proxies (`TRUSTED_PROXIES`).

use http::HeaderMap;

/// The caller: the `X-Forwarded-For` entry `trusted_proxies` from the right
/// (each trusted proxy appends the address it received from), when it looks
/// like an address. `None` without the header or with fewer hops than
/// proxies.
pub fn forwarded_client_ip(headers: &HeaderMap, trusted_proxies: usize) -> Option<String> {
    let hops: Vec<&str> = headers
        .get_all("x-forwarded-for")
        .iter()
        .filter_map(|value| value.to_str().ok())
        .flat_map(|value| value.split(','))
        .map(str::trim)
        .filter(|hop| !hop.is_empty())
        .collect();
    hops.len()
        .checked_sub(trusted_proxies.max(1))
        .and_then(|at| hops.get(at))
        .filter(|ip| {
            (2..=45).contains(&ip.len())
                && ip
                    .bytes()
                    .all(|b| b.is_ascii_hexdigit() || matches!(b, b'.' | b':'))
        })
        .map(|ip| (*ip).to_owned())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn headers(values: &[&str]) -> HeaderMap {
        let mut headers = HeaderMap::new();
        for value in values {
            headers.append("x-forwarded-for", value.parse().expect("a header value"));
        }
        headers
    }

    #[test]
    fn reads_the_hop_before_the_trusted_proxies() {
        let chain = headers(&["198.51.100.7, 203.0.113.9", "10.0.0.2"]);
        assert_eq!(forwarded_client_ip(&chain, 1).as_deref(), Some("10.0.0.2"));
        assert_eq!(
            forwarded_client_ip(&chain, 2).as_deref(),
            Some("203.0.113.9")
        );
        // Zero proxies is read as one: the last hop is never skipped past.
        assert_eq!(forwarded_client_ip(&chain, 0).as_deref(), Some("10.0.0.2"));
        assert_eq!(forwarded_client_ip(&chain, 4), None);
    }

    #[test]
    fn ignores_what_is_not_an_address() {
        assert_eq!(forwarded_client_ip(&HeaderMap::new(), 1), None);
        assert_eq!(forwarded_client_ip(&headers(&["unknown"]), 1), None);
        assert_eq!(
            forwarded_client_ip(&headers(&["2001:db8::1"]), 1).as_deref(),
            Some("2001:db8::1")
        );
    }
}
