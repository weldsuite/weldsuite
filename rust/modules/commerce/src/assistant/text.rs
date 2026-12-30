//! Reading words: what a model says is checked against what a person wrote.

/// Lower-cased words of at least two characters.
pub(crate) fn words(text: &str) -> Vec<String> {
    text.to_lowercase()
        .split(|c: char| !c.is_alphanumeric())
        .filter(|word| word.chars().count() >= 2)
        .map(str::to_owned)
        .collect()
}

/// `value` of a model as text, cut to `max` characters.
pub(crate) fn said(value: &serde_json::Value, max: usize) -> Option<String> {
    let text: String = value.as_str()?.trim().chars().take(max).collect();
    (!text.is_empty()).then_some(text)
}

/// Whether `quote` stands, character for character, in `source`.
pub(crate) fn quoted(source: &str, quote: &str) -> bool {
    !quote.trim().is_empty() && source.contains(quote)
}

/// The numbers written in a text, as cents (`22,50` and `22.50` are 2250).
pub(crate) fn numbers(text: &str) -> Vec<i64> {
    let chars: Vec<char> = text.chars().collect();
    let mut out = Vec::new();
    let mut at = 0;
    while at < chars.len() {
        if !chars[at].is_ascii_digit() {
            at += 1;
            continue;
        }
        let mut raw = String::new();
        while at < chars.len()
            && (chars[at].is_ascii_digit()
                || (matches!(chars[at], '.' | ',')
                    && chars.get(at + 1).is_some_and(char::is_ascii_digit)))
        {
            raw.push(chars[at]);
            at += 1;
        }
        if let Some(value) = cents_of(&raw) {
            out.push(value);
        }
    }
    out
}

/// `1.234,50`, `1,234.50`, `12,5` or `12` as cents. A separator followed by
/// three digits groups thousands; by one or two, it is the decimal mark.
pub(crate) fn cents_of(raw: &str) -> Option<i64> {
    let raw: String = raw
        .chars()
        .filter(|c| c.is_ascii_digit() || matches!(c, '.' | ','))
        .collect();
    let mark = raw.rfind(['.', ',']).filter(|at| raw.len() - at - 1 <= 2);
    let (whole, fraction) = match mark {
        Some(at) => (&raw[..at], &raw[at + 1..]),
        None => (raw.as_str(), ""),
    };
    let whole: String = whole.chars().filter(char::is_ascii_digit).collect();
    if whole.is_empty() || whole.len() > 12 {
        return None;
    }
    let fraction = format!("{fraction:0<2}");
    Some(whole.parse::<i64>().ok()? * 100 + fraction.parse::<i64>().ok()?)
}

/// Whether every number in `text` is one of `known` (as cents): a model may
/// word the numbers, never add one.
pub(crate) fn only_known_numbers(text: &str, known: &[i64]) -> bool {
    numbers(text).iter().all(|number| known.contains(number))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn numbers_are_read_in_both_notations() {
        assert_eq!(cents_of("22,50"), Some(2250));
        assert_eq!(cents_of("1.234,5"), Some(123_450));
        assert_eq!(cents_of("1,234.50"), Some(123_450));
        assert_eq!(cents_of("1.234"), Some(123_400));
        assert_eq!(cents_of("12"), Some(1200));
        assert_eq!(numbers("2x bowl of 4,95."), vec![200, 495]);
    }

    #[test]
    fn a_number_nobody_gave_is_refused() {
        assert!(only_known_numbers("12 orders, 3 more", &[1200, 300]));
        assert!(!only_known_numbers("12 orders, up 40%", &[1200]));
    }

    #[test]
    fn a_quote_has_to_be_literal() {
        assert!(quoted("I need 4 bowls", "4 bowls"));
        assert!(!quoted("I need 4 bowls", "four bowls"));
        assert!(!quoted("I need 4 bowls", " "));
    }
}
