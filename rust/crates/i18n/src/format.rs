//! How a language writes numbers and dates: the data lives in the `format`
//! area of the locale's server strings (`server-format.ts`), so a language
//! is data, not a `match`.
//!
//! Keys: `format.number.group`, `format.number.decimal`,
//! `format.number.minGroup` (digits the first group needs before a number
//! is grouped at all), `format.number.percent` (`{n}%`),
//! `format.currency.space` (what separates the symbol from the amount),
//! `format.currency.position` (`before` or `after` the amount),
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
/// part without a sign. A language whose `format.number.minGroup` is `2`
/// leaves four digits alone (`1234`, `12.345` in Spanish), as `Intl` does.
#[must_use]
pub fn group_digits(locale: Locale, digits: &str) -> String {
    let (group, _) = separators(locale);
    let count = digits.chars().count();
    let min_group = lookup(locale, "format.number.minGroup")
        .and_then(|n| n.parse::<usize>().ok())
        .unwrap_or(1);
    if count < 3 + min_group {
        return digits.to_owned();
    }
    let mut out = String::with_capacity(digits.len() + digits.len() / 3 * group.len());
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

/// A percentage by the language's pattern: `12.5%` in English, `12,5 %` in
/// French. `number` is already written in the language.
#[must_use]
pub fn percent(locale: Locale, number: &str) -> String {
    crate::fill(
        lookup(locale, "format.number.percent").unwrap_or("{n}%"),
        &[("n", number)],
    )
}

/// `cents` as money: the symbol, the language's spacing, grouped digits and
/// two decimals (`€ 1.234,50` in Dutch, `€1,234.50` in English, `1234,50 €`
/// in Spanish).
#[must_use]
pub fn money(locale: Locale, symbol: &str, cents: i64) -> String {
    let (_, decimal) = separators(locale);
    let abs = cents.unsigned_abs();
    let sign = if cents < 0 { "-" } else { "" };
    let amount = format!(
        "{}{decimal}{:02}",
        group_digits(locale, &(abs / 100).to_string()),
        abs % 100
    );
    let space = lookup(locale, "format.currency.space").unwrap_or("");
    if lookup(locale, "format.currency.position") == Some("after") {
        return format!("{sign}{amount}{space}{}", symbol.trim_end());
    }
    // Only a lone symbol (`€`, not `CHF `) takes the language's spacing.
    let space = if symbol.ends_with(' ') { "" } else { space };
    format!("{sign}{symbol}{space}{amount}")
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
        assert_eq!(percent(en, "12.5"), "12.5%");
    }

    /// Spanish and French as `Intl` writes them (es-ES, fr-FR).
    #[test]
    fn spanish_and_french_follow_intl() {
        let es = Locale::parse("es").expect("Spanish is compiled in");
        let fr = Locale::parse("fr").expect("French is compiled in");
        assert_eq!(group_digits(es, "1234"), "1234");
        assert_eq!(group_digits(es, "12345"), "12.345");
        assert_eq!(group_digits(fr, "1234"), "1\u{202f}234");
        assert_eq!(money(es, "€", -123_450), "-1234,50\u{a0}€");
        assert_eq!(money(fr, "CHF ", 12_345_678), "123\u{202f}456,78\u{a0}CHF");
        assert_eq!(percent(es, "41,2"), "41,2\u{a0}%");
    }

    #[test]
    fn tokens_fill_the_pattern() {
        assert_eq!(
            date_by(Locale::EN, "{dd}-{mm}-{y}", 2026, 3, 7),
            "07-03-2026"
        );
    }
}
