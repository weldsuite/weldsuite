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

#[cfg(test)]
mod tests {
    use super::escape_like;

    #[test]
    fn wildcards_and_the_escape_match_themselves() {
        assert_eq!(escape_like("50%_a\\"), "50\\%\\_a\\\\");
        assert_eq!(escape_like("%%"), "\\%\\%");
        assert_eq!(escape_like("plain"), "plain");
    }
}
