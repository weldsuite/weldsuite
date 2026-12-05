//! How a language writes numbers and dates: the data lives in the `format`
//! area of the locale's server strings (`server-format.ts`), so a language
//! is data, not a `match`.
//!
//! Keys: `format.number.group`, `format.number.decimal`,
//! `format.currency.space` (what separates the symbol from the amount),
//! `format.date.short|medium|long` (patterns, see [`date`]) and
//! `format.month.short|long.1` .. `.12`, `format.weekday.short|long.0` ..
//! `.6` (Monday is 0).

use crate::{Locale, lookup, t};

/// The thousands and the decimal separator, `,` and `.` when the language
/// has none set.
#[must_use]
pub fn separators(locale: Locale) -> (&'static str, &'static str) {
    (
        lookup(locale, "format.number.group").unwrap_or(","),
        lookup(locale, "format.number.decimal").unwrap_or("."),
    )
}

/// `1234567` as `1,234,567` (`1.234.567` in Dutch). `digits` is the whole
/// part without a sign.
#[must_use]
pub fn group_digits(locale: Locale, digits: &str) -> String {
    let (group, _) = separators(locale);
    let mut out = String::with_capacity(digits.len() + digits.len() / 3 * group.len());
    let count = digits.chars().count();
    for (i, ch) in digits.chars().enumerate() {
        if i > 0 && (count - i).is_multiple_of(3) {
            out.push_str(group);
        }
        out.push(ch);
    }
    out
}

/// `1234567` as `1,234,567`.
#[must_use]
pub fn integer(locale: Locale, value: i64) -> String {
    let sign = if value < 0 { "-" } else { "" };
    format!(
        "{sign}{}",
        group_digits(locale, &value.unsigned_abs().to_string())
    )
}

/// `cents` as money: the symbol, the language's spacing, grouped digits and
/// two decimals (`€ 1.234,50` in Dutch, `€1,234.50` in English).
#[must_use]
pub fn money(locale: Locale, symbol: &str, cents: i64) -> String {
    let (_, decimal) = separators(locale);
    let abs = cents.unsigned_abs();
    let sign = if cents < 0 { "-" } else { "" };
    // Only a lone symbol (`€`, not `CHF `) takes the language's spacing.
    let space = if symbol.ends_with(' ') {
        ""
    } else {
        lookup(locale, "format.currency.space").unwrap_or("")
    };
    format!(
        "{sign}{symbol}{space}{}{decimal}{:02}",
        group_digits(locale, &(abs / 100).to_string()),
        abs % 100
    )
}

/// A month's name, `month` 1 to 12.
#[must_use]
pub fn month_name(locale: Locale, month: u8, long: bool) -> String {
    let style = if long { "long" } else { "short" };
    t(locale, &format!("format.month.{style}.{month}")).to_owned()
}

/// A weekday's name, `weekday` 0 (Monday) to 6.
#[must_use]
pub fn weekday_name(locale: Locale, weekday: u8, long: bool) -> String {
    let style = if long { "long" } else { "short" };
    t(locale, &format!("format.weekday.{style}.{weekday}")).to_owned()
}

/// A date by the language's pattern `style` (`short`, `medium` or `long`:
/// the keys `format.date.<style>`). The pattern's tokens: `{d}` day, `{dd}`
/// day with two digits, `{m}` month number, `{mm}` with two digits,
/// `{mon}` short month name, `{month}` long month name, `{y}` year.
#[must_use]
pub fn date(locale: Locale, style: &str, year: i32, month: u8, day: u8) -> String {
    let pattern = t(locale, &format!("format.date.{style}")).to_owned();
    date_by(locale, &pattern, year, month, day)
}

/// [`date`] with the pattern given.
#[must_use]
pub fn date_by(locale: Locale, pattern: &str, year: i32, month: u8, day: u8) -> String {
    let short = month_name(locale, month, false);
    let long = month_name(locale, month, true);
    let (d, dd) = (day.to_string(), format!("{day:02}"));
    let (m, mm) = (month.to_string(), format!("{month:02}"));
    let y = year.to_string();
    crate::fill(
        pattern,
        &[
            ("d", &d),
            ("dd", &dd),
            ("m", &m),
            ("mm", &mm),
            ("mon", &short),
            ("month", &long),
            ("y", &y),
        ],
    )
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn english_defaults_hold_without_a_catalog_entry() {
        let en = Locale::EN;
        assert_eq!(group_digits(en, "1234567"), "1,234,567");
        assert_eq!(group_digits(en, "123"), "123");
        assert_eq!(integer(en, -1000), "-1,000");
        assert_eq!(money(en, "€", 123_456), "€1,234.56");
        assert_eq!(money(en, "CHF ", -5), "-CHF 0.05");
    }

    #[test]
    fn tokens_fill_the_pattern() {
        assert_eq!(
            date_by(Locale::EN, "{dd}-{mm}-{y}", 2026, 3, 7),
            "07-03-2026"
        );
    }
}
