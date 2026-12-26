//! Whether a record's name and value fit its type, checked before the DNS host
//! sees them: Hetzner's own answer to a hostname in an A record is "has invalid
//! syntax", which doesn't say what to change.
//!
//! Only what is certainly wrong is refused; the rest is the DNS host's to
//! judge. The platform's form checks the same things
//! (`apps/web/platform/app/weldhost/lib/dns-record-check.ts`).

use std::net::{Ipv4Addr, Ipv6Addr};

use http::StatusCode;
use serde_json::json;
use weldsuite_kit::ApiError;

use crate::dns_host::RecordInput;
use crate::js::js_trim;

/// The error code of a record whose name or value doesn't fit its type.
pub const INVALID_RECORD_CODE: &str = "INVALID_DNS_RECORD";

/// What is wrong with a record, as the 422 the routes answer
/// ([`INVALID_RECORD_CODE`], the field in `details.field`); `None` when nothing
/// is.
pub fn invalid_record(input: &RecordInput) -> Option<ApiError> {
    if !is_record_name(&input.name) {
        return Some(in_field(
            "name",
            ApiError::new(
                StatusCode::UNPROCESSABLE_ENTITY,
                INVALID_RECORD_CODE,
                "Enter a record name such as www, or @ for the domain itself.",
            ),
        ));
    }
    invalid_value(input).map(|error| in_field("value", error))
}

fn in_field(field: &str, error: ApiError) -> ApiError {
    error.with_details(json!({ "field": field }))
}

fn invalid_value(input: &RecordInput) -> Option<ApiError> {
    let content = js_trim(&input.content);
    let parts: Vec<&str> = content.split_whitespace().collect();
    let (fits, error) = match input.kind.as_str() {
        "A" => (
            content.parse::<Ipv4Addr>().is_ok(),
            ApiError::new(
                StatusCode::UNPROCESSABLE_ENTITY,
                INVALID_RECORD_CODE,
                "A records need an IPv4 address, such as 203.0.113.7.",
            ),
        ),
        "AAAA" => (
            content.parse::<Ipv6Addr>().is_ok(),
            ApiError::new(
                StatusCode::UNPROCESSABLE_ENTITY,
                INVALID_RECORD_CODE,
                "AAAA records need an IPv6 address, such as 2001:db8::1.",
            ),
        ),
        "CNAME" | "NS" | "PTR" => (is_hostname(content), needs_hostname(&input.kind)),
        "MX" => (is_mail_server(&parts), needs_hostname(&input.kind)),
        "SRV" => (
            is_service(&parts, input.priority.is_some()),
            ApiError::new(
                StatusCode::UNPROCESSABLE_ENTITY,
                INVALID_RECORD_CODE,
                "SRV records need a priority, weight, port and hostname, such as 10 5 5060 sip.example.com.",
            ),
        ),
        "CAA" => (
            is_authorization(&parts),
            ApiError::new(
                StatusCode::UNPROCESSABLE_ENTITY,
                INVALID_RECORD_CODE,
                "CAA records need a flag, a tag and a value, such as 0 issue letsencrypt.org.",
            ),
        ),
        _ => return None,
    };
    (!fits).then_some(error)
}

fn needs_hostname(kind: &str) -> ApiError {
    ApiError::new(
        StatusCode::UNPROCESSABLE_ENTITY,
        INVALID_RECORD_CODE,
        format!("{kind} records need a hostname, such as mail.example.com."),
    )
}

/// `mail.example.com`, with or without its priority in front. A lone dot is a
/// domain that takes no mail (RFC 7505).
fn is_mail_server(parts: &[&str]) -> bool {
    match parts {
        [host] => is_target(host),
        [priority, host] => priority.parse::<u16>().is_ok() && is_target(host),
        _ => false,
    }
}

/// `priority weight port target`; the priority may be left out when it is given
/// apart.
fn is_service(parts: &[&str], has_priority: bool) -> bool {
    let (numbers, target) = match parts {
        [numbers @ .., target] if numbers.len() == 3 || (numbers.len() == 2 && has_priority) => {
            (numbers, target)
        }
        _ => return false,
    };
    numbers.iter().all(|number| number.parse::<u16>().is_ok()) && is_target(target)
}

/// `flags tag value`.
fn is_authorization(parts: &[&str]) -> bool {
    matches!(parts, [flags, tag, _, ..]
        if flags.parse::<u8>().is_ok() && tag.chars().all(|c| c.is_ascii_alphanumeric()))
}

/// A record's name: `@`, a name in the zone or a full one, with `*` as its
/// first label or its only one.
fn is_record_name(name: &str) -> bool {
    let name = js_trim(name);
    matches!(name, "@" | "*") || is_dns_name(name.strip_prefix("*.").unwrap_or(name))
}

