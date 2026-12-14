//! JavaScript semantics the TypeScript code leans on, as WeldHost's DNS code
//! and its routes use them.

use std::fmt::Write as _;

use serde_json::Value;

pub use weldsuite_kit::validation::js_trim;

/// `encodeURIComponent`.
pub fn encode_uri_component(value: &str) -> String {
    encode(value, |byte| {
        byte.is_ascii_alphanumeric()
            || matches!(
                byte,
                b'-' | b'_' | b'.' | b'!' | b'~' | b'*' | b'\'' | b'(' | b')'
            )
    })
}

/// `encodeURIPath`: everything but RFC 3986 `pchar`.
pub fn encode_uri_path(value: &str) -> String {
    encode(value, |byte| {
        byte.is_ascii_alphanumeric()
            || matches!(
                byte,
                b'-' | b'.'
                    | b'_'
                    | b'~'
                    | b'!'
                    | b'$'
                    | b'&'
                    | b'\''
                    | b'('
                    | b')'
                    | b'*'
                    | b'+'
                    | b','
                    | b';'
                    | b'='
                    | b':'
                    | b'@'
            )
    })
}

fn encode(value: &str, keep: impl Fn(u8) -> bool) -> String {
    let mut out = String::with_capacity(value.len());
    for byte in value.bytes() {
        if keep(byte) {
            out.push(char::from(byte));
        } else {
            let _ = write!(out, "%{byte:02X}");
        }
    }
    out
}

/// `Number(text)` for a string: `None` for `NaN`.
pub fn number_of(text: &str) -> Option<f64> {
    let trimmed = text.trim();
    if trimmed.is_empty() {
        return Some(0.0);
    }
    trimmed.parse::<f64>().ok().filter(|n| n.is_finite())
}

/// A finite number as JSON, integral values as integers (`612`, not `612.0`).
pub fn number_json(value: f64) -> Value {
    #[allow(clippy::cast_possible_truncation)]
    if value.fract() == 0.0 && value.abs() < 9_007_199_254_740_992.0 {
        return Value::from(value as i64);
    }
    serde_json::Number::from_f64(value).map_or(Value::Null, Value::Number)
}

/// `String(value)` of a JSON value.
pub fn as_text(value: &Value) -> String {
    match value {
        Value::String(text) => text.clone(),
        Value::Null => "null".to_owned(),
        Value::Bool(flag) => flag.to_string(),
        Value::Number(number) => number
            .as_f64()
            .map_or_else(|| number.to_string(), number_text),
        Value::Array(items) => items
            .iter()
            .map(|item| {
                if item.is_null() {
                    String::new()
                } else {
                    as_text(item)
                }
            })
            .collect::<Vec<_>>()
            .join(","),
        Value::Object(_) => value.to_string(),
    }
}

/// `String(number)` for a finite number.
pub fn number_text(value: f64) -> String {
    #[allow(clippy::cast_possible_truncation)]
    if value.fract() == 0.0 && value.abs() < 1e21 {
        return format!("{}", value as i128);
    }
    format!("{value}")
}

/// JavaScript truthiness of a JSON value.
pub fn truthy(value: Option<&Value>) -> bool {
    match value {
        None | Some(Value::Null) => false,
        Some(Value::Bool(flag)) => *flag,
        Some(Value::Number(number)) => number.as_f64().is_some_and(|n| n != 0.0 && !n.is_nan()),
        Some(Value::String(text)) => !text.is_empty(),
        Some(_) => true,
    }
}

/// A string column of a row (`row.key`), `None` for null or absent.
pub fn text<'a>(row: &'a Value, key: &str) -> Option<&'a str> {
    row.get(key).and_then(Value::as_str)
}

/// `text.slice(0, n)` in UTF-16 units.
pub fn slice_utf16(text: &str, n: usize) -> String {
    let units: Vec<u16> = text.encode_utf16().take(n).collect();
    String::from_utf16_lossy(&units)
}

#[cfg(test)]
mod tests {
    use serde_json::json;

    use super::*;

    #[test]
    fn numbers_read_like_javascript() {
        assert_eq!(number_of(""), Some(0.0));
        assert_eq!(number_of("10"), Some(10.0));
        assert_eq!(number_of("1a"), None);
        assert_eq!(number_json(612.0), json!(612));
        assert_eq!(number_json(1.5), json!(1.5));
        assert_eq!(as_text(&json!(["a", null, 2])), "a,,2");
        assert_eq!(number_text(3.0), "3");
        assert!(truthy(Some(&json!("x"))));
        assert!(!truthy(Some(&json!(0))));
        assert_eq!(slice_utf16("héllo", 2), "hé");
    }

    #[test]
    fn encodings_match_the_browser() {
        assert_eq!(encode_uri_component("a b/c@d"), "a%20b%2Fc%40d");
        assert_eq!(encode_uri_path("a b/c@d"), "a%20b%2Fc@d");
    }
}
