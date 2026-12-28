//! Escaping for SQL `LIKE` / `ILIKE` patterns built from user text.

/// Escapes `\`, `%` and `_` so a typed value matches itself in a `LIKE`
/// pattern (Postgres' default escape character is the backslash). Wrap the
/// result in `%…%` (or add one `%`) to search by substring (or prefix).
#[must_use]
pub fn escape_like(text: &str) -> String {
    let mut out = String::with_capacity(text.len());
    for c in text.chars() {
        if matches!(c, '\\' | '%' | '_') {
            out.push('\\');
        }
        out.push(c);
    }
    out
}

/// `%text%` for a list search: text that contains what was typed, with its
/// wildcards escaped. Match it with `ILIKE` (`.ilike(…)`), never `LIKE`: a
/// person who types "acme" is looking for "Acme".
#[must_use]
pub fn contains_pattern(text: &str) -> String {
    format!("%{}%", escape_like(text))
}

#[cfg(test)]
mod tests {
    use super::{contains_pattern, escape_like};

    #[test]
    fn a_search_matches_the_typed_text_anywhere() {
        assert_eq!(contains_pattern("50%"), "%50\\%%");
    }

    #[test]
    fn wildcards_and_the_escape_match_themselves() {
        assert_eq!(escape_like("50%_a\\"), "50\\%\\_a\\\\");
        assert_eq!(escape_like("%%"), "\\%\\%");
        assert_eq!(escape_like("plain"), "plain");
    }
}