/// A host an MX or SRV record points at, or `.` for none.
fn is_target(host: &str) -> bool {
    host == "." || is_hostname(host)
}

/// A hostname (`@` is the domain itself), not an address.
fn is_hostname(host: &str) -> bool {
    host == "@" || (is_dns_name(host) && host.trim_end_matches('.').parse::<Ipv4Addr>().is_err())
}

/// Labels of 1 to 63 characters, 253 in all, with or without the final dot.
/// Letters outside ASCII pass: whether the DNS host takes them is its call.
fn is_dns_name(name: &str) -> bool {
    let name = name.strip_suffix('.').unwrap_or(name);
    name.len() <= 253
        && name.split('.').all(|label| {
            (1..=63).contains(&label.len())
                && label
                    .chars()
                    .all(|c| c.is_alphanumeric() || matches!(c, '-' | '_'))
        })
}

#[cfg(test)]
mod tests {
    use super::*;

    fn record(kind: &str, name: &str, content: &str, priority: Option<f64>) -> RecordInput {
        RecordInput {
            kind: kind.to_owned(),
            name: name.to_owned(),
            content: content.to_owned(),
            ttl: None,
            priority,
            comment: None,
        }
    }

    fn message(kind: &str, content: &str, priority: Option<f64>) -> Option<String> {
        invalid_record(&record(kind, "@", content, priority)).map(|e| e.message().to_owned())
    }

    #[test]
    fn values_that_fit_their_type_pass() {
        for (kind, content, priority) in [
            ("A", " 203.0.113.7 ", None),
            ("AAAA", "2001:db8::1", None),
            ("CNAME", "gv-abc.dv.googlehosted.com", None),
            ("CNAME", "_dmarc.example.com.", None),
            ("CNAME", "@", None),
            ("NS", "ns1.weldhost.com", None),
            ("MX", "SMTP.GOOGLE.COM", Some(1.0)),
            ("MX", "1 smtp.google.com", None),
            ("MX", "1 smtp.google.com", Some(1.0)),
            ("MX", ".", Some(0.0)),
            ("SRV", "10 5 5060 sip.example.com", None),
            ("SRV", "10 5 5060 sip.example.com", Some(10.0)),
            ("SRV", "5 5060 sip.example.com", Some(10.0)),
            ("CAA", "0 issue letsencrypt.org", None),
            ("CAA", "0 issue \"letsencrypt.org\"", None),
            ("CAA", "0 issue \";\"", None),
            ("TXT", "anything at all: \"quoted\", or not", None),
            ("SOA", "left to the DNS host", None),
        ] {
            assert_eq!(message(kind, content, priority), None, "{kind} {content}");
        }
    }

    #[test]
    fn values_of_another_type_are_named() {
        for (kind, content, priority, needs) in [
            ("A", "SMTP.GOOGLE.COM", None, "an IPv4 address"),
            ("A", "2001:db8::1", None, "an IPv4 address"),
            ("AAAA", "203.0.113.7", None, "an IPv6 address"),
            ("CNAME", "203.0.113.7", None, "a hostname"),
            ("CNAME", "https://example.com", None, "a hostname"),
            ("NS", "ns1..example.com", None, "a hostname"),
            ("MX", "ten mail.example.com", None, "a hostname"),
            ("MX", "10 203.0.113.7", None, "a hostname"),
            ("SRV", "5 5060 sip.example.com", None, "a priority"),
            ("SRV", "10 5 70000 sip.example.com", None, "a priority"),
            ("CAA", "letsencrypt.org", None, "a flag"),
            ("CAA", "256 issue letsencrypt.org", None, "a flag"),
        ] {
            let message = message(kind, content, priority).unwrap_or_default();
            assert!(
                message.starts_with(&format!("{kind} records need {needs}")),
                "{kind} {content}: {message}"
            );
        }
    }

    #[test]
    fn names_are_names_in_a_zone() {
        for name in [
            "@",
            "*",
            "*.dev",
            "www",
            "_dmarc",
            "ws202611._domainkey",
            "www.example.com.",
        ] {
            assert!(is_record_name(name), "{name}");
        }
        for name in ["", ".", "www example", "https://example.com", "a..b"] {
            assert!(!is_record_name(name), "{name}");
        }
        assert!(!is_record_name(&"a".repeat(64)));
    }

    #[test]
    fn the_answer_says_which_field() {
        let name = invalid_record(&record("A", "a b", "nope", None)).expect("refused");
        assert_eq!(name.details(), Some(&json!({ "field": "name" })));
        let value = invalid_record(&record("A", "@", "nope", None)).expect("refused");
        assert_eq!(value.details(), Some(&json!({ "field": "value" })));
        assert_eq!(value.status(), StatusCode::UNPROCESSABLE_ENTITY);
        assert_eq!(value.code(), INVALID_RECORD_CODE);
    }
}
