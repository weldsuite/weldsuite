//! JavaScript semantics the TypeScript code leans on: those the DNS code
//! shares from `weldsuite_host_domain::js`, and the registrar's own.

use serde_json::Value;

pub(crate) use weldsuite_host_domain::js::{
    as_text, encode_uri_component, encode_uri_path, js_trim, number_json, number_of, number_text,
    slice_utf16, text, truthy,
};

/// `URLSearchParams` serialisation of one value
/// (`application/x-www-form-urlencoded`: space as `+`).
pub(crate) fn form_value(value: &str) -> String {
    form_urlencoded::byte_serialize(value.as_bytes()).collect()
}

/// `Number.parseInt(text, 10)`: `None` for `NaN`.
pub(crate) fn parse_int(text: &str) -> Option<i64> {
    let trimmed = text.trim_start_matches(|c: char| c.is_whitespace() || c == '\u{feff}');
    let (negative, digits) = match trimmed.as_bytes().first() {
        Some(b'-') => (true, &trimmed[1..]),
        Some(b'+') => (false, &trimmed[1..]),
        _ => (false, trimmed),
    };
    let end = digits
        .bytes()
        .position(|b| !b.is_ascii_digit())
        .unwrap_or(digits.len());
    if end == 0 {
        return None;
    }
    let value: i64 = digits[..end].parse().ok()?;
    Some(if negative { -value } else { value })
}

/// `Number.parseFloat(String(value))` of a JSON value (a `numeric` column
/// read as text, or a number): `None` for `NaN`.
pub(crate) fn parse_float(value: &Value) -> Option<f64> {
    let text = match value {
        Value::String(text) => text.clone(),
        Value::Number(number) => number.to_string(),
        _ => return None,
    };
    let trimmed = text.trim_start();
    let end = trimmed
        .char_indices()
        .take_while(|(index, c)| {
            c.is_ascii_digit() || *c == '.' || ((*c == '-' || *c == '+') && *index == 0)
        })
        .map(|(index, c)| index + c.len_utf8())
        .last()
        .unwrap_or(0);
    trimmed[..end].parse::<f64>().ok()
}

/// `Math.round`.
pub(crate) fn round(value: f64) -> f64 {
    (value + 0.5).floor()
}

/// `name.split('.').slice(1).join('.').replace(/^\./, '').toLowerCase()`.
pub(crate) fn tld_of(name: &str) -> String {
    let rest = name.split('.').skip(1).collect::<Vec<_>>().join(".");
    rest.strip_prefix('.').unwrap_or(&rest).to_lowercase()
}

/// A random UUID v4 without its dashes (`crypto.randomUUID().replaceAll('-', '')`).
pub(crate) fn random_uuid_hex() -> String {
    let mut bytes = [0_u8; 16];
    getrandom::fill(&mut bytes).expect("the operating system has a random source");
    bytes[6] = (bytes[6] & 0x0f) | 0x40;
    bytes[8] = (bytes[8] & 0x3f) | 0x80;
    hex::encode(bytes)
}

#[cfg(test)]
mod tests {
    use serde_json::json;

    use super::*;

    #[test]
    fn numbers_read_like_javascript() {
        assert_eq!(parse_int("90"), Some(90));
        assert_eq!(parse_int(" 12.7"), Some(12));
        assert_eq!(parse_int("-5x"), Some(-5));
        assert_eq!(parse_int("abc"), None);
        assert_eq!(parse_float(&json!("12.99")), Some(12.99));
        assert_eq!(parse_float(&json!("x")), None);
        assert!((round(1_299.000_000_000_000_2) - 1299.0).abs() < f64::EPSILON);
    }

    #[test]
    fn encodings_match_the_browser() {
        assert_eq!(form_value("a b&c"), "a+b%26c");
        assert_eq!(tld_of("example.co.uk"), "co.uk");
        assert_eq!(tld_of("localhost"), "");
        assert_eq!(random_uuid_hex().len(), 32);
    }
}
